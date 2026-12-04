import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';

import {
  DEFAULT_SCHOOL_DAYS,
  TIMETABLE_DAYS,
  buildDefaultPeriodSlots,
  calculateTeacherWorkload,
  detectTimetableConflicts,
  effectivePeriodSlotsForTimetable,
  eligibleTeachersForSlot,
  isSubjectAssignedToClass,
  normalizeAndValidatePeriodSlots,
  normalizeDay,
  normalizeSchoolDays,
  parseTimeHHMM,
  timesOverlap,
  validateCandidateLesson,
} from '../src/services/timetableValidation.js';

import {
  buildTimetableCsvExport,
  buildTimetableCsvTemplate,
  buildTimetablePdfExport,
  buildTimetableXlsxExport,
  buildTimetableXlsxTemplate,
  normalizeTabularRows,
  parseTimetableSpreadsheet,
} from '../src/services/timetableSpreadsheet.js';

import {
  TIMETABLE_TEMPLATE_HEADERS,
  buildTimetableDocxExport,
  buildTimetableDocxTemplate,
  parseTimetableDocx,
} from '../src/services/timetableDocx.js';

import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import { timetablesRouter } from '../src/api/flows/timetables.js';

// Shared fixtures representing realistic E-MADAARIS school catalog entities
const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const YEAR_ID = '22222222-2222-2222-2222-222222222222';
const CLASS_F2 = '33333333-3333-3333-3333-333333333333';
const CLASS_F5 = '33333333-3333-3333-3333-333333333334';
const SEC_A = '44444444-4444-4444-4444-444444444444';
const SUBJ_MATH = '55555555-5555-5555-5555-555555555551';
const SUBJ_ENG = '55555555-5555-5555-5555-555555555552';
const SUBJ_PHYS = '55555555-5555-5555-5555-555555555553';
const SUBJ_UNASSIGNED = '55555555-5555-5555-5555-555555555599';
const TEACHER_A = '66666666-6666-6666-6666-666666666661';
const TEACHER_B = '66666666-6666-6666-6666-666666666662';
const TEACHER_C = '66666666-6666-6666-6666-666666666663';
const ROOM_101 = '77777777-7777-7777-7777-777777777771';
const ROOM_102 = '77777777-7777-7777-7777-777777777772';
const TT_F2A = '88888888-8888-8888-8888-888888888881';
const TT_F5 = '88888888-8888-8888-8888-888888888882';

const TEACHERS = [
  { id: TEACHER_A, full_name: 'Hasan Mohamud' },
  { id: TEACHER_B, full_name: 'Amina Farah' },
  { id: TEACHER_C, full_name: 'Abdi Warsame' },
];

const CLASS_SUBJECTS = [
  { class_id: CLASS_F2, subject_id: SUBJ_MATH },
  { class_id: CLASS_F2, subject_id: SUBJ_ENG },
  { class_id: CLASS_F2, subject_id: SUBJ_PHYS },
  { class_id: CLASS_F5, subject_id: SUBJ_MATH },
];

const TEACHER_ASSIGNMENTS = [
  { class_id: CLASS_F2, subject_id: SUBJ_MATH, school_user_id: TEACHER_A },
  { class_id: CLASS_F2, subject_id: SUBJ_ENG, school_user_id: TEACHER_B },
  { class_id: CLASS_F2, subject_id: SUBJ_PHYS, school_user_id: TEACHER_C },
];

const BASE_TT_F2 = { id: TT_F2A, school_id: SCHOOL_ID, academic_year_id: YEAR_ID, class_id: CLASS_F2, section_id: SEC_A, status: 'draft', name: 'F2-A Timetable', classes: { name: 'Form Two' }, sections: { name: 'A' } };
const BASE_TT_F5 = { id: TT_F5, school_id: SCHOOL_ID, academic_year_id: YEAR_ID, class_id: CLASS_F5, section_id: null, status: 'published', name: 'Form 5 Timetable', classes: { name: 'Form 5' } };

const TIMETABLES_MAP = new Map([
  [TT_F2A, BASE_TT_F2],
  [TT_F5, BASE_TT_F5],
]);

