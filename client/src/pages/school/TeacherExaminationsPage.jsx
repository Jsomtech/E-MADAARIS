// Teacher Examinations Dashboard matching E-MADAARIS design system.
// Uses the teacher's scoped marks workflow sheets from /examinations/workflow/teacher/overview.
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, Award, BarChart3, Calendar, CheckCircle2, ClipboardCheck,
  Clock, Eye, FileText, GraduationCap, Lightbulb, List, Pencil, Send,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { EmptyState, ErrorState, Spinner, dateOnly } from '../../components/ui/Basics.jsx';
import { SchoolIdentityRibbon } from '../../components/brand/SchoolIdentityBanner.jsx';
import { Modal } from '../../components/ui/Modal.jsx';

const SUBMITTED_STATES = new Set(['submitted', 'under_review', 'resubmitted']);
const APPROVED_STATES = new Set(['approved', 'published']);

function statusBadge(status) {
  if (status === 'approved' || status === 'published') {
    return { label: status === 'published' ? 'Published' : 'Approved', bg: '#dcfce7', color: '#15803d', bar: '#16a34a' };
  }
  if (SUBMITTED_STATES.has(status)) {
    return { label: 'Submitted', bg: '#dcfce7', color: '#15803d', bar: '#16a34a' };
  }
  if (status === 'correction_requested' || status === 'reopened') {
    return { label: 'Correction Requested', bg: '#ffedd5', color: '#c2410c', bar: '#f59e0b' };
  }
  if (status === 'draft') {
    return { label: 'Draft', bg: '#e0e7ff', color: '#4338ca', bar: '#4f46e5' };
  }
  return { label: 'Pending', bg: '#f1f5f9', color: '#475569', bar: '#94a3b8' };
}

function actionFor(status) {
  if (status === 'draft' || status === 'not_started') return { label: status === 'draft' ? 'Continue' : 'Start', kind: 'primary', icon: Pencil };
  if (status === 'correction_requested' || status === 'reopened') return { label: 'Edit', kind: 'outline', icon: Pencil };
  return { label: 'View', kind: 'outline', icon: Eye };
}

function daysUntilBadge(iso) {
  if (!iso) return null;
  const target = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((target - today) / 86400000);
  if (diff === 0) return { label: 'Today', bg: '#dcfce7', color: '#15803d' };
  if (diff === 1) return { label: 'Tomorrow', bg: '#e0f2fe', color: '#0369a1' };
  if (diff > 1 && diff <= 14) return { label: `In ${diff} days`, bg: '#e0f2fe', color: '#0369a1' };
  if (diff < 0) return { label: 'Past due', bg: '#fee2e2', color: '#b91c1c' };
  return { label: dateOnly(iso), bg: '#f1f5f9', color: '#475569' };
}

function monthDayParts(iso) {
  if (!iso) return { mon: 'EXAM', day: '—' };
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return { mon: 'EXAM', day: '—' };
  return {
    mon: d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
    day: String(d.getDate()).padStart(2, '0'),
  };
}

