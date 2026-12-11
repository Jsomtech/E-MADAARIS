import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { errorHandler } from '../src/middleware/error.js';
import { parseUserAgent } from '../src/services/audit.js';
import {
  accountSecurityRouter,
  checkSoleAdminLockout,
  formatActivityRow,
  formatLocationLabel,
} from '../src/api/accountSecurity.routes.js';
import { authRouter } from '../src/api/auth.routes.js';

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const USER_ID = '22222222-2222-2222-2222-222222222222';
const OTHER_USER_ID = '22222222-2222-2222-2222-222222222299';
const FACTOR_ID = '33333333-3333-3333-3333-333333333333';

async function httpRequest(app, method, path, body = null) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: body !== null ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== null ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function makeChain(result) {
  const chain = {
    select() { return chain; },
    eq() { return chain; },
    in() { return chain; },
    limit() { return chain; },
    maybeSingle() { return Promise.resolve(result); },
    then(resolve) { return Promise.resolve(result).then(resolve); },
  };
  return chain;
}

test('parseUserAgent produces concise browser-on-OS labels without raw UA leaks', () => {
  assert.equal(
    parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'),
    'Chrome on Windows',
  );
  assert.equal(
    parseUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/120.0.0.0'),
    'Edge on Windows',
  );
  assert.equal(
    parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1'),
    'Safari on iPhone',
  );
  assert.equal(
    parseUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/121.0.0.0 Mobile Safari/537.36'),
    'Chrome on Android',
  );
  assert.equal(
    parseUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7; rv:122.0) Gecko/20100101 Firefox/122.0'),
    'Firefox on macOS',
  );
  assert.equal(parseUserAgent(''), 'Web Browser');
  assert.equal(parseUserAgent(null), 'Web Browser');
});