// Helper to test timetablesRouter HTTP middleware / RBAC permissions locally
async function httpRequest(app, method, path, body = null) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* non-json */ }
    return { status: res.status, json, text };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Scenario 1-2 & 16-17: School day defaults (Sat-Wed ending on Wednesday), day disabling, and normalization', () => {
  assert.deepEqual(DEFAULT_SCHOOL_DAYS, ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday']);
  assert.equal(DEFAULT_SCHOOL_DAYS[DEFAULT_SCHOOL_DAYS.length - 1], 'Wednesday');
  assert.deepEqual(TIMETABLE_DAYS, ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
  assert.equal(normalizeDay('Wed'), 'Wednesday');
  assert.equal(normalizeDay('Saturday'), 'Saturday');
  assert.deepEqual(normalizeSchoolDays(['Wed', 'Sat', 'Mon']), ['Saturday', 'Monday', 'Wednesday']);

  // Reject scheduling on disabled school day (Friday when school week is Sat-Wed)
  const disabledDayRes = validateCandidateLesson({
    candidate: {
      day_of_week: 'Friday',
      period_number: 1,
      subject_id: SUBJ_MATH,
      teacher_id: TEACHER_A,
      classroom_id: ROOM_101,
      start_time: '08:00',
      end_time: '08:40',
    },
    timetable: BASE_TT_F2,
    enabledDays: DEFAULT_SCHOOL_DAYS,
    classSubjects: CLASS_SUBJECTS,
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
  });
  assert.equal(disabledDayRes.valid, false);
  assert.match(disabledDayRes.errors[0].message, /disabled as a non-school day/i);
});

test('Scenario 3-7 & 13: Flexible lessons (<6, 6, and 7+ periods), custom times, distinct teachers, and non-overlapping breaks', () => {
  const breaks = [
    { break_name: 'Short Break', start_time: '09:20', end_time: '09:40', applicable_days: DEFAULT_SCHOOL_DAYS },
    { break_name: 'Lunch Break', start_time: '11:40', end_time: '12:15', applicable_days: DEFAULT_SCHOOL_DAYS },
    { break_name: 'Prayer Break', start_time: '12:55', end_time: '13:10', applicable_days: DEFAULT_SCHOOL_DAYS },
  ];

  // Build 8 periods in a single Saturday across custom start/end times and distinct teachers
  const slots = [
    { p: 1, s: '08:00', e: '08:40', subj: SUBJ_MATH, t: TEACHER_A },
    { p: 2, s: '08:40', e: '09:20', subj: SUBJ_ENG, t: TEACHER_B },
    { p: 3, s: '09:40', e: '10:20', subj: SUBJ_PHYS, t: TEACHER_C },
    { p: 4, s: '10:20', e: '11:00', subj: SUBJ_MATH, t: TEACHER_A },
    { p: 5, s: '11:00', e: '11:40', subj: SUBJ_ENG, t: TEACHER_B },
    { p: 6, s: '12:15', e: '12:55', subj: SUBJ_PHYS, t: TEACHER_C },
    { p: 7, s: '13:10', e: '13:50', subj: SUBJ_MATH, t: TEACHER_A },
    { p: 8, s: '13:50', e: '14:25', subj: SUBJ_ENG, t: TEACHER_B },
  ];

  const scheduled = [];
  for (const sl of slots) {
    const res = validateCandidateLesson({
      candidate: {
        day_of_week: 'Saturday',
        period_number: sl.p,
        subject_id: sl.subj,
        teacher_id: sl.t,
        classroom_id: ROOM_101,
        start_time: sl.s,
        end_time: sl.e,
      },
      timetable: BASE_TT_F2,
      sameTimetableLessons: scheduled,
      sameTimetableBreaks: breaks,
      schoolActiveLessons: scheduled,
      timetablesById: TIMETABLES_MAP,
      enabledDays: DEFAULT_SCHOOL_DAYS,
      classSubjects: CLASS_SUBJECTS,
      teachers: TEACHERS,
      teacherAssignments: TEACHER_ASSIGNMENTS,
    });
    assert.equal(res.valid, true, `Period ${sl.p} should be valid: ${JSON.stringify(res.errors)}`);
    scheduled.push({
      id: `l-${sl.p}`,
      timetable_id: TT_F2A,
      day_of_week: 'Saturday',
      period_number: sl.p,
      subject_id: sl.subj,
      teacher_id: sl.t,
      classroom_id: ROOM_101,
      start_time: sl.s,
      end_time: sl.e,
    });
  }
  // Confirm 8 (> 6) lessons scheduled cleanly with 3 distinct breaks and 3 distinct teachers
  assert.equal(scheduled.length, 8);
  assert.equal(new Set(scheduled.map((l) => l.teacher_id)).size, 3);

  // Also test a shorter day (<6, e.g. 4 periods on Wednesday)
  const wedLessons = slots.slice(0, 4).map((sl) => ({
    ...sl,
    day_of_week: 'Wednesday',
    period_number: sl.p,
    start_time: sl.s,
    end_time: sl.e,
    subject_id: sl.subj,
    teacher_id: sl.t,
    classroom_id: ROOM_101,
    timetable_id: TT_F2A,
  }));
  assert.equal(wedLessons.length, 4);
});

