/**
 * Complete Class Timetable Management API (`/api/v1/school/timetables`):
 * - Dashboard KPI summary & scoped workspace state
 * - Timetable CRUD (academic year + class + section), Draft/Published/Archived & versioning
 * - Configurable school days (default Sat–Wed), unlimited periods/lessons per day, breaks
 * - Strict backend + PostgreSQL transactional conflict & qualification validation
 * - Official template downloads (.xlsx, .csv, .docx)
 * - Guided 6-step import preview & atomic commit (.csv, .xlsx, .docx) -> Draft only
 * - Multi-format exports (.pdf, .xlsx, .csv, .docx) by Class, Weekly, Daily & Teacher
 * - Teacher Workload & Class Management resolution endpoints
 */
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { ApiError } from '../../middleware/error.js';
import { requirePermission } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import {
  subjectsMgmtSchemaReady,
  timetableMgmtSchemaReady,
  timetablePeriodConfigColumns,
} from '../../services/schemaSupport.js';
import { listTeacherStaff } from '../../services/staffRoles.js';
import { isPortalOnly, portalClassIds } from '../../services/scopes.js';
import { assertSchoolRefs } from '../../services/tenantRefs.js';
import {
  BREAK_TYPES, DEFAULT_SCHOOL_DAYS, TIMETABLE_DAYS,
  buildDefaultPeriodSlots, calculateTeacherWorkload, detectTimetableConflicts,
  effectivePeriodSlotsForTimetable, eligibleTeachersForSlot, isSubjectAssignedToClass,
  minutesFromHHMM, normalizeAndValidatePeriodSlots, normalizeDay, normalizeSchoolDays,
  parseTimeHHMM, sortLessons, syncPublishedEntriesForClass, timesOverlap,
  toShortWorkingDays, validateCandidateLesson,
} from '../../services/timetableValidation.js';
import {
  TIMETABLE_TEMPLATE_HEADERS, buildTimetableDocxExport,
  buildTimetableDocxTemplate, parseTimetableDocx,
} from '../../services/timetableDocx.js';
import {
  buildTimetableCsvExport, buildTimetableCsvTemplate,
  buildTimetablePdfExport, buildTimetableXlsxExport,
  buildTimetableXlsxTemplate, normalizeTabularRows, parseTimetableSpreadsheet,
} from '../../services/timetableSpreadsheet.js';

export const timetablesRouter = Router();

const WRITE_PERMS = ['timetable.create', 'timetable.edit', 'timetable.manage', 'school.edit'];
const EXPORT_PERMS = ['timetable.export', 'timetable.view'];

const LESSON_SELECT = 'id, school_id, timetable_id, academic_year_id, class_id, section_id, day_of_week, period_number, period_id, subject_id, teacher_id, classroom_id, start_time, end_time, notes, created_at, updated_at, classes(id, name), sections(id, name), subjects(id, name, code), classrooms(id, name, capacity), school_users!timetable_lessons_teacher_id_fkey(id, full_name, email, avatar_url)';
const TIMETABLE_SELECT_BASE = 'id, school_id, academic_year_id, class_id, section_id, name, effective_start_date, effective_end_date, status, version, parent_version_id, school_days, published_at, archived_at, created_at, updated_at, academic_years(id, name, is_current), classes(id, name, level, room), sections(id, name)';
const TIMETABLE_SELECT_EXTENDED = 'id, school_id, academic_year_id, class_id, section_id, name, effective_start_date, effective_end_date, status, version, parent_version_id, school_days, periods_per_day, period_slots, published_at, archived_at, created_at, updated_at, academic_years(id, name, is_current), classes(id, name, level, room), sections(id, name)';

async function getTimetableSelect() {
  return (await timetablePeriodConfigColumns()) ? TIMETABLE_SELECT_EXTENDED : TIMETABLE_SELECT_BASE;
}

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(csv|xlsx|xlsm|docx)$/i.test(file.originalname || '');
    cb(ok ? null : new ApiError(400, 'Upload a .xlsx, .csv, or .docx file built from the official template.'), ok);
  },
});

async function requireSchemaReady() {
  if (!(await timetableMgmtSchemaReady())) {
    throw new ApiError(409, 'Timetable Management tables require supabase/migrations/0029_timetable_management.sql.');
  }
}

function mayManageTimetables(auth) {
  const p = auth?.permissions;
  if (!p) return false;
  return WRITE_PERMS.some((k) => p.has(k));
}

function mayViewAllTimetables(auth) {
  if (mayManageTimetables(auth)) return true;
  const roles = auth?.roles || [];
  return roles.some((r) => ['school_admin', 'principal', 'vice_principal', 'registrar', 'exam_officer'].includes(r));
}

/** Sort school-level timetable_periods by start time then sort_order. */
function sortPeriodsSafe(periods = []) {
  return [...periods].sort((a, b) => {
    const at = parseTimeHHMM(a.start_time) || '99:99';
    const bt = parseTimeHHMM(b.start_time) || '99:99';
    return at.localeCompare(bt) || (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
  });
}

/**
 * Effective period columns for a teacher across one or more class timetables:
 * school-level timetable_periods + per-timetable period_slots + lesson-derived slots,
 * normalized to { period_number, name, start_time, end_time }, sorted by number.
 */
function buildTeacherPeriodSlots(schoolPeriods = [], timetables = [], lessons = []) {
  const byNum = new Map();
  const put = (slot) => {
    const num = Number(slot.period_number ?? slot.sort_order);
    if (!Number.isInteger(num) || num < 1) return;
    const st = parseTimeHHMM(slot.start_time) || '';
    const et = parseTimeHHMM(slot.end_time) || '';
    const prev = byNum.get(num);
    // Prefer entries that carry explicit times; prefer explicit names.
    if (!prev) {
      byNum.set(num, {
        period_number: num,
        name: String(slot.name || `Period ${num}`).trim() || `Period ${num}`,
        start_time: st,
        end_time: et,
      });
    } else {
      if ((!prev.start_time || !prev.end_time) && st && et) { prev.start_time = st; prev.end_time = et; }
      if (slot.name && (prev.name === `Period ${num}` || !prev.name)) prev.name = String(slot.name).trim();
    }
  };

  for (const p of sortPeriodsSafe(schoolPeriods)) put({ ...p, period_number: Number(p.sort_order) || undefined });
  for (const t of timetables) {
    if (Array.isArray(t.period_slots)) for (const s of t.period_slots) put(s);
  }
  for (const l of lessons) {
    const num = Number(l.period_number) || 1;
    if (!byNum.has(num)) {
      byNum.set(num, {
        period_number: num,
        name: `Period ${num}`,
        start_time: parseTimeHHMM(l.start_time) || '',
        end_time: parseTimeHHMM(l.end_time) || '',
      });
    } else {
      const prev = byNum.get(num);
      if ((!prev.start_time || !prev.end_time)) {
        prev.start_time = prev.start_time || parseTimeHHMM(l.start_time) || '';
        prev.end_time = prev.end_time || parseTimeHHMM(l.end_time) || '';
      }
    }
  }

  const maxLessonPeriod = lessons.reduce((m, l) => Math.max(m, Number(l.period_number) || 0), 0);
  const maxConfigured = Math.max(0, ...byNum.keys());
  const maxPeriodsPerDay = timetables.reduce((m, t) => Math.max(m, Number(t.periods_per_day) || 0), 0);
  const count = Math.max(maxConfigured, maxLessonPeriod, maxPeriodsPerDay, byNum.size);
  const out = [];
  for (let n = 1; n <= count; n += 1) {
    const preset = byNum.get(n);
    out.push(preset || { period_number: n, name: `Period ${n}`, start_time: '', end_time: '' });
  }
  return out;
}

async function loadTimetableRow(supabase, schoolId, id) {
  const selectFields = await getTimetableSelect();
  const { data, error } = await supabase.from('timetables').select(selectFields)
    .eq('id', id).eq('school_id', schoolId).maybeSingle();
  if (error) throw new ApiError(500, error.message);
  if (!data) throw new ApiError(404, 'Timetable not found in this school.');
  return data;
}

async function loadSchoolCatalog(supabase, schoolId) {
  const hasSubjectScopes = await subjectsMgmtSchemaReady();
  const csSelect = hasSubjectScopes
    ? 'id, class_id, section_id, academic_year_id, status, teacher_id, subject_id, subjects(id, name, code)'
    : 'id, class_id, subject_id, subjects(id, name, code)';

  const [
    { data: academicYears, error: ye },
    { data: classes, error: ce },
    { data: sections, error: se },
    { data: subjects, error: sube },
    { data: classSubjects, error: cse },
    { data: classrooms, error: rme },
    { data: teacherAssignments, error: tae },
    { data: timetablePeriods },
    { data: settings },
    teachers,
  ] = await Promise.all([
    supabase.from('academic_years').select('id, name, start_date, end_date, is_current').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(50),
    supabase.from('classes').select('id, name, level, capacity, room, teacher_id').eq('school_id', schoolId).order('level').order('name').limit(500),
    supabase.from('sections').select('id, class_id, name, capacity').eq('school_id', schoolId).order('name').limit(1000),
    supabase.from('subjects').select(hasSubjectScopes ? 'id, name, code, status, category' : 'id, name, code').eq('school_id', schoolId).order('name').limit(500),
    supabase.from('class_subjects').select(csSelect).eq('school_id', schoolId).limit(3000),
    supabase.from('classrooms').select('id, name, capacity').eq('school_id', schoolId).order('name').limit(500),
    supabase.from('teacher_assignments').select('id, school_user_id, class_id, subject_id, is_homeroom').eq('school_id', schoolId).limit(2000),
    supabase.from('timetable_periods').select('id, name, start_time, end_time, sort_order').eq('school_id', schoolId).order('sort_order').limit(100),
    supabase.from('school_settings').select('school_working_days, timezone, academic_year_id').eq('school_id', schoolId).maybeSingle(),
    listTeacherStaff(schoolId),
  ]);
  const err = ye || ce || se || sube || cse || rme || tae;
  if (err) throw new ApiError(500, err.message);

  const defaultDays = normalizeSchoolDays(settings?.school_working_days);
  return {
    academicYears: academicYears || [],
    classes: classes || [],
    sections: sections || [],
    subjects: subjects || [],
    classSubjects: classSubjects || [],
    classrooms: classrooms || [],
    teacherAssignments: teacherAssignments || [],
    timetablePeriods: timetablePeriods || [],
    teachers: teachers || [],
    settings: {
      school_working_days: defaultDays,
      timezone: settings?.timezone || 'Africa/Mogadishu',
      academic_year_id: settings?.academic_year_id || (academicYears || []).find((y) => y.is_current)?.id || (academicYears || [])[0]?.id || null,
    },
  };
}

function dayMapFromRows(dayRows, fallbackDays) {
  if (!dayRows?.length) return normalizeSchoolDays(fallbackDays);
  return TIMETABLE_DAYS.filter((d) => {
    const match = dayRows.find((r) => r.day_of_week === d);
    return match ? Boolean(match.is_school_day) : fallbackDays.includes(d);
  });
}

async function logTimetableAudit(supabase, { schoolId, timetableId, actorId, action, summary, details = {} }) {
  try {
    await supabase.from('timetable_audit_logs').insert({
      school_id: schoolId,
      timetable_id: timetableId || null,
      actor_id: actorId || null,
      action,
      summary,
      details,
    });
  } catch { /* non-blocking if audit table unreachable */ }
}

// ── 1. Workspace summary + KPIs ─────────────────────────────────────────────
timetablesRouter.get('/summary', requirePermission('timetable.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const ready = await timetableMgmtSchemaReady();
    const catalog = await loadSchoolCatalog(supabase, schoolId);

    if (!ready) {
      res.json({
        data: {
          schemaReady: false,
          stats: {
            classesWithTimetables: 0,
            weeklyLessons: 0,
            assignedTeachers: 0,
            schoolDays: catalog.settings.school_working_days.length,
            draftTimetables: 0,
            publishedTimetables: 0,
          },
          ...catalog,
          timetables: [],
          auditLogs: [],
          importJobs: [],
        },
      });
      return;
    }

    const portalOnly = isPortalOnly(req.auth);
    const allowedClassIds = portalOnly ? await portalClassIds(req.auth) : null;
    const pureTeacher = !portalOnly && !mayViewAllTimetables(req.auth) && req.auth.roles?.includes('teacher');
    const yearFilter = req.query.academic_year_id ? String(req.query.academic_year_id) : null;

    const ttSelect = await getTimetableSelect();
    let ttQuery = supabase.from('timetables').select(ttSelect).eq('school_id', schoolId).order('updated_at', { ascending: false }).limit(500);
    if (yearFilter) ttQuery = ttQuery.eq('academic_year_id', yearFilter);
    if (portalOnly) {
      ttQuery = ttQuery.eq('status', 'published').in('class_id', allowedClassIds?.length ? allowedClassIds : ['00000000-0000-0000-0000-000000000000']);
    } else if (pureTeacher) {
      ttQuery = ttQuery.eq('status', 'published');
    }

    const [{ data: timetables, error: tte }, { data: auditLogs }, { data: importJobs }] = await Promise.all([
      ttQuery,
      mayManageTimetables(req.auth)
        ? supabase.from('timetable_audit_logs').select('*').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(25)
        : Promise.resolve({ data: [] }),
      mayManageTimetables(req.auth)
        ? supabase.from('timetable_import_jobs').select('id, file_name, file_format, status, total_rows, valid_rows, invalid_rows, conflict_rows, summary, created_at, committed_at').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(10)
        : Promise.resolve({ data: [] }),
    ]);
    if (tte) throw new ApiError(500, tte.message);

    const ttList = timetables || [];
    const ttIds = ttList.map((t) => t.id);

    let lessons = [];
    if (ttIds.length) {
      let lq = supabase.from('timetable_lessons').select(LESSON_SELECT).eq('school_id', schoolId).in('timetable_id', ttIds).limit(5000);
      if (pureTeacher) lq = lq.eq('teacher_id', req.auth.userId);
      const { data: lessonRows, error: le } = await lq;
      if (le) throw new ApiError(500, le.message);
      lessons = sortLessons(lessonRows);
    }

    // Active timetables (Published preferred over Draft per class/section for KPI calculations)
    const activeByScope = new Map();
    for (const t of ttList) {
      if (!['published', 'draft'].includes(t.status)) continue;
      const key = `${t.academic_year_id}:${t.class_id}:${t.section_id || ''}`;
      const existing = activeByScope.get(key);
      if (!existing || (t.status === 'published' && existing.status !== 'published')) {
        activeByScope.set(key, t);
      }
    }
    const primaryIds = new Set([...activeByScope.values()].map((t) => t.id));
    const primaryLessons = lessons.filter((l) => primaryIds.has(l.timetable_id));
    const teacherIds = new Set(primaryLessons.map((l) => l.teacher_id).filter(Boolean));

    const lessonCountByTt = new Map();
    for (const l of lessons) {
      lessonCountByTt.set(l.timetable_id, (lessonCountByTt.get(l.timetable_id) || 0) + 1);
    }

    res.json({
      data: {
        schemaReady: true,
        stats: {
          classesWithTimetables: activeByScope.size,
          weeklyLessons: primaryLessons.length,
          assignedTeachers: teacherIds.size,
          schoolDays: catalog.settings.school_working_days.length,
          draftTimetables: ttList.filter((t) => t.status === 'draft').length,
          publishedTimetables: ttList.filter((t) => t.status === 'published').length,
        },
        ...catalog,
        timetables: ttList.map((t) => ({
          ...t,
          lesson_count: lessonCountByTt.get(t.id) || 0,
        })),
        auditLogs: auditLogs || [],
        importJobs: importJobs || [],
      },
    });
  } catch (e) { next(e); }
});

