import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import {
  classifyAssignmentStatus,
  deduplicateAssignmentSpecs,
  summarizeTeacherAssignments,
  teacherAssignmentsRouter,
} from '../src/api/flows/teacherAssignmentsAdmin.js';

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const USER_ID = '66666666-6666-6666-6666-666666666661';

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

function makeApp(role, permissions) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.auth = {
      type: 'school',
      userId: USER_ID,
      schoolId: SCHOOL_ID,
      school: { id: SCHOOL_ID, school_name: 'Test Academy', status: 'active' },
      roles: [role],
      permissions,
    };
    next();
  });
  app.use('/school/teacher-assignments', teacherAssignmentsRouter);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  return app;
}

test('Teacher Assignments HTTP RBAC blocks portal roles & unauthorized teachers while validating UUID inputs', async () => {
  const parentApp = makeApp('parent', DEFAULT_ROLE_PERMISSIONS.parent);
  assert.equal((await httpRequest(parentApp, 'GET', '/school/teacher-assignments/directory')).status, 403);

  const studentApp = makeApp('student', DEFAULT_ROLE_PERMISSIONS.student);
  assert.equal((await httpRequest(studentApp, 'GET', '/school/teacher-assignments/directory')).status, 403);

  const teacherApp = makeApp('teacher', DEFAULT_ROLE_PERMISSIONS.teacher);
  assert.equal((await httpRequest(teacherApp, 'PUT', `/school/teacher-assignments/teacher/${USER_ID}`, { assignments: [] })).status, 403);
  assert.equal((await httpRequest(teacherApp, 'DELETE', `/school/teacher-assignments/teacher/${USER_ID}`)).status, 403);

  const adminApp = makeApp('school_admin', DEFAULT_ROLE_PERMISSIONS.school_admin);
  const badPut = await httpRequest(adminApp, 'PUT', '/school/teacher-assignments/teacher/not-a-uuid', { assignments: [] });
  assert.notEqual(badPut.status, 200);
  const badDelete = await httpRequest(adminApp, 'DELETE', '/school/teacher-assignments/teacher/not-a-uuid');
  assert.notEqual(badDelete.status, 200);
});

test('classifyAssignmentStatus, deduplicateAssignmentSpecs & summarizeTeacherAssignments compute accurate metrics', () => {
  assert.equal(classifyAssignmentStatus([]), 'unassigned');
  assert.equal(classifyAssignmentStatus([{ class_id: 'c1', subject_id: null, is_homeroom: true }]), 'partial');
  assert.equal(classifyAssignmentStatus([{ class_id: 'c1', subject_id: 's1', is_homeroom: false }]), 'assigned');

  const deduped = deduplicateAssignmentSpecs([
    { class_id: 'c1', subject_id: 's1', is_homeroom: false },
    { class_id: 'c1', subject_id: 's1', is_homeroom: true },
    { class_id: null, subject_id: null },
  ]);
  assert.deepEqual(deduped, [{ class_id: 'c1', subject_id: 's1', is_homeroom: true }]);

  const stats = summarizeTeacherAssignments({
    allClasses: [{ id: 'c1' }, { id: 'c2' }, { id: 'c3' }],
    teachers: [
      {
        assignment_status: 'assigned',
        assignments: [
          { class_id: 'c1', subject_id: 's1', is_homeroom: true },
          { class_id: 'c2', subject_id: 's1', is_homeroom: false },
        ],
      },
      {
        assignment_status: 'partial',
        assignments: [{ class_id: 'c2', subject_id: null, is_homeroom: true }],
      },
      {
        assignment_status: 'unassigned',
        assignments: [],
      },
    ],
  });

  assert.deepEqual(stats, {
    totalTeachers: 3,
    assignedTeachers: 2,
    unassignedTeachers: 1,
    classesAssigned: 2,
    subjectsCovered: 1,
    unassignedClasses: 1,
    homeroomCount: 2,
    totalAssignments: 3,
  });
});
