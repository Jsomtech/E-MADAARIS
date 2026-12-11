import { Router } from 'express';
import { z } from 'zod';
import multer from 'multer';
import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';
import { requireDb } from '../../config/supabase.js';
import { requirePermission } from '../../middleware/rbac.js';
import { ApiError } from '../../middleware/error.js';
import { audit } from '../../services/audit.js';
import { recordDeletion } from '../../services/trash.js';
import { checkEntitlement } from '../../services/entitlement.js';
import { classesExtraColumns, classesHeaderColorColumn, classesShiftColumn } from '../../services/schemaSupport.js';
import { holdsTeacherRole, listTeacherStaff } from '../../services/staffRoles.js';
import { sanitizeSearch } from '../../core/crud.js';
import { attendanceByStudent } from '../../services/studentMetrics.js';
import { attachStudentPhotos } from '../../services/studentPhotos.js';

/**
 * Class management flow: card overview, class detail with enrolled + unassigned students,
 * and the section/roster operations behind it. Tenant-scoped by school_id on every query.
 */
export const classAdminRouter = Router();

const name = (max) => z.string().trim().min(1).max(max);
const optionalCount = z.preprocess((v) => (v === '' || v === null ? null : v), z.coerce.number().int().min(0).max(100000).nullable().optional());

export function normalizeClassShift(value) {
  const clean = String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!clean) return null;
  if (clean === 'morning' || clean === 'morning shift' || clean === 'am') return 'morning';
  if (clean === 'afternoon' || clean === 'afternoon shift' || clean === 'pm') return 'afternoon';
  return null;
}

const shiftField = z.preprocess(
  (v) => normalizeClassShift(v) ?? '__invalid__',
  z.enum(['morning', 'afternoon'], {
    errorMap: () => ({ message: 'Select a shift (Morning Shift or Afternoon Shift) for this class.' }),
  }),
);

async function readFallbackClassShifts(supabase, schoolId) {
  const { data } = await supabase.from('school_settings').select('general').eq('school_id', schoolId).maybeSingle();
  return data?.general?.class_shifts && typeof data.general.class_shifts === 'object' ? data.general.class_shifts : {};
}

async function saveFallbackClassShift(supabase, schoolId, classId, shift) {
  const { data: cur } = await supabase.from('school_settings').select('id, general').eq('school_id', schoolId).maybeSingle();
  const nextGeneral = {
    ...(cur?.general || {}),
    class_shifts: {
      ...(cur?.general?.class_shifts || {}),
      [classId]: shift,
    },
  };
  if (cur?.id) {
    await supabase.from('school_settings').update({ general: nextGeneral }).eq('id', cur.id);
  } else {
    await supabase.from('school_settings').insert({ school_id: schoolId, general: nextGeneral });
  }
}

const sectionSchema = z.object({
  id: z.string().uuid().optional(),
  name: name(32),
  capacity: optionalCount,
});

const classCreateSchema = z.object({
  name: name(64),
  shift: shiftField,
  level: optionalCount,
  capacity: optionalCount,
  room: z.preprocess((v) => (v === '' ? null : v), z.string().trim().max(64).nullable().optional()),
  teacher_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  header_color: z.preprocess(
    (v) => (v === '' ? null : v),
    z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Enter a 6-digit hex color like #3b82f6').nullable().optional(),
  ),
  sections: z.array(sectionSchema).max(30).optional(),
});

const classUpdateSchema = classCreateSchema.partial();

async function loadClass(schoolId, id) {
  const { data, error } = await requireDb().from('classes').select('*')
    .eq('id', id).eq('school_id', schoolId).maybeSingle();
  if (error) throw new ApiError(500, error.message);
  if (!data) throw new ApiError(404, 'Class not found');
  return data;
}

/**
 * Homeroom teacher = someone who teaches. A principal, registrar or administrator may hold the
 * class card but is not a teaching assignment, so the picker and the write path both require the
 * teacher role; otherwise the school ends up with a class nobody teaches.
 */