// ── 2. List timetables ──────────────────────────────────────────────────────
timetablesRouter.get('/', requirePermission('timetable.view'), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const ttSelect = await getTimetableSelect();
    let q = supabase.from('timetables').select(ttSelect).eq('school_id', schoolId).order('updated_at', { ascending: false });
    if (req.query.academic_year_id) q = q.eq('academic_year_id', String(req.query.academic_year_id));
    if (req.query.class_id) q = q.eq('class_id', String(req.query.class_id));
    if (req.query.section_id) q = q.eq('section_id', String(req.query.section_id));
    if (req.query.status) q = q.eq('status', String(req.query.status));

    if (isPortalOnly(req.auth)) {
      const cids = await portalClassIds(req.auth);
      q = q.eq('status', 'published').in('class_id', cids.length ? cids : ['00000000-0000-0000-0000-000000000000']);
    } else if (!mayViewAllTimetables(req.auth)) {
      q = q.eq('status', 'published');
    }

    const { data, error } = await q.limit(500);
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [] });
  } catch (e) { next(e); }
});

// ── 3. Create timetable ─────────────────────────────────────────────────────
timetablesRouter.post('/', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const body = z.object({
      academic_year_id: z.string().uuid(),
      class_id: z.string().uuid(),
      section_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
      name: z.string().trim().min(2).max(120),
      effective_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      effective_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      status: z.enum(['draft', 'published']).default('draft'),
      school_days: z.array(z.string()).optional(),
      periods_per_day: z.coerce.number().int().min(1).max(30).optional(),
      period_slots: z.array(z.object({
        period_number: z.coerce.number().int().min(1).max(30),
        name: z.string().trim().min(1).max(60),
        start_time: z.string(),
        end_time: z.string(),
      })).min(1).max(30).optional(),
    }).parse(req.body || {});

    if (body.effective_end_date < body.effective_start_date) {
      throw new ApiError(400, 'Effective end date must be on or after the effective start date.');
    }
    if (body.status === 'published') {
      throw new ApiError(400, 'A timetable requires at least one lesson before publishing. Save as Draft first, add lessons, then Publish.');
    }

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    await assertSchoolRefs(schoolId, {
      academic_year_id: body.academic_year_id,
      class_id: body.class_id,
      ...(body.section_id ? { section_id: body.section_id } : {}),
    }, { academic_year_id: 'academic_years', class_id: 'classes', section_id: 'sections' });

    if (body.section_id) {
      const { data: sec } = await supabase.from('sections').select('id, class_id')
        .eq('id', body.section_id).eq('school_id', schoolId).maybeSingle();
      if (!sec || sec.class_id !== body.class_id) {
        throw new ApiError(400, 'Selected section does not belong to the chosen class.');
      }
    }

    // Prevent accidental duplicate active timetables (Draft or Published)
    let dupQ = supabase.from('timetables').select('id, status, name')
      .eq('school_id', schoolId)
      .eq('academic_year_id', body.academic_year_id)
      .eq('class_id', body.class_id)
      .in('status', ['draft', 'published']);
    dupQ = body.section_id ? dupQ.eq('section_id', body.section_id) : dupQ.is('section_id', null);
    const { data: dup } = await dupQ.limit(1);
    if (dup?.length) {
      throw new ApiError(409,
        `An active ${dup[0].status} timetable ("${dup[0].name}") already exists for this class, section, and academic year.`);
    }

    const [{ data: settings }, { data: schoolPeriods }] = await Promise.all([
      supabase.from('school_settings').select('school_working_days').eq('school_id', schoolId).maybeSingle(),
      supabase.from('timetable_periods').select('id, name, start_time, end_time, sort_order').eq('school_id', schoolId).order('sort_order').limit(100),
    ]);
    const schoolDays = normalizeSchoolDays(body.school_days?.length ? body.school_days : settings?.school_working_days);

    // Determine initial periods configuration (default 6, or user-chosen count / slots, never capped at 6)
    const cleanSchoolPeriods = (schoolPeriods || [])
      .filter((p) => !/^P\d+\s*\(/i.test(String(p.name || '')))
      .map((p, idx) => ({
        period_number: Number(p.sort_order) || (idx + 1),
        name: p.name || `Period ${idx + 1}`,
        start_time: parseTimeHHMM(p.start_time),
        end_time: parseTimeHHMM(p.end_time),
      }));
    const initialCount = body.periods_per_day || body.period_slots?.length || cleanSchoolPeriods.length || 6;
    const periodCheck = normalizeAndValidatePeriodSlots({
      slots: body.period_slots?.length ? body.period_slots : buildDefaultPeriodSlots(initialCount, cleanSchoolPeriods),
      periodsPerDay: initialCount,
    });
    if (!periodCheck.valid) {
      throw new ApiError(400, periodCheck.errors[0].message, periodCheck.errors);
    }

    // Determine next version number if prior archived timetables existed
    let verQ = supabase.from('timetables').select('version')
      .eq('school_id', schoolId)
      .eq('academic_year_id', body.academic_year_id)
      .eq('class_id', body.class_id)
      .order('version', { ascending: false })
      .limit(1);
    verQ = body.section_id ? verQ.eq('section_id', body.section_id) : verQ.is('section_id', null);
    const { data: prior } = await verQ;
    const version = (Number(prior?.[0]?.version) || 0) + 1;

    const hasPeriodCols = await timetablePeriodConfigColumns();
    const ttSelect = await getTimetableSelect();
    const { data: created, error } = await supabase.from('timetables').insert({
      school_id: schoolId,
      academic_year_id: body.academic_year_id,
      class_id: body.class_id,
      section_id: body.section_id || null,
      name: body.name,
      effective_start_date: body.effective_start_date,
      effective_end_date: body.effective_end_date,
      status: 'draft',
      version,
      school_days: schoolDays,
      ...(hasPeriodCols ? {
        periods_per_day: periodCheck.periodsPerDay,
        period_slots: periodCheck.slots,
      } : {}),
      created_by: req.auth.userId || null,
    }).select(ttSelect).single();
    if (error) {
      throw new ApiError(error.code === '23505' ? 409 : 500, error.message);
    }

    const dayRows = TIMETABLE_DAYS.map((day, idx) => ({
      school_id: schoolId,
      timetable_id: created.id,
      day_of_week: day,
      is_school_day: schoolDays.includes(day),
      sort_order: idx + 1,
    }));
    await supabase.from('timetable_days').insert(dayRows);

    await logTimetableAudit(supabase, {
      schoolId,
      timetableId: created.id,
      actorId: req.auth.userId,
      action: 'created',
      summary: `Created Draft timetable "${created.name}" (v${version})`,
    });
    await audit(req, {
      module: 'timetable', action: 'created', recordId: created.id,
      summary: `Created timetable "${created.name}"`,
    });

    res.status(201).json({ data: created });
  } catch (e) { next(e); }
});

