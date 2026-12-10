import { Router } from 'express';
import { z } from 'zod';
import { db, requireDb } from '../../config/supabase.js';
import { ApiError } from '../../middleware/error.js';
import { requirePermission } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import { recordDeletion } from '../../services/trash.js';
import { alertUsers, audienceUserIds, notifyLater, notify } from '../../services/notify.js';
import { taughtClassIds as composeTaughtClassIds } from '../../services/notifyCompose.js';
import { isPortalOnly, portalClassIds } from '../../services/scopes.js';
import { announcementOpsColumns, notificationOpsReady, publicAnnouncementColumns, timetableMgmtSchemaReady } from '../../services/schemaSupport.js';
import { invalidateTenantCache } from '../../services/tenantDomains.js';
import { assertSchoolRefs } from '../../services/tenantRefs.js';

export const announcementsFlowRouter = Router();

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const trimStr = (max = 5000) => z.preprocess(
  (v) => (v === '' || v === undefined ? undefined : v),
  z.string().trim().max(max),
);
const optionalUuid = z.preprocess(
  (v) => (v === '' || v === undefined || v === null ? undefined : v),
  z.string().uuid(),
);

export const createAnnouncementSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(200),
  body: trimStr(5000).optional(),
  audience: z.enum(['all', 'students', 'parents', 'teachers', 'staff', 'class', 'all_my_classes']).default('class'),
  class_id: optionalUuid.optional(),
  priority: z.enum(['low', 'normal', 'high', 'important', 'urgent']).default('normal'),
  scheduled_at: trimStr(64).optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  is_public: z.boolean().optional(),
  summary: trimStr(320).optional(),
  image_url: trimStr(1000).optional(),
});

export const updateAnnouncementSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  body: trimStr(5000).nullable().optional(),
  audience: z.enum(['all', 'students', 'parents', 'teachers', 'staff', 'class']).optional(),
  class_id: optionalUuid.nullable().optional(),
  priority: z.enum(['low', 'normal', 'high', 'important', 'urgent']).optional(),
  scheduled_at: trimStr(64).nullable().optional(),
  status: z.enum(['draft', 'published', 'archived']).optional(),
  is_public: z.boolean().optional(),
  summary: trimStr(320).nullable().optional(),
  image_url: trimStr(1000).nullable().optional(),
});

export function normalizePriority(value) {
  const v = String(value || 'normal').trim().toLowerCase();
  if (v === 'important' || v === 'high') return 'high';
  if (v === 'urgent') return 'urgent';
  if (v === 'low') return 'low';
  return 'normal';
}

export function mayAnnounceSchoolWide(auth) {
  return Boolean(
    auth?.isSuperAdmin
    || auth?.permissions?.has?.('announcements.publish')
    || auth?.permissions?.has?.('announcements.create'),
  );
}

export function mayManageAllAnnouncements(auth) {
  return Boolean(
    mayAnnounceSchoolWide(auth)
    || auth?.permissions?.has?.('announcements.edit')
    || auth?.permissions?.has?.('announcements.delete')
    || auth?.permissions?.has?.('announcements.manage')
    || auth?.permissions?.has?.('school.edit'),
  );
}

export function mayDeleteAnyAnnouncement(auth) {
  return Boolean(
    auth?.isSuperAdmin
    || auth?.permissions?.has?.('announcements.delete')
    || auth?.permissions?.has?.('announcements.manage')
    || auth?.permissions?.has?.('announcements.publish')
    || auth?.permissions?.has?.('school.edit'),
  );
}

export function canTeacherComposeAnnouncements(auth) {
  return Boolean(auth?.permissions?.has?.('notifications.send'));
}

