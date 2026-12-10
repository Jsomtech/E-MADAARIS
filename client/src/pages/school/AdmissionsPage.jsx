// Admissions desk: public online applications triage & enrolment + direct registration & Excel bulk import.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  AlertCircle, BookOpen, CalendarDays, CheckCircle2, ClipboardList, Clock, Copy, Eye,
  FileSpreadsheet, FileText, Filter, GraduationCap, KeyRound, Mail, MoreHorizontal,
  Phone, Plus, RefreshCw, Search, ShieldAlert, Star, UploadCloud, UserCheck, UserPlus, Users, X, XCircle,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { apiGet, apiPatch, apiPost, apiUpload, downloadFile } from '../../api/client.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Field from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner, StatCard, dateOnly } from '../../components/ui/Basics.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import StudentFormModal from './StudentFormModal.jsx';

const SCAN_PAGE_SIZE = 200;
const MAX_SCAN_PAGES = 10;
const APP_PAGE_SIZE = 10;
const EMPTY_YEAR = { name: '', start_date: '', end_date: '', makeCurrent: true };

function monthKey() {
  return new Date().toISOString().slice(0, 7);
}

const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2)
  .map((p) => p[0]).join('').toUpperCase();

function formatAppliedAt(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function appStatusMeta(status) {
  switch (status) {
    case 'approved':
      return { label: 'Approved', bg: '#dcfce7', color: '#15803d', boxBg: '#ecfdf5', desc: 'Approved and ready for student ID assignment & enrolment.', icon: CheckCircle2 };
    case 'enrolled':
      return { label: 'Enrolled', bg: '#dbeafe', color: '#1d4ed8', boxBg: '#eff6ff', desc: 'Student record and portal account created.', icon: UserCheck };
    case 'under_review':
      return { label: 'Under Review', bg: '#eef2ff', color: '#4338ca', boxBg: '#f5f3ff', desc: 'Currently being reviewed by admissions staff.', icon: Clock };
    case 'rejected':
      return { label: 'Rejected', bg: '#fee2e2', color: '#b91c1c', boxBg: '#fef2f2', desc: 'Application was declined by the admissions desk.', icon: XCircle };
    default:
      return { label: 'Pending', bg: '#fef3c7', color: '#b45309', boxBg: '#fffbeb', desc: 'Please review this application carefully before enrolling.', icon: Clock };
  }
}

function Spark({ color, path }) {
  return (
    <svg className="adm-sparkline" viewBox="0 0 140 34" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`adm-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${path} L140,34 L0,34 Z`} fill={`url(#adm-${color.replace('#', '')})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

export default function AdmissionsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { activeColors, school, website } = useTenant();

  // Top tabs: 'all' | 'submitted' | 'approved' | 'rejected' | 'under_review' | 'enrol'
  const [viewTab, setViewTab] = useState('all');
  const [windowMonths, setWindowMonths] = useState(6);
  const [appQuery, setAppQuery] = useState('');
  const [gradeFilter, setGradeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [appPage, setAppPage] = useState(1);
  const [selectedId, setSelectedId] = useState(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [detailTab, setDetailTab] = useState('overview'); // 'overview' | 'notes' | 'enrol'
  const [openMenuId, setOpenMenuId] = useState(null);
  const [enrolClassId, setEnrolClassId] = useState('');
  const menuRef = useRef(null);

  // Enrolment / Excel / Year state (preserved verbatim)
  const [formOpen, setFormOpen] = useState(false);
  const [lastCredential, setLastCredential] = useState(null);
  const [credentialCopied, setCredentialCopied] = useState(false);
  const [scan, setScan] = useState({ loading: false, error: null, total: null, thisMonth: null, withoutClass: null, scanned: 0, truncated: false });
  const [recentQuery, setRecentQuery] = useState('');
  const [recentSearch, setRecentSearch] = useState('');
  const [recentPage, setRecentPage] = useState(1);

  const [yearId, setYearId] = useState('');
  const [yearTouched, setYearTouched] = useState(false);
  const [yearBusy, setYearBusy] = useState(false);
  const [yearModal, setYearModal] = useState(false);
  const [newYear, setNewYear] = useState(EMPTY_YEAR);
  const [nextId, setNextId] = useState(null);
  const [importFile, setImportFile] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [provisionBusy, setProvisionBusy] = useState(false);
  const [appBusyId, setAppBusyId] = useState(null);
  const fileRef = useRef(null);

  const mayCreate = can('students.create');
  const mayViewApps = can('admissions.view') || can('students.view') || mayCreate;
  const mayGuardian = can('guardians.create');
  const mayManageYears = can('school.edit') || can('timetable.manage');
  const brandColor = activeColors?.primaryColor || '#5b3df5';
  const bannerImg = website?.homepage?.bannerUrl || school?.banner_url || '';

  useEffect(() => {
    const closeMenu = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setOpenMenuId(null);
    };
    document.addEventListener('mousedown', closeMenu);
    return () => document.removeEventListener('mousedown', closeMenu);
  }, []);

  const params = useMemo(() => ({
    pageSize: 10,
    q: recentSearch || undefined,
    page: recentPage,
  }), [recentSearch, recentPage]);

  const recent = useApi('/students', params, can('students.view'));
  const classes = useApi('/classes', { pageSize: 200 }, mayCreate);
  const years = useApi('/school/students/academic-years', undefined, mayCreate);
  const onlineApps = useApi('/school/website/applications', undefined, mayViewApps);

  useEffect(() => {
    const id = setTimeout(() => { setRecentSearch(recentQuery.trim()); setRecentPage(1); }, 350);
    return () => clearTimeout(id);
  }, [recentQuery]);

  const yearOptions = useMemo(() => (years.data || []).map((y) => ({
    value: y.id,
    label: `${y.name}${y.is_current ? ` · ${t('sections.currentYear', { defaultValue: 'current' })}` : ''}`,
  })), [years.data, t]);

  useEffect(() => {
    if (yearTouched || yearId || !years.data?.length) return;
    const pick = years.data.find((y) => y.is_current) || years.data[0];
    if (pick) setYearId(pick.id);
  }, [years.data, yearId, yearTouched]);

  const activeYear = useMemo(() => (years.data || []).find((y) => y.id === yearId) || null, [years.data, yearId]);

  const loadNextId = useCallback(async () => {
    if (!mayCreate) return;
    try {
      const body = await apiGet('/school/students/next-admission-number', { academic_year_id: yearId || undefined });
      setNextId(body.data);
    } catch { setNextId(null); }
  }, [mayCreate, yearId]);

  useEffect(() => { loadNextId(); }, [loadNextId]);

  const runScan = useCallback(async () => {
    setScan((s) => ({ ...s, loading: true, error: null }));
    try {
      const first = await apiGet('/students', { page: 1, pageSize: 1 });
      const total = first.total ?? 0;
      const prefix = monthKey();
      let thisMonth = 0;
      let withoutClass = 0;
      let scanned = 0;
      let truncated = false;
      const pages = Math.min(MAX_SCAN_PAGES, Math.ceil(total / SCAN_PAGE_SIZE) || 1);
      for (let p = 1; p <= pages; p += 1) {
        const body = await apiGet('/students', { page: p, pageSize: SCAN_PAGE_SIZE });
        const rows = body.data || [];
        scanned += rows.length;
        for (const r of rows) {
          const admitted = String(r.admission_date || r.created_at || '').slice(0, 7);
          if (admitted === prefix) thisMonth += 1;
          if (!r.class_id) withoutClass += 1;
        }
        if (p === pages && scanned < total) truncated = true;
      }
      setScan({ loading: false, error: null, total, thisMonth, withoutClass, scanned, truncated });
    } catch (error) {
      setScan((s) => ({ ...s, loading: false, error }));
    }
  }, []);

  useEffect(() => { runScan(); }, [runScan]);

  const reviewOnlineApp = async (id, status) => {
    setOpenMenuId(null);
    setAppBusyId(id);
    try {
      await apiPatch(`/school/website/applications/${id}`, { status });
      toast.success(`Application marked ${status.replace('_', ' ')}.`);
      onlineApps.reload();
    } catch (e) {
      toast.error(e.message || 'Could not update application.');
    } finally { setAppBusyId(null); }
  };

  const enrolOnlineApp = async (row, overrideClassId = '') => {
    const fullName = `${row.first_name} ${row.last_name || ''}`.trim();
    if (!window.confirm(`Enrol ${fullName} as an active student and generate their admission number?`)) return;
    setOpenMenuId(null);
    setAppBusyId(row.id);
    try {
      const res = await apiPost(`/school/website/applications/${row.id}/enrol`, {
        class_id: overrideClassId || row.desired_class_id || undefined,
        academic_year_id: yearId || undefined,
      });
      toast.success(`Enrolled as ${res.data?.admission_number}!`);
      onlineApps.reload();
      recent.reload();
      runScan();
      loadNextId();
    } catch (e) {
      toast.error(e.message || 'Enrolment failed.');
    } finally { setAppBusyId(null); }
  };

  const activateYear = useCallback(async () => {
    if (!yearId) return;
    setYearBusy(true);
    try {
      const { data } = await apiPost(`/school/academic-years/${yearId}/activate`, {});
      toast.success(t('sections.yearActivated', { defaultValue: '{{name}} is now the academic year for new admissions.', name: data.name }));
      years.reload();
    } catch (error) {
      toast.error(error.message);
    } finally { setYearBusy(false); }
  }, [yearId, years, t]);

  const createYear = useCallback(async () => {
    const name = newYear.name.trim();
    if (name.length < 4) { toast.error('Enter a year name such as 2026/2027.'); return; }
    setYearBusy(true);
    try {
      const { data } = await apiPost('/school/academic-years', {
        name,
        start_date: newYear.start_date || null,
        end_date: newYear.end_date || null,
        is_current: Boolean(newYear.makeCurrent),
      });
      toast.success(`${data.name} opened for admissions.`);
      setYearModal(false);
      setNewYear(EMPTY_YEAR);
      setYearTouched(true);
      setYearId(data.id);
      years.reload();
    } catch (error) {
      toast.error(error.message);
    } finally { setYearBusy(false); }
  }, [newYear, years]);

  const downloadTemplate = useCallback((format) => {
    const name = format === 'doc' ? 'student-registration-form.doc' : 'student-import-template.xlsx';
    const query = format === 'doc' ? 'doc' : 'xlsx';
    downloadFile(`/school/students/import-template?format=${query}${yearId ? `&academic_year_id=${yearId}` : ''}`, name)
      .catch((error) => toast.error(error.message));
  }, [yearId]);

  const runImport = useCallback(async () => {
    if (!importFile) { toast.info('Choose the completed Excel file first.'); return; }
    setImporting(true);
    setImportResult(null);
    try {
      const body = new FormData();
      body.append('file', importFile);
      if (yearId) body.append('academic_year_id', yearId);
      const { data } = await apiUpload('/school/students/import', body);
      setImportResult(data);
      if (data.created) {
        toast.success(`${data.created} students imported.`);
        setImportFile(null);
        if (fileRef.current) fileRef.current.value = '';
        recent.reload();
        runScan();
        loadNextId();
      }
    } catch (error) {
      toast.error(error.message);
    } finally { setImporting(false); }
  }, [importFile, yearId, recent, runScan, loadNextId]);

  const provisionLogins = useCallback(async () => {
    setProvisionBusy(true);
    try {
      const { data } = await apiPost('/school/students/provision-accounts', {});
      toast.success(`Student logins created (${data?.created || 0} new).`);
      recent.reload();
    } catch (error) {
      toast.error(error.message);
    } finally { setProvisionBusy(false); }
  }, [recent]);

  const copyCredential = useCallback(async () => {
    if (!lastCredential) return;
    try {
      await navigator.clipboard.writeText(
        `${lastCredential.full_name}\nStudent ID: ${lastCredential.admission_number}\nPassword: ${lastCredential.issued_password || lastCredential.admission_number}`,
      );
      setCredentialCopied(true);
      setTimeout(() => setCredentialCopied(false), 2000);
    } catch { setCredentialCopied(false); }
  }, [lastCredential]);

  // Filter applications cleanly by date window, tab, grade, status, search query
  const allApps = useMemo(() => {
    const cutoff = windowMonths > 0 ? Date.now() - windowMonths * 30 * 86400000 : 0;
    return (onlineApps.data || []).filter((a) => (!cutoff || new Date(a.created_at).getTime() >= cutoff));
  }, [onlineApps.data, windowMonths]);

  const counts = useMemo(() => ({
    all: allApps.length,
    submitted: allApps.filter((a) => a.status === 'submitted').length,
    under_review: allApps.filter((a) => a.status === 'under_review').length,
    approved: allApps.filter((a) => a.status === 'approved' || a.status === 'enrolled').length,
    rejected: allApps.filter((a) => a.status === 'rejected').length,
  }), [allApps]);

  const gradeChoices = useMemo(() => {
    const vals = new Set();
    for (const a of allApps) {
      const g = a.classes?.name || a.desired_level;
      if (g) vals.add(g);
    }
    return [...vals].sort();
  }, [allApps]);

  const filteredApps = useMemo(() => {
    const q = appQuery.trim().toLowerCase();
    return allApps.filter((a) => {
      if (viewTab === 'submitted' && a.status !== 'submitted') return false;
      if (viewTab === 'under_review' && a.status !== 'under_review') return false;
      if (viewTab === 'approved' && a.status !== 'approved' && a.status !== 'enrolled') return false;
      if (viewTab === 'rejected' && a.status !== 'rejected') return false;
      if (statusFilter && a.status !== statusFilter) return false;
      const g = a.classes?.name || a.desired_level || '';
      if (gradeFilter && g !== gradeFilter) return false;
      if (q) {
        const hay = `${a.first_name} ${a.middle_name || ''} ${a.last_name || ''} ${a.application_number} ${a.guardian_name} ${a.guardian_email || ''} ${a.guardian_phone || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allApps, viewTab, statusFilter, gradeFilter, appQuery]);

  const appTotalPages = Math.max(1, Math.ceil(filteredApps.length / APP_PAGE_SIZE));
  const pagedApps = useMemo(
    () => filteredApps.slice((appPage - 1) * APP_PAGE_SIZE, appPage * APP_PAGE_SIZE),
    [filteredApps, appPage],
  );

  const selectedApp = useMemo(() => {
    if (detailClosed) return null;
    return allApps.find((a) => a.id === selectedId) || filteredApps[0] || null;
  }, [detailClosed, allApps, filteredApps, selectedId]);

  useEffect(() => {
    if (selectedApp) setEnrolClassId(selectedApp.desired_class_id || '');
  }, [selectedApp?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const recentColumns = [
    {
      key: 'full_name',
      label: 'Student',
      render: (row) => (
        <div>
          <div className="fw-semibold small">{row.full_name || `${row.first_name || ''} ${row.last_name || ''}`.trim()}</div>
          <div className="small text-muted">{row.admission_number}</div>
        </div>
      ),
    },
    { key: 'admission_date', label: 'Admitted', render: (r) => <span className="small">{dateOnly(r.admission_date)}</span> },
    { key: 'class_id', label: 'Class', render: (r) => <span className="small">{r.classes?.name || 'unassigned'}</span> },
    { key: 'gender', label: 'Gender', render: (r) => <span className="small text-capitalize">{r.gender || '—'}</span> },
    { key: 'status', label: 'Status', type: 'status', width: 110 },
  ];

  if (!mayCreate && !mayViewApps) {
    return (
      <>
        <PageHeader title="Admissions" />
        <div className="card-soft p-3">
          <EmptyState icon={ShieldAlert} title="Enrolment requires admissions or student creation permissions" />
        </div>
      </>
    );
  }

  const kpis = [
    {
      label: 'Total Applications',
      value: counts.all,
      sub: `${scan.total ?? 0} students enrolled`,
      icon: Users,
      tint: '#eef4ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C22,22 44,14 66,18 C88,22 110,8 140,8',
    },
    {
      label: 'Pending Review',
      value: counts.submitted + counts.under_review,
      sub: `${counts.submitted} new submitted`,
      icon: Clock,
      tint: '#ecfdf5',
      iconBg: '#d1fae5',
      color: '#16a34a',
      spark: 'M0,25 C28,18 52,22 78,12 C104,6 122,12 140,7',
    },
    {
      label: 'Approved & Enrolled',
      value: counts.approved,
      sub: `${scan.thisMonth ?? 0} this month`,
      icon: CheckCircle2,
      tint: '#f5f3ff',
      iconBg: '#ede9fe',
      color: brandColor,
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,9',
    },
    {
      label: 'Rejected',
      value: counts.rejected,
      sub: `${scan.withoutClass ?? 0} unassigned students`,
      icon: XCircle,
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      color: '#ea580c',
      spark: 'M0,26 C28,24 55,19 80,22 C106,25 122,14 140,16',
    },
  ];

  return (
    <div className="adm-page d-grid gap-3">
      {/* ── HERO HEADER WITH SUBTLE SCHOOL BANNER FADE ── */}
      <section className="adm-hero rounded-4 border p-3 p-lg-4 position-relative overflow-hidden bg-white shadow-xs">
        {bannerImg ? (
          <div className="adm-hero-photo" style={{ backgroundImage: `url("${bannerImg}")` }} aria-hidden="true" />
        ) : null}
        <div className="adm-hero-scrim" aria-hidden="true" />
        <div className="position-relative d-flex flex-wrap align-items-center justify-content-between gap-3" style={{ zIndex: 2 }}>
          <div className="d-flex align-items-center gap-3">
            <span
              className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
              style={{ width: 48, height: 48, background: brandColor }}
            >
              <GraduationCap size={23} />
            </span>
            <div>
              <h1 className="h4 fw-bold mb-0 text-dark">Admissions</h1>
              <div className="small text-muted">Manage admission applications and enrollment requests</div>
            </div>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2">
            <div className="input-group input-group-sm bg-white rounded-3 border" style={{ width: 'auto' }}>
              <span className="input-group-text bg-white border-0 pe-1 text-muted"><CalendarDays size={14} /></span>
              <select
                className="form-select form-select-sm border-0 bg-transparent fw-semibold"
                value={windowMonths}
                onChange={(e) => { setWindowMonths(Number(e.target.value)); setAppPage(1); }}
              >
                <option value={1}>Last 30 Days</option>
                <option value={3}>Last 3 Months</option>
                <option value={6}>Last 6 Months</option>
                <option value={0}>All Time</option>
              </select>
            </div>

            {mayCreate ? (
              <button
                type="button"
                className="btn btn-sm btn-light border rounded-3 d-inline-flex align-items-center gap-1"
                onClick={provisionLogins}
                disabled={provisionBusy}
              >
                <KeyRound size={14} /> {provisionBusy ? '…' : 'Create Student Logins'}
              </button>
            ) : null}

            {mayCreate ? (
              <button
                type="button"
                className="btn btn-sm text-white rounded-3 px-3 fw-semibold d-inline-flex align-items-center gap-1"
                style={{ background: brandColor, borderColor: brandColor }}
                onClick={() => {
                  if (!yearId) setViewTab('enrol');
                  else { setLastCredential(null); setFormOpen(true); }
                }}
              >
                <Plus size={15} /> New Admission Form
              </button>
            ) : null}
          </div>
        </div>
      </section>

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
                      style={{ width: 40, height: 40, background: k.iconBg, color: k.color }}
                    >
                      <Icon size={19} />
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
                <Spark color={k.color} path={k.spark} />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── ROW 2: PILL FILTER TABS + DIRECT ENROLMENT TAB ── */}
      <div className="d-flex flex-wrap gap-2 bg-white p-2 rounded-4 border shadow-xs">
        {[
          { key: 'all', label: `All Applications (${counts.all})`, icon: Users },
          { key: 'submitted', label: `Pending (${counts.submitted})`, icon: Clock },
          { key: 'approved', label: `Approved (${counts.approved})`, icon: CheckCircle2 },
          { key: 'rejected', label: `Rejected (${counts.rejected})`, icon: XCircle },
          { key: 'under_review', label: `Under Review (${counts.under_review})`, icon: BookOpen },
          ...(mayCreate ? [{ key: 'enrol', label: 'Direct Enrolment & Excel Import', icon: UploadCloud }] : []),
        ].map((tb) => {
          const Icon = tb.icon;
          const active = viewTab === tb.key;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => { setViewTab(tb.key); setAppPage(1); }}
              className={`btn btn-sm rounded-3 px-3 py-2 d-inline-flex align-items-center gap-2 fw-semibold ${
                active ? 'text-white' : 'btn-light bg-transparent text-dark border-0'
              }`}
              style={active ? { background: brandColor } : undefined}
            >
              <Icon size={14} /> <span>{tb.label}</span>
            </button>
          );
        })}
      </div>

      {/* ── VIEW A: APPLICATIONS LIST + APPLICATION DETAILS INSPECTOR ── */}
      {viewTab !== 'enrol' ? (
        <div className="row g-3 align-items-start">
          {/* Left Table */}
          <div className={selectedApp ? 'col-12 col-xl-8' : 'col-12'}>
            <div className="card-soft rounded-4 p-3 bg-white">
              <div className="d-flex flex-wrap align-items-center gap-2 pb-3 mb-3 border-bottom">
                <div className="input-group input-group-sm flex-grow-1" style={{ minWidth: 220 }}>
                  <span className="input-group-text bg-white text-muted"><Search size={14} /></span>
                  <input
                    className="form-control"
                    placeholder="Search by student name, email, phone or application ID..."
                    value={appQuery}
                    onChange={(e) => { setAppQuery(e.target.value); setAppPage(1); }}
                  />
                </div>
                <select
                  className="form-select form-select-sm"
                  style={{ width: 130 }}
                  value={gradeFilter}
                  onChange={(e) => { setGradeFilter(e.target.value); setAppPage(1); }}
                >
                  <option value="">All Grades</option>
                  {gradeChoices.map((g) => <option key={g} value={g}>{g}</option>)}
                </select>
                <select
                  className="form-select form-select-sm"
                  style={{ width: 130 }}
                  value={statusFilter}
                  onChange={(e) => { setStatusFilter(e.target.value); setAppPage(1); }}
                >
                  <option value="">All Status</option>
                  <option value="submitted">Pending</option>
                  <option value="under_review">Under Review</option>
                  <option value="approved">Approved</option>
                  <option value="enrolled">Enrolled</option>
                  <option value="rejected">Rejected</option>
                </select>
                <button
                  type="button"
                  onClick={() => { setAppQuery(''); setGradeFilter(''); setStatusFilter(''); setAppPage(1); onlineApps.reload(); }}
                  className="btn btn-sm text-white rounded-3 px-3 d-inline-flex align-items-center gap-1"
                  style={{ background: brandColor }}
                >
                  <Filter size={13} /> Reset
                </button>
              </div>

              {onlineApps.error ? <ErrorState error={onlineApps.error} onRetry={onlineApps.reload} /> : null}
              {onlineApps.loading && !onlineApps.data ? <Spinner /> : null}

              {!onlineApps.loading && pagedApps.length === 0 ? (
                <EmptyState
                  icon={GraduationCap}
                  title="No online admission applications match this view"
                  hint="Applications submitted from your public school website appear here for review before enrolment."
                />
              ) : (
                <div className="table-responsive" ref={menuRef}>
                  <table className="table table-hover align-middle mb-0 small">
                    <thead className="table-light text-muted">
                      <tr>
                        <th style={{ width: 40 }}>#</th>
                        <th>Student</th>
                        <th>Grade</th>
                        <th>Applied On</th>
                        <th>Status</th>
                        <th className="text-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedApps.map((app, idx) => {
                        const st = appStatusMeta(app.status);
                        const StIcon = st.icon;
                        const fullName = `${app.first_name} ${app.middle_name || ''} ${app.last_name || ''}`.replace(/\s+/g, ' ').trim();
                        const isSel = selectedApp?.id === app.id;
                        return (
                          <tr
                            key={app.id}
                            onClick={() => { setSelectedId(app.id); setDetailClosed(false); }}
                            className={isSel ? 'table-active' : ''}
                            style={{ cursor: 'pointer' }}
                          >
                            <td className="text-muted tabular-nums">{(appPage - 1) * APP_PAGE_SIZE + idx + 1}</td>
                            <td>
                              <div className="d-flex align-items-center gap-2">
                                <span className="avatar" aria-hidden="true">{initials(fullName)}</span>
                                <div>
                                  <div className="fw-semibold text-dark">{fullName}</div>
                                  <div className="text-muted" style={{ fontSize: 11.5 }}>{app.guardian_email || app.guardian_phone}</div>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span className="badge rounded-pill px-2 py-1 fw-medium" style={{ background: '#eff6ff', color: '#1d4ed8' }}>
                                {app.classes?.name || app.desired_level || 'Unassigned'}
                              </span>
                            </td>
                            <td className="text-muted text-nowrap" style={{ fontSize: 11.5 }}>{formatAppliedAt(app.created_at)}</td>
                            <td>
                              <span className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1" style={{ background: st.bg, color: st.color }}>
                                <StIcon size={11} /> {st.label}
                              </span>
                            </td>
                            <td className="text-end position-relative" onClick={(e) => e.stopPropagation()}>
                              <div className="d-inline-flex gap-1">
                                <button
                                  type="button"
                                  className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                  title="Inspect application"
                                  onClick={() => { setSelectedId(app.id); setDetailClosed(false); }}
                                >
                                  <Eye size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                  onClick={() => setOpenMenuId((c) => (c === app.id ? null : app.id))}
                                >
                                  <MoreHorizontal size={13} />
                                </button>
                              </div>
                              {openMenuId === app.id ? (
                                <div className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1" style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 175 }}>
                                  {app.status !== 'enrolled' && app.status !== 'approved' && app.status !== 'rejected' ? (
                                    <button type="button" className="dropdown-item rounded-2 small py-2 text-success" onClick={() => reviewOnlineApp(app.id, 'approved')}>
                                      <CheckCircle2 size={13} className="me-2" /> Approve
                                    </button>
                                  ) : null}
                                  {app.status !== 'enrolled' && app.status !== 'rejected' ? (
                                    <>
                                      <button type="button" className="dropdown-item rounded-2 small py-2 fw-semibold" onClick={() => enrolOnlineApp(app)}>
                                        <UserCheck size={13} className="me-2" /> Enrol as Student
                                      </button>
                                      <button type="button" className="dropdown-item rounded-2 small py-2" onClick={() => reviewOnlineApp(app.id, 'under_review')}>
                                        <Clock size={13} className="me-2" /> Move to Under Review
                                      </button>
                                      <button type="button" className="dropdown-item rounded-2 small py-2 text-danger" onClick={() => reviewOnlineApp(app.id, 'rejected')}>
                                        <XCircle size={13} className="me-2" /> Reject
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

              {/* Pagination */}
              <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-3 mt-2 border-top small text-muted">
                <div>
                  Showing {filteredApps.length ? (appPage - 1) * APP_PAGE_SIZE + 1 : 0}–{Math.min(filteredApps.length, appPage * APP_PAGE_SIZE)} of {filteredApps.length} applications
                </div>
                <div className="btn-group btn-group-sm">
                  <button type="button" className="btn btn-light border" disabled={appPage <= 1} onClick={() => setAppPage((p) => p - 1)}>‹</button>
                  {Array.from({ length: Math.min(5, appTotalPages) }, (_, i) => i + 1).map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setAppPage(p)}
                      className={`btn ${appPage === p ? 'text-white' : 'btn-light border'}`}
                      style={appPage === p ? { background: brandColor } : undefined}
                    >
                      {p}
                    </button>
                  ))}
                  <button type="button" className="btn btn-light border" disabled={appPage >= appTotalPages} onClick={() => setAppPage((p) => p + 1)}>›</button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Application Details Panel */}
          {selectedApp ? (
            <div className="col-12 col-xl-4">
              {(() => {
                const st = appStatusMeta(selectedApp.status);
                const StIcon = st.icon;
                const fullName = `${selectedApp.first_name} ${selectedApp.middle_name || ''} ${selectedApp.last_name || ''}`.replace(/\s+/g, ' ').trim();
                const isBusy = appBusyId === selectedApp.id;
                return (
                  <div className="card-soft rounded-4 p-3 p-lg-4 bg-white">
                    <div className="d-flex justify-content-between align-items-center mb-3">
                      <h2 className="h6 fw-bold mb-0 text-dark">Application Details</h2>
                      <button type="button" className="btn btn-sm btn-light border rounded-circle p-1" onClick={() => { setSelectedId(null); setDetailClosed(true); }} aria-label="Close details">
                        <X size={14} />
                      </button>
                    </div>

                    {/* Profile Header */}
                    <div className="d-flex align-items-center gap-3 pb-3 border-bottom">
                      <span className="avatar lg flex-shrink-0">{initials(fullName)}</span>
                      <div className="min-width-0 flex-grow-1">
                        <div className="d-flex align-items-center justify-content-between gap-2">
                          <div className="fw-bold text-dark text-truncate">{fullName}</div>
                          <span className="badge rounded-pill px-2 py-1" style={{ background: st.bg, color: st.color }}>{st.label}</span>
                        </div>
                        <div className="small text-muted font-monospace">ID: {selectedApp.application_number}</div>
                        <div className="small text-muted" style={{ fontSize: 11.5 }}>Applied: {formatAppliedAt(selectedApp.created_at)}</div>
                      </div>
                    </div>

                    {/* Inner Tabs */}
                    <div className="d-flex gap-3 border-bottom my-2 small fw-semibold">
                      {[
                        { key: 'overview', label: 'Overview' },
                        { key: 'notes', label: 'Academic & Notes' },
                        { key: 'enrol', label: 'Enrolment' },
                      ].map((tItem) => (
                        <button
                          key={tItem.key}
                          type="button"
                          onClick={() => setDetailTab(tItem.key)}
                          className="btn btn-link btn-sm text-decoration-none px-0 pb-2 rounded-0"
                          style={{
                            color: detailTab === tItem.key ? brandColor : '#64748b',
                            borderBottom: detailTab === tItem.key ? `2px solid ${brandColor}` : '2px solid transparent',
                          }}
                        >
                          {tItem.label}
                        </button>
                      ))}
                    </div>

                    {detailTab === 'overview' ? (
                      <div className="row g-2 my-2 align-items-stretch">
                        <div className="col-sm-7 d-grid gap-2 small">
                          <div className="d-flex align-items-start gap-2">
                            <BookOpen size={14} className="text-muted mt-1 flex-shrink-0" />
                            <div>
                              <div className="text-muted" style={{ fontSize: 11 }}>Grade Applied</div>
                              <div className="fw-semibold text-dark">{selectedApp.classes?.name || selectedApp.desired_level || 'Unassigned'}</div>
                            </div>
                          </div>
                          <div className="d-flex align-items-start gap-2">
                            <Users size={14} className="text-muted mt-1 flex-shrink-0" />
                            <div>
                              <div className="text-muted" style={{ fontSize: 11 }}>Parent/Guardian</div>
                              <div className="fw-semibold text-dark">{selectedApp.guardian_name}</div>
                            </div>
                          </div>
                          <div className="d-flex align-items-start gap-2">
                            <Mail size={14} className="text-muted mt-1 flex-shrink-0" />
                            <div className="min-width-0">
                              <div className="text-muted" style={{ fontSize: 11 }}>Email</div>
                              <div className="fw-semibold text-dark text-break">{selectedApp.guardian_email || '—'}</div>
                            </div>
                          </div>
                          <div className="d-flex align-items-start gap-2">
                            <Phone size={14} className="text-muted mt-1 flex-shrink-0" />
                            <div>
                              <div className="text-muted" style={{ fontSize: 11 }}>Phone</div>
                              <div className="fw-semibold text-dark">{selectedApp.guardian_phone || '—'}</div>
                            </div>
                          </div>
                        </div>

                        <div className="col-sm-5">
                          <div className="rounded-4 p-3 text-center h-100 d-flex flex-column align-items-center justify-content-center border" style={{ background: st.boxBg }}>
                            <span className="rounded-circle p-2 mb-2 bg-white shadow-xs" style={{ color: st.color }}>
                              <StIcon size={20} />
                            </span>
                            <div className="small fw-bold mb-1" style={{ color: st.color }}>{st.label}</div>
                            <div className="text-muted" style={{ fontSize: 11 }}>{st.desc}</div>
                          </div>
                        </div>
                      </div>
                    ) : detailTab === 'notes' ? (
                      <div className="d-grid gap-2 small my-3">
                        <div><strong>Gender:</strong> <span className="text-capitalize">{selectedApp.gender || '—'}</span></div>
                        <div><strong>Date of Birth:</strong> {selectedApp.date_of_birth || '—'}</div>
                        <div><strong>Previous School:</strong> {selectedApp.previous_school || '—'}</div>
                        <div><strong>Address:</strong> {selectedApp.address || '—'}</div>
                        <div className="p-2 rounded bg-light border">
                          <div className="text-muted mb-1" style={{ fontSize: 11 }}>Applicant Notes</div>
                          <div>{selectedApp.notes || 'No notes provided.'}</div>
                        </div>
                      </div>
                    ) : (
                      <div className="d-grid gap-2 small my-3">
                        <label className="form-label fw-semibold mb-0">Assign Class for Enrolment</label>
                        <select className="form-select form-select-sm" value={enrolClassId} onChange={(e) => setEnrolClassId(e.target.value)}>
                          <option value="">{selectedApp.classes?.name ? `Requested: ${selectedApp.classes.name}` : 'Assign later'}</option>
                          {(classes.data || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                        <div className="text-muted">Academic Year: <strong>{activeYear?.name || 'Default'}</strong></div>
                        {selectedApp.status !== 'enrolled' && selectedApp.status !== 'rejected' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => enrolOnlineApp(selectedApp, enrolClassId)}
                            className="btn btn-sm text-white rounded-3 fw-semibold mt-1"
                            style={{ background: brandColor }}
                          >
                            {isBusy ? 'Enrolling...' : 'Confirm & Enrol Student'}
                          </button>
                        ) : null}
                      </div>
                    )}

                    {/* Bottom Action Buttons Row */}
                    {selectedApp.status !== 'enrolled' ? (
                      <div className="d-flex flex-wrap gap-2 pt-3 border-top">
                        {selectedApp.status !== 'approved' && selectedApp.status !== 'rejected' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => reviewOnlineApp(selectedApp.id, 'approved')}
                            className="btn btn-sm btn-success rounded-3 px-3 fw-semibold d-inline-flex align-items-center gap-1 flex-grow-1 justify-content-center"
                          >
                            <CheckCircle2 size={14} /> Approve
                          </button>
                        ) : null}
                        {selectedApp.status !== 'rejected' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => enrolOnlineApp(selectedApp, enrolClassId)}
                            className="btn btn-sm text-white rounded-3 px-3 fw-semibold d-inline-flex align-items-center gap-1 flex-grow-1 justify-content-center"
                            style={{ background: brandColor }}
                          >
                            <UserPlus size={14} /> Enrol Student
                          </button>
                        ) : null}
                        {selectedApp.status !== 'rejected' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => reviewOnlineApp(selectedApp.id, 'rejected')}
                            className="btn btn-sm btn-outline-danger rounded-3 px-2 fw-semibold d-inline-flex align-items-center gap-1"
                          >
                            <XCircle size={14} /> Reject
                          </button>
                        ) : null}
                        {selectedApp.status === 'submitted' ? (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => reviewOnlineApp(selectedApp.id, 'under_review')}
                            className="btn btn-sm btn-light border rounded-3 px-2 fw-semibold"
                          >
                            Under Review
                          </button>
                        ) : null}
                      </div>
                    ) : (
                      <div className="alert alert-success small py-2 mb-0 mt-2">
                        Student has been enrolled. Manage records under <Link to="/m/students">Students</Link>.
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          ) : null}
        </div>
      ) : (
        /* ── VIEW B: EXISTING DIRECT ENROLMENT, ACADEMIC YEAR & BULK EXCEL IMPORT ── */
        <>
          <div className="card-soft p-3">
            <div className="d-flex flex-wrap align-items-end gap-3">
              <div className="flex-grow-1" style={{ minWidth: 260 }}>
                <label className="form-label small fw-semibold mb-1" htmlFor="adm-year">
                  <CalendarDays size={14} className="me-1" /> Academic year for new admissions
                </label>
                <select id="adm-year" className="form-select form-select-sm" value={yearId}
                  disabled={years.loading || !yearOptions.length}
                  onChange={(e) => { setYearTouched(true); setYearId(e.target.value); }}>
                  {!yearOptions.length && <option value="">{years.loading ? t('common.loading') : 'No academic year yet'}</option>}
                  {yearOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
                <div className="form-text">
                  {activeYear
                    ? <>Next student ID for {activeYear.name}: <code>{nextId?.admission_number || '—'}</code></>
                    : 'Create an academic year to open admissions.'}
                </div>
              </div>
              <div className="d-flex flex-wrap gap-2">
                {mayManageYears && activeYear && !activeYear.is_current ? (
                  <button className="btn btn-sm btn-outline-primary" onClick={activateYear} disabled={yearBusy}>
                    {yearBusy ? '…' : 'Set as current'}
                  </button>
                ) : null}
                {mayManageYears ? (
                  <button className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1" onClick={() => setYearModal(true)}>
                    <Plus size={14} /> New year
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <div className="row g-3">
            <div className="col-12 col-xl-6">
              <div className="card-soft p-3 mb-3">
                <div className="d-flex flex-wrap align-items-start gap-3">
                  <span className="feature-icon"><UserPlus size={18} /></span>
                  <div className="flex-grow-1">
                    <div className="fw-semibold">Add New Student Directly</div>
                    <div className="small text-muted">Register student details, guardian and generate student ID + login immediately.</div>
                  </div>
                  <button className="btn btn-primary btn-sm d-inline-flex align-items-center gap-1"
                    onClick={() => { setLastCredential(null); setFormOpen(true); }} disabled={!yearId}>
                    <Plus size={14} /> Register Student
                  </button>
                </div>
              </div>

              {lastCredential ? (
                <div className="credential-card mb-3">
                  <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                    <div>
                      <div className="fw-semibold d-flex align-items-center gap-1"><KeyRound size={15} /> Student login</div>
                      <div className="small text-muted">{lastCredential.full_name} · issued just now</div>
                    </div>
                    <button type="button" className="btn-close" onClick={() => setLastCredential(null)} />
                  </div>
                  <div className="credential-row">
                    <span className="small text-muted">Student ID</span>
                    <span className="credential-value">{lastCredential.admission_number}</span>
                  </div>
                  <div className="credential-row">
                    <span className="small text-muted">Password</span>
                    <span className="credential-value">{lastCredential.issued_password || lastCredential.admission_number}</span>
                  </div>
                  <button type="button" className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1" onClick={copyCredential}>
                    <Copy size={13} /> {credentialCopied ? 'Copied' : 'Copy login details'}
                  </button>
                </div>
              ) : null}

              <div className="card-soft p-3">
                <div className="d-flex justify-content-between align-items-start mb-1">
                  <div className="fw-semibold"><UploadCloud size={15} className="me-1" /> Import All Students (Excel / CSV)</div>
                  {activeYear ? <span className="badge text-bg-light">{activeYear.name}</span> : null}
                </div>
                <div className="d-flex flex-wrap gap-2 my-2">
                  <button className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1" onClick={() => downloadTemplate('xlsx')}>
                    <FileSpreadsheet size={14} /> Excel template
                  </button>
                  <button className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={() => downloadTemplate('doc')}>
                    <FileText size={14} /> Word form
                  </button>
                </div>
                <input ref={fileRef} type="file" className="form-control form-control-sm" accept=".xlsx,.xlsm,.csv"
                  onChange={(e) => { setImportFile(e.target.files?.[0] || null); setImportResult(null); }} />
                <button className="btn btn-primary btn-sm w-100 mt-2 d-inline-flex align-items-center justify-content-center gap-1"
                  disabled={!importFile || importing} onClick={runImport}>
                  <UploadCloud size={14} /> {importing ? t('common.loading') : 'Import students'}
                </button>
                {importResult ? (
                  <div className={`alert ${importResult.created ? 'alert-success' : 'alert-warning'} small py-2 mt-2 mb-0`}>
                    <div className="fw-semibold d-flex align-items-center gap-1">
                      {importResult.created ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                      {importResult.created} imported · {importResult.failed} skipped
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="col-12 col-xl-6">
              <div className="card-soft p-3">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <div className="fw-semibold"><Star size={15} className="me-1" /> Recently Enrolled Students</div>
                  <div className="d-flex gap-2">
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={runScan} disabled={scan.loading}>
                      <RefreshCw size={13} />
                    </button>
                    <Link to="/m/students" className="btn btn-sm btn-link">View All →</Link>
                  </div>
                </div>
                <div className="input-group input-group-sm mb-2">
                  <span className="input-group-text bg-white"><Search size={14} /></span>
                  <input className="form-control" value={recentQuery} onChange={(e) => setRecentQuery(e.target.value)}
                    placeholder="Search enrolled students or admission #..." />
                </div>
                <DataTable columns={recentColumns} rows={recent.data} total={recent.total} page={recentPage} pageSize={10} onPage={setRecentPage}
                  loading={recent.loading} error={recent.error} onRetry={recent.reload} dense
                  empty="No students enrolled yet" />
              </div>
            </div>
          </div>
        </>
      )}

      {/* Existing Modals Preserved */}
      <StudentFormModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        years={years.data || []}
        defaultYearId={yearId}
        classes={classes.data || []}
        classesLoading={classes.loading || (classes.data === null && !classes.error)}
        mayGuardian={mayGuardian}
        onClassesChanged={() => classes.reload()}
        onCreated={(student) => {
          setLastCredential(student);
          setViewTab('enrol');
          recent.reload();
          runScan();
          loadNextId();
        }}
      />

      <Modal open={yearModal} size="md"
        title="Open a new academic year"
        onClose={() => setYearModal(false)}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setYearModal(false)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-primary" onClick={createYear} disabled={yearBusy}>
              {yearBusy ? '…' : 'Open year'}
            </button>
          </>
        )}>
        <div className="row">
          <Field field={{ name: 'year_name', required: true, col: 12, label: 'Year name', placeholder: '2026/2027' }}
            value={newYear.name} onChange={(v) => setNewYear((s) => ({ ...s, name: v }))} />
          <Field field={{ name: 'year_start', type: 'date', col: 6, label: 'Start date' }}
            value={newYear.start_date} onChange={(v) => setNewYear((s) => ({ ...s, start_date: v }))} />
          <Field field={{ name: 'year_end', type: 'date', col: 6, label: 'End date' }}
            value={newYear.end_date} onChange={(v) => setNewYear((s) => ({ ...s, end_date: v }))} />
          <Field field={{ name: 'year_current', type: 'checkbox', col: 12, checkLabel: 'Open admissions in this year (set as current)' }}
            value={newYear.makeCurrent} onChange={(v) => setNewYear((s) => ({ ...s, makeCurrent: v }))} />
        </div>
      </Modal>
    </div>
  );
}
