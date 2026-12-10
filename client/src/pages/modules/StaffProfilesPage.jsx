// Staff Profiles directory: KPI category sparklines, multi-filter directory, branded Staff Profile
// inspector (Overview, Qualifications, Activity), department manager, role/status & import/export tools.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  ArrowLeftRight, Award, BookOpen, Briefcase, Building2, CalendarDays, CheckCircle2,
  ChevronLeft, ChevronRight, Clock, Download, Eye, Filter, FolderPlus, KeyRound,
  Loader2, Mail, MoreHorizontal, PauseCircle, Pencil, Phone, Plus, Search, Settings,
  Shield, Shuffle, Trash2, Upload, UserCheck, UserPlus, Users, X, XCircle,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiDelete, apiGet, apiPatch, apiPost, apiPut, apiUpload, downloadFile } from '../../api/client.js';
import { invalidateOptionCache } from '../../components/EntityPage.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner, dateOnly } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';

function initialsOf(name) {
  return String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

function humanizeRole(role) {
  return String(role || 'staff').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function staffStatusMeta(status) {
  switch (status) {
    case 'on_leave':
      return { label: 'On Leave', dot: '#d97706', bg: '#fef3c7', color: '#b45309', icon: PauseCircle };
    case 'inactive':
      return { label: 'Inactive', dot: '#dc2626', bg: '#fee2e2', color: '#b91c1c', icon: XCircle };
    case 'pending':
      return { label: 'Pending', dot: '#4f46e5', bg: '#eef2ff', color: '#4338ca', icon: Clock };
    default:
      return { label: 'Active', dot: '#16a34a', bg: '#dcfce7', color: '#15803d', icon: CheckCircle2 };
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

function StaffAvatar({ staff, size = 36, ring = false }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [staff?.avatar_url]);
  if (staff?.avatar_url && !broken) {
    return (
      <img
        src={staff.avatar_url}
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
      {initialsOf(staff?.full_name)}
    </span>
  );
}

export default function StaffProfilesPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { activeColors, school } = useTenant();

  const canView = can('staff.view');
  const canCreateStaff = can('staff.create');
  const canEditStaff = can('staff.edit') || can('staff.create');
  const canCreateUser = can('users.create');
  const canEditUser = can('users.edit');
  const canToggleUser = can('users.edit') || can('users.delete');
  const canExport = can('staff.export') || can('reports.export') || canView;

  const brandColor = activeColors?.primaryColor || '#5b3df5';
  const accentColor = activeColors?.accentColor || activeColors?.secondaryColor || '#4338ca';
  const schoolName = school?.school_name || 'School';

  const [draftQ, setDraftQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all'); // 'all' | 'teaching' | 'admin' | 'others'
  const [deptFilter, setDeptFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [selectedUserId, setSelectedUserId] = useState(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [profileTab, setProfileTab] = useState('overview'); // 'overview' | 'qualifications' | 'activity'
  const [detailsCache, setDetailsCache] = useState({});
  const [detailsLoadingId, setDetailsLoadingId] = useState(null);
  const [openRowMenuId, setOpenRowMenuId] = useState(null);
  const menuRef = useRef(null);

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [editStaff, setEditStaff] = useState(null);
  const [roleTarget, setRoleTarget] = useState(null);
  const [statusTarget, setStatusTarget] = useState(null);
  const [statusBusy, setStatusBusy] = useState(false);
  const [resetTarget, setResetTarget] = useState(null);
  const [viewTarget, setViewTarget] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [deptModalOpen, setDeptModalOpen] = useState(false);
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
    category: categoryFilter !== 'all' ? categoryFilter : undefined,
    department_id: deptFilter || undefined,
    role: roleFilter || undefined,
    status: statusFilter || undefined,
    q: appliedQ || undefined,
  }), [page, pageSize, categoryFilter, deptFilter, roleFilter, statusFilter, appliedQ]);

  const directory = useApi('/school/staff/directory', queryParams, canView);
  const rows = useMemo(() => directory.data || [], [directory.data]);
  const total = directory.total ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pages);
  const from = total ? (safePage - 1) * pageSize + 1 : 0;
  const to = total ? Math.min(safePage * pageSize, total) : 0;

  const departments = directory.meta?.departments || [];
  const roles = directory.meta?.roles || [];
  const stats = directory.meta?.stats || {
    totalStaff: total || 0,
    teachingStaff: rows.filter((r) => r.category === 'teaching').length,
    adminStaff: rows.filter((r) => r.category === 'admin').length,
    otherStaff: rows.filter((r) => r.category === 'others').length,
    activeCount: rows.filter((r) => r.display_status === 'active').length,
    onLeaveCount: rows.filter((r) => r.display_status === 'on_leave').length,
    inactiveCount: rows.filter((r) => r.display_status === 'inactive').length,
  };

  const selectedStaff = useMemo(() => {
    if (detailClosed) return null;
    return rows.find((r) => r.user_id === selectedUserId) || rows[0] || null;
  }, [detailClosed, rows, selectedUserId]);

  useEffect(() => {
    const uid = selectedStaff?.user_id || viewTarget?.user_id;
    if (!uid || !canView) return;
    if (detailsCache[uid]) return;
    let active = true;
    setDetailsLoadingId(uid);
    apiGet(`/school/staff/${uid}/details`)
      .then(({ data }) => {
        if (!active || !data) return;
        setDetailsCache((prev) => ({ ...prev, [uid]: data }));
      })
      .catch(() => {})
      .finally(() => { if (active) setDetailsLoadingId(null); });
    return () => { active = false; };
  }, [selectedStaff?.user_id, viewTarget?.user_id, canView, detailsCache]);

  const reloadAll = useCallback(() => {
    invalidateOptionCache();
    setDetailsCache({});
    directory.reload();
  }, [directory]);

  const narrowed = Boolean(appliedQ || deptFilter || roleFilter || statusFilter || categoryFilter !== 'all');

  const resetFilters = () => {
    setDraftQ('');
    setAppliedQ('');
    setCategoryFilter('all');
    setDeptFilter('');
    setRoleFilter('');
    setStatusFilter('');
    setPage(1);
  };

  const handleExport = async () => {
    setExportBusy(true);
    try {
      await downloadFile('/school/staff/export', 'staff-profiles.csv');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setExportBusy(false);
    }
  };

  const confirmToggleStatus = async () => {
    if (!statusTarget) return;
    const nextStatus = statusTarget.account_status === 'active' ? 'inactive' : 'active';
    setStatusBusy(true);
    try {
      await apiPatch(`/school/users/${statusTarget.user_id}/status`, { status: nextStatus });
      toast.success(nextStatus === 'active' ? 'Staff member activated.' : 'Staff member deactivated.');
      setStatusTarget(null);
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setStatusBusy(false);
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
        <PageHeader title={t('modules.staff-profiles', { defaultValue: 'Staff Profiles' })} />
        <div className="card-soft">
          <EmptyState title={t('staff.noPerm', { defaultValue: 'Viewing staff profiles requires the staff.view permission.' })} />
        </div>
      </>
    );
  }

  const kpis = [
    {
      key: 'all',
      label: t('staff.totalStaff', { defaultValue: 'Total Staff' }),
      value: stats.totalStaff ?? 0,
      sub: `${stats.activeCount ?? 0} active`,
      icon: Users,
      tint: '#f0f7ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C25,22 50,15 75,18 C100,21 120,10 140,6',
    },
    {
      key: 'teaching',
      label: t('staff.teachingStaff', { defaultValue: 'Teaching Staff' }),
      value: stats.teachingStaff ?? 0,
      sub: 'Faculty',
      icon: Briefcase,
      tint: '#f0fdf4',
      iconBg: '#dcfce7',
      color: '#16a34a',
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,8',
    },
    {
      key: 'admin',
      label: t('staff.adminStaff', { defaultValue: 'Administrative Staff' }),
      value: stats.adminStaff ?? 0,
      sub: `${departments.length} depts`,
      icon: Settings,
      tint: '#fffaf0',
      iconBg: '#fef3c7',
      color: '#d97706',
      spark: 'M0,25 C30,24 55,16 82,19 C108,22 122,12 140,9',
    },
    {
      key: 'others',
      label: t('staff.otherStaff', { defaultValue: 'Others' }),
      value: stats.otherStaff ?? 0,
      sub: `${stats.onLeaveCount ?? 0} on leave`,
      icon: UserPlus,
      tint: '#f5f3ff',
      iconBg: '#ede9fe',
      color: '#7c3aed',
      spark: 'M0,26 C28,24 55,19 80,22 C106,25 122,14 140,16',
    },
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
                {t('staff.title', { defaultValue: 'Staff Profiles' })}
              </h1>
              <span className="badge rounded-pill bg-light text-dark border fw-medium" style={{ fontSize: 11 }}>
                {schoolName}
              </span>
            </div>
            <div className="small text-muted">
              {t('staff.subtitle', { defaultValue: 'Manage your school staff information' })}
            </div>
          </div>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          {(canCreateUser || canEditStaff) ? (
            <button
              type="button"
              className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
              style={{ background: brandColor, borderColor: brandColor }}
              onClick={() => (canCreateUser ? setAddOpen(true) : (selectedStaff ? setEditStaff(selectedStaff) : setDeptModalOpen(true)))}
            >
              <UserPlus size={15} /> {t('staff.addMember', { defaultValue: 'Add Staff Member' })}
            </button>
          ) : null}

          {canCreateStaff ? (
            <button
              type="button"
              className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
              onClick={() => setImportOpen(true)}
            >
              <Upload size={14} /> {t('sections.importShort', { defaultValue: 'Import' })}
            </button>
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

      {/* ── ROW 1: 4 PASTEL SPARKLINE KPI CARDS (clickable category filter) ── */}
      <div className="row g-3">
        {kpis.map((k) => {
          const Icon = k.icon;
          const active = categoryFilter === k.key;
          return (
            <div key={k.key} className="col-6 col-xl-3">
              <button
                type="button"
                onClick={() => { setCategoryFilter((c) => (c === k.key ? 'all' : k.key)); setPage(1); }}
                className="adm-kpi-card rounded-4 border p-3 h-100 w-100 text-start position-relative overflow-hidden"
                style={{
                  background: k.tint,
                  boxShadow: active && k.key !== 'all' ? `0 0 0 2px ${k.color}` : undefined,
                }}
              >
                <div className="d-flex align-items-start justify-content-between gap-2 position-relative" style={{ zIndex: 2 }}>
                  <div className="d-flex align-items-center gap-2 gap-sm-3">
                    <span
                      className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 42, height: 42, background: k.iconBg, color: k.color }}
                    >
                      <Icon size={20} />
                    </span>
                    <div>
                      <div className="small text-muted">{k.label}</div>
                      <div className="fw-bold fs-4 lh-sm text-dark tabular-nums">{k.value}</div>
                    </div>
                  </div>
                  <span className="badge bg-white text-muted border fw-medium d-none d-sm-inline-block" style={{ fontSize: 10.5 }}>
                    {k.sub}
                  </span>
                </div>
                <Spark idPrefix="stf" color={k.color} path={k.spark} />
              </button>
            </div>
          );
        })}
      </div>

      {/* ── ROW 2: DIRECTORY TABLE (LEFT) + STAFF PROFILE INSPECTOR (RIGHT) ── */}
      <div className="row g-3 align-items-start">
        <div className={selectedStaff ? 'col-12 col-xl-8' : 'col-12'}>
          <div className="card-soft rounded-4 p-3 bg-white">
            {/* Search & Filter Toolbar */}
            <div className="d-flex flex-wrap align-items-center gap-2 pb-3 mb-3 border-bottom">
              <div className="input-group input-group-sm flex-grow-1" style={{ minWidth: 205 }}>
                <span className="input-group-text bg-white text-muted"><Search size={14} /></span>
                <input
                  className="form-control"
                  placeholder="Search by name, email or staff ID..."
                  value={draftQ}
                  onChange={(e) => setDraftQ(e.target.value)}
                />
              </div>

              <select
                className="form-select form-select-sm"
                style={{ width: 150 }}
                value={deptFilter}
                onChange={(e) => { setDeptFilter(e.target.value); setPage(1); }}
              >
                <option value="">All Departments</option>
                {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                <option value="unassigned">Unassigned</option>
              </select>

              <select
                className="form-select form-select-sm"
                style={{ width: 130 }}
                value={roleFilter}
                onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }}
              >
                <option value="">All Roles</option>
                {roles.map((r) => <option key={r.name} value={r.name}>{humanizeRole(r.name)}</option>)}
              </select>

              <select
                className="form-select form-select-sm"
                style={{ width: 120 }}
                value={statusFilter}
                onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
              >
                <option value="">All Status</option>
                <option value="active">Active</option>
                <option value="on_leave">On Leave</option>
                <option value="inactive">Inactive</option>
                <option value="pending">Pending</option>
              </select>

              {canCreateStaff ? (
                <button
                  type="button"
                  className="btn btn-sm btn-light border rounded-3 px-2 d-inline-flex align-items-center gap-1"
                  title="Manage departments"
                  onClick={() => setDeptModalOpen(true)}
                >
                  <FolderPlus size={14} />
                </button>
              ) : null}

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
                title={t('staff.none', { defaultValue: 'No staff profiles match this view' })}
                hint={t('staff.noneHint', { defaultValue: 'Add a staff member or adjust your department, role, or status filters.' })}
              />
            ) : (
              <div className="table-responsive" ref={menuRef}>
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="table-light text-muted">
                    <tr>
                      <th style={{ width: 34 }}>#</th>
                      <th>Photo</th>
                      <th>Name</th>
                      <th>Department</th>
                      <th>Role</th>
                      <th>Phone</th>
                      <th>Email</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => {
                      const st = staffStatusMeta(row.display_status);
                      const isSel = selectedStaff?.user_id === row.user_id;
                      return (
                        <tr
                          key={row.user_id}
                          onClick={() => { setSelectedUserId(row.user_id); setDetailClosed(false); }}
                          className={isSel ? 'table-active' : ''}
                          style={{ cursor: 'pointer' }}
                        >
                          <td className="text-muted tabular-nums">{(safePage - 1) * pageSize + idx + 1}</td>
                          <td>
                            <StaffAvatar staff={row} size={36} />
                          </td>
                          <td>
                            <div className="fw-semibold text-dark text-truncate" style={{ maxWidth: 155 }}>{row.full_name}</div>
                            {row.employee_number ? (
                              <div className="text-muted" style={{ fontSize: 11 }}>{row.employee_number}</div>
                            ) : null}
                          </td>
                          <td className="text-dark">{row.department_name || '—'}</td>
                          <td>
                            <span className="text-dark fw-medium">{row.job_title || humanizeRole(row.primary_role)}</span>
                          </td>
                          <td className="text-nowrap text-dark">{row.phone || '—'}</td>
                          <td className="text-truncate" style={{ maxWidth: 155 }}>{row.email || '—'}</td>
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
                                title="Inspect profile"
                                onClick={() => { setSelectedUserId(row.user_id); setDetailClosed(false); }}
                              >
                                <Eye size={13} />
                              </button>
                              {canEditStaff ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                  title="Edit staff profile"
                                  onClick={() => { setOpenRowMenuId(null); setEditStaff(row); }}
                                >
                                  <Pencil size={13} />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                aria-label="More staff actions"
                                onClick={() => setOpenRowMenuId((c) => (c === row.user_id ? null : row.user_id))}
                              >
                                <MoreHorizontal size={13} />
                              </button>
                            </div>

                            {openRowMenuId === row.user_id ? (
                              <div className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1" style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 195 }}>
                                <button
                                  type="button"
                                  className="dropdown-item rounded-2 small py-2"
                                  onClick={() => { setOpenRowMenuId(null); setViewTarget(row); }}
                                >
                                  <Eye size={13} className="me-2" /> View Full Profile
                                </button>
                                {canEditStaff ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2"
                                    onClick={() => { setOpenRowMenuId(null); setEditStaff(row); }}
                                  >
                                    <Pencil size={13} className="me-2" /> Edit Staff Profile
                                  </button>
                                ) : null}
                                {canEditUser ? (
                                  <>
                                    <button
                                      type="button"
                                      className="dropdown-item rounded-2 small py-2"
                                      onClick={() => { setOpenRowMenuId(null); setRoleTarget(row); }}
                                    >
                                      <ArrowLeftRight size={13} className="me-2" /> Change Role
                                    </button>
                                    <button
                                      type="button"
                                      className="dropdown-item rounded-2 small py-2"
                                      onClick={() => { setOpenRowMenuId(null); setResetTarget(row); }}
                                    >
                                      <KeyRound size={13} className="me-2" /> Reset Password
                                    </button>
                                  </>
                                ) : null}
                                {canToggleUser ? (
                                  <>
                                    <hr className="dropdown-divider my-1" />
                                    <button
                                      type="button"
                                      className={`dropdown-item rounded-2 small py-2 ${row.account_status === 'active' ? 'text-danger' : 'text-success'}`}
                                      onClick={() => { setOpenRowMenuId(null); setStatusTarget(row); }}
                                    >
                                      {row.account_status === 'active' ? <XCircle size={13} className="me-2" /> : <UserCheck size={13} className="me-2" />}
                                      {row.account_status === 'active' ? 'Deactivate Account' : 'Activate Account'}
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
                Showing {from}–{to} of {total} staff members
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

        {/* ── RIGHT PANEL: BRANDED STAFF PROFILE INSPECTOR ── */}
        {selectedStaff ? (
          <div className="col-12 col-xl-4">
            <StaffProfileDrawer
              staff={selectedStaff}
              details={detailsCache[selectedStaff.user_id] || null}
              detailsLoading={detailsLoadingId === selectedStaff.user_id}
              brandColor={brandColor}
              accentColor={accentColor}
              schoolName={schoolName}
              tab={profileTab}
              setTab={setProfileTab}
              canEditStaff={canEditStaff}
              canEditUser={canEditUser}
              canToggleUser={canToggleUser}
              onClose={() => { setSelectedUserId(null); setDetailClosed(true); }}
              onViewFull={() => setViewTarget(selectedStaff)}
              onEdit={() => setEditStaff(selectedStaff)}
              onChangeRole={() => setRoleTarget(selectedStaff)}
              onToggleStatus={() => setStatusTarget(selectedStaff)}
            />
          </div>
        ) : null}
      </div>

      {/* ── MODALS ── */}
      <AddStaffModal
        open={addOpen}
        brandColor={brandColor}
        departments={departments}
        roles={roles}
        onClose={() => setAddOpen(false)}
        onSaved={() => { setAddOpen(false); reloadAll(); }}
      />

      <EditStaffModal
        staff={editStaff}
        brandColor={brandColor}
        departments={departments}
        onClose={() => setEditStaff(null)}
        onSaved={() => { setEditStaff(null); reloadAll(); }}
      />

      <ChangeRoleModal
        staff={roleTarget}
        brandColor={brandColor}
        roles={roles}
        onClose={() => setRoleTarget(null)}
        onSaved={() => { setRoleTarget(null); reloadAll(); }}
      />

      <ResetStaffPasswordModal
        staff={resetTarget}
        brandColor={brandColor}
        onClose={() => setResetTarget(null)}
      />

      <DepartmentsModal
        open={deptModalOpen}
        departments={departments}
        brandColor={brandColor}
        onClose={() => setDeptModalOpen(false)}
        onChanged={reloadAll}
      />

      <StaffImportModal
        open={importOpen}
        brandColor={brandColor}
        onClose={() => setImportOpen(false)}
        onImported={reloadAll}
      />

      <FullStaffProfileModal
        staff={viewTarget}
        details={viewTarget ? detailsCache[viewTarget.user_id] || null : null}
        onClose={() => setViewTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(statusTarget)}
        title={statusTarget?.account_status === 'active' ? 'Deactivate Staff Member' : 'Activate Staff Member'}
        message={statusTarget
          ? statusTarget.account_status === 'active'
            ? `Deactivate portal access for ${statusTarget.full_name}? Historical records stay preserved.`
            : `Re-activate portal access for ${statusTarget.full_name}?`
          : ''}
        busy={statusBusy}
        onClose={() => setStatusTarget(null)}
        onConfirm={confirmToggleStatus}
      />
    </div>
  );
}

// ── Right-hand Branded Staff Profile Inspector Card ───────────────────────────
function StaffProfileDrawer({
  staff, details, detailsLoading, brandColor, accentColor, schoolName, tab, setTab,
  canEditStaff, canEditUser, canToggleUser,
  onClose, onViewFull, onEdit, onChangeRole, onToggleStatus,
}) {
  const st = staffStatusMeta(staff.display_status);
  const roleLabel = staff.job_title || humanizeRole(staff.primary_role);
  const deptSub = staff.department_name || schoolName;
  const assignments = details?.teachingAssignments || [];
  const attendance = details?.attendanceSummary || {};
  const leaves = details?.leaveRequests || [];

  return (
    <div className="card-soft rounded-4 overflow-hidden bg-white p-0">
      {/* Branded Centered Gradient Header matching Mockup */}
      <div
        className="p-3 p-lg-4 text-white text-center position-relative"
        style={{ background: `linear-gradient(135deg, ${brandColor} 0%, ${accentColor} 100%)` }}
      >
        <div className="d-flex justify-content-between align-items-center mb-2">
          <button
            type="button"
            className="btn btn-sm rounded-circle p-1 text-white"
            style={{ background: 'rgba(255,255,255,0.18)', border: 'none' }}
            onClick={onClose}
            aria-label="Close staff profile"
          >
            <X size={13} />
          </button>
          <span
            className="badge bg-white rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold shadow-xs"
            style={{ color: st.color, fontSize: 11 }}
          >
            <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: st.dot }} />
            {st.label}
          </span>
        </div>

        <div className="d-flex flex-column align-items-center">
          <StaffAvatar staff={staff} size={70} ring />
          <div className="fw-bold fs-6 text-white mt-2">{staff.full_name}</div>
          <div className="small" style={{ color: 'rgba(255,255,255,0.88)' }}>
            {roleLabel} · {deptSub}
          </div>
        </div>
      </div>

      {/* Sub-tabs: Overview | Qualifications | Activity */}
      <div className="px-3 pt-2 border-bottom d-flex justify-content-between">
        {[
          { key: 'overview', label: 'Overview', icon: Users },
          { key: 'qualifications', label: 'Qualifications', icon: Award },
          { key: 'activity', label: 'Activity', icon: Clock },
        ].map((tb) => {
          const on = tab === tb.key;
          const Icon = tb.icon;
          return (
            <button
              key={tb.key}
              type="button"
              onClick={() => setTab(tb.key)}
              className="btn btn-sm px-1 pb-2 border-0 rounded-0 fw-semibold d-inline-flex align-items-center gap-1"
              style={{
                color: on ? brandColor : '#64748b',
                borderBottom: on ? `2px solid ${brandColor}` : '2px solid transparent',
                fontSize: 12,
              }}
            >
              <Icon size={13} /> <span>{tb.label}</span>
            </button>
          );
        })}
      </div>

      <div className="p-3 small d-grid gap-3">
        {tab === 'overview' ? (
          <div className="d-grid gap-2">
            <div className="d-flex align-items-center gap-2 text-dark">
              <Phone size={14} className="text-muted flex-shrink-0" />
              <span>{staff.phone || '—'}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <Mail size={14} className="text-muted flex-shrink-0" />
              <span className="text-truncate">{staff.email || '—'}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <Building2 size={14} className="text-muted flex-shrink-0" />
              <span>{staff.department_name || 'No department assigned'}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <Shield size={14} className="text-muted flex-shrink-0" />
              <span>{(staff.roles || []).map(humanizeRole).join(', ') || humanizeRole(staff.primary_role)}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <CalendarDays size={14} className="text-muted flex-shrink-0" />
              <span>Joined: {dateOnly(staff.hire_date || staff.created_at)}</span>
            </div>
            {staff.employee_number || staff.job_title ? (
              <div className="border-top pt-2 mt-1">
                <div className="fw-bold text-dark mb-1">Role & HR Profile</div>
                <div className="text-muted">
                  {staff.job_title ? `Title: ${staff.job_title}` : null}
                  {staff.job_title && staff.employee_number ? ' · ' : null}
                  {staff.employee_number ? `Employee ID: ${staff.employee_number}` : null}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {tab === 'qualifications' ? (
          <div className="d-grid gap-2">
            <div className="d-flex justify-content-between">
              <span className="text-muted">Employee Number</span>
              <span className="fw-semibold">{staff.employee_number || '—'}</span>
            </div>
            <div className="d-flex justify-content-between">
              <span className="text-muted">Job Title</span>
              <span className="fw-semibold">{staff.job_title || humanizeRole(staff.primary_role)}</span>
            </div>
            <div className="d-flex justify-content-between">
              <span className="text-muted">Employment Status</span>
              <span className="fw-semibold text-capitalize">{String(staff.employment_status || 'active').replace('_', ' ')}</span>
            </div>
            <div className="border-top pt-2 mt-1">
              <div className="fw-bold text-dark mb-2 d-flex align-items-center gap-1">
                <BookOpen size={13} /> Teaching Assignments ({assignments.length})
              </div>
              {detailsLoading ? (
                <div className="text-muted"><Loader2 size={13} className="animate-spin me-1" /> Loading assignments...</div>
              ) : assignments.length ? (
                <div className="d-grid gap-1">
                  {assignments.slice(0, 5).map((a) => (
                    <div key={a.id} className="d-flex justify-content-between p-2 rounded-3 border bg-light">
                      <span className="fw-semibold text-dark">{a.subject_name}</span>
                      <span className="text-muted">{a.class_name}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-muted">No class subject assignments recorded.</div>
              )}
            </div>
          </div>
        ) : null}

        {tab === 'activity' ? (
          <div className="d-grid gap-2">
            <div className="row g-2 text-center">
              <div className="col-4">
                <div className="rounded-3 bg-light border p-2">
                  <div className="fw-bold text-dark">{attendance.present ?? 0}</div>
                  <div className="text-muted" style={{ fontSize: 10.5 }}>Present</div>
                </div>
              </div>
              <div className="col-4">
                <div className="rounded-3 bg-light border p-2">
                  <div className="fw-bold text-dark">{attendance.late ?? 0}</div>
                  <div className="text-muted" style={{ fontSize: 10.5 }}>Late</div>
                </div>
              </div>
              <div className="col-4">
                <div className="rounded-3 bg-light border p-2">
                  <div className="fw-bold text-dark">{attendance.absent ?? 0}</div>
                  <div className="text-muted" style={{ fontSize: 10.5 }}>Absent</div>
                </div>
              </div>
            </div>

            <div className="border-top pt-2">
              <div className="fw-bold text-dark mb-1">Recent Leave Requests ({leaves.length})</div>
              {detailsLoading ? (
                <div className="text-muted"><Loader2 size={13} className="animate-spin me-1" /> Loading history...</div>
              ) : leaves.length ? (
                <div className="d-grid gap-1">
                  {leaves.slice(0, 3).map((lv) => (
                    <div key={lv.id} className="p-2 rounded-3 border bg-light d-flex justify-content-between align-items-center">
                      <div>
                        <div className="fw-semibold text-capitalize">{lv.leave_type || 'Leave'}</div>
                        <div className="text-muted" style={{ fontSize: 11 }}>{dateOnly(lv.start_date)} → {dateOnly(lv.end_date)}</div>
                      </div>
                      <span className="badge bg-white text-dark border text-capitalize">{lv.status}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-muted">No leave requests on record.</div>
              )}
            </div>
          </div>
        ) : null}

        {/* Quick Actions 2x2 Grid matching Mockup */}
        <div className="border-top pt-3">
          <div className="fw-bold text-dark mb-2">Quick Actions</div>
          <div className="row g-2">
            <div className="col-6">
              <button
                type="button"
                className="btn btn-sm w-100 rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                style={{ background: '#eff6ff', color: '#1d4ed8', border: '1px solid #dbeafe' }}
                onClick={onViewFull}
              >
                <Eye size={13} /> View Profile
              </button>
            </div>
            <div className="col-6">
              <button
                type="button"
                className="btn btn-sm w-100 rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                style={{ background: '#f5f3ff', color: brandColor, border: '1px solid #ede9fe' }}
                disabled={!canEditStaff}
                onClick={onEdit}
              >
                <Pencil size={13} /> Edit Staff
              </button>
            </div>
            <div className="col-6">
              <button
                type="button"
                className="btn btn-sm w-100 rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                style={{ background: '#f8fafc', color: '#334155', border: '1px solid #e2e8f0' }}
                disabled={!canEditUser}
                onClick={onChangeRole}
              >
                <ArrowLeftRight size={13} /> Change Role
              </button>
            </div>
            <div className="col-6">
              <button
                type="button"
                className="btn btn-sm w-100 rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                style={staff.account_status === 'active'
                  ? { background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }
                  : { background: '#ecfdf5', color: '#15803d', border: '1px solid #bbf7d0' }}
                disabled={!canToggleUser}
                onClick={onToggleStatus}
              >
                {staff.account_status === 'active' ? <Trash2 size={13} /> : <UserCheck size={13} />}
                {staff.account_status === 'active' ? 'Deactivate' : 'Activate'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Add Staff Member Modal (creates login + optional HR profile) ──────────────
function AddStaffModal({ open, brandColor, departments, roles, onClose, onSaved }) {
  const [values, setValues] = useState({
    full_name: '', email: '', password: '', phone: '', role: 'teacher',
    department_id: '', job_title: '', employee_number: '', hire_date: '',
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setValues({
      full_name: '', email: '', password: '', phone: '',
      role: roles.find((r) => r.name === 'teacher')?.name || roles[0]?.name || 'teacher',
      department_id: '', job_title: '', employee_number: '', hire_date: new Date().toISOString().slice(0, 10),
    });
  }, [open, roles]);

  const generatePw = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#';
    let pw = '';
    for (let i = 0; i < 12; i += 1) pw += chars[Math.floor(Math.random() * chars.length)];
    setValues((p) => ({ ...p, password: pw }));
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!values.full_name.trim() || !values.email.trim() || values.password.length < 8) {
      toast.error('Enter name, valid email, and password (at least 8 characters).');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        full_name: values.full_name.trim(),
        email: values.email.trim(),
        password: values.password,
        role: values.role,
      };
      if (values.phone.trim()) payload.phone = values.phone.trim();
      if (values.job_title.trim()) payload.job_title = values.job_title.trim();
      if (values.department_id) payload.department_id = values.department_id;

      const { data } = await apiPost('/school/users', payload);
      const userId = data?.user?.id;
      if (userId && (values.employee_number.trim() || values.hire_date)) {
        await apiPut(`/school/staff/${userId}/profile`, {
          employee_number: values.employee_number.trim() || null,
          hire_date: values.hire_date || null,
          department_id: values.department_id || null,
          job_title: values.job_title.trim() || null,
          employment_status: 'active',
        });
      }
      toast.success('Staff member account and profile created.');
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
      size="lg"
      icon={UserPlus}
      title="Add Staff Member"
      subtitle="Provision a school staff login and HR profile record."
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            form="add-staff-form"
            className="btn text-white fw-semibold d-inline-flex align-items-center gap-1"
            style={{ background: brandColor, borderColor: brandColor }}
            disabled={busy}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : null} Create Staff Member
          </button>
        </>
      )}
    >
      <form id="add-staff-form" className="row g-3 small" onSubmit={submit}>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Full Name *</label>
          <input className="form-control" required value={values.full_name} onChange={(e) => setValues((p) => ({ ...p, full_name: e.target.value }))} />
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Email Address *</label>
          <input type="email" className="form-control" required value={values.email} onChange={(e) => setValues((p) => ({ ...p, email: e.target.value }))} />
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Initial Password *</label>
          <div className="input-group">
            <input
              type="text"
              className="form-control"
              required
              minLength={8}
              value={values.password}
              onChange={(e) => setValues((p) => ({ ...p, password: e.target.value }))}
              placeholder="Min 8 characters"
            />
            <button type="button" className="btn btn-outline-secondary" onClick={generatePw} title="Generate password">
              <Shuffle size={14} />
            </button>
          </div>
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Role *</label>
          <select className="form-select" value={values.role} onChange={(e) => setValues((p) => ({ ...p, role: e.target.value }))}>
            {roles.map((r) => <option key={r.name} value={r.name}>{humanizeRole(r.name)}</option>)}
          </select>
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Department</label>
          <select className="form-select" value={values.department_id} onChange={(e) => setValues((p) => ({ ...p, department_id: e.target.value }))}>
            <option value="">Unassigned</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Job Title</label>
          <input className="form-control" value={values.job_title} onChange={(e) => setValues((p) => ({ ...p, job_title: e.target.value }))} placeholder="e.g. Senior Teacher" />
        </div>
        <div className="col-sm-4">
          <label className="form-label fw-semibold">Phone</label>
          <input className="form-control" value={values.phone} onChange={(e) => setValues((p) => ({ ...p, phone: e.target.value }))} />
        </div>
        <div className="col-sm-4">
          <label className="form-label fw-semibold">Employee No.</label>
          <input className="form-control" value={values.employee_number} onChange={(e) => setValues((p) => ({ ...p, employee_number: e.target.value }))} placeholder="e.g. STF-001" />
        </div>
        <div className="col-sm-4">
          <label className="form-label fw-semibold">Hire Date</label>
          <input type="date" className="form-control" value={values.hire_date} onChange={(e) => setValues((p) => ({ ...p, hire_date: e.target.value }))} />
        </div>
      </form>
    </Modal>
  );
}

// ── Edit Staff Profile Modal ──────────────────────────────────────────────────
function EditStaffModal({ staff, brandColor, departments, onClose, onSaved }) {
  const [values, setValues] = useState({
    full_name: '', phone: '', job_title: '', department_id: '', employee_number: '', hire_date: '', employment_status: 'active',
  });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!staff) return;
    setValues({
      full_name: staff.full_name || '',
      phone: staff.phone || '',
      job_title: staff.job_title || '',
      department_id: staff.department_id || '',
      employee_number: staff.employee_number || '',
      hire_date: staff.hire_date ? String(staff.hire_date).slice(0, 10) : '',
      employment_status: staff.employment_status || 'active',
    });
  }, [staff]);

  const submit = async (e) => {
    e.preventDefault();
    if (!staff?.user_id || values.full_name.trim().length < 2) return;
    setBusy(true);
    try {
      await apiPut(`/school/staff/${staff.user_id}/profile`, {
        full_name: values.full_name.trim(),
        phone: values.phone.trim() || null,
        job_title: values.job_title.trim() || null,
        department_id: values.department_id || null,
        employee_number: values.employee_number.trim() || null,
        hire_date: values.hire_date || null,
        employment_status: values.employment_status,
      });
      toast.success('Staff profile updated.');
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(staff)}
      size="md"
      icon={Pencil}
      title="Edit Staff Profile"
      subtitle={staff?.email || staff?.full_name || ''}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            form="edit-staff-form"
            className="btn text-white fw-semibold"
            style={{ background: brandColor, borderColor: brandColor }}
            disabled={busy}
          >
            {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null} Save Changes
          </button>
        </>
      )}
    >
      <form id="edit-staff-form" className="row g-3 small" onSubmit={submit}>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Full Name *</label>
          <input className="form-control" required value={values.full_name} onChange={(e) => setValues((p) => ({ ...p, full_name: e.target.value }))} />
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Phone</label>
          <input className="form-control" value={values.phone} onChange={(e) => setValues((p) => ({ ...p, phone: e.target.value }))} />
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Department</label>
          <select className="form-select" value={values.department_id} onChange={(e) => setValues((p) => ({ ...p, department_id: e.target.value }))}>
            <option value="">Unassigned</option>
            {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </div>
        <div className="col-sm-6">
          <label className="form-label fw-semibold">Job Title</label>
          <input className="form-control" value={values.job_title} onChange={(e) => setValues((p) => ({ ...p, job_title: e.target.value }))} />
        </div>
        <div className="col-sm-4">
          <label className="form-label fw-semibold">Employee No.</label>
          <input className="form-control" value={values.employee_number} onChange={(e) => setValues((p) => ({ ...p, employee_number: e.target.value }))} />
        </div>
        <div className="col-sm-4">
          <label className="form-label fw-semibold">Employment Status</label>
          <select className="form-select" value={values.employment_status} onChange={(e) => setValues((p) => ({ ...p, employment_status: e.target.value }))}>
            <option value="active">Active</option>
            <option value="on_leave">On Leave</option>
            <option value="terminated">Inactive / Terminated</option>
          </select>
        </div>
        <div className="col-sm-4">
          <label className="form-label fw-semibold">Hire Date</label>
          <input type="date" className="form-control" value={values.hire_date} onChange={(e) => setValues((p) => ({ ...p, hire_date: e.target.value }))} />
        </div>
      </form>
    </Modal>
  );
}

// ── Change Role Modal ─────────────────────────────────────────────────────────
function ChangeRoleModal({ staff, brandColor, roles, onClose, onSaved }) {
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (staff) setRole(staff.primary_role || roles[0]?.name || 'teacher');
  }, [staff, roles]);

  const submit = async (e) => {
    e.preventDefault();
    if (!staff?.user_id || !role) return;
    setBusy(true);
    try {
      await apiPatch(`/school/users/${staff.user_id}`, { role });
      toast.success('Staff role updated.');
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(staff)}
      size="sm"
      icon={ArrowLeftRight}
      title="Change Staff Role"
      subtitle={staff?.full_name || ''}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            form="change-role-form"
            className="btn text-white fw-semibold"
            style={{ background: brandColor, borderColor: brandColor }}
            disabled={busy || !role}
          >
            {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null} Update Role
          </button>
        </>
      )}
    >
      <form id="change-role-form" className="small" onSubmit={submit}>
        <label className="form-label fw-semibold">Assign School Role</label>
        <select className="form-select" value={role} onChange={(e) => setRole(e.target.value)}>
          {roles.map((r) => <option key={r.name} value={r.name}>{humanizeRole(r.name)}</option>)}
        </select>
      </form>
    </Modal>
  );
}

// ── Reset Staff Password Modal ────────────────────────────────────────────────
function ResetStaffPasswordModal({ staff, brandColor, onClose }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [savedPw, setSavedPw] = useState('');

  useEffect(() => {
    if (staff) { setPw(''); setSavedPw(''); }
  }, [staff]);

  const runReset = async (generate = false) => {
    if (!staff?.user_id) return;
    if (!generate && pw.trim().length < 8) {
      toast.error('Password must be at least 8 characters.');
      return;
    }
    setBusy(true);
    try {
      const { data } = await apiPost(`/school/users/${staff.user_id}/reset-password`, generate ? { generate: true } : { password: pw.trim() });
      const issued = data?.temporaryPassword || pw.trim();
      setSavedPw(issued);
      toast.success('Staff password updated.');
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={Boolean(staff)}
      size="sm"
      icon={KeyRound}
      title="Reset Staff Password"
      subtitle={staff?.email || staff?.full_name || ''}
      onClose={onClose}
      footer={<button type="button" className="btn btn-outline-secondary" onClick={onClose}>Close</button>}
    >
      <div className="d-grid gap-3 small">
        <div>
          <label className="form-label fw-semibold">New Password (min 8 chars)</label>
          <div className="input-group">
            <input className="form-control" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="Enter new password..." />
            <button type="button" className="btn btn-outline-secondary" disabled={busy} onClick={() => runReset(true)}>
              Generate
            </button>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-sm text-white fw-semibold"
          style={{ background: brandColor, borderColor: brandColor }}
          disabled={busy || pw.trim().length < 8}
          onClick={() => runReset(false)}
        >
          {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null} Save Password
        </button>
        {savedPw ? (
          <div className="alert alert-success mb-0">
            Issued password: <code className="fw-bold">{savedPw}</code>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

// ── Manage Departments Modal ──────────────────────────────────────────────────
function DepartmentsModal({ open, departments, brandColor, onClose, onChanged }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const addDept = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await apiPost('/departments', { name: name.trim() });
      setName('');
      toast.success('Department created.');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const removeDept = async (id) => {
    try {
      await apiDelete(`/departments/${id}`);
      toast.success('Department removed.');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <Modal
      open={open}
      size="sm"
      icon={Building2}
      title="Staff Departments"
      subtitle="Create or remove departments for this school."
      onClose={onClose}
      footer={<button type="button" className="btn btn-outline-secondary" onClick={onClose}>Close</button>}
    >
      <div className="d-grid gap-3 small">
        <form className="input-group input-group-sm" onSubmit={addDept}>
          <input className="form-control" placeholder="New department name..." value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="btn text-white fw-semibold" style={{ background: brandColor }} disabled={busy || !name.trim()}>
            Add
          </button>
        </form>
        <div className="d-grid gap-1">
          {departments.length ? departments.map((d) => (
            <div key={d.id} className="d-flex justify-content-between align-items-center p-2 rounded-3 border bg-light">
              <span className="fw-semibold text-dark">{d.name}</span>
              <button type="button" className="btn btn-sm btn-link text-danger p-0" onClick={() => removeDept(d.id)}>
                <Trash2 size={13} />
              </button>
            </div>
          )) : <div className="text-muted text-center py-2">No departments added yet.</div>}
        </div>
      </div>
    </Modal>
  );
}

// ── Bulk Import Modal ─────────────────────────────────────────────────────────
function StaffImportModal({ open, brandColor, onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (open) { setFile(null); setResult(null); }
  }, [open]);

  const handleUpload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const { data } = await apiUpload('/school/staff/import', file);
      setResult(data);
      toast.success(`Updated ${data.updated} staff profiles.`);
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
      title="Import Staff HR Profiles"
      subtitle="Update departments, job titles, employee numbers and hire dates for existing school staff."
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
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />} Upload & Import
          </button>
        </>
      )}
    >
      <div className="d-grid gap-3 small">
        <div className="d-flex justify-content-between align-items-center p-2 rounded-3 bg-light border">
          <span className="text-muted">Official Excel columns</span>
          <button
            type="button"
            className="btn btn-sm btn-light border fw-semibold d-inline-flex align-items-center gap-1"
            onClick={() => downloadFile('/school/staff/import-template', 'staff-profiles-template.xlsx').catch((e) => toast.error(e.message))}
          >
            <Download size={13} /> Download Template
          </button>
        </div>
        <input type="file" accept=".xlsx,.csv" className="form-control" onChange={(e) => setFile(e.target.files?.[0] || null)} />
        {result ? (
          <div className="alert alert-info mb-0">
            <div className="fw-semibold">Updated {result.updated} staff profiles.</div>
            {result.errors?.length ? (
              <ul className="mb-0 mt-1 ps-3">
                {result.errors.slice(0, 6).map((err, i) => <li key={i}>Row {err.row}: {err.reason}</li>)}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>
    </Modal>
  );
}

// ── Full Staff Profile Modal ──────────────────────────────────────────────────
function FullStaffProfileModal({ staff, details, onClose }) {
  if (!staff) return null;
  const st = staffStatusMeta(staff.display_status);
  const assignments = details?.teachingAssignments || [];
  const leaves = details?.leaveRequests || [];
  return (
    <Modal
      open={Boolean(staff)}
      size="lg"
      icon={Users}
      title={staff.full_name}
      subtitle={`${staff.job_title || humanizeRole(staff.primary_role)}${staff.department_name ? ` · ${staff.department_name}` : ''}`}
      onClose={onClose}
      footer={<button type="button" className="btn btn-outline-secondary" onClick={onClose}>Close</button>}
    >
      <div className="d-grid gap-3 small">
        <div className="d-flex align-items-center justify-content-between gap-2 p-3 rounded-4 border bg-light">
          <div className="d-flex align-items-center gap-3">
            <StaffAvatar staff={staff} size={56} />
            <div>
              <div className="fw-bold fs-6 text-dark">{staff.full_name}</div>
              <div className="text-muted">{(staff.roles || []).map(humanizeRole).join(', ')}</div>
            </div>
          </div>
          <span className="badge rounded-pill px-3 py-2 fw-semibold" style={{ background: st.bg, color: st.color }}>{st.label}</span>
        </div>

        <div className="row g-2">
          <div className="col-sm-6"><div className="text-muted">Email</div><div className="fw-semibold">{staff.email || '—'}</div></div>
          <div className="col-sm-6"><div className="text-muted">Phone</div><div className="fw-semibold">{staff.phone || '—'}</div></div>
          <div className="col-sm-6"><div className="text-muted">Department</div><div className="fw-semibold">{staff.department_name || '—'}</div></div>
          <div className="col-sm-6"><div className="text-muted">Employee Number</div><div className="fw-semibold">{staff.employee_number || '—'}</div></div>
          <div className="col-sm-6"><div className="text-muted">Hire Date</div><div className="fw-semibold">{dateOnly(staff.hire_date || staff.created_at)}</div></div>
          <div className="col-sm-6"><div className="text-muted">Employment Status</div><div className="fw-semibold text-capitalize">{String(staff.employment_status || 'active').replace('_', ' ')}</div></div>
        </div>

        {assignments.length ? (
          <div>
            <div className="fw-bold mb-2">Teaching Assignments ({assignments.length})</div>
            <div className="d-flex flex-wrap gap-2">
              {assignments.map((a) => (
                <span key={a.id} className="badge bg-light text-dark border py-2 px-2">
                  {a.subject_name} · {a.class_name}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        {leaves.length ? (
          <div>
            <div className="fw-bold mb-2">Leave History</div>
            <div className="d-grid gap-1">
              {leaves.slice(0, 5).map((lv) => (
                <div key={lv.id} className="d-flex justify-content-between p-2 rounded-3 border">
                  <span>{lv.leave_type || 'Leave'} ({dateOnly(lv.start_date)} → {dateOnly(lv.end_date)})</span>
                  <span className="badge bg-light text-dark border text-capitalize">{lv.status}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
