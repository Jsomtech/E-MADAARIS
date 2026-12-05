/**
 * Results Management.
 *
 * Examination administrators monitor every marks sheet, review submitted results,
 * approve them, request corrections, reopen a sheet with a reason, and publish an
 * examination only after every sheet is approved. Publication is a separate step
 * from approval and from the teacher's submission.
 */
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import {
  AlertTriangle, Check, CheckCircle2, ClipboardList, Eye, FileClock, Megaphone,
  RefreshCw, RotateCcw, Search, Send, ShieldCheck, X, XCircle,
} from 'lucide-react';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  Badge, EmptyState, ErrorState, PageHeader, Spinner, StatCard, dateOnly, dateTime,
} from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';
import { CompletionBar, SHEET_STATUS, SheetStatus } from '../../components/marks/MarksStatus.jsx';

const REVIEW_STATUSES = ['submitted', 'under_review', 'resubmitted'];
const ALL_STATUSES = Object.keys(SHEET_STATUS);

function entryTone(status) {
  if (status === 'complete') return 'ok';
  if (status === 'partial') return 'warn';
  return 'neutral';
}

export default function ResultsPage({ query = {} }) {
  const { can } = useAuth();
  const canApprove = can('results.approve') || can('results.manage');
  const canPublish = can('results.publish');

  const [filters, setFilters] = useState({
    examination_id: query.examination_id || '',
    academic_year_id: '', class_id: '', section_id: '', subject_id: '', teacher_id: '', status: '',
  });
  const [selectedId, setSelectedId] = useState(query.sheet || '');
  const [reasonAction, setReasonAction] = useState(null);
  const [reason, setReason] = useState('');
  const [approving, setApproving] = useState(null);
  const [publishing, setPublishing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState(null);

  const overview = useApi('/examinations/workflow/admin/overview', filters, true);
  const detail = useApi(
    selectedId ? `/examinations/workflow/sheets/${selectedId}` : null,
    undefined,
    Boolean(selectedId),
  );

  useEffect(() => {
    if (query.sheet) setSelectedId(query.sheet);
  }, [query.sheet]);

  const rows = overview.data?.sheets || [];
  const summary = overview.data?.summary || {};
  const filterOptions = overview.data?.filters || {};
  const examinations = overview.data?.examinations || [];
  const publishableExams = examinations.filter((exam) => exam.status !== 'published');
  // The hook preserves the previous sheet while the next one loads. Ignore stale
  // payloads so an action can never be sent for the sheet that was open before.
  const detailData = detail.data?.sheet?.id === selectedId ? detail.data : null;
  const sheet = detailData?.sheet;
  const components = detailData?.components || [];
  const students = detailData?.students || [];
  const permissions = detailData?.permissions || {};
  const detailSummary = detailData?.summary || {};

  const reasonTitle = reasonAction?.type === 'correction' ? 'Request a correction' : 'Reopen submitted results';
  const reasonValid = reason.trim().length >= 5;

  function setFilter(name, value) {
    setFilters((current) => ({ ...current, [name]: value }));
  }

  function clearFilters() {
    setFilters({
      examination_id: '', academic_year_id: '', class_id: '', section_id: '',
      subject_id: '', teacher_id: '', status: '',
    });
  }

  function openSheet(id) {
    setSelectedId(id);
    setActionError(null);
  }

  async function reloadAll() {
    await Promise.all([overview.refetch(), detail.refetch()]);
  }

  async function startReview() {
    if (!sheet) return;
    setBusy(true);
    setActionError(null);
    try {
      const { data } = await apiPost(`/examinations/workflow/sheets/${sheet.id}/start-review`, {});
      toast.success(data.message || 'Review started.');
      await reloadAll();
    } catch (error) {
      setActionError(error.message);
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function approve(row) {
    setBusy(true);
    setActionError(null);
    try {
      const { data } = await apiPost(`/examinations/workflow/sheets/${row.id}/approve`, {});
      toast.success(data.message || 'Results approved.');
      setApproving(null);
      await reloadAll();
    } catch (error) {
      setActionError(error.message);
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitReason() {
    if (!reasonAction || !reasonValid) return;
    const { type, row } = reasonAction;
    setBusy(true);
    setActionError(null);
    try {
      const endpoint = type === 'correction' ? 'request-correction' : 'reopen';
      const { data } = await apiPost(`/examinations/workflow/sheets/${row.id}/${endpoint}`, { reason: reason.trim() });
      toast.success(data.message || (type === 'correction' ? 'Correction requested.' : 'Results reopened.'));
      setReasonAction(null);
      setReason('');
      await reloadAll();
    } catch (error) {
      setActionError(error.message);
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function publish(exam) {
    setBusy(true);
    setActionError(null);
    try {
      await apiPost(`/examinations/${exam.id}/publish`, {});
      toast.success('Results published successfully.');
      setPublishing(null);
      await overview.refetch();
    } catch (error) {
      setActionError(error.message);
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  const detailActions = (
    <>
      <button type="button" className="btn btn-outline-secondary" onClick={() => setSelectedId('')} disabled={busy}>
        Close
      </button>
      {permissions.can_review && (
        <button type="button" className="btn btn-outline-primary" onClick={startReview} disabled={busy}>
          <Eye size={15} /> {busy ? 'Starting…' : 'Start Review'}
        </button>
      )}
      {permissions.can_reopen && (
        <button type="button" className="btn btn-outline-danger" onClick={() => { setReason(''); setReasonAction({ type: 'correction', row: sheet }); }} disabled={busy}>
          <XCircle size={15} /> Request Correction
        </button>
      )}
      {permissions.can_reopen && (
        <button type="button" className="btn btn-outline-secondary" onClick={() => { setReason(''); setReasonAction({ type: 'reopen', row: sheet }); }} disabled={busy}>
          <RotateCcw size={15} /> Reopen
        </button>
      )}
      {permissions.can_approve && (
        <button type="button" className="btn btn-primary" onClick={() => setApproving(sheet)} disabled={busy}>
          <Check size={15} /> Approve
        </button>
      )}
    </>
  );

  return (
    <div className="marks-page">
      <PageHeader
        title="Results Management"
        subtitle="Review teacher submissions, approve results, reopen sheets for correction, and publish examinations separately."
        actions={(
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => overview.refetch()} disabled={overview.loading}>
            <RefreshCw size={15} className={overview.loading ? 'animate-spin' : ''} /> Refresh
          </button>
        )}
      />

      <div className="marks-kpi-grid mb-3">
        <StatCard label="Marks Sheets" value={summary.total_expected ?? 0} icon={ClipboardList} tone="brand" hint={`${summary.total_sheets ?? 0} created`} />
        <StatCard label="Drafts" value={summary.draft ?? 0} icon={FileClock} tone="neutral" hint="Not submitted" />
        <StatCard label="Submitted" value={summary.submitted ?? 0} icon={Send} tone="info" hint="Awaiting review" />
        <StatCard label="Corrections" value={summary.correction_requested ?? 0} icon={AlertTriangle} tone="warn" hint="Teacher action needed" />
        <StatCard label="Approved" value={summary.approved ?? 0} icon={CheckCircle2} tone="ok" hint="Ready to publish" />
        <StatCard label="Published" value={summary.published ?? 0} icon={Megaphone} tone="ok" hint="Visible to students" />
      </div>

      <div className="card-soft p-3 mb-3 marks-filter-card">
        <div className="marks-filter-grid marks-filter-grid-admin">
          <div>
            <label className="form-label">Examination</label>
            <select className="form-select form-select-sm" value={filters.examination_id} onChange={(event) => setFilter('examination_id', event.target.value)}>
              <option value="">All examinations</option>
              {(filterOptions.examinations || []).map((option) => <option key={option.id} value={option.id}>{option.name || 'Examination'}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label">Academic year</label>
            <select className="form-select form-select-sm" value={filters.academic_year_id} onChange={(event) => setFilter('academic_year_id', event.target.value)}>
              <option value="">All years</option>
              {(filterOptions.academic_years || []).map((option) => <option key={option.id} value={option.id}>{option.name || 'Academic year'}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label">Class</label>
            <select className="form-select form-select-sm" value={filters.class_id} onChange={(event) => setFilter('class_id', event.target.value)}>
              <option value="">All classes</option>
              {(filterOptions.classes || []).map((option) => <option key={option.id} value={option.id}>{option.name || 'Class'}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label">Section</label>
            <select className="form-select form-select-sm" value={filters.section_id} onChange={(event) => setFilter('section_id', event.target.value)}>
              <option value="">All sections</option>
              {(filterOptions.sections || []).map((option) => <option key={option.id} value={option.id}>{option.name || 'Section'}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label">Subject</label>
            <select className="form-select form-select-sm" value={filters.subject_id} onChange={(event) => setFilter('subject_id', event.target.value)}>
              <option value="">All subjects</option>
              {(filterOptions.subjects || []).map((option) => <option key={option.id} value={option.id}>{option.name || 'Subject'}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label">Teacher</label>
            <select className="form-select form-select-sm" value={filters.teacher_id} onChange={(event) => setFilter('teacher_id', event.target.value)}>
              <option value="">All teachers</option>
              {(filterOptions.teachers || []).map((option) => <option key={option.id} value={option.id}>{option.name || 'Teacher'}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label">Status</label>
            <select className="form-select form-select-sm" value={filters.status} onChange={(event) => setFilter('status', event.target.value)}>
              <option value="">All statuses</option>
              {ALL_STATUSES.map((value) => <option key={value} value={value}>{SHEET_STATUS[value].label}</option>)}
            </select>
          </div>
        </div>
        <div className="d-flex justify-content-end mt-2">
          <button type="button" className="btn btn-sm btn-link" onClick={clearFilters}>Clear filters</button>
        </div>
      </div>

      <div className="card-soft mb-3">
        <div className="marks-card-head">
          <div>
            <div className="fw-semibold">Submitted marks sheets</div>
            <div className="marks-muted-small">{rows.length} sheet{rows.length === 1 ? '' : 's'} match these filters</div>
          </div>
          <Badge tone="brand">{rows.length}</Badge>
        </div>

        {overview.loading && !overview.data ? <Spinner label="Loading results…" /> : overview.error ? (
          <div className="p-3"><ErrorState error={overview.error} onRetry={() => overview.refetch()} /></div>
        ) : rows.length === 0 ? (
          <EmptyState icon={ClipboardList} title="No marks sheets found" hint="Adjust the filters or wait for teachers to be assigned to examination subjects." />
        ) : (
          <>
            <div className="table-responsive marks-overview-table">
              <table className="table table-hover align-middle">
                <thead>
                  <tr>
                    <th>Examination</th>
                    <th>Teacher</th>
                    <th>Class / Section</th>
                    <th>Subject</th>
                    <th>Students</th>
                    <th>Completion</th>
                    <th>Submitted</th>
                    <th>Version</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <div className="fw-semibold">{row.examination_name}</div>
                        <div className="marks-muted-small">{row.academic_year_name || 'Academic year not set'}</div>
                      </td>
                      <td>{row.teacher_name || <span className="text-muted">Unassigned</span>}</td>
                      <td>
                        <div className="fw-semibold">{row.class_name || 'Class'}</div>
                        <div className="marks-muted-small">{row.section_name || 'All sections'}</div>
                      </td>
                      <td>{row.subject_name || 'Subject'}</td>
                      <td className="tabular-nums">{row.total_students}</td>
                      <td>
                        <div className="d-flex align-items-center gap-2">
                          <CompletionBar value={row.completion_percent} />
                          <span className="marks-muted-small tabular-nums">{row.completion_percent || 0}%</span>
                        </div>
                      </td>
                      <td className="marks-muted-small">{row.submitted_at ? dateTime(row.submitted_at) : '—'}</td>
                      <td className="tabular-nums">v{row.version || 0}</td>
                      <td><SheetStatus status={row.status} /></td>
                      <td>
                        <div className="marks-overview-actions justify-content-end">
                          <button type="button" className={`btn btn-sm ${REVIEW_STATUSES.includes(row.status) ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => openSheet(row.id)}>
                            <Eye size={14} /> {REVIEW_STATUSES.includes(row.status) ? 'Review' : 'View'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="marks-mobile-list p-3">
              {rows.map((row) => (
                <div className="marks-mobile-card" key={row.id}>
                  <div className="d-flex justify-content-between align-items-start gap-2">
                    <div>
                      <div className="fw-semibold">{row.examination_name}</div>
                      <div className="marks-muted-small">{row.class_name || 'Class'} · {row.section_name || 'All sections'} · {row.subject_name}</div>
                    </div>
                    <SheetStatus status={row.status} />
                  </div>
                  <div className="marks-mobile-meta">
                    <span>{row.teacher_name || 'Unassigned teacher'}</span>
                    <span>{row.total_students} students</span>
                    <span>v{row.version || 0}</span>
                  </div>
                  <div className="d-flex align-items-center gap-2">
                    <CompletionBar value={row.completion_percent} />
                    <span className="marks-muted-small tabular-nums">{row.completion_percent || 0}%</span>
                  </div>
                  <div className="marks-mobile-actions">
                    <button type="button" className={`btn btn-sm ${REVIEW_STATUSES.includes(row.status) ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => openSheet(row.id)}>
                      <Eye size={14} /> {REVIEW_STATUSES.includes(row.status) ? 'Review' : 'View'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {canPublish && (
        <div className="card-soft">
          <div className="marks-card-head">
            <div>
              <div className="fw-semibold"><Megaphone size={16} className="me-1" /> Publish results</div>
              <div className="marks-muted-small">Publication is separate from approval. Every marks sheet must be approved first.</div>
            </div>
            <Badge tone="ok">{publishableExams.filter((exam) => exam.ready_to_publish).length} ready</Badge>
          </div>
          {publishableExams.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Nothing waiting to publish" hint="Every examination with marks sheets is already published." />
          ) : (
            <div className="table-responsive">
              <table className="table align-middle mb-0">
                <thead>
                  <tr>
                    <th>Examination</th>
                    <th>Sheets</th>
                    <th>Approved</th>
                    <th>Pending</th>
                    <th>Status</th>
                    <th className="text-end">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {publishableExams.map((exam) => (
                    <tr key={exam.id}>
                      <td>
                        <div className="fw-semibold">{exam.name}</div>
                        <div className="marks-muted-small">{exam.academic_year_name || 'Academic year not set'}</div>
                      </td>
                      <td className="tabular-nums">{exam.total_sheets}</td>
                      <td className="tabular-nums text-success">{exam.approved + exam.published}</td>
                      <td className="tabular-nums">{exam.pending + exam.submitted}</td>
                      <td><SheetStatus status={exam.status || 'draft'} /></td>
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn btn-sm btn-dark"
                          disabled={!exam.ready_to_publish || busy}
                          onClick={() => setPublishing(exam)}
                          title={!exam.ready_to_publish ? 'Every marks sheet must be approved before publication.' : ''}
                        >
                          <Megaphone size={14} /> Publish
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <Modal
        open={Boolean(selectedId)}
        title={sheet ? `${sheet.examination_name} · ${sheet.subject_name || 'Subject'}` : 'Marks sheet review'}
        subtitle={sheet ? `${sheet.class_name || 'Class'}${sheet.section_name ? ` · ${sheet.section_name}` : ''} · Version ${sheet.version || 0}` : undefined}
        icon={ShieldCheck}
        size="xl"
        onClose={() => setSelectedId('')}
        footer={detailData ? detailActions : undefined}
      >
        {detail.loading && !detailData ? <Spinner label="Loading marks sheet…" /> : detail.error ? (
          <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
        ) : detailData && (
          <>
            {actionError && (
              <div className="state-alert mb-3">
                <AlertTriangle size={18} className="mt-1 flex-shrink-0" />
                <div className="small">{actionError}</div>
              </div>
            )}

            <div className="marks-review-header">
              <div>
                <SheetStatus status={sheet.status} />
                <div className="marks-muted-small mt-1">
                  Teacher: {sheet.teacher_id ? 'Assigned subject teacher' : 'Unassigned'}
                  {sheet.submitted_at ? ` · Submitted ${dateTime(sheet.submitted_at)}` : ''}
                  {sheet.reopen_reason ? ` · Reason: ${sheet.reopen_reason}` : ''}
                </div>
              </div>
              <div className="marks-muted-small text-end">
                <div>Total maximum {detailSummary.total_maximum || 0}</div>
                <div>{detailSummary.total_students || 0} students · {detailSummary.completion_percent || 0}% complete</div>
              </div>
            </div>

            <div className="marks-submit-summary my-3">
              <div><span>Students</span><strong>{detailSummary.total_students || 0}</strong></div>
              <div><span>Complete</span><strong className="text-success">{detailSummary.completed_students || 0}</strong></div>
              <div><span>Missing</span><strong className={detailSummary.missing_marks ? 'text-danger' : ''}>{detailSummary.missing_marks || 0}</strong></div>
              <div><span>Average</span><strong>{detailSummary.average_percent || 0}%</strong></div>
            </div>

            {REVIEW_STATUSES.includes(sheet.status) && (
              <div className="marks-banner marks-banner-info mb-3">
                <ShieldCheck size={18} />
                <div>Review every component before approving. Approval does not publish results to students or parents.</div>
              </div>
            )}
            {sheet.status === 'correction_requested' || sheet.status === 'reopened' ? (
              <div className="marks-banner marks-banner-warn mb-3">
                <AlertTriangle size={18} />
                <div>{sheet.reopen_reason || 'The teacher has been asked to correct this sheet.'} The previous submitted version is preserved.</div>
              </div>
            ) : null}

            <div className="table-responsive marks-sheet-scroll" style={{ maxHeight: '42vh' }}>
              <table className="table marks-sheet-table align-middle">
                <thead>
                  <tr>
                    <th className="marks-student-col">Student</th>
                    {components.map((component) => (
                      <th key={component.id || 'total'} className="text-center">
                        <div>{component.name}</div>
                        <span className="marks-max-label">Max {component.maximum_marks}</span>
                      </th>
                    ))}
                    <th className="text-center">Total</th>
                    <th className="text-center">%</th>
                    <th className="text-center">Grade</th>
                    <th className="text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {students.map((student, index) => (
                    <tr key={student.id}>
                      <td>
                        <div className="marks-student-cell">
                          <span className="marks-student-index">{index + 1}</span>
                          <span className="marks-avatar">{(student.full_name || '?').slice(0, 1).toUpperCase()}</span>
                          <div className="min-width-0">
                            <div className="fw-semibold text-truncate">{student.full_name}</div>
                            <div className="marks-muted-small">{student.admission_number || 'No admission number'}</div>
                            {student.remarks && <div className="marks-muted-small">Remark: {student.remarks}</div>}
                          </div>
                        </div>
                      </td>
                      {student.marks.map((mark) => (
                        <td key={mark.component_id || 'total'} className="text-center tabular-nums">
                          {mark.marks_obtained === null || mark.marks_obtained === undefined ? <span className="text-muted">—</span> : mark.marks_obtained}
                        </td>
                      ))}
                      <td className="text-center marks-total">{student.total_obtained}</td>
                      <td className="text-center marks-percent">{student.percentage}%</td>
                      <td className="text-center">
                        {student.grade ? <Badge tone="brand">{student.grade}</Badge> : <span className="text-muted">—</span>}
                      </td>
                      <td className="text-center">
                        <Badge tone={entryTone(student.entry_status)}>
                          {student.entry_status === 'complete' ? 'Complete' : student.entry_status === 'partial' ? 'Partial' : 'Missing'}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="row g-3 mt-3">
              <div className="col-lg-7">
                <div className="fw-semibold mb-2">Workflow history</div>
                {(detailData.events || []).length === 0 ? (
                  <div className="text-muted small">No workflow events yet.</div>
                ) : (
                  <div className="marks-timeline">
                    {detailData.events.map((event) => (
                      <div className="marks-timeline-item" key={event.id}>
                        <span className="marks-timeline-dot" />
                        <div className="fw-semibold">{String(event.action || '').replace(/_/g, ' ')}</div>
                        <div className="marks-muted-small">
                          {event.school_users?.full_name || 'System'} · {dateTime(event.created_at)}
                          {event.version !== null && event.version !== undefined ? ` · v${event.version}` : ''}
                        </div>
                        {event.reason && <div className="small mt-1">{event.reason}</div>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="col-lg-5">
                <div className="fw-semibold mb-2">Version history</div>
                {(detailData.versions || []).length === 0 ? (
                  <div className="text-muted small">No submitted version yet.</div>
                ) : (
                  <div className="marks-version-list">
                    {detailData.versions.map((version) => (
                      <div className="marks-version-item" key={version.id}>
                        <div className="d-flex justify-content-between align-items-center gap-2">
                          <span className="fw-semibold">Version {version.version}</span>
                          <SheetStatus status={version.status} />
                        </div>
                        <div className="marks-muted-small">
                          {version.submitted_at ? dateTime(version.submitted_at) : 'Snapshot saved'}
                          {version.reason ? ` · ${version.reason}` : ''}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </Modal>

      <Modal
        open={Boolean(reasonAction)}
        title={reasonTitle}
        subtitle={reasonAction?.row ? `${reasonAction.row.class_name || 'Class'}${reasonAction.row.section_name ? ` · ${reasonAction.row.section_name}` : ''} · ${reasonAction.row.subject_name || 'Subject'}` : undefined}
        icon={reasonAction?.type === 'correction' ? XCircle : RotateCcw}
        size="md"
        onClose={() => { if (!busy) { setReasonAction(null); setReason(''); } }}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => { setReasonAction(null); setReason(''); }} disabled={busy}>Cancel</button>
            <button type="button" className={`btn ${reasonAction?.type === 'correction' ? 'btn-danger' : 'btn-primary'}`} onClick={submitReason} disabled={busy || !reasonValid}>
              {busy ? 'Working…' : reasonAction?.type === 'correction' ? 'Request Correction' : 'Reopen Results'}
            </button>
          </>
        )}
      >
        <p className="small text-muted">
          {reasonAction?.type === 'correction'
            ? 'Explain what the teacher must correct. The sheet is unlocked for that teacher and the previous submitted version is preserved.'
            : 'Reopening unlocks the sheet for the assigned teacher. The teacher must resubmit and a new version will be created; the previous version is never overwritten.'}
        </p>
        <label className="form-label">Reason <span className="text-danger">*</span></label>
        <textarea
          className="form-control"
          rows={4}
          autoFocus
          value={reason}
          maxLength={500}
          placeholder={reasonAction?.type === 'correction' ? 'e.g. Two students have marks above the component maximum.' : 'e.g. The examination officer confirmed a mark entry error.'}
          onChange={(event) => setReason(event.target.value)}
        />
        <div className="form-text">{reason.trim().length}/500 · At least 5 characters required.</div>
      </Modal>

      <ConfirmDialog
        open={Boolean(approving)}
        danger={false}
        busy={busy}
        title="Approve these results?"
        message={`Approving marks this sheet as final for ${approving?.class_name || ''}${approving?.section_name ? ` · ${approving.section_name}` : ''} · ${approving?.subject_name || ''}. It will not be published to students until you publish the examination separately.`}
        confirmLabel="Approve Results"
        onConfirm={() => approve(approving)}
        onClose={() => setApproving(null)}
      />

      <ConfirmDialog
        open={Boolean(publishing)}
        danger={false}
        busy={busy}
        title="Publish examination results?"
        message={`Publishing ${publishing?.name || 'this examination'} makes approved results visible to students and parents. This cannot be undone from this screen.`}
        confirmLabel="Publish Results"
        onConfirm={() => publish(publishing)}
        onClose={() => setPublishing(null)}
      />
    </div>
  );
}
