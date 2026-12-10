import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { ApiError } from '../../middleware/error.js';
import { requirePermission } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import { notify, userIdsWithRoles, NOTIFICATION_CATEGORIES } from '../../services/notify.js';
import { notificationAckColumns, notificationOpsReady, timetableMgmtSchemaReady } from '../../services/schemaSupport.js';
import { assertSchoolRefs } from '../../services/tenantRefs.js';
import {
  AUDIENCE_CAP, AUDIENCES, BROADCAST_AUDIENCES, CHANNELS, PRIORITIES, assertMayCompose,
  assertSectionInClasses, describeAudience, mayAnnounce, ownsCategory, resolveAudience, scopedClassIds, taughtClassIds,
} from '../../services/notifyCompose.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The school composer: an administrator writes one message, chooses an audience, and the server decides
 * whether that audience is theirs to address. Nothing about who receives a notice is taken from the
 * browser — the audience is a description, and the recipient list is resolved here from tenant data.
 *
 * Alongside it sit the reads that make sending auditable: per-batch delivery logs, a sampled analytics
 * roll-up, the scheduled queue, and a preview so the confirmation screen can name a number before any
 * row is written.
 */

export const notificationsOpsRouter = Router();

/** A queue the scheduler drains; the horizon keeps a forgotten draft from firing next year. */
const SCHEDULE_HORIZON_MS = 90 * 86400_000;
const SCHEDULE_MIN_MS = 60_000;
/** Analytics reads a bounded sample of the tenant's inbox rather than an unbounded table. */
const ANALYTICS_SAMPLE = 8000;
/** How long the composer waits for the push leg before answering; see settleWithin(). */
const PUSH_REPORT_WAIT_MS = 4000;

const sendSchema = z.object({
  title: z.string().trim().min(3).max(180),
  body: z.string().trim().max(2000).optional(),
  category: z.enum(NOTIFICATION_CATEGORIES).default('announcements'),
  priority: z.enum(PRIORITIES).default('normal'),
  link: z.string().trim().max(200).optional(),
  channels: z.array(z.enum(CHANNELS)).min(1).max(3).default(['in_app', 'push']),
  audience: z.enum(AUDIENCES).default('all'),
  class_ids: z.array(z.string().uuid()).max(60).default([]),
  section_id: z.string().uuid().optional(),
  subject_id: z.string().uuid().optional(),
  role_names: z.array(z.string().trim().min(2).max(60)).max(12).default([]),
  user_ids: z.array(z.string().uuid()).max(500).default([]),
  ack_required: z.boolean().default(false),
  send_at: z.coerce.date().optional(),
}).superRefine((body, ctx) => {
  if (body.audience === 'class' && !body.class_ids.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['class_ids'], message: 'The class audience needs at least one class.' });
  }
  if (body.audience === 'roles' && !body.role_names.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['role_names'], message: 'The role audience needs at least one role.' });
  }
  if (body.audience === 'users' && !body.user_ids.length) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['user_ids'], message: 'The individual audience needs at least one recipient.' });
  }
  if (body.ack_required && !body.channels.includes('in_app')) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom, path: ['ack_required'],
      message: 'An acknowledgment is asked of the message in the recipient\u2019s list, so that channel has to be on.',
    });
  }
});

/** One screen must not become a megaphone: six sends a minute per account. */
const sendLimiter = rateLimit({
  windowMs: 60_000,
  limit: 6,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `notify-send:${req.auth?.userId || req.ip}`,
  message: { error: 'You have sent several notifications this minute. Wait a moment and try again.' },
});

const previewLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `notify-preview:${req.auth?.userId || req.ip}`,
  message: { error: 'Slow down — the audience preview is being requested too often.' },
});

/**
 * The push leg answers in milliseconds for a handful of browsers and in minutes for a whole tenant. The
 * composer waits briefly so the screen can report real numbers, then lets the send finish on its own —
 * the delivery log still records every device, whether or not anyone was watching.
 */
async function settleWithin(promise, ms) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function sendOptions(req, body, extra = {}) {
  return {
    schoolId: req.auth.schoolId, scope: 'school', category: body.category,
    title: body.title, body: body.body || null, link: body.link || '/notifications',
    priority: body.priority, channels: body.channels, ackRequired: body.ack_required === true, ...extra,
  };
}

