import { Router } from 'express';
import { z } from 'zod';
import { db, dbAnon, requireDb } from '../config/supabase.js';
import { env } from '../config/env.js';
import { authenticate, loadAuthContext } from '../middleware/auth.js';
import { ApiError } from '../middleware/error.js';
import { audit } from '../services/audit.js';
import { clearIssuedCredential } from '../services/credentialVault.js';
import { sendMail } from '../services/mailer.js';
import { derivePrimaryRole } from '../services/provisioning.js';
import { readSiteContent } from '../services/siteContent.js';
import { readConfirmToken } from '../services/accountEmails.js';
import { provisionStudentAccount, studentInitialPassword } from '../services/studentAccounts.js';
import { getIssuedCredential } from '../services/credentialVault.js';
import { checkTenantOperationalState } from '../middleware/rbac.js';

export const authRouter = Router();
export const publicRouter = Router();

/**
 * Enforces strict school membership on school subdomains while keeping existing
 * root platform authentication working seamlessly for Super Admins and school users.
 */
export async function validateLoginAgainstTenant(req, ctx) {
  if (req.tenant?.mode === 'unknown' || req.tenant?.mode === 'reserved') {
    throw new ApiError(403, 'Unknown or unavailable school domain.');
  }
  if (req.tenant?.mode === 'school' && req.tenant.school?.id) {
    if (ctx.type !== 'school' || ctx.schoolId !== req.tenant.school.id) {
      await audit({ auth: ctx, ip: req.ip, headers: req.headers }, {
        module: 'auth',
        action: 'cross_tenant_denied',
        status: 'failure',
        summary: `Cross-tenant sign-in blocked for host ${req.tenant.host}`,
      }).catch(() => {});
      throw new ApiError(403, 'This account does not belong to this school. Sign in at your own school portal.');
    }
  }
  if (ctx.type === 'school') {
    const blocked = checkTenantOperationalState(ctx);
    if (blocked) {
      throw new ApiError(blocked.status, blocked.error, blocked.details);
    }
  }
}

// ── Public: published pricing plans (landing page) ──────────────
publicRouter.get('/plans', async (req, res, next) => {
  try {
    // A scaffolded install has no database yet; the public site still renders its pricing section.
    if (!env.configured) return res.json({ data: [], configured: false });
    const { data: plans, error } = await requireDb().from('subscription_plans')
      .select('*').eq('status', 'published').order('sort_order');
    if (error) throw new ApiError(500, error.message);
    const { data: features } = await db().from('plan_features').select('plan_id, feature_key, enabled, limit_value');
    const byPlan = {};
    for (const f of features || []) (byPlan[f.plan_id] ||= []).push(f);
    res.json({ data: (plans || []).map((p) => ({ ...p, features: byPlan[p.id] || [] })), configured: true });
  } catch (e) { next(e); }
});

// ── Public: editable marketing copy and policies ────────────────
// Only the published page objects are exposed; missing pages fall back to the client defaults.
publicRouter.get('/content', async (req, res, next) => {
  try {
    if (!env.configured) return res.json({ data: {}, configured: false });
    const stored = await readSiteContent(requireDb());
    res.set('Cache-Control', 'public, max-age=30');
    res.json({
      data: Object.fromEntries(Object.entries(stored).map(([page, row]) => [page, row.content])),
      configured: true,
    });
  } catch (e) { next(e); }
});

// ── Public: school registration is disabled ─────────────────────
// Tenants are created only by a platform super admin from Platform → Schools.
publicRouter.post('/school-registrations', (req, res, next) => {
  next(new ApiError(403, 'Self-service school registration is disabled. A platform super admin creates every school.'));
});

