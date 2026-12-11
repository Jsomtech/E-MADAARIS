import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { dbAnon, requireDb } from '../config/supabase.js';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { audit, parseUserAgent } from '../services/audit.js';
import { syncLinkedStudentPhoto } from '../services/studentPhotos.js';
import { IMAGE_MIME, sniffImage } from '../core/images.js';
import { NOTIFICATION_CATEGORIES } from '../services/notify.js';
import { timetableMgmtSchemaReady } from '../services/schemaSupport.js';

/**
 * Self-service Account & Security API (`/api/v1/account/*`).
 * Always scoped strictly to the authenticated caller (`req.auth.userId` / `req.auth.authUserId`).
 */
export const accountSecurityRouter = Router();

const AVATAR_BUCKET = 'staff-avatars';
const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const AVATAR_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: AVATAR_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = AVATAR_MIMES.includes(file.mimetype);
    cb(ok ? null : new ApiError(400, 'Profile photo must be a JPG, PNG or WebP image.'), ok);
  },
});

let avatarBucketPromise = null;
async function ensureAvatarBucket(supabase) {
  if (!avatarBucketPromise) {
    avatarBucketPromise = (async () => {
      const { data: buckets, error } = await supabase.storage.listBuckets();
      if (error) throw new ApiError(502, `Storage is not reachable: ${error.message}`);
      if (!(buckets || []).some((b) => b.name === AVATAR_BUCKET)) {
        const { error: createError } = await supabase.storage.createBucket(AVATAR_BUCKET, {
          public: true, fileSizeLimit: AVATAR_MAX_BYTES,
        });
        if (createError && !/already exists/i.test(createError.message)) throw new ApiError(502, createError.message);
      }
    })().catch((error) => { avatarBucketPromise = null; throw error; });
  }
  return avatarBucketPromise;
}

function publicPathFromUrl(url, bucket) {
  const marker = `/object/public/${bucket}/`;
  const index = String(url || '').indexOf(marker);
  if (index === -1) return null;
  return decodeURIComponent(String(url).slice(index + marker.length).split('?')[0]);
}

/** Derives a concise, honest location string from school city/country or request IP. */
export function formatLocationLabel(school, ipAddress) {
  const place = [school?.city, school?.country].filter(Boolean).join(', ');
  if (place) return place;
  const ip = String(ipAddress || '').replace(/^::ffff:/, '').trim();
  if (!ip || ip === '127.0.0.1' || ip === '::1') return 'Local Network';
  return ip;
}

export function formatActivityRow(row, school) {
  const meta = row.metadata || {};
  return {
    id: row.id,
    created_at: row.created_at,
    action: row.action,
    module: row.module,
    summary: row.summary || `${row.action} ${row.module}`,
    status: row.status || 'success',
    device: meta.device || (meta.user_agent ? parseUserAgent(meta.user_agent) : 'Web Browser'),
    location: formatLocationLabel(school, row.ip_address),
  };
}

function isStudentAccount(auth) {
  const roles = auth?.roles || [];
  const isStudentEmail = /@students\.e-madaaris\.local$/i.test(auth?.email || '');
  const hasStaffRole = roles.some((r) => [
    'school_admin', 'super_admin', 'principal', 'vice_principal', 'registrar',
    'teacher', 'accountant', 'librarian', 'hr', 'reception', 'discipline',
    'transport', 'lab', 'exam_officer', 'invigilator', 'staff',
  ].includes(r));
  return auth?.type === 'school' && !hasStaffRole && (
    auth?.primaryRole === 'student'
    || isStudentEmail
    || (roles.includes('student') && roles.length === 1)
  );
}

/**
 * Prevents the sole active administrator of a school or platform from deactivating themselves
 * and locking out the entire tenant/platform.
 */
