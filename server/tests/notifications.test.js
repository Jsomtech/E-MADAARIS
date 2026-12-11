import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import { errorHandler } from '../src/middleware/error.js';
import { notificationsOpsRouter } from '../src/api/flows/notificationComposer.js';
import { bucketForNotification, NOTIFICATION_BUCKETS, notificationsRouter } from '../src/api/flows/extras.js';
import { accountRouter as pushAccountRouter } from '../src/api/push.routes.js';
import { resolveSchoolPushBranding } from '../src/services/pushDelivery.js';
import { buildWebPushPayload } from '../src/services/webpush.js';
import { buildMessage as buildFcmMessage } from '../src/services/fcm.js';
import {
  assertMayCompose,
  assertSectionInClasses,
  describeAudience,
  mayAnnounce,
  ownsCategory,
  resolveAudience,
  scopedClassIds,
} from '../src/services/notifyCompose.js';

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const TEACHER_ID = '22222222-2222-2222-2222-222222222222';
const ADMIN_ID = '22222222-2222-2222-2222-222222222223';
const CLASS_A = '33333333-3333-3333-3333-333333333331';
const CLASS_B = '33333333-3333-3333-3333-333333333332';
const SECTION_A = '44444444-4444-4444-4444-444444444441';
const SECTION_B = '44444444-4444-4444-4444-444444444442';
const SUBJECT_MATH = '55555555-5555-5555-5555-555555555551';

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

function makeAuth(role, userId = TEACHER_ID) {
  return {
    type: 'school',
    userId,
    schoolId: SCHOOL_ID,
    school: { id: SCHOOL_ID, status: 'active' },
    roles: [role],
    permissions: DEFAULT_ROLE_PERMISSIONS[role],
    isSuperAdmin: false,
  };
}

function makeChain(result) {
  const chain = {
    select() { return chain; },
    eq() { return chain; },
    in() { return chain; },
    not() { return chain; },
    limit() { return chain; },
    maybeSingle() { return Promise.resolve(result); },
    then(resolve) { return Promise.resolve(result).then(resolve); },
  };
  return chain;
}

test('Notification Composer HTTP RBAC & schema validation guardrails', async () => {
  const makeApp = (role, userId = TEACHER_ID) => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = makeAuth(role, userId);
      next();
    });
    app.use('/school/notifications', notificationsOpsRouter);
    app.use(errorHandler);
    return app;
  };

  // Students and parents do NOT hold notifications.send and get 403 across all composer routes
  for (const portalRole of ['student', 'parent']) {
    const portalApp = makeApp(portalRole);
    for (const [method, endpoint, payload] of [
      ['GET', '/school/notifications/compose-options', null],
      ['GET', '/school/notifications/recent', null],
      ['GET', '/school/notifications/scheduled', null],
      ['POST', '/school/notifications/preview', { title: 'Notice', audience: 'all' }],
      ['POST', '/school/notifications/send', { title: 'Notice', audience: 'all' }],
      ['POST', `/school/notifications/scheduled/${CLASS_A}/cancel`, {}],
    ]) {
      const r = await httpRequest(portalApp, method, endpoint, payload);
      assert.equal(r.status, 403, `${portalRole} ${method} ${endpoint} must return 403`);
    }
  }

  // Teachers cannot broadcast school-wide audiences or categories they do not own
  const teacherApp = makeApp('teacher');
  for (const audience of ['all', 'staff', 'teachers', 'roles']) {
    const r = await httpRequest(teacherApp, 'POST', '/school/notifications/preview', {
      title: 'School Closure Notice',
      audience,
      role_names: audience === 'roles' ? ['teacher'] : [],
      category: 'announcements',
    });
    assert.equal(r.status, 403, `Teacher broadcast to "${audience}" must return 403`);
  }

  const financeAttempt = await httpRequest(teacherApp, 'POST', '/school/notifications/send', {
    title: 'Overdue Fees',
    audience: 'class',
    class_ids: [CLASS_A],
    category: 'finance',
  });
  assert.equal(financeAttempt.status, 403);
  assert.match(financeAttempt.json.error, /finance/i);

  // Validation errors return 422 cleanly before hitting DB
  const missingClass = await httpRequest(teacherApp, 'POST', '/school/notifications/preview', {
    title: 'Quiz Reminder',
    audience: 'class',
    class_ids: [],
    section_id: SECTION_A,
    subject_id: SUBJECT_MATH,
  });
  assert.equal(missingClass.status, 422);

  const badSectionUuid = await httpRequest(teacherApp, 'POST', '/school/notifications/send', {
    title: 'Quiz Reminder',
    audience: 'class',
    class_ids: [CLASS_A],
    section_id: 'not-a-uuid',
  });
  assert.equal(badSectionUuid.status, 422);

  const ackWithoutInApp = await httpRequest(teacherApp, 'POST', '/school/notifications/send', {
    title: 'Ack Test',
    audience: 'class',
    class_ids: [CLASS_A],
    channels: ['push'],
    ack_required: true,
  });
  assert.equal(ackWithoutInApp.status, 422);
});