async function assertTeacher(schoolId, teacherId) {
  if (!teacherId) return null;
  const { data } = await requireDb().from('school_users').select('id, full_name, avatar_url')
    .eq('id', teacherId).eq('school_id', schoolId).maybeSingle();
  if (!data) throw new ApiError(400, 'That teacher is not part of this school.');
  if (!await holdsTeacherRole(schoolId, teacherId)) {
    throw new ApiError(400, `${data.full_name} does not hold the Teacher role. Grant it in Users, or pick someone who teaches.`);
  }
  return data;
}

async function readAssignedTeacher(schoolId, teacherId) {
  if (!teacherId) return null;
  const { data } = await requireDb().from('school_users').select('id, full_name, avatar_url')
    .eq('id', teacherId).eq('school_id', schoolId).maybeSingle();
  return data || null;
}

function dropUnsupported(payload, hasExtras) {
  if (!hasExtras) {
    delete payload.room;
    delete payload.teacher_id;
  }
  return payload;
}

function sectionNames(value) {
  return (value || []).map((s) => String(s.name || '').trim()).filter(Boolean);
}

async function sectionsForClasses(schoolId, classIds) {
  if (!classIds.length) return [];
  const { data, error } = await requireDb().from('sections')
    .select('id, class_id, name, capacity').eq('school_id', schoolId).in('class_id', classIds)
    .order('name');
  if (error) throw new ApiError(500, error.message);
  return data || [];
}

/**
 * Homeroom teacher fallback for databases that have not run migration 0019:
 * teacher_assignments already records who leads a class, so the feature works without
 * the new classes.teacher_id column.
 */
async function homeroomTeachers(schoolId, classIds) {
  if (!classIds.length) return new Map();
  const { data, error } = await requireDb().from('teacher_assignments')
    .select('class_id, school_user_id, school_users(full_name, avatar_url)')
    .eq('school_id', schoolId).eq('is_homeroom', true).in('class_id', classIds);
  if (error) return new Map();
  const map = new Map();
  for (const row of data || []) {
    if (row.class_id && row.school_users?.full_name) {
      map.set(row.class_id, {
        id: row.school_user_id,
        name: row.school_users.full_name,
        avatar_url: row.school_users.avatar_url || null,
      });
    }
  }
  return map;
}

/** Keep the teacher list usable even for registrars who cannot open /school/users. */
async function teacherDirectory(schoolId) {
  try {
    return await listTeacherStaff(schoolId);
  } catch {
    return [];
  }
}

/* ── Overview: cards for every class ──────────────────────────── */
classAdminRouter.get('/overview', requirePermission('students.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const [extras, hasShift] = await Promise.all([classesExtraColumns(), classesShiftColumn()]);

    let classesQuery = supabase.from('classes').select('*').eq('school_id', schoolId).order('name');
    if (req.query.q) classesQuery = classesQuery.ilike('name', `%${sanitizeSearch(req.query.q)}%`);
    const shiftFilter = normalizeClassShift(req.query.shift);
    if (shiftFilter && hasShift) classesQuery = classesQuery.eq('shift', shiftFilter);
    const { data: classes, error } = await classesQuery;
    if (error) throw new ApiError(500, error.message);

    const classIds = (classes || []).map((c) => c.id);
    const [students, teachers, homerooms, fallbackShifts] = await Promise.all([
      supabase.from('students').select('id, class_id').eq('school_id', schoolId).eq('status', 'active'),
      teacherDirectory(schoolId),
      homeroomTeachers(schoolId, classIds),
      hasShift ? Promise.resolve({}) : readFallbackClassShifts(supabase, schoolId),
    ]);
    if (students.error) throw new ApiError(500, students.error.message);

    const teacherById = new Map(teachers.map((t) => [t.id, t]));
    const countByClass = new Map();
    let unassigned = 0;
    for (const student of students.data || []) {
      if (!student.class_id) { unassigned += 1; continue; }
      countByClass.set(student.class_id, (countByClass.get(student.class_id) || 0) + 1);
    }

    const allRows = (classes || []).map((cls) => {
      const teacher = extras && cls.teacher_id ? teacherById.get(cls.teacher_id) : null;
      const homeroom = homerooms.get(cls.id);
      const resolvedShift = normalizeClassShift(hasShift ? cls.shift : fallbackShifts?.[cls.id]) || null;
      return {
        ...cls,
        shift: resolvedShift,
        room: extras ? cls.room || null : null,
        teacher_id: teacher?.id || homeroom?.id || null,
        teacher_name: teacher?.full_name || homeroom?.name || null,
        teacher_avatar: teacher?.avatar_url || homeroom?.avatar_url || null,
        student_count: countByClass.get(cls.id) || 0,
      };
    });

    const rows = shiftFilter ? allRows.filter((c) => c.shift === shiftFilter) : allRows;

    res.json({
      data: {
        classes: rows,
        teachers,
        capabilities: { room: Boolean(extras), teacher: true, shift: true },
        stats: {
          classes: allRows.length,
          morning: allRows.filter((c) => c.shift === 'morning').length,
          afternoon: allRows.filter((c) => c.shift === 'afternoon').length,
          unassigned_shift: allRows.filter((c) => !c.shift).length,
          students: students.data?.length || 0,
          unassigned,
          seats: allRows.reduce((sum, c) => sum + (Number(c.capacity) || 0), 0),
        },
      },
    });
  } catch (e) { next(e); }
});

