import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { db, requireDb } from '../config/supabase.js';
import { ApiError } from '../middleware/error.js';
import { requirePermission } from '../middleware/rbac.js';
import { audit } from '../services/audit.js';
import { derivePrimaryRole, assignRole } from '../services/provisioning.js';
import { isPortalOnly, portalClassIds, visibleStudentIds } from '../services/scopes.js';
import { sendMail } from '../services/mailer.js';
import { sanitizeSearch } from '../core/crud.js';
import { IMAGE_MIME, FAVICON_MIME, sniffFavicon, sniffImage } from '../core/images.js';
import { credentialFlags, getIssuedCredential, setIssuedCredential } from '../services/credentialVault.js';
import { createBackup, listBackups, getBackupPayload } from '../services/backups.js';
import { clearSchoolData } from '../services/schoolData.js';
import { TRASH_MODULE } from '../services/trash.js';
import { assertSchoolRefs } from '../services/tenantRefs.js';
import { reclaimIdentity, temporaryPassword } from '../services/authIdentity.js';
import { listTeacherStaff } from '../services/staffRoles.js';
import { attachStudentPhotos, attachUserStudentAvatars, syncLinkedStudentPhoto } from '../services/studentPhotos.js';
import { sendAccountConfirmation } from '../services/accountEmails.js';
import { alertUsers } from '../services/notify.js';
import {
  multiTenantSchemaReady, notificationOpsReady, schoolBrandingColumns, timetableMgmtSchemaReady, timetablePeriodConfigColumns,
} from '../services/schemaSupport.js';
import { invalidateTenantCache } from '../services/tenantDomains.js';
import {
  calculateTeacherWorkload, effectivePeriodSlotsForTimetable, normalizeSchoolDays, parseTimeHHMM, sortLessons,
} from '../services/timetableValidation.js';
import { env } from '../config/env.js';

export const schoolRouter = Router();

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const BRANDING_BUCKET = 'school-branding';
const FAVICON_MAX_BYTES = 1 * 1024 * 1024;
const FAVICON_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/x-icon', 'image/vnd.microsoft.icon'];

const faviconUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: FAVICON_MAX_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = FAVICON_MIMES.includes(file.mimetype);
    cb(ok ? null : new ApiError(400, 'Favicon must be a PNG, JPG, WebP, or ICO icon.'), ok);
  },
});

async function ensureBrandingStorageBucket(supabase) {
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) throw new ApiError(502, `Storage is not reachable: ${error.message}`);
  if (!(buckets || []).some((b) => b.name === BRANDING_BUCKET)) {
    const { error: createError } = await supabase.storage.createBucket(BRANDING_BUCKET, {
      public: true, fileSizeLimit: 3 * 1024 * 1024,
    });
    if (createError && !/already exists/i.test(createError.message)) throw new ApiError(502, createError.message);
  }
}

function brandingPathFromUrl(url) {
  const marker = `/object/public/${BRANDING_BUCKET}/`;
  const index = String(url || '').indexOf(marker);
  if (index === -1) return null;
  return decodeURIComponent(String(url).slice(index + marker.length).split('?')[0]);
}

async function mergeSchoolBrandingSettings(supabase, schoolId, brandingPatch) {
  const { data: cur } = await supabase.from('school_settings')
    .select('id, branding').eq('school_id', schoolId).maybeSingle();
  const nextBranding = { ...(cur?.branding || {}), ...brandingPatch };
  if (cur) {
    await supabase.from('school_settings').update({ branding: nextBranding }).eq('id', cur.id);
  } else {
    await supabase.from('school_settings').insert({ school_id: schoolId, branding: nextBranding });
  }
  return nextBranding;
}

// ── Profile ─────────────────────────────────────────────────────
schoolRouter.get('/profile', requirePermission('school.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const [{ data: school }, { data: settings }] = await Promise.all([
      supabase.from('schools').select('*').eq('id', req.auth.schoolId).maybeSingle(),
      supabase.from('school_settings').select('branding').eq('school_id', req.auth.schoolId).maybeSingle(),
    ]);
    if (!school) return res.json({ data: null });
    const br = settings?.branding || {};
    const primary_color = school.primary_color || br.primaryColor || br.primary_color || null;
    const secondary_color = school.secondary_color || br.secondaryColor || br.secondary_color || null;
    const accent_color = school.accent_color || br.accentColor || br.accent_color || null;
    res.json({
      data: {
        ...school,
        short_name: school.short_name || br.shortName || school.school_name,
        favicon_url: school.favicon_url || br.faviconUrl || br.favicon_url || null,
        primary_color,
        secondary_color,
        accent_color,
        slogan: school.slogan || br.slogan || br.motto || null,
        use_logo_colors: br.useLogoColors !== undefined
          ? Boolean(br.useLogoColors)
          : !(primary_color || secondary_color),
        branding: br,
      },
    });
  } catch (e) { next(e); }
});

schoolRouter.patch('/profile', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const raw = z.object({
      school_name: z.string().trim().min(2).max(160).optional(),
      short_name: z.string().trim().min(1).max(60).optional().nullable(),
      slogan: z.string().trim().max(180).optional().nullable(),
      description: z.string().trim().max(800).optional().nullable(),
      email: z.string().email().optional().or(z.literal('')),
      phone: z.string().trim().max(40).optional(),
      country: z.string().trim().max(80).optional(),
      region: z.string().trim().max(80).optional(),
      city: z.string().trim().max(80).optional(),
      address: z.string().trim().max(240).optional(),
      school_type: z.enum(['primary', 'secondary', 'primary_secondary', 'integrated']).optional(),
      logo_url: z.string().url().optional().nullable(),
      favicon_url: z.string().url().optional().nullable(),
      primary_color: z.string().trim().regex(HEX_COLOR_RE, 'Use #RRGGBB hex color').optional().nullable(),
      secondary_color: z.string().trim().regex(HEX_COLOR_RE, 'Use #RRGGBB hex color').optional().nullable(),
      accent_color: z.string().trim().regex(HEX_COLOR_RE, 'Use #RRGGBB hex color').optional().nullable(),
      use_logo_colors: z.boolean().optional(),
    }).parse(req.body);
    if (!Object.keys(raw).length) throw new ApiError(400, 'No fields');

    const supabase = requireDb();
    const [hasMultiTenant, hasBrandingCols] = await Promise.all([
      multiTenantSchemaReady().catch(() => false),
      schoolBrandingColumns().catch(() => false),
    ]);

    const schoolPatch = {};
    for (const k of ['school_name', 'phone', 'country', 'region', 'city', 'address', 'school_type', 'logo_url']) {
      if (raw[k] !== undefined) schoolPatch[k] = raw[k];
    }
    if (raw.email) schoolPatch.email = raw.email;
    if (hasMultiTenant) {
      if (raw.short_name !== undefined) schoolPatch.short_name = raw.short_name || null;
      if (raw.description !== undefined) schoolPatch.description = raw.description || null;
    }
    if (hasBrandingCols) {
      if (raw.favicon_url !== undefined) schoolPatch.favicon_url = raw.favicon_url || null;
      if (raw.primary_color !== undefined) schoolPatch.primary_color = raw.primary_color ? raw.primary_color.toLowerCase() : null;
      if (raw.secondary_color !== undefined) schoolPatch.secondary_color = raw.secondary_color ? raw.secondary_color.toLowerCase() : null;
      if (raw.accent_color !== undefined) schoolPatch.accent_color = raw.accent_color ? raw.accent_color.toLowerCase() : null;
      if (raw.slogan !== undefined) schoolPatch.slogan = raw.slogan || null;
    }

    let updatedSchool = null;
    if (Object.keys(schoolPatch).length) {
      const { data, error } = await supabase.from('schools').update(schoolPatch)
        .eq('id', req.auth.schoolId).select().maybeSingle();
      if (error) throw new ApiError(500, error.message);
      updatedSchool = data;
    } else {
      const { data } = await supabase.from('schools').select('*').eq('id', req.auth.schoolId).maybeSingle();
      updatedSchool = data;
    }

    const brandingPatch = {};
    if (raw.short_name !== undefined) brandingPatch.shortName = raw.short_name || null;
    if (raw.slogan !== undefined) {
      brandingPatch.slogan = raw.slogan || null;
      brandingPatch.motto = raw.slogan || null;
    }
    if (raw.primary_color !== undefined) brandingPatch.primaryColor = raw.primary_color ? raw.primary_color.toLowerCase() : null;
    if (raw.secondary_color !== undefined) brandingPatch.secondaryColor = raw.secondary_color ? raw.secondary_color.toLowerCase() : null;
    if (raw.accent_color !== undefined) brandingPatch.accentColor = raw.accent_color ? raw.accent_color.toLowerCase() : null;
    if (raw.favicon_url !== undefined) brandingPatch.faviconUrl = raw.favicon_url || null;
    if (raw.use_logo_colors !== undefined) brandingPatch.useLogoColors = Boolean(raw.use_logo_colors);

    const savedBranding = Object.keys(brandingPatch).length
      ? await mergeSchoolBrandingSettings(supabase, req.auth.schoolId, brandingPatch)
      : (req.auth.settings?.branding || {});

    // Keep published public website theme/motto synchronized when branding changes
    if (hasMultiTenant && Object.keys(brandingPatch).length) {
      const { data: cfg } = await supabase.from('school_website_configs')
        .select('id, status, draft_content, published_snapshot')
        .eq('school_id', req.auth.schoolId).maybeSingle();
      if (cfg) {
        const patchConfig = {};
        if (cfg.draft_content) {
          patchConfig.draft_content = {
            ...cfg.draft_content,
            theme: {
              ...(cfg.draft_content.theme || {}),
              ...(brandingPatch.primaryColor !== undefined ? { primaryColor: brandingPatch.primaryColor || '#0f4ea3' } : {}),
              ...(brandingPatch.secondaryColor !== undefined ? { secondaryColor: brandingPatch.secondaryColor || '#0a2b5c' } : {}),
              ...(brandingPatch.accentColor !== undefined ? { accentColor: brandingPatch.accentColor || '#38bdf8' } : {}),
              ...(brandingPatch.faviconUrl !== undefined ? { faviconUrl: brandingPatch.faviconUrl || updatedSchool?.logo_url || '' } : {}),
              ...(brandingPatch.useLogoColors !== undefined ? { useLogoColors: brandingPatch.useLogoColors } : {}),
            },
            homepage: {
              ...(cfg.draft_content.homepage || {}),
              ...(brandingPatch.slogan ? { motto: brandingPatch.slogan } : {}),
            },
          };
        }
        if (cfg.published_snapshot) {
          patchConfig.published_snapshot = {
            ...cfg.published_snapshot,
            theme: {
              ...(cfg.published_snapshot.theme || {}),
              ...(patchConfig.draft_content?.theme || {}),
            },
            homepage: {
              ...(cfg.published_snapshot.homepage || {}),
              ...(brandingPatch.slogan ? { motto: brandingPatch.slogan } : {}),
            },
          };
        }
        if (Object.keys(patchConfig).length) {
          await supabase.from('school_website_configs').update(patchConfig).eq('id', cfg.id);
        }
      }
    }

    invalidateTenantCache(req.auth.schoolId);
    invalidateTenantCache(req.auth.school?.subdomain);
    await audit(req, { module: 'school', action: 'updated', recordId: req.auth.schoolId, summary: 'School profile and branding updated' });
    res.json({ data: { ...updatedSchool, branding: savedBranding } });
  } catch (e) { next(e); }
});

// ── School logo ─────────────────────────────────────────────────
// The logo owns the dashboard identity (sidebar, topbar, student portal). Uploads replace the
// URL field: admins pick a file, the server validates the bytes and stores the public link.
const LOGO_BUCKET = 'school-logos';
const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

const logoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: LOGO_MAX_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = LOGO_MIMES.includes(file.mimetype);
    cb(ok ? null : new ApiError(400, 'Logo must be a JPG, PNG or WebP image.'), ok);
  },
});

let logoBucketPromise = null;
async function ensureLogoBucket(supabase) {
  if (!logoBucketPromise) {
    logoBucketPromise = (async () => {
      const { data: buckets, error } = await supabase.storage.listBuckets();
      if (error) throw new ApiError(502, `Storage is not reachable: ${error.message}`);
      if (!(buckets || []).some((b) => b.name === LOGO_BUCKET)) {
        const { error: createError } = await supabase.storage.createBucket(LOGO_BUCKET, {
          public: true, fileSizeLimit: LOGO_MAX_BYTES,
        });
        if (createError && !/already exists/i.test(createError.message)) throw new ApiError(502, createError.message);
      }
    })().catch((error) => { logoBucketPromise = null; throw error; });
  }
  return logoBucketPromise;
}

/** Storage path of a public URL that belongs to this project's logo bucket, else null. */
function logoPathFromUrl(url) {
  const marker = `/object/public/${LOGO_BUCKET}/`;
  const index = String(url || '').indexOf(marker);
  if (index === -1) return null;
  return decodeURIComponent(String(url).slice(index + marker.length).split('?')[0]);
}

