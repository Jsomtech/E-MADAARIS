/**
 * Shared timetable domain validation, conflict detection, teacher qualification checks,
 * weekly workload calculations, and published-schedule syncing to legacy timetable_entries.
 */

export const TIMETABLE_DAYS = [
  'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday',
];

export const DEFAULT_SCHOOL_DAYS = [
  'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday',
];

export const BREAK_TYPES = ['short', 'lunch', 'prayer', 'custom'];

const DAY_ALIASES = {
  sat: 'Saturday', saturday: 'Saturday',
  sun: 'Sunday', sunday: 'Sunday',
  mon: 'Monday', monday: 'Monday',
  tue: 'Tuesday', tues: 'Tuesday', tuesday: 'Tuesday',
  wed: 'Wednesday', wednesday: 'Wednesday',
  thu: 'Thursday', thur: 'Thursday', thurs: 'Thursday', thursday: 'Thursday',
  fri: 'Friday', friday: 'Friday',
};

const DAY_TO_SHORT = {
  Saturday: 'Sat',
  Sunday: 'Sun',
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
};

export function normalizeDay(value) {
  const key = String(value ?? '').trim().toLowerCase();
  return DAY_ALIASES[key] || null;
}

export function normalizeSchoolDays(days) {
  if (!Array.isArray(days) || !days.length) return [...DEFAULT_SCHOOL_DAYS];
  const seen = new Set();
  for (const d of days) {
    const canon = normalizeDay(d);
    if (canon) seen.add(canon);
  }
  const ordered = TIMETABLE_DAYS.filter((d) => seen.has(d));
  return ordered.length ? ordered : [...DEFAULT_SCHOOL_DAYS];
}

export function toShortWorkingDays(days) {
  return normalizeSchoolDays(days).map((d) => DAY_TO_SHORT[d] || d.slice(0, 3));
}

/**
 * Accepts strings ("08:00", "8:00", "08:00:00"), Date objects (from ExcelJS),
 * or Excel numeric time fractions (0..1 -> HH:MM). Returns normalized "HH:MM" or null.
 */
