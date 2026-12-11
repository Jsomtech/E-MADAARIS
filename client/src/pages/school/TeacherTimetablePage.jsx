// Dedicated professional page: "My Teaching Timetable".
// Authenticated teacher only. Published shared-school lessons + breaks + configured periods/days.
// Weekly / Daily views, academic-year selector (authorized years only), current-week info,
// Print + Export PDF. Integrated with the same timetable data as admins — nothing disconnected.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Calendar, CalendarDays, CalendarRange, ChevronLeft, ChevronRight, Clock,
  Download, GraduationCap, Home, Printer, BookOpen, MapPin, CalendarCheck,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { downloadFile } from '../../api/client.js';
import { Spinner, ErrorState, EmptyState } from '../../components/ui/Basics.jsx';
import { OfficialReportCardHeader, SchoolIdentityRibbon } from '../../components/brand/SchoolIdentityBanner.jsx';
import {
  normDay, dayShort, todayNameTz, todayISOTz, schoolWeekWindow,
} from '../../components/timetable/teacherTimetable.js';
import TeacherWeeklyGrid from '../../components/timetable/TeacherWeeklyGrid.jsx';

export default function TeacherTimetablePage() {
  const { profile } = useAuth();
  const teacherId = profile?.userId || profile?.id || '';
  const teacherName = profile?.fullName || 'Teacher';

  const [yearId, setYearId] = useState('');
  const [viewMode, setViewMode] = useState('weekly');
  const [selectedDay, setSelectedDay] = useState('');
  const [weekOffset, setWeekOffset] = useState(0);

  const scheduleReq = useApi(
    teacherId ? `/school/timetables/teachers/${teacherId}/schedule` : null,
    yearId ? { academic_year_id: yearId } : undefined,
    Boolean(teacherId),
  );
  const data = scheduleReq.data;

  const lessons = data?.lessons || [];
  const breaks = data?.breaks || [];
  const workingDays = data?.workingDays?.length ? data.workingDays : ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];
  const timezone = data?.timezone || 'Africa/Mogadishu';
  const today = todayNameTz(timezone);
  const todayISO = todayISOTz(timezone);
  const academicYears = data?.academicYears || [];

  const week = useMemo(() => schoolWeekWindow(todayISO, workingDays, weekOffset), [todayISO, workingDays, weekOffset]);
  const weekLabel = weekOffset === 0 ? 'This Week' : weekOffset === 1 ? 'Next Week' : weekOffset === -1 ? 'Last Week' : week.label;

  // Pick sensible defaults once data arrives.
  useEffect(() => {
    if (!data) return;
    if (!yearId) {
      const authorized = (data.academicYears || []).map((y) => y.id);
      const pick = data.academic_year?.id
        || data.currentAcademicYear?.id
        || data.academicYears?.[0]?.id
        || '';
      setYearId(authorized.length && !authorized.includes(pick) ? authorized[0] : pick);
    }
    if (!selectedDay || !workingDays.includes(normDay(selectedDay))) {
      setSelectedDay(workingDays.includes(today) ? today : workingDays[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, workingDays, today]);

  // Print + Export PDF against the SAME teacher schedule endpoint data.
  const printTimetable = () => { window.print(); };

  const exportPdf = async () => {
    try {
      const params = new URLSearchParams({ format: 'pdf', scope: 'teacher', teacher_id: teacherId });
      if (yearId) params.set('academic_year_id', yearId);
      await downloadFile(`/school/timetables/export?${params.toString()}`, `my-teaching-timetable${yearId ? `-${yearId}` : ''}.pdf`);
    } catch (err) {
      toast.error(err.message || 'Export failed.');
    }
  };

  const wl = data?.workload || { totalLessons: 0, totalHours: 0, classesCount: 0, daysCount: 0 };

  if (scheduleReq.loading && !data) return <Spinner label="Loading your timetable…" />;
  if (scheduleReq.error && !data) return <ErrorState error={scheduleReq.error} onRetry={scheduleReq.reload} />;

  return (
    <div className="teacher-timetable-page">
      <SchoolIdentityRibbon sectionLabel="Teaching Timetable" className="mb-3" />
      {/* Print-only header */}
      <div className="d-none d-print-block mb-3">
        <OfficialReportCardHeader
          title="My Teaching Timetable"
          statusText={data?.academic_year?.name || ''}
        />
        <p className="small text-muted">{teacherName} · Week {week.label}</p>
      </div>

      {/* ============ Page header ============ */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 mb-3">
        <div>
          <div className="ttm-breadcrumb small text-muted d-flex align-items-center gap-1 no-print">
            <Link to="/teacher" className="text-decoration-none text-muted d-inline-flex align-items-center"><Home size={13} /></Link>
            <span>/</span><span>Teaching</span><span>/</span><strong>My Teaching Timetable</strong>
          </div>
          <h1 className="h4 mb-0 d-flex align-items-center gap-2" style={{ color: '#0b3c7c' }}>
            <CalendarRange size={22} /> My Teaching Timetable
          </h1>
          <p className="text-muted small mb-0 mt-1">
            Published lessons assigned to {teacherName}
            {data?.academic_year?.name ? ` · ${data.academic_year.name}` : ''}
          </p>
        </div>

        <div className="d-flex align-items-center gap-2 flex-wrap no-print">
          {/* Academic year selector — authorized years only */}
          <div className="d-flex align-items-center gap-1">
            <GraduationCap size={15} className="text-muted" />
            <select
              className="form-select form-select-sm"
              style={{ minWidth: 180 }}
              value={yearId}
              onChange={(e) => setYearId(e.target.value)}
              aria-label="Academic year"
            >
              {academicYears.length === 0 && <option value="">Current year</option>}
              {academicYears.map((y) => (
                <option key={y.id} value={y.id}>{y.name}{y.is_current ? ' (current)' : ''}</option>
              ))}
            </select>
          </div>

          {/* Weekly / Daily */}
          <div className="btn-group btn-group-sm" role="group" aria-label="View">
            <button type="button" className={`btn btn-outline-primary ${viewMode === 'weekly' ? 'active' : ''}`} onClick={() => setViewMode('weekly')}>
              <CalendarRange size={14} className="me-1" /> Weekly View
            </button>
            <button type="button" className={`btn btn-outline-primary ${viewMode === 'daily' ? 'active' : ''}`} onClick={() => setViewMode('daily')}>
              <CalendarCheck size={14} className="me-1" /> Daily View
            </button>
          </div>

          <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1" onClick={printTimetable}>
            <Printer size={15} /> Print Timetable
          </button>
          <button type="button" className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1" onClick={exportPdf}>
            <Download size={15} /> Export PDF
          </button>
        </div>
      </div>

      {/* Current week information */}
      <div className="card-soft p-3 mb-3 d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div className="d-flex align-items-center gap-2">
          <span className="tstat-ico"><Calendar size={18} /></span>
          <div>
            <div className="fw-semibold small d-flex align-items-center gap-2">
              <span>{weekLabel} ({week.label})</span>
              <span className="btn-group btn-group-sm no-print" role="group" aria-label="Change week">
                <button type="button" className="btn btn-outline-secondary py-0 px-1" onClick={() => setWeekOffset((w) => w - 1)} aria-label="Previous week"><ChevronLeft size={13} /></button>
                <button type="button" className="btn btn-outline-secondary py-0 px-2" style={{ fontSize: '.72rem' }} onClick={() => setWeekOffset(0)}>Today</button>
                <button type="button" className="btn btn-outline-secondary py-0 px-1" onClick={() => setWeekOffset((w) => w + 1)} aria-label="Next week"><ChevronRight size={13} /></button>
              </span>
            </div>
            <div className="small text-muted">
              {data?.academic_year?.name ? `${data.academic_year.name} · ` : ''}Today: {today} {todayISO}
            </div>
          </div>
        </div>
        <div className="d-flex flex-wrap gap-2 small">
          <span className="badge bg-primary-subtle text-primary p-2"><BookOpen size={12} className="me-1" />{wl.totalLessons} lessons</span>
          <span className="badge bg-info-subtle text-info-emphasis p-2"><Clock size={12} className="me-1" />{wl.totalHours}h</span>
          <span className="badge bg-success-subtle text-success p-2">{wl.classesCount} classes</span>
          <span className="badge bg-secondary-subtle text-dark p-2"><CalendarDays size={12} className="me-1" />{wl.daysCount} days</span>
          <span className="badge bg-light text-dark border p-2"><MapPin size={12} className="me-1" />{breaks.length} breaks</span>
        </div>
      </div>

      {/* Day navigation in daily view */}
      {viewMode === 'daily' && (
        <div className="d-flex align-items-center gap-2 mb-3 no-print">
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => moveDay(-1)} aria-label="Previous day"><ChevronLeft size={15} /></button>
          <select className="form-select form-select-sm" style={{ maxWidth: 200 }} value={normDay(selectedDay)} onChange={(e) => setSelectedDay(e.target.value)}>
            {workingDays.map((d) => <option key={d} value={d}>{d} ({dayShort(d)})</option>)}
          </select>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => moveDay(1)} aria-label="Next day"><ChevronRight size={15} /></button>
        </div>
      )}

      {/* ============ Grid ============ */}
      <div className="card-soft p-3">
        {lessons.length === 0 ? (
          <EmptyState
            title="You have no lessons assigned."
            hint="No published timetable lessons are assigned to you for this academic year."
            icon={CalendarDays}
          />
        ) : (
          <TeacherWeeklyGrid
            lessons={lessons}
            breaks={breaks}
            workingDays={workingDays}
            periodsData={data}
            viewMode={viewMode}
            selectedDay={selectedDay}
            onSelectDay={setSelectedDay}
            emptyMessage="You have no lessons assigned."
          />
        )}
      </div>
    </div>
  );

  function moveDay(dir) {
    const list = workingDays;
    const cur = list.indexOf(normDay(selectedDay));
    const next = (cur + dir + list.length) % list.length;
    setSelectedDay(list[next]);
  }
}