// ── 4. Download official templates (.xlsx, .csv, .docx) ─────────────────────
timetablesRouter.get('/template', requirePermission('timetable.view'), async (req, res, next) => {
  try {
    const format = String(req.query.format || 'xlsx').toLowerCase();
    if (!['xlsx', 'csv', 'docx'].includes(format)) {
      throw new ApiError(400, 'Supported template formats are xlsx, csv, and docx.');
    }

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schoolName = req.auth.school?.school_name || 'E-MADAARIS';
    const catalog = await loadSchoolCatalog(supabase, schoolId);

    const sampleYear = catalog.academicYears[0]?.name || '2026 - 2027';
    const sampleClass = catalog.classes[0]?.name || 'Form Two';
    const sampleSection = catalog.sections.find((s) => s.class_id === catalog.classes[0]?.id)?.name || 'A';
    const sampleSubject = catalog.subjects[0]?.name || 'Mathematics';
    const sampleTeacher = catalog.teachers[0]?.full_name || 'Hasan Mohamed';
    const sampleRoom = catalog.classrooms[0]?.name || 'Room 101';

    if (format === 'csv') {
      const csv = buildTimetableCsvTemplate({
        academicYear: sampleYear,
        className: sampleClass,
        sectionName: sampleSection,
        subjectName: sampleSubject,
        teacherName: sampleTeacher,
        classroomName: sampleRoom,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="E-MADAARIS_Timetable_Import_Template.csv"');
      return res.send(csv);
    }

    if (format === 'docx') {
      const buf = await buildTimetableDocxTemplate({
        schoolName,
        sampleYear,
        sampleClass,
        sampleSection,
        sampleSubject,
        sampleTeacher,
        sampleRoom,
      });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', 'attachment; filename="E-MADAARIS_Timetable_Import_Template.docx"');
      return res.send(buf);
    }

    const buf = await buildTimetableXlsxTemplate({
      schoolName,
      academicYears: catalog.academicYears,
      classes: catalog.classes,
      sections: catalog.sections,
      subjects: catalog.subjects,
      teachers: catalog.teachers,
      classrooms: catalog.classrooms,
    });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="E-MADAARIS_Timetable_Import_Template.xlsx"');
    return res.send(Buffer.from(buf));
  } catch (e) { next(e); }
});

// ── 5. Parse & Validate Upload Preview (CSV, XLSX, DOCX) ────────────────────
timetablesRouter.post('/import/preview', requirePermission(...WRITE_PERMS), importUpload.single('file'), async (req, res, next) => {
  try {
    await requireSchemaReady();
    if (!req.file) throw new ApiError(400, 'Attach a .xlsx, .csv, or .docx timetable file.');

    const ext = String(req.file.originalname || '').split('.').pop().toLowerCase();
    const format = ext === 'xlsm' ? 'xlsx' : ext;
    if (!['csv', 'xlsx', 'docx'].includes(format)) {
      throw new ApiError(400, 'Unsupported file type. Upload .csv, .xlsx, or .docx.');
    }

    let parsedRows;
    try {
      if (format === 'docx') {
        const doc = await parseTimetableDocx(req.file.buffer);
        parsedRows = normalizeTabularRows(doc.headers, doc.rows);
      } else {
        parsedRows = await parseTimetableSpreadsheet(req.file.buffer, format);
      }
    } catch (err) {
      throw new ApiError(400, err.message);
    }

    const dataRows = parsedRows.filter((r) => !r.isExampleRow);
    if (!dataRows.length) {
      throw new ApiError(400, 'No data rows found (example rows marked [EXAMPLE] are ignored). Fill at least one lesson row.');
    }

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const catalog = await loadSchoolCatalog(supabase, schoolId);

    const ttSelect = await getTimetableSelect();
    const [{ data: existingTts }, { data: existingLessons }, { data: existingBreaks }] = await Promise.all([
      supabase.from('timetables').select(ttSelect).eq('school_id', schoolId).in('status', ['draft', 'published']),
      supabase.from('timetable_lessons').select(LESSON_SELECT).eq('school_id', schoolId).limit(5000),
      supabase.from('timetable_breaks').select('*').eq('school_id', schoolId).limit(1000),
    ]);

    const timetablesById = new Map((existingTts || []).map((t) => [t.id, t]));
    const activeLessonPool = (existingLessons || []).filter((l) => {
      const t = timetablesById.get(l.timetable_id);
      return t && ['draft', 'published'].includes(t.status);
    });

    const findMatches = (list, target, getter) => {
      const clean = String(target || '').trim().toLowerCase();
      if (!clean) return [];
      return list.filter((item) => getter(item).some((v) => String(v || '').trim().toLowerCase() === clean));
    };

    const previewRows = [];
    const seenSlotsInFile = new Set();
    const stagedLessons = [];
    const stagedBreaks = [];

    const counters = {
      total_rows: dataRows.length,
      valid_rows: 0,
      invalid_rows: 0,
      conflict_rows: 0,
      missing_fields: 0,
      unmatched_teachers: 0,
      unmatched_subjects: 0,
      unmatched_classrooms: 0,
    };

    const groupsMap = new Map();

    for (const item of dataRows) {
      const { rowNumber, raw } = item;
      const rowErrors = [];
      const addErr = (column, message, kind = 'invalid') => rowErrors.push({ column, message, kind });

      // Academic Year lookup
      let yearObj = null;
      if (!raw.academic_year) {
        addErr('Academic Year', 'Academic Year is required.');
        counters.missing_fields += 1;
      } else {
        const matches = findMatches(catalog.academicYears, raw.academic_year, (y) => [y.name]);
        if (!matches.length) addErr('Academic Year', `Academic Year "${raw.academic_year}" does not exist.`);
        else if (matches.length > 1) addErr('Academic Year', `Ambiguous Academic Year "${raw.academic_year}".`);
        else yearObj = matches[0];
      }

      // Class lookup
      let classObj = null;
      if (!raw.class_name) {
        addErr('Class', 'Class is required.');
        counters.missing_fields += 1;
      } else {
        const matches = findMatches(catalog.classes, raw.class_name, (c) => [c.name]);
        if (!matches.length) addErr('Class', `Class "${raw.class_name}" does not exist.`);
        else if (matches.length > 1) addErr('Class', `Ambiguous Class "${raw.class_name}".`);
        else classObj = matches[0];
      }

      // Section lookup (optional unless section text given)
      let sectionObj = null;
      if (raw.section_name && classObj) {
        const classSections = catalog.sections.filter((s) => s.class_id === classObj.id);
        const matches = findMatches(classSections, raw.section_name, (s) => [s.name]);
        if (!matches.length) addErr('Section', `Section "${raw.section_name}" not found under ${classObj.name}.`);
        else sectionObj = matches[0];
      } else if (raw.section_name && !classObj) {
        addErr('Section', 'Cannot resolve Section without a valid Class.');
      }

      // Day validation
      const day = normalizeDay(raw.day_of_week);
      if (!raw.day_of_week) {
        addErr('Day', 'Day is required.');
        counters.missing_fields += 1;
      } else if (!day) {
        addErr('Day', `Invalid day "${raw.day_of_week}".`);
      } else if (!catalog.settings.school_working_days.includes(day)) {
        addErr('Day', `${day} is disabled as a non-school day.`);
      }

      // Start & End time
      const startTime = parseTimeHHMM(raw.start_time);
      const endTime = parseTimeHHMM(raw.end_time);
      if (!startTime) {
        addErr('Start Time', 'Valid 24-hour Start Time (HH:MM) is required.');
        counters.missing_fields += 1;
      }
      if (!endTime) {
        addErr('End Time', 'Valid 24-hour End Time (HH:MM) is required.');
        counters.missing_fields += 1;
      }
      if (startTime && endTime && minutesFromHHMM(endTime) <= minutesFromHHMM(startTime)) {
        addErr('End Time', 'End Time must be later than Start Time.');
      }

      // Lesson Type
      const typeNorm = String(raw.lesson_type || (raw.break_name ? 'Break' : 'Lesson')).trim().toLowerCase();
      const isBreak = typeNorm === 'break';
      if (!['lesson', 'break'].includes(typeNorm)) {
        addErr('Lesson Type', 'Lesson Type must be "Lesson" or "Break".');
      }

      if (isBreak) {
        const breakName = raw.break_name || 'Break';
        if (!raw.break_name) {
          addErr('Break Name', 'Break Name is required for Break rows.');
          counters.missing_fields += 1;
        }
        const breakKey = `${yearObj?.id}:${classObj?.id}:${sectionObj?.id || ''}:${day}:${startTime}:${endTime}`;
        if (yearObj && classObj && day && startTime && endTime) {
          if (seenSlotsInFile.has(`break:${breakKey}`)) {
            addErr('Break Name', `Duplicate break "${breakName}" at ${startTime}–${endTime} on ${day}.`, 'conflict');
          } else {
            seenSlotsInFile.add(`break:${breakKey}`);
          }
        }

        const hasConflict = rowErrors.some((e) => e.kind === 'conflict');
        if (rowErrors.length) {
          if (hasConflict) counters.conflict_rows += 1;
          else counters.invalid_rows += 1;
        } else {
          counters.valid_rows += 1;
          const lowerName = breakName.toLowerCase();
          const breakType = lowerName.includes('lunch') ? 'lunch'
            : lowerName.includes('prayer') ? 'prayer'
              : lowerName.includes('short') ? 'short' : 'custom';

          const gKey = `${yearObj.id}:${classObj.id}:${sectionObj?.id || ''}`;
          if (!groupsMap.has(gKey)) {
            groupsMap.set(gKey, {
              academic_year_id: yearObj.id,
              academic_year_name: yearObj.name,
              class_id: classObj.id,
              class_name: classObj.name,
              section_id: sectionObj?.id || null,
              section_name: sectionObj?.name || null,
              name: `${classObj.name}${sectionObj ? ` - ${sectionObj.name}` : ''} Timetable`,
              effective_start_date: yearObj.start_date || new Date().toISOString().slice(0, 10),
              effective_end_date: yearObj.end_date || new Date(Date.now() + 270 * 86400_000).toISOString().slice(0, 10),
              school_days: catalog.settings.school_working_days,
              lessons: [],
              breaks: [],
            });
          }
          const brObj = {
            break_type: breakType,
            break_name: breakName,
            start_time: startTime,
            end_time: endTime,
            applicable_days: [day],
            description: raw.notes || '',
            class_id: classObj.id,
            section_id: sectionObj?.id || null,
            academic_year_id: yearObj.id,
          };
          groupsMap.get(gKey).breaks.push(brObj);
          stagedBreaks.push(brObj);
        }

        previewRows.push({
          rowNumber,
          lessonType: 'Break',
          raw,
          status: rowErrors.length ? (rowErrors.some((e) => e.kind === 'conflict') ? 'conflict' : 'invalid') : 'valid',
          errors: rowErrors,
        });
        continue;
      }

      // Regular Lesson row validation
      const periodNum = Number.parseInt(raw.period_number, 10);
      if (!raw.period_number) {
        addErr('Period Number', 'Period Number is required for Lesson rows.');
        counters.missing_fields += 1;
      } else if (!Number.isInteger(periodNum) || periodNum < 1) {
        addErr('Period Number', `Invalid Period Number "${raw.period_number}".`);
      }

      let subjectObj = null;
      if (!raw.subject_name) {
        addErr('Subject', 'Subject is required for Lesson rows.');
        counters.missing_fields += 1;
      } else {
        const matches = findMatches(catalog.subjects, raw.subject_name, (s) => [s.name, s.code]);
        if (!matches.length) {
          addErr('Subject', `Subject "${raw.subject_name}" not found in school subjects.`);
          counters.unmatched_subjects += 1;
        } else if (matches.length > 1) {
          addErr('Subject', `Ambiguous subject "${raw.subject_name}".`);
        } else {
          subjectObj = matches[0];
          if (classObj && !isSubjectAssignedToClass(catalog.classSubjects, classObj.id, subjectObj.id)) {
            addErr('Subject', `Subject "${subjectObj.name}" is not assigned to ${classObj.name} in Class Subjects.`);
          }
        }
      }

      let teacherObj = null;
      if (!raw.teacher_name) {
        addErr('Teacher', 'Teacher is required for every lesson.');
        counters.missing_fields += 1;
      } else {
        const matches = findMatches(catalog.teachers, raw.teacher_name, (t) => [t.full_name, t.email]);
        if (!matches.length) {
          addErr('Teacher', `Teacher "${raw.teacher_name}" not found among active teachers.`);
          counters.unmatched_teachers += 1;
        } else if (matches.length > 1) {
          addErr('Teacher', `Ambiguous teacher "${raw.teacher_name}". Use teacher email to disambiguate.`);
        } else {
          teacherObj = matches[0];
          if (classObj && subjectObj) {
            const elig = eligibleTeachersForSlot({
              teachers: catalog.teachers,
              teacherAssignments: catalog.teacherAssignments,
              classId: classObj.id,
              subjectId: subjectObj.id,
            });
            if (elig.restricted && !elig.teachers.some((t) => t.id === teacherObj.id)) {
              addErr('Teacher', `Teacher "${teacherObj.full_name}" is not assigned/qualified to teach ${subjectObj.name} in ${classObj.name}.`);
            }
          }
        }
      }

      let classroomObj = null;
      if (raw.classroom_name) {
        const matches = findMatches(catalog.classrooms, raw.classroom_name, (r) => [r.name]);
        if (!matches.length) {
          addErr('Classroom', `Classroom "${raw.classroom_name}" not found.`);
          counters.unmatched_classrooms += 1;
        } else if (matches.length > 1) {
          addErr('Classroom', `Ambiguous classroom "${raw.classroom_name}".`);
        } else {
          classroomObj = matches[0];
        }
      }

      // Check duplicate slot & conflicts (in-file + DB)
      if (yearObj && classObj && day && Number.isInteger(periodNum) && startTime && endTime) {
        const gKey = `${yearObj.id}:${classObj.id}:${sectionObj?.id || ''}`;
        const dupSlotKey = `lesson:${gKey}:${day}:${periodNum}`;
        if (seenSlotsInFile.has(dupSlotKey)) {
          addErr('Period Number', `Duplicate row for ${classObj.name} ${day} Period ${periodNum} in file.`, 'conflict');
        } else {
          seenSlotsInFile.add(dupSlotKey);
        }

        // Check breaks in-file + DB
        const dbTargetTt = (existingTts || []).find((t) => (
          t.academic_year_id === yearObj.id && t.class_id === classObj.id
          && (t.section_id || null) === (sectionObj?.id || null)
          && t.status === 'draft'
        ));
        const relevantBreaks = [
          ...stagedBreaks.filter((b) => b.academic_year_id === yearObj.id && b.class_id === classObj.id && (b.section_id || null) === (sectionObj?.id || null)),
          ...(dbTargetTt ? (existingBreaks || []).filter((b) => b.timetable_id === dbTargetTt.id) : []),
        ];
        for (const br of relevantBreaks) {
          if ((br.applicable_days || []).includes(day) && timesOverlap(startTime, endTime, br.start_time, br.end_time)) {
            addErr('Start Time', `Overlaps break "${br.break_name}" (${parseTimeHHMM(br.start_time)}–${parseTimeHHMM(br.end_time)}).`, 'conflict');
          }
        }

        // Check same-class overlap in staged + existing DB draft
        const sameScopeExisting = dbTargetTt ? activeLessonPool.filter((l) => l.timetable_id === dbTargetTt.id) : [];
        const sameScopeStaged = stagedLessons.filter((l) => l._gKey === gKey && l.day_of_week === day);
        for (const other of [...sameScopeExisting, ...sameScopeStaged]) {
          if (other.day_of_week !== day) continue;
          if (Number(other.period_number) === periodNum) {
            addErr('Period Number', `Period ${periodNum} already exists on ${day} for this class.`, 'conflict');
          } else if (timesOverlap(startTime, endTime, other.start_time, other.end_time)) {
            addErr('Start Time', `Time overlaps Period ${other.period_number} (${parseTimeHHMM(other.start_time)}–${parseTimeHHMM(other.end_time)}) in ${classObj.name}.`, 'conflict');
          }
        }

        // Check Teacher & Classroom conflict across all active school lessons + staged lessons
        for (const other of [...activeLessonPool, ...stagedLessons]) {
          if (other.day_of_week !== day || other.academic_year_id !== yearObj.id) continue;
          if (dbTargetTt && other.timetable_id === dbTargetTt.id) continue;
          if (other._gKey && other._gKey === gKey) continue;
          if (!timesOverlap(startTime, endTime, other.start_time, other.end_time)) continue;

          if (teacherObj && other.teacher_id === teacherObj.id) {
            const cLabel = other.classes?.name || other._className || 'another class';
            addErr('Teacher', `Teacher ${teacherObj.full_name} is already teaching ${cLabel} on ${day} ${parseTimeHHMM(other.start_time)}–${parseTimeHHMM(other.end_time)}.`, 'conflict');
          }
          if (classroomObj && other.classroom_id === classroomObj.id) {
            const cLabel = other.classes?.name || other._className || 'another class';
            addErr('Classroom', `Classroom ${classroomObj.name} is already booked by ${cLabel} on ${day} ${parseTimeHHMM(other.start_time)}–${parseTimeHHMM(other.end_time)}.`, 'conflict');
          }
        }
      }

      const hasConflict = rowErrors.some((e) => e.kind === 'conflict');
      if (rowErrors.length) {
        if (hasConflict) counters.conflict_rows += 1;
        else counters.invalid_rows += 1;
      } else {
        counters.valid_rows += 1;
        const gKey = `${yearObj.id}:${classObj.id}:${sectionObj?.id || ''}`;
        if (!groupsMap.has(gKey)) {
          groupsMap.set(gKey, {
            academic_year_id: yearObj.id,
            academic_year_name: yearObj.name,
            class_id: classObj.id,
            class_name: classObj.name,
            section_id: sectionObj?.id || null,
            section_name: sectionObj?.name || null,
            name: `${classObj.name}${sectionObj ? ` - ${sectionObj.name}` : ''} Timetable`,
            effective_start_date: yearObj.start_date || new Date().toISOString().slice(0, 10),
            effective_end_date: yearObj.end_date || new Date(Date.now() + 270 * 86400_000).toISOString().slice(0, 10),
            school_days: catalog.settings.school_working_days,
            lessons: [],
            breaks: [],
          });
        }
        const lessonEntry = {
          _gKey: gKey,
          _className: classObj.name,
          academic_year_id: yearObj.id,
          day_of_week: day,
          period_number: periodNum,
          subject_id: subjectObj.id,
          teacher_id: teacherObj.id,
          classroom_id: classroomObj?.id || null,
          start_time: startTime,
          end_time: endTime,
          notes: raw.notes || '',
        };
        groupsMap.get(gKey).lessons.push(lessonEntry);
        stagedLessons.push(lessonEntry);
      }

      previewRows.push({
        rowNumber,
        lessonType: 'Lesson',
        raw,
        status: rowErrors.length ? (rowErrors.some((e) => e.kind === 'conflict') ? 'conflict' : 'invalid') : 'valid',
        errors: rowErrors,
      });
    }

    const groups = [...groupsMap.values()].map((g) => ({
      ...g,
      lessons: g.lessons.map(({ _gKey, _className, ...rest }) => rest),
    }));

    const { data: job, error: jobErr } = await supabase.from('timetable_import_jobs').insert({
      school_id: schoolId,
      uploaded_by: req.auth.userId || null,
      file_name: String(req.file.originalname || 'timetable').slice(0, 200),
      file_format: format,
      status: 'previewed',
      total_rows: counters.total_rows,
      valid_rows: counters.valid_rows,
      invalid_rows: counters.invalid_rows,
      conflict_rows: counters.conflict_rows,
      preview_payload: { groups },
    }).select('id, status, file_name, file_format, created_at').single();
    if (jobErr) throw new ApiError(500, jobErr.message);

    res.json({
      data: {
        job_id: job.id,
        file_name: job.file_name,
        file_format: job.file_format,
        summary: counters,
        can_import: counters.valid_rows > 0 && counters.invalid_rows === 0 && counters.conflict_rows === 0,
        rows: previewRows,
        groups: groups.map((g) => ({
          name: g.name,
          class_name: g.class_name,
          section_name: g.section_name,
          academic_year_name: g.academic_year_name,
          lessons: g.lessons.length,
          breaks: g.breaks.length,
        })),
      },
    });
  } catch (e) { next(e); }
});

// ── 6. Confirm Import (atomic DB transaction, Draft only) ───────────────────
timetablesRouter.post('/import/:jobId/confirm', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: rpcRes, error } = await supabase.rpc('timetable_commit_import', {
      p_school_id: schoolId,
      p_job_id: req.params.jobId,
      p_actor_id: req.auth.userId || null,
    });
    if (error) throw new ApiError(500, error.message);
    if (!rpcRes?.ok) throw new ApiError(400, rpcRes?.error || 'Import commit failed.');

    await audit(req, {
      module: 'timetable', action: 'imported', recordId: req.params.jobId,
      summary: `Imported ${rpcRes.lessons_imported} lesson(s) and ${rpcRes.breaks_imported} break(s) as Draft`,
      metadata: rpcRes,
    });
    res.json({ data: rpcRes });
  } catch (e) { next(e); }
});