export async function checkSoleAdminLockout(supabase, auth) {
  if (auth.type === 'platform' && auth.isSuperAdmin) {
    const { data: roleRow } = await supabase.from('platform_roles')
      .select('id').eq('name', 'super_admin').maybeSingle();
    if (!roleRow?.id) return;
    const { data: links } = await supabase.from('platform_user_roles')
      .select('user_id, platform_users!inner(id, status)')
      .eq('role_id', roleRow.id)
      .eq('platform_users.status', 'active')
      .limit(10);
    const others = (links || []).filter((r) => r.user_id !== auth.userId);
    if (others.length === 0) {
      throw new ApiError(409, 'You are the only active platform super administrator and cannot deactivate your account.');
    }
    return;
  }

  if (auth.type === 'school' && (auth.roles || []).includes('school_admin')) {
    const { data: roleRow } = await supabase.from('school_roles')
      .select('id').eq('school_id', auth.schoolId).eq('name', 'school_admin').maybeSingle();
    if (!roleRow?.id) return;
    const { data: links } = await supabase.from('school_user_roles')
      .select('user_id, school_users!inner(id, status)')
      .eq('school_id', auth.schoolId)
      .eq('role_id', roleRow.id)
      .eq('school_users.status', 'active')
      .limit(10);
    const others = (links || []).filter((r) => r.user_id !== auth.userId);
    if (others.length === 0) {
      throw new ApiError(409, 'You are the only active School Administrator in this school. Assign another admin before deactivating.');
    }
  }
}

async function loadRoleContext(supabase, auth) {
  const schoolName = auth.school?.school_name || 'E-MADAARIS';
  if (auth.type === 'platform') {
    return {
      mode: 'platform',
      slots: [
        { label: 'Role', value: (auth.roles || []).map((r) => r.replace(/_/g, ' ')).join(', ') || 'Platform Operator' },
        { label: 'Workspace', value: 'Platform Console' },
        { label: 'Status', value: 'Active' },
      ],
    };
  }

  const roles = auth.roles || [];
  if (roles.includes('teacher')) {
    const hasNewTt = await timetableMgmtSchemaReady().catch(() => false);
    const [assignRes, homeroomRes, legacyTtRes, pubTtRes] = await Promise.all([
      supabase.from('teacher_assignments')
        .select('classes(id, name), subjects(id, name)')
        .eq('school_id', auth.schoolId).eq('school_user_id', auth.userId).limit(200),
      supabase.from('classes')
        .select('id, name')
        .eq('school_id', auth.schoolId).eq('teacher_id', auth.userId).limit(50),
      supabase.from('timetable_entries')
        .select('classes(id, name), subjects(id, name)')
        .eq('school_id', auth.schoolId).eq('teacher_id', auth.userId).limit(300),
      hasNewTt
        ? supabase.from('timetable_lessons')
          .select('classes(id, name), subjects(id, name), timetables!inner(status)')
          .eq('school_id', auth.schoolId).eq('teacher_id', auth.userId).eq('timetables.status', 'published').limit(300)
        : Promise.resolve({ data: [] }),
    ]);

    const subjects = new Set();
    const classNames = new Set();
    for (const r of [...(assignRes.data || []), ...(legacyTtRes.data || []), ...(pubTtRes.data || [])]) {
      if (r.subjects?.name) subjects.add(r.subjects.name);
      if (r.classes?.name) classNames.add(r.classes.name);
    }
    for (const c of homeroomRes.data || []) {
      if (c.name) classNames.add(c.name);
    }
    const subjList = [...subjects];
    const clsList = [...classNames];
    return {
      mode: 'teacher',
      subjects: subjList,
      classes: clsList,
      slots: [
        { label: 'Subject', value: subjList.length ? (subjList.length > 2 ? `${subjList.slice(0, 2).join(', ')} +${subjList.length - 2}` : subjList.join(', ')) : 'All Subjects' },
        { label: 'Classes', value: clsList.length ? (clsList.length > 2 ? `${clsList.slice(0, 2).join(', ')} +${clsList.length - 2}` : clsList.join(', ')) : 'No Classes' },
        { label: 'School', value: schoolName },
      ],
    };
  }

  if (roles.includes('student')) {
    const { data: stu } = await supabase.from('students')
      .select('admission_number, classes(name), sections(name)')
      .eq('school_id', auth.schoolId).eq('user_id', auth.userId).maybeSingle();
    const classLabel = stu?.classes?.name ? `${stu.classes.name}${stu.sections?.name ? ` (${stu.sections.name})` : ''}` : 'Student';
    return {
      mode: 'student',
      slots: [
        { label: 'Student ID', value: stu?.admission_number || '—' },
        { label: 'Class', value: classLabel },
        { label: 'School', value: schoolName },
      ],
    };
  }

  const primary = (auth.roles || [])[0] || 'staff';
  return {
    mode: 'staff',
    slots: [
      { label: 'Role', value: primary.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()) },
      { label: 'Status', value: 'Active' },
      { label: 'School', value: schoolName },
    ],
  };
}

