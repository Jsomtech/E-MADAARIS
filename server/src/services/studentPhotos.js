/**
 * Shared student photo resolver and bidirectional sync helpers.
 *
 * A student can upload a self-service avatar via Account & Security (`school_users.avatar_url`),
 * while school administrators create/manage student photos and view rosters via `students.photo_url`.
 * Keeping both in sync — and coalescing on reads — ensures administrators, teachers, parents,
 * and students always see the most recently updated profile picture everywhere.
 */

const MISSING_COLUMN = /column .* does not exist|schema cache|Could not find the .* column/i;

export function pickEffectiveStudentPhoto(student, schoolUser = null) {
  const sPhoto = student?.photo_url || null;
  const uAvatar = schoolUser?.avatar_url || null;
  if (!uAvatar) return sPhoto;
  if (!sPhoto) return uAvatar;
  if (sPhoto === uAvatar) return sPhoto;

  const sTime = student?.updated_at ? Date.parse(student.updated_at) : NaN;
  const uTime = schoolUser?.updated_at ? Date.parse(schoolUser.updated_at) : NaN;
  if (Number.isFinite(uTime) && Number.isFinite(sTime)) {
    return uTime >= sTime ? uAvatar : sPhoto;
  }
  if (Number.isFinite(uTime) && !Number.isFinite(sTime)) return uAvatar;
  return sPhoto;
}

async function fetchSchoolUserAvatars(supabase, schoolId, userIds) {
  const cleanIds = [...new Set((userIds || []).filter(Boolean))];
  if (!supabase || !schoolId || !cleanIds.length) return new Map();

  let res = await supabase
    .from('school_users')
    .select('id, avatar_url, updated_at')
    .eq('school_id', schoolId)
    .in('id', cleanIds);

  if (res.error && MISSING_COLUMN.test(res.error.message || '')) {
    res = await supabase
      .from('school_users')
      .select('id, avatar_url')
      .eq('school_id', schoolId)
      .in('id', cleanIds);
  }
  if (res.error || !res.data) return new Map();
  return new Map(res.data.map((u) => [u.id, u]));
}

/**
 * Given flat student rows (having optional `user_id`, `photo_url`, `updated_at`),
 * returns new objects whose `photo_url` reflects the newest photo across
 * `students.photo_url` and `school_users.avatar_url`.
 */
export async function attachStudentPhotos(supabase, schoolId, rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length || !supabase || !schoolId) return list;

  // When a student query omitted `user_id` or `updated_at`, resolve missing `user_id`s
  // automatically from `students.id` so older or partial projections still stay in sync.
  const missingUserLookupIds = list
    .filter((row) => row?.id && !row.user_id)
    .map((row) => row.id);

  let studentMetaById = new Map();
  if (missingUserLookupIds.length) {
    const metaRes = await supabase
      .from('students')
      .select('id, user_id, updated_at')
      .eq('school_id', schoolId)
      .in('id', [...new Set(missingUserLookupIds)]);
    if (!metaRes.error && metaRes.data) {
      studentMetaById = new Map(metaRes.data.map((s) => [s.id, s]));
    }
  }

  const userIds = list
    .map((row) => row?.user_id || studentMetaById.get(row?.id)?.user_id)
    .filter(Boolean);
  if (!userIds.length) return list;

  const userMap = await fetchSchoolUserAvatars(supabase, schoolId, userIds);
  if (!userMap.size) return list;

  return list.map((row) => {
    if (!row) return row;
    const meta = row.id ? studentMetaById.get(row.id) : null;
    const effectiveUserId = row.user_id || meta?.user_id || null;
    const su = effectiveUserId ? userMap.get(effectiveUserId) : null;
    if (!su) return row;
    const mergedStudent = meta && !row.updated_at
      ? { ...row, updated_at: meta.updated_at }
      : row;
    const effectivePhoto = pickEffectiveStudentPhoto(mergedStudent, su);
    if (effectivePhoto === (row.photo_url ?? null)) return row;
    return { ...row, photo_url: effectivePhoto };
  });
}

/**
 * Fill `avatar_url` on `school_users` directory rows from linked `students.photo_url`
 * if the school_users row lacks one or the student record photo is newer.
 */
export async function attachUserStudentAvatars(supabase, schoolId, userRows) {
  const list = Array.isArray(userRows) ? userRows : [];
  const ids = list.map((u) => u?.id).filter(Boolean);
  if (!ids.length || !supabase || !schoolId) return list;

  const { data: students, error } = await supabase
    .from('students')
    .select('id, user_id, photo_url, updated_at')
    .eq('school_id', schoolId)
    .in('user_id', [...new Set(ids)]);
  if (error || !students?.length) return list;

  const studentByUserId = new Map();
  for (const s of students) {
    if (s.user_id && !studentByUserId.has(s.user_id)) {
      studentByUserId.set(s.user_id, s);
    }
  }

  return list.map((u) => {
    const s = u?.id ? studentByUserId.get(u.id) : null;
    if (!s) return u;
    const effective = pickEffectiveStudentPhoto(s, u);
    if (effective === (u.avatar_url ?? null)) return u;
    return { ...u, avatar_url: effective };
  });
}

/** Propagate an updated `school_users.avatar_url` to any linked `students` record. */
export async function syncLinkedStudentPhoto(supabase, { schoolId, userId, url }) {
  if (!supabase || !schoolId || !userId) return;
  try {
    await supabase
      .from('students')
      .update({ photo_url: url ?? null, updated_at: new Date().toISOString() })
      .eq('school_id', schoolId)
      .eq('user_id', userId);
  } catch { /* best effort sync for linked student profile */ }
}

/** Propagate an updated `students.photo_url` to the linked `school_users` account. */
export async function syncLinkedUserAvatar(supabase, { schoolId, userId, url }) {
  if (!supabase || !schoolId || !userId) return;
  try {
    await supabase
      .from('school_users')
      .update({ avatar_url: url ?? null, updated_at: new Date().toISOString() })
      .eq('id', userId)
      .eq('school_id', schoolId);
  } catch { /* best effort sync for linked login avatar */ }
}