timetablesRouter.post('/import/:jobId/cancel', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const { data, error } = await supabase.from('timetable_import_jobs')
      .update({ status: 'cancelled' })
      .eq('id', req.params.jobId).eq('school_id', req.auth.schoolId).eq('status', 'previewed')
      .select('id, status').maybeSingle();
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || { id: req.params.jobId, status: 'cancelled' } });
  } catch (e) { next(e); }
});

// ── 7. Export Timetable (PDF, XLSX, CSV, DOCX) ──────────────────────────────
timetablesRouter.get('/export', requirePermission(...EXPORT_PERMS), async (req, res, next) => {
  try {
    const format = String(req.query.format || 'pdf').toLowerCase();
    const scope = String(req.query.scope || 'weekly').toLowerCase();
    if (!['pdf', 'xlsx', 'csv', 'docx'].includes(format)) {
      throw new ApiError(400, 'Supported export formats are pdf, xlsx, csv, and docx.');
    }
    if (!['class', 'weekly', 'daily', 'teacher'].includes(scope)) {
      throw new ApiError(400, 'Supported export scopes are class, weekly, daily, and teacher.');
    }

    const portalOnly = isPortalOnly(req.auth);
    const pureTeacher = !portalOnly && !mayViewAllTimetables(req.auth) && req.auth.roles?.includes('teacher');
    if (scope === 'teacher') {
      if (portalOnly) {
        throw new ApiError(403, 'Students and parents cannot export staff teacher schedules.');
      }
      const requestedTeacherId = req.query.teacher_id ? String(req.query.teacher_id) : '';
      if (pureTeacher && requestedTeacherId && requestedTeacherId !== req.auth.userId) {
        throw new ApiError(403, 'You may only export your own timetable.');
      }
    }

    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schoolName = req.auth.school?.school_name || 'E-MADAARIS';

    let title = 'Class Timetable';
    let metaPairs = [];
    let headers = [];
    let rows = [];

    if (scope === 'teacher') {
      const targetTeacherId = pureTeacher ? req.auth.userId : String(req.query.teacher_id || req.auth.userId || '');
      if (!targetTeacherId) throw new ApiError(400, 'Select a teacher to export.');

      const [{ data: teacher }, { data: pubTts }] = await Promise.all([
        supabase.from('school_users').select('id, full_name, email').eq('id', targetTeacherId).eq('school_id', schoolId).maybeSingle(),
        supabase.from('timetables').select('id, academic_year_id, academic_years(name)').eq('school_id', schoolId).eq('status', 'published'),
      ]);
      if (!teacher) throw new ApiError(404, 'Teacher not found.');

      const yearId = req.query.academic_year_id ? String(req.query.academic_year_id) : null;
      const pubIds = (pubTts || []).filter((t) => !yearId || t.academic_year_id === yearId).map((t) => t.id);
      const { data: teacherLessons } = pubIds.length
        ? await supabase.from('timetable_lessons').select(LESSON_SELECT).eq('school_id', schoolId).eq('teacher_id', targetTeacherId).in('timetable_id', pubIds)
        : { data: [] };

      const sorted = sortLessons(teacherLessons);
      const workload = calculateTeacherWorkload(sorted);
      title = `Teacher Timetable — ${teacher.full_name}`;
      metaPairs = [
        { label: 'Teacher', value: teacher.full_name },
        { label: 'Weekly Lessons', value: String(workload.totalLessons) },
        { label: 'Teaching Hours', value: `${workload.totalHours}h` },
        { label: 'Classes', value: String(workload.classesCount) },
        { label: 'Teaching Days', value: String(workload.daysCount) },
      ];
      headers = ['Day', 'Period', 'Time', 'Subject', 'Class / Section', 'Classroom', 'Notes'];
      rows = sorted.map((l) => ({
        _kind: 'lesson',
        cells: [
          l.day_of_week,
          `Period ${l.period_number}`,
          `${parseTimeHHMM(l.start_time)}–${parseTimeHHMM(l.end_time)}`,
          l.subjects?.name || '—',
          [l.classes?.name, l.sections?.name].filter(Boolean).join(' / ') || '—',
          l.classrooms?.name || '—',
          l.notes || '',
        ],
      }));
    } else {
      const timetableId = String(req.query.timetable_id || '');
      if (!timetableId) throw new ApiError(400, 'Select a timetable to export.');
      const tt = await loadTimetableRow(supabase, schoolId, timetableId);
      if (portalOnly) {
        const cids = await portalClassIds(req.auth);
        if (tt.status !== 'published' || !cids.includes(tt.class_id)) {
          throw new ApiError(403, 'You may only export your own published class timetable.');
        }
      }

      const [{ data: lessonRows }, { data: breakRows }, { data: dayRows }, { data: schoolPeriods }, { data: periodAudit }] = await Promise.all([
        supabase.from('timetable_lessons').select(LESSON_SELECT).eq('timetable_id', tt.id),
        supabase.from('timetable_breaks').select('*').eq('timetable_id', tt.id).order('start_time'),
        supabase.from('timetable_days').select('*').eq('timetable_id', tt.id).order('sort_order'),
        supabase.from('timetable_periods').select('id, name, start_time, end_time, sort_order').eq('school_id', schoolId).order('sort_order').limit(100),
        supabase.from('timetable_audit_logs').select('action, details, created_at').eq('timetable_id', tt.id).eq('action', 'periods_configured').order('created_at', { ascending: false }).limit(1),
      ]);

      const enabledDays = dayMapFromRows(dayRows, tt.school_days);
      const lessons = sortLessons(lessonRows);
      const breaks = breakRows || [];
      const classLabel = [tt.classes?.name, tt.sections?.name].filter(Boolean).join(' ');

      metaPairs = [
        { label: 'Timetable', value: tt.name },
        { label: 'Class', value: classLabel },
        { label: 'Academic Year', value: tt.academic_years?.name || '' },
        { label: 'Status', value: `${tt.status.toUpperCase()} (v${tt.version})` },
        { label: 'Effective', value: `${tt.effective_start_date} to ${tt.effective_end_date}` },
      ];

      if (scope === 'daily') {
        const targetDay = normalizeDay(req.query.day) || enabledDays[0] || 'Saturday';
        title = `Daily Timetable — ${classLabel} (${targetDay})`;
        const combined = [
          ...lessons.filter((l) => l.day_of_week === targetDay).map((l) => ({
            kind: 'lesson',
            start: parseTimeHHMM(l.start_time),
            end: parseTimeHHMM(l.end_time),
            slot: `Period ${l.period_number}`,
            subject: l.subjects?.name || '—',
            teacher: l.school_users?.full_name || '—',
            room: l.classrooms?.name || '—',
            notes: l.notes || '',
          })),
          ...breaks.filter((b) => (b.applicable_days || []).includes(targetDay)).map((b) => ({
            kind: 'break',
            start: parseTimeHHMM(b.start_time),
            end: parseTimeHHMM(b.end_time),
            slot: `${b.break_name} (${b.break_type})`,
            subject: 'BREAK',
            teacher: '—',
            room: '—',
            notes: b.description || '',
          })),
        ].sort((a, b) => (a.start || '').localeCompare(b.start || ''));

        headers = ['Day', 'Slot', 'Start Time', 'End Time', 'Subject / Break', 'Teacher', 'Classroom', 'Notes'];
        rows = combined.map((c) => ({
          _kind: c.kind,
          cells: [targetDay, c.slot, c.start, c.end, c.subject, c.teacher, c.room, c.notes],
        }));
      } else {
        // Weekly / Class matrix (or flat CSV list when format === 'csv')
        title = `Weekly Timetable — ${classLabel}`;
        if (format === 'csv') {
          headers = TIMETABLE_TEMPLATE_HEADERS;
          const allItems = [
            ...lessons.map((l) => ({
              _kind: 'lesson',
              _sort: `${TIMETABLE_DAYS.indexOf(l.day_of_week)}-${parseTimeHHMM(l.start_time)}`,
              cells: [
                tt.academic_years?.name || '',
                tt.classes?.name || '',
                tt.sections?.name || '',
                l.day_of_week,
                String(l.period_number),
                l.subjects?.name || '',
                l.school_users?.full_name || '',
                l.classrooms?.name || '',
                parseTimeHHMM(l.start_time),
                parseTimeHHMM(l.end_time),
                'Lesson',
                '',
                l.notes || '',
              ],
            })),
            ...breaks.flatMap((b) => (b.applicable_days || []).filter((d) => enabledDays.includes(d)).map((d) => ({
              _kind: 'break',
              _sort: `${TIMETABLE_DAYS.indexOf(d)}-${parseTimeHHMM(b.start_time)}`,
              cells: [
                tt.academic_years?.name || '',
                tt.classes?.name || '',
                tt.sections?.name || '',
                d,
                '',
                '',
                '',
                '',
                parseTimeHHMM(b.start_time),
                parseTimeHHMM(b.end_time),
                'Break',
                b.break_name,
                b.description || '',
              ],
            }))),
          ].sort((a, b) => a._sort.localeCompare(b._sort));
          rows = allItems;
        } else {
          // Build matrix columns from ALL configured period slots (+ any extra preserved lesson periods) and breaks
          const periodSlots = effectivePeriodSlotsForTimetable(tt, lessons, schoolPeriods, periodAudit || []);
          const colMap = new Map();
          for (const slot of periodSlots) {
            colMap.set(`period-${slot.period_number}`, {
              key: `period-${slot.period_number}`,
              kind: 'lesson',
              period_number: slot.period_number,
              start: slot.start_time,
              end: slot.end_time,
              label: `${slot.name}\n${slot.start_time}–${slot.end_time}`,
            });
          }
          for (const l of lessons) {
            const pKey = `period-${l.period_number}`;
            if (!colMap.has(pKey)) {
              const st = parseTimeHHMM(l.start_time);
              const et = parseTimeHHMM(l.end_time);
              colMap.set(pKey, {
                key: pKey,
                kind: 'lesson',
                period_number: Number(l.period_number),
                start: st,
                end: et,
                label: `Period ${l.period_number}\n${st}–${et}`,
              });
            }
          }
          for (const b of breaks) {
            const st = parseTimeHHMM(b.start_time);
            const et = parseTimeHHMM(b.end_time);
            const key = `break:${b.break_name}:${st}:${et}`;
            if (!colMap.has(key)) {
              colMap.set(key, { key, kind: 'break', start: st, end: et, breakObj: b, label: `${b.break_name}\n${st}–${et}` });
            }
          }
          const columns = [...colMap.values()].sort((a, b) => (a.start || '').localeCompare(b.start || '') || (a.period_number || 0) - (b.period_number || 0));
          headers = ['Day', ...columns.map((c) => c.label)];
          rows = enabledDays.map((dayName) => ({
            _kind: 'lesson',
            cells: [
              dayName,
              ...columns.map((col) => {
                if (col.kind === 'break') {
                  return (col.breakObj.applicable_days || []).includes(dayName) ? col.breakObj.break_name : '—';
                }
                const match = lessons.find((l) => (
                  l.day_of_week === dayName
                  && Number(l.period_number) === Number(col.period_number)
                ));
                if (!match) return 'Free';
                return [
                  match.subjects?.name || '',
                  match.school_users?.full_name ? `(${match.school_users.full_name})` : '',
                  match.classrooms?.name || '',
                ].filter(Boolean).join('\n');
              }),
            ],
          }));
        }
      }
    }

    const safeSlug = title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    if (format === 'csv') {
      const csv = buildTimetableCsvExport(headers, rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.csv"`);
      return res.send(csv);
    }
    if (format === 'xlsx') {
      const buf = await buildTimetableXlsxExport({ schoolName, title, metaPairs, headers, rows });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.xlsx"`);
      return res.send(Buffer.from(buf));
    }
    if (format === 'docx') {
      const buf = await buildTimetableDocxExport({ schoolName, title, metaPairs, headers, rows });
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.docx"`);
      return res.send(buf);
    }

    const pdfBuf = await buildTimetablePdfExport({ schoolName, title, metaPairs, headers, rows });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeSlug}.pdf"`);
    return res.send(pdfBuf);
  } catch (e) { next(e); }
});