accountSecurityRouter.get('/overview', async (req, res, next) => {
  try {
    const supabase = requireDb();
    const isSchool = req.auth.type === 'school';
    const [
      authUserRes,
      settingsRes,
      prefsRes,
      activityRes,
      pushCountRes,
      context,
    ] = await Promise.all([
      supabase.auth.admin.getUserById(req.auth.authUserId),
      isSchool
        ? supabase.from('school_settings').select('timezone, default_language').eq('school_id', req.auth.schoolId).maybeSingle()
        : Promise.resolve({ data: null }),
      isSchool
        ? supabase.from('notification_preferences').select('category, in_app, email').eq('school_id', req.auth.schoolId).eq('school_user_id', req.auth.userId).limit(50)
        : Promise.resolve({ data: [] }),
      (() => {
        let q = supabase.from('audit_logs')
          .select('id, action, module, summary, status, ip_address, metadata, created_at')
          .eq('user_id', req.auth.userId)
          .order('created_at', { ascending: false })
          .limit(10);
        if (isSchool) q = q.eq('school_id', req.auth.schoolId);
        return q;
      })(),
      supabase.from('push_tokens')
        .select('id', { count: 'exact', head: true })
        .eq('user_type', req.auth.type)
        .eq('user_id', req.auth.userId),
      loadRoleContext(supabase, req.auth),
    ]);

    const authUser = authUserRes?.data?.user || null;
    const savedMetaPrefs = authUser?.user_metadata?.preferences || {};
    const factors = (authUser?.factors || []).filter((f) => f.status === 'verified');

    const savedEmailMap = new Map((prefsRes.data || []).map((r) => [r.category, r.email]));
    const emailEnabled = savedEmailMap.size > 0
      ? [...savedEmailMap.values()].some(Boolean)
      : false;

    const activity = (activityRes.data || []).map((r) => formatActivityRow(r, req.auth.school));

    res.json({
      data: {
        profile: {
          userId: req.auth.userId,
          type: req.auth.type,
          fullName: req.auth.fullName,
          email: req.auth.email,
          phone: req.auth.phone || null,
          avatarUrl: req.auth.avatarUrl || authUser?.user_metadata?.avatar_url || null,
          roles: req.auth.roles || [],
          schoolName: req.auth.school?.school_name || null,
          schoolLocation: [req.auth.school?.city, req.auth.school?.country].filter(Boolean).join(', ') || null,
          mustChangePassword: Boolean(req.auth.mustChangePassword),
        },
        context,
        security: {
          twoFactorEnabled: factors.length > 0,
          factors: factors.map((f) => ({
            id: f.id,
            factor_type: f.factor_type,
            friendly_name: f.friendly_name || 'Authenticator App',
            created_at: f.created_at,
          })),
          emailNotificationsEnabled: emailEnabled,
          pushDevicesCount: pushCountRes.count || 0,
        },
        preferences: {
          language: savedMetaPrefs.language || settingsRes.data?.default_language || 'en',
          theme: savedMetaPrefs.theme || 'auto',
          timezone: savedMetaPrefs.timezone || settingsRes.data?.timezone || 'Africa/Mogadishu',
        },
        activity,
      },
    });
  } catch (e) { next(e); }
});

