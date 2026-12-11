/**
 * Subjects Management & Class Subjects API (`/api/v1/school/subjects`):
 * - Dynamic summary KPIs, Subject Statistics & Popular Subjects analytics
 * - Full Subjects CRUD (required unique name & code, configurable categories, status, safe delete)
 * - Configurable Subject Categories CRUD
 * - Class Subjects Assignment CRUD scoped by Academic Year + Class + Section + Assigned Teacher
 * - Official Excel/CSV Template download + validated Import Preview & Commit
 */
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { ApiError } from '../../middleware/error.js';
import { requirePermission } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import { recordDeletion } from '../../services/trash.js';
import { isPortalOnly } from '../../services/scopes.js';
import { assertSchoolRefs } from '../../services/tenantRefs.js';
import { subjectsMgmtSchemaReady } from '../../services/schemaSupport.js';
import { holdsTeacherRole, listTeacherStaff } from '../../services/staffRoles.js';
import {
  buildSubjectsCsvTemplate,
  buildSubjectsXlsxTemplate,
  collectSubjectReferences,
  ensureSchoolSubjectCategories,
  parseSubjectsSpreadsheet,
  syncTeacherAssignmentForClassSubject,
} from '../../services/subjectsService.js';

export const subjectsAdminRouter = Router();

const READ_PERMS = ['students.view', 'timetable.view', 'examinations.view'];
const WRITE_PERMS = ['students.manage', 'students.create', 'students.edit', 'timetable.manage', 'school.edit'];

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).optional().default('#2563eb'),
  description: z.string().trim().max(300).nullable().optional(),
  sort_order: z.coerce.number().int().min(0).max(500).optional(),
});

const subjectSchema = z.object({
  name: z.string().trim().min(1, 'Subject name is required.').max(96),
  code: z.string().trim().min(1, 'Subject code is required.').max(32),
  category_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  category: z.string().trim().max(80).nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  status: z.enum(['active', 'inactive']).optional().default('active'),
});

export const classSubjectCreateSchema = z.object({
  class_id: z.string().uuid(),
  section_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  academic_year_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  teacher_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  subject_id: z.string().uuid().optional(),
  subject_ids: z.array(z.string().uuid()).min(1).max(60).optional(),
  status: z.enum(['active', 'inactive']).optional().default('active'),
}).refine((d) => Boolean(d.subject_id || (d.subject_ids && d.subject_ids.length > 0)), {
  message: 'Select at least one subject to assign.',
});

const classSubjectUpdateSchema = z.object({
  section_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  academic_year_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  teacher_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  status: z.enum(['active', 'inactive']).optional(),
});

function forbidPortal(req) {
  if (isPortalOnly(req.auth)) {
    throw new ApiError(403, 'Students and parents cannot access Subjects Management.');
  }
}

async function resolveCategoryPayload(supabase, schoolId, schemaReady, categoryId, categoryLabel) {
  if (!schemaReady) return { category_id: null, category: categoryLabel || null };
  if (categoryId) {
    const { data } = await supabase.from('subject_categories')
      .select('id, name').eq('id', categoryId).eq('school_id', schoolId).maybeSingle();
    if (!data) throw new ApiError(400, 'Selected subject category does not belong to this school.');
    return { category_id: data.id, category: data.name };
  }
  if (categoryLabel) {
    const { data } = await supabase.from('subject_categories')
      .select('id, name').eq('school_id', schoolId).ilike('name', categoryLabel.trim()).maybeSingle();
    if (data) return { category_id: data.id, category: data.name };
    return { category_id: null, category: categoryLabel.trim() };
  }
  return { category_id: null, category: null };
}

async function assertUniqueSubject(supabase, schoolId, name, code, excludeId = null) {
  const { data: existing, error } = await supabase.from('subjects')
    .select('id, name, code').eq('school_id', schoolId).limit(1000);
  if (error) throw new ApiError(500, error.message);

  const normName = String(name).trim().toLowerCase();
  const normCode = String(code).trim().toLowerCase();
  for (const row of existing || []) {
    if (excludeId && row.id === excludeId) continue;
    if (String(row.name || '').trim().toLowerCase() === normName) {
      throw new ApiError(409, `A subject named "${row.name}" already exists in this school.`);
    }
    if (row.code && String(row.code).trim().toLowerCase() === normCode) {
      throw new ApiError(409, `Subject code "${row.code}" is already used by "${row.name}".`);
    }
  }
}