test('notifyCompose enforces class assignment boundaries, section match, and audience resolution', async () => {
  const teacherAuth = makeAuth('teacher', TEACHER_ID);
  const adminAuth = makeAuth('school_admin', ADMIN_ID);

  assert.equal(mayAnnounce(teacherAuth), false);
  assert.equal(mayAnnounce(adminAuth), true);
  assert.equal(ownsCategory(teacherAuth, 'academic'), true);
  assert.equal(ownsCategory(teacherAuth, 'finance'), false);

  // Assert compose rules
  assert.doesNotThrow(() => assertMayCompose(teacherAuth, { audience: 'class', category: 'announcements' }));
  assert.throws(
    () => assertMayCompose(teacherAuth, { audience: 'all', category: 'announcements' }),
    (err) => err.status === 403,
  );
  assert.doesNotThrow(() => assertMayCompose(adminAuth, { audience: 'all', category: 'finance' }));

  // Mock Supabase providing taught class A via timetable_lessons and sections belonging to class A vs B
  const mockSupabase = {
    from(table) {
      if (table === 'teacher_assignments') return makeChain({ data: [{ class_id: CLASS_A }], error: null });
      if (table === 'classes') return makeChain({ data: [], error: null });
      if (table === 'timetable_entries') return makeChain({ data: [], error: null });
      if (table === 'timetable_lessons') return makeChain({ data: [], error: null });
      if (table === 'sections') {
        // Pretend caller queried by section_id — return SECTION_A for CLASS_A, or wait: track via chain!
        const state = { id: null };
        const ch = {
          select() { return ch; },
          eq(col, val) { if (col === 'id') state.id = val; return ch; },
          limit() { return ch; },
          maybeSingle() {
            if (state.id === SECTION_A) return Promise.resolve({ data: { id: SECTION_A, class_id: CLASS_A }, error: null });
            if (state.id === SECTION_B) return Promise.resolve({ data: { id: SECTION_B, class_id: CLASS_B }, error: null });
            return Promise.resolve({ data: null, error: null });
          },
        };
        return ch;
      }
      if (table === 'students') {
        const allStudents = [
          { id: 'stu-1', user_id: 'u-stu-1', section_id: SECTION_A },
          { id: 'stu-2', user_id: 'u-stu-2', section_id: SECTION_A },
          { id: 'stu-3', user_id: 'u-stu-other', section_id: SECTION_B },
        ];
        let filtered = allStudents;
        const ch = {
          select() { return ch; },
          eq(col, val) { if (col === 'section_id') filtered = filtered.filter((s) => s.section_id === val); return ch; },
          in() { return ch; },
          limit() { return ch; },
          then(resolve) { return Promise.resolve({ data: filtered, error: null }).then(resolve); },
        };
        return ch;
      }
      if (table === 'student_guardians') {
        return makeChain({
          data: [
            { guardian_id: 'g-1' },
            { guardian_id: 'g-2' },
          ],
          error: null,
        });
      }
      if (table === 'guardians') {
        return makeChain({
          data: [
            { user_id: 'u-par-1' },
            { user_id: 'u-stu-2' }, // intentional overlap to verify user id deduplication
          ],
          error: null,
        });
      }
      return makeChain({ data: [], error: null });
    },
  };

  // Teacher cannot target unassigned class B
  await assert.rejects(
    () => scopedClassIds(mockSupabase, teacherAuth, { audience: 'class', class_ids: [CLASS_B] }),
    (err) => err.status === 403,
  );

  // Teacher addressing "All Students" is automatically narrowed to taught class A
  const narrowed = await scopedClassIds(mockSupabase, teacherAuth, { audience: 'students', class_ids: [] });
  assert.deepEqual(narrowed, [CLASS_A]);

  // Admin can address arbitrary class B
  const adminClasses = await scopedClassIds(mockSupabase, adminAuth, { audience: 'class', class_ids: [CLASS_B] });
  assert.deepEqual(adminClasses, [CLASS_B]);

  // Section belonging to another class fails cleanly with 400
  await assert.rejects(
    () => assertSectionInClasses(mockSupabase, SCHOOL_ID, SECTION_B, [CLASS_A]),
    (err) => err.status === 400 && /does not belong/i.test(err.message),
  );
  await assert.doesNotReject(() => assertSectionInClasses(mockSupabase, SCHOOL_ID, SECTION_A, [CLASS_A]));

  // Resolving class + section merges active student user ids + guardian user ids without duplicates
  const recipients = await resolveAudience(
    mockSupabase,
    teacherAuth,
    { audience: 'class', class_ids: [CLASS_A], section_id: SECTION_A },
    [CLASS_A],
  );
  assert.deepEqual(recipients.sort(), ['u-par-1', 'u-stu-1', 'u-stu-2'].sort());
  assert.equal(describeAudience({ audience: 'class', class_ids: [CLASS_A, CLASS_B] }, 2), '2 class(es)');
});