// ── Routes ─────────────────────────────────────────────────────
/** How many inboxes a send would reach, with the same checks the send itself applies. */
notificationsOpsRouter.post('/preview', requirePermission('notifications.send'), previewLimiter, async (req, res, next) => {
  try {
    const body = sendSchema.parse(req.body);
    assertMayCompose(req.auth, body);
    const supabase = requireDb();
    await assertSchoolRefs(req.auth.schoolId, { section_id: body.section_id, subject_id: body.subject_id }, { section_id: 'sections', subject_id: 'subjects' });
    const classIds = await scopedClassIds(supabase, req.auth, body);
    if (body.audience === 'class' && body.section_id) {
      await assertSectionInClasses(supabase, req.auth.schoolId, body.section_id, classIds);
    }
    const ids = await resolveAudience(supabase, req.auth, body, classIds);
    res.json({
      data: {
        recipients: ids.length,
        audience: body.audience,
        audience_detail: describeAudience(body, classIds.length),
        category: body.category,
        channels: body.channels,
        over_cap: ids.length > AUDIENCE_CAP,
        scoped_to_classes: classIds.length || null,
      },
    });
  } catch (e) { next(e); }
});

/**
 * Everything the composer's pickers show, worked out by the same service the send itself uses. A teacher
 * sees the classes they teach and no others, an accountant sees the finance category and nothing about
 * attendance, and the screen never offers a choice the server is going to refuse.
 *
 * The people list is gated on `notifications.send`, not on `users.view`: being allowed to message one's
 * own class is not a licence to read the school's whole directory, so a search term or a role is
 * required and the answer is capped.
 */
