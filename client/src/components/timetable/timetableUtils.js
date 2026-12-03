/**
 * Shared timetable domain helpers: week ordering, working-day normalization,
 * period timeline with automatic break/gap detection, accessible subject palette,
 * and school-wide teacher/classroom clash detection.
 */

export const DAYS = [
  'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday',
];

export const DAY_SHORT = {
  Saturday: 'Sat',
  Sunday: 'Sun',
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
};

export const DAY_LABEL = {
  Saturday: 'sections.daySat',
  Sunday: 'sections.daySun',
  Monday: 'sections.dayMon',
  Tuesday: 'sections.dayTue',
  Wednesday: 'sections.dayWed',
  Thursday: 'sections.dayThu',
  Friday: 'sections.dayFri',
};

const SHORT_TO_FULL = {
  sat: 'Saturday', saturday: 'Saturday',
  sun: 'Sunday', sunday: 'Sunday',
  mon: 'Monday', monday: 'Monday',
  tue: 'Tuesday', tuesday: 'Tuesday',
  wed: 'Wednesday', wednesday: 'Wednesday',
  thu: 'Thursday', thursday: 'Thursday',
  fri: 'Friday', friday: 'Friday',
};

const DEFAULT_WORKING = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];

export const todayName = () => (
  ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date().getDay()]
);

export const nowMinutes = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};

export const timeText = (value) => (value ? String(value).slice(0, 5) : '');

export const minuteOfDay = (value) => {
  const text = timeText(value);
  if (!text || !text.includes(':')) return null;
  const [h, m] = text.split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
};

export const clock = (minutes) => {
  const clamped = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
};

export const periodTime = (period) => {
  const span = [timeText(period?.start_time), timeText(period?.end_time)].filter(Boolean).join(' – ');
  return span || '—';
};

export const periodDurationMinutes = (period) => {
  const start = minuteOfDay(period?.start_time);
  const end = minuteOfDay(period?.end_time);
  if (start == null || end == null || end <= start) return null;
  return end - start;
};

export const formatDuration = (minutes) => {
  if (minutes == null || minutes <= 0) return '';
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
};

export const initials = (name) => (
  String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '').join('') || '?'
);

export function workingDaySet(schoolWorkingDays) {
  if (!Array.isArray(schoolWorkingDays) || !schoolWorkingDays.length) {
    return new Set(DEFAULT_WORKING);
  }
  const mapped = schoolWorkingDays
    .map((d) => SHORT_TO_FULL[String(d || '').trim().toLowerCase()])
    .filter(Boolean);
  return mapped.length ? new Set(mapped) : new Set(DEFAULT_WORKING);
}

export function sortPeriods(periods) {
  return [...(periods || [])].sort((a, b) => {
    const at = timeText(a.start_time) || '99:99';
    const bt = timeText(b.start_time) || '99:99';
    return at.localeCompare(bt) || (Number(a.sort_order) || 0) - (Number(b.sort_order) || 0);
  });
}

/**
 * Interleaves school periods with detected Break/Gap rows when consecutive periods
 * have a gap of at least 5 minutes (e.g. 10:15 -> 10:35 = 20m break).
 */
export function buildPeriodTimeline(sortedPeriods) {
  const items = [];
  for (let i = 0; i < sortedPeriods.length; i += 1) {
    const period = sortedPeriods[i];
    if (i > 0) {
      const prev = sortedPeriods[i - 1];
      const prevEnd = minuteOfDay(prev.end_time);
      const currStart = minuteOfDay(period.start_time);
      if (prevEnd != null && currStart != null && currStart - prevEnd >= 5) {
        items.push({
          kind: 'break',
          id: `break-${prev.id}-${period.id}`,
          start_time: prev.end_time,
          end_time: period.start_time,
          minutes: currStart - prevEnd,
        });
      }
    }
    items.push({
      kind: 'period',
      id: period.id,
      period,
      minutes: periodDurationMinutes(period),
    });
  }
  return items;
}

/**
 * Flags period time issues (end <= start, or overlap with another period)
 * so admins spot scheduling setup mistakes immediately in the Period Manager.
 */
export function detectPeriodIssues(sortedPeriods) {
  const issues = new Map();
  const parsed = sortedPeriods.map((p) => ({
    period: p,
    start: minuteOfDay(p.start_time),
    end: minuteOfDay(p.end_time),
  }));

  for (let i = 0; i < parsed.length; i += 1) {
    const a = parsed[i];
    const msgs = [];
    if (a.start != null && a.end != null && a.end <= a.start) {
      msgs.push('End time must be after start time');
    }
    for (let j = 0; j < parsed.length; j += 1) {
      if (i === j) continue;
      const b = parsed[j];
      if (a.start == null || a.end == null || b.start == null || b.end == null) continue;
      if (a.end <= a.start || b.end <= b.start) continue;
      if (a.start < b.end && b.start < a.end) {
        msgs.push(`Overlaps ${b.period.name}`);
      }
    }
    if (msgs.length) issues.set(a.period.id, msgs);
  }
  return issues;
}

/**
 * Live status for a lesson slot relative to the current weekday and minute.
 */
