// Shared helpers for the authenticated teacher's published timetable.
// Builds professional weekly-grid columns (periods + interleaved breaks) from
// school configuration + this teacher's lessons, mirroring admin timetable grids.
import { DAYS, DAY_SHORT, minuteOfDay, timeText } from './timetableUtils.js';

export const SCHOOL_DAYS_ORDER = DAYS;

const SHORT_TO_FULL = {
  sat: 'Saturday', saturday: 'Saturday',
  sun: 'Sunday', sunday: 'Sunday',
  mon: 'Monday', monday: 'Monday',
  tue: 'Tuesday', tuesday: 'Tuesday',
  wed: 'Wednesday', wednesday: 'Wednesday',
  thu: 'Thursday', thursday: 'Thursday',
  fri: 'Friday', friday: 'Friday',
};

export function normDay(d) {
  return SHORT_TO_FULL[String(d || '').trim().toLowerCase()] || d;
}

export function fmtTimeHHMM(v) {
  if (!v) return '';
  return String(v).slice(0, 5);
}

export function dayShort(day) {
  return DAY_SHORT[normDay(day)] || String(day || '').slice(0, 3);
}

/** Normalize working-day strings (Sat..Fri / full names) to ordered full names. */
export function normalizeWorkingDays(days, fallback = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday']) {
  const list = Array.isArray(days) ? days : [];
  const seen = new Set(list.map((d) => normDay(d)).filter((d) => DAYS.includes(d)));
  const ordered = DAYS.filter((d) => seen.has(d));
  return ordered.length ? ordered : [...fallback];
}

/**
 * Effective ordered periods for the teacher grid. Prefers server `periodSlots`,
 * then school `periods`, then periods derived from lessons; pads to `periodsPerDay`.
 */
export function resolvePeriods(data, lessons = []) {
  const slots = (data?.periodSlots && data.periodSlots.length)
    ? data.periodSlots
    : (data?.periods || []).map((p, idx) => ({
      period_number: Number(p.period_number ?? p.sort_order) || idx + 1,
      name: p.name || `Period ${idx + 1}`,
      start_time: p.start_time,
      end_time: p.end_time,
    }));

  const map = new Map();
  for (const s of slots) {
    const num = Number(s.period_number ?? s.sort_order) || 1;
    map.set(num, {
      kind: 'period',
      key: `p-${num}`,
      periodNumber: num,
      label: s.name || `Period ${num}`,
      start: fmtTimeHHMM(s.start_time),
      end: fmtTimeHHMM(s.end_time),
    });
  }
  for (const l of lessons) {
    const num = Number(l.period_number) || 1;
    if (!map.has(num)) {
      map.set(num, {
        kind: 'period', key: `p-${num}`, periodNumber: num, label: `Period ${num}`,
        start: fmtTimeHHMM(l.start_time), end: fmtTimeHHMM(l.end_time),
      });
    }
  }
  const ordered = [...map.values()].sort((a, b) => a.periodNumber - b.periodNumber);
  return ordered;
}

/** Breaks applicable to a given day. */
export function breaksForDay(breaks = [], day, workingDays = []) {
  const full = normDay(day);
  return (breaks || []).filter((b) => {
    const days = (b.applicable_days && b.applicable_days.length ? b.applicable_days.map(normDay) : workingDays.map(normDay));
    return days.includes(full);
  });
}

/** Build lesson lookup keyed by `day|period`. */
export function lessonsBySlot(lessons = []) {
  const map = new Map();
  for (const l of lessons) {
    const key = `${normDay(l.day_of_week)}|${Number(l.period_number) || 1}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(l);
  }
  return map;
}

/** Minutes helpers re-exported. */
export { minuteOfDay, timeText };

/** True when the signed-in account is a pure teacher (not admin/principal/registrar/exam_officer/manager). */
export function isTeacherOnlyAccount(profile, can) {
  const canManage = Boolean(
    can?.('timetable.manage') || can?.('timetable.create') || can?.('timetable.edit') || can?.('school.edit'),
  );
  const roles = profile?.roles || [];
  const staffManager = roles.some((r) => ['school_admin', 'principal', 'vice_principal', 'registrar', 'exam_officer'].includes(r));
  return !canManage && !staffManager && (profile?.primaryRole === 'teacher' || roles.includes('teacher'));
}

/** Calendar day name in a school timezone (falls back to browser local). */
export function todayNameTz(tz) {
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz || undefined, weekday: 'long' }).format(new Date());
  } catch {
    return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date().getDay()];
  }
}

/** ISO yyyy-mm-dd for "today" in a school timezone. */
export function todayISOTz(tz) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** Localized full date label e.g. "Saturday, April 26, 2025" in school timezone. */
export function formatDateLongTz(tz, date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz || undefined,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }).format(date);
  } catch {
    return date.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
  }
}

/** Start/end window of the school week for a reference ISO date + optional week offset. */
export function schoolWeekWindow(refISO, days, weekOffset = 0) {
  const order = DAYS;
  const firstDay = (days && days.length ? normDay(days[0]) : 'Saturday');
  const d = new Date(`${refISO}T00:00:00`);
  const jsDay = d.getDay();
  const full = order[jsDay === 6 ? 0 : jsDay + 1];
  const offset = order.indexOf(full) - order.indexOf(firstDay);
  const start = new Date(d);
  start.setDate(d.getDate() - ((offset + order.length) % order.length) + (weekOffset * 7));
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  const fmt = (x) => x.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return {
    start,
    end,
    label: `${fmt(start)} – ${fmt(end)}`,
    year: end.getFullYear(),
    dateForDay: (dayName) => {
      const idx = order.indexOf(normDay(dayName));
      const firstIdx = order.indexOf(firstDay);
      const diff = idx >= 0 ? (idx - firstIdx + 7) % 7 : 0;
      const target = new Date(start);
      target.setDate(start.getDate() + diff);
      return target;
    },
  };
}
