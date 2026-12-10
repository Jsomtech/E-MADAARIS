/**
 * Marks entry workspace.
 *
 * Teachers see only the class/section/subject sheets assigned to them. A sheet can be
 * saved as a draft, archived, restored, and submitted once. Submission locks the sheet
 * until an examination administrator approves or reopens it.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  AlertTriangle, Archive, ArrowLeft, BookOpen, CalendarClock, CheckCircle2, ChevronDown,
  ChevronUp, ClipboardCheck, ClipboardList, Clock3, Eye, History, Info, Lock, Megaphone,
  PenLine, RefreshCw, RotateCcw, Save, Search, Send, ShieldCheck, Undo2, Users,
} from 'lucide-react';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  Badge, EmptyState, ErrorState, PageHeader, Spinner, StatCard, dateOnly, dateTime,
} from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';
import { CompletionBar, SHEET_STATUS, SheetStatus } from '../../components/marks/MarksStatus.jsx';
import { isTeacherOnlyAccount } from '../../components/timetable/teacherTimetable.js';
import TeacherMarksEntryPage from '../school/TeacherMarksEntryPage.jsx';

const REVIEWED_STATUSES = ['submitted', 'under_review', 'resubmitted', 'approved', 'published'];
const EDITABLE_STATUSES = ['not_started', 'draft', 'correction_requested', 'reopened'];

function gradeFor(ranges, percent) {
  return (ranges || []).find((range) => percent >= Number(range.min_percent) && percent <= Number(range.max_percent)) || null;
}

function componentKey(component) {
  return component?.id || 'total';
}

function valueKey(studentId, component) {
  return `${studentId}:${componentKey(component)}`;
}

function actionLabel(status) {
  if (status === 'archived_draft') return 'Restore';
  if (status === 'correction_requested') return 'Open and Correct';
  if (status === 'reopened') return 'Edit and Resubmit';
  if (status === 'not_started') return 'Start Entry';
  if (status === 'draft') return 'Continue Entry';
  return 'View Only';
}

export default function MarksPage({ query = {} }) {
  const { profile, can, canAny, hasRole } = useAuth();
  if (isTeacherOnlyAccount(profile, can)) {
    return <TeacherMarksEntryPage query={query} />;
  }
  return <AdminMarksPage query={query} canAny={canAny} hasRole={hasRole} />;
}

function AdminMarksPage({ query = {}, canAny, hasRole }) {
  const isReviewer = canAny(['results.view', 'results.manage', 'results.approve', 'results.publish', 'examinations.manage']);
  const adminWorkspace = isReviewer && !hasRole('teacher');
  const overviewPath = adminWorkspace
    ? '/examinations/workflow/admin/overview'
    : '/examinations/workflow/teacher/overview';

  const [sheetId, setSheetId] = useState(query.sheet || '');
  const [filters, setFilters] = useState({
    examination_id: query.examination_id || '',
    class_id: '', section_id: '', subject_id: '', status: '', q: '',
  });
  const [values, setValues] = useState({});
  const [remarks, setRemarks] = useState({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [submitOpen, setSubmitOpen] = useState(false);
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [autoSubmit, setAutoSubmit] = useState(false);
  const [showHistory, setShowHistory] = useState(false);

  const overview = useApi(overviewPath, undefined, true);
  const detail = useApi(sheetId ? `/examinations/workflow/sheets/${sheetId}` : null, undefined, Boolean(sheetId));

  // useApi keeps the previous payload while the next sheet loads. Only trust a
  // payload whose sheet id matches the sheet currently open, otherwise a fast
  // click could save to (or submit) the sheet that was open a moment ago.
  const detailData = detail.data?.sheet?.id === sheetId ? detail.data : null;
  const sheet = detailData?.sheet;
  const components = detailData?.components || [];
  const students = detailData?.students || [];
  const ranges = detailData?.grade_ranges || [];
  const permissions = detailData?.permissions || {};

  useEffect(() => {
    if (!detailData) return;
    const nextValues = {};
    const nextRemarks = {};
    for (const student of detailData.students || []) {
      for (const mark of student.marks || []) {
        nextValues[`${student.id}:${mark.component_id || 'total'}`] = mark.marks_obtained ?? '';
      }
      nextRemarks[student.id] = student.remarks || '';
    }
    setValues(nextValues);
    setRemarks(nextRemarks);
    setDirty(false);
    setSubmitError(null);
  }, [detailData]);

  useEffect(() => {
    if (autoSubmit && detailData?.sheet?.id === sheetId) {
      setSubmitOpen(true);
      setAutoSubmit(false);
    }
  }, [autoSubmit, detailData, sheetId]);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const totalMaximum = useMemo(
    () => components.reduce((sum, component) => sum + Number(component.maximum_marks || 0), 0),
    [components],
  );

  const rows = useMemo(() => students.map((student) => {
    const marks = components.map((component) => {
      const raw = values[valueKey(student.id, component)] ?? '';
      const numeric = raw === '' || raw === null || raw === undefined ? null : Number(raw);
      const invalid = raw !== '' && (!Number.isFinite(numeric) || numeric < 0 || numeric > Number(component.maximum_marks));
      return {
        component,
        raw,
        numeric: invalid ? null : numeric,
        invalid,
        missing: raw === '' || raw === null || raw === undefined,
      };
    });
    const entered = marks.filter((mark) => mark.numeric !== null);
    const obtained = entered.reduce((sum, mark) => sum + Number(mark.numeric || 0), 0);
    const percentage = totalMaximum ? (obtained / totalMaximum) * 100 : 0;
    const requiredMissing = marks.filter((mark) => mark.component.is_required !== false && mark.missing).length;
    const invalid = marks.some((mark) => mark.invalid);
    const complete = !invalid && requiredMissing === 0 && entered.length > 0;
    return {
      ...student,
      localMarks: marks,
      total: Math.round(obtained * 100) / 100,
      percentage: Math.round(percentage * 10) / 10,
      grade: gradeFor(ranges, percentage),
      requiredMissing,
      invalid,
      complete,
      entryStatus: complete ? 'complete' : (entered.length ? 'partial' : 'missing'),
    };
  }), [students, components, values, totalMaximum, ranges]);

  const localSummary = useMemo(() => {
    const complete = rows.filter((row) => row.complete).length;
    const enteredMarks = rows.reduce((sum, row) => sum + row.localMarks.filter((mark) => mark.numeric !== null).length, 0);
    const expectedMarks = rows.length * (components.filter((component) => component.is_required !== false).length || components.length || 1);
    const scored = rows.filter((row) => row.localMarks.some((mark) => mark.numeric !== null));
    const average = scored.length ? scored.reduce((sum, row) => sum + row.percentage, 0) / scored.length : 0;
    return {
      totalStudents: rows.length,
      complete,
      incomplete: rows.length - complete,
      enteredMarks,
      expectedMarks,
      missingMarks: Math.max(0, expectedMarks - enteredMarks),
      average: Math.round(average * 10) / 10,
      completionPercent: rows.length ? Math.round((complete / rows.length) * 1000) / 10 : 0,
    };
  }, [rows, components]);

  const invalidCount = rows.reduce((sum, row) => sum + row.localMarks.filter((mark) => mark.invalid).length, 0);
  const missingCount = rows.filter((row) => !row.complete).length;
  const canSave = Boolean(permissions.can_save_draft && dirty && !invalidCount && !saving);
  const canSubmitLocal = Boolean(permissions.can_submit && !invalidCount && missingCount === 0 && rows.length > 0 && !dirty);
  const canArchive = Boolean(permissions.can_archive && !saving);
  const canRestore = Boolean(permissions.can_restore && !saving);
  const submitBlockedReason = dirty
    ? 'Save your changes before submitting.'
    : missingCount
      ? 'Complete every required mark before submitting.'
      : invalidCount ? 'Correct the highlighted marks before submitting.' : 'Submit these results for administrator review.';

  const filterOptions = overview.data?.filters || {};
  const allSheets = overview.data?.sheets || [];
  const filteredSheets = useMemo(() => allSheets.filter((row) => {
    if (filters.examination_id && row.examination_id !== filters.examination_id) return false;
    if (filters.class_id && row.class_id !== filters.class_id) return false;
    if (filters.section_id && row.section_id !== filters.section_id) return false;
    if (filters.subject_id && row.subject_id !== filters.subject_id) return false;
    if (filters.status && row.status !== filters.status) return false;
    if (filters.q) {
      const haystack = [row.examination_name, row.class_name, row.section_name, row.subject_name, row.teacher_name]
        .filter(Boolean).join(' ').toLowerCase();
      if (!haystack.includes(filters.q.toLowerCase())) return false;
    }
    return true;
  }), [allSheets, filters]);

  function setFilter(name, value) {
    setFilters((current) => ({ ...current, [name]: value }));
  }

  function openSheet(id, { submit = false } = {}) {
    setSheetId(id);
    setAutoSubmit(submit);
    setSubmitOpen(false);
    setConfirmChecked(false);
    setSubmitError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function closeSheet() {
    setSheetId('');
    setAutoSubmit(false);
    setSubmitOpen(false);
    setConfirmChecked(false);
    setSubmitError(null);
    overview.refetch();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function updateMark(studentId, component, raw) {
    setValues((current) => ({ ...current, [valueKey(studentId, component)]: raw }));
    setDirty(true);
  }

  function updateRemark(studentId, raw) {
    setRemarks((current) => ({ ...current, [studentId]: raw }));
    setDirty(true);
  }

  function moveFocus(event) {
    if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const container = event.currentTarget.closest('table, .marks-mobile-card');
    if (!container) return;
    const inputs = [...container.querySelectorAll('input[data-mark-input]')];
    const index = inputs.indexOf(event.currentTarget);
    if (index < 0) return;
    event.preventDefault();
    const next = inputs[index + (event.key === 'ArrowUp' ? -1 : 1)];
    if (next) next.focus();
  }

  async function saveDraft() {
    if (!sheetId || !permissions.can_save_draft) return;
    if (invalidCount) {
      toast.error('Correct the highlighted marks before saving.');
      return;
    }
    setSaving(true);
    try {
      const entries = [];
      for (const row of rows) {
        for (const mark of row.localMarks) {
          entries.push({
            student_id: row.id,
            component_id: mark.component.id || null,
            marks_obtained: mark.raw === '' ? null : mark.numeric,
          });
        }
      }
      const { data } = await apiPost(`/examinations/workflow/sheets/${sheetId}/draft`, { entries, remarks });
      toast.success(data.message || 'Draft saved successfully.');
      setDirty(false);
      await Promise.all([detail.refetch(), overview.refetch()]);
    } catch (error) {
      const first = Array.isArray(error.details) ? error.details[0]?.message : null;
      toast.error(first || error.message || 'Could not save the draft.');
    } finally {
      setSaving(false);
    }
  }

  async function archiveDraft() {
    if (!sheetId) return;
    if (dirty) {
      toast.error('Save your changes before archiving.');
      return;
    }
    setSaving(true);
    try {
      const { data } = await apiPost(`/examinations/workflow/sheets/${sheetId}/archive`, {});
      toast.success(data.message || 'Draft archived.');
      setArchiveOpen(false);
      setDirty(false);
      await Promise.all([detail.refetch(), overview.refetch()]);
    } catch (error) {
      toast.error(error.message || 'Could not archive the draft.');
    } finally {
      setSaving(false);
    }
  }

  async function restoreDraft() {
    if (!sheetId) return;
    setSaving(true);
    try {
      const { data } = await apiPost(`/examinations/workflow/sheets/${sheetId}/restore`, {});
      toast.success(data.message || 'Draft restored.');
      await Promise.all([detail.refetch(), overview.refetch()]);
    } catch (error) {
      toast.error(error.message || 'Could not restore the draft.');
    } finally {
      setSaving(false);
    }
  }

  async function submitResults() {
    if (!sheetId || !confirmChecked) return;
    if (dirty) {
      setSubmitError({ message: 'Save your changes before submitting.' });
      return;
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const { data } = await apiPost(`/examinations/workflow/sheets/${sheetId}/submit`, { confirm: true });
      toast.success(data.message || 'Results submitted successfully. Editing is locked pending examination administrator approval.');
      setSubmitOpen(false);
      setConfirmChecked(false);
      setDirty(false);
      await Promise.all([detail.refetch(), overview.refetch()]);
    } catch (error) {
      setSubmitError(error);
      toast.error(error.message || 'Could not submit the results.');
    } finally {
      setSubmitting(false);
    }
  }

  const summary = overview.data?.summary || {};
  const isLoading = overview.loading && !overview.data;
  const overviewError = overview.error;
  const isAdminOverview = overview.data?.mode === 'admin';

  return (
    <div className="marks-page">
      {!sheetId && (
        <>
          <PageHeader
            title={isAdminOverview ? 'Marks Overview' : 'Marks Entry'}
            subtitle={isAdminOverview
              ? 'Monitor marks entry and submission across examinations, classes and subjects.'
              : 'Enter, save and submit marks for your assigned classes and subjects.'}
            actions={(
              <>
                {isAdminOverview && (
                  <Link className="btn btn-sm btn-outline-primary" to="/m/results">
                    <ShieldCheck size={15} /> Results Management
                  </Link>
                )}
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => overview.refetch()} disabled={overview.loading}>
                  <RefreshCw size={15} className={overview.loading ? 'animate-spin' : ''} /> Refresh
                </button>
              </>
            )}
          />

          {isAdminOverview && (
            <div className="marks-banner marks-banner-info mb-3">
              <ShieldCheck size={18} />
              <div>
                <strong>Examination administrator view.</strong> Review, approve, reopen and publish results from{' '}
                <Link to="/m/results">Results Management</Link>. Marks sheets below are read-only here.
              </div>
            </div>
          )}

          <div className="marks-kpi-grid mb-3">
            <StatCard label="Assigned Sheets" value={summary.total_expected ?? 0} icon={ClipboardList} tone="brand" hint={`${summary.total_sheets ?? 0} configured`} />
            <StatCard label="Drafts" value={summary.draft ?? 0} icon={PenLine} tone="neutral" hint="Not submitted yet" />
            <StatCard label="Submitted" value={summary.submitted ?? 0} icon={Send} tone="info" hint="Waiting for review" />
            <StatCard label="Corrections" value={summary.correction_requested ?? 0} icon={AlertTriangle} tone="warn" hint="Teacher action needed" />
            <StatCard label="Approved" value={summary.approved ?? 0} icon={CheckCircle2} tone="ok" hint="Ready for publication" />
            <StatCard label="Published" value={summary.published ?? 0} icon={Megaphone} tone="ok" hint="Visible to students" />
          </div>

          <div className="card-soft p-3 mb-3 marks-filter-card">
            <div className="marks-filter-grid">
              <div>
                <label className="form-label">Examination</label>
                <select className="form-select form-select-sm" value={filters.examination_id} onChange={(event) => setFilter('examination_id', event.target.value)}>
                  <option value="">All examinations</option>
                  {(filterOptions.examinations || []).map((option) => (
                    <option key={option.id} value={option.id}>{option.name || 'Examination'}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label">Class</label>
                <select className="form-select form-select-sm" value={filters.class_id} onChange={(event) => setFilter('class_id', event.target.value)}>
                  <option value="">All classes</option>
                  {(filterOptions.classes || []).map((option) => (
                    <option key={option.id} value={option.id}>{option.name || 'Class'}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label">Section</label>
                <select className="form-select form-select-sm" value={filters.section_id} onChange={(event) => setFilter('section_id', event.target.value)}>
                  <option value="">All sections</option>
                  {(filterOptions.sections || []).map((option) => (
                    <option key={option.id} value={option.id}>{option.name || 'Section'}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label">Subject</label>
                <select className="form-select form-select-sm" value={filters.subject_id} onChange={(event) => setFilter('subject_id', event.target.value)}>
                  <option value="">All subjects</option>
                  {(filterOptions.subjects || []).map((option) => (
                    <option key={option.id} value={option.id}>{option.name || 'Subject'}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label">Status</label>
                <select className="form-select form-select-sm" value={filters.status} onChange={(event) => setFilter('status', event.target.value)}>
                  <option value="">All statuses</option>
                  {Object.entries(SHEET_STATUS).map(([value, meta]) => (
                    <option key={value} value={value}>{meta.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="form-label">Search</label>
                <div className="input-group input-group-sm">
                  <span className="input-group-text"><Search size={14} /></span>
                  <input className="form-control" placeholder="Exam, class, subject…" value={filters.q} onChange={(event) => setFilter('q', event.target.value)} />
                </div>
              </div>
            </div>
          </div>

          <div className="card-soft">
            <div className="marks-card-head">
              <div>
                <div className="fw-semibold">Assigned Marks Sheets</div>
                <div className="marks-muted-small">{filteredSheets.length} of {allSheets.length} sheets shown</div>
              </div>
              <Badge tone="brand">{filteredSheets.length}</Badge>
            </div>

            {isLoading ? <Spinner label="Loading marks sheets…" /> : overviewError ? (
              <div className="p-3"><ErrorState error={overviewError} onRetry={() => overview.refetch()} /></div>
            ) : filteredSheets.length === 0 ? (
              <EmptyState
                icon={ClipboardCheck}
                title="No marks sheets found"
                hint={isAdminOverview
                  ? 'No marks sheets match these filters. Configure an examination first.'
                  : 'Your examination officer has not assigned you to an examination class and subject yet.'}
              />
            ) : (
              <>
                <div className="table-responsive marks-overview-table">
                  <table className="table table-hover align-middle">
                    <thead>
                      <tr>
                        <th>Examination</th>
                        <th>Class / Section</th>
                        <th>Subject</th>
                        {isAdminOverview && <th>Teacher</th>}
                        <th>Students</th>
                        <th>Completion</th>
                        <th>Deadline</th>
                        <th>Status</th>
                        <th className="text-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredSheets.map((row) => {
                        const reviewed = REVIEWED_STATUSES.includes(row.status);
                        const examOpen = !['published', 'archived'].includes(row.examination_status);
                        const editable = examOpen && EDITABLE_STATUSES.includes(row.status);
                        const overdue = row.submission_deadline
                          && new Date(row.submission_deadline).getTime() < Date.now()
                          && !reviewed;
                        return (
                          <tr key={row.id}>
                            <td>
                              <div className="fw-semibold">{row.examination_name}</div>
                              <div className="marks-muted-small">{row.academic_year_name || 'Academic year not set'}</div>
                            </td>
                            <td>
                              <div className="fw-semibold">{row.class_name || 'Class'}</div>
                              <div className="marks-muted-small">{row.section_name || 'All sections'}</div>
                            </td>
                            <td>{row.subject_name || 'Subject'}</td>
                            {isAdminOverview && <td>{row.teacher_name || <span className="text-muted">Unassigned</span>}</td>}
                            <td className="tabular-nums">{row.total_students}</td>
                            <td>
                              <div className="d-flex align-items-center gap-2">
                                <CompletionBar value={row.completion_percent} />
                                <span className="marks-muted-small tabular-nums">{row.completion_percent || 0}%</span>
                              </div>
                            </td>
                            <td>
                              <span className={overdue ? 'marks-deadline-overdue' : ''}>
                                {row.submission_deadline ? dateOnly(row.submission_deadline) : 'No deadline'}
                              </span>
                              {overdue && <div className="marks-muted-small text-danger">Overdue</div>}
                            </td>
                            <td><SheetStatus status={row.status} /></td>
                            <td>
                              <div className="marks-overview-actions justify-content-end">
                                {isAdminOverview ? (
                                  <Link className="btn btn-sm btn-outline-secondary" to={`/m/results?sheet=${row.id}`}>
                                    <Eye size={14} /> Review
                                  </Link>
                                ) : (
                                  <>
                                    {editable && (
                                      <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => openSheet(row.id)}>
                                        <PenLine size={14} /> {actionLabel(row.status)}
                                      </button>
                                    )}
                                    {row.status === 'archived_draft' && examOpen && (
                                      <button type="button" className="btn btn-sm btn-primary" onClick={() => openSheet(row.id)}>
                                        <Undo2 size={14} /> Restore
                                      </button>
                                    )}
                                    {examOpen && ['draft', 'correction_requested', 'reopened'].includes(row.status) && (
                                      <button type="button" className="btn btn-sm btn-primary" onClick={() => openSheet(row.id, { submit: true })}>
                                        <Send size={14} /> {row.status === 'draft' ? 'Submit' : 'Resubmit'}
                                      </button>
                                    )}
                                    {reviewed && (
                                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openSheet(row.id)}>
                                        <Eye size={14} /> View Only
                                      </button>
                                    )}
                                    {editable && (
                                      <button type="button" className="btn btn-icon sm" title="Archive draft" onClick={() => { openSheet(row.id); setArchiveOpen(true); }}>
                                        <Archive size={14} />
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="marks-mobile-list p-3">
                  {filteredSheets.map((row) => (
                    <div className="marks-mobile-card" key={row.id}>
                      <div className="d-flex justify-content-between align-items-start gap-2">
                        <div>
                          <div className="fw-semibold">{row.examination_name}</div>
                          <div className="marks-muted-small">{row.class_name || 'Class'} · {row.section_name || 'All sections'} · {row.subject_name}</div>
                        </div>
                        <SheetStatus status={row.status} />
                      </div>
                      <div className="marks-mobile-meta">
                        <span><Users size={13} /> {row.total_students} students</span>
                        <span><Clock3 size={13} /> {row.submission_deadline ? dateOnly(row.submission_deadline) : 'No deadline'}</span>
                      </div>
                      <div className="d-flex align-items-center gap-2">
                        <CompletionBar value={row.completion_percent} />
                        <span className="marks-muted-small tabular-nums">{row.completion_percent || 0}%</span>
                      </div>
                      <div className="marks-mobile-actions">
                        {isAdminOverview ? (
                          <Link className="btn btn-sm btn-outline-secondary" to={`/m/results?sheet=${row.id}`}><Eye size={14} /> Review</Link>
                        ) : (
                          <>
                            <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => openSheet(row.id)}>
                              <PenLine size={14} /> {actionLabel(row.status)}
                            </button>
                            {['draft', 'correction_requested', 'reopened'].includes(row.status) && (
                              <button type="button" className="btn btn-sm btn-primary" onClick={() => openSheet(row.id, { submit: true })}>
                                <Send size={14} /> Submit
                              </button>
                            )}
                            {row.status === 'archived_draft' && (
                              <button type="button" className="btn btn-sm btn-primary" onClick={() => openSheet(row.id)}>
                                <Undo2 size={14} /> Restore
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </>
      )}

      {sheetId && (
        <>
          {detail.loading && !detailData ? (
            <div className="card-soft p-4"><Spinner label="Loading marks sheet…" /></div>
          ) : detail.error ? (
            <div className="card-soft p-3">
              <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
              <button type="button" className="btn btn-sm btn-outline-secondary mt-3" onClick={closeSheet}>
                <ArrowLeft size={15} /> Back to marks sheets
              </button>
            </div>
          ) : detailData && (
            <>
              <PageHeader
                title={sheet.examination_name}
                subtitle={`${sheet.class_name || 'Class'}${sheet.section_name ? ` · ${sheet.section_name}` : ''} · ${sheet.subject_name || 'Subject'}`}
                actions={(
                  <>
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={closeSheet}>
                      <ArrowLeft size={15} /> All Sheets
                    </button>
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => detail.refetch()} disabled={detail.loading}>
                      <RefreshCw size={15} className={detail.loading ? 'animate-spin' : ''} /> Refresh
                    </button>
                  </>
                )}
              />

              <div className="marks-detail-hero card-soft">
                <div className="marks-detail-hero-main">
                  <div className="marks-detail-icon"><ClipboardList size={24} /></div>
                  <div>
                    <div className="marks-eyebrow">Marks entry sheet</div>
                    <div className="marks-detail-title">{sheet.examination_name}</div>
                    <div className="marks-detail-meta">
                      <span><BookOpen size={14} /> {sheet.subject_name || 'Subject'}</span>
                      <span><Users size={14} /> {sheet.class_name || 'Class'}{sheet.section_name ? ` · ${sheet.section_name}` : ''}</span>
                      <span><CalendarClock size={14} /> {sheet.submission_deadline ? `Deadline ${dateTime(sheet.submission_deadline)}` : 'No deadline set'}</span>
                    </div>
                  </div>
                </div>
                <div className="marks-detail-side">
                  <SheetStatus status={sheet.status} />
                  <div className="marks-muted-small">Version {sheet.version || 0}</div>
                  {sheet.submitted_at && <div className="marks-muted-small">Submitted {dateTime(sheet.submitted_at)}</div>}
                </div>
              </div>

              <div className="marks-detail-grid my-3">
                <div className="marks-info-tile"><span>Students</span><strong>{localSummary.totalStudents}</strong></div>
                <div className="marks-info-tile"><span>Complete</span><strong className="text-success">{localSummary.complete}</strong></div>
                <div className="marks-info-tile"><span>Missing</span><strong className={missingCount ? 'text-danger' : ''}>{missingCount}</strong></div>
                <div className="marks-info-tile"><span>Class average</span><strong>{localSummary.average}%</strong></div>
                <div className="marks-info-tile"><span>Total maximum</span><strong>{totalMaximum}</strong></div>
                <div className="marks-info-tile"><span>Submission progress</span><strong>{localSummary.completionPercent}%</strong></div>
              </div>

              {sheet.status === 'correction_requested' || sheet.status === 'reopened' ? (
                <div className="marks-banner marks-banner-warn mb-3">
                  <AlertTriangle size={18} />
                  <div>
                    <strong>{sheet.status === 'correction_requested' ? 'Correction requested.' : 'Results reopened.'}</strong>{' '}
                    {sheet.reopen_reason || 'An administrator has asked you to correct this sheet.'} Edit the marks and resubmit; the previous submitted version is preserved.
                  </div>
                </div>
              ) : sheet.status === 'archived_draft' ? (
                <div className="marks-banner marks-banner-neutral mb-3">
                  <Archive size={18} />
                  <div><strong>Archived draft.</strong> This sheet is not submitted and is not official. Restore it to continue editing.</div>
                </div>
              ) : REVIEWED_STATUSES.includes(sheet.status) ? (
                <div className={`marks-banner mb-3 ${sheet.status === 'approved' || sheet.status === 'published' ? 'marks-banner-ok' : 'marks-banner-info'}`}>
                  <Lock size={18} />
                  <div>
                    {sheet.status === 'published'
                      ? 'These results are published. The sheet is locked and visible to students and parents.'
                      : sheet.status === 'approved'
                        ? 'These results are approved. Editing is locked; publication is a separate administrator step.'
                        : 'Results submitted successfully. Editing is locked pending examination administrator approval.'}
                  </div>
                </div>
              ) : null}

              {!permissions.can_edit && !REVIEWED_STATUSES.includes(sheet.status) && sheet.status !== 'archived_draft' && (
                <div className="marks-banner marks-banner-warn mb-3">
                  <Info size={18} />
                  <div>You have view-only access to this sheet. Only the assigned subject teacher can edit these marks.</div>
                </div>
              )}

              {sheet.instructions && (
                <div className="marks-instructions mb-3">
                  <Info size={16} />
                  <div><strong>Submission instructions:</strong> {sheet.instructions}</div>
                </div>
              )}

              <div className="card-soft">
                <div className="marks-card-head">
                  <div>
                    <div className="fw-semibold">Student marks</div>
                    <div className="marks-muted-small">
                      {components.length > 1 ? `${components.length} assessment components` : 'Total marks'} · Maximum {totalMaximum}
                    </div>
                  </div>
                  <div className="d-flex align-items-center gap-2">
                    <span className={`marks-mini-pill ${invalidCount ? 'is-danger' : ''}`}>{invalidCount ? `${invalidCount} invalid` : 'Marks valid'}</span>
                    <span className={`marks-mini-pill ${missingCount ? 'is-warn' : 'is-ok'}`}>{missingCount ? `${missingCount} incomplete` : 'All complete'}</span>
                  </div>
                </div>

                <div className="table-responsive marks-sheet-scroll">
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
                        <th className="marks-remarks-col">Remarks</th>
                        <th className="text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row, index) => (
                        <tr key={row.id} className={row.invalid ? 'marks-row-invalid' : ''}>
                          <td>
                            <div className="marks-student-cell">
                              <span className="marks-student-index">{index + 1}</span>
                              <span className="marks-avatar">{(row.full_name || '?').slice(0, 1).toUpperCase()}</span>
                              <div className="min-width-0">
                                <div className="fw-semibold text-truncate">{row.full_name}</div>
                                <div className="marks-muted-small">{row.admission_number || 'No admission number'}</div>
                              </div>
                            </div>
                          </td>
                          {row.localMarks.map((mark) => (
                            <td key={componentKey(mark.component)} className="text-center">
                              <input
                                className={`form-control form-control-sm marks-input ${mark.invalid ? 'is-invalid' : ''} ${mark.missing ? 'is-missing' : ''}`}
                                type="number"
                                min="0"
                                max={mark.component.maximum_marks}
                                step="0.01"
                                inputMode="decimal"
                                data-mark-input
                                aria-label={`${row.full_name} ${mark.component.name}`}
                                value={mark.raw}
                                disabled={!permissions.can_edit}
                                onChange={(event) => updateMark(row.id, mark.component, event.target.value)}
                                onKeyDown={moveFocus}
                              />
                              {mark.invalid && <div className="marks-input-error">0–{mark.component.maximum_marks}</div>}
                            </td>
                          ))}
                          <td className="text-center">
                            <div className="marks-total">{row.total}</div>
                            <div className="marks-muted-small">of {totalMaximum}</div>
                          </td>
                          <td className="text-center"><span className="marks-percent">{row.percentage}%</span></td>
                          <td className="text-center">
                            {row.grade ? <Badge tone="brand">{row.grade.grade_label}</Badge> : <span className="text-muted">—</span>}
                          </td>
                          <td>
                            <input
                              className="form-control form-control-sm marks-remark-input"
                              placeholder="Optional remark"
                              value={remarks[row.id] || ''}
                              disabled={!permissions.can_edit}
                              maxLength={500}
                              onChange={(event) => updateRemark(row.id, event.target.value)}
                            />
                          </td>
                          <td className="text-center">
                            <Badge tone={row.entryStatus === 'complete' ? 'ok' : row.entryStatus === 'partial' ? 'warn' : 'neutral'}>
                              {row.entryStatus === 'complete' ? 'Complete' : row.entryStatus === 'partial' ? 'Partial' : 'Missing'}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="marks-mobile-list p-3">
                  {rows.map((row, index) => (
                    <div className={`marks-mobile-card ${row.invalid ? 'marks-mobile-card-invalid' : ''}`} key={row.id}>
                      <div className="d-flex justify-content-between align-items-start gap-2">
                        <div className="marks-student-cell">
                          <span className="marks-student-index">{index + 1}</span>
                          <span className="marks-avatar">{(row.full_name || '?').slice(0, 1).toUpperCase()}</span>
                          <div>
                            <div className="fw-semibold">{row.full_name}</div>
                            <div className="marks-muted-small">{row.admission_number || 'No admission number'}</div>
                          </div>
                        </div>
                        <Badge tone={row.entryStatus === 'complete' ? 'ok' : row.entryStatus === 'partial' ? 'warn' : 'neutral'}>
                          {row.entryStatus === 'complete' ? 'Complete' : row.entryStatus === 'partial' ? 'Partial' : 'Missing'}
                        </Badge>
                      </div>
                      <div className="marks-mobile-component-grid">
                        {row.localMarks.map((mark) => (
                          <div key={componentKey(mark.component)}>
                            <label className="form-label">
                              {mark.component.name} <span className="text-muted">/ {mark.component.maximum_marks}</span>
                            </label>
                            <input
                              className={`form-control form-control-sm marks-input ${mark.invalid ? 'is-invalid' : ''} ${mark.missing ? 'is-missing' : ''}`}
                              type="number"
                              min="0"
                              max={mark.component.maximum_marks}
                              step="0.01"
                              inputMode="decimal"
                              data-mark-input
                              value={mark.raw}
                              disabled={!permissions.can_edit}
                              onChange={(event) => updateMark(row.id, mark.component, event.target.value)}
                              onKeyDown={moveFocus}
                            />
                            {mark.invalid && <div className="marks-input-error">0–{mark.component.maximum_marks}</div>}
                          </div>
                        ))}
                      </div>
                      <div className="marks-mobile-total">
                        <span>Total <strong>{row.total}</strong> / {totalMaximum}</span>
                        <span>{row.percentage}%</span>
                        {row.grade ? <Badge tone="brand">{row.grade.grade_label}</Badge> : null}
                      </div>
                      <div>
                        <label className="form-label">Remarks</label>
                        <input
                          className="form-control form-control-sm"
                          placeholder="Optional remark"
                          value={remarks[row.id] || ''}
                          disabled={!permissions.can_edit}
                          maxLength={500}
                          onChange={(event) => updateRemark(row.id, event.target.value)}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="marks-actionbar">
                  <div className="marks-actionbar-info">
                    <div className="fw-semibold">{localSummary.complete} of {localSummary.totalStudents} students complete</div>
                    <div className="marks-muted-small">
                      {invalidCount ? `${invalidCount} invalid mark${invalidCount === 1 ? '' : 's'}` : `${localSummary.missingMarks} required mark${localSummary.missingMarks === 1 ? '' : 's'} missing`}
                      {dirty ? ' · Unsaved changes' : ''}
                    </div>
                  </div>
                  <div className="marks-actionbar-buttons">
                    {canRestore ? (
                      <button type="button" className="btn btn-primary" onClick={restoreDraft} disabled={saving}>
                        <Undo2 size={15} /> {saving ? 'Restoring…' : 'Restore Draft'}
                      </button>
                    ) : (
                      <>
                        {permissions.can_save_draft && (
                          <button type="button" className="btn btn-outline-secondary" onClick={saveDraft} disabled={!canSave}>
                            <Save size={15} /> {saving ? 'Saving…' : 'Save as Draft'}
                          </button>
                        )}
                        {canArchive && (
                          <button
                            type="button"
                            className="btn btn-outline-secondary"
                            onClick={() => setArchiveOpen(true)}
                            disabled={saving || dirty}
                            title={dirty ? 'Save your changes before archiving.' : ''}
                          >
                            <Archive size={15} /> Archive Draft
                          </button>
                        )}
                        {permissions.can_submit && (
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => { setSubmitError(null); setSubmitOpen(true); }}
                            disabled={!canSubmitLocal || saving || submitting}
                            title={!canSubmitLocal ? submitBlockedReason : ''}
                          >
                            <Send size={15} /> {sheet.version > 0 ? 'Resubmit Results' : 'Submit Results'}
                          </button>
                        )}
                      </>
                    )}
                    {!permissions.can_edit && !permissions.can_submit && !permissions.can_restore && (
                      <span className="marks-locked-pill"><Lock size={14} /> View only</span>
                    )}
                  </div>
                </div>
              </div>

              <div className="card-soft mt-3">
                <button
                  type="button"
                  className="marks-history-toggle"
                  onClick={() => setShowHistory((current) => !current)}
                  aria-expanded={showHistory}
                >
                  <span><History size={17} /> Submission history</span>
                  <span className="d-flex align-items-center gap-2">
                    <span className="marks-muted-small">{detailData.events?.length || 0} events · {detailData.versions?.length || 0} versions</span>
                    {showHistory ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  </span>
                </button>
                {showHistory && (
                  <div className="marks-history-body">
                    <div className="row g-3">
                      <div className="col-lg-7">
                        <div className="fw-semibold mb-2">Workflow events</div>
                        {(detailData.events || []).length === 0 ? (
                          <div className="text-muted small">No events yet.</div>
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
                        <div className="fw-semibold mb-2">Submitted versions</div>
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
                  </div>
                )}
              </div>

              <ConfirmDialog
                open={archiveOpen}
                title="Archive this draft?"
                message="Archiving keeps every entered mark but marks the sheet as an archived draft. It is not a submission and will not appear as official results. You can restore it later."
                confirmLabel="Archive Draft"
                danger={false}
                busy={saving}
                onConfirm={archiveDraft}
                onClose={() => setArchiveOpen(false)}
              />

              <Modal
                open={submitOpen}
                title={sheet.version > 0 ? 'Resubmit results for review' : 'Submit results for review'}
                subtitle={`${sheet.class_name || 'Class'}${sheet.section_name ? ` · ${sheet.section_name}` : ''} · ${sheet.subject_name || 'Subject'}`}
                icon={Send}
                size="lg"
                onClose={() => { if (!submitting) { setSubmitOpen(false); setConfirmChecked(false); setSubmitError(null); } }}
                footer={(
                  <>
                    <button type="button" className="btn btn-outline-secondary" onClick={() => { setSubmitOpen(false); setConfirmChecked(false); setSubmitError(null); }} disabled={submitting}>
                      Cancel
                    </button>
                    <button type="button" className="btn btn-primary" onClick={submitResults} disabled={!confirmChecked || !canSubmitLocal || submitting}>
                      <Send size={15} /> {submitting ? 'Submitting…' : sheet.version > 0 ? 'Resubmit Results' : 'Submit Results'}
                    </button>
                  </>
                )}
              >
                <div className="marks-submit-summary">
                  <div><span>Students</span><strong>{localSummary.totalStudents}</strong></div>
                  <div><span>Complete</span><strong className="text-success">{localSummary.complete}</strong></div>
                  <div><span>Missing</span><strong className={missingCount ? 'text-danger' : ''}>{missingCount}</strong></div>
                  <div><span>Class average</span><strong>{localSummary.average}%</strong></div>
                </div>

                {submitError && (
                  <div className="state-alert mt-3">
                    <AlertTriangle size={18} className="mt-1 flex-shrink-0" />
                    <div>
                      <div className="fw-semibold">{submitError.message}</div>
                      {Array.isArray(submitError.details?.missing) && submitError.details.missing.length > 0 && (
                        <div className="small mt-1">
                          {submitError.details.missing.slice(0, 8).map((item) => (
                            <div key={item.student_id}>{item.student_name || item.admission_number || 'Student'} — {item.missing_count} missing</div>
                          ))}
                          {submitError.details.missing.length > 8 && <div>and {submitError.details.missing.length - 8} more…</div>}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {missingCount > 0 ? (
                  <div className="marks-submit-warning mt-3">
                    <AlertTriangle size={18} />
                    <div>
                      <strong>Incomplete marks.</strong> Every student needs a mark in each required assessment component. The
                      {' '}{missingCount} highlighted student{missingCount === 1 ? '' : 's'} still need attention. Submit is disabled until they are complete.
                    </div>
                  </div>
                ) : (
                  <div className="marks-submit-warning mt-3">
                    <Lock size={18} />
                    <div>
                      <strong>One-time submission.</strong> After submission, editing is locked pending examination administrator approval.
                      {sheet.version > 0 ? ' A new version will be created and the previous submitted version will be preserved.' : ''}
                    </div>
                  </div>
                )}

                <label className="form-check marks-confirm-check mt-3">
                  <input
                    className="form-check-input"
                    type="checkbox"
                    checked={confirmChecked}
                    onChange={(event) => setConfirmChecked(event.target.checked)}
                  />
                  <span className="form-check-label">
                    I have reviewed every student&apos;s marks. I understand this is a final submission and the sheet will be locked for editing.
                  </span>
                </label>
              </Modal>
            </>
          )}
        </>
      )}
    </div>
  );
}