notificationsOpsRouter.get('/compose-options', requirePermission('notifications.send'), async (req, res, next) => {
  try {
    const q = z.object({
      q: z.string().trim().min(2).max(60).optional(),
      role: z.string().trim().max(60).optional(),
      limit: z.coerce.number().int().min(1).max(50).default(25),
    }).parse(req.query);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const announce = mayAnnounce(req.auth);
    const hasNewTt = await timetableMgmtSchemaReady();

    const [roleRes, classRes, settingsRes, meRes] = await Promise.all([
      supabase.from('school_roles').select('name').eq('school_id', schoolId).order('name'),
      (async () => {
        let query = supabase.from('classes').select('id, name').eq('school_id', schoolId);
        if (!announce) {
          const taught = await taughtClassIds(supabase, schoolId, req.auth.userId);
          if (!taught.length) return { data: [], error: null };
          query = query.in('id', taught);
        }
        return query.order('name').limit(200);
      })(),
      supabase.from('school_settings').select('timezone').eq('school_id', schoolId).maybeSingle(),
      supabase.from('school_users').select('full_name').eq('id', req.auth.userId).maybeSingle(),
    ]);
    if (classRes.error) throw new ApiError(500, classRes.error.message);

    const eligibleClasses = classRes.data || [];
    const eligibleClassIds = eligibleClasses.map((c) => c.id);

    const [sectionsRes, classSubjectsRes, teacherAssignRes, legacyTtRes, pubTtRes] = await Promise.all([
      eligibleClassIds.length
        ? supabase.from('sections').select('id, name, class_id').eq('school_id', schoolId).in('class_id', eligibleClassIds).order('name').limit(500)
        : Promise.resolve({ data: [] }),
      announce && eligibleClassIds.length
        ? supabase.from('class_subjects').select('class_id, subject_id, subjects(id, name)').eq('school_id', schoolId).in('class_id', eligibleClassIds).limit(1000)
        : Promise.resolve({ data: [] }),
      !announce
        ? supabase.from('teacher_assignments').select('class_id, subject_id, subjects(id, name)').eq('school_id', schoolId).eq('school_user_id', req.auth.userId).limit(500)
        : Promise.resolve({ data: [] }),
      !announce
        ? supabase.from('timetable_entries').select('class_id, subject_id, subjects(id, name)').eq('school_id', schoolId).eq('teacher_id', req.auth.userId).limit(1000)
        : Promise.resolve({ data: [] }),
      !announce && hasNewTt
        ? supabase.from('timetable_lessons').select('class_id, subject_id, subjects(id, name), timetables!inner(status)').eq('school_id', schoolId).eq('teacher_id', req.auth.userId).eq('timetables.status', 'published').limit(1000)
        : Promise.resolve({ data: [] }),
    ]);

    const subjSource = announce
      ? (classSubjectsRes.data || [])
      : [...(teacherAssignRes.data || []), ...(legacyTtRes.data || []), ...(pubTtRes.data || [])];
    const subjectMap = new Map();
    for (const r of subjSource) {
      if (!r.subject_id || !r.subjects?.name) continue;
      const key = `${r.class_id || 'any'}:${r.subject_id}`;
      if (!subjectMap.has(key)) {
        subjectMap.set(key, { id: r.subject_id, name: r.subjects.name, class_id: r.class_id || null });
      }
    }
    if (announce && subjectMap.size === 0) {
      const { data: fallbackSubjects } = await supabase.from('subjects').select('id, name').eq('school_id', schoolId).order('name').limit(300);
      for (const s of fallbackSubjects || []) {
        subjectMap.set(`any:${s.id}`, { id: s.id, name: s.name, class_id: null });
      }
    }

    const answer = {
      audiences: AUDIENCES.filter((a) => announce || !BROADCAST_AUDIENCES.has(a)),
      categories: NOTIFICATION_CATEGORIES.filter((c) => announce || ownsCategory(req.auth, c)),
      roles: (roleRes.data || []).map((role) => role.name),
      classes: eligibleClasses,
      sections: sectionsRes.data || [],
      subjects: [...subjectMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
      timezone: settingsRes.data?.timezone || 'Africa/Mogadishu',
      sender_name: meRes.data?.full_name || '',
      can_announce: announce,
      people: [],
    };

    const term = q.q && filterLike(q.q);
    if (term || q.role) {
      let query = supabase.from('school_users').select('id, full_name, email')
        .eq('school_id', schoolId).eq('status', 'active');
      if (term) query = query.or(`full_name.ilike.%${term}%,email.ilike.%${term}%`);
      const { data: members, error } = await query.limit(200);
      if (error) throw new ApiError(500, error.message);
      let rows = members || [];
      if (q.role) {
        const ids = new Set(await userIdsWithRoles(supabase, schoolId, [q.role]));
        rows = rows.filter((row) => ids.has(row.id));
      }
      // Roles are attached only for the page being returned, so a search costs one small join.
      const shown = rows.slice(0, q.limit);
      const rolesBy = {};
      if (shown.length) {
        const { data: links } = await supabase.from('school_user_roles')
          .select('user_id, school_roles(name)').in('user_id', shown.map((row) => row.id));
        for (const link of links || []) {
          const name = link.school_roles?.name;
          if (name) (rolesBy[link.user_id] ||= []).push(name);
        }
      }
      answer.people = shown.map((row) => ({ ...row, roles: rolesBy[row.id] || [] }));
      answer.people_total = rows.length;
    }
    res.json({ data: answer });
  } catch (e) { next(e); }
});

/** PostgREST's `or=` list is comma-separated, so a search term cannot carry one. */
function filterLike(text) {
  return String(text).replace(/[,*%()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

/**
 * Send now, or hand the send to the scheduler. Either way the recipient list is resolved here, from
 * server-side authorization, and never accepted from the browser.
 */
notificationsOpsRouter.post('/send', requirePermission('notifications.send'), sendLimiter, async (req, res, next) => {
  try {
    const body = sendSchema.parse(req.body);
    assertMayCompose(req.auth, body);
    const supabase = requireDb();
    await assertSchoolRefs(req.auth.schoolId, { section_id: body.section_id, subject_id: body.subject_id }, { section_id: 'sections', subject_id: 'subjects' });
    const classIds = await scopedClassIds(supabase, req.auth, body);
    if (body.audience === 'class' && body.section_id) {
      await assertSectionInClasses(supabase, req.auth.schoolId, body.section_id, classIds);
    }

    const sendAt = body.send_at instanceof Date && !Number.isNaN(body.send_at.getTime()) ? body.send_at : null;
    if (sendAt && sendAt.getTime() - Date.now() > SCHEDULE_MIN_MS) {
      if (sendAt.getTime() - Date.now() > SCHEDULE_HORIZON_MS) throw new ApiError(400, 'A scheduled notice must be sent within 90 days.');
      const { data: queued, error } = await supabase.from('scheduled_notifications').insert({
        school_id: req.auth.schoolId,
        recipient_scope: 'school',
        created_by: req.auth.userId,
        created_by_scope: 'school',
        category: body.category,
        priority: body.priority,
        title: body.title,
        body: body.body || null,
        link: body.link || '/notifications',
        targeting: {
          audience: body.audience, class_ids: classIds, section_id: body.section_id || null,
          subject_id: body.subject_id || null, role_names: body.role_names,
          user_ids: body.user_ids, ack_required: body.ack_required === true,
        },
        channels: body.channels,
        scheduled_at: sendAt.toISOString(),
        status: 'pending',
      }).select().maybeSingle();
      if (error) throw new ApiError(500, error.message);
      await audit(req, {
        module: 'notifications', action: 'schedule', recordId: queued?.id,
        summary: `Scheduled a ${body.category} notice for ${sendAt.toISOString()}: ${body.title}`,
        metadata: { audience: body.audience, scheduled_at: sendAt.toISOString(), channels: body.channels },
      });
      return res.status(202).json({
        data: {
          status: 'scheduled', scheduled: queued,
          note: 'Recipients are counted again when the notice is due, and a sender who has lost the permission cannot send it.',
        },
      });
    }

    const ids = await resolveAudience(supabase, req.auth, body, classIds);
    if (!ids.length) throw new ApiError(400, 'This audience currently has no recipients.');

    const summary = await notify(supabase, ids, sendOptions(req, body));
    if (summary.error) throw new ApiError(500, summary.error);
    const push = await settleWithin(summary.push, PUSH_REPORT_WAIT_MS);
    const email = await settleWithin(summary.email, 500);

    await audit(req, {
      module: 'notifications', action: 'send', recordId: summary.batch,
      summary: `Sent a ${body.category} notification to ${describeAudience(body, classIds.length)}: ${body.title}`,
      metadata: {
        audience: body.audience, class_ids: classIds, section_id: body.section_id || null,
        subject_id: body.subject_id || null, role_names: body.role_names,
        category: body.category, priority: body.priority, channels: body.channels,
        title: body.title, body: body.body || null,
        recipients: summary.inserted, batch_id: summary.batch,
      },
    });
    res.status(201).json({
      data: {
        batch_id: summary.batch,
        audience: body.audience,
        audience_detail: describeAudience(body, classIds.length),
        addressed: ids.length,
        delivered: summary.inserted,
        suppressed: summary.suppressed,
        truncated: summary.truncated,
        // False here means the database has not run migration 0027: the message still went out, the
        // promise to confirm it did not. Better reported than silently assumed.
        ack_required: summary.ack_required,
        push: push || { pending: true, note: 'Still sending — the delivery log has the final counts.' },
        email: email || null,
      },
    });
  } catch (e) { next(e); }
});

/** Recently sent notices for this sender (or the whole school for admins), enriched with read counts. */
notificationsOpsRouter.get('/recent', requirePermission('notifications.send'), async (req, res, next) => {
  try {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const announce = mayAnnounce(req.auth);

    let q = supabase.from('audit_logs')
      .select('id, user_id, action, record_id, summary, metadata, created_at')
      .eq('school_id', schoolId)
      .eq('module', 'notifications')
      .eq('action', 'send')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (!announce) q = q.eq('user_id', req.auth.userId);

    let sq = supabase.from('scheduled_notifications')
      .select('id, created_by, category, priority, title, body, targeting, channels, batch_id, delivered_to, sent_at, created_at')
      .eq('school_id', schoolId)
      .eq('status', 'sent')
      .order('sent_at', { ascending: false })
      .limit(limit);
    if (!announce) sq = sq.eq('created_by', req.auth.userId);

    const [{ data: logs, error }, { data: sentSched }, hasOps, hasAck] = await Promise.all([
      q,
      sq,
      notificationOpsReady(),
      notificationAckColumns(),
    ]);
    if (error) throw new ApiError(500, error.message);

    // Merge direct sends + completed scheduled notices keyed uniquely by batch/record id
    const rawEntries = [];
    const seenBatch = new Set();
    for (const r of logs || []) {
      const meta = r.metadata || {};
      const batchId = meta.batch_id || r.record_id || r.id;
      seenBatch.add(batchId);
      const summaryTitle = String(r.summary || '').includes(':')
        ? String(r.summary).split(':').slice(1).join(':').trim()
        : (r.summary || 'Notice');
      rawEntries.push({
        id: r.id,
        batch_id: batchId,
        title: meta.title || summaryTitle,
        body: meta.body || null,
        category: meta.category || 'announcements',
        priority: meta.priority || 'normal',
        channels: meta.channels || ['in_app'],
        audience: meta.audience || 'class',
        class_ids: meta.class_ids || [],
        section_id: meta.section_id || null,
        subject_id: meta.subject_id || null,
        role_names: meta.role_names || [],
        fallbackRecipients: Number(meta.recipients) || 0,
        created_at: r.created_at,
      });
    }
    for (const s of sentSched || []) {
      const batchId = s.batch_id || s.id;
      if (seenBatch.has(batchId)) continue;
      seenBatch.add(batchId);
      const t = s.targeting || {};
      rawEntries.push({
        id: s.id,
        batch_id: batchId,
        title: s.title,
        body: s.body || null,
        category: s.category || 'announcements',
        priority: s.priority || 'normal',
        channels: s.channels || ['in_app'],
        audience: t.audience || 'class',
        class_ids: t.class_ids || [],
        section_id: t.section_id || null,
        subject_id: t.subject_id || null,
        role_names: t.role_names || [],
        fallbackRecipients: Number(s.delivered_to) || 0,
        created_at: s.sent_at || s.created_at,
      });
    }
    rawEntries.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
    const rows = rawEntries.slice(0, limit);

    const batchIds = [...new Set(rows.map((r) => r.batch_id).filter((id) => UUID_RE.test(String(id || ''))))];
    const classIds = [...new Set(rows.flatMap((r) => r.class_ids || []).filter((id) => UUID_RE.test(String(id || ''))))];
    const sectionIds = [...new Set(rows.map((r) => r.section_id).filter((id) => UUID_RE.test(String(id || ''))))];
    const subjectIds = [...new Set(rows.map((r) => r.subject_id).filter((id) => UUID_RE.test(String(id || ''))))];

    const [inboxRes, classRes, secRes, subjRes] = await Promise.all([
      hasOps && batchIds.length
        ? supabase.from('notifications')
          .select(`batch_id, is_read${hasAck ? ', acknowledged_at' : ''}`)
          .eq('school_id', schoolId)
          .in('batch_id', batchIds)
          .limit(5000)
        : Promise.resolve({ data: [] }),
      classIds.length
        ? supabase.from('classes').select('id, name').eq('school_id', schoolId).in('id', classIds)
        : Promise.resolve({ data: [] }),
      sectionIds.length
        ? supabase.from('sections').select('id, name').eq('school_id', schoolId).in('id', sectionIds)
        : Promise.resolve({ data: [] }),
      subjectIds.length
        ? supabase.from('subjects').select('id, name').eq('school_id', schoolId).in('id', subjectIds)
        : Promise.resolve({ data: [] }),
    ]);

    const classMap = new Map((classRes.data || []).map((c) => [c.id, c.name]));
    const secMap = new Map((secRes.data || []).map((s) => [s.id, s.name]));
    const subjMap = new Map((subjRes.data || []).map((s) => [s.id, s.name]));

    const batchStats = new Map();
    for (const n of inboxRes.data || []) {
      const cur = batchStats.get(n.batch_id) || { recipients: 0, read: 0, acknowledged: 0 };
      cur.recipients += 1;
      if (n.is_read) cur.read += 1;
      if (n.acknowledged_at) cur.acknowledged += 1;
      batchStats.set(n.batch_id, cur);
    }

    const recent = rows.map((r) => {
      const stat = batchStats.get(r.batch_id) || {
        recipients: r.fallbackRecipients,
        read: 0,
        acknowledged: 0,
      };
      const clsNames = (r.class_ids || []).map((id) => classMap.get(id)).filter(Boolean);
      const secName = r.section_id ? secMap.get(r.section_id) : null;
      const subjName = r.subject_id ? subjMap.get(r.subject_id) : null;

      let audienceLabel = 'Recipients';
      if (r.audience === 'class') {
        if (clsNames.length === 1) audienceLabel = secName ? `${clsNames[0]} ${secName}` : clsNames[0];
        else if (clsNames.length > 1) audienceLabel = `${clsNames.length} Classes`;
        else audienceLabel = 'Selected Class';
      } else if (r.audience === 'students') {
        audienceLabel = 'All Students';
      } else if (r.audience === 'parents') {
        audienceLabel = 'Parents';
      } else if (r.audience === 'teachers') {
        audienceLabel = 'Teachers';
      } else if (r.audience === 'staff') {
        audienceLabel = 'All Staff';
      } else if (r.audience === 'roles') {
        audienceLabel = (r.role_names || []).join(', ') || 'Roles';
      } else if (r.audience === 'users') {
        audienceLabel = 'Selected Individuals';
      } else if (r.audience === 'all') {
        audienceLabel = 'All School Users';
      }

      return {
        id: r.id,
        batch_id: r.batch_id,
        title: r.title,
        body: r.body,
        category: r.category,
        priority: r.priority,
        channels: r.channels,
        audience: r.audience,
        audience_label: audienceLabel,
        class_ids: r.class_ids,
        section_id: r.section_id,
        subject_id: r.subject_id,
        subject_name: subjName,
        recipients: stat.recipients,
        read: stat.read,
        acknowledged: stat.acknowledged,
        created_at: r.created_at,
        status: 'sent',
      };
    });

    res.json({ data: recent });
  } catch (e) { next(e); }
});

/** The queue the scheduler drains, so a school can see and cancel what it has pending. */
notificationsOpsRouter.get('/scheduled', requirePermission('notifications.send'), async (req, res, next) => {
  try {
    const { data, error } = await requireDb().from('scheduled_notifications').select('*')
      .eq('school_id', req.auth.schoolId).in('status', ['pending', 'sending', 'failed'])
      .order('scheduled_at', { ascending: true }).limit(200);
    if (error) throw new ApiError(500, error.message);
    const mine = mayAnnounce(req.auth) ? data || [] : (data || []).filter((row) => row.created_by === req.auth.userId);
    res.json({ data: mine });
  } catch (e) { next(e); }
});

notificationsOpsRouter.post('/scheduled/:id/cancel', requirePermission('notifications.send'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const { data: row, error } = await supabase.from('scheduled_notifications').select('id, status, created_by, title')
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!row) throw new ApiError(404, 'Scheduled notification not found');
    if (!mayAnnounce(req.auth) && row.created_by !== req.auth.userId) throw new ApiError(403, 'Only the sender may cancel this notice.');
    if (row.status !== 'pending') throw new ApiError(409, `This notice is already ${row.status}.`);
    const { data: updated, error: updateError } = await supabase.from('scheduled_notifications')
      .update({ status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', row.id).eq('status', 'pending').select().maybeSingle();
    if (updateError) throw new ApiError(500, updateError.message);
    if (!updated) throw new ApiError(409, 'This notice started sending a moment ago and can no longer be cancelled.');
    await audit(req, {
      module: 'notifications', action: 'cancel', recordId: row.id,
      summary: `Cancelled a scheduled notice: ${row.title}`, metadata: { scheduled_id: row.id },
    });
    res.json({ data: updated });
  } catch (e) { next(e); }
});

function tally(rows, keyOf) {
  const map = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map.entries()].map(([key, value]) => ({ key, value })).sort((a, b) => b.value - a.value);
}

/**
 * Everything one send did, per recipient and per channel. The batch id is what the composer returns, so
 * "did the parents actually get it" is one click away instead of a guess.
 */
notificationsOpsRouter.get('/batches/:batchId', requirePermission('notifications.export'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const ackSchema = await notificationAckColumns();
    const { data: heads, error } = await supabase.from('notifications')
      .select(`id, recipient_user_id, category, priority, title, body, link, is_read, created_at${ackSchema ? ', ack_required, acknowledged_at' : ''}`)
      .eq('school_id', req.auth.schoolId).eq('batch_id', req.params.batchId).limit(1000);
    if (error) throw new ApiError(500, error.message);
    if (!heads?.length) throw new ApiError(404, 'No notification batch matches that id.');
    const { data: logs, error: logError } = await supabase.from('notification_delivery_logs')
      .select('recipient_user_id, channel, delivery_status, provider_code, error_message, attempt, sent_at')
      .eq('school_id', req.auth.schoolId).eq('batch_id', req.params.batchId).limit(5000);
    if (logError) throw new ApiError(500, logError.message);
    res.json({
      data: {
        batch_id: req.params.batchId,
        title: heads[0].title,
        category: heads[0].category,
        priority: heads[0].priority,
        created_at: heads[0].created_at,
        recipients: heads.length,
        read: heads.filter((row) => row.is_read).length,
        requires_ack: ackSchema ? heads.some((row) => row.ack_required) : false,
        acknowledged: ackSchema ? heads.filter((row) => row.acknowledged_at).length : null,
        channels: tally(logs || [], (row) => `${row.channel}.${row.delivery_status}`),
        deliveries: logs || [],
      },
    });
  } catch (e) { next(e); }
});

/** Delivery rows newest first, filterable by batch, channel and outcome. */
notificationsOpsRouter.get('/delivery-logs', requirePermission('notifications.export'), async (req, res, next) => {
  try {
    const q = z.object({
      batch_id: z.string().uuid().optional(),
      channel: z.enum(CHANNELS).optional(),
      delivery_status: z.enum(['sent', 'failed', 'skipped']).optional(),
      days: z.coerce.number().int().min(1).max(90).default(14),
      limit: z.coerce.number().int().min(1).max(500).default(100),
      offset: z.coerce.number().int().min(0).default(0),
    }).parse(req.query);
    const supabase = requireDb();
    const from = new Date(Date.now() - q.days * 86400_000).toISOString();
    let query = supabase.from('notification_delivery_logs').select('*', { count: 'exact' })
      .eq('school_id', req.auth.schoolId).gte('created_at', from);
    if (q.batch_id) query = query.eq('batch_id', q.batch_id);
    if (q.channel) query = query.eq('channel', q.channel);
    if (q.delivery_status) query = query.eq('delivery_status', q.delivery_status);
    const { data, error, count } = await query.order('created_at', { ascending: false })
      .range(q.offset, q.offset + q.limit - 1);
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [], total: count || 0, limit: q.limit, offset: q.offset });
  } catch (e) { next(e); }
});

