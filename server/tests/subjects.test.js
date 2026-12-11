import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import ExcelJS from 'exceljs';

import {
  DEFAULT_SUBJECT_CATEGORIES,
  SUBJECT_TEMPLATE_HEADERS,
  buildSubjectsCsvTemplate,
  buildSubjectsXlsxTemplate,
  collectSubjectReferences,
  ensureSchoolSubjectCategories,
  parseSubjectsSpreadsheet,
} from '../src/services/subjectsService.js';
import { classSubjectCreateSchema, subjectsAdminRouter } from '../src/api/flows/subjectsAdmin.js';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const SUBJ_ID = '55555555-5555-5555-5555-555555555551';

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

test('Configurable default categories support fallback pre-migration and expected 8 curriculum defaults', async () => {
  assert.equal(DEFAULT_SUBJECT_CATEGORIES.length, 8);
  assert.deepEqual(
    DEFAULT_SUBJECT_CATEGORIES.map((c) => c.name),
    ['Core Subjects', 'Science', 'Languages', 'Social Studies', 'Technology', 'Arts', 'Religious Studies', 'Other'],
  );

  // Pre-migration fallback returns virtual categories without failing DB query
  const virtualCats = await ensureSchoolSubjectCategories(null, SCHOOL_ID, false);
  assert.equal(virtualCats.length, 8);
  assert.equal(virtualCats[0].virtual, true);
});

test('Official Subjects .xlsx and .csv templates generate cleanly and parse valid vs invalid rows', async () => {
  const xlsxBuf = await buildSubjectsXlsxTemplate({
    schoolName: 'E-MADAARIS Academy',
    categories: DEFAULT_SUBJECT_CATEGORIES,
  });
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(xlsxBuf);
  const ws = wb.getWorksheet('Subjects');
  assert.ok(ws);
  assert.ok(wb.getWorksheet('Instructions'));
  assert.ok(wb.getWorksheet('Example'));
  assert.ok(wb.getWorksheet('_Lists'));
  assert.deepEqual(ws.getRow(1).values.slice(1), SUBJECT_TEMPLATE_HEADERS);

  // Add realistic curriculum rows into Subjects sheet and parse back
  ws.addRow(['Mathematics', 'MATH101', 'Core Subjects', 'Algebra & geometry', 'active']);
  ws.addRow(['ICT', 'ICT101', 'Technology', 'Computing skills', 'active']);
  const filledBuf = await wb.xlsx.writeBuffer();
  const parsedXlsx = await parseSubjectsSpreadsheet(Buffer.from(filledBuf), 'xlsx');
  assert.equal(parsedXlsx.length, 2);
  assert.equal(parsedXlsx[0].raw.name, 'Mathematics');
  assert.equal(parsedXlsx[0].raw.code, 'MATH101');
  assert.equal(parsedXlsx[1].raw.category, 'Technology');

  // CSV template includes [EXAMPLE] marker cleanly handled during parse
  const csvStr = buildSubjectsCsvTemplate({ categories: DEFAULT_SUBJECT_CATEGORIES });
  assert.match(csvStr, /\[EXAMPLE\] Mathematics/);
  const parsedCsv = await parseSubjectsSpreadsheet(Buffer.from(csvStr, 'utf8'), 'csv');
  assert.equal(parsedCsv.length, 2);
  assert.equal(parsedCsv[0].isExample, true);

  // Missing required header rejection
  const badWb = new ExcelJS.Workbook();
  const badSheet = badWb.addWorksheet('Subjects');
  badSheet.addRow(['RandomCol1', 'RandomCol2']);
  badSheet.addRow(['Foo', 'Bar']);
  const badBuf = await badWb.xlsx.writeBuffer();
  await assert.rejects(() => parseSubjectsSpreadsheet(Buffer.from(badBuf), 'xlsx'), /missing required headers/i);
});