// ── 8. Teacher Weekly Timetable & Dynamic Workload ──────────────────────────
timetablesRouter.get('/teachers/:teacherId/schedule', requirePermission('timetable.view'), async (req, res, next) => {
  try {
    const requestedTeacherId = req.params.teacherId;

    if (isPortalOnly(req.auth)) {
      throw new ApiError(403, 'Students and parents cannot browse staff teacher schedules.');
    }
    if (!mayViewAllTimetables(req.auth) && requestedTeacherId !== req.auth.userId) {
      throw new ApiError(403, 'Teachers may only view their own timetable.');
    }

    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: teacher } = await supabase.from('school_users').select('id, full_name, email, avatar_url')
      .eq('id', requestedTeacherId).eq('school_id', schoolId).maybeSingle();
    if (!teacher) throw new ApiError(404, 'Teacher not found in this school.');

    const includeDraft = req.query.include_draft === 'true' && mayManageTimetables(req.auth);
    const statuses = includeDraft ? ['published', 'draft'] : ['published'];
    const yearFilter = req.query.academic_year_id ? String(req.query.academic_year_id) : null;
    const hasPeriodConfig = await timetablePeriodConfigColumns();
    const ttSelect = `id, status, academic_year_id, school_days, academic_years(id, name, is_current, start_date, end_date)${hasPeriodConfig ? ', periods_per_day, period_slots' : ''}`;

    // Query all in-status timetables and filter academic year cleanly after discovering teacher scope
    // so an omitted academic_year_id automatically targets the active year where this teacher has lessons
    // rather than mixing two different years on one weekly grid.
    const publishedScopeQuery = supabase.from('timetables').select('id, academic_year_id, status')
      .eq('school_id', schoolId).eq('status', 'published');

    const [
      { data: allStatusTts, error: tte },
      { data: settings },
      { data: schoolPeriods },
      { data: publishedScope },
      { data: allYears },
    ] = await Promise.all([
      supabase.from('timetables').select(ttSelect).eq('school_id', schoolId).in('status', statuses),
      supabase.from('school_settings').select('school_working_days, academic_year_id, timezone').eq('school_id', schoolId).maybeSingle(),
      supabase.from('timetable_periods').select('id, name, start_time, end_time, sort_order').eq('school_id', schoolId).order('sort_order').limit(200),
      publishedScopeQuery,
      supabase.from('academic_years').select('id, name, is_current, start_date, end_date').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(100),
    ]);
    if (tte) throw new ApiError(500, tte.message);

    // Unfiltered published scope for this teacher -> authorized academic years.
    const pubScopeIds = (publishedScope || []).map((t) => t.id);
    const { data: teacherYearRows } = pubScopeIds.length
      ? await supabase.from('timetable_lessons').select('timetable_id, academic_year_id')
        .eq('school_id', schoolId).eq('teacher_id', requestedTeacherId).in('timetable_id', pubScopeIds)
      : { data: [] };

    const yearById = new Map((allYears || []).map((y) => [y.id, y]));
    const pubYearByTtId = new Map((publishedScope || []).map((t) => [t.id, t.academic_year_id]));
    const teacherYearIds = new Set(
      (teacherYearRows || []).map((r) => r.academic_year_id || pubYearByTtId.get(r.timetable_id)).filter(Boolean),
    );
    const allowAllYears = mayViewAllTimetables(req.auth);
    const academicYears = (allYears || []).filter((y) => allowAllYears || teacherYearIds.has(y.id));
    const currentAcademicYear = (allYears || []).find((y) => y.is_current)
      || (settings?.academic_year_id ? yearById.get(settings.academic_year_id) : null)
      || null;

    // Resolve effective academic year filter: explicit query param > active year (if teacher has lessons or no history) > latest teacher year.
    const preferredYearId = yearFilter
      || (currentAcademicYear && (teacherYearIds.has(currentAcademicYear.id) || teacherYearIds.size === 0)
        ? currentAcademicYear.id
        : (academicYears[0]?.id || currentAcademicYear?.id || null));

    const tts = (allStatusTts || []).filter((t) => !preferredYearId || t.academic_year_id === preferredYearId);
    const ttIds = tts.map((t) => t.id);
    const { data: lessonRows, error: le } = ttIds.length
      ? await supabase.from('timetable_lessons').select(LESSON_SELECT)
        .eq('school_id', schoolId).eq('teacher_id', requestedTeacherId).in('timetable_id', ttIds)
      : { data: [], error: null };
    if (le) throw new ApiError(500, le.message);

    const ttStatusById = new Map(tts.map((t) => [t.id, t.status]));
    const lessons = sortLessons(lessonRows).map((l) => {
      const ttStatus = ttStatusById.get(l.timetable_id) || 'published';
      return { ...l, timetable_status: ttStatus, status: ttStatus };
    });
    const workload = calculateTeacherWorkload(lessons);

    // Breaks + configured school-day rows across the in-scope published timetables.
    const [{ data: breakRows }, { data: dayRows }] = await Promise.all([
      ttIds.length
        ? supabase.from('timetable_breaks').select('*').in('timetable_id', ttIds).order('start_time')
        : Promise.resolve({ data: [] }),
      ttIds.length
        ? supabase.from('timetable_days').select('*').in('timetable_id', ttIds).order('sort_order')
        : Promise.resolve({ data: [] }),
    ]);

    // Effective configured days: school working days + explicitly enabled days + days with lessons.
    const schoolDays = normalizeSchoolDays(settings?.school_working_days);
    const explicitlyEnabled = TIMETABLE_DAYS.filter((d) => (dayRows || []).some((r) => r.day_of_week === d && r.is_school_day));
    const explicitlyDisabled = new Set((dayRows || []).filter((r) => r.is_school_day === false).map((r) => r.day_of_week));
    const lessonDays = TIMETABLE_DAYS.filter((d) => lessons.some((l) => l.day_of_week === d));
    const daySet = new Set([...schoolDays, ...explicitlyEnabled, ...lessonDays]);
    for (const d of explicitlyDisabled) daySet.delete(d);
    const workingDays = TIMETABLE_DAYS.filter((d) => daySet.has(d));

    const academicYear = (tts?.[0]?.academic_years)
      || (preferredYearId ? yearById.get(preferredYearId) : null)
      || currentAcademicYear
      || academicYears[0]
      || null;

    // Effective period columns: school-level periods + per-timetable slots + lesson-derived slots.
    const periodSlots = buildTeacherPeriodSlots(schoolPeriods || [], tts || [], lessons);

    res.json({
      data: {
        teacher,
        academic_year: academicYear,
        currentAcademicYear,
        academicYears,
        workingDays,
        schoolDays,
        periods: sortPeriodsSafe(schoolPeriods || []),
        periodSlots,
        periodsPerDay: periodSlots.length,
        breaks: breakRows || [],
        timezone: settings?.timezone || 'Africa/Mogadishu',
        workload,
        lessons,
      },
    });
  } catch (e) { next(e); }
});

