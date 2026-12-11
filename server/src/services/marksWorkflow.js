import { ApiError } from '../middleware/error.js';
import { notify, notifyLater, userIdsWithPermission } from './notify.js';
import { attachStudentPhotos } from './studentPhotos.js';

/**
 * Examination marks workflow.
 *
 * A marks sheet is the controlled envelope around the marks of one examination /
 * class / section / subject. Teachers can save drafts, archive unfinished work and
 * submit once. Submission increments the version and writes an immutable snapshot.
 * Only an administrator with results.manage / results.approve can reopen it.
 *
 * The API is the only writer. Database triggers and RLS add a second lock so a
 * browser cannot edit a submitted sheet through the generic marks resource.
 */

export const EDITABLE_STATUSES = ['not_started', 'draft', 'correction_requested', 'reopened'];
export const SUBMITTABLE_STATUSES = ['draft', 'correction_requested', 'reopened'];
export const REVIEW_STATUSES = ['submitted', 'under_review', 'resubmitted'];
export const LOCKED_STATUSES = ['submitted', 'under_review', 'resubmitted', 'approved', 'published'];
export const ARCHIVABLE_STATUSES = ['not_started', 'draft', 'correction_requested', 'reopened'];

const UUID_NIL = '00000000-0000-0000-0000-000000000000';

export function hasReviewPermission(auth) {
  return Boolean(auth?.isSuperAdmin
    || auth?.permissions?.has('results.approve')
    || auth?.permissions?.has('results.manage')
    || auth?.permissions?.has('results.publish'));
}

export function hasPublishPermission(auth) {
  return Boolean(auth?.isSuperAdmin || auth?.permissions?.has('results.publish'));
}

// Reading the whole school's results is a wider grant than approving them. A
// vice-principal or a custom results viewer may see every sheet without gaining
// the approve/reopen buttons that hasReviewPermission controls.
export function hasResultsViewPermission(auth) {
  return Boolean(auth?.isSuperAdmin
    || auth?.permissions?.has('results.view')
    || auth?.permissions?.has('examinations.manage'));
}

export function isTeacherAccount(auth) {
  return Boolean(auth?.roles?.includes('teacher'));
}

function examIsClosed(sheet) {
  return ['published', 'archived'].includes(sheet?.examinations?.status);
}

function assertExamOpen(sheet) {
  if (examIsClosed(sheet)) {
    throw new ApiError(409, 'This examination is closed. Published or archived results cannot be edited.');
  }
}

function scopeMatches(scopes, sheet) {
  return scopes.some((scope) => scope.class_id === sheet.class_id
    && scope.subject_id === sheet.subject_id
    && (scope.section_id == null || scope.section_id === sheet.section_id));
}

/** All class/subject pairs a teacher may enter marks for. */
export async function teacherScopeKeys(supabase, schoolId, userId) {
  const [{ data: classSubjects }, { data: assignments }, { data: pubLessons }] = await Promise.all([
    supabase.from('class_subjects')
      .select('class_id, section_id, subject_id, academic_year_id')
      .eq('school_id', schoolId).eq('teacher_id', userId).eq('status', 'active')
      .limit(1000),
    supabase.from('teacher_assignments')
      .select('class_id, subject_id')
      .eq('school_id', schoolId).eq('school_user_id', userId)
      .limit(1000),
    supabase.from('timetable_lessons')
      .select('class_id, section_id, subject_id, timetables!inner(status)')
      .eq('school_id', schoolId).eq('teacher_id', userId).eq('timetables.status', 'published')
      .limit(2000),
  ]);
  const scopes = [];
  for (const row of classSubjects || []) {
    if (row.class_id && row.subject_id) {
      scopes.push({ class_id: row.class_id, section_id: row.section_id || null, subject_id: row.subject_id });
    }
  }
  for (const row of assignments || []) {
    if (row.class_id && row.subject_id) {
      scopes.push({ class_id: row.class_id, section_id: null, subject_id: row.subject_id });
    }
  }
  for (const row of pubLessons || []) {
    if (row.class_id && row.subject_id) {
      scopes.push({ class_id: row.class_id, section_id: row.section_id || null, subject_id: row.subject_id });
    }
  }
  return scopes;
}

export async function teacherCanAccessSheet(supabase, auth, sheet) {
  if (!auth || auth.type !== 'school') return false;
  if (sheet.teacher_id === auth.userId) return true;
  if (!isTeacherAccount(auth)) return false;
  const scopes = await teacherScopeKeys(supabase, auth.schoolId, auth.userId);
  return scopeMatches(scopes, sheet);
}

export function canViewSheet(auth, teacherAccess) {
  return Boolean(teacherAccess || hasReviewPermission(auth) || hasResultsViewPermission(auth)
    || auth?.roles?.includes('school_admin'));
}

export async function resolveTeacherForScope(supabase, schoolId, { classId, sectionId, subjectId, academicYearId }) {
  let query = supabase.from('class_subjects')
    .select('teacher_id, section_id, created_at')
    .eq('school_id', schoolId).eq('class_id', classId).eq('subject_id', subjectId)
    .eq('status', 'active').not('teacher_id', 'is', null);
  if (academicYearId) query = query.or(`academic_year_id.eq.${academicYearId},academic_year_id.is.null`);
  const { data: classSubjects } = await query.limit(20);
  const ranked = (classSubjects || []).sort((a, b) => {
    const exactA = sectionId && a.section_id === sectionId ? 1 : 0;
    const exactB = sectionId && b.section_id === sectionId ? 1 : 0;
    if (exactA !== exactB) return exactB - exactA;
    const classWideA = a.section_id == null ? 1 : 0;
    const classWideB = b.section_id == null ? 1 : 0;
    if (classWideA !== classWideB) return classWideB - classWideA;
    return String(b.created_at || '').localeCompare(String(a.created_at || ''));
  });
  if (ranked[0]?.teacher_id) return ranked[0].teacher_id;

  const { data: assignments } = await supabase.from('teacher_assignments')
    .select('school_user_id')
    .eq('school_id', schoolId).eq('class_id', classId).eq('subject_id', subjectId)
    .limit(1);
  return assignments?.[0]?.school_user_id || null;
}