// ── 1. Workspace overview (KPI cards, catalog, stats, popular subjects, class assignments) ─
subjectsAdminRouter.get('/workspace', requirePermission(...READ_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();

    const subjSelect = schemaReady
      ? 'id, school_id, name, code, category_id, category, description, status, created_at, updated_at, subject_categories(id, name, color)'
      : 'id, school_id, name, code, created_at';
    const csSelect = schemaReady
      ? 'id, school_id, class_id, section_id, academic_year_id, subject_id, teacher_id, status, classes(id, name), sections(id, name), academic_years(id, name), subjects(id, name, code, status), school_users(id, full_name, email)'
      : 'id, school_id, class_id, subject_id, classes(id, name), subjects(id, name, code)';

    const [
      categories,
      { data: subjects, error: subErr },
      { data: classSubjects, error: csErr },
      { data: classes, error: clErr },
      { data: sections, error: secErr },
      { data: academicYears, error: ayErr },
      { data: teacherAssignments, error: taErr },
      { data: settings },
      teachers,
    ] = await Promise.all([
      ensureSchoolSubjectCategories(supabase, schoolId, schemaReady),
      supabase.from('subjects').select(subjSelect).eq('school_id', schoolId).order('name').limit(1000),
      supabase.from('class_subjects').select(csSelect).eq('school_id', schoolId).limit(3000),
      supabase.from('classes').select('id, name, level, teacher_id').eq('school_id', schoolId).order('level').order('name').limit(500),
      supabase.from('sections').select('id, class_id, name').eq('school_id', schoolId).order('name').limit(1000),
      supabase.from('academic_years').select('id, name, is_current').eq('school_id', schoolId).order('created_at', { ascending: false }).limit(50),
      supabase.from('teacher_assignments').select('id, school_user_id, class_id, subject_id, school_users(id, full_name)').eq('school_id', schoolId).limit(3000),
      supabase.from('school_settings').select('academic_year_id').eq('school_id', schoolId).maybeSingle(),
      listTeacherStaff(schoolId),
    ]);

    const firstErr = subErr || csErr || clErr || secErr || ayErr || taErr;
    if (firstErr) throw new ApiError(500, firstErr.message);

    const subjectRows = (subjects || []).map((s) => ({
      ...s,
      status: s.status || 'active',
      category_name: s.subject_categories?.name || s.category || 'Other',
      category_color: s.subject_categories?.color || '#64748b',
    }));

    // Lookup fallback teacher from teacher_assignments when class_subjects.teacher_id is unset
    const fallbackTeacherMap = new Map();
    for (const ta of teacherAssignments || []) {
      const k = `${ta.class_id}:${ta.subject_id}`;
      if (!fallbackTeacherMap.has(k) && ta.school_user_id) {
        fallbackTeacherMap.set(k, {
          id: ta.school_user_id,
          full_name: ta.school_users?.full_name || 'Assigned Teacher',
        });
      }
    }

    const csRows = (classSubjects || []).map((cs) => {
      const resolvedTeacher = cs.school_users || fallbackTeacherMap.get(`${cs.class_id}:${cs.subject_id}`) || null;
      return {
        ...cs,
        status: cs.status || 'active',
        teacher_id: cs.teacher_id || resolvedTeacher?.id || null,
        teacher: resolvedTeacher,
      };
    });

    const activeAssignments = csRows.filter((cs) => cs.status !== 'inactive');
    const assignedSubjectIds = new Set(activeAssignments.map((cs) => cs.subject_id));
    const classesWithSubjectsIds = new Set(activeAssignments.map((cs) => cs.class_id));
    const classCountBySubject = new Map();
    for (const cs of activeAssignments) {
      if (!classCountBySubject.has(cs.subject_id)) classCountBySubject.set(cs.subject_id, new Set());
      classCountBySubject.get(cs.subject_id).add(cs.class_id);
    }

    const totalClasses = Math.max((classes || []).length, 1);
    const popularSubjects = subjectRows
      .map((s) => {
        const clsCount = classCountBySubject.get(s.id)?.size || 0;
        const pct = Math.min(100, Math.round((clsCount / totalClasses) * 100));
        return {
          id: s.id,
          name: s.name,
          code: s.code,
          classes_count: clsCount,
          percent: pct,
        };
      })
      .filter((s) => s.classes_count > 0)
      .sort((a, b) => b.classes_count - a.classes_count || a.name.localeCompare(b.name))
      .slice(0, 5);

    const totalSubjects = subjectRows.length;
    const assignedSubjects = assignedSubjectIds.size;
    const unassignedSubjects = Math.max(0, totalSubjects - assignedSubjects);
    const defaultYearId = settings?.academic_year_id
      || (academicYears || []).find((y) => y.is_current)?.id
      || (academicYears || [])[0]?.id
      || null;

    res.json({
      data: {
        schemaReady,
        stats: {
          totalSubjects,
          assignedSubjects,
          unassignedSubjects,
          classesWithSubjects: classesWithSubjectsIds.size,
          subjectCategories: categories.length,
        },
        popularSubjects,
        subjects: subjectRows.map((s) => ({
          ...s,
          assigned_classes_count: classCountBySubject.get(s.id)?.size || 0,
        })),
        categories,
        classSubjects: csRows,
        classes: classes || [],
        sections: sections || [],
        academicYears: academicYears || [],
        defaultAcademicYearId: defaultYearId,
        teachers: teachers || [],
      },
    });
  } catch (e) { next(e); }
});

