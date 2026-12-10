import { db } from '../config/supabase.js';
import { DEFAULT_ROLE_PERMISSIONS, ROLE_NAMES } from '../config/roleDefaults.js';
import { sendMail } from './mailer.js';
import { setIssuedCredential } from './credentialVault.js';
import { reclaimIdentity, temporaryPassword } from './authIdentity.js';
import { sendAccountConfirmation } from './accountEmails.js';
import { env } from '../config/env.js';
import { multiTenantSchemaReady } from './schemaSupport.js';
import {
  buildDefaultWebsiteContent,
  invalidateTenantCache,
  isValidSubdomainSlug,
  slugifySubdomain,
} from './tenantDomains.js';

// Unambiguous alphabet (no 0/O, 1/I) so the printed reference stays easy to read.
const REGISTRATION_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRegistrationNumber() {
  const year = new Date().getFullYear();
  let suffix = '';
  for (let i = 0; i < 5; i += 1) {
    suffix += REGISTRATION_ALPHABET[Math.floor(Math.random() * REGISTRATION_ALPHABET.length)];
  }
  return `EMD-${year}-${suffix}`;
}

/**
 * Creates a fully provisioned school tenant:
 * school row, settings, system roles + permissions, subscription, admin auth user, admin membership.
 * Returns activation link (single-use token is managed by Supabase Auth, never stored here).
 */
