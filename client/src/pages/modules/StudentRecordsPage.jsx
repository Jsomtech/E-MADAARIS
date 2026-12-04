// Student Records page: clean administrative directory with ID badges, photo avatars,
// batch subtitle, parent link, admin-managed password reveal/copy, quick actions & modals.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  Check, ChevronLeft, ChevronRight, Copy, Download, Eye, EyeOff, FileDown, Filter,
  History, KeyRound, Loader2, Pencil, Plus, Recycle, Search, Shuffle, Trash2, Upload,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { apiDelete, apiGet, apiPost, apiSweep, downloadFile, sweepFailure } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { invalidateOptionCache } from '../../components/EntityPage.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner, StatusBadge, dateOnly } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';
import StudentImportModal from '../../components/students/StudentImportModal.jsx';
import StudentPackPanel from '../../components/transfers/StudentPackPanel.jsx';
import { isTeacherOnlyAccount } from '../../components/timetable/teacherTimetable.js';
import TeacherStudentsPage from '../school/TeacherStudentsPage.jsx';
import StudentFormModal from '../school/StudentFormModal.jsx';

const PAGE_SIZE = 25;

const STATUS_OPTIONS = ['active', 'inactive', 'transferred', 'withdrawn', 'graduated'];

function studentFullName(s) {
  return s?.full_name || [s?.first_name, s?.middle_name, s?.last_name].filter(Boolean).join(' ') || '—';
}