test('formatLocationLabel and formatActivityRow derive device & honest location labels', () => {
  assert.equal(
    formatLocationLabel({ city: 'Mogadishu', country: 'Somalia' }, '127.0.0.1'),
    'Mogadishu, Somalia',
  );
  assert.equal(formatLocationLabel({}, '::ffff:127.0.0.1'), 'Local Network');
  assert.equal(formatLocationLabel({}, '::1'), 'Local Network');
  assert.equal(formatLocationLabel({}, '41.78.73.12'), '41.78.73.12');

  const row = formatActivityRow({
    id: 'row-1',
    created_at: '2026-12-09T14:45:00Z',
    action: 'login',
    module: 'auth',
    summary: 'Signed in',
    status: 'success',
    ip_address: '10.0.0.5',
    metadata: { user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/124.0' },
  }, { city: 'Hargeisa', country: 'Somalia' });

  assert.equal(row.device, 'Firefox on Windows');
  assert.equal(row.location, 'Hargeisa, Somalia');
  assert.equal(row.summary, 'Signed in');
});

test('checkSoleAdminLockout prevents deactivating the last active school_admin or super_admin', async () => {
  const mockSoleSchoolAdminDb = {
    from(table) {
      if (table === 'school_roles') return makeChain({ data: { id: 'role-sa' } });
      if (table === 'school_user_roles') return makeChain({ data: [{ user_id: USER_ID }] });
      throw new Error(`Unexpected table ${table}`);
    },
  };

  await assert.rejects(
    () => checkSoleAdminLockout(mockSoleSchoolAdminDb, {
      type: 'school', userId: USER_ID, schoolId: SCHOOL_ID, roles: ['school_admin'],
    }),
    (err) => err.status === 409 && /only active School Administrator/i.test(err.message),
  );

  // Allowed when another active school_admin exists
  const mockSharedSchoolAdminDb = {
    from(table) {
      if (table === 'school_roles') return makeChain({ data: { id: 'role-sa' } });
      if (table === 'school_user_roles') return makeChain({ data: [{ user_id: USER_ID }, { user_id: OTHER_USER_ID }] });
      throw new Error(`Unexpected table ${table}`);
    },
  };

  await assert.doesNotReject(() => checkSoleAdminLockout(mockSharedSchoolAdminDb, {
    type: 'school', userId: USER_ID, schoolId: SCHOOL_ID, roles: ['school_admin'],
  }));

  // Blocks sole platform super_admin
  const mockSolePlatformDb = {
    from(table) {
      if (table === 'platform_roles') return makeChain({ data: { id: 'plat-sa' } });
      if (table === 'platform_user_roles') return makeChain({ data: [{ user_id: USER_ID }] });
      throw new Error(`Unexpected table ${table}`);
    },
  };

  await assert.rejects(
    () => checkSoleAdminLockout(mockSolePlatformDb, {
      type: 'platform', userId: USER_ID, isSuperAdmin: true, roles: ['super_admin'],
    }),
    (err) => err.status === 409 && /only active platform super administrator/i.test(err.message),
  );

  // Non-admin role allowed without querying role tables
  await assert.doesNotReject(() => checkSoleAdminLockout({
    from() { throw new Error('Should not query for non-admin roles'); },
  }, {
    type: 'school', userId: USER_ID, schoolId: SCHOOL_ID, roles: ['teacher'],
  }));
});

test('Account & Security HTTP validation & student/platform input guardrails', async () => {
  const makeApp = (authOverrides = {}) => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = {
        type: 'school',
        userId: USER_ID,
        authUserId: USER_ID,
        schoolId: SCHOOL_ID,
        roles: ['teacher'],
        school: { id: SCHOOL_ID, school_name: 'Demo School' },
        ...authOverrides,
      };
      next();
    });
    app.use('/account', accountSecurityRouter);
    app.use(errorHandler);
    return app;
  };

  const teacherApp = makeApp({ roles: ['teacher'] });
  const studentApp = makeApp({ roles: ['student'] });
  const platformApp = makeApp({ type: 'platform', schoolId: null, school: null, roles: ['platform_support'] });

  // Profile update validation & student name-lock
  let r = await httpRequest(teacherApp, 'PATCH', '/account/profile', { full_name: 'A' });
  assert.equal(r.status, 422);

  r = await httpRequest(teacherApp, 'PATCH', '/account/profile', {});
  assert.equal(r.status, 400);

  r = await httpRequest(studentApp, 'PATCH', '/account/profile', { full_name: 'Attempt Rename' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /phone number only/i);

  // Avatar upload requires attached file
  r = await httpRequest(teacherApp, 'POST', '/account/avatar', {});
  assert.equal(r.status, 400);

  // Preferences validation
  r = await httpRequest(teacherApp, 'PATCH', '/account/preferences', { theme: 'neon' });
  assert.equal(r.status, 422);

  r = await httpRequest(teacherApp, 'PATCH', '/account/preferences', { language: 'fr' });
  assert.equal(r.status, 422);

  r = await httpRequest(teacherApp, 'PATCH', '/account/preferences', {});
  assert.equal(r.status, 400);

  // Email notifications scope & payload validation
  r = await httpRequest(platformApp, 'PUT', '/account/email-notifications', { enabled: true });
  assert.equal(r.status, 400);

  r = await httpRequest(teacherApp, 'PUT', '/account/email-notifications', { enabled: 'yes' });
  assert.equal(r.status, 422);

  // Session revocation validation
  r = await httpRequest(teacherApp, 'POST', '/account/sessions/revoke', { mode: 'invalid' });
  assert.equal(r.status, 422);

  r = await httpRequest(teacherApp, 'POST', '/account/sessions/revoke', { mode: 'device' });
  assert.equal(r.status, 400);

  // MFA verify & disable validation
  r = await httpRequest(teacherApp, 'POST', '/account/mfa/verify', { factorId: 'bad-id', code: '123456' });
  assert.equal(r.status, 422);

  r = await httpRequest(teacherApp, 'POST', '/account/mfa/verify', { factorId: FACTOR_ID, code: '12ab' });
  assert.equal(r.status, 422);

  r = await httpRequest(teacherApp, 'POST', '/account/mfa/disable', { password: '' });
  assert.equal(r.status, 422);

  // Account deactivation: students are strictly blocked; strict literal check for other accounts
  r = await httpRequest(studentApp, 'POST', '/account/deactivate', { password: 'secret', confirm: 'DEACTIVATE' });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /students cannot deactivate/i);

  r = await httpRequest(teacherApp, 'POST', '/account/deactivate', { password: 'secret', confirm: 'deactivate' });
  assert.equal(r.status, 422);

  r = await httpRequest(teacherApp, 'POST', '/account/deactivate', { password: '', confirm: 'DEACTIVATE' });
  assert.equal(r.status, 422);
});

test('Auth router 2FA verification & password update endpoints enforce input & auth checks', async () => {
  const app = express();
  app.use(express.json());
  app.use('/auth', authRouter);
  app.use(errorHandler);

  // Unauthenticated /update-password rejected at 401
  let r = await httpRequest(app, 'POST', '/auth/update-password', { password: 'newpassword123' });
  assert.equal(r.status, 401);

  // /mfa/verify-login validates UUID and 6-digit TOTP code
  r = await httpRequest(app, 'POST', '/auth/mfa/verify-login', {
    mfaToken: 'short',
    factorId: FACTOR_ID,
    challengeId: FACTOR_ID,
    code: '123456',
  });
  assert.equal(r.status, 422);

  r = await httpRequest(app, 'POST', '/auth/mfa/verify-login', {
    mfaToken: 'valid-token-length-example',
    factorId: FACTOR_ID,
    challengeId: FACTOR_ID,
    code: '12345',
  });
  assert.equal(r.status, 422);
});
