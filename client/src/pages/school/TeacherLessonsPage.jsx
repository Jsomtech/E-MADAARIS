// Teacher "My Lessons" Dashboard matching E-MADAARIS design system.
// Integrates live published timetable lessons (/school/timetables/teachers/:id/schedule)
// with learning materials / lesson plans (/learning-materials).
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BookOpen, Calendar, CheckCircle2, Clock, FileText, FolderOpen,
  Layers, Pencil, Play, Plus, Trash2, Users, Video,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiDelete } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { EmptyState, ErrorState, Spinner, StatusBadge } from '../../components/ui/Basics.jsx';
import { nowMinutes } from '../../components/timetable/timetableUtils.js';
import {
  dayShort, fmtTimeHHMM, normDay, schoolWeekWindow, todayISOTz, todayNameTz,
} from '../../components/timetable/teacherTimetable.js';

function minsOf(t) {
  const s = fmtTimeHHMM(t);
  if (!s || !s.includes(':')) return null;
  const [h, m] = s.split(':').map(Number);
  return h * 60 + (m || 0);
}

export default function TeacherLessonsPage({ LessonFormModal }) {
  const { profile, canAny } = useAuth();
  const teacherId = profile?.userId || profile?.id || '';
  const canManage = canAny(['learning.create', 'learning.edit', 'learning.manage']);

  const scheduleReq = useApi(
    teacherId ? `/school/timetables/teachers/${teacherId}/schedule` : null,
    undefined,
    Boolean(teacherId),
  );
  const materialsReq = useApi('/learning-materials', { page: 1, pageSize: 100 });

  const [weekOffset, setWeekOffset] = useState(0);
  const [showResources, setShowResources] = useState(false);
  const [editing, setEditing] = useState(null);

  const schedule = scheduleReq.data;
  const lessons = useMemo(() => schedule?.lessons || [], [schedule?.lessons]);
  const materials = useMemo(() => materialsReq.data || [], [materialsReq.data]);
  const workingDays = useMemo(() => (
    schedule?.workingDays?.length ? schedule.workingDays : ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday']
  ), [schedule?.workingDays]);

  const timezone = schedule?.timezone || 'Africa/Mogadishu';
  const today = todayNameTz(timezone);
  const todayISO = todayISOTz(timezone);
  const nowMin = nowMinutes();

  const weekWindow = useMemo(
    () => schoolWeekWindow(todayISO, workingDays, weekOffset),
    [todayISO, workingDays, weekOffset],
  );

  // Today's lessons sorted chronologically, matched with any uploaded learning material for that class+subject.
  const todaysLessons = useMemo(() => {
    return lessons
      .filter((l) => normDay(l.day_of_week) === today)
      .sort((a, b) => (fmtTimeHHMM(a.start_time) || '99:99').localeCompare(fmtTimeHHMM(b.start_time) || '99:99'))
      .map((l) => {
        const mat = materials.find((m) => m.subject_id === l.subject_id && (!m.class_id || m.class_id === l.class_id)) || null;
        return { ...l, material: mat };
      });
  }, [lessons, today, materials]);

  // Weekly breakdown per day
  const weeklyRows = useMemo(() => {
    const todayIdx = workingDays.indexOf(today);
    return workingDays.map((dayName, idx) => {
      const dayDate = weekWindow.dateForDay(dayName);
      const dayLessons = lessons.filter((l) => normDay(l.day_of_week) === dayName);
      const subjList = [...new Set(dayLessons.map((l) => l.subjects?.name).filter(Boolean))];
      let state = 'pending';
      if (weekOffset < 0 || (weekOffset === 0 && todayIdx >= 0 && idx < todayIdx)) state = 'completed';
      else if (weekOffset === 0 && dayName === today) state = 'today';
      return {
        dayName,
        short: dayShort(dayName),
        dateLabel: dayDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
        subjectsText: subjList.length ? subjList.join(', ') : 'No lessons scheduled',
        count: dayLessons.length,
        state,
      };
    });
  }, [workingDays, weekWindow, lessons, today, weekOffset]);

  const completedCount = useMemo(
    () => weeklyRows.filter((r) => r.state === 'completed').reduce((s, r) => s + r.count, 0),
    [weeklyRows],
  );
  const upcomingCount = Math.max(0, lessons.length - completedCount - todaysLessons.length);

  // Next upcoming lessons
  const upcomingLessons = useMemo(() => {
    if (!lessons.length) return [];
    const todayIdx = workingDays.indexOf(today);
    const baseIdx = todayIdx >= 0 ? todayIdx : 0;
    return lessons
      .map((l) => {
        const lDay = normDay(l.day_of_week);
        const dayIdx = workingDays.indexOf(lDay);
        const st = fmtTimeHHMM(l.start_time) || '08:00';
        const stMin = minsOf(st) ?? 0;
        let delta = dayIdx >= 0 ? dayIdx - baseIdx : 7;
        if (delta < 0 || (delta === 0 && stMin <= nowMin)) delta += 7;
        const d = new Date(`${todayISO}T00:00:00`);
        d.setDate(d.getDate() + delta);
        return {
          ...l,
          _sort: (delta * 2000) + stMin,
          dateText: d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }),
          timeText: st,
        };
      })
      .sort((a, b) => a._sort - b._sort)
      .slice(0, 4);
  }, [lessons, workingDays, today, todayISO, nowMin]);

  const openResource = (mat) => {
    const target = mat?.material_type === 'video' ? mat?.link_url : (mat?.file_path || mat?.link_url);
    if (!target) {
      toast.info('No file or link attached to this lesson plan yet.');
      return;
    }
    window.open(target, '_blank', 'noopener,noreferrer');
  };

  const deleteMaterial = async (mat) => {
    try {
      await apiDelete(`/learning-materials/${mat.id}`);
      toast.success('Lesson resource deleted.');
      materialsReq.reload();
    } catch (e) {
      toast.error(e.message);
    }
  };

  if (scheduleReq.loading && !schedule) return <Spinner label="Loading your lessons…" />;
  if (scheduleReq.error && !schedule) return <ErrorState error={scheduleReq.error} onRetry={scheduleReq.reload} />;

  const todayPill = new Date(`${todayISO}T00:00:00`).toLocaleDateString('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  });

  return (
    <div className="teacher-dashboard">
      {/* ============ 1. Breadcrumb & Hero Banner ============ */}
      <div className="ttm-breadcrumb small text-muted no-print">
        <Link to="/teacher" className="text-decoration-none text-muted">Dashboard</Link>
        <span>›</span>
        <strong>My Lessons</strong>
      </div>

      <div className="tx-hero">
        <div className="d-flex align-items-center gap-3 min-width-0">
          <div className="tx-hero-ico"><BookOpen size={25} /></div>
          <div className="min-width-0">
            <h1 className="h3 fw-bold mb-0" style={{ color: '#0b2554' }}>My Lessons</h1>
            <div className="small mt-1" style={{ color: '#475569' }}>
              Manage your lessons, view lesson plans and track progress.
            </div>
          </div>
        </div>
        <div className="d-flex align-items-center gap-2 no-print">
          {canManage && (
            <button
              type="button"
              className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1 px-3"
              style={{ background: '#4f46e5', borderColor: '#4f46e5' }}
              onClick={() => setEditing({ mode: 'create' })}
            >
              <Plus size={15} /> New Lesson Plan
            </button>
          )}
        </div>
      </div>

      {/* ============ 2. 4 KPI Summary Cards ============ */}
      <div className="ts-kpi-grid">
        <div className="td-kpi-card flex-column align-items-stretch" style={{ background: 'linear-gradient(135deg, #eef5ff, #e4efff)' }}>
          <div className="d-flex align-items-center gap-3">
            <div className="td-kpi-ico" style={{ background: 'rgba(37, 99, 235, 0.14)', color: '#1d4ed8' }}>
              <BookOpen size={20} />
            </div>
            <div>
              <div className="td-kpi-lbl">Today&apos;s Lessons</div>
              <div className="td-kpi-val">{todaysLessons.length}</div>
            </div>
          </div>
          <Link to="/m/timetable-entries" className="small text-decoration-none mt-1 d-inline-flex align-items-center gap-1 justify-content-end" style={{ color: '#2563eb' }}>
            View details <ArrowRight size={12} />
          </Link>
        </div>

        <div className="td-kpi-card flex-column align-items-stretch" style={{ background: 'linear-gradient(135deg, #ecfdf5, #dff9ec)' }}>
          <div className="d-flex align-items-center gap-3">
            <div className="td-kpi-ico" style={{ background: 'rgba(22, 163, 74, 0.14)', color: '#15803d' }}>
              <Calendar size={20} />
            </div>
            <div>
              <div className="td-kpi-lbl">This Week</div>
              <div className="td-kpi-val">{lessons.length}</div>
            </div>
          </div>
          <Link to="/m/timetable-entries" className="small text-decoration-none mt-1 d-inline-flex align-items-center gap-1 justify-content-end" style={{ color: '#15803d' }}>
            View details <ArrowRight size={12} />
          </Link>
        </div>

        <div className="td-kpi-card flex-column align-items-stretch" style={{ background: 'linear-gradient(135deg, #f5efff, #ece4ff)' }}>
          <div className="d-flex align-items-center gap-3">
            <div className="td-kpi-ico" style={{ background: 'rgba(109, 40, 217, 0.13)', color: '#6d28d9' }}>
              <CheckCircle2 size={20} />
            </div>
            <div>
              <div className="td-kpi-lbl">Completed</div>
              <div className="td-kpi-val">{completedCount}</div>
            </div>
          </div>
          <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none mt-1 d-inline-flex align-items-center gap-1 justify-content-end" style={{ color: '#6d28d9' }} onClick={() => setShowResources(true)}>
            View details <ArrowRight size={12} />
          </button>
        </div>

        <div className="td-kpi-card flex-column align-items-stretch" style={{ background: 'linear-gradient(135deg, #fff7ed, #ffedd5)' }}>
          <div className="d-flex align-items-center gap-3">
            <div className="td-kpi-ico" style={{ background: 'rgba(217, 119, 6, 0.14)', color: '#d97706' }}>
              <Clock size={20} />
            </div>
            <div>
              <div className="td-kpi-lbl">Upcoming</div>
              <div className="td-kpi-val">{upcomingCount}</div>
            </div>
          </div>
          <Link to="/m/timetable-entries" className="small text-decoration-none mt-1 d-inline-flex align-items-center gap-1 justify-content-end" style={{ color: '#d97706' }}>
            View details <ArrowRight size={12} />
          </Link>
        </div>
      </div>

      {/* ============ 3. Middle 2-Column Row: Today's Lessons + My Weekly Lessons ============ */}
      <div className="tl-mid-grid">
        {/* Today's Lessons */}
        <div className="tm-card p-3 d-flex flex-column gap-3">
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2">
            <div className="fw-bold d-flex align-items-center gap-2" style={{ color: '#0b2554', fontSize: '1rem' }}>
              <Calendar size={17} className="text-primary" /> Today&apos;s Lessons
            </div>
            <span className="badge rounded-pill px-3 py-1" style={{ background: '#dcfce7', color: '#15803d', fontWeight: 600 }}>
              {todayPill}
            </span>
          </div>

          {todaysLessons.length === 0 ? (
            <div className="my-auto py-4">
              <EmptyState title="No lessons scheduled for today" hint={`Nothing assigned on ${today}.`} icon={BookOpen} />
            </div>
          ) : (
            <div className="d-flex flex-column gap-2">
              {todaysLessons.map((l) => (
                <div key={l.id} className="tl-today-card">
                  <div className="tl-period-box">
                    <div className="small text-muted" style={{ fontSize: '.7rem' }}>Period</div>
                    <div className="fw-bold" style={{ fontSize: '1.15rem', color: '#0b2554', lineHeight: 1.1 }}>{l.period_number ?? '—'}</div>
                    <div className="text-muted mt-1" style={{ fontSize: '.69rem' }}>
                      {fmtTimeHHMM(l.start_time)} – {fmtTimeHHMM(l.end_time)}
                    </div>
                  </div>

                  <div className="flex-grow-1 min-width-0">
                    <div className="fw-bold text-truncate" style={{ color: '#3730a3', fontSize: '.96rem' }}>
                      {l.subjects?.name || 'Subject'}
                    </div>
                    <div className="small text-muted d-flex align-items-center gap-1 mt-1">
                      <Users size={12} />
                      <span>{l.classes?.name || 'Class'}{l.sections?.name ? ` • Section ${l.sections.name}` : ''}</span>
                    </div>
                    <div className="small text-muted d-flex align-items-center gap-1 mt-1">
                      <FileText size={12} />
                      <span className="text-truncate">
                        {l.material ? `Lesson: ${l.material.title}` : (l.classrooms?.name ? `Room ${l.classrooms.name}` : 'No lesson plan attached yet')}
                      </span>
                    </div>
                  </div>

                  <div className="flex-shrink-0 no-print">
                    {l.material ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
                        style={{ background: '#4f46e5', borderColor: '#4f46e5' }}
                        onClick={() => openResource(l.material)}
                      >
                        <Play size={13} /> View Lesson
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-1"
                        onClick={() => canManage ? setEditing({ mode: 'create', preset: { class_id: l.class_id, subject_id: l.subject_id, title: `${l.subjects?.name || 'Lesson'} - ${l.classes?.name || ''}` } }) : setShowResources(true)}
                      >
                        <Clock size={13} /> Add Plan
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* My Weekly Lessons */}
        <div className="tm-card p-3 d-flex flex-column gap-2">
          <div className="d-flex justify-content-between align-items-center mb-1">
            <div className="fw-bold d-flex align-items-center gap-2" style={{ color: '#0b2554', fontSize: '1rem' }}>
              <Layers size={17} className="text-primary" /> My Weekly Lessons
            </div>
            <select
              className="form-select form-select-sm"
              style={{ width: 'auto' }}
              value={weekOffset}
              onChange={(e) => setWeekOffset(Number(e.target.value))}
              aria-label="Select week"
            >
              <option value={0}>This Week</option>
              <option value={1}>Next Week</option>
              <option value={-1}>Last Week</option>
            </select>
          </div>

          <div className="d-flex flex-column gap-1">
            {weeklyRows.map((row) => (
              <div key={row.dayName} className={`tl-week-row ${row.state === 'today' ? 'is-today' : ''}`}>
                <div className={`tl-week-date ${row.state === 'today' ? 'is-today' : ''}`}>
                  <div className="fw-bold" style={{ fontSize: '.74rem' }}>{row.short}</div>
                  <div style={{ fontSize: '.68rem' }}>{row.dateLabel}</div>
                </div>
                <div className="flex-grow-1 min-width-0 small">
                  <div className={`text-truncate ${row.state === 'today' ? 'fw-bold' : ''}`} style={{ color: '#1e293b' }}>
                    {row.subjectsText}
                  </div>
                </div>
                <div className="flex-shrink-0 small">
                  {row.state === 'completed' && (
                    <span className="text-success fw-semibold d-inline-flex align-items-center gap-1" style={{ fontSize: '.76rem' }}>
                      <CheckCircle2 size={13} /> Completed
                    </span>
                  )}
                  {row.state === 'today' && (
                    <span className="fw-bold d-inline-flex align-items-center gap-1" style={{ color: '#4f46e5', fontSize: '.76rem' }}>
                      ● Today
                    </span>
                  )}
                  {row.state === 'pending' && (
                    <span className="text-muted d-inline-flex align-items-center gap-1" style={{ fontSize: '.76rem' }}>
                      ○ Pending
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ============ 4. Bottom 2-Column Row: Upcoming Lessons + Lesson Plan & Resources ============ */}
      <div className="tl-mid-grid">
        <div className="tm-card p-3">
          <div className="d-flex justify-content-between align-items-center mb-2">
            <div className="fw-bold d-flex align-items-center gap-2" style={{ color: '#0b2554', fontSize: '1rem' }}>
              <Clock size={17} className="text-primary" /> Upcoming Lessons
            </div>
            <Link to="/m/timetable-entries" className="small text-decoration-none d-inline-flex align-items-center gap-1">
              View All <ArrowRight size={12} />
            </Link>
          </div>
          {upcomingLessons.length === 0 ? (
            <EmptyState title="No upcoming lessons" icon={Clock} />
          ) : (
            <div className="d-flex flex-column gap-2">
              {upcomingLessons.map((u) => (
                <div key={u.id} className="tl-upcoming-row">
                  <span className="tl-upcoming-ico"><Calendar size={14} /></span>
                  <span className="small text-muted text-nowrap">{u.dateText} • {u.timeText}</span>
                  <span className="small fw-bold text-truncate" style={{ color: '#0f172a' }}>
                    {u.subjects?.name || 'Subject'} – {u.classes?.name || 'Class'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="tm-card p-3 d-flex flex-column justify-content-between">
          <div className="fw-bold d-flex align-items-center gap-2 mb-2" style={{ color: '#0b2554', fontSize: '1rem' }}>
            <FolderOpen size={17} style={{ color: '#4f46e5' }} /> Lesson Plan &amp; Resources
          </div>
          <div className="d-flex align-items-center justify-content-between gap-3 flex-wrap">
            <div className="tl-res-preview" aria-hidden="true">
              <Play size={22} style={{ color: '#4f46e5' }} />
            </div>
            <div className="flex-grow-1">
              <div className="small text-muted mb-2">
                Access your lesson plans, resources and teaching materials ({materials.length} saved).
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
                style={{ background: '#4f46e5', borderColor: '#4f46e5' }}
                onClick={() => setShowResources((s) => !s)}
              >
                {showResources ? 'Hide Resources' : 'View Resources'} <ArrowRight size={13} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ============ 5. Expandable Lesson Plans & Resources Library ============ */}
      {showResources && (
        <div className="tm-card p-3">
          <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
            <div className="fw-bold" style={{ color: '#0b2554' }}>My Lesson Plans &amp; Learning Materials</div>
            {canManage && (
              <button
                type="button"
                className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
                onClick={() => setEditing({ mode: 'create' })}
              >
                <Plus size={14} /> Add Resource
              </button>
            )}
          </div>
          {materials.length === 0 ? (
            <EmptyState title="No resources uploaded yet" hint="Click Add Resource to share notes, slides, or Drive video links." icon={FolderOpen} />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0 tm-table">
                <thead>
                  <tr><th>Title</th><th>Type</th><th>Class</th><th>Subject</th><th>Status</th><th className="text-end">Actions</th></tr>
                </thead>
                <tbody>
                  {materials.map((m) => (
                    <tr key={m.id}>
                      <td className="fw-semibold small">{m.title}</td>
                      <td className="small text-capitalize">
                        {m.material_type === 'video' ? <Video size={13} className="me-1" /> : <FileText size={13} className="me-1" />}
                        {m.material_type || 'document'}
                      </td>
                      <td className="small">{m.classes?.name || 'All classes'}</td>
                      <td className="small">{m.subjects?.name || '—'}</td>
                      <td><StatusBadge value={m.is_published ? 'published' : 'draft'} /></td>
                      <td className="text-end text-nowrap">
                        <button type="button" className="btn btn-sm btn-outline-primary py-0 px-2 me-1" onClick={() => openResource(m)}>
                          Open
                        </button>
                        {canManage && (
                          <>
                            <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2 me-1" onClick={() => setEditing({ mode: 'edit', row: m })}>
                              <Pencil size={12} />
                            </button>
                            <button type="button" className="btn btn-sm btn-outline-danger py-0 px-2" onClick={() => deleteMaterial(m)}>
                              <Trash2 size={12} />
                            </button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {canManage && LessonFormModal && (
        <LessonFormModal
          state={editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); materialsReq.reload(); }}
        />
      )}
    </div>
  );
}
