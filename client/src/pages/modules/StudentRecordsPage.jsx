// Student Records directory: KPI sparklines, status tabs, filters, rich side inspector,
// admin-managed password reveal/copy, ID card generation, bulk import/export & clearance modals.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  ArrowRightLeft, BarChart3, BookOpen, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronLeft, ChevronRight, Clock, Copy, CreditCard, Download, Eye, EyeOff,
  FileDown, FileSpreadsheet, Filter, GraduationCap, KeyRound, Loader2,
  Mail, MapPin, MoreHorizontal, PauseCircle, Pencil, Phone, Plus, Printer, Recycle,
  School, Search, Shuffle, Trash2, Upload, User, Users, X, XCircle, Zap,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { apiDelete, apiGet, apiPost, apiSweep, downloadFile, sweepFailure } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import { invalidateOptionCache } from '../../components/EntityPage.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner, dateOnly } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';
import StudentImportModal from '../../components/students/StudentImportModal.jsx';
import StudentPackPanel from '../../components/transfers/StudentPackPanel.jsx';
import { isTeacherOnlyAccount } from '../../components/timetable/teacherTimetable.js';
import TeacherStudentsPage from '../school/TeacherStudentsPage.jsx';
import StudentFormModal from '../school/StudentFormModal.jsx';

import { shiftLabel } from './classUtils.js';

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

function ageFromDob(dob) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  const diff = Date.now() - d.getTime();
  if (diff <= 0) return null;
  return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
}

function statusPillMeta(status) {
  switch (status) {
    case 'active':
      return { label: 'Active', dot: '#16a34a', bg: '#dcfce7', color: '#15803d', icon: CheckCircle2 };
    case 'inactive':
      return { label: 'Inactive', dot: '#d97706', bg: '#fef3c7', color: '#b45309', icon: PauseCircle };
    case 'transferred':
      return { label: 'Transferred', dot: '#4f46e5', bg: '#eef2ff', color: '#4338ca', icon: ArrowRightLeft };
    case 'withdrawn':
      return { label: 'Withdrawn', dot: '#dc2626', bg: '#fee2e2', color: '#b91c1c', icon: XCircle };
    case 'graduated':
      return { label: 'Graduated', dot: '#7c3aed', bg: '#f3e8ff', color: '#6d28d9', icon: GraduationCap };
    default:
      return { label: String(status || 'Unknown'), dot: '#64748b', bg: '#f1f5f9', color: '#475569', icon: Clock };
  }
}