schoolRouter.post('/logo', requirePermission('school.edit'), logoUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw new ApiError(400, 'Attach a logo image.');
    const ext = sniffImage(req.file.buffer);
    if (!ext) throw new ApiError(400, 'That file is not a real JPG, PNG or WebP image.');
    const supabase = requireDb();
    await ensureLogoBucket(supabase);

    const path = `${req.auth.schoolId}/logo-${randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from(LOGO_BUCKET).upload(path, req.file.buffer, {
      contentType: IMAGE_MIME[ext], cacheControl: '31536000', upsert: false,
    });
    if (uploadError) throw new ApiError(502, `Logo upload failed: ${uploadError.message}`);
    const { data: pub } = supabase.storage.from(LOGO_BUCKET).getPublicUrl(path);

    const { data: previous } = await supabase.from('schools').select('logo_url')
      .eq('id', req.auth.schoolId).maybeSingle();
    const { data, error } = await supabase.from('schools').update({ logo_url: pub.publicUrl })
      .eq('id', req.auth.schoolId).select('id, school_name, logo_url').single();
    if (error) throw new ApiError(500, error.message);

    const oldPath = logoPathFromUrl(previous?.logo_url);
    if (oldPath && oldPath !== path && oldPath.startsWith(`${req.auth.schoolId}/`)) {
      try { await supabase.storage.from(LOGO_BUCKET).remove([oldPath]); } catch { /* best effort */ }
    }
    invalidateTenantCache(req.auth.schoolId);
    invalidateTenantCache(req.auth.school?.subdomain);
    await audit(req, { module: 'school', action: 'logo_updated', recordId: req.auth.schoolId, summary: 'School logo uploaded' });
    res.status(201).json({ data });
  } catch (e) { next(e); }
});

schoolRouter.delete('/logo', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const { data: current } = await supabase.from('schools').select('logo_url')
      .eq('id', req.auth.schoolId).maybeSingle();
    const { error } = await supabase.from('schools').update({ logo_url: null })
      .eq('id', req.auth.schoolId);
    if (error) throw new ApiError(500, error.message);
    const oldPath = logoPathFromUrl(current?.logo_url);
    if (oldPath && oldPath.startsWith(`${req.auth.schoolId}/`)) {
      try { await supabase.storage.from(LOGO_BUCKET).remove([oldPath]); } catch { /* best effort */ }
    }
    invalidateTenantCache(req.auth.schoolId);
    invalidateTenantCache(req.auth.school?.subdomain);
    await audit(req, { module: 'school', action: 'logo_removed', recordId: req.auth.schoolId, summary: 'School logo removed' });
    res.json({ data: { ok: true } });
  } catch (e) { next(e); }
});

// ── School favicon upload & delete (strictly isolated under `${schoolId}/`) ──
schoolRouter.post('/favicon', requirePermission('school.edit'), faviconUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw new ApiError(400, 'Attach a favicon icon image (PNG, JPG, WebP, or ICO).');
    const ext = sniffFavicon(req.file.buffer);
    if (!ext) throw new ApiError(400, 'File signature is not a supported PNG, JPG, WebP, or ICO icon.');
    const supabase = requireDb();
    await ensureBrandingStorageBucket(supabase);

    const path = `${req.auth.schoolId}/favicon-${randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from(BRANDING_BUCKET).upload(path, req.file.buffer, {
      contentType: FAVICON_MIME[ext], cacheControl: '31536000', upsert: false,
    });
    if (uploadError) throw new ApiError(502, `Favicon upload failed: ${uploadError.message}`);
    const { data: pub } = supabase.storage.from(BRANDING_BUCKET).getPublicUrl(path);

    const hasBrandingCols = await schoolBrandingColumns().catch(() => false);
    let oldUrl = null;
    if (hasBrandingCols) {
      const { data: prev } = await supabase.from('schools').select('favicon_url').eq('id', req.auth.schoolId).maybeSingle();
      oldUrl = prev?.favicon_url || null;
      await supabase.from('schools').update({ favicon_url: pub.publicUrl }).eq('id', req.auth.schoolId);
    }
    const { data: curSet } = await supabase.from('school_settings').select('branding').eq('school_id', req.auth.schoolId).maybeSingle();
    if (!oldUrl) oldUrl = curSet?.branding?.faviconUrl || null;
    await mergeSchoolBrandingSettings(supabase, req.auth.schoolId, { faviconUrl: pub.publicUrl });

    const oldPath = brandingPathFromUrl(oldUrl);
    if (oldPath && oldPath !== path && oldPath.startsWith(`${req.auth.schoolId}/`)) {
      try { await supabase.storage.from(BRANDING_BUCKET).remove([oldPath]); } catch { /* best effort */ }
    }
    invalidateTenantCache(req.auth.schoolId);
    invalidateTenantCache(req.auth.school?.subdomain);
    await audit(req, { module: 'school', action: 'favicon_updated', recordId: req.auth.schoolId, summary: 'School favicon uploaded' });
    res.status(201).json({ data: { favicon_url: pub.publicUrl } });
  } catch (e) { next(e); }
});

schoolRouter.delete('/favicon', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const hasBrandingCols = await schoolBrandingColumns().catch(() => false);
    let oldUrl = null;
    if (hasBrandingCols) {
      const { data: prev } = await supabase.from('schools').select('favicon_url').eq('id', req.auth.schoolId).maybeSingle();
      oldUrl = prev?.favicon_url || null;
      await supabase.from('schools').update({ favicon_url: null }).eq('id', req.auth.schoolId);
    }
    const { data: curSet } = await supabase.from('school_settings').select('branding').eq('school_id', req.auth.schoolId).maybeSingle();
    if (!oldUrl) oldUrl = curSet?.branding?.faviconUrl || null;
    await mergeSchoolBrandingSettings(supabase, req.auth.schoolId, { faviconUrl: null });

    const oldPath = brandingPathFromUrl(oldUrl);
    if (oldPath && oldPath.startsWith(`${req.auth.schoolId}/`)) {
      try { await supabase.storage.from(BRANDING_BUCKET).remove([oldPath]); } catch { /* best effort */ }
    }
    invalidateTenantCache(req.auth.schoolId);
    invalidateTenantCache(req.auth.school?.subdomain);
    await audit(req, { module: 'school', action: 'favicon_removed', recordId: req.auth.schoolId, summary: 'School favicon removed' });
    res.json({ data: { ok: true } });
  } catch (e) { next(e); }
});

// ── Staff profile photo ─────────────────────────────────────────
// School administrators upload a teacher/staff photo; the validated bytes land in a public
// bucket and only the URL is stored on school_users.avatar_url.
const STAFF_AVATAR_BUCKET = 'staff-avatars';
const STAFF_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const STAFF_AVATAR_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

const staffAvatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: STAFF_AVATAR_MAX_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = STAFF_AVATAR_MIMES.includes(file.mimetype);
    cb(ok ? null : new ApiError(400, 'Profile photo must be a JPG, PNG or WebP image.'), ok);
  },
});

let staffAvatarBucketPromise = null;
async function ensureStaffAvatarBucket(supabase) {
  if (!staffAvatarBucketPromise) {
    staffAvatarBucketPromise = (async () => {
      const { data: buckets, error } = await supabase.storage.listBuckets();
      if (error) throw new ApiError(502, `Storage is not reachable: ${error.message}`);
      if (!(buckets || []).some((b) => b.name === STAFF_AVATAR_BUCKET)) {
        const { error: createError } = await supabase.storage.createBucket(STAFF_AVATAR_BUCKET, {
          public: true, fileSizeLimit: STAFF_AVATAR_MAX_BYTES,
        });
        if (createError && !/already exists/i.test(createError.message)) throw new ApiError(502, createError.message);
      }
    })().catch((error) => { staffAvatarBucketPromise = null; throw error; });
  }
  return staffAvatarBucketPromise;
}

/** Storage path of a public URL that belongs to this project's bucket, else null. */
function publicPathFromUrl(url, bucket) {
  const marker = `/object/public/${bucket}/`;
  const index = String(url || '').indexOf(marker);
  if (index === -1) return null;
  return decodeURIComponent(String(url).slice(index + marker.length).split('?')[0]);
}

