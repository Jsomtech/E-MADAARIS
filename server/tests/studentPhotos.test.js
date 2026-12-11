import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachStudentPhotos,
  attachUserStudentAvatars,
  pickEffectiveStudentPhoto,
  syncLinkedStudentPhoto,
  syncLinkedUserAvatar,
} from '../src/services/studentPhotos.js';

const SCHOOL_A = '11111111-1111-1111-1111-111111111111';
const SCHOOL_B = '11111111-1111-1111-1111-111111111112';
const USER_1 = '22222222-2222-2222-2222-222222222221';
const USER_2 = '22222222-2222-2222-2222-222222222222';
const USER_3 = '22222222-2222-2222-2222-222222222223';
const STU_1 = '33333333-3333-3333-3333-333333333331';
const STU_2 = '33333333-3333-3333-3333-333333333332';
const STU_3 = '33333333-3333-3333-3333-333333333333';

test('pickEffectiveStudentPhoto resolves self-uploaded avatar even when admission photo_url is null or older', () => {
  assert.equal(
    pickEffectiveStudentPhoto({ photo_url: null, updated_at: '2026-09-01T10:00:00Z' }, { avatar_url: 'https://cdn/selfie.jpg', updated_at: '2026-08-01T10:00:00Z' }),
    'https://cdn/selfie.jpg',
  );
  assert.equal(
    pickEffectiveStudentPhoto({ photo_url: 'https://cdn/old.jpg', updated_at: '2026-09-01T10:00:00Z' }, { avatar_url: 'https://cdn/newer-selfie.jpg', updated_at: '2026-09-02T10:00:00Z' }),
    'https://cdn/newer-selfie.jpg',
  );
  assert.equal(
    pickEffectiveStudentPhoto({ photo_url: 'https://cdn/newest-id.jpg', updated_at: '2026-09-05T10:00:00Z' }, { avatar_url: 'https://cdn/older-selfie.jpg', updated_at: '2026-09-02T10:00:00Z' }),
    'https://cdn/newest-id.jpg',
  );
  assert.equal(
    pickEffectiveStudentPhoto({ photo_url: 'https://cdn/admission.jpg' }, null),
    'https://cdn/admission.jpg',
  );
});

test('attachStudentPhotos enriches student lists from school_users within the same school only', async () => {
  const schoolUsersRows = [
    { id: USER_1, school_id: SCHOOL_A, avatar_url: 'https://cdn/student1-account.jpg', updated_at: '2026-10-05T12:00:00Z' },
    { id: USER_2, school_id: SCHOOL_A, avatar_url: 'https://cdn/student2-account.jpg', updated_at: '2026-10-01T12:00:00Z' },
    { id: USER_3, school_id: SCHOOL_B, avatar_url: 'https://cdn/other-school-secret.jpg', updated_at: '2026-10-10T12:00:00Z' },
  ];
  const studentRowsTable = [
    { id: STU_1, school_id: SCHOOL_A, user_id: USER_1, photo_url: null, updated_at: '2026-10-01T09:00:00Z' },
    { id: STU_2, school_id: SCHOOL_A, user_id: USER_2, photo_url: 'https://cdn/student2-admin.jpg', updated_at: '2026-10-08T09:00:00Z' },
    { id: STU_3, school_id: SCHOOL_A, user_id: USER_3, photo_url: null, updated_at: '2026-10-01T09:00:00Z' },
  ];

  const makeQuery = (source) => {
    const filters = [];
    const chain = {
      select() { return chain; },
      eq(col, val) { filters.push((r) => r[col] === val); return chain; },
      in(col, vals) { filters.push((r) => vals.includes(r[col])); return chain; },
      then(resolve) {
        const filtered = source.filter((r) => filters.every((fn) => fn(r)));
        return Promise.resolve({ data: filtered, error: null }).then(resolve);
      },
    };
    return chain;
  };

  const mockSupabase = {
    from(table) {
      if (table === 'school_users') return makeQuery(schoolUsersRows);
      if (table === 'students') return makeQuery(studentRowsTable);
      return makeQuery([]);
    },
  };

  // Partial rows omitting user_id/updated_at (like older projections) still enrich via students.id lookup,
  // and School B's school_users row (USER_3) is strictly excluded by school_id scoping.
  const enriched = await attachStudentPhotos(mockSupabase, SCHOOL_A, [
    { id: STU_1, full_name: 'Amina Hassan', photo_url: null },
    { id: STU_2, user_id: USER_2, full_name: 'Yusuf Ali', photo_url: 'https://cdn/student2-admin.jpg', updated_at: '2026-10-08T09:00:00Z' },
    { id: STU_3, user_id: USER_3, full_name: 'Cross Tenant Probe', photo_url: null },
  ]);

  assert.equal(enriched[0].photo_url, 'https://cdn/student1-account.jpg');
  assert.equal(enriched[1].photo_url, 'https://cdn/student2-admin.jpg');
  assert.equal(enriched[2].photo_url, null);
});