/* ── Create a class (shift required on first creation) ────────── */
classAdminRouter.post('/', requirePermission('students.create'), async (req, res, next) => {
  try {
    const ent = await checkEntitlement(req.auth, 'classes.subjects');
    if (!ent.ok) throw new ApiError(ent.status, ent.error);

    const body = classCreateSchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const [extras, hasColor, hasShift] = await Promise.all([
      classesExtraColumns(),
      classesHeaderColorColumn(),
      classesShiftColumn(),
    ]);
    const teacher = await assertTeacher(schoolId, body.teacher_id);

    const payload = dropUnsupported({
      school_id: schoolId,
      name: body.name,
      level: body.level ?? null,
      capacity: body.capacity ?? null,
      room: body.room ?? null,
      teacher_id: teacher?.id || null,
      ...(hasShift ? { shift: body.shift } : {}),
      ...(hasColor && body.header_color !== undefined ? { header_color: body.header_color } : {}),
    }, extras);

    const { data: cls, error } = await supabase.from('classes').insert(payload).select().single();
    if (error) {
      throw new ApiError(error.code === '23505' ? 409 : 500,
        error.code === '23505' ? `A class named "${body.name}" already exists.` : error.message);
    }

    if (!hasShift) {
      await saveFallbackClassShift(supabase, schoolId, cls.id, body.shift);
    }

    if (!extras && teacher) {
      const { error: homeroomError } = await supabase.from('teacher_assignments').insert({
        school_id: schoolId, school_user_id: teacher.id, class_id: cls.id, is_homeroom: true,
      });
      if (homeroomError) req.log?.warn({ err: homeroomError }, 'homeroom teacher was not saved');
    }

    await audit(req, {
      module: 'classes', action: 'created', recordId: cls.id,
      summary: `${cls.name} (${body.shift} shift) created`,
    });

    res.status(201).json({
      data: {
        ...cls,
        shift: body.shift,
        room: extras ? cls.room || null : null,
        header_color: hasColor ? cls.header_color || body.header_color || null : (body.header_color || null),
        teacher_id: teacher?.id || null,
        teacher_name: teacher?.full_name || null,
        student_count: 0,
      },
    });
  } catch (e) { next(e); }
});