schoolRouter.post('/users/:id/avatar', requirePermission('users.edit'), staffAvatarUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw new ApiError(400, 'Attach a profile photo.');
    const ext = sniffImage(req.file.buffer);
    if (!ext) throw new ApiError(400, 'That file is not a real JPG, PNG or WebP image.');
    const supabase = requireDb();
    const { data: su } = await supabase.from('school_users')
      .select('id, avatar_url').eq('id', req.params.id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!su) throw new ApiError(404, 'User not found in this school');

    await ensureStaffAvatarBucket(supabase);
    const path = `${req.auth.schoolId}/${req.params.id}-${randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from(STAFF_AVATAR_BUCKET).upload(path, req.file.buffer, {
      contentType: IMAGE_MIME[ext], cacheControl: '31536000', upsert: false,
    });
    if (uploadError) throw new ApiError(502, `Photo upload failed: ${uploadError.message}`);
    const { data: pub } = supabase.storage.from(STAFF_AVATAR_BUCKET).getPublicUrl(path);

    const { error } = await supabase.from('school_users').update({ avatar_url: pub.publicUrl, updated_at: new Date().toISOString() })
      .eq('id', su.id).eq('school_id', req.auth.schoolId);
    if (error) throw new ApiError(500, error.message);
    await syncLinkedStudentPhoto(supabase, { schoolId: req.auth.schoolId, userId: su.id, url: pub.publicUrl });
    const oldPath = publicPathFromUrl(su.avatar_url, STAFF_AVATAR_BUCKET);
    if (oldPath && oldPath !== path) {
      try { await supabase.storage.from(STAFF_AVATAR_BUCKET).remove([oldPath]); } catch { /* best effort */ }
    }
    await audit(req, { module: 'users', action: 'avatar_updated', recordId: su.id });
    res.status(201).json({ data: { url: pub.publicUrl } });
  } catch (e) { next(e); }
});

// ── Settings ────────────────────────────────────────────────────
schoolRouter.get('/settings', requirePermission('school.view'), async (req, res, next) => {
  try {
    const { data } = await requireDb().from('school_settings')
      .select('*').eq('school_id', req.auth.schoolId).maybeSingle();
    res.json({ data });
  } catch (e) { next(e); }
});

schoolRouter.patch('/settings', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const payload = z.object({
      academic_year_id: z.string().uuid().nullable().optional(),
      default_language: z.enum(['so', 'en']).optional(),
      currency: z.string().trim().max(8).optional(),
      timezone: z.string().trim().max(64).optional(),
      school_working_days: z.array(z.string()).optional(),
      grading_configuration: z.object({}).passthrough().optional(),
      attendance_configuration: z.object({}).passthrough().optional(),
      branding: z.object({}).passthrough().optional(),
      // The four switches the notification scheduler reads; see notificationScheduler.js.
      notification_configuration: z.object({
        lesson_reminders: z.boolean().optional(),
        lesson_lead_minutes: z.coerce.number().int().min(1).max(180).optional(),
        assignment_reminder_hours: z.coerce.number().int().min(1).max(336).optional(),
        subscription_alerts: z.boolean().optional(),
      }).optional(),
    }).parse(req.body);
    const supabase = requireDb();
    if (payload.notification_configuration && !(await notificationOpsReady())) {
      throw new ApiError(409, 'Automated notices need supabase/migrations/0025_notification_ops.sql.');
    }
    const { data: cur } = await supabase.from('school_settings').select('id').eq('school_id', req.auth.schoolId).maybeSingle();
    let data;
    if (cur) {
      ({ data } = await supabase.from('school_settings').update(payload).eq('id', cur.id).select().maybeSingle());
    } else {
      ({ data } = await supabase.from('school_settings').insert({ school_id: req.auth.schoolId, ...payload }).select().single());
    }
    await audit(req, { module: 'school', action: 'settings_updated', recordId: req.auth.schoolId });
    res.json({ data });
  } catch (e) { next(e); }
});

// ── Academic years (admissions desk) ────────────────────────────
// The generic /academic-years CRUD needs timetable.create, which a school admin does not have;
// opening admissions is an administrative action, so it lives here with school.edit.
const academicYearSchema = z.object({
  name: z.string().trim().min(2).max(64),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  is_current: z.boolean().optional(),
});

async function activateAcademicYear(supabase, schoolId, yearId) {
  await supabase.from('academic_years').update({ is_current: false })
    .eq('school_id', schoolId).eq('is_current', true);
  const { data, error } = await supabase.from('academic_years')
    .update({ is_current: true }).eq('id', yearId).eq('school_id', schoolId).select().single();
  if (error) throw new ApiError(500, error.message);
  const { error: settingsError } = await supabase.from('school_settings')
    .upsert({ school_id: schoolId, academic_year_id: yearId }, { onConflict: 'school_id' });
  if (settingsError) throw new ApiError(500, settingsError.message);
  return data;
}

schoolRouter.post('/academic-years', requirePermission('school.edit', 'timetable.manage'), async (req, res, next) => {
  try {
    const body = academicYearSchema.parse(req.body);
    const supabase = requireDb();
    const { data, error } = await supabase.from('academic_years').insert({
      school_id: req.auth.schoolId, name: body.name,
      start_date: body.start_date || null, end_date: body.end_date || null,
      is_current: false,
    }).select().single();
    if (error) {
      throw new ApiError(error.code === '23505' ? 409 : 500,
        error.code === '23505' ? `Academic year ${body.name} already exists in this school.` : error.message);
    }
    const year = body.is_current ? await activateAcademicYear(supabase, req.auth.schoolId, data.id) : data;
    await audit(req, {
      module: 'school', action: 'academic_year_opened', recordId: year.id,
      summary: `${year.name}${body.is_current ? ' (set as current)' : ''}`,
    });
    res.status(201).json({ data: year });
  } catch (e) { next(e); }
});

schoolRouter.post('/academic-years/:id/activate', requirePermission('school.edit', 'timetable.manage'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const { data: existing } = await supabase.from('academic_years').select('id, name')
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!existing) throw new ApiError(404, 'Academic year not found in this school');
    const year = await activateAcademicYear(supabase, req.auth.schoolId, existing.id);
    await audit(req, {
      module: 'school', action: 'academic_year_activated', recordId: year.id,
      summary: `${year.name} is now the active academic year`,
    });
    res.json({ data: year });
  } catch (e) { next(e); }
});

// ── Subscription (own school, read-only) ────────────────────────
schoolRouter.get('/subscription', requirePermission('subscription.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const { data: sub } = await supabase.from('school_subscriptions')
      .select('*, subscription_plans(*)').eq('school_id', req.auth.schoolId)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    const { data: invoices } = await supabase.from('saas_invoices')
      .select('*').eq('school_id', req.auth.schoolId).order('created_at', { ascending: false }).limit(24);
    const { data: payments } = await supabase.from('subscription_payments')
      .select('*').eq('school_id', req.auth.schoolId).order('created_at', { ascending: false }).limit(24);
    res.json({ data: { subscription: sub, invoices: invoices || [], payments: payments || [] } });
  } catch (e) { next(e); }
});

// Payment evidence submission for schools (verified by Super Admin)
schoolRouter.post('/subscription/evidence', requirePermission('subscription.view'), async (req, res, next) => {
  try {
    const body = z.object({
      invoice_id: z.string().uuid().optional(), amount: z.coerce.number().min(0),
      currency: z.string().trim().max(8).default('USD'),
      payment_method: z.enum(['bank_transfer', 'mobile_money']),
      provider_reference: z.string().trim().min(3), evidence_url: z.string().url().optional(),
    }).parse(req.body);
    const { data, error } = await requireDb().from('subscription_payments').insert({
      school_id: req.auth.schoolId, ...body,
      transaction_reference: `EVD-${Date.now().toString(36).toUpperCase()}`,
      status: 'pending', verification_status: 'unverified',
    }).select().single();
    if (error) throw new ApiError(500, error.message);
    await audit(req, { module: 'subscription', action: 'evidence_submitted', recordId: data.id });
    res.status(201).json({ data });
  } catch (e) { next(e); }
});

// ── Usage ───────────────────────────────────────────────────────
schoolRouter.get('/usage', requirePermission('subscription.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const [{ count: students }, { count: users }, staffSeats] = await Promise.all([
      supabase.from('students').select('*', { count: 'exact', head: true }).eq('school_id', req.auth.schoolId).eq('status', 'active'),
      supabase.from('school_users').select('*', { count: 'exact', head: true }).eq('school_id', req.auth.schoolId),
      staffSeatUsage(req),
    ]);
    const plan = req.auth.subscription?.plan;
    const maxStaff = plan?.max_staff ?? null;
    res.json({
      data: {
        students: students || 0, staffUsers: users || 0, staffSeats,
        limits: { max_students: plan?.max_students, max_staff: maxStaff, max_storage_mb: plan?.max_storage_mb },
        staffSeatsLeft: maxStaff ? Math.max(0, Number(maxStaff) - staffSeats) : null,
        subscription_status: req.auth.subscription?.status,
      },
    });
  } catch (e) { next(e); }
});

// ── Audit trail (this school only) ──────────────────────────────
schoolRouter.get('/audit', requirePermission('audit.view'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize) || 50));
    let q = requireDb().from('audit_logs')
      .select('id, user_id, action, module, record_id, summary, ip_address, status, created_at', { count: 'exact' })
      .eq('school_id', req.auth.schoolId).eq('user_scope', 'school');
    if (req.query.module) q = q.eq('module', req.query.module);
    if (req.query.action) q = q.eq('action', req.query.action);
    if (req.query.q) {
      const term = `%${sanitizeSearch(req.query.q)}%`;
      q = q.or(`summary.ilike.${term},module.ilike.${term},action.ilike.${term}`);
    }
    const { data, count, error } = await q.order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);
    if (error) throw new ApiError(500, error.message);
    const { data: modules } = await requireDb().from('audit_logs').select('module')
      .eq('school_id', req.auth.schoolId).order('created_at', { ascending: false }).limit(2000);
    res.json({ data: data || [], total: count || 0, page, pageSize,
      modules: [...new Set((modules || []).map((m) => m.module))].sort() });
  } catch (e) { next(e); }
});

// ── Personal portal: the students behind this account ───────────
schoolRouter.get('/me/students', async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const visible = await visibleStudentIds(req.auth);
    if (!visible) throw new ApiError(403, 'Not a student or parent account');
    if (!visible.length) return res.json({ data: [] });
    const { data, error } = await supabase.from('students')
      .select('*, classes(name), sections(name), academic_years(name)')
      .eq('school_id', schoolId).in('id', visible).order('full_name');
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [] });
  } catch (e) { next(e); }
});

// ── Teacher's own classes and subjects ──────────────────────────
async function resolveTeacherTeachingScope(supabase, schoolId, userId) {
  const hasNewTt = await timetableMgmtSchemaReady();
  const [{ data: assigned, error: ae }, { data: lessons, error: le }, pubLessonsRes] = await Promise.all([
    supabase.from('teacher_assignments')
      .select('class_id, subject_id, classes(name), subjects(name)')
      .eq('school_id', schoolId).eq('school_user_id', userId).limit(500),
    supabase.from('timetable_entries')
      .select('class_id, subject_id, classes(name), subjects(name)')
      .eq('school_id', schoolId).eq('teacher_id', userId).limit(2000),
    hasNewTt
      ? supabase.from('timetable_lessons')
        .select('class_id, subject_id, classes(name), subjects(name), timetables!inner(status)')
        .eq('school_id', schoolId).eq('teacher_id', userId)
        .eq('timetables.status', 'published').limit(2000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (ae) throw new ApiError(500, ae.message);
  if (le) throw new ApiError(500, le.message);
  if (pubLessonsRes.error) throw new ApiError(500, pubLessonsRes.error.message);

  const classMap = new Map();
  const subjectMap = new Map();
  const pairs = new Map();
  for (const row of [...(assigned || []), ...(lessons || []), ...(pubLessonsRes.data || [])]) {
    if (!row.class_id) continue;
    if (!classMap.has(row.class_id)) classMap.set(row.class_id, row.classes?.name || 'Class');
    if (row.subject_id) {
      if (!subjectMap.has(row.subject_id)) subjectMap.set(row.subject_id, row.subjects?.name || 'Subject');
      if (!pairs.has(`${row.class_id}:${row.subject_id}`)) {
        pairs.set(`${row.class_id}:${row.subject_id}`, {
          class_id: row.class_id, class_name: row.classes?.name || '',
          subject_id: row.subject_id, subject_name: row.subjects?.name || 'Subject',
        });
      }
    }
  }
  const classes = [...classMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const subjects = [...subjectMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const assignments = [...pairs.values()].sort((a, b) => a.class_name.localeCompare(b.class_name)
    || a.subject_name.localeCompare(b.subject_name));
  return {
    classes,
    subjects,
    assignments,
    classIds: classes.map((c) => c.id),
    subjectIds: subjects.map((s) => s.id),
  };
}

// Attendance and timetable pickers show only what this teacher actually teaches, so taking
// attendance always starts from a real class/subject pair.
schoolRouter.get('/me/teaching', requirePermission('attendance.view', 'timetable.view'), async (req, res, next) => {
  try {
    const scope = await resolveTeacherTeachingScope(requireDb(), req.auth.schoolId, req.auth.userId);
    res.json({ data: { classes: scope.classes, assignments: scope.assignments } });
  } catch (e) { next(e); }
});

// ── School users ────────────────────────────────────────────────
const PERSONAL_ROLE_NAMES = ['parent', 'student'];

/**
 * Ids of every account holding at least one non-portal role — the staff directory's universe.
 * `roleNames` narrows it to the roles a picker actually wants, so a duty roster can ask for
 * invigilators without offering the whole office.
 */
async function directoryUserIds(schoolId, { category = '', roleNames = [] } = {}) {
  const supabase = requireDb();
  const { data: roles, error } = await supabase.from('school_roles')
    .select('id, name').eq('school_id', schoolId);
  if (error) throw new ApiError(500, error.message);
  let picked = roles || [];
  if (roleNames.length) {
    picked = picked.filter((r) => roleNames.includes(r.name));
  } else if (category === 'all') {
    // Include every role held by school_users (staff, teachers, admins, parents)
  } else if (category === 'parents') {
    picked = picked.filter((r) => r.name === 'parent');
  } else if (category === 'teachers') {
    picked = picked.filter((r) => r.name === 'teacher');
  } else if (category === 'staff') {
    picked = picked.filter((r) => !PERSONAL_ROLE_NAMES.includes(r.name) && r.name !== 'teacher');
  } else {
    picked = picked.filter((r) => !PERSONAL_ROLE_NAMES.includes(r.name));
  }
  const roleIds = picked.map((r) => r.id);
  if (!roleIds.length) return [];
  const { data: links, error: linkError } = await supabase.from('school_user_roles').select('user_id')
    .eq('school_id', schoolId).in('role_id', roleIds);
  if (linkError) throw new ApiError(500, linkError.message);
  return [...new Set((links || []).map((l) => l.user_id))];
}

// Users directory: supports staff-only default as well as category=all|teachers|staff|parents.
schoolRouter.get('/users', requirePermission('users.view'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Number(req.query.pageSize) || 50);
    const category = String(req.query.category || '').trim().toLowerCase();
    const roleNames = String(req.query.role || '').split(',').map((s) => s.trim()).filter(Boolean);
    const idsFilter = await directoryUserIds(req.auth.schoolId, { category, roleNames });
    if (!idsFilter.length && (category !== 'all' || roleNames.length > 0)) {
      return res.json({ data: [], total: 0, page, pageSize });
    }
    let q = requireDb().from('school_users').select('*', { count: 'exact' })
      .eq('school_id', req.auth.schoolId);
    if (category !== 'all' || roleNames.length > 0) {
      q = q.in('id', idsFilter);
    }
    if (req.query.status) q = q.eq('status', req.query.status);
    if (req.query.q) {
      const term = sanitizeSearch(req.query.q);
      q = q.or(`full_name.ilike.%${term}%,email.ilike.%${term}%`);
    }
    const { data, count, error } = await q.order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);
    if (error) throw new ApiError(500, error.message);
    const ids = (data || []).map((u) => u.id);
    let rolesBy = {};
    if (ids.length) {
      const { data: links } = await requireDb().from('school_user_roles')
        .select('user_id, school_roles(name)').in('user_id', ids);
      for (const l of links || []) {
        const name = l.school_roles?.name;
        if (name) (rolesBy[l.user_id] ||= []).push(name);
      }
    }
    const enrichedUsers = await attachUserStudentAvatars(requireDb(), req.auth.schoolId, data || []);
    res.json({ data: enrichedUsers.map((u) => ({ ...u, roles: rolesBy[u.id] || [] })), total: count, page, pageSize });
  } catch (e) { next(e); }
});

schoolRouter.get('/users/summary', requirePermission('users.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const sid = req.auth.schoolId;
    const [
      { data: suRows },
      { data: roleLinks },
      { count: studentsCount },
      { count: pendingInvites },
    ] = await Promise.all([
      supabase.from('school_users').select('id, status').eq('school_id', sid).limit(50000),
      supabase.from('school_user_roles').select('user_id, school_roles(name)').eq('school_id', sid).limit(50000),
      supabase.from('students').select('id', { count: 'exact', head: true }).eq('school_id', sid).eq('status', 'active'),
      supabase.from('school_invitations').select('id', { count: 'exact', head: true }).eq('school_id', sid).eq('status', 'pending'),
    ]);
    const users = suRows || [];
    const rolesMap = new Map();
    for (const l of roleLinks || []) {
      const rName = l.school_roles?.name;
      if (!rName) continue;
      if (!rolesMap.has(l.user_id)) rolesMap.set(l.user_id, new Set());
      rolesMap.get(l.user_id).add(rName);
    }
    let teachers = 0;
    let staff = 0;
    let parents = 0;
    for (const u of users) {
      const set = rolesMap.get(u.id) || new Set();
      if (set.has('teacher')) teachers += 1;
      if (set.has('parent')) parents += 1;
      if ([...set].some((r) => !PERSONAL_ROLE_NAMES.includes(r) && r !== 'teacher')) staff += 1;
    }
    const activeUsers = users.filter((u) => u.status === 'active').length;
    const inactiveUsers = users.filter((u) => u.status !== 'active').length;
    res.json({
      data: {
        totalSchoolUsers: users.length,
        totalUsers: users.length,
        students: studentsCount || 0,
        teachers,
        staff,
        parents,
        pendingInvitations: pendingInvites || 0,
        activeUsers,
        inactiveUsers,
      },
    });
  } catch (e) { next(e); }
});

schoolRouter.get('/invitations', requirePermission('users.view'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(200, Number(req.query.pageSize) || 50);
    let q = requireDb().from('school_invitations').select('*', { count: 'exact' })
      .eq('school_id', req.auth.schoolId);
    if (req.query.status) q = q.eq('status', String(req.query.status));
    if (req.query.q) {
      const term = sanitizeSearch(req.query.q);
      q = q.or(`full_name.ilike.%${term}%,email.ilike.%${term}%,role_name.ilike.%${term}%`);
    }
    const { data, count, error } = await q.order('created_at', { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [], total: count || 0, page, pageSize });
  } catch (e) { next(e); }
});

/**
 * Teacher-only directory for timetables and teaching assignments. Any staff role that can
 * schedule lessons may read it, so a timetable manager without users.view still gets a list;
 * students, registrars and admins who do not teach stay out of the select.
 */
schoolRouter.get('/teachers', requirePermission(
  'timetable.view', 'timetable.manage', 'teachers.view', 'teachers.manage', 'school.edit', 'users.view',
), async (req, res, next) => {
  try {
    res.json({ data: await listTeacherStaff(req.auth.schoolId) });
  } catch (e) { next(e); }
});

schoolRouter.get('/roles', requirePermission('users.view'), async (req, res, next) => {  try {
    const { data, error } = await requireDb().from('school_roles')
      .select('id, name, description, is_system_role').eq('school_id', req.auth.schoolId).order('name');
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [] });
  } catch (e) { next(e); }
});

schoolRouter.post('/users/invite', requirePermission('users.create', 'users.invite'), async (req, res, next) => {
  try {
    const body = z.object({
      full_name: z.string().trim().min(2).max(120).optional(),
      email: z.string().email(),
      phone: z.string().trim().max(32).optional(),
      role: z.string().trim().min(2),
      personal_message: z.string().trim().max(500).optional(),
    }).parse(req.body);
    const derivedName = body.full_name
      || body.email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
      || 'School Member';
    const supabase = requireDb();
    const { data: role } = await supabase.from('school_roles').select('name').eq('school_id', req.auth.schoolId).eq('name', body.role).maybeSingle();
    if (!role) throw new ApiError(400, `Role not available in your school: ${body.role}`);
    if (!PERSONAL_ROLE_NAMES.includes(body.role)) await assertStaffSeat(req);

    const origin = req.auth.school?.canonicalOrigin || env.frontendUrl;
    const { data: link, error } = await supabase.auth.admin.generateLink({
      type: 'invite', email: body.email,
      options: {
        data: { full_name: derivedName, school_id: req.auth.schoolId, role: body.role },
        redirectTo: `${origin}/auth/accept-invite`,
      },
    });
    let authUserId = link?.user?.id || null;
    let invitationLink = link?.properties?.action_link || null;
    let temporary = null;
    if (error) {
      if (!error.message.includes('already')) throw new ApiError(500, error.message);
      temporary = temporaryPassword();
      const reclaim = await reclaimIdentity({
        email: body.email,
        password: temporary,
        metadata: { full_name: derivedName, school_id: req.auth.schoolId, role: body.role },
        mustChangePassword: true,
      });
      if (reclaim.status === 'failed') throw new ApiError(500, reclaim.error);
      if (reclaim.status !== 'reclaimed') throw new ApiError(409, 'An account with this email already exists');
      authUserId = reclaim.user.id;
    }
    const { data: su, error: e2 } = await supabase.from('school_users').insert({
      school_id: req.auth.schoolId, auth_user_id: authUserId,
      full_name: derivedName, email: body.email, phone: body.phone,
      status: temporary ? 'active' : 'pending_verification',
      email_verified: Boolean(temporary),
    }).select().single();
    if (e2) throw new ApiError(500, e2.message);
    await assignRole(req.auth.schoolId, su.id, body.role);
    await supabase.from('school_invitations').insert({
      school_id: req.auth.schoolId, email: body.email, full_name: derivedName,
      role_name: body.role, invited_by: req.auth.userId, last_sent_at: new Date().toISOString(), send_count: 1,
    });
    if (temporary) {
      try {
        await setIssuedCredential(authUserId, { schoolId: req.auth.schoolId, membershipId: su.id, password: temporary });
      } catch (credentialError) { req.log?.warn({ err: credentialError }, 'issued credential could not be sealed'); }
    }
    await sendMail({
      to: body.email, template: 'staff_invitation',
      variables: {
        user_name: derivedName, school_name: req.auth.school.school_name, role: body.role,
        personal_message: body.personal_message || '',
        invitation_link: invitationLink || `${origin}/login`,
        expires_at: new Date(Date.now() + 7 * 86400000).toDateString(),
      },
    });
    await audit(req, {
      module: 'users', action: 'invited', recordId: su.id,
      summary: temporary ? `${body.email} as ${body.role} (leftover sign-in identity reclaimed)` : `${body.email} as ${body.role}`,
    });
    res.status(201).json({
      data: {
        user: su,
        ...(temporary ? { temporaryPassword: temporary } : {}),
        activationLink: env.nodeEnv === 'development' ? invitationLink : undefined,
      },
    });
  } catch (e) { next(e); }
});

/** Distinct staff members (any non-portal role) — mirrors what max_staff limits. */
async function staffSeatUsage(req) {
  const supabase = requireDb();
  const { data: roles } = await supabase.from('school_roles').select('id, name').eq('school_id', req.auth.schoolId);
  const staffRoleIds = (roles || []).filter((r) => !PERSONAL_ROLE_NAMES.includes(r.name)).map((r) => r.id);
  const { data: links } = await supabase.from('school_user_roles').select('user_id')
    .eq('school_id', req.auth.schoolId)
    .in('role_id', staffRoleIds.length ? staffRoleIds : ['00000000-0000-0000-0000-000000000000']);
  return new Set((links || []).map((l) => l.user_id)).size;
}

async function assertStaffSeat(req) {
  const max = Number(req.auth.school?.limits_override?.max_staff ?? req.auth.subscription?.plan?.max_staff ?? 0);
  if (!max) return;
  const used = await staffSeatUsage(req);
  if (used >= max) {
    throw new ApiError(402, `Your plan includes ${max} staff accounts and ${used} are in use. Upgrade the subscription to add more staff.`);
  }
}

// Direct account creation: the administrator sets the first password, so the new staff member can
// sign in immediately even when SMTP delivery is unavailable. The password only reaches Supabase Auth.
schoolRouter.post('/users', requirePermission('users.create'), async (req, res, next) => {
  try {
    const body = z.object({
      full_name: z.string().trim().min(2),
      email: z.string().email(),
      password: z.string().min(8).max(72),
      phone: z.string().trim().max(32).optional(),
      role: z.string().trim().min(2),
      job_title: z.string().trim().max(120).optional(),
      department_id: z.string().uuid().optional(),
    }).parse(req.body);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: role } = await supabase.from('school_roles').select('name')
      .eq('school_id', schoolId).eq('name', body.role).maybeSingle();
    if (!role) throw new ApiError(400, `Role not available in your school: ${body.role}`);
    if (body.department_id) {
      const { data: dept } = await supabase.from('staff_departments').select('id')
        .eq('id', body.department_id).eq('school_id', schoolId).maybeSingle();
      if (!dept) throw new ApiError(400, 'That department does not belong to this school');
    }
    if (!PERSONAL_ROLE_NAMES.includes(body.role)) await assertStaffSeat(req);

    const { data: existing } = await supabase.from('school_users').select('id')
      .eq('school_id', schoolId).eq('email', body.email).maybeSingle();
    if (existing) throw new ApiError(409, 'A staff account with this email already exists in this school.');

    const { data: created, error: authError } = await supabase.auth.admin.createUser({
      email: body.email,
      password: body.password,
      email_confirm: true,
      user_metadata: { full_name: body.full_name, school_id: schoolId, role: body.role },
    });
    let authUserId = created?.user?.id || null;
    let reclaimed = false;
    if (authError) {
      const duplicate = authError.code === 'email_exists' || /already|duplicate/i.test(authError.message);
      if (!duplicate) throw new ApiError(500, authError.message);
      // A wipe deletes memberships but never the GoTrue identities behind them, so this address may be
      // held by an account no school row points at. Reclaim it rather than refuse the email forever.
      const reclaim = await reclaimIdentity({
        email: body.email,
        password: body.password,
        metadata: { full_name: body.full_name, school_id: schoolId, role: body.role },
      });
      if (reclaim.status === 'failed') throw new ApiError(500, reclaim.error);
      if (reclaim.status !== 'reclaimed') {
        throw new ApiError(409, 'An account with this email already exists. Use "Send invitation" for that person, or choose another email.');
      }
      authUserId = reclaim.user.id;
      reclaimed = true;
    }

    const { data: su, error: insertError } = await supabase.from('school_users').insert({
      school_id: schoolId, auth_user_id: authUserId,
      full_name: body.full_name, email: body.email, phone: body.phone,
      status: 'active', email_verified: true,
    }).select().single();
    if (insertError) {
      // Roll back the auth identity so a failed insert cannot leave an orphan login behind — but never a
      // reclaimed one: it was already stranded here, and deleting it would burn the address a second time.
      if (!reclaimed) await supabase.auth.admin.deleteUser(authUserId);
      throw new ApiError(500, insertError.message);
    }

    await assignRole(schoolId, su.id, body.role);
    if (body.job_title || body.department_id) {
      await supabase.from('staff_profiles').insert({
        school_id: schoolId, school_user_id: su.id,
        job_title: body.job_title || null, department_id: body.department_id || null,
      });
    }
    // Keep the admin-set first password retrievable by an administrator; the owner's own change clears it.
    try {
      await setIssuedCredential(authUserId, { schoolId, membershipId: su.id, password: body.password });
    } catch (error) { req.log?.warn({ err: error }, 'issued credential could not be sealed'); }
    // The staff member never chose this password and has no other way to learn it, so the first sign-in
    // details go to their email. A failure here must not undo the account the school just created.
    const confirmationEmail = await sendAccountConfirmation({
      template: 'staff_account_confirmation',
      to: body.email,
      name: body.full_name,
      schoolName: req.auth.school.school_name,
      role: body.role,
      loginEmail: body.email,
      password: body.password,
      membershipId: su.id,
      schoolId,
      baseUrl: req.auth.school?.canonicalOrigin || env.frontendUrl,
    });
    await audit(req, {
      module: 'users', action: 'created', recordId: su.id,
      summary: `${body.email} as ${body.role} (password set by admin, confirmation email ${confirmationEmail.status})`,
    });
    // The inbox entry is what the new colleague finds on their very first sign-in.
    alertUsers(req, [su.id], {
      category: 'account',
      title: `Welcome to ${req.auth.school.school_name}`,
      body: `Your ${body.role} account is ready. Sign in and change your password when prompted.`,
      link: '/account',
    });
    res.status(201).json({ data: { user: su, confirmationEmail } });
  } catch (e) { next(e); }
});

// Passwords are one-way hashes in Supabase Auth; nobody — including the school administrator — can
// read an existing one. This endpoint replaces it (admin-supplied or generated) and returns a
// generated password exactly once so the admin can hand it to the staff member.
schoolRouter.post('/users/:id/reset-password', requirePermission('users.edit'), async (req, res, next) => {
  try {
    const body = z.object({
      password: z.string().min(8).max(72).optional(),
      generate: z.boolean().optional(),
    }).refine((v) => Boolean(v.password) !== Boolean(v.generate), {
      message: 'Provide a new password or ask the server to generate one, not both',
    }).parse(req.body);
    const password = body.generate ? temporaryPassword() : body.password;
    const supabase = requireDb();
    const { data: su } = await supabase.from('school_users')
      .select('id, auth_user_id, email, status').eq('id', req.params.id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!su) throw new ApiError(404, 'User not found in this school');
    if (!su.auth_user_id) throw new ApiError(409, 'This account has no sign-in identity yet — send an invitation instead.');
    const { error } = await supabase.auth.admin.updateUserById(su.auth_user_id, {
      password, email_confirm: true, app_metadata: { must_change_password: true },
    });
    if (error) throw new ApiError(500, error.message);
    if (su.status === 'pending_verification') {
      await supabase.from('school_users').update({ status: 'active', email_verified: true }).eq('id', su.id);
    }
    try {
      await setIssuedCredential(su.auth_user_id, { schoolId: req.auth.schoolId, membershipId: su.id, password });
    } catch (error) { req.log?.warn({ err: error }, 'reset password could not be sealed'); }
    await audit(req, {
      module: 'users', action: 'password_reset', recordId: su.id,
      summary: body.generate ? `${su.email} (temporary password generated)` : su.email,
    });
    alertUsers(req, [su.id], {
      category: 'account',
      title: 'Your password was reset',
      body: `${req.auth.fullName || 'A school administrator'} reset your sign-in password. `
        + 'The new password was given to you directly; change it at your next sign-in.',
      link: '/account',
    });
    res.json({ data: { ok: true, ...(body.generate ? { temporaryPassword: password } : {}) } });
  } catch (e) { next(e); }
});

// Administrators can retrieve passwords the system issued (student IDs, admin-set and temporary
// resets). A password the owner set themselves is intentionally unrecoverable.
schoolRouter.get('/users/:id/credential', requirePermission('users.edit'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const { data: su } = await supabase.from('school_users')
      .select('id, auth_user_id, full_name, email, status')
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!su) throw new ApiError(404, 'User not found in this school');
    if (!su.auth_user_id) throw new ApiError(409, 'This account has not accepted its invitation yet, so it has no password here.');

    const issued = await getIssuedCredential(su.auth_user_id, {
      schoolId: req.auth.schoolId, membershipId: su.id,
    });
    if (issued?.password) {
      await audit(req, { module: 'users', action: 'credential_viewed', recordId: su.id, summary: `${su.email} (issued password revealed)` });
      res.set('Cache-Control', 'no-store');
      return res.json({ data: { password: issued.password, issued_at: issued.issuedAt, source: 'issued' } });
    }

    // Student logins use the admission number as their first password; that is only current while
    // the account still has must_change_password set.
    const { data: student } = await supabase.from('students').select('admission_number')
      .eq('school_id', req.auth.schoolId).eq('user_id', su.id).maybeSingle();
    if (student?.admission_number) {
      const flags = await credentialFlags(su.auth_user_id);
      if (flags.mustChangePassword) {
        await audit(req, { module: 'users', action: 'credential_viewed', recordId: su.id, summary: `${su.email} (student ID password revealed)` });
        res.set('Cache-Control', 'no-store');
        return res.json({ data: { password: student.admission_number, source: 'student-id' } });
      }
    }

    throw new ApiError(404, 'This person set their own password, so it cannot be recovered. Reset it to issue a new one.');
  } catch (e) { next(e); }
});

schoolRouter.patch('/users/:id', requirePermission('users.edit'), async (req, res, next) => {
  try {
    const payload = z.object({
      full_name: z.string().trim().min(2).optional(), phone: z.string().trim().optional(),
      avatar_url: z.string().url().optional(), role: z.string().trim().optional(),
    }).parse(req.body);
    const supabase = requireDb();
    const { role, ...rest } = payload;
    if (Object.keys(rest).length) {
      const { data, error } = await supabase.from('school_users').update(rest)
        .eq('id', req.params.id).eq('school_id', req.auth.schoolId).select().maybeSingle();
      if (error) throw new ApiError(500, error.message);
      if (!data) throw new ApiError(404, 'User not found in this school');
    }
    if (role) await assignRole(req.auth.schoolId, req.params.id, role);
    await audit(req, { module: 'users', action: 'updated', recordId: req.params.id, metadata: payload.role ? { role } : {} });
    res.json({ data: { ok: true } });
  } catch (e) { next(e); }
});

schoolRouter.patch('/users/:id/status', requirePermission('users.edit', 'users.delete'), async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(['active', 'inactive', 'pending_verification']) }).parse(req.body);
    const { data, error } = await requireDb().from('school_users').update({ status })
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId).select().maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!data) throw new ApiError(404, 'User not found in this school');
    // Deactivation keeps historical records; sessions are re-checked on every request.
    await audit(req, { module: 'users', action: 'status_changed', recordId: data.id, summary: status });
    res.json({ data });
  } catch (e) { next(e); }
});

schoolRouter.post('/users/:id/resend-invitation', requirePermission('users.invite'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const { data: su } = await supabase.from('school_users').select('*')
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!su) throw new ApiError(404, 'User not found');
    // Rate-limit: at most 3 sends per hour
    const { data: recent } = await supabase.from('school_invitations')
      .select('last_sent_at, send_count').eq('school_id', req.auth.schoolId).eq('email', su.email)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (recent?.last_sent_at && Date.now() - new Date(recent.last_sent_at).getTime() < 60 * 60 * 1000 && (recent.send_count || 0) >= 3) {
      throw new ApiError(429, 'Invitation resend limit reached for this hour');
    }
    const origin = req.auth.school?.canonicalOrigin || env.frontendUrl;
    const { data: link, error } = await supabase.auth.admin.generateLink({
      type: 'invite',
      email: su.email,
      options: { redirectTo: `${origin}/auth/accept-invite` },
    });
    if (error) throw new ApiError(500, error.message);
    if (recent) {
      await supabase.from('school_invitations').update({
        last_sent_at: new Date().toISOString(), send_count: (recent.send_count || 0) + 1,
      }).eq('id', recent.id);
    } else {
      await supabase.from('school_invitations').insert({
        school_id: req.auth.schoolId, email: su.email, full_name: su.full_name, role_name: 'staff',
        invited_by: req.auth.userId, last_sent_at: new Date().toISOString(), send_count: 1,
      });
    }
    await sendMail({
      to: su.email, template: 'staff_invitation',
      variables: { user_name: su.full_name, school_name: req.auth.school.school_name, role: 'staff member',
        invitation_link: link.properties?.action_link, expires_at: new Date(Date.now() + 7 * 86400000).toDateString() },
    });
    res.json({ data: { ok: true } });
  } catch (e) { next(e); }
});

// ── Backups & danger zone ───────────────────────────────────────
schoolRouter.get('/backups', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    res.json(await listBackups(req.auth.schoolId, { page, pageSize, kind: req.query.kind || undefined }));
  } catch (e) { next(e); }
});

schoolRouter.post('/backups', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const result = await createBackup(req.auth.schoolId, {
      kind: 'manual', actor: { userId: req.auth.userId, scope: 'school' },
    });
    await audit(req, {
      module: 'backup', action: 'created', recordId: result.backup?.id,
      summary: `Manual backup created · ${result.totalRows} rows`,
    });
    res.status(201).json({ data: { ...result, school_name: req.auth.school?.school_name } });
  } catch (e) { next(e); }
});

schoolRouter.get('/backups/:id/download', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const found = await getBackupPayload(req.auth.schoolId, req.params.id);
    if (!found?.payload) throw new ApiError(404, 'Backup not found or its payload was pruned');
    const stamp = String(found.meta.created_at || '').slice(0, 10) || 'backup';
    const safeName = String(req.auth.school?.school_name || 'school').replace(/[^A-Za-z0-9._-]+/g, '-');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}-${stamp}.json"`);
    res.send(JSON.stringify(found.payload, null, 2));
  } catch (e) { next(e); }
});