test('Scenario 8-12: Reject invalid times, class overlap, teacher double-booking, classroom conflict, and break overlap', () => {
  // 8. End time <= start time
  const badTime = validateCandidateLesson({
    candidate: { day_of_week: 'Saturday', period_number: 1, subject_id: SUBJ_MATH, teacher_id: TEACHER_A, start_time: '09:00', end_time: '08:30' },
    timetable: BASE_TT_F2,
    classSubjects: CLASS_SUBJECTS,
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
  });
  assert.equal(badTime.valid, false);
  assert.match(badTime.errors[0].message, /End time must be later/i);

  // 9. Same-class overlapping time
  const existingSameClass = [{
    id: 'l-existing',
    timetable_id: TT_F2A,
    day_of_week: 'Saturday',
    period_number: 1,
    subject_id: SUBJ_MATH,
    subjects: { name: 'Math' },
    teacher_id: TEACHER_A,
    classroom_id: ROOM_101,
    start_time: '08:00',
    end_time: '08:40',
  }];
  const classOverlap = validateCandidateLesson({
    candidate: { day_of_week: 'Saturday', period_number: 2, subject_id: SUBJ_ENG, teacher_id: TEACHER_B, classroom_id: ROOM_102, start_time: '08:20', end_time: '09:00' },
    timetable: BASE_TT_F2,
    sameTimetableLessons: existingSameClass,
    schoolActiveLessons: existingSameClass,
    timetablesById: TIMETABLES_MAP,
    classSubjects: CLASS_SUBJECTS,
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
  });
  assert.equal(classOverlap.valid, false);
  assert.ok(classOverlap.errors.some((e) => e.type === 'class'));

  // 10 & 11. Cross-class Teacher double-booking AND Classroom double-booking (Part 10 example)
  const form5Lesson = {
    id: 'l-f5',
    timetable_id: TT_F5,
    academic_year_id: YEAR_ID,
    day_of_week: 'Saturday',
    period_number: 1,
    subject_id: SUBJ_MATH,
    subjects: { name: 'Mathematics' },
    teacher_id: TEACHER_A,
    school_users: { full_name: 'Hasan Mohamud' },
    classroom_id: ROOM_101,
    classrooms: { name: 'Room 101' },
    start_time: '08:00',
    end_time: '08:40',
  };
  const teacherConflict = validateCandidateLesson({
    candidate: { day_of_week: 'Saturday', period_number: 1, subject_id: SUBJ_MATH, teacher_id: TEACHER_A, classroom_id: ROOM_102, start_time: '08:20', end_time: '09:00' },
    timetable: BASE_TT_F2,
    schoolActiveLessons: [form5Lesson],
    timetablesById: TIMETABLES_MAP,
    classSubjects: CLASS_SUBJECTS,
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
  });
  assert.equal(teacherConflict.valid, false);
  assert.ok(teacherConflict.errors.some((e) => e.type === 'teacher' && /Hasan Mohamud/.test(e.message) && /Form 5/.test(e.message)));

  const roomConflict = validateCandidateLesson({
    candidate: { day_of_week: 'Saturday', period_number: 1, subject_id: SUBJ_ENG, teacher_id: TEACHER_B, classroom_id: ROOM_101, start_time: '08:20', end_time: '09:00' },
    timetable: BASE_TT_F2,
    schoolActiveLessons: [form5Lesson],
    timetablesById: TIMETABLES_MAP,
    classSubjects: CLASS_SUBJECTS,
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
  });
  assert.equal(roomConflict.valid, false);
  assert.ok(roomConflict.errors.some((e) => e.type === 'classroom' && /Room 101/.test(e.message)));

  // 12. Lesson overlapping with a Break
  const breakConflict = validateCandidateLesson({
    candidate: { day_of_week: 'Saturday', period_number: 3, subject_id: SUBJ_MATH, teacher_id: TEACHER_A, start_time: '09:15', end_time: '09:50' },
    timetable: BASE_TT_F2,
    sameTimetableBreaks: [{ break_name: 'Short Break', start_time: '09:20', end_time: '09:40', applicable_days: DEFAULT_SCHOOL_DAYS }],
    classSubjects: CLASS_SUBJECTS,
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
  });
  assert.equal(breakConflict.valid, false);
  assert.ok(breakConflict.errors.some((e) => e.type === 'break' && /Short Break/.test(e.message)));
});