async function countRoster(supabase, schoolId, sheetLike) {
  let query = supabase.from('students').select('id', { count: 'exact', head: true })
    .eq('school_id', schoolId).eq('class_id', sheetLike.class_id).eq('status', 'active');
  if (sheetLike.section_id) query = query.eq('section_id', sheetLike.section_id);
  const { count, error } = await query;
  if (error) throw new ApiError(500, error.message);
  return count || 0;
}

/**
 * Create the controlled sheet if it is missing (legacy scopes, or a newly assigned
 * teacher). The unique scope index makes this safe under concurrent requests.
 */
export async function ensureSheetForScope(supabase, schoolId, scope, exam) {
  let existingQuery = supabase.from('marks_sheets').select('*')
    .eq('school_id', schoolId).eq('exam_class_subject_id', scope.id);
  existingQuery = scope.section_id ? existingQuery.eq('section_id', scope.section_id) : existingQuery.is('section_id', null);
  const { data: existing } = await existingQuery.maybeSingle();
  if (existing) return existing;
  assertExamOpen({ examinations: exam });

  const teacherId = scope.teacher_id
    || await resolveTeacherForScope(supabase, schoolId, {
      classId: scope.class_id, sectionId: scope.section_id, subjectId: scope.subject_id,
      academicYearId: exam?.academic_year_id || null,
    });
  const totalStudents = await countRoster(supabase, schoolId, scope);
  const { data: marksCount } = await supabase.from('marks').select('id', { count: 'exact', head: true })
    .eq('school_id', schoolId).eq('exam_class_subject_id', scope.id);
  const row = {
    school_id: schoolId,
    examination_id: scope.examination_id,
    exam_class_subject_id: scope.id,
    class_id: scope.class_id,
    section_id: scope.section_id || null,
    subject_id: scope.subject_id,
    academic_year_id: exam?.academic_year_id || null,
    teacher_id: teacherId,
    status: marksCount ? 'draft' : 'not_started',
    total_students: totalStudents,
    completed_students: 0,
  };
  const { data, error } = await supabase.from('marks_sheets').insert(row).select().single();
  if (!error) return data;
  if (error.code === '23505' || /duplicate/i.test(error.message || '')) {
    let retry = supabase.from('marks_sheets').select('*')
      .eq('school_id', schoolId).eq('exam_class_subject_id', scope.id);
    retry = scope.section_id ? retry.eq('section_id', scope.section_id) : retry.is('section_id', null);
    const { data: found } = await retry.maybeSingle();
    if (found) return found;
  }
  throw new ApiError(500, error.message);
}

async function fetchSheetRow(supabase, schoolId, sheetId) {
  const { data, error } = await supabase.from('marks_sheets')
    .select('*, examinations(id, name, status, instructions, submission_deadline, grading_scale_id, academic_year_id, academic_years(name)), classes(name), sections(name), subjects(name), exam_class_subjects(total_marks)')
    .eq('id', sheetId).eq('school_id', schoolId).maybeSingle();
  if (error) throw new ApiError(500, error.message);
  if (!data) throw new ApiError(404, 'Marks sheet not found');
  return data;
}

async function fetchComponents(supabase, schoolId, examClassSubjectId) {
  const { data, error } = await supabase.from('examination_components')
    .select('*').eq('school_id', schoolId).eq('exam_class_subject_id', examClassSubjectId)
    .order('sort_order', { ascending: true }).order('name', { ascending: true });
  if (error) throw new ApiError(500, error.message);
  return data || [];
}

async function fetchRoster(supabase, schoolId, sheet) {
  let query = supabase.from('students')
    .select('id, user_id, admission_number, full_name, class_id, section_id, academic_year_id, photo_url, updated_at, status')
    .eq('school_id', schoolId).eq('class_id', sheet.class_id).eq('status', 'active');
  if (sheet.section_id) query = query.eq('section_id', sheet.section_id);
  const { data, error } = await query.order('full_name', { ascending: true });
  if (error) throw new ApiError(500, error.message);
  return attachStudentPhotos(supabase, schoolId, data || []);
}

async function fetchMarks(supabase, schoolId, sheetId) {
  const { data, error } = await supabase.from('marks').select('*')
    .eq('school_id', schoolId).eq('marks_sheet_id', sheetId)
    .order('created_at', { ascending: true });
  if (error) throw new ApiError(500, error.message);
  return data || [];
}

async function fetchGradeRanges(supabase, schoolId, exam) {
  let scaleId = exam?.grading_scale_id || null;
  if (!scaleId) {
    const { data: scale } = await supabase.from('grade_scales').select('id')
      .eq('school_id', schoolId).eq('is_default', true).maybeSingle();
    scaleId = scale?.id || null;
  }
  if (!scaleId) return [];
  const { data } = await supabase.from('grade_ranges').select('*')
    .eq('school_id', schoolId).eq('grade_scale_id', scaleId)
    .order('min_percent', { ascending: false });
  return data || [];
}

function gradeFor(ranges, percent) {
  if (!Number.isFinite(percent)) return null;
  return (ranges || []).find((range) => percent >= Number(range.min_percent) && percent <= Number(range.max_percent)) || null;
}

function markKey(studentId, componentId) {
  return `${studentId}:${componentId || 'total'}`;
}

