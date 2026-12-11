import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen, Calendar, Clock, Coffee, Download, GraduationCap,
  MapPin, Printer, Sparkles, User, Users,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { downloadFile } from '../../api/client.js';
import { EmptyState, ErrorState, PageHeader, Spinner } from '../../components/ui/Basics.jsx';
import { SchoolIdentityRibbon } from '../../components/brand/SchoolIdentityBanner.jsx';
import { fmtTimeHHMM, subjectColorClass } from '../../components/timetable/TimetableWorkspaceModals.jsx';
import { StudentBreadcrumb, StudentHeroBanner, StudentKpiStrip, hexToRgba, useStudentBrand } from '../../components/student/StudentPortalPrimitives.jsx';

const ALL_DAYS = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
const SHORT_TO_FULL = { Sat: 'Saturday', Sun: 'Sunday', Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday' };

function normDay(d) {
  return SHORT_TO_FULL[d] || d;
}

function schoolClockInfo(tz = 'Africa/Mogadishu') {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const map = {};
    for (const p of parts) map[p.type] = p.value;
    const h = Number(map.hour) % 24;
    const m = Number(map.minute) || 0;
    return { weekday: map.weekday || 'Saturday', minutes: (h * 60) + m };
  } catch {
    const d = new Date();
    return { weekday: ALL_DAYS[d.getDay() === 6 ? 0 : d.getDay() + 1] || 'Saturday', minutes: d.getHours() * 60 + d.getMinutes() };
  }
}

function toMins(hhmm) {
  const s = fmtTimeHHMM(hhmm);
  if (!s || !s.includes(':')) return -1;
  const [h, m] = s.split(':').map(Number);
  return (h * 60) + (m || 0);
}

function buildColumns(lessons = [], breaks = [], entries = [], periods = [], periodSlots = []) {
  // Prefer modern lessons + configured periodSlots + breaks when present; fall back seamlessly to legacy entries + periods
  if (lessons.length > 0 || breaks.length > 0 || periodSlots.length > 0) {
    const pMap = new Map();
    for (const s of periodSlots || []) {
      const pNum = Number(s.period_number) || 1;
      const st = fmtTimeHHMM(s.start_time);
      const et = fmtTimeHHMM(s.end_time);
      pMap.set(pNum, {
        kind: 'period',
        key: `p-${pNum}`,
        periodNumber: pNum,
        label: s.name || `Period ${pNum}`,
        defaultSpan: st && et ? `${st}–${et}` : '',
        times: new Set(st && et ? [`${st}–${et}`] : []),
        earliest: st || '08:00',
      });
    }
    for (const l of lessons) {
      const pNum = Number(l.period_number) || 1;
      if (!pMap.has(pNum)) {
        pMap.set(pNum, {
          kind: 'period',
          key: `p-${pNum}`,
          periodNumber: pNum,
          label: `Period ${pNum}`,
          times: new Set(),
          earliest: fmtTimeHHMM(l.start_time) || '08:00',
        });
      }
      const st = fmtTimeHHMM(l.start_time);
      const et = fmtTimeHHMM(l.end_time);
      if (st && et) {
        pMap.get(pNum).times.add(`${st}–${et}`);
        if (st < pMap.get(pNum).earliest) pMap.get(pNum).earliest = st;
      }
    }
    const periodCols = [...pMap.values()].map((p) => {
      const ts = [...p.times];
      return {
        ...p,
        sublabel: p.defaultSpan || (ts.length === 1 ? ts[0] : (ts.length > 1 ? 'Custom times' : '')),
        sortKey: `${p.earliest}-0-${String(p.periodNumber).padStart(3, '0')}`,
      };
    });

    const bMap = new Map();
    for (const b of breaks) {
      const st = fmtTimeHHMM(b.start_time);
      const et = fmtTimeHHMM(b.end_time);
      const key = `${b.break_name}__${st}__${et}`;
      if (!bMap.has(key)) {
        bMap.set(key, {
          kind: 'break',
          key: `b-${key}`,
          label: b.break_name || 'Break',
          sublabel: `${st}–${et}`,
          sortKey: `${st}-1-${b.break_name}`,
          items: [],
        });
      }
      bMap.get(key).items.push(b);
    }
    return [...periodCols, ...bMap.values()].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  }

  return (periods || []).map((p, idx) => ({
    kind: 'legacy-period',
    key: `lp-${p.id}`,
    periodId: p.id,
    label: p.name || `Period ${idx + 1}`,
    sublabel: `${fmtTimeHHMM(p.start_time)}–${fmtTimeHHMM(p.end_time)}`,
  }));
}

