import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import {
  classifyGuardianPortal,
  guardiansAdminRouter,
  summarizeGuardians,
} from '../src/api/flows/guardiansAdmin.js';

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
  app.use('/school/guardians', guardiansAdminRouter);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  return app;
}

test('Guardians HTTP RBAC blocks portal users and unauthorized teachers', async () => {
  const parentApp = makeApp('parent', DEFAULT_ROLE_PERMISSIONS.parent);
  assert.equal((await httpRequest(parentApp, 'GET', '/school/guardians/directory')).status, 403);
  assert.equal((await httpRequest(parentApp, 'GET', '/school/guardians/export')).status, 403);
  assert.equal((await httpRequest(parentApp, 'POST', `/school/guardians/${USER_ID}/invite-portal`, {})).status, 403);

  const studentApp = makeApp('student', DEFAULT_ROLE_PERMISSIONS.student);
  assert.equal((await httpRequest(studentApp, 'GET', '/school/guardians/directory')).status, 403);

  const teacherApp = makeApp('teacher', DEFAULT_ROLE_PERMISSIONS.teacher);
  assert.equal((await httpRequest(teacherApp, 'GET', '/school/guardians/directory')).status, 403);
  assert.equal((await httpRequest(teacherApp, 'GET', '/school/guardians/import-template')).status, 403);

  // School admin sending invalid UUID fails input validation (non-200) cleanly
  const adminApp = makeApp('school_admin', DEFAULT_ROLE_PERMISSIONS.school_admin);
  const badInvite = await httpRequest(adminApp, 'POST', '/school/guardians/not-a-uuid/invite-portal', {});
  assert.notEqual(badInvite.status, 200);
});

test('classifyGuardianPortal & summarizeGuardians derive verification and contact stats accurately', () => {
  assert.equal(classifyGuardianPortal({ id: '1' }, { email_verified: true, status: 'active' }, null), 'verified');
  assert.equal(classifyGuardianPortal({ id: '2' }, { email_verified: false, status: 'pending_verification' }, null), 'pending');
  assert.equal(classifyGuardianPortal({ id: '3' }, null, { id: 'inv-1' }), 'pending');
  assert.equal(classifyGuardianPortal({ id: '4' }, null, null), 'not_verified');

  const stats = summarizeGuardians([
    { phone: '+252611', email: 'a@test.so', verification_status: 'verified', portal_active: true },
    { phone: '+252612', email: '', verification_status: 'pending', portal_active: false },
    { phone: '', email: '', verification_status: 'not_verified', portal_active: false },
  ]);

  assert.deepEqual(stats, {
    total: 3,
    contactAvailable: 2,
    verified: 1,
    pending: 1,
    notVerified: 2,
    active: 1,
    inactive: 2,
  });
});