export function validateCreateScope(auth, body, taughtIds = []) {
  const schoolWide = mayAnnounceSchoolWide(auth);
  if (!schoolWide) {
    if (!canTeacherComposeAnnouncements(auth)) {
      throw new ApiError(403, 'You do not have permission to create announcements.');
    }
    if (body.audience !== 'class' && body.audience !== 'all_my_classes') {
      throw new ApiError(403, 'Teachers can only publish class announcements for their assigned classes.');
    }
    if (!taughtIds.length) {
      throw new ApiError(403, 'You have no assigned classes yet, so there is no class audience to address.');
    }
    if (body.audience === 'class') {
      if (!body.class_id) {
        throw new ApiError(400, 'Please select a class to publish this announcement to.');
      }
      if (!taughtIds.includes(body.class_id)) {
        throw new ApiError(403, 'You may only publish announcements to classes you are assigned to.');
      }
      return [body.class_id];
    }
    return [...new Set(taughtIds)];
  }

  if (body.audience === 'class' && !body.class_id) {
    throw new ApiError(400, 'Select a class when audience is Class.');
  }
  if (body.audience === 'all_my_classes') {
    if (!taughtIds.length) {
      throw new ApiError(400, 'No assigned classes found; choose a school audience or specific class instead.');
    }
    return [...new Set(taughtIds)];
  }
  return body.class_id ? [body.class_id] : [null];
}

export function isAnnouncementVisibleToActor(row, {
  portalRole, portalClassSet, fullManager, userId, teacherClassSet,
}) {
  if (portalRole) {
    if (row.status !== 'published') return false;
    if (row.class_id && !portalClassSet.has(row.class_id)) return false;
    if (portalRole === 'student') {
      return ['all', 'students', 'class'].includes(row.audience || 'all');
    }
    if (portalRole === 'parent') {
      return ['all', 'parents', 'class'].includes(row.audience || 'all');
    }
    return false;
  }

  if (fullManager) return true;
  if (row.created_by && row.created_by === userId) return true;
  if (row.status !== 'published') return false;

  if (!row.class_id) {
    return ['all', 'teachers', 'staff', 'students', 'parents'].includes(row.audience || 'all');
  }
  return teacherClassSet.has(row.class_id);
}