function initialsOf(name) {
  return String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

function batchLabelOf(row) {
  const yearName = row?.academic_years?.name;
  if (yearName) {
    const m = String(yearName).match(/(19|20)\d{2}/);
    return m ? `Batch ${m[0]}` : `Batch ${yearName}`;
  }
  const adm = String(row?.admission_date || '').slice(0, 4);
  return /^\d{4}$/.test(adm) ? `Batch ${adm}` : '';
}

function StudentAvatar({ student }) {
  const [broken, setBroken] = useState(false);
  const name = studentFullName(student);
  useEffect(() => { setBroken(false); }, [student?.photo_url]);

  return (
    <span className="sr-avatar" aria-hidden="true">
      {student?.photo_url && !broken
        ? <img src={student.photo_url} alt="" onError={() => setBroken(true)} />
        : initialsOf(name)}
    </span>
  );
}

function PasswordCell({ student, onManagePassword }) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [password, setPassword] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setRevealed(false);
    setPassword('');
    setIsPrivate(false);
    setCopied(false);
  }, [student.id, student.updated_at, student.user_id]);

  const fetchCredential = async () => {
    const { data } = await apiGet(`/school/students/${student.id}/credential`);
    return data?.password || '';
  };

  const toggleReveal = async () => {
    if (revealed) {
      setRevealed(false);
      return;
    }
    if (password) {
      setRevealed(true);
      return;
    }
    setLoading(true);
    try {
      const pw = await fetchCredential();
      setPassword(pw);
      setIsPrivate(false);
      setRevealed(true);
    } catch (error) {
      if (error.status === 404) {
        setIsPrivate(true);
        toast.info(error.message);
      } else {
        toast.error(error.message);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleCopy = async () => {
    let pw = password;
    if (!pw) {
      setLoading(true);
      try {
        pw = await fetchCredential();
        setPassword(pw);
        setIsPrivate(false);
      } catch (error) {
        if (error.status === 404) setIsPrivate(true);
        toast.info(error.message);
        setLoading(false);
        return;
      } finally {
        setLoading(false);
      }
    }
    try {
      await navigator.clipboard.writeText(pw);
      setCopied(true);
      toast.success(t('sections.copied', { defaultValue: 'Password copied.' }));
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.info(pw);
    }
  };

  if (isPrivate) {
    return (
      <div className="d-inline-flex align-items-center gap-2">
        <span className="sr-pw-private" title={t('sections.privatePasswordHint', { defaultValue: 'Changed by student — click Reset to set a new admin-managed password' })}>
          {t('sections.privateLabel', { defaultValue: 'Private' })}
        </span>
        <button type="button" className="sr-pw-btn text-primary" onClick={() => onManagePassword?.(student)}>
          {t('sections.resetLabel', { defaultValue: 'Reset' })}
        </button>
      </div>
    );
  }

  return (
    <div className="sr-pw-cell">
      <span className="sr-pw-box">
        {revealed && password ? password : '••••••••'}
      </span>
      <button
        type="button"
        className="sr-pw-btn"
        disabled={loading}
        onClick={toggleReveal}
        title={revealed ? t('sections.hidePassword', { defaultValue: 'Hide password' }) : t('sections.showPassword', { defaultValue: 'Show password' })}
        aria-label={revealed ? t('sections.hidePassword', { defaultValue: 'Hide password' }) : t('sections.showPassword', { defaultValue: 'Show password' })}
      >
        {loading ? <Loader2 size={14} className="animate-spin" /> : (revealed ? <EyeOff size={14} /> : <Eye size={14} />)}
      </button>
      <button
        type="button"
        className="sr-pw-btn sr-pw-copy"
        disabled={loading}
        onClick={handleCopy}
        title={t('sections.copyPassword', { defaultValue: 'Copy password' })}
        aria-label={t('sections.copyPassword', { defaultValue: 'Copy password' })}
      >
        {copied ? <Check size={14} className="text-success" /> : <Copy size={14} />}
      </button>
    </div>
  );
}

export default function StudentRecordsPage(props = {}) {
  const { profile, can } = useAuth();
  if (isTeacherOnlyAccount(profile, can)) {
    return <TeacherStudentsPage />;
  }
  return <AdminStudentRecordsPage {...props} />;
}

function AdminStudentRecordsPage({ query: initialQuery = {} }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can, profile } = useAuth();

  const canView = can('students.view');
  const canCreate = can('students.create') || can('students.manage');
  const canEdit = can('students.edit') || can('students.manage');
  const canDelete = can('students.delete') || can('students.manage');
  const canManagePasswords = canEdit || can('users.edit');
  const canTrash = can('school.edit');
  const mayClearance = can('students.export');

  const [page, setPage] = useState(1);
  const [draftQ, setDraftQ] = useState('');
  const [draftYear, setDraftYear] = useState('');
  const [draftStatus, setDraftStatus] = useState('');
  const [applied, setApplied] = useState({
    q: '',
    academic_year_id: '',
    status: '',
    class_id: initialQuery.class_id || '',
  });

  const [formState, setFormState] = useState({ open: false, row: null });
  const [importOpen, setImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearText, setClearText] = useState('');
  const [clearing, setClearing] = useState(false);

  const [viewStudent, setViewStudent] = useState(null);
  const [viewPack, setViewPack] = useState({ loading: false, data: null, error: null });
  const [clearanceBusy, setClearanceBusy] = useState(false);

  const [accountStudent, setAccountStudent] = useState(null);
  const [pwDraft, setPwDraft] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwSavedValue, setPwSavedValue] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setApplied((prev) => (prev.q === draftQ.trim() ? prev : { ...prev, q: draftQ.trim() }));
      setPage(1);
    }, 320);
    return () => clearTimeout(timer);
  }, [draftQ]);

  const queryParams = useMemo(() => ({
    page,
    pageSize: PAGE_SIZE,
    q: applied.q || undefined,
    academic_year_id: applied.academic_year_id || undefined,
    status: applied.status || undefined,
    class_id: applied.class_id || undefined,
  }), [page, applied]);

  const records = useApi('/school/students/records', queryParams, canView);
  const years = useApi('/school/students/academic-years', undefined, canView);
  const classes = useApi('/classes', { pageSize: 200 }, canView);
  const guardians = useApi('/school/students/guardians-options', undefined, canView);

  const schoolName = profile?.school?.school_name || '';
  const narrowed = Boolean(applied.q || applied.academic_year_id || applied.status || applied.class_id);
  const canBulkClear = canDelete && !narrowed && (records.total ?? 0) > 0;

  const applyFilters = (e) => {
    e?.preventDefault?.();
    setPage(1);
    setApplied((prev) => ({
      ...prev,
      q: draftQ.trim(),
      academic_year_id: draftYear,
      status: draftStatus,
    }));
  };

  const resetFilters = () => {
    setDraftQ('');
    setDraftYear('');
    setDraftStatus('');
    setPage(1);
    setApplied({ q: '', academic_year_id: '', status: '', class_id: '' });
  };

  const reloadAll = useCallback(() => {
    invalidateOptionCache();
    records.reload();
  }, [records]);

  const openViewModal = async (row) => {
    setViewStudent(row);
    setViewPack({ loading: true, data: null, error: null });
    try {
      const { data } = await apiGet(`/school/students/${row.id}/pack`);
      setViewPack({ loading: false, data, error: null });
    } catch (error) {
      setViewPack({ loading: false, data: null, error });
    }
  };

  const downloadClearance = async (row) => {
    setClearanceBusy(true);
    try {
      await downloadFile(
        `/school/clearance/${row.id}/document?purpose=clearance`,
        `${row.admission_number || 'student'}-clearance.pdf`,
      );
    } catch (error) {
      toast.error(error.message);
    } finally {
      setClearanceBusy(false);
    }
  };

  const openAccountModal = (row) => {
    setAccountStudent(row);
    setPwDraft('');
    setPwSavedValue('');
  };

  const updateStudentPassword = async (generate = false) => {
    if (!accountStudent) return;
    if (!generate && pwDraft.trim().length < 6) {
      toast.error(t('sections.passwordMin6', { defaultValue: 'Enter at least 6 characters or click Generate.' }));
      return;
    }
    setPwBusy(true);
    try {
      const body = generate ? { generate: true } : { password: pwDraft.trim() };
      const { data } = await apiPost(`/school/students/${accountStudent.id}/password`, body);
      setPwDraft(data.password);
      setPwSavedValue(data.password);
      toast.success(t('sections.studentPasswordSaved', { defaultValue: 'Student password updated.' }));
      reloadAll();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setPwBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await apiDelete(`/students/${deleteTarget.id}`);
      toast.success(t('sections.studentMovedToBin', { defaultValue: 'Student moved to Recycle Bin.' }));
      setDeleteTarget(null);
      reloadAll();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setDeleteBusy(false);
    }
  };

  const confirmClearAll = async () => {
    setClearing(true);
    try {
      const body = await apiSweep('/students/delete-all', { confirm: clearText });
      toast.success(t('sections.sectionCleared', {
        defaultValue: 'Deleted {{rows}} rows. They stay restorable in the recycle bin.',
        rows: body.data?.rows ?? 0,
      }));
      setClearOpen(false);
      setClearText('');
      reloadAll();
    } catch (error) {
      toast.error(sweepFailure(error));
    } finally {
      setClearing(false);
    }
  };

  const rows = records.data || [];
  const total = records.total ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const from = total ? (page - 1) * PAGE_SIZE + 1 : 0;
  const to = total ? Math.min(page * PAGE_SIZE, total) : 0;

  if (!canView) {
    return (
      <>
        <PageHeader title={t('sections.studentRecordsTitle', { defaultValue: 'Student Records' })} />
        <div className="card-soft">
          <EmptyState title={t('sections.noPermissionStudents', { defaultValue: 'Viewing student records requires the students.view permission.' })} />
        </div>
      </>
    );
  }

  return (
    <div className="sr-page">
      <div className="sr-page-top">
        <h1 className="sr-page-title">{t('sections.studentRecordsTitle', { defaultValue: 'Student Records' })}</h1>
      </div>

      <div className="sr-card">
        {/* Card header: title + action buttons */}
        <div className="sr-card-header">
          <div className="sr-card-title-wrap">
            <h2 className="sr-card-title">
              {schoolName
                ? t('sections.allStudentsInSchool', { defaultValue: 'All Students ({{school}})', school: schoolName })
                : t('sections.allStudents', { defaultValue: 'All Students' })}
            </h2>
            {records.total != null && (
              <span className="sr-count-pill">{records.total}</span>
            )}
          </div>

          <div className="sr-toolbar">
            {canCreate && (
              <>
                <button
                  type="button"
                  className="btn btn-sm btn-sr-template d-inline-flex align-items-center gap-1"
                  onClick={() => downloadFile('/school/students/import-template?format=xlsx', 'student-import-template.xlsx')
                    .catch((e) => toast.error(e.message))}
                >
                  <Download size={14} /> {t('sections.downloadTemplate', { defaultValue: 'Download Template' })}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-sr-import d-inline-flex align-items-center gap-1"
                  onClick={() => setImportOpen(true)}
                >
                  <Upload size={14} /> {t('sections.importCsv', { defaultValue: 'Import CSV' })}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-sr-navy d-inline-flex align-items-center gap-1"
                  onClick={() => setFormState({ open: true, row: null })}
                >
                  <Plus size={14} /> {t('sections.addNewStudent', { defaultValue: 'Add New Student' })}
                </button>
              </>
            )}

            {canDelete && (records.total ?? 0) > 0 && (
              <button
                type="button"
                className="btn btn-sm btn-sr-danger-outline d-inline-flex align-items-center gap-1"
                disabled={!canBulkClear}
                title={narrowed ? t('sections.clearFiltersBeforeDeleteAll', { defaultValue: 'Clear search & filters before Delete All' }) : undefined}
                onClick={() => { setClearText(''); setClearOpen(true); }}
              >
                <Trash2 size={14} /> {t('sections.deleteAllTitle', { defaultValue: 'Delete All' })}
              </button>
            )}

            {canTrash && (
              <button
                type="button"
                className="btn btn-sm btn-sr-neutral-outline d-inline-flex align-items-center gap-1"
                onClick={() => navigate('/school/trash')}
              >
                <Recycle size={14} /> {t('sections.recycleBin', { defaultValue: 'Recycle Bin' })}
              </button>
            )}
          </div>
        </div>

        {/* Search + Filter row */}
        <form className="sr-filter-bar" onSubmit={applyFilters}>
          <div className="sr-search-box">
            <Search size={15} className="sr-search-icon" />
            <input
              type="text"
              className="form-control sr-filter-input"
              placeholder={t('sections.searchByNameOrId', { defaultValue: 'Search by name or ID...' })}
              value={draftQ}
              onChange={(e) => setDraftQ(e.target.value)}
            />
          </div>

          <select
            className="form-select sr-filter-select"
            value={draftYear}
            onChange={(e) => {
              const v = e.target.value;
              setDraftYear(v);
              setPage(1);
              setApplied((p) => ({ ...p, academic_year_id: v }));
            }}
            aria-label={t('sections.allYears', { defaultValue: 'All Years' })}
          >
            <option value="">{t('sections.allYears', { defaultValue: 'All Years' })}</option>
            {(years.data || []).map((y) => (
              <option key={y.id} value={y.id}>{y.name}</option>
            ))}
          </select>

          <select
            className="form-select sr-filter-select"
            value={draftStatus}
            onChange={(e) => {
              const v = e.target.value;
              setDraftStatus(v);
              setPage(1);
              setApplied((p) => ({ ...p, status: v }));
            }}
            aria-label={t('sections.allStatuses', { defaultValue: 'All Statuses' })}
          >
            <option value="">{t('sections.allStatuses', { defaultValue: 'All Statuses' })}</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>
            ))}
          </select>

          <button type="submit" className="btn btn-sr-navy sr-filter-btn d-inline-flex align-items-center justify-content-center gap-1">
            <Filter size={14} /> {t('sections.filterBtn', { defaultValue: 'Filter' })}
          </button>

          {narrowed && (
            <button type="button" className="btn btn-sm btn-link text-muted text-decoration-none px-2" onClick={resetFilters}>
              {t('sections.clear', { defaultValue: 'Clear' })}
            </button>
          )}
        </form>

        {/* Student Records Table */}
        {records.loading && !records.data ? (
          <div className="p-4"><Spinner label={t('common.loading')} /></div>
        ) : records.error ? (
          <div className="p-3"><ErrorState error={records.error} onRetry={records.reload} /></div>
        ) : (
          <div className="table-responsive">
            <table className="table sr-table align-middle mb-0">
              <thead>
                <tr>
                  <th>{t('sections.colStudentIdCode', { defaultValue: 'STUDENT ID CODE' })}</th>
                  <th>{t('sections.colStudentName', { defaultValue: 'NAME' })}</th>
                  <th>{t('sections.colStatus', { defaultValue: 'STATUS' })}</th>
                  <th>{t('sections.colGrade', { defaultValue: 'GRADE' })}</th>
                  <th>{t('sections.colParent', { defaultValue: 'PARENT' })}</th>
                  <th>{t('sections.colEnrollment', { defaultValue: 'ENROLLMENT' })}</th>
                  {canManagePasswords && (
                    <th>{t('sections.colPasswordAdmin', { defaultValue: 'PASSWORD (ADMIN-MANAGED)' })}</th>
                  )}
                  <th className="text-end">{t('sections.colActions', { defaultValue: 'ACTIONS' })}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const batch = batchLabelOf(row);
                  return (
                    <tr key={row.id}>
                      <td>
                        <span className="sr-id-pill">{row.admission_number || '—'}</span>
                      </td>
                      <td>
                        <div className="d-flex align-items-center gap-2">
                          <StudentAvatar student={row} />
                          <div className="min-w-0">
                            <div className="sr-student-name text-truncate">{studentFullName(row)}</div>
                            {batch && <div className="sr-student-batch">{batch}</div>}
                          </div>
                        </div>
                      </td>
                      <td>
                        <StatusBadge value={row.status} />
                      </td>
                      <td>
                        <span className="sr-grade-text">
                          {row.classes?.name || '—'}
                          {row.sections?.name ? ` · ${row.sections.name}` : ''}
                        </span>
                      </td>
                      <td>
                        <span className={row.primary_guardian ? 'sr-parent-name' : 'text-muted'}>
                          {row.primary_guardian?.full_name || '—'}
                        </span>
                      </td>
                      <td>
                        <span className="tabular-nums sr-date-text">{dateOnly(row.admission_date)}</span>
                      </td>
                      {canManagePasswords && (
                        <td>
                          <PasswordCell student={row} onManagePassword={openAccountModal} />
                        </td>
                      )}
                      <td className="text-end white-space-nowrap">
                        <div className="sr-actions-group">
                          <button
                            type="button"
                            className="sr-action-btn sr-action-view"
                            title={t('sections.viewStudentRecord', { defaultValue: 'View record' })}
                            aria-label={t('sections.viewStudentRecord', { defaultValue: 'View record' })}
                            onClick={() => openViewModal(row)}
                          >
                            <Eye size={14} />
                          </button>
                          {(canManagePasswords || mayClearance) && (
                            <button
                              type="button"
                              className="sr-action-btn sr-action-teal"
                              title={t('sections.loginAndClearance', { defaultValue: 'Password & Clearance' })}
                              aria-label={t('sections.loginAndClearance', { defaultValue: 'Password & Clearance' })}
                              onClick={() => openAccountModal(row)}
                            >
                              <History size={14} />
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              className="sr-action-btn sr-action-edit"
                              title={t('common.edit', { defaultValue: 'Edit' })}
                              aria-label={t('common.edit', { defaultValue: 'Edit' })}
                              onClick={() => setFormState({ open: true, row })}
                            >
                              <Pencil size={14} />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              className="sr-action-btn sr-action-delete"
                              title={t('common.delete', { defaultValue: 'Delete' })}
                              aria-label={t('common.delete', { defaultValue: 'Delete' })}
                              onClick={() => setDeleteTarget(row)}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!rows.length && (
                  <tr>
                    <td colSpan={canManagePasswords ? 8 : 7}>
                      <EmptyState title={t('sections.noStudents', { defaultValue: 'No students match this search' })} />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {total > 0 && (
          <div className="table-pager">
            <span className="tabular-nums">
              {from}–{to} {t('common.of')} {total} {t('common.rows')}
            </span>
            <div className="pager-group">
              <button
                type="button"
                className="btn btn-icon sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                aria-label={t('common.back')}
              >
                <ChevronLeft size={15} />
              </button>
              <span className="px-1 fw-semibold text-dark">{page} / {pages}</span>
              <button
                type="button"
                className="btn btn-icon sm"
                disabled={page >= pages}
                onClick={() => setPage((p) => p + 1)}
                aria-label={t('common.next')}
              >
                <ChevronRight size={15} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Student Modal */}
      <StudentFormModal
        open={formState.open}
        student={formState.row}
        years={years.data || []}
        defaultYearId={(years.data || []).find((y) => y.is_current)?.id || ''}
        classes={classes.data || []}
        classesLoading={classes.loading || (classes.data === null && !classes.error)}
        guardians={guardians.data || []}
        mayGuardian={can('guardians.create')}
        onClassesChanged={() => { classes.reload(); reloadAll(); }}
        onClose={() => setFormState({ open: false, row: null })}
        onCreated={() => { guardians.reload(); reloadAll(); }}
        onSaved={() => { guardians.reload(); reloadAll(); }}
      />

      {/* Bulk CSV / Excel Import */}
      <StudentImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => reloadAll()}
      />

      {/* View Full Student Pack Modal */}
      <Modal
        open={Boolean(viewStudent)}
        size="xl"
        title={viewStudent ? studentFullName(viewStudent) : ''}
        subtitle={viewStudent?.admission_number || ''}
        onClose={() => setViewStudent(null)}
        footer={
          <button type="button" className="btn btn-sr-close" onClick={() => setViewStudent(null)}>
            {t('common.close', { defaultValue: 'Close' })}
          </button>
        }
      >
        {viewPack.error ? (
          <ErrorState error={viewPack.error} onRetry={() => viewStudent && openViewModal(viewStudent)} />
        ) : (
          <StudentPackPanel
            pack={viewPack.data}
            loading={viewPack.loading}
            onDownload={mayClearance && viewStudent ? () => downloadClearance(viewStudent) : undefined}
            downloadBusy={clearanceBusy}
          />
        )}
      </Modal>

      {/* Account, Password Reset & Clearance Modal */}
      <Modal
        open={Boolean(accountStudent)}
        size="md"
        icon={KeyRound}
        title={accountStudent ? studentFullName(accountStudent) : ''}
        subtitle={accountStudent ? `${accountStudent.admission_number || '—'} · ${t('sections.loginAndClearance', { defaultValue: 'Password & Clearance' })}` : ''}
        onClose={() => setAccountStudent(null)}
        footer={
          <button type="button" className="btn btn-sr-close" onClick={() => setAccountStudent(null)}>
            {t('common.close', { defaultValue: 'Close' })}
          </button>
        }
      >
        {accountStudent && (
          <div className="d-flex flex-column gap-3">
            <div className="sr-subpanel">
              <div className="row g-2 small">
                <div className="col-6">
                  <div className="text-muted">{t('sections.studentRecordId', { defaultValue: 'Student Record ID' })}</div>
                  <div className="fw-semibold">{accountStudent.admission_number || '—'}</div>
                </div>
                <div className="col-6">
                  <div className="text-muted">{t('sections.attendancePercent', { defaultValue: 'Attendance (%)' })}</div>
                  <div className="fw-semibold">
                    {accountStudent.attendance_percent != null ? `${accountStudent.attendance_percent}%` : '—'}
                  </div>
                </div>
              </div>
            </div>

            {canManagePasswords && (
              <div>
                <label className="sr-field-label" htmlFor="sr-reset-pw">
                  <KeyRound size={14} className="text-primary" />
                  {t('sections.setStudentPassword', { defaultValue: 'Set or Generate Student Password' })}
                </label>
                <div className="input-group mb-2">
                  <input
                    id="sr-reset-pw"
                    type="text"
                    className="form-control sr-input"
                    value={pwDraft}
                    onChange={(e) => setPwDraft(e.target.value)}
                    placeholder={t('sections.enterNewPasswordMin6', { defaultValue: 'Min 6 characters…' })}
                  />
                  <button
                    type="button"
                    className="btn btn-outline-secondary d-inline-flex align-items-center gap-1"
                    disabled={pwBusy}
                    onClick={() => updateStudentPassword(true)}
                  >
                    {pwBusy ? <Loader2 size={14} className="animate-spin" /> : <Shuffle size={14} />}
                    {t('sections.generate', { defaultValue: 'Generate' })}
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-sr-navy d-inline-flex align-items-center gap-1"
                  disabled={pwBusy || pwDraft.trim().length < 6}
                  onClick={() => updateStudentPassword(false)}
                >
                  {pwBusy && <Loader2 size={14} className="animate-spin" />}
                  {t('sections.savePassword', { defaultValue: 'Save Password' })}
                </button>
                {pwSavedValue && (
                  <div className="alert alert-success small py-2 mt-2 mb-0 d-flex align-items-center justify-content-between gap-2">
                    <span>
                      {t('sections.activePasswordLabel', { defaultValue: 'Saved password' })}:{' '}
                      <code className="fw-bold">{pwSavedValue}</code>
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-success py-0"
                      onClick={() => navigator.clipboard?.writeText(pwSavedValue).then(() => toast.success(t('sections.copied', { defaultValue: 'Copied' })))}
                    >
                      <Copy size={12} />
                    </button>
                  </div>
                )}
              </div>
            )}

            {mayClearance && (
              <div className="border-top pt-3 d-flex align-items-center justify-content-between gap-2">
                <div className="small text-muted">
                  {t('students.clearanceHint', { defaultValue: 'Download official clearance PDF document' })}
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                  disabled={clearanceBusy}
                  onClick={() => downloadClearance(accountStudent)}
                >
                  {clearanceBusy ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
                  {t('students.clearance', { defaultValue: 'Clearance PDF' })}
                </button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Single Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        message={deleteTarget
          ? t('sections.deleteStudentConfirm', { defaultValue: 'Move {{name}} to the Recycle Bin?', name: studentFullName(deleteTarget) })
          : t('common.deleteConfirm')}
        busy={deleteBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      {/* Delete All Confirmation */}
      <Modal
        open={clearOpen}
        title={t('sections.deleteAllTitle', { defaultValue: 'Delete All' })}
        icon={Trash2}
        size="sm"
        onClose={() => { setClearOpen(false); setClearText(''); }}
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => { setClearOpen(false); setClearText(''); }}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="btn btn-danger d-inline-flex align-items-center gap-2"
              onClick={confirmClearAll}
              disabled={clearing || clearText.trim().toUpperCase() !== 'DELETE ALL'}
            >
              {clearing ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
              {t('sections.deleteAllTitle', { defaultValue: 'Delete All' })}
            </button>
          </>
        }
      >
        <p className="small text-muted">
          {t('sections.deleteAllHint', {
            defaultValue: 'This removes all {{count}} student records for the school and snapshots them into the recycle bin first so an administrator can restore them.',
            count: records.total ?? 0,
          })}
        </p>
        <label className="form-label small fw-semibold" htmlFor="sr-clear-confirm">
          {t('sections.typeDeleteAll', { defaultValue: 'Type “DELETE ALL” to confirm' })}
        </label>
        <input
          id="sr-clear-confirm"
          className="form-control"
          value={clearText}
          autoComplete="off"
          placeholder="DELETE ALL"
          onChange={(e) => setClearText(e.target.value)}
        />
      </Modal>
    </div>
  );
}