export function lessonLiveStatus(day, period, nowDay, nowMin) {
  if (day !== nowDay) return 'other';
  const start = minuteOfDay(period?.start_time);
  const end = minuteOfDay(period?.end_time);
  if (start == null || end == null) return 'today';
  if (start <= nowMin && nowMin < end) return 'now';
  if (end <= nowMin) return 'done';
  return 'upcoming';
}

/**
 * Deterministic, accessible high-contrast subject palette.
 * Keeps every subject visually distinct across grids, lists and legends.
 */
const SUBJECT_PALETTES = [
  { bg: '#f3efff', border: '#d9ccff', accent: '#6027ff', text: '#3b12b3' }, // violet (brand)
  { bg: '#eef4ff', border: '#c7dcff', accent: '#2563eb', text: '#1e3a8a' }, // royal blue
  { bg: '#ecfdf5', border: '#b7f0d4', accent: '#059669', text: '#065f46' }, // emerald
  { bg: '#fff7ed', border: '#fed7aa', accent: '#d97706', text: '#92400e' }, // amber
  { bg: '#fdf2f8', border: '#fbcfe8', accent: '#db2777', text: '#9d174d' }, // rose/pink
  { bg: '#ecfeff', border: '#bae6fd', accent: '#0284c7', text: '#075985' }, // cyan/sky
  { bg: '#f0fdf4', border: '#bbf7d0', accent: '#16a34a', text: '#166534' }, // green
  { bg: '#fef2f2', border: '#fecaca', accent: '#dc2626', text: '#991b1b' }, // crimson
  { bg: '#f5f3ff', border: '#ddd6fe', accent: '#7c3aed', text: '#5b21b6' }, // purple
  { bg: '#f0fdfa', border: '#99f6e4', accent: '#0d9488', text: '#115e59' }, // teal
];

export function subjectColor(key) {
  const str = String(key || 'subject');
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = ((hash << 5) - hash + str.charCodeAt(i)) | 0;
  }
  return SUBJECT_PALETTES[Math.abs(hash) % SUBJECT_PALETTES.length];
}

/**
 * Analyses every timetable entry across the school to surface:
 *  - teacher double-bookings (same teacher, same day & period, >1 class)
 *  - classroom double-bookings (same room, same day & period, >1 class)
 * Returns structured lookup maps + list of conflict incidents for the Conflict Inspector.
 */
export function analyzeTimetableConflicts(allEntries) {
  const byTeacherSlot = new Map();
  const byRoomSlot = new Map();

  for (const entry of allEntries || []) {
    if (!entry?.day_of_week || !entry?.period_id) continue;
    if (entry.teacher_id) {
      const k = `${entry.day_of_week}|${entry.period_id}|${entry.teacher_id}`;
      if (!byTeacherSlot.has(k)) byTeacherSlot.set(k, []);
      byTeacherSlot.get(k).push(entry);
    }
    if (entry.classroom_id) {
      const k = `${entry.day_of_week}|${entry.period_id}|${entry.classroom_id}`;
      if (!byRoomSlot.has(k)) byRoomSlot.set(k, []);
      byRoomSlot.get(k).push(entry);
    }
  }

  const byEntry = new Map();
  const incidents = [];

  const recordConflict = (type, list) => {
    if (list.length < 2) return;
    const first = list[0];
    incidents.push({
      id: `${type}:${first.day_of_week}:${first.period_id}:${type === 'teacher' ? first.teacher_id : first.classroom_id}`,
      type,
      day: first.day_of_week,
      periodId: first.period_id,
      periodName: first.timetable_periods?.name || '',
      periodStart: timeText(first.timetable_periods?.start_time),
      resourceName: type === 'teacher'
        ? (first.school_users?.full_name || 'Teacher')
        : (first.classrooms?.name || 'Classroom'),
      entries: list,
    });
    for (const entry of list) {
      const others = list.filter((x) => x.id !== entry.id);
      const current = byEntry.get(entry.id) || { teacher: [], classroom: [] };
      current[type] = others;
      byEntry.set(entry.id, current);
    }
  };

  for (const list of byTeacherSlot.values()) recordConflict('teacher', list);
  for (const list of byRoomSlot.values()) recordConflict('classroom', list);

  return { byEntry, byTeacherSlot, byRoomSlot, incidents };
}

/**
 * Checks whether assigning `teacherId` or `classroomId` in a slot `(day, periodId)`
 * would collide with any OTHER entry (excluding `ignoreEntryId` or the same `classId`).
 */
export function slotAvailability({ allEntries, day, periodId, classId, ignoreEntryId }) {
  const teacherBusy = new Map();
  const roomBusy = new Map();

  for (const entry of allEntries || []) {
    if (entry.day_of_week !== day || entry.period_id !== periodId) continue;
    if (ignoreEntryId && entry.id === ignoreEntryId) continue;
    if (classId && entry.class_id === classId) continue;

    if (entry.teacher_id) {
      if (!teacherBusy.has(entry.teacher_id)) teacherBusy.set(entry.teacher_id, []);
      teacherBusy.get(entry.teacher_id).push(entry);
    }
    if (entry.classroom_id) {
      if (!roomBusy.has(entry.classroom_id)) roomBusy.set(entry.classroom_id, []);
      roomBusy.get(entry.classroom_id).push(entry);
    }
  }

  return { teacherBusy, roomBusy };
}