async function resolveTeacherClasses(supabase, schoolId, userId) {
  const hasNewTt = await timetableMgmtSchemaReady();
  const [composedIds, { data: taRows }, { data: legacyRows }, pubRowsRes] = await Promise.all([
    composeTaughtClassIds(supabase, schoolId, userId),
    supabase.from('teacher_assignments').select('class_id, classes(id, name)')
      .eq('school_id', schoolId).eq('school_user_id', userId).not('class_id', 'is.null').limit(200),
    supabase.from('timetable_entries').select('class_id, classes(id, name)')
      .eq('school_id', schoolId).eq('teacher_id', userId).not('class_id', 'is.null').limit(500),
    hasNewTt
      ? supabase.from('timetable_lessons').select('class_id, classes(id, name), timetables!inner(status)')
        .eq('school_id', schoolId).eq('teacher_id', userId).eq('timetables.status', 'published').limit(500)
      : Promise.resolve({ data: [] }),
  ]);

  const classMap = new Map();
  for (const row of [...(taRows || []), ...(legacyRows || []), ...(pubRowsRes?.data || [])]) {
    if (row.class_id && !classMap.has(row.class_id)) {
      classMap.set(row.class_id, row.classes?.name || 'Class');
    }
  }
  const missingIds = composedIds.filter((id) => !classMap.has(id));
  if (missingIds.length) {
    const { data: homerooms } = await supabase.from('classes').select('id, name')
      .eq('school_id', schoolId).in('id', missingIds);
    for (const c of homerooms || []) classMap.set(c.id, c.name);
  }

  return [...classMap.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function noticePreview(text) {
  if (!text) return null;
  const clean = String(text).replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim();
  return clean.length <= 180 ? clean : `${clean.slice(0, 177).trimEnd()}...`;
}

function fanOutAnnouncement(req, row) {
  if (!row || row.status !== 'published') return;
  const authorId = req.auth.userId;
  const priority = normalizePriority(row.priority);
  alertUsers(req, async (supabase, schoolId) => {
    const ids = await audienceUserIds(supabase, schoolId, {
      audience: row.audience || 'all',
      classId: row.class_id || null,
    });
    return ids.filter((id) => id && id !== authorId);
  }, {
    category: 'announcements',
    title: row.title,
    body: noticePreview(row.body),
    link: '/m/announcements',
    priority,
    batchId: row.id,
  });
}

async function promoteDueAnnouncements(supabase, schoolId, hasOpsCols) {
  if (!hasOpsCols) return;
  const nowIso = new Date().toISOString();
  const { data: due } = await supabase.from('announcements')
    .select('id, school_id, audience, class_id, title, body, priority, scheduled_at, created_by')
    .eq('school_id', schoolId)
    .eq('status', 'draft')
    .not('scheduled_at', 'is', null)
    .lte('scheduled_at', nowIso)
    .limit(20);
  for (const row of due || []) {
    const { data: published } = await supabase.from('announcements')
      .update({ status: 'published', published_at: row.scheduled_at || nowIso })
      .eq('id', row.id)
      .eq('school_id', schoolId)
      .eq('status', 'draft')
      .select()
      .maybeSingle();
    if (!published) continue;
    notifyLater(`scheduled-announcement:${published.id}`, async () => {
      const ids = await audienceUserIds(db(), schoolId, {
        audience: published.audience || 'all',
        classId: published.class_id || null,
      });
      return notify(db(), ids.filter((id) => id && id !== published.created_by), {
        schoolId,
        scope: 'school',
        category: 'announcements',
        title: published.title,
        body: noticePreview(published.body),
        link: '/m/announcements',
        priority: normalizePriority(published.priority),
        batchId: published.id,
      });
    });
  }
}

function audienceLabelFor(row) {
  if (row.audience === 'class') return row.classes?.name || 'Class';
  if (row.audience === 'students') return row.classes?.name ? `${row.classes.name} Students` : 'All Students';
  if (row.audience === 'parents') return row.classes?.name ? `${row.classes.name} Parents` : 'All Parents';
  if (row.audience === 'teachers') return 'All Teachers';
  if (row.audience === 'staff') return 'All Staff';
  return 'All Users';
}

function ymInTz(date, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit' }).format(date);
  } catch {
    return new Date(date).toISOString().slice(0, 7);
  }
}

function dayInTz(date, timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  } catch {
    return new Date(date).toISOString().slice(0, 10);
  }
}

