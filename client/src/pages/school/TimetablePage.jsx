/**
 * Master Timetable Workspace:
 *  - Perspectives: By Class, By Teacher, By Classroom
 *  - Views: Weekly Matrix Grid (all days × periods + breaks) & Day Editor (rapid inline entry)
 *  - Live school-wide conflict detection (double-booked teachers or classrooms)
 *  - Tools: Period Manager, Copy Day Schedule, Safe Per-Class Clear, Print / Export
 */
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  AlertTriangle, Building2, CalendarDays, CheckCircle2, Clock, Coffee, Copy,
  DoorOpen, GraduationCap, LayoutGrid, ListOrdered, Loader2, Pencil, Plus,
  Printer, RefreshCw, Trash2, UserRound, Users, X,
} from 'lucide-react';
import { apiDelete, apiPatch, apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ConfirmDialog } from '../../components/ui/Modal.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner } from '../../components/ui/Basics.jsx';
import TimetableWeeklyGrid from '../../components/timetable/TimetableWeeklyGrid.jsx';
import {
  ClearTimetableModal, ConflictsModal, CopyDayModal, LessonModal,
  NewClassroomModal, NewSubjectModal, PeriodsModal,
} from '../../components/timetable/TimetableModals.jsx';
import {
  DAYS, DAY_LABEL, DAY_SHORT, analyzeTimetableConflicts, buildPeriodTimeline,
  formatDuration, initials, lessonLiveStatus, nowMinutes, periodDurationMinutes,
  periodTime, slotAvailability, sortPeriods, subjectColor, timeText, todayName, workingDaySet,
} from '../../components/timetable/timetableUtils.js';

