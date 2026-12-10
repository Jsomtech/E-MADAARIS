import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import {
  computeFinanceDashboard,
  financeRouter,
} from '../src/api/flows/finance.js';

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
  app.use('/finance', financeRouter);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message }));
  return app;
}

test('Finance RBAC blocks student/parent portal reads on dashboard & blocks teachers from finance endpoints', async () => {
  const studentApp = makeApp('student', DEFAULT_ROLE_PERMISSIONS.student);
  assert.equal((await httpRequest(studentApp, 'GET', '/finance/dashboard')).status, 403);
  assert.equal((await httpRequest(studentApp, 'POST', '/finance/discounts', { assignment_id: USER_ID, discount: 5 })).status, 403);

  const parentApp = makeApp('parent', DEFAULT_ROLE_PERMISSIONS.parent);
  assert.equal((await httpRequest(parentApp, 'GET', '/finance/dashboard')).status, 403);

  const teacherApp = makeApp('teacher', DEFAULT_ROLE_PERMISSIONS.teacher);
  assert.equal((await httpRequest(teacherApp, 'GET', '/finance/dashboard')).status, 403);
  assert.equal((await httpRequest(teacherApp, 'POST', '/finance/payments', { student_id: USER_ID, amount: 15 })).status, 403);

  const adminApp = makeApp('school_admin', DEFAULT_ROLE_PERMISSIONS.school_admin);
  const badDiscount = await httpRequest(adminApp, 'POST', '/finance/discounts', { assignment_id: 'not-a-uuid', discount: 10 });
  assert.notEqual(badDiscount.status, 200);
});

test('computeFinanceDashboard accurately computes KPI totals, status distribution, 6-month trend & class shares', () => {
  const res = computeFinanceDashboard({
    yearTarget: 2026,
    currentMonth: '2026-12',
    classes: [{ id: 'c1', name: 'Class 10A' }, { id: 'c2', name: 'Class 9A' }],
    students: [
      { id: 's1', class_id: 'c1' }, // Paid 2026-11 and 2026-12
      { id: 's2', class_id: 'c1' }, // Paid 2026-11, owes 2026-12 (pending)
      { id: 's3', class_id: 'c2' }, // Missed 2026-11 and 2026-12 (overdue)
    ],
    monthlyFees: [
      { class_id: 'c1', amount: 20 },
      { class_id: 'c2', amount: 15 },
    ],
    assignments: [
      { student_id: 's2', amount: 50, discount: 10, paid_amount: 15, status: 'partial' }, // 25 invoice debt
    ],
    payments: [
      { id: 'p1', student_id: 's1', amount: 20, period_month: '2026-11', paid_at: '2026-11-05T10:00:00Z', reversed: false, status: 'successful', students: { class_id: 'c1', classes: { name: 'Class 10A' } } },
      { id: 'p2', student_id: 's1', amount: 20, period_month: '2026-12', paid_at: '2026-12-05T10:00:00Z', reversed: false, status: 'successful', students: { class_id: 'c1', classes: { name: 'Class 10A' } } },
      { id: 'p3', student_id: 's2', amount: 20, period_month: '2026-11', paid_at: '2026-11-08T10:00:00Z', reversed: false, status: 'successful', students: { class_id: 'c1', classes: { name: 'Class 10A' } } },
    ],
  });

  assert.equal(res.stats.totalStudents, 3);
  assert.equal(res.stats.collected, 60);
  // Outstanding = 2026-12 pending (s2: 20 + s3: 15 = 35) + 2026-11 overdue (s3: 15) + invoice (25) = 75
  assert.equal(res.stats.outstanding, 75);
  assert.equal(res.stats.paidStudents, 1);
  assert.equal(res.stats.pendingStudents, 1);
  assert.equal(res.stats.overdueStudents, 1);
  assert.equal(res.monthlySeries.length, 6);
  assert.equal(res.byClass[0].name, 'Class 10A');
  assert.equal(res.byClass[0].percent, 100);
});
