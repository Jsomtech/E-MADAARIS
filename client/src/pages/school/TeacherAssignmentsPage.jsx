// Teacher Assignments Dashboard matching E-MADAARIS design system.
// Uses /school/teacher/assignments (real assignments + submissions) and /assignments CRUD.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle, ArrowRight, BookOpen, Calendar, CheckCircle2, ChevronLeft,
  ChevronRight, ClipboardList, Clock, Code2, Eye, FlaskConical, Lightbulb,
  MoreHorizontal, Palette, Pencil, Plus, Send, Trash2,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiDelete, apiPatch, apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { EmptyState, ErrorState, Spinner, dateOnly } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';

const PAGE_SIZE = 6;

function initialsOf(name) {
  return String(name || 'S').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || 'S';
}

function subjectIcon(name = '') {
  const s = String(name).toLowerCase();
  if (/chem|bio|phys|sci/.test(s)) return { Icon: FlaskConical, bg: '#e0f2fe', color: '#0284c7' };
  if (/ict|comp|tech|code/.test(s)) return { Icon: Code2, bg: '#dcfce7', color: '#15803d' };
  if (/art|draw|design/.test(s)) return { Icon: Palette, bg: '#fef3c7', color: '#d97706' };
  if (/eng|som|arab|hist|read/.test(s)) return { Icon: BookOpen, bg: '#e0e7ff', color: '#4338ca' };
  return { Icon: ClipboardList, bg: '#ede9fe', color: '#5b21b6' };
}

function computeStatus(a) {
  if (a.status === 'closed' || a.status === 'archived') return 'completed';
  if (!a.due_date) return 'active';
  const due = new Date(a.due_date);
  const now = new Date();
  if (Number.isNaN(due.getTime())) return 'active';
  if (due < now) return 'overdue';
  const diffDays = (due - now) / 86400000;
  if (diffDays > 14) return 'upcoming';
  return 'active';
}

function statusChip(kind) {
  if (kind === 'overdue') return { label: 'Overdue', bg: '#fee2e2', color: '#b91c1c' };
  if (kind === 'completed') return { label: 'Completed', bg: '#dcfce7', color: '#15803d' };
  if (kind === 'upcoming') return { label: 'Upcoming', bg: '#dbeafe', color: '#1d4ed8' };
  return { label: 'Active', bg: '#dcfce7', color: '#15803d' };
}

