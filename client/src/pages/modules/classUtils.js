/** Shared formatting helpers for Class Management cards, enrolled table, and unassigned pool. */

export function studentNameOf(student) {
  return student?.full_name
    || [student?.first_name, student?.middle_name, student?.last_name].filter(Boolean).join(' ')
    || '—';
}

export function initialsOf(value) {
  return String(value || '')
    .trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '').join('') || '?';
}

export function pct(part, whole) {
  return whole ? Math.min(100, Math.round((part / whole) * 100)) : 0;
}

export function shortDate(value) {
  if (!value) return '—';
  const raw = String(value).slice(0, 10);
  const parts = raw.split('-');
  if (parts.length !== 3) return raw;
  return `${Number(parts[1])}/${Number(parts[2])}/${parts[0]}`;
}

export function formatAttendance(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return null;
  const num = Number(value);
  return `${Number(num.toFixed(2))}%`;
}

export function attendanceTone(value) {
  if (value === null || value === undefined) return 'neutral';
  if (value >= 75) return 'ok';
  if (value >= 50) return 'warn';
  return 'danger';
}