accountSecurityRouter.patch('/profile', async (req, res, next) => {
  try {
    const isStudent = isStudentAccount(req.auth);
    const body = z.object({
      full_name: z.string().trim().min(2).max(120).optional(),
      phone: z.string().trim().max(32).nullable().optional(),
    }).parse(req.body);

    const patch = {};
    if (body.full_name !== undefined && !isStudent) patch.full_name = body.full_name;
    if (body.phone !== undefined) patch.phone = body.phone || null;
    if (!Object.keys(patch).length) {
      throw new ApiError(400, isStudent ? 'Students can update their phone number only.' : 'No profile changes provided.');
    }

    const supabase = requireDb();
    const table = req.auth.type === 'platform' ? 'platform_users' : 'school_users';
    let q = supabase.from(table).update(patch).eq('id', req.auth.userId);
    if (req.auth.type === 'school') q = q.eq('school_id', req.auth.schoolId);
    const { data, error } = await q.select('id, full_name, phone').maybeSingle();
    if (error) throw new ApiError(500, error.message);

    await audit(req, { module: 'account', action: 'profile_updated', recordId: req.auth.userId, summary: 'Updated Profile Information' });
    res.json({ data });
  } catch (e) { next(e); }
});

accountSecurityRouter.post('/avatar', avatarUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw new ApiError(400, 'Attach a profile photo.');
    const ext = sniffImage(req.file.buffer);
    if (!ext) throw new ApiError(400, 'That file is not a valid JPG, PNG, or WebP image.');
    const supabase = requireDb();
    await ensureAvatarBucket(supabase);

    const folder = req.auth.type === 'school' ? req.auth.schoolId : 'platform';
    const path = `${folder}/${req.auth.userId}-${randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from(AVATAR_BUCKET).upload(path, req.file.buffer, {
      contentType: IMAGE_MIME[ext], cacheControl: '31536000', upsert: false,
    });
    if (uploadError) throw new ApiError(502, `Photo upload failed: ${uploadError.message}`);
    const { data: pub } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);

    let previousUrl = req.auth.avatarUrl || null;
    if (req.auth.type === 'school') {
      const { error } = await supabase.from('school_users')
        .update({ avatar_url: pub.publicUrl, updated_at: new Date().toISOString() })
        .eq('id', req.auth.userId).eq('school_id', req.auth.schoolId);
      if (error) throw new ApiError(500, error.message);
      await syncLinkedStudentPhoto(supabase, {
        schoolId: req.auth.schoolId,
        userId: req.auth.userId,
        url: pub.publicUrl,
      });
    } else {
      const { data: cur } = await supabase.auth.admin.getUserById(req.auth.authUserId);
      const prevMeta = cur?.user?.user_metadata || {};
      previousUrl = prevMeta.avatar_url || null;
      const { error } = await supabase.auth.admin.updateUserById(req.auth.authUserId, {
        user_metadata: { ...prevMeta, avatar_url: pub.publicUrl },
      });
      if (error) throw new ApiError(500, error.message);
    }

    const oldPath = publicPathFromUrl(previousUrl, AVATAR_BUCKET);
    if (oldPath && oldPath !== path) {
      try { await supabase.storage.from(AVATAR_BUCKET).remove([oldPath]); } catch { /* best effort */ }
    }
    await audit(req, { module: 'account', action: 'avatar_updated', recordId: req.auth.userId, summary: 'Updated Profile Photo' });
    res.status(201).json({ data: { url: pub.publicUrl } });
  } catch (e) { next(e); }
});

accountSecurityRouter.patch('/preferences', async (req, res, next) => {
  try {
    const body = z.object({
      language: z.enum(['en', 'so']).optional(),
      theme: z.enum(['auto', 'light', 'dark']).optional(),
      timezone: z.string().trim().min(2).max(64).optional(),
    }).parse(req.body);
    if (!Object.keys(body).length) throw new ApiError(400, 'No preferences provided.');

    const supabase = requireDb();
    const { data: cur, error: getErr } = await supabase.auth.admin.getUserById(req.auth.authUserId);
    if (getErr) throw new ApiError(500, getErr.message);
    const meta = cur?.user?.user_metadata || {};
    const merged = { ...(meta.preferences || {}), ...body };

    const { error } = await supabase.auth.admin.updateUserById(req.auth.authUserId, {
      user_metadata: { ...meta, preferences: merged },
    });
    if (error) throw new ApiError(500, error.message);

    await audit(req, { module: 'account', action: 'preferences_updated', recordId: req.auth.userId, summary: 'Updated Preferences' });
    res.json({ data: merged });
  } catch (e) { next(e); }
});

accountSecurityRouter.put('/email-notifications', async (req, res, next) => {
  try {
    if (req.auth.type !== 'school') {
      throw new ApiError(400, 'Email notification preferences apply to school accounts.');
    }
    const { enabled } = z.object({ enabled: z.boolean() }).parse(req.body);
    const supabase = requireDb();

    const { data: existing } = await supabase.from('notification_preferences')
      .select('category, in_app, push')
      .eq('school_id', req.auth.schoolId).eq('school_user_id', req.auth.userId).limit(50);
    const prevByCat = new Map((existing || []).map((r) => [r.category, r]));

    const rows = NOTIFICATION_CATEGORIES.map((category) => ({
      school_id: req.auth.schoolId,
      school_user_id: req.auth.userId,
      category,
      in_app: prevByCat.get(category)?.in_app ?? true,
      email: enabled,
    }));
    const { error } = await supabase.from('notification_preferences')
      .upsert(rows, { onConflict: 'school_user_id,category' });
    if (error) throw new ApiError(500, error.message);

    await audit(req, {
      module: 'account', action: 'preferences_updated', recordId: req.auth.userId,
      summary: enabled ? 'Enabled Email Notifications' : 'Disabled Email Notifications',
    });
    res.json({ data: { enabled } });
  } catch (e) { next(e); }
});

accountSecurityRouter.get('/activity', async (req, res, next) => {
  try {
    const q = z.object({
      limit: z.coerce.number().int().min(1).max(50).default(25),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);

    const supabase = requireDb();
    let query = supabase.from('audit_logs')
      .select('id, action, module, summary, status, ip_address, metadata, created_at', { count: 'exact' })
      .eq('user_id', req.auth.userId)
      .order('created_at', { ascending: false })
      .range(q.offset, q.offset + q.limit - 1);
    if (req.auth.type === 'school') query = query.eq('school_id', req.auth.schoolId);

    const { data, error, count } = await query;
    if (error) throw new ApiError(500, error.message);
    res.json({
      data: (data || []).map((r) => formatActivityRow(r, req.auth.school)),
      total: count || 0,
      limit: q.limit,
      offset: q.offset,
    });
  } catch (e) { next(e); }
});

accountSecurityRouter.get('/sessions', async (req, res, next) => {
  try {
    const supabase = requireDb();
    let loginQ = supabase.from('audit_logs')
      .select('id, action, summary, ip_address, metadata, created_at')
      .eq('user_id', req.auth.userId)
      .eq('module', 'auth')
      .in('action', ['login', 'updated', 'sessions_revoked'])
      .order('created_at', { ascending: false })
      .limit(12);
    if (req.auth.type === 'school') loginQ = loginQ.eq('school_id', req.auth.schoolId);

    const [{ data: devices, error: devErr }, { data: logins }] = await Promise.all([
      supabase.from('push_tokens')
        .select('id, platform, label, user_agent, last_seen_at, created_at')
        .eq('user_type', req.auth.type)
        .eq('user_id', req.auth.userId)
        .order('last_seen_at', { ascending: false })
        .limit(20),
      loginQ,
    ]);
    if (devErr) throw new ApiError(500, devErr.message);

    res.json({
      data: {
        devices: (devices || []).map((d) => ({
          id: d.id,
          label: d.label || parseUserAgent(d.user_agent),
          platform: d.platform || 'web',
          last_seen_at: d.last_seen_at || d.created_at,
        })),
        recentLogins: (logins || []).map((r) => formatActivityRow(r, req.auth.school)),
      },
    });
  } catch (e) { next(e); }
});

accountSecurityRouter.post('/sessions/revoke', async (req, res, next) => {
  try {
    const body = z.object({
      mode: z.enum(['others', 'device']),
      deviceId: z.string().uuid().optional(),
    }).parse(req.body);
    const supabase = requireDb();

    if (body.mode === 'device') {
      if (!body.deviceId) throw new ApiError(400, 'Select a registered device to remove.');
      const { error } = await supabase.from('push_tokens')
        .delete()
        .eq('id', body.deviceId)
        .eq('user_type', req.auth.type)
        .eq('user_id', req.auth.userId);
      if (error) throw new ApiError(500, error.message);
      await audit(req, { module: 'account', action: 'device_removed', recordId: body.deviceId, summary: 'Removed registered device' });
      return res.json({ data: { ok: true, mode: 'device' } });
    }

    const { error } = await supabase.auth.admin.signOut(req.token, 'others');
    if (error) throw new ApiError(500, error.message);
    await audit(req, { module: 'auth', action: 'sessions_revoked', recordId: req.auth.userId, summary: 'Signed out all other sessions' });
    res.json({ data: { ok: true, mode: 'others' } });
  } catch (e) { next(e); }
});

accountSecurityRouter.post('/mfa/enroll', async (req, res, next) => {
  try {
    if (!env.supabaseUrl || !env.supabaseAnonKey) throw new ApiError(503, 'Server not configured');
    const supabase = requireDb();
    const { data: userRes } = await supabase.auth.admin.getUserById(req.auth.authUserId);
    for (const f of userRes?.user?.factors || []) {
      if (f.status === 'unverified') {
        await supabase.auth.admin.mfa._deleteFactor({ userId: req.auth.authUserId, id: f.id }).catch(() => {});
      }
    }

    const resp = await fetch(`${env.supabaseUrl}/auth/v1/factors`, {
      method: 'POST',
      headers: {
        apikey: env.supabaseAnonKey,
        Authorization: `Bearer ${req.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        friendly_name: 'E-MADAARIS Authenticator',
        factor_type: 'totp',
        issuer: 'E-MADAARIS',
      }),
    });
    const payload = await resp.json().catch(() => ({}));
    if (!resp.ok || !payload?.id || !payload?.totp) {
      throw new ApiError(400, payload?.msg || payload?.message || 'Could not start 2FA enrollment.');
    }
    const rawQr = payload.totp.qr_code || '';
    const qrCode = rawQr.startsWith('data:') ? rawQr : `data:image/svg+xml;utf-8,${encodeURIComponent(rawQr)}`;
    res.json({
      data: {
        factorId: payload.id,
        qrCode,
        secret: payload.totp.secret,
        uri: payload.totp.uri,
      },
    });
  } catch (e) { next(e); }
});

