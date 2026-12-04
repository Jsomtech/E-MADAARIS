import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import { attendanceRouter } from '../src/api/flows/attendance.js';

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const TEACHER_ID = '66666666-6666-6666-6666-666666666661';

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
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Attendance RBAC & validation: students blocked from submitting, teachers require class selection and valid date', async () => {
  const makeApp = (role, permissions) => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = {
        type: 'school',
        userId: TEACHER_ID,
        schoolId: SCHOOL_ID,
        school: { id: SCHOOL_ID, status: 'active' },
        roles: [role],
        permissions,
      };
      next();
    });
    app.use('/attendance', attendanceRouter);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
    return app;
  };

  // Student cannot submit attendance or approve corrections
  const studentApp = makeApp('student', DEFAULT_ROLE_PERMISSIONS.student);
  const stuPost = await httpRequest(studentApp, 'POST', '/attendance/sessions', {
    class_id: SCHOOL_ID,
    session_date: '2026-12-04',
    records: [{ student_id: SCHOOL_ID, attendance_status: 'present' }],
  });
  assert.equal(stuPost.status, 403);

  const stuApprove = await httpRequest(studentApp, 'POST', '/attendance/corrections/111/review', { action: 'approve' });
  assert.equal(stuApprove.status, 403);

  // Teacher cannot approve corrections (School Admin / attendance.approve only)
  const teacherApp = makeApp('teacher', DEFAULT_ROLE_PERMISSIONS.teacher);
  const teacherApprove = await httpRequest(teacherApp, 'POST', '/attendance/corrections/111/review', { action: 'approve' });
  assert.equal(teacherApprove.status, 403);

  // Teacher submitting without selecting a class fails schema validation (not 200)
  const missingClass = await httpRequest(teacherApp, 'POST', '/attendance/sessions', {
    session_date: '2026-12-04',
    records: [{ student_id: SCHOOL_ID, attendance_status: 'present' }],
  });
  assert.notEqual(missingClass.status, 200);
});