export function computeStudentRows({ sheet, components, roster, marks, ranges }) {
  const componentList = components || [];
  const requiredComponents = componentList.filter((c) => c.is_required !== false);
  const expectedComponents = requiredComponents.length ? requiredComponents : componentList;
  const totalMax = componentList.length
    ? componentList.reduce((sum, c) => sum + Number(c.maximum_marks || 0), 0)
    : Number(sheet?.exam_class_subjects?.total_marks || 100);
  const remarks = sheet?.student_remarks || {};
  const markMap = new Map();
  for (const mark of marks || []) markMap.set(markKey(mark.student_id, mark.component_id), mark);

  const rows = (roster || []).map((student) => {
    const componentMarks = componentList.length
      ? componentList.map((component) => {
        const mark = markMap.get(markKey(student.id, component.id));
        return {
          component_id: component.id,
          component_name: component.name,
          maximum_marks: Number(component.maximum_marks || 0),
          marks_obtained: mark?.marks_obtained ?? null,
          mark_id: mark?.id || null,
          remarks: mark?.remarks || '',
        };
      })
      : [{
        component_id: null,
        component_name: 'Total',
        maximum_marks: totalMax,
        marks_obtained: markMap.get(markKey(student.id, null))?.marks_obtained ?? null,
        mark_id: markMap.get(markKey(student.id, null))?.id || null,
        remarks: markMap.get(markKey(student.id, null))?.remarks || '',
      }];

    const entered = componentMarks.filter((m) => m.marks_obtained !== null && m.marks_obtained !== undefined && m.marks_obtained !== '');
    const missing = expectedComponents.length
      ? expectedComponents.filter((component) => {
        const mark = markMap.get(markKey(student.id, component.id));
        return !mark || mark.marks_obtained === null || mark.marks_obtained === undefined || mark.marks_obtained === '';
      }).length
      : (entered.length ? 0 : 1);
    const obtained = entered.reduce((sum, m) => sum + Number(m.marks_obtained || 0), 0);
    const percent = totalMax ? (obtained / totalMax) * 100 : 0;
    const grade = gradeFor(ranges, percent);
    const complete = missing === 0 && entered.length > 0;
    return {
      ...student,
      marks: componentMarks,
      marks_entered: entered.length,
      missing_count: missing,
      total_obtained: Math.round(obtained * 100) / 100,
      total_maximum: Math.round(totalMax * 100) / 100,
      percentage: Math.round(percent * 10) / 10,
      grade: grade?.grade_label || null,
      grade_remark: grade?.remark || null,
      remarks: remarks[student.id] || '',
      entry_status: complete ? 'complete' : (entered.length ? 'partial' : 'missing'),
      complete,
    };
  });

  const completedStudents = rows.filter((row) => row.complete).length;
  const enteredMarks = rows.reduce((sum, row) => sum + row.marks_entered, 0);
  const expectedMarks = rows.length * (expectedComponents.length || 1);
  const scored = rows.filter((row) => row.marks_entered > 0);
  const averagePercent = scored.length
    ? scored.reduce((sum, row) => sum + row.percentage, 0) / scored.length
    : 0;

  return {
    rows,
    summary: {
      total_students: rows.length,
      completed_students: completedStudents,
      missing_students: rows.length - completedStudents,
      entered_marks: enteredMarks,
      expected_marks: expectedMarks,
      missing_marks: Math.max(0, expectedMarks - enteredMarks),
      completion_percent: rows.length ? Math.round((completedStudents / rows.length) * 1000) / 10 : 0,
      average_percent: Math.round(averagePercent * 10) / 10,
      total_maximum: Math.round(totalMax * 100) / 100,
    },
  };
}

function rowFromSheet(sheet, teacherNames) {
  const summary = {
    total_students: sheet.total_students || 0,
    completed_students: sheet.completed_students || 0,
  };
  return {
    id: sheet.id,
    examination_id: sheet.examination_id,
    exam_class_subject_id: sheet.exam_class_subject_id,
    class_id: sheet.class_id,
    section_id: sheet.section_id,
    subject_id: sheet.subject_id,
    teacher_id: sheet.teacher_id,
    status: sheet.status,
    version: sheet.version,
    total_students: sheet.total_students || 0,
    completed_students: sheet.completed_students || 0,
    completion_percent: summary.total_students
      ? Math.round((summary.completed_students / summary.total_students) * 1000) / 10
      : 0,
    submitted_at: sheet.submitted_at,
    approved_at: sheet.approved_at,
    reopened_at: sheet.reopened_at,
    updated_at: sheet.updated_at,
    examination_name: sheet.examinations?.name || 'Examination',
    examination_status: sheet.examinations?.status || null,
    academic_year_id: sheet.examinations?.academic_year_id || null,
    academic_year_name: sheet.examinations?.academic_years?.name || null,
    submission_deadline: sheet.examinations?.submission_deadline || null,
    class_name: sheet.classes?.name || null,
    section_name: sheet.sections?.name || null,
    subject_name: sheet.subjects?.name || null,
    teacher_name: teacherNames.get(sheet.teacher_id) || null,
    total_marks: Number(sheet.exam_class_subjects?.total_marks || 100),
  };
}