schoolRouter.post('/data/clear', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const { confirm } = z.object({ confirm: z.string().trim().min(1) }).parse(req.body);
    const expected = req.auth.school?.school_name;
    if (confirm !== expected) {
      throw new ApiError(400, `Type the school name exactly ("${expected}") to confirm.`);
    }
    const result = await clearSchoolData(req.auth.schoolId, {
      actor: { userId: req.auth.userId, scope: 'school' },
    });
    await audit(req, {
      module: 'school', action: 'purged', recordId: req.auth.schoolId,
      summary: `All school data cleared (${result.tables} tables, ${result.rows} rows snapshotted)`,
      metadata: { snapshotId: result.snapshotId, rows: result.rows },
    });
    res.json({ data: result });
  } catch (e) { next(e); }
});

// ── Role-aware dashboard ────────────────────────────────────────
schoolRouter.get('/dashboard', requirePermission('school.view', 'students.view', 'attendance.view',
  'finance.view', 'examinations.view', 'results.view', 'announcements.view', 'learning.view'), async (req, res, next) => {
  try {
    const role = derivePrimaryRole(req.auth);
    const data = await buildDashboard(req, role);
    res.json({ data: { role, ...data } });
  } catch (e) { next(e); }
});

const TIMETABLE_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const TIMETABLE_SELECT = 'id, school_id, class_id, subject_id, teacher_id, classroom_id, day_of_week, period_id, academic_year_id, classes(name), subjects(name, code), timetable_periods(id, name, start_time, end_time, sort_order), classrooms(name, capacity), school_users!timetable_entries_teacher_id_fkey(id, full_name, avatar_url)';