// ── GET /school/announcements/overview ──────────────────────────
announcementsFlowRouter.get('/overview', requirePermission('announcements.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const userId = req.auth.userId;
    const hasOpsCols = await announcementOpsColumns();
    await promoteDueAnnouncements(supabase, schoolId, hasOpsCols);

    const portalOnly = isPortalOnly(req.auth);
    const portalRole = portalOnly
      ? (req.auth.roles?.includes('student') ? 'student' : 'parent')
      : null;
    const fullManager = !portalOnly && mayManageAllAnnouncements(req.auth);
    const schoolWideCompose = !portalOnly && mayAnnounceSchoolWide(req.auth);
    const teacherCompose = !portalOnly && canTeacherComposeAnnouncements(req.auth);

    const [pClassIds, teacherClasses, schoolClassesRes, settingsRes, rowsRes] = await Promise.all([
      portalOnly ? portalClassIds(req.auth) : Promise.resolve([]),
      !portalOnly && !schoolWideCompose ? resolveTeacherClasses(supabase, schoolId, userId) : Promise.resolve([]),
      schoolWideCompose
        ? supabase.from('classes').select('id, name').eq('school_id', schoolId).order('name').limit(300)
        : Promise.resolve({ data: [] }),
      supabase.from('school_settings').select('timezone').eq('school_id', schoolId).maybeSingle(),
      supabase.from('announcements')
        .select('*, classes(id, name)')
        .eq('school_id', schoolId)
        .order('created_at', { ascending: false })
        .limit(250),
    ]);
    if (rowsRes.error) throw new ApiError(500, rowsRes.error.message);

    const portalClassSet = new Set(pClassIds || []);
    const teacherClassSet = new Set((teacherClasses || []).map((c) => c.id));
    const visible = (rowsRes.data || []).filter((row) => isAnnouncementVisibleToActor(row, {
      portalRole,
      portalClassSet,
      fullManager,
      userId,
      teacherClassSet,
    }));

    const annIds = visible.map((r) => r.id).filter(Boolean);
    const creatorIds = [...new Set(visible.map((r) => r.created_by).filter(Boolean))];
    const hasNotifBatch = await notificationOpsReady();

    const [authorsRes, notifReadsRes, auditViewsRes] = await Promise.all([
      creatorIds.length
        ? supabase.from('school_users').select('id, full_name, avatar_url').eq('school_id', schoolId).in('id', creatorIds)
        : Promise.resolve({ data: [] }),
      annIds.length && hasNotifBatch
        ? supabase.from('notifications').select('batch_id, recipient_user_id')
          .eq('school_id', schoolId).eq('is_read', true).in('batch_id', annIds).limit(5000)
        : Promise.resolve({ data: [] }),
      annIds.length
        ? supabase.from('audit_logs').select('record_id, user_id')
          .eq('school_id', schoolId).eq('module', 'announcements').eq('action', 'viewed')
          .in('record_id', annIds).limit(5000)
        : Promise.resolve({ data: [] }),
    ]);

    const authorMap = new Map((authorsRes.data || []).map((u) => [u.id, u]));
    const viewerSets = new Map();
    const recordViewer = (annId, viewerId) => {
      if (!annId || !viewerId) return;
      let set = viewerSets.get(annId);
      if (!set) { set = new Set(); viewerSets.set(annId, set); }
      set.add(viewerId);
    };
    for (const r of notifReadsRes.data || []) recordViewer(r.batch_id, r.recipient_user_id);
    for (const r of auditViewsRes.data || []) recordViewer(r.record_id, r.user_id);

    const timezone = settingsRes.data?.timezone || 'Africa/Mogadishu';
    const now = new Date();
    const curMonth = ymInTz(now, timezone);
    const weekAgoMs = now.getTime() - (7 * 86400_000);
    const todayStr = dayInTz(now, timezone);

    const items = visible.map((row) => {
      const viewsCount = viewerSets.get(row.id)?.size || 0;
      const isOwner = Boolean(row.created_by && row.created_by === userId);
      const canEditRow = Boolean(!portalOnly && (fullManager || (teacherCompose && isOwner)));
      const canDeleteRow = Boolean(
        !portalOnly && (mayDeleteAnyAnnouncement(req.auth) || ((fullManager || teacherCompose) && isOwner)),
      );
      return {
        ...row,
        priority: normalizePriority(row.priority),
        views_count: viewsCount,
        author: row.created_by ? (authorMap.get(row.created_by) || null) : null,
        audience_label: audienceLabelFor(row),
        can_manage: canEditRow,
        can_edit: canEditRow,
        can_delete: canDeleteRow,
      };
    });

    const activeItems = items.filter((r) => r.status !== 'archived');
    let thisMonth = 0;
    let thisWeek = 0;
    let totalViews = 0;
    for (const item of activeItems) {
      totalViews += item.views_count || 0;
      const refDate = new Date(item.published_at || item.scheduled_at || item.created_at);
      if (!Number.isNaN(refDate.getTime())) {
        if (ymInTz(refDate, timezone) === curMonth) thisMonth += 1;
        if (refDate.getTime() >= weekAgoMs && refDate.getTime() <= now.getTime() + 86400_000) thisWeek += 1;
      }
    }

    res.json({
      data: {
        announcements: items,
        stats: {
          total: activeItems.length,
          thisMonth,
          thisWeek,
          totalViews,
          archived: items.length - activeItems.length,
        },
        capabilities: {
          canCompose: !portalOnly && (schoolWideCompose || teacherCompose),
          canAnnounceSchoolWide: schoolWideCompose,
          supportsPriorityAndSchedule: hasOpsCols,
          classes: schoolWideCompose ? (schoolClassesRes.data || []) : teacherClasses,
          timezone,
          today: todayStr,
        },
      },
    });
  } catch (e) { next(e); }
});