// ── 2. Configurable Subject Categories CRUD ───────────────────────────────────
subjectsAdminRouter.get('/categories', requirePermission(...READ_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const schemaReady = await subjectsMgmtSchemaReady();
    const list = await ensureSchoolSubjectCategories(requireDb(), req.auth.schoolId, schemaReady);
    res.json({ data: list });
  } catch (e) { next(e); }
});

subjectsAdminRouter.post('/categories', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    if (!await subjectsMgmtSchemaReady()) {
      throw new ApiError(409, 'Apply migration 0030_subjects_management.sql to customize subject categories.');
    }
    const body = categorySchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: dup } = await supabase.from('subject_categories')
      .select('id, name').eq('school_id', schoolId).ilike('name', body.name).limit(1);
    if (dup?.length) throw new ApiError(409, `Category "${dup[0].name}" already exists.`);

    const { data: created, error } = await supabase.from('subject_categories').insert({
      school_id: schoolId,
      name: body.name,
      color: body.color || '#2563eb',
      description: body.description || null,
      sort_order: body.sort_order ?? 50,
      is_default: false,
    }).select().single();
    if (error) throw new ApiError(400, error.message);

    await audit(req, { module: 'subjects', action: 'category_created', recordId: created.id, summary: `Added category "${created.name}"` });
    res.status(201).json({ data: created });
  } catch (e) { next(e); }
});

subjectsAdminRouter.patch('/categories/:id', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    if (!await subjectsMgmtSchemaReady()) {
      throw new ApiError(409, 'Apply migration 0030_subjects_management.sql to customize subject categories.');
    }
    const body = categorySchema.partial().parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    if (body.name) {
      const { data: dup } = await supabase.from('subject_categories')
        .select('id, name').eq('school_id', schoolId).ilike('name', body.name).neq('id', req.params.id).limit(1);
      if (dup?.length) throw new ApiError(409, `Category "${dup[0].name}" already exists.`);
    }

    const { data: updated, error } = await supabase.from('subject_categories').update({
      ...(body.name !== undefined ? { name: body.name } : {}),
      ...(body.color !== undefined ? { color: body.color } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.sort_order !== undefined ? { sort_order: body.sort_order } : {}),
    }).eq('id', req.params.id).eq('school_id', schoolId).select().maybeSingle();
    if (error) throw new ApiError(400, error.message);
    if (!updated) throw new ApiError(404, 'Category not found.');

    if (body.name) {
      await supabase.from('subjects').update({ category: body.name })
        .eq('school_id', schoolId).eq('category_id', updated.id);
    }
    res.json({ data: updated });
  } catch (e) { next(e); }
});

subjectsAdminRouter.delete('/categories/:id', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    if (!await subjectsMgmtSchemaReady()) {
      throw new ApiError(409, 'Apply migration 0030_subjects_management.sql to manage categories.');
    }
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const { count } = await supabase.from('subjects')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId).eq('category_id', req.params.id);
    if ((count || 0) > 0) {
      throw new ApiError(409, `Cannot delete this category while ${count} subject(s) belong to it. Reassign those subjects first.`);
    }
    const { data: removed, error } = await supabase.from('subject_categories')
      .delete().eq('id', req.params.id).eq('school_id', schoolId).select('id, name').maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!removed) throw new ApiError(404, 'Category not found.');
    res.json({ data: { deleted: true } });
  } catch (e) { next(e); }
});

