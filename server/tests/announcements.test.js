import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import {
  announcementsFlowRouter,
  isAnnouncementVisibleToActor,
  normalizePriority,
  validateCreateScope,
} from '../src/api/flows/announcements.js';

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const USER_ID = '22222222-2222-2222-2222-222222222222';
const TAUGHT_CLASS = '33333333-3333-3333-3333-333333333331';
const OTHER_CLASS = '33333333-3333-3333-3333-333333333332';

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

function makeAuth(role, permissions = DEFAULT_ROLE_PERMISSIONS[role]) {
  return {
    type: 'school',
    userId: USER_ID,
    schoolId: SCHOOL_ID,
    school: { id: SCHOOL_ID, status: 'active' },
    roles: [role],
    permissions,
  };
}

test('Announcements HTTP RBAC & validation guardrails block unauthorized writes cleanly', async () => {
  const makeApp = (role) => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = makeAuth(role);
      next();
    });
    app.use('/school/announcements', announcementsFlowRouter);
    app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
    return app;
  };

  // Student & parent only have announcements.view — blocked from POST/PATCH/DELETE
  for (const portalRole of ['student', 'parent']) {
    const portalApp = makeApp(portalRole);
    const p = await httpRequest(portalApp, 'POST', '/school/announcements', {
      title: 'Unauthorized notice',
      audience: 'all',
    });
    assert.equal(p.status, 403);

    const patch = await httpRequest(portalApp, 'PATCH', `/school/announcements/${SCHOOL_ID}`, {
      title: 'Edit attempt',
    });
    assert.equal(patch.status, 403);

    const del = await httpRequest(portalApp, 'DELETE', `/school/announcements/${SCHOOL_ID}`);
    assert.equal(del.status, 403);
  }

  // Teacher with malformed payload fails validation (400/422) before hitting DB
  const teacherApp = makeApp('teacher');
  const shortTitle = await httpRequest(teacherApp, 'POST', '/school/announcements', {
    title: 'Hi',
    audience: 'class',
    class_id: TAUGHT_CLASS,
  });
  assert.notEqual(shortTitle.status, 200);
  assert.notEqual(shortTitle.status, 201);

  const badId = await httpRequest(teacherApp, 'PATCH', '/school/announcements/not-a-uuid', { title: 'Updated' });
  assert.equal(badId.status, 400);
});

test('Announcement scope validation restricts teachers strictly to taught classes while allowing admin school-wide notices', () => {
  assert.equal(normalizePriority('important'), 'high');
  assert.equal(normalizePriority('urgent'), 'urgent');
  assert.equal(normalizePriority('anything_else'), 'normal');

  const teacherAuth = makeAuth('teacher');
  // Teacher cannot broadcast school-wide
  assert.throws(
    () => validateCreateScope(teacherAuth, { title: 'Notice', audience: 'all' }, [TAUGHT_CLASS]),
    (err) => err.status === 403,
  );
  assert.throws(
    () => validateCreateScope(teacherAuth, { title: 'Notice', audience: 'teachers' }, [TAUGHT_CLASS]),
    (err) => err.status === 403,
  );
  // Teacher cannot target another teacher's class
  assert.throws(
    () => validateCreateScope(teacherAuth, { title: 'Notice', audience: 'class', class_id: OTHER_CLASS }, [TAUGHT_CLASS]),
    (err) => err.status === 403,
  );
  // Teacher with zero classes cannot compose
  assert.throws(
    () => validateCreateScope(teacherAuth, { title: 'Notice', audience: 'all_my_classes' }, []),
    (err) => err.status === 403,
  );
  // Teacher addressing own class or all assigned classes succeeds
  assert.deepEqual(
    validateCreateScope(teacherAuth, { title: 'Notice', audience: 'class', class_id: TAUGHT_CLASS }, [TAUGHT_CLASS]),
    [TAUGHT_CLASS],
  );
  assert.deepEqual(
    validateCreateScope(teacherAuth, { title: 'Notice', audience: 'all_my_classes' }, [TAUGHT_CLASS, OTHER_CLASS]),
    [TAUGHT_CLASS, OTHER_CLASS],
  );

  // School Admin can create school-wide notices without class assignment
  const adminAuth = makeAuth('school_admin');
  assert.deepEqual(validateCreateScope(adminAuth, { title: 'Holiday', audience: 'all' }, []), [null]);
  assert.deepEqual(
    validateCreateScope(adminAuth, { title: 'Class Notice', audience: 'class', class_id: OTHER_CLASS }, []),
    [OTHER_CLASS],
  );
});

test('Announcement visibility enforces portal privacy and teacher class scoping', () => {
  const studentCtx = {
    portalRole: 'student',
    portalClassSet: new Set([TAUGHT_CLASS]),
    fullManager: false,
    userId: USER_ID,
    teacherClassSet: new Set(),
  };
  assert.equal(isAnnouncementVisibleToActor({ status: 'published', audience: 'all', class_id: null }, studentCtx), true);
  assert.equal(isAnnouncementVisibleToActor({ status: 'published', audience: 'class', class_id: TAUGHT_CLASS }, studentCtx), true);
  assert.equal(isAnnouncementVisibleToActor({ status: 'published', audience: 'class', class_id: OTHER_CLASS }, studentCtx), false);
  assert.equal(isAnnouncementVisibleToActor({ status: 'published', audience: 'teachers', class_id: null }, studentCtx), false);
  assert.equal(isAnnouncementVisibleToActor({ status: 'draft', audience: 'class', class_id: TAUGHT_CLASS }, studentCtx), false);

  const teacherCtx = {
    portalRole: null,
    portalClassSet: new Set(),
    fullManager: false,
    userId: USER_ID,
    teacherClassSet: new Set([TAUGHT_CLASS]),
  };
  assert.equal(isAnnouncementVisibleToActor({ status: 'published', audience: 'all', class_id: null }, teacherCtx), true);
  assert.equal(isAnnouncementVisibleToActor({ status: 'published', audience: 'class', class_id: TAUGHT_CLASS }, teacherCtx), true);
  assert.equal(isAnnouncementVisibleToActor({ status: 'published', audience: 'class', class_id: OTHER_CLASS }, teacherCtx), false);
  assert.equal(isAnnouncementVisibleToActor({ status: 'draft', audience: 'class', class_id: TAUGHT_CLASS, created_by: USER_ID }, teacherCtx), true);
  assert.equal(isAnnouncementVisibleToActor({ status: 'draft', audience: 'class', class_id: TAUGHT_CLASS, created_by: '999' }, teacherCtx), false);
});