/* ── Update a class and its shift ─────────────────────────────── */
classAdminRouter.patch('/:id', requirePermission('students.edit'), async (req, res, next) => {
  try {
    const body = classUpdateSchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const cls = await loadClass(schoolId, req.params.id);
    const [extras, hasColor, hasShift] = await Promise.all([
      classesExtraColumns(),
      classesHeaderColorColumn(),
      classesShiftColumn(),
    ]);

    const payload = {};
    if (body.name !== undefined) payload.name = body.name;
    if (body.level !== undefined) payload.level = body.level;
    if (body.capacity !== undefined) payload.capacity = body.capacity;
    if (hasShift && body.shift !== undefined) payload.shift = body.shift;
    if (extras && body.room !== undefined) payload.room = body.room;
    if (hasColor && body.header_color !== undefined) payload.header_color = body.header_color;
    let nextHomeroom;
    if (body.teacher_id !== undefined) {
      const teacher = await assertTeacher(schoolId, body.teacher_id);
      if (extras) payload.teacher_id = teacher?.id || null;
      else nextHomeroom = teacher;
    }

    if (!extras && body.teacher_id !== undefined) {
      const { error: clearError } = await supabase.from('teacher_assignments')
        .delete().eq('school_id', schoolId).eq('class_id', cls.id).eq('is_homeroom', true);
      if (clearError) throw new ApiError(500, clearError.message);
      if (nextHomeroom) {
        const { error: homeroomError } = await supabase.from('teacher_assignments').insert({
          school_id: schoolId, school_user_id: nextHomeroom.id, class_id: cls.id, is_homeroom: true,
        });
        if (homeroomError) throw new ApiError(500, homeroomError.message);
      }
    }

    if (Object.keys(payload).length) {
      const { error } = await supabase.from('classes').update(payload)
        .eq('id', cls.id).eq('school_id', schoolId);
      if (error) {
        throw new ApiError(error.code === '23505' ? 409 : 500,
          error.code === '23505' ? `A class named "${body.name}" already exists.` : error.message);
      }
    }

    let removed = 0;
    if (Array.isArray(body.sections)) {
      const existing = await sectionsForClasses(schoolId, [cls.id]);
      const keepIds = new Set(body.sections.filter((s) => s.id).map((s) => s.id));
      const drop = existing.filter((s) => !keepIds.has(s.id));
      const afterDrop = existing.filter((s) => keepIds.has(s.id));

      for (const section of body.sections) {
        if (section.id) {
          const current = afterDrop.find((s) => s.id === section.id);
          if (!current) continue;
          if (current.name !== section.name || (section.capacity ?? null) !== (current.capacity ?? null)) {
            const { error } = await supabase.from('sections')
              .update({ name: section.name, capacity: section.capacity ?? null })
              .eq('id', section.id).eq('school_id', schoolId);
            if (error) throw new ApiError(error.code === '23505' ? 409 : 500,
              error.code === '23505' ? `Section "${section.name}" already exists in this class.` : error.message);
          }
        } else if (!afterDrop.some((s) => s.name.toLowerCase() === section.name.toLowerCase())) {
          const { error } = await supabase.from('sections').insert({
            school_id: schoolId, class_id: cls.id, name: section.name, capacity: section.capacity ?? null,
          });
          if (error) throw new ApiError(error.code === '23505' ? 409 : 500,
            error.code === '23505' ? `Section "${section.name}" already exists in this class.` : error.message);
          afterDrop.push({ name: section.name, capacity: section.capacity ?? null });
        }
      }

      for (const section of drop) {
        const { count } = await supabase.from('students')
          .select('*', { count: 'exact', head: true })
          .eq('school_id', schoolId).eq('section_id', section.id);
        if (count) {
          throw new ApiError(409, `Section "${section.name}" still has ${count} student${count === 1 ? '' : 's'}. Move them to another section first.`);
        }
        const { error } = await supabase.from('sections').delete()
          .eq('id', section.id).eq('school_id', schoolId);
        if (error) throw new ApiError(500, error.message);
        await recordDeletion(req, { table: 'sections', row: section, module: 'classes', label: `${cls.name} · ${section.name}` });
        removed += 1;
      }
    }

    if (!hasShift && body.shift !== undefined) {
      await saveFallbackClassShift(supabase, schoolId, cls.id, body.shift);
    }

    const updated = await loadClass(schoolId, cls.id);
    const fallbackShifts = hasShift ? null : await readFallbackClassShifts(supabase, schoolId);
    const resolvedShift = normalizeClassShift(hasShift ? updated.shift : fallbackShifts?.[cls.id]) || null;

    await audit(req, {
      module: 'classes', action: 'updated', recordId: cls.id,
      summary: `${updated.name} updated`,
    });
    res.json({
      data: {
        ...updated,
        shift: resolvedShift,
        header_color: hasColor ? updated.header_color || null : (body.header_color ?? null),
      },
    });
  } catch (e) { next(e); }
});

