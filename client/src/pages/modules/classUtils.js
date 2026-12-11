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

const COLOR_STORE_KEY = 'emadaaris.classHeaderColors';
export const DEFAULT_CLASS_COLOR = '#3b82f6';

export function isHexColor(value) {
  return /^#[0-9a-fA-F]{6}$/.test(String(value || '').trim());
}

export function persistClassColor(classId, color) {
  if (!classId || !isHexColor(color)) return;
  try {
    const raw = localStorage.getItem(COLOR_STORE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[classId] = color;
    localStorage.setItem(COLOR_STORE_KEY, JSON.stringify(map));
  } catch { /* ignore storage quota or private browsing errors */ }
}

export const CLASS_SHIFTS = [
  { value: 'morning', label: 'Morning Shift', shortLabel: 'Morning' },
  { value: 'afternoon', label: 'Afternoon Shift', shortLabel: 'Afternoon' },
];

export function normalizeShift(value) {
  const clean = String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (clean === 'morning' || clean === 'morning shift' || clean === 'am') return 'morning';
  if (clean === 'afternoon' || clean === 'afternoon shift' || clean === 'pm') return 'afternoon';
  return '';
}

export function shiftLabel(value, fallback = 'No shift') {
  const s = normalizeShift(value);
  if (s === 'morning') return 'Morning Shift';
  if (s === 'afternoon') return 'Afternoon Shift';
  return fallback;
}

export function shiftBadgeStyle(value) {
  const s = normalizeShift(value);
  if (s === 'morning') {
    return { background: '#fef3c7', color: '#b45309', borderColor: '#fde68a' };
  }
  if (s === 'afternoon') {
    return { background: '#e0e7ff', color: '#3730a3', borderColor: '#c7d2fe' };
  }
  return { background: '#f1f5f9', color: '#475569', borderColor: '#e2e8f0' };
}

export function resolveClassColor(cls) {
  if (isHexColor(cls?.header_color)) return cls.header_color;
  if (cls?.id) {
    try {
      const raw = localStorage.getItem(COLOR_STORE_KEY);
      const map = raw ? JSON.parse(raw) : {};
      if (isHexColor(map?.[cls.id])) return map[cls.id];
    } catch { /* ignore storage errors */ }
  }
  return DEFAULT_CLASS_COLOR;
}