function sortTimetableEntries(rows) {
  return [...(rows || [])].sort((a, b) => {
    const byDay = TIMETABLE_DAYS.indexOf(a.day_of_week) - TIMETABLE_DAYS.indexOf(b.day_of_week);
    if (byDay) return byDay;
    const at = String(a.timetable_periods?.start_time || '');
    const bt = String(b.timetable_periods?.start_time || '');
    return at.localeCompare(bt) || (Number(a.timetable_periods?.sort_order) || 0) - (Number(b.timetable_periods?.sort_order) || 0);
  });
}

function sortPeriods(rows) {
  return [...(rows || [])].sort((a, b) => {
    const at = String(a.start_time || '99:99');
    const bt = String(b.start_time || '99:99');
    return at.localeCompare(bt) || (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
  });
}

const PERSONAL_LESSON_SELECT = 'id, school_id, timetable_id, academic_year_id, class_id, section_id, day_of_week, period_number, subject_id, teacher_id, classroom_id, start_time, end_time, notes, classes(id, name), sections(id, name), subjects(id, name, code), classrooms(id, name, capacity), school_users!timetable_lessons_teacher_id_fkey(id, full_name, avatar_url)';

function compatEntriesFromLessons(lessons) {
  return sortLessons(lessons).map((l) => {
    const st = parseTimeHHMM(l.start_time);
    const et = parseTimeHHMM(l.end_time);
    const pid = `slot:${l.period_number}:${st}:${et}`;
    return {
      ...l,
      period_id: pid,
      timetable_periods: {
        id: pid,
        name: `Period ${l.period_number}`,
        start_time: st,
        end_time: et,
        sort_order: Number(l.period_number) || 1,
      },
    };
  });
}

function periodsFromCompatEntries(compatEntries) {
  const byId = new Map();
  for (const e of compatEntries) {
    if (e.timetable_periods && !byId.has(e.period_id)) byId.set(e.period_id, e.timetable_periods);
  }
  return sortPeriods([...byId.values()]);
}

async function resolvePublishedClassSchedule(supabase, schoolId, student, defaultWorkingDays) {
  if (!student?.class_id) return null;
  const hasPeriodCols = await timetablePeriodConfigColumns();
  const selectCols = hasPeriodCols
    ? 'id, name, status, section_id, academic_year_id, effective_start_date, effective_end_date, school_days, periods_per_day, period_slots, version, published_at, academic_years(id, name)'
    : 'id, name, status, section_id, academic_year_id, effective_start_date, effective_end_date, school_days, version, published_at, academic_years(id, name)';
  const { data: classTts } = await supabase.from('timetables')
    .select(selectCols)
    .eq('school_id', schoolId).eq('class_id', student.class_id).order('published_at', { ascending: false });

  if (!classTts?.length) return null; // Caller may fall back to legacy timetable_entries

  const publishedList = classTts.filter((t) => t.status === 'published');
  const picked = (student.section_id && publishedList.find((t) => t.section_id === student.section_id && (!student.academic_year_id || t.academic_year_id === student.academic_year_id)))
    || publishedList.find((t) => (!t.section_id || t.section_id === student.section_id) && (!student.academic_year_id || t.academic_year_id === student.academic_year_id))
    || (student.section_id && publishedList.find((t) => t.section_id === student.section_id))
    || publishedList.find((t) => !t.section_id)
    || publishedList[0]
    || null;

  if (!picked) {
    // Draft or archived timetables exist for this class — strictly hide unpublished schedules
    return { timetable: null, lessons: [], breaks: [], entries: [], periods: [], periodSlots: [], workingDays: normalizeSchoolDays(defaultWorkingDays), draftHidden: true };
  }

  const [{ data: lessons }, { data: breaks }, { data: days }, { data: periodAudits }] = await Promise.all([
    supabase.from('timetable_lessons').select(PERSONAL_LESSON_SELECT).eq('timetable_id', picked.id),
    supabase.from('timetable_breaks').select('*').eq('timetable_id', picked.id).order('start_time'),
    supabase.from('timetable_days').select('*').eq('timetable_id', picked.id).order('sort_order'),
    supabase.from('timetable_audit_logs').select('action, details, created_at').eq('timetable_id', picked.id).eq('action', 'periods_configured').order('created_at', { ascending: false }).limit(1),
  ]);
  const enabledDays = days?.length
    ? TIMETABLE_DAYS.filter((d) => days.find((r) => r.day_of_week === d)?.is_school_day)
    : normalizeSchoolDays(picked.school_days || defaultWorkingDays);
  const sortedLessons = sortLessons(lessons);
  const compat = compatEntriesFromLessons(sortedLessons);
  const periodSlots = effectivePeriodSlotsForTimetable(picked, sortedLessons, [], periodAudits || []);
  return {
    timetable: picked,
    lessons: sortedLessons,
    breaks: breaks || [],
    entries: compat,
    periods: periodsFromCompatEntries(compat),
    periodSlots,
    workingDays: enabledDays,
    draftHidden: false,
  };
}

// ── The signed-in student, parent or teacher's personal weekly timetable ──
schoolRouter.get('/me/timetable', async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const hasNewTt = await timetableMgmtSchemaReady();

    const [{ data: periods }, { data: settings }] = await Promise.all([
      supabase.from('timetable_periods').select('*').eq('school_id', schoolId).limit(200),
      supabase.from('school_settings').select('school_working_days, timezone').eq('school_id', schoolId).maybeSingle(),
    ]);
    const sortedPeriods = sortPeriods(periods);
    const workingDays = settings?.school_working_days || ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'];
    const timezone = settings?.timezone || 'Africa/Mogadishu';

    const { data: ownStudent, error } = await supabase.from('students')
      .select('id, full_name, first_name, last_name, admission_number, class_id, section_id, academic_year_id, classes(name), sections(name)')
      .eq('school_id', schoolId).eq('user_id', req.auth.userId).maybeSingle();
    if (error) throw new ApiError(500, error.message);

    if (ownStudent) {
      const resolved = hasNewTt ? await resolvePublishedClassSchedule(supabase, schoolId, ownStudent, workingDays) : null;
      if (resolved) {
        res.json({
          data: {
            mode: 'student',
            student: ownStudent,
            children: [ownStudent],
            timetable: resolved.timetable,
            lessons: resolved.lessons,
            breaks: resolved.breaks,
            entries: resolved.entries,
            periods: resolved.periods,
            periodSlots: resolved.periodSlots || [],
            workingDays: resolved.workingDays,
            timezone,
          },
        });
        return;
      }
      const { data, error: entryError } = await supabase.from('timetable_entries')
        .select(TIMETABLE_SELECT)
        .eq('school_id', schoolId)
        .eq('class_id', ownStudent.class_id || '00000000-0000-0000-0000-000000000000');
      if (entryError) throw new ApiError(500, entryError.message);
      res.json({
        data: {
          mode: 'student',
          student: ownStudent,
          children: [ownStudent],
          entries: sortTimetableEntries(data),
          periods: sortedPeriods,
          workingDays,
          timezone,
        },
      });
      return;
    }

    // Parent / guardian fallback: show linked children's published class timetables
    const visibleIds = await visibleStudentIds(req.auth);
    if (visibleIds && visibleIds.length) {
      const { data: children, error: childErr } = await supabase.from('students')
        .select('id, full_name, first_name, last_name, admission_number, class_id, section_id, academic_year_id, classes(name), sections(name)')
        .eq('school_id', schoolId).in('id', visibleIds).order('full_name');
      if (childErr) throw new ApiError(500, childErr.message);
      const list = children || [];
      const requestedId = String(req.query.student_id || '');
      const activeChild = list.find((c) => c.id === requestedId) || list[0] || null;
      const resolved = (hasNewTt && activeChild)
        ? await resolvePublishedClassSchedule(supabase, schoolId, activeChild, workingDays)
        : null;
      if (resolved) {
        res.json({
          data: {
            mode: 'parent',
            student: activeChild,
            children: list,
            timetable: resolved.timetable,
            lessons: resolved.lessons,
            breaks: resolved.breaks,
            entries: resolved.entries,
            periods: resolved.periods,
            periodSlots: resolved.periodSlots || [],
            workingDays: resolved.workingDays,
            timezone,
          },
        });
        return;
      }
      let entries = [];
      if (activeChild?.class_id) {
        const { data, error: entryError } = await supabase.from('timetable_entries')
          .select(TIMETABLE_SELECT).eq('school_id', schoolId).eq('class_id', activeChild.class_id);
        if (entryError) throw new ApiError(500, entryError.message);
        entries = sortTimetableEntries(data);
      }
      res.json({
        data: { mode: 'parent', student: activeChild, children: list, entries, periods: sortedPeriods, workingDays, timezone },
      });
      return;
    }

    // Teacher personal published timetable + live workload
    let teacherLessons = [];
    if (hasNewTt) {
      const { data: pubTts } = await supabase.from('timetables').select('id')
        .eq('school_id', schoolId).eq('status', 'published');
      const pubIds = (pubTts || []).map((t) => t.id);
      if (pubIds.length) {
        const { data: tLessons, error: tErr } = await supabase.from('timetable_lessons')
          .select(PERSONAL_LESSON_SELECT).eq('school_id', schoolId).eq('teacher_id', req.auth.userId)
          .in('timetable_id', pubIds);
        if (tErr) throw new ApiError(500, tErr.message);
        teacherLessons = sortLessons(tLessons);
      }
    }
    if (teacherLessons.length > 0) {
      const compat = compatEntriesFromLessons(teacherLessons);
      res.json({
        data: {
          mode: 'teacher',
          student: null,
          children: [],
          lessons: teacherLessons,
          workload: calculateTeacherWorkload(teacherLessons),
          entries: compat,
          periods: periodsFromCompatEntries(compat),
          workingDays: normalizeSchoolDays(workingDays),
          timezone,
        },
      });
      return;
    }

    const { data: teacherRows, error: tErr } = await supabase.from('timetable_entries')
      .select(TIMETABLE_SELECT).eq('school_id', schoolId).eq('teacher_id', req.auth.userId);
    if (tErr) throw new ApiError(500, tErr.message);
    if ((teacherRows || []).length > 0 || req.auth.roles?.includes('teacher')) {
      const legacyCompat = sortTimetableEntries(teacherRows);
      const legacyWorkload = calculateTeacherWorkload(legacyCompat.map((e) => ({
        ...e,
        start_time: e.timetable_periods?.start_time,
        end_time: e.timetable_periods?.end_time,
      })));
      res.json({
        data: {
          mode: 'teacher',
          student: null,
          children: [],
          workload: legacyWorkload,
          entries: legacyCompat,
          periods: sortedPeriods,
          workingDays: normalizeSchoolDays(workingDays),
          timezone,
        },
      });
      return;
    }

    res.json({ data: { mode: 'none', student: null, children: [], entries: [], periods: sortedPeriods, workingDays, timezone } });
  } catch (e) { next(e); }
});