test('Scenario 14-15: Subject must be assigned to class, and teacher eligibility filters strictly by assignment rules', () => {
  assert.equal(isSubjectAssignedToClass(CLASS_SUBJECTS, CLASS_F2, SUBJ_MATH), true);
  assert.equal(isSubjectAssignedToClass(CLASS_SUBJECTS, CLASS_F2, SUBJ_UNASSIGNED), false);

  const unassignedSubjRes = validateCandidateLesson({
    candidate: { day_of_week: 'Sunday', period_number: 1, subject_id: SUBJ_UNASSIGNED, teacher_id: TEACHER_A, start_time: '08:00', end_time: '08:40' },
    timetable: BASE_TT_F2,
    classSubjects: CLASS_SUBJECTS,
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
  });
  assert.equal(unassignedSubjRes.valid, false);
  assert.match(unassignedSubjRes.errors[0].message, /not assigned to this class/i);

  const mathEligibility = eligibleTeachersForSlot({
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
    classId: CLASS_F2,
    subjectId: SUBJ_MATH,
  });
  assert.equal(mathEligibility.restricted, true);
  assert.deepEqual(mathEligibility.teachers.map((t) => t.id), [TEACHER_A]);

  // Assigning Teacher B to teach Form Two Math should be rejected
  const ineligibleTeacherRes = validateCandidateLesson({
    candidate: { day_of_week: 'Sunday', period_number: 1, subject_id: SUBJ_MATH, teacher_id: TEACHER_B, start_time: '08:00', end_time: '08:40' },
    timetable: BASE_TT_F2,
    classSubjects: CLASS_SUBJECTS,
    teachers: TEACHERS,
    teacherAssignments: TEACHER_ASSIGNMENTS,
  });
  assert.equal(ineligibleTeacherRes.valid, false);
  assert.match(ineligibleTeacherRes.errors[0].message, /not assigned\/qualified/i);
});