export default function TeacherAssignmentsPage() {
  const { canAny } = useAuth();
  const canWrite = canAny(['learning.create', 'learning.edit', 'learning.manage']);

  const req = useApi('/school/teacher/assignments');
  const rawAssignments = useMemo(() => req.data?.assignments || [], [req.data?.assignments]);
  const recentSubs = useMemo(() => req.data?.recentSubmissions || [], [req.data?.recentSubmissions]);
  const teaching = req.data?.teaching || { classes: [], assignments: [] };

  const [filterTab, setFilterTab] = useState('all'); // all | active | overdue | completed
  const [range, setRange] = useState('all'); // all | week | month
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState('');
  const [menuOpenId, setMenuOpenId] = useState('');

  const [formModal, setFormModal] = useState(null); // null | { mode: 'create'|'edit', row? }
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [tipsOpen, setTipsOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  const enriched = useMemo(() => rawAssignments.map((a) => ({
    ...a,
    _state: computeStatus(a),
  })), [rawAssignments]);

  const counts = useMemo(() => {
    const active = enriched.filter((a) => a._state === 'active' || a._state === 'upcoming').length;
    const overdue = enriched.filter((a) => a._state === 'overdue').length;
    const completed = enriched.filter((a) => a._state === 'completed').length;
    const now = new Date();
    const inWeek = new Date(now.getTime() + (7 * 86400000));
    const dueWeek = enriched.filter((a) => {
      if (!a.due_date || a._state === 'completed') return false;
      const d = new Date(a.due_date);
      return d >= now && d <= inWeek;
    }).length;
    return { total: enriched.length, active, overdue, completed, dueWeek };
  }, [enriched]);

  const filtered = useMemo(() => {
    const now = new Date();
    return enriched.filter((a) => {
      if (filterTab === 'active' && a._state !== 'active' && a._state !== 'upcoming') return false;
      if (filterTab === 'overdue' && a._state !== 'overdue') return false;
      if (filterTab === 'completed' && a._state !== 'completed') return false;
      if (range === 'week' && a.due_date) {
        const d = new Date(a.due_date);
        if (Math.abs(d - now) > 7 * 86400000) return false;
      }
      if (range === 'month' && a.due_date) {
        const d = new Date(a.due_date);
        if (Math.abs(d - now) > 30 * 86400000) return false;
      }
      return true;
    });
  }, [enriched, filterTab, range]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const selected = useMemo(
    () => enriched.find((a) => a.id === selectedId) || pageRows[0] || enriched[0] || null,
    [enriched, selectedId, pageRows],
  );

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiDelete(`/assignments/${deleteTarget.id}`);
      toast.success('Assignment deleted.');
      setDeleteTarget(null);
      req.reload();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (req.loading && !req.data) return <Spinner label="Loading assignments…" />;
  if (req.error && !req.data) return <ErrorState error={req.error} onRetry={req.reload} />;

  return (
    <div className="teacher-dashboard" onClick={() => menuOpenId && setMenuOpenId('')}>
      {/* ============ 1. Breadcrumb & Hero Banner ============ */}
      <div className="ttm-breadcrumb small text-muted no-print">
        <Link to="/teacher" className="text-decoration-none text-muted">Dashboard</Link>
        <span>›</span>
        <strong>Assignments</strong>
      </div>

      <div className="tx-hero">
        <div className="d-flex align-items-center gap-3 min-width-0">
          <div className="tx-hero-ico"><ClipboardList size={25} /></div>
          <div className="min-width-0">
            <h1 className="h3 fw-bold mb-0" style={{ color: '#0b2554' }}>Assignments</h1>
            <div className="small mt-1" style={{ color: '#475569' }}>
              Create and manage assignments for your classes
            </div>
          </div>
        </div>
        <div className="d-none d-md-flex align-items-center gap-2 opacity-75" aria-hidden="true">
          <ClipboardList size={44} style={{ color: '#6366f1' }} />
        </div>
      </div>

      {/* ============ 2. 4 KPI Summary Cards ============ */}
      <div className="ts-kpi-grid">
        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #eef5ff, #e4efff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(37, 99, 235, 0.14)', color: '#1d4ed8' }}>
            <Send size={20} />
          </div>
          <div>
            <div className="td-kpi-lbl">Total Assignments</div>
            <div className="td-kpi-val">{counts.total}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #ecfdf5, #dff9ec)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(22, 163, 74, 0.14)', color: '#15803d' }}>
            <CheckCircle2 size={20} />
          </div>
          <div>
            <div className="td-kpi-lbl">Active Assignments</div>
            <div className="td-kpi-val">{counts.active}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #fff7ed, #ffedd5)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(217, 119, 6, 0.14)', color: '#d97706' }}>
            <Clock size={20} />
          </div>
          <div>
            <div className="td-kpi-lbl">Due This Week</div>
            <div className="td-kpi-val">{counts.dueWeek}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #f5efff, #ece4ff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(79, 70, 229, 0.14)', color: '#4f46e5' }}>
            <CheckCircle2 size={20} />
          </div>
          <div>
            <div className="td-kpi-lbl">Completed</div>
            <div className="td-kpi-val">{counts.completed}</div>
          </div>
        </div>
      </div>

      {/* ============ 3. Main Table (Left) + Create/Details/Submissions (Right) ============ */}
      <div className="ta-main-grid">
        {/* Left Main Table + Tips */}
        <div className="d-flex flex-column gap-3">
          <div className="tm-card p-3 d-flex flex-column flex-grow-1">
            {/* Filter Pills + Timeframe */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3 no-print">
              <div className="d-flex flex-wrap gap-2">
                {[
                  ['all', `All Assignments (${counts.total})`],
                  ['active', `Active (${counts.active})`],
                  ['overdue', `Overdue (${counts.overdue})`],
                  ['completed', `Completed (${counts.completed})`],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`ta-filter-pill ${filterTab === key ? 'active' : ''}`}
                    onClick={() => { setFilterTab(key); setPage(1); }}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <select
                className="form-select form-select-sm"
                style={{ width: 'auto' }}
                value={range}
                onChange={(e) => { setRange(e.target.value); setPage(1); }}
                aria-label="Filter timeframe"
              >
                <option value="all">All Time</option>
                <option value="week">This Week</option>
                <option value="month">This Month</option>
              </select>
            </div>

            {pageRows.length === 0 ? (
              <div className="my-auto py-4">
                <EmptyState
                  title="No assignments found"
                  hint={canWrite ? 'Click "+ Create Assignment" on the right to post a new assignment.' : 'No assignments match the active filter.'}
                  icon={ClipboardList}
                />
              </div>
            ) : (
              <div className="table-responsive flex-grow-1">
                <table className="table table-sm align-middle mb-0 tm-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Title</th>
                      <th>Class</th>
                      <th>Subject</th>
                      <th>Due Date</th>
                      <th>Status</th>
                      <th>Submissions</th>
                      <th className="text-end no-print">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((a, idx) => {
                      const ico = subjectIcon(a.subjects?.name || a.title);
                      const SubIcon = ico.Icon;
                      const chip = statusChip(a._state);
                      const isSel = selected?.id === a.id;
                      return (
                        <tr
                          key={a.id}
                          className={isSel ? 'ts-row-active' : ''}
                          style={{ cursor: 'pointer' }}
                          onClick={() => setSelectedId(a.id)}
                        >
                          <td className="text-muted small">{((safePage - 1) * PAGE_SIZE) + idx + 1}</td>
                          <td>
                            <div className="d-flex align-items-center gap-2">
                              <span className="ta-subj-ico" style={{ background: ico.bg, color: ico.color }}>
                                <SubIcon size={15} />
                              </span>
                              <span className="fw-semibold" style={{ fontSize: '.85rem', color: '#0f172a' }}>{a.title}</span>
                            </div>
                          </td>
                          <td className="small">{a.classes?.name || '—'}</td>
                          <td className="small">{a.subjects?.name || '—'}</td>
                          <td className="small text-muted text-nowrap">
                            <Calendar size={12} className="me-1" />{a.due_date ? dateOnly(a.due_date) : 'No due date'}
                          </td>
                          <td>
                            <span className="badge rounded-pill px-2 py-1" style={{ background: chip.bg, color: chip.color, fontWeight: 600 }}>
                              {chip.label}
                            </span>
                          </td>
                          <td className="small fw-semibold">
                            {a.submitted_count} / {a.total_students || '—'}
                          </td>
                          <td className="text-end text-nowrap no-print" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-primary py-0 px-2 me-1"
                              title="View details"
                              onClick={() => { setSelectedId(a.id); setDetailModalOpen(true); }}
                            >
                              <Eye size={13} />
                            </button>
                            {canWrite && (
                              <span className="position-relative d-inline-block">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary py-0 px-2"
                                  onClick={() => setMenuOpenId((m) => (m === a.id ? '' : a.id))}
                                >
                                  <MoreHorizontal size={13} />
                                </button>
                                {menuOpenId === a.id && (
                                  <div className="dropdown-panel position-absolute end-0 mt-1" style={{ zIndex: 50, minWidth: 130 }}>
                                    <button type="button" className="dropdown-item small d-flex align-items-center gap-2" onClick={() => { setMenuOpenId(''); setFormModal({ mode: 'edit', row: a }); }}>
                                      <Pencil size={13} /> Edit
                                    </button>
                                    <button type="button" className="dropdown-item small text-danger d-flex align-items-center gap-2" onClick={() => { setMenuOpenId(''); setDeleteTarget(a); }}>
                                      <Trash2 size={13} /> Delete
                                    </button>
                                  </div>
                                )}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            {filtered.length > PAGE_SIZE && (
              <div className="d-flex justify-content-end align-items-center gap-1 pt-3 border-top no-print">
                <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  <ChevronLeft size={14} />
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).map((pNum) => (
                  <button
                    key={pNum}
                    type="button"
                    className={`btn btn-sm py-0 px-2 ${safePage === pNum ? 'btn-primary' : 'btn-outline-secondary'}`}
                    onClick={() => setPage(pNum)}
                  >
                    {pNum}
                  </button>
                ))}
                <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                  <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>

          {/* Bottom Tip Banner */}
          <div className="ta-tips-bar">
            <div className="d-flex align-items-center gap-3 min-width-0">
              <Lightbulb size={24} style={{ color: '#f59e0b' }} className="flex-shrink-0" />
              <div className="min-width-0">
                <div className="fw-bold" style={{ color: '#0b2554', fontSize: '.92rem' }}>Assignment Tips</div>
                <div className="small text-muted">You can create assignments with due dates and track student submissions easily.</div>
              </div>
            </div>
            <button type="button" className="btn btn-sm btn-outline-secondary flex-shrink-0 no-print" onClick={() => setTipsOpen(true)}>
              Learn More <ArrowRight size={13} className="ms-1" />
            </button>
          </div>
        </div>

        {/* Right Sidebar: Create CTA + Assignment Details + Recent Submissions */}
        <div className="d-flex flex-column gap-3">
          {canWrite && (
            <button
              type="button"
              className="btn btn-primary w-100 py-2 fw-semibold d-flex align-items-center justify-content-center gap-2 no-print"
              style={{ background: '#4f46e5', borderColor: '#4f46e5', borderRadius: '.75rem' }}
              onClick={() => setFormModal({ mode: 'create' })}
            >
              <Plus size={16} /> Create Assignment
            </button>
          )}

          {/* Assignment Details */}
          <div className="tm-card p-3">
            <div className="fw-bold d-flex align-items-center gap-2 mb-3" style={{ color: '#0b2554' }}>
              <ClipboardList size={16} className="text-primary" /> Assignment Details
            </div>
            {!selected ? (
              <EmptyState title="Select an assignment" icon={ClipboardList} />
            ) : (
              <div className="d-flex flex-column gap-2 small">
                <div>
                  <div className="text-muted" style={{ fontSize: '.72rem' }}>Title</div>
                  <div className="fw-bold" style={{ color: '#0f172a' }}>{selected.title}</div>
                </div>
                <div>
                  <div className="text-muted" style={{ fontSize: '.72rem' }}>Class</div>
                  <div className="fw-semibold">{selected.classes?.name || '—'}</div>
                </div>
                <div>
                  <div className="text-muted" style={{ fontSize: '.72rem' }}>Subject</div>
                  <div className="fw-semibold">{selected.subjects?.name || '—'}</div>
                </div>
                <div>
                  <div className="text-muted" style={{ fontSize: '.72rem' }}>Due Date</div>
                  <div className="fw-semibold"><Calendar size={12} className="me-1" />{selected.due_date ? dateOnly(selected.due_date) : 'No due date'}</div>
                </div>
                <div className="d-flex align-items-center justify-content-between">
                  <span className="text-muted">Status</span>
                  <span className="badge rounded-pill px-2 py-1" style={{ background: statusChip(selected._state).bg, color: statusChip(selected._state).color }}>
                    {statusChip(selected._state).label}
                  </span>
                </div>
                {selected.instructions && (
                  <div>
                    <div className="text-muted" style={{ fontSize: '.72rem' }}>Description</div>
                    <div className="text-muted" style={{ fontSize: '.78rem' }}>{selected.instructions}</div>
                  </div>
                )}
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary w-100 mt-1"
                  onClick={() => setDetailModalOpen(true)}
                >
                  View Details <ArrowRight size={12} className="ms-1" />
                </button>
              </div>
            )}
          </div>

          {/* Recent Submissions */}
          <div className="tm-card p-3 flex-grow-1">
            <div className="fw-bold mb-3" style={{ color: '#0b2554' }}>Recent Submissions</div>
            {recentSubs.length === 0 ? (
              <EmptyState title="No submissions yet" hint="Student submissions appear here." icon={CheckCircle2} />
            ) : (
              <div className="d-flex flex-column gap-2">
                {recentSubs.slice(0, 4).map((sub) => (
                  <div key={sub.id} className="d-flex align-items-center justify-content-between gap-2 pb-2 border-bottom">
                    <div className="d-flex align-items-center gap-2 min-width-0">
                      <span className="ts-mini-avatar" style={{ width: 32, height: 32 }}>
                        {sub.students?.photo_url ? <img src={sub.students.photo_url} alt="" /> : initialsOf(sub.students?.full_name)}
                      </span>
                      <div className="min-width-0">
                        <div className="fw-semibold text-truncate" style={{ fontSize: '.8rem' }}>{sub.students?.full_name || 'Student'}</div>
                        <div className="text-muted text-truncate" style={{ fontSize: '.7rem' }}>{dateOnly(sub.submitted_at)}</div>
                      </div>
                    </div>
                    <span className={`badge ${sub.graded ? 'bg-info-subtle text-info-emphasis' : 'bg-success-subtle text-success'}`}>
                      {sub.graded ? 'Graded' : 'Submitted'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Create / Edit Assignment Modal */}
      <AssignmentFormModal
        state={formModal}
        teaching={teaching}
        onClose={() => setFormModal(null)}
        onSaved={() => { setFormModal(null); req.reload(); }}
      />

      {/* Submission Details Modal */}
      <Modal
        open={detailModalOpen && Boolean(selected)}
        onClose={() => setDetailModalOpen(false)}
        title={selected?.title || 'Assignment Details'}
      >
        {selected && (
          <div className="small">
            <div className="mb-3">
              <div><strong>Class:</strong> {selected.classes?.name || '—'} · <strong>Subject:</strong> {selected.subjects?.name || '—'}</div>
              <div><strong>Due Date:</strong> {selected.due_date ? dateOnly(selected.due_date) : '—'} · <strong>Max Marks:</strong> {selected.maximum_marks}</div>
              {selected.instructions && <p className="text-muted mt-2 mb-0">{selected.instructions}</p>}
            </div>
            <div className="fw-bold mb-2">Student Submissions ({selected.submissions?.length || 0})</div>
            {(selected.submissions || []).length === 0 ? (
              <div className="text-muted">No students have submitted this assignment yet.</div>
            ) : (
              <div className="table-responsive" style={{ maxHeight: 260, overflowY: 'auto' }}>
                <table className="table table-sm mb-0">
                  <thead><tr><th>Student</th><th>Submitted</th><th>Status</th></tr></thead>
                  <tbody>
                    {selected.submissions.map((sub) => (
                      <tr key={sub.id}>
                        <td className="fw-semibold">{sub.students?.full_name || 'Student'}</td>
                        <td className="text-muted">{dateOnly(sub.submitted_at)}</td>
                        <td>{sub.is_late ? <span className="badge bg-warning-subtle text-warning-emphasis">Late</span> : <span className="badge bg-success-subtle text-success">On time</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Tips Modal */}
      <Modal open={tipsOpen} onClose={() => setTipsOpen(false)} title="Assignment Management Guide">
        <ul className="small mb-0 ps-3 d-flex flex-column gap-2">
          <li>Create assignments directly for classes and subjects you teach.</li>
          <li>When you post a new assignment with a due date, students and parents receive a notification automatically.</li>
          <li>Track submitted vs total enrolled students and close completed assignments anytime.</li>
        </ul>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Assignment"
        message={`Delete "${deleteTarget?.title}"? This removes all attached submissions.`}
        busy={busy}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function AssignmentFormModal({ state, teaching, onClose, onSaved }) {
  const isEdit = state?.mode === 'edit';
  const row = state?.row || null;
  const [title, setTitle] = useState(row?.title || '');
  const [classId, setClassId] = useState(row?.class_id || '');
  const [subjectId, setSubjectId] = useState(row?.subject_id || '');
  const [dueDate, setDueDate] = useState(row?.due_date ? String(row.due_date).slice(0, 10) : '');
  const [maxMarks, setMaxMarks] = useState(row?.maximum_marks ?? 100);
  const [status, setStatus] = useState(row?.status || 'open');
  const [instructions, setInstructions] = useState(row?.instructions || '');
  const [busy, setBusy] = useState(false);

  // Sync fields when opening modal for a different item
  useEffect(() => {
    if (!state) return;
    setTitle(row?.title || '');
    setClassId(row?.class_id || teaching.classes?.[0]?.id || '');
    setSubjectId(row?.subject_id || '');
    setDueDate(row?.due_date ? String(row.due_date).slice(0, 10) : '');
    setMaxMarks(row?.maximum_marks ?? 100);
    setStatus(row?.status || 'open');
    setInstructions(row?.instructions || '');
  }, [state, row, teaching.classes]);

  const subjectOptions = useMemo(() => {
    const pairs = (teaching.assignments || []).filter((a) => !classId || a.class_id === classId);
    const seen = new Map();
    for (const p of pairs) {
      if (p.subject_id && !seen.has(p.subject_id)) seen.set(p.subject_id, { id: p.subject_id, name: p.subject_name });
    }
    return [...seen.values()];
  }, [teaching.assignments, classId]);

  const save = async (e) => {
    e.preventDefault();
    if (!title.trim() || !classId) {
      toast.warning('Title and Class are required.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        title: title.trim(),
        class_id: classId,
        subject_id: subjectId || null,
        due_date: dueDate || undefined,
        maximum_marks: Number(maxMarks) || 100,
        status,
        instructions: instructions.trim() || undefined,
      };
      if (isEdit && row?.id) await apiPatch(`/assignments/${row.id}`, payload);
      else await apiPost('/assignments', payload);
      toast.success(isEdit ? 'Assignment updated.' : 'Assignment created.');
      onSaved();
    } catch (err) {
      toast.error(err.message || 'Could not save assignment.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={Boolean(state)} onClose={onClose} title={isEdit ? 'Edit Assignment' : 'Create Assignment'}>
      <form onSubmit={save} className="d-flex flex-column gap-2">
        <div>
          <label className="form-label small fw-semibold">Title *</label>
          <input className="form-control form-control-sm" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>
        <div className="row g-2">
          <div className="col-6">
            <label className="form-label small fw-semibold">Class *</label>
            <select className="form-select form-select-sm" value={classId} onChange={(e) => { setClassId(e.target.value); setSubjectId(''); }} required>
              <option value="">Select Class…</option>
              {(teaching.classes || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="col-6">
            <label className="form-label small fw-semibold">Subject</label>
            <select className="form-select form-select-sm" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              <option value="">Optional</option>
              {subjectOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        </div>
        <div className="row g-2">
          <div className="col-4">
            <label className="form-label small fw-semibold">Due Date</label>
            <input type="date" className="form-control form-control-sm" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
          </div>
          <div className="col-4">
            <label className="form-label small fw-semibold">Max Marks</label>
            <input type="number" className="form-control form-control-sm" value={maxMarks} onChange={(e) => setMaxMarks(e.target.value)} />
          </div>
          <div className="col-4">
            <label className="form-label small fw-semibold">Status</label>
            <select className="form-select form-select-sm" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="open">Active (Open)</option>
              <option value="closed">Completed (Closed)</option>
              <option value="archived">Archived</option>
            </select>
          </div>
        </div>
        <div>
          <label className="form-label small fw-semibold">Description / Instructions</label>
          <textarea className="form-control form-control-sm" rows={3} value={instructions} onChange={(e) => setInstructions(e.target.value)} />
        </div>
        <div className="d-flex justify-content-end gap-2 mt-2">
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>
            {busy ? 'Saving…' : isEdit ? 'Update Assignment' : 'Create Assignment'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
