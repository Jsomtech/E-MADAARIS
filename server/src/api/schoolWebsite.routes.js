import { Router } from 'express';
import { randomUUID } from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { requireDb } from '../config/supabase.js';
import { ApiError } from '../middleware/error.js';
import { requireFeature, requirePermission } from '../middleware/rbac.js';
import { audit } from '../services/audit.js';
import { IMAGE_MIME, sniffImage } from '../core/images.js';
import { checkUsageLimit } from '../services/entitlement.js';
import { nextAdmissionNumber } from '../services/scopes.js';
import { provisionStudentAccounts } from '../services/studentAccounts.js';
import { assertSchoolRefs } from '../services/tenantRefs.js';
import { multiTenantSchemaReady } from '../services/schemaSupport.js';
import {
  buildDefaultWebsiteContent,
  invalidateTenantCache,
} from '../services/tenantDomains.js';

export const schoolWebsiteRouter = Router();

const BRANDING_BUCKET = 'school-branding';
const MAX_MEDIA_BYTES = 3 * 1024 * 1024;
const ALLOWED_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

const mediaUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MEDIA_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ok = ALLOWED_MIMES.includes(file.mimetype);
    cb(ok ? null : new ApiError(400, 'Image must be JPG, PNG, or WebP.'), ok);
  },
});

async function ensureBrandingBucket(supabase) {
  const { data: buckets, error } = await supabase.storage.listBuckets();
  if (error) throw new ApiError(502, `Storage unreachable: ${error.message}`);
  if (!(buckets || []).some((b) => b.name === BRANDING_BUCKET)) {
    const { error: cErr } = await supabase.storage.createBucket(BRANDING_BUCKET, {
      public: true,
      fileSizeLimit: MAX_MEDIA_BYTES,
    });
    if (cErr && !/already exists/i.test(cErr.message)) throw new ApiError(502, cErr.message);
  }
}

const websiteContentSchema = z.object({
  theme: z.object({}).passthrough().optional(),
  seo: z.object({}).passthrough().optional(),
  navigation: z.object({}).passthrough().optional(),
  homepage: z.object({}).passthrough().optional(),
  about: z.object({}).passthrough().optional(),
  academics: z.object({}).passthrough().optional(),
  admissions_info: z.object({}).passthrough().optional(),
  contact_info: z.object({}).passthrough().optional(),
});

// ── School Admin Website Management ───────────────────────────────────────