/* ── Delete a class only when it is empty ─────────────────────── */
classAdminRouter.delete('/:id', requirePermission('students.delete'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const cls = await loadClass(schoolId, req.params.id);

    const { count } = await supabase.from('students')
      .select('*', { count: 'exact', head: true }).eq('school_id', schoolId).eq('class_id', cls.id);
    if (count) {
      throw new ApiError(409, `${cls.name} still has ${count} student${count === 1 ? '' : 's'}. Move them to another class before deleting.`);
    }

    const { data: sections } = await supabase.from('sections').select('*')
      .eq('school_id', schoolId).eq('class_id', cls.id);
    const { error } = await supabase.from('classes').delete().eq('id', cls.id).eq('school_id', schoolId);
    if (error) {
      throw new ApiError(error.code === '23503' ? 409 : 500,
        error.code === '23503'
          ? `${cls.name} is referenced by attendance, timetable or exam records. Rename it instead of deleting.`
          : error.message);
    }
    await recordDeletion(req, {
      table: 'classes', row: cls, module: 'classes', label: cls.name,
      related: sections?.length ? [{ table: 'sections', rows: sections }] : [],
    });
    res.json({ data: { deleted: true } });
  } catch (e) { next(e); }
});

const UNASSIGNED_SELECT = 'id, user_id, admission_number, full_name, first_name, middle_name, last_name, gender, photo_url, status, admission_date, academic_year_id, academic_years(name), phone, updated_at';

const CLASS_HEADER_ALIASES = {
  name: ['name', 'classname', 'class', 'grade'],
  level: ['level', 'gradelevel', 'yearlevel'],
  shift: ['shift', 'classshift', 'session'],
  room: ['room', 'classroom', 'roomname'],
  teacher: ['teacher', 'assignedteacher', 'homeroomteacher', 'teacheremail', 'teachername'],
  capacity: ['capacity', 'seats', 'maxstudents'],
};

const normalizeClassHeader = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function classCellText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((t) => t.text).join('');
    if (value.text !== undefined) return String(value.text);
    if (value.result !== undefined) return String(value.result);
    if (value.error) return '';
  }
  return String(value).trim();
}

function pickClassColumnMap(headerRow) {
  const map = {};
  headerRow.eachCell((cell, colNumber) => {
    const key = normalizeClassHeader(classCellText(cell.value));
    if (!key) return;
    for (const [field, aliases] of Object.entries(CLASS_HEADER_ALIASES)) {
      if (!map[field] && aliases.includes(key)) map[field] = colNumber;
    }
  });
  return map;
}

const classImportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    const ok = /\.(csv|xlsx|xlsm)$/i.test(file.originalname)
      || ['text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(file.mimetype);
    cb(ok ? null : new ApiError(400, 'Attach a .csv or .xlsx file using the class template.'), ok);
  },
});

/* ── Unassigned active students pool ──────────────────────────── */
classAdminRouter.get('/unassigned', requirePermission('students.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    let query = supabase.from('students')
      .select(UNASSIGNED_SELECT)
      .eq('school_id', req.auth.schoolId)
      .eq('status', 'active')
      .is('class_id', null)
      .order('full_name')
      .limit(500);
    if (req.query.q) {
      const term = sanitizeSearch(req.query.q);
      if (term) query = query.or(`full_name.ilike.%${term}%,admission_number.ilike.%${term}%`);
    }
    const { data, error } = await query;
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [] });
  } catch (e) { next(e); }
});

/* ── Downloadable CSV class template ──────────────────────────── */
classAdminRouter.get('/import-template', requirePermission('students.create'), (req, res) => {
  const csv = [
    'Name,Grade Level,Shift,Room,Assigned Teacher,Capacity',
    'Form 4A,12,Morning Shift,Room 101,,30',
    'Grade 8B,8,Afternoon Shift,Room 102,,30',
  ].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="class-import-template.csv"');
  res.send(`\uFEFF${csv}\r\n`);
});

