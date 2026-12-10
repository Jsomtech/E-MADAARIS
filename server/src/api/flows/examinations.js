import { Router } from 'express';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { ApiError } from '../../middleware/error.js';
import { requireFeature, requirePermission } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import { teacherClassIds, visibleStudentIds } from '../../services/scopes.js';
import { assertSchoolRefs } from '../../services/tenantRefs.js';
import {
  alertUsers, notify, notifyLater, householdUserIdsForClasses, userIdsWithPermission, teacherUserIdsForClasses,
} from '../../services/notify.js';
import {
  approveSheet, ensureSheetForScope, requestCorrection, resolveTeacherForScope,
  saveDraft, submitSheet, recordEvent,
} from '../../services/marksWorkflow.js';

export const examRouter = Router();
examRouter.use(requireFeature('examinations'));
const uuidz = z.string().uuid();

const componentSchema = z.object({
  name: z.string().trim().min(1).max(64),
  weight_percent: z.coerce.number().min(0).max(100).default(100),
  maximum_marks: z.coerce.number().positive(),
  sort_order: z.coerce.number().int().min(0).optional(),
  is_required: z.boolean().default(true),
});

const scopeSchema = z.object({
  class_id: uuidz,
  section_id: uuidz.nullable().optional(),
  subject_id: uuidz,
  teacher_id: uuidz.nullable().optional(),
  total_marks: z.coerce.number().min(1).default(100),
  exam_date: z.string().trim().max(20).nullable().optional(),
  instructions: z.string().trim().max(1000).nullable().optional(),
  components: z.array(componentSchema).optional(),
});

function validateComponents(scope) {
  const components = scope.components || [];
  if (!components.length) return;
  const names = new Set();
  for (const component of components) {
    const key = component.name.trim().toLowerCase();
    if (names.has(key)) throw new ApiError(422, `Assessment component "${component.name}" is duplicated in this scope`);
    names.add(key);
  }
  const sum = components.reduce((total, component) => total + Number(component.maximum_marks || 0), 0);
  if (Math.abs(sum - Number(scope.total_marks)) > 0.01) {
    throw new ApiError(422, `Component maximums (${sum}) must add up to the total maximum marks (${scope.total_marks})`);
  }
}