test('attachUserStudentAvatars and bidirectional sync helpers propagate updated photos', async () => {
  const updatedCalls = [];
  const studentRowsTable = [
    { id: STU_1, school_id: SCHOOL_A, user_id: USER_1, photo_url: 'https://cdn/official-id.jpg', updated_at: '2026-11-01T10:00:00Z' },
  ];

  const mockSupabase = {
    from(table) {
      const filters = [];
      let patchPayload = null;
      const chain = {
        select() { return chain; },
        update(patch) { patchPayload = patch; return chain; },
        eq(col, val) { filters.push([col, val]); return chain; },
        in(col, vals) { filters.push([col, vals]); return chain; },
        then(resolve) {
          if (patchPayload) {
            updatedCalls.push({ table, patch: patchPayload, filters: [...filters] });
            return Promise.resolve({ data: null, error: null }).then(resolve);
          }
          const matched = (table === 'students' ? studentRowsTable : []).filter((row) => filters.every(([col, val]) => (
            Array.isArray(val) ? val.includes(row[col]) : row[col] === val
          )));
          return Promise.resolve({ data: matched, error: null }).then(resolve);
        },
      };
      return chain;
    },
  };

  const directoryRows = await attachUserStudentAvatars(mockSupabase, SCHOOL_A, [
    { id: USER_1, full_name: 'Amina Hassan', avatar_url: null, updated_at: '2026-10-01T10:00:00Z' },
    { id: USER_2, full_name: 'Teacher Ali', avatar_url: 'https://cdn/teacher.jpg', updated_at: '2026-10-01T10:00:00Z' },
  ]);
  assert.equal(directoryRows[0].avatar_url, 'https://cdn/official-id.jpg');
  assert.equal(directoryRows[1].avatar_url, 'https://cdn/teacher.jpg');

  await syncLinkedStudentPhoto(mockSupabase, { schoolId: SCHOOL_A, userId: USER_1, url: 'https://cdn/selfie-2.jpg' });
  await syncLinkedUserAvatar(mockSupabase, { schoolId: SCHOOL_A, userId: USER_2, url: 'https://cdn/id-2.jpg' });

  assert.equal(updatedCalls.length, 2);
  assert.equal(updatedCalls[0].table, 'students');
  assert.equal(updatedCalls[0].patch.photo_url, 'https://cdn/selfie-2.jpg');
  assert.deepEqual(updatedCalls[0].filters, [['school_id', SCHOOL_A], ['user_id', USER_1]]);

  assert.equal(updatedCalls[1].table, 'school_users');
  assert.equal(updatedCalls[1].patch.avatar_url, 'https://cdn/id-2.jpg');
  assert.deepEqual(updatedCalls[1].filters, [['id', USER_2], ['school_id', SCHOOL_A]]);
});