// ── Auth ────────────────────────────────────────────────────────
authRouter.post('/login', async (req, res, next) => {
  try {
    const { email, password } = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
    const anon = dbAnon();
    if (!anon) throw new ApiError(503, 'Server not configured');
    const { data, error } = await anon.auth.signInWithPassword({ email, password });
    if (error) {
      await audit({ auth: null, ip: req.ip }, { module: 'auth', action: 'login', status: 'failure', summary: `Failed login for ${email}` });
      throw new ApiError(401, error.message === 'Invalid login credentials' ? 'Invalid email or password' : error.message);
    }
    const user = data.user;
    const ctx = await loadAuthContext(user);
    if (!ctx) throw new ApiError(403, 'This account is not activated yet. Use the invitation link sent to your email, or contact your school administrator.');
    await validateLoginAgainstTenant(req, ctx);
    const verifiedTotp = (user.factors || []).find((f) => f.factor_type === 'totp' && f.status === 'verified');
    if (verifiedTotp) {
      const chalRes = await fetch(`${env.supabaseUrl}/auth/v1/factors/${verifiedTotp.id}/challenge`, {
        method: 'POST',
        headers: { apikey: env.supabaseAnonKey, Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
      });
      const chal = await chalRes.json().catch(() => ({}));
      if (!chalRes.ok || !chal?.id) throw new ApiError(500, chal?.msg || 'Could not start 2FA challenge');
      return res.json({
        data: {
          mfaRequired: true,
          factorId: verifiedTotp.id,
          challengeId: chal.id,
          mfaToken: data.session.access_token,
        },
      });
    }
    await audit({ auth: ctx, ip: req.ip, headers: req.headers }, { module: 'auth', action: 'login', summary: 'Signed in' });
    res.json({ data: { tokens: { accessToken: data.session.access_token, refreshToken: data.session.refresh_token }, profile: publicProfile(ctx) } });
  } catch (e) { next(e); }
});

// Students have no email address: they sign in with their student ID, which is also the password
// assigned at admission. The derived GoTrue address never leaves the server.
authRouter.post('/student-login', async (req, res, next) => {
  try {
    const { student_id, password } = z.object({
      student_id: z.string().trim().min(2).max(64),
      password: z.string().min(1).max(128),
    }).parse(req.body);
    const anon = dbAnon();
    if (!anon) throw new ApiError(503, 'Server not configured');
    const supabase = requireDb();

    const wanted = [...new Set([student_id, student_id.toUpperCase(), student_id.toLowerCase()])];
    let stuQuery = supabase.from('students')
      .select('id, school_id, admission_number, first_name, middle_name, last_name, full_name, user_id, status')
      .in('admission_number', wanted).limit(5);
    if (req.tenant?.mode === 'school' && req.tenant.school?.id) {
      stuQuery = stuQuery.eq('school_id', req.tenant.school.id);
    }
    const { data: students } = await stuQuery;
    // Lazy-provision active students whose login identity hasn't been created yet
    // when they sign in with their initial student-ID password.
    for (const s of students || []) {
      if (s.user_id || s.status !== 'active') continue;
      const expectedInit = studentInitialPassword(s.admission_number);
      if (password === expectedInit || password.toUpperCase() === expectedInit.toUpperCase()) {
        try {
          const prov = await provisionStudentAccount(s, { schoolId: s.school_id, initialPassword: expectedInit });
          if (prov?.membershipId) s.user_id = prov.membershipId;
        } catch { /* fall through */ }
      }
    }
    const candidates = (students || []).filter((s) => s.user_id);
    let session = null;
    if (candidates.length) {
      const { data: members } = await supabase.from('school_users')
        .select('id, school_id, email, status, auth_user_id')
        .in('id', candidates.map((s) => s.user_id))
        .eq('status', 'active');
      const matches = [];
      for (const member of members || []) {
        if (!member.email) continue;
        const student = candidates.find((s) => s.user_id === member.id) || null;
        const admission = student?.admission_number || student_id;
        const initialPassword = studentInitialPassword(admission);
        // Student-ID first-password convention: the initial password is the student ID
        // (padded to GoTrue's minimum for unusually short legacy IDs).
        const passwordAttempts = [...new Set([password, ...(password === admission || password === initialPassword ? [initialPassword] : [])])];
        let authData = null;
        for (const attemptPassword of passwordAttempts) {
          const attempt = await anon.auth.signInWithPassword({ email: member.email, password: attemptPassword });
          if (!attempt.error && attempt.data?.session) { authData = attempt.data; break; }
        }
        // Self-heal accounts where provisioning recorded the student-ID password but
        // GoTrue's stored password drifted. Only repair an untouched, system-issued
        // account whose sealed credential proves the student-ID password was issued.
        if (!authData && member.auth_user_id && (password === admission || password === initialPassword)) {
          const issued = await getIssuedCredential(member.auth_user_id, {
            schoolId: member.school_id || student?.school_id || null,
            membershipId: member.id,
          }).catch(() => null);
          if (issued?.password === password || issued?.password === initialPassword || issued?.password === admission) {
            const { error: resetError } = await supabase.auth.admin.updateUserById(member.auth_user_id, {
              password: initialPassword,
              email_confirm: true,
            });
            if (!resetError) {
              const retry = await anon.auth.signInWithPassword({ email: member.email, password: initialPassword });
              if (!retry.error && retry.data?.session) authData = retry.data;
            }
          }
        }
        if (authData) matches.push(authData);
      }
      // Admission numbers are only unique per school, so two schools can mint the same ID.
      // Never guess a tenant when the credentials fit more than one student.
      if (matches.length > 1) {
        throw new ApiError(409, 'This student ID exists at more than one school. Ask your school office for help signing in.');
      }
      session = matches[0] || null;
    }
    if (!session) {
      await audit({ auth: null, ip: req.ip }, {
        module: 'auth', action: 'login', status: 'failure', summary: `Failed student-ID login for ${student_id}`,
      });
      throw new ApiError(401, 'Invalid student ID or password.');
    }

    const ctx = await loadAuthContext(session.user);
    if (!ctx) throw new ApiError(403, 'This student account is not active. Contact your school administrator.');
    await validateLoginAgainstTenant(req, ctx);
    const verifiedTotp = (session.user.factors || []).find((f) => f.factor_type === 'totp' && f.status === 'verified');
    if (verifiedTotp) {
      const chalRes = await fetch(`${env.supabaseUrl}/auth/v1/factors/${verifiedTotp.id}/challenge`, {
        method: 'POST',
        headers: { apikey: env.supabaseAnonKey, Authorization: `Bearer ${session.session.access_token}`, 'Content-Type': 'application/json' },
      });
      const chal = await chalRes.json().catch(() => ({}));
      if (!chalRes.ok || !chal?.id) throw new ApiError(500, chal?.msg || 'Could not start 2FA challenge');
      return res.json({
        data: {
          mfaRequired: true,
          factorId: verifiedTotp.id,
          challengeId: chal.id,
          mfaToken: session.session.access_token,
        },
      });
    }
    await audit({ auth: ctx, ip: req.ip, headers: req.headers }, { module: 'auth', action: 'login', summary: 'Signed in with student ID' });
    res.json({
      data: {
        tokens: { accessToken: session.session.access_token, refreshToken: session.session.refresh_token },
        profile: publicProfile(ctx),
      },
    });
  } catch (e) { next(e); }
});

authRouter.post('/mfa/verify-login', async (req, res, next) => {
  try {
    const { mfaToken, factorId, challengeId, code } = z.object({
      mfaToken: z.string().min(10),
      factorId: z.string().uuid(),
      challengeId: z.string().uuid(),
      code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code.'),
    }).parse(req.body);
    if (!env.supabaseUrl || !env.supabaseAnonKey) throw new ApiError(503, 'Server not configured');
    const verifyRes = await fetch(`${env.supabaseUrl}/auth/v1/factors/${factorId}/verify`, {
      method: 'POST',
      headers: { apikey: env.supabaseAnonKey, Authorization: `Bearer ${mfaToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge_id: challengeId, code }),
    });
    const verified = await verifyRes.json().catch(() => ({}));
    if (!verifyRes.ok || !verified?.access_token || !verified?.user) {
      throw new ApiError(401, verified?.msg || verified?.error_description || 'Invalid verification code.');
    }
    const ctx = await loadAuthContext(verified.user);
    if (!ctx) throw new ApiError(403, 'Account is not active.');
    await validateLoginAgainstTenant(req, ctx);
    await audit({ auth: ctx, ip: req.ip, headers: req.headers }, { module: 'auth', action: 'login', summary: 'Signed in (2FA verified)' });
    res.json({
      data: {
        tokens: { accessToken: verified.access_token, refreshToken: verified.refresh_token },
        profile: publicProfile(ctx),
      },
    });
  } catch (e) { next(e); }
});

authRouter.post('/refresh', async (req, res, next) => {
  try {
    const { refreshToken } = z.object({ refreshToken: z.string().min(10) }).parse(req.body);
    const anon = dbAnon();
    if (!anon) throw new ApiError(503, 'Server not configured');
    const { data, error } = await anon.auth.refreshSession({ refresh_token: refreshToken });
    if (error || !data?.session) throw new ApiError(401, 'Session expired. Please sign in again.');
    const ctx = await loadAuthContext(data.session.user);
    res.json({
      data: {
        tokens: { accessToken: data.session.access_token, refreshToken: data.session.refresh_token },
        profile: publicProfile(ctx),
      },
    });
  } catch (e) { next(e); }
});

authRouter.post('/logout', authenticate, async (req, res, next) => {
  try {
    await audit(req, { module: 'auth', action: 'logout', summary: 'Signed out' });
    res.json({ data: { ok: true } });
  } catch (e) { next(e); }
});

authRouter.get('/me', authenticate, async (req, res) => {
  res.json({ data: publicProfile(req.auth) });
});

// PKCE: exchange the code from the emailed redirect for a session.
authRouter.post('/exchange-code', async (req, res, next) => {
  try {
    const { code } = z.object({ code: z.string().min(10) }).parse(req.body);
    const anon = dbAnon();
    if (!anon) throw new ApiError(503, 'Server not configured');
    const { data, error } = await anon.auth.exchangeCodeForSession(code);
    if (error) throw new ApiError(400, error.message);
    res.json({ data: { tokens: { accessToken: data.session.access_token, refreshToken: data.session.refresh_token } } });
  } catch (e) { next(e); }
});

// Account confirmation: the link in the "your account was created" email proves the address is
// reachable. The token is signed by the platform, so this endpoint is public and needs no session.
authRouter.post('/confirm-email', async (req, res, next) => {
  try {
    const { token } = z.object({ token: z.string().min(10) }).parse(req.body);
    const link = readConfirmToken(token);
    if (!link) throw new ApiError(400, 'This confirmation link is invalid or has expired. Ask your administrator to send it again.');
    const supabase = requireDb();
    const { data: membership } = await supabase
      .from('school_users')
      .select('id, auth_user_id, full_name, email, school_id, status, email_verified')
      .eq('id', link.membershipId).eq('school_id', link.schoolId).maybeSingle();
    if (!membership) throw new ApiError(400, 'That account no longer exists.');

    // A pending membership cannot sign in, so confirming the address is what unlocks the account.
    const { data: updated } = await supabase.from('school_users')
      .update({
        email_verified: true,
        ...(membership.status === 'pending_verification' ? { status: 'active' } : {}),
      })
      .eq('id', membership.id).eq('school_id', link.schoolId)
      .select('full_name, email').maybeSingle();
    if (!updated) throw new ApiError(500, 'Could not record the confirmation. Please try again.');

    // GoTrue keeps its own flag on the address; a confirmed identity is never asked to re-confirm.
    if (membership.auth_user_id && !membership.email_verified) {
      await supabase.auth.admin.updateUserById(membership.auth_user_id, { email_confirm: true })
        .catch((error) => req.log?.warn({ err: error }, 'auth email confirmation could not be mirrored'));
    }

    const { data: school } = await supabase.from('schools')
      .select('school_name').eq('id', link.schoolId).maybeSingle();
    await audit(req, {
      module: 'auth', action: 'confirmed', recordId: membership.id,
      summary: `${updated.email} confirmed this school account`,
    });
    res.json({
      data: {
        fullName: updated.full_name,
        email: updated.email,
        schoolName: school?.school_name || null,
        alreadyConfirmed: membership.email_verified === true,
      },
    });
  } catch (e) { next(e); }
});

// Invitation verification: backend redeems GoTrue invite/magiclink token server-side.
authRouter.post('/verify-invitation', async (req, res, next) => {
  try {
    const { token } = z.object({ token: z.string().min(10) }).parse(req.body);
    const supabase = requireDb();
    const res2 = await fetch(
      `${env.supabaseUrl}/auth/v1/verify?type=invite&token=${encodeURIComponent(token)}`,
      { headers: { apikey: env.supabaseAnonKey, Authorization: `Bearer ${env.supabaseServiceRoleKey}` } },
    );
    const payload = await res2.json().catch(() => null);
    if (!res2.ok || !payload?.access_token) {
      throw new ApiError(400, payload?.error_description || payload?.msg || 'Invitation link is invalid or has expired');
    }
    // Activate pending membership
    const { data: pu } = await supabase.auth.getUser(payload.access_token);
    const { data: membership } = await supabase.from('school_users')
      .update({ status: 'active', email_verified: true })
      .eq('auth_user_id', pu.user.id).select('id, full_name, school_id').maybeSingle();
    if (membership) {
      await sendMail({
        to: pu.user.email,
        template: 'staff_invitation',
        variables: {
          user_name: membership.full_name, school_name: 'your school', role: 'staff member',
          invitation_link: `${env.frontendUrl}/login`, expires_at: '—',
        },
      }).catch(() => {});
    }
    res.json({ data: { tokens: { accessToken: payload.access_token, refreshToken: payload.refresh_token } } });
  } catch (e) { next(e); }
});

// Set/rotate password with a valid bearer session (used after invite + after recovery + Account & Security).
authRouter.post('/update-password', authenticate, async (req, res, next) => {
  try {
    const { password, current_password } = z.object({
      password: z.string().min(8).max(128),
      current_password: z.string().min(1).max(128).optional(),
    }).parse(req.body);
    const anon = dbAnon();
    if (!anon) throw new ApiError(503, 'Server not configured');
    const admin = requireDb().auth.admin;
    // authenticate() already verified this bearer token with GoTrue, so the user may rotate
    // their own password; adding the flag in the same call keeps app_metadata atomic.
    const { data: current } = await admin.getUserById(req.auth.authUserId);
    const email = current?.user?.email || null;
    if (current_password !== undefined) {
      if (!email) throw new ApiError(400, 'Cannot verify current password for this account.');
      const { error: verifyErr } = await anon.auth.signInWithPassword({ email, password: current_password });
      if (verifyErr) throw new ApiError(400, 'Current password is incorrect.');
    }
    const { error } = await admin.updateUserById(req.auth.authUserId, {
      password,
      app_metadata: { must_change_password: false },
    });
    if (error) throw new ApiError(400, error.message);
    // The password just became the owner's own secret; any issued copy must stop being readable.
    try { await clearIssuedCredential(req.auth.authUserId); } catch { /* best effort */ }
    await audit(req, { module: 'auth', action: 'updated', summary: 'Changed Password' });
    // GoTrue revokes the old session when the password changes; mint a fresh one so the
    // user stays signed in instead of being bounced back to the login screen.
    let tokens = null;
    if (email) {
      const { data: signed } = await anon.auth.signInWithPassword({ email, password });
      if (signed?.session) {
        tokens = { accessToken: signed.session.access_token, refreshToken: signed.session.refresh_token };
      }
    }
    res.json({ data: { ok: true, tokens } });
  } catch (e) { next(e); }
});

function publicProfile(auth) {
  if (!auth) return null;
  const dashboardRoute = auth.type === 'platform'
    ? (auth.isSuperAdmin ? '/super-admin' : '/platform-support')
    : roleRoute(derivePrimaryRole(auth));
  return {
    type: auth.type,
    // `id` mirrors `userId` (school_users.id / platform_users.id) so clients can read either.
    id: auth.userId,
    userId: auth.userId,
    fullName: auth.fullName,
    email: auth.email,
    phone: auth.phone || null,
    // Profile photo for accounts; null falls back to rendered initials.
    avatarUrl: auth.avatarUrl || null,
    preferences: auth.preferences || null,
    mustChangePassword: Boolean(auth.mustChangePassword),
    roles: auth.roles,
    primaryRole: auth.type === 'school' ? derivePrimaryRole(auth) : (auth.isSuperAdmin ? 'super_admin' : 'platform_support'),
    permissions: [...auth.permissions],
    features: auth.features || {},
    dashboardRoute,
    school: auth.school || null,
    subscription: auth.subscription ? {
      id: auth.subscription.id, status: auth.subscription.status,
      billing_cycle: auth.subscription.billing_cycle, end_date: auth.subscription.end_date,
      trial_end_date: auth.subscription.trial_end_date,
      plan: auth.subscription.plan ? {
        id: auth.subscription.plan.id, name: auth.subscription.plan.name,
        max_students: auth.subscription.plan.max_students, max_staff: auth.subscription.plan.max_staff,
        max_storage_mb: auth.subscription.plan.max_storage_mb,
      } : null,
      features: auth.subscription.features || {},
    } : null,
  };
}

const ROLE_ROUTES = {
  school_admin: '/school-admin', principal: '/principal', vice_principal: '/vice-principal',
  registrar: '/registrar', teacher: '/teacher', accountant: '/accountant',
  exam_officer: '/exam-officer', invigilator: '/invigilator', student: '/student',
  parent: '/parent', librarian: '/staff/librarian', hr_officer: '/staff/hr',
  receptionist: '/staff/reception', discipline_officer: '/staff/discipline',
  transport_officer: '/staff/transport', lab_assistant: '/staff/lab', staff: '/staff',
};
export function roleRoute(role) { return ROLE_ROUTES[role] || '/staff'; }
