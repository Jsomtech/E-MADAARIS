// Teacher Students Dashboard: scoped to the authenticated teacher's assigned classes.
// Shows KPI cards, searchable/filterable/paginated My Students table, interactive
// 5-tab Student Profile viewer, Class Performance chart, and Recent Activity feed.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, BarChart3, BookOpen, CheckCircle2, ChevronLeft, ChevronRight,
  Clock, Download, Eye, GraduationCap, Home, PauseCircle, Printer, Search,
  UserCheck, Users,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { EmptyState, ErrorState, Spinner, StatusBadge, dateOnly } from '../../components/ui/Basics.jsx';
import { fmtTimeHHMM } from '../../components/timetable/teacherTimetable.js';

const PAGE_SIZE = 8;
const DOT_COLORS = ['#2563eb', '#f59e0b', '#10b981', '#16a34a', '#7c3aed', '#ec4899', '#0284c7'];

function initialsOf(name) {
  return String(name || 'S').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || 'S';
}

function studentNameOf(s) {
  return s?.full_name || [s?.first_name, s?.middle_name, s?.last_name].filter(Boolean).join(' ') || '—';
}

function relativeTime(iso) {
  if (!iso) return '';
  const diffMs = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 0) return dateOnly(iso);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${Math.max(1, mins)}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 14) return `${days}d ago`;
  return dateOnly(iso);
}

function AvatarCircle({ src, name, size = 34 }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [src]);
  return (
    <span className="ts-mini-avatar" style={{ width: size, height: size }}>
      {src && !broken ? <img src={src} alt={name} onError={() => setBroken(true)} /> : initialsOf(name)}
    </span>
  );
}