// ── 3. Official Subjects Import Templates & Guided Bulk Import ───────────────
subjectsAdminRouter.get('/template', requirePermission(...READ_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const format = String(req.query.format || 'xlsx').toLowerCase();
    if (!['xlsx', 'csv'].includes(format)) {
      throw new ApiError(400, 'Supported subject template formats are xlsx and csv.');
    }
    const schemaReady = await subjectsMgmtSchemaReady();
    const categories = await ensureSchoolSubjectCategories(requireDb(), req.auth.schoolId, schemaReady);
    const schoolName = req.auth.school?.school_name || 'E-MADAARIS';

    if (format === 'csv') {
      const csv = buildSubjectsCsvTemplate({ categories });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="E-MADAARIS_Subjects_Import_Template.csv"');
      res.send(csv);
      return;
    }

    const buf = await buildSubjectsXlsxTemplate({ schoolName, categories });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="E-MADAARIS_Subjects_Import_Template.xlsx"');
    res.send(Buffer.from(buf));
  } catch (e) { next(e); }
});

subjectsAdminRouter.post('/import/preview', requirePermission(...WRITE_PERMS), upload.single('file'), async (req, res, next) => {
  try {
    forbidPortal(req);
    if (!req.file?.buffer) throw new ApiError(400, 'Select a CSV or Excel (.xlsx) file to preview.');
    const ext = String(req.file.originalname || '').toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';
    const parsedRows = await parseSubjectsSpreadsheet(req.file.buffer, ext);

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();
    const [categories, { data: existingSubjects }] = await Promise.all([
      ensureSchoolSubjectCategories(supabase, schoolId, schemaReady),
      supabase.from('subjects').select('id, name, code').eq('school_id', schoolId).limit(2000),
    ]);

    const seenNames = new Set((existingSubjects || []).map((s) => String(s.name || '').trim().toLowerCase()));
    const seenCodes = new Set((existingSubjects || []).map((s) => String(s.code || '').trim().toLowerCase()).filter(Boolean));
    const catLookup = new Map(categories.map((c) => [String(c.name).trim().toLowerCase(), c]));

    const preview = [];
    let validCount = 0;
    let errorCount = 0;

    for (const row of parsedRows) {
      if (row.isExample) continue;
      const errors = [];
      const { name, code, category, description, status } = row.raw;
      if (!name) errors.push('Subject Name is required.');
      if (!code) errors.push('Subject Code is required.');

      const nKey = name.toLowerCase();
      const cKey = code.toLowerCase();
      if (name && seenNames.has(nKey)) errors.push(`Duplicate or existing subject name "${name}".`);
      if (code && seenCodes.has(cKey)) errors.push(`Duplicate or existing subject code "${code}".`);
      if (status && !['active', 'inactive'].includes(status)) errors.push(`Invalid status "${status}" (use active or inactive).`);

      const catObj = (category && catLookup.get(category.toLowerCase()))
        || catLookup.get('other')
        || categories[categories.length - 1]
        || { id: null, name: category || 'Other' };

      if (!errors.length) {
        seenNames.add(nKey);
        seenCodes.add(cKey);
        validCount += 1;
      } else {
        errorCount += 1;
      }

      preview.push({
        rowNumber: row.rowNumber,
        name,
        code,
        category_id: catObj.virtual ? null : catObj.id,
        category_name: catObj.name,
        description,
        status: ['active', 'inactive'].includes(status) ? status : 'active',
        valid: errors.length === 0,
        errors,
      });
    }

    res.json({
      data: {
        total_rows: preview.length,
        valid_rows: validCount,
        invalid_rows: errorCount,
        can_import: validCount > 0 && errorCount === 0,
        rows: preview,
      },
    });
  } catch (e) { next(e); }
});