// ── POST /school/announcements ──────────────────────────────────
announcementsFlowRouter.post(
  '/',
  requirePermission('announcements.create', 'announcements.publish', 'notifications.send'),
  async (req, res, next) => {
    try {
      if (!req.auth.schoolId) throw new ApiError(400, 'Select a school first.');
      const body = createAnnouncementSchema.parse(req.body);
      const schoolWide = mayAnnounceSchoolWide(req.auth);
      let taughtIds = [];
      if (!schoolWide || body.audience === 'all_my_classes') {
        const classes = await resolveTeacherClasses(requireDb(), req.auth.schoolId, req.auth.userId);
        taughtIds = classes.map((c) => c.id);
      }

      const targetClassIds = validateCreateScope(req.auth, body, taughtIds);
      const supabase = requireDb();
      const hasOpsCols = await announcementOpsColumns();
      const schoolId = req.auth.schoolId;

      if (body.audience === 'class' && body.class_id) {
        await assertSchoolRefs(schoolId, { class_id: body.class_id }, { class_id: 'classes' });
      }

      const priority = normalizePriority(body.priority);
      const parsedSched = body.scheduled_at ? new Date(body.scheduled_at) : null;
      const isFutureSchedule = parsedSched && !Number.isNaN(parsedSched.getTime())
        && parsedSched.getTime() - Date.now() > 60_000;

      const finalStatus = isFutureSchedule ? 'draft' : (body.status === 'draft' ? 'draft' : 'published');
      const finalAudience = body.audience === 'all_my_classes' ? 'class' : body.audience;
      const hasPublicCols = await publicAnnouncementColumns().catch(() => false);
      const allowPublic = schoolWide && finalAudience !== 'class' && body.is_public === true;

      const rowsToInsert = targetClassIds.map((clsId) => {
        const base = {
          school_id: schoolId,
          audience: finalAudience,
          class_id: finalAudience === 'class' ? clsId : null,
          title: body.title,
          body: body.body || null,
          created_by: req.auth.userId,
          status: finalStatus,
          published_at: finalStatus === 'published' ? new Date().toISOString() : null,
        };
        if (hasOpsCols) {
          base.priority = priority;
          base.scheduled_at = isFutureSchedule ? parsedSched.toISOString() : null;
        }
        if (hasPublicCols) {
          base.is_public = allowPublic;
          if (body.summary) base.summary = body.summary;
          if (body.image_url) base.image_url = body.image_url;
        }
        return base;
      });

      const { data: created, error } = await supabase
        .from('announcements')
        .insert(rowsToInsert)
        .select('*, classes(id, name)');
      if (error) throw new ApiError(500, error.message);

      for (const row of created || []) {
        if (row.status === 'published') fanOutAnnouncement(req, row);
        await audit(req, {
          module: 'announcements',
          action: row.status === 'draft' ? 'scheduled' : 'created',
          recordId: row.id,
          summary: `${row.status === 'draft' ? 'Scheduled' : 'Published'} announcement: ${row.title}`,
          metadata: { audience: row.audience, class_id: row.class_id, priority },
        });
      }

      res.status(201).json({
        data: created?.length === 1 ? created[0] : (created || []),
        created_count: created?.length || 0,
      });
    } catch (e) { next(e); }
  },
);