export default function MyTimetablePage() {
  const { profile } = useAuth();
  const { brandColor } = useStudentBrand();
  const [selectedChildId, setSelectedChildId] = useState('');
  const [viewMode, setViewMode] = useState('weekly');
  const [selectedDay, setSelectedDay] = useState('');

  const ttReq = useApi('/school/me/timetable', selectedChildId ? { student_id: selectedChildId } : undefined);
  const data = ttReq.data;
  const isTeacher = data?.mode === 'teacher';
  const isStudentMode = !isTeacher && (data?.mode === 'student' || profile?.primaryRole === 'student');

  const workingDays = useMemo(
    () => (data?.workingDays?.length ? data.workingDays.map(normDay) : ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday']),
    [data?.workingDays],
  );

  const clock = useMemo(() => schoolClockInfo(data?.timezone), [data?.timezone]);

  useEffect(() => {
    if (!selectedDay || !workingDays.includes(selectedDay)) {
      setSelectedDay(workingDays.includes(clock.weekday) ? clock.weekday : workingDays[0]);
    }
  }, [workingDays, selectedDay, clock.weekday]);

  const lessons = useMemo(() => data?.lessons || [], [data?.lessons]);
  const breaks = useMemo(() => data?.breaks || [], [data?.breaks]);
  const entries = useMemo(() => data?.entries || [], [data?.entries]);
  const periods = useMemo(() => data?.periods || [], [data?.periods]);

  const effectiveLessons = useMemo(() => {
    if (lessons.length > 0) return lessons;
    return entries.map((e, idx) => ({
      ...e,
      day_of_week: normDay(e.day_of_week),
      period_number: Number(e.timetable_periods?.sort_order) || idx + 1,
      start_time: e.timetable_periods?.start_time || e.start_time,
      end_time: e.timetable_periods?.end_time || e.end_time,
    }));
  }, [lessons, entries]);

  const subjectPaletteList = useMemo(() => {
    const map = new Map();
    for (const l of effectiveLessons) {
      if (l.subject_id && l.subjects?.name) map.set(l.subject_id, { id: l.subject_id, name: l.subjects.name });
    }
    return [...map.values()];
  }, [effectiveLessons]);

  // Live current and next class for today
  const liveStatus = useMemo(() => {
    const todayLessons = effectiveLessons
      .filter((l) => normDay(l.day_of_week) === clock.weekday)
      .map((l) => ({ ...l, _s: toMins(l.start_time), _e: toMins(l.end_time) }))
      .filter((l) => l._s >= 0 && l._e > l._s)
      .sort((a, b) => a._s - b._s);
    const current = todayLessons.find((l) => clock.minutes >= l._s && clock.minutes < l._e) || null;
    const next = todayLessons.find((l) => l._s > clock.minutes) || null;
    return { current, next };
  }, [effectiveLessons, clock]);

  const periodSlots = useMemo(() => data?.periodSlots || [], [data?.periodSlots]);
  const columns = useMemo(() => buildColumns(lessons, breaks, entries, periods, periodSlots), [lessons, breaks, entries, periods, periodSlots]);

  const dailyTimeline = useMemo(() => {
    const dayLessons = effectiveLessons
      .filter((l) => normDay(l.day_of_week) === selectedDay)
      .map((l) => ({ kind: 'lesson', start: fmtTimeHHMM(l.start_time), end: fmtTimeHHMM(l.end_time), item: l }));
    const dayBreaks = breaks
      .filter((b) => (b.applicable_days?.length ? b.applicable_days.map(normDay) : workingDays).includes(selectedDay))
      .map((b) => ({ kind: 'break', start: fmtTimeHHMM(b.start_time), end: fmtTimeHHMM(b.end_time), item: b }));
    return [...dayLessons, ...dayBreaks].sort((a, b) => a.start.localeCompare(b.start));
  }, [effectiveLessons, breaks, workingDays, selectedDay]);

  const studentStats = useMemo(() => {
    if (!isStudentMode) return null;
    const todayLessonsCount = effectiveLessons.filter((l) => normDay(l.day_of_week) === clock.weekday).length;
    const uniqueSubjects = new Set(effectiveLessons.map((l) => l.subjects?.name || l.subject_id).filter(Boolean));
    return [
      {
        label: 'Weekly Periods',
        value: effectiveLessons.length,
        sub: `${workingDays.length} days`,
        icon: BookOpen,
        color: '#2563eb',
        tint: '#eff6ff',
        iconBg: '#dbeafe',
        spark: 'M0,26 C26,22 52,18 78,20 C104,22 124,10 140,12',
      },
      {
        label: "Today's Classes",
        value: todayLessonsCount,
        sub: clock.weekday,
        icon: Clock,
        color: '#16a34a',
        tint: '#ecfdf5',
        iconBg: '#dcfce7',
        spark: 'M0,28 C28,22 54,19 80,14 C106,10 124,8 140,6',
      },
      {
        label: 'Subjects',
        value: uniqueSubjects.size,
        sub: 'Enrolled',
        icon: GraduationCap,
        color: brandColor,
        tint: hexToRgba(brandColor, 0.08),
        iconBg: hexToRgba(brandColor, 0.16),
        spark: 'M0,29 C30,25 58,18 84,13 C110,8 126,6 140,5',
      },
      {
        label: 'School Days',
        value: workingDays.length,
        sub: data?.timezone || 'Schedule',
        icon: Calendar,
        color: '#d97706',
        tint: '#fff7ed',
        iconBg: '#ffedd5',
        spark: 'M0,24 C28,22 54,24 80,16 C106,10 124,13 140,9',
      },
    ];
  }, [isStudentMode, effectiveLessons, workingDays, clock.weekday, brandColor, data?.timezone]);

  async function handleExportPdf() {
    try {
      if (data?.mode === 'teacher') {
        await downloadFile(`/school/timetables/export?format=pdf&scope=teacher&teacher_id=${profile?.userId || ''}`, 'my-teaching-timetable.pdf');
      } else if (data?.timetable?.id) {
        await downloadFile(`/school/timetables/export?format=pdf&scope=weekly&timetable_id=${data.timetable.id}`, 'class-timetable.pdf');
      } else {
        window.print();
      }
    } catch (err) {
      toast.error(err.message || 'Export failed.');
    }
  }

  if (ttReq.loading) return <Spinner label="Loading Timetable…" />;
  if (ttReq.error) return <ErrorState error={ttReq.error} onRetry={ttReq.reload} />;

  const wl = data?.workload || { totalLessons: 0, totalHours: 0, classesCount: 0, daysCount: 0, subjects: [], classes: [] };
  const ttMeta = data?.timetable;
  const student = data?.student;
  const children = data?.children || [];

  return (
    <div className="ttm-page">
      {isStudentMode ? (
        <>
          <StudentBreadcrumb current="Timetable" />
          <StudentHeroBanner
            icon={Calendar}
            title="My Class Timetable"
            subtitle={student ? `Published weekly and daily schedule for ${student.classes?.name || 'your class'}${student.sections?.name ? ` (${student.sections.name})` : ''}` : 'Published weekly class schedule'}
            badge={ttMeta?.academic_years?.name || 'Published'}
            chips={[
              student?.full_name ? { label: student.full_name, icon: User } : null,
              student?.classes?.name ? { label: student.classes.name, icon: GraduationCap } : null,
              clock?.weekday ? { label: `Today: ${clock.weekday}`, icon: Clock } : null,
            ].filter(Boolean)}
            brandColor={brandColor}
            actions={(
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <div className="ttm-segmented bg-white border">
                  <button type="button" className={`ttm-seg-btn ${viewMode === 'weekly' ? 'active' : ''}`} style={viewMode === 'weekly' ? { background: brandColor, color: '#fff' } : undefined} onClick={() => setViewMode('weekly')}>Weekly View</button>
                  <button type="button" className={`ttm-seg-btn ${viewMode === 'daily' ? 'active' : ''}`} style={viewMode === 'daily' ? { background: brandColor, color: '#fff' } : undefined} onClick={() => setViewMode('daily')}>Daily View</button>
                </div>
                {ttMeta?.id && (
                  <button type="button" className="btn btn-sm btn-light border rounded-3 fw-semibold d-inline-flex align-items-center gap-1" onClick={handleExportPdf}>
                    <Download size={14} style={{ color: brandColor }} /> Export PDF
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-light border rounded-3 fw-semibold d-inline-flex align-items-center gap-1 no-print" onClick={() => window.print()}>
                  <Printer size={14} /> Print
                </button>
              </div>
            )}
          />
          {studentStats && <StudentKpiStrip items={studentStats} idPrefix="stt" />}
        </>
      ) : (
        <>
          <SchoolIdentityRibbon sectionLabel={isTeacher ? 'My Teaching Timetable' : 'Class Timetable'} className="mb-3" />
          <PageHeader
            title={isTeacher ? 'My Teaching Timetable' : 'Class Timetable'}
            subtitle={
              isTeacher
                ? 'Weekly teaching schedule and workload summary across your published classes'
                : student
                  ? `${student.full_name || `${student.first_name || ''} ${student.last_name || ''}`.trim()} · ${student.classes?.name || 'Class'}${student.sections?.name ? ` (${student.sections.name})` : ''}`
                  : 'Published weekly class schedule'
            }
            actions={(
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <div className="ttm-segmented">
                  <button type="button" className={`ttm-seg-btn ${viewMode === 'weekly' ? 'active' : ''}`} onClick={() => setViewMode('weekly')}>Weekly View</button>
                  <button type="button" className={`ttm-seg-btn ${viewMode === 'daily' ? 'active' : ''}`} onClick={() => setViewMode('daily')}>Daily View</button>
                </div>
                {(isTeacher || ttMeta?.id) && (
                  <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1" onClick={handleExportPdf}>
                    <Download size={14} /> Export PDF
                  </button>
                )}
                <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 no-print" onClick={() => window.print()}>
                  <Printer size={14} /> Print
                </button>
              </div>
            )}
          />
        </>
      )}

      {/* Parent Multi-Child Switcher */}
      {data?.mode === 'parent' && children.length > 1 && (
        <div className="card-soft p-2 d-flex align-items-center gap-2 flex-wrap">
          <span className="small fw-semibold text-muted ms-1">Student:</span>
          {children.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className={`btn btn-sm ${student?.id === ch.id ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setSelectedChildId(ch.id)}
            >
              {ch.full_name || `${ch.first_name || ''} ${ch.last_name || ''}`.trim()}
              {ch.classes?.name ? ` (${ch.classes.name})` : ''}
            </button>
          ))}
        </div>
      )}

      {/* Teacher Workload Summary Cards */}
      {isTeacher && (
        <>
          <div className="row g-2">
            <div className="col-6 col-md-3">
              <div className="ttm-kpi-card ttm-kpi-blue">
                <div className="ttm-kpi-icon"><BookOpen size={20} /></div>
                <div><div className="ttm-kpi-val">{wl.totalLessons}</div><div className="ttm-kpi-lbl">Total Weekly Lessons</div></div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="ttm-kpi-card ttm-kpi-sky">
                <div className="ttm-kpi-icon"><Clock size={20} /></div>
                <div><div className="ttm-kpi-val">{wl.totalHours}h</div><div className="ttm-kpi-lbl">Total Teaching Hours</div></div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="ttm-kpi-card ttm-kpi-green">
                <div className="ttm-kpi-icon"><GraduationCap size={20} /></div>
                <div><div className="ttm-kpi-val">{wl.classesCount}</div><div className="ttm-kpi-lbl">Classes Teaching</div></div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="ttm-kpi-card ttm-kpi-purple">
                <div className="ttm-kpi-icon"><Calendar size={20} /></div>
                <div><div className="ttm-kpi-val">{wl.daysCount}</div><div className="ttm-kpi-lbl">Teaching Days</div></div>
              </div>
            </div>
          </div>
          {(wl.subjects?.length > 0 || wl.classes?.length > 0) && (
            <div className="card-soft p-2 px-3 small d-flex flex-wrap gap-3 text-muted">
              {wl.subjects?.length > 0 && <span><strong>Subjects:</strong> {wl.subjects.map((s) => s.name || s).join(', ')}</span>}
              {wl.classes?.length > 0 && <span><strong>Classes:</strong> {wl.classes.map((c) => c.label || c).join(', ')}</span>}
            </div>
          )}
        </>
      )}

      {/* Live Status Banner */}
      {(liveStatus.current || liveStatus.next) && (
        <div className="card-soft p-3 d-flex flex-wrap align-items-center justify-content-between gap-3" style={{ background: 'linear-gradient(135deg, #eef6ff, #f8fafd)' }}>
          <div className="d-flex align-items-center gap-2">
            <Sparkles size={18} className="text-primary" />
            <div>
              {liveStatus.current ? (
                <div className="small">
                  <span className="badge bg-success me-2">Happening Now</span>
                  <strong>{liveStatus.current.subjects?.name}</strong> ({fmtTimeHHMM(liveStatus.current.start_time)}–{fmtTimeHHMM(liveStatus.current.end_time)})
                  {liveStatus.current.classrooms?.name ? ` · Room ${liveStatus.current.classrooms.name}` : ''}
                </div>
              ) : (
                <div className="small text-muted">No class active right now ({clock.weekday}).</div>
              )}
            </div>
          </div>
          {liveStatus.next && (
            <div className="small">
              <span className="badge bg-primary-subtle text-primary me-2">Up Next</span>
              <strong>{liveStatus.next.subjects?.name}</strong> at {fmtTimeHHMM(liveStatus.next.start_time)}
            </div>
          )}
        </div>
      )}

      {/* Empty state if student/parent timetable isn't published yet */}
      {effectiveLessons.length === 0 ? (
        <div className="card-soft p-4">
          <EmptyState
            icon={Calendar}
            title={isTeacher ? 'No published teaching lessons assigned yet' : 'Your class timetable has not been published yet'}
            hint={isTeacher ? 'Once an administrator publishes a class timetable containing your lessons, it will appear here automatically.' : 'Only published timetables are visible here. Check back once your school publishes your class schedule.'}
          />
        </div>
      ) : viewMode === 'weekly' ? (
        <div className="ttm-card">
          <div className="ttm-navy-head flex-wrap">
            <h2 className="ttm-navy-title">
              Weekly Timetable
              {ttMeta?.name ? ` — ${ttMeta.name}` : ''}
              {ttMeta?.academic_years?.name ? ` (${ttMeta.academic_years.name})` : ''}
            </h2>
            <span className="ttm-status-pill ttm-status-published">Published</span>
          </div>
          <div className="ttm-matrix-wrap">
            <table className="ttm-matrix-table">
              <thead>
                <tr>
                  <th className="ttm-col-day">Day</th>
                  {columns.map((col) => (
                    <th key={col.key} className={col.kind === 'break' ? 'ttm-col-break' : ''}>
                      {col.label}
                      {col.sublabel && <span className="ttm-col-subtime">{col.sublabel}</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {workingDays.map((day) => (
                  <tr key={day}>
                    <td className="ttm-day-cell">{day}</td>
                    {columns.map((col) => {
                      if (col.kind === 'break') {
                        const matchBrk = col.items.find((b) => (b.applicable_days?.length ? b.applicable_days.map(normDay) : workingDays).includes(day));
                        return (
                          <td key={col.key} className="ttm-slot-cell is-break">
                            {matchBrk ? (
                              <div className="ttm-break-pill" style={{ cursor: 'default' }}>
                                <span>{matchBrk.break_name}</span>
                                <small>{fmtTimeHHMM(matchBrk.start_time)}–{fmtTimeHHMM(matchBrk.end_time)}</small>
                              </div>
                            ) : (
                              <div className="ttm-break-pill" style={{ opacity: 0.4, cursor: 'default' }}>—</div>
                            )}
                          </td>
                        );
                      }

                      const matchLesson = col.kind === 'legacy-period'
                        ? entries.find((e) => normDay(e.day_of_week) === day && e.period_id === col.periodId)
                        : effectiveLessons.find((l) => normDay(l.day_of_week) === day && Number(l.period_number) === col.periodNumber);

                      if (!matchLesson) {
                        return (
                          <td key={col.key} className="ttm-slot-cell">
                            <div className="ttm-empty-slot" style={{ cursor: 'default', opacity: 0.55 }}>—</div>
                          </td>
                        );
                      }

                      const st = fmtTimeHHMM(matchLesson.start_time || matchLesson.timetable_periods?.start_time);
                      const et = fmtTimeHHMM(matchLesson.end_time || matchLesson.timetable_periods?.end_time);
                      return (
                        <td key={col.key} className="ttm-slot-cell">
                          <div className={`ttm-lesson-pill ${subjectColorClass(matchLesson.subject_id, subjectPaletteList)}`} style={{ cursor: 'default' }}>
                            <div className="ttm-lp-subj">{matchLesson.subjects?.name || 'Subject'}</div>
                            <div className="ttm-lp-teacher">
                              {isTeacher
                                ? `${matchLesson.classes?.name || 'Class'}${matchLesson.sections?.name ? ` (${matchLesson.sections.name})` : ''}`
                                : (matchLesson.school_users?.full_name || 'Teacher')}
                            </div>
                            <div className="ttm-lp-meta">
                              {matchLesson.classrooms?.name ? `${matchLesson.classrooms.name} · ` : ''}
                              {st}–{et}
                            </div>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title">Daily Schedule — {selectedDay}</h2>
          </div>
          <div className="p-3">
            <div className="d-flex flex-wrap gap-1 mb-3">
              {workingDays.map((day) => (
                <button
                  key={day}
                  type="button"
                  className={`btn btn-sm ${selectedDay === day ? 'btn-primary' : 'btn-outline-secondary'}`}
                  onClick={() => setSelectedDay(day)}
                >
                  {day}
                </button>
              ))}
            </div>
            {dailyTimeline.length === 0 ? (
              <div className="p-4 text-center border rounded bg-light text-muted small">No periods scheduled on {selectedDay}.</div>
            ) : (
              <div className="d-flex flex-column gap-2">
                {dailyTimeline.map((entry, idx) => {
                  if (entry.kind === 'break') {
                    const b = entry.item;
                    return (
                      <div key={`brk-${b.id || idx}`} className="p-2 px-3 rounded border bg-light d-flex justify-content-between align-items-center" style={{ borderStyle: 'dashed' }}>
                        <div className="d-flex align-items-center gap-2">
                          <Coffee size={16} className="text-secondary" />
                          <strong className="small">{b.break_name}</strong>
                          <span className="badge bg-secondary-subtle text-secondary text-uppercase" style={{ fontSize: '0.67rem' }}>{b.break_type}</span>
                          {b.description && <span className="small text-muted">· {b.description}</span>}
                        </div>
                        <span className="small fw-semibold text-muted">{entry.start} – {entry.end}</span>
                      </div>
                    );
                  }
                  const l = entry.item;
                  return (
                    <div key={l.id || idx} className={`p-3 rounded border d-flex justify-content-between align-items-center flex-wrap gap-2 ${subjectColorClass(l.subject_id, subjectPaletteList)}`}>
                      <div>
                        <div className="d-flex align-items-center gap-2">
                          <span className="badge bg-white text-dark border">Period {l.period_number}</span>
                          <strong className="fs-6">{l.subjects?.name || 'Subject'}</strong>
                        </div>
                        <div className="small mt-1 d-flex flex-wrap gap-3">
                          {isTeacher ? (
                            <span className="d-inline-flex align-items-center gap-1"><Users size={13} /> {l.classes?.name}{l.sections?.name ? ` (${l.sections.name})` : ''}</span>
                          ) : (
                            <span className="d-inline-flex align-items-center gap-1"><User size={13} /> {l.school_users?.full_name || 'Assigned Teacher'}</span>
                          )}
                          {l.classrooms?.name && (
                            <span className="d-inline-flex align-items-center gap-1"><MapPin size={13} /> {l.classrooms.name}</span>
                          )}
                          {l.notes && <span className="opacity-75">{l.notes}</span>}
                        </div>
                      </div>
                      <div className="fw-bold small d-inline-flex align-items-center gap-1">
                        <Clock size={14} /> {entry.start} – {entry.end}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