/* ── Bulk import classes from CSV/XLSX ────────────────────────── */
classAdminRouter.post('/import', requirePermission('students.create'), classImportUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) throw new ApiError(400, 'Attach the completed CSV or Excel file.');
    const ent = await checkEntitlement(req.auth, 'classes.subjects');
    if (!ent.ok) throw new ApiError(ent.status, ent.error);

    const wb = new ExcelJS.Workbook();
    try {
      if (/\.csv$/i.test(req.file.originalname)) await wb.csv.read(Readable.from([req.file.buffer]));
      else await wb.xlsx.load(req.file.buffer);
    } catch {
      throw new ApiError(400, 'Could not read that file. Download the CSV template and fill it in.');
    }

    const sheet = wb.worksheets[0];
    if (!sheet) throw new ApiError(400, 'The uploaded file has no rows.');

    let headerRowNumber = 0;
    let columnMap = {};
    for (let r = 1; r <= Math.min(10, sheet.rowCount); r += 1) {
      const candidate = pickClassColumnMap(sheet.getRow(r));
      if (candidate.name) { headerRowNumber = r; columnMap = candidate; break; }
    }
    if (!headerRowNumber) throw new ApiError(400, 'Could not find a "Name" column. Use the provided template.');

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const [extras, hasShift, { data: existingClasses }, teachers] = await Promise.all([
      classesExtraColumns(),
      classesShiftColumn(),
      supabase.from('classes').select('name').eq('school_id', schoolId),
      teacherDirectory(schoolId),
    ]);

    const seenNames = new Set((existingClasses || []).map((c) => String(c.name || '').trim().toLowerCase()));
    const teacherByEmail = new Map(teachers.filter((t) => t.email).map((t) => [t.email.trim().toLowerCase(), t]));
    const teacherByName = new Map(teachers.filter((t) => t.full_name).map((t) => [t.full_name.trim().toLowerCase(), t]));

    const errors = [];
    let created = 0;
    const maxRow = Math.min(sheet.rowCount, headerRowNumber + 200);
    for (let r = headerRowNumber + 1; r <= maxRow; r += 1) {
      const row = sheet.getRow(r);
      const val = (f) => (columnMap[f] ? classCellText(row.getCell(columnMap[f]).value) : '');
      const className = val('name');
      const levelRaw = val('level');
      const shiftRaw = val('shift');
      const roomRaw = val('room');
      const teacherRaw = val('teacher');
      const capacityRaw = val('capacity');

      if (!className && !levelRaw && !shiftRaw && !roomRaw && !teacherRaw && !capacityRaw) continue;
      if (className.length < 2 || className.length > 64) {
        errors.push({ row: r, message: 'Class name must be 2 to 64 characters.' });
        continue;
      }
      const key = className.toLowerCase();
      if (seenNames.has(key)) {
        errors.push({ row: r, message: `Class "${className}" already exists.` });
        continue;
      }

      const shift = normalizeClassShift(shiftRaw);
      if (!shift) {
        errors.push({ row: r, message: `Invalid or missing Shift "${shiftRaw}". Use Morning Shift or Afternoon Shift.` });
        continue;
      }

      const level = levelRaw ? Number.parseInt(levelRaw, 10) : null;
      if (levelRaw && Number.isNaN(level)) {
        errors.push({ row: r, message: `Invalid grade level "${levelRaw}".` });
        continue;
      }
      const capacity = capacityRaw ? Number.parseInt(capacityRaw, 10) : null;
      if (capacityRaw && (Number.isNaN(capacity) || capacity < 0)) {
        errors.push({ row: r, message: `Invalid capacity "${capacityRaw}".` });
        continue;
      }

      let teacher = null;
      if (teacherRaw) {
        teacher = teacherByEmail.get(teacherRaw.toLowerCase()) || teacherByName.get(teacherRaw.toLowerCase()) || null;
        if (!teacher) {
          errors.push({ row: r, message: `Teacher "${teacherRaw}" was not found among active teachers.` });
          continue;
        }
      }

      const payload = dropUnsupported({
        school_id: schoolId,
        name: className,
        level,
        capacity,
        room: roomRaw || null,
        teacher_id: teacher?.id || null,
        ...(hasShift ? { shift } : {}),
      }, extras);

      const { data: cls, error } = await supabase.from('classes').insert(payload).select().single();
      if (error) {
        errors.push({ row: r, message: error.message });
        continue;
      }
      if (!hasShift) {
        await saveFallbackClassShift(supabase, schoolId, cls.id, shift);
      }
      seenNames.add(key);

      if (!extras && teacher) {
        await supabase.from('teacher_assignments').insert({
          school_id: schoolId, school_user_id: teacher.id, class_id: cls.id, is_homeroom: true,
        });
      }
      created += 1;
    }

    if (created) {
      await audit(req, {
        module: 'classes', action: 'imported',
        summary: `Imported ${created} class${created === 1 ? '' : 'es'} from CSV`,
      });
    }
    res.json({ data: { created, failed: errors.length, errors } });
  } catch (e) { next(e); }
});