// ── 9. Class Management integration resolver ────────────────────────────────
timetablesRouter.get('/classes/:classId/resolve', requirePermission('timetable.view'), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const classId = req.params.classId;
    const sectionId = req.query.section_id ? String(req.query.section_id) : null;
    const yearId = req.query.academic_year_id ? String(req.query.academic_year_id) : null;

    const ttSelect = await getTimetableSelect();
    let q = supabase.from('timetables').select(ttSelect)
      .eq('school_id', schoolId).eq('class_id', classId).in('status', ['published', 'draft'])
      .order('updated_at', { ascending: false });
    if (yearId) q = q.eq('academic_year_id', yearId);
    if (sectionId) q = q.eq('section_id', sectionId);
    if (!mayViewAllTimetables(req.auth)) q = q.eq('status', 'published');

    const { data, error } = await q.limit(20);
    if (error) throw new ApiError(500, error.message);

    const rows = data || [];
    const pick = rows.find((t) => t.status === 'published') || rows[0] || null;
    res.json({ data: { timetable: pick, matches: rows } });
  } catch (e) { next(e); }
});

// ── 10. Full Timetable Detail (metadata, days, lessons, breaks, conflicts, versions, audit) ─
timetablesRouter.get('/:id', requirePermission('timetable.view'), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);

    if (isPortalOnly(req.auth)) {
      const cids = await portalClassIds(req.auth);
      if (tt.status !== 'published' || !cids.includes(tt.class_id)) {
        throw new ApiError(403, 'You may only view your own published class timetable.');
      }
    } else if (!mayViewAllTimetables(req.auth) && tt.status !== 'published') {
      throw new ApiError(403, 'Unpublished timetables are not visible.');
    }

    const [
      { data: dayRows },
      { data: lessonRows, error: le },
      { data: breakRows, error: be },
      { data: schoolPeriods },
      { data: versions },
      { data: auditLogs },
      { data: activeTts },
      { data: activeLessons },
    ] = await Promise.all([
      supabase.from('timetable_days').select('*').eq('timetable_id', tt.id).order('sort_order'),
      supabase.from('timetable_lessons').select(LESSON_SELECT).eq('timetable_id', tt.id),
      supabase.from('timetable_breaks').select('*').eq('timetable_id', tt.id).order('start_time'),
      supabase.from('timetable_periods').select('id, name, start_time, end_time, sort_order').eq('school_id', schoolId).order('sort_order').limit(100),
      supabase.from('timetable_versions').select('id, version_number, status, change_note, created_at, snapshot').eq('timetable_id', tt.id).order('version_number', { ascending: false }).limit(20),
      supabase.from('timetable_audit_logs').select('*').eq('timetable_id', tt.id).order('created_at', { ascending: false }).limit(40),
      supabase.from('timetables').select('id, status, parent_version_id, academic_year_id').eq('school_id', schoolId).eq('academic_year_id', tt.academic_year_id).in('status', ['published', 'draft']),
      supabase.from('timetable_lessons').select(LESSON_SELECT).eq('school_id', schoolId).eq('academic_year_id', tt.academic_year_id).limit(5000),
    ]);
    const err = le || be;
    if (err) throw new ApiError(500, err.message);

    const enabledDays = dayMapFromRows(dayRows, tt.school_days);
    const lessons = sortLessons(lessonRows);
    const breaks = breakRows || [];
    const periodSlots = effectivePeriodSlotsForTimetable(tt, lessons, schoolPeriods, auditLogs || []);
    const ttMap = new Map((activeTts || []).map((x) => [x.id, x]));
    const conflicts = detectTimetableConflicts({
      timetable: tt,
      lessons,
      breaks,
      schoolActiveLessons: activeLessons || [],
      timetablesById: ttMap,
      enabledDays,
    });

    res.json({
      data: {
        timetable: tt,
        enabledDays,
        periodsPerDay: Number(tt.periods_per_day) || periodSlots.length,
        periodSlots,
        days: dayRows || [],
        lessons,
        breaks,
        conflicts,
        versions: versions || [],
        auditLogs: mayManageTimetables(req.auth) ? (auditLogs || []) : [],
      },
    });
  } catch (e) { next(e); }
});

