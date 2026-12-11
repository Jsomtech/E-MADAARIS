import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { DEFAULT_ROLE_PERMISSIONS } from '../src/config/roleDefaults.js';
import { errorHandler } from '../src/middleware/error.js';
import { validateContestableSelections } from '../src/services/elections.js';
import { electionsRouter } from '../src/api/flows/elections.js';

const SCHOOL_ID = '11111111-1111-1111-1111-111111111111';
const ELECTION_ID = '22222222-2222-2222-2222-222222222222';
const POS_PRES = '33333333-3333-3333-3333-333333333331';
const POS_VP = '33333333-3333-3333-3333-333333333332';
const CAND_PRES = '44444444-4444-4444-4444-444444444441';
const CAND_VP_DRAFT = '44444444-4444-4444-4444-444444444442';
const CAND_VP_PUB = '44444444-4444-4444-4444-444444444443';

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

test('validateContestableSelections allows ballot when uncontested seats have zero published candidates', () => {
  const positions = [
    { id: POS_PRES, position_key: 'president', position_name: 'Student Council President' },
    { id: POS_VP, position_key: 'vice_president', position_name: 'Student Council Vice President' },
  ];
  // Vice President only has an unpublished/pending applicant (or zero applicants)
  const publishedCandidates = [
    { id: CAND_PRES, position_id: POS_PRES, application_status: 'approved', is_published: true },
    { id: CAND_VP_DRAFT, position_id: POS_VP, application_status: 'pending', is_published: false },
  ];

  // Selecting President succeeds even though VP has no standing published candidates
  const okRes = validateContestableSelections({
    positions,
    publishedCandidates,
    selections: [{ position_id: POS_PRES, candidate_id: CAND_PRES }],
  });
  assert.deepEqual(okRes, { ok: true, positionsAnswered: 1 });

  // Submitting empty or duplicate or picking an unpublished candidate still fails
  assert.equal(validateContestableSelections({ positions, publishedCandidates, selections: [] }).error, 'incomplete_ballot');
  assert.equal(validateContestableSelections({
    positions,
    publishedCandidates,
    selections: [
      { position_id: POS_PRES, candidate_id: CAND_PRES },
      { position_id: POS_VP, candidate_id: CAND_VP_DRAFT },
    ],
  }).error, 'candidate_not_standing');

  // Once VP also has an approved + published candidate, both seats are required
  const bothPublished = [
    ...publishedCandidates,
    { id: CAND_VP_PUB, position_id: POS_VP, application_status: 'approved', is_published: true },
  ];
  assert.equal(validateContestableSelections({
    positions,
    publishedCandidates: bothPublished,
    selections: [{ position_id: POS_PRES, candidate_id: CAND_PRES }],
  }).error, 'incomplete_ballot');

  // Wrong-position swap rejected
  assert.equal(validateContestableSelections({
    positions,
    publishedCandidates: bothPublished,
    selections: [
      { position_id: POS_PRES, candidate_id: CAND_VP_PUB },
      { position_id: POS_VP, candidate_id: CAND_PRES },
    ],
  }).error, 'candidate_not_standing');

  // Complete valid ballot across all contestable seats passes
  assert.deepEqual(validateContestableSelections({
    positions,
    publishedCandidates: bothPublished,
    selections: [
      { position_id: POS_PRES, candidate_id: CAND_PRES },
      { position_id: POS_VP, candidate_id: CAND_VP_PUB },
    ],
  }), { ok: true, positionsAnswered: 2 });
});

test('Elections ballot route enforces role permission and rejects empty selections before DB', async () => {
  const makeApp = (role, permissions) => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.auth = {
        type: 'school',
        userId: '55555555-5555-5555-5555-555555555555',
        schoolId: SCHOOL_ID,
        school: { id: SCHOOL_ID, status: 'active' },
        roles: [role],
        permissions,
      };
      next();
    });
    app.use('/elections', electionsRouter);
    app.use(errorHandler);
    return app;
  };

  // Teacher does not have elections.submit permission -> 403
  const teacherApp = makeApp('teacher', DEFAULT_ROLE_PERMISSIONS.teacher);
  const teacherVote = await httpRequest(teacherApp, 'POST', `/elections/${ELECTION_ID}/ballot`, {
    selections: [{ position_id: POS_PRES, candidate_id: CAND_PRES }],
  });
  assert.equal(teacherVote.status, 403);

  // Student with elections.submit submitting empty selections -> 422 Zod validation error
  const studentApp = makeApp('student', DEFAULT_ROLE_PERMISSIONS.student);
  const emptyVote = await httpRequest(studentApp, 'POST', `/elections/${ELECTION_ID}/ballot`, {
    selections: [],
  });
  assert.equal(emptyVote.status, 422);
});