// ── PATCH /school/announcements/:id ─────────────────────────────
announcementsFlowRouter.patch(
  '/:id',
  requirePermission('announcements.edit', 'announcements.publish', 'announcements.create', 'notifications.send'),
  async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!UUID_RE.test(id)) throw new ApiError(400, 'Invalid announcement id.');
      const body = updateAnnouncementSchema.parse(req.body);
      const supabase = requireDb();
      const schoolId = req.auth.schoolId;

      const { data: existing, error: findErr } = await supabase
        .from('announcements').select('*').eq('school_id', schoolId).eq('id', id).maybeSingle();
      if (findErr) throw new ApiError(500, findErr.message);
      if (!existing) throw new ApiError(404, 'Announcement not found.');

      const fullManager = mayManageAllAnnouncements(req.auth);
      if (!fullManager) {
        if (existing.created_by !== req.auth.userId || existing.audience !== 'class') {
          throw new ApiError(403, 'You can only edit class announcements you created.');
        }
        if (body.audience && body.audience !== 'class') {
          throw new ApiError(403, 'Teachers can only address class announcements.');
        }
        if (body.class_id) {
          const classes = await resolveTeacherClasses(supabase, schoolId, req.auth.userId);
          if (!classes.some((c) => c.id === body.class_id)) {
            throw new ApiError(403, 'You may only assign an announcement to a class you teach.');
          }
        }
      }

      if (body.class_id) {
        await assertSchoolRefs(schoolId, { class_id: body.class_id }, { class_id: 'classes' });
      }

      const hasOpsCols = await announcementOpsColumns();
      const hasPublicCols = await publicAnnouncementColumns().catch(() => false);
      const patch = {};
      if (body.title !== undefined) patch.title = body.title;
      if (body.body !== undefined) patch.body = body.body;
      if (body.audience !== undefined) {
        patch.audience = body.audience;
        if (body.audience !== 'class') patch.class_id = null;
      }
      if (body.class_id !== undefined) patch.class_id = body.class_id;
      if (hasOpsCols && body.priority !== undefined) patch.priority = normalizePriority(body.priority);
      if (hasPublicCols && fullManager) {
        if (body.is_public !== undefined) {
          const nextAud = patch.audience || existing.audience;
          patch.is_public = nextAud !== 'class' && body.is_public === true;
        }
        if (body.summary !== undefined) patch.summary = body.summary;
        if (body.image_url !== undefined) patch.image_url = body.image_url;
      }

      if (body.scheduled_at !== undefined) {
        const parsed = body.scheduled_at ? new Date(body.scheduled_at) : null;
        const isFuture = parsed && !Number.isNaN(parsed.getTime()) && parsed.getTime() - Date.now() > 60_000;
        if (hasOpsCols) patch.scheduled_at = isFuture ? parsed.toISOString() : null;
        if (isFuture) {
          patch.status = 'draft';
          patch.published_at = null;
        }
      }

      if (body.status !== undefined) {
        patch.status = body.status;
        if (body.status === 'published' && !existing.published_at) {
          patch.published_at = new Date().toISOString();
          if (hasOpsCols) patch.scheduled_at = null;
        }
      }

      if (!Object.keys(patch).length) throw new ApiError(400, 'No valid fields to update.');

      const { data: updated, error: updErr } = await supabase
        .from('announcements')
        .update(patch)
        .eq('school_id', schoolId)
        .eq('id', id)
        .select('*, classes(id, name)')
        .single();
      if (updErr) throw new ApiError(500, updErr.message);

      if (existing.status !== 'published' && updated.status === 'published') {
        fanOutAnnouncement(req, updated);
      }

      await audit(req, {
        module: 'announcements',
        action: 'updated',
        recordId: updated.id,
        summary: `Updated announcement: ${updated.title}`,
      });

      res.json({ data: updated });
    } catch (e) { next(e); }
  },
);