// ── 11. Update Draft Timetable metadata ─────────────────────────────────────
timetablesRouter.patch('/:id', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status !== 'draft') {
      throw new ApiError(409, 'Published or Archived timetables are locked. Create a New Version (Draft) to edit.');
    }

    const body = z.object({
      name: z.string().trim().min(2).max(120).optional(),
      effective_start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      effective_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).parse(req.body || {});

    const startDate = body.effective_start_date || tt.effective_start_date;
    const endDate = body.effective_end_date || tt.effective_end_date;
    if (endDate < startDate) throw new ApiError(400, 'Effective end date must be on or after start date.');

    const ttSelect = await getTimetableSelect();
    const { data: updated, error } = await supabase.from('timetables')
      .update({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.effective_start_date !== undefined ? { effective_start_date: body.effective_start_date } : {}),
        ...(body.effective_end_date !== undefined ? { effective_end_date: body.effective_end_date } : {}),
      })
      .eq('id', tt.id).eq('school_id', schoolId).select(ttSelect).single();
    if (error) throw new ApiError(500, error.message);

    await logTimetableAudit(supabase, {
      schoolId, timetableId: tt.id, actorId: req.auth.userId,
      action: 'updated', summary: `Updated metadata for "${updated.name}"`,
    });
    res.json({ data: updated });
  } catch (e) { next(e); }
});

// ── 12. Configure Weekly School Days (Saturday–Wednesday default + enable/disable) ─
timetablesRouter.post('/:id/days', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const body = z.object({
      school_days: z.array(z.string()).min(1).max(7),
      apply_school_wide: z.boolean().optional().default(false),
    }).parse(req.body || {});

    const enabled = normalizeSchoolDays(body.school_days);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status !== 'draft') {
      throw new ApiError(409, 'Only Draft timetables can modify school days directly. Create a new version first.');
    }

    const { data: existingLessons } = await supabase.from('timetable_lessons')
      .select('day_of_week').eq('timetable_id', tt.id);
    const disabledWithLessons = [...new Set((existingLessons || []).map((l) => l.day_of_week).filter((d) => !enabled.includes(d)))];
    if (disabledWithLessons.length) {
      throw new ApiError(409,
        `Remove scheduled lessons on ${disabledWithLessons.join(', ')} before disabling ${disabledWithLessons.length === 1 ? 'that day' : 'those days'}.`);
    }

    await supabase.from('timetables').update({ school_days: enabled }).eq('id', tt.id);
    await supabase.from('timetable_days').upsert(
      TIMETABLE_DAYS.map((day, idx) => ({
        school_id: schoolId,
        timetable_id: tt.id,
        day_of_week: day,
        is_school_day: enabled.includes(day),
        sort_order: idx + 1,
      })),
      { onConflict: 'timetable_id,day_of_week' },
    );

    if (body.apply_school_wide) {
      await supabase.from('school_settings')
        .upsert({ school_id: schoolId, school_working_days: toShortWorkingDays(enabled) }, { onConflict: 'school_id' });
    }

    await logTimetableAudit(supabase, {
      schoolId, timetableId: tt.id, actorId: req.auth.userId,
      action: 'days_updated', summary: `School days set to ${enabled.join(', ')}`,
    });
    res.json({ data: { school_days: enabled } });
  } catch (e) { next(e); }
});

// ── 12b. Configure Periods Per Day & Ordered Period Definitions (never deletes lessons) ─
timetablesRouter.post('/:id/periods', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const body = z.object({
      periods_per_day: z.coerce.number().int().min(1).max(30).optional(),
      period_slots: z.array(z.object({
        period_number: z.coerce.number().int().min(1).max(30),
        name: z.string().trim().min(1).max(60),
        start_time: z.string(),
        end_time: z.string(),
      })).min(1).max(30),
      save_as_school_default: z.boolean().optional().default(false),
    }).parse(req.body || {});

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status !== 'draft') {
      throw new ApiError(409, 'Only Draft timetables can modify period settings directly. Create a new draft version first.');
    }

    const [{ data: lessons }, { data: breaks }] = await Promise.all([
      supabase.from('timetable_lessons').select(LESSON_SELECT).eq('timetable_id', tt.id),
      supabase.from('timetable_breaks').select('*').eq('timetable_id', tt.id),
    ]);

    const result = normalizeAndValidatePeriodSlots({
      slots: body.period_slots,
      periodsPerDay: body.periods_per_day || body.period_slots.length,
      lessons: lessons || [],
      breaks: breaks || [],
    });
    if (!result.valid) {
      throw new ApiError(400, result.errors[0].message, result.errors);
    }

    const hasPeriodCols = await timetablePeriodConfigColumns();
    if (hasPeriodCols) {
      const { error: upErr } = await supabase.from('timetables').update({
        periods_per_day: result.periodsPerDay,
        period_slots: result.slots,
      }).eq('id', tt.id).eq('school_id', schoolId);
      if (upErr) throw new ApiError(500, upErr.message);
    }

    if (body.save_as_school_default) {
      for (const s of result.slots) {
        await supabase.from('timetable_periods').upsert({
          school_id: schoolId,
          name: s.name,
          start_time: s.start_time,
          end_time: s.end_time,
          sort_order: s.period_number,
        }, { onConflict: 'school_id,name' });
      }
    }

    await logTimetableAudit(supabase, {
      schoolId,
      timetableId: tt.id,
      actorId: req.auth.userId,
      action: 'periods_configured',
      summary: `Configured ${result.periodsPerDay} period(s) per day`,
      details: { periods_per_day: result.periodsPerDay, period_slots: result.slots },
    });
    await audit(req, {
      module: 'timetable',
      action: 'periods_configured',
      recordId: tt.id,
      summary: `Configured ${result.periodsPerDay} period(s) per day on "${tt.name}"`,
    });

    res.json({
      data: {
        periods_per_day: result.periodsPerDay,
        period_slots: result.slots,
        warnings: result.warnings,
      },
    });
  } catch (e) { next(e); }
});

// ── 13. Lesson Create / Update / Delete (with strict eligibility + DB RPC conflict validation) ─
const lessonBodySchema = z.object({
  day_of_week: z.string(),
  period_number: z.coerce.number().int().min(1).max(30),
  subject_id: z.string().uuid(),
  teacher_id: z.string().uuid(),
  classroom_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  start_time: z.string(),
  end_time: z.string(),
  notes: z.string().max(500).nullable().optional(),
});

async function handleUpsertLesson(req, res, next, lessonId = null) {
  try {
    await requireSchemaReady();
    const body = lessonBodySchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status !== 'draft') {
      throw new ApiError(409, 'Published or Archived timetables cannot be modified directly. Create a New Version first.');
    }

    await assertSchoolRefs(schoolId, {
      subject_id: body.subject_id,
      teacher_id: body.teacher_id,
      ...(body.classroom_id ? { classroom_id: body.classroom_id } : {}),
    }, { subject_id: 'subjects', teacher_id: 'school_users', classroom_id: 'classrooms' });

    const [
      catalog,
      { data: dayRows },
      { data: ttLessons },
      { data: ttBreaks },
      { data: activeTts },
      { data: activeLessons },
    ] = await Promise.all([
      loadSchoolCatalog(supabase, schoolId),
      supabase.from('timetable_days').select('*').eq('timetable_id', tt.id),
      supabase.from('timetable_lessons').select(LESSON_SELECT).eq('timetable_id', tt.id),
      supabase.from('timetable_breaks').select('*').eq('timetable_id', tt.id),
      supabase.from('timetables').select('id, status, parent_version_id, academic_year_id').eq('school_id', schoolId).eq('academic_year_id', tt.academic_year_id).in('status', ['published', 'draft']),
      supabase.from('timetable_lessons').select(LESSON_SELECT).eq('school_id', schoolId).eq('academic_year_id', tt.academic_year_id).limit(5000),
    ]);

    const enabledDays = dayMapFromRows(dayRows, tt.school_days);
    const check = validateCandidateLesson({
      candidate: body,
      timetable: tt,
      sameTimetableLessons: ttLessons || [],
      sameTimetableBreaks: ttBreaks || [],
      schoolActiveLessons: activeLessons || [],
      timetablesById: new Map((activeTts || []).map((x) => [x.id, x])),
      enabledDays,
      classSubjects: catalog.classSubjects,
      teachers: catalog.teachers,
      teacherAssignments: catalog.teacherAssignments,
      ignoreLessonId: lessonId,
    });

    if (!check.valid) {
      const hasConflict = check.errors.some((e) => ['teacher', 'classroom', 'class', 'break'].includes(e.type));
      throw new ApiError(hasConflict ? 409 : 400, check.errors[0].message, check.errors);
    }

    const { data: rpcRes, error: rpcErr } = await supabase.rpc('timetable_upsert_lesson', {
      p_school_id: schoolId,
      p_timetable_id: tt.id,
      p_lesson_id: lessonId,
      p_day_of_week: check.day,
      p_period_number: body.period_number,
      p_subject_id: body.subject_id,
      p_teacher_id: body.teacher_id,
      p_classroom_id: body.classroom_id || null,
      p_start_time: check.start,
      p_end_time: check.end,
      p_notes: body.notes || null,
      p_actor_id: req.auth.userId || null,
    });
    if (rpcErr) throw new ApiError(500, rpcErr.message);
    if (!rpcRes?.ok) throw new ApiError(409, rpcRes?.error || 'Could not save lesson.');

    const { data: saved } = await supabase.from('timetable_lessons').select(LESSON_SELECT)
      .eq('id', rpcRes.lesson_id).single();
    res.status(lessonId ? 200 : 201).json({ data: saved });
  } catch (e) { next(e); }
}

timetablesRouter.post('/:id/lessons', requirePermission(...WRITE_PERMS), (req, res, next) => handleUpsertLesson(req, res, next, null));
timetablesRouter.patch('/:id/lessons/:lessonId', requirePermission(...WRITE_PERMS), (req, res, next) => handleUpsertLesson(req, res, next, req.params.lessonId));