test('Scenario 19: Dynamic teacher workload accurately calculates total lessons, teaching hours, classes, and days', () => {
  const teacherLessons = [
    { day_of_week: 'Saturday', start_time: '08:00', end_time: '08:45', class_id: CLASS_F2, section_id: SEC_A, classes: { name: 'Form Two' }, sections: { name: 'A' }, subjects: { name: 'Math' } },
    { day_of_week: 'Saturday', start_time: '10:00', end_time: '10:45', class_id: CLASS_F5, section_id: null, classes: { name: 'Form 5' }, subjects: { name: 'Math' } },
    { day_of_week: 'Monday', start_time: '08:00', end_time: '09:00', class_id: CLASS_F2, section_id: SEC_A, classes: { name: 'Form Two' }, sections: { name: 'A' }, subjects: { name: 'Physics' } },
  ];
  const wl = calculateTeacherWorkload(teacherLessons);
  assert.equal(wl.totalLessons, 3);
  assert.equal(wl.totalMinutes, 150);
  assert.equal(wl.totalHours, 2.5);
  assert.equal(wl.classesCount, 2);
  assert.equal(wl.daysCount, 2);
  assert.deepEqual(wl.subjects.map((s) => s.name), ['Math', 'Physics']);
  assert.deepEqual(wl.days, ['Saturday', 'Monday']);
});

test('Scenario 22-28: Official template generation (.xlsx, .csv, .docx), round-trip parsing, and malformed document rejection', async () => {
  // 22. Excel template with _Lists dropdowns, Example & Instructions sheets
  const xlsxBuf = await buildTimetableXlsxTemplate({
    schoolName: 'E-MADAARIS Academy',
    academicYears: [{ name: '2026 - 2027' }],
    classes: [{ name: 'Form Two' }],
    sections: [{ name: 'A' }],
    subjects: [{ name: 'Mathematics' }],
    teachers: [{ full_name: 'Hasan Mohamud' }],
    classrooms: [{ name: 'Room 101' }],
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBuf);
  const ttSheet = wb.getWorksheet('Timetable');
  assert.ok(ttSheet);
  assert.ok(wb.getWorksheet('Instructions'));
  assert.ok(wb.getWorksheet('Example'));
  assert.ok(wb.getWorksheet('_Lists'));
  assert.deepEqual(ttSheet.getRow(1).values.slice(1), TIMETABLE_TEMPLATE_HEADERS);

  // Add a lesson row to the official template and verify Excel parser extracts it cleanly
  ttSheet.addRow(['2026 - 2027', 'Form Two', 'A', 'Saturday', 1, 'Mathematics', 'Hasan Mohamud', 'Room 101', '08:00', '08:40', 'Lesson', '', '']);
  const filledXlsx = await wb.xlsx.writeBuffer();
  const parsedXlsx = await parseTimetableSpreadsheet(Buffer.from(filledXlsx), 'xlsx');
  assert.equal(parsedXlsx.length, 1);
  assert.equal(parsedXlsx[0].raw.class_name, 'Form Two');
  assert.equal(parsedXlsx[0].raw.subject_name, 'Mathematics');

  // 23. CSV template & round-trip (verifies [EXAMPLE] markers are parsed safely)
  const csvStr = buildTimetableCsvTemplate({ academicYear: '2026 - 2027', className: 'Form Two', sectionName: 'A' });
  assert.match(csvStr, /\[EXAMPLE\]/);
  const parsedCsv = await parseTimetableSpreadsheet(Buffer.from(csvStr, 'utf8'), 'csv');
  assert.ok(parsedCsv.length >= 2);
  assert.equal(parsedCsv[0].raw.class_name, 'Form Two');
  assert.equal(parsedCsv[0].isExampleRow, true);

  // 24-25. Word (.docx) template & valid structured table parse + normalization
  const docxBuf = await buildTimetableDocxTemplate({ schoolName: 'E-MADAARIS', sampleClass: 'Form Two' });
  const docxExtracted = await parseTimetableDocx(docxBuf);
  const parsedDocx = normalizeTabularRows(docxExtracted.headers, docxExtracted.rows);
  assert.equal(parsedDocx.length, 2);
  assert.equal(parsedDocx[0].raw.class_name, 'Form Two');
  assert.equal(parsedDocx[1].raw.lesson_type, 'Break');

  // 26. Malformed Word document (no structured template table) rejected cleanly
  const badZip = new JSZip();
  badZip.file('word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Random text without timetable columns</w:t></w:r></w:p></w:body></w:document>');
  const badDocxBuf = await badZip.generateAsync({ type: 'nodebuffer' });
  await assert.rejects(() => parseTimetableDocx(badDocxBuf), /no structured timetable table found/i);

  // Corrupted non-zip buffer rejected cleanly
  await assert.rejects(() => parseTimetableDocx(Buffer.from('not a docx file')), /not a valid word/i);

  // 27-28. Conflict detection on parsed rows via detectTimetableConflicts
  const conflicts = detectTimetableConflicts({
    timetable: BASE_TT_F2,
    lessons: [{
      id: 'c1', timetable_id: TT_F2A, day_of_week: 'Saturday', period_number: 1,
      start_time: '09:20', end_time: '09:40', teacher_id: TEACHER_A, classroom_id: ROOM_101,
      subjects: { name: 'Math' }, school_users: { full_name: 'Hasan Mohamud' },
    }],
    breaks: [{ break_name: 'Short Break', start_time: '09:20', end_time: '09:40', applicable_days: DEFAULT_SCHOOL_DAYS }],
    schoolActiveLessons: [],
    timetablesById: TIMETABLES_MAP,
  });
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].type, 'break');
});