// ── Full school timetable board (supports class, teacher & room perspectives + clash detection) ──
schoolRouter.get('/timetable/board', requirePermission('timetable.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const portalOnly = isPortalOnly(req.auth);
    const allowedClassIds = portalOnly ? await portalClassIds(req.auth) : null;
    const safeClassIds = allowedClassIds && allowedClassIds.length
      ? allowedClassIds
      : ['00000000-0000-0000-0000-000000000000'];

    let classQuery = supabase.from('classes').select('id, name, level, capacity, room, teacher_id').eq('school_id', schoolId).order('level').order('name').limit(500);
    let entryQuery = supabase.from('timetable_entries').select(TIMETABLE_SELECT).eq('school_id', schoolId).limit(5000);
    if (portalOnly) {
      classQuery = classQuery.in('id', safeClassIds);
      entryQuery = entryQuery.in('class_id', safeClassIds);
    }

    const [
      { data: classes, error: ce },
      { data: periods, error: pe },
      { data: entries, error: ee },
      { data: subjects, error: se },
      { data: classrooms, error: re },
      { data: classSubjects, error: cse },
      { data: academicYears, error: ye },
      { data: settings },
      teachers,
    ] = await Promise.all([
      classQuery,
      supabase.from('timetable_periods').select('*').eq('school_id', schoolId).limit(200),
      entryQuery,
      supabase.from('subjects').select('id, name, code').eq('school_id', schoolId).order('name').limit(500),
      supabase.from('classrooms').select('id, name, capacity').eq('school_id', schoolId).order('name').limit(500),
      supabase.from('class_subjects').select('id, class_id, subject_id, subjects(name)').eq('school_id', schoolId).limit(2000),
      supabase.from('academic_years').select('id, name, is_current').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(50),
      supabase.from('school_settings').select('school_working_days, timezone, academic_year_id').eq('school_id', schoolId).maybeSingle(),
      portalOnly ? Promise.resolve([]) : listTeacherStaff(schoolId),
    ]);

    const err = ce || pe || ee || se || re || cse || ye;
    if (err) throw new ApiError(500, err.message);

    res.json({
      data: {
        classes: classes || [],
        periods: sortPeriods(periods),
        entries: sortTimetableEntries(entries),
        subjects: subjects || [],
        classrooms: classrooms || [],
        classSubjects: portalOnly
          ? (classSubjects || []).filter((cs) => safeClassIds.includes(cs.class_id))
          : (classSubjects || []),
        academicYears: academicYears || [],
        teachers: teachers || [],
        settings: {
          school_working_days: settings?.school_working_days || ['Sat', 'Sun', 'Mon', 'Tue', 'Wed'],
          timezone: settings?.timezone || 'Africa/Mogadishu',
          academic_year_id: settings?.academic_year_id || null,
        },
      },
    });
  } catch (e) { next(e); }
});

// ── Copy one day's lessons for a class onto one or more target days ──
schoolRouter.post('/timetable/copy-day', requirePermission('timetable.manage', 'school.edit'), async (req, res, next) => {
  try {
    const dayEnum = z.enum(['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
    const body = z.object({
      class_id: z.string().uuid(),
      source_day: dayEnum,
      target_days: z.array(dayEnum).min(1).max(7),
      overwrite: z.boolean().optional().default(false),
    }).parse(req.body);

    const targets = [...new Set(body.target_days.filter((d) => d !== body.source_day))];
    if (!targets.length) throw new ApiError(400, 'Choose at least one destination day different from the source day.');

    const schoolId = req.auth.schoolId;
    await assertSchoolRefs(schoolId, { class_id: body.class_id }, { class_id: 'classes' });
    const supabase = requireDb();

    const { data: sourceRows, error: srcErr } = await supabase.from('timetable_entries')
      .select('class_id, subject_id, teacher_id, classroom_id, period_id, academic_year_id')
      .eq('school_id', schoolId).eq('class_id', body.class_id).eq('day_of_week', body.source_day);
    if (srcErr) throw new ApiError(500, srcErr.message);
    if (!sourceRows?.length) throw new ApiError(400, `${body.source_day} has no lessons to copy.`);

    const { data: existingRows, error: exErr } = await supabase.from('timetable_entries')
      .select('id, day_of_week, period_id')
      .eq('school_id', schoolId).eq('class_id', body.class_id).in('day_of_week', targets);
    if (exErr) throw new ApiError(500, exErr.message);

    const existingMap = new Map((existingRows || []).map((r) => [`${r.day_of_week}|${r.period_id}`, r.id]));
    const toInsert = [];
    const toReplaceIds = [];
    let skipped = 0;

    for (const targetDay of targets) {
      for (const src of sourceRows) {
        const key = `${targetDay}|${src.period_id}`;
        const existingId = existingMap.get(key);
        if (existingId && !body.overwrite) {
          skipped += 1;
          continue;
        }
        if (existingId && body.overwrite) toReplaceIds.push(existingId);
        toInsert.push({
          school_id: schoolId,
          class_id: body.class_id,
          subject_id: src.subject_id,
          teacher_id: src.teacher_id || null,
          classroom_id: src.classroom_id || null,
          day_of_week: targetDay,
          period_id: src.period_id,
          academic_year_id: src.academic_year_id || null,
        });
      }
    }

    if (toReplaceIds.length) {
      const { error: delErr } = await supabase.from('timetable_entries')
        .delete().eq('school_id', schoolId).in('id', toReplaceIds);
      if (delErr) throw new ApiError(500, delErr.message);
    }

    if (toInsert.length) {
      const { error: insErr } = await supabase.from('timetable_entries').insert(toInsert);
      if (insErr) throw new ApiError(500, insErr.message);
    }

    await audit(req, {
      module: 'timetable',
      action: 'copied_day',
      recordId: body.class_id,
      summary: `Copied ${sourceRows.length} lesson(s) from ${body.source_day} to ${targets.join(', ')}`,
    });

    res.json({ data: { copied: toInsert.length, skipped, replaced: toReplaceIds.length } });
  } catch (e) { next(e); }
});

// ── Clear one class's timetable (or one day of that class), snapshotted to recycle bin ──
schoolRouter.post('/timetable/clear-class', requirePermission('timetable.manage', 'school.edit'), async (req, res, next) => {
  try {
    const body = z.object({
      class_id: z.string().uuid(),
      day_of_week: z.enum(['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']).optional(),
    }).parse(req.body);

    const schoolId = req.auth.schoolId;
    await assertSchoolRefs(schoolId, { class_id: body.class_id }, { class_id: 'classes' });
    const supabase = requireDb();

    let q = supabase.from('timetable_entries').select('*').eq('school_id', schoolId).eq('class_id', body.class_id);
    if (body.day_of_week) q = q.eq('day_of_week', body.day_of_week);
    const { data: rows, error: readErr } = await q;
    if (readErr) throw new ApiError(500, readErr.message);
    if (!rows?.length) {
      res.json({ data: { rows: 0, snapshotId: null } });
      return;
    }

    const { data: cls } = await supabase.from('classes').select('name').eq('id', body.class_id).maybeSingle();
    const scopeLabel = body.day_of_week ? `${cls?.name || 'Class'} · ${body.day_of_week}` : (cls?.name || 'Class');
    const snapshotId = randomUUID();
    const { error: snapErr } = await supabase.from('audit_logs').insert({
      school_id: schoolId,
      user_id: req.auth.userId || null,
      user_scope: req.auth.type || 'school',
      action: 'deleted',
      module: TRASH_MODULE,
      record_id: snapshotId,
      summary: `Timetable (${scopeLabel}, ${rows.length} lessons) · cleared`,
      metadata: {
        trash: true,
        table: 'timetable_entries',
        module: 'timetable',
        label: `Timetable · ${scopeLabel} (${rows.length} lessons)`,
        rows: rows.length,
        bulk: { timetable_entries: rows },
      },
    });
    if (snapErr) throw new ApiError(500, snapErr.message);

    let delQ = supabase.from('timetable_entries').delete().eq('school_id', schoolId).eq('class_id', body.class_id);
    if (body.day_of_week) delQ = delQ.eq('day_of_week', body.day_of_week);
    const { error: delErr } = await delQ;
    if (delErr) {
      await supabase.from('audit_logs').delete().eq('id', snapshotId).eq('module', TRASH_MODULE);
      throw new ApiError(500, delErr.message);
    }

    await audit(req, {
      module: 'timetable',
      action: 'cleared_class',
      recordId: body.class_id,
      summary: `Cleared ${rows.length} lesson(s) for ${scopeLabel}`,
      metadata: { snapshotId },
    });

    res.json({ data: { rows: rows.length, snapshotId } });
  } catch (e) { next(e); }
});

// Timetable rows store the full English day name; keep the dashboard in step with the picker.
const todayName = () => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date().getDay()];

/** Calendar day name in a school timezone (falls back to server-local). */
function todayNameTz(tz = 'Africa/Mogadishu') {
  try {
    const wd = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'long' }).format(new Date());
    return wd || todayName();
  } catch { return todayName(); }
}

/** ISO yyyy-mm-dd for "today" in a school timezone. */
function todayISOTz(tz = 'Africa/Mogadishu') {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    return parts; // en-CA yields yyyy-mm-dd
  } catch { return new Date().toISOString().slice(0, 10); }
}