subjectsAdminRouter.post('/import/commit', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const items = z.array(subjectSchema).min(1).max(300).parse(req.body?.rows || []);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();

    for (const item of items) {
      await assertUniqueSubject(supabase, schoolId, item.name, item.code);
    }

    const payloads = items.map((item) => ({
      school_id: schoolId,
      name: item.name,
      code: item.code,
      ...(schemaReady ? {
        category_id: item.category_id || null,
        category: item.category || null,
        description: item.description || null,
        status: item.status || 'active',
      } : {}),
    }));

    const { data: inserted, error } = await supabase.from('subjects').insert(payloads).select();
    if (error) throw new ApiError(400, error.message);

    await audit(req, {
      module: 'subjects',
      action: 'imported',
      summary: `Imported ${inserted.length} subject(s)`,
    });
    res.status(201).json({ data: { created: inserted.length, subjects: inserted } });
  } catch (e) { next(e); }
});

// ── 4. Class Subjects Assignment CRUD (Academic Year + Class + Section + Teacher) ─
subjectsAdminRouter.get('/class-subjects', requirePermission(...READ_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();

    let q = supabase.from('class_subjects')
      .select(schemaReady
        ? '*, classes(id, name), sections(id, name), academic_years(id, name), subjects(id, name, code, status), school_users(id, full_name, email)'
        : '*, classes(id, name), subjects(id, name, code)')
      .eq('school_id', schoolId);
    if (req.query.class_id) q = q.eq('class_id', String(req.query.class_id));
    if (schemaReady && req.query.section_id) q = q.eq('section_id', String(req.query.section_id));
    if (schemaReady && req.query.academic_year_id) q = q.eq('academic_year_id', String(req.query.academic_year_id));

    const { data, error } = await q.limit(1000);
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [] });
  } catch (e) { next(e); }
});

subjectsAdminRouter.post('/class-subjects', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const body = classSubjectCreateSchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();

    const targetSubjectIds = [...new Set(body.subject_ids?.length ? body.subject_ids : [body.subject_id])];
    await assertSchoolRefs(schoolId, {
      class_id: body.class_id,
      ...(body.section_id ? { section_id: body.section_id } : {}),
      ...(body.academic_year_id ? { academic_year_id: body.academic_year_id } : {}),
      ...(body.teacher_id ? { teacher_id: body.teacher_id } : {}),
    }, {
      class_id: 'classes',
      section_id: 'sections',
      academic_year_id: 'academic_years',
      teacher_id: 'school_users',
    });

    if (body.section_id) {
      const { data: sec } = await supabase.from('sections').select('id, class_id')
        .eq('id', body.section_id).eq('school_id', schoolId).maybeSingle();
      if (!sec || sec.class_id !== body.class_id) {
        throw new ApiError(400, 'Selected section does not belong to the chosen class.');
      }
    }
    if (body.teacher_id && !await holdsTeacherRole(schoolId, body.teacher_id)) {
      throw new ApiError(400, 'Selected staff member does not hold the Teacher role.');
    }

    const { data: validSubjs } = await supabase.from('subjects')
      .select('id, name').eq('school_id', schoolId).in('id', targetSubjectIds);
    if ((validSubjs || []).length !== targetSubjectIds.length) {
      throw new ApiError(400, 'One or more selected subjects do not belong to this school.');
    }

    // Check existing assignments in exact scope to skip/report duplicates cleanly
    let existingQ = supabase.from('class_subjects').select('id, subject_id')
      .eq('school_id', schoolId).eq('class_id', body.class_id).in('subject_id', targetSubjectIds);
    if (schemaReady) {
      existingQ = body.section_id ? existingQ.eq('section_id', body.section_id) : existingQ.is('section_id', null);
      existingQ = body.academic_year_id ? existingQ.eq('academic_year_id', body.academic_year_id) : existingQ.is('academic_year_id', null);
    }
    const { data: dupes } = await existingQ;
    const dupeIds = new Set((dupes || []).map((d) => d.subject_id));
    const toInsert = targetSubjectIds.filter((sid) => !dupeIds.has(sid));

    if (!toInsert.length) {
      throw new ApiError(409, 'All selected subjects are already assigned to this class/section.');
    }

    const rowsToInsert = toInsert.map((sid) => ({
      school_id: schoolId,
      class_id: body.class_id,
      subject_id: sid,
      ...(schemaReady ? {
        section_id: body.section_id || null,
        academic_year_id: body.academic_year_id || null,
        teacher_id: body.teacher_id || null,
        status: body.status || 'active',
      } : {}),
    }));

    const { data: created, error } = await supabase.from('class_subjects').insert(rowsToInsert).select();
    if (error) throw new ApiError(400, error.message);

    if (body.teacher_id) {
      await Promise.all(toInsert.map((sid) => syncTeacherAssignmentForClassSubject({
        supabase, schoolId, classId: body.class_id, subjectId: sid, teacherId: body.teacher_id,
      })));
    }

    await audit(req, {
      module: 'class_subjects',
      action: 'assigned',
      summary: `Assigned ${toInsert.length} subject(s) to class`,
    });
    res.status(201).json({ data: created });
  } catch (e) { next(e); }
});