test('Inbox bucket classification and HTTP query validation for Notifications UI', async () => {
  assert.deepEqual(Object.keys(NOTIFICATION_BUCKETS).sort(), ['announcements', 'notices', 'system']);
  assert.equal(bucketForNotification({ category: 'general' }), 'notices');
  assert.equal(bucketForNotification({ category: 'academic' }), 'notices');
  assert.equal(bucketForNotification({ category: 'results' }), 'notices');
  assert.equal(bucketForNotification({ category: 'announcements' }), 'announcements');
  assert.equal(bucketForNotification({ category: 'elections' }), 'announcements');
  assert.equal(bucketForNotification({ category: 'account' }), 'system');
  assert.equal(bucketForNotification({ category: 'support' }), 'system');
  assert.equal(bucketForNotification({ category: 'general', recipient_scope: 'platform' }), 'system');

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.auth = makeAuth('teacher');
    next();
  });
  app.use('/school/notifications', notificationsRouter);
  app.use(errorHandler);

  // Invalid bucket parameter rejected cleanly at 422 before hitting DB
  const badBucket = await httpRequest(app, 'GET', '/school/notifications?bucket=invalid');
  assert.equal(badBucket.status, 422);

  // Invalid UUID on single-notification GET returns 404 safely
  const badId = await httpRequest(app, 'GET', '/school/notifications/not-a-uuid');
  assert.equal(badId.status, 404);
});

test('Push notifications resolve per-school logo icon without cross-tenant leakage', async () => {
  const SCHOOL_A_LOGO = 'https://cdn.example.com/branding/school-a/logo.png';
  const SCHOOL_B_LOGO = 'https://cdn.example.com/branding/school-b/logo.png';
  const SCHOOL_B = '11111111-1111-1111-1111-111111111112';
  const SCHOOL_EMPTY = '11111111-1111-1111-1111-111111111113';

  const schoolsById = new Map([
    [SCHOOL_ID, { id: SCHOOL_ID, school_name: 'Baydhabo Bedrock', short_name: 'Bedrock', logo_url: SCHOOL_A_LOGO, favicon_url: null }],
    [SCHOOL_B, { id: SCHOOL_B, school_name: 'Baydhabo Janaay', short_name: 'Janaay', logo_url: SCHOOL_B_LOGO, favicon_url: null }],
    [SCHOOL_EMPTY, { id: SCHOOL_EMPTY, school_name: 'No Logo School', short_name: null, logo_url: null, favicon_url: null }],
  ]);

  const mockSupabase = {
    from(table) {
      let targetId = null;
      const chain = {
        select() { return chain; },
        eq(col, val) { if (col === 'id' || col === 'school_id') targetId = val; return chain; },
        maybeSingle() {
          if (table === 'schools') return Promise.resolve({ data: schoolsById.get(targetId) || null, error: null });
          return Promise.resolve({ data: null, error: null });
        },
      };
      return chain;
    },
  };

  const brandA = await resolveSchoolPushBranding(mockSupabase, SCHOOL_ID);
  assert.equal(brandA.icon, SCHOOL_A_LOGO);
  assert.equal(brandA.schoolName, 'Bedrock');

  const brandB = await resolveSchoolPushBranding(mockSupabase, SCHOOL_B);
  assert.equal(brandB.icon, SCHOOL_B_LOGO);
  assert.equal(brandB.schoolName, 'Janaay');
  assert.notEqual(brandA.icon, brandB.icon);

  const brandFallback = await resolveSchoolPushBranding(mockSupabase, SCHOOL_EMPTY);
  assert.match(brandFallback.icon, /\/icon-192\.png$/);

  const webPayload = JSON.parse(buildWebPushPayload({
    title: 'Fee Receipt Issued',
    body: 'Payment confirmed',
    link: '/school/my-fees',
    icon: brandA.icon,
    badge: brandA.badge,
    schoolName: brandA.schoolName,
  }));
  assert.equal(webPayload.provider, 'webpush');
  assert.equal(webPayload.icon, SCHOOL_A_LOGO);
  assert.equal(webPayload.badge, SCHOOL_A_LOGO);
  assert.equal(webPayload.school_name, 'Bedrock');

  const fcmMsg = buildFcmMessage('fcm-token-12345678901234567890', {
    title: 'New Announcement',
    body: 'Exam starts Monday',
    link: '/notifications',
    icon: brandB.icon,
    badge: brandB.badge,
    schoolName: brandB.schoolName,
  });
  assert.equal(fcmMsg.message.data.icon, SCHOOL_B_LOGO);
  assert.equal(fcmMsg.message.data.school_name, 'Janaay');
  assert.equal(fcmMsg.message.webpush.notification.icon, SCHOOL_B_LOGO);
  assert.equal(fcmMsg.message.webpush.notification.badge, SCHOOL_B_LOGO);

  const app = express();
  app.use(express.json());
  app.use('/account', pushAccountRouter);
  const pubRes = await httpRequest(app, 'GET', '/account/push-public-key');
  assert.equal(pubRes.status, 200);
  assert.equal(typeof pubRes.json?.data?.webpushReady, 'boolean');
  assert.equal(typeof pubRes.json?.data?.fcmReady, 'boolean');
  assert.equal('privateKey' in (pubRes.json?.data || {}), false);
});