schoolWebsiteRouter.get('/', requirePermission('school.view'), requireFeature('public_website'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const ready = await multiTenantSchemaReady().catch(() => false);
    const defaults = buildDefaultWebsiteContent(req.auth.school, req.auth.settings);

    if (!ready) {
      return res.json({
        data: {
          schemaReady: false,
          school: req.auth.school,
          defaults,
          config: null,
          versions: [],
          domains: [],
          gallery: [],
          unreadMessages: 0,
        },
      });
    }

    const [cfgRes, verRes, domRes, galRes, msgCountRes] = await Promise.all([
      supabase.from('school_website_configs').select('*').eq('school_id', schoolId).maybeSingle(),
      supabase.from('school_website_versions').select('id, version_number, note, published_at, published_by')
        .eq('school_id', schoolId).order('version_number', { ascending: false }).limit(15),
      supabase.from('school_domains').select('*').eq('school_id', schoolId).order('is_primary', { ascending: false }),
      supabase.from('school_gallery_items').select('*').eq('school_id', schoolId)
        .order('sort_order', { ascending: true }).order('created_at', { ascending: false }).limit(100),
      supabase.from('school_contact_messages').select('id', { count: 'exact', head: true })
        .eq('school_id', schoolId).eq('status', 'new'),
    ]);

    res.json({
      data: {
        schemaReady: true,
        school: req.auth.school,
        defaults,
        config: cfgRes.data || null,
        versions: verRes.data || [],
        domains: domRes.data || [],
        gallery: galRes.data || [],
        unreadMessages: msgCountRes.count || 0,
      },
    });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.put('/draft', requirePermission('school.edit'), requireFeature('public_website'), async (req, res, next) => {
  try {
    if (!(await multiTenantSchemaReady().catch(() => false))) {
      throw new ApiError(409, 'Apply migration 0033_multitenant_websites.sql before editing website content.');
    }
    const body = websiteContentSchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: cur } = await supabase.from('school_website_configs').select('*').eq('school_id', schoolId).maybeSingle();
    const defaults = buildDefaultWebsiteContent(req.auth.school, req.auth.settings);
    const mergedDraft = {
      ...defaults,
      ...(cur?.draft_content || {}),
      ...body,
    };

    const payload = {
      school_id: schoolId,
      status: cur?.published_snapshot ? cur.status : 'draft',
      draft_content: mergedDraft,
      updated_by: req.auth.userId,
    };

    const { data, error } = await supabase.from('school_website_configs')
      .upsert(payload, { onConflict: 'school_id' })
      .select()
      .single();
    if (error) throw new ApiError(500, error.message);

    if (body.theme) {
      await supabase.from('school_settings').update({
        branding: { ...(req.auth.settings?.branding || {}), ...body.theme },
      }).eq('school_id', schoolId);
    }

    await audit(req, { module: 'website', action: 'draft_saved', recordId: data.id, summary: 'Saved school website draft' });
    res.json({ data });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.post('/publish', requirePermission('school.edit'), requireFeature('public_website'), async (req, res, next) => {
  try {
    if (!(await multiTenantSchemaReady().catch(() => false))) {
      throw new ApiError(409, 'Apply migration 0033_multitenant_websites.sql before publishing.');
    }
    const note = req.body?.note ? String(req.body.note).trim().slice(0, 200) : 'Published website update';
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: cur } = await supabase.from('school_website_configs').select('*').eq('school_id', schoolId).maybeSingle();
    const snapshot = cur?.draft_content && Object.keys(cur.draft_content).length
      ? cur.draft_content
      : buildDefaultWebsiteContent(req.auth.school, req.auth.settings);
    const nowIso = new Date().toISOString();

    const { data: updated, error } = await supabase.from('school_website_configs')
      .upsert({
        school_id: schoolId,
        status: 'published',
        draft_content: snapshot,
        published_snapshot: snapshot,
        published_at: nowIso,
        published_by: req.auth.userId,
        updated_by: req.auth.userId,
      }, { onConflict: 'school_id' })
      .select()
      .single();
    if (error) throw new ApiError(500, error.message);

    const { data: latestVer } = await supabase.from('school_website_versions')
      .select('version_number').eq('school_id', schoolId).order('version_number', { ascending: false }).limit(1).maybeSingle();
    const nextVer = (latestVer?.version_number || 0) + 1;
    await supabase.from('school_website_versions').insert({
      school_id: schoolId,
      version_number: nextVer,
      snapshot,
      note,
      published_by: req.auth.userId,
      published_at: nowIso,
    });

    invalidateTenantCache(req.auth.school?.subdomain);
    await audit(req, { module: 'website', action: 'published', recordId: updated.id, summary: `Published website v${nextVer}` });
    res.json({ data: { config: updated, version: nextVer } });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.post('/rollback/:versionId', requirePermission('school.edit'), requireFeature('public_website'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const { data: ver } = await supabase.from('school_website_versions')
      .select('*').eq('id', req.params.versionId).eq('school_id', schoolId).maybeSingle();
    if (!ver) throw new ApiError(404, 'Website version not found for this school.');

    const nowIso = new Date().toISOString();
    const { data: updated, error } = await supabase.from('school_website_configs')
      .upsert({
        school_id: schoolId,
        status: 'published',
        draft_content: ver.snapshot,
        published_snapshot: ver.snapshot,
        published_at: nowIso,
        published_by: req.auth.userId,
        updated_by: req.auth.userId,
      }, { onConflict: 'school_id' })
      .select()
      .single();
    if (error) throw new ApiError(500, error.message);

    invalidateTenantCache(req.auth.school?.subdomain);
    await audit(req, {
      module: 'website',
      action: 'rolled_back',
      recordId: updated.id,
      summary: `Rolled back public website to v${ver.version_number}`,
    });
    res.json({ data: updated });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.post('/banner', requirePermission('school.edit'), requireFeature('public_website'), mediaUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw new ApiError(400, 'Attach a JPG, PNG, or WebP banner image.');
    const ext = sniffImage(req.file.buffer);
    if (!ext) throw new ApiError(400, 'Invalid image bytes.');

    const supabase = requireDb();
    await ensureBrandingBucket(supabase);
    const path = `${req.auth.schoolId}/banner-${randomUUID()}.${ext}`;
    const { error: uErr } = await supabase.storage.from(BRANDING_BUCKET).upload(path, req.file.buffer, {
      contentType: IMAGE_MIME[ext], cacheControl: '31536000', upsert: false,
    });
    if (uErr) throw new ApiError(502, uErr.message);
    const { data: pub } = supabase.storage.from(BRANDING_BUCKET).getPublicUrl(path);

    await supabase.from('schools').update({ banner_url: pub.publicUrl }).eq('id', req.auth.schoolId);
    invalidateTenantCache(req.auth.school?.subdomain);
    await audit(req, { module: 'website', action: 'banner_uploaded', recordId: req.auth.schoolId });
    res.status(201).json({ data: { url: pub.publicUrl } });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.post('/gallery', requirePermission('school.edit'), requireFeature('public_website'), mediaUpload.single('file'), async (req, res, next) => {
  try {
    if (!(await multiTenantSchemaReady().catch(() => false))) {
      throw new ApiError(409, 'Apply migration 0033 before uploading gallery photos.');
    }
    if (!req.file) throw new ApiError(400, 'Attach a JPG, PNG, or WebP gallery photo.');
    const ext = sniffImage(req.file.buffer);
    if (!ext) throw new ApiError(400, 'Invalid image bytes.');

    const meta = z.object({
      title: z.string().trim().min(2).max(140),
      caption: z.string().trim().max(400).optional(),
      category: z.enum(['campus', 'events', 'facilities', 'activities']).default('campus'),
    }).parse(req.body || {});

    const supabase = requireDb();
    await ensureBrandingBucket(supabase);
    const path = `${req.auth.schoolId}/gallery-${randomUUID()}.${ext}`;
    const { error: uErr } = await supabase.storage.from(BRANDING_BUCKET).upload(path, req.file.buffer, {
      contentType: IMAGE_MIME[ext], cacheControl: '31536000', upsert: false,
    });
    if (uErr) throw new ApiError(502, uErr.message);
    const { data: pub } = supabase.storage.from(BRANDING_BUCKET).getPublicUrl(path);

    const { data: item, error } = await supabase.from('school_gallery_items').insert({
      school_id: req.auth.schoolId,
      title: meta.title,
      caption: meta.caption || null,
      category: meta.category,
      image_url: pub.publicUrl,
      is_published: true,
      created_by: req.auth.userId,
    }).select().single();
    if (error) throw new ApiError(500, error.message);

    await audit(req, { module: 'website', action: 'gallery_added', recordId: item.id, summary: item.title });
    res.status(201).json({ data: item });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.delete('/gallery/:id', requirePermission('school.edit'), requireFeature('public_website'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const { data, error } = await supabase.from('school_gallery_items')
      .delete().eq('id', req.params.id).eq('school_id', req.auth.schoolId).select().maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!data) throw new ApiError(404, 'Gallery item not found.');

    const marker = `/object/public/${BRANDING_BUCKET}/`;
    const idx = String(data.image_url || '').indexOf(marker);
    if (idx !== -1) {
      const storagePath = decodeURIComponent(data.image_url.slice(idx + marker.length).split('?')[0]);
      if (storagePath.startsWith(`${req.auth.schoolId}/`)) {
        await supabase.storage.from(BRANDING_BUCKET).remove([storagePath]).catch(() => {});
      }
    }
    await audit(req, { module: 'website', action: 'gallery_removed', recordId: req.params.id });
    res.json({ data: { deleted: true } });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.get('/messages', requirePermission('school.view'), async (req, res, next) => {
  try {
    if (!(await multiTenantSchemaReady().catch(() => false))) return res.json({ data: [] });
    let q = requireDb().from('school_contact_messages').select('*')
      .eq('school_id', req.auth.schoolId).order('created_at', { ascending: false }).limit(200);
    if (req.query.status) q = q.eq('status', String(req.query.status));
    const { data, error } = await q;
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [] });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.patch('/messages/:id', requirePermission('school.edit'), async (req, res, next) => {
  try {
    const { status } = z.object({ status: z.enum(['new', 'read', 'replied', 'archived']) }).parse(req.body || {});
    const { data, error } = await requireDb().from('school_contact_messages')
      .update({ status, handled_by: req.auth.userId, handled_at: new Date().toISOString() })
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId)
      .select().maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!data) throw new ApiError(404, 'Message not found.');
    res.json({ data });
  } catch (e) { next(e); }
});

// ── Public Online Admissions Application Review & Enrolment ───────────────
schoolWebsiteRouter.get('/applications', requirePermission('admissions.view', 'students.view'), async (req, res, next) => {
  try {
    if (!(await multiTenantSchemaReady().catch(() => false))) return res.json({ data: [] });
    let q = requireDb().from('admission_applications')
      .select('*, classes(id, name)')
      .eq('school_id', req.auth.schoolId)
      .order('created_at', { ascending: false })
      .limit(300);
    if (req.query.status) q = q.eq('status', String(req.query.status));
    const { data, error } = await q;
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [] });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.patch('/applications/:id', requirePermission('admissions.approve', 'admissions.edit', 'students.create'), async (req, res, next) => {
  try {
    const body = z.object({
      status: z.enum(['submitted', 'under_review', 'approved', 'rejected']),
      review_notes: z.string().trim().max(500).optional(),
    }).parse(req.body || {});
    const { data, error } = await requireDb().from('admission_applications')
      .update({
        status: body.status,
        review_notes: body.review_notes || null,
        reviewed_by: req.auth.userId,
        reviewed_at: new Date().toISOString(),
      })
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId)
      .neq('status', 'enrolled')
      .select('*, classes(id, name)').maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!data) throw new ApiError(404, 'Admission application not found or already enrolled.');
    await audit(req, { module: 'admissions', action: `application_${body.status}`, recordId: data.id, summary: data.application_number });
    res.json({ data });
  } catch (e) { next(e); }
});

schoolWebsiteRouter.post('/applications/:id/enrol', requirePermission('admissions.approve', 'students.create'), async (req, res, next) => {
  try {
    const body = z.object({
      class_id: z.string().uuid().optional().nullable(),
      section_id: z.string().uuid().optional().nullable(),
      academic_year_id: z.string().uuid().optional().nullable(),
    }).parse(req.body || {});

    const lim = await checkUsageLimit(req.auth, 'students', 'max_students');
    if (!lim.ok) throw new ApiError(lim.status, lim.error);

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const { data: appRow } = await supabase.from('admission_applications')
      .select('*').eq('id', req.params.id).eq('school_id', schoolId).maybeSingle();
    if (!appRow) throw new ApiError(404, 'Admission application not found.');
    if (appRow.status === 'enrolled' || appRow.enrolled_student_id) {
      throw new ApiError(409, 'This application has already been enrolled as a student.');
    }
    if (appRow.status === 'rejected') {
      throw new ApiError(400, 'Rejected applications cannot be enrolled unless reopened.');
    }

    const classId = body.class_id ?? appRow.desired_class_id ?? null;
    await assertSchoolRefs(schoolId, {
      class_id: classId,
      section_id: body.section_id || null,
      academic_year_id: body.academic_year_id || null,
    }, { class_id: 'classes', section_id: 'sections', academic_year_id: 'academic_years' });

    const admissionNumber = await nextAdmissionNumber(schoolId, body.academic_year_id || null, {
      schoolName: req.auth.school?.school_name,
    });

    const { data: student, error: stErr } = await supabase.from('students').insert({
      school_id: schoolId,
      admission_number: admissionNumber,
      first_name: appRow.first_name,
      middle_name: appRow.middle_name || null,
      last_name: appRow.last_name || null,
      gender: appRow.gender || null,
      date_of_birth: appRow.date_of_birth || null,
      previous_school: appRow.previous_school || null,
      class_id: classId,
      section_id: body.section_id || null,
      academic_year_id: body.academic_year_id || null,
      address: appRow.address || null,
      emergency_contact: appRow.guardian_phone || null,
      status: 'active',
    }).select().single();
    if (stErr) throw new ApiError(500, stErr.message);

    // Link guardian record
    if (appRow.guardian_name) {
      const { data: guardian } = await supabase.from('guardians').insert({
        school_id: schoolId,
        full_name: appRow.guardian_name,
        phone: appRow.guardian_phone || null,
        email: appRow.guardian_email || null,
        address: appRow.address || null,
        relationship: 'parent',
      }).select('id').single();
      if (guardian?.id) {
        await supabase.from('student_guardians').insert({
          school_id: schoolId,
          student_id: student.id,
          guardian_id: guardian.id,
          relationship: 'parent',
          is_primary: true,
        });
      }
    }

    await provisionStudentAccounts(schoolId, [student]).catch(() => {});

    await supabase.from('admission_applications').update({
      status: 'enrolled',
      enrolled_student_id: student.id,
      reviewed_by: req.auth.userId,
      reviewed_at: new Date().toISOString(),
    }).eq('id', appRow.id).eq('school_id', schoolId);

    await audit(req, {
      module: 'admissions',
      action: 'application_enrolled',
      recordId: student.id,
      summary: `Enrolled applicant ${appRow.application_number} as ${admissionNumber}`,
    });

    res.status(201).json({ data: { student, admission_number: admissionNumber, application_id: appRow.id } });
  } catch (e) { next(e); }
});