test('Safe delete checks aggregate all academic table references accurately', async () => {
  const fakeCounts = {
    class_subjects: 3,
    teacher_assignments: 2,
    timetable_lessons: 12,
    timetable_entries: 0,
    exam_class_subjects: 1,
    attendance_sessions: 4,
    marks: 0,
    learning_materials: 0,
    assignments: 0,
  };

  const mockSupabase = {
    from(table) {
      return {
        select() { return this; },
        eq() { return this; },
        then(resolve) {
          return Promise.resolve(resolve({ count: fakeCounts[table] || 0, error: null }));
        },
      };
    },
  };

  const refs = await collectSubjectReferences(mockSupabase, SCHOOL_ID, SUBJ_ID);
  assert.equal(refs.totalReferences, 22);
  assert.deepEqual(
    refs.breakdown.map((b) => `${b.key}:${b.count}`),
    ['class_subjects:3', 'teacher_assignments:2', 'timetable_lessons:12', 'exam_class_subjects:1', 'attendance_sessions:4'],
  );
});

test('RBAC & Portal Guards: students/parents blocked from workspace and teachers blocked from mutations', async () => {
  // 1. Portal Student trying to read workspace or mutate subjects gets 403
  const studentApp = express();
  studentApp.use(express.json());
  studentApp.use((req, _res, next) => {
    req.auth = {
      type: 'school',
      userId: 'stu-1',
      schoolId: SCHOOL_ID,
      school: { id: SCHOOL_ID, status: 'active' },
      roles: ['student'],
      permissions: DEFAULT_ROLE_PERMISSIONS.student,
    };
    next();
  });
  studentApp.use('/school/subjects', subjectsAdminRouter);
  studentApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));

  const wsRes = await httpRequest(studentApp, 'GET', '/school/subjects/workspace');
  assert.equal(wsRes.status, 403);
  assert.match(wsRes.json.error, /cannot access subjects management/i);

  for (const [method, endpoint, body] of [
    ['POST', '/school/subjects', { name: 'Hack', code: 'HCK1' }],
    ['PATCH', `/school/subjects/${SUBJ_ID}`, { name: 'Hack', code: 'HCK1' }],
    ['PATCH', `/school/subjects/${SUBJ_ID}/status`, { status: 'inactive' }],
    ['DELETE', `/school/subjects/${SUBJ_ID}`, null],
    ['POST', '/school/subjects/categories', { name: 'Custom' }],
    ['POST', '/school/subjects/class-subjects', { class_id: SCHOOL_ID, subject_id: SUBJ_ID }],
    ['POST', '/school/subjects/import/commit', { rows: [] }],
  ]) {
    const r = await httpRequest(studentApp, method, endpoint, body);
    assert.equal(r.status, 403, `${method} ${endpoint} must deny student write`);
    assert.match(r.json.error, /missing permission/i);
  }

  // 2. Teacher (read-only role for students.view) blocked on writes cleanly with 403
  const teacherApp = express();
  teacherApp.use(express.json());
  teacherApp.use((req, _res, next) => {
    req.auth = {
      type: 'school',
      userId: 'tch-1',
      schoolId: SCHOOL_ID,
      school: { id: SCHOOL_ID, status: 'active' },
      roles: ['teacher'],
      permissions: DEFAULT_ROLE_PERMISSIONS.teacher,
    };
    next();
  });
  teacherApp.use('/school/subjects', subjectsAdminRouter);
  teacherApp.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));

  const teacherPost = await httpRequest(teacherApp, 'POST', '/school/subjects', { name: 'Physics', code: 'PHY101' });
  assert.equal(teacherPost.status, 403);
  assert.match(teacherPost.json.error, /missing permission/i);
});

test('Class subjects schema supports selecting multiple subjects at once and rejects empty selection', () => {
  const s1 = '55555555-5555-5555-5555-555555555551';
  const s2 = '55555555-5555-5555-5555-555555555552';
  const s3 = '55555555-5555-5555-5555-555555555553';

  const multi = classSubjectCreateSchema.parse({
    class_id: SCHOOL_ID,
    subject_ids: [s1, s2, s3],
    status: 'active',
  });
  assert.deepEqual(multi.subject_ids, [s1, s2, s3]);

  assert.throws(() => classSubjectCreateSchema.parse({ class_id: SCHOOL_ID, subject_ids: [] }));
  assert.throws(() => classSubjectCreateSchema.parse({ class_id: SCHOOL_ID }));
});