timetablesRouter.delete('/:id/lessons/:lessonId', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status !== 'draft') {
      throw new ApiError(409, 'Only Draft timetables can remove lessons directly. Create a new version first.');
    }

    const { data: deleted, error } = await supabase.from('timetable_lessons')
      .delete().eq('id', req.params.lessonId).eq('timetable_id', tt.id).eq('school_id', schoolId)
      .select('id, day_of_week, period_number').maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!deleted) throw new ApiError(404, 'Lesson not found in this timetable.');

    await logTimetableAudit(supabase, {
      schoolId, timetableId: tt.id, actorId: req.auth.userId,
      action: 'lesson_removed', summary: `Removed lesson on ${deleted.day_of_week} Period ${deleted.period_number}`,
    });
    res.json({ data: { deleted: true } });
  } catch (e) { next(e); }
});

// ── 14. Break Time Management (Short, Lunch, Prayer, Custom) ────────────────
const breakBodySchema = z.object({
  break_type: z.enum(BREAK_TYPES).default('short'),
  break_name: z.string().trim().min(1).max(80),
  start_time: z.string(),
  end_time: z.string(),
  applicable_days: z.array(z.string()).min(1).max(7),
  description: z.string().max(400).nullable().optional(),
});

async function handleUpsertBreak(req, res, next, breakId = null) {
  try {
    await requireSchemaReady();
    const body = breakBodySchema.parse(req.body || {});
    const start = parseTimeHHMM(body.start_time);
    const end = parseTimeHHMM(body.end_time);
    if (!start || !end || minutesFromHHMM(end) <= minutesFromHHMM(start)) {
      throw new ApiError(400, 'End time must be later than start time (HH:MM).');
    }
    const days = normalizeSchoolDays(body.applicable_days);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status !== 'draft') {
      throw new ApiError(409, 'Only Draft timetables can change break periods directly. Create a new version first.');
    }

    const { data: lessons } = await supabase.from('timetable_lessons').select(LESSON_SELECT).eq('timetable_id', tt.id);
    for (const lesson of lessons || []) {
      if (!days.includes(lesson.day_of_week)) continue;
      if (timesOverlap(start, end, lesson.start_time, lesson.end_time)) {
        throw new ApiError(409,
          `Break "${body.break_name}" overlaps Period ${lesson.period_number} (${lesson.subjects?.name || 'Lesson'}, ${parseTimeHHMM(lesson.start_time)}–${parseTimeHHMM(lesson.end_time)}) on ${lesson.day_of_week}.`);
      }
    }

    const payload = {
      break_type: body.break_type,
      break_name: body.break_name,
      start_time: start,
      end_time: end,
      applicable_days: days,
      description: body.description || null,
    };

    let saved;
    if (breakId) {
      const { data, error } = await supabase.from('timetable_breaks').update(payload)
        .eq('id', breakId).eq('timetable_id', tt.id).eq('school_id', schoolId).select().maybeSingle();
      if (error) throw new ApiError(500, error.message);
      if (!data) throw new ApiError(404, 'Break not found.');
      saved = data;
    } else {
      const { data, error } = await supabase.from('timetable_breaks').insert({
        school_id: schoolId, timetable_id: tt.id, ...payload,
      }).select().single();
      if (error) throw new ApiError(500, error.message);
      saved = data;
    }

    await logTimetableAudit(supabase, {
      schoolId, timetableId: tt.id, actorId: req.auth.userId,
      action: breakId ? 'break_updated' : 'break_added',
      summary: `${body.break_name} (${start}–${end}) on ${days.join(', ')}`,
    });
    res.status(breakId ? 200 : 201).json({ data: saved });
  } catch (e) { next(e); }
}

timetablesRouter.post('/:id/breaks', requirePermission(...WRITE_PERMS), (req, res, next) => handleUpsertBreak(req, res, next, null));
timetablesRouter.patch('/:id/breaks/:breakId', requirePermission(...WRITE_PERMS), (req, res, next) => handleUpsertBreak(req, res, next, req.params.breakId));

timetablesRouter.delete('/:id/breaks/:breakId', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status !== 'draft') {
      throw new ApiError(409, 'Only Draft timetables can delete break periods.');
    }
    const { data, error } = await supabase.from('timetable_breaks')
      .delete().eq('id', req.params.breakId).eq('timetable_id', tt.id).eq('school_id', schoolId)
      .select('id, break_name').maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!data) throw new ApiError(404, 'Break not found.');

    await logTimetableAudit(supabase, {
      schoolId, timetableId: tt.id, actorId: req.auth.userId,
      action: 'break_removed', summary: `Removed break "${data.break_name}"`,
    });
    res.json({ data: { deleted: true } });
  } catch (e) { next(e); }
});

// ── 15. Lifecycle: Publish, New Draft Version, Archive ──────────────────────
timetablesRouter.post('/:id/publish', requirePermission('timetable.publish', 'timetable.manage', 'school.edit'), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);

    const [catalog, { data: dayRows }, { data: lessons }, { data: breaks }, { data: activeTts }, { data: activeLessons }] = await Promise.all([
      loadSchoolCatalog(supabase, schoolId),
      supabase.from('timetable_days').select('*').eq('timetable_id', tt.id),
      supabase.from('timetable_lessons').select(LESSON_SELECT).eq('timetable_id', tt.id),
      supabase.from('timetable_breaks').select('*').eq('timetable_id', tt.id),
      supabase.from('timetables').select('id, status, parent_version_id, academic_year_id').eq('school_id', schoolId).eq('academic_year_id', tt.academic_year_id).eq('status', 'published'),
      supabase.from('timetable_lessons').select(LESSON_SELECT).eq('school_id', schoolId).eq('academic_year_id', tt.academic_year_id).limit(5000),
    ]);

    const enabledDays = dayMapFromRows(dayRows, tt.school_days);
    if (!lessons?.length) {
      throw new ApiError(400, 'Add at least one lesson before publishing this timetable.');
    }
    for (const lesson of lessons) {
      if (!isSubjectAssignedToClass(catalog.classSubjects, tt.class_id, lesson.subject_id, tt.section_id || null, tt.academic_year_id || null)) {
        throw new ApiError(400, `Cannot publish: subject "${lesson.subjects?.name || lesson.subject_id}" is not assigned to ${tt.classes?.name || 'this class'}.`);
      }
      const elig = eligibleTeachersForSlot({
        teachers: catalog.teachers,
        teacherAssignments: catalog.teacherAssignments,
        classId: tt.class_id,
        subjectId: lesson.subject_id,
      });
      if (elig.restricted && !elig.teachers.some((t) => t.id === lesson.teacher_id)) {
        throw new ApiError(400, `Cannot publish: teacher ${lesson.school_users?.full_name || ''} is not qualified/assigned for ${lesson.subjects?.name || 'subject'}.`);
      }
    }

    const conflicts = detectTimetableConflicts({
      timetable: tt,
      lessons: lessons || [],
      breaks: breaks || [],
      schoolActiveLessons: activeLessons || [],
      timetablesById: new Map((activeTts || []).map((x) => [x.id, x])),
      enabledDays,
    });
    if (conflicts.length) {
      throw new ApiError(409, conflicts[0].message, conflicts);
    }

    const { data: rpcRes, error } = await supabase.rpc('timetable_publish', {
      p_school_id: schoolId,
      p_timetable_id: tt.id,
      p_actor_id: req.auth.userId || null,
      p_change_note: req.body?.change_note ? String(req.body.change_note).slice(0, 300) : null,
    });
    if (error) throw new ApiError(500, error.message);
    if (!rpcRes?.ok) throw new ApiError(409, rpcRes?.error || 'Could not publish timetable.');

    await syncPublishedEntriesForClass(supabase, schoolId, tt.class_id);
    await audit(req, {
      module: 'timetable', action: 'published', recordId: tt.id,
      summary: `Published "${tt.name}" (v${tt.version})`,
      metadata: rpcRes,
    });

    res.json({ data: rpcRes });
  } catch (e) { next(e); }
});

timetablesRouter.post('/:id/new-version', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: rpcRes, error } = await supabase.rpc('timetable_create_version', {
      p_school_id: schoolId,
      p_published_id: req.params.id,
      p_actor_id: req.auth.userId || null,
    });
    if (error) throw new ApiError(500, error.message);
    if (!rpcRes?.ok) throw new ApiError(rpcRes?.draft_id ? 409 : 400, rpcRes?.error || 'Could not create new version.', rpcRes);

    await audit(req, {
      module: 'timetable', action: 'version_created', recordId: rpcRes.id,
      summary: `Created Draft v${rpcRes.version} from timetable ${req.params.id}`,
    });
    res.status(201).json({ data: { ...rpcRes, new_timetable_id: rpcRes.id } });
  } catch (e) { next(e); }
});

timetablesRouter.post('/:id/archive', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status === 'archived') {
      res.json({ data: tt });
      return;
    }

    const ttSelect = await getTimetableSelect();
    const { data: updated, error } = await supabase.from('timetables')
      .update({ status: 'archived', archived_at: new Date().toISOString() })
      .eq('id', tt.id).eq('school_id', schoolId).select(ttSelect).single();
    if (error) throw new ApiError(500, error.message);

    await logTimetableAudit(supabase, {
      schoolId, timetableId: tt.id, actorId: req.auth.userId,
      action: 'archived', summary: `Archived "${tt.name}" (v${tt.version})`,
    });
    await syncPublishedEntriesForClass(supabase, schoolId, tt.class_id);
    await audit(req, {
      module: 'timetable', action: 'archived', recordId: tt.id,
      summary: `Archived timetable "${tt.name}"`,
    });

    res.json({ data: updated });
  } catch (e) { next(e); }
});

timetablesRouter.post('/:id/unarchive', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    await requireSchemaReady();
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const tt = await loadTimetableRow(supabase, schoolId, req.params.id);
    if (tt.status !== 'archived') {
      throw new ApiError(400, `Only Archived timetables can be unarchived (current status: ${tt.status}).`);
    }

    let dupDraftQ = supabase.from('timetables').select('id, name, version')
      .eq('school_id', schoolId)
      .eq('academic_year_id', tt.academic_year_id)
      .eq('class_id', tt.class_id)
      .eq('status', 'draft')
      .neq('id', tt.id);
    dupDraftQ = tt.section_id ? dupDraftQ.eq('section_id', tt.section_id) : dupDraftQ.is('section_id', null);
    const { data: existingDraft } = await dupDraftQ.limit(1);
    if (existingDraft?.length) {
      throw new ApiError(
        409,
        `Cannot unarchive because Draft timetable "${existingDraft[0].name}" (v${existingDraft[0].version}) is already active for this class and section. Archive or publish that draft first.`,
      );
    }

    const ttSelect = await getTimetableSelect();
    const { data: updated, error } = await supabase.from('timetables')
      .update({ status: 'draft', archived_at: null })
      .eq('id', tt.id).eq('school_id', schoolId).select(ttSelect).single();
    if (error) throw new ApiError(500, error.message);

    await logTimetableAudit(supabase, {
      schoolId, timetableId: tt.id, actorId: req.auth.userId,
      action: 'unarchived', summary: `Restored "${tt.name}" (v${tt.version}) from archive to Draft`,
    });
    await audit(req, {
      module: 'timetable', action: 'unarchived', recordId: tt.id,
      summary: `Restored archived timetable "${tt.name}" to Draft`,
    });

    res.json({ data: updated });
  } catch (e) { next(e); }
});