/* ── Detail: class, sections, enrolled students, unassigned pool ─ */
classAdminRouter.get('/:id', requirePermission('students.view'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const cls = await loadClass(schoolId, req.params.id);
    const [extras, hasShift] = await Promise.all([classesExtraColumns(), classesShiftColumn()]);

    const [enrolled, unassigned, fallbackShifts] = await Promise.all([
      supabase.from('students')
        .select('id, user_id, admission_number, full_name, first_name, middle_name, last_name, gender, photo_url, status, phone, date_of_birth, admission_date, academic_year_id, academic_years(name), updated_at')
        .eq('school_id', schoolId).eq('class_id', cls.id).order('full_name'),
      supabase.from('students')
        .select(UNASSIGNED_SELECT)
        .eq('school_id', schoolId).eq('status', 'active').is('class_id', null).order('full_name').limit(500),
      hasShift ? Promise.resolve({}) : readFallbackClassShifts(supabase, schoolId),
    ]);
    if (enrolled.error) throw new ApiError(500, enrolled.error.message);
    if (unassigned.error) throw new ApiError(500, unassigned.error.message);

    const [enrichedEnrolled, enrichedUnassigned] = await Promise.all([
      attachStudentPhotos(supabase, schoolId, enrolled.data || []),
      attachStudentPhotos(supabase, schoolId, unassigned.data || []),
    ]);

    const attendance = await attendanceByStudent(schoolId, enrichedEnrolled.map((s) => s.id));
    const homerooms = await homeroomTeachers(schoolId, [cls.id]);
    const columnTeacher = extras && cls.teacher_id ? await readAssignedTeacher(schoolId, cls.teacher_id) : null;
    const homeroom = homerooms.get(cls.id);
    const resolvedShift = normalizeClassShift(hasShift ? cls.shift : fallbackShifts?.[cls.id]) || null;

    res.json({
      data: {
        class: {
          ...cls,
          shift: resolvedShift,
          room: extras ? cls.room || null : null,
          header_color: cls.header_color || null,
          teacher_id: columnTeacher?.id || homeroom?.id || null,
          teacher_name: columnTeacher?.full_name || homeroom?.name || null,
          teacher_avatar: columnTeacher?.avatar_url || homeroom?.avatar_url || null,
        },
        capabilities: { room: Boolean(extras), teacher: true, shift: true },
        students: enrichedEnrolled.map((student) => ({
          ...student, attendance_percent: attendance[student.id] ?? null,
        })),
        unassigned: enrichedUnassigned,
      },
    });
  } catch (e) { next(e); }
});