async function teacherNamesFor(supabase, schoolId, rows) {
  const ids = [...new Set((rows || []).map((row) => row.teacher_id).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  const { data } = await supabase.from('school_users').select('id, full_name')
    .eq('school_id', schoolId).in('id', ids);
  for (const person of data || []) map.set(person.id, person.full_name);
  return map;
}

function summaryFromSheets(sheets, expected = null) {
  const count = (statuses) => sheets.filter((s) => statuses.includes(s.status)).length;
  const approved = count(['approved']);
  const published = count(['published']);
  const submitted = count(REVIEW_STATUSES);
  const draft = count(['not_started', 'draft', 'archived_draft']);
  const correction = count(['correction_requested', 'reopened']);
  const expectedTotal = expected ?? sheets.length;
  return {
    total_expected: expectedTotal,
    total_sheets: sheets.length,
    draft,
    submitted,
    awaiting_review: submitted,
    correction_requested: correction,
    approved,
    published,
    pending: Math.max(0, expectedTotal - submitted - approved - published - correction),
  };
}

function filterOptions(sheets) {
  const unique = (rows, key, valueKey) => {
    const seen = new Map();
    for (const row of rows) {
      if (row[key]) seen.set(row[key], row[valueKey]);
    }
    return [...seen.entries()].map(([id, name]) => ({ id, name }));
  };
  return {
    examinations: unique(sheets, 'examination_id', 'examination_name'),
    academic_years: unique(sheets, 'academic_year_id', 'academic_year_name'),
    classes: unique(sheets, 'class_id', 'class_name'),
    sections: unique(sheets, 'section_id', 'section_name'),
    subjects: unique(sheets, 'subject_id', 'subject_name'),
    teachers: unique(sheets, 'teacher_id', 'teacher_name'),
  };
}

function matchesFilters(row, filters) {
  if (filters.examination_id && row.examination_id !== filters.examination_id) return false;
  if (filters.academic_year_id && row.academic_year_id !== filters.academic_year_id) return false;
  if (filters.class_id && row.class_id !== filters.class_id) return false;
  if (filters.section_id && row.section_id !== filters.section_id) return false;
  if (filters.subject_id && row.subject_id !== filters.subject_id) return false;
  if (filters.teacher_id && row.teacher_id !== filters.teacher_id) return false;
  if (filters.status && row.status !== filters.status) return false;
  return true;
}

export async function teacherOverview(supabase, auth) {
  const scopes = await teacherScopeKeys(supabase, auth.schoolId, auth.userId);
  const { data: scopeRows, error: scopeError } = await supabase.from('exam_class_subjects')
    .select('*, examinations(id, name, status, submission_deadline, academic_year_id, academic_years(name)), classes(name), sections(name), subjects(name)')
    .eq('school_id', auth.schoolId).limit(2000);
  if (scopeError) throw new ApiError(500, scopeError.message);

  const assignedScopes = (scopeRows || []).filter((scope) => !['archived', 'published'].includes(scope.examinations?.status)
    && scopes.some((key) => key.class_id === scope.class_id && key.subject_id === scope.subject_id
      && (key.section_id == null || key.section_id === scope.section_id)));

  for (const scope of assignedScopes) {
    await ensureSheetForScope(supabase, auth.schoolId, scope, scope.examinations);
  }

  const { data: sheetRows, error } = await supabase.from('marks_sheets')
    .select('*, examinations(id, name, status, submission_deadline, academic_year_id, academic_years(name)), classes(name), sections(name), subjects(name), exam_class_subjects(total_marks)')
    .eq('school_id', auth.schoolId).limit(2000)
    .order('updated_at', { ascending: false });
  if (error) throw new ApiError(500, error.message);

  const visible = (sheetRows || []).filter((sheet) => sheet.teacher_id === auth.userId || scopeMatches(scopes, sheet));
  const teacherNames = await teacherNamesFor(supabase, auth.schoolId, visible);
  const rows = visible.map((sheet) => rowFromSheet(sheet, teacherNames));

  return {
    mode: 'teacher',
    teacher: { id: auth.userId, name: auth.fullName },
    summary: summaryFromSheets(rows, rows.length),
    filters: filterOptions(rows),
    sheets: rows,
  };
}

export async function adminOverview(supabase, auth, filters = {}) {
  if (!hasReviewPermission(auth) && !hasResultsViewPermission(auth) && !auth?.roles?.includes('school_admin')) {
    throw new ApiError(403, 'Examination administrator access required');
  }
  const [{ data: sheetRows, error }, { count: expectedCount }] = await Promise.all([
    supabase.from('marks_sheets')
      .select('*, examinations(id, name, status, submission_deadline, academic_year_id, academic_years(name)), classes(name), sections(name), subjects(name), exam_class_subjects(total_marks)')
      .eq('school_id', auth.schoolId).limit(3000)
      .order('updated_at', { ascending: false }),
    supabase.from('exam_class_subjects').select('id', { count: 'exact', head: true }).eq('school_id', auth.schoolId),
  ]);
  if (error) throw new ApiError(500, error.message);

  const teacherNames = await teacherNamesFor(supabase, auth.schoolId, sheetRows || []);
  const allRows = (sheetRows || []).map((sheet) => rowFromSheet(sheet, teacherNames));
  const filtered = allRows.filter((row) => matchesFilters(row, filters));

  const examMap = new Map();
  for (const row of allRows) {
    const exam = examMap.get(row.examination_id) || {
      id: row.examination_id, name: row.examination_name, status: row.examination_status,
      academic_year_name: row.academic_year_name, total_sheets: 0, submitted: 0, approved: 0,
      published: 0, pending: 0,
    };
    exam.total_sheets += 1;
    if (REVIEW_STATUSES.includes(row.status)) exam.submitted += 1;
    if (row.status === 'approved') exam.approved += 1;
    if (row.status === 'published') exam.published += 1;
    if (!['submitted', 'under_review', 'resubmitted', 'approved', 'published'].includes(row.status)) exam.pending += 1;
    examMap.set(row.examination_id, exam);
  }
  const examinations = [...examMap.values()].map((exam) => ({
    ...exam,
    ready_to_publish: exam.total_sheets > 0
      && exam.approved + exam.published === exam.total_sheets
      && exam.status !== 'published',
  }));

  return {
    mode: 'admin',
    summary: summaryFromSheets(allRows, expectedCount || allRows.length),
    filters: filterOptions(allRows),
    sheets: filtered,
    examinations,
  };
}

export async function loadSheetDetail(supabase, auth, sheetId) {
  const sheet = await fetchSheetRow(supabase, auth.schoolId, sheetId);
  const teacherAccess = await teacherCanAccessSheet(supabase, auth, sheet);
  if (!canViewSheet(auth, teacherAccess)) throw new ApiError(403, 'You do not have access to this marks sheet');

  const [components, roster, marks, ranges, events, versions] = await Promise.all([
    fetchComponents(supabase, auth.schoolId, sheet.exam_class_subject_id),
    fetchRoster(supabase, auth.schoolId, sheet),
    fetchMarks(supabase, auth.schoolId, sheet.id),
    fetchGradeRanges(supabase, auth.schoolId, sheet.examinations),
    supabase.from('marks_sheet_events').select('*, school_users(full_name)')
      .eq('school_id', auth.schoolId).eq('marks_sheet_id', sheet.id)
      .order('created_at', { ascending: false }).limit(50),
    supabase.from('marks_sheet_versions').select('id, version, status, submitted_by, submitted_at, created_by, reason, created_at')
      .eq('school_id', auth.schoolId).eq('marks_sheet_id', sheet.id)
      .order('version', { ascending: false }).limit(20),
  ]);

  const computed = computeStudentRows({ sheet, components, roster, marks, ranges });
  const reviewer = hasReviewPermission(auth);
  const examOpen = !examIsClosed(sheet);
  const editable = examOpen && EDITABLE_STATUSES.includes(sheet.status);
  const canEdit = teacherAccess && editable;
  const canSubmit = teacherAccess && examOpen && SUBMITTABLE_STATUSES.includes(sheet.status)
    && computed.summary.entered_marks > 0;
  const canArchive = teacherAccess && examOpen && ARCHIVABLE_STATUSES.includes(sheet.status);
  const canRestore = teacherAccess && examOpen && sheet.status === 'archived_draft';
  const ownSubmission = sheet.submitted_by === auth.userId || sheet.teacher_id === auth.userId;
  const canReview = reviewer && examOpen && REVIEW_STATUSES.includes(sheet.status);
  const canApprove = reviewer && examOpen && REVIEW_STATUSES.includes(sheet.status) && !ownSubmission;
  const canReopen = reviewer && examOpen
    && ['submitted', 'under_review', 'resubmitted', 'approved'].includes(sheet.status)
    && !ownSubmission;
  const canPublish = hasPublishPermission(auth) && examOpen && sheet.status === 'approved';

  return {
    sheet: {
      ...sheet,
      examination_name: sheet.examinations?.name || 'Examination',
      examination_status: sheet.examinations?.status || null,
      academic_year_name: sheet.examinations?.academic_years?.name || null,
      class_name: sheet.classes?.name || null,
      section_name: sheet.sections?.name || null,
      subject_name: sheet.subjects?.name || null,
      total_marks: Number(sheet.exam_class_subjects?.total_marks || 100),
      instructions: sheet.examinations?.instructions || null,
      submission_deadline: sheet.examinations?.submission_deadline || null,
    },
    components: components.length ? components : [{
      id: null, name: 'Total', maximum_marks: Number(sheet.exam_class_subjects?.total_marks || 100),
      weight_percent: 100, sort_order: 0, is_required: true, synthetic: true,
    }],
    students: computed.rows,
    grade_ranges: ranges,
    summary: computed.summary,
    events: events.data || [],
    versions: versions.data || [],
    permissions: {
      teacher_access: teacherAccess,
      can_view: true,
      can_edit: canEdit,
      can_save_draft: canEdit,
      can_submit: canSubmit,
      can_archive: canArchive,
      can_restore: canRestore,
      can_review: canReview,
      can_approve: canApprove,
      can_reopen: canReopen,
      can_publish: canPublish,
      locked: LOCKED_STATUSES.includes(sheet.status),
    },
  };
}

export async function requireSheetForEdit(supabase, auth, sheetId) {
  const sheet = await fetchSheetRow(supabase, auth.schoolId, sheetId);
  assertExamOpen(sheet);
  if (!EDITABLE_STATUSES.includes(sheet.status)) {
    throw new ApiError(409, 'This marks sheet is locked. Only an authorized administrator can reopen it.');
  }
  const teacherAccess = await teacherCanAccessSheet(supabase, auth, sheet);
  if (!teacherAccess) throw new ApiError(403, 'You may only enter marks for your assigned class, section and subject');
  return sheet;
}

export async function saveDraft(supabase, auth, sheetId, body) {
  const sheet = await requireSheetForEdit(supabase, auth, sheetId);
  const [components, roster, existingMarks] = await Promise.all([
    fetchComponents(supabase, auth.schoolId, sheet.exam_class_subject_id),
    fetchRoster(supabase, auth.schoolId, sheet),
    fetchMarks(supabase, auth.schoolId, sheet.id),
  ]);
  const rosterById = new Map(roster.map((student) => [student.id, student]));
  const componentsById = new Map(components.map((component) => [component.id, component]));
  const entries = Array.isArray(body.entries) ? body.entries : [];
  const errors = [];
  const normalized = [];

  for (const entry of entries) {
    if (!rosterById.has(entry.student_id)) {
      errors.push({ field: 'student_id', message: 'Student is not enrolled in this class/section' });
      continue;
    }
    if (components.length) {
      if (!entry.component_id || !componentsById.has(entry.component_id)) {
        errors.push({ field: 'component_id', message: 'Assessment component does not belong to this marks sheet' });
        continue;
      }
    } else if (entry.component_id) {
      errors.push({ field: 'component_id', message: 'This examination has no separate assessment components' });
      continue;
    }
    const raw = entry.marks_obtained;
    const empty = raw === null || raw === undefined || String(raw).trim() === '';
    const maximum = components.length
      ? Number(componentsById.get(entry.component_id)?.maximum_marks || 0)
      : Number(sheet.exam_class_subjects?.total_marks || 100);
    const value = empty ? null : Number(String(raw).trim());
    if (!empty && (!Number.isFinite(value) || value < 0 || value > maximum)) {
      errors.push({ field: 'marks_obtained', message: `Marks must be between 0 and ${maximum}` });
      continue;
    }
    normalized.push({
      student_id: entry.student_id,
      component_id: components.length ? entry.component_id : null,
      marks_obtained: empty ? null : value,
      remarks: entry.remarks ?? null,
      maximum_marks: maximum,
    });
  }
  if (errors.length) throw new ApiError(422, 'Validation failed', errors);

  // A client retry may repeat an entry. Keep the last value for each student/component
  // so a batched upsert never affects the same row twice.
  const deduped = [...new Map(normalized.map((entry) => [markKey(entry.student_id, entry.component_id), entry])).values()];
  const existingByKey = new Map(existingMarks.map((mark) => [markKey(mark.student_id, mark.component_id), mark]));
  const toRemove = [];
  const toUpdate = [];
  const toInsert = [];
  for (const entry of deduped) {
    const key = markKey(entry.student_id, entry.component_id);
    const existing = existingByKey.get(key);
    if (entry.marks_obtained === null) {
      if (existing) toRemove.push(existing.id);
      continue;
    }
    const payload = {
      school_id: auth.schoolId,
      examination_id: sheet.examination_id,
      exam_class_subject_id: sheet.exam_class_subject_id,
      marks_sheet_id: sheet.id,
      component_id: entry.component_id,
      student_id: entry.student_id,
      subject_id: sheet.subject_id,
      class_id: sheet.class_id,
      section_id: sheet.section_id,
      marks_obtained: entry.marks_obtained,
      maximum_marks: entry.maximum_marks,
      remarks: entry.remarks,
      entered_by: auth.userId,
      updated_by: auth.userId,
      approval_status: 'draft',
    };
    if (existing) toUpdate.push({ id: existing.id, ...payload });
    else toInsert.push(payload);
  }

  // Batch writes keep a full class sheet to a handful of requests instead of one
  // request per student/component, which otherwise makes a 200-student class time out.
  if (toRemove.length) {
    const { error } = await supabase.from('marks').delete()
      .eq('school_id', auth.schoolId).in('id', toRemove);
    if (error) throw new ApiError(500, error.message);
  }
  if (toUpdate.length) {
    const { error } = await supabase.from('marks').upsert(toUpdate, { onConflict: 'id' });
    if (error) throw new ApiError(500, error.message);
  }
  if (toInsert.length) {
    const { error } = await supabase.from('marks').insert(toInsert);
    if (error) throw new ApiError(500, error.message);
  }
  const saved = toUpdate.length + toInsert.length;
  const removed = toRemove.length;

  const remarks = { ...(sheet.student_remarks || {}) };
  if (body.remarks && typeof body.remarks === 'object') {
    for (const [studentId, value] of Object.entries(body.remarks)) {
      if (!rosterById.has(studentId)) continue;
      const text = String(value ?? '').trim().slice(0, 500);
      if (text) remarks[studentId] = text;
      else delete remarks[studentId];
    }
  }

  const freshMarks = await fetchMarks(supabase, auth.schoolId, sheet.id);
  const computed = computeStudentRows({ sheet: { ...sheet, student_remarks: remarks }, components, roster, marks: freshMarks, ranges: [] });
  const nextStatus = sheet.status === 'not_started' && computed.summary.entered_marks > 0 ? 'draft' : sheet.status;
  const { data: updated, error: updateError } = await supabase.from('marks_sheets').update({
    status: nextStatus,
    total_students: computed.summary.total_students,
    completed_students: computed.summary.completed_students,
    student_remarks: remarks,
    // A legacy scope may not have had a teacher when its sheet was created. The
    // teacher who actually enters the marks becomes the notified owner.
    teacher_id: sheet.teacher_id || auth.userId,
  }).eq('id', sheet.id).eq('school_id', auth.schoolId).select().single();
  if (updateError) throw new ApiError(500, updateError.message);

  await recordEvent(supabase, auth, sheet, 'draft_saved', {
    version: sheet.version,
    metadata: { saved, removed, completed_students: computed.summary.completed_students, total_students: computed.summary.total_students },
  });

  return {
    saved,
    removed,
    summary: computed.summary,
    sheet: updated,
    message: 'Draft saved. You can return later without losing other students\' marks.',
  };
}

export async function archiveDraft(supabase, auth, sheetId) {
  const sheet = await requireSheetForEdit(supabase, auth, sheetId);
  if (!ARCHIVABLE_STATUSES.includes(sheet.status)) throw new ApiError(409, 'Only an unfinished draft can be archived');
  const { data, error } = await supabase.from('marks_sheets').update({ status: 'archived_draft' })
    .eq('id', sheet.id).eq('school_id', auth.schoolId).eq('status', sheet.status).select().single();
  if (error || !data) throw new ApiError(409, 'The sheet changed before it could be archived. Reload and try again.');
  await recordEvent(supabase, auth, sheet, 'draft_archived', { version: sheet.version });
  return { sheet: data, message: 'Draft archived. It is not submitted and is not visible as official results.' };
}

export async function restoreDraft(supabase, auth, sheetId) {
  const sheet = await fetchSheetRow(supabase, auth.schoolId, sheetId);
  assertExamOpen(sheet);
  if (sheet.status !== 'archived_draft') throw new ApiError(409, 'This sheet is not archived');
  const teacherAccess = await teacherCanAccessSheet(supabase, auth, sheet);
  if (!teacherAccess) throw new ApiError(403, 'You may only restore your own archived drafts');
  const { data, error } = await supabase.from('marks_sheets').update({ status: 'draft' })
    .eq('id', sheet.id).eq('school_id', auth.schoolId).eq('status', 'archived_draft').select().single();
  if (error || !data) throw new ApiError(409, 'The sheet changed before it could be restored. Reload and try again.');
  await recordEvent(supabase, auth, sheet, 'draft_restored', { version: sheet.version });
  return { sheet: data, message: 'Draft restored. You can continue editing.' };
}

async function buildSnapshot(supabase, auth, sheet, version, status, reason = null) {
  const [components, roster, marks, ranges] = await Promise.all([
    fetchComponents(supabase, auth.schoolId, sheet.exam_class_subject_id),
    fetchRoster(supabase, auth.schoolId, sheet),
    fetchMarks(supabase, auth.schoolId, sheet.id),
    fetchGradeRanges(supabase, auth.schoolId, sheet.examinations),
  ]);
  return {
    captured_at: new Date().toISOString(),
    sheet: {
      id: sheet.id, examination_id: sheet.examination_id, exam_class_subject_id: sheet.exam_class_subject_id,
      class_id: sheet.class_id, section_id: sheet.section_id, subject_id: sheet.subject_id,
      academic_year_id: sheet.academic_year_id, teacher_id: sheet.teacher_id, version,
    },
    components,
    students: roster,
    marks,
    grade_ranges: ranges,
    student_remarks: sheet.student_remarks || {},
    reason,
  };
}

async function ensureVersionSnapshot(supabase, auth, sheet, status, reason = null) {
  const version = Math.max(1, Number(sheet.version || 1));
  const { data: existing } = await supabase.from('marks_sheet_versions').select('id')
    .eq('school_id', auth.schoolId).eq('marks_sheet_id', sheet.id).eq('version', version).maybeSingle();
  if (existing) return existing;
  const snapshot = await buildSnapshot(supabase, auth, sheet, version, status, reason);
  const { data, error } = await supabase.from('marks_sheet_versions').insert({
    school_id: auth.schoolId, marks_sheet_id: sheet.id, version, status,
    snapshot, submitted_by: sheet.submitted_by || null, submitted_at: sheet.submitted_at || null,
    created_by: auth.userId, reason,
  }).select().single();
  if (error && error.code !== '23505') throw new ApiError(500, error.message);
  return data;
}

export async function submitSheet(supabase, auth, sheetId, body = {}) {
  if (body.confirm !== true) throw new ApiError(400, 'Confirm the final review before submitting results');
  const sheet = await fetchSheetRow(supabase, auth.schoolId, sheetId);
  assertExamOpen(sheet);
  if (!SUBMITTABLE_STATUSES.includes(sheet.status)) {
    throw new ApiError(409, 'This marks sheet has already been submitted or is locked. Duplicate submissions are not allowed.');
  }
  const teacherAccess = await teacherCanAccessSheet(supabase, auth, sheet);
  if (!teacherAccess) throw new ApiError(403, 'You may only submit marks for your assigned class, section and subject');
  const deadline = sheet.examinations?.submission_deadline ? new Date(sheet.examinations.submission_deadline) : null;
  if (deadline && Number.isFinite(deadline.getTime()) && deadline.getTime() < Date.now()) {
    throw new ApiError(409, 'The submission deadline has passed. Contact the examination administrator.');
  }

  const [components, roster, marks, ranges] = await Promise.all([
    fetchComponents(supabase, auth.schoolId, sheet.exam_class_subject_id),
    fetchRoster(supabase, auth.schoolId, sheet),
    fetchMarks(supabase, auth.schoolId, sheet.id),
    fetchGradeRanges(supabase, auth.schoolId, sheet.examinations),
  ]);
  if (!roster.length) throw new ApiError(400, 'This class/section has no active students to submit');
  const computed = computeStudentRows({ sheet, components, roster, marks, ranges });
  if (computed.summary.missing_marks > 0) {
    const missing = computed.rows
      .filter((row) => !row.complete)
      .map((row) => ({
        student_id: row.id, student_name: row.full_name, admission_number: row.admission_number,
        missing_count: row.missing_count,
      }));
    throw new ApiError(422, 'Complete every required assessment mark before submitting. Missing marks were found.', {
      missing,
      total_students: roster.length,
      completed_students: computed.summary.completed_students,
      incomplete_students: roster.length - computed.summary.completed_students,
      missing_marks: computed.summary.missing_marks,
    });
  }

  const nextVersion = Number(sheet.version || 0) + 1;
  const nextStatus = Number(sheet.version || 0) > 0 ? 'resubmitted' : 'submitted';
  const now = new Date().toISOString();
  const snapshot = await buildSnapshot(supabase, auth, sheet, nextVersion, nextStatus);
  const { data: updated, error } = await supabase.from('marks_sheets').update({
    status: nextStatus,
    version: nextVersion,
    total_students: roster.length,
    completed_students: computed.summary.completed_students,
    teacher_id: sheet.teacher_id || auth.userId,
    submitted_by: auth.userId,
    submitted_at: now,
    reviewed_by: null,
    reviewed_at: null,
    approved_by: null,
    approved_at: null,
    reopened_by: null,
    reopened_at: null,
    reopen_reason: null,
  }).eq('id', sheet.id).eq('school_id', auth.schoolId)
    .eq('status', sheet.status).eq('version', sheet.version)
    .select().single();
  if (error || !updated) {
    throw new ApiError(409, 'Another submission changed this sheet. Reload before trying again; no duplicate submission was created.');
  }

  const { error: versionError } = await supabase.from('marks_sheet_versions').insert({
    school_id: auth.schoolId, marks_sheet_id: sheet.id, version: nextVersion, status: nextStatus,
    snapshot, submitted_by: auth.userId, submitted_at: now, created_by: auth.userId,
  });
  if (versionError && versionError.code !== '23505') {
    // The sheet must not remain locked without its immutable version snapshot.
    await supabase.from('marks_sheets').update({
      status: sheet.status, version: sheet.version, submitted_by: sheet.submitted_by,
      submitted_at: sheet.submitted_at,
    }).eq('id', sheet.id).eq('school_id', auth.schoolId).eq('version', nextVersion);
    throw new ApiError(500, versionError.message);
  }

  await supabase.from('marks').update({ approval_status: 'submitted' })
    .eq('school_id', auth.schoolId).eq('marks_sheet_id', sheet.id);

  await syncApproval(supabase, auth.schoolId, sheet, {
    status: 'pending', submitted_by: auth.userId, version: nextVersion, submitted_at: now,
    reason: null, reviewed_by: null, approved_at: null,
  });

  await recordEvent(supabase, auth, sheet, nextStatus === 'resubmitted' ? 'resubmitted' : 'submitted', {
    version: nextVersion,
    metadata: {
      total_students: roster.length,
      completed_students: computed.summary.completed_students,
      average_percent: computed.summary.average_percent,
    },
  });

  notifyLater('marks submitted alert', async () => {
    const reviewers = [
      ...await userIdsWithPermission(supabase, auth.schoolId, 'results.approve'),
      ...await userIdsWithPermission(supabase, auth.schoolId, 'results.manage'),
    ].filter((id) => id && id !== auth.userId);
    return notify(supabase, [...new Set(reviewers)], {
      schoolId: auth.schoolId, category: 'results',
      title: `Marks submitted for review: ${sheet.examinations?.name || 'Examination'}`,
      body: [sheet.classes?.name, sheet.sections?.name, sheet.subjects?.name, `${roster.length} students`].filter(Boolean).join(' · '),
      link: `/m/results?sheet=${sheet.id}`,
    });
  }, null);

  return {
    sheet: updated,
    version: nextVersion,
    status: nextStatus,
    summary: computed.summary,
    message: 'Results submitted successfully. Editing is locked pending examination administrator approval.',
  };
}

async function syncApproval(supabase, schoolId, sheet, patch) {
  const { data: existing } = await supabase.from('result_approvals').select('id')
    .eq('school_id', schoolId).eq('marks_sheet_id', sheet.id).maybeSingle();
  if (existing) {
    const { error } = await supabase.from('result_approvals').update({
      ...patch,
      examination_id: sheet.examination_id,
      class_id: sheet.class_id,
      section_id: sheet.section_id,
      subject_id: sheet.subject_id,
      marks_sheet_id: sheet.id,
    }).eq('id', existing.id);
    if (error) throw new ApiError(500, error.message);
    return existing.id;
  }
  const { data, error } = await supabase.from('result_approvals').insert({
    school_id: schoolId,
    examination_id: sheet.examination_id,
    class_id: sheet.class_id,
    section_id: sheet.section_id,
    subject_id: sheet.subject_id,
    marks_sheet_id: sheet.id,
    ...patch,
  }).select('id').single();
  if (error) throw new ApiError(500, error.message);
  return data.id;
}

export async function startReview(supabase, auth, sheetId) {
  const sheet = await fetchSheetRow(supabase, auth.schoolId, sheetId);
  if (!hasReviewPermission(auth)) throw new ApiError(403, 'Examination administrator access required');
  assertExamOpen(sheet);
  if (!['submitted', 'resubmitted'].includes(sheet.status)) {
    return { sheet, message: 'This sheet is already under review or actioned.' };
  }
  const { data, error } = await supabase.from('marks_sheets').update({
    status: 'under_review', reviewed_by: auth.userId, reviewed_at: new Date().toISOString(),
  }).eq('id', sheet.id).eq('school_id', auth.schoolId).eq('status', sheet.status).select().single();
  if (error || !data) throw new ApiError(409, 'The sheet changed before review started. Reload and try again.');
  await recordEvent(supabase, auth, sheet, 'review_started', { version: sheet.version });
  return { sheet: data };
}

export async function approveSheet(supabase, auth, sheetId, body = {}) {
  const sheet = await fetchSheetRow(supabase, auth.schoolId, sheetId);
  if (!hasReviewPermission(auth)) throw new ApiError(403, 'Examination administrator access required');
  assertExamOpen(sheet);
  if (!REVIEW_STATUSES.includes(sheet.status)) throw new ApiError(409, 'Only a submitted sheet can be approved');
  if (sheet.teacher_id === auth.userId || sheet.submitted_by === auth.userId) {
    throw new ApiError(403, 'You cannot approve results you submitted or entered yourself');
  }
  const now = new Date().toISOString();
  const { data, error } = await supabase.from('marks_sheets').update({
    status: 'approved', reviewed_by: auth.userId, reviewed_at: now,
    approved_by: auth.userId, approved_at: now,
  }).eq('id', sheet.id).eq('school_id', auth.schoolId).eq('status', sheet.status).select().single();
  if (error || !data) throw new ApiError(409, 'The sheet changed before it could be approved. Reload and try again.');
  await supabase.from('marks').update({ approval_status: 'approved' })
    .eq('school_id', auth.schoolId).eq('marks_sheet_id', sheet.id);
  await syncApproval(supabase, auth.schoolId, sheet, {
    status: 'approved', reviewed_by: auth.userId, approved_at: now,
    reason: body.reason ? String(body.reason).slice(0, 500) : null,
  });
  await recordEvent(supabase, auth, sheet, 'approved', {
    version: sheet.version, reason: body.reason || null,
  });
  if (sheet.teacher_id) {
    notifyLater('marks approved alert', async () => notify(supabase, [sheet.teacher_id], {
      schoolId: auth.schoolId, category: 'results',
      title: `Results approved: ${sheet.examinations?.name || 'Examination'}`,
      body: [sheet.classes?.name, sheet.sections?.name, sheet.subjects?.name].filter(Boolean).join(' · '),
      link: `/m/marks?sheet=${sheet.id}`,
    }), null);
  }
  return { sheet: data, message: 'Results approved. Publication is a separate step.' };
}

async function reopenLike(supabase, auth, sheetId, { status, action, reason }) {
  const sheet = await fetchSheetRow(supabase, auth.schoolId, sheetId);
  if (!hasReviewPermission(auth)) throw new ApiError(403, 'Examination administrator access required');
  assertExamOpen(sheet);
  if (!['submitted', 'under_review', 'resubmitted', 'approved'].includes(sheet.status)) {
    throw new ApiError(409, 'Only a submitted or approved sheet can be reopened. Published results cannot be reopened.');
  }
  if (sheet.teacher_id === auth.userId || sheet.submitted_by === auth.userId) {
    throw new ApiError(403, 'You cannot reopen results you submitted or entered yourself');
  }
  const trimmed = String(reason || '').trim();
  if (trimmed.length < 5) throw new ApiError(422, 'Give a reason (at least 5 characters) for reopening or requesting corrections');

  await ensureVersionSnapshot(supabase, auth, sheet, sheet.status, trimmed);
  const now = new Date().toISOString();
  const { data, error } = await supabase.from('marks_sheets').update({
    status,
    reopened_by: auth.userId,
    reopened_at: now,
    reopen_reason: trimmed,
    reviewed_by: null,
    reviewed_at: null,
    approved_by: null,
    approved_at: null,
  }).eq('id', sheet.id).eq('school_id', auth.schoolId).eq('status', sheet.status).select().single();
  if (error || !data) throw new ApiError(409, 'The sheet changed before it could be reopened. Reload and try again.');

  await supabase.from('marks').update({ approval_status: status === 'correction_requested' ? 'rejected' : 'reopened' })
    .eq('school_id', auth.schoolId).eq('marks_sheet_id', sheet.id);
  await syncApproval(supabase, auth.schoolId, sheet, {
    status: status === 'correction_requested' ? 'rejected' : 'reopened',
    reviewed_by: auth.userId,
    reason: trimmed,
    reopened_at: now,
    reopen_reason: trimmed,
  });
  await recordEvent(supabase, auth, sheet, action, { version: sheet.version, reason: trimmed });
  if (sheet.teacher_id) {
    notifyLater(`${action} alert`, async () => notify(supabase, [sheet.teacher_id], {
      schoolId: auth.schoolId, category: 'results', priority: 'high',
      title: status === 'correction_requested'
        ? `Correction requested: ${sheet.examinations?.name || 'Examination'}`
        : `Results reopened: ${sheet.examinations?.name || 'Examination'}`,
      body: [sheet.classes?.name, sheet.sections?.name, sheet.subjects?.name, trimmed].filter(Boolean).join(' · '),
      link: `/m/marks?sheet=${sheet.id}`,
    }), null);
  }
  return {
    sheet: data,
    message: status === 'correction_requested'
      ? 'Correction requested. The teacher has been notified and can edit the sheet.'
      : 'Sheet reopened. The teacher has been notified and must resubmit after correction.',
  };
}

export function reopenSheet(supabase, auth, sheetId, body = {}) {
  return reopenLike(supabase, auth, sheetId, {
    status: 'reopened', action: 'reopened', reason: body.reason,
  });
}

export function requestCorrection(supabase, auth, sheetId, body = {}) {
  return reopenLike(supabase, auth, sheetId, {
    status: 'correction_requested', action: 'correction_requested', reason: body.reason,
  });
}

export async function recordEvent(supabase, auth, sheet, action, { reason = null, version = null, metadata = {} } = {}) {
  try {
    await supabase.from('marks_sheet_events').insert({
      school_id: auth.schoolId,
      marks_sheet_id: sheet.id,
      action,
      actor_id: auth.userId,
      reason,
      version: version ?? sheet.version ?? null,
      metadata,
    });
  } catch (error) {
    console.error('[marks-workflow] event failed', error?.message || error);
  }
}

export function emptySheetRow() {
  return {
    id: UUID_NIL, status: 'not_started', version: 0, total_students: 0, completed_students: 0,
  };
}