accountSecurityRouter.post('/mfa/verify', async (req, res, next) => {
  try {
    const { factorId, code } = z.object({
      factorId: z.string().uuid(),
      code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code from your authenticator app.'),
    }).parse(req.body);
    if (!env.supabaseUrl || !env.supabaseAnonKey) throw new ApiError(503, 'Server not configured');

    const chalRes = await fetch(`${env.supabaseUrl}/auth/v1/factors/${factorId}/challenge`, {
      method: 'POST',
      headers: { apikey: env.supabaseAnonKey, Authorization: `Bearer ${req.token}`, 'Content-Type': 'application/json' },
    });
    const chal = await chalRes.json().catch(() => ({}));
    if (!chalRes.ok || !chal?.id) throw new ApiError(400, chal?.msg || 'Failed to start verification challenge.');

    const verRes = await fetch(`${env.supabaseUrl}/auth/v1/factors/${factorId}/verify`, {
      method: 'POST',
      headers: { apikey: env.supabaseAnonKey, Authorization: `Bearer ${req.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge_id: chal.id, code }),
    });
    const verified = await verRes.json().catch(() => ({}));
    if (!verRes.ok || !verified?.access_token) {
      throw new ApiError(400, verified?.msg || verified?.error_description || 'Invalid verification code.');
    }

    await audit(req, { module: 'account', action: 'mfa_enabled', recordId: req.auth.userId, summary: 'Enabled 2FA' });
    res.json({
      data: {
        enabled: true,
        tokens: { accessToken: verified.access_token, refreshToken: verified.refresh_token },
      },
    });
  } catch (e) { next(e); }
});

accountSecurityRouter.post('/mfa/disable', async (req, res, next) => {
  try {
    const { password } = z.object({ password: z.string().min(1).max(128) }).parse(req.body);
    const supabase = requireDb();
    const anon = dbAnon();
    if (!anon) throw new ApiError(503, 'Server not configured');

    const { data: userRes } = await supabase.auth.admin.getUserById(req.auth.authUserId);
    const email = userRes?.user?.email;
    if (!email) throw new ApiError(400, 'Cannot verify password for this account.');
    const { error: pwErr } = await anon.auth.signInWithPassword({ email, password });
    if (pwErr) throw new ApiError(400, 'Incorrect password. 2FA remains enabled.');

    const verifiedFactors = (userRes?.user?.factors || []).filter((f) => f.status === 'verified');
    for (const f of verifiedFactors) {
      const { error } = await supabase.auth.admin.mfa._deleteFactor({ userId: req.auth.authUserId, id: f.id });
      if (error) throw new ApiError(500, error.message);
    }

    await audit(req, { module: 'account', action: 'mfa_disabled', recordId: req.auth.userId, summary: 'Disabled 2FA' });
    res.json({ data: { enabled: false } });
  } catch (e) { next(e); }
});

accountSecurityRouter.get('/export', async (req, res, next) => {
  try {
    const supabase = requireDb();
    const isSchool = req.auth.type === 'school';
    let actQ = supabase.from('audit_logs')
      .select('action, module, summary, status, ip_address, metadata, created_at')
      .eq('user_id', req.auth.userId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (isSchool) actQ = actQ.eq('school_id', req.auth.schoolId);

    const [authUserRes, activityRes, context] = await Promise.all([
      supabase.auth.admin.getUserById(req.auth.authUserId),
      actQ,
      loadRoleContext(supabase, req.auth),
    ]);

    const bundle = {
      exported_at: new Date().toISOString(),
      account: {
        user_id: req.auth.userId,
        type: req.auth.type,
        full_name: req.auth.fullName,
        email: req.auth.email,
        phone: req.auth.phone || null,
        avatar_url: req.auth.avatarUrl || null,
        roles: req.auth.roles || [],
        school: req.auth.school ? { id: req.auth.school.id, name: req.auth.school.school_name } : null,
      },
      role_context: context,
      preferences: authUserRes?.data?.user?.user_metadata?.preferences || {},
      two_factor_enabled: (authUserRes?.data?.user?.factors || []).some((f) => f.status === 'verified'),
      recent_activity: (activityRes.data || []).map((r) => formatActivityRow(r, req.auth.school)),
    };

    await audit(req, { module: 'account', action: 'profile_exported', recordId: req.auth.userId, summary: 'Downloaded Profile Copy' });
    res.json({ data: bundle });
  } catch (e) { next(e); }
});

accountSecurityRouter.post('/deactivate', async (req, res, next) => {
  try {
    if (isStudentAccount(req.auth)) {
      throw new ApiError(403, 'Students cannot deactivate their own account. Contact your school administration.');
    }
    const { password, confirm } = z.object({
      password: z.string().min(1).max(128),
      confirm: z.literal('DEACTIVATE'),
    }).parse(req.body);
    if (confirm !== 'DEACTIVATE') throw new ApiError(400, 'Type DEACTIVATE to confirm.');

    const supabase = requireDb();
    const anon = dbAnon();
    if (!anon) throw new ApiError(503, 'Server not configured');

    await checkSoleAdminLockout(supabase, req.auth);

    const { data: userRes } = await supabase.auth.admin.getUserById(req.auth.authUserId);
    const email = userRes?.user?.email;
    if (!email) throw new ApiError(400, 'Cannot verify password for this account.');
    const { error: pwErr } = await anon.auth.signInWithPassword({ email, password });
    if (pwErr) throw new ApiError(400, 'Incorrect password. Account was not deactivated.');

    const table = req.auth.type === 'platform' ? 'platform_users' : 'school_users';
    let q = supabase.from(table).update({ status: 'inactive' }).eq('id', req.auth.userId);
    if (req.auth.type === 'school') q = q.eq('school_id', req.auth.schoolId);
    const { error } = await q;
    if (error) throw new ApiError(500, error.message);

    await audit(req, { module: 'account', action: 'deactivated', recordId: req.auth.userId, summary: 'Deactivated own account' });
    await supabase.auth.admin.signOut(req.token, 'global').catch(() => {});
    res.json({ data: { deactivated: true } });
  } catch (e) { next(e); }
});