// Create an examination together with its class/section/subject scopes, flexible assessment
// components, grading scale, deadline and instructions. The workflow sheet is created in the
// same operation so marks entry never depends on a later background job.
examRouter.post('/', requirePermission('examinations.create'), async (req, res, next) => {
  let exam = null;
  try {
    const body = z.object({
      name: z.string().trim().min(2).max(120),
      examination_type_id: uuidz.nullable().optional(),
      academic_year_id: uuidz.nullable().optional(),
      term_id: uuidz.nullable().optional(),
      grading_scale_id: uuidz.nullable().optional(),
      submission_deadline: z.string().trim().max(40).nullable().optional(),
      instructions: z.string().trim().max(2000).nullable().optional(),
      scopes: z.array(scopeSchema).min(1),
      status: z.enum(['draft', 'scheduled', 'in_progress', 'completed']).default('draft'),
    }).parse(req.body);

    for (const scope of body.scopes) validateComponents(scope);

    const supabase = requireDb();
    const sectionIds = body.scopes.map((scope) => scope.section_id).filter(Boolean);
    const teacherIds = body.scopes.map((scope) => scope.teacher_id).filter(Boolean);
    await assertSchoolRefs(req.auth.schoolId, {
      examination_type_id: body.examination_type_id,
      academic_year_id: body.academic_year_id,
      term_id: body.term_id,
      grading_scale_id: body.grading_scale_id,
      class_ids: body.scopes.map((scope) => scope.class_id),
      subject_ids: body.scopes.map((scope) => scope.subject_id),
      section_ids: sectionIds,
      teacher_ids: teacherIds,
    }, {
      examination_type_id: 'examination_types', academic_year_id: 'academic_years', term_id: 'terms',
      grading_scale_id: 'grade_scales', class_ids: 'classes', subject_ids: 'subjects',
      section_ids: 'sections', teacher_ids: 'school_users',
    });

    if (sectionIds.length) {
      const { data: sections, error } = await supabase.from('sections')
        .select('id, class_id').eq('school_id', req.auth.schoolId).in('id', sectionIds);
      if (error) throw new ApiError(500, error.message);
      const sectionClass = new Map((sections || []).map((section) => [section.id, section.class_id]));
      for (const scope of body.scopes) {
        if (scope.section_id && sectionClass.get(scope.section_id) !== scope.class_id) {
          throw new ApiError(422, 'The selected section does not belong to the selected class');
        }
      }
    }

    const { data: inserted, error } = await supabase.from('examinations').insert({
      school_id: req.auth.schoolId,
      examination_type_id: body.examination_type_id || null,
      academic_year_id: body.academic_year_id || null,
      term_id: body.term_id || null,
      grading_scale_id: body.grading_scale_id || null,
      submission_deadline: body.submission_deadline || null,
      instructions: body.instructions || null,
      name: body.name,
      status: body.status,
    }).select().single();
    if (error) throw new ApiError(500, error.message);
    exam = inserted;

    for (const scope of body.scopes) {
      const teacherId = scope.teacher_id || await resolveTeacherForScope(supabase, req.auth.schoolId, {
        classId: scope.class_id,
        sectionId: scope.section_id || null,
        subjectId: scope.subject_id,
        academicYearId: body.academic_year_id || null,
      });
      const { data: ecs, error: scopeError } = await supabase.from('exam_class_subjects').insert({
        school_id: req.auth.schoolId,
        examination_id: exam.id,
        class_id: scope.class_id,
        section_id: scope.section_id || null,
        subject_id: scope.subject_id,
        teacher_id: teacherId || null,
        total_marks: scope.total_marks,
        exam_date: scope.exam_date || null,
        instructions: scope.instructions || null,
      }).select().single();
      if (scopeError) throw new ApiError(scopeError.code === '23505' ? 409 : 500, scopeError.message);

      const components = scope.components || [];
      if (components.length) {
        const rows = components.map((component, index) => ({
          school_id: req.auth.schoolId,
          exam_class_subject_id: ecs.id,
          name: component.name,
          weight_percent: component.weight_percent,
          maximum_marks: component.maximum_marks,
          sort_order: component.sort_order ?? index,
          is_required: component.is_required !== false,
        }));
        const { error: componentError } = await supabase.from('examination_components').insert(rows);
        if (componentError) throw new ApiError(500, componentError.message);
      }

      await ensureSheetForScope(supabase, req.auth.schoolId, ecs, exam);
    }

    await audit(req, {
      module: 'examinations', action: 'created', recordId: exam.id, summary: exam.name,
      metadata: { scopes: body.scopes.length, status: body.status, deadline: body.submission_deadline || null },
    });
    res.status(201).json({ data: exam });
  } catch (error) {
    // Supabase does not expose a cross-statement transaction through the JS client. Compensate
    // if a later scope fails so a half-configured examination is never left behind.
    if (exam) {
      try {
        const supabase = requireDb();
        await supabase.from('examinations').delete().eq('id', exam.id).eq('school_id', req.auth.schoolId);
      } catch { /* best effort */ }
    }
    next(error);
  }
});

// Compatibility endpoint for older clients. All writes now go through the controlled sheet.
examRouter.post('/marks/bulk', requirePermission('marks.create', 'marks.edit'), async (req, res, next) => {
  try {
    const body = z.object({
      exam_class_subject_id: uuidz,
      component_id: uuidz.nullable().optional(),
      entries: z.array(z.object({
        student_id: uuidz,
        marks_obtained: z.union([z.number(), z.string(), z.null()]),
        maximum_marks: z.coerce.number().min(1).optional(),
      })).min(1),
    }).parse(req.body);
    const supabase = requireDb();
    const { data: ecs } = await supabase.from('exam_class_subjects')
      .select('*, examinations(id, name, status, submission_deadline, academic_year_id, grading_scale_id)')
      .eq('id', body.exam_class_subject_id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!ecs) throw new ApiError(404, 'Examination subject not found');
    if (ecs.examinations?.status === 'archived') throw new ApiError(403, 'Marks are locked: examination archived');
    const sheet = await ensureSheetForScope(supabase, req.auth.schoolId, ecs, ecs.examinations);
    const data = await saveDraft(supabase, req.auth, sheet.id, {
      entries: body.entries.map((entry) => ({
        student_id: entry.student_id,
        component_id: body.component_id || null,
        marks_obtained: entry.marks_obtained,
      })),
    });
    await audit(req, {
      module: 'marks', action: 'created', recordId: sheet.id,
      summary: `${data.saved} entries saved to draft`,
      metadata: { saved: data.saved, removed: data.removed },
    });
    res.json({ data: { saved: data.saved, rejected: 0, sheet_id: sheet.id } });
  } catch (e) { next(e); }
});