export default function TeacherExaminationsPage() {
  const overviewReq = useApi('/examinations/workflow/teacher/overview', undefined, true);
  const sheets = useMemo(() => overviewReq.data?.sheets || [], [overviewReq.data?.sheets]);

  const [statusFilter, setStatusFilter] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [guidelinesOpen, setGuidelinesOpen] = useState(false);

  const stats = useMemo(() => {
    const total = sheets.length;
    const submitted = sheets.filter((s) => SUBMITTED_STATES.has(s.status)).length;
    const approved = sheets.filter((s) => APPROVED_STATES.has(s.status)).length;
    const pending = Math.max(0, total - submitted - approved);
    const completed = submitted + approved;
    const pct = total ? Math.round((completed / total) * 100) : 0;
    return { total, submitted, pending, approved, completed, pct };
  }, [sheets]);

  const filtered = useMemo(() => (
    statusFilter ? sheets.filter((s) => s.status === statusFilter) : sheets
  ), [sheets, statusFilter]);

  const shownRows = showAll ? filtered : filtered.slice(0, 6);

  const upcoming = useMemo(() => (
    sheets
      .filter((s) => s.submission_deadline)
      .sort((a, b) => String(a.submission_deadline).localeCompare(String(b.submission_deadline)))
      .slice(0, 4)
  ), [sheets]);

  if (overviewReq.loading && !overviewReq.data) return <Spinner label="Loading your examinations…" />;
  if (overviewReq.error && !overviewReq.data) return <ErrorState error={overviewReq.error} onRetry={overviewReq.reload} />;

  const radius = 44;
  const circ = 2 * Math.PI * radius;
  const dashComp = (stats.pct / 100) * circ;

  return (
    <div className="teacher-dashboard">
      <SchoolIdentityRibbon sectionLabel="Examinations & Marks" className="mb-3" />
      {/* ============ 1. Breadcrumb & Lavender Hero Banner ============ */}
      <div className="ttm-breadcrumb small text-muted no-print">
        <Link to="/teacher" className="text-decoration-none text-muted">Dashboard</Link>
        <span>›</span>
        <strong>Examinations</strong>
      </div>

      <div className="tx-hero">
        <div className="d-flex align-items-center gap-3 min-width-0">
          <div className="tx-hero-ico"><GraduationCap size={26} /></div>
          <div className="min-width-0">
            <h1 className="h3 fw-bold mb-0" style={{ color: '#0b2554' }}>Examinations</h1>
            <div className="small mt-1" style={{ color: '#475569' }}>
              View and manage your examinations and submit results
            </div>
          </div>
        </div>
        <div className="d-none d-md-flex align-items-center gap-2 opacity-75" aria-hidden="true">
          <ClipboardCheck size={46} style={{ color: '#6366f1' }} />
          <Award size={36} style={{ color: '#f59e0b' }} />
        </div>
      </div>

      {/* ============ 2. 4 KPI Summary Cards ============ */}
      <div className="ts-kpi-grid">
        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #eef5ff, #e4efff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(37, 99, 235, 0.14)', color: '#1d4ed8' }}>
            <FileText size={21} />
          </div>
          <div>
            <div className="td-kpi-lbl">Total Examinations Assigned</div>
            <div className="td-kpi-val">{stats.total}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #ecfdf5, #dff9ec)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(22, 163, 74, 0.14)', color: '#15803d' }}>
            <Send size={21} />
          </div>
          <div>
            <div className="td-kpi-lbl">Submitted Results</div>
            <div className="td-kpi-val">{stats.submitted}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #fff7ed, #ffedd5)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(217, 119, 6, 0.14)', color: '#d97706' }}>
            <Clock size={21} />
          </div>
          <div>
            <div className="td-kpi-lbl">Pending Submission</div>
            <div className="td-kpi-val">{stats.pending}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #f5efff, #ece4ff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(79, 70, 229, 0.14)', color: '#4f46e5' }}>
            <CheckCircle2 size={21} />
          </div>
          <div>
            <div className="td-kpi-lbl">Approved Results</div>
            <div className="td-kpi-val">{stats.approved}</div>
          </div>
        </div>
      </div>

      {/* ============ 3. My Examinations Table (Left) + Quick Guide & Status (Right) ============ */}
      <div className="tx-main-grid">
        <div className="tm-card p-3 d-flex flex-column">
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
            <div className="fw-bold d-flex align-items-center gap-2" style={{ color: '#0b2554', fontSize: '1.02rem' }}>
              <List size={18} className="text-primary" /> My Examinations
            </div>
            <div className="d-flex align-items-center gap-2 no-print">
              <select
                className="form-select form-select-sm"
                style={{ width: 'auto' }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter examination status"
              >
                <option value="">All Statuses</option>
                <option value="not_started">Pending</option>
                <option value="draft">Draft</option>
                <option value="submitted">Submitted</option>
                <option value="approved">Approved</option>
                <option value="correction_requested">Correction Requested</option>
              </select>
              <button
                type="button"
                className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
                style={{ background: '#4f46e5', borderColor: '#4f46e5' }}
                onClick={() => setShowAll((s) => !s)}
              >
                {showAll ? 'Show Top' : 'View All'} <ArrowRight size={13} />
              </button>
            </div>
          </div>

          {shownRows.length === 0 ? (
            <div className="my-auto py-4">
              <EmptyState
                title="No examinations assigned yet"
                hint="Assigned examinations for your classes and subjects will appear here."
                icon={GraduationCap}
              />
            </div>
          ) : (
            <div className="table-responsive flex-grow-1">
              <table className="table table-sm align-middle mb-0 tm-table">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Examination</th>
                    <th>Class</th>
                    <th>Subject</th>
                    <th>Deadline</th>
                    <th>Status</th>
                    <th style={{ minWidth: 115 }}>Progress</th>
                    <th className="text-end no-print">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shownRows.map((row, idx) => {
                    const st = statusBadge(row.status);
                    const act = actionFor(row.status);
                    const ActIcon = act.icon;
                    const pct = Math.round(row.summary?.completion_percent ?? (SUBMITTED_STATES.has(row.status) || APPROVED_STATES.has(row.status) ? 100 : 0));
                    return (
                      <tr key={row.id}>
                        <td className="text-muted small">{idx + 1}</td>
                        <td>
                          <div className="fw-semibold" style={{ fontSize: '.85rem', color: '#0f172a' }}>{row.examination_name}</div>
                          {row.academic_year_name && <div className="text-muted" style={{ fontSize: '.72rem' }}>({row.academic_year_name})</div>}
                        </td>
                        <td className="small">{row.class_name}{row.section_name ? ` ${row.section_name}` : ''}</td>
                        <td className="small">{row.subject_name}</td>
                        <td className="small text-muted text-nowrap">
                          <Calendar size={12} className="me-1" />{row.submission_deadline ? dateOnly(row.submission_deadline) : '—'}
                        </td>
                        <td>
                          <span className="badge rounded-pill px-2 py-1" style={{ background: st.bg, color: st.color, fontWeight: 600 }}>
                            {st.label}
                          </span>
                        </td>
                        <td>
                          <div className="small fw-semibold mb-1" style={{ fontSize: '.74rem' }}>{pct}%</div>
                          <div className="progress" style={{ height: 6 }}>
                            <div className="progress-bar" style={{ width: `${pct}%`, background: st.bar }} />
                          </div>
                        </td>
                        <td className="text-end no-print">
                          <Link
                            to={`/m/marks?sheet=${row.id}`}
                            className={`btn btn-sm d-inline-flex align-items-center gap-1 ${act.kind === 'primary' ? 'btn-primary' : 'btn-outline-secondary'}`}
                            style={act.kind === 'primary' ? { background: '#4f46e5', borderColor: '#4f46e5' } : undefined}
                          >
                            <ActIcon size={13} /> {act.label}
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Stack: Quick Guide + Examination Status Donut */}
        <div className="d-flex flex-column gap-3">
          <div className="td-card">
            <div className="td-navy-head">
              <h2 className="td-navy-title">
                <Lightbulb size={16} style={{ color: '#fde047' }} /> Quick Guide
              </h2>
            </div>
            <div className="p-3 small d-flex flex-column gap-2">
              <div>1. Enter marks for your assigned classes and subjects.</div>
              <div>2. Save as Draft if not finished.</div>
              <div>3. Submit results to the Exam Officer before the deadline.</div>
              <button
                type="button"
                className="btn btn-primary btn-sm mt-2 d-inline-flex align-items-center justify-content-center gap-1"
                style={{ background: '#4f46e5', borderColor: '#4f46e5' }}
                onClick={() => setGuidelinesOpen(true)}
              >
                View Guidelines <ArrowRight size={13} />
              </button>
            </div>
          </div>

          <div className="tm-card p-3 flex-grow-1 d-flex flex-column justify-content-center">
            <div className="fw-bold mb-3" style={{ color: '#0b2554' }}>Examination Status</div>
            <div className="d-flex align-items-center justify-content-around gap-3 flex-wrap">
              <div className="position-relative d-flex align-items-center justify-content-center" style={{ width: 112, height: 112 }}>
                <svg width="112" height="112" viewBox="0 0 112 112">
                  <circle cx="56" cy="56" r={radius} fill="none" stroke="#f59e0b" strokeWidth="12" opacity="0.85" />
                  <circle
                    cx="56" cy="56" r={radius} fill="none" stroke="#4f46e5" strokeWidth="12"
                    strokeDasharray={`${dashComp} ${circ}`} strokeLinecap="round" transform="rotate(-90 56 56)"
                  />
                </svg>
                <div className="position-absolute text-center">
                  <div className="fw-bold" style={{ fontSize: '1.05rem', color: '#0f172a' }}>{stats.pct}%</div>
                  <div className="text-muted" style={{ fontSize: '.66rem' }}>Completed</div>
                </div>
              </div>

              <div className="d-flex flex-column gap-2 small">
                <div className="d-flex align-items-center gap-2">
                  <span className="rounded-circle" style={{ width: 9, height: 9, background: '#4f46e5' }} />
                  <span>Completed</span>
                  <strong className="ms-1">{stats.completed}</strong>
                </div>
                <div className="d-flex align-items-center gap-2">
                  <span className="rounded-circle" style={{ width: 9, height: 9, background: '#f59e0b' }} />
                  <span>Pending</span>
                  <strong className="ms-1">{stats.pending}</strong>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ============ 4. Bottom Row: Upcoming Examinations + My Marks Submission Progress ============ */}
      <div className="tx-bottom-grid">
        <div className="tm-card p-3">
          <div className="d-flex justify-content-between align-items-center mb-3">
            <div className="fw-bold d-flex align-items-center gap-2" style={{ color: '#0b2554' }}>
              <Calendar size={16} className="text-primary" /> Upcoming Examinations
            </div>
            <Link to="/m/marks" className="small text-decoration-none d-inline-flex align-items-center gap-1">
              Open Marks <ArrowRight size={12} />
            </Link>
          </div>
          {upcoming.length === 0 ? (
            <EmptyState title="No upcoming deadlines" hint="Scheduled exam deadlines will appear here." icon={Calendar} />
          ) : (
            <div className="d-flex flex-column gap-2">
              {upcoming.map((u) => {
                const md = monthDayParts(u.submission_deadline);
                const badge = daysUntilBadge(u.submission_deadline);
                return (
                  <Link key={u.id} to={`/m/marks?sheet=${u.id}`} className="tx-upcoming-card">
                    <div className="tx-date-box">
                      <div style={{ fontSize: '.65rem', fontWeight: 700, color: '#4f46e5' }}>{md.mon}</div>
                      <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#0b2554', lineHeight: 1.1 }}>{md.day}</div>
                    </div>
                    <div className="flex-grow-1 min-width-0">
                      <div className="fw-bold text-truncate" style={{ fontSize: '.86rem', color: '#0f172a' }}>{u.examination_name}</div>
                      <div className="small text-muted text-truncate">
                        {u.class_name} • {u.subject_name}
                      </div>
                    </div>
                    {badge && (
                      <span className="badge rounded-pill px-2 py-1 flex-shrink-0" style={{ background: badge.bg, color: badge.color }}>
                        {badge.label}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>
          )}
        </div>

        <div className="tm-card p-3">
          <div className="fw-bold d-flex align-items-center gap-2 mb-3" style={{ color: '#0b2554' }}>
            <BarChart3 size={16} className="text-primary" /> My Marks Submission Progress
          </div>
          {sheets.length === 0 ? (
            <EmptyState title="No sheets to track yet" icon={BarChart3} />
          ) : (
            <div className="d-flex flex-column gap-3">
              {sheets.slice(0, 5).map((s) => {
                const st = statusBadge(s.status);
                const pct = Math.round(s.summary?.completion_percent ?? (SUBMITTED_STATES.has(s.status) || APPROVED_STATES.has(s.status) ? 100 : 0));
                const done = pct >= 100 || SUBMITTED_STATES.has(s.status) || APPROVED_STATES.has(s.status);
                return (
                  <Link key={s.id} to={`/m/marks?sheet=${s.id}`} className="d-flex align-items-center gap-3 text-decoration-none text-reset">
                    <div className="small fw-semibold text-truncate" style={{ width: 175 }}>
                      {s.subject_name} <span className="text-muted fw-normal">({s.class_name})</span>
                    </div>
                    <div className="progress flex-grow-1" style={{ height: 8 }}>
                      <div className="progress-bar" style={{ width: `${pct}%`, background: done ? '#4f46e5' : st.bar }} />
                    </div>
                    <span className="small fw-bold" style={{ width: 38, textAlign: 'right' }}>{pct}%</span>
                    {done
                      ? <CheckCircle2 size={16} className="text-success flex-shrink-0" />
                      : <Clock size={16} className="text-warning flex-shrink-0" />}
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Guidelines Modal */}
      <Modal open={guidelinesOpen} onClose={() => setGuidelinesOpen(false)} title="Examination & Marks Submission Guidelines">
        <ul className="small mb-0 ps-3 d-flex flex-column gap-2">
          <li>You can only enter marks for classes and subjects assigned to you.</li>
          <li>Use <strong>Save All Marks</strong> to save work in progress as a Draft anytime before submission.</li>
          <li>Once complete, click <strong>Submit to Exam Officer</strong>. Submitted sheets are locked while the Exam Officer reviews them.</li>
          <li>The <strong>Exam Officer</strong> decides approval, correction requests, and final result publication.</li>
        </ul>
      </Modal>
    </div>
  );
}
