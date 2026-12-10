// School-side student transfers: an administrator sends a learner to another E-MADAARIS school and
// decides incoming requests. Approving at the destination re-admits the student and clears them here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  AlertCircle, ArrowDownLeft, ArrowLeftRight, ArrowRightLeft, ArrowUpRight,
  BookOpen, Building2, CalendarDays, CheckCircle2, Clock, Expand, Eye, FileDown,
  FileText, Filter, Info, Loader2, MoreHorizontal, Plus, RefreshCw, School,
  Search, ShieldX, User, Users, X, XCircle,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet, apiPost, downloadFile } from '../../api/client.js';
import Field from '../../components/ui/Field.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import StudentPackPanel from '../../components/transfers/StudentPackPanel.jsx';
import { EmptyState, ErrorState, Spinner, StatusBadge, dateOnly } from '../../components/ui/Basics.jsx';

const fullStudentName = (s) => s.full_name || [s.first_name, s.middle_name, s.last_name].filter(Boolean).join(' ');

const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2)
  .map((p) => p[0]).join('').toUpperCase();

function formatDateTimeParts(iso) {
  if (!iso) return { date: '—', time: '' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '—', time: '' };
  return {
    date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    time: d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
  };
}

function transferStatusMeta(status) {
  switch (status) {
    case 'completed':
      return { label: 'Approved', pillLabel: 'Approved & Admitted', bg: '#dcfce7', color: '#15803d', boxBg: '#ecfdf5', boxBorder: '#bbf7d0', icon: CheckCircle2 };
    case 'rejected':
      return { label: 'Rejected', pillLabel: 'Rejected', bg: '#fee2e2', color: '#b91c1c', boxBg: '#fef2f2', boxBorder: '#fecaca', icon: XCircle };
    case 'cancelled':
      return { label: 'Cancelled', pillLabel: 'Cancelled', bg: '#f1f5f9', color: '#475569', boxBg: '#f8fafc', boxBorder: '#e2e8f0', icon: XCircle };
    default:
      return { label: 'Pending', pillLabel: 'Pending Approval', bg: '#fef3c7', color: '#b45309', boxBg: '#fffbeb', boxBorder: '#fde68a', icon: Clock };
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

export default function SchoolTransfersPage() {
  const { t } = useTranslation();
  const { profile, can } = useAuth();
  const { activeColors, school, website } = useTenant();

  const schoolId = profile?.school?.id || profile?.schoolId || school?.id;
  const brandColor = activeColors?.primaryColor || '#5b3df5';
  const bannerImg = website?.homepage?.bannerUrl || school?.banner_url || '';

  const enabled = useApi('/school/transfers/enabled');
  const list = useApi('/school/transfers');
  const rows = useMemo(() => list.data || [], [list.data]);
  const notEnabled = !enabled.loading && enabled.data && enabled.data.enabled === false;

  // Filters, tabs, pagination & detail inspector state
  const [viewTab, setViewTab] = useState('all'); // 'all' | 'requested' | 'completed' | 'rejected' | 'incoming' | 'outgoing'
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [schoolFilter, setSchoolFilter] = useState('');
  const [windowMonths, setWindowMonths] = useState(6);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [selectedId, setSelectedId] = useState(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [detailTab, setDetailTab] = useState('overview'); // 'overview' | 'pack'
  const [openMenuId, setOpenMenuId] = useState(null);
  const [confirmState, setConfirmState] = useState({ id: null, action: null }); // { id, action: 'approve' | 'reject' | 'cancel' }
  const [decisionNote, setDecisionNote] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  const [packCache, setPackCache] = useState({});
  const [detailLoading, setDetailLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [fullModalRow, setFullModalRow] = useState(null);

  const menuRef = useRef(null);

  useEffect(() => {
    const closeMenu = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setOpenMenuId(null);
    };
    document.addEventListener('mousedown', closeMenu);
    return () => document.removeEventListener('mousedown', closeMenu);
  }, []);

  // Time-windowed subset shared by KPI cards, pill counts and table
  const windowedRows = useMemo(() => {
    if (!windowMonths) return rows;
    const cutoff = Date.now() - windowMonths * 30 * 24 * 60 * 60 * 1000;
    return rows.filter((r) => !r.created_at || new Date(r.created_at).getTime() >= cutoff);
  }, [rows, windowMonths]);

  const counts = useMemo(() => {
    const all = windowedRows.length;
    const requested = windowedRows.filter((r) => r.status === 'requested').length;
    const completed = windowedRows.filter((r) => r.status === 'completed').length;
    const rejected = windowedRows.filter((r) => r.status === 'rejected').length;
    const cancelled = windowedRows.filter((r) => r.status === 'cancelled').length;
    const incoming = windowedRows.filter((r) => r.to_school_id === schoolId).length;
    const outgoing = windowedRows.filter((r) => r.from_school_id === schoolId).length;
    const incomingPending = windowedRows.filter((r) => r.to_school_id === schoolId && r.status === 'requested').length;
    return { all, requested, completed, rejected, cancelled, incoming, outgoing, incomingPending };
  }, [windowedRows, schoolId]);

  const schoolChoices = useMemo(() => {
    const set = new Set();
    rows.forEach((r) => {
      if (r.payload?.from_school_name) set.add(r.payload.from_school_name);
      if (r.payload?.to_school_name) set.add(r.payload.to_school_name);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return windowedRows.filter((r) => {
      if (viewTab === 'requested' && r.status !== 'requested') return false;
      if (viewTab === 'completed' && r.status !== 'completed') return false;
      if (viewTab === 'rejected' && r.status !== 'rejected') return false;
      if (viewTab === 'incoming' && r.to_school_id !== schoolId) return false;
      if (viewTab === 'outgoing' && r.from_school_id !== schoolId) return false;

      if (statusFilter && r.status !== statusFilter) return false;
      if (schoolFilter) {
        const fromMatch = r.payload?.from_school_name === schoolFilter;
        const toMatch = r.payload?.to_school_name === schoolFilter;
        if (!fromMatch && !toMatch) return false;
      }
      if (q) {
        const hay = [
          r.student_name,
          r.admission_number,
          r.payload?.from_school_name,
          r.payload?.to_school_name,
          r.reason,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [windowedRows, viewTab, statusFilter, schoolFilter, query, schoolId]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filteredRows, safePage, pageSize],
  );

  const selectedRow = useMemo(() => {
    if (detailClosed) return null;
    return rows.find((r) => r.id === selectedId) || filteredRows[0] || null;
  }, [detailClosed, rows, filteredRows, selectedId]);

  const confirmDecision = confirmState.id && selectedRow?.id === confirmState.id ? confirmState.action : null;

  // Reset decision note when switching active transfer selection
  useEffect(() => {
    setDecisionNote('');
  }, [selectedRow?.id]);

  // Fetch live full transfer record & student pack when inspecting a transfer
  useEffect(() => {
    if (!selectedRow?.id) return;
    if (packCache[selectedRow.id]) return;
    let active = true;
    setDetailLoading(true);
    apiGet(`/school/transfers/${selectedRow.id}`)
      .then(({ data }) => {
        if (!active || !data) return;
        setPackCache((prev) => ({ ...prev, [selectedRow.id]: data }));
      })
      .catch(() => {})
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [selectedRow?.id, packCache]);

  const selectedRecord = useMemo(() => {
    if (!selectedRow) return null;
    return packCache[selectedRow.id] || selectedRow;
  }, [selectedRow, packCache]);

  const openInspector = useCallback((row, presetTab = 'overview', presetConfirm = null) => {
    setSelectedId(row.id);
    setDetailClosed(false);
    setDetailTab(presetTab);
    setConfirmState(presetConfirm ? { id: row.id, action: presetConfirm } : { id: null, action: null });
    setOpenMenuId(null);
  }, []);

  const refreshAll = useCallback(() => {
    setPackCache({});
    list.reload();
  }, [list]);

  const handleResetFilters = useCallback(() => {
    setQuery('');
    setStatusFilter('');
    setSchoolFilter('');
    setWindowMonths(6);
    setViewTab('all');
    setPage(1);
    refreshAll();
  }, [refreshAll]);

  const handleDecide = useCallback(async (row, decision, note = '') => {
    setActionBusy(true);
    try {
      await apiPost(`/school/transfers/${row.id}/decide`, {
        decision,
        note: note.trim() || undefined,
      });
      toast.success(decision === 'approve'
        ? t('transfers.approved', { defaultValue: 'Transfer completed. The student is now enrolled at your school.' })
        : t('transfers.rejected', { defaultValue: 'Transfer rejected.' }));
      setConfirmState({ id: null, action: null });
      setDecisionNote('');
      refreshAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setActionBusy(false);
    }
  }, [refreshAll, t]);

  const handleCancel = useCallback(async (row) => {
    setActionBusy(true);
    try {
      await apiPost(`/school/transfers/${row.id}/cancel`, {});
      toast.success(t('transfers.cancelled', { defaultValue: 'Transfer request cancelled.' }));
      setConfirmState({ id: null, action: null });
      refreshAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setActionBusy(false);
    }
  }, [refreshAll, t]);

  const downloadClearance = useCallback(async (record) => {
    if (!record?.student_id) return;
    setPdfBusy(true);
    try {
      await downloadFile(
        `/school/clearance/${record.student_id}/document?purpose=transfer`,
        `${record.admission_number || 'student'}-clearance.pdf`,
      );
    } catch (e) {
      toast.error(e.message);
    } finally {
      setPdfBusy(false);
    }
  }, []);

  const kpis = [
    {
      label: t('transfers.totalTransfers', { defaultValue: 'Total Transfers' }),
      value: counts.all,
      sub: `${counts.incoming} in · ${counts.outgoing} out`,
      icon: Users,
      tint: '#f0f7ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C25,22 50,15 75,18 C100,21 120,10 140,6',
    },
    {
      label: t('transfers.pendingApproval', { defaultValue: 'Pending Approval' }),
      value: counts.requested,
      sub: `${counts.incomingPending} awaiting you`,
      icon: Clock,
      tint: '#fffaf0',
      iconBg: '#fef3c7',
      color: '#d97706',
      spark: 'M0,25 C30,24 55,16 82,19 C108,22 122,12 140,9',
    },
    {
      label: t('transfers.approvedLabel', { defaultValue: 'Approved' }),
      value: counts.completed,
      sub: t('transfers.completedLabel', { defaultValue: 'Completed' }),
      icon: CheckCircle2,
      tint: '#f0fdf4',
      iconBg: '#dcfce7',
      color: '#16a34a',
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,8',
    },
    {
      label: t('transfers.rejectedLabel', { defaultValue: 'Rejected' }),
      value: counts.rejected,
      sub: `${counts.cancelled} cancelled`,
      icon: XCircle,
      tint: '#fef2f2',
      iconBg: '#fee2e2',
      color: '#dc2626',
      spark: 'M0,26 C28,24 55,19 80,22 C106,25 122,14 140,16',
    },
  ];

  // Compact numbered page window around current page
  const pageButtons = useMemo(() => {
    const start = Math.max(1, safePage - 2);
    const end = Math.min(totalPages, start + 4);
    const fixedStart = Math.max(1, end - 4);
    const nums = [];
    for (let i = fixedStart; i <= end; i += 1) nums.push(i);
    return nums;
  }, [safePage, totalPages]);

  return (
    <div className="d-grid gap-3">
      {/* ── HERO HEADER WITH SUBTLE CAMPUS VISUAL & BRAND BADGE ── */}
      <section className="rounded-4 border p-3 p-lg-4 position-relative overflow-hidden bg-white shadow-xs">
        {bannerImg ? (
          <div className="adm-hero-photo" style={{ backgroundImage: `url("${bannerImg}")` }} aria-hidden="true" />
        ) : (
          <svg
            className="adm-hero-photo"
            viewBox="0 0 600 140"
            preserveAspectRatio="xMaxYMid slice"
            aria-hidden="true"
            style={{ opacity: 0.35 }}
          >
            <rect x="330" y="38" width="230" height="92" rx="8" fill="#dbeafe" />
            <rect x="360" y="22" width="170" height="24" rx="4" fill="#c7d2fe" />
            <rect x="355" y="60" width="28" height="36" rx="4" fill="#ffffff" opacity="0.85" />
            <rect x="402" y="60" width="28" height="36" rx="4" fill="#ffffff" opacity="0.85" />
            <rect x="462" y="60" width="28" height="36" rx="4" fill="#ffffff" opacity="0.85" />
            <rect x="510" y="60" width="28" height="36" rx="4" fill="#ffffff" opacity="0.85" />
            <rect x="275" y="96" width="90" height="14" rx="5" fill={brandColor} opacity="0.45" />
            <rect x="283" y="82" width="76" height="13" rx="5" fill="#93c5fd" />
            <polygon points="320,46 355,60 320,74 285,60" fill={brandColor} opacity="0.7" />
          </svg>
        )}
        <div className="adm-hero-scrim" aria-hidden="true" />
        <div className="position-relative d-flex flex-wrap align-items-center justify-content-between gap-3" style={{ zIndex: 2 }}>
          <div className="d-flex align-items-center gap-3">
            <span
              className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
              style={{ width: 50, height: 50, background: brandColor }}
            >
              <ArrowLeftRight size={22} />
            </span>
            <div>
              <h1 className="h4 fw-bold mb-0 text-dark">
                {t('transfers.title', { defaultValue: 'Student Transfers' })}
              </h1>
              <div className="small text-muted">
                {t('transfers.subtitle', { defaultValue: 'Manage student transfer requests between schools' })}
              </div>
            </div>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-2">
            <button
              type="button"
              className="btn btn-sm btn-light border rounded-3 d-inline-flex align-items-center gap-1"
              onClick={refreshAll}
              disabled={notEnabled || list.loading}
              title={t('common.refresh', { defaultValue: 'Refresh' })}
            >
              <RefreshCw size={14} className={list.loading ? 'animate-spin' : ''} />
              <span className="d-none d-sm-inline">{t('common.refresh', { defaultValue: 'Refresh' })}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
              style={{ background: brandColor, borderColor: brandColor }}
              onClick={() => setCreateOpen(true)}
              disabled={notEnabled}
            >
              <Plus size={15} /> {t('transfers.newRequest', { defaultValue: 'New Transfer Request' })}
            </button>
          </div>
        </div>
      </section>

      {notEnabled ? (
        <div className="alert alert-warning small mb-0 rounded-4">
          <ShieldX size={15} className="me-1 align-text-bottom" />
          {t('transfers.notEnabled', { defaultValue: 'Transfers are not enabled yet. Ask the platform owner to run migration 0020 in Supabase.' })}
        </div>
      ) : null}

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
                <Spark idPrefix="tr" color={k.color} path={k.spark} />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── ROW 2: PILL FILTER TABS ── */}
      <div className="d-flex flex-wrap gap-2 bg-white p-2 rounded-4 border shadow-xs">
        {[
          { key: 'all', label: `All Transfers (${counts.all})`, icon: ArrowLeftRight },
          { key: 'requested', label: `Pending (${counts.requested})`, icon: Clock },
          { key: 'completed', label: `Approved (${counts.completed})`, icon: CheckCircle2 },
          { key: 'rejected', label: `Rejected (${counts.rejected})`, icon: XCircle },
          { key: 'incoming', label: `Incoming (${counts.incoming})`, icon: ArrowDownLeft },
          { key: 'outgoing', label: `Outgoing (${counts.outgoing})`, icon: ArrowUpRight },
        ].map((tb) => {
          const Icon = tb.icon;
          const active = viewTab === tb.key;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => { setViewTab(tb.key); setPage(1); }}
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

      {/* ── ROW 3: TABLE CARD (LEFT) + TRANSFER DETAILS PANEL (RIGHT) ── */}
      <div className="row g-3 align-items-start">
        <div className={selectedRecord ? 'col-12 col-xl-8' : 'col-12'}>
          <div className="card-soft rounded-4 p-3 bg-white">
            {/* Search & Multi-Filter Bar */}
            <div className="d-flex flex-wrap align-items-center gap-2 pb-3 mb-3 border-bottom">
              <div className="input-group input-group-sm flex-grow-1" style={{ minWidth: 220 }}>
                <span className="input-group-text bg-white text-muted"><Search size={14} /></span>
                <input
                  className="form-control"
                  placeholder="Search by student name, ID, current school or target school..."
                  value={query}
                  onChange={(e) => { setQuery(e.target.value); setPage(1); }}
                />
              </div>

              <select
                className="form-select form-select-sm"
                style={{ width: 125 }}
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              >
                <option value="">All Status</option>
                <option value="requested">Pending</option>
                <option value="completed">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>

              <select
                className="form-select form-select-sm"
                style={{ width: 145 }}
                value={schoolFilter}
                onChange={(e) => { setSchoolFilter(e.target.value); setPage(1); }}
              >
                <option value="">All Schools</option>
                {schoolChoices.map((name) => (
                  <option key={name} value={name}>{name}</option>
                ))}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ width: 135 }}
                value={windowMonths}
                onChange={(e) => { setWindowMonths(Number(e.target.value)); setPage(1); }}
              >
                <option value={1}>Last 30 Days</option>
                <option value={3}>Last 3 Months</option>
                <option value={6}>Last 6 Months</option>
                <option value={0}>All Time</option>
              </select>

              <button
                type="button"
                onClick={handleResetFilters}
                className="btn btn-sm text-white rounded-3 px-3 d-inline-flex align-items-center gap-1 fw-semibold"
                style={{ background: brandColor, borderColor: brandColor }}
              >
                <Filter size={13} /> Reset
              </button>
            </div>

            {list.error ? <ErrorState error={list.error} onRetry={refreshAll} /> : null}
            {list.loading && !rows.length ? <Spinner /> : null}

            {!list.loading && pagedRows.length === 0 ? (
              <EmptyState
                icon={ArrowRightLeft}
                title={viewTab === 'incoming'
                  ? t('transfers.noIncoming', { defaultValue: 'No incoming transfer requests match this filter' })
                  : viewTab === 'outgoing'
                    ? t('transfers.noOutgoing', { defaultValue: 'No outgoing transfer requests match this filter' })
                    : t('transfers.none', { defaultValue: 'No student transfer requests match this view' })}
                hint={t('transfers.emptyHint', { defaultValue: 'Create a transfer request to move a learner to another E-MADAARIS school, or inspect incoming student transfers here.' })}
              />
            ) : (
              <div className="table-responsive" ref={menuRef}>
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="table-light text-muted">
                    <tr>
                      <th style={{ width: 38 }}>#</th>
                      <th>Student</th>
                      <th>From School</th>
                      <th>To School</th>
                      <th>Request Date</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedRows.map((row, idx) => {
                      const cached = packCache[row.id] || row;
                      const pack = cached.payload?.pack;
                      const photo = pack?.student?.photo_url;
                      const grade = pack?.enrolment?.class_name;
                      const st = transferStatusMeta(row.status);
                      const StIcon = st.icon;
                      const { date, time } = formatDateTimeParts(row.created_at);
                      const isSel = selectedRecord?.id === row.id;
                      const isIncoming = row.to_school_id === schoolId;
                      const isOutgoing = row.from_school_id === schoolId;
                      return (
                        <tr
                          key={row.id}
                          onClick={() => openInspector(row)}
                          className={isSel ? 'table-active' : ''}
                          style={{ cursor: 'pointer' }}
                        >
                          <td className="text-muted tabular-nums">{(safePage - 1) * pageSize + idx + 1}</td>
                          <td>
                            <div className="d-flex align-items-center gap-2">
                              {photo ? (
                                <img src={photo} alt="" width={34} height={34} className="rounded-circle object-fit-cover flex-shrink-0 border" />
                              ) : (
                                <span className="avatar flex-shrink-0" aria-hidden="true">{initials(row.student_name)}</span>
                              )}
                              <div className="min-width-0">
                                <div className="fw-semibold text-dark text-truncate" style={{ maxWidth: 165 }}>{row.student_name}</div>
                                <div className="text-muted text-truncate" style={{ fontSize: 11.5, maxWidth: 165 }}>
                                  {grade ? `${grade} · ` : ''}{row.admission_number || '—'}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>
                            <div className="text-dark fw-medium">{row.payload?.from_school_name || '—'}</div>
                            {isOutgoing ? <span className="text-muted" style={{ fontSize: 11 }}>This school (Sending)</span> : null}
                          </td>
                          <td>
                            <div className="text-dark fw-medium">{row.payload?.to_school_name || '—'}</div>
                            {isIncoming ? <span className="text-muted" style={{ fontSize: 11 }}>This school (Receiving)</span> : null}
                          </td>
                          <td className="text-nowrap">
                            <div className="text-dark" style={{ fontSize: 12 }}>{date}</div>
                            {time ? <div className="text-muted" style={{ fontSize: 11 }}>{time}</div> : null}
                          </td>
                          <td>
                            <span
                              className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold"
                              style={{ background: st.bg, color: st.color }}
                            >
                              <StIcon size={11} /> {st.label}
                            </span>
                          </td>
                          <td className="text-end position-relative" onClick={(e) => e.stopPropagation()}>
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                title={t('transfers.view', { defaultValue: 'Inspect transfer' })}
                                onClick={() => openInspector(row)}
                              >
                                <Eye size={13} />
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                aria-label="More actions"
                                onClick={() => setOpenMenuId((c) => (c === row.id ? null : row.id))}
                              >
                                <MoreHorizontal size={13} />
                              </button>
                            </div>

                            {openMenuId === row.id ? (
                              <div
                                className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1"
                                style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 185 }}
                              >
                                <button
                                  type="button"
                                  className="dropdown-item rounded-2 small py-2"
                                  onClick={() => openInspector(row, 'pack')}
                                >
                                  <BookOpen size={13} className="me-2" /> View Student Record
                                </button>
                                <button
                                  type="button"
                                  className="dropdown-item rounded-2 small py-2"
                                  onClick={() => { setOpenMenuId(null); setFullModalRow(cached); }}
                                >
                                  <Expand size={13} className="me-2" /> Open Full Record Modal
                                </button>
                                {isIncoming && row.status === 'requested' ? (
                                  <>
                                    <button
                                      type="button"
                                      className="dropdown-item rounded-2 small py-2 text-success fw-semibold"
                                      onClick={() => openInspector(row, 'overview', 'approve')}
                                    >
                                      <CheckCircle2 size={13} className="me-2" /> Approve & Admit
                                    </button>
                                    <button
                                      type="button"
                                      className="dropdown-item rounded-2 small py-2 text-danger"
                                      onClick={() => openInspector(row, 'overview', 'reject')}
                                    >
                                      <XCircle size={13} className="me-2" /> Reject Request
                                    </button>
                                  </>
                                ) : null}
                                {isOutgoing && row.status === 'requested' ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2 text-danger"
                                    onClick={() => openInspector(row, 'overview', 'cancel')}
                                  >
                                    <XCircle size={13} className="me-2" /> Cancel Request
                                  </button>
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

            {/* Footer Pagination & Per-Page Picker */}
            <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-3 mt-2 border-top small text-muted">
              <div>
                Showing {filteredRows.length ? (safePage - 1) * pageSize + 1 : 0}–{Math.min(filteredRows.length, safePage * pageSize)} of {filteredRows.length} transfers
              </div>

              <div className="d-flex flex-wrap align-items-center gap-2">
                <div className="btn-group btn-group-sm">
                  <button type="button" className="btn btn-light border" disabled={safePage <= 1} onClick={() => setPage((p) => p - 1)}>‹</button>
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
                  <button type="button" className="btn btn-light border" disabled={safePage >= totalPages} onClick={() => setPage((p) => p + 1)}>›</button>
                </div>

                <div className="d-inline-flex align-items-center gap-1">
                  <span>Per page:</span>
                  <select
                    className="form-select form-select-sm"
                    style={{ width: 68 }}
                    value={pageSize}
                    onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                  >
                    {[6, 10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── RIGHT PANEL: TRANSFER DETAILS & ACTIONS ── */}
        {selectedRecord ? (
          <div className="col-12 col-xl-4">
            <TransferDetailsDrawer
              record={selectedRecord}
              schoolId={schoolId}
              brandColor={brandColor}
              detailTab={detailTab}
              setDetailTab={setDetailTab}
              detailLoading={detailLoading}
              confirmDecision={confirmDecision}
              setConfirmDecision={(act) => setConfirmState(act ? { id: selectedRecord.id, action: act } : { id: null, action: null })}
              decisionNote={decisionNote}
              setDecisionNote={setDecisionNote}
              actionBusy={actionBusy}
              pdfBusy={pdfBusy}
              mayDownload={Boolean(
                selectedRecord.payload?.pack &&
                selectedRecord.from_school_id === schoolId &&
                selectedRecord.status === 'requested' &&
                selectedRecord.student_id &&
                can('students.export'),
              )}
              onClose={() => { setSelectedId(null); setDetailClosed(true); }}
              onDecide={(decision) => handleDecide(selectedRecord, decision, decisionNote)}
              onCancel={() => handleCancel(selectedRecord)}
              onDownload={() => downloadClearance(selectedRecord)}
              onOpenFullModal={() => setFullModalRow(selectedRecord)}
            />
          </div>
        ) : null}
      </div>

      {/* ── MODALS ── */}
      <CreateTransferModal
        open={createOpen}
        brandColor={brandColor}
        onClose={() => setCreateOpen(false)}
        onSaved={() => { setCreateOpen(false); refreshAll(); }}
      />

      <TransferFullPackModal
        row={fullModalRow}
        schoolId={schoolId}
        brandColor={brandColor}
        onClose={() => setFullModalRow(null)}
        onChanged={() => { setFullModalRow(null); refreshAll(); }}
      />
    </div>
  );
}

// ── Right-hand Transfer Details Inspector ──────────────────────────────────────
function TransferDetailsDrawer({
  record, schoolId, brandColor, detailTab, setDetailTab, detailLoading,
  confirmDecision, setConfirmDecision, decisionNote, setDecisionNote,
  actionBusy, pdfBusy, mayDownload, onClose, onDecide, onCancel, onDownload, onOpenFullModal,
}) {
  const { t } = useTranslation();
  const st = transferStatusMeta(record.status);
  const StIcon = st.icon;
  const pack = record.payload?.pack;
  const photo = pack?.student?.photo_url;
  const grade = pack?.enrolment?.class_name;
  const isIncoming = record.to_school_id === schoolId;
  const isOutgoing = record.from_school_id === schoolId;
  const { date, time } = formatDateTimeParts(record.created_at);

  return (
    <div className="card-soft rounded-4 p-3 p-lg-4 bg-white">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <div className="d-flex align-items-center gap-2">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center"
            style={{ width: 26, height: 26, background: `${brandColor}1a`, color: brandColor }}
          >
            <Info size={14} />
          </span>
          <h2 className="h6 fw-bold mb-0 text-dark">Transfer Details</h2>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-light border rounded-circle p-1"
          onClick={onClose}
          aria-label="Close transfer details"
        >
          <X size={14} />
        </button>
      </div>

      {/* Student Profile Summary */}
      <div className="d-flex align-items-center gap-3 pb-3 border-bottom">
        {photo ? (
          <img src={photo} alt="" width={54} height={54} className="rounded-circle object-fit-cover flex-shrink-0 border" />
        ) : (
          <span
            className="avatar flex-shrink-0 fw-bold"
            style={{ width: 54, height: 54, fontSize: 16, background: `${brandColor}18`, color: brandColor }}
          >
            {initials(record.student_name)}
          </span>
        )}
        <div className="min-width-0">
          <div className="fw-bold text-dark text-truncate">{record.student_name}</div>
          <div className="d-flex flex-wrap align-items-center gap-2 mt-1">
            {grade ? (
              <span className="badge rounded-pill px-2 py-1 fw-medium" style={{ background: `${brandColor}15`, color: brandColor, fontSize: 11 }}>
                {grade}
              </span>
            ) : null}
            <span className="small text-muted">ID: {record.admission_number || '—'}</span>
          </div>
        </div>
      </div>

      {/* Overview vs Student Record Switch */}
      <div className="d-flex justify-content-between align-items-center border-bottom mt-2 mb-3">
        <div className="d-flex gap-3">
          {[
            { key: 'overview', label: 'Overview' },
            { key: 'pack', label: 'Student Record' },
          ].map((tb) => {
            const on = detailTab === tb.key;
            return (
              <button
                key={tb.key}
                type="button"
                onClick={() => setDetailTab(tb.key)}
                className="btn btn-sm px-1 pb-2 border-0 rounded-0 fw-semibold"
                style={{
                  color: on ? brandColor : '#64748b',
                  borderBottom: on ? `2px solid ${brandColor}` : '2px solid transparent',
                }}
              >
                {tb.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="btn btn-link btn-sm text-decoration-none p-0 small fw-semibold d-inline-flex align-items-center gap-1"
          style={{ color: brandColor }}
          onClick={onOpenFullModal}
        >
          <Expand size={12} /> Full Pack
        </button>
      </div>

      {detailTab === 'pack' ? (
        <div className="small">
          <StudentPackPanel
            pack={pack}
            loading={detailLoading}
            onDownload={mayDownload ? onDownload : undefined}
            downloadBusy={pdfBusy}
          />
          {!detailLoading && !pack ? (
            <div className="alert alert-warning small mb-0">
              {t('transfers.noPack', { defaultValue: 'The sending school no longer holds this record, so the shared student pack is unavailable.' })}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="d-grid gap-3 small">
          {/* Transfer Information List */}
          <div>
            <div className="fw-bold text-dark mb-2" style={{ color: brandColor }}>Transfer Information</div>
            <div className="d-grid gap-2">
              <div className="d-flex justify-content-between gap-2">
                <span className="text-muted d-inline-flex align-items-center gap-1">
                  <School size={13} /> Current School:
                </span>
                <span className="fw-semibold text-dark text-end">{record.payload?.from_school_name || '—'}</span>
              </div>
              <div className="d-flex justify-content-between gap-2">
                <span className="text-muted d-inline-flex align-items-center gap-1">
                  <Building2 size={13} /> Target School:
                </span>
                <span className="fw-semibold text-dark text-end">{record.payload?.to_school_name || '—'}</span>
              </div>
              <div className="d-flex justify-content-between gap-2">
                <span className="text-muted d-inline-flex align-items-center gap-1">
                  <FileText size={13} /> Reason:
                </span>
                <span className="fw-medium text-dark text-end" style={{ maxWidth: '62%' }}>{record.reason || '—'}</span>
              </div>
              <div className="d-flex justify-content-between gap-2">
                <span className="text-muted d-inline-flex align-items-center gap-1">
                  <CalendarDays size={13} /> Requested On:
                </span>
                <span className="fw-medium text-dark text-end">{date}{time ? ` · ${time}` : ''}</span>
              </div>
              {record.requested_by_name ? (
                <div className="d-flex justify-content-between gap-2">
                  <span className="text-muted d-inline-flex align-items-center gap-1">
                    <User size={13} /> Requested By:
                  </span>
                  <span className="text-dark text-end">{record.requested_by_name}</span>
                </div>
              ) : null}
              {record.decided_by_name ? (
                <div className="d-flex justify-content-between gap-2">
                  <span className="text-muted">Decided By:</span>
                  <span className="text-dark text-end">
                    {record.decided_by_name}{record.decision_note ? ` · ${record.decision_note}` : ''}
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          {/* Status Highlight Box matching Mockup */}
          <div className="border-top pt-3">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <span className="fw-bold text-dark">Status</span>
              <span
                className="badge rounded-3 px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold"
                style={{ background: st.bg, color: st.color }}
              >
                <StIcon size={12} /> {st.pillLabel}
              </span>
            </div>

            <div
              className="rounded-3 p-3 d-flex align-items-start gap-2"
              style={{ background: st.boxBg, border: `1px solid ${st.boxBorder}`, color: st.color }}
            >
              <AlertCircle size={16} className="flex-shrink-0 mt-1" />
              <div style={{ fontSize: 12.5 }}>
                {record.status === 'requested' && isOutgoing
                  ? t('transfers.awaitingTarget', {
                    school: record.payload?.to_school_name || 'the target school',
                    defaultValue: `This request is awaiting approval from ${record.payload?.to_school_name || 'the target school'} administrator.`,
                  })
                  : record.status === 'requested' && isIncoming
                    ? t('transfers.awaitingYourApproval', {
                      defaultValue: 'This request is awaiting your approval as the destination school administrator. Review the shared student record before deciding.',
                    })
                    : record.status === 'completed'
                      ? t('transfers.admitted', { defaultValue: 'Transfer completed. The student is enrolled at the target school.' })
                      : record.status === 'rejected'
                        ? t('transfers.rejectedNote', { defaultValue: 'This transfer request was rejected by the destination school.' })
                        : t('transfers.cancelledNote', { defaultValue: 'This transfer request was cancelled by the sending school.' })}
              </div>
            </div>
          </div>

          {/* Incoming Pending Actions (Destination School Only) */}
          {record.status === 'requested' && isIncoming ? (
            <div className="d-grid gap-2">
              {!detailLoading && !pack ? (
                <div className="alert alert-warning small py-2 mb-0">
                  {t('transfers.noPack', { defaultValue: 'The sending school no longer holds this record, so there is nothing to review. Reject or close the request.' })}
                </div>
              ) : null}

              <div>
                <label className="form-label small fw-semibold mb-1">
                  {t('transfers.decisionNote', { defaultValue: 'Note for the other school (optional)' })}
                </label>
                <textarea
                  className="form-control form-control-sm rounded-3"
                  rows={2}
                  placeholder="Optional note recorded on this transfer decision..."
                  value={decisionNote}
                  onChange={(e) => setDecisionNote(e.target.value)}
                />
              </div>

              {confirmDecision === 'approve' || confirmDecision === 'reject' ? (
                <div className="rounded-3 p-2 border bg-light d-grid gap-2">
                  <div className="small fw-semibold text-dark">
                    {confirmDecision === 'approve'
                      ? `Admit ${record.student_name} into your school and clear them from ${record.payload?.from_school_name || 'the sending school'}?`
                      : `Reject transfer request for ${record.student_name}?`}
                  </div>
                  <div className="d-flex gap-2">
                    <button
                      type="button"
                      className={`btn btn-sm flex-grow-1 fw-semibold ${confirmDecision === 'approve' ? 'btn-success' : 'btn-danger'}`}
                      disabled={actionBusy}
                      onClick={() => onDecide(confirmDecision)}
                    >
                      {actionBusy ? <Loader2 size={13} className="animate-spin me-1" /> : null}
                      {confirmDecision === 'approve' ? 'Confirm Approve & Admit' : 'Confirm Reject'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      disabled={actionBusy}
                      onClick={() => setConfirmDecision(null)}
                    >
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="d-flex gap-2 pt-1">
                  <button
                    type="button"
                    className="btn btn-success flex-grow-1 rounded-3 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                    disabled={actionBusy}
                    onClick={() => setConfirmDecision('approve')}
                  >
                    <CheckCircle2 size={15} /> {t('transfers.approveShort', { defaultValue: 'Approve' })}
                  </button>
                  <button
                    type="button"
                    className="btn flex-grow-1 rounded-3 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                    style={{ background: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca' }}
                    disabled={actionBusy}
                    onClick={() => setConfirmDecision('reject')}
                  >
                    <XCircle size={15} /> {t('transfers.reject', { defaultValue: 'Reject' })}
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {/* Outgoing Pending Actions (Sending School Only: Cancel + Clearance PDF) */}
          {record.status === 'requested' && isOutgoing ? (
            <div className="d-grid gap-2">
              {confirmDecision === 'cancel' ? (
                <div className="rounded-3 p-2 border bg-light d-grid gap-2">
                  <div className="small fw-semibold text-dark">
                    Cancel outgoing transfer request for {record.student_name}?
                  </div>
                  <div className="d-flex gap-2">
                    <button
                      type="button"
                      className="btn btn-sm btn-danger flex-grow-1 fw-semibold"
                      disabled={actionBusy}
                      onClick={onCancel}
                    >
                      {actionBusy ? <Loader2 size={13} className="animate-spin me-1" /> : null}
                      Confirm Cancellation
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary"
                      disabled={actionBusy}
                      onClick={() => setConfirmDecision(null)}
                    >
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div className="d-flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="btn btn-sm flex-grow-1 rounded-3 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                    style={{ background: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca' }}
                    disabled={actionBusy}
                    onClick={() => setConfirmDecision('cancel')}
                  >
                    <XCircle size={14} /> {t('transfers.cancel', { defaultValue: 'Cancel Request' })}
                  </button>
                  {mayDownload ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-light border rounded-3 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                      onClick={onDownload}
                      disabled={pdfBusy}
                    >
                      {pdfBusy ? <Loader2 size={14} className="animate-spin" /> : <FileDown size={14} />}
                      Clearance PDF
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

// ── Create New Transfer Modal ─────────────────────────────────────────────────
function CreateTransferModal({ open, brandColor, onClose, onSaved }) {
  const { t } = useTranslation();
  const [students, setStudents] = useState([]);
  const [schools, setSchools] = useState([]);
  const [values, setValues] = useState({ student_id: '', to_school_id: '', reason: '' });
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setValues({ student_id: '', to_school_id: '', reason: '' });
    setErrors({});
    setLoading(true);
    Promise.all([apiGet('/school/transfers/students'), apiGet('/school/transfers/directory')])
      .then(([s, d]) => { setStudents(s.data || []); setSchools(d.data || []); })
      .catch((e) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, [open]);

  const studentOptions = students.map((s) => ({
    value: s.id,
    label: `${fullStudentName(s)} · ${s.admission_number}${s.classes?.name ? ` · ${s.classes.name}` : ''}`,
  }));
  const schoolOptions = schools.map((s) => ({
    value: s.id,
    label: `${s.school_name}${[s.city, s.country].filter(Boolean).length ? ` · ${[s.city, s.country].filter(Boolean).join(', ')}` : ''}`,
  }));

  const submit = useCallback(async () => {
    const missing = {};
    if (!values.student_id) missing.student_id = t('common.required');
    if (!values.to_school_id) missing.to_school_id = t('common.required');
    if (String(values.reason || '').trim().length < 3) {
      missing.reason = t('transfers.reasonTooShort', { defaultValue: 'Give a reason (at least 3 characters).' });
    }
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setBusy(true);
    try {
      await apiPost('/school/transfers', {
        student_id: values.student_id,
        to_school_id: values.to_school_id,
        reason: String(values.reason).trim(),
      });
      toast.success(t('transfers.requestSent', { defaultValue: 'Transfer requested. The destination school will be notified.' }));
      onSaved();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  }, [values, onSaved, t]);

  return (
    <Modal
      open={open}
      size="md"
      icon={ArrowRightLeft}
      title={t('transfers.newRequest', { defaultValue: 'New Transfer Request' })}
      subtitle={t('transfers.newRequestSubtitle', { defaultValue: 'Choose the student, the school they are moving to and why.' })}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button
            type="button"
            className="btn text-white d-inline-flex align-items-center gap-2 fw-semibold"
            style={{ background: brandColor, borderColor: brandColor }}
            onClick={submit}
            disabled={busy || loading}
          >
            {busy && <Loader2 size={15} className="animate-spin" />}
            {busy ? t('common.loading') : t('transfers.sendRequest', { defaultValue: 'Send Request' })}
          </button>
        </>
      )}
    >
      {loading && (
        <div className="text-muted small mb-2">
          <Loader2 size={14} className="animate-spin me-1" />{t('common.loading')}
        </div>
      )}
      <div className="row">
        <Field
          field={{ name: 'student_id', type: 'select', required: true, col: 12, label: t('transfers.student', { defaultValue: 'Student' }), placeholder: 'Select a student' }}
          options={studentOptions}
          value={values.student_id}
          error={errors.student_id}
          onChange={(v) => setValues((p) => ({ ...p, student_id: v }))}
        />
        <Field
          field={{ name: 'to_school_id', type: 'select', required: true, col: 12, label: t('transfers.destination', { defaultValue: 'Destination School' }), placeholder: 'Select a school' }}
          options={schoolOptions}
          value={values.to_school_id}
          error={errors.to_school_id}
          onChange={(v) => setValues((p) => ({ ...p, to_school_id: v }))}
        />
        <Field
          field={{ name: 'reason', type: 'textarea', required: true, col: 12, rows: 3, label: t('transfers.reason', { defaultValue: 'Reason for Transfer' }), placeholder: 'e.g. Family relocating to another city' }}
          value={values.reason}
          error={errors.reason}
          onChange={(v) => setValues((p) => ({ ...p, reason: v }))}
        />
      </div>
      <div className="alert alert-info small mt-2 mb-0">
        {t('transfers.createHint', { defaultValue: 'On approval, the student is re-admitted at the destination school and cleared from this one. Their history (guardians, marks, attendance, fees, documents) is shared with the receiving school.' })}
      </div>
    </Modal>
  );
}

// ── Full Student Pack Modal (for expanded view & complete exam tables) ────────
function TransferFullPackModal({ row, schoolId, brandColor, onClose, onChanged }) {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [full, setFull] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  useEffect(() => {
    if (!row) { setFull(null); setNote(''); return; }
    setNote('');
    setLoading(true);
    apiGet(`/school/transfers/${row.id}`)
      .then(({ data }) => setFull(data))
      .catch((e) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, [row]);

  const record = full || row || {};
  const pack = record.payload?.pack;
  const isIncoming = record.to_school_id === schoolId;
  const isOutgoing = record.from_school_id === schoolId;
  const mayDownload = Boolean(pack) && isOutgoing && record.status === 'requested' && record.student_id && can('students.export');

  const downloadClearance = useCallback(async () => {
    setPdfBusy(true);
    try {
      await downloadFile(
        `/school/clearance/${record.student_id}/document?purpose=transfer`,
        `${record.admission_number || 'student'}-clearance.pdf`,
      );
    } catch (e) { toast.error(e.message); } finally { setPdfBusy(false); }
  }, [record.student_id, record.admission_number]);

  const act = useCallback(async (body) => {
    setBusy(true);
    try {
      await apiPost(`/school/transfers/${record.id}/decide`, body);
      toast.success(body.decision === 'approve'
        ? t('transfers.approved', { defaultValue: 'Transfer completed. The student is now enrolled at your school.' })
        : t('transfers.rejected', { defaultValue: 'Transfer rejected.' }));
      onChanged();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  }, [record.id, onChanged, t]);

  const cancel = useCallback(async () => {
    setBusy(true);
    try {
      await apiPost(`/school/transfers/${record.id}/cancel`, {});
      toast.success(t('transfers.cancelled', { defaultValue: 'Transfer request cancelled.' }));
      onChanged();
    } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  }, [record.id, onChanged, t]);

  const footer = () => {
    if (record.status !== 'requested') {
      return <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.close', { defaultValue: 'Close' })}</button>;
    }
    if (isOutgoing) {
      return (
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.close', { defaultValue: 'Close' })}</button>
          <button type="button" className="btn btn-outline-danger" onClick={cancel} disabled={busy}>
            {t('transfers.cancel', { defaultValue: 'Cancel request' })}
          </button>
        </>
      );
    }
    return (
      <>
        <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
        <button
          type="button"
          className="btn btn-danger d-inline-flex align-items-center gap-2"
          onClick={() => act({ decision: 'reject', note: note.trim() || undefined })}
          disabled={busy}
        >
          {busy && <Loader2 size={15} className="animate-spin" />}{t('transfers.confirmReject', { defaultValue: 'Reject transfer' })}
        </button>
        <button
          type="button"
          className="btn text-white d-inline-flex align-items-center gap-2 fw-semibold"
          style={{ background: brandColor, borderColor: brandColor }}
          onClick={() => act({ decision: 'approve', note: note.trim() || undefined })}
          disabled={busy}
        >
          {busy && <Loader2 size={15} className="animate-spin" />}{t('transfers.approve', { defaultValue: 'Approve & admit' })}
        </button>
      </>
    );
  };

  return (
    <Modal
      open={Boolean(row)}
      size="lg"
      icon={ArrowRightLeft}
      title={`${t('transfers.request', { defaultValue: 'Transfer' })} · ${record.student_name || ''}`}
      subtitle={`${t('transfers.from', { defaultValue: 'From' })} ${record.payload?.from_school_name || '—'} → ${t('transfers.to', { defaultValue: 'To' })} ${record.payload?.to_school_name || '—'}`}
      onClose={onClose}
      footer={footer()}
    >
      <div className="d-flex align-items-center gap-2 mb-3">
        <StatusBadge value={record.status} />
        <span className="small text-muted">{dateOnly(record.created_at)}</span>
        {record.admission_number && <span className="small text-muted">· {record.admission_number}</span>}
      </div>

      <div className="card-soft p-3 mb-3">
        <div className="fw-semibold small mb-1">{t('transfers.reason', { defaultValue: 'Reason' })}</div>
        <div className="small">{record.reason}</div>
        {record.requested_by_name && <div className="small text-muted mt-1">{t('transfers.requestedBy', { defaultValue: 'Requested by' })} {record.requested_by_name}</div>}
        {record.decided_by_name && <div className="small text-muted mt-1">{t('transfers.decidedBy', { defaultValue: 'Decided by' })} {record.decided_by_name}{record.decision_note ? ` · ${record.decision_note}` : ''}</div>}
        {record.new_student_id && <div className="small text-success mt-1">{t('transfers.admitted', { defaultValue: 'The student has been admitted at the destination.' })}</div>}
      </div>

      <StudentPackPanel pack={pack} loading={loading} onDownload={mayDownload ? downloadClearance : undefined} downloadBusy={pdfBusy} />

      {!loading && !pack && record.status === 'requested' && (
        <div className="alert alert-warning small">
          {t('transfers.noPack', { defaultValue: 'The sending school no longer holds this record, so there is nothing to review. Reject or cancel the request.' })}
        </div>
      )}

      {record.status === 'requested' && isIncoming && (
        <Field
          field={{ name: 'decision_note', type: 'textarea', col: 12, rows: 2, label: t('transfers.decisionNote', { defaultValue: 'Note for the other school (optional)' }) }}
          value={note}
          onChange={setNote}
        />
      )}
    </Modal>
  );
}
