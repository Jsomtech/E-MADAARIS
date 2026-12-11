// Professional Teacher Dashboard matching E-MADAARIS design system.
// Automatically identifies the signed-in teacher and loads all PUBLISHED
// timetable lessons, workload metrics, classes & subjects, and today's schedule.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight, BarChart3, BookOpen, Calendar, CalendarCheck, CalendarClock,
  CalendarDays, CalendarRange, CheckCircle2, ChevronLeft, ChevronRight,
  ClipboardList, Clock, Monitor, PenSquare, ShieldCheck, Star, Timer, Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Spinner, ErrorState, EmptyState, Badge, StatusBadge, dateOnly } from '../../components/ui/Basics.jsx';
import BrandLogo from '../../components/brand/BrandLogo.jsx';
import { useSchoolBranding } from '../../utils/schoolBranding.js';
import { CompletionBar, SheetStatus } from '../../components/marks/MarksStatus.jsx';
import { nowMinutes, lessonLiveStatus } from '../../components/timetable/timetableUtils.js';
import {
  dayShort, fmtTimeHHMM, formatDateLongTz, normDay, schoolWeekWindow,
  todayISOTz, todayNameTz,
} from '../../components/timetable/teacherTimetable.js';
import TeacherWeeklyGrid from '../../components/timetable/TeacherWeeklyGrid.jsx';

const STRIPE_COLORS = ['#f59e0b', '#10b981', '#f97316', '#3b82f6', '#8b5cf6', '#06b6d4'];

function initialsOf(name) {
  return String(name || 'Teacher').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || 'T';
}

function minsOf(t) {
  const s = fmtTimeHHMM(t);
  if (!s || !s.includes(':')) return null;
  const [h, m] = s.split(':').map(Number);
  return h * 60 + (m || 0);
}

function lessonMinutes(l) {
  const s = minsOf(l.start_time ?? l.timetable_periods?.start_time);
  const e = minsOf(l.end_time ?? l.timetable_periods?.end_time);
  return s != null && e != null && e > s ? e - s : 0;
}

function classSectionText(l) {
  const cls = l.classes?.name || l.className || 'Class';
  const sec = l.sections?.name || l.sectionName || null;
  return sec ? `${cls} • Section ${sec}` : cls;
}

