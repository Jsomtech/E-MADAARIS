/**
 * Student Attendance Portal: dedicated view for signed-in students (/m/attendance).
 * Fetches /school/me/students + /attendance/my-records; keeps Parent & Staff flows intact.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertCircle, BookOpen, Calendar, CheckCircle2, Clock, RefreshCw, Search, UserCheck, XCircle,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { EmptyState, ErrorState, Spinner, StatusBadge } from '../ui/Basics.jsx';
import {
  StudentBreadcrumb, StudentHeroBanner, StudentKpiStrip, StudentProgressDonut,
  hexToRgba, initialsOf, useStudentBrand,
} from './StudentPortalPrimitives.jsx';

const pad = (n) => String(n).padStart(2, '0');
const localDate = (offsetDays = 0) => {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const monthStart = () => `${localDate().slice(0, 7)}-01`;

export default function StudentAttendanceView({ query = {} }) {
  const { t } = useTranslation();
  const { brandColor } = useStudentBrand();

  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(localDate());
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');

  const myStudents = useApi('/school/me/students', undefined, true);
  const student = useMemo(() => {
    const rows = myStudents.data || [];
    if (query.student_id && rows.some((s) => s.id === query.student_id)) {
      return rows.find((s) => s.id === query.student_id);
    }
    return rows[0] || null;
  }, [myStudents.data, query.student_id]);

  const myRecords = useApi(
    student?.id ? '/attendance/my-records' : null,
    { student_id: student?.id, from, to },
    Boolean(student?.id),
  );

  const todayStats = myRecords.data?.today || {};
  const todayRecords = todayStats.records || [];
  const rangeSummary = myRecords.data?.range || {};
  const historyRecords = myRecords.data?.records || [];

  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase();
    return historyRecords.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (q) {
        const hay = `${r.subject || 'daily'} ${r.teacher || ''} ${r.remarks || ''} ${r.date}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [historyRecords, statusFilter, search]);

  const counts = useMemo(() => {
    const tally = { present: 0, absent: 0, late: 0, excused: 0 };
    for (const r of historyRecords) {
      if (tally[r.status] !== undefined) tally[r.status] += 1;
    }
    return tally;
  }, [historyRecords]);

  useEffect(() => {
    if (query.date) {
      setFrom(query.date);
      setTo(query.date);
    }
  }, [query.date]);

  const applyQuickRange = (preset) => {
    if (preset === 'today') {
      const today = localDate();
      setFrom(today);
      setTo(today);
    } else if (preset === 'week') {
      setFrom(localDate(-6));
      setTo(localDate());
    } else {
      setFrom(monthStart());
      setTo(localDate());
    }
  };

  const kpis = [
    {
      label: t('modules.todaysClasses', { defaultValue: "Today's Sessions" }),
      value: todayStats.classes ?? 0,
      sub: `${todayStats.present ?? 0} present today`,
      icon: BookOpen,
      color: '#2563eb',
      tint: '#eff6ff',
      iconBg: '#dbeafe',
      spark: 'M0,26 C26,22 52,18 78,20 C104,22 124,10 140,12',
    },
    {
      label: t('statuses.present', { defaultValue: 'Present' }),
      value: counts.present,
      sub: `${historyRecords.length} total sessions`,
      icon: CheckCircle2,
      color: '#16a34a',
      tint: '#ecfdf5',
      iconBg: '#dcfce7',
      spark: 'M0,28 C28,22 54,19 80,14 C106,10 124,8 140,6',
    },
    {
      label: t('modules.absentAndLate', { defaultValue: 'Absent & Late' }),
      value: counts.absent + counts.late,
      sub: `${counts.absent} absent · ${counts.late} late`,
      icon: XCircle,
      color: '#d97706',
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      spark: 'M0,24 C28,24 54,20 80,22 C106,18 124,15 140,14',
    },
    {
      label: t('modules.attendanceRate', { defaultValue: 'Attendance Rate' }),
      value: rangeSummary.rate != null ? `${rangeSummary.rate}%` : '—',
      sub: `${counts.excused} excused`,
      icon: UserCheck,
      color: brandColor,
      tint: hexToRgba(brandColor, 0.08),
      iconBg: hexToRgba(brandColor, 0.16),
      spark: 'M0,29 C30,25 58,18 84,13 C110,8 126,6 140,5',
    },
  ];

  const chips = [
    student?.classes?.name ? { label: student.classes.name } : null,
    student?.admission_number ? { label: `ID: ${student.admission_number}` } : null,
  ].filter(Boolean);

  return (
    <div className="d-grid gap-3">
      <StudentBreadcrumb current={t('modules.attendance', { defaultValue: 'Attendance' })} />

      <StudentHeroBanner
        icon={UserCheck}
        title={t('modules.myAttendanceTitle', { defaultValue: 'My Attendance Record' })}
        subtitle={t('modules.myAttendanceSub', { defaultValue: 'Track your daily class check-ins, subject attendance logs, and overall attendance rate.' })}
        badge={student?.full_name || undefined}
        chips={chips}
        brandColor={brandColor}
        actions={(
          <button
            type="button"
            className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2"
            onClick={myRecords.reload}
          >
            <RefreshCw size={14} className={myRecords.loading ? 'animate-spin' : ''} />
            <span>{t('common.refresh', { defaultValue: 'Refresh' })}</span>
          </button>
        )}
      />

      {myStudents.loading && !myStudents.data ? <Spinner label={t('common.loading')} /> : null}
      {myStudents.error ? <ErrorState error={myStudents.error} onRetry={myStudents.reload} /> : null}

      {!myStudents.loading && !student && (
        <div className="bg-white rounded-4 border p-4 shadow-xs">
          <EmptyState
            icon={AlertCircle}
            title={t('modules.noLinkedStudent', { defaultValue: 'No student profile linked yet' })}
            hint={t('modules.noLinkedStudentHint', { defaultValue: 'Ask your school administrator to link this account to your enrolment.' })}
          />
        </div>
      )}

      {student && (
        <>
          <StudentKpiStrip items={kpis} loading={myRecords.loading && !myRecords.data} idPrefix="sa" />

          {/* Today's Classes + Range Summary Donut */}
          <div className="row g-3 g-lg-4 align-items-stretch">
            <div className="col-12 col-xl-8">
              <div className="bg-white rounded-4 border overflow-hidden shadow-xs h-100 d-flex flex-column">
                <div className="px-3 py-3 border-bottom d-flex flex-wrap align-items-center justify-content-between gap-2">
                  <div className="d-flex align-items-center gap-2 fw-bold text-dark">
                    <BookOpen size={17} style={{ color: brandColor }} />
                    <span>{t('modules.todaysClasses', { defaultValue: "Today's Attendance" })}</span>
                  </div>
                  <span className="badge rounded-pill bg-light text-dark border">
                    {todayRecords.length} {t('modules.sessions', { defaultValue: 'sessions' })}
                  </span>
                </div>

                {myRecords.loading && !myRecords.data ? (
                  <div className="p-4"><Spinner label={t('common.loading')} /></div>
                ) : myRecords.error ? (
                  <div className="p-3"><ErrorState error={myRecords.error} onRetry={myRecords.reload} /></div>
                ) : todayRecords.length === 0 ? (
                  <div className="p-4 my-auto">
                    <EmptyState
                      icon={BookOpen}
                      title={t('modules.noAttendanceToday', { defaultValue: 'No attendance marked for today yet' })}
                      hint={t('modules.noAttendanceTodayHint', { defaultValue: 'As teachers take attendance during your scheduled periods, each mark appears here right away.' })}
                    />
                  </div>
                ) : (
                  <div className="table-responsive">
                    <table className="table table-hover align-middle mb-0 small">
                      <thead className="bg-light text-muted">
                        <tr>
                          <th className="ps-3">#</th>
                          <th>{t('modules.subject', { defaultValue: 'Subject' })}</th>
                          <th>{t('modules.teacher', { defaultValue: 'Teacher' })}</th>
                          <th>{t('common.status', { defaultValue: 'Status' })}</th>
                          <th className="pe-3">{t('modules.remarks', { defaultValue: 'Remarks' })}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {todayRecords.map((r, idx) => (
                          <tr key={r.id}>
                            <td className="ps-3 fw-bold text-muted">{idx + 1}</td>
                            <td>
                              <div className="fw-semibold text-dark">{r.subject || t('modules.dailyAttendance', { defaultValue: 'Daily Check-in' })}</div>
                              <div className="text-muted" style={{ fontSize: 11 }}>{r.date}</div>
                            </td>
                            <td>
                              {r.teacher ? (
                                <span className="d-inline-flex align-items-center gap-2">
                                  <span
                                    className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold overflow-hidden flex-shrink-0"
                                    style={{ width: 28, height: 28, background: hexToRgba(brandColor, 0.12), color: brandColor, fontSize: 11 }}
                                  >
                                    {r.teacher_avatar ? <img src={r.teacher_avatar} alt="" className="w-100 h-100 object-fit-cover" /> : initialsOf(r.teacher)}
                                  </span>
                                  <span className="fw-medium text-dark">{r.teacher}</span>
                                </span>
                              ) : <span className="text-muted">—</span>}
                            </td>
                            <td><StatusBadge value={r.status} /></td>
                            <td className="pe-3 text-muted">{r.remarks || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="col-12 col-xl-4">
              <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs h-100 d-flex flex-column justify-content-between">
                <div>
                  <div className="d-flex align-items-center gap-2 fw-bold text-dark mb-3">
                    <Clock size={17} style={{ color: brandColor }} />
                    <span>{t('modules.attendanceOverview', { defaultValue: 'Range Attendance Summary' })}</span>
                  </div>
                  <div className="d-flex align-items-center gap-3 mb-3">
                    <StudentProgressDonut
                      percentage={rangeSummary.rate ?? 0}
                      color={Number(rangeSummary.rate || 0) >= 85 ? '#16a34a' : Number(rangeSummary.rate || 0) >= 70 ? '#d97706' : '#dc2626'}
                      label={t('modules.rate', { defaultValue: 'Rate' })}
                    />
                    <div className="d-grid gap-2 small flex-grow-1">
                      <div className="d-flex justify-content-between">
                        <span className="text-muted">Present</span>
                        <strong className="text-success tabular-nums">{counts.present}</strong>
                      </div>
                      <div className="d-flex justify-content-between">
                        <span className="text-muted">Late</span>
                        <strong className="text-warning tabular-nums">{counts.late}</strong>
                      </div>
                      <div className="d-flex justify-content-between">
                        <span className="text-muted">Absent</span>
                        <strong className="text-danger tabular-nums">{counts.absent}</strong>
                      </div>
                      <div className="d-flex justify-content-between">
                        <span className="text-muted">Excused</span>
                        <strong className="text-secondary tabular-nums">{counts.excused}</strong>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="small text-muted border-top pt-2">
                  <Calendar size={13} className="me-1" style={{ color: brandColor }} />
                  {from} → {to} · {rangeSummary.total ?? historyRecords.length} total logs
                </div>
              </div>
            </div>
          </div>

          {/* Filterable Attendance History Table */}
          <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
              <div>
                <h2 className="h6 fw-bold mb-0 text-dark">{t('modules.attendanceHistory', { defaultValue: 'Attendance History' })}</h2>
                <div className="small text-muted">{t('modules.attendanceHistoryHint', { defaultValue: 'Filter by date range, subject, teacher, or status.' })}</div>
              </div>
              <div className="d-flex flex-wrap align-items-center gap-2">
                <div className="btn-group btn-group-sm" role="group">
                  <button type="button" className="btn btn-light border" onClick={() => applyQuickRange('today')}>Today</button>
                  <button type="button" className="btn btn-light border" onClick={() => applyQuickRange('week')}>7 Days</button>
                  <button type="button" className="btn btn-light border" onClick={() => applyQuickRange('month')}>This Month</button>
                </div>
                <input type="date" className="form-control form-control-sm" style={{ width: 136 }} value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
                <input type="date" className="form-control form-control-sm" style={{ width: 136 }} value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
              </div>
            </div>

            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
              <div className="d-flex flex-wrap gap-1">
                {[
                  ['all', `All (${historyRecords.length})`],
                  ['present', `Present (${counts.present})`],
                  ['absent', `Absent (${counts.absent})`],
                  ['late', `Late (${counts.late})`],
                  ['excused', `Excused (${counts.excused})`],
                ].map(([key, lbl]) => {
                  const active = statusFilter === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setStatusFilter(key)}
                      className={`btn btn-sm rounded-3 px-3 py-1 fw-semibold ${active ? 'text-white' : 'btn-light border'}`}
                      style={active ? { background: brandColor } : undefined}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>

              <div className="input-group input-group-sm" style={{ width: 220 }}>
                <span className="input-group-text bg-light border-end-0 text-muted"><Search size={13} /></span>
                <input
                  type="text"
                  className="form-control border-start-0"
                  placeholder="Search subject or teacher..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            </div>

            {!myRecords.loading && filteredHistory.length === 0 ? (
              <EmptyState title={t('modules.noAttendanceYet', { defaultValue: 'No attendance logs match this filter' })} />
            ) : (
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="bg-light text-muted">
                    <tr>
                      <th>{t('common.date', { defaultValue: 'Date' })}</th>
                      <th>{t('modules.subject', { defaultValue: 'Subject' })}</th>
                      <th>{t('modules.teacher', { defaultValue: 'Teacher' })}</th>
                      <th>{t('common.status', { defaultValue: 'Status' })}</th>
                      <th>{t('modules.remarks', { defaultValue: 'Remarks' })}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredHistory.map((r) => (
                      <tr key={r.id}>
                        <td className="tabular-nums fw-medium text-dark text-nowrap">{r.date}</td>
                        <td className="fw-semibold text-dark">{r.subject || t('modules.dailyAttendance', { defaultValue: 'Daily Check-in' })}</td>
                        <td>
                          {r.teacher ? (
                            <span className="d-inline-flex align-items-center gap-2">
                              <span
                                className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold overflow-hidden flex-shrink-0"
                                style={{ width: 24, height: 24, background: hexToRgba(brandColor, 0.12), color: brandColor, fontSize: 10 }}
                              >
                                {r.teacher_avatar ? <img src={r.teacher_avatar} alt="" className="w-100 h-100 object-fit-cover" /> : initialsOf(r.teacher)}
                              </span>
                              <span>{r.teacher}</span>
                            </span>
                          ) : <span className="text-muted">—</span>}
                        </td>
                        <td><StatusBadge value={r.status} /></td>
                        <td className="text-muted">{r.remarks || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