async function buildDashboard(req, role) {  const supabase = requireDb();
  const schoolId = req.auth.schoolId;
  const count = async (t, fns = []) => {
    let q = supabase.from(t).select('*', { count: 'exact', head: true }).eq('school_id', schoolId);
    for (const fn of fns) q = fn(q);
    const { count } = await q;
    return count || 0;
  };

  const base = {
    school: req.auth.school,
    subscription: req.auth.subscription ? {
      plan: req.auth.subscription.plan?.name, status: req.auth.subscription.status, end_date: req.auth.subscription.end_date,
    } : null,
  };

  const studentCounts = async () => ({
    students: await count('students', [(q) => q.eq('status', 'active')]),
    teachers: await supabase.from('school_user_roles').select('user_id', { count: 'exact', head: true })
      .eq('school_id', schoolId).in('role_id', await roleIds(schoolId, ['teacher'])).then(({ count }) => count || 0),
    classes: await count('classes'),
    subjects: await count('subjects'),
  });

  async function roleIds(sid, names) {
    const { data } = await supabase.from('school_roles').select('id').eq('school_id', sid).in('name', names);
    return (data || []).map((r) => r.id);
  }

  const today = new Date().toISOString().slice(0, 10);
  const attendanceToday = async () => {
    const { data } = await supabase.from('attendance_records')
      .select('attendance_status').eq('school_id', schoolId).eq('attendance_date', today);
    const tally = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const r of data || []) tally[r.attendance_status] = (tally[r.attendance_status] || 0) + 1;
    const total = data?.length || 0;
    return { ...tally, total, rate: total ? Math.round(((tally.present + tally.late) / total) * 100) : null };
  };

  switch (role) {
    case 'school_admin': {
      const monthStart = `${today.slice(0, 7)}-01`;
      const sixWeeksAgo = new Date(Date.now() - 42 * 86400000).toISOString().slice(0, 10);
      const hasMt = await multiTenantSchemaReady().catch(() => false);
      const [
        counts, staff, att, outstanding, recentPays, withoutClass, monthPays, upcomingExams, announcements,
        recentAuditsRes, attSeriesRes, recentAppsRes,
      ] = await Promise.all([
        studentCounts(),
        count('school_users', [(q) => q.eq('status', 'active')]),
        attendanceToday(),
        supabase.from('student_fee_assignments').select('amount, discount, paid_amount').eq('school_id', schoolId).neq('status', 'paid'),
        supabase.from('fee_payments').select('id, amount, currency, paid_at, transaction_reference, students (full_name)').eq('school_id', schoolId).order('paid_at', { ascending: false }).limit(8),
        count('students', [(q) => q.eq('status', 'active').is('class_id', null)]),
        supabase.from('fee_payments').select('amount').eq('school_id', schoolId).eq('status', 'successful').gte('paid_at', monthStart).limit(20000),
        supabase.from('examinations').select('*').eq('school_id', schoolId).in('status', ['scheduled', 'in_progress']).order('created_at').limit(5),
        supabase.from('announcements').select('*').eq('school_id', schoolId).eq('status', 'published').order('created_at', { ascending: false }).limit(5),
        supabase.from('audit_logs').select('id, module, action, summary, created_at').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(6),
        supabase.from('attendance_records').select('attendance_date, attendance_status').eq('school_id', schoolId).gte('attendance_date', sixWeeksAgo).limit(20000),
        hasMt
          ? supabase.from('admission_applications').select('id, application_number, first_name, last_name, desired_level, status, created_at').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(4)
          : Promise.resolve({ data: [] }),
      ]);
      const sum = (rows) => (rows || []).reduce((s, r) => s + Number(r.amount), 0);
      const outstandingTotal = (outstanding.data || []).reduce((s, r) => s + Number(r.amount) - Number(r.discount) - Number(r.paid_amount), 0);

      // Bucket last 42 days into 6 weekly attendance percentages
      const weeklyAttendance = Array.from({ length: 6 }, (_, idx) => {
        const wStart = new Date(Date.now() - (6 - idx) * 7 * 86400000).toISOString().slice(0, 10);
        const wEnd = new Date(Date.now() - (5 - idx) * 7 * 86400000).toISOString().slice(0, 10);
        const rows = (attSeriesRes.data || []).filter((r) => r.attendance_date >= wStart && r.attendance_date <= wEnd);
        const ok = rows.filter((r) => r.attendance_status === 'present' || r.attendance_status === 'late').length;
        return {
          label: `Week ${idx + 1}`,
          total: rows.length,
          rate: rows.length ? Math.round((ok / rows.length) * 100) : null,
        };
      });

      return {
        ...base, ...counts, staff, attendanceToday: att,
        outstandingFees: Math.max(0, outstandingTotal),
        monthCollections: sum(monthPays.data),
        studentsWithoutClass: withoutClass,
        recentPayments: recentPays.data || [],
        upcomingExaminations: upcomingExams.data || [],
        announcements: announcements.data || [],
        recentAudits: recentAuditsRes.data || [],
        recentApplications: recentAppsRes.data || [],
        weeklyAttendance,
        usage: { students: counts.students, staff, subscription: req.auth.subscription },
      };
    }
    case 'principal':
    case 'vice_principal': {
      const [counts, att, pendingApprovals, exams] = await Promise.all([
        studentCounts(), attendanceToday(),
        supabase.from('result_approvals').select('*').eq('school_id', schoolId).eq('status', 'pending').limit(10),
        supabase.from('examinations').select('*').eq('school_id', schoolId).in('status', ['scheduled', 'in_progress']).limit(5),
      ]);
      return { ...base, ...counts, attendanceToday: att, pendingResultApprovals: pendingApprovals.data || [], upcomingExaminations: exams.data || [] };
    }
    case 'registrar': {
      const [total, recent, byClass] = await Promise.all([
        count('students'),
        supabase.from('students').select('id, first_name, last_name, admission_number, status, created_at, class_id').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(8),
        supabase.from('students').select('class_id, classes(name)').eq('school_id', schoolId).eq('status', 'active'),
      ]);
      const classDist = {};
      for (const s of byClass.data || []) {
        const n = s.classes?.name || 'Unassigned';
        classDist[n] = (classDist[n] || 0) + 1;
      }
      return { ...base, totalStudents: total, recentStudents: recent.data || [], studentsByClass: classDist,
        pendingAdmissions: await supabase.from('students').select('*', { count: 'exact', head: true }).eq('school_id', schoolId).eq('status', 'active').is('class_id', null).then(({ count }) => count || 0) };
    }
    case 'accountant': {
      const { data: assigns } = await supabase.from('student_fee_assignments').select('amount, paid_amount, status').eq('school_id', schoolId);
      const expected = (assigns || []).reduce((s, r) => s + Number(r.amount), 0);
      const collected = (assigns || []).reduce((s, r) => s + Number(r.paid_amount), 0);
      const monthStart = new Date(); monthStart.setDate(1);
      const { data: monthPays } = await supabase.from('fee_payments').select('amount').eq('school_id', schoolId).gte('paid_at', monthStart.toISOString());
      const { data: todayPays } = await supabase.from('fee_payments').select('*, students(first_name, last_name, admission_number)').eq('school_id', schoolId).gte('paid_at', today).order('paid_at', { ascending: false }).limit(10);
      const { data: expenses } = await supabase.from('expenses').select('amount').eq('school_id', schoolId);
      const expenseTotal = (expenses || []).reduce((s, r) => s + Number(r.amount), 0);
      return { ...base,
        totals: { expected, collected, outstanding: expected - collected, expenses: expenseTotal,
          monthCollections: (monthPays || []).reduce((s, r) => s + Number(r.amount), 0) },
        todayCollections: todayPays.data || [],
        pendingExpenseApprovals: await supabase.from('expenses').select('*', { count: 'exact', head: true }).eq('school_id', schoolId).eq('status', 'pending_approval').then(({ count }) => count || 0) };
    }
    case 'exam_officer': {
      const { data: exams } = await supabase.from('examinations').select('*').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(10);
      const { data: marksStatus } = await supabase.from('marks').select('approval_status').eq('school_id', schoolId);
      const tally = { draft: 0, submitted: 0, approved: 0, rejected: 0 };
      for (const m of marksStatus || []) tally[m.approval_status] = (tally[m.approval_status] || 0) + 1;
      return { ...base, examinations: exams || [], marksStatus: tally,
        pendingApprovals: await supabase.from('result_approvals').select('*', { count: 'exact', head: true }).eq('school_id', schoolId).eq('status', 'pending').then(({ count }) => count || 0) };
    }
    case 'teacher': {
      const uid = req.auth.userId;
      const { data: assignments } = await supabase.from('teacher_assignments')
        .select('class_id, subject_id, classes(name), subjects(name)').eq('school_user_id', uid).eq('school_id', schoolId);
      const classIds = [...new Set((assignments || []).map((a) => a.class_id).filter(Boolean))];
      const { data: tSettings } = await supabase.from('school_settings')
        .select('timezone, school_working_days, academic_year_id').eq('school_id', schoolId).maybeSingle();
      const tz = tSettings?.timezone || 'Africa/Mogadishu';
      const day = todayNameTz(tz);
      const teacherToday = todayISOTz(tz);
      let timetable = [];
      const hasNewTt = await timetableMgmtSchemaReady();
      const { data: schoolTts } = hasNewTt
        ? await supabase.from('timetables').select('id, status').eq('school_id', schoolId)
        : { data: [] };
      if (hasNewTt && schoolTts?.length) {
        const pubIds = schoolTts.filter((t) => t.status === 'published').map((t) => t.id);
        if (pubIds.length) {
          const { data: lessons } = await supabase.from('timetable_lessons')
            .select(PERSONAL_LESSON_SELECT)
            .eq('school_id', schoolId).eq('teacher_id', uid).eq('day_of_week', day)
            .in('timetable_id', pubIds);
          timetable = compatEntriesFromLessons(lessons);
        }
      } else {
        const { data: legacy } = await supabase.from('timetable_entries')
          .select('*, classes(name), subjects(name), timetable_periods(name, start_time, end_time), classrooms(name)')
          .eq('school_id', schoolId).eq('teacher_id', uid).eq('day_of_week', day)
          .order('start_time', { foreignTable: 'timetable_periods' });
        timetable = legacy || [];
      }
      const { data: sessionToday } = await supabase.from('attendance_sessions')
        .select('id, class_id, status, classes(name)').eq('school_id', schoolId).eq('session_date', teacherToday).in('class_id', classIds.length ? classIds : ['00000000-0000-0000-0000-000000000000']);
      const { data: openAssignments } = await supabase.from('assignments').select('id, title, due_date, class_id, classes(name)')
        .eq('school_id', schoolId).eq('teacher_id', uid).eq('status', 'open').order('due_date').limit(8);
      // Sort today's lessons chronologically by start time.
      timetable = sortTimetableEntries(timetable);
      const { data: meRow } = await supabase.from('school_users')
        .select('id, full_name, email, avatar_url').eq('id', uid).eq('school_id', schoolId).maybeSingle();
      let academicYear = null;
      const yearId = tSettings?.academic_year_id;
      const { data: curYear } = await supabase.from('academic_years')
        .select('id, name, is_current, start_date, end_date').eq('school_id', schoolId).eq('is_current', true).limit(1).maybeSingle();
      if (yearId) {
        const { data: y } = await supabase.from('academic_years').select('id, name, is_current, start_date, end_date').eq('id', yearId).maybeSingle();
        academicYear = y || curYear || null;
      } else { academicYear = curYear || null; }
      // Fall back to the academic year of this teacher's published timetables.
      if (!academicYear && hasNewTt) {
        const pubIds = (schoolTts || []).filter((t) => t.status === 'published').map((t) => t.id);
        const { data: teacherLessonYear } = pubIds.length
          ? await supabase.from('timetable_lessons')
            .select('academic_years(id, name, is_current, start_date, end_date)')
            .eq('school_id', schoolId).eq('teacher_id', uid).in('timetable_id', pubIds).limit(1).maybeSingle()
          : { data: null };
        if (teacherLessonYear?.academic_years) {
          academicYear = teacherLessonYear.academic_years;
        } else {
          const { data: pubTt } = await supabase.from('timetables')
            .select('academic_year_id, academic_years(id, name, is_current, start_date, end_date)')
            .eq('school_id', schoolId).eq('status', 'published').limit(1).maybeSingle();
          academicYear = pubTt?.academic_years || null;
        }
      }
      return {
        ...base,
        myClasses: assignments || [],
        todayTimetable: timetable,
        attendanceSessionsToday: sessionToday || [],
        myAssignments: openAssignments || [],
        teacher: meRow || null,
        day,
        today: teacherToday,
        timezone: tz,
        workingDays: normalizeSchoolDays(tSettings?.school_working_days),
        academicYear,
      };
    }
    case 'student': {
      const { data: rawStudent } = await supabase.from('students').select('*, classes(name), sections(name)')
        .eq('school_id', schoolId).eq('user_id', req.auth.userId).maybeSingle();
      if (!rawStudent) return { ...base, student: null };
      const [student] = await attachStudentPhotos(supabase, schoolId, [rawStudent]);

      const emptyId = '00000000-0000-0000-0000-000000000000';
      const [
        { data: att }, { data: settings }, { data: assignments }, { data: openWork }, { data: fees },
      ] = await Promise.all([
        supabase.from('attendance_records').select('attendance_status').eq('student_id', student.id),
        supabase.from('school_settings').select('school_working_days, timezone').eq('school_id', schoolId).maybeSingle(),
        supabase.from('assignment_submissions').select('assignment_id').eq('student_id', student.id),
        supabase.from('assignments').select('*, classes(name)')
          .eq('school_id', schoolId).eq('class_id', student.class_id || emptyId).eq('status', 'open'),
        supabase.from('student_fee_assignments').select('amount, paid_amount, status')
          .eq('student_id', student.id).neq('status', 'paid'),
      ]);
      const tally = { present: 0, absent: 0, late: 0, excused: 0 };
      for (const r of att || []) tally[r.attendance_status] = (tally[r.attendance_status] || 0) + 1;
      const total = att?.length || 0;
      const submitted = new Set((assignments || []).map((a) => a.assignment_id));
      const pending = (openWork || []).filter((a) => !submitted.has(a.id)).slice(0, 5);
      const feeBalance = (fees || []).reduce((s, r) => s + Number(r.amount) - Number(r.paid_amount), 0);

      const timezone = settings?.timezone || 'Africa/Mogadishu';
      const workingDays = normalizeSchoolDays(settings?.school_working_days);
      const day = todayNameTz(timezone);

      // The whole published week powers the timetable, upcoming classes and weekly lesson count.
      let weekTimetable = [];
      const hasNewTt = await timetableMgmtSchemaReady();
      const resolved = hasNewTt ? await resolvePublishedClassSchedule(supabase, schoolId, student, workingDays) : null;
      if (resolved) {
        weekTimetable = resolved.draftHidden ? [] : (resolved.lessons || []);
      } else {
        const { data: legacy } = await supabase.from('timetable_entries')
          .select(TIMETABLE_SELECT)
          .eq('school_id', schoolId).eq('class_id', student.class_id || emptyId);
        weekTimetable = sortTimetableEntries(legacy || []);
      }
      const activeWorkingDays = resolved?.workingDays?.length ? normalizeSchoolDays(resolved.workingDays) : workingDays;
      const todayTimetable = weekTimetable.filter((l) => String(l.day_of_week || '').toLowerCase().startsWith(String(day).toLowerCase().slice(0, 3)));

      // Subject cards: published timetable first, then the class-subject register fills any gaps.
      const subjectMap = new Map();
      const rememberSubject = (id, name, teacher, periods = 0) => {
        const key = id || name;
        if (!key || !name) return;
        const row = subjectMap.get(key) || { id: id || key, name, teacher: teacher || null, periods: 0 };
        if (teacher && !row.teacher) row.teacher = teacher;
        row.periods += periods;
        subjectMap.set(key, row);
      };
      for (const l of weekTimetable) {
        rememberSubject(l.subject_id || l.subjects?.id, l.subjects?.name, l.school_users?.full_name, 1);
      }
      if (student.class_id) {
        const { data: classSubjects } = await supabase.from('class_subjects')
          .select('subject_id, status, subjects(id, name), school_users(full_name)')
          .eq('school_id', schoolId).eq('class_id', student.class_id);
        for (const cs of classSubjects || []) {
          if (cs.status && cs.status !== 'active') continue;
          rememberSubject(cs.subject_id || cs.subjects?.id, cs.subjects?.name, cs.school_users?.full_name);
        }
      }
      const subjects = [...subjectMap.values()].sort((a, b) => a.name.localeCompare(b.name));

      // Latest published examination that has approved marks for this learner.
      let results = null;
      const { data: exams } = await supabase.from('examinations')
        .select('id, name, created_at').eq('school_id', schoolId).eq('status', 'published')
        .order('created_at', { ascending: false }).limit(8);
      if (exams?.length) {
        const { data: markRows } = await supabase.from('marks')
          .select('examination_id, subject_id, marks_obtained, maximum_marks, approval_status, subjects(name)')
          .eq('school_id', schoolId).eq('student_id', student.id)
          .eq('approval_status', 'approved').in('examination_id', exams.map((e) => e.id));
        const byExam = new Map();
        for (const m of markRows || []) {
          const bucket = byExam.get(m.examination_id) || new Map();
          const key = m.subject_id || m.subjects?.name || 'subject';
          const row = bucket.get(key) || { name: m.subjects?.name || 'Subject', obtained: 0, maximum: 0 };
          row.obtained += Number(m.marks_obtained) || 0;
          row.maximum += Number(m.maximum_marks) || 0;
          bucket.set(key, row);
          byExam.set(m.examination_id, bucket);
        }
        const exam = exams.find((e) => (byExam.get(e.id)?.size || 0) > 0);
        if (exam) {
          const list = [...byExam.get(exam.id).values()]
            .filter((s) => s.maximum > 0)
            .map((s) => ({ ...s, percent: Math.round((s.obtained / s.maximum) * 1000) / 10 }))
            .sort((a, b) => a.name.localeCompare(b.name));
          const totalObt = list.reduce((x, s) => x + s.obtained, 0);
          const totalMax = list.reduce((x, s) => x + s.maximum, 0);
          results = {
            examination: { id: exam.id, name: exam.name },
            subjects: list, total_obtained: totalObt, total_maximum: totalMax,
            percent: totalMax ? Math.round((totalObt / totalMax) * 1000) / 10 : null,
          };
        }
      }

      const { data: noticeRows } = await supabase.from('announcements')
        .select('id, title, body, audience, class_id, published_at, created_at')
        .eq('school_id', schoolId).eq('status', 'published')
        .order('created_at', { ascending: false }).limit(8);
      const announcements = (noticeRows || [])
        .filter((a) => !a.audience || a.audience === 'all' || a.audience === 'students'
          || (a.audience === 'class' && a.class_id === student.class_id))
        .slice(0, 4);

      // School days still ahead in this school week; before the week opens, show the full week.
      const todayIndex = TIMETABLE_DAYS.indexOf(day);
      const remaining = TIMETABLE_DAYS
        .filter((d, index) => index >= Math.max(0, todayIndex) && activeWorkingDays.includes(d)).length;
      const schoolDaysLeft = remaining || activeWorkingDays.length;

      return {
        ...base, student,
        attendance: { ...tally, total, rate: total ? Math.round(((tally.present + tally.late) / total) * 100) : null },
        pendingAssignments: pending, todayTimetable, weekTimetable, workingDays: activeWorkingDays, timezone, today: day,
        thisWeekLessons: weekTimetable.length, schoolDaysLeft, subjects, results, announcements, feeBalance,
      };
    }
    case 'parent': {
      const { data: guardians } = await supabase.from('guardians').select('id').eq('school_id', schoolId).eq('user_id', req.auth.userId);
      const gids = (guardians || []).map((g) => g.id);
      const { data: links } = await supabase.from('student_guardians').select('student_id').eq('school_id', schoolId).in('guardian_id', gids.length ? gids : ['00000000-0000-0000-0000-000000000000']);
      const sids = [...new Set(links.map((l) => l.student_id))];
      const { data: children } = sids.length
        ? await supabase.from('students').select('*, classes(name), sections(name)').in('id', sids)
        : { data: [] };
      const enrichedChildren = await attachStudentPhotos(supabase, schoolId, children || []);
      return { ...base, children: enrichedChildren };
    }
    default: {
      // staff-type roles: announcements + minimal context
      const { data: announcements } = await supabase.from('announcements').select('*').eq('school_id', schoolId).eq('status', 'published').order('created_at', { ascending: false }).limit(5);
      return { ...base, announcements: announcements || [] };
    }
  }
}

function isPureTeacherScope(auth) {
  const roles = auth?.roles || [];
  const staffManager = roles.some((r) => ['school_admin', 'principal', 'vice_principal', 'registrar', 'exam_officer'].includes(r));
  const hasManage = auth?.permissions?.has?.('students.edit') || auth?.permissions?.has?.('school.edit');
  return !staffManager && !hasManage && roles.includes('teacher');
}