// Compatibility submit. Delegates to the one-time versioned submission service.
examRouter.post('/marks/submit', requirePermission('marks.submit'), async (req, res, next) => {
  try {
    const { exam_class_subject_id } = z.object({ exam_class_subject_id: uuidz }).parse(req.body);
    const supabase = requireDb();
    const { data: ecs } = await supabase.from('exam_class_subjects')
      .select('*, examinations(id, name, status, submission_deadline, academic_year_id, grading_scale_id)')
      .eq('id', exam_class_subject_id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!ecs) throw new ApiError(404, 'Not found');
    const sheet = await ensureSheetForScope(supabase, req.auth.schoolId, ecs, ecs.examinations);
    const data = await submitSheet(supabase, req.auth, sheet.id, { confirm: true });
    await audit(req, {
      module: 'results', action: 'submitted', recordId: sheet.id,
      summary: `Submitted ${data.summary?.completed_students || 0} students for review`,
      metadata: { version: data.version, status: data.status },
    });
    res.json({ data: { submitted: data.summary?.completed_students || 0, sheet_id: sheet.id, version: data.version } });
  } catch (e) { next(e); }
});

// Compatibility review endpoint. New UI uses /examinations/workflow/sheets/:id/approve.
examRouter.post('/results/:approvalId/review', requirePermission('results.approve', 'results.reject', 'results.manage'), async (req, res, next) => {
  try {
    const { action, reason } = z.object({ action: z.enum(['approve', 'reject']), reason: z.string().max(500).optional() }).parse(req.body);
    const supabase = requireDb();
    const { data: ap } = await supabase.from('result_approvals').select('*')
      .eq('id', req.params.approvalId).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!ap) throw new ApiError(404, 'Approval not found');
    if (!ap.marks_sheet_id) {
      throw new ApiError(409, 'This legacy approval has no marks sheet. Use the current Results Management screen.');
    }
    const data = action === 'approve'
      ? await approveSheet(supabase, req.auth, ap.marks_sheet_id, { reason })
      : await requestCorrection(supabase, req.auth, ap.marks_sheet_id, { reason: reason || 'Correction requested by reviewer' });
    await audit(req, {
      module: 'results', action: action === 'approve' ? 'approve' : 'request_correction',
      recordId: ap.marks_sheet_id, summary: `Result approval ${action}`,
      metadata: { reason: reason || null },
    });
    res.json({ data: { ok: true, sheet: data.sheet } });
  } catch (e) { next(e); }
});

// Publish an examination only after every marks sheet has been approved. Teacher submission
// and administrator approval never publish results; publication is this separate action.
examRouter.post('/:id/publish', requirePermission('results.publish'), async (req, res, next) => {
  try {
    const supabase = requireDb();
    const { data: exam } = await supabase.from('examinations').select('*')
      .eq('id', req.params.id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!exam) throw new ApiError(404, 'Examination not found');
    if (exam.status === 'archived') throw new ApiError(409, 'An archived examination cannot be published');
    if (exam.status === 'published') throw new ApiError(409, 'This examination has already been published');

    const { data: sheets } = await supabase.from('marks_sheets').select('*')
      .eq('examination_id', exam.id).eq('school_id', req.auth.schoolId);
    if (!sheets?.length) throw new ApiError(409, 'This examination has no marks sheets to publish');
    const notApproved = sheets.filter((sheet) => !['approved', 'published'].includes(sheet.status));
    if (notApproved.length) {
      throw new ApiError(409, `All results must be approved before publication. ${notApproved.length} sheet(s) are still pending.`);
    }

    // Legacy queue rows without a sheet must also be approved.
    const { data: pending } = await supabase.from('result_approvals').select('id')
      .eq('examination_id', exam.id).eq('school_id', req.auth.schoolId)
      .eq('status', 'pending').is('marks_sheet_id', null);
    if (pending?.length) throw new ApiError(409, 'All results must be reviewed before publication');

    const now = new Date().toISOString();
    const { data, error } = await supabase.from('examinations').update({
      status: 'published', published_at: now, published_by: req.auth.userId,
    }).eq('id', exam.id).eq('school_id', req.auth.schoolId).select().single();
    if (error) throw new ApiError(500, error.message);

    for (const sheet of sheets || []) {
      if (sheet.status === 'approved') {
        await supabase.from('marks_sheets').update({
          status: 'published', published_by: req.auth.userId, published_at: now,
        }).eq('id', sheet.id).eq('school_id', req.auth.schoolId);
        await recordEvent(supabase, req.auth, sheet, 'published', { version: sheet.version });
      }
    }
    await supabase.from('result_approvals').update({ published_at: now })
      .eq('examination_id', exam.id).eq('school_id', req.auth.schoolId);
    await supabase.from('marks').update({ approval_status: 'approved' })
      .eq('examination_id', exam.id).eq('school_id', req.auth.schoolId);

    await audit(req, {
      module: 'results', action: 'published', recordId: exam.id,
      summary: `Published ${exam.name}`, metadata: { sheets: (sheets || []).length },
    });
    alertUsers(req, async (supabase, schoolId) => {
      const { data: scoped } = await supabase.from('exam_class_subjects').select('class_id')
        .eq('examination_id', exam.id).eq('school_id', schoolId).limit(500);
      const classIds = [...new Set((scoped || []).map((row) => row.class_id).filter(Boolean))];
      const households = await householdUserIdsForClasses(supabase, schoolId, classIds);
      const teachers = await teacherUserIdsForClasses(supabase, schoolId, classIds);
      return [...new Set([...households, ...teachers])].filter((id) => id && id !== req.auth.userId);
    }, {
      category: 'results',
      title: `Results published: ${exam.name}`,
      body: 'The report card for this examination is ready to view.',
    });
    res.json({ data });
  } catch (e) { next(e); }
});