function Spark({ idPrefix, color, path }) {
  const gradId = `${idPrefix}-${color.replace('#', '')}`;
  return (
    <svg className="adm-sparkline" viewBox="0 0 140 34" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${path} L140,34 L0,34 Z`} fill={`url(#${gradId})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

function StudentAvatar({ student, size = 36, ring = false }) {
  const [broken, setBroken] = useState(false);
  const name = studentFullName(student);
  useEffect(() => { setBroken(false); }, [student?.photo_url]);

  if (student?.photo_url && !broken) {
    return (
      <img
        src={student.photo_url}
        alt=""
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className={`rounded-circle object-fit-cover flex-shrink-0 ${ring ? 'border border-2 border-white shadow-sm' : 'border'}`}
      />
    );
  }
  return (
    <span
      className={`avatar flex-shrink-0 ${ring ? 'border border-2 border-white shadow-sm' : ''}`}
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.34)) }}
      aria-hidden="true"
    >
      {initialsOf(name)}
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
  }, [student?.id, student?.updated_at, student?.user_id]);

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
  const { activeColors, school } = useTenant();

  const canView = can('students.view');
  const canCreate = can('students.create') || can('students.manage');
  const canEdit = can('students.edit') || can('students.manage');
  const canDelete = can('students.delete') || can('students.manage');
  const canManagePasswords = canEdit || can('users.edit');
  const canIdCard = can('students.manage');
  const canTrash = can('school.edit');
  const mayClearance = can('students.export');
  const mayExportCsv = can('students.export');
  const mayViewReports = can('reports.view') || can('students.export');

  const brandColor = activeColors?.primaryColor || '#5b3df5';
  const accentColor = activeColors?.accentColor || activeColors?.secondaryColor || '#4338ca';
  const schoolName = school?.school_name || profile?.school?.school_name || 'School';

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [draftQ, setDraftQ] = useState('');
  const [draftYear, setDraftYear] = useState('');
  const [draftClass, setDraftClass] = useState(initialQuery.class_id || '');
  const [draftStatus, setDraftStatus] = useState('');
  const [applied, setApplied] = useState({
    q: '',
    academic_year_id: '',
    status: '',
    class_id: initialQuery.class_id || '',
  });

  // Inspector & dropdown states
  const [selectedId, setSelectedId] = useState(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [profileTab, setProfileTab] = useState('overview'); // 'overview' | 'academic' | 'parent' | 'account'
  const [packCache, setPackCache] = useState({});
  const [packLoadingId, setPackLoadingId] = useState(null);
  const [openRowMenuId, setOpenRowMenuId] = useState(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const rowMenuRef = useRef(null);
  const exportMenuRef = useRef(null);

  // Modals (all existing features preserved)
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

  const [idCardModal, setIdCardModal] = useState(null);
  const [idCardBusy, setIdCardBusy] = useState(false);

  useEffect(() => {
    const close = (e) => {
      if (rowMenuRef.current && !rowMenuRef.current.contains(e.target)) setOpenRowMenuId(null);
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target)) setExportMenuOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setApplied((prev) => (prev.q === draftQ.trim() ? prev : { ...prev, q: draftQ.trim() }));
      setPage(1);
    }, 320);
    return () => clearTimeout(timer);
  }, [draftQ]);

  const queryParams = useMemo(() => ({
    page,
    pageSize,
    q: applied.q || undefined,
    academic_year_id: applied.academic_year_id || undefined,
    status: applied.status || undefined,
    class_id: applied.class_id || undefined,
  }), [page, pageSize, applied]);

  const records = useApi('/school/students/records', queryParams, canView);
  const years = useApi('/school/students/academic-years', undefined, canView);
  const classes = useApi('/classes', { pageSize: 200 }, canView);
  const guardians = useApi('/school/students/guardians-options', undefined, canView);

  const rows = useMemo(() => records.data || [], [records.data]);
  const total = records.total ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pages);
  const from = total ? (safePage - 1) * pageSize + 1 : 0;
  const to = total ? Math.min(safePage * pageSize, total) : 0;

  const stats = useMemo(() => {
    const s = records.meta?.stats;
    if (s) return s;
    const active = rows.filter((r) => r.status === 'active').length;
    const inactive = rows.filter((r) => r.status === 'inactive').length;
    const transferred = rows.filter((r) => r.status === 'transferred').length;
    const withdrawn = rows.filter((r) => r.status === 'withdrawn').length;
    const graduated = rows.filter((r) => r.status === 'graduated').length;
    return { total: total || rows.length, active, inactive, transferred, withdrawn, graduated };
  }, [records.meta?.stats, rows, total]);

  const narrowed = Boolean(applied.q || applied.academic_year_id || applied.status || applied.class_id);
  const canBulkClear = canDelete && !narrowed && total > 0;

  const selectedStudent = useMemo(() => {
    if (detailClosed) return null;
    return rows.find((r) => r.id === selectedId) || rows[0] || null;
  }, [detailClosed, rows, selectedId]);

  // Preload pack when selecting a student for right-hand inspector
  useEffect(() => {
    if (!selectedStudent?.id || !canView) return;
    if (packCache[selectedStudent.id]) return;
    let active = true;
    setPackLoadingId(selectedStudent.id);
    apiGet(`/school/students/${selectedStudent.id}/pack`)
      .then(({ data }) => {
        if (!active || !data) return;
        setPackCache((prev) => ({ ...prev, [selectedStudent.id]: data }));
      })
      .catch(() => {})
      .finally(() => { if (active) setPackLoadingId(null); });
    return () => { active = false; };
  }, [selectedStudent?.id, canView, packCache]);

  const selectedPack = selectedStudent?.id ? packCache[selectedStudent.id] || null : null;

  const selectStudent = useCallback((row, tab = null) => {
    setSelectedId(row.id);
    setDetailClosed(false);
    if (tab) setProfileTab(tab);
    setOpenRowMenuId(null);
  }, []);

  const applyFilters = (e) => {
    e?.preventDefault?.();
    setPage(1);
    setApplied({
      q: draftQ.trim(),
      academic_year_id: draftYear,
      status: draftStatus,
      class_id: draftClass,
    });
  };

  const resetFilters = () => {
    setDraftQ('');
    setDraftYear('');
    setDraftClass('');
    setDraftStatus('');
    setPage(1);
    setApplied({ q: '', academic_year_id: '', status: '', class_id: '' });
  };

  const reloadAll = useCallback(() => {
    invalidateOptionCache();
    setPackCache({});
    records.reload();
  }, [records]);

  const openViewModal = async (row) => {
    setOpenRowMenuId(null);
    setViewStudent(row);
    const cached = packCache[row.id];
    if (cached) {
      setViewPack({ loading: false, data: cached, error: null });
      return;
    }
    setViewPack({ loading: true, data: null, error: null });
    try {
      const { data } = await apiGet(`/school/students/${row.id}/pack`);
      setPackCache((prev) => ({ ...prev, [row.id]: data }));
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

  const generateIdCard = async (row) => {
    if (!canIdCard) {
      toast.info(t('sections.noIdCardPerm', { defaultValue: 'Generating ID cards requires the students.manage permission.' }));
      return;
    }
    setOpenRowMenuId(null);
    setIdCardBusy(true);
    try {
      const { data } = await apiPost('/school/id-cards/generate', { student_id: row.id });
      setIdCardModal({ card: data, student: row });
      toast.success(t('sections.idCardGenerated', { defaultValue: 'Verified student ID card generated.' }));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setIdCardBusy(false);
    }
  };

  const openAccountModal = (row) => {
    setOpenRowMenuId(null);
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

  const pageButtons = useMemo(() => {
    const start = Math.max(1, safePage - 2);
    const end = Math.min(pages, start + 4);
    const fixedStart = Math.max(1, end - 4);
    const nums = [];
    for (let i = fixedStart; i <= end; i += 1) nums.push(i);
    return nums;
  }, [safePage, pages]);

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

  const activePct = stats.total ? Math.round((stats.active / stats.total) * 100) : 0;
  const kpis = [
    {
      label: t('sections.totalStudents', { defaultValue: 'Total Students' }),
      value: stats.total ?? 0,
      sub: `${(years.data || []).length} batches`,
      icon: GraduationCap,
      tint: '#f0f7ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C25,22 50,15 75,18 C100,21 120,10 140,6',
    },
    {
      label: t('sections.activeStudents', { defaultValue: 'Active Students' }),
      value: stats.active ?? 0,
      sub: `${activePct}% active`,
      icon: CheckCircle2,
      tint: '#f0fdf4',
      iconBg: '#dcfce7',
      color: '#16a34a',
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,8',
    },
    {
      label: t('sections.inactiveAndTransferred', { defaultValue: 'Inactive & Transferred' }),
      value: (stats.inactive ?? 0) + (stats.transferred ?? 0),
      sub: `${stats.transferred ?? 0} transferred`,
      icon: PauseCircle,
      tint: '#fffaf0',
      iconBg: '#fef3c7',
      color: '#d97706',
      spark: 'M0,25 C30,24 55,16 82,19 C108,22 122,12 140,9',
    },
    {
      label: t('sections.withdrawnAndGraduated', { defaultValue: 'Graduated & Withdrawn' }),
      value: (stats.graduated ?? 0) + (stats.withdrawn ?? 0),
      sub: `${stats.graduated ?? 0} graduated`,
      icon: XCircle,
      tint: '#fef2f2',
      iconBg: '#fee2e2',
      color: '#dc2626',
      spark: 'M0,26 C28,24 55,19 80,22 C106,25 122,14 140,16',
    },
  ];

  const statusTabs = [
    { key: '', label: `All Students (${stats.total ?? 0})`, icon: Users, dot: null },
    { key: 'active', label: `Active (${stats.active ?? 0})`, dot: '#16a34a' },
    { key: 'inactive', label: `Inactive (${stats.inactive ?? 0})`, dot: '#d97706' },
    { key: 'transferred', label: `Transferred (${stats.transferred ?? 0})`, dot: '#4f46e5' },
    { key: 'withdrawn', label: `Withdrawn (${stats.withdrawn ?? 0})`, dot: '#dc2626' },
    { key: 'graduated', label: `Graduates (${stats.graduated ?? 0})`, icon: GraduationCap, dot: null },
  ];

  return (
    <div className="d-grid gap-3">
      {/* ── TOP HEADER BAR ── */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
        <div className="d-flex align-items-center gap-3">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
            style={{ width: 50, height: 50, background: brandColor }}
          >
            <Users size={22} />
          </span>
          <div>
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <h1 className="h4 fw-bold mb-0 text-dark">
                {t('sections.studentRecordsTitle', { defaultValue: 'Student Records' })}
              </h1>
              <span className="badge rounded-pill bg-light text-dark border fw-medium" style={{ fontSize: 11 }}>
                {schoolName}
              </span>
            </div>
            <div className="small text-muted">
              {t('sections.studentRecordsSubtitle', { defaultValue: 'Manage student information and academic records' })}
            </div>
          </div>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          {canCreate ? (
            <>
              <button
                type="button"
                className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
                style={{ background: brandColor, borderColor: brandColor }}
                onClick={() => setFormState({ open: true, row: null })}
              >
                <Plus size={15} /> {t('sections.addStudent', { defaultValue: 'Add Student' })}
              </button>

              <button
                type="button"
                className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
                onClick={() => setImportOpen(true)}
              >
                <Upload size={14} /> {t('sections.importShort', { defaultValue: 'Import' })}
              </button>
            </>
          ) : null}

          {(canCreate || mayExportCsv || canTrash || canDelete) ? (
            <div className="position-relative" ref={exportMenuRef}>
              <button
                type="button"
                className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
                onClick={() => setExportMenuOpen((v) => !v)}
              >
                <Download size={14} /> {t('common.export', { defaultValue: 'Export' })} <ChevronDown size={13} />
              </button>

              {exportMenuOpen ? (
                <div className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1" style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 230 }}>
                  {mayExportCsv ? (
                    <button
                      type="button"
                      className="dropdown-item rounded-2 small py-2 d-flex align-items-center gap-2"
                      onClick={() => {
                        setExportMenuOpen(false);
                        downloadFile('/reports/students', 'students-export.csv').catch((e) => toast.error(e.message));
                      }}
                    >
                      <FileSpreadsheet size={14} className="text-success" />
                      <span>{t('sections.exportRosterCsv', { defaultValue: 'Export Student Roster (.csv)' })}</span>
                    </button>
                  ) : null}
                  {canCreate ? (
                    <button
                      type="button"
                      className="dropdown-item rounded-2 small py-2 d-flex align-items-center gap-2"
                      onClick={() => {
                        setExportMenuOpen(false);
                        downloadFile('/school/students/import-template?format=xlsx', 'student-import-template.xlsx')
                          .catch((e) => toast.error(e.message));
                      }}
                    >
                      <Download size={14} style={{ color: brandColor }} />
                      <span>{t('sections.downloadTemplate', { defaultValue: 'Download Excel Template (.xlsx)' })}</span>
                    </button>
                  ) : null}
                  {canTrash ? (
                    <>
                      <hr className="dropdown-divider my-1" />
                      <button
                        type="button"
                        className="dropdown-item rounded-2 small py-2 d-flex align-items-center gap-2"
                        onClick={() => { setExportMenuOpen(false); navigate('/school/trash'); }}
                      >
                        <Recycle size={14} className="text-muted" />
                        <span>{t('sections.recycleBin', { defaultValue: 'Recycle Bin' })}</span>
                      </button>
                    </>
                  ) : null}
                  {canDelete && total > 0 ? (
                    <button
                      type="button"
                      className="dropdown-item rounded-2 small py-2 d-flex align-items-center gap-2 text-danger"
                      disabled={!canBulkClear}
                      title={narrowed ? t('sections.clearFiltersBeforeDeleteAll', { defaultValue: 'Clear search & filters before Delete All' }) : undefined}
                      onClick={() => { setExportMenuOpen(false); setClearText(''); setClearOpen(true); }}
                    >
                      <Trash2 size={14} />
                      <span>{t('sections.deleteAllTitle', { defaultValue: 'Delete All Students' })}</span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* ── ROW 1: 4 PASTEL SPARKLINE KPI CARDS ── */}
      <div className="row g-3">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="col-6 col-xl-3">
              <div className="adm-kpi-card rounded-4 border p-3 h-100 position-relative overflow-hidden" style={{ background: k.tint }}>
                <div className="d-flex align-items-start justify-content-between gap-2 position-relative" style={{ zIndex: 2 }}>
                  <div className="d-flex align-items-center gap-2 gap-sm-3">
                    <span
                      className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 42, height: 42, background: k.iconBg, color: k.color }}
                    >
                      <Icon size={20} />
                    </span>
                    <div>
                      <div className="fw-bold fs-4 lh-sm text-dark tabular-nums">{k.value}</div>
                      <div className="small text-muted">{k.label}</div>
                    </div>
                  </div>
                  <span className="badge bg-white text-muted border fw-medium d-none d-sm-inline-block" style={{ fontSize: 10.5 }}>
                    {k.sub}
                  </span>
                </div>
                <Spark idPrefix="sr" color={k.color} path={k.spark} />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── ROW 2: PILL STATUS TABS ── */}
      <div className="d-flex flex-wrap gap-2 bg-white p-2 rounded-4 border shadow-xs">
        {statusTabs.map((tb) => {
          const active = applied.status === tb.key;
          const Icon = tb.icon;
          return (
            <button
              key={tb.key || 'all'}
              type="button"
              onClick={() => {
                setDraftStatus(tb.key);
                setPage(1);
                setApplied((prev) => ({ ...prev, status: tb.key }));
              }}
              className={`btn btn-sm rounded-3 px-3 py-2 d-inline-flex align-items-center gap-2 fw-semibold ${
                active ? 'text-white' : 'btn-light bg-transparent text-dark border-0'
              }`}
              style={active ? { background: brandColor } : undefined}
            >
              {Icon ? (
                <Icon size={14} />
              ) : (
                <span
                  className="rounded-circle d-inline-block"
                  style={{ width: 8, height: 8, background: active ? '#ffffff' : tb.dot }}
                />
              )}
              <span>{tb.label}</span>
            </button>
          );
        })}
      </div>

      {/* ── ROW 3: TABLE DIRECTORY (LEFT) + PROFILE INSPECTOR & QUICK ACTIONS (RIGHT) ── */}
      <div className="row g-3 align-items-start">
        <div className={selectedStudent ? 'col-12 col-xl-8' : 'col-12'}>
          <div className="card-soft rounded-4 p-3 bg-white">
            {/* Search & Multi-Dropdown Filter Bar */}
            <form className="d-flex flex-wrap align-items-center gap-2 pb-3 mb-3 border-bottom" onSubmit={applyFilters}>
              <div className="input-group input-group-sm flex-grow-1" style={{ minWidth: 210 }}>
                <span className="input-group-text bg-white text-muted"><Search size={14} /></span>
                <input
                  type="text"
                  className="form-control"
                  placeholder={t('sections.searchStudentsWide', { defaultValue: 'Search by name, admission number or HEMIS...' })}
                  value={draftQ}
                  onChange={(e) => setDraftQ(e.target.value)}
                />
              </div>

              <select
                className="form-select form-select-sm"
                style={{ width: 135 }}
                value={draftClass}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraftClass(v);
                  setPage(1);
                  setApplied((p) => ({ ...p, class_id: v }));
                }}
                aria-label="All Classes"
              >
                <option value="">All Classes</option>
                {(classes.data || []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}{c.shift ? ` · ${shiftLabel(c.shift)}` : ''}</option>
                ))}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ width: 125 }}
                value={draftYear}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraftYear(v);
                  setPage(1);
                  setApplied((p) => ({ ...p, academic_year_id: v }));
                }}
                aria-label="All Years"
              >
                <option value="">All Years</option>
                {(years.data || []).map((y) => (
                  <option key={y.id} value={y.id}>{y.name}</option>
                ))}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ width: 120 }}
                value={draftStatus}
                onChange={(e) => {
                  const v = e.target.value;
                  setDraftStatus(v);
                  setPage(1);
                  setApplied((p) => ({ ...p, status: v }));
                }}
                aria-label="All Status"
              >
                <option value="">All Status</option>
                {STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>
                ))}
              </select>

              {narrowed ? (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="btn btn-sm btn-light border rounded-3 px-2 fw-medium"
                >
                  Clear
                </button>
              ) : null}

              <button
                type="submit"
                className="btn btn-sm text-white rounded-3 px-3 d-inline-flex align-items-center gap-1 fw-semibold"
                style={{ background: brandColor, borderColor: brandColor }}
              >
                <Filter size={13} /> {t('sections.filterBtn', { defaultValue: 'Filter' })}
              </button>
            </form>

            {records.loading && !records.data ? (
              <div className="p-4"><Spinner label={t('common.loading')} /></div>
            ) : records.error ? (
              <div className="p-3"><ErrorState error={records.error} onRetry={records.reload} /></div>
            ) : !rows.length ? (
              <EmptyState
                icon={Users}
                title={t('sections.noStudents', { defaultValue: 'No students match this filter' })}
                hint={t('sections.noStudentsHint', { defaultValue: 'Try clearing filters or enroll a new student using the button above.' })}
              />
            ) : (
              <div className="table-responsive" ref={rowMenuRef}>
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="table-light text-muted">
                    <tr>
                      <th style={{ width: 38 }}>#</th>
                      <th>Student</th>
                      <th>Admission No.</th>
                      <th>Class</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => {
                      const batch = batchLabelOf(row);
                      const st = statusPillMeta(row.status);
                      const isSel = selectedStudent?.id === row.id;
                      const fullName = studentFullName(row);
                      return (
                        <tr
                          key={row.id}
                          onClick={() => selectStudent(row)}
                          className={isSel ? 'table-active' : ''}
                          style={{ cursor: 'pointer' }}
                        >
                          <td className="text-muted tabular-nums">{(safePage - 1) * pageSize + idx + 1}</td>
                          <td>
                            <div className="d-flex align-items-center gap-2">
                              <StudentAvatar student={row} size={36} />
                              <div className="min-width-0">
                                <div className="fw-semibold text-dark text-truncate" style={{ maxWidth: 180 }}>{fullName}</div>
                                <div className="text-muted text-truncate" style={{ fontSize: 11.5, maxWidth: 180 }}>
                                  {batch ? `${batch}` : (row.primary_guardian?.full_name || row.admission_number || '—')}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <span className="sr-id-pill">{row.admission_number || '—'}</span>
                          </td>
                          <td>
                            {row.classes?.name ? (
                              <span className="badge rounded-pill px-2 py-1 fw-medium" style={{ background: '#eff6ff', color: '#1d4ed8' }}>
                                {row.classes.name}{row.classes?.shift ? ` · ${shiftLabel(row.classes.shift)}` : ''}
                              </span>
                            ) : (
                              <span className="text-muted">Unassigned</span>
                            )}
                          </td>
                          <td>
                            <span
                              className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold"
                              style={{ background: st.bg, color: st.color }}
                            >
                              <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: st.dot }} />
                              {st.label}
                            </span>
                          </td>
                          <td className="text-end position-relative" onClick={(e) => e.stopPropagation()}>
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                title={t('sections.inspectStudent', { defaultValue: 'Inspect profile' })}
                                onClick={() => selectStudent(row)}
                              >
                                <Eye size={13} />
                              </button>
                              {canEdit ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                  title={t('common.edit', { defaultValue: 'Edit student' })}
                                  onClick={() => { setOpenRowMenuId(null); setFormState({ open: true, row }); }}
                                >
                                  <Pencil size={13} />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                aria-label="More student actions"
                                onClick={() => setOpenRowMenuId((c) => (c === row.id ? null : row.id))}
                              >
                                <MoreHorizontal size={13} />
                              </button>
                            </div>

                            {openRowMenuId === row.id ? (
                              <div className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1" style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 205 }}>
                                <button
                                  type="button"
                                  className="dropdown-item rounded-2 small py-2"
                                  onClick={() => openViewModal(row)}
                                >
                                  <BookOpen size={13} className="me-2" /> View Full Student Pack
                                </button>
                                {(canManagePasswords || mayClearance) ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2"
                                    onClick={() => openAccountModal(row)}
                                  >
                                    <KeyRound size={13} className="me-2" /> Password & Clearance
                                  </button>
                                ) : null}
                                {canIdCard ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2"
                                    onClick={() => generateIdCard(row)}
                                  >
                                    <CreditCard size={13} className="me-2" /> Generate ID Card
                                  </button>
                                ) : null}
                                {mayClearance ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2"
                                    onClick={() => { setOpenRowMenuId(null); downloadClearance(row); }}
                                  >
                                    <FileDown size={13} className="me-2" /> Clearance PDF
                                  </button>
                                ) : null}
                                {canDelete ? (
                                  <>
                                    <hr className="dropdown-divider my-1" />
                                    <button
                                      type="button"
                                      className="dropdown-item rounded-2 small py-2 text-danger"
                                      onClick={() => { setOpenRowMenuId(null); setDeleteTarget(row); }}
                                    >
                                      <Trash2 size={13} className="me-2" /> Move to Recycle Bin
                                    </button>
                                  </>
                                ) : null}
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-3 mt-2 border-top small text-muted">
              <div>
                Showing {from}–{to} of {total} students
              </div>

              <div className="d-flex flex-wrap align-items-center gap-2">
                <div className="btn-group btn-group-sm">
                  <button
                    type="button"
                    className="btn btn-light border"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    aria-label={t('common.back')}
                  >
                    <ChevronLeft size={14} />
                  </button>
                  {pageButtons.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPage(p)}
                      className={`btn ${safePage === p ? 'text-white' : 'btn-light border'}`}
                      style={safePage === p ? { background: brandColor, borderColor: brandColor } : undefined}
                    >
                      {p}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-light border"
                    disabled={safePage >= pages}
                    onClick={() => setPage((p) => p + 1)}
                    aria-label={t('common.next')}
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>

                <div className="d-inline-flex align-items-center gap-1">
                  <span>Per page:</span>
                  <select
                    className="form-select form-select-sm"
                    style={{ width: 68 }}
                    value={pageSize}
                    onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                  >
                    {[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── RIGHT SIDEBAR: BRANDED STUDENT PROFILE + QUICK ACTIONS ── */}
        {selectedStudent ? (
          <div className="col-12 col-xl-4 d-grid gap-3">
            <StudentProfileDrawer
              student={selectedStudent}
              pack={selectedPack}
              packLoading={packLoadingId === selectedStudent.id}
              brandColor={brandColor}
              accentColor={accentColor}
              tab={profileTab}
              setTab={setProfileTab}
              canEdit={canEdit}
              canManagePasswords={canManagePasswords}
              onClose={() => { setSelectedId(null); setDetailClosed(true); }}
              onViewPack={() => openViewModal(selectedStudent)}
              onEdit={() => setFormState({ open: true, row: selectedStudent })}
              onManagePassword={() => openAccountModal(selectedStudent)}
            />

            {/* Quick Actions Card */}
            <div className="card-soft rounded-4 p-3 bg-white">
              <div className="d-flex align-items-center gap-2 fw-bold text-dark mb-3">
                <span
                  className="rounded-2 d-inline-flex align-items-center justify-content-center"
                  style={{ width: 26, height: 26, background: `${brandColor}1a`, color: brandColor }}
                >
                  <Zap size={14} />
                </span>
                <span>{t('sections.quickActions', { defaultValue: 'Quick Actions' })}</span>
              </div>

              <div className="row g-2">
                <div className="col-4">
                  <button
                    type="button"
                    className="btn btn-sm btn-light border rounded-3 w-100 py-2 px-1 d-flex flex-column align-items-center gap-1"
                    disabled={clearanceBusy}
                    onClick={() => (mayClearance ? downloadClearance(selectedStudent) : openViewModal(selectedStudent))}
                  >
                    <Printer size={15} style={{ color: brandColor }} />
                    <span style={{ fontSize: 11 }}>{mayClearance ? 'Print PDF' : 'Print Pack'}</span>
                  </button>
                </div>
                <div className="col-4">
                  <button
                    type="button"
                    className="btn btn-sm btn-light border rounded-3 w-100 py-2 px-1 d-flex flex-column align-items-center gap-1"
                    disabled={!canIdCard || idCardBusy}
                    title={!canIdCard ? 'Requires students.manage permission' : 'Generate verifiable ID card'}
                    onClick={() => generateIdCard(selectedStudent)}
                  >
                    {idCardBusy ? <Loader2 size={15} className="animate-spin" /> : <CreditCard size={15} style={{ color: brandColor }} />}
                    <span style={{ fontSize: 11 }}>ID Card</span>
                  </button>
                </div>
                <div className="col-4">
                  <button
                    type="button"
                    className="btn btn-sm btn-light border rounded-3 w-100 py-2 px-1 d-flex flex-column align-items-center gap-1"
                    disabled={!mayViewReports}
                    onClick={() => navigate('/school/reports')}
                  >
                    <BarChart3 size={15} style={{ color: brandColor }} />
                    <span style={{ fontSize: 11 }}>Reports</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {/* ── EXISTING MODALS PRESERVED ── */}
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

      <StudentImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => reloadAll()}
      />

      {/* Full Student Pack Modal */}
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

      {/* Verified ID Card Preview Modal */}
      <Modal
        open={Boolean(idCardModal)}
        size="sm"
        icon={CreditCard}
        title={t('sections.studentIdCard', { defaultValue: 'Student ID Card' })}
        subtitle={schoolName}
        onClose={() => setIdCardModal(null)}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setIdCardModal(null)}>
              {t('common.close', { defaultValue: 'Close' })}
            </button>
            <button
              type="button"
              className="btn text-white d-inline-flex align-items-center gap-1 fw-semibold"
              style={{ background: brandColor, borderColor: brandColor }}
              onClick={() => window.print()}
            >
              <Printer size={14} /> {t('common.print', { defaultValue: 'Print Card' })}
            </button>
          </>
        )}
      >
        {idCardModal ? (
          <div className="rounded-4 border overflow-hidden shadow-sm">
            <div className="p-3 text-white d-flex align-items-center justify-content-between" style={{ background: `linear-gradient(135deg, ${brandColor}, ${accentColor})` }}>
              <div className="fw-bold small">{schoolName}</div>
              <span className="badge bg-white text-dark fw-semibold">{idCardModal.card?.academic_year}</span>
            </div>
            <div className="p-3 bg-white d-flex align-items-center gap-3">
              <StudentAvatar student={idCardModal.student} size={62} />
              <div className="min-width-0">
                <div className="fw-bold text-dark">{studentFullName(idCardModal.student)}</div>
                <div className="small text-muted">
                  {idCardModal.student?.classes?.name || 'Student'}
                </div>
                <div className="mt-1 small">
                  <span className="text-muted">Verification Code: </span>
                  <code className="fw-bold">{idCardModal.card?.verification_code || idCardModal.student?.admission_number}</code>
                </div>
              </div>
            </div>
          </div>
        ) : null}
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
        {accountStudent ? (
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

            {canManagePasswords ? (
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
                  className="btn btn-sm text-white fw-semibold d-inline-flex align-items-center gap-1"
                  style={{ background: brandColor, borderColor: brandColor }}
                  disabled={pwBusy || pwDraft.trim().length < 6}
                  onClick={() => updateStudentPassword(false)}
                >
                  {pwBusy && <Loader2 size={14} className="animate-spin" />}
                  {t('sections.savePassword', { defaultValue: 'Save Password' })}
                </button>
                {pwSavedValue ? (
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
                ) : null}
              </div>
            ) : null}

            {mayClearance ? (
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
            ) : null}
          </div>
        ) : null}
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
            count: total,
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

// ── Right-hand Student Profile Inspector Card ──────────────────────────────────
function StudentProfileDrawer({
  student, pack, packLoading, brandColor, accentColor, tab, setTab,
  canEdit, canManagePasswords, onClose, onViewPack, onEdit, onManagePassword,
}) {
  const st = statusPillMeta(student.status);
  const fullName = studentFullName(student);
  const age = ageFromDob(student.date_of_birth);
  const classTag = [student.classes?.name, student.classes?.shift ? shiftLabel(student.classes.shift) : null]
    .filter(Boolean).join(' · ') || 'Unassigned Class';
  const guardians = pack?.guardians || student.guardians || [];
  const results = pack?.results || [];
  const attendance = pack?.attendance || {};

  return (
    <div className="card-soft rounded-4 overflow-hidden bg-white p-0">
      {/* Branded Gradient Header Card matching Mockup */}
      <div
        className="p-3 p-lg-4 text-white position-relative"
        style={{ background: `linear-gradient(135deg, ${brandColor} 0%, ${accentColor} 100%)` }}
      >
        <div className="d-flex justify-content-end align-items-center gap-2 mb-2">
          <span
            className="badge bg-white rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold shadow-xs"
            style={{ color: st.color, fontSize: 11 }}
          >
            <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: st.dot }} />
            {st.label}
          </span>
          <button
            type="button"
            className="btn btn-sm rounded-circle p-1 text-white"
            style={{ background: 'rgba(255,255,255,0.18)', border: 'none' }}
            onClick={onClose}
            aria-label="Close profile panel"
          >
            <X size={13} />
          </button>
        </div>

        <div className="d-flex align-items-center gap-3">
          <StudentAvatar student={student} size={62} ring />
          <div className="min-width-0">
            <div className="fw-bold fs-6 text-white text-truncate">{fullName}</div>
            <div className="small" style={{ color: 'rgba(255,255,255,0.85)' }}>
              {student.admission_number || 'No ID'}
            </div>
            <div className="mt-1">
              <span
                className="badge rounded-2 fw-medium px-2 py-1"
                style={{ background: 'rgba(255,255,255,0.18)', color: '#ffffff', fontSize: 11 }}
              >
                {classTag}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Inspector Tabs: Overview | Academic | Parent | Account */}
      <div className="px-3 pt-2 border-bottom d-flex justify-content-between">
        {[
          { key: 'overview', label: 'Overview' },
          { key: 'academic', label: 'Academic' },
          { key: 'parent', label: 'Parent' },
          { key: 'account', label: 'Account' },
        ].map((tb) => {
          const on = tab === tb.key;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => setTab(tb.key)}
              className="btn btn-sm px-2 pb-2 border-0 rounded-0 fw-semibold"
              style={{
                color: on ? brandColor : '#64748b',
                borderBottom: on ? `2px solid ${brandColor}` : '2px solid transparent',
                fontSize: 12.5,
              }}
            >
              {tb.label}
            </button>
          );
        })}
      </div>

      {/* Tab Body */}
      <div className="p-3 small">
        {tab === 'overview' ? (
          <div className="d-grid gap-2">
            <div className="d-flex justify-content-between gap-2">
              <span className="text-muted d-inline-flex align-items-center gap-1"><CalendarDays size={13} /> Date of Admission</span>
              <span className="fw-semibold text-dark text-end">{dateOnly(student.admission_date)}</span>
            </div>
            <div className="d-flex justify-content-between gap-2">
              <span className="text-muted d-inline-flex align-items-center gap-1"><CalendarDays size={13} /> Date of Birth</span>
              <span className="fw-semibold text-dark text-end">
                {dateOnly(student.date_of_birth)}{age !== null ? ` (Age ${age})` : ''}
              </span>
            </div>
            <div className="d-flex justify-content-between gap-2">
              <span className="text-muted d-inline-flex align-items-center gap-1"><User size={13} /> Gender</span>
              <span className="fw-semibold text-dark text-capitalize text-end">{student.gender || '—'}</span>
            </div>
            <div className="d-flex justify-content-between gap-2">
              <span className="text-muted d-inline-flex align-items-center gap-1"><Phone size={13} /> Contact</span>
              <span className="fw-semibold text-dark text-end">{student.phone || student.emergency_contact || '—'}</span>
            </div>
            <div className="d-flex justify-content-between gap-2">
              <span className="text-muted d-inline-flex align-items-center gap-1"><School size={13} /> Academic Year</span>
              <span className="fw-semibold text-dark text-end">{student.academic_years?.name || '—'}</span>
            </div>
            {student.previous_school ? (
              <div className="d-flex justify-content-between gap-2">
                <span className="text-muted d-inline-flex align-items-center gap-1"><School size={13} /> Previous School</span>
                <span className="fw-semibold text-dark text-end text-truncate" style={{ maxWidth: '58%' }}>{student.previous_school}</span>
              </div>
            ) : null}
            {student.address ? (
              <div className="d-flex justify-content-between gap-2">
                <span className="text-muted d-inline-flex align-items-center gap-1"><MapPin size={13} /> Address</span>
                <span className="fw-semibold text-dark text-end text-truncate" style={{ maxWidth: '58%' }}>{student.address}</span>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === 'academic' ? (
          <div className="d-grid gap-2">
            <div className="row g-2">
              <div className="col-6">
                <div className="rounded-3 bg-light p-2 text-center border">
                  <div className="fw-bold fs-6 text-dark tabular-nums">
                    {student.attendance_percent != null
                      ? `${student.attendance_percent}%`
                      : attendance.percent_present != null ? `${attendance.percent_present}%` : '—'}
                  </div>
                  <div className="text-muted" style={{ fontSize: 11 }}>Attendance Rate</div>
                </div>
              </div>
              <div className="col-6">
                <div className="rounded-3 bg-light p-2 text-center border">
                  <div className="fw-bold fs-6 text-dark tabular-nums">{attendance.days_recorded ?? 0}</div>
                  <div className="text-muted" style={{ fontSize: 11 }}>Recorded Days</div>
                </div>
              </div>
            </div>

            {packLoading ? (
              <div className="text-muted py-2"><Loader2 size={14} className="animate-spin me-1" /> Loading academic results...</div>
            ) : results.length ? (
              <div className="d-grid gap-1 mt-1">
                <div className="text-muted fw-semibold" style={{ fontSize: 11.5 }}>Recent Examinations</div>
                {results.slice(0, 4).map((r) => (
                  <div key={r.examination_id} className="d-flex justify-content-between align-items-center p-2 rounded-3 border bg-light">
                    <div className="min-width-0">
                      <div className="fw-semibold text-dark text-truncate">{r.examination || 'Exam'}</div>
                      <div className="text-muted" style={{ fontSize: 11 }}>{r.term || r.academic_year || ''}</div>
                    </div>
                    <div className="text-end flex-shrink-0">
                      <span className="badge bg-white border text-dark fw-bold">{r.percent}%</span>
                      {r.grade ? <div className="text-muted" style={{ fontSize: 10.5 }}>Grade {r.grade}</div> : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-muted text-center py-2">No examination results recorded yet.</div>
            )}
          </div>
        ) : null}

        {tab === 'parent' ? (
          <div className="d-grid gap-2">
            {packLoading && !guardians.length ? (
              <div className="text-muted py-2"><Loader2 size={14} className="animate-spin me-1" /> Loading guardians...</div>
            ) : guardians.length ? (
              guardians.map((g, i) => (
                <div key={g.id || i} className="rounded-3 border bg-light p-2">
                  <div className="d-flex justify-content-between align-items-center">
                    <span className="fw-semibold text-dark">{g.full_name}</span>
                    {g.is_primary ? (
                      <span className="badge rounded-pill px-2" style={{ background: `${brandColor}1a`, color: brandColor, fontSize: 10.5 }}>
                        Primary
                      </span>
                    ) : null}
                  </div>
                  <div className="text-muted text-capitalize" style={{ fontSize: 11.5 }}>{g.link_relationship || g.relationship || 'Guardian'}</div>
                  {g.phone ? <div className="mt-1 d-inline-flex align-items-center gap-1 me-3"><Phone size={11} /> {g.phone}</div> : null}
                  {g.email ? <div className="d-inline-flex align-items-center gap-1"><Mail size={11} /> {g.email}</div> : null}
                </div>
              ))
            ) : (
              <div className="text-muted text-center py-2">No parent/guardian linked to this student yet.</div>
            )}
          </div>
        ) : null}

        {tab === 'account' ? (
          <div className="d-grid gap-2">
            <div className="d-flex justify-content-between align-items-center">
              <span className="text-muted">Portal Account</span>
              <span className={`badge rounded-pill ${student.has_login ? 'bg-success-subtle text-success' : 'bg-secondary-subtle text-secondary'}`}>
                {student.has_login ? 'Active Login' : 'Not Provisioned'}
              </span>
            </div>
            {canManagePasswords ? (
              <div className="p-2 rounded-3 border bg-light d-grid gap-2">
                <div className="d-flex justify-content-between align-items-center">
                  <span className="text-muted fw-semibold" style={{ fontSize: 11.5 }}>Admin-Managed Password</span>
                  <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" style={{ color: brandColor }} onClick={onManagePassword}>
                    Reset / Set
                  </button>
                </div>
                <PasswordCell student={student} onManagePassword={onManagePassword} />
              </div>
            ) : null}
            <div className="d-flex justify-content-between">
              <span className="text-muted">HEMIS ID</span>
              <span className="fw-medium">{student.hemis_id || '—'}</span>
            </div>
            <div className="d-flex justify-content-between">
              <span className="text-muted">Documents Stored</span>
              <span className="fw-medium">{pack?.documents?.length ?? 0}</span>
            </div>
          </div>
        ) : null}

        {/* Bottom Dual CTA Row matching Mockup */}
        <div className="d-flex gap-2 mt-3 pt-3 border-top">
          <button
            type="button"
            className="btn btn-sm btn-light border rounded-3 flex-grow-1 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
            onClick={onViewPack}
          >
            <Eye size={14} /> View Profile
          </button>
          {canEdit ? (
            <button
              type="button"
              className="btn btn-sm text-white rounded-3 flex-grow-1 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
              style={{ background: brandColor, borderColor: brandColor }}
              onClick={onEdit}
            >
              <Pencil size={14} /> Edit Student
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