export default function TimetablePage({ initialPerspective = 'class', initialTeacherId = '' } = {}) {
  const { t } = useTranslation();
  const { can, profile } = useAuth();
  const [params, setParams] = useSearchParams();

  const mayWrite = can('school.edit') || can('timetable.manage')
    || can('timetable.create') || can('timetable.edit');
  const mayDelete = can('school.edit') || can('timetable.manage') || can('timetable.delete');
  const canAddSubject = mayWrite && (can('students.create') || can('students.edit')
    || can('students.manage') || can('school.edit'));

  const board = useApi('/school/timetable/board');
  const data = board.data || {};

  const [perspective, setPerspective] = useState(() => {
    const fromUrl = params.get('view');
    if (fromUrl === 'class' || fromUrl === 'teacher' || fromUrl === 'room') return fromUrl;
    return initialPerspective;
  });
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'day'
  const [showAllDays, setShowAllDays] = useState(false);

  const [classId, setClassId] = useState(params.get('class') || '');
  const [teacherId, setTeacherId] = useState(params.get('teacher') || initialTeacherId || '');
  const [classroomId, setClassroomId] = useState(params.get('room') || '');
  const [day, setDay] = useState(() => (DAYS.includes(todayName()) ? todayName() : DAYS[0]));

  const [saving, setSaving] = useState('');
  const [periodsOpen, setPeriodsOpen] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [conflictsOpen, setConflictsOpen] = useState(false);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [lessonTarget, setLessonTarget] = useState(null);
  const [newSubjectFor, setNewSubjectFor] = useState(null);
  const [newClassroomFor, setNewClassroomFor] = useState(null);

  const [clockTick, setClockTick] = useState(() => nowMinutes());
  useEffect(() => {
    const id = setInterval(() => setClockTick(nowMinutes()), 60_000);
    return () => clearInterval(id);
  }, []);

  const classRows = data.classes || [];
  const sortedPeriods = useMemo(() => sortPeriods(data.periods || []), [data.periods]);
  const allEntries = data.entries || [];
  const subjects = data.subjects || [];
  const classrooms = data.classrooms || [];
  const classSubjects = data.classSubjects || [];
  const academicYears = data.academicYears || [];
  const teachers = data.teachers || [];
  const settings = data.settings || {};

  const workingDays = useMemo(
    () => workingDaySet(settings.school_working_days),
    [settings.school_working_days],
  );

  const currentYearId = useMemo(() => {
    if (settings.academic_year_id) return settings.academic_year_id;
    return (academicYears.find((y) => y.is_current) || academicYears[0])?.id || '';
  }, [settings.academic_year_id, academicYears]);

  const currentYearName = useMemo(
    () => academicYears.find((y) => y.id === currentYearId)?.name || '',
    [academicYears, currentYearId],
  );

  // Merge teaching staff directory with anyone already scheduled in timetable_entries
  const teacherOptions = useMemo(() => {
    const byId = new Map();
    for (const u of teachers) {
      if (u?.id) byId.set(u.id, { value: u.id, label: u.full_name });
    }
    for (const entry of allEntries) {
      if (entry.teacher_id && !byId.has(entry.teacher_id)) {
        byId.set(entry.teacher_id, {
          value: entry.teacher_id,
          label: entry.school_users?.full_name
            || t('sections.assignedTeacher', { defaultValue: 'Current assignee' }),
        });
      }
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [teachers, allEntries, t]);

  const classroomOptions = useMemo(
    () => classrooms.map((c) => ({ value: c.id, label: c.capacity ? `${c.name} (${c.capacity})` : c.name, name: c.name })),
    [classrooms],
  );

  const subjectOptions = useMemo(() => {
    const linkedIds = new Set(
      classSubjects.filter((row) => !classId || row.class_id === classId).map((row) => row.subject_id).filter(Boolean),
    );
    const byId = new Map();
    for (const subject of subjects) {
      if (!subject?.id) continue;
      byId.set(subject.id, {
        value: subject.id,
        label: subject.code ? `${subject.name} · ${subject.code}` : subject.name,
        linked: linkedIds.has(subject.id),
      });
    }
    for (const row of classSubjects) {
      if (!row?.subject_id || (classId && row.class_id !== classId)) continue;
      const current = byId.get(row.subject_id);
      byId.set(row.subject_id, {
        value: row.subject_id,
        label: current?.label || row.subjects?.name || row.subject_id,
        linked: true,
      });
    }
    return [...byId.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [classSubjects, subjects, classId]);

  // Auto-select initial class / teacher / classroom once data arrives
  useEffect(() => {
    if (!classId && classRows.length) {
      const fromUrl = params.get('class');
      setClassId(classRows.some((c) => c.id === fromUrl) ? fromUrl : classRows[0].id);
    }
  }, [classRows, classId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!teacherId && teacherOptions.length) {
      const preferred = params.get('teacher') || initialTeacherId || profile?.userId;
      const found = preferred && teacherOptions.some((o) => o.value === preferred);
      setTeacherId(found ? preferred : teacherOptions[0].value);
    }
  }, [teacherOptions, teacherId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!classroomId && classroomOptions.length) {
      const fromUrl = params.get('room');
      setClassroomId(classroomOptions.some((o) => o.value === fromUrl) ? fromUrl : classroomOptions[0].value);
    }
  }, [classroomOptions, classroomId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep shareable URL params in sync
  useEffect(() => {
    const next = new URLSearchParams(params);
    if (perspective === 'class' && classId) {
      next.set('class', classId);
      next.delete('view');
      next.delete('teacher');
      next.delete('room');
    } else if (perspective === 'teacher' && teacherId) {
      next.set('view', 'teacher');
      next.set('teacher', teacherId);
    } else if (perspective === 'room' && classroomId) {
      next.set('view', 'room');
      next.set('room', classroomId);
    }
    if (next.toString() !== params.toString()) {
      setParams(next, { replace: true });
    }
  }, [perspective, classId, teacherId, classroomId]); // eslint-disable-line react-hooks/exhaustive-deps

  // School-wide conflict calculation
  const conflicts = useMemo(() => analyzeTimetableConflicts(allEntries), [allEntries]);

  // Count lessons per entity so dropdowns show how populated each one is
  const countsByEntity = useMemo(() => {
    const byClass = {};
    const byTeacher = {};
    const byRoom = {};
    for (const e of allEntries) {
      if (e.class_id) byClass[e.class_id] = (byClass[e.class_id] || 0) + 1;
      if (e.teacher_id) byTeacher[e.teacher_id] = (byTeacher[e.teacher_id] || 0) + 1;
      if (e.classroom_id) byRoom[e.classroom_id] = (byRoom[e.classroom_id] || 0) + 1;
    }
    return { byClass, byTeacher, byRoom };
  }, [allEntries]);

  // Active entries for the selected perspective + target
  const scopedEntries = useMemo(() => {
    if (perspective === 'teacher') return allEntries.filter((e) => e.teacher_id === teacherId);
    if (perspective === 'room') return allEntries.filter((e) => e.classroom_id === classroomId);
    return allEntries.filter((e) => e.class_id === classId);
  }, [allEntries, perspective, classId, teacherId, classroomId]);

  // Map `${day}|${period_id}` -> array of entries (supports stacked view if teacher/room clashes!)
  const cellMap = useMemo(() => {
    const map = new Map();
    for (const entry of scopedEntries) {
      const k = `${entry.day_of_week}|${entry.period_id}`;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(entry);
    }
    return map;
  }, [scopedEntries]);

  // Single-entry quick map for Day Editor inline dropdowns (Class perspective)
  const classDayEntryMap = useMemo(() => {
    const map = new Map();
    for (const entry of scopedEntries) {
      if (entry.day_of_week === day) map.set(entry.period_id, entry);
    }
    return map;
  }, [scopedEntries, day]);

  const dayCounts = useMemo(() => {
    const counts = Object.fromEntries(DAYS.map((d) => [d, 0]));
    for (const entry of scopedEntries) {
      if (counts[entry.day_of_week] !== undefined) counts[entry.day_of_week] += 1;
    }
    return counts;
  }, [scopedEntries]);

  // Visible columns in the Weekly Matrix: working days + any non-working day that has lessons
  const visibleDays = useMemo(() => {
    if (showAllDays) return DAYS;
    return DAYS.filter((d) => workingDays.has(d) || (dayCounts[d] || 0) > 0);
  }, [showAllDays, workingDays, dayCounts]);

  // Subject breakdown pills for the active timetable
  const subjectBreakdown = useMemo(() => {
    const counts = new Map();
    for (const e of scopedEntries) {
      const key = e.subject_id || e.subjects?.name || 'other';
      const current = counts.get(key) || {
        key,
        name: e.subjects?.name || '—',
        code: e.subjects?.code || '',
        count: 0,
      };
      current.count += 1;
      counts.set(key, current);
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [scopedEntries]);

  const activeConflictsCount = useMemo(() => {
    if (perspective === 'class' && classId) {
      return scopedEntries.filter((e) => conflicts.byEntry.has(e.id)).length;
    }
    return conflicts.incidents.length;
  }, [perspective, classId, scopedEntries, conflicts]);

  const selectedClass = classRows.find((c) => c.id === classId) || null;
  const selectedTeacher = teacherOptions.find((o) => o.value === teacherId) || null;
  const selectedRoom = classroomOptions.find((o) => o.value === classroomId) || null;

  const activeEntityLabel = perspective === 'teacher'
    ? (selectedTeacher?.label || t('sections.teacher', { defaultValue: 'Teacher' }))
    : perspective === 'room'
      ? (selectedRoom?.name || selectedRoom?.label || t('sections.classroom', { defaultValue: 'Classroom' }))
      : (selectedClass?.name || t('sections.class', { defaultValue: 'Class' }));

  const totalWorkingSlots = visibleDays.length * sortedPeriods.length;
  const fillPct = totalWorkingSlots ? Math.min(100, Math.round((scopedEntries.length / totalWorkingSlots) * 100)) : 0;
  const uniqueTeachersInScope = new Set(scopedEntries.map((e) => e.teacher_id).filter(Boolean)).size;

  const isUserTeacher = Boolean(profile?.userId && teacherOptions.some((o) => o.value === profile.userId));
  const nowDay = todayName();
  const timeline = useMemo(() => buildPeriodTimeline(sortedPeriods), [sortedPeriods]);

  const reloadAll = useCallback(() => board.reload(), [board.reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveField = async (period, field, value) => {
    if (!classId) return;
    const entry = classDayEntryMap.get(period.id);
    setSaving(`${period.id}:${field}`);
    try {
      if (field === 'subject_id') {
        if (!value) {
          if (entry) await apiDelete(`/timetable-entries/${entry.id}`);
        } else if (entry) {
          await apiPatch(`/timetable-entries/${entry.id}`, { subject_id: value });
        } else {
          await apiPost('/timetable-entries', {
            class_id: classId,
            subject_id: value,
            day_of_week: day,
            period_id: period.id,
            ...(currentYearId ? { academic_year_id: currentYearId } : {}),
          });
        }
      } else if (entry) {
        await apiPatch(`/timetable-entries/${entry.id}`, { [field]: value || null });
      }
      reloadAll();
    } catch (err) {
      if (err.status === 409 || /duplicate|unique/i.test(err.message)) {
        toast.error(t('sections.lessonConflict', {
          defaultValue: 'That day and period already has a lesson for this class.',
        }));
      } else { toast.error(err.message); }
    } finally { setSaving(''); }
  };

  const removeEntry = async () => {
    if (!removeTarget) return;
    setSaving(removeTarget.id);
    try {
      await apiDelete(`/timetable-entries/${removeTarget.id}`);
      toast.success(t('sections.lessonRemoved', { defaultValue: 'Lesson removed.' }));
      setRemoveTarget(null);
      reloadAll();
    } catch (err) { toast.error(err.message); } finally { setSaving(''); }
  };

  const jumpToClass = (targetClassId, targetDay) => {
    setPerspective('class');
    setClassId(targetClassId);
    if (targetDay && DAYS.includes(targetDay)) setDay(targetDay);
  };

  if (board.loading && !board.data) {
    return <div className="card-soft p-4"><Spinner label={t('common.loading')} /></div>;
  }
  if (board.error) return <ErrorState error={board.error} onRetry={reloadAll} />;

  return (
    <div className="tt-workspace">
      {/* Print-only school header */}
      <div className="tt-print-header d-none d-print-flex">
        <div>
          <div className="fw-bold fs-5">{profile?.school?.school_name || 'E-MADAARIS'}</div>
          <div className="small text-muted">
            {activeEntityLabel} · {t('timetable.weeklySchedule', { defaultValue: 'Weekly Timetable' })}
            {currentYearName ? ` · ${currentYearName}` : ''}
          </div>
        </div>
        <div className="small text-muted">{new Date().toLocaleDateString()}</div>
      </div>

      <div className="no-print">
        <PageHeader
          title={perspective === 'teacher' && teacherId === profile?.userId
            ? t('timetable.myTeachingTitle', { defaultValue: 'My teaching schedule' })
            : t('sections.timetableBuilder', { defaultValue: 'Timetable' })}
          subtitle={mayWrite
            ? t('timetable.workspaceHintWrite', {
              defaultValue: 'View the full week at a glance, spot teacher or room clashes automatically, and click any slot to assign or update lessons.',
            })
            : t('timetable.workspaceHintRead', {
              defaultValue: 'Browse weekly timetables by class, teacher or classroom with automatic break and clash indicators.',
            })}
          actions={(
            <>
              <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                onClick={reloadAll} disabled={board.loading}>
                <RefreshCw size={14} className={board.loading ? 'animate-spin' : undefined} /> {t('common.refresh')}
              </button>
              {sortedPeriods.length > 0 && (
                <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                  onClick={() => window.print()}>
                  <Printer size={14} /> {t('timetable.print', { defaultValue: 'Print' })}
                </button>
              )}
              {mayWrite && (
                <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                  onClick={() => setPeriodsOpen(true)}>
                  <Clock size={14} /> {t('sections.managePeriods', { defaultValue: 'Periods' })}
                  <span className="badge rounded-pill text-bg-light border ms-1">{sortedPeriods.length}</span>
                </button>
              )}
              {mayWrite && perspective === 'class' && classId && sortedPeriods.length > 0 && scopedEntries.length > 0 && (
                <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                  onClick={() => setCopyOpen(true)}>
                  <Copy size={14} /> {t('timetable.copyDay', { defaultValue: 'Copy day' })}
                </button>
              )}
              {mayDelete && allEntries.length > 0 && (
                <button type="button" className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
                  onClick={() => setClearOpen(true)}>
                  <Trash2 size={14} /> {t('timetable.clearBtn', { defaultValue: 'Clear' })}
                </button>
              )}
            </>
          )}
        />
      </div>

      {/* Empty prerequisites */}
      {classRows.length === 0 && (
        <div className="card-soft p-3">
          <EmptyState icon={CalendarDays}
            title={t('sections.timetableNeedsClass', { defaultValue: 'Create a class first' })}
            hint={t('sections.timetableNeedsClassHint', {
              defaultValue: 'A timetable belongs to a class. Add one in Classes & sections, then come back here.',
            })} />
        </div>
      )}

      {classRows.length > 0 && sortedPeriods.length === 0 && (
        <div className="card-soft p-3">
          <EmptyState icon={Clock}
            title={t('sections.timetableNeedsPeriods', { defaultValue: 'Add the school periods first' })}
            hint={t('sections.timetableNeedsPeriodsHint', {
              defaultValue: 'Periods are the lesson slots (1st 08:00–08:45, 2nd 08:45–09:30…). Add them once, then every class uses them.',
            })} />
          {mayWrite && (
            <div className="text-center pb-3">
              <button type="button" className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
                onClick={() => setPeriodsOpen(true)}>
                <Plus size={15} /> {t('sections.addPeriods', { defaultValue: 'Add periods' })}
              </button>
            </div>
          )}
        </div>
      )}

      {classRows.length > 0 && sortedPeriods.length > 0 && (
        <>
          {/* Summary KPI strip */}
          <div className="tt-kpi-strip mb-3 no-print">
            <div className="tt-kpi-card">
              <div className="tt-kpi-icon tone-brand"><CalendarDays size={18} /></div>
              <div className="min-width-0 flex-grow-1">
                <div className="tt-kpi-label">{t('timetable.scheduledLessons', { defaultValue: 'Weekly load' })}</div>
                <div className="tt-kpi-value">
                  {scopedEntries.length}
                  {perspective === 'class' && totalWorkingSlots > 0 && (
                    <span className="tt-kpi-sub"> / {totalWorkingSlots} ({fillPct}%)</span>
                  )}
                </div>
              </div>
            </div>

            <div className="tt-kpi-card">
              <div className="tt-kpi-icon tone-info"><GraduationCap size={18} /></div>
              <div className="min-width-0 flex-grow-1">
                <div className="tt-kpi-label">{t('timetable.curriculum', { defaultValue: 'Coverage' })}</div>
                <div className="tt-kpi-value">
                  {subjectBreakdown.length} <span className="tt-kpi-sub">{t('timetable.subjectsLower', { defaultValue: 'subjects' })}</span>
                  {perspective === 'class' && (
                    <span className="tt-kpi-sub"> · {uniqueTeachersInScope} {t('timetable.teachersLower', { defaultValue: 'teachers' })}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="tt-kpi-card">
              <div className="tt-kpi-icon tone-ok"><Clock size={18} /></div>
              <div className="min-width-0 flex-grow-1">
                <div className="tt-kpi-label">{t('timetable.dailySlots', { defaultValue: 'Daily slots' })}</div>
                <div className="tt-kpi-value">
                  {sortedPeriods.length} <span className="tt-kpi-sub">{t('sections.periodsLower', { defaultValue: 'periods' })} · {visibleDays.length}d</span>
                </div>
              </div>
            </div>

            <button
              type="button"
              className={`tt-kpi-card tt-kpi-btn ${conflicts.incidents.length > 0 ? 'has-conflicts' : ''}`}
              onClick={() => setConflictsOpen(true)}
            >
              <div className={`tt-kpi-icon ${conflicts.incidents.length > 0 ? 'tone-danger' : 'tone-ok'}`}>
                {conflicts.incidents.length > 0 ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
              </div>
              <div className="min-width-0 flex-grow-1 text-start">
                <div className="tt-kpi-label">{t('timetable.conflictsLabel', { defaultValue: 'School clashes' })}</div>
                <div className="tt-kpi-value">
                  {conflicts.incidents.length === 0
                    ? t('timetable.allClear', { defaultValue: '0 clashes' })
                    : t('timetable.clashCount', {
                      defaultValue: '{{count}} clash(es)',
                      count: conflicts.incidents.length,
                    })}
                </div>
              </div>
            </button>
          </div>

          {/* Unified Control Toolbar */}
          <div className="card-soft p-2 p-md-3 mb-3 tt-toolbar no-print">
            {/* Perspective segmented control */}
            <div className="tt-segmented" role="tablist" aria-label={t('timetable.perspective', { defaultValue: 'Perspective' })}>
              <button type="button" role="tab" aria-selected={perspective === 'class'}
                className={perspective === 'class' ? 'active' : ''}
                onClick={() => setPerspective('class')}>
                <GraduationCap size={14} /> {t('timetable.byClass', { defaultValue: 'By class' })}
              </button>
              <button type="button" role="tab" aria-selected={perspective === 'teacher'}
                className={perspective === 'teacher' ? 'active' : ''}
                onClick={() => setPerspective('teacher')}>
                <Users size={14} /> {t('timetable.byTeacher', { defaultValue: 'By teacher' })}
              </button>
              <button type="button" role="tab" aria-selected={perspective === 'room'}
                className={perspective === 'room' ? 'active' : ''}
                onClick={() => setPerspective('room')}>
                <Building2 size={14} /> {t('timetable.byRoom', { defaultValue: 'By room' })}
              </button>
            </div>

            {/* Entity dropdown */}
            <div className="tt-entity-picker">
              {perspective === 'class' && (
                <select id="timetable-class" className="form-select form-select-sm"
                  aria-label={t('sections.class', { defaultValue: 'Class' })}
                  value={classId} onChange={(e) => setClassId(e.target.value)}>
                  {classRows.map((cls) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.name} ({countsByEntity.byClass[cls.id] || 0})
                    </option>
                  ))}
                </select>
              )}
              {perspective === 'teacher' && (
                <select id="timetable-teacher" className="form-select form-select-sm"
                  aria-label={t('sections.teacher', { defaultValue: 'Teacher' })}
                  value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
                  {teacherOptions.length === 0 && (
                    <option value="">{t('timetable.noTeachersYet', { defaultValue: 'No teachers yet' })}</option>
                  )}
                  {teacherOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label} ({countsByEntity.byTeacher[o.value] || 0})
                    </option>
                  ))}
                </select>
              )}
              {perspective === 'room' && (
                <select id="timetable-room" className="form-select form-select-sm"
                  aria-label={t('sections.classroom', { defaultValue: 'Classroom' })}
                  value={classroomId} onChange={(e) => setClassroomId(e.target.value)}>
                  {classroomOptions.length === 0 && (
                    <option value="">{t('sections.noClassroomsYet', { defaultValue: 'No classrooms yet' })}</option>
                  )}
                  {classroomOptions.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label} ({countsByEntity.byRoom[o.value] || 0})
                    </option>
                  ))}
                </select>
              )}
            </div>

            {isUserTeacher && (perspective !== 'teacher' || teacherId !== profile?.userId) && (
              <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                onClick={() => { setPerspective('teacher'); setTeacherId(profile.userId); }}>
                <UserRound size={14} /> {t('timetable.mySchedule', { defaultValue: 'My schedule' })}
              </button>
            )}

            <div className="ms-auto d-flex flex-wrap align-items-center gap-2">
              {viewMode === 'grid' && (
                <button type="button" className="btn btn-sm btn-outline-secondary"
                  onClick={() => setShowAllDays((prev) => !prev)}>
                  {showAllDays
                    ? t('timetable.schoolDaysOnly', { defaultValue: 'School days ({{n}})', n: workingDays.size })
                    : t('timetable.showAllDays', { defaultValue: 'All 7 days' })}
                </button>
              )}

              <div className="tt-segmented" role="group" aria-label={t('timetable.viewMode', { defaultValue: 'View mode' })}>
                <button type="button" className={viewMode === 'grid' ? 'active' : ''}
                  onClick={() => setViewMode('grid')}>
                  <LayoutGrid size={14} /> {t('timetable.weeklyGrid', { defaultValue: 'Weekly grid' })}
                </button>
                <button type="button" className={viewMode === 'day' ? 'active' : ''}
                  onClick={() => setViewMode('day')}>
                  <ListOrdered size={14} /> {mayWrite && perspective === 'class'
                    ? t('timetable.dayEditor', { defaultValue: 'Day editor' })
                    : t('timetable.dayView', { defaultValue: 'Day view' })}
                </button>
              </div>
            </div>
          </div>

          {perspective === 'room' && classroomOptions.length === 0 ? (
            <div className="card-soft p-3">
              <EmptyState icon={DoorOpen}
                title={t('timetable.noRoomsTitle', { defaultValue: 'No classrooms added yet' })}
                hint={t('sections.noClassroomsHint', {
                  defaultValue: 'Add classrooms while scheduling a lesson or under Classrooms in the Academics menu.',
                })} />
            </div>
          ) : viewMode === 'grid' ? (
            <TimetableWeeklyGrid
              days={visibleDays}
              workingDays={workingDays}
              sortedPeriods={sortedPeriods}
              cellMap={cellMap}
              perspective={perspective}
              nowDay={nowDay}
              nowMin={clockTick}
              mayWrite={mayWrite}
              conflictsByEntry={conflicts.byEntry}
              busyId={saving}
              onSelectCell={({ day: cellDay, period, entry }) => {
                if (!mayWrite) return;
                setLessonTarget({ day: cellDay, period, entry });
              }}
              onRemoveEntry={mayWrite ? (entry) => setRemoveTarget(entry) : undefined}
            />
          ) : (
            /* ── Day View / Rapid Day Editor ─────────────────────── */
            <>
              <div className="timetable-days mb-3 no-print" role="tablist" aria-label={t('sections.day', { defaultValue: 'Day' })}>
                {DAYS.map((name) => {
                  const count = dayCounts[name] || 0;
                  const isToday = name === nowDay;
                  return (
                    <button key={name} type="button" role="tab" aria-selected={day === name}
                      className={`timetable-day ${day === name ? 'active' : ''} ${isToday ? 'is-today' : ''}`}
                      onClick={() => setDay(name)}>
                      <span className="fw-semibold d-inline-flex align-items-center gap-1">
                        {t(DAY_LABEL[name], { defaultValue: DAY_SHORT[name] })}
                        {isToday && <span className="tt-day-dot" />}
                      </span>
                      <span className="small">{count}/{sortedPeriods.length}</span>
                    </button>
                  );
                })}
              </div>

              <div className="card-soft p-0 overflow-hidden">
                <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 p-3 border-bottom">
                  <div className="fw-semibold">
                    {activeEntityLabel} · {t(DAY_LABEL[day], { defaultValue: DAY_SHORT[day] })}
                    {day === nowDay && (
                      <span className="tt-today-pill ms-2">{t('timetable.today', { defaultValue: 'Today' })}</span>
                    )}
                  </div>
                  <span className="small text-muted">
                    {t('sections.dayLessons', {
                      defaultValue: '{{count}} of {{total}} periods have a lesson',
                      count: dayCounts[day] || 0,
                      total: sortedPeriods.length,
                    })}
                  </span>
                </div>

                <div className="table-responsive">
                  <table className="table align-middle mb-0 timetable-day-table">
                    <thead className="bg-white">
                      <tr>
                        <th style={{ minWidth: 140 }}>{t('sections.period', { defaultValue: 'Period' })}</th>
                        <th style={{ minWidth: 210 }}>{t('sections.subject', { defaultValue: 'Subject' })}</th>
                        {perspective === 'class' ? (
                          <>
                            <th style={{ minWidth: 200 }}>{t('sections.teacher', { defaultValue: 'Teacher' })}</th>
                            <th style={{ minWidth: 160 }}>{t('sections.classroom', { defaultValue: 'Classroom' })}</th>
                          </>
                        ) : (
                          <>
                            <th style={{ minWidth: 160 }}>{t('sections.class', { defaultValue: 'Class' })}</th>
                            <th style={{ minWidth: 160 }}>
                              {perspective === 'room'
                                ? t('sections.teacher', { defaultValue: 'Teacher' })
                                : t('sections.classroom', { defaultValue: 'Classroom' })}
                            </th>
                          </>
                        )}
                        {mayWrite && <th className="text-end" style={{ width: 96 }}>{t('common.actions')}</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {timeline.map((item) => {
                        if (item.kind === 'break') {
                          return (
                            <tr key={item.id} className="tt-break-row">
                              <td colSpan={mayWrite ? 5 : 4}>
                                <div className="tt-break-banner">
                                  <Coffee size={13} />
                                  <span className="fw-semibold">{t('timetable.breakLabel', { defaultValue: 'Break' })}</span>
                                  <span className="tabular-nums text-muted">
                                    {timeText(item.start_time)} – {timeText(item.end_time)} · {formatDuration(item.minutes)}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        }

                        const { period, minutes } = item;
                        const entriesHere = cellMap.get(`${day}|${period.id}`) || [];
                        const entry = entriesHere[0] || null;
                        const rowBusy = saving.startsWith(`${period.id}:`) || (entry && saving === entry.id);
                        const state = lessonLiveStatus(day, period, nowDay, clockTick);

                        if (perspective === 'class') {
                          const avail = slotAvailability({
                            allEntries,
                            day,
                            periodId: period.id,
                            classId,
                            ignoreEntryId: entry?.id,
                          });
                          const clash = entry ? conflicts.byEntry.get(entry.id) : null;
                          const palette = entry ? subjectColor(entry.subject_id || entry.subjects?.name) : null;

                          return (
                            <tr key={period.id} className={`${entry ? '' : 'timetable-row-empty'} ${state === 'now' ? 'tt-row-now' : ''}`}>
                              <td>
                                <div className="d-flex align-items-center gap-2">
                                  <span className="fw-semibold">{period.name}</span>
                                  {state === 'now' && <span className="now-pill">{t('sections.now', { defaultValue: 'Now' })}</span>}
                                </div>
                                <div className="small text-muted tabular-nums">
                                  {periodTime(period)}{minutes ? ` · ${formatDuration(minutes)}` : ''}
                                </div>
                              </td>
                              <td>
                                {mayWrite ? (
                                  <div className="d-flex align-items-center gap-2">
                                    {palette && <span className="tt-subject-dot" style={{ background: palette.accent }} />}
                                    <select className="form-select form-select-sm" value={entry?.subject_id || ''} disabled={rowBusy}
                                      aria-label={`${period.name} ${t('sections.subject', { defaultValue: 'Subject' })}`}
                                      onChange={(e) => {
                                        if (e.target.value === '__new') { setNewSubjectFor(period); return; }
                                        saveField(period, 'subject_id', e.target.value);
                                      }}>
                                      <option value="">{t('sections.noLesson', { defaultValue: '— no lesson —' })}</option>
                                      {subjectOptions.some((o) => o.linked) && (
                                        <optgroup label={t('sections.classSubjects', { defaultValue: 'Subjects for this class' })}>
                                          {subjectOptions.filter((o) => o.linked).map((o) => (
                                            <option key={o.value} value={o.value}>{o.label}</option>
                                          ))}
                                        </optgroup>
                                      )}
                                      {(subjectOptions.some((o) => !o.linked) || subjectOptions.length === 0) && (
                                        <optgroup label={t('sections.allSubjects', { defaultValue: 'All school subjects' })}>
                                          {subjectOptions.filter((o) => !o.linked).map((o) => (
                                            <option key={o.value} value={o.value}>{o.label}</option>
                                          ))}
                                          {subjectOptions.length === 0 && (
                                            <option value="" disabled>{t('sections.noSubjectsYet', { defaultValue: 'No subjects yet' })}</option>
                                          )}
                                        </optgroup>
                                      )}
                                      {canAddSubject && (
                                        <option value="__new">{t('sections.addNewSubject', { defaultValue: '＋ Add new subject…' })}</option>
                                      )}
                                    </select>
                                  </div>
                                ) : (
                                  <div className="d-flex align-items-center gap-2">
                                    {palette && <span className="tt-subject-dot" style={{ background: palette.accent }} />}
                                    <span className="fw-semibold">{entry?.subjects?.name || '—'}</span>
                                  </div>
                                )}
                                {clash && (
                                  <div className="small text-danger d-flex align-items-center gap-1 mt-1">
                                    <AlertTriangle size={12} />
                                    {clash.teacher?.length
                                      ? t('timetable.teacherBusyWith', {
                                        defaultValue: 'Teacher busy: {{classes}}',
                                        classes: clash.teacher.map((c) => c.classes?.name).join(', '),
                                      })
                                      : t('timetable.roomBusyWith', {
                                        defaultValue: 'Room busy: {{classes}}',
                                        classes: clash.classroom.map((c) => c.classes?.name).join(', '),
                                      })}
                                  </div>
                                )}
                              </td>
                              <td>
                                {mayWrite ? (
                                  <select className="form-select form-select-sm" value={entry?.teacher_id || ''} disabled={!entry || rowBusy}
                                    aria-label={`${period.name} ${t('sections.teacher', { defaultValue: 'Teacher' })}`}
                                    onChange={(e) => saveField(period, 'teacher_id', e.target.value)}>
                                    <option value="">{t('sections.noneOption', { defaultValue: '— none —' })}</option>
                                    {teacherOptions.map((o) => {
                                      const busyList = avail.teacherBusy.get(o.value);
                                      const suffix = busyList?.length
                                        ? ` (${t('timetable.busyIn', { defaultValue: 'Busy: {{where}}', where: busyList.map((b) => b.classes?.name).join(', ') })})`
                                        : '';
                                      return <option key={o.value} value={o.value}>{o.label}{suffix}</option>;
                                    })}
                                  </select>
                                ) : <span>{entry?.school_users?.full_name || '—'}</span>}
                              </td>
                              <td>
                                {mayWrite ? (
                                  <select className="form-select form-select-sm" value={entry?.classroom_id || ''} disabled={!entry || rowBusy}
                                    aria-label={`${period.name} ${t('sections.classroom', { defaultValue: 'Classroom' })}`}
                                    onChange={(e) => {
                                      if (e.target.value === '__new') { setNewClassroomFor({ period, entry }); return; }
                                      saveField(period, 'classroom_id', e.target.value);
                                    }}>
                                    <option value="">{t('sections.noneOption', { defaultValue: '— none —' })}</option>
                                    {classroomOptions.map((o) => {
                                      const busyList = avail.roomBusy.get(o.value);
                                      const suffix = busyList?.length
                                        ? ` (${t('timetable.inUseBy', { defaultValue: 'In use: {{where}}', where: busyList.map((b) => b.classes?.name).join(', ') })})`
                                        : '';
                                      return <option key={o.value} value={o.value}>{o.label}{suffix}</option>;
                                    })}
                                    <option value="__new">{t('sections.addNewClassroom', { defaultValue: '＋ Add new classroom…' })}</option>
                                  </select>
                                ) : <span>{entry?.classrooms?.name || '—'}</span>}
                              </td>
                              {mayWrite && (
                                <td className="text-end text-nowrap">
                                  <button type="button" className="btn-icon sm me-1" disabled={rowBusy}
                                    aria-label={entry ? t('common.edit') : t('sections.addLesson', { defaultValue: 'Add lesson' })}
                                    title={entry ? t('common.edit') : t('sections.addLesson', { defaultValue: 'Add lesson' })}
                                    onClick={() => setLessonTarget({ day, period, entry })}>
                                    <Pencil size={14} />
                                  </button>
                                  {entry ? (
                                    <button type="button" className="btn-icon sm text-danger" disabled={rowBusy}
                                      aria-label={t('common.delete')} title={t('common.delete')}
                                      onClick={() => setRemoveTarget(entry)}>
                                      {rowBusy ? <Loader2 size={14} className="animate-spin" /> : <X size={15} />}
                                    </button>
                                  ) : null}
                                </td>
                              )}
                            </tr>
                          );
                        }

                        // Teacher / Room Day View (supports multiple clashing rows per slot)
                        if (entriesHere.length === 0) {
                          return (
                            <tr key={period.id} className="timetable-row-empty">
                              <td>
                                <div className="fw-semibold">{period.name}</div>
                                <div className="small text-muted tabular-nums">
                                  {periodTime(period)}{minutes ? ` · ${formatDuration(minutes)}` : ''}
                                </div>
                              </td>
                              <td colSpan={mayWrite ? 4 : 3} className="small text-muted">
                                {t('timetable.freeSlot', { defaultValue: 'Free' })}
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <Fragment key={period.id}>
                            {entriesHere.map((rowEntry, idx) => {
                              const palette = subjectColor(rowEntry.subject_id || rowEntry.subjects?.name);
                              const clash = conflicts.byEntry.get(rowEntry.id);
                              return (
                                <tr key={rowEntry.id} className={state === 'now' ? 'tt-row-now' : undefined}>
                                  <td>
                                    {idx === 0 && (
                                      <>
                                        <div className="d-flex align-items-center gap-2">
                                          <span className="fw-semibold">{period.name}</span>
                                          {state === 'now' && <span className="now-pill">{t('sections.now', { defaultValue: 'Now' })}</span>}
                                        </div>
                                        <div className="small text-muted tabular-nums">
                                          {periodTime(period)}{minutes ? ` · ${formatDuration(minutes)}` : ''}
                                        </div>
                                      </>
                                    )}
                                  </td>
                                  <td>
                                    <div className="d-flex align-items-center gap-2">
                                      <span className="tt-subject-dot" style={{ background: palette.accent }} />
                                      <span className="fw-semibold">{rowEntry.subjects?.name || '—'}</span>
                                      {clash && (
                                        <span className="badge-soft tone-danger">
                                          <span className="dot" /> {t('timetable.clashBadge', { defaultValue: 'Clash' })}
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="fw-semibold">{rowEntry.classes?.name || '—'}</td>
                                  <td>
                                    {perspective === 'room' ? (
                                      rowEntry.school_users?.full_name ? (
                                        <span className="teacher-cell">
                                          <span className="teacher-avatar">{initials(rowEntry.school_users.full_name)}</span>
                                          {rowEntry.school_users.full_name}
                                        </span>
                                      ) : '—'
                                    ) : (
                                      rowEntry.classrooms?.name || '—'
                                    )}
                                  </td>
                                  {mayWrite && (
                                    <td className="text-end text-nowrap">
                                      <button type="button" className="btn-icon sm me-1"
                                        title={t('common.edit')}
                                        onClick={() => setLessonTarget({ day, period, entry: rowEntry })}>
                                        <Pencil size={14} />
                                      </button>
                                      <button type="button" className="btn-icon sm text-danger"
                                        title={t('common.delete')}
                                        onClick={() => setRemoveTarget(rowEntry)}>
                                        <X size={15} />
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* Subject Legend / Weekly Curriculum Load */}
          {subjectBreakdown.length > 0 && (
            <div className="card-soft p-3 mt-3">
              <div className="small fw-semibold text-muted text-uppercase mb-2" style={{ letterSpacing: '0.06em', fontSize: '0.7rem' }}>
                {t('timetable.subjectDistribution', { defaultValue: 'Weekly subject distribution' })}
              </div>
              <div className="d-flex flex-wrap gap-2">
                {subjectBreakdown.map((item) => {
                  const palette = subjectColor(item.key);
                  return (
                    <span
                      key={item.key}
                      className="tt-legend-chip"
                      style={{ '--tt-bg': palette.bg, '--tt-border': palette.border, '--tt-accent': palette.accent, '--tt-text': palette.text }}
                    >
                      <span className="tt-subject-dot" style={{ background: palette.accent }} />
                      <span className="fw-semibold">{item.name}</span>
                      {item.code && <span className="opacity-75">({item.code})</span>}
                      <span className="tt-legend-count">{item.count}</span>
                    </span>
                  );
                })}
              </div>
            </div>
          )}

          {activeConflictsCount > 0 && (
            <div className="small text-danger mt-2 d-flex align-items-center gap-2 no-print">
              <AlertTriangle size={14} />
              <span>
                {t('timetable.conflictFooterTip', {
                  defaultValue: 'Highlighted cells show a teacher or classroom scheduled in two classes at the same time. Click “School clashes” above to inspect and resolve them.',
                })}
              </span>
            </div>
          )}
        </>
      )}

      <LessonModal
        open={Boolean(lessonTarget)}
        target={lessonTarget}
        day={lessonTarget?.day || day}
        classId={classId}
        className={selectedClass?.name}
        subjects={subjectOptions}
        teachers={teacherOptions}
        classrooms={classroomOptions}
        allEntries={allEntries}
        currentYearId={currentYearId}
        onClassroomCreated={reloadAll}
        onSubjectCreated={reloadAll}
        onClose={() => setLessonTarget(null)}
        onSaved={reloadAll}
      />

      <NewClassroomModal
        open={Boolean(newClassroomFor)}
        onClose={() => setNewClassroomFor(null)}
        onCreated={(room) => {
          const target = newClassroomFor;
          setNewClassroomFor(null);
          reloadAll();
          if (target?.entry) saveField(target.period, 'classroom_id', room.id);
        }}
      />

      <PeriodsModal
        open={periodsOpen}
        periods={sortedPeriods}
        mayWrite={mayWrite}
        onClose={() => setPeriodsOpen(false)}
        onChanged={reloadAll}
      />

      <CopyDayModal
        open={copyOpen}
        classId={classId}
        className={selectedClass?.name}
        defaultSourceDay={day}
        dayCounts={dayCounts}
        onClose={() => setCopyOpen(false)}
        onCopied={reloadAll}
      />

      <ConflictsModal
        open={conflictsOpen}
        incidents={conflicts.incidents}
        onJumpToClass={jumpToClass}
        onClose={() => setConflictsOpen(false)}
      />

      <ClearTimetableModal
        open={clearOpen}
        classId={perspective === 'class' ? classId : ''}
        className={selectedClass?.name}
        classRowCount={perspective === 'class' ? scopedEntries.length : 0}
        totalSchoolRows={allEntries.length}
        onClose={() => setClearOpen(false)}
        onCleared={() => { setClearOpen(false); reloadAll(); }}
      />

      <NewSubjectModal
        open={Boolean(newSubjectFor)}
        classId={classId}
        className={selectedClass?.name}
        onClose={() => setNewSubjectFor(null)}
        onCreated={(subject) => {
          const period = newSubjectFor;
          setNewSubjectFor(null);
          reloadAll();
          if (period && subject?.id) saveField(period, 'subject_id', subject.id);
        }}
      />

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={t('sections.removeLesson', { defaultValue: 'Remove lesson' })}
        message={t('sections.removeLessonConfirm', {
          defaultValue: 'Remove {{subject}} from {{day}}?',
          subject: removeTarget?.subjects?.name || t('sections.lesson', { defaultValue: 'this lesson' }),
          day: t(DAY_LABEL[removeTarget?.day_of_week] || 'sections.daySat', { defaultValue: DAY_SHORT[removeTarget?.day_of_week] || '' }),
        })}
        confirmLabel={t('common.remove', { defaultValue: 'Remove' })}
        busy={Boolean(saving)}
        onConfirm={removeEntry}
        onClose={() => setRemoveTarget(null)}
      />
    </div>
  );
}