export default function TeacherStudentsPage() {
  const { profile } = useAuth();
  const teacherName = profile?.fullName || profile?.full_name || 'Teacher';
  const avatarUrl = profile?.avatarUrl || null;

  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState('');
  const [activeTab, setActiveTab] = useState('academic');

  // Debounce search typing slightly
  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  const listParams = useMemo(() => ({
    page,
    limit: PAGE_SIZE,
    ...(search ? { search } : {}),
    ...(classId ? { class_id: classId } : {}),
    ...(sectionId ? { section_id: sectionId } : {}),
  }), [page, search, classId, sectionId]);

  const listReq = useApi('/school/teacher/students', listParams);
  const data = listReq.data;

  const students = useMemo(() => data?.students || [], [data?.students]);
  const total = data?.total || 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const stats = data?.stats || { totalStudents: 0, activeStudents: 0, inactiveStudents: 0, classesCount: 0 };
  const classes = data?.classes || [];
  const sections = useMemo(() => {
    const all = data?.sections || [];
    return classId ? all.filter((s) => s.class_id === classId) : all;
  }, [data?.sections, classId]);

  // Auto-select first student so the right-hand profile card is immediately populated.
  useEffect(() => {
    if (!students.length) {
      setSelectedId('');
      return;
    }
    if (!selectedId || !students.some((s) => s.id === selectedId)) {
      setSelectedId(students[0].id);
    }
  }, [students, selectedId]);

  const profileReq = useApi(
    selectedId ? `/school/teacher/students/${selectedId}` : null,
    undefined,
    Boolean(selectedId),
  );
  const detail = profileReq.data;
  const selStudent = detail?.student || students.find((s) => s.id === selectedId) || null;

  const perfItems = data?.performance || [];
  const activityItems = data?.recentActivity || [];

  const handleExportReport = () => {
    if (!selStudent) {
      toast.info('Select a student first.');
      return;
    }
    const rows = [
      ['Field', 'Value'],
      ['Student Name', studentNameOf(selStudent)],
      ['Admission Number', selStudent.admission_number || '—'],
      ['Class', selStudent.classes?.name || '—'],
      ['Section', selStudent.sections?.name || '—'],
      ['Academic Year', selStudent.academic_years?.name || '—'],
      ['Status', selStudent.status || '—'],
      ['Gender', selStudent.gender || '—'],
      ['Date of Birth', selStudent.date_of_birth || '—'],
      ['Phone', selStudent.phone || selStudent.emergency_contact || '—'],
      ['Email', selStudent.email || '—'],
      ['Parent / Guardian', detail?.guardian?.full_name || '—'],
      ['Attendance Rate', detail?.attendance?.rate != null ? `${detail.attendance.rate}%` : '—'],
      [],
      ['Subject', 'Exam', 'Score', 'Max'],
      ...(detail?.results || []).map((r) => [
        r.subjects?.name || 'Subject',
        r.examinations?.name || 'Exam',
        r.marks_obtained,
        r.maximum_marks,
      ]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `student-report-${selStudent.admission_number || selStudent.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (listReq.loading && !data) return <Spinner label="Loading your students…" />;
  if (listReq.error && !data) return <ErrorState error={listReq.error} onRetry={listReq.reload} />;

  const startRow = total === 0 ? 0 : ((page - 1) * PAGE_SIZE) + 1;
  const endRow = Math.min(total, page * PAGE_SIZE);

  return (
    <div className="teacher-dashboard">
      {/* ============ 1. Welcome Header ============ */}
      <div className="td-welcome-bar">
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
          <div className="d-flex align-items-center gap-3 min-width-0">
            <div className="td-avatar-lg">
              {avatarUrl ? <img src={avatarUrl} alt={teacherName} /> : initialsOf(teacherName)}
            </div>
            <div className="min-width-0">
              <h1 className="h3 fw-bold mb-0 text-truncate" style={{ color: '#0b2554' }}>
                Welcome back, {teacherName}
              </h1>
              <div className="small mt-1" style={{ color: '#475569' }}>
                Manage your students and track their progress.
              </div>
            </div>
          </div>

          <div className="ttm-breadcrumb no-print">
            <Link to="/teacher" className="text-decoration-none text-muted d-inline-flex align-items-center gap-1">
              <Home size={14} /> Dashboard
            </Link>
            <span>/</span>
            <strong>My Students</strong>
          </div>
        </div>
      </div>

      {/* ============ 2. 4 KPI Summary Cards ============ */}
      <div className="ts-kpi-grid">
        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #eef5ff, #e4efff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(37, 99, 235, 0.14)', color: '#1d4ed8' }}>
            <Users size={22} />
          </div>
          <div>
            <div className="td-kpi-val">{stats.totalStudents}</div>
            <div className="td-kpi-lbl">Total Students</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #ecfdf5, #dff9ec)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(22, 163, 74, 0.14)', color: '#15803d' }}>
            <CheckCircle2 size={22} />
          </div>
          <div>
            <div className="td-kpi-val">{stats.activeStudents}</div>
            <div className="td-kpi-lbl">Active Students</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #f5efff, #ece4ff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(109, 40, 217, 0.13)', color: '#6d28d9' }}>
            <PauseCircle size={22} />
          </div>
          <div>
            <div className="td-kpi-val">{stats.inactiveStudents}</div>
            <div className="td-kpi-lbl">Inactive Students</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #fff7ed, #ffedd5)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(217, 119, 6, 0.14)', color: '#d97706' }}>
            <GraduationCap size={22} />
          </div>
          <div>
            <div className="td-kpi-val">{stats.classesCount}</div>
            <div className="td-kpi-lbl">My Classes</div>
          </div>
        </div>
      </div>

      {/* ============ 3. My Students Table (Left) + Student Profile (Right) ============ */}
      <div className="ts-main-grid">
        {/* Left: My Students */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <UserCheck size={17} /> My Students
            </h2>
            <span className="small" style={{ opacity: 0.85 }}>{total} total</span>
          </div>

          <div className="p-3 d-flex flex-column gap-3 flex-grow-1">
            {/* Search & Filters */}
            <div className="d-flex flex-wrap gap-2 no-print">
              <div className="position-relative flex-grow-1" style={{ minWidth: 170 }}>
                <Search size={14} className="position-absolute top-50 translate-middle-y text-muted" style={{ left: 10 }} />
                <input
                  type="search"
                  className="form-control form-control-sm ps-4"
                  placeholder="Search students..."
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                />
              </div>

              <select
                className="form-select form-select-sm"
                style={{ width: 'auto', minWidth: 130 }}
                value={classId}
                onChange={(e) => { setClassId(e.target.value); setSectionId(''); setPage(1); }}
                aria-label="Filter by class"
              >
                <option value="">All Classes</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ width: 'auto', minWidth: 120 }}
                value={sectionId}
                onChange={(e) => { setSectionId(e.target.value); setPage(1); }}
                aria-label="Filter by section"
              >
                <option value="">All Sections</option>
                {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>

            {/* Table */}
            {students.length === 0 ? (
              <div className="my-auto py-4">
                <EmptyState
                  title="No students found"
                  hint={classes.length ? 'Try clearing your search or class filter.' : 'No students are enrolled in your assigned classes yet.'}
                  icon={Users}
                />
              </div>
            ) : (
              <div className="table-responsive flex-grow-1">
                <table className="table table-sm align-middle mb-0 ts-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Photo</th>
                      <th>Student Name</th>
                      <th>Class</th>
                      <th>Section</th>
                      <th>Status</th>
                      <th className="text-end no-print">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {students.map((st, idx) => {
                      const active = st.id === selectedId;
                      return (
                        <tr
                          key={st.id}
                          className={active ? 'ts-row-active' : ''}
                          style={{ cursor: 'pointer' }}
                          onClick={() => setSelectedId(st.id)}
                        >
                          <td className="text-muted small">{startRow + idx}</td>
                          <td><AvatarCircle src={st.photo_url} name={studentNameOf(st)} size={32} /></td>
                          <td className="fw-semibold" style={{ fontSize: '.84rem' }}>{studentNameOf(st)}</td>
                          <td className="small">{st.classes?.name || '—'}</td>
                          <td className="small">{st.sections?.name || '—'}</td>
                          <td><StatusBadge value={st.status || 'active'} /></td>
                          <td className="text-end no-print">
                            <button
                              type="button"
                              className={`btn btn-sm py-0 px-2 ${active ? 'btn-primary' : 'btn-outline-primary'}`}
                              title="View profile"
                              aria-label={`View ${studentNameOf(st)}`}
                              onClick={(e) => { e.stopPropagation(); setSelectedId(st.id); }}
                            >
                              <Eye size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-2 border-top small text-muted no-print">
              <span>Showing {startRow} to {endRow} of {total} students</span>
              <div className="d-flex align-items-center gap-1">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary py-0 px-2"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                >
                  <ChevronLeft size={14} />
                </button>
                {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => i + 1).map((pNum) => (
                  <button
                    key={pNum}
                    type="button"
                    className={`btn btn-sm py-0 px-2 ${page === pNum ? 'btn-primary' : 'btn-outline-secondary'}`}
                    onClick={() => setPage(pNum)}
                  >
                    {pNum}
                  </button>
                ))}
                {totalPages > 5 && <span className="px-1">… {totalPages}</span>}
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary py-0 px-2"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next page"
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Student Profile */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <GraduationCap size={17} /> Student Profile
            </h2>
            <div className="d-flex align-items-center gap-2 no-print">
              <button type="button" className="td-head-pill" onClick={() => window.print()}>
                <Printer size={13} /> Print Profile
              </button>
              <button type="button" className="td-head-pill" onClick={handleExportReport}>
                <Download size={13} /> Export Report
              </button>
            </div>
          </div>

          <div className="p-3 flex-grow-1 d-flex flex-column gap-3">
            {!selStudent ? (
              <div className="my-auto py-4">
                <EmptyState title="Select a student" hint="Click any student in the list to view their full profile." icon={Users} />
              </div>
            ) : (
              <>
                {/* Student ID Card Header */}
                <div className="ts-profile-top">
                  <div className="ts-id-card">
                    <div className="ts-id-photo">
                      {selStudent.photo_url
                        ? <img src={selStudent.photo_url} alt={studentNameOf(selStudent)} />
                        : <span>{initialsOf(studentNameOf(selStudent))}</span>}
                    </div>
                    <div className="mt-2">
                      <StatusBadge value={selStudent.status || 'active'} />
                    </div>
                    <div className="fw-bold small mt-1" style={{ color: '#0f172a' }}>
                      {selStudent.admission_number || '—'}
                    </div>
                    <div className="ts-barcode" aria-hidden="true" />
                  </div>

                  <div className="flex-grow-1 min-width-0">
                    <h3 className="h5 fw-bold mb-0 text-truncate" style={{ color: '#0b2554' }}>
                      {studentNameOf(selStudent)}
                    </h3>
                    <div className="small text-muted mb-2">
                      {selStudent.classes?.name || 'Class'}
                      {selStudent.sections?.name ? ` • Section ${selStudent.sections.name}` : ''}
                    </div>

                    <div className="ts-meta-grid">
                      <div><span className="text-muted">Date of Birth</span><strong>{dateOnly(selStudent.date_of_birth) || '—'}</strong></div>
                      <div><span className="text-muted">Gender</span><strong className="text-capitalize">{selStudent.gender || '—'}</strong></div>
                      <div><span className="text-muted">Phone</span><strong>{selStudent.phone || selStudent.emergency_contact || '—'}</strong></div>
                      <div><span className="text-muted">Email</span><strong className="text-truncate">{selStudent.email || '—'}</strong></div>
                      <div><span className="text-muted">Parent</span><strong>{detail?.guardian?.full_name || '—'}</strong></div>
                    </div>
                  </div>
                </div>

                {/* 5 Interactive Tabs */}
                <div className="ts-tabs no-print" role="tablist">
                  {[
                    ['academic', 'Academic Info'],
                    ['timetable', 'Timetable'],
                    ['results', 'Results'],
                    ['attendance', 'Attendance'],
                    ['progress', 'Progress'],
                  ].map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={`ts-tab-btn ${activeTab === key ? 'active' : ''}`}
                      onClick={() => setActiveTab(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {profileReq.loading && !detail ? (
                  <Spinner label="Loading student details…" />
                ) : (
                  <div className="flex-grow-1">
                    {activeTab === 'academic' && (
                      <div className="row g-2">
                        <div className="col-12 col-md-7">
                          <div className="ts-subbox h-100">
                            <div className="ts-subbox-title">Academic Information</div>
                            <div className="ts-kv-row"><span>Class</span><strong>{selStudent.classes?.name || '—'}</strong></div>
                            <div className="ts-kv-row"><span>Section</span><strong>{selStudent.sections?.name || '—'}</strong></div>
                            <div className="ts-kv-row"><span>Academic Year</span><strong>{selStudent.academic_years?.name || 'Current'}</strong></div>
                            <div className="ts-kv-row"><span>Status</span><StatusBadge value={selStudent.status || 'active'} /></div>
                          </div>
                        </div>
                        <div className="col-12 col-md-5">
                          <div className="ts-subbox h-100">
                            <div className="ts-subbox-title">Subjects</div>
                            {(detail?.subjects || []).length === 0 ? (
                              <div className="small text-muted">No class subjects listed.</div>
                            ) : (
                              <div className="d-flex flex-column gap-1">
                                {detail.subjects.map((sub, i) => (
                                  <div key={sub.id} className="d-flex align-items-center gap-2 small">
                                    <span className="rounded-circle flex-shrink-0" style={{ width: 8, height: 8, background: DOT_COLORS[i % DOT_COLORS.length] }} />
                                    <span className="text-truncate">{sub.name}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {activeTab === 'timetable' && (
                      <div className="ts-subbox">
                        <div className="ts-subbox-title">Published Class Timetable</div>
                        {(detail?.timetable || []).length === 0 ? (
                          <div className="small text-muted">No published timetable lessons for this student&apos;s class yet.</div>
                        ) : (
                          <div className="d-flex flex-column gap-1" style={{ maxHeight: 195, overflowY: 'auto' }}>
                            {detail.timetable.slice(0, 14).map((l) => (
                              <div key={l.id} className="d-flex justify-content-between align-items-center border-bottom py-1 small">
                                <span>
                                  <strong>{l.day_of_week}</strong> · P{l.period_number} ({fmtTimeHHMM(l.start_time)}–{fmtTimeHHMM(l.end_time)})
                                </span>
                                <span className="fw-semibold text-primary">{l.subjects?.name || 'Subject'}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {activeTab === 'results' && (
                      <div className="ts-subbox">
                        <div className="ts-subbox-title">Recent Marks &amp; Results</div>
                        {(detail?.results || []).length === 0 ? (
                          <div className="small text-muted">No examination marks recorded for this student yet.</div>
                        ) : (
                          <div className="table-responsive" style={{ maxHeight: 195, overflowY: 'auto' }}>
                            <table className="table table-sm mb-0 small">
                              <thead><tr><th>Subject</th><th>Exam</th><th className="text-end">Score</th></tr></thead>
                              <tbody>
                                {detail.results.map((r) => (
                                  <tr key={r.id}>
                                    <td className="fw-semibold">{r.subjects?.name || '—'}</td>
                                    <td className="text-muted">{r.examinations?.name || 'Exam'}</td>
                                    <td className="text-end fw-bold">{r.marks_obtained}/{r.maximum_marks}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {activeTab === 'attendance' && (
                      <div className="ts-subbox">
                        <div className="ts-subbox-title d-flex justify-content-between">
                          <span>Attendance Summary</span>
                          {detail?.attendance?.rate != null && (
                            <span className="badge bg-success-subtle text-success">{detail.attendance.rate}% Rate</span>
                          )}
                        </div>
                        <div className="d-flex flex-wrap gap-2 mb-2 small">
                          <span className="badge bg-success-subtle text-success">Present: {detail?.attendance?.present ?? 0}</span>
                          <span className="badge bg-danger-subtle text-danger">Absent: {detail?.attendance?.absent ?? 0}</span>
                          <span className="badge bg-warning-subtle text-warning-emphasis">Late: {detail?.attendance?.late ?? 0}</span>
                          <span className="badge bg-info-subtle text-info-emphasis">Excused: {detail?.attendance?.excused ?? 0}</span>
                        </div>
                        {(detail?.attendance?.recent || []).length === 0 ? (
                          <div className="small text-muted">No attendance records yet.</div>
                        ) : (
                          <div className="d-flex flex-column gap-1" style={{ maxHeight: 140, overflowY: 'auto' }}>
                            {detail.attendance.recent.slice(0, 6).map((a) => (
                              <div key={a.id} className="d-flex justify-content-between small border-bottom py-1">
                                <span>{dateOnly(a.attendance_date)} {a.subjects?.name ? `· ${a.subjects.name}` : ''}</span>
                                <StatusBadge value={a.attendance_status} />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {activeTab === 'progress' && (
                      <div className="ts-subbox">
                        <div className="ts-subbox-title">Academic Progress by Subject</div>
                        {(detail?.progress || []).length === 0 ? (
                          <div className="small text-muted">No subject progress metrics recorded yet.</div>
                        ) : (
                          <div className="d-flex flex-column gap-2">
                            {detail.progress.map((p) => (
                              <div key={p.name}>
                                <div className="d-flex justify-content-between small mb-1">
                                  <span className="fw-semibold">{p.name}</span>
                                  <span className="fw-bold text-primary">{p.percent}%</span>
                                </div>
                                <div className="progress" style={{ height: 7 }}>
                                  <div className="progress-bar bg-primary" style={{ width: `${Math.min(100, Math.max(0, p.percent))}%` }} />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* ============ 4. Bottom 3-Column Row: Class Performance | Recent Activity | Status Card ============ */}
      <div className="td-bottom-grid">
        {/* Class Performance */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <BarChart3 size={17} /> Class Performance
            </h2>
            <Link to="/m/marks" className="td-head-pill no-print">
              View Details <ArrowRight size={13} />
            </Link>
          </div>
          <div className="p-3 flex-grow-1 d-flex flex-column justify-content-center">
            {perfItems.length === 0 ? (
              <EmptyState title="No performance data yet" hint="Subject averages appear once marks are recorded." icon={BarChart3} />
            ) : (
              <div className="td-bars" style={{ height: 132 }} role="img" aria-label="Class performance by subject">
                {perfItems.map((p) => (
                  <div key={p.subjectId} className="td-bar-col">
                    <span className="fw-bold" style={{ fontSize: '.76rem', color: '#0b3c7c' }}>{p.percent}%</span>
                    <div className="td-bar-track" style={{ maxWidth: 42 }} title={`${p.name}: ${p.percent}% (${p.entries} marks)`}>
                      <div className="td-bar-fill" style={{ height: `${Math.max(12, p.percent)}%` }} />
                    </div>
                    <span className="text-truncate text-center" style={{ fontSize: '.72rem', color: '#334155', maxWidth: 68 }}>
                      {p.name}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Recent Activity */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <Clock size={17} /> Recent Activity
            </h2>
            <Link to="/m/attendance" className="td-head-pill no-print">
              View All <ArrowRight size={13} />
            </Link>
          </div>
          <div className="p-3 flex-grow-1 d-flex flex-column justify-content-center">
            {activityItems.length === 0 ? (
              <EmptyState title="No recent activity yet" hint="Attendance and grade updates will appear here." icon={Clock} />
            ) : (
              activityItems.map((act, idx) => (
                <div key={act.id} className="td-upcoming-item">
                  <div className="d-flex align-items-start gap-2 min-width-0">
                    <span
                      className="rounded-circle flex-shrink-0 mt-1"
                      style={{
                        width: 9, height: 9,
                        background: idx === 0 ? '#2563eb' : idx === 1 ? '#7c3aed' : '#16a34a',
                      }}
                    />
                    <div className="min-width-0">
                      <div className="fw-semibold text-truncate" style={{ fontSize: '.82rem', color: '#0f172a' }}>
                        {act.title}
                      </div>
                      <div className="text-muted" style={{ fontSize: '.73rem' }}>
                        by {teacherName}{act.subtitle ? ` · ${act.subtitle}` : ''}
                      </div>
                    </div>
                  </div>
                  <span className="small text-muted flex-shrink-0" style={{ fontSize: '.72rem' }}>
                    {relativeTime(act.at)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Status Card */}
        <div className="ts-uptodate-card">
          <div className="d-flex align-items-start gap-3">
            <div
              className="rounded-circle d-flex align-items-center justify-content-center flex-shrink-0"
              style={{ width: 42, height: 42, background: '#16a34a', color: '#fff' }}
            >
              <CheckCircle2 size={22} />
            </div>
            <div>
              <div className="fw-bold" style={{ fontSize: '1rem', color: '#0f172a' }}>
                Student information is up to date!
              </div>
              <div className="small mt-1" style={{ color: '#475569' }}>
                You can now view their timetable, results and academic progress.
              </div>
            </div>
          </div>
          <div className="d-flex justify-content-end mt-2 opacity-25" aria-hidden="true">
            <BookOpen size={46} className="text-primary" />
          </div>
        </div>
      </div>
    </div>
  );
}
