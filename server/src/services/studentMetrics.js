import { requireDb } from '../config/supabase.js';

/** Attendance taken in the last 180 days, as a percentage per student. Late still counts as present. */
export async function attendanceByStudent(schoolId, studentIds) {
  if (!studentIds?.length) return {};
  const since = new Date();
  since.setDate(since.getDate() - 180);
  const { data, error } = await requireDb().from('attendance_records')
    .select('student_id, attendance_status')
    .eq('school_id', schoolId)
    .in('student_id', studentIds)
    .gte('attendance_date', since.toISOString().slice(0, 10))
    .limit(30000);
  if (error) return {};
  const totals = {};
  for (const row of data || []) {
    const bucket = (totals[row.student_id] ||= { total: 0, attended: 0 });
    bucket.total += 1;
    if (row.attendance_status === 'present' || row.attendance_status === 'late') bucket.attended += 1;
  }
  const result = {};
  for (const [id, bucket] of Object.entries(totals)) {
    result[id] = bucket.total ? Math.round((bucket.attended / bucket.total) * 100) : null;
  }
  return result;
}