export async function provisionSchool({ registration, adminUser }, { actor } = {}) {
  const supabase = db();
  const hasMultiTenant = await multiTenantSchemaReady().catch(() => false);
  const planId = registration.plan_id || null;
  let plan = null;
  if (planId) {
    const { data } = await supabase.from('subscription_plans').select('*').eq('id', planId).maybeSingle();
    plan = data;
  }

  let requestedSubdomain = registration.subdomain ? String(registration.subdomain).trim().toLowerCase() : slugifySubdomain(registration.school_name);
  if (hasMultiTenant && requestedSubdomain) {
    const { data: reservedRows } = await supabase.from('reserved_subdomains').select('slug').limit(200);
    const dbReserved = new Set((reservedRows || []).map((r) => r.slug));
    if (!isValidSubdomainSlug(requestedSubdomain, dbReserved)) {
      throw Object.assign(new Error(`Subdomain "${requestedSubdomain}" is reserved or invalid. Use 3–40 lowercase letters, numbers, or hyphens.`), { status: 400 });
    }
    const { data: existingSub } = await supabase.from('schools').select('id').ilike('subdomain', requestedSubdomain).maybeSingle();
    if (existingSub) {
      if (registration.subdomain) {
        throw Object.assign(new Error(`Subdomain "${requestedSubdomain}" is already taken by another school.`), { status: 409 });
      }
      requestedSubdomain = `${requestedSubdomain.slice(0, 33)}-${Math.random().toString(36).slice(2, 6)}`;
    }
  } else if (!hasMultiTenant) {
    requestedSubdomain = null;
  }

  let school = null;
  let e1 = null;
  const targetStatus = registration.status || 'trial';
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const registrationNumber = registration.registration_number || generateRegistrationNumber();
    const insertRow = {
      school_name: registration.school_name,
      registration_number: registrationNumber,
      school_type: registration.school_type,
      email: registration.school_email,
      phone: registration.school_phone,
      country: registration.country,
      region: registration.region,
      city: registration.city,
      address: registration.address,
      status: targetStatus,
    };
    if (hasMultiTenant) {
      if (registration.short_name) insertRow.short_name = registration.short_name;
      if (requestedSubdomain) insertRow.subdomain = requestedSubdomain;
      if (registration.logo_url) insertRow.logo_url = registration.logo_url;
      if (registration.banner_url) insertRow.banner_url = registration.banner_url;
      if (registration.description) insertRow.description = registration.description;
      if (Array.isArray(registration.educational_levels) && registration.educational_levels.length) {
        insertRow.educational_levels = registration.educational_levels;
      }
    }
    const result = await supabase.from('schools').insert(insertRow).select().single();
    school = result.data;
    e1 = result.error;
    if (!e1) break;
    // A caller-supplied number or explicitly chosen subdomain that collides must surface immediately.
    if (e1.code !== '23505' || registration.registration_number) break;
  }
  if (e1) throw Object.assign(new Error(`School creation failed: ${e1.message}`), { status: e1.code === '23505' ? 409 : 500 });

  const settingsPayload = {
    school_id: school.id,
    default_language: 'so',
    currency: 'SOS',
  };
  await supabase.from('school_settings').insert(settingsPayload);

  if (hasMultiTenant && requestedSubdomain) {
    const fqdn = `${requestedSubdomain}.${env.platformBaseDomain}`;
    await supabase.from('school_domains').upsert({
      school_id: school.id,
      domain: fqdn,
      domain_type: 'subdomain',
      is_primary: true,
      verification_status: 'verified',
      ssl_status: 'active',
      verified_at: new Date().toISOString(),
    }, { onConflict: 'domain' });

    const starter = buildDefaultWebsiteContent(school);
    await supabase.from('school_website_configs').upsert({
      school_id: school.id,
      status: 'published',
      draft_content: starter,
      published_snapshot: starter,
      published_at: new Date().toISOString(),
    }, { onConflict: 'school_id' });
    invalidateTenantCache(requestedSubdomain);
  }

  // System roles + permissions from defaults
  await ensureSchoolRoles(school.id);

  // Subscription
  let subError = null;
  if (plan) {
    const startDt = registration.subscription_start_date ? new Date(registration.subscription_start_date) : new Date();
    const trialEnd = registration.subscription_end_date
      ? new Date(registration.subscription_end_date)
      : new Date(startDt.getTime() + (plan.trial_days || 14) * 86400000);
    const { error } = await supabase.from('school_subscriptions').insert({
      school_id: school.id,
      plan_id: plan.id,
      status: targetStatus === 'active' ? 'active' : 'trial',
      billing_cycle: 'monthly',
      start_date: startDt.toISOString(),
      trial_end_date: targetStatus === 'active' ? null : trialEnd.toISOString(),
      end_date: trialEnd.toISOString(),
      grace_period_end: new Date(trialEnd.getTime() + (plan.grace_period_days || 7) * 86400000).toISOString(),
    });
    subError = error;
  }

  // Admin account: created with a password when supplied, otherwise invited through Supabase Auth.
  const canonicalOrigin = requestedSubdomain
    ? `https://${requestedSubdomain}.${env.platformBaseDomain}`
    : env.frontendUrl;
  const isLocalDev = env.nodeEnv !== 'production' && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(env.frontendUrl);
  const mailOrigin = (isLocalDev && requestedSubdomain) ? env.frontendUrl.replace(/\/$/, '') : canonicalOrigin;
  const devSub = (isLocalDev && requestedSubdomain) ? requestedSubdomain : null;
  const hasPassword = Boolean(registration.admin_password);
  let activationLink = null;
  let adminAuthUser = null;
  let handedPassword = null;
  const adminMetadata = { full_name: registration.admin_full_name, school_id: school.id, role: ROLE_NAMES.school_admin };
  const inviteRedirect = `${mailOrigin}/auth/accept-invite${devSub ? `?school=${encodeURIComponent(devSub)}` : ''}`;
  if (hasPassword) {
    const { data: created, error } = await supabase.auth.admin.createUser({
      email: registration.admin_email,
      password: registration.admin_password,
      email_confirm: true,
      user_metadata: adminMetadata,
    });
    if (error) {
      const duplicate = error.code === 'email_exists' || /already/i.test(error.message);
      if (!duplicate) throw Object.assign(new Error(`Admin account creation failed: ${error.message}`), { status: 500 });
      // A school wipe leaves its sign-in identities in Auth even after the membership is gone, so this
      // address may belong to an account nobody can reach. Take it over rather than refuse it forever.
      const reclaim = await reclaimIdentity({
        email: registration.admin_email,
        password: registration.admin_password,
        metadata: adminMetadata,
      });
      if (reclaim.status === 'failed') {
        throw Object.assign(new Error(`Admin account creation failed: ${reclaim.error}`), { status: 500 });
      }
      if (reclaim.status !== 'reclaimed') {
        throw Object.assign(new Error('An account with this administrator email already exists. Use a different email.'), { status: 409 });
      }
      adminAuthUser = reclaim.user;
    } else {
      adminAuthUser = created.user;
    }
  } else {
    const { data: inviteData, error: inviteError } = await supabase.auth.admin.generateLink({
      type: 'invite',
      email: registration.admin_email,
      options: {
        data: adminMetadata,
        redirectTo: inviteRedirect,
      },
    });
    if (inviteError) {
      const duplicate = inviteError.code === 'email_exists' || /already/i.test(inviteError.message);
      if (!duplicate) throw Object.assign(new Error(`Admin account creation failed: ${inviteError.message}`), { status: 500 });
      // GoTrue refuses a second invitation to an address it already knows, so a stranded identity can
      // never be activated by mail. Give it a password instead, exactly as a staff reset does.
      const generated = temporaryPassword();
      const reclaim = await reclaimIdentity({
        email: registration.admin_email,
        password: generated,
        metadata: adminMetadata,
        mustChangePassword: true,
      });
      if (reclaim.status === 'failed') {
        throw Object.assign(new Error(`Admin account creation failed: ${reclaim.error}`), { status: 500 });
      }
      if (reclaim.status !== 'reclaimed') {
        throw Object.assign(new Error('An account with this administrator email already exists. Use a different email.'), { status: 409 });
      }
      adminAuthUser = reclaim.user;
      handedPassword = generated;
    } else {
      adminAuthUser = inviteData.user;
      activationLink = inviteData?.properties?.action_link || inviteData?.confirmation_url || null;
    }
  }

  const usableNow = hasPassword || Boolean(handedPassword);
  const { data: adminMembership, error: e2 } = await supabase.from('school_users').insert({
    school_id: school.id,
    auth_user_id: adminAuthUser.id,
    full_name: registration.admin_full_name,
    email: registration.admin_email,
    phone: registration.admin_phone,
    status: usableNow ? 'active' : 'pending_verification',
    email_verified: usableNow,
  }).select().single();
  if (e2) throw Object.assign(new Error(`Admin membership failed: ${e2.message}`), { status: 500 });

  await assignRole(school.id, adminMembership.id, ROLE_NAMES.school_admin);

  let confirmationEmail = null;
  if (usableNow) {
    try {
      await setIssuedCredential(adminAuthUser.id, {
        schoolId: school.id, membershipId: adminMembership.id,
        password: registration.admin_password || handedPassword,
      });
    } catch { /* a missing vault key must not undo the school creation */ }

    // The administrator was created with a password, so nothing else would ever reach them:
    // this mail is how they learn the school exists, what to sign in with, and that the
    // address is theirs to confirm.
    confirmationEmail = await sendAccountConfirmation({
      template: 'school_account_confirmation',
      to: registration.admin_email,
      name: registration.admin_full_name,
      schoolName: school.school_name,
      role: 'School Administrator',
      loginEmail: registration.admin_email,
      password: registration.admin_password || handedPassword,
      membershipId: adminMembership.id,
      schoolId: school.id,
      baseUrl: mailOrigin,
      devSubdomain: devSub,
    });
  } else {
    try {
      const result = await sendMail({
        to: registration.admin_email,
        template: 'staff_invitation',
        variables: {
          user_name: registration.admin_full_name,
          school_name: school.school_name,
          role: 'School Administrator',
          invitation_link: activationLink || `${mailOrigin}/login${devSub ? `?school=${encodeURIComponent(devSub)}` : ''}`,
          expires_at: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10),
        },
      });
      confirmationEmail = { status: result?.sent ? 'sent' : 'logged', to: registration.admin_email };
    } catch (error) {
      confirmationEmail = { status: 'failed', reason: error.message, to: registration.admin_email };
    }
  }

  return {
    school,
    schoolUrl: canonicalOrigin,
    localPreviewUrl: devSub ? `${env.frontendUrl.replace(/\/$/, '')}/?school=${encodeURIComponent(devSub)}` : null,
    subscriptionError: subError,
    activationLink,
    temporaryAdminPassword: handedPassword,
    confirmationEmail,
  };
}