// ── Teacher Students Dashboard: scoped student list + stats + performance + activity ──
schoolRouter.get('/teacher/students', requirePermission('students.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const uid = req.auth.userId;
    const pureTeacher = isPureTeacherScope(req.auth);
    const scope = await resolveTeacherTeachingScope(supabase, schoolId, uid);

    const search = String(req.query.search || '').trim();
    const classFilter = req.query.class_id ? String(req.query.class_id) : '';
    const sectionFilter = req.query.section_id ? String(req.query.section_id) : '';
    const statusFilter = req.query.status ? String(req.query.status) : '';
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 8));

    // If pure teacher has no assigned classes yet, return empty structure cleanly.
    if (pureTeacher && scope.classIds.length === 0) {
      res.json({
        data: {
          stats: { totalStudents: 0, activeStudents: 0, inactiveStudents: 0, classesCount: 0 },
          classes: [],
          sections: [],
          students: [],
          total: 0,
          page,
          limit,
          performance: [],
          recentActivity: [],
        },
      });
      return;
    }

    const baseScopeClassIds = scope.classIds;
    const applyScope = (q) => (baseScopeClassIds.length ? q.in('class_id', baseScopeClassIds) : q);

    const [
      allStatsRes,
      sectionsRes,
      marksRes,
      attSessionsRes,
      recentMarksRes,
      approvalsRes,
    ] = await Promise.all([
      applyScope(supabase.from('students').select('id, status, class_id').eq('school_id', schoolId).limit(5000)),
      baseScopeClassIds.length
        ? supabase.from('sections').select('id, name, class_id').eq('school_id', schoolId).in('class_id', baseScopeClassIds).order('name')
        : supabase.from('sections').select('id, name, class_id').eq('school_id', schoolId).order('name'),
      baseScopeClassIds.length
        ? supabase.from('marks').select('subject_id, marks_obtained, maximum_marks, subjects(name)')
          .eq('school_id', schoolId).in('class_id', baseScopeClassIds).limit(3000)
        : Promise.resolve({ data: [] }),
      baseScopeClassIds.length
        ? supabase.from('attendance_sessions').select('id, session_date, class_id, status, classes(name), created_at')
          .eq('school_id', schoolId).in('class_id', baseScopeClassIds).order('created_at', { ascending: false }).limit(4)
        : Promise.resolve({ data: [] }),
      supabase.from('marks').select('id, marks_obtained, maximum_marks, updated_at, subjects(name), classes(name)')
        .eq('school_id', schoolId).eq('entered_by', uid).order('updated_at', { ascending: false }).limit(4),
      baseScopeClassIds.length
        ? supabase.from('result_approvals').select('id, status, updated_at, subjects(name), classes(name)')
          .eq('school_id', schoolId).in('class_id', baseScopeClassIds).eq('status', 'approved')
          .order('updated_at', { ascending: false }).limit(3)
        : Promise.resolve({ data: [] }),
    ]);

    const allRows = allStatsRes.data || [];
    const activeStudents = allRows.filter((r) => r.status === 'active').length;
    const stats = {
      totalStudents: allRows.length,
      activeStudents,
      inactiveStudents: allRows.length - activeStudents,
      classesCount: scope.classes.length,
    };

    let listQuery = applyScope(
      supabase.from('students')
        .select('id, user_id, admission_number, full_name, first_name, middle_name, last_name, gender, date_of_birth, photo_url, updated_at, status, class_id, section_id, academic_year_id, emergency_contact, address, classes(id, name), sections(id, name), academic_years(id, name)', { count: 'exact' })
        .eq('school_id', schoolId),
    ).order('full_name', { ascending: true });

    if (classFilter) listQuery = listQuery.eq('class_id', classFilter);
    if (sectionFilter) listQuery = listQuery.eq('section_id', sectionFilter);
    if (statusFilter) listQuery = listQuery.eq('status', statusFilter);
    if (search) listQuery = listQuery.or(`full_name.ilike.%${search}%,admission_number.ilike.%${search}%`);

    const from = (page - 1) * limit;
    const { data: rawStudents, count, error: sErr } = await listQuery.range(from, from + limit - 1);
    if (sErr) throw new ApiError(500, sErr.message);
    const students = await attachStudentPhotos(supabase, schoolId, rawStudents || []);

    // Subject performance averages across teacher's classes (and subjects when assigned).
    const perfMap = new Map();
    const subjectFilterSet = new Set(scope.subjectIds);
    for (const m of marksRes.data || []) {
      if (!m.subject_id || (subjectFilterSet.size && !subjectFilterSet.has(m.subject_id))) continue;
      const cur = perfMap.get(m.subject_id) || {
        subjectId: m.subject_id,
        name: m.subjects?.name || 'Subject',
        obtained: 0,
        max: 0,
        count: 0,
      };
      cur.obtained += Number(m.marks_obtained) || 0;
      cur.max += Number(m.maximum_marks) || 0;
      cur.count += 1;
      perfMap.set(m.subject_id, cur);
    }
    const performance = [...perfMap.values()]
      .filter((p) => p.max > 0)
      .map((p) => ({
        subjectId: p.subjectId,
        name: p.name,
        percent: Math.round((p.obtained / p.max) * 100),
        entries: p.count,
      }))
      .slice(0, 6);

    const recentActivity = [
      ...(attSessionsRes.data || []).map((a) => ({
        id: `att-${a.id}`,
        kind: 'attendance',
        title: `Attendance recorded - ${a.classes?.name || 'Class'} (${a.session_date})`,
        subtitle: `Status: ${a.status || 'recorded'}`,
        at: a.created_at || a.session_date,
      })),
      ...(recentMarksRes.data || []).map((m) => ({
        id: `mark-${m.id}`,
        kind: 'grade',
        title: `Grade updated - ${m.subjects?.name || 'Subject'}: ${m.marks_obtained}/${m.maximum_marks}`,
        subtitle: m.classes?.name || 'Class',
        at: m.updated_at,
      })),
      ...(approvalsRes.data || []).map((r) => ({
        id: `res-${r.id}`,
        kind: 'result',
        title: `Result published - ${r.subjects?.name || r.classes?.name || 'Exam'}`,
        subtitle: r.classes?.name || '',
        at: r.updated_at,
      })),
    ]
      .sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))
      .slice(0, 5);

    res.json({
      data: {
        stats,
        classes: scope.classes,
        sections: sectionsRes.data || [],
        students: students || [],
        total: count || 0,
        page,
        limit,
        performance,
        recentActivity,
      },
    });
  } catch (e) { next(e); }
});

// ── Teacher Student Profile detail (Academic Info, Timetable, Results, Attendance, Progress) ──
schoolRouter.get('/teacher/students/:studentId', requirePermission('students.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const studentId = req.params.studentId;
    const pureTeacher = isPureTeacherScope(req.auth);

    const { data: student, error: stErr } = await supabase.from('students')
      .select('*, classes(id, name), sections(id, name), academic_years(id, name)')
      .eq('school_id', schoolId).eq('id', studentId).maybeSingle();
    if (stErr) throw new ApiError(500, stErr.message);
    if (!student) throw new ApiError(404, 'Student not found.');

    if (pureTeacher) {
      const scope = await resolveTeacherTeachingScope(supabase, schoolId, req.auth.userId);
      if (student.class_id && !scope.classIds.includes(student.class_id)) {
        throw new ApiError(403, 'You can only view students in your assigned classes.');
      }
    }

    const [
      { data: guardianLinks },
      { data: userRow },
      { data: classSubjs },
      { data: attRows },
      { data: marksRows },
      hasNewTt,
    ] = await Promise.all([
      supabase.from('student_guardians')
        .select('is_primary, relationship, guardians(id, full_name, phone, email, relationship)')
        .eq('school_id', schoolId).eq('student_id', student.id),
      student.user_id
        ? supabase.from('school_users').select('email, full_name').eq('id', student.user_id).maybeSingle()
        : Promise.resolve({ data: null }),
      student.class_id
        ? supabase.from('class_subjects').select('subject_id, subjects(id, name, code)')
          .eq('school_id', schoolId).eq('class_id', student.class_id)
        : Promise.resolve({ data: [] }),
      supabase.from('attendance_records')
        .select('id, attendance_date, attendance_status, remarks, subjects(name)')
        .eq('school_id', schoolId).eq('student_id', student.id)
        .order('attendance_date', { ascending: false }).limit(20),
      supabase.from('marks')
        .select('id, marks_obtained, maximum_marks, approval_status, updated_at, subjects(id, name), examinations(id, name)')
        .eq('school_id', schoolId).eq('student_id', student.id)
        .order('updated_at', { ascending: false }).limit(40),
      timetableMgmtSchemaReady(),
    ]);

    let timetable = [];
    if (student.class_id) {
      const resolved = hasNewTt ? await resolvePublishedClassSchedule(supabase, schoolId, student, ['Sat', 'Sun', 'Mon', 'Tue', 'Wed']) : null;
      if (resolved && !resolved.draftHidden) {
        timetable = sortLessons(resolved.lessons || []);
      } else {
        const { data: legacy } = await supabase.from('timetable_entries')
          .select('*, subjects(name), timetable_periods(name, start_time, end_time, sort_order), school_users!timetable_entries_teacher_id_fkey(full_name), classrooms(name)')
          .eq('school_id', schoolId).eq('class_id', student.class_id);
        timetable = (legacy || []).map((e, idx) => ({
          ...e,
          period_number: e.timetable_periods?.sort_order ?? idx + 1,
          start_time: e.timetable_periods?.start_time || e.start_time,
          end_time: e.timetable_periods?.end_time || e.end_time,
        }));
      }
    }

    const attTally = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const r of attRows || []) attTally[r.attendance_status] = (attTally[r.attendance_status] || 0) + 1;
    const attTotal = (attRows || []).length;
    const attRate = attTotal ? Math.round(((attTally.present + attTally.late) / attTotal) * 100) : null;

    const primaryGuardian = (guardianLinks || []).find((g) => g.is_primary)?.guardians
      || (guardianLinks || [])[0]?.guardians
      || null;

    const subjects = (classSubjs || []).map((cs) => cs.subjects).filter(Boolean);

    // Subject progress aggregation
    const progMap = new Map();
    for (const m of marksRows || []) {
      const sid = m.subjects?.id || m.subjects?.name;
      if (!sid) continue;
      const cur = progMap.get(sid) || { name: m.subjects?.name || 'Subject', obtained: 0, max: 0, exams: 0 };
      cur.obtained += Number(m.marks_obtained) || 0;
      cur.max += Number(m.maximum_marks) || 0;
      cur.exams += 1;
      progMap.set(sid, cur);
    }
    const progress = [...progMap.values()].filter((p) => p.max > 0).map((p) => ({
      name: p.name,
      percent: Math.round((p.obtained / p.max) * 100),
      exams: p.exams,
    }));

    res.json({
      data: {
        student: {
          ...student,
          email: userRow?.email || primaryGuardian?.email || null,
          phone: student.emergency_contact || primaryGuardian?.phone || null,
        },
        guardian: primaryGuardian,
        subjects,
        timetable,
        attendance: { ...attTally, total: attTotal, rate: attRate, recent: attRows || [] },
        results: marksRows || [],
        progress,
      },
    });
  } catch (e) { next(e); }
});

// ── Teacher Assignments Dashboard overview ──
schoolRouter.get('/teacher/assignments', requirePermission('learning.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const uid = req.auth.userId;
    const scope = await resolveTeacherTeachingScope(supabase, schoolId, uid);

    let q = supabase.from('assignments')
      .select('*, classes(id, name), subjects(id, name)')
      .eq('school_id', schoolId)
      .order('created_at', { ascending: false })
      .limit(500);
    if (isPureTeacherScope(req.auth)) {
      if (scope.classIds.length) {
        q = q.or(`teacher_id.eq.${uid},class_id.in.(${scope.classIds.join(',')})`);
      } else {
        q = q.eq('teacher_id', uid);
      }
    }
    const { data: assignments, error: aErr } = await q;
    if (aErr) throw new ApiError(500, aErr.message);

    const rows = assignments || [];
    const assignmentIds = rows.map((a) => a.id);
    const classIds = [...new Set(rows.map((a) => a.class_id).filter(Boolean))];

    const [{ data: submissions }, { data: classStudents }] = await Promise.all([
      assignmentIds.length
        ? supabase.from('assignment_submissions')
          .select('id, assignment_id, student_id, note, file_path, file_name, submitted_at, is_late, students(id, user_id, full_name, admission_number, photo_url, updated_at), assignment_grades(id, marks, feedback)')
          .eq('school_id', schoolId).in('assignment_id', assignmentIds)
          .order('submitted_at', { ascending: false }).limit(500)
        : Promise.resolve({ data: [] }),
      classIds.length
        ? supabase.from('students').select('id, class_id')
          .eq('school_id', schoolId).eq('status', 'active').in('class_id', classIds).limit(5000)
        : Promise.resolve({ data: [] }),
    ]);

    const subStudents = await attachStudentPhotos(
      supabase,
      schoolId,
      (submissions || []).map((s) => s.students).filter(Boolean),
    );
    const subStudentMap = new Map(subStudents.map((s) => [s.id, s]));
    const enrichedSubmissions = (submissions || []).map((sub) => (
      sub.students?.id ? { ...sub, students: subStudentMap.get(sub.students.id) || sub.students } : sub
    ));

    const classCountMap = new Map();
    for (const s of classStudents || []) {
      classCountMap.set(s.class_id, (classCountMap.get(s.class_id) || 0) + 1);
    }
    const subCountMap = new Map();
    const subsByAssignment = new Map();
    for (const sub of enrichedSubmissions) {
      subCountMap.set(sub.assignment_id, (subCountMap.get(sub.assignment_id) || 0) + 1);
      if (!subsByAssignment.has(sub.assignment_id)) subsByAssignment.set(sub.assignment_id, []);
      subsByAssignment.get(sub.assignment_id).push(sub);
    }

    const enriched = rows.map((a) => ({
      ...a,
      submitted_count: subCountMap.get(a.id) || 0,
      total_students: classCountMap.get(a.class_id) || 0,
      submissions: subsByAssignment.get(a.id) || [],
    }));

    const titleById = new Map(rows.map((a) => [a.id, a.title]));
    const recentSubmissions = (submissions || []).slice(0, 6).map((s) => ({
      ...s,
      assignment_title: titleById.get(s.assignment_id) || 'Assignment',
      graded: (s.assignment_grades || []).length > 0,
    }));

    res.json({
      data: {
        assignments: enriched,
        recentSubmissions,
        teaching: scope,
      },
    });
  } catch (e) { next(e); }
});