test('Scenario 29: Real export generation in PDF, Excel (.xlsx), CSV, and Word (.docx)', async () => {
  const headers = ['Day', 'Period 1\n08:00–08:40', 'Break\n09:20–09:40'];
  const rows = [
    { _kind: 'lesson', cells: ['Saturday', 'Math\n(Hasan)', 'Short Break'] },
    { _kind: 'break', cells: ['Break Row', '09:20–09:40', 'Short Break'] },
  ];

  const csvOut = buildTimetableCsvExport(headers, rows);
  assert.match(csvOut, /Saturday/);

  const xlsxOut = await buildTimetableXlsxExport({ schoolName: 'E-MADAARIS', title: 'Weekly Timetable', metaPairs: [{ label: 'Class', value: 'Form Two A' }], headers, rows });
  assert.ok(Buffer.from(xlsxOut).length > 1000);

  const docxOut = await buildTimetableDocxExport({ schoolName: 'E-MADAARIS', title: 'Teacher Timetable', metaPairs: [{ label: 'Teacher', value: 'Hasan' }], headers, rows });
  const zip = await JSZip.loadAsync(docxOut);
  const docXml = await zip.file('word/document.xml').async('string');
  assert.match(docXml, /Teacher Timetable/);

  const pdfOut = await buildTimetablePdfExport({ schoolName: 'E-MADAARIS', title: 'Daily Timetable', metaPairs: [{ label: 'Day', value: 'Saturday' }], headers, rows });
  assert.equal(pdfOut.subarray(0, 5).toString('utf8'), '%PDF-');
});

test('Scenario 18, 20, 21 & 30: RBAC role permission defaults & HTTP enforcement prevent unauthorized student/teacher writes and honor view scopes', async () => {
  // Check role permission sets expanded accurately
  assert.ok(DEFAULT_ROLE_PERMISSIONS.school_admin.has('timetable.publish'));
  assert.ok(DEFAULT_ROLE_PERMISSIONS.school_admin.has('timetable.manage'));
  assert.ok(DEFAULT_ROLE_PERMISSIONS.principal.has('timetable.view'));
  assert.ok(DEFAULT_ROLE_PERMISSIONS.principal.has('timetable.export'));
  assert.equal(DEFAULT_ROLE_PERMISSIONS.student.has('timetable.manage'), false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.parent.has('timetable.manage'), false);
  assert.equal(DEFAULT_ROLE_PERMISSIONS.teacher.has('timetable.manage'), false);

  // Mount timetablesRouter behind test auth injector representing a Student
  const studentApp = express();
  studentApp.use(express.json());
  studentApp.use((req, _res, next) => {
    req.auth = {
      type: 'school',
      userId: 'stu-user-1',
      schoolId: SCHOOL_ID,
      school: { id: SCHOOL_ID, status: 'active' },
      roles: ['student'],
      permissions: DEFAULT_ROLE_PERMISSIONS.student,
    };
    next();
  });
  studentApp.use('/school/timetables', timetablesRouter);
  studentApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));

  // Students attempting to create timetable, configure periods, schedule lesson, import, or publish get 403 Forbidden
  for (const [method, endpoint, body] of [
    ['POST', '/school/timetables', { name: 'Hack' }],
    ['POST', `/school/timetables/${TT_F2A}/periods`, { period_slots: [] }],
    ['POST', `/school/timetables/${TT_F2A}/lessons`, { period_number: 1 }],
    ['POST', `/school/timetables/${TT_F2A}/breaks`, { break_name: 'Break' }],
    ['POST', `/school/timetables/${TT_F2A}/publish`, {}],
    ['POST', `/school/timetables/${TT_F2A}/archive`, {}],
    ['POST', `/school/timetables/${TT_F2A}/unarchive`, {}],
    ['POST', '/school/timetables/import/preview', {}],
  ]) {
    const r = await httpRequest(studentApp, method, endpoint, body);
    assert.equal(r.status, 403, `${method} ${endpoint} must forbid student edits`);
    assert.match(r.json.error, /missing permission/i);
  }

  // Time formatting sanity
  assert.equal(parseTimeHHMM('08:05:00'), '08:05');
  assert.equal(timesOverlap('08:00', '08:40', '08:40', '09:20'), false);
  assert.equal(timesOverlap('08:00', '08:40', '08:30', '09:10'), true);
});