// ── DELETE /school/announcements/:id ────────────────────────────
announcementsFlowRouter.delete(
  '/:id',
  requirePermission('announcements.delete', 'announcements.manage', 'announcements.publish', 'notifications.send'),
  async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!UUID_RE.test(id)) throw new ApiError(400, 'Invalid announcement id.');
      const supabase = requireDb();
      const schoolId = req.auth.schoolId;

      const { data: existing, error: findErr } = await supabase
        .from('announcements').select('*').eq('school_id', schoolId).eq('id', id).maybeSingle();
      if (findErr) throw new ApiError(500, findErr.message);
      if (!existing) throw new ApiError(404, 'Announcement not found.');

      const fullManager = mayDeleteAnyAnnouncement(req.auth);
      if (!fullManager && existing.created_by !== req.auth.userId) {
        throw new ApiError(403, 'You can only delete announcements you created.');
      }

      const { data: deleted, error: delErr } = await supabase
        .from('announcements').delete().eq('school_id', schoolId).eq('id', id).select().maybeSingle();
      if (delErr) throw new ApiError(500, delErr.message);
      if (!deleted) throw new ApiError(404, 'Announcement not found.');

      await recordDeletion(req, { table: 'announcements', row: deleted, module: 'announcements' });
      res.json({ data: { deleted: true } });
    } catch (e) { next(e); }
  },
);

// ── POST /school/announcements/:id/view ─────────────────────────
announcementsFlowRouter.post('/:id/view', requirePermission('announcements.view'), async (req, res, next) => {
  try {
    const id = req.params.id;
    if (!UUID_RE.test(id)) throw new ApiError(400, 'Invalid announcement id.');
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const userId = req.auth.userId;

    const { data: row, error } = await supabase
      .from('announcements').select('id, school_id, audience, class_id, status, created_by')
      .eq('school_id', schoolId).eq('id', id).maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!row) throw new ApiError(404, 'Announcement not found.');

    const portalOnly = isPortalOnly(req.auth);
    const portalRole = portalOnly ? (req.auth.roles?.includes('student') ? 'student' : 'parent') : null;
    const fullManager = !portalOnly && mayManageAllAnnouncements(req.auth);
    const [pClassIds, tClasses] = await Promise.all([
      portalOnly ? portalClassIds(req.auth) : Promise.resolve([]),
      !portalOnly && !fullManager ? resolveTeacherClasses(supabase, schoolId, userId) : Promise.resolve([]),
    ]);
    const allowed = isAnnouncementVisibleToActor(row, {
      portalRole,
      portalClassSet: new Set(pClassIds || []),
      fullManager,
      userId,
      teacherClassSet: new Set((tClasses || []).map((c) => c.id)),
    });
    if (!allowed) throw new ApiError(403, 'You cannot view this announcement.');

    const hasNotifBatch = await notificationOpsReady();
    // Mark matching unread inbox notification read + log one unique view per user.
    const [, existingAudit] = await Promise.all([
      hasNotifBatch
        ? supabase.from('notifications')
          .update({ is_read: true })
          .eq('school_id', schoolId)
          .eq('recipient_user_id', userId)
          .eq('batch_id', id)
          .eq('is_read', false)
        : Promise.resolve({ data: null }),
      supabase.from('audit_logs')
        .select('id')
        .eq('school_id', schoolId)
        .eq('module', 'announcements')
        .eq('action', 'viewed')
        .eq('record_id', id)
        .eq('user_id', userId)
        .limit(1),
    ]);
    if (!existingAudit.data?.length) {
      await audit(req, {
        module: 'announcements',
        action: 'viewed',
        recordId: id,
        summary: 'Viewed announcement',
      });
    }

    const [{ data: readRows }, { data: viewRows }] = await Promise.all([
      hasNotifBatch
        ? supabase.from('notifications').select('recipient_user_id')
          .eq('school_id', schoolId).eq('batch_id', id).eq('is_read', true).limit(5000)
        : Promise.resolve({ data: [] }),
      supabase.from('audit_logs').select('user_id')
        .eq('school_id', schoolId).eq('module', 'announcements').eq('action', 'viewed').eq('record_id', id).limit(5000),
    ]);
    const viewers = new Set([
      ...(readRows || []).map((r) => r.recipient_user_id),
      ...(viewRows || []).map((r) => r.user_id),
    ].filter(Boolean));

    res.json({ data: { ok: true, views_count: viewers.size } });
  } catch (e) { next(e); }
});