export default function TeacherDashboard() {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const branding = useSchoolBranding();

  const teacherId = profile?.userId || profile?.id || '';
  const teacherName = profile?.fullName || profile?.full_name || 'Teacher';
  const avatarUrl = profile?.avatarUrl || null;

  const dash = useApi('/school/dashboard');
  const data = dash.data;

  // Live published timetable for THIS signed-in teacher across all assigned classes/sections.
  const scheduleReq = useApi(
    teacherId ? `/school/timetables/teachers/${teacherId}/schedule` : null,
    undefined,
    Boolean(teacherId),
  );
  const schedule = scheduleReq.data;
  const marksReq = useApi('/examinations/workflow/teacher/overview', undefined, Boolean(teacherId));
  const marksOverview = marksReq.data;
  const marksSummary = marksOverview?.summary || {};
  const marksSheets = marksOverview?.sheets || [];

  const timezone = schedule?.timezone || data?.timezone || 'Africa/Mogadishu';
  const today = todayNameTz(timezone);
  const todayISO = todayISOTz(timezone);
  const nowMin = nowMinutes();
  const dateLabel = formatDateLongTz(timezone);

  const lessons = useMemo(() => schedule?.lessons || [], [schedule?.lessons]);
  const breaks = useMemo(() => schedule?.breaks || [], [schedule?.breaks]);
  const days = useMemo(() => (
    schedule?.workingDays?.length
      ? schedule.workingDays
      : (data?.workingDays?.length ? data.workingDays : ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'])
  ), [schedule?.workingDays, data?.workingDays]);

  const [weeklyView, setWeeklyView] = useState('weekly');
  const [selectedDay, setSelectedDay] = useState('');
  const [weekOffset, setWeekOffset] = useState(0);
  const [showAllClasses, setShowAllClasses] = useState(false);

  const weekWindow = useMemo(
    () => schoolWeekWindow(todayISO, days, weekOffset),
    [todayISO, days, weekOffset],
  );
  const weekPillText = weekOffset === 0
    ? 'This Week'
    : weekOffset === 1
      ? 'Next Week'
      : weekOffset === -1
        ? 'Last Week'
        : weekWindow.label;

  // Normalize fallback legacy entries if modern timetable schema isn't active yet
  const dashToday = useMemo(() => (data?.todayTimetable || []).map((e) => ({
    ...e,
    start_time: e.start_time || e.timetable_periods?.start_time,
    end_time: e.end_time || e.timetable_periods?.end_time,
    period_number: e.period_number ?? e.timetable_periods?.sort_order,
    classrooms: e.classrooms,
    sections: e.sections,
  })), [data?.todayTimetable]);

  const todaysLessons = useMemo(() => {
    const baseList = schedule ? lessons.filter((l) => normDay(l.day_of_week) === today) : dashToday;
    return [...baseList].sort((a, b) => {
      const at = fmtTimeHHMM(a.start_time) || '99:99';
      const bt = fmtTimeHHMM(b.start_time) || '99:99';
      return at.localeCompare(bt) || (Number(a.period_number) || 0) - (Number(b.period_number) || 0);
    });
  }, [schedule, lessons, dashToday, today]);

  const wl = schedule?.workload || {};
  const stats = useMemo(() => {
    const src = lessons.length ? lessons : dashToday;
    const weekly = schedule ? (wl.totalLessons ?? src.length) : src.length;
    const classes = schedule
      ? (wl.classesCount ?? 0)
      : new Set(src.map((l) => `${l.class_id || l.classes?.name || ''}:${l.section_id || l.sections?.name || ''}`).filter((x) => x !== ':')).size;
    const hours = schedule
      ? (wl.totalHours ?? 0)
      : Number((src.reduce((m, l) => m + lessonMinutes(l), 0) / 60).toFixed(1));
    const teachingDays = schedule
      ? (wl.daysCount ?? 0)
      : new Set(src.map((l) => normDay(l.day_of_week)).filter(Boolean)).size;
    const avgPerDay = schedule
      ? (wl.avgPerDay ?? (teachingDays ? Number((weekly / teachingDays).toFixed(1)) : 0))
      : (teachingDays ? Number((weekly / teachingDays).toFixed(1)) : 0);
    return {
      todayCount: todaysLessons.length,
      weekly,
      classes,
      hours,
      teachingDays,
      avgPerDay,
    };
  }, [lessons, dashToday, schedule, wl, todaysLessons.length]);

  const dailyCounts = useMemo(() => {
    const counts = days.map((d) => ({
      day: d,
      short: dayShort(d),
      count: wl.dailyLoad ? (wl.dailyLoad[d] || 0) : lessons.filter((l) => normDay(l.day_of_week) === d).length,
    }));
    const max = Math.max(1, ...counts.map((c) => c.count));
    return { items: counts, max };
  }, [days, wl.dailyLoad, lessons]);

  // Class & Subject cards: prefer live published timetable workload, fall back to teacher_assignments.
  const classCards = useMemo(() => {
    if (Array.isArray(wl.classes) && wl.classes.length > 0) {
      return wl.classes;
    }
    const grouped = new Map();
    for (const a of data?.myClasses || []) {
      const ck = a.class_id || a.classes?.name;
      if (!ck) continue;
      if (!grouped.has(ck)) {
        grouped.set(ck, {
          id: a.class_id || ck,
          className: a.classes?.name || 'Class',
          sectionName: null,
          label: a.classes?.name || 'Class',
          lessons: 0,
          subjects: [],
        });
      }
      const g = grouped.get(ck);
      const sn = a.subjects?.name;
      if (sn && !g.subjects.includes(sn)) g.subjects.push(sn);
    }
    return [...grouped.values()];
  }, [wl.classes, data?.myClasses]);

  // Next upcoming lessons across the school week ordered chronologically from right now.
  const upcomingLessons = useMemo(() => {
    if (!lessons.length) return [];
    const todayIdx = days.indexOf(today);
    const baseIdx = todayIdx >= 0 ? todayIdx : 0;

    const candidates = lessons.map((l) => {
      const lDay = normDay(l.day_of_week);
      const dayIdx = days.indexOf(lDay);
      const st = fmtTimeHHMM(l.start_time) || '00:00';
      const stMin = minsOf(st) ?? 0;

      let dayDelta = dayIdx >= 0 ? dayIdx - baseIdx : 7;
      if (dayDelta < 0 || (dayDelta === 0 && stMin <= nowMin)) {
        dayDelta += 7; // next week's cycle
      }
      const targetDate = new Date(`${todayISO}T00:00:00`);
      targetDate.setDate(targetDate.getDate() + dayDelta);
      const dateShort = targetDate.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      return {
        ...l,
        _sort: (dayDelta * 2000) + stMin,
        dateShort: dateShort || `${dayShort(lDay)}`,
        periodLabel: l.period_number != null ? `P${l.period_number}` : '',
        span: `${fmtTimeHHMM(l.start_time)}${l.end_time ? `–${fmtTimeHHMM(l.end_time)}` : ''}`,
      };
    });
    return candidates.sort((a, b) => a._sort - b._sort).slice(0, 4);
  }, [lessons, days, today, todayISO, nowMin]);

  const academicYearName = schedule?.academic_year?.name
    || schedule?.currentAcademicYear?.name
    || data?.academicYear?.name
    || null;

  const sessions = data?.attendanceSessionsToday || [];
  const assignments = data?.myAssignments || [];

  const loading = (dash.loading && !data) || (Boolean(teacherId) && scheduleReq.loading && !schedule);
  const error = dash.error || scheduleReq.error;

  if (loading) return <Spinner label={t('common.loading', { defaultValue: 'Loading…' })} />;
  if (error && !data && !schedule) return <ErrorState error={error} onRetry={() => { dash.reload(); scheduleReq.reload(); }} />;

  const shownClasses = showAllClasses ? classCards : classCards.slice(0, 3);
  const isPublished = lessons.length > 0;

  return (
    <div className="teacher-dashboard">
      {/* ============ 1. Welcome Banner Header ============ */}
      <div
        className="td-welcome-bar"
        style={branding.isSchool ? {
          borderLeft: `4px solid ${branding.primaryColor}`,
          background: `linear-gradient(120deg, ${branding.primaryColor}10 0%, ${branding.secondaryColor}08 55%, #ffffff 100%)`,
        } : undefined}
      >
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
          <div className="d-flex align-items-center gap-3 min-width-0">
            <div className="td-avatar-lg">
              {avatarUrl ? <img src={avatarUrl} alt={teacherName} /> : initialsOf(teacherName)}
            </div>
            <div className="min-width-0">
              {branding.isSchool && (
                <div className="d-flex align-items-center gap-2 mb-1">
                  <BrandLogo school={branding.school} logoUrl={branding.logoUrl} tile style={{ width: 22, height: 22, borderRadius: 6 }} />
                  <span className="small fw-semibold text-truncate" style={{ color: branding.primaryColor }}>
                    {branding.name}
                  </span>
                  {branding.slogan ? (
                    <span className="small text-muted text-truncate d-none d-md-inline">· {branding.slogan}</span>
                  ) : null}
                </div>
              )}
              <h1 className="h3 fw-bold mb-0 text-truncate" style={{ color: '#0b2554' }}>
                Welcome back, {teacherName}
              </h1>
              <div className="small mt-1" style={{ color: '#475569' }}>
                Here is your teaching overview for today.
              </div>
            </div>
          </div>

          <div className="td-date-pill no-print">
            <span className="d-inline-flex align-items-center gap-2">
              <Calendar size={16} style={{ color: branding.primaryColor }} />
              <span className="fw-medium">{dateLabel}</span>
            </span>
            <span style={{ color: '#cbd5e1' }}>|</span>
            <span>
              <span className="text-muted">Academic Year:</span>{' '}
              <strong style={{ color: '#0b2554' }}>{academicYearName || 'Current Year'}</strong>
            </span>
          </div>
        </div>
      </div>

      {/* ============ 2. 5 Summary KPI Cards ============ */}
      <div className="td-kpi-grid">
        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #eef5ff, #e4efff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(37, 99, 235, 0.14)', color: '#1d4ed8' }}>
            <CalendarCheck size={22} />
          </div>
          <div>
            <div className="td-kpi-lbl">Today&apos;s Lessons</div>
            <div className="td-kpi-val">{stats.todayCount}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #ecfdf5, #dff9ec)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(22, 163, 74, 0.14)', color: '#15803d' }}>
            <BookOpen size={22} />
          </div>
          <div>
            <div className="td-kpi-lbl">Weekly Lessons</div>
            <div className="td-kpi-val">{stats.weekly}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #f5efff, #ece4ff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(109, 40, 217, 0.13)', color: '#6d28d9' }}>
            <Users size={22} />
          </div>
          <div>
            <div className="td-kpi-lbl">Classes Teaching</div>
            <div className="td-kpi-val">{stats.classes}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #fff7ed, #ffedd5)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(217, 119, 6, 0.14)', color: '#d97706' }}>
            <Timer size={22} />
          </div>
          <div>
            <div className="td-kpi-lbl">Teaching Hours</div>
            <div className="td-kpi-val">{stats.hours}h</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #ecfeff, #ddf8f9)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(13, 148, 136, 0.14)', color: '#0f766e' }}>
            <ShieldCheck size={22} />
          </div>
          <div>
            <div className="td-kpi-lbl">Teaching Days</div>
            <div className="td-kpi-val">{stats.teachingDays}</div>
          </div>
        </div>
      </div>

      {/* ============ 3. Today's Schedule (Left) + My Weekly Timetable (Right) ============ */}
      <div className="td-mid-grid">
        {/* Today's Teaching Schedule */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <CalendarClock size={17} /> Today&apos;s Teaching Schedule
            </h2>
            <Link to="/m/timetable-entries" className="td-head-pill no-print">
              View Full Schedule <ArrowRight size={13} />
            </Link>
          </div>
          <div className="p-3 flex-grow-1 d-flex flex-column gap-2">
            {todaysLessons.length === 0 ? (
              <div className="my-auto py-3">
                <EmptyState
                  title="You have no lessons scheduled for today."
                  hint={`No published lessons assigned on ${today}.`}
                  icon={CalendarClock}
                />
              </div>
            ) : (
              todaysLessons.map((p) => {
                const start = fmtTimeHHMM(p.start_time ?? p.timetable_periods?.start_time);
                const end = fmtTimeHHMM(p.end_time ?? p.timetable_periods?.end_time);
                const live = lessonLiveStatus(today, { start_time: start, end_time: end }, today, nowMin);
                const periodNo = p.period_number ?? p.timetable_periods?.sort_order ?? '—';
                const room = p.classrooms?.name || p.classroom_name || null;
                return (
                  <div key={p.id} className="td-sched-row">
                    <div className="td-sched-time">
                      <div className="td-sched-p">P{periodNo}</div>
                      <div className="td-sched-hh">
                        <div>{start || '—'}</div>
                        {end && <div>– {end}</div>}
                      </div>
                    </div>

                    <div className="flex-grow-1 min-width-0">
                      <div className="d-flex align-items-center justify-content-between gap-2">
                        <div className="fw-bold text-truncate" style={{ color: '#0f172a', fontSize: '.94rem' }}>
                          {p.subjects?.name || p.subject_name || 'Subject'}
                        </div>
                        {live === 'now' ? (
                          <Badge tone="ok">Now</Badge>
                        ) : live === 'done' ? (
                          <span className="badge bg-light text-muted border">Completed</span>
                        ) : (
                          <span className="td-badge-today">Today</span>
                        )}
                      </div>
                      <div className="small text-muted text-truncate mt-1">
                        {classSectionText(p)}
                      </div>
                      <div className="d-flex align-items-center gap-1 small text-muted mt-1">
                        <Monitor size={12} />
                        <span>{room ? `Room ${room}` : 'Room unassigned'}</span>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* My Weekly Timetable */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <CalendarRange size={17} /> My Weekly Timetable
            </h2>
            <div className="d-flex align-items-center gap-2 flex-wrap no-print">
              <div className="td-seg-wrap" role="group" aria-label="View mode">
                <button
                  type="button"
                  className={`td-seg-btn ${weeklyView === 'weekly' ? 'active' : ''}`}
                  onClick={() => setWeeklyView('weekly')}
                >
                  Weekly
                </button>
                <button
                  type="button"
                  className={`td-seg-btn ${weeklyView === 'daily' ? 'active' : ''}`}
                  onClick={() => setWeeklyView('daily')}
                >
                  Daily
                </button>
              </div>
              <div className="td-seg-wrap align-items-center">
                <button
                  type="button"
                  className="td-seg-btn px-1"
                  aria-label="Previous week"
                  onClick={() => setWeekOffset((w) => w - 1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="td-seg-btn"
                  title={weekWindow.label}
                  onClick={() => setWeekOffset(0)}
                >
                  {weekPillText}
                </button>
                <button
                  type="button"
                  className="td-seg-btn px-1"
                  aria-label="Next week"
                  onClick={() => setWeekOffset((w) => w + 1)}
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </div>
          <div className="p-3 flex-grow-1">
            {weekOffset !== 0 && (
              <div className="d-flex align-items-center justify-content-between small text-muted mb-2 px-1">
                <span>Showing week of <strong>{weekWindow.label}</strong></span>
                <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" onClick={() => setWeekOffset(0)}>
                  Reset to This Week
                </button>
              </div>
            )}
            <TeacherWeeklyGrid
              lessons={lessons}
              breaks={breaks}
              workingDays={days}
              periodsData={schedule}
              viewMode={weeklyView}
              selectedDay={selectedDay || today}
              onSelectDay={setSelectedDay}
              compactGrid
              emptyMessage={t('timetable.noLessonsAssigned', { defaultValue: 'You have no lessons assigned.' })}
            />
          </div>
        </div>
      </div>

      {/* ============ 4. Bottom 3-Column Row: Workload | My Classes & Subjects | Upcoming & Status ============ */}
      <div className="td-bottom-grid">
        {/* Card 1: My Teaching Workload + Daily Load */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <BarChart3 size={17} /> My Teaching Workload
            </h2>
          </div>
          <div className="p-3 flex-grow-1 d-flex flex-column justify-content-between gap-3">
            <div>
              <div className="td-wl-grid-3">
                <div className="td-wl-tile" style={{ background: '#eff6ff' }}>
                  <BookOpen size={16} className="text-primary mb-1" />
                  <div className="td-wl-val">{stats.weekly}</div>
                  <div className="td-wl-lbl">Total Lessons</div>
                </div>
                <div className="td-wl-tile" style={{ background: '#ecfdf5' }}>
                  <Clock size={16} className="text-success mb-1" />
                  <div className="td-wl-val">{stats.hours}h</div>
                  <div className="td-wl-lbl">Teaching Hours</div>
                </div>
                <div className="td-wl-tile" style={{ background: '#f5f3ff' }}>
                  <Users size={16} style={{ color: '#6d28d9' }} className="mb-1" />
                  <div className="td-wl-val">{stats.classes}</div>
                  <div className="td-wl-lbl">Classes Taught</div>
                </div>
              </div>

              <div className="td-wl-grid-2">
                <div className="td-wl-tile" style={{ background: '#f0f7ff' }}>
                  <CalendarDays size={16} className="text-primary mb-1" />
                  <div className="td-wl-val">{stats.teachingDays}</div>
                  <div className="td-wl-lbl">Teaching Days</div>
                </div>
                <div className="td-wl-tile" style={{ background: '#fff7ed' }}>
                  <Star size={16} style={{ color: '#d97706' }} className="mb-1" />
                  <div className="td-wl-val">{stats.avgPerDay}</div>
                  <div className="td-wl-lbl">Avg/Day</div>
                </div>
              </div>
            </div>

            <div>
              <div className="d-flex align-items-center justify-content-between small fw-bold mb-1" style={{ color: '#0b2554' }}>
                <span>Daily Load</span>
                <span className="text-muted fw-normal" style={{ fontSize: '.72rem' }}>{stats.weekly} weekly</span>
              </div>
              <div className="td-bars" role="img" aria-label="Lessons per school day chart">
                {dailyCounts.items.map((item) => {
                  const pct = item.count > 0 ? Math.max(16, Math.round((item.count / dailyCounts.max) * 100)) : 4;
                  return (
                    <div key={item.day} className="td-bar-col">
                      <span className="fw-semibold" style={{ fontSize: '.72rem', color: '#1e293b' }}>{item.count}</span>
                      <div className="td-bar-track" title={`${item.day}: ${item.count} lesson${item.count === 1 ? '' : 's'}`}>
                        <div
                          className="td-bar-fill"
                          style={{
                            height: `${pct}%`,
                            opacity: item.count > 0 ? 1 : 0.2,
                          }}
                        />
                      </div>
                      <span style={{ fontSize: '.72rem', color: '#475569', fontWeight: item.day === today ? 700 : 500 }}>
                        {item.short}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: My Classes & Subjects */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <Users size={17} /> My Classes &amp; Subjects
            </h2>
          </div>
          <div className="p-3 flex-grow-1 d-flex flex-column justify-content-between gap-2">
            {classCards.length === 0 ? (
              <div className="my-auto py-3">
                <EmptyState
                  title="No classes assigned yet"
                  hint="Classes and subjects from published timetables will appear here."
                  icon={Users}
                />
              </div>
            ) : (
              <div className="d-flex flex-column gap-2">
                {shownClasses.map((cls, idx) => (
                  <Link
                    key={`${cls.id}-${cls.section_id || idx}`}
                    to="/m/timetable-entries"
                    className="td-class-item"
                    style={{ '--td-stripe': STRIPE_COLORS[idx % STRIPE_COLORS.length] }}
                  >
                    <div className="min-width-0">
                      <div className="fw-bold text-truncate" style={{ fontSize: '.88rem', color: '#0f172a' }}>
                        {cls.className}{cls.sectionName ? ` • Section ${cls.sectionName}` : ''}
                      </div>
                      <div className="small text-truncate mt-1" style={{ color: '#2563eb' }}>
                        {cls.subjects?.length ? cls.subjects.join(', ') : 'Assigned subject'}
                      </div>
                      <div className="text-muted mt-1" style={{ fontSize: '.74rem' }}>
                        {cls.lessons} Lesson{cls.lessons === 1 ? '' : 's'} / Week
                      </div>
                    </div>
                    <ChevronRight size={16} className="text-muted flex-shrink-0" />
                  </Link>
                ))}
              </div>
            )}

            {classCards.length > 3 ? (
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary w-100 mt-1 d-inline-flex align-items-center justify-content-center gap-1"
                onClick={() => setShowAllClasses((s) => !s)}
              >
                {showAllClasses ? 'Show Fewer Classes' : `View All Classes (${classCards.length})`} <ArrowRight size={13} />
              </button>
            ) : (
              <Link
                to="/m/timetable-entries"
                className="btn btn-sm btn-outline-secondary w-100 mt-1 d-inline-flex align-items-center justify-content-center gap-1"
              >
                View All Classes <ArrowRight size={13} />
              </Link>
            )}
          </div>
        </div>

        {/* Card 3: Upcoming Lessons + Published Status Banner */}
        <div className="d-flex flex-column gap-3">
          <div className="td-card flex-grow-1">
            <div className="td-navy-head">
              <h2 className="td-navy-title">
                <Clock size={17} /> Upcoming Lessons
              </h2>
              <Link to="/m/timetable-entries" className="td-head-pill no-print">
                View All <ArrowRight size={13} />
              </Link>
            </div>
            <div className="p-3 flex-grow-1 d-flex flex-column justify-content-center">
              {upcomingLessons.length === 0 ? (
                <EmptyState
                  title="No upcoming lessons yet"
                  hint="Upcoming scheduled lessons will show here once published."
                  icon={Clock}
                />
              ) : (
                upcomingLessons.map((item, idx) => (
                  <div key={item.id} className="td-upcoming-item">
                    <div className="d-flex align-items-start gap-2 min-width-0">
                      <span
                        className="rounded-circle flex-shrink-0 mt-1"
                        style={{
                          width: 9, height: 9,
                          background: idx % 2 === 0 ? '#7c3aed' : '#2563eb',
                        }}
                      />
                      <div className="min-width-0">
                        <div className="small text-truncate" style={{ color: '#334155', fontSize: '.78rem' }}>
                          <strong>{item.dateShort}</strong>
                          {item.periodLabel ? ` • ${item.periodLabel}` : ''}
                          {item.span ? ` (${item.span})` : ''}
                        </div>
                        <div className="fw-semibold text-truncate" style={{ fontSize: '.84rem', color: '#0f172a' }}>
                          {item.subjects?.name || 'Subject'} – {item.classes?.name || 'Class'}
                          {item.sections?.name ? ` (${item.sections.name})` : ''}
                        </div>
                      </div>
                    </div>
                    <span className="small text-muted flex-shrink-0" style={{ fontSize: '.74rem' }}>
                      {item.classrooms?.name ? `Room ${item.classrooms.name}` : 'Room —'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Timetable status CTA card */}
          <div
            className="td-status-published-box"
            style={isPublished ? undefined : { background: '#f8fafc', borderColor: '#cbd5e1' }}
          >
            <div className="d-flex align-items-center gap-2 min-width-0">
              <div
                className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
                style={{
                  width: 34, height: 34,
                  background: isPublished ? '#16a34a' : '#64748b',
                  color: '#fff',
                }}
              >
                {isPublished ? <CheckCircle2 size={18} /> : <CalendarRange size={18} />}
              </div>
              <div className="min-width-0">
                <div className="fw-bold" style={{ fontSize: '.88rem', color: '#0f172a' }}>
                  {isPublished ? 'Your timetable is published' : 'No timetable published yet'}
                </div>
                <div className="text-muted" style={{ fontSize: '.76rem' }}>
                  {isPublished
                    ? 'You can view your complete schedule.'
                    : 'Assigned lessons appear here once published.'}
                </div>
              </div>
            </div>
            <Link
              to="/m/timetable-entries"
              className={`btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 ${isPublished ? 'btn-success' : 'btn-primary'}`}
            >
              View Timetable <ArrowRight size={13} />
            </Link>
          </div>
        </div>
      </div>

      {/* ============ 4b. Examination marks workflow ============ */}
      <div className="card-soft p-3 mt-1">
        <div className="d-flex flex-wrap justify-content-between align-items-start gap-2 mb-2">
          <div>
            <div className="fw-semibold d-flex align-items-center gap-1">
              <PenSquare size={16} /> Examination marks
            </div>
            <div className="small text-muted">Enter marks for your assigned classes and submit them for administrator review.</div>
          </div>
          <div className="d-flex align-items-center gap-2">
            {marksReq.loading && <Spinner label="Loading…" />}
            <Link to="/m/marks" className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1">
              Open Marks Entry <ArrowRight size={13} />
            </Link>
          </div>
        </div>

        {marksReq.error && <ErrorState error={marksReq.error} onRetry={() => marksReq.refetch()} />}

        {!marksReq.error && (
          <>
            <div className="row g-2 mb-2">
              <div className="col-6 col-lg-3">
                <div className="marks-info-tile">
                  <span>Assigned sheets</span>
                  <strong>{marksSummary.total_expected ?? 0}</strong>
                </div>
              </div>
              <div className="col-6 col-lg-3">
                <div className="marks-info-tile">
                  <span>Drafts</span>
                  <strong>{marksSummary.draft ?? 0}</strong>
                </div>
              </div>
              <div className="col-6 col-lg-3">
                <div className="marks-info-tile">
                  <span>Awaiting review</span>
                  <strong>{marksSummary.submitted ?? 0}</strong>
                </div>
              </div>
              <div className="col-6 col-lg-3">
                <div className="marks-info-tile">
                  <span>Corrections</span>
                  <strong className={marksSummary.correction_requested ? 'text-danger' : ''}>{marksSummary.correction_requested ?? 0}</strong>
                </div>
              </div>
            </div>

            {!marksReq.loading && marksSheets.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="No marks sheets assigned yet"
                hint="Your examination officer will assign you to a class, section and subject."
              />
            ) : (
              <div className="table-responsive">
                <table className="table table-sm align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Examination</th>
                      <th>Class / Section</th>
                      <th>Subject</th>
                      <th>Completion</th>
                      <th>Status</th>
                      <th className="text-end">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {marksSheets.slice(0, 5).map((sheet) => {
                      const examOpen = !['published', 'archived'].includes(sheet.examination_status);
                      const label = examOpen && sheet.status === 'archived_draft'
                        ? 'Restore'
                        : examOpen && sheet.status === 'correction_requested'
                          ? 'Open and Correct'
                          : examOpen && sheet.status === 'reopened'
                            ? 'Edit and Resubmit'
                            : examOpen && ['draft', 'not_started'].includes(sheet.status)
                              ? 'Continue Entry'
                              : 'View Only';
                      return (
                        <tr key={sheet.id}>
                          <td className="small fw-semibold">{sheet.examination_name}</td>
                          <td className="small">{sheet.class_name || 'Class'}{sheet.section_name ? ` · ${sheet.section_name}` : ''}</td>
                          <td className="small">{sheet.subject_name || 'Subject'}</td>
                          <td>
                            <div className="d-flex align-items-center gap-2">
                              <CompletionBar value={sheet.completion_percent} />
                              <span className="small text-muted tabular-nums">{sheet.completion_percent || 0}%</span>
                            </div>
                          </td>
                          <td><SheetStatus status={sheet.status} /></td>
                          <td className="text-end">
                            <Link className="btn btn-sm btn-outline-primary" to={`/m/marks?sheet=${sheet.id}`}>{label}</Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {marksSheets.length > 5 && (
              <div className="text-end mt-2">
                <Link to="/m/marks" className="small">View all {marksSheets.length} sheets</Link>
              </div>
            )}
          </>
        )}
      </div>

      {/* ============ 5. Preserved Teacher Features (Attendance, Assignments & Quick Links) ============ */}
      <div className="row g-3 mt-1">
        <div className="col-12 col-lg-6">
          <div className="card-soft p-3 h-100">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <div className="fw-semibold d-flex align-items-center gap-1">
                <CheckCircle2 size={15} /> Today&apos;s attendance sessions
              </div>
              <Link to="/m/attendance" className="btn btn-sm btn-primary">Take attendance</Link>
            </div>
            {sessions.length === 0 && <EmptyState title="No attendance sessions today" />}
            {sessions.map((s) => (
              <div key={s.id} className="d-flex justify-content-between align-items-center border-bottom py-2 small">
                <span className="fw-semibold">{s.classes?.name || '—'}</span>
                <span className="d-flex align-items-center gap-2">
                  <StatusBadge value={s.status} />
                  <Link to="/m/attendance" className="text-decoration-none small">Take attendance</Link>
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="col-12 col-lg-6">
          <div className="card-soft p-3 h-100">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <div className="fw-semibold d-flex align-items-center gap-1">
                <ClipboardList size={15} /> My open assignments
              </div>
              <Link to="/m/assignments" className="small">View all</Link>
            </div>
            {assignments.length === 0 && <EmptyState title="No open assignments" />}
            {assignments.map((a) => (
              <div key={a.id} className="d-flex justify-content-between align-items-center border-bottom py-2 small">
                <span className="text-truncate me-2">
                  <span className="fw-semibold">{a.title}</span> <span className="text-muted">· {a.classes?.name || '—'}</span>
                </span>
                <DueBadge due={a.due_date} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="d-flex flex-wrap gap-2 no-print">
        <Link to="/m/students" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1">
          <Users size={14} /> My Students
        </Link>
        <Link to="/m/marks" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1">
          <PenSquare size={14} /> {t('modules.marks', { defaultValue: 'Marks' })}
        </Link>
        <Link to="/m/learning-materials" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1">
          <BookOpen size={14} /> {t('modules.learning-materials', { defaultValue: 'Learning materials' })}
        </Link>
        <Link to="/m/attendance" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1">
          <Users size={14} /> Attendance
        </Link>
        <Link to="/m/timetable-entries" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1">
          <CalendarClock size={14} /> My Teaching Timetable
        </Link>
      </div>
    </div>
  );
}

function DueBadge({ due }) {
  if (!due) return <span className="text-muted">—</span>;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const overdue = new Date(due) < today;
  return (
    <Badge tone={overdue ? 'danger' : 'info'}>
      {overdue ? 'Overdue' : 'Due'} {dateOnly(due)}
    </Badge>
  );
}