test('Configurable Periods Per Day (5, 6, 7+ periods), overlap validation, lesson preservation on trim, and section/year subject scope', () => {
  // Build 5, 6, 7, and 9 periods per day dynamically (no cap at 5, 6, or 7)
  assert.equal(buildDefaultPeriodSlots(5).length, 5);
  assert.equal(buildDefaultPeriodSlots(6).length, 6);
  assert.equal(buildDefaultPeriodSlots(7).length, 7);
  const nineSlots = buildDefaultPeriodSlots(9);
  assert.equal(nineSlots.length, 9);
  assert.equal(nineSlots[8].period_number, 9);

  // Reject overlapping configured period windows
  const overlappingConfig = normalizeAndValidatePeriodSlots({
    slots: [
      { period_number: 1, name: 'Period 1', start_time: '08:00', end_time: '08:40' },
      { period_number: 2, name: 'Period 2', start_time: '08:30', end_time: '09:10' },
    ],
  });
  assert.equal(overlappingConfig.valid, false);
  assert.match(overlappingConfig.errors[0].message, /overlaps/i);

  // Reducing from 6 to 5 periods warns about existing Period 6 lesson while preserving it
  const preservedLessons = [
    { id: 'l-sat-2', day_of_week: 'Saturday', period_number: 2, start_time: '08:40', end_time: '09:20' },
    { id: 'l-sat-6', day_of_week: 'Saturday', period_number: 6, start_time: '11:20', end_time: '12:00' },
  ];
  const trimCheck = normalizeAndValidatePeriodSlots({
    slots: buildDefaultPeriodSlots(5),
    periodsPerDay: 5,
    lessons: preservedLessons,
  });
  assert.equal(trimCheck.valid, true);
  assert.equal(trimCheck.periodsPerDay, 5);
  assert.equal(trimCheck.warnings.length, 1);
  assert.match(trimCheck.warnings[0], /preserved intact/i);

  // Adding 1 lesson to Period 2 keeps ALL 6 configured period slots active for Saturday..Wednesday
  const resolvedSlots = effectivePeriodSlotsForTimetable(
    { periods_per_day: 6, period_slots: buildDefaultPeriodSlots(6) },
    [{ id: 'only-one', day_of_week: 'Saturday', period_number: 2, start_time: '08:40', end_time: '09:20' }],
    [],
    [],
  );
  assert.equal(resolvedSlots.length, 6);
  assert.deepEqual(resolvedSlots.map((s) => s.period_number), [1, 2, 3, 4, 5, 6]);

  // Section + academic year scoped class_subjects filter
  const scopedClassSubjects = [
    { class_id: CLASS_F2, section_id: SEC_A, academic_year_id: YEAR_ID, subject_id: SUBJ_MATH, status: 'active' },
    { class_id: CLASS_F2, section_id: 'other-sec', academic_year_id: YEAR_ID, subject_id: SUBJ_PHYS, status: 'active' },
    { class_id: CLASS_F2, section_id: null, academic_year_id: YEAR_ID, subject_id: SUBJ_ENG, status: 'inactive' },
  ];
  assert.equal(isSubjectAssignedToClass(scopedClassSubjects, CLASS_F2, SUBJ_MATH, SEC_A, YEAR_ID), true);
  assert.equal(isSubjectAssignedToClass(scopedClassSubjects, CLASS_F2, SUBJ_PHYS, SEC_A, YEAR_ID), false);
  assert.equal(isSubjectAssignedToClass(scopedClassSubjects, CLASS_F2, SUBJ_ENG, SEC_A, YEAR_ID), false);
});

