// Academic Years & Terms studio: KPI sparklines, Active Year spotlight banner,
// multi-status Academic Years list, and right-hand Details inspector with live Terms CRUD.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  Archive, BookOpen, Calendar, CalendarCheck, CalendarDays, CheckCircle2,
  ChevronLeft, ChevronRight, Clock, Eye, Filter, Flag, Info, ListFilter, Loader2,
  MoreHorizontal, Pencil, Plus, Search, Settings, Star, Trash2, X,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiDelete, apiPost, apiPut } from '../../api/client.js';
import { invalidateOptionCache } from '../../components/EntityPage.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';

const PAGE_SIZE = 10;

function formatPrettyDate(iso) {
  if (!iso) return '—';
  const raw = String(iso).slice(0, 10);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T12:00:00Z`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

export function classifyAcademicYear(year, todayIso = new Date().toISOString().slice(0, 10)) {
  if (!year) return 'completed';
  if (year.is_current) return 'active';
  const start = year.start_date ? String(year.start_date).slice(0, 10) : '';
  if (start && start > todayIso) return 'upcoming';
  return 'completed';
}

function yearStatusMeta(status) {
  switch (status) {
    case 'active':
      return {
        label: 'Active', dot: '#16a34a', bg: '#dcfce7', color: '#15803d',
        subTitle: 'Current Academic Year',
        desc: 'This is the active academic year for your school.',
      };
    case 'upcoming':
      return {
        label: 'Upcoming', dot: '#7c3aed', bg: '#f3e8ff', color: '#6d28d9',
        subTitle: 'Upcoming Academic Year',
        desc: 'Scheduled academic year awaiting activation.',
      };
    default:
      return {
        label: 'Completed', dot: '#2563eb', bg: '#dbeafe', color: '#1d4ed8',
        subTitle: 'Past Academic Year',
        desc: 'Completed historical academic year and terms.',
      };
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

export default function AcademicYearsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { can } = useAuth();
  const { activeColors } = useTenant();

  const canView = can('timetable.view') || can('school.view') || can('students.view');
  const canManage = can('school.edit') || can('timetable.manage');
  const brandColor = activeColors?.primaryColor || '#5b3df5';

  const yearsApi = useApi('/academic-years', { pageSize: 200 }, canView);
  const termsApi = useApi('/terms', { pageSize: 500 }, canView);

  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState(''); // '' | 'active' | 'upcoming' | 'completed'
  const [page, setPage] = useState(1);

  const [selectedId, setSelectedId] = useState(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [openMenuId, setOpenMenuId] = useState(null);
  const menuRef = useRef(null);

  const [yearModal, setYearModal] = useState({ open: false, row: null });
  const [manageYear, setManageYear] = useState(null);
  const [activateTarget, setActivateTarget] = useState(null);
  const [activateBusy, setActivateBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  useEffect(() => {
    const close = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setOpenMenuId(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const years = useMemo(() => {
    const raw = yearsApi.data || [];
    const today = new Date().toISOString().slice(0, 10);
    return [...raw]
      .map((y) => ({ ...y, derived_status: classifyAcademicYear(y, today) }))
      .sort((a, b) => {
        if (Boolean(a.is_current) !== Boolean(b.is_current)) return a.is_current ? -1 : 1;
        return String(b.start_date || b.name || '').localeCompare(String(a.start_date || a.name || ''));
      });
  }, [yearsApi.data]);

  const termsByYear = useMemo(() => {
    const map = new Map();
    (termsApi.data || []).forEach((tm) => {
      const list = map.get(tm.academic_year_id) || [];
      list.push(tm);
      map.set(tm.academic_year_id, list);
    });
    map.forEach((list) => list.sort((a, b) => String(a.start_date || a.name).localeCompare(String(b.start_date || b.name))));
    return map;
  }, [termsApi.data]);

  const currentYear = useMemo(() => years.find((y) => y.is_current) || null, [years]);

  const counts = useMemo(() => ({
    total: years.length,
    current: years.filter((y) => y.derived_status === 'active').length,
    upcoming: years.filter((y) => y.derived_status === 'upcoming').length,
    past: years.filter((y) => y.derived_status === 'completed').length,
    termsTotal: (termsApi.data || []).length,
  }), [years, termsApi.data]);

  const filteredYears = useMemo(() => {
    const q = query.trim().toLowerCase();
    return years.filter((y) => {
      if (statusFilter && y.derived_status !== statusFilter) return false;
      if (q && !String(y.name || '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [years, statusFilter, query]);

  const pages = Math.max(1, Math.ceil(filteredYears.length / PAGE_SIZE));
  const safePage = Math.min(page, pages);
  const pagedYears = useMemo(
    () => filteredYears.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredYears, safePage],
  );

  const selectedYear = useMemo(() => {
    if (detailClosed) return null;
    return years.find((y) => y.id === selectedId) || currentYear || filteredYears[0] || null;
  }, [detailClosed, years, selectedId, currentYear, filteredYears]);

  const reloadAll = useCallback(() => {
    invalidateOptionCache();
    yearsApi.reload();
    termsApi.reload();
  }, [yearsApi, termsApi]);

  const handleActivateYear = async () => {
    if (!activateTarget) return;
    setActivateBusy(true);
    try {
      await apiPost(`/school/academic-years/${activateTarget.id}/activate`, {});
      toast.success(t('sections.yearActivated', { defaultValue: '{{name}} is now the active academic year.', name: activateTarget.name }));
      setActivateTarget(null);
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setActivateBusy(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      await apiDelete(`/academic-years/${deleteTarget.id}`);
      toast.success('Academic year deleted.');
      setDeleteTarget(null);
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setDeleteBusy(false);
    }
  };

  if (!canView) {
    return (
      <>
        <PageHeader title={t('modules.academic-years', { defaultValue: 'Academic Years' })} />
        <div className="card-soft">
          <EmptyState title={t('sections.noPermYears', { defaultValue: 'Viewing academic years requires timetable.view or school.view permission.' })} />
        </div>
      </>
    );
  }

  const kpis = [
    {
      key: '',
      label: t('sections.totalYears', { defaultValue: 'Total Years' }),
      value: counts.total,
      sub: `${counts.termsTotal} terms`,
      icon: Calendar,
      tint: '#f0f7ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C25,22 50,15 75,18 C100,21 120,10 140,6',
    },
    {
      key: 'active',
      label: t('sections.currentYearLabel', { defaultValue: 'Current Year' }),
      value: counts.current,
      sub: counts.current ? 'Active' : 'Not set',
      icon: CheckCircle2,
      tint: '#f0fdf4',
      iconBg: '#dcfce7',
      color: '#16a34a',
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,8',
    },
    {
      key: 'upcoming',
      label: t('sections.upcomingYear', { defaultValue: 'Upcoming Year' }),
      value: counts.upcoming,
      sub: 'Scheduled',
      icon: Clock,
      tint: '#f5f3ff',
      iconBg: '#ede9fe',
      color: '#7c3aed',
      spark: 'M0,25 C30,24 55,16 82,19 C108,22 122,12 140,9',
    },
    {
      key: 'completed',
      label: t('sections.pastYears', { defaultValue: 'Past Years' }),
      value: counts.past,
      sub: 'Completed',
      icon: Archive,
      tint: '#f8fafc',
      iconBg: '#e2e8f0',
      color: '#475569',
      spark: 'M0,26 C28,24 55,19 80,22 C106,25 122,14 140,16',
    },
  ];

  const pageButtons = [];
  for (let i = 1; i <= Math.min(5, pages); i += 1) pageButtons.push(i);

  return (
    <div className="d-grid gap-3">
      {/* ── TOP HEADER BAR ── */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
        <div className="d-flex align-items-center gap-3">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
            style={{ width: 50, height: 50, background: brandColor }}
          >
            <CalendarDays size={22} />
          </span>
          <div>
            <h1 className="h4 fw-bold mb-0 text-dark">
              {t('modules.academic-years', { defaultValue: 'Academic Years' })}
            </h1>
            <div className="small text-muted">
              {t('sections.academicYearsSubtitle', { defaultValue: 'Manage academic years and their settings' })}
            </div>
          </div>
        </div>

        {canManage ? (
          <button
            type="button"
            className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
            style={{ background: brandColor, borderColor: brandColor }}
            onClick={() => setYearModal({ open: true, row: null })}
          >
            <Plus size={15} /> {t('sections.addAcademicYear', { defaultValue: 'Add Academic Year' })}
          </button>
        ) : null}
      </div>

      {/* ── ROW 1: 4 PASTEL SPARKLINE KPI CARDS ── */}
      <div className="row g-3">
        {kpis.map((k) => {
          const Icon = k.icon;
          const active = Boolean(k.key) && statusFilter === k.key;
          return (
            <div key={k.label} className="col-6 col-xl-3">
              <button
                type="button"
                onClick={() => { setStatusFilter((s) => (s === k.key ? '' : k.key)); setPage(1); }}
                className="adm-kpi-card rounded-4 border p-3 h-100 w-100 text-start position-relative overflow-hidden"
                style={{
                  background: k.tint,
                  boxShadow: active ? `0 0 0 2px ${k.color}` : undefined,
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
                      <div className="fw-bold fs-4 lh-sm text-dark tabular-nums">{k.value}</div>
                      <div className="small text-muted">{k.label}</div>
                    </div>
                  </div>
                  <span
                    className="badge bg-white border fw-semibold d-none d-sm-inline-block"
                    style={{ fontSize: 10.5, color: k.color }}
                  >
                    {k.sub}
                  </span>
                </div>
                <Spark idPrefix="ay" color={k.color} path={k.spark} />
              </button>
            </div>
          );
        })}
      </div>

      {/* ── ROW 2: FEATURED CURRENT ACADEMIC YEAR SPOTLIGHT BANNER ── */}
      <section
        className="rounded-4 border p-3 p-lg-4 shadow-xs"
        style={{ background: 'linear-gradient(90deg, #ffffff 0%, #f8f7ff 55%, #f5f3ff 100%)' }}
      >
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
          <div className="d-flex align-items-center gap-3">
            <span
              className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
              style={{ width: 44, height: 44, background: brandColor }}
            >
              <Star size={20} fill="currentColor" />
            </span>
            <div>
              <div className="small text-muted">Current Academic Year</div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                <span className="h5 fw-bold mb-0 text-dark">
                  {currentYear?.name || 'No Active Year Set'}
                </span>
                {currentYear ? (
                  <span className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold" style={{ background: '#dcfce7', color: '#15803d', fontSize: 11 }}>
                    <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: '#16a34a' }} />
                    Active
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          <div className="d-flex flex-wrap align-items-center gap-4">
            <div className="d-flex align-items-center gap-2 ps-sm-4 border-start">
              <CalendarDays size={18} className="text-muted" />
              <div>
                <div className="text-muted" style={{ fontSize: 11.5 }}>Start Date</div>
                <div className="fw-bold small text-dark">{formatPrettyDate(currentYear?.start_date)}</div>
              </div>
            </div>

            <div className="d-flex align-items-center gap-2 ps-sm-4 border-start">
              <Flag size={18} className="text-muted" />
              <div>
                <div className="text-muted" style={{ fontSize: 11.5 }}>End Date</div>
                <div className="fw-bold small text-dark">{formatPrettyDate(currentYear?.end_date)}</div>
              </div>
            </div>
          </div>

          <div className="d-flex flex-wrap gap-2">
            {currentYear && canManage ? (
              <button
                type="button"
                className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 bg-white"
                onClick={() => setManageYear(currentYear)}
              >
                <BookOpen size={14} /> Manage Terms ({(termsByYear.get(currentYear.id) || []).length})
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 bg-white"
              onClick={() => navigate('/school/settings')}
            >
              <Settings size={14} /> Manage Settings
            </button>
          </div>
        </div>
      </section>

      {/* ── ROW 3: ACADEMIC YEARS LIST (LEFT) + DETAILS INSPECTOR (RIGHT) ── */}
      <div className="row g-3 align-items-start">
        <div className={selectedYear ? 'col-12 col-xl-8' : 'col-12'}>
          <div className="card-soft rounded-4 p-3 bg-white">
            {/* List Header + Search & Status Filter */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-3 mb-2 border-bottom">
              <div className="d-flex align-items-center gap-2">
                <ListFilter size={17} style={{ color: brandColor }} />
                <h2 className="h6 fw-bold mb-0 text-dark">Academic Years List</h2>
              </div>

              <div className="d-flex flex-wrap align-items-center gap-2">
                <div className="input-group input-group-sm" style={{ width: 195 }}>
                  <span className="input-group-text bg-white text-muted"><Search size={13} /></span>
                  <input
                    className="form-control"
                    placeholder="Search year..."
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); setPage(1); }}
                  />
                </div>

                <select
                  className="form-select form-select-sm"
                  style={{ width: 120 }}
                  value={statusFilter}
                  onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
                >
                  <option value="">All Status</option>
                  <option value="active">Active</option>
                  <option value="upcoming">Upcoming</option>
                  <option value="completed">Completed</option>
                </select>

                <button
                  type="button"
                  onClick={() => { setQuery(''); setStatusFilter(''); setPage(1); reloadAll(); }}
                  className="btn btn-sm text-white rounded-3 px-3 d-inline-flex align-items-center gap-1 fw-semibold"
                  style={{ background: brandColor, borderColor: brandColor }}
                >
                  <Filter size={13} /> {query || statusFilter ? 'Reset' : 'Filter'}
                </button>
              </div>
            </div>

            {yearsApi.error ? <ErrorState error={yearsApi.error} onRetry={reloadAll} /> : null}
            {yearsApi.loading && !yearsApi.data ? <Spinner /> : null}

            {!yearsApi.loading && pagedYears.length === 0 ? (
              <EmptyState
                icon={Calendar}
                title="No academic years found"
                hint="Create your school’s academic year and set start/end dates and terms."
              />
            ) : (
              <div className="table-responsive" ref={menuRef}>
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="table-light text-muted">
                    <tr>
                      <th style={{ width: 38 }}>#</th>
                      <th>Academic Year</th>
                      <th>Start Date</th>
                      <th>End Date</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedYears.map((row, idx) => {
                      const sm = yearStatusMeta(row.derived_status);
                      const isSel = selectedYear?.id === row.id;
                      const yearTerms = termsByYear.get(row.id) || [];
                      return (
                        <tr
                          key={row.id}
                          onClick={() => { setSelectedId(row.id); setDetailClosed(false); }}
                          className={isSel ? 'table-active' : ''}
                          style={{
                            cursor: 'pointer',
                            borderLeft: isSel ? `3px solid ${brandColor}` : '3px solid transparent',
                          }}
                        >
                          <td className="text-muted tabular-nums">{(safePage - 1) * PAGE_SIZE + idx + 1}</td>
                          <td>
                            <div className="fw-bold text-dark">{row.name}</div>
                            {yearTerms.length ? (
                              <div className="text-muted" style={{ fontSize: 11 }}>{yearTerms.length} {yearTerms.length === 1 ? 'Term' : 'Terms'}</div>
                            ) : null}
                          </td>
                          <td className="text-nowrap text-dark">{formatPrettyDate(row.start_date)}</td>
                          <td className="text-nowrap text-dark">{formatPrettyDate(row.end_date)}</td>
                          <td>
                            <span
                              className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold"
                              style={{ background: sm.bg, color: sm.color }}
                            >
                              <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: sm.dot }} />
                              {sm.label}
                            </span>
                          </td>
                          <td className="text-end position-relative" onClick={(e) => e.stopPropagation()}>
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                title="Inspect academic year"
                                onClick={() => { setSelectedId(row.id); setDetailClosed(false); }}
                              >
                                <Eye size={13} />
                              </button>
                              {canManage ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                  title="Edit academic year"
                                  onClick={() => { setOpenMenuId(null); setYearModal({ open: true, row }); }}
                                >
                                  <Pencil size={13} />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                aria-label="More year actions"
                                onClick={() => setOpenMenuId((c) => (c === row.id ? null : row.id))}
                              >
                                <MoreHorizontal size={13} />
                              </button>
                            </div>

                            {openMenuId === row.id ? (
                              <div className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1" style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 205 }}>
                                <button
                                  type="button"
                                  className="dropdown-item rounded-2 small py-2"
                                  onClick={() => { setOpenMenuId(null); setManageYear(row); }}
                                >
                                  <BookOpen size={13} className="me-2" /> Manage Terms ({yearTerms.length})
                                </button>
                                {canManage && !row.is_current ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2 text-success fw-semibold"
                                    onClick={() => { setOpenMenuId(null); setActivateTarget(row); }}
                                  >
                                    <CheckCircle2 size={13} className="me-2" /> Set as Current Year
                                  </button>
                                ) : null}
                                {canManage ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2"
                                    onClick={() => { setOpenMenuId(null); setYearModal({ open: true, row }); }}
                                  >
                                    <Pencil size={13} className="me-2" /> Edit Year
                                  </button>
                                ) : null}
                                {canManage && !row.is_current ? (
                                  <>
                                    <hr className="dropdown-divider my-1" />
                                    <button
                                      type="button"
                                      className="dropdown-item rounded-2 small py-2 text-danger"
                                      onClick={() => { setOpenMenuId(null); setDeleteTarget(row); }}
                                    >
                                      <Trash2 size={13} className="me-2" /> Delete Year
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
                Showing {filteredYears.length ? (safePage - 1) * PAGE_SIZE + 1 : 0}–{Math.min(filteredYears.length, safePage * PAGE_SIZE)} of {filteredYears.length} academic years
              </div>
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
            </div>
          </div>
        </div>

        {/* ── RIGHT PANEL: SELECTED ACADEMIC YEAR DETAILS ── */}
        {selectedYear ? (
          <div className="col-12 col-xl-4">
            <YearDetailsCard
              year={selectedYear}
              terms={termsByYear.get(selectedYear.id) || []}
              brandColor={brandColor}
              canManage={canManage}
              onClose={() => { setSelectedId(null); setDetailClosed(true); }}
              onManage={() => setManageYear(selectedYear)}
              onActivate={() => setActivateTarget(selectedYear)}
            />
          </div>
        ) : null}
      </div>

      {/* ── MODALS ── */}
      <YearFormModal
        open={yearModal.open}
        year={yearModal.row}
        brandColor={brandColor}
        onClose={() => setYearModal({ open: false, row: null })}
        onSaved={() => { setYearModal({ open: false, row: null }); reloadAll(); }}
      />

      <YearTermsModal
        year={manageYear}
        terms={manageYear ? (termsByYear.get(manageYear.id) || []) : []}
        brandColor={brandColor}
        canManage={canManage}
        onClose={() => setManageYear(null)}
        onActivateYear={() => {
          if (manageYear) setActivateTarget(manageYear);
          setManageYear(null);
        }}
        onOpenSettings={() => navigate('/school/settings')}
        onChanged={reloadAll}
      />

      <ConfirmDialog
        open={Boolean(activateTarget)}
        title="Activate Academic Year"
        message={activateTarget
          ? `Set ${activateTarget.name} as the school’s active academic year? Admissions, timetables and student records will default to ${activateTarget.name}.`
          : ''}
        busy={activateBusy}
        onClose={() => setActivateTarget(null)}
        onConfirm={handleActivateYear}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('common.delete')}
        message={deleteTarget
          ? `Delete academic year ${deleteTarget.name}?`
          : ''}
        busy={deleteBusy}
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

// ── Right-hand Year Details Card matching Mockup ──────────────────────────────
function YearDetailsCard({ year, terms, brandColor, canManage, onClose, onManage, onActivate }) {
  const sm = yearStatusMeta(year.derived_status);

  return (
    <div className="card-soft rounded-4 overflow-hidden bg-white p-0">
      {/* Brand-Colored Header Strip */}
      <div
        className="px-3 py-3 text-white d-flex justify-content-between align-items-center"
        style={{ background: brandColor }}
      >
        <div className="d-flex align-items-center gap-2 min-width-0">
          <Star size={15} fill="currentColor" className="flex-shrink-0" />
          <span className="fw-bold text-truncate small">{year.name} Details</span>
        </div>
        <div className="d-flex align-items-center gap-2 flex-shrink-0">
          <span
            className="badge bg-white rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold"
            style={{ color: sm.color, fontSize: 11 }}
          >
            <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: sm.dot }} />
            {sm.label}
          </span>
          <button
            type="button"
            className="btn btn-sm rounded-circle p-1 text-white"
            style={{ background: 'rgba(255,255,255,0.2)', border: 'none' }}
            onClick={onClose}
            aria-label="Close year details"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      <div className="p-3 p-lg-4 small d-grid gap-3">
        {/* Calendar Emblem & Summary */}
        <div className="d-flex align-items-center gap-3 pb-3 border-bottom">
          <div
            className="rounded-4 d-inline-flex align-items-center justify-content-center flex-shrink-0 border"
            style={{ width: 64, height: 64, background: '#f5f3ff', color: brandColor }}
          >
            <CalendarCheck size={30} />
          </div>
          <div>
            <div className="h5 fw-bold mb-0 text-dark">{year.name}</div>
            <div className="fw-semibold" style={{ color: brandColor, fontSize: 12.5 }}>{sm.subTitle}</div>
            <div className="text-muted mt-1" style={{ fontSize: 12 }}>{sm.desc}</div>
          </div>
        </div>

        {/* Metadata Rows */}
        <div className="d-grid gap-2">
          <div className="d-flex justify-content-between align-items-center">
            <span className="text-muted d-inline-flex align-items-center gap-1"><CalendarDays size={13} /> Start Date</span>
            <span className="fw-semibold text-dark">{formatPrettyDate(year.start_date)}</span>
          </div>
          <div className="d-flex justify-content-between align-items-center">
            <span className="text-muted d-inline-flex align-items-center gap-1"><CalendarDays size={13} /> End Date</span>
            <span className="fw-semibold text-dark">{formatPrettyDate(year.end_date)}</span>
          </div>
          <div className="d-flex justify-content-between align-items-center">
            <span className="text-muted d-inline-flex align-items-center gap-1"><BookOpen size={13} /> Total Terms</span>
            <span className="fw-semibold text-dark">{terms.length} {terms.length === 1 ? 'Term' : 'Terms'}</span>
          </div>
          <div className="d-flex justify-content-between align-items-center">
            <span className="text-muted d-inline-flex align-items-center gap-1"><Settings size={13} /> Status</span>
            <span className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold" style={{ background: sm.bg, color: sm.color }}>
              <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: sm.dot }} />
              {sm.label}
            </span>
          </div>
        </div>

        {/* Compact Term Chips */}
        {terms.length ? (
          <div className="d-flex flex-wrap gap-1">
            {terms.map((tm) => (
              <span
                key={tm.id}
                className="badge rounded-pill px-2 py-1 border fw-medium"
                style={tm.is_current
                  ? { background: `${brandColor}16`, color: brandColor, borderColor: `${brandColor}40` }
                  : { background: '#f8fafc', color: '#475569' }}
              >
                {tm.name}{tm.is_current ? ' (Current)' : ''}
              </span>
            ))}
          </div>
        ) : null}

        {/* Info Callout matching Mockup */}
        <div
          className="rounded-3 p-3 d-flex align-items-start gap-2"
          style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8' }}
        >
          <Info size={16} className="flex-shrink-0 mt-1" />
          <div style={{ fontSize: 12 }}>
            You can manage terms, academic calendar dates, and active settings for this year.
          </div>
        </div>

        {/* Actions */}
        <div className="d-grid gap-2">
          <button
            type="button"
            className="btn btn-sm btn-light border rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-2"
            style={{ color: brandColor, borderColor: `${brandColor}45` }}
            onClick={onManage}
          >
            <Settings size={14} /> Manage Academic Year
          </button>

          {canManage && !year.is_current ? (
            <button
              type="button"
              className="btn btn-sm text-white rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-2"
              style={{ background: brandColor, borderColor: brandColor }}
              onClick={onActivate}
            >
              <CheckCircle2 size={14} /> Set as Current Active Year
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ── Create / Edit Academic Year Modal ─────────────────────────────────────────
function YearFormModal({ open, year, brandColor, onClose, onSaved }) {
  const isEdit = Boolean(year?.id);
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [makeCurrent, setMakeCurrent] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (year) {
      setName(year.name || '');
      setStartDate(year.start_date ? String(year.start_date).slice(0, 10) : '');
      setEndDate(year.end_date ? String(year.end_date).slice(0, 10) : '');
      setMakeCurrent(Boolean(year.is_current));
    } else {
      setName('');
      setStartDate('');
      setEndDate('');
      setMakeCurrent(false);
    }
  }, [open, year]);

  const submit = async (e) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      toast.error('Enter an academic year name (e.g. 2026 - 2027).');
      return;
    }
    setBusy(true);
    try {
      if (isEdit) {
        await apiPut(`/academic-years/${year.id}`, {
          name: name.trim(),
          start_date: startDate || undefined,
          end_date: endDate || undefined,
        });
        if (makeCurrent && !year.is_current) {
          await apiPost(`/school/academic-years/${year.id}/activate`, {});
        }
        toast.success('Academic year updated.');
      } else {
        await apiPost('/school/academic-years', {
          name: name.trim(),
          start_date: startDate || null,
          end_date: endDate || null,
          is_current: makeCurrent,
        });
        toast.success('Academic year created.');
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
      size="sm"
      icon={CalendarDays}
      title={isEdit ? 'Edit Academic Year' : 'Add Academic Year'}
      subtitle="Define the academic year label and start/end dates."
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            form="year-form"
            className="btn text-white fw-semibold"
            style={{ background: brandColor, borderColor: brandColor }}
            disabled={busy}
          >
            {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null}
            {isEdit ? 'Save Changes' : 'Create Year'}
          </button>
        </>
      )}
    >
      <form id="year-form" className="d-grid gap-3 small" onSubmit={submit}>
        <div>
          <label className="form-label fw-semibold">Academic Year *</label>
          <input
            className="form-control"
            required
            placeholder="e.g. 2026 - 2027"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="row g-2">
          <div className="col-6">
            <label className="form-label fw-semibold">Start Date</label>
            <input type="date" className="form-control" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </div>
          <div className="col-6">
            <label className="form-label fw-semibold">End Date</label>
            <input type="date" className="form-control" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        </div>
        <label className="form-check">
          <input
            type="checkbox"
            className="form-check-input"
            checked={makeCurrent}
            disabled={isEdit && year?.is_current}
            onChange={(e) => setMakeCurrent(e.target.checked)}
          />
          <span className="form-check-label">Set as school’s current active academic year</span>
        </label>
      </form>
    </Modal>
  );
}

// ── Manage Academic Year & Terms Modal ────────────────────────────────────────
function YearTermsModal({
  year, terms, brandColor, canManage, onClose, onActivateYear, onOpenSettings, onChanged,
}) {
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setName('');
    setStartDate('');
    setEndDate('');
  }, [year?.id]);

  if (!year) return null;

  const addTerm = async (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      await apiPost('/terms', {
        academic_year_id: year.id,
        name: name.trim(),
        start_date: startDate || undefined,
        end_date: endDate || undefined,
        is_current: terms.length === 0,
      });
      setName('');
      setStartDate('');
      setEndDate('');
      toast.success('Term added.');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  const setCurrentTerm = async (term) => {
    try {
      for (const existing of terms) {
        if (existing.is_current && existing.id !== term.id) {
          await apiPut(`/terms/${existing.id}`, {
            academic_year_id: year.id,
            name: existing.name,
            is_current: false,
          });
        }
      }
      await apiPut(`/terms/${term.id}`, {
        academic_year_id: year.id,
        name: term.name,
        is_current: true,
      });
      toast.success(`${term.name} marked as active term.`);
      onChanged();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const deleteTerm = async (termId) => {
    try {
      await apiDelete(`/terms/${termId}`);
      toast.success('Term deleted.');
      onChanged();
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <Modal
      open={Boolean(year)}
      size="md"
      icon={BookOpen}
      title={`Manage ${year.name}`}
      subtitle="Add or update academic terms for this academic year."
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onOpenSettings}>
            <Settings size={13} className="me-1" /> School Settings
          </button>
          {canManage && !year.is_current ? (
            <button
              type="button"
              className="btn text-white fw-semibold"
              style={{ background: brandColor, borderColor: brandColor }}
              onClick={onActivateYear}
            >
              Set Year as Active
            </button>
          ) : null}
          <button type="button" className="btn btn-light border" onClick={onClose}>Close</button>
        </>
      )}
    >
      <div className="d-grid gap-3 small">
        {canManage ? (
          <form className="row g-2 p-2 rounded-3 bg-light border align-items-end" onSubmit={addTerm}>
            <div className="col-sm-4">
              <label className="form-label fw-semibold mb-1">Term Name *</label>
              <input className="form-control form-control-sm" required placeholder="e.g. Term 1" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="col-sm-3">
              <label className="form-label fw-semibold mb-1">Start Date</label>
              <input type="date" className="form-control form-control-sm" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </div>
            <div className="col-sm-3">
              <label className="form-label fw-semibold mb-1">End Date</label>
              <input type="date" className="form-control form-control-sm" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </div>
            <div className="col-sm-2">
              <button type="submit" className="btn btn-sm text-white fw-semibold w-100" style={{ background: brandColor }} disabled={busy}>
                Add
              </button>
            </div>
          </form>
        ) : null}

        <div>
          <div className="fw-bold mb-2">Terms in {year.name} ({terms.length})</div>
          {terms.length ? (
            <div className="d-grid gap-2">
              {terms.map((tm) => (
                <div key={tm.id} className="d-flex flex-wrap justify-content-between align-items-center gap-2 p-2 rounded-3 border bg-white">
                  <div>
                    <div className="fw-semibold text-dark d-inline-flex align-items-center gap-2">
                      <span>{tm.name}</span>
                      {tm.is_current ? (
                        <span className="badge rounded-pill bg-success-subtle text-success" style={{ fontSize: 10.5 }}>Current</span>
                      ) : null}
                    </div>
                    <div className="text-muted" style={{ fontSize: 11.5 }}>
                      {formatPrettyDate(tm.start_date)} → {formatPrettyDate(tm.end_date)}
                    </div>
                  </div>

                  {canManage ? (
                    <div className="d-inline-flex gap-1">
                      {!tm.is_current ? (
                        <button type="button" className="btn btn-sm btn-outline-success py-0 px-2" onClick={() => setCurrentTerm(tm)}>
                          Set Current
                        </button>
                      ) : null}
                      <button type="button" className="btn btn-sm btn-outline-danger py-0 px-2" onClick={() => deleteTerm(tm.id)}>
                        <Trash2 size={12} />
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : (
            <div className="text-muted text-center py-3 border rounded-3 bg-light">
              No terms created for {year.name} yet.
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