/** Creates the 17 system roles + their default permission grants for a school. Idempotent. */
export async function ensureSchoolRoles(schoolId) {
  const supabase = db();
  const { data: existing } = await supabase.from('school_roles').select('id, name').eq('school_id', schoolId);
  const existingByName = Object.fromEntries((existing || []).map((r) => [r.name, r.id]));

  const { data: perms } = await supabase.from('school_permissions').select('id, permission_key');
  const permByKey = Object.fromEntries((perms || []).map((p) => [p.permission_key, p.id]));

  for (const roleName of Object.values(ROLE_NAMES)) {
    let roleId = existingByName[roleName];
    if (!roleId) {
      const { data: created, error } = await supabase.from('school_roles').insert({
        school_id: schoolId, name: roleName, is_system_role: true,
        description: `System role: ${roleName.replace(/_/g, ' ')}`,
      }).select('id').single();
      if (error) throw new Error(`role seed failed: ${error.message}`);
      roleId = created.id;
    }
    const keys = DEFAULT_ROLE_PERMISSIONS[roleName] || new Set();
    const rows = [...keys].map((k) => permByKey[k]).filter(Boolean).map((pid) => ({
      school_id: schoolId, role_id: roleId, permission_id: pid,
    }));
    if (rows.length) {
      await supabase.from('school_role_permissions').upsert(rows, { onConflict: 'role_id,permission_id', ignoreDuplicates: true });
    }
  }
}

export async function assignRole(schoolId, schoolUserId, roleName) {
  const supabase = db();
  const { data: role } = await supabase.from('school_roles').select('id').eq('school_id', schoolId).eq('name', roleName).maybeSingle();
  if (!role) throw new Error(`Role not found: ${roleName}`);
  const { data: user } = await supabase.from('school_users').select('id').eq('id', schoolUserId).eq('school_id', schoolId).maybeSingle();
  if (!user) throw new Error('User not found in this school');
  await supabase.from('school_user_roles').upsert(
    { school_id: schoolId, user_id: schoolUserId, role_id: role.id },
    { onConflict: 'user_id,role_id' },
  );
}

export function derivePrimaryRole(auth) {
  // Order matters: most privileged first.
  const priority = ['school_admin', 'principal', 'vice_principal', 'registrar', 'exam_officer',
    'accountant', 'invigilator', 'teacher', 'librarian', 'hr_officer', 'receptionist',
    'discipline_officer', 'transport_officer', 'lab_assistant', 'parent', 'student', 'staff'];
  return auth.roles.find((r) => priority.includes(r)) || auth.roles[0] || 'staff';
}