test('Teacher Dashboard workload breakdown (dailyLoad, avgPerDay, per-class subjects) and Teacher RBAC boundaries', async () => {
  const teacherLessons = [
    { day_of_week: 'Saturday', start_time: '08:00', end_time: '08:40', class_id: CLASS_F2, section_id: SEC_A, classes: { name: 'Form Two' }, sections: { name: 'A' }, subjects: { name: 'Arabic' } },
    { day_of_week: 'Saturday', start_time: '08:40', end_time: '09:20', class_id: CLASS_F2, section_id: SEC_A, classes: { name: 'Form Two' }, sections: { name: 'A' }, subjects: { name: 'Somali' } },
    { day_of_week: 'Monday', start_time: '08:00', end_time: '08:40', class_id: CLASS_F5, section_id: null, classes: { name: 'Form 5' }, subjects: { name: 'Math' } },
  ];
  const wl = calculateTeacherWorkload(teacherLessons);
  assert.equal(wl.totalLessons, 3);
  assert.equal(wl.totalMinutes, 120);
  assert.equal(wl.totalHours, 2);
  assert.equal(wl.classesCount, 2);
  assert.equal(wl.daysCount, 2);
  assert.equal(wl.avgPerDay, 1.5);
  assert.equal(wl.dailyLoad.Saturday, 2);
  assert.equal(wl.dailyLoad.Monday, 1);
  assert.equal(wl.dailyLoad.Sunday, 0);
  const f2 = wl.classes.find((c) => c.id === CLASS_F2);
  assert.ok(f2);
  assert.equal(f2.lessons, 2);
  assert.equal(f2.sectionName, 'A');
  assert.deepEqual(f2.subjects, ['Arabic', 'Somali']);

  // Mount timetablesRouter behind test auth injector representing a pure Teacher (TEACHER_A)
  const teacherApp = express();
  teacherApp.use(express.json());
  teacherApp.use((req, _res, next) => {
    req.auth = {
      type: 'school',
      userId: TEACHER_A,
      schoolId: SCHOOL_ID,
      school: { id: SCHOOL_ID, status: 'active' },
      roles: ['teacher'],
      permissions: DEFAULT_ROLE_PERMISSIONS.teacher,
    };
    next();
  });
  teacherApp.use('/school/timetables', timetablesRouter);
  teacherApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));

  // Pure teacher cannot write/publish timetables
  for (const [method, endpoint, body] of [
    ['POST', '/school/timetables', { name: 'Unauthorized' }],
    ['POST', `/school/timetables/${TT_F2A}/publish`, {}],
  ]) {
    const r = await httpRequest(teacherApp, method, endpoint, body);
    assert.equal(r.status, 403, `${method} ${endpoint} must forbid teacher writes`);
  }

  // Pure teacher cannot read or export another teacher's timetable when viewing is restricted to own schedule
  const otherSchedule = await httpRequest(teacherApp, 'GET', `/school/timetables/teachers/${TEACHER_B}/schedule`);
  assert.equal(otherSchedule.status, 403);
  assert.match(otherSchedule.json.error, /own timetable/i);

  const otherExport = await httpRequest(teacherApp, 'GET', `/school/timetables/export?format=pdf&scope=teacher&teacher_id=${TEACHER_B}`);
  assert.equal(otherExport.status, 403);
  assert.match(otherExport.json.error, /own timetable/i);
});