export function parseTimeHHMM(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const h = String(value.getUTCHours()).padStart(2, '0');
    const m = String(value.getUTCMinutes()).padStart(2, '0');
    return `${h}:${m}`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const frac = value >= 1 ? (value % 1) : value;
    if (frac >= 0 && frac < 1) {
      const totalMin = Math.round(frac * 1440) % 1440;
      const h = String(Math.floor(totalMin / 60)).padStart(2, '0');
      const m = String(totalMin % 60).padStart(2, '0');
      return `${h}:${m}`;
    }
  }
  const raw = String(value).trim();
  const ampm = raw.match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/i);
  if (ampm) {
    let h = Number(ampm[1]);
    const m = Number(ampm[2]);
    const meridiem = ampm[3].toLowerCase();
    if (h < 1 || h > 12 || m < 0 || m > 59) return null;
    if (meridiem === 'pm' && h !== 12) h += 12;
    if (meridiem === 'am' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function minutesFromHHMM(value) {
  const hhmm = parseTimeHHMM(value);
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function timesOverlap(startA, endA, startB, endB) {
  const a1 = minutesFromHHMM(startA);
  const a2 = minutesFromHHMM(endA);
  const b1 = minutesFromHHMM(startB);
  const b2 = minutesFromHHMM(endB);
  if (a1 === null || a2 === null || b1 === null || b2 === null) return false;
  if (a2 <= a1 || b2 <= b1) return false;
  return a1 < b2 && b1 < a2;
}

export function sortLessons(lessons) {
  return [...(lessons || [])].sort((a, b) => {
    const da = TIMETABLE_DAYS.indexOf(a.day_of_week);
    const db = TIMETABLE_DAYS.indexOf(b.day_of_week);
    if (da !== db) return da - db;
    const sa = parseTimeHHMM(a.start_time) || '99:99';
    const sb = parseTimeHHMM(b.start_time) || '99:99';
    if (sa !== sb) return sa.localeCompare(sb);
    return (Number(a.period_number) || 0) - (Number(b.period_number) || 0);
  });
}

/**
 * Returns true if the school allows `subjectId` on `(classId, sectionId, academicYearId)`
 * based on `class_subjects`. Class-wide entries (null section_id / null academic_year_id) apply
 * broadly while section- or year-specific assignments match their configured scope.
 */
export function isSubjectAssignedToClass(
  classSubjects,
  classId,
  subjectId,
  sectionId = null,
  academicYearId = null,
) {
  return (classSubjects || []).some((cs) => (
    cs.class_id === classId
    && cs.subject_id === subjectId
    && cs.status !== 'inactive'
    && (!cs.section_id || !sectionId || cs.section_id === sectionId)
    && (!cs.academic_year_id || !academicYearId || cs.academic_year_id === academicYearId)
  ));
}

/**
 * Filters eligible teachers for `(classId, subjectId)` when `teacher_assignments` qualification
 * or assignment rules exist for that subject/class.
 * - If rules exist matching `(classId, subjectId)` or school-wide `(null, subjectId)`, ONLY those
 *   teachers are eligible.
 * - Else if subject-specific rules exist for `classId` (e.g., only specific teachers teach in Form 2),
 *   check those teachers; if none match `(classId, subjectId)` and no subject-specific assignment
 *   exists anywhere for `(classId, subjectId)` or `subjectId`, fall back to all active teachers.
 */
export function eligibleTeachersForSlot({ teachers = [], teacherAssignments = [], classId, subjectId }) {
  const activeTeachers = (teachers || []).filter((t) => t?.id);
  if (!subjectId) return { teachers: activeTeachers, restricted: false, ruleSource: 'none' };

  const subjectScoped = (teacherAssignments || []).filter((ta) => ta.subject_id === subjectId);
  if (subjectScoped.length > 0) {
    const classExact = subjectScoped.filter((ta) => ta.class_id === classId);
    const schoolWideSubject = subjectScoped.filter((ta) => !ta.class_id);
    const pool = classExact.length > 0 ? classExact : schoolWideSubject;
    if (pool.length > 0) {
      const allowedIds = new Set(pool.map((ta) => ta.school_user_id));
      return {
        teachers: activeTeachers.filter((t) => allowedIds.has(t.id)),
        restricted: true,
        ruleSource: classExact.length > 0 ? 'class_subject_assignment' : 'subject_qualification',
      };
    }
    // Subject is assigned in other classes, check if class has explicit teacher assignments
    const classRules = (teacherAssignments || []).filter((ta) => ta.class_id === classId && ta.subject_id);
    if (classRules.length > 0) {
      const allowedIds = new Set(subjectScoped.map((ta) => ta.school_user_id));
      return {
        teachers: activeTeachers.filter((t) => allowedIds.has(t.id)),
        restricted: true,
        ruleSource: 'subject_qualification',
      };
    }
  }

  return { teachers: activeTeachers, restricted: false, ruleSource: 'none' };
}

/**
 * Checks whether a candidate timetable is active and distinct from another timetable being superseded.
 */
function isIndependentTimetable(tt, other) {
  if (!tt || !other) return true;
  if (tt.id === other.id) return false;
  if (tt.parent_version_id && tt.parent_version_id === other.id) return false;
  if (other.parent_version_id && other.parent_version_id === tt.id) return false;
  return true;
}

/**
 * Validates one candidate lesson against:
 *  - Enabled school day
 *  - Start/End time order
 *  - Class-subject assignment
 *  - Teacher qualification / assignment rules
 *  - Break overlap on the same day
 *  - Same-class / timetable lesson overlap & duplicate period number
 *  - Cross-school teacher & classroom overlaps in the same academic year
 */
export function validateCandidateLesson({
  candidate,
  timetable,
  sameTimetableLessons = [],
  sameTimetableBreaks = [],
  schoolActiveLessons = [],
  timetablesById = new Map(),
  enabledDays = DEFAULT_SCHOOL_DAYS,
  classSubjects = [],
  teachers = [],
  teacherAssignments = [],
  ignoreLessonId = null,
}) {
  const errors = [];
  const start = parseTimeHHMM(candidate.start_time);
  const end = parseTimeHHMM(candidate.end_time);
  const day = normalizeDay(candidate.day_of_week);
  const periodNumber = Number(candidate.period_number);

  if (!day) {
    errors.push({ field: 'day_of_week', message: `Invalid school day "${candidate.day_of_week}".` });
  } else if (!enabledDays.includes(day)) {
    errors.push({ field: 'day_of_week', message: `${day} is disabled as a non-school day for this timetable.` });
  }

  if (!Number.isInteger(periodNumber) || periodNumber < 1) {
    errors.push({ field: 'period_number', message: 'Period number must be a positive integer (1 or higher).' });
  }

  if (!start || !end) {
    errors.push({ field: 'start_time', message: 'Valid start and end times (HH:MM) are required.' });
  } else if (minutesFromHHMM(end) <= minutesFromHHMM(start)) {
    errors.push({ field: 'end_time', message: 'End time must be later than start time.' });
  }

  if (!candidate.subject_id) {
    errors.push({ field: 'subject_id', message: 'Subject is required.' });
  } else if (!isSubjectAssignedToClass(
    classSubjects,
    timetable.class_id,
    candidate.subject_id,
    timetable.section_id || null,
    timetable.academic_year_id || null,
  )) {
    errors.push({
      field: 'subject_id',
      message: 'Selected subject is not assigned to this class, section, and academic year. Configure it under Class Subjects first.',
    });
  }

  if (!candidate.teacher_id) {
    errors.push({ field: 'teacher_id', message: 'Assigned teacher is required for every lesson.' });
  } else if (candidate.subject_id) {
    const eligibility = eligibleTeachersForSlot({
      teachers,
      teacherAssignments,
      classId: timetable.class_id,
      subjectId: candidate.subject_id,
    });
    if (eligibility.restricted && !eligibility.teachers.some((t) => t.id === candidate.teacher_id)) {
      errors.push({
        field: 'teacher_id',
        message: 'Selected teacher is not assigned/qualified to teach this subject for this class.',
      });
    }
  }

  if (errors.length || !day || !start || !end) {
    return { valid: false, errors, start, end, day };
  }

  // 1) Break overlap on this timetable and day
  for (const br of sameTimetableBreaks) {
    const days = Array.isArray(br.applicable_days) ? br.applicable_days : enabledDays;
    if (!days.includes(day)) continue;
    if (timesOverlap(start, end, br.start_time, br.end_time)) {
      errors.push({
        field: 'start_time',
        type: 'break',
        message: `Lesson overlaps break "${br.break_name}" (${parseTimeHHMM(br.start_time)}–${parseTimeHHMM(br.end_time)}) on ${day}.`,
      });
    }
  }

  // 2) Same timetable (class/section) duplicate period or overlapping time
  for (const other of sameTimetableLessons) {
    if (ignoreLessonId && other.id === ignoreLessonId) continue;
    if (other.day_of_week !== day) continue;
    if (Number(other.period_number) === periodNumber) {
      errors.push({
        field: 'period_number',
        type: 'class',
        message: `Period ${periodNumber} already exists on ${day}.`,
      });
    } else if (timesOverlap(start, end, other.start_time, other.end_time)) {
      const subj = other.subjects?.name || 'another lesson';
      errors.push({
        field: 'start_time',
        type: 'class',
        message: `Class conflict: ${subj} (Period ${other.period_number}, ${parseTimeHHMM(other.start_time)}–${parseTimeHHMM(other.end_time)}) overlaps this time on ${day}.`,
      });
    }
  }

  // 3) Cross-timetable Teacher & Classroom conflicts in the same academic year
  for (const other of schoolActiveLessons) {
    if (ignoreLessonId && other.id === ignoreLessonId) continue;
    if (other.day_of_week !== day) continue;
    const otherTt = timetablesById.get(other.timetable_id);
    const otherYear = other.academic_year_id || otherTt?.academic_year_id;
    if (otherYear && timetable.academic_year_id && otherYear !== timetable.academic_year_id) continue;
    if (otherTt && !['published', 'draft'].includes(otherTt.status)) continue;
    if (!isIndependentTimetable(timetable, otherTt)) continue;
    if (!timesOverlap(start, end, other.start_time, other.end_time)) continue;

    const otherClassLabel = [other.classes?.name || otherTt?.classes?.name, other.sections?.name || otherTt?.sections?.name].filter(Boolean).join(' / ') || 'another class';
    const otherSubj = other.subjects?.name || 'Lesson';
    const span = `${parseTimeHHMM(other.start_time)}–${parseTimeHHMM(other.end_time)}`;

    if (other.teacher_id && other.teacher_id === candidate.teacher_id) {
      const teacherName = other.school_users?.full_name || 'Assigned teacher';
      errors.push({
        field: 'teacher_id',
        type: 'teacher',
        message: `Teacher conflict: ${teacherName} is already scheduled in ${otherClassLabel} (${otherSubj}) on ${day} ${span}.`,
      });
    }
    if (candidate.classroom_id && other.classroom_id && other.classroom_id === candidate.classroom_id) {
      const roomName = other.classrooms?.name || 'Classroom';
      errors.push({
        field: 'classroom_id',
        type: 'classroom',
        message: `Classroom conflict: ${roomName} is already occupied by ${otherClassLabel} (${otherSubj}) on ${day} ${span}.`,
      });
    }
  }

  return { valid: errors.length === 0, errors, start, end, day };
}

/**
 * Detects all critical conflicts inside a target timetable against breaks, its own lessons,
 * and active timetables across the school before publishing or displaying alerts.
 */
export function detectTimetableConflicts({
  timetable,
  lessons = [],
  breaks = [],
  schoolActiveLessons = [],
  timetablesById = new Map(),
  enabledDays = DEFAULT_SCHOOL_DAYS,
}) {
  const conflicts = [];
  for (const lesson of lessons) {
    const start = parseTimeHHMM(lesson.start_time);
    const end = parseTimeHHMM(lesson.end_time);
    if (!enabledDays.includes(lesson.day_of_week)) {
      conflicts.push({
        lessonId: lesson.id,
        type: 'day',
        message: `${lesson.subjects?.name || 'Lesson'} on ${lesson.day_of_week} sits on a disabled non-school day.`,
      });
    }
    if (!lesson.teacher_id) {
      conflicts.push({
        lessonId: lesson.id,
        type: 'missing_teacher',
        message: `${lesson.subjects?.name || 'Lesson'} (Period ${lesson.period_number}, ${lesson.day_of_week}) has no assigned teacher.`,
      });
    }
    for (const br of breaks) {
      const days = Array.isArray(br.applicable_days) ? br.applicable_days : enabledDays;
      if (days.includes(lesson.day_of_week) && timesOverlap(start, end, br.start_time, br.end_time)) {
        conflicts.push({
          lessonId: lesson.id,
          type: 'break',
          message: `Period ${lesson.period_number} on ${lesson.day_of_week} overlaps break "${br.break_name}".`,
        });
      }
    }
    for (const other of lessons) {
      if (other.id <= lesson.id || other.day_of_week !== lesson.day_of_week) continue;
      if (timesOverlap(start, end, other.start_time, other.end_time)) {
        conflicts.push({
          lessonId: lesson.id,
          type: 'class',
          message: `Periods ${lesson.period_number} and ${other.period_number} overlap on ${lesson.day_of_week}.`,
        });
      }
    }
    for (const other of schoolActiveLessons) {
      if (other.id === lesson.id || other.day_of_week !== lesson.day_of_week) continue;
      if (other.academic_year_id !== timetable.academic_year_id) continue;
      const otherTt = timetablesById.get(other.timetable_id);
      if (otherTt && otherTt.status !== 'published') continue;
      if (!isIndependentTimetable(timetable, otherTt)) continue;
      if (!timesOverlap(start, end, other.start_time, other.end_time)) continue;

      const otherClass = [other.classes?.name, other.sections?.name].filter(Boolean).join(' / ') || 'another class';
      const span = `${parseTimeHHMM(other.start_time)}–${parseTimeHHMM(other.end_time)}`;
      if (lesson.teacher_id && other.teacher_id === lesson.teacher_id) {
        conflicts.push({
          lessonId: lesson.id,
          type: 'teacher',
          message: `${other.school_users?.full_name || 'Teacher'} conflicts with ${otherClass} (${other.subjects?.name || 'Lesson'}) on ${lesson.day_of_week} ${span}.`,
        });
      }
      if (lesson.classroom_id && other.classroom_id === lesson.classroom_id) {
        conflicts.push({
          lessonId: lesson.id,
          type: 'classroom',
          message: `${other.classrooms?.name || 'Classroom'} conflicts with ${otherClass} on ${lesson.day_of_week} ${span}.`,
        });
      }
    }
  }
  return conflicts;
}

/**
 * Calculates live teacher workload strictly from actual scheduled lessons (never cached counters).
 */
export function calculateTeacherWorkload(lessons = []) {
  let totalMinutes = 0;
  const classKeys = new Set();
  const daysSet = new Set();
  const subjectMap = new Map();
  const classListMap = new Map();
  const dailyLoad = Object.fromEntries(TIMETABLE_DAYS.map((d) => [d, 0]));

  for (const lesson of lessons) {
    const s = minutesFromHHMM(lesson.start_time);
    const e = minutesFromHHMM(lesson.end_time);
    const dur = s !== null && e !== null && e > s ? e - s : 0;
    totalMinutes += dur;

    const normDayName = normalizeDay(lesson.day_of_week);
    if (normDayName) {
      daysSet.add(normDayName);
      dailyLoad[normDayName] = (dailyLoad[normDayName] || 0) + 1;
    }

    const subjName = lesson.subjects?.name || lesson.subject_name || 'Subject';
    if (lesson.class_id || lesson.classes?.name) {
      const ck = `${lesson.class_id || lesson.classes?.name}:${lesson.section_id || lesson.sections?.name || ''}`;
      classKeys.add(ck);
      if (!classListMap.has(ck)) {
        const cname = lesson.classes?.name || 'Class';
        const sname = lesson.sections?.name || null;
        classListMap.set(ck, {
          id: lesson.class_id || ck,
          section_id: lesson.section_id || null,
          className: cname,
          sectionName: sname,
          label: sname ? `${cname} (${sname})` : cname,
          lessons: 0,
          subjects: [],
          _subjSet: new Set(),
        });
      }
      const clsEntry = classListMap.get(ck);
      clsEntry.lessons += 1;
      if (subjName && !clsEntry._subjSet.has(subjName)) {
        clsEntry._subjSet.add(subjName);
        clsEntry.subjects.push(subjName);
      }
    }
    const subjKey = lesson.subject_id || lesson.subjects?.name;
    if (subjKey) {
      const cur = subjectMap.get(subjKey) || {
        id: lesson.subject_id || subjKey,
        name: subjName,
        code: lesson.subjects?.code || '',
        lessons: 0,
        minutes: 0,
      };
      cur.lessons += 1;
      cur.minutes += dur;
      subjectMap.set(subjKey, cur);
    }
  }

  const classes = [...classListMap.values()]
    .map(({ _subjSet, ...rest }) => rest)
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    totalLessons: lessons.length,
    totalMinutes,
    totalHours: Number((totalMinutes / 60).toFixed(1)),
    classesCount: classKeys.size,
    daysCount: daysSet.size,
    avgPerDay: daysSet.size ? Number((lessons.length / daysSet.size).toFixed(1)) : 0,
    subjectsCount: subjectMap.size,
    subjects: [...subjectMap.values()].sort((a, b) => b.lessons - a.lessons || a.name.localeCompare(b.name)),
    classes,
    dailyLoad,
    days: TIMETABLE_DAYS.filter((d) => daysSet.has(d)),
  };
}

/**
 * Keeps legacy `timetable_entries` in sync with ONLY published `timetable_lessons` for a class
 * so attendance authorization, lesson reminders, and dashboards work seamlessly without exposing drafts.
 */
export async function syncPublishedEntriesForClass(supabase, schoolId, classId) {
  if (!supabase || !schoolId || !classId) return;

  const { data: pubTimetables } = await supabase
    .from('timetables')
    .select('id, section_id, academic_year_id')
    .eq('school_id', schoolId)
    .eq('class_id', classId)
    .eq('status', 'published');

  const pubIds = (pubTimetables || []).map((t) => t.id);
  const { data: pubLessons } = pubIds.length
    ? await supabase
      .from('timetable_lessons')
      .select('id, timetable_id, academic_year_id, class_id, section_id, day_of_week, period_number, subject_id, teacher_id, classroom_id, start_time, end_time')
      .in('timetable_id', pubIds)
    : { data: [] };

  // Replace timetable_entries for this class using unique slot slots matching (period_number, start_time, end_time)
  await supabase.from('timetable_entries').delete().eq('school_id', schoolId).eq('class_id', classId);
  if (!pubLessons?.length) return;

  const { data: periods } = await supabase.from('timetable_periods').select('*').eq('school_id', schoolId);
  const periodMap = new Map((periods || []).map((p) => [
    `${String(p.start_time || '').slice(0, 5)}|${String(p.end_time || '').slice(0, 5)}`,
    p,
  ]));

  const seenSlots = new Set();
  const entriesToInsert = [];

  for (const lesson of sortLessons(pubLessons)) {
    const st = parseTimeHHMM(lesson.start_time);
    const et = parseTimeHHMM(lesson.end_time);
    const slotKey = `${st}|${et}`;
    let period = periodMap.get(slotKey);
    if (!period) {
      const label = `P${lesson.period_number} (${st}-${et})`;
      const existingByName = (periods || []).find((p) => p.name === label);
      if (existingByName) {
        period = existingByName;
      } else {
        const { data: created } = await supabase
          .from('timetable_periods')
          .upsert({
            school_id: schoolId,
            name: label,
            start_time: st,
            end_time: et,
            sort_order: Number(lesson.period_number) || 1,
          }, { onConflict: 'school_id,name' })
          .select()
          .single();
        if (created) {
          period = created;
          periodMap.set(slotKey, created);
        }
      }
    }
    if (!period?.id) continue;
    const uniqueKey = `${lesson.class_id}|${period.id}|${lesson.day_of_week}`;
    if (seenSlots.has(uniqueKey)) continue;
    seenSlots.add(uniqueKey);

    entriesToInsert.push({
      school_id: schoolId,
      class_id: lesson.class_id,
      subject_id: lesson.subject_id,
      teacher_id: lesson.teacher_id || null,
      classroom_id: lesson.classroom_id || null,
      day_of_week: lesson.day_of_week,
      period_id: period.id,
      academic_year_id: lesson.academic_year_id || null,
    });
  }

  if (entriesToInsert.length) {
    await supabase.from('timetable_entries').insert(entriesToInsert);
  }
}

function formatMinutesHHMM(totalMinutes) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Generates sequential default period definitions (1..periodsPerDay) with no hardcoded ceiling at 5, 6, or 7.
 * Existing configured slots or school-wide timetable_periods are reused when available.
 */
export function buildDefaultPeriodSlots(periodsPerDay = 6, existingSlots = [], startMinutes = 8 * 60, durationMinutes = 40) {
  const count = Math.max(1, Math.min(30, Number(periodsPerDay) || 6));
  const byNum = new Map();
  for (const s of existingSlots || []) {
    const num = Number(s.period_number || s.sort_order);
    if (!Number.isInteger(num) || num < 1) continue;
    const st = parseTimeHHMM(s.start_time);
    const et = parseTimeHHMM(s.end_time);
    if (!byNum.has(num)) {
      byNum.set(num, {
        period_number: num,
        name: String(s.name || `Period ${num}`).trim() || `Period ${num}`,
        start_time: st || '',
        end_time: et || '',
      });
    }
  }

  const out = [];
  let cursor = startMinutes;
  for (let p = 1; p <= count; p += 1) {
    const preset = byNum.get(p);
    if (preset && preset.start_time && preset.end_time) {
      out.push(preset);
      const em = minutesFromHHMM(preset.end_time);
      if (em !== null) cursor = em;
    } else {
      const st = formatMinutesHHMM(cursor);
      const et = formatMinutesHHMM(cursor + durationMinutes);
      out.push({
        period_number: p,
        name: preset?.name || `Period ${p}`,
        start_time: st,
        end_time: et,
      });
      cursor += durationMinutes;
    }
  }
  return out;
}

/**
 * Normalizes and validates configurable Periods Per Day and per-period times.
 * Never deletes existing lessons; collects non-blocking warnings when existing lessons sit
 * on periods outside the new template or when configured times overlap existing breaks.
 */
export function normalizeAndValidatePeriodSlots({
  slots = [],
  periodsPerDay,
  lessons = [],
  breaks = [],
}) {
  const errors = [];
  const warnings = [];
  const rawList = Array.isArray(slots) && slots.length
    ? slots
    : buildDefaultPeriodSlots(periodsPerDay || 6);

  const normalized = [];
  const seenNumbers = new Set();

  for (let i = 0; i < rawList.length; i += 1) {
    const item = rawList[i] || {};
    const num = Number(item.period_number ?? (i + 1));
    const name = String(item.name || `Period ${num}`).trim() || `Period ${num}`;
    const start = parseTimeHHMM(item.start_time);
    const end = parseTimeHHMM(item.end_time);

    if (!Number.isInteger(num) || num < 1 || num > 30) {
      errors.push({ field: `slots[${i}].period_number`, message: `Period number "${item.period_number}" must be between 1 and 30.` });
      continue;
    }
    if (seenNumbers.has(num)) {
      errors.push({ field: `slots[${i}].period_number`, message: `Duplicate period number ${num}. Each period must have a unique number.` });
      continue;
    }
    seenNumbers.add(num);

    if (!start || !end) {
      errors.push({ field: `slots[${i}].start_time`, message: `${name}: valid start and end times (HH:MM) are required.` });
      continue;
    }
    if (minutesFromHHMM(end) <= minutesFromHHMM(start)) {
      errors.push({ field: `slots[${i}].end_time`, message: `${name}: end time (${end}) must be later than start time (${start}).` });
      continue;
    }
    normalized.push({ period_number: num, name, start_time: start, end_time: end });
  }

  normalized.sort((a, b) => a.period_number - b.period_number);

  // Validate configured period windows do not overlap each other
  for (let i = 0; i < normalized.length; i += 1) {
    for (let j = i + 1; j < normalized.length; j += 1) {
      if (timesOverlap(normalized[i].start_time, normalized[i].end_time, normalized[j].start_time, normalized[j].end_time)) {
        errors.push({
          field: `slots[${j}].start_time`,
          message: `${normalized[i].name} (${normalized[i].start_time}–${normalized[i].end_time}) overlaps ${normalized[j].name} (${normalized[j].start_time}–${normalized[j].end_time}).`,
        });
      }
    }
    for (const br of breaks || []) {
      if (timesOverlap(normalized[i].start_time, normalized[i].end_time, br.start_time, br.end_time)) {
        warnings.push(
          `${normalized[i].name} (${normalized[i].start_time}–${normalized[i].end_time}) overlaps break "${br.break_name}" (${parseTimeHHMM(br.start_time)}–${parseTimeHHMM(br.end_time)}).`,
        );
      }
    }
  }

  const slotNums = new Set(normalized.map((s) => s.period_number));
  const outOfTemplateLessons = (lessons || []).filter((l) => !slotNums.has(Number(l.period_number)));
  if (outOfTemplateLessons.length > 0) {
    const affectedPeriods = [...new Set(outOfTemplateLessons.map((l) => Number(l.period_number)))].sort((a, b) => a - b);
    warnings.push(
      `${outOfTemplateLessons.length} existing lesson(s) in Period ${affectedPeriods.join(', ')} fall outside the updated period list and have been preserved intact.`,
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    periodsPerDay: normalized.length || Math.max(1, Number(periodsPerDay) || 6),
    slots: normalized,
  };
}

/**
 * Resolves the active ordered period slots for a timetable from:
 * 1) timetable.period_slots (per-timetable configured list), else
 * 2) clean school timetable_periods rows, else
 * 3) generated sequential defaults for timetable.periods_per_day (default 6),
 * ensuring any existing lessons at higher/other periods never vanish from the schedule.
 */
export function effectivePeriodSlotsForTimetable(timetable, lessons = [], schoolPeriods = [], auditLogs = []) {
  let baseSlots = Array.isArray(timetable?.period_slots) && timetable.period_slots.length
    ? timetable.period_slots
    : null;

  if (!baseSlots && Array.isArray(auditLogs)) {
    const cfgLog = auditLogs.find((a) => a.action === 'periods_configured' && Array.isArray(a.details?.period_slots));
    if (cfgLog) baseSlots = cfgLog.details.period_slots;
  }

  const count = Number(timetable?.periods_per_day)
    || (baseSlots ? baseSlots.length : 0)
    || 6;

  if (baseSlots && baseSlots.length) {
    return buildDefaultPeriodSlots(baseSlots.length, baseSlots);
  }

  // Filter out auto-generated legacy sync labels like "P1 (08:00-08:40)" unless intentionally configured
  const cleanSchoolPeriods = (schoolPeriods || [])
    .filter((p) => !/^P\d+\s*\(/i.test(String(p.name || '')))
    .map((p, idx) => ({
      period_number: Number(p.sort_order) || (idx + 1),
      name: p.name || `Period ${idx + 1}`,
      start_time: parseTimeHHMM(p.start_time) || '',
      end_time: parseTimeHHMM(p.end_time) || '',
    }));

  const maxLessonPeriod = (lessons || []).reduce((m, l) => Math.max(m, Number(l.period_number) || 0), 0);
  const seedFromLessons = [];
  for (const l of lessons || []) {
    const pn = Number(l.period_number) || 1;
    if (!cleanSchoolPeriods.some((sp) => sp.period_number === pn)) {
      seedFromLessons.push({
        period_number: pn,
        name: `Period ${pn}`,
        start_time: parseTimeHHMM(l.start_time) || '',
        end_time: parseTimeHHMM(l.end_time) || '',
      });
    }
  }

  return buildDefaultPeriodSlots(
    Math.max(count, cleanSchoolPeriods.length, maxLessonPeriod),
    [...cleanSchoolPeriods, ...seedFromLessons],
  );
}
