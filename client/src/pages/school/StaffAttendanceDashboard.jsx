// Teacher & School Admin Attendance Dashboard matching E-MADAARIS design system.
// - Teacher selects the class (and optional section) they want to record attendance for.
// - Teachers can submit once per day and cannot edit submitted records until next day.
// - School Admins (and attendance.approve) can edit already-submitted attendance records.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle, ArrowRight, BarChart3, Calendar, CalendarClock, Check,
  CheckCircle2, Clock, Download, History, Info, Lock, Printer, Settings,
  ShieldCheck, Users, XCircle,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { EmptyState, ErrorState, Spinner, StatusBadge, dateOnly } from '../../components/ui/Basics.jsx';
import { SchoolIdentityRibbon } from '../../components/brand/SchoolIdentityBanner.jsx';

const pad = (n) => String(n).padStart(2, '0');
const localDate = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const monthStart = () => `${localDate().slice(0, 7)}-01`;

function initialsOf(name) {
  return String(name || 'T').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || 'T';
}

function studentNameOf(s) {
  return s?.full_name || [s?.first_name, s?.middle_name, s?.last_name].filter(Boolean).join(' ') || '—';
}

export default function StaffAttendanceDashboard({ query = {} }) {
  const { profile, can, hasRole } = useAuth();
  const teacherName = profile?.fullName || profile?.full_name || 'Teacher';
  const avatarUrl = profile?.avatarUrl || null;
  const isAdminEditor = hasRole('school_admin') || can('attendance.approve') || can('school.edit');

  const [date, setDate] = useState(query.date || query.session_date || localDate());
  const [classId, setClassId] = useState(query.class_id || '');
  const [sectionId, setSectionId] = useState('');
  const [tab, setTab] = useState('take'); // take | history | summary
  const [marks, setMarks] = useState({});
  const [saving, setSaving] = useState(false);
  const [reviewBusy, setReviewBusy] = useState('');

  const overviewReq = useApi('/attendance/overview', { date });
  const overview = overviewReq.data;

  const rosterReq = useApi(
    '/students',
    { class_id: classId, ...(sectionId ? { section_id: sectionId } : {}), pageSize: 250 },
    Boolean(classId),
  );
  const students = useMemo(() => (rosterReq.data || []).filter((s) => !sectionId || s.section_id === sectionId), [rosterReq.data, sectionId]);

  const sessionStateReq = useApi(
    '/attendance/session-state',
    { class_id: classId, ...(sectionId ? { section_id: sectionId } : {}), date },
    Boolean(classId),
  );
  const sessionState = sessionStateReq.data;

  const summaryReq = useApi(
    '/attendance/summary',
    { from: monthStart(), to: localDate(), ...(classId ? { class_id: classId } : {}) },
    Boolean(classId),
  );

  const correctionsReq = useApi('/attendance-corrections', { status: 'pending' }, isAdminEditor);

  // Sync saved marks when sessionState returns existing records for that class/date
  useEffect(() => {
    const existing = sessionState?.records || [];
    if (!existing.length) {
      setMarks({});
      return;
    }
    const next = {};
    for (const r of existing) {
      next[r.student_id] = { attendance_status: r.attendance_status, remarks: r.remarks || '' };
    }
    setMarks(next);
  }, [sessionState?.records, classId, sectionId, date]);

  const classes = overview?.classes || [];
  const sections = useMemo(() => {
    const all = overview?.sections || [];
    return classId ? all.filter((s) => s.class_id === classId) : all;
  }, [overview?.sections, classId]);

  const taken = Boolean(sessionState?.taken);
  const canEdit = sessionState ? Boolean(sessionState.canEdit) : true;
  const lockedForUser = taken && !canEdit;

  const setStatus = (sid, status) => {
    if (lockedForUser) return;
    setMarks((prev) => ({ ...prev, [sid]: { ...(prev[sid] || {}), attendance_status: status } }));
  };
  const setNote = (sid, remarks) => {
    if (lockedForUser) return;
    setMarks((prev) => ({ ...prev, [sid]: { ...(prev[sid] || {}), remarks } }));
  };

  const allSelectedPresent = students.length > 0 && students.every((s) => marks[s.id]?.attendance_status === 'present');
  const toggleSelectAllPresent = (checked) => {
    if (lockedForUser || !students.length) return;
    if (checked) {
      setMarks(Object.fromEntries(students.map((s) => [s.id, { ...(marks[s.id] || {}), attendance_status: 'present' }])));
    } else {
      setMarks({});
    }
  };

  const sheetTally = useMemo(() => {
    const counts = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const s of students) {
      const st = marks[s.id]?.attendance_status;
      if (st && counts[st] !== undefined) counts[st] += 1;
    }
    const total = counts.present + counts.absent + counts.late + counts.excused;
    const rate = total ? Number((((counts.present + counts.late) / total) * 100).toFixed(1)) : 0;
    return { ...counts, total, rate };
  }, [students, marks]);

  // Right-side summary ring uses active sheet tally when marking, else school/teacher today stats.
  const stats = overview?.stats || { totalStudents: 0, presentToday: 0, absentToday: 0, lateToday: 0, presentRate: 0, absentRate: 0, classesCount: 0 };
  const ringPresent = sheetTally.total > 0 ? sheetTally.present : stats.presentToday;
  const ringAbsent = sheetTally.total > 0 ? sheetTally.absent : stats.absentToday;
  const ringLate = sheetTally.total > 0 ? sheetTally.late : stats.lateToday;
  const ringTotal = ringPresent + ringAbsent + ringLate;
  const ringRate = ringTotal ? Number((((ringPresent + ringLate) / ringTotal) * 100).toFixed(1)) : (stats.presentRate || 0);

  const saveAttendance = async () => {
    if (!classId) {
      toast.warning('Please select a class first.');
      return;
    }
    if (lockedForUser) {
      toast.warning('Attendance already submitted today. Teachers cannot edit until tomorrow.');
      return;
    }
    const records = students
      .filter((s) => marks[s.id]?.attendance_status)
      .map((s) => ({
        student_id: s.id,
        attendance_status: marks[s.id].attendance_status,
        ...(marks[s.id].remarks ? { remarks: marks[s.id].remarks } : {}),
      }));
    if (!records.length) {
      toast.warning('Mark attendance for at least one student.');
      return;
    }
    setSaving(true);
    try {
      const res = await apiPost('/attendance/sessions', {
        class_id: classId,
        section_id: sectionId || null,
        session_date: date,
        session_type: 'daily',
        records,
      });
      toast.success(
        res?.data?.updated
          ? `Attendance updated (${res.data.saved} students).`
          : `Attendance saved (${res?.data?.saved ?? records.length} students).`,
      );
      overviewReq.reload();
      sessionStateReq.reload();
      summaryReq.reload();
    } catch (err) {
      toast.error(err.message || 'Could not save attendance.');
      if (err.status === 409) sessionStateReq.reload();
    } finally {
      setSaving(false);
    }
  };

  const reviewCorrection = async (id, action) => {
    setReviewBusy(`${id}:${action}`);
    try {
      await apiPost(`/attendance/corrections/${id}/review`, { action });
      toast.success(action === 'approve' ? 'Correction approved.' : 'Correction rejected.');
      correctionsReq.reload();
      summaryReq.reload();
      overviewReq.reload();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setReviewBusy('');
    }
  };

  const downloadCsvReport = () => {
    if (!students.length) {
      toast.info('Select a class with students to export.');
      return;
    }
    const clsName = classes.find((c) => c.id === classId)?.name || 'Class';
    const rows = [
      ['Date', 'Class', 'Admission #', 'Student Name', 'Status', 'Notes'],
      ...students.map((s) => [
        date,
        clsName,
        s.admission_number || '',
        studentNameOf(s),
        marks[s.id]?.attendance_status || 'unmarked',
        marks[s.id]?.remarks || '',
      ]),
    ];
    const csv = rows.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance-${clsName}-${date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const summaryRows = useMemo(() => {
    const map = summaryReq.data || {};
    return students
      .map((s) => ({
        id: s.id,
        name: studentNameOf(s),
        admission_number: s.admission_number,
        ...(map[s.id] || { present: 0, absent: 0, late: 0, excused: 0, total: 0, rate: null }),
      }));
  }, [summaryReq.data, students]);

  if (overviewReq.loading && !overview) return <Spinner label="Loading attendance…" />;
  if (overviewReq.error && !overview) return <ErrorState error={overviewReq.error} onRetry={overviewReq.reload} />;

  const trend = overview?.trend || [];
  const recentSessions = overview?.recentSessions || [];
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const dashPresent = ringTotal ? (ringPresent / ringTotal) * circumference : circumference * (ringRate / 100);

  return (
    <div className="teacher-dashboard">
      <SchoolIdentityRibbon sectionLabel="Attendance Management" className="mb-3" />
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
                Track and manage your class attendance.
              </div>
            </div>
          </div>

          <div className="ttm-breadcrumb no-print">
            <Link to={isAdminEditor ? '/school-admin' : '/teacher'} className="text-decoration-none text-muted">
              Dashboard
            </Link>
            <span>/</span>
            <strong>Attendance</strong>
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
            <div className="td-kpi-val">{stats.presentToday}</div>
            <div className="td-kpi-lbl">Present Today ({stats.presentRate}%)</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #fef2f2, #fee2e2)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(220, 38, 38, 0.13)', color: '#dc2626' }}>
            <XCircle size={22} />
          </div>
          <div>
            <div className="td-kpi-val">{stats.absentToday}</div>
            <div className="td-kpi-lbl">Absent Today ({stats.absentRate}%)</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #f5efff, #ece4ff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(109, 40, 217, 0.13)', color: '#6d28d9' }}>
            <Calendar size={22} />
          </div>
          <div>
            <div className="td-kpi-val">{stats.classesCount}</div>
            <div className="td-kpi-lbl">My Classes</div>
          </div>
        </div>
      </div>

      {/* ============ 3. Attendance Management (Left) + Summary & Trend (Right) ============ */}
      <div className="att-main-grid">
        {/* Left: Attendance Management */}
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <Calendar size={17} /> Attendance Management
            </h2>
            <div className="d-flex align-items-center gap-2 flex-wrap no-print">
              <input
                type="date"
                className="form-control form-control-sm"
                style={{ width: 'auto' }}
                value={date}
                max={localDate()}
                onChange={(e) => setDate(e.target.value)}
                aria-label="Attendance date"
              />
              <select
                className="form-select form-select-sm"
                style={{ width: 'auto', minWidth: 145 }}
                value={classId}
                onChange={(e) => { setClassId(e.target.value); setSectionId(''); }}
                aria-label="Select class"
              >
                <option value="">Select Class…</option>
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
              <select
                className="form-select form-select-sm"
                style={{ width: 'auto', minWidth: 110 }}
                value={sectionId}
                onChange={(e) => setSectionId(e.target.value)}
                aria-label="Select section"
                disabled={!classId}
              >
                <option value="">All Sections</option>
                {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <button type="button" className="td-head-pill" onClick={() => setTab('summary')}>
                <BarChart3 size={13} /> View Report
              </button>
            </div>
          </div>

          <div className="p-3 d-flex flex-column gap-3 flex-grow-1">
            {/* Tabs */}
            <div className="d-flex flex-wrap gap-2 no-print">
              <button
                type="button"
                className={`att-tab-pill ${tab === 'take' ? 'active' : ''}`}
                onClick={() => setTab('take')}
              >
                <CheckCircle2 size={14} /> Take Attendance
              </button>
              <button
                type="button"
                className={`att-tab-pill ${tab === 'history' ? 'active' : ''}`}
                onClick={() => setTab('history')}
              >
                <History size={14} /> Attendance History
              </button>
              <button
                type="button"
                className={`att-tab-pill ${tab === 'summary' ? 'active' : ''}`}
                onClick={() => setTab('summary')}
              >
                <BarChart3 size={14} /> Summary
              </button>
            </div>

            {tab === 'take' && (
              <>
                {!classId ? (
                  <div className="my-auto py-4">
                    <EmptyState
                      title="Select a class to record attendance"
                      hint="Choose the class you want to take attendance for from the dropdown above."
                      icon={Users}
                    />
                  </div>
                ) : (
                  <>
                    {/* Status / Lock Banner */}
                    {lockedForUser ? (
                      <div className="alert alert-warning d-flex align-items-center gap-2 py-2 px-3 mb-0 small">
                        <Lock size={16} className="flex-shrink-0" />
                        <span>
                          <strong>Submitted &amp; Locked:</strong> Attendance for this class on <strong>{date}</strong> has already been submitted.
                          Teachers cannot edit it until tomorrow. Contact your School Admin if a change is required.
                        </span>
                      </div>
                    ) : taken && canEdit ? (
                      <div className="alert alert-info d-flex align-items-center gap-2 py-2 px-3 mb-0 small">
                        <ShieldCheck size={16} className="flex-shrink-0" />
                        <span>
                          <strong>Admin Edit Mode:</strong> Attendance was already submitted on <strong>{date}</strong>
                          {sessionState?.session?.taken_by ? ` by ${sessionState.session.taken_by}` : ''}. You can update and save changes below.
                        </span>
                      </div>
                    ) : (
                      <div className="att-info-bar small">
                        <Info size={15} className="text-primary flex-shrink-0" />
                        <span>Please mark attendance for all students in this class for {date === localDate() ? 'today' : date}.</span>
                      </div>
                    )}

                    {rosterReq.loading && !students.length ? (
                      <Spinner label="Loading class roster…" />
                    ) : students.length === 0 ? (
                      <EmptyState title="No students in this class/section" icon={Users} />
                    ) : (
                      <>
                        <div className="table-responsive flex-grow-1">
                          <table className="table table-sm align-middle mb-0 ts-table">
                            <thead>
                              <tr>
                                <th>#</th>
                                <th>Photo</th>
                                <th>Student Name</th>
                                <th>Status</th>
                                <th>Notes</th>
                              </tr>
                            </thead>
                            <tbody>
                              {students.map((st, idx) => {
                                const curStatus = marks[st.id]?.attendance_status || '';
                                return (
                                  <tr key={st.id}>
                                    <td className="text-muted small">{idx + 1}</td>
                                    <td>
                                      <span className="ts-mini-avatar" style={{ width: 32, height: 32 }}>
                                        {st.photo_url ? <img src={st.photo_url} alt="" /> : initialsOf(studentNameOf(st))}
                                      </span>
                                    </td>
                                    <td>
                                      <div className="fw-semibold" style={{ fontSize: '.84rem' }}>{studentNameOf(st)}</div>
                                      <div className="text-muted" style={{ fontSize: '.7rem' }}>{st.admission_number}</div>
                                    </td>
                                    <td>
                                      <div className="d-flex flex-wrap gap-1">
                                        {[
                                          ['present', 'Present', 'att-pill-present'],
                                          ['absent', 'Absent', 'att-pill-absent'],
                                          ['late', 'Late', 'att-pill-late'],
                                        ].map(([val, label, cls]) => (
                                          <button
                                            key={val}
                                            type="button"
                                            disabled={lockedForUser}
                                            className={`att-status-btn ${cls} ${curStatus === val ? 'active' : ''}`}
                                            onClick={() => setStatus(st.id, val)}
                                          >
                                            {label}
                                          </button>
                                        ))}
                                      </div>
                                    </td>
                                    <td style={{ minWidth: 140 }}>
                                      <input
                                        type="text"
                                        className="form-control form-control-sm"
                                        placeholder="Optional note..."
                                        disabled={lockedForUser}
                                        value={marks[st.id]?.remarks || ''}
                                        onChange={(e) => setNote(st.id, e.target.value)}
                                      />
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-2 border-top no-print">
                          <label className="form-check-label d-inline-flex align-items-center gap-2 small fw-semibold" style={{ cursor: lockedForUser ? 'not-allowed' : 'pointer' }}>
                            <input
                              type="checkbox"
                              className="form-check-input mt-0"
                              checked={allSelectedPresent}
                              disabled={lockedForUser}
                              onChange={(e) => toggleSelectAllPresent(e.target.checked)}
                            />
                            Select All (Present)
                          </label>

                          <button
                            type="button"
                            className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1 px-3"
                            disabled={saving || lockedForUser || sessionStateReq.loading}
                            onClick={saveAttendance}
                          >
                            {lockedForUser ? <Lock size={14} /> : <Check size={14} />}
                            {lockedForUser
                              ? 'Submitted Today'
                              : taken && canEdit
                                ? (saving ? 'Updating…' : 'Update Attendance')
                                : (saving ? 'Saving…' : 'Save Attendance')}
                          </button>
                        </div>
                      </>
                    )}
                  </>
                )}
              </>
            )}

            {tab === 'history' && (
              <div className="d-flex flex-column gap-3">
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0 ts-table">
                    <thead><tr><th>Date</th><th>Class</th><th>Present</th><th>Absent</th><th>Late</th></tr></thead>
                    <tbody>
                      {recentSessions.length === 0 ? (
                        <tr><td colSpan={5} className="text-center text-muted py-3 small">No attendance sessions recorded yet.</td></tr>
                      ) : recentSessions.map((r) => (
                        <tr key={r.id}>
                          <td className="small">{dateOnly(r.date)}</td>
                          <td className="small fw-semibold">{r.className}</td>
                          <td className="small text-success fw-semibold">{r.present}</td>
                          <td className="small text-danger fw-semibold">{r.absent}</td>
                          <td className="small text-warning-emphasis fw-semibold">{r.late}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {isAdminEditor && (correctionsReq.data || []).length > 0 && (
                  <div className="ts-subbox">
                    <div className="ts-subbox-title">Pending Correction Requests</div>
                    {correctionsReq.data.map((c) => (
                      <div key={c.id} className="d-flex justify-content-between align-items-center border-bottom py-2 small gap-2">
                        <div>
                          <StatusBadge value={c.original_status} /> → <StatusBadge value={c.requested_status} />
                          <span className="text-muted ms-2">{c.reason}</span>
                        </div>
                        <div className="d-flex gap-1">
                          <button type="button" className="btn btn-sm btn-outline-success py-0" disabled={Boolean(reviewBusy)} onClick={() => reviewCorrection(c.id, 'approve')}>Approve</button>
                          <button type="button" className="btn btn-sm btn-outline-danger py-0" disabled={Boolean(reviewBusy)} onClick={() => reviewCorrection(c.id, 'reject')}>Reject</button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'summary' && (
              !classId ? (
                <EmptyState title="Select a class to view summary" icon={BarChart3} />
              ) : (
                <div className="table-responsive">
                  <table className="table table-sm align-middle mb-0 ts-table">
                    <thead><tr><th>Student</th><th>Present</th><th>Absent</th><th>Late</th><th>Rate</th></tr></thead>
                    <tbody>
                      {summaryRows.map((r) => (
                        <tr key={r.id}>
                          <td className="small fw-semibold">{r.name}</td>
                          <td className="small text-success">{r.present}</td>
                          <td className="small text-danger">{r.absent}</td>
                          <td className="small text-warning-emphasis">{r.late}</td>
                          <td className="small fw-bold">{r.rate != null ? `${r.rate}%` : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            )}
          </div>
        </div>

        {/* Right Column: Class Attendance Summary Donut + Attendance Trend */}
        <div className="d-flex flex-column gap-3">
          <div className="td-card">
            <div className="td-navy-head">
              <h2 className="td-navy-title">Class Attendance Summary</h2>
            </div>
            <div className="p-3 d-flex align-items-center justify-content-around gap-3 flex-wrap">
              <div className="position-relative d-flex align-items-center justify-content-center" style={{ width: 128, height: 128 }}>
                <svg width="128" height="128" viewBox="0 0 128 128">
                  <circle cx="64" cy="64" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="14" />
                  <circle
                    cx="64" cy="64" r={radius} fill="none" stroke="#16a34a" strokeWidth="14"
                    strokeDasharray={`${Math.max(0, dashPresent)} ${circumference}`}
                    strokeLinecap="round" transform="rotate(-90 64 64)"
                  />
                </svg>
                <div className="position-absolute text-center">
                  <div className="fw-bold" style={{ fontSize: '1.15rem', color: '#0f172a' }}>{ringRate}%</div>
                  <div className="text-muted" style={{ fontSize: '.72rem' }}>Present</div>
                </div>
              </div>

              <div className="d-flex flex-column gap-2 small" style={{ minWidth: 120 }}>
                <div className="d-flex justify-content-between align-items-center gap-3">
                  <span className="d-inline-flex align-items-center gap-2"><span className="rounded-circle" style={{ width: 9, height: 9, background: '#16a34a' }} /> Present</span>
                  <strong>{ringPresent}</strong>
                </div>
                <div className="d-flex justify-content-between align-items-center gap-3">
                  <span className="d-inline-flex align-items-center gap-2"><span className="rounded-circle" style={{ width: 9, height: 9, background: '#dc2626' }} /> Absent</span>
                  <strong>{ringAbsent}</strong>
                </div>
                <div className="d-flex justify-content-between align-items-center gap-3">
                  <span className="d-inline-flex align-items-center gap-2"><span className="rounded-circle" style={{ width: 9, height: 9, background: '#f59e0b' }} /> Late</span>
                  <strong>{ringLate}</strong>
                </div>
              </div>
            </div>
          </div>

          <div className="td-card flex-grow-1">
            <div className="td-navy-head">
              <h2 className="td-navy-title">Attendance Trend</h2>
            </div>
            <div className="p-3 flex-grow-1 d-flex flex-column justify-content-center">
              {trend.length === 0 ? (
                <EmptyState title="No trend data yet" hint="Trend populates as daily sessions are saved." icon={BarChart3} />
              ) : (
                <div className="td-bars" style={{ height: 120 }}>
                  {trend.map((pt) => (
                    <div key={pt.date} className="td-bar-col">
                      <span className="fw-semibold" style={{ fontSize: '.74rem', color: '#1d4ed8' }}>{pt.rate}%</span>
                      <div className="td-bar-track" style={{ maxWidth: 34 }} title={`${pt.date}: ${pt.rate}%`}>
                        <div className="td-bar-fill" style={{ height: `${Math.max(10, pt.rate)}%` }} />
                      </div>
                      <span className="small text-muted" style={{ fontSize: '.72rem' }}>{pt.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ============ 4. Bottom Row: Recent Attendance Records + Quick Actions ============ */}
      <div className="att-bottom-grid">
        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <Clock size={17} /> Recent Attendance Records
            </h2>
            <button type="button" className="td-head-pill no-print" onClick={() => setTab('history')}>
              View All <ArrowRight size={13} />
            </button>
          </div>
          <div className="p-3">
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0 ts-table">
                <thead><tr><th>Date</th><th>Class</th><th>Present</th><th>Absent</th><th>Late</th></tr></thead>
                <tbody>
                  {recentSessions.length === 0 ? (
                    <tr><td colSpan={5} className="text-center text-muted py-3 small">No attendance sessions recorded yet.</td></tr>
                  ) : recentSessions.slice(0, 4).map((r) => (
                    <tr key={r.id}>
                      <td className="small">{dateOnly(r.date)}</td>
                      <td className="small fw-semibold">{r.className}</td>
                      <td className="small text-success fw-semibold">{r.present}</td>
                      <td className="small text-danger fw-semibold">{r.absent}</td>
                      <td className="small text-warning-emphasis fw-semibold">{r.late}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="td-card">
          <div className="td-navy-head">
            <h2 className="td-navy-title">
              <Clock size={17} /> Quick Actions
            </h2>
          </div>
          <div className="p-3 att-quick-grid no-print">
            <Link to="/m/timetable-entries" className="att-quick-btn" style={{ background: '#eff6ff', color: '#1d4ed8' }}>
              <CalendarClock size={17} /> View Timetable
            </Link>
            <button type="button" className="att-quick-btn" style={{ background: '#ecfdf5', color: '#15803d' }} onClick={downloadCsvReport}>
              <Download size={17} /> Download Report
            </button>
            <button type="button" className="att-quick-btn" style={{ background: '#f5f3ff', color: '#6d28d9' }} onClick={() => window.print()}>
              <Printer size={17} /> Print Sheet
            </button>
            <Link
              to={isAdminEditor ? '/school/settings' : '/m/students'}
              className="att-quick-btn"
              style={{ background: '#fff7ed', color: '#c2410c' }}
            >
              {isAdminEditor ? <Settings size={17} /> : <Users size={17} />}
              {isAdminEditor ? 'Manage Settings' : 'My Students'}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