/* ── Assign unassigned students into this class ───────────────── */
classAdminRouter.post('/:id/students', requirePermission('students.assign', 'students.edit'), async (req, res, next) => {
  try {
    const body = z.object({
      student_ids: z.array(z.string().uuid()).min(1).max(200),
      section_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
    }).parse(req.body || {});

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const cls = await loadClass(schoolId, req.params.id);

    let section = null;
    if (body.section_id) {
      const { data } = await supabase.from('sections').select('id, class_id, name')
        .eq('id', body.section_id).eq('school_id', schoolId).maybeSingle();
      if (!data || data.class_id !== cls.id) throw new ApiError(400, 'That section does not belong to this class.');
      section = data;
    }

    const ids = [...new Set(body.student_ids)];
    const { data: found, error } = await supabase.from('students')
      .select('id, class_id').eq('school_id', schoolId).in('id', ids);
    if (error) throw new ApiError(500, error.message);
    if ((found || []).length !== ids.length) throw new ApiError(400, 'Some students are not part of this school.');

    const { error: updateError } = await supabase.from('students')
      .update({ class_id: cls.id, section_id: section?.id || null })
      .eq('school_id', schoolId).in('id', ids);
    if (updateError) throw new ApiError(500, updateError.message);

    await audit(req, {
      module: 'classes', action: 'students_assigned', recordId: cls.id,
      summary: `${ids.length} student${ids.length === 1 ? '' : 's'} assigned to ${cls.name}${section ? ` / Section ${section.name}` : ''}`,
      metadata: { students: ids.length, section_id: section?.id || null },
    });

    res.json({ data: { assigned: ids.length, class_id: cls.id, section_id: section?.id || null } });
  } catch (e) { next(e); }
});

/* ── Remove one student from this class ───────────────────────── */
classAdminRouter.delete('/:id/students/:studentId', requirePermission('students.assign', 'students.edit'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const cls = await loadClass(schoolId, req.params.id);

    const { data, error } = await supabase.from('students')
      .update({ class_id: null, section_id: null })
      .eq('id', req.params.studentId).eq('class_id', cls.id).eq('school_id', schoolId)
      .select('id, full_name, admission_number').maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!data) throw new ApiError(404, 'That student is not in this class.');

    await audit(req, {
      module: 'classes', action: 'student_removed', recordId: cls.id,
      summary: `${data.full_name} (${data.admission_number}) removed from ${cls.name}`,
    });
    res.json({ data: { removed: true, student: data } });
  } catch (e) { next(e); }
});

/* ── Sections ─────────────────────────────────────────────────── */
classAdminRouter.post('/:id/sections', requirePermission('students.edit'), async (req, res, next) => {
  try {
    const body = z.object({ name: name(32), capacity: optionalCount }).parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const cls = await loadClass(schoolId, req.params.id);

    const { data, error } = await supabase.from('sections').insert({
      school_id: schoolId, class_id: cls.id, name: body.name, capacity: body.capacity ?? null,
    }).select().single();
    if (error) {
      throw new ApiError(error.code === '23505' ? 409 : 500,
        error.code === '23505' ? `Section "${body.name}" already exists in ${cls.name}.` : error.message);
    }
    await audit(req, { module: 'classes', action: 'section_created', recordId: cls.id, summary: `Section ${body.name} added to ${cls.name}` });
    res.status(201).json({ data });
  } catch (e) { next(e); }
});

classAdminRouter.delete('/:id/sections/:sectionId', requirePermission('students.edit'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const cls = await loadClass(schoolId, req.params.id);

    const { data: section } = await supabase.from('sections').select('id, name')
      .eq('id', req.params.sectionId).eq('class_id', cls.id).eq('school_id', schoolId).maybeSingle();
    if (!section) throw new ApiError(404, 'Section not found');

    const { count } = await supabase.from('students')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', schoolId).eq('section_id', section.id);
    if (count) throw new ApiError(409, `Section ${section.name} still has ${count} student${count === 1 ? '' : 's'}. Move them first.`);

    const { error } = await supabase.from('sections').delete()
      .eq('id', section.id).eq('school_id', schoolId);
    if (error) throw new ApiError(500, error.message);

    await recordDeletion(req, { table: 'sections', row: section, module: 'classes', label: `${cls.name} · ${section.name}` });
    await audit(req, { module: 'classes', action: 'section_deleted', recordId: cls.id, summary: `Section ${section.name} removed from ${cls.name}` });
    res.json({ data: { deleted: true } });
  } catch (e) { next(e); }
});
