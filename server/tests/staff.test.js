import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import {
  classifyStaffCategory,
  resolveStaffDisplayStatus,
  staffAdminRouter,
  summarizeStaff,
} from '../src/api/flows/staffAdmin.js';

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
  app.use('/school/staff', staffAdminRouter);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  return app;
}

test('Staff Profiles HTTP RBAC blocks portal users and unauthorized teachers while validating UUID inputs', async () => {
  const parentApp = makeApp('parent', DEFAULT_ROLE_PERMISSIONS.parent);
  assert.equal((await httpRequest(parentApp, 'GET', '/school/staff/directory')).status, 403);
  assert.equal((await httpRequest(parentApp, 'GET', '/school/staff/export')).status, 403);

  const studentApp = makeApp('student', DEFAULT_ROLE_PERMISSIONS.student);
  assert.equal((await httpRequest(studentApp, 'GET', `/school/staff/${USER_ID}/details`)).status, 403);

  const teacherApp = makeApp('teacher', DEFAULT_ROLE_PERMISSIONS.teacher);
  assert.equal((await httpRequest(teacherApp, 'GET', '/school/staff/directory')).status, 403);
  assert.equal((await httpRequest(teacherApp, 'PUT', `/school/staff/${USER_ID}/profile`, { job_title: 'Lead' })).status, 403);

  // HR Officer / School Admin rejects malformed UUID cleanly before DB execution
  const hrApp = makeApp('hr_officer', DEFAULT_ROLE_PERMISSIONS.hr_officer);
  const badDetails = await httpRequest(hrApp, 'GET', '/school/staff/not-a-uuid/details');
  assert.notEqual(badDetails.status, 200);
  const badUpdate = await httpRequest(hrApp, 'PUT', '/school/staff/not-a-uuid/profile', { job_title: 'HR' });
  assert.notEqual(badUpdate.status, 200);
});

test('classifyStaffCategory, resolveStaffDisplayStatus & summarizeStaff aggregate staff metrics accurately', () => {
  assert.equal(classifyStaffCategory(['teacher']), 'teaching');
  assert.equal(classifyStaffCategory(['Class Teacher']), 'teaching');
  assert.equal(classifyStaffCategory(['principal']), 'admin');
  assert.equal(classifyStaffCategory(['accountant']), 'admin');
  assert.equal(classifyStaffCategory(['librarian']), 'others');

  assert.equal(resolveStaffDisplayStatus('active', 'active'), 'active');
  assert.equal(resolveStaffDisplayStatus('active', 'on_leave'), 'on_leave');
  assert.equal(resolveStaffDisplayStatus('inactive', 'active'), 'inactive');
  assert.equal(resolveStaffDisplayStatus('active', 'terminated'), 'inactive');
  assert.equal(resolveStaffDisplayStatus('pending_verification', 'active'), 'pending');

  const stats = summarizeStaff([
    { category: 'teaching', display_status: 'active' },
    { category: 'teaching', display_status: 'on_leave' },
    { category: 'admin', display_status: 'active' },
    { category: 'others', display_status: 'inactive' },
  ]);

  assert.deepEqual(stats, {
    totalStaff: 4,
    teachingStaff: 2,
    adminStaff: 1,
    otherStaff: 1,
    activeCount: 2,
    onLeaveCount: 1,
    inactiveCount: 1,
  });
});