subjectsAdminRouter.patch('/class-subjects/:id', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const body = classSubjectUpdateSchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();
    if (!schemaReady) {
      throw new ApiError(409, 'Apply migration 0030_subjects_management.sql to edit class subject teachers, sections, or status.');
    }

    const { data: current } = await supabase.from('class_subjects')
      .select('*').eq('id', req.params.id).eq('school_id', schoolId).maybeSingle();
    if (!current) throw new ApiError(404, 'Class subject assignment not found.');

    await assertSchoolRefs(schoolId, {
      ...(body.section_id ? { section_id: body.section_id } : {}),
      ...(body.academic_year_id ? { academic_year_id: body.academic_year_id } : {}),
      ...(body.teacher_id ? { teacher_id: body.teacher_id } : {}),
    }, { section_id: 'sections', academic_year_id: 'academic_years', teacher_id: 'school_users' });

    if (body.section_id) {
      const { data: sec } = await supabase.from('sections').select('id, class_id')
        .eq('id', body.section_id).eq('school_id', schoolId).maybeSingle();
      if (!sec || sec.class_id !== current.class_id) {
        throw new ApiError(400, 'Selected section does not belong to this class.');
      }
    }
    if (body.teacher_id && !await holdsTeacherRole(schoolId, body.teacher_id)) {
      throw new ApiError(400, 'Selected staff member does not hold the Teacher role.');
    }

    const patch = {};
    if (body.section_id !== undefined) patch.section_id = body.section_id || null;
    if (body.academic_year_id !== undefined) patch.academic_year_id = body.academic_year_id || null;
    if (body.teacher_id !== undefined) patch.teacher_id = body.teacher_id || null;
    if (body.status !== undefined) patch.status = body.status;

    const { data: updated, error } = await supabase.from('class_subjects')
      .update(patch).eq('id', req.params.id).eq('school_id', schoolId).select().single();
    if (error) throw new ApiError(400, error.message);

    if (body.teacher_id) {
      await syncTeacherAssignmentForClassSubject({
        supabase, schoolId, classId: current.class_id, subjectId: current.subject_id, teacherId: body.teacher_id,
      });
    }

    await audit(req, { module: 'class_subjects', action: 'updated', recordId: updated.id, summary: 'Updated class subject assignment' });
    res.json({ data: updated });
  } catch (e) { next(e); }
});

subjectsAdminRouter.delete('/class-subjects/:id', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const { data: removed, error } = await supabase.from('class_subjects')
      .delete().eq('id', req.params.id).eq('school_id', schoolId).select().maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!removed) throw new ApiError(404, 'Class subject assignment not found.');

    await recordDeletion(req, 'class_subjects', removed);
    await audit(req, { module: 'class_subjects', action: 'deleted', recordId: removed.id, summary: 'Removed subject from class' });
    res.json({ data: { deleted: true } });
  } catch (e) { next(e); }
});

// ── 5. Subjects Catalog CRUD, Details, Status & Safe Deletion ─────────────────
subjectsAdminRouter.post('/', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const body = subjectSchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();

    await assertUniqueSubject(supabase, schoolId, body.name, body.code);
    const cat = await resolveCategoryPayload(supabase, schoolId, schemaReady, body.category_id, body.category);

    const payload = {
      school_id: schoolId,
      name: body.name,
      code: body.code.toUpperCase(),
      ...(schemaReady ? {
        category_id: cat.category_id,
        category: cat.category,
        description: body.description || null,
        status: body.status || 'active',
      } : {}),
    };

    const { data: created, error } = await supabase.from('subjects').insert(payload).select().single();
    if (error) throw new ApiError(400, error.message);

    await audit(req, { module: 'subjects', action: 'created', recordId: created.id, summary: `Created subject "${created.name}" (${created.code})` });
    res.status(201).json({ data: created });
  } catch (e) { next(e); }
});

