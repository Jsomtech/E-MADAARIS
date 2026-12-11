import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import { errorHandler } from '../src/middleware/error.js';
import { classAdminRouter, normalizeClassShift } from '../src/api/flows/classesAdmin.js';

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';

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

test('normalizeClassShift normalizes Morning Shift and Afternoon Shift aliases cleanly', () => {
  assert.equal(normalizeClassShift('morning'), 'morning');
  assert.equal(normalizeClassShift('Morning Shift'), 'morning');
  assert.equal(normalizeClassShift('  AM '), 'morning');
  assert.equal(normalizeClassShift('afternoon'), 'afternoon');
  assert.equal(normalizeClassShift('Afternoon Shift'), 'afternoon');
  assert.equal(normalizeClassShift('pm'), 'afternoon');
  assert.equal(normalizeClassShift(''), null);
  assert.equal(normalizeClassShift('evening'), null);
  assert.equal(normalizeClassShift(null), null);
});

test('Class creation requires a shift assignment and enforces students.create RBAC', async () => {
  const makeApp = (role, permissions) => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = {
        type: 'school',
        userId: '55555555-5555-5555-5555-555555555555',
        schoolId: SCHOOL_ID,
        school: { id: SCHOOL_ID, status: 'active' },
        subscription: { status: 'active', plan: { features: {} }, features: { 'classes.subjects': { enabled: true } } },
        roles: [role],
        permissions,
      };
      next();
    });
    app.use('/school/classes', classAdminRouter);
    app.use(errorHandler);
    return app;
  };

  // Teacher / student cannot create classes -> 403
  const teacherApp = makeApp('teacher', DEFAULT_ROLE_PERMISSIONS.teacher);
  const teacherRes = await httpRequest(teacherApp, 'POST', '/school/classes', { name: 'Grade 5A', shift: 'morning' });
  assert.equal(teacherRes.status, 403);

  // School admin creating a class without selecting Morning/Afternoon shift -> 422 validation error
  const adminApp = makeApp('school_admin', DEFAULT_ROLE_PERMISSIONS.school_admin);
  const missingShift = await httpRequest(adminApp, 'POST', '/school/classes', { name: 'Form 4A', capacity: 35 });
  assert.equal(missingShift.status, 422);

  // Invalid shift value rejected -> 422
  const invalidShift = await httpRequest(adminApp, 'POST', '/school/classes', { name: 'Form 4A', shift: 'midnight' });
  assert.equal(invalidShift.status, 422);
});