// Report card (computed): per-subject totals, grade, class rank
examRouter.get('/report-card', requirePermission('results.view', 'marks.view'), async (req, res, next) => {
  try {
    const { examination_id, student_id } = z.object({
      examination_id: uuidz, student_id: uuidz,
    }).parse(req.query);
    const supabase = requireDb();
    const { data: exam } = await supabase.from('examinations').select('*')
      .eq('id', examination_id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (!exam) throw new ApiError(404, 'Examination not found');
    // Students/parents may only see published results, and only for a student linked to them.
    const personal = ['student', 'parent'].some((r) => req.auth.roles.includes(r))
      && !['school_admin', 'principal', 'teacher'].some((r) => req.auth.roles.includes(r));
    if (personal) {
      if (exam.status !== 'published') throw new ApiError(403, 'Results are not published yet');
      const visible = await visibleStudentIds(req.auth);
      if (!visible || !visible.includes(student_id)) {
        throw new ApiError(403, 'You can only view results for your own student record');
      }
    }

    const { data: subjects } = await supabase.from('marks').select('subject_id, subjects(name), marks_obtained, maximum_marks, approval_status')
      .eq('examination_id', exam.id).eq('student_id', student_id).eq('school_id', req.auth.schoolId);
    const perSubject = {};
    for (const m of subjects || []) {
      if (personal && m.approval_status !== 'approved') continue;
      const key = m.subject_id;
      const s = (perSubject[key] ||= { name: m.subjects?.name, obtained: 0, maximum: 0 });
      s.obtained += Number(m.marks_obtained); s.maximum += Number(m.maximum_marks);
    }
    const list = Object.values(perSubject);
    const totalObt = list.reduce((x, s) => x + s.obtained, 0);
    const totalMax = list.reduce((x, s) => x + s.maximum, 0);
    const percent = totalMax ? (totalObt / totalMax) * 100 : 0;
    const { data: ranges } = await supabase.from('grade_ranges').select('*').eq('school_id', req.auth.schoolId);
    const grade = (ranges || []).find((g) => percent >= Number(g.min_percent) && percent <= Number(g.max_percent));
    // Class rank
    let rank = null, classSize = null, className = null;
    const { data: student } = await supabase.from('students').select('class_id')
      .eq('id', student_id).eq('school_id', req.auth.schoolId).maybeSingle();
    if (student?.class_id) {
      const { data: cls } = await supabase.from('classes').select('name')
        .eq('id', student.class_id).eq('school_id', req.auth.schoolId).maybeSingle();
      className = cls?.name || null;
      let rankQuery = supabase.from('marks')
        .select('student_id, marks_obtained, maximum_marks')
        .eq('examination_id', exam.id).eq('class_id', student.class_id).eq('school_id', req.auth.schoolId);
      if (personal) rankQuery = rankQuery.eq('approval_status', 'approved');
      const { data: allMarks } = await rankQuery;
      const totals = {};
      for (const m of allMarks || []) {
        const t = (totals[m.student_id] ||= { o: 0, x: 0 });
        t.o += Number(m.marks_obtained); t.x += Number(m.maximum_marks);
      }
      const arr = Object.entries(totals).map(([sid, t]) => ({ sid, pct: t.x ? (t.o / t.x) * 100 : 0 }))
        .sort((a, b) => b.pct - a.pct);
      classSize = arr.length;
      rank = arr.findIndex((x) => x.sid === student_id) + 1 || null;
    }
    res.json({
      data: {
        examination: { id: exam.id, name: exam.name, status: exam.status },
        student_id: student_id, subjects: list,
        total_obtained: totalObt, total_maximum: totalMax,
        percent: Math.round(percent * 10) / 10,
        grade: grade?.grade_label || null, remark: grade?.remark || null,
        class_rank: rank, class_size: classSize, class_name: className,
      },
    });
  } catch (e) { next(e); }
});
