// Parents & Guardians directory: KPI sparklines, verification/status tabs, linked students,
// right-hand Parent Profile inspector, student linking, Excel/CSV import/export & portal invite.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  AlertCircle, Briefcase, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight,
  Clock, Download, Eye, Filter, Info, Link2, Loader2, Mail, MapPin, MoreHorizontal,
  Pencil, Phone, Plus, Search, Send, ShieldCheck, Trash2, Upload, UserCheck, Users, X,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiDelete, apiPost, apiPut, apiUpload, downloadFile } from '../../api/client.js';
import { invalidateOptionCache } from '../../components/EntityPage.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner, dateOnly } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';

const RELATIONSHIPS = ['Father', 'Mother', 'Guardian', 'Parent', 'Uncle', 'Aunt', 'Brother', 'Sister', 'Grandparent'];

function initialsOf(name) {
  return String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

function verificationMeta(status) {
  switch (status) {
    case 'verified':
      return { label: 'Verified', bg: '#dcfce7', color: '#15803d', icon: CheckCircle2 };
    case 'pending':
      return { label: 'Pending', bg: '#fef3c7', color: '#b45309', icon: Clock };
    default:
      return { label: 'Not Verified', bg: '#fee2e2', color: '#b91c1c', icon: AlertCircle };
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

function GuardianAvatar({ guardian, size = 38 }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [guardian?.avatar_url]);
  if (guardian?.avatar_url && !broken) {
    return (
      <img
        src={guardian.avatar_url}
        alt=""
        width={size}
        height={size}
        onError={() => setBroken(true)}
        className="rounded-circle object-fit-cover flex-shrink-0 border"
      />
    );
  }
  return (
    <span
      className="avatar flex-shrink-0"
      style={{ width: size, height: size, fontSize: Math.max(12, Math.round(size * 0.34)) }}
      aria-hidden="true"
    >
      {initialsOf(guardian?.full_name)}
    </span>
  );
}

export default function ParentsGuardiansPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { activeColors, school } = useTenant();

  const canView = can('guardians.view');
  const canCreate = can('guardians.create');
  const canEdit = can('guardians.edit');
  const canDelete = can('guardians.delete');
  const canExport = can('guardians.export') || can('reports.export') || canView;
  const canInvite = can('users.invite') || can('users.create');

  const brandColor = activeColors?.primaryColor || '#5b3df5';
  const schoolName = school?.school_name || 'School';

  const [tab, setTab] = useState('all'); // 'all' | 'verified' | 'not_verified' | 'active' | 'inactive'
  const [draftQ, setDraftQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [studentFilter, setStudentFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [selectedId, setSelectedId] = useState(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [profileTab, setProfileTab] = useState('overview'); // 'overview' | 'students' | 'activity'
  const [openRowMenuId, setOpenRowMenuId] = useState(null);
  const menuRef = useRef(null);

  // Modals
  const [formModal, setFormModal] = useState({ open: false, row: null });
  const [importOpen, setImportOpen] = useState(false);
  const [viewModalRow, setViewModalRow] = useState(null);
  const [linkModalRow, setLinkModalRow] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [inviteBusyId, setInviteBusyId] = useState(null);
  const [exportBusy, setExportBusy] = useState(false);

  useEffect(() => {
    const close = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setOpenRowMenuId(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      setAppliedQ((prev) => (prev === draftQ.trim() ? prev : draftQ.trim()));
      setPage(1);
    }, 300);
    return () => clearTimeout(id);
  }, [draftQ]);

  const queryParams = useMemo(() => ({
    page,
    pageSize,
    tab,
    status: statusFilter || undefined,
    student_id: studentFilter || undefined,
    q: appliedQ || undefined,
  }), [page, pageSize, tab, statusFilter, studentFilter, appliedQ]);

  const directory = useApi('/school/guardians/directory', queryParams, canView);
  const studentList = useApi('/school/students/records', { pageSize: 100 }, canView && (canCreate || canEdit));

  const rows = useMemo(() => directory.data || [], [directory.data]);
  const total = directory.total ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pages);
  const from = total ? (safePage - 1) * pageSize + 1 : 0;
  const to = total ? Math.min(safePage * pageSize, total) : 0;

  const stats = directory.meta?.stats || {
    total: total || 0,
    contactAvailable: rows.filter((r) => r.phone || r.email).length,
    verified: rows.filter((r) => r.verification_status === 'verified').length,
    pending: rows.filter((r) => r.verification_status === 'pending').length,
    notVerified: rows.filter((r) => r.verification_status !== 'verified').length,
    active: rows.filter((r) => r.portal_active).length,
    inactive: rows.filter((r) => !r.portal_active).length,
  };

  const selectedRow = useMemo(() => {
    if (detailClosed) return null;
    return rows.find((r) => r.id === selectedId) || rows[0] || null;
  }, [detailClosed, rows, selectedId]);

  const studentChoices = useMemo(() => {
    const map = new Map();
    (studentList.data || []).forEach((s) => {
      const label = `${s.full_name || [s.first_name, s.last_name].filter(Boolean).join(' ')}${s.admission_number ? ` (${s.admission_number})` : ''}`;
      map.set(s.id, { id: s.id, label });
    });
    rows.forEach((g) => {
      (g.students || []).forEach((s) => {
        if (!map.has(s.student_id)) {
          map.set(s.student_id, {
            id: s.student_id,
            label: `${s.full_name}${s.admission_number ? ` (${s.admission_number})` : ''}`,
          });
        }
      });
    });
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [studentList.data, rows]);

  const reloadAll = useCallback(() => {
    invalidateOptionCache();
    directory.reload();
  }, [directory]);

  const narrowed = Boolean(appliedQ || statusFilter || studentFilter || tab !== 'all');

  const resetFilters = () => {
    setDraftQ('');
    setAppliedQ('');
    setStatusFilter('');
    setStudentFilter('');
    setTab('all');
    setPage(1);
  };

  const handleExport = async () => {
    setExportBusy(true);
    try {
      await downloadFile('/school/guardians/export', 'guardians-export.csv');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setExportBusy(false);
    }
  };

  const handleInvitePortal = async (row) => {
    if (!row?.email) {
      toast.info(t('guardians.addEmailFirst', { defaultValue: 'Add an email address to this parent record before inviting them to the Parent Portal.' }));
      return;
    }
    setOpenRowMenuId(null);
    setInviteBusyId(row.id);
    try {
      const { data } = await apiPost(`/school/guardians/${row.id}/invite-portal`, {});
      toast.success(data?.linked
        ? t('guardians.portalLinked', { defaultValue: 'Linked guardian to their existing portal account.' })
        : t('guardians.portalInvited', { defaultValue: 'Parent Portal invitation sent successfully.' }));
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setInviteBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await apiDelete(`/guardians/${deleteTarget.id}`);
      toast.success(t('guardians.deleted', { defaultValue: 'Parent / guardian record deleted.' }));
      setDeleteTarget(null);
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setDeleteBusy(false);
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
        <PageHeader title={t('modules.guardians', { defaultValue: 'Parents & Guardians' })} />
        <div className="card-soft">
          <EmptyState title={t('guardians.noPerm', { defaultValue: 'Viewing parent & guardian records requires the guardians.view permission.' })} />
        </div>
      </>
    );
  }

  const contactPct = stats.total ? Math.round((stats.contactAvailable / stats.total) * 100) : 0;
  const kpis = [
    {
      label: t('guardians.totalParents', { defaultValue: 'Total Parents' }),
      value: stats.total ?? 0,
      sub: `${stats.active ?? 0} portal active`,
      icon: Users,
      tint: '#f0f7ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C25,22 50,15 75,18 C100,21 120,10 140,6',
    },
    {
      label: t('guardians.contactAvailable', { defaultValue: 'Contact Available' }),
      value: stats.contactAvailable ?? 0,
      sub: `${contactPct}% reachable`,
      icon: Phone,
      tint: '#f0fdf4',
      iconBg: '#dcfce7',
      color: '#16a34a',
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,8',
    },
    {
      label: t('guardians.emailVerified', { defaultValue: 'Email Verified' }),
      value: stats.verified ?? 0,
      sub: `${stats.pending ?? 0} pending`,
      icon: Mail,
      tint: '#fffaf0',
      iconBg: '#fef3c7',
      color: '#d97706',
      spark: 'M0,25 C30,24 55,16 82,19 C108,22 122,12 140,9',
    },
    {
      label: t('guardians.notVerified', { defaultValue: 'Not Verified' }),
      value: stats.notVerified ?? 0,
      sub: `${stats.inactive ?? 0} unlinked`,
      icon: ShieldCheck,
      tint: '#f5f3ff',
      iconBg: '#ede9fe',
      color: '#7c3aed',
      spark: 'M0,22 C28,18 55,20 82,25 C106,27 122,16 140,19',
    },
  ];

  const pillTabs = [
    { key: 'all', label: `All Parents (${stats.total ?? 0})`, icon: Users },
    { key: 'verified', label: `Verified (${stats.verified ?? 0})`, icon: ShieldCheck },
    { key: 'not_verified', label: `Not Verified (${stats.notVerified ?? 0})`, icon: AlertCircle },
    { key: 'active', label: `Active (${stats.active ?? 0})`, icon: CheckCircle2 },
    { key: 'inactive', label: `Inactive (${stats.inactive ?? 0})`, icon: Mail },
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
                {t('guardians.title', { defaultValue: 'Parents & Guardians' })}
              </h1>
              <span className="badge rounded-pill bg-light text-dark border fw-medium" style={{ fontSize: 11 }}>
                {schoolName}
              </span>
            </div>
            <div className="small text-muted">
              {t('guardians.subtitle', { defaultValue: 'Manage parents and guardians information' })}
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
                onClick={() => setFormModal({ open: true, row: null })}
              >
                <Plus size={15} /> {t('guardians.add', { defaultValue: 'Add Parent / Guardian' })}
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

          {canExport ? (
            <button
              type="button"
              className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
              disabled={exportBusy}
              onClick={handleExport}
            >
              {exportBusy ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              {t('common.export', { defaultValue: 'Export' })}
            </button>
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
                <Spark idPrefix="pg" color={k.color} path={k.spark} />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── ROW 2: PILL FILTER TABS ── */}
      <div className="d-flex flex-wrap gap-2 bg-white p-2 rounded-4 border shadow-xs">
        {pillTabs.map((tb) => {
          const active = tab === tb.key;
          const Icon = tb.icon;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => { setTab(tb.key); setPage(1); }}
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

      {/* ── ROW 3: DIRECTORY TABLE (LEFT) + PARENT PROFILE INSPECTOR (RIGHT) ── */}
      <div className="row g-3 align-items-start">
        <div className={selectedRow ? 'col-12 col-xl-8' : 'col-12'}>
          <div className="card-soft rounded-4 p-3 bg-white">
            {/* Search & Multi-Dropdown Filter Toolbar */}
            <div className="d-flex flex-wrap align-items-center gap-2 pb-3 mb-3 border-bottom">
              <div className="input-group input-group-sm flex-grow-1" style={{ minWidth: 210 }}>
                <span className="input-group-text bg-white text-muted"><Search size={14} /></span>
                <input
                  className="form-control"
                  placeholder="Search by name, email or phone..."
                  value={draftQ}
                  onChange={(e) => setDraftQ(e.target.value)}
                />
              </div>

              <select
                className="form-select form-select-sm"
                style={{ width: 135 }}
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              >
                <option value="">All Status</option>
                <option value="verified">Verified</option>
                <option value="pending">Pending Invite</option>
                <option value="not_verified">Not Verified</option>
                <option value="active">Portal Active</option>
                <option value="inactive">Portal Inactive</option>
              </select>

              <select
                className="form-select form-select-sm"
                style={{ width: 155 }}
                value={studentFilter}
                onChange={(e) => { setStudentFilter(e.target.value); setPage(1); }}
              >
                <option value="">All Students</option>
                {studentChoices.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>

              {narrowed ? (
                <button type="button" className="btn btn-sm btn-light border rounded-3 px-2 fw-medium" onClick={resetFilters}>
                  Reset
                </button>
              ) : null}

              <button
                type="button"
                onClick={reloadAll}
                className="btn btn-sm text-white rounded-3 px-3 d-inline-flex align-items-center gap-1 fw-semibold"
                style={{ background: brandColor, borderColor: brandColor }}
              >
                <Filter size={13} /> Filter
              </button>
            </div>

            {directory.error ? <ErrorState error={directory.error} onRetry={reloadAll} /> : null}
            {directory.loading && !directory.data ? <Spinner /> : null}

            {!directory.loading && !rows.length ? (
              <EmptyState
                icon={Users}
                title={t('guardians.none', { defaultValue: 'No parents or guardians match this view' })}
                hint={t('guardians.noneHint', { defaultValue: 'Add a parent or guardian directly or import records from Excel/CSV.' })}
              />
            ) : (
              <div className="table-responsive" ref={menuRef}>
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="table-light text-muted">
                    <tr>
                      <th style={{ width: 38 }}>#</th>
                      <th>Parent / Guardian</th>
                      <th>Student(s)</th>
                      <th>Phone</th>
                      <th>Email</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => {
                      const vm = verificationMeta(row.verification_status);
                      const VIcon = vm.icon;
                      const isSel = selectedRow?.id === row.id;
                      const kids = row.students || [];
                      return (
                        <tr
                          key={row.id}
                          onClick={() => { setSelectedId(row.id); setDetailClosed(false); }}
                          className={isSel ? 'table-active' : ''}
                          style={{ cursor: 'pointer' }}
                        >
                          <td className="text-muted tabular-nums">{(safePage - 1) * pageSize + idx + 1}</td>
                          <td>
                            <div className="d-flex align-items-center gap-2">
                              <GuardianAvatar guardian={row} size={36} />
                              <div className="min-width-0">
                                <div className="fw-semibold text-dark text-truncate" style={{ maxWidth: 165 }}>{row.full_name}</div>
                                <div className="text-muted text-capitalize" style={{ fontSize: 11.5 }}>{row.relationship || 'Parent'}</div>
                              </div>
                            </div>
                          </td>
                          <td>
                            {kids.length ? (
                              <div className="d-flex flex-wrap gap-1">
                                {kids.slice(0, 2).map((k) => (
                                  <span
                                    key={k.student_id}
                                    className="badge rounded-pill px-2 py-1 fw-medium"
                                    style={{ background: '#eff6ff', color: '#1d4ed8', fontSize: 11 }}
                                  >
                                    {k.full_name}
                                  </span>
                                ))}
                                {kids.length > 2 ? (
                                  <span className="badge rounded-pill bg-light text-muted border" style={{ fontSize: 10.5 }}>
                                    +{kids.length - 2}
                                  </span>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-muted" style={{ fontSize: 11.5 }}>Unlinked</span>
                            )}
                          </td>
                          <td className="text-nowrap text-dark">{row.phone || '—'}</td>
                          <td className="text-truncate" style={{ maxWidth: 160 }}>{row.email || '—'}</td>
                          <td>
                            <span
                              className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold"
                              style={{ background: vm.bg, color: vm.color }}
                            >
                              <VIcon size={11} /> {vm.label}
                            </span>
                          </td>
                          <td className="text-end position-relative" onClick={(e) => e.stopPropagation()}>
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                title="Inspect parent profile"
                                onClick={() => { setSelectedId(row.id); setDetailClosed(false); }}
                              >
                                <Eye size={13} />
                              </button>
                              {canEdit ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                  title="Edit parent / guardian"
                                  onClick={() => { setOpenRowMenuId(null); setFormModal({ open: true, row }); }}
                                >
                                  <Pencil size={13} />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                aria-label="More guardian actions"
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
                                  onClick={() => { setOpenRowMenuId(null); setViewModalRow(row); }}
                                >
                                  <Eye size={13} className="me-2" /> Open Full Profile
                                </button>
                                {canEdit ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2"
                                    onClick={() => { setOpenRowMenuId(null); setLinkModalRow(row); }}
                                  >
                                    <Link2 size={13} className="me-2" /> Link Students
                                  </button>
                                ) : null}
                                {canInvite && row.email && row.verification_status !== 'verified' ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2"
                                    disabled={inviteBusyId === row.id}
                                    onClick={() => handleInvitePortal(row)}
                                  >
                                    <Send size={13} className="me-2" /> Invite to Parent Portal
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
                                      <Trash2 size={13} className="me-2" /> Delete Record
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
                Showing {from}–{to} of {total} parents
              </div>

              <div className="d-flex flex-wrap align-items-center gap-2">
                <div className="btn-group btn-group-sm">
                  <button
                    type="button"
                    className="btn btn-light border"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    aria-label="Previous page"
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
                    aria-label="Next page"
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
                    {[8, 10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── RIGHT PANEL: PARENT PROFILE INSPECTOR ── */}
        {selectedRow ? (
          <div className="col-12 col-xl-4">
            <ParentProfileDrawer
              guardian={selectedRow}
              brandColor={brandColor}
              tab={profileTab}
              setTab={setProfileTab}
              canEdit={canEdit}
              canInvite={canInvite}
              inviteBusy={inviteBusyId === selectedRow.id}
              studentChoices={studentChoices}
              onClose={() => { setSelectedId(null); setDetailClosed(true); }}
              onViewFull={() => setViewModalRow(selectedRow)}
              onEdit={() => setFormModal({ open: true, row: selectedRow })}
              onLinkModal={() => setLinkModalRow(selectedRow)}
              onInvite={() => handleInvitePortal(selectedRow)}
              onChanged={reloadAll}
            />
          </div>
        ) : null}
      </div>

      {/* ── MODALS ── */}
      <GuardianFormModal
        open={formModal.open}
        guardian={formModal.row}
        brandColor={brandColor}
        studentChoices={studentChoices}
        onClose={() => setFormModal({ open: false, row: null })}
        onSaved={() => { setFormModal({ open: false, row: null }); reloadAll(); }}
      />

      <GuardianImportModal
        open={importOpen}
        brandColor={brandColor}
        onClose={() => setImportOpen(false)}
        onImported={() => reloadAll()}
      />

      <LinkStudentModal
        guardian={linkModalRow}
        brandColor={brandColor}
        studentChoices={studentChoices}
        onClose={() => setLinkModalRow(null)}
        onChanged={reloadAll}
      />

      <Modal
        open={Boolean(viewModalRow)}
        size="lg"
        icon={Users}
        title={viewModalRow?.full_name || 'Parent Profile'}
        subtitle={`${viewModalRow?.relationship || 'Parent'}${viewModalRow?.occupation ? ` · ${viewModalRow.occupation}` : ''}`}
        onClose={() => setViewModalRow(null)}
        footer={<button type="button" className="btn btn-outline-secondary" onClick={() => setViewModalRow(null)}>Close</button>}
      >
        {viewModalRow ? (
          <div className="d-grid gap-3 small">
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 p-3 rounded-4 border bg-light">
              <div className="d-flex align-items-center gap-3">
                <GuardianAvatar guardian={viewModalRow} size={52} />
                <div>
                  <div className="fw-bold fs-6 text-dark">{viewModalRow.full_name}</div>
                  <div className="text-muted text-capitalize">{viewModalRow.relationship || 'Parent'}</div>
                </div>
              </div>
              {(() => {
                const vm = verificationMeta(viewModalRow.verification_status);
                const VIcon = vm.icon;
                return (
                  <span className="badge rounded-pill px-3 py-2 d-inline-flex align-items-center gap-1 fw-semibold" style={{ background: vm.bg, color: vm.color }}>
                    <VIcon size={13} /> {vm.label}
                  </span>
                );
              })()}
            </div>

            <div className="row g-2">
              <div className="col-sm-6"><div className="text-muted">Phone</div><div className="fw-semibold">{viewModalRow.phone || '—'}</div></div>
              <div className="col-sm-6"><div className="text-muted">Email</div><div className="fw-semibold">{viewModalRow.email || '—'}</div></div>
              <div className="col-sm-6"><div className="text-muted">Address</div><div className="fw-semibold">{viewModalRow.address || '—'}</div></div>
              <div className="col-sm-6"><div className="text-muted">Occupation</div><div className="fw-semibold">{viewModalRow.occupation || '—'}</div></div>
              <div className="col-sm-6"><div className="text-muted">Joined</div><div className="fw-semibold">{dateOnly(viewModalRow.created_at)}</div></div>
              <div className="col-sm-6"><div className="text-muted">Portal Login</div><div className="fw-semibold">{viewModalRow.portal_active ? 'Active' : viewModalRow.verification_status === 'pending' ? 'Invitation Pending' : 'Not Provisioned'}</div></div>
            </div>

            <div>
              <div className="fw-bold mb-2">Associated Students ({viewModalRow.students?.length || 0})</div>
              {viewModalRow.students?.length ? (
                <div className="d-grid gap-2">
                  {viewModalRow.students.map((s) => (
                    <div key={s.student_id} className="d-flex justify-content-between align-items-center p-2 rounded-3 border bg-white">
                      <div>
                        <div className="fw-semibold text-dark">{s.full_name}</div>
                        <div className="text-muted" style={{ fontSize: 11.5 }}>
                          {s.class_name || 'Unassigned'}{s.section_name ? ` · ${s.section_name}` : ''}{s.admission_number ? ` · ${s.admission_number}` : ''}
                        </div>
                      </div>
                      <span className="badge bg-light text-dark border text-capitalize">{s.relationship}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-muted">No students linked to this guardian yet.</div>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        message={deleteTarget
          ? t('guardians.deleteConfirm', { defaultValue: 'Delete parent / guardian record for {{name}}?', name: deleteTarget.full_name })
          : t('common.deleteConfirm')}
        busy={deleteBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

// ── Right-hand Parent Profile Inspector Card ──────────────────────────────────
function ParentProfileDrawer({
  guardian, brandColor, tab, setTab, canEdit, canInvite, inviteBusy,
  onClose, onViewFull, onEdit, onLinkModal, onInvite, onChanged,
}) {
  const vm = verificationMeta(guardian.verification_status);
  const VIcon = vm.icon;
  const kids = guardian.students || [];
  const [unlinkBusyId, setUnlinkBusyId] = useState(null);

  const unlinkStudent = async (linkId) => {
    setUnlinkBusyId(linkId);
    try {
      await apiDelete(`/student-guardians/${linkId}`);
      toast.success('Student unlinked from guardian.');
      onChanged();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setUnlinkBusyId(null);
    }
  };

  return (
    <div className="card-soft rounded-4 p-3 p-lg-4 bg-white">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h2 className="h6 fw-bold mb-0 text-dark">Parent Profile</h2>
        <button
          type="button"
          className="btn btn-sm btn-light border rounded-circle p-1"
          onClick={onClose}
          aria-label="Close parent profile"
        >
          <X size={14} />
        </button>
      </div>

      {/* Header Identity Block */}
      <div className="d-flex align-items-center gap-3 pb-3 border-bottom">
        <GuardianAvatar guardian={guardian} size={58} />
        <div className="min-width-0 flex-grow-1">
          <div className="mb-1">
            <span
              className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold"
              style={{ background: vm.bg, color: vm.color, fontSize: 11 }}
            >
              <VIcon size={11} /> {vm.label}
            </span>
          </div>
          <div className="fw-bold text-dark text-truncate">{guardian.full_name}</div>
          <div className="small text-muted text-capitalize">
            {guardian.relationship || 'Parent'}{guardian.occupation ? ` · ${guardian.occupation}` : ''}
          </div>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="d-flex gap-3 border-bottom mt-2 mb-3">
        {[
          { key: 'overview', label: 'Overview' },
          { key: 'students', label: `Students (${kids.length})` },
          { key: 'activity', label: 'Activity' },
        ].map((tb) => {
          const on = tab === tb.key;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => setTab(tb.key)}
              className="btn btn-sm px-1 pb-2 border-0 rounded-0 fw-semibold"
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

      {tab === 'overview' ? (
        <div className="d-grid gap-3 small">
          <div className="d-grid gap-2">
            <div className="d-flex align-items-center gap-2 text-dark">
              <Phone size={14} className="text-muted flex-shrink-0" />
              <span>{guardian.phone || '—'}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <Mail size={14} className="text-muted flex-shrink-0" />
              <span className="text-truncate">{guardian.email || '—'}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <MapPin size={14} className="text-muted flex-shrink-0" />
              <span>{guardian.address || '—'}</span>
            </div>
            {guardian.occupation ? (
              <div className="d-flex align-items-center gap-2 text-dark">
                <Briefcase size={14} className="text-muted flex-shrink-0" />
                <span>{guardian.occupation}</span>
              </div>
            ) : null}
            <div className="d-flex align-items-center gap-2 text-dark">
              <CalendarDays size={14} className="text-muted flex-shrink-0" />
              <span>Joined: {dateOnly(guardian.created_at)}</span>
            </div>
          </div>

          {/* Associated Students Box */}
          <div className="border-top pt-3">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <span className="fw-bold text-dark">Associated Students ({kids.length})</span>
              {canEdit ? (
                <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none fw-semibold" style={{ color: brandColor }} onClick={onLinkModal}>
                  + Link Student
                </button>
              ) : null}
            </div>

            {kids.length ? (
              <div className="d-grid gap-2">
                {kids.map((k) => (
                  <div
                    key={k.student_id}
                    className="d-flex align-items-center justify-content-between gap-2 p-2 rounded-3 border bg-light"
                  >
                    <div className="d-flex align-items-center gap-2 min-width-0">
                      <span className="avatar flex-shrink-0" style={{ width: 32, height: 32, fontSize: 11 }}>
                        {initialsOf(k.full_name)}
                      </span>
                      <div className="min-width-0">
                        <div className="fw-semibold text-dark text-truncate">{k.full_name}</div>
                        <div className="text-muted text-truncate" style={{ fontSize: 11 }}>
                          {k.class_name || 'Unassigned'}{k.section_name ? ` · ${k.section_name}` : ''}
                        </div>
                      </div>
                    </div>
                    <ChevronRight size={14} className="text-muted flex-shrink-0" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-muted">No students linked yet.</div>
            )}
          </div>

          {/* Portal Access Alert matching Mockup */}
          <div
            className="rounded-3 p-3 d-flex align-items-start gap-2"
            style={{
              background: guardian.portal_active ? '#eff6ff' : '#fffbeb',
              border: `1px solid ${guardian.portal_active ? '#bfdbfe' : '#fde68a'}`,
              color: guardian.portal_active ? '#1d4ed8' : '#b45309',
            }}
          >
            <Info size={15} className="flex-shrink-0 mt-1" />
            <div className="flex-grow-1" style={{ fontSize: 12 }}>
              {guardian.portal_active
                ? 'This parent has active access to the Parent Portal.'
                : guardian.verification_status === 'pending'
                  ? 'Portal invitation is pending email acceptance.'
                  : 'No active Parent Portal login linked yet.'}
              {canInvite && guardian.email && guardian.verification_status !== 'verified' ? (
                <div className="mt-2">
                  <button
                    type="button"
                    className="btn btn-sm bg-white border rounded-3 px-2 py-1 fw-semibold d-inline-flex align-items-center gap-1"
                    disabled={inviteBusy}
                    onClick={onInvite}
                  >
                    {inviteBusy ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                    {guardian.verification_status === 'pending' ? 'Resend / Link Account' : 'Invite to Portal'}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'students' ? (
        <div className="d-grid gap-2 small">
          <div className="d-flex justify-content-between align-items-center">
            <span className="text-muted">Students linked to this parent record</span>
            {canEdit ? (
              <button type="button" className="btn btn-sm text-white rounded-3 px-2 py-1" style={{ background: brandColor }} onClick={onLinkModal}>
                <Plus size={12} /> Link
              </button>
            ) : null}
          </div>
          {kids.length ? (
            kids.map((k) => (
              <div key={k.student_id} className="d-flex justify-content-between align-items-center gap-2 p-2 rounded-3 border bg-light">
                <div className="min-width-0">
                  <div className="fw-semibold text-dark text-truncate">{k.full_name}</div>
                  <div className="text-muted" style={{ fontSize: 11 }}>
                    {k.class_name || 'Unassigned'}{k.admission_number ? ` · ${k.admission_number}` : ''} · {k.relationship}
                  </div>
                </div>
                {canEdit ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-danger py-0 px-2"
                    disabled={unlinkBusyId === k.link_id}
                    onClick={() => unlinkStudent(k.link_id)}
                  >
                    {unlinkBusyId === k.link_id ? '…' : 'Unlink'}
                  </button>
                ) : null}
              </div>
            ))
          ) : (
            <div className="text-muted text-center py-3">No linked students yet.</div>
          )}
        </div>
      ) : null}

      {tab === 'activity' ? (
        <div className="d-grid gap-2 small">
          <div className="d-flex justify-content-between">
            <span className="text-muted">Portal Login Status</span>
            <span className="fw-semibold">{guardian.portal_active ? 'Active' : guardian.verification_status === 'pending' ? 'Pending Invite' : 'Not Linked'}</span>
          </div>
          <div className="d-flex justify-content-between">
            <span className="text-muted">Email Verified</span>
            <span className="fw-semibold">{guardian.portal_user?.email_verified ? 'Yes' : 'No'}</span>
          </div>
          {guardian.pending_invite?.last_sent_at ? (
            <div className="d-flex justify-content-between">
              <span className="text-muted">Invite Sent</span>
              <span className="fw-medium">{dateOnly(guardian.pending_invite.last_sent_at)}</span>
            </div>
          ) : null}
          <div className="d-flex justify-content-between">
            <span className="text-muted">Record Created</span>
            <span className="fw-medium">{dateOnly(guardian.created_at)}</span>
          </div>
          <div className="d-flex justify-content-between">
            <span className="text-muted">Last Updated</span>
            <span className="fw-medium">{dateOnly(guardian.updated_at)}</span>
          </div>
        </div>
      ) : null}

      {/* Dual Bottom Action Buttons */}
      <div className="d-flex gap-2 mt-3 pt-3 border-top">
        <button
          type="button"
          className="btn btn-sm text-white rounded-3 flex-grow-1 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
          style={{ background: brandColor, borderColor: brandColor }}
          onClick={onViewFull}
        >
          <Eye size={14} /> View Profile
        </button>
        {canEdit ? (
          <button
            type="button"
            className="btn btn-sm btn-light border rounded-3 flex-grow-1 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
            onClick={onEdit}
          >
            <Pencil size={14} /> Edit
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ── Create / Edit Guardian Modal ──────────────────────────────────────────────
function GuardianFormModal({ open, guardian, brandColor, studentChoices, onClose, onSaved }) {
  const isEdit = Boolean(guardian?.id);
  const [values, setValues] = useState({
    full_name: '', relationship: 'Father', phone: '', email: '', occupation: '', address: '', student_id: '', is_primary: true,
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (guardian) {
      setValues({
        full_name: guardian.full_name || '',
        relationship: guardian.relationship || 'Parent',
        phone: guardian.phone || '',
        email: guardian.email || '',
        occupation: guardian.occupation || '',
        address: guardian.address || '',
        student_id: '',
        is_primary: true,
      });
    } else {
      setValues({
        full_name: '', relationship: 'Father', phone: '', email: '', occupation: '', address: '', student_id: '', is_primary: true,
      });
    }
  }, [open, guardian]);

  const submit = async (e) => {
    e.preventDefault();
    if (!values.full_name.trim()) {
      toast.error('Full name is required');
      return;
    }
    const payload = {
      full_name: values.full_name.trim(),
      relationship: values.relationship || 'parent',
    };
    if (values.phone.trim()) payload.phone = values.phone.trim();
    if (values.email.trim()) payload.email = values.email.trim();
    if (values.occupation.trim()) payload.occupation = values.occupation.trim();
    if (values.address.trim()) payload.address = values.address.trim();

    setBusy(true);
    try {
      let saved;
      if (isEdit) {
        const res = await apiPut(`/guardians/${guardian.id}`, payload);
        saved = res.data;
        toast.success('Parent / guardian updated.');
      } else {
        const res = await apiPost('/guardians', payload);
        saved = res.data;
        if (saved?.id && values.student_id) {
          await apiPost('/student-guardians', {
            student_id: values.student_id,
            guardian_id: saved.id,
            relationship: payload.relationship,
            is_primary: values.is_primary,
          });
        }
        toast.success('Parent / guardian added.');
      }
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      size="md"
      icon={UserCheck}
      title={isEdit ? 'Edit Parent / Guardian' : 'Add Parent / Guardian'}
      subtitle={isEdit ? guardian.full_name : 'Create a parent/guardian contact and optionally link a student.'}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            form="guardian-form"
            className="btn text-white fw-semibold d-inline-flex align-items-center gap-1"
            style={{ background: brandColor, borderColor: brandColor }}
            disabled={busy}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : null}
            {isEdit ? 'Save Changes' : 'Save Parent / Guardian'}
          </button>
        </>
      )}
    >
      <form id="guardian-form" className="row g-3 small" onSubmit={submit}>
        <div className="col-sm-8">
          <label className="form-label fw-semibold">Full Name *</label>
          <input
            className="form-control"
            required
            value={values.full_name}
            onChange={(e) => setValues((p) => ({ ...p, full_name: e.target.value }))}
            placeholder="e.g. Mohamed Ali Hassan"
          />
        </div>
        <div className="col-sm-4">
          <label className="form-label fw-semibold">Relationship</label>
          <select
            className="form-select"
            value={values.relationship}
            onChange={(e) => setValues((p) => ({ ...p, relationship: e.target.value }))}
          >
            {RELATIONSHIPS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Phone</label>
          <input
            className="form-control"
            value={values.phone}
            onChange={(e) => setValues((p) => ({ ...p, phone: e.target.value }))}
            placeholder="+252 61 ..."
          />
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Email</label>
          <input
            type="email"
            className="form-control"
            value={values.email}
            onChange={(e) => setValues((p) => ({ ...p, email: e.target.value }))}
            placeholder="parent@example.com"
          />
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Occupation</label>
          <input
            className="form-control"
            value={values.occupation}
            onChange={(e) => setValues((p) => ({ ...p, occupation: e.target.value }))}
            placeholder="e.g. Business Owner"
          />
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Address</label>
          <input
            className="form-control"
            value={values.address}
            onChange={(e) => setValues((p) => ({ ...p, address: e.target.value }))}
            placeholder="District / City"
          />
        </div>

        {!isEdit ? (
          <div className="col-12 border-top pt-3">
            <label className="form-label fw-semibold">Link Student (Optional)</label>
            <select
              className="form-select"
              value={values.student_id}
              onChange={(e) => setValues((p) => ({ ...p, student_id: e.target.value }))}
            >
              <option value="">None (link later)</option>
              {studentChoices.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
            {values.student_id ? (
              <label className="form-check mt-2">
                <input
                  type="checkbox"
                  className="form-check-input"
                  checked={values.is_primary}
                  onChange={(e) => setValues((p) => ({ ...p, is_primary: e.target.checked }))}
                />
                <span className="form-check-label">Set as primary guardian for this student</span>
              </label>
            ) : null}
          </div>
        ) : null}
      </form>
    </Modal>
  );
}

// ── Link Existing Student to Guardian Modal ──────────────────────────────────
function LinkStudentModal({ guardian, brandColor, studentChoices, onClose, onChanged }) {
  const [studentId, setStudentId] = useState('');
  const [relationship, setRelationship] = useState('parent');
  const [isPrimary, setIsPrimary] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!guardian) return;
    setStudentId('');
    setRelationship(guardian.relationship || 'parent');
    setIsPrimary(true);
  }, [guardian]);

  const linkedIds = new Set((guardian?.students || []).map((s) => s.student_id));
  const available = studentChoices.filter((s) => !linkedIds.has(s.id));

  const submit = async (e) => {
    e.preventDefault();
    if (!guardian?.id || !studentId) return;
    setBusy(true);
    try {
      await apiPost('/student-guardians', {
        student_id: studentId,
        guardian_id: guardian.id,
        relationship,
        is_primary: isPrimary,
      });
      toast.success('Student linked to parent / guardian.');
      onChanged();
      onClose();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(guardian)}
      size="sm"
      icon={Link2}
      title="Link Student to Guardian"
      subtitle={guardian?.full_name || ''}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            form="link-student-form"
            className="btn text-white fw-semibold"
            style={{ background: brandColor, borderColor: brandColor }}
            disabled={busy || !studentId}
          >
            {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null}
            Link Student
          </button>
        </>
      )}
    >
      <form id="link-student-form" className="d-grid gap-3 small" onSubmit={submit}>
        <div>
          <label className="form-label fw-semibold">Student *</label>
          <select className="form-select" required value={studentId} onChange={(e) => setStudentId(e.target.value)}>
            <option value="">Select student...</option>
            {available.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="form-label fw-semibold">Relationship</label>
          <select className="form-select" value={relationship} onChange={(e) => setRelationship(e.target.value)}>
            {RELATIONSHIPS.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <label className="form-check">
          <input type="checkbox" className="form-check-input" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} />
          <span className="form-check-label">Mark as primary contact for this student</span>
        </label>
      </form>
    </Modal>
  );
}

// ── Bulk Import Modal for Parents & Guardians ─────────────────────────────────
function GuardianImportModal({ open, brandColor, onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setResult(null);
  }, [open]);

  const handleUpload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const { data } = await apiUpload('/school/guardians/import', file);
      setResult(data);
      toast.success(`Imported ${data.imported} parent / guardian records.`);
      onImported();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      size="md"
      icon={Upload}
      title="Import Parents & Guardians"
      subtitle="Upload an .xlsx or .csv file using the official guardian import template."
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Close</button>
          <button
            type="button"
            className="btn text-white fw-semibold d-inline-flex align-items-center gap-1"
            style={{ background: brandColor, borderColor: brandColor }}
            disabled={!file || busy}
            onClick={handleUpload}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
            Import File
          </button>
        </>
      )}
    >
      <div className="d-grid gap-3 small">
        <div className="d-flex justify-content-between align-items-center p-2 rounded-3 bg-light border">
          <span className="text-muted">Need the expected columns?</span>
          <button
            type="button"
            className="btn btn-sm btn-light border fw-semibold d-inline-flex align-items-center gap-1"
            onClick={() => downloadFile('/school/guardians/import-template', 'guardian-import-template.xlsx')
              .catch((e) => toast.error(e.message))}
          >
            <Download size={13} /> Download Excel Template
          </button>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept=".xlsx,.csv"
          className="form-control"
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />

        {result ? (
          <div className="alert alert-info mb-0">
            <div className="fw-semibold">Imported {result.imported} records ({result.linked} auto-linked to students).</div>
            {result.errors?.length ? (
              <ul className="mb-0 mt-1 ps-3">
                {result.errors.slice(0, 6).map((err, i) => (
                  <li key={i}>Row {err.row}: {err.reason}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