/**
 * A roll-up over a bounded sample of the tenant's recent inbox and delivery rows. The window is capped
 * and the sample is named in the answer, so a chart is never mistaken for a complete ledger.
 */
notificationsOpsRouter.get('/analytics', requirePermission('notifications.export'), async (req, res, next) => {
  try {
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 1), 90);
    const from = new Date(Date.now() - days * 86400_000).toISOString();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const [inboxRes, logRes, deviceRes, pendingRes] = await Promise.all([
      supabase.from('notifications').select('title, category, priority, is_read, created_at, batch_id, recipient_user_id')
        .eq('school_id', schoolId).gte('created_at', from).limit(ANALYTICS_SAMPLE),
      supabase.from('notification_delivery_logs').select('channel, delivery_status, provider_code, batch_id, created_at')
        .eq('school_id', schoolId).gte('created_at', from).limit(ANALYTICS_SAMPLE),
      supabase.from('push_tokens').select('user_id').eq('user_type', 'school').eq('school_id', schoolId).limit(5000),
      supabase.from('scheduled_notifications').select('id', { count: 'exact', head: true })
        .eq('school_id', schoolId).eq('status', 'pending'),
    ]);
    if (inboxRes.error) throw new ApiError(500, inboxRes.error.message);
    const rows = inboxRes.data || [];
    const logs = logRes.error ? [] : (logRes.data || []);

    const byDay = new Map();
    const byCategory = new Map();
    const byPriority = new Map();
    const byBatch = new Map();
    const batches = new Set();
    const reached = new Set();
    let read = 0;
    for (const row of rows) {
      if (row.is_read) read += 1;
      const day = String(row.created_at || '').slice(0, 10);
      const daily = byDay.get(day) || { date: day, sent: 0, read: 0, log_sent: 0, log_failed: 0 };
      daily.sent += 1;
      if (row.is_read) daily.read += 1;
      byDay.set(day, daily);
      const category = byCategory.get(row.category) || { category: row.category, sent: 0, read: 0 };
      category.sent += 1;
      if (row.is_read) category.read += 1;
      byCategory.set(row.category, category);
      const priority = byPriority.get(row.priority) || { priority: row.priority, sent: 0 };
      priority.sent += 1;
      byPriority.set(row.priority, priority);
      if (row.batch_id) {
        batches.add(row.batch_id);
        const cur = byBatch.get(row.batch_id) || {
          batch_id: row.batch_id,
          title: row.title || 'School Notice',
          category: row.category || 'general',
          priority: row.priority || 'normal',
          sent_at: row.created_at,
          recipients: 0,
          read: 0,
          log_sent: 0,
          log_failed: 0,
          log_skipped: 0,
        };
        cur.recipients += 1;
        if (row.is_read) cur.read += 1;
        if (row.created_at && (!cur.sent_at || row.created_at < cur.sent_at)) cur.sent_at = row.created_at;
        byBatch.set(row.batch_id, cur);
      }
      reached.add(row.recipient_user_id);
    }
    const channels = {
      push: { sent: 0, failed: 0, skipped: 0 },
      email: { sent: 0, failed: 0, skipped: 0 },
      in_app: { sent: 0, failed: 0, skipped: 0 },
    };
    let logSentTotal = 0;
    let logFailedTotal = 0;
    for (const log of logs) {
      const bucket = channels[log.channel];
      if (bucket && log.delivery_status in bucket) bucket[log.delivery_status] += 1;
      if (log.delivery_status === 'sent') logSentTotal += 1;
      if (log.delivery_status === 'failed') logFailedTotal += 1;
      const day = String(log.created_at || '').slice(0, 10);
      if (day) {
        const dEntry = byDay.get(day) || { date: day, sent: 0, read: 0, log_sent: 0, log_failed: 0 };
        if (log.delivery_status === 'sent') dEntry.log_sent += 1;
        if (log.delivery_status === 'failed') dEntry.log_failed += 1;
        byDay.set(day, dEntry);
      }
      if (log.batch_id && byBatch.has(log.batch_id)) {
        const b = byBatch.get(log.batch_id);
        if (log.delivery_status === 'sent') b.log_sent += 1;
        else if (log.delivery_status === 'failed') b.log_failed += 1;
        else if (log.delivery_status === 'skipped') b.log_skipped += 1;
      }
    }

    const totalAttempts = logSentTotal + logFailedTotal;
    const deliveredTotal = totalAttempts > 0 ? logSentTotal : rows.length;
    const failedTotal = logFailedTotal;
    const totalMessages = totalAttempts > 0 ? totalAttempts : rows.length;
    const deliveryRate = totalMessages > 0 ? Math.round((deliveredTotal / totalMessages) * 1000) / 10 : 0;

    const dailySeries = [...byDay.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => {
        const att = d.log_sent + d.log_failed;
        const okCount = att > 0 ? d.log_sent : d.sent;
        const failCount = att > 0 ? d.log_failed : 0;
        const denom = okCount + failCount;
        const okPct = denom > 0 ? Math.round((okCount / denom) * 1000) / 10 : 0;
        const failPct = denom > 0 ? Math.round((failCount / denom) * 1000) / 10 : 0;
        return { ...d, delivered: okCount, failed: failCount, delivered_rate: okPct, failed_rate: failPct };
      });

    const reports = [...byBatch.values()]
      .map((b) => {
        const hasLogs = b.log_sent + b.log_failed > 0;
        const delivered = hasLogs ? b.log_sent : b.recipients;
        const failed = hasLogs ? b.log_failed : 0;
        const denom = delivered + failed;
        const delivery_rate = denom > 0 ? Math.round((delivered / denom) * 1000) / 10 : 0;
        const status = failed === 0 ? 'delivered' : (delivered === 0 ? 'failed' : 'partial');
        return { ...b, delivered, failed, delivery_rate, status };
      })
      .sort((a, b) => String(b.sent_at || '').localeCompare(String(a.sent_at || '')));

    res.json({
      data: {
        window: { days, from },
        sampled: rows.length >= ANALYTICS_SAMPLE || logs.length >= ANALYTICS_SAMPLE,
        totals: {
          sent: rows.length,
          read,
          read_rate: rows.length ? Math.round((read / rows.length) * 100) / 100 : 0,
          sends: batches.size,
          recipients_reached: reached.size,
          total_messages: totalMessages,
          delivered: deliveredTotal,
          failed: failedTotal,
          delivery_rate: deliveryRate,
        },
        by_day: dailySeries,
        by_category: [...byCategory.values()].sort((a, b) => b.sent - a.sent),
        by_priority: [...byPriority.values()],
        channels,
        reports: reports.slice(0, 100),
        push_errors: tally(
          logs.filter((log) => log.channel === 'push' && log.delivery_status !== 'sent' && log.provider_code),
          (log) => log.provider_code,
        ).slice(0, 8),
        devices: {
          registered: (deviceRes.data || []).length,
          unique_users: new Set((deviceRes.data || []).map((row) => row.user_id)).size,
        },
        scheduled_pending: pendingRes.count || 0,
      },
    });
  } catch (e) { next(e); }
});