subjectsAdminRouter.get('/:id/details', requirePermission(...READ_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();

    const { data: subject, error } = await supabase.from('subjects')
      .select(schemaReady ? '*, subject_categories(id, name, color)' : '*')
      .eq('id', req.params.id).eq('school_id', schoolId).maybeSingle();
    if (error) throw new ApiError(500, error.message);
    if (!subject) throw new ApiError(404, 'Subject not found.');

    const [refs, { data: assignments }] = await Promise.all([
      collectSubjectReferences(supabase, schoolId, subject.id),
      supabase.from('class_subjects')
        .select(schemaReady
          ? 'id, class_id, section_id, teacher_id, status, classes(id, name), sections(id, name), school_users(id, full_name)'
          : 'id, class_id, classes(id, name)')
        .eq('school_id', schoolId).eq('subject_id', subject.id),
    ]);

    res.json({
      data: {
        subject: {
          ...subject,
          status: subject.status || 'active',
          category_name: subject.subject_categories?.name || subject.category || 'Other',
          category_color: subject.subject_categories?.color || '#64748b',
        },
        references: refs,
        assignments: assignments || [],
      },
    });
  } catch (e) { next(e); }
});

subjectsAdminRouter.patch('/:id', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const body = subjectSchema.parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;
    const schemaReady = await subjectsMgmtSchemaReady();

    const { data: current } = await supabase.from('subjects')
      .select('id, name, code').eq('id', req.params.id).eq('school_id', schoolId).maybeSingle();
    if (!current) throw new ApiError(404, 'Subject not found.');

    await assertUniqueSubject(supabase, schoolId, body.name, body.code, req.params.id);
    const cat = await resolveCategoryPayload(supabase, schoolId, schemaReady, body.category_id, body.category);

    const patch = {
      name: body.name,
      code: body.code.toUpperCase(),
      ...(schemaReady ? {
        category_id: cat.category_id,
        category: cat.category,
        description: body.description || null,
        status: body.status || 'active',
      } : {}),
    };

    const { data: updated, error } = await supabase.from('subjects')
      .update(patch).eq('id', req.params.id).eq('school_id', schoolId).select().single();
    if (error) throw new ApiError(400, error.message);

    await audit(req, { module: 'subjects', action: 'updated', recordId: updated.id, summary: `Updated subject "${updated.name}"` });
    res.json({ data: updated });
  } catch (e) { next(e); }
});

subjectsAdminRouter.patch('/:id/status', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    if (!await subjectsMgmtSchemaReady()) {
      throw new ApiError(409, 'Apply migration 0030_subjects_management.sql to toggle subject status.');
    }
    const { status } = z.object({ status: z.enum(['active', 'inactive']) }).parse(req.body || {});
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: updated, error } = await supabase.from('subjects')
      .update({ status }).eq('id', req.params.id).eq('school_id', schoolId).select().maybeSingle();
    if (error) throw new ApiError(400, error.message);
    if (!updated) throw new ApiError(404, 'Subject not found.');

    await audit(req, { module: 'subjects', action: 'status_changed', recordId: updated.id, summary: `${updated.name} marked ${status}` });
    res.json({ data: updated });
  } catch (e) { next(e); }
});

subjectsAdminRouter.delete('/:id', requirePermission(...WRITE_PERMS), async (req, res, next) => {
  try {
    forbidPortal(req);
    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const { data: subject } = await supabase.from('subjects')
      .select('*').eq('id', req.params.id).eq('school_id', schoolId).maybeSingle();
    if (!subject) throw new ApiError(404, 'Subject not found.');

    const refs = await collectSubjectReferences(supabase, schoolId, subject.id);
    if (refs.totalReferences > 0) {
      const details = refs.breakdown.map((b) => `${b.count} ${b.label.toLowerCase()}`).join(', ');
      throw new ApiError(
        409,
        `Cannot delete "${subject.name}" because it is referenced by existing academic records (${details}). Deactivate it instead or remove those assignments first.`,
      );
    }

    const { error } = await supabase.from('subjects').delete().eq('id', subject.id).eq('school_id', schoolId);
    if (error) throw new ApiError(500, error.message);

    await recordDeletion(req, 'subjects', subject);
    await audit(req, { module: 'subjects', action: 'deleted', recordId: subject.id, summary: `Deleted subject "${subject.name}"` });
    res.json({ data: { deleted: true } });
  } catch (e) { next(e); }
});
