/**
 * Personal weekly timetable for Students, Parents (with child selector) and Teachers:
 *  - Live "In progress now" progress bar / "Up next" countdown card
 *  - Weekly Matrix Grid (Periods × Working Days) + Day & Grouped-Week Agenda views
 *  - Automatic Break rows, accessible subject color coding, and Print support
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  CalendarDays, Check, Clock, Coffee, DoorOpen, LayoutGrid, ListOrdered,
  Printer, RefreshCw, UserRound,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Badge, EmptyState, ErrorState, PageHeader, Spinner } from '../../components/ui/Basics.jsx';
import TimetableWeeklyGrid from '../../components/timetable/TimetableWeeklyGrid.jsx';
import {
  DAYS, DAY_LABEL, DAY_SHORT, buildPeriodTimeline, formatDuration, initials,
  lessonLiveStatus, minuteOfDay, nowMinutes, periodDurationMinutes, periodTime,
  sortPeriods, subjectColor, timeText, todayName, workingDaySet,
} from '../../components/timetable/timetableUtils.js';

export default function MyTimetablePage() {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const selectedChildId = params.get('student_id') || '';

  const apiParams = useMemo(
    () => (selectedChildId ? { student_id: selectedChildId } : undefined),
    [selectedChildId],
  );
  const { data, loading, error, reload } = useApi('/school/me/timetable', apiParams);

  const today = todayName();
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'list'
  const [dayFilter, setDayFilter] = useState(today);
  const [showAllDays, setShowAllDays] = useState(false);
  const [nowMin, setNowMin] = useState(() => nowMinutes());

  useEffect(() => {
    const id = setInterval(() => setNowMin(nowMinutes()), 30_000);
    return () => clearInterval(id);
  }, []);

  const mode = data?.mode || (data?.student ? 'student' : 'none');
  const student = data?.student || null;
  const children = data?.children || [];
  const entries = data?.entries || [];
  const workingDays = useMemo(() => workingDaySet(data?.workingDays), [data?.workingDays]);

  // Derive periods from API or reconstruct from entries if needed
  const sortedPeriods = useMemo(() => {
    if (Array.isArray(data?.periods) && data.periods.length) {
      return sortPeriods(data.periods);
    }
    const byId = new Map();
    for (const e of entries) {
      const p = e.timetable_periods;
      const pid = e.period_id || p?.id || p?.name;
      if (pid && p && !byId.has(pid)) byId.set(pid, { id: pid, ...p });
    }
    return sortPeriods([...byId.values()]);
  }, [data?.periods, entries]);

  const byDay = useMemo(() => {
    const map = Object.fromEntries(DAYS.map((d) => [d, []]));
    for (const entry of entries) (map[entry.day_of_week] ||= []).push(entry);
    return map;
  }, [entries]);

  const cellMap = useMemo(() => {
    const map = new Map();
    for (const entry of entries) {
      const pid = entry.period_id || entry.timetable_periods?.id || entry.timetable_periods?.name;
      if (!pid) continue;
      const k = `${entry.day_of_week}|${pid}`;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(entry);
    }
    return map;
  }, [entries]);

  const visibleDays = useMemo(() => {
    if (showAllDays) return DAYS;
    return DAYS.filter((d) => workingDays.has(d) || (byDay[d]?.length || 0) > 0);
  }, [showAllDays, workingDays, byDay]);

  const todays = byDay[today] || [];
  const current = todays.find((entry) => {
    const start = minuteOfDay(entry.timetable_periods?.start_time);
    const end = minuteOfDay(entry.timetable_periods?.end_time);
    return start != null && end != null && start <= nowMin && nowMin < end;
  }) || null;

  const next = !current
    ? todays.find((entry) => (minuteOfDay(entry.timetable_periods?.start_time) ?? -1) > nowMin) || null
    : null;

  const currentProgress = useMemo(() => {
    if (!current) return null;
    const start = minuteOfDay(current.timetable_periods?.start_time);
    const end = minuteOfDay(current.timetable_periods?.end_time);
    if (start == null || end == null || end <= start) return null;
    const pct = Math.min(100, Math.max(0, Math.round(((nowMin - start) / (end - start)) * 100)));
    return { pct, remaining: Math.max(0, end - nowMin) };
  }, [current, nowMin]);

  const nextStartsIn = useMemo(() => {
    if (!next) return null;
    const start = minuteOfDay(next.timetable_periods?.start_time);
    if (start == null) return null;
    return Math.max(1, start - nowMin);
  }, [next, nowMin]);

  const subjectSummary = useMemo(() => {
    const counts = new Map();
    for (const e of entries) {
      const key = e.subject_id || e.subjects?.name || 'other';
      const cur = counts.get(key) || { key, name: e.subjects?.name || '—', code: e.subjects?.code || '', count: 0 };
      cur.count += 1;
      counts.set(key, cur);
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [entries]);

  const selectChild = (id) => {
    const nextParams = new URLSearchParams(params);
    nextParams.set('student_id', id);
    setParams(nextParams, { replace: true });
  };

  if (loading && !data) return <div className="card-soft p-4"><Spinner label={t('common.loading')} /></div>;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  if (mode === 'none' || (mode !== 'teacher' && !student)) {
    return (
      <>
        <PageHeader title={t('sections.myTimetable', { defaultValue: 'My timetable' })} />
        <div className="card-soft p-3">
          <EmptyState
            icon={CalendarDays}
            title={t('sections.noTimetableProfile', { defaultValue: 'Your account is not linked to a student record yet' })}
            hint={t('sections.noTimetableProfileHint', { defaultValue: 'Ask the school office to link this login to your enrolment, then your lessons will appear here.' })}
          />
        </div>
      </>
    );
  }

  const studentName = student?.full_name || `${student?.first_name || ''} ${student?.last_name || ''}`.trim();
  const className = mode === 'teacher'
    ? t('timetable.myTeachingTitle', { defaultValue: 'My teaching schedule' })
    : (student?.classes?.name || t('sections.noClassYet', { defaultValue: 'No class yet' }));
  const subtitleText = mode === 'parent'
    ? `${studentName || ''}${className ? ` · ${className}` : ''}`
    : `${className}${student?.sections?.name ? ` · ${student.sections.name}` : ''}`;

  const heroLesson = current || next;
  const heroColor = heroLesson ? subjectColor(heroLesson.subject_id || heroLesson.subjects?.name) : null;
  const dashboardLink = profile?.dashboardRoute || (mode === 'parent' ? '/parent' : mode === 'teacher' ? '/teacher' : '/student');
  const activeDaysForList = dayFilter === 'all' ? DAYS.filter((d) => (byDay[d]?.length || 0) > 0) : [dayFilter];

  return (
    <div className="tt-workspace">
      {/* Print-only header */}
      <div className="tt-print-header d-none d-print-flex">
        <div>
          <div className="fw-bold fs-5">{profile?.school?.school_name || 'E-MADAARIS'}</div>
          <div className="small text-muted">
            {subtitleText} · {t('sections.myTimetable', { defaultValue: 'My timetable' })}
          </div>
        </div>
        <div className="small text-muted">{new Date().toLocaleDateString()}</div>
      </div>

      <div className="no-print">
        <PageHeader
          title={t('sections.myTimetable', { defaultValue: 'My timetable' })}
          subtitle={t('sections.myTimetableHint', { defaultValue: 'Your weekly lessons, teachers and class times — updated by the school.' })}
          actions={(
            <>
              <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                onClick={reload} disabled={loading}>
                <RefreshCw size={14} className={loading ? 'animate-spin' : undefined} /> {t('common.refresh')}
              </button>
              {entries.length > 0 && (
                <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                  onClick={() => window.print()}>
                  <Printer size={14} /> {t('timetable.print', { defaultValue: 'Print' })}
                </button>
              )}
              <Link to={dashboardLink} className="btn btn-sm btn-primary">{t('sections.dashboard', { defaultValue: 'Dashboard' })}</Link>
            </>
          )}
        />
      </div>

      {/* Parent multi-child switcher */}
      {mode === 'parent' && children.length > 1 && (
        <div className="d-flex flex-wrap gap-2 mb-3 no-print">
          {children.map((c) => {
            const label = c.full_name || `${c.first_name || ''} ${c.last_name || ''}`.trim() || c.admission_number;
            const active = c.id === student?.id;
            return (
              <button key={c.id} type="button"
                className={`btn btn-sm ${active ? 'btn-primary' : 'btn-outline-secondary'}`}
                onClick={() => selectChild(c.id)}>
                {label}{c.classes?.name ? ` · ${c.classes.name}` : ''}
              </button>
            );
          })}
        </div>
      )}

      {/* Hero summary + Now / Next live card */}
      <div className="student-timetable-hero mb-3">
        <span className="hero-icon"><CalendarDays size={22} /></span>
        <div className="min-width-0 flex-grow-1">
          <div className="hero-title text-truncate">{subtitleText}</div>
          <div className="hero-sub">
            {t('sections.timetableSummary', {
              defaultValue: '{{week}} lessons a week · {{today}} today',
              week: entries.length,
              today: todays.length,
            })}
          </div>
        </div>

        {heroLesson ? (
          <div
            className={`next-lesson ${current ? 'is-live' : ''}`}
            style={heroColor ? { borderLeftWidth: 4, borderLeftColor: heroColor.accent } : undefined}
          >
            <div className="d-flex align-items-center justify-content-between gap-2">
              <span className="label">
                {current
                  ? t('sections.lessonInProgress', { defaultValue: 'In progress now' })
                  : t('sections.nextLesson', { defaultValue: 'Next lesson' })}
              </span>
              {current && currentProgress && (
                <span className="now-pill">{formatDuration(currentProgress.remaining)} {t('timetable.left', { defaultValue: 'left' })}</span>
              )}
              {!current && nextStartsIn != null && (
                <span className="badge-soft tone-brand">{t('timetable.inMinutes', { defaultValue: 'in {{m}}', m: formatDuration(nextStartsIn) })}</span>
              )}
            </div>
            <span className="fw-semibold text-truncate">{heroLesson.subjects?.name || '—'}</span>
            <span className="small text-muted text-truncate">
              {timeText(heroLesson.timetable_periods?.start_time)} – {timeText(heroLesson.timetable_periods?.end_time)}
              {mode === 'teacher'
                ? (heroLesson.classes?.name ? ` · ${heroLesson.classes.name}` : '')
                : (heroLesson.school_users?.full_name ? ` · ${heroLesson.school_users.full_name}` : '')}
              {heroLesson.classrooms?.name ? ` · ${heroLesson.classrooms.name}` : ''}
            </span>
            {current && currentProgress && (
              <div className="tt-progress-track mt-1">
                <div className="tt-progress-fill" style={{ width: `${currentProgress.pct}%`, background: heroColor?.accent }} />
              </div>
            )}
          </div>
        ) : (
          <Badge tone="neutral">{t('sections.noMoreLessonsToday', { defaultValue: 'No more lessons today' })}</Badge>
        )}
      </div>

      {/* View Mode & Day Scope Bar */}
      {entries.length > 0 && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3 no-print">
          <div className="tt-segmented" role="group" aria-label={t('timetable.viewMode', { defaultValue: 'View mode' })}>
            <button type="button" className={viewMode === 'grid' ? 'active' : ''}
              onClick={() => setViewMode('grid')}>
              <LayoutGrid size={14} /> {t('timetable.weeklyGrid', { defaultValue: 'Weekly grid' })}
            </button>
            <button type="button" className={viewMode === 'list' ? 'active' : ''}
              onClick={() => setViewMode('list')}>
              <ListOrdered size={14} /> {t('timetable.dayAgenda', { defaultValue: 'Day & list' })}
            </button>
          </div>

          {viewMode === 'grid' && (
            <button type="button" className="btn btn-sm btn-outline-secondary"
              onClick={() => setShowAllDays((prev) => !prev)}>
              {showAllDays
                ? t('timetable.schoolDaysOnly', { defaultValue: 'School days ({{n}})', n: workingDays.size })
                : t('timetable.showAllDays', { defaultValue: 'All 7 days' })}
            </button>
          )}
        </div>
      )}

      {entries.length === 0 ? (
        <div className="card-soft p-3">
          <EmptyState
            icon={CalendarDays}
            title={t('sections.noTimetableYet', { defaultValue: 'No lessons in your timetable yet' })}
            hint={t('sections.noTimetableHint', { defaultValue: 'When the school builds your class timetable, every lesson shows up here automatically.' })}
          />
        </div>
      ) : viewMode === 'grid' && sortedPeriods.length > 0 ? (
        <TimetableWeeklyGrid
          days={visibleDays}
          workingDays={workingDays}
          sortedPeriods={sortedPeriods}
          cellMap={cellMap}
          perspective={mode === 'teacher' ? 'teacher' : 'class'}
          nowDay={today}
          nowMin={nowMin}
          mayWrite={false}
        />
      ) : (
        <>
          <div className="timetable-days mb-3 no-print">
            <button type="button" className={`timetable-day ${dayFilter === 'all' ? 'active' : ''}`}
              onClick={() => setDayFilter('all')} aria-pressed={dayFilter === 'all'}>
              <span className="d-inline-flex align-items-center gap-1">
                <LayoutGrid size={13} /> {t('sections.allWeek', { defaultValue: 'All week' })}
              </span>
              <span className="small">{entries.length}</span>
            </button>
            {DAYS.map((day) => (
              <button type="button" key={day}
                className={`timetable-day ${dayFilter === day ? 'active' : ''} ${day === today ? 'is-today' : ''}`}
                onClick={() => setDayFilter(day)} aria-pressed={dayFilter === day}>
                <span className="fw-semibold d-inline-flex align-items-center gap-1">
                  {t(DAY_LABEL[day], { defaultValue: DAY_SHORT[day] })}
                  {day === today && <span className="tt-day-dot" />}
                </span>
                <span className="small">{byDay[day]?.length || 0}</span>
              </button>
            ))}
          </div>

          {activeDaysForList.length === 0 || (dayFilter !== 'all' && (byDay[dayFilter]?.length || 0) === 0) ? (
            <div className="card-soft p-3">
              <EmptyState
                icon={CalendarDays}
                title={t('sections.noLessonsThatDay', { defaultValue: 'No lessons on {{day}}', day: DAY_SHORT[dayFilter] || dayFilter })}
                hint={t('sections.noTimetableHint', { defaultValue: 'When the school builds your class timetable, every lesson shows up here automatically.' })}
              />
            </div>
          ) : (
            <div className="d-flex flex-column gap-3">
              {activeDaysForList.map((dayName) => {
                const dayEntries = byDay[dayName] || [];
                const dayTimeline = buildPeriodTimeline(sortedPeriods);
                const dayEntryByPeriod = new Map(
                  dayEntries.map((e) => [e.period_id || e.timetable_periods?.id || e.timetable_periods?.name, e]),
                );
                const usePeriodRows = dayFilter !== 'all' && sortedPeriods.length > 0 && dayEntries.some((e) => dayEntryByPeriod.has(e.period_id || e.timetable_periods?.id || e.timetable_periods?.name));

                return (
                  <div key={dayName} className="card-soft overflow-hidden">
                    <div className="d-flex align-items-center justify-content-between px-3 py-2 border-bottom bg-light-subtle">
                      <div className="fw-semibold d-flex align-items-center gap-2">
                        <span>{t(DAY_LABEL[dayName], { defaultValue: dayName })}</span>
                        {dayName === today && (
                          <span className="tt-today-pill">{t('timetable.today', { defaultValue: 'Today' })}</span>
                        )}
                      </div>
                      <span className="small text-muted">
                        {dayEntries.length} {t('timetable.lessonsLower', { defaultValue: dayEntries.length === 1 ? 'lesson' : 'lessons' })}
                      </span>
                    </div>

                    <div className="table-responsive">
                      <table className="table align-middle mb-0 student-timetable-table">
                        <thead>
                          <tr>
                            <th style={{ width: 64 }}>SN</th>
                            <th>{t('sections.courseName', { defaultValue: 'Course name' })}</th>
                            <th>
                              {mode === 'teacher'
                                ? t('sections.class', { defaultValue: 'Class' })
                                : t('sections.courseTeacher', { defaultValue: 'Course teacher' })}
                            </th>
                            <th>{t('sections.classTime', { defaultValue: 'Class time' })}</th>
                            <th className="text-end">{t('sections.room', { defaultValue: 'Room' })}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {usePeriodRows ? (
                            (() => {
                              let seq = 0;
                              return dayTimeline.map((item) => {
                                if (item.kind === 'break') {
                                  return (
                                    <tr key={item.id} className="tt-break-row">
                                      <td colSpan={5}>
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
                                const entry = dayEntryByPeriod.get(item.period.id);
                                const state = lessonLiveStatus(dayName, item.period, today, nowMin);
                                if (!entry) {
                                  return (
                                    <tr key={item.period.id} className="timetable-row-empty">
                                      <td><span className="sn-chip opacity-50">—</span></td>
                                      <td colSpan={2} className="small text-muted">
                                        {item.period.name} · {t('timetable.freePeriod', { defaultValue: 'Free period' })}
                                      </td>
                                      <td>
                                        <span className="time-chip opacity-75">
                                          <Clock size={13} /> {periodTime(item.period)}
                                        </span>
                                      </td>
                                      <td className="text-end text-muted">—</td>
                                    </tr>
                                  );
                                }
                                seq += 1;
                                const palette = subjectColor(entry.subject_id || entry.subjects?.name);
                                const dur = periodDurationMinutes(entry.timetable_periods);
                                return (
                                  <tr key={entry.id} className={state === 'now' ? 'is-now' : state === 'done' ? 'opacity-75' : undefined}>
                                    <td><span className="sn-chip">{seq}</span></td>
                                    <td>
                                      <div className="d-flex align-items-center gap-2">
                                        <span className="tt-subject-dot" style={{ background: palette.accent }} />
                                        <span className="fw-semibold">{entry.subjects?.name || '—'}</span>
                                        {state === 'now' && <span className="now-pill">{t('sections.now', { defaultValue: 'Now' })}</span>}
                                        {state === 'done' && (
                                          <span className="badge-soft tone-neutral">
                                            <Check size={10} /> {t('timetable.done', { defaultValue: 'Done' })}
                                          </span>
                                        )}
                                      </div>
                                      <div className="small text-muted">{entry.timetable_periods?.name || ''}</div>
                                    </td>
                                    <td>
                                      {mode === 'teacher' ? (
                                        <span className="fw-semibold">{entry.classes?.name || '—'}</span>
                                      ) : entry.school_users?.full_name ? (
                                        <span className="teacher-cell">
                                          <span className="teacher-avatar">{initials(entry.school_users.full_name)}</span>
                                          {entry.school_users.full_name}
                                        </span>
                                      ) : <span className="text-muted">—</span>}
                                    </td>
                                    <td>
                                      <span className="time-chip">
                                        <Clock size={13} />
                                        {periodTime(entry.timetable_periods)}
                                        {dur ? <span className="text-muted ms-1">({formatDuration(dur)})</span> : null}
                                      </span>
                                    </td>
                                    <td className="text-end">
                                      {entry.classrooms?.name
                                        ? <span className="d-inline-flex align-items-center gap-1"><DoorOpen size={13} className="text-muted" /> {entry.classrooms.name}</span>
                                        : <span className="text-muted">—</span>}
                                    </td>
                                  </tr>
                                );
                              });
                            })()
                          ) : (
                            dayEntries.map((entry, index) => {
                              const state = lessonLiveStatus(dayName, entry.timetable_periods, today, nowMin);
                              const palette = subjectColor(entry.subject_id || entry.subjects?.name);
                              const dur = periodDurationMinutes(entry.timetable_periods);
                              return (
                                <tr key={entry.id} className={state === 'now' ? 'is-now' : undefined}>
                                  <td><span className="sn-chip">{index + 1}</span></td>
                                  <td>
                                    <div className="d-flex align-items-center gap-2">
                                      <span className="tt-subject-dot" style={{ background: palette.accent }} />
                                      <span className="fw-semibold">{entry.subjects?.name || '—'}</span>
                                      {state === 'now' && <span className="now-pill">{t('sections.now', { defaultValue: 'Now' })}</span>}
                                    </div>
                                    <div className="small text-muted">{entry.timetable_periods?.name || ''}</div>
                                  </td>
                                  <td>
                                    {mode === 'teacher' ? (
                                      <span className="fw-semibold">{entry.classes?.name || '—'}</span>
                                    ) : entry.school_users?.full_name ? (
                                      <span className="teacher-cell">
                                        <span className="teacher-avatar">{initials(entry.school_users.full_name)}</span>
                                        {entry.school_users.full_name}
                                      </span>
                                    ) : <span className="text-muted">—</span>}
                                  </td>
                                  <td>
                                    <span className="time-chip">
                                      <Clock size={13} />
                                      {periodTime(entry.timetable_periods)}
                                      {dur ? <span className="text-muted ms-1">({formatDuration(dur)})</span> : null}
                                    </span>
                                  </td>
                                  <td className="text-end">
                                    {entry.classrooms?.name
                                      ? <span className="d-inline-flex align-items-center gap-1"><DoorOpen size={13} className="text-muted" /> {entry.classrooms.name}</span>
                                      : <span className="text-muted">—</span>}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* Weekly Subject Summary */}
      {subjectSummary.length > 0 && (
        <div className="card-soft p-3 mt-3">
          <div className="small fw-semibold text-muted text-uppercase mb-2" style={{ letterSpacing: '0.06em', fontSize: '0.7rem' }}>
            {t('timetable.subjectDistribution', { defaultValue: 'Weekly subject distribution' })}
          </div>
          <div className="d-flex flex-wrap gap-2">
            {subjectSummary.map((item) => {
              const palette = subjectColor(item.key);
              return (
                <span key={item.key} className="tt-legend-chip"
                  style={{ '--tt-bg': palette.bg, '--tt-border': palette.border, '--tt-accent': palette.accent, '--tt-text': palette.text }}>
                  <span className="tt-subject-dot" style={{ background: palette.accent }} />
                  <span className="fw-semibold">{item.name}</span>
                  <span className="tt-legend-count">{item.count}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}

      <div className="d-flex flex-wrap align-items-center gap-2 small text-muted mt-3 no-print">
        <UserRound size={14} />
        {t('sections.myTimetableFooter', { defaultValue: 'Teachers and times are set by your school — talk to the office if something looks wrong.' })}
      </div>
    </div>
  );
}
