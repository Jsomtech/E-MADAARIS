// Teacher Assignments directory: KPI sparklines, status tabs, multi-filter table,
// branded Teacher Assignment inspector (Assignment, Profile, Activity) & bulk editor modal.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  AlertCircle, Award, Ban, BookOpen, Building2, Calendar, CalendarDays,
  CheckCircle2, ChevronLeft, ChevronRight, Clock, Eye, GraduationCap, Info,
  Loader2, Mail, MoreHorizontal, Pencil, Phone, Plus, Search, Shield, Star,
  Trash2, Users, X,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiDelete, apiPut } from '../../api/client.js';
import { invalidateOptionCache } from '../../components/EntityPage.jsx';
import { EmptyState, ErrorState, PageHeader, Spinner, dateOnly } from '../../components/ui/Basics.jsx';
import { ConfirmDialog, Modal } from '../../components/ui/Modal.jsx';

function initialsOf(name) {
  return String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

function assignmentStatusMeta(status) {
  switch (status) {
    case 'assigned':
      return { label: 'Assigned', dot: '#16a34a', bg: '#dcfce7', color: '#15803d', icon: CheckCircle2 };
    case 'partial':
      return { label: 'Partially', dot: '#2563eb', bg: '#dbeafe', color: '#1d4ed8', icon: Clock };
    default:
      return { label: 'Unassigned', dot: '#475569', bg: '#f1f5f9', color: '#475569', icon: AlertCircle };
  }
}

function formatPrettyDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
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

function TeacherAvatar({ teacher, size = 36, ring = false }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [teacher?.avatar_url]);
  if (teacher?.avatar_url && !broken) {
    return (
      <img
        src={teacher.avatar_url}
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
      {initialsOf(teacher?.full_name)}
    </span>
  );
}

export default function TeacherAssignmentsPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { activeColors, school } = useTenant();

  const canView = can('teachers.view') || can('timetable.view');
  const canManage = can('teachers.edit') || can('teachers.create') || can('teachers.manage') || can('school.edit');

  const brandColor = activeColors?.primaryColor || '#5b3df5';
  const accentColor = activeColors?.accentColor || activeColors?.secondaryColor || '#4338ca';
  const schoolName = school?.school_name || 'School';

  const [tab, setTab] = useState('all'); // 'all' | 'assigned' | 'unassigned'
  const [draftQ, setDraftQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const [selectedTeacherId, setSelectedTeacherId] = useState(null);
  const [detailClosed, setDetailClosed] = useState(false);
  const [drawerTab, setDrawerTab] = useState('assignment'); // 'assignment' | 'profile' | 'activity'
  const [openMenuId, setOpenMenuId] = useState(null);
  const menuRef = useRef(null);

  const [assignModal, setAssignModal] = useState({ open: false, teacher: null });
  const [viewTeacher, setViewTeacher] = useState(null);
  const [unassignTarget, setUnassignTarget] = useState(null);
  const [unassignBusy, setUnassignBusy] = useState(false);

  useEffect(() => {
    const close = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) setOpenMenuId(null);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      setAppliedQ((prev) => (prev === draftQ.trim() ? prev : draftQ.trim()));
      setPage(1);
    }, 280);
    return () => clearTimeout(id);
  }, [draftQ]);

  const queryParams = useMemo(() => ({
    page,
    pageSize,
    tab,
    department_id: deptFilter || undefined,
    class_id: classFilter || undefined,
    subject_id: subjectFilter || undefined,
    q: appliedQ || undefined,
  }), [page, pageSize, tab, deptFilter, classFilter, subjectFilter, appliedQ]);

  const directory = useApi('/school/teacher-assignments/directory', queryParams, canView);
  const rows = useMemo(() => directory.data || [], [directory.data]);
  const total = directory.total ?? rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pages);
  const from = total ? (safePage - 1) * pageSize + 1 : 0;
  const to = total ? Math.min(safePage * pageSize, total) : 0;

  const departments = directory.meta?.departments || [];
  const classes = directory.meta?.classes || [];
  const subjects = directory.meta?.subjects || [];
  const currentYear = directory.meta?.currentYear || null;

  const stats = directory.meta?.stats || {
    totalTeachers: total || 0,
    assignedTeachers: rows.filter((r) => r.assignment_status !== 'unassigned').length,
    unassignedTeachers: rows.filter((r) => r.assignment_status === 'unassigned').length,
    classesAssigned: 0,
    subjectsCovered: 0,
    unassignedClasses: classes.length,
    homeroomCount: 0,
    totalAssignments: 0,
  };

  const selectedTeacher = useMemo(() => {
    if (detailClosed) return null;
    return rows.find((r) => r.school_user_id === selectedTeacherId) || rows[0] || null;
  }, [detailClosed, rows, selectedTeacherId]);

  const reloadAll = useCallback(() => {
    invalidateOptionCache();
    directory.reload();
  }, [directory]);

  const narrowed = Boolean(appliedQ || deptFilter || classFilter || subjectFilter || tab !== 'all');

  const resetFilters = () => {
    setDraftQ('');
    setAppliedQ('');
    setDeptFilter('');
    setClassFilter('');
    setSubjectFilter('');
    setTab('all');
    setPage(1);
  };

  const confirmUnassign = async () => {
    if (!unassignTarget) return;
    setUnassignBusy(true);
    try {
      await apiDelete(`/school/teacher-assignments/teacher/${unassignTarget.school_user_id}`);
      toast.success(`Cleared all assignments for ${unassignTarget.full_name}.`);
      setUnassignTarget(null);
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setUnassignBusy(false);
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
        <PageHeader title={t('modules.teacher-assignments', { defaultValue: 'Teacher Assignments' })} />
        <div className="card-soft">
          <EmptyState title={t('teachers.noPermAssign', { defaultValue: 'Viewing teacher assignments requires teachers.view or timetable.view permission.' })} />
        </div>
      </>
    );
  }

  const kpis = [
    {
      label: t('teachers.totalTeachers', { defaultValue: 'Total Teachers' }),
      value: stats.totalTeachers ?? 0,
      sub: `${stats.assignedTeachers ?? 0} assigned`,
      icon: Users,
      tint: '#f0f7ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C25,22 50,15 75,18 C100,21 120,10 140,6',
    },
    {
      label: t('teachers.classesAssigned', { defaultValue: 'Classes Assigned' }),
      value: stats.classesAssigned ?? 0,
      sub: `${stats.homeroomCount ?? 0} homeroom`,
      icon: GraduationCap,
      tint: '#f0fdf4',
      iconBg: '#dcfce7',
      color: '#16a34a',
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,8',
    },
    {
      label: t('teachers.subjectsCovered', { defaultValue: 'Subjects Covered' }),
      value: stats.subjectsCovered ?? 0,
      sub: `${stats.totalAssignments ?? 0} links`,
      icon: BookOpen,
      tint: '#f5f3ff',
      iconBg: '#ede9fe',
      color: '#7c3aed',
      spark: 'M0,25 C30,24 55,16 82,19 C108,22 122,12 140,9',
    },
    {
      label: t('teachers.unassignedClasses', { defaultValue: 'Unassigned Classes' }),
      value: stats.unassignedClasses ?? 0,
      sub: `${stats.unassignedTeachers ?? 0} teachers free`,
      icon: Calendar,
      tint: '#fffaf0',
      iconBg: '#fef3c7',
      color: '#d97706',
      spark: 'M0,22 C28,18 55,20 82,25 C106,27 122,16 140,19',
    },
  ];

  const pillTabs = [
    { key: 'all', label: `All Teachers (${stats.totalTeachers ?? 0})`, icon: Users, dot: null },
    { key: 'assigned', label: `Assigned (${stats.assignedTeachers ?? 0})`, dot: '#16a34a' },
    { key: 'unassigned', label: `Unassigned (${stats.unassignedTeachers ?? 0})`, dot: '#dc2626' },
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
            <h1 className="h4 fw-bold mb-0 text-dark">
              {t('modules.teacher-assignments', { defaultValue: 'Teacher Assignments' })}
            </h1>
            <div className="small text-muted">
              {t('teachers.assignSubtitle', { defaultValue: 'Assign teachers to classes and manage their subjects' })}
            </div>
          </div>
        </div>

        {canManage ? (
          <button
            type="button"
            className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
            style={{ background: brandColor, borderColor: brandColor }}
            onClick={() => setAssignModal({ open: true, teacher: selectedTeacher || rows[0] || null })}
          >
            <Plus size={15} /> {t('teachers.assignTeacher', { defaultValue: 'Assign Teacher' })}
          </button>
        ) : null}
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
                <Spark idPrefix="ta" color={k.color} path={k.spark} />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── ROW 2: PILL TABS + DROPDOWN FILTERS + WORKSPACE ── */}
      <div className="row g-3 align-items-start">
        <div className={selectedTeacher ? 'col-12 col-xl-8' : 'col-12'}>
          <div className="card-soft rounded-4 p-3 bg-white">
            {/* Combined Filter Bar matching Mockup */}
            <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pb-3 mb-2 border-bottom">
              <div className="d-flex flex-wrap gap-1">
                {pillTabs.map((tb) => {
                  const active = tab === tb.key;
                  const Icon = tb.icon;
                  return (
                    <button
                      key={tb.key}
                      type="button"
                      onClick={() => { setTab(tb.key); setPage(1); }}
                      className={`btn btn-sm rounded-3 px-3 py-2 d-inline-flex align-items-center gap-2 fw-semibold ${
                        active ? 'text-white' : 'btn-light border text-dark'
                      }`}
                      style={active ? { background: brandColor, borderColor: brandColor } : undefined}
                    >
                      {Icon ? (
                        <Icon size={13} />
                      ) : (
                        <span
                          className="rounded-circle d-inline-block"
                          style={{ width: 7, height: 7, background: active ? '#ffffff' : tb.dot }}
                        />
                      )}
                      <span>{tb.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="d-flex flex-wrap align-items-center gap-2">
                <div className="input-group input-group-sm" style={{ width: 170 }}>
                  <span className="input-group-text bg-white text-muted"><Search size={13} /></span>
                  <input
                    className="form-control"
                    placeholder="Search teacher..."
                    value={draftQ}
                    onChange={(e) => setDraftQ(e.target.value)}
                  />
                </div>

                <select
                  className="form-select form-select-sm"
                  style={{ width: 138 }}
                  value={deptFilter}
                  onChange={(e) => { setDeptFilter(e.target.value); setPage(1); }}
                >
                  <option value="">All Departments</option>
                  {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                  <option value="unassigned">Unassigned</option>
                </select>

                <select
                  className="form-select form-select-sm"
                  style={{ width: 118 }}
                  value={classFilter}
                  onChange={(e) => { setClassFilter(e.target.value); setPage(1); }}
                >
                  <option value="">All Classes</option>
                  {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>

                <select
                  className="form-select form-select-sm"
                  style={{ width: 125 }}
                  value={subjectFilter}
                  onChange={(e) => { setSubjectFilter(e.target.value); setPage(1); }}
                >
                  <option value="">All Subjects</option>
                  {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>

                {narrowed ? (
                  <button type="button" className="btn btn-sm btn-light border rounded-3 px-2 fw-medium" onClick={resetFilters}>
                    Reset
                  </button>
                ) : null}
              </div>
            </div>

            {directory.error ? <ErrorState error={directory.error} onRetry={reloadAll} /> : null}
            {directory.loading && !directory.data ? <Spinner /> : null}

            {!directory.loading && !rows.length ? (
              <EmptyState
                icon={Users}
                title={t('teachers.noAssignmentsMatch', { defaultValue: 'No teachers match this filter' })}
                hint={t('teachers.assignEmptyHint', { defaultValue: 'Use "+ Assign Teacher" to assign classes, subjects, or homeroom responsibilities to a teacher.' })}
              />
            ) : (
              <div className="table-responsive" ref={menuRef}>
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="table-light text-muted">
                    <tr>
                      <th style={{ width: 34 }}>#</th>
                      <th>Teacher</th>
                      <th>Department</th>
                      <th>Assigned Classes</th>
                      <th>Subjects</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row, idx) => {
                      const sm = assignmentStatusMeta(row.assignment_status);
                      const isSel = selectedTeacher?.school_user_id === row.school_user_id;
                      const classText = row.classes.length ? row.classes.map((c) => c.name).join(', ') : '—';
                      const subjectText = row.subjects.length
                        ? row.subjects.map((s) => s.name).join(', ')
                        : (row.is_homeroom ? 'Homeroom' : '—');
                      return (
                        <tr
                          key={row.school_user_id}
                          onClick={() => { setSelectedTeacherId(row.school_user_id); setDetailClosed(false); }}
                          className={isSel ? 'table-active' : ''}
                          style={{ cursor: 'pointer' }}
                        >
                          <td className="text-muted tabular-nums">{(safePage - 1) * pageSize + idx + 1}</td>
                          <td>
                            <div className="d-flex align-items-center gap-2">
                              <TeacherAvatar teacher={row} size={34} />
                              <div className="min-width-0">
                                <div className="fw-semibold text-dark text-truncate d-flex align-items-center gap-1" style={{ maxWidth: 165 }}>
                                  <span>{row.full_name}</span>
                                  {row.is_homeroom ? <Star size={11} fill="#eab308" color="#eab308" title="Homeroom Teacher" /> : null}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td>
                            {row.department_name ? (
                              <span className="badge rounded-pill px-2 py-1 fw-medium" style={{ background: '#eff6ff', color: '#1d4ed8', fontSize: 11 }}>
                                {row.department_name}
                              </span>
                            ) : (
                              <span className="text-muted" style={{ fontSize: 11.5 }}>Unassigned</span>
                            )}
                          </td>
                          <td>
                            <span className="text-dark fw-medium text-truncate d-inline-block" style={{ maxWidth: 160 }} title={classText}>
                              {classText}
                            </span>
                          </td>
                          <td>
                            <span className="text-muted text-truncate d-inline-block" style={{ maxWidth: 150 }} title={subjectText}>
                              {subjectText}
                            </span>
                          </td>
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
                                title="Inspect assignment"
                                onClick={() => { setSelectedTeacherId(row.school_user_id); setDetailClosed(false); }}
                              >
                                <Eye size={13} />
                              </button>
                              {canManage ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                  title="Edit assignments"
                                  onClick={() => { setOpenMenuId(null); setAssignModal({ open: true, teacher: row }); }}
                                >
                                  <Pencil size={13} />
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                aria-label="More assignment actions"
                                onClick={() => setOpenMenuId((c) => (c === row.school_user_id ? null : row.school_user_id))}
                              >
                                <MoreHorizontal size={13} />
                              </button>
                            </div>

                            {openMenuId === row.school_user_id ? (
                              <div className="dropdown-menu dropdown-menu-end show shadow border rounded-3 p-1" style={{ position: 'absolute', right: 0, zIndex: 1060, minWidth: 195 }}>
                                {canManage ? (
                                  <button
                                    type="button"
                                    className="dropdown-item rounded-2 small py-2"
                                    onClick={() => { setOpenMenuId(null); setAssignModal({ open: true, teacher: row }); }}
                                  >
                                    <Pencil size={13} className="me-2" /> Edit Assignment
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  className="dropdown-item rounded-2 small py-2"
                                  onClick={() => { setOpenMenuId(null); setViewTeacher(row); }}
                                >
                                  <Eye size={13} className="me-2" /> View Full Profile
                                </button>
                                {canManage && row.assignments.length > 0 ? (
                                  <>
                                    <hr className="dropdown-divider my-1" />
                                    <button
                                      type="button"
                                      className="dropdown-item rounded-2 small py-2 text-danger"
                                      onClick={() => { setOpenMenuId(null); setUnassignTarget(row); }}
                                    >
                                      <Ban size={13} className="me-2" /> Unassign All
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
                Showing {from}–{to} of {total} teachers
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

        {/* ── RIGHT PANEL: BRANDED TEACHER ASSIGNMENT INSPECTOR ── */}
        {selectedTeacher ? (
          <div className="col-12 col-xl-4">
            <TeacherInspectorDrawer
              teacher={selectedTeacher}
              currentYear={currentYear}
              brandColor={brandColor}
              accentColor={accentColor}
              schoolName={schoolName}
              tab={drawerTab}
              setTab={setDrawerTab}
              canManage={canManage}
              onClose={() => { setSelectedTeacherId(null); setDetailClosed(true); }}
              onEditAssignment={() => setAssignModal({ open: true, teacher: selectedTeacher })}
              onViewProfile={() => setViewTeacher(selectedTeacher)}
              onUnassign={() => setUnassignTarget(selectedTeacher)}
            />
          </div>
        ) : null}
      </div>

      {/* ── MODALS ── */}
      <AssignTeacherModal
        open={assignModal.open}
        initialTeacher={assignModal.teacher}
        teachers={directory.meta?.allTeachers || rows}
        classes={classes}
        subjects={subjects}
        brandColor={brandColor}
        onClose={() => setAssignModal({ open: false, teacher: null })}
        onSaved={() => { setAssignModal({ open: false, teacher: null }); reloadAll(); }}
      />

      <FullAssignmentModal
        teacher={viewTeacher}
        currentYear={currentYear}
        onClose={() => setViewTeacher(null)}
      />

      <ConfirmDialog
        open={Boolean(unassignTarget)}
        title="Unassign Teacher"
        message={unassignTarget
          ? `Remove all ${unassignTarget.assignments.length} class & subject assignments for ${unassignTarget.full_name}?`
          : ''}
        busy={unassignBusy}
        onClose={() => setUnassignTarget(null)}
        onConfirm={confirmUnassign}
      />
    </div>
  );
}

// ── Right-hand Teacher Assignment Inspector Card ──────────────────────────────
function TeacherInspectorDrawer({
  teacher, currentYear, brandColor, accentColor, schoolName,
  tab, setTab, canManage, onClose, onEditAssignment, onViewProfile, onUnassign,
}) {
  const sm = assignmentStatusMeta(teacher.assignment_status);
  const deptLabel = teacher.department_name || schoolName;
  const classNames = teacher.classes.map((c) => c.name).join(', ') || 'None assigned';
  const subjectNames = teacher.subjects.map((s) => s.name).join(', ') || (teacher.is_homeroom ? 'Homeroom only' : 'None assigned');

  return (
    <div className="card-soft rounded-4 overflow-hidden bg-white p-0">
      {/* Branded Gradient Banner Header */}
      <div
        className="p-3 p-lg-4 text-white position-relative"
        style={{ background: `linear-gradient(135deg, ${brandColor} 0%, ${accentColor} 100%)` }}
      >
        <div className="d-flex justify-content-between align-items-center mb-2">
          <button
            type="button"
            className="btn btn-sm rounded-circle p-1 text-white"
            style={{ background: 'rgba(255,255,255,0.18)', border: 'none' }}
            onClick={onClose}
            aria-label="Close assignment details"
          >
            <X size={13} />
          </button>
          <span
            className="badge bg-white rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-semibold shadow-xs"
            style={{ color: sm.color, fontSize: 11 }}
          >
            <span className="rounded-circle d-inline-block" style={{ width: 6, height: 6, background: sm.dot }} />
            {sm.label}
          </span>
        </div>

        <div className="d-flex align-items-center gap-3">
          <TeacherAvatar teacher={teacher} size={62} ring />
          <div className="min-width-0">
            <div className="fw-bold fs-6 text-white text-truncate">{teacher.full_name}</div>
            <div className="small" style={{ color: 'rgba(255,255,255,0.88)' }}>
              {teacher.job_title || 'Teacher'} · {deptLabel}
            </div>
          </div>
        </div>
      </div>

      {/* Sub-Tabs: Assignment | Profile | Activity */}
      <div className="px-3 pt-2 border-bottom d-flex justify-content-between">
        {[
          { key: 'assignment', label: 'Assignment', icon: Users },
          { key: 'profile', label: 'Profile', icon: Award },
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
        {tab === 'assignment' ? (
          <>
            <div>
              <div className="fw-bold text-dark mb-2">Current Assignment</div>
              <div className="d-grid gap-2">
                <div className="d-flex justify-content-between gap-2">
                  <span className="text-muted d-inline-flex align-items-center gap-1"><GraduationCap size={13} /> Classes:</span>
                  <span className="fw-semibold text-dark text-end">{classNames}</span>
                </div>
                <div className="d-flex justify-content-between gap-2">
                  <span className="text-muted d-inline-flex align-items-center gap-1"><BookOpen size={13} /> Subjects:</span>
                  <span className="fw-semibold text-dark text-end">{subjectNames}</span>
                </div>
                <div className="d-flex justify-content-between gap-2">
                  <span className="text-muted d-inline-flex align-items-center gap-1"><Calendar size={13} /> Academic Year:</span>
                  <span className="fw-semibold text-dark text-end">{currentYear?.name || 'Not set'}</span>
                </div>
                <div className="d-flex justify-content-between gap-2">
                  <span className="text-muted d-inline-flex align-items-center gap-1"><CalendarDays size={13} /> Assigned On:</span>
                  <span className="fw-semibold text-dark text-end">{formatPrettyDate(teacher.assigned_at)}</span>
                </div>
              </div>
            </div>

            {teacher.assignments.length ? (
              <div className="d-flex flex-wrap gap-1">
                {teacher.assignments.map((a) => (
                  <span key={a.id} className="badge rounded-pill bg-light text-dark border fw-medium px-2 py-1" style={{ fontSize: 11 }}>
                    {a.class_name || 'Class'}{a.subject_name ? ` · ${a.subject_name}` : ''}{a.is_homeroom ? ' ★' : ''}
                  </span>
                ))}
              </div>
            ) : null}

            <div
              className="rounded-3 p-3 d-flex align-items-start gap-2"
              style={{
                background: teacher.assignments.length ? '#eff6ff' : '#fffbeb',
                border: `1px solid ${teacher.assignments.length ? '#bfdbfe' : '#fde68a'}`,
                color: teacher.assignments.length ? '#1d4ed8' : '#b45309',
              }}
            >
              <Info size={16} className="flex-shrink-0 mt-1" />
              <div style={{ fontSize: 12 }}>
                {teacher.assignments.length
                  ? `This teacher is assigned to ${teacher.classes.length} class${teacher.classes.length === 1 ? '' : 'es'} for ${currentYear?.name || 'the current academic year'}.`
                  : 'No classes or subjects have been assigned to this teacher yet.'}
              </div>
            </div>
          </>
        ) : null}

        {tab === 'profile' ? (
          <div className="d-grid gap-2">
            <div className="d-flex align-items-center gap-2 text-dark">
              <Mail size={14} className="text-muted" />
              <span className="text-truncate">{teacher.email || '—'}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <Phone size={14} className="text-muted" />
              <span>{teacher.phone || '—'}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <Building2 size={14} className="text-muted" />
              <span>{teacher.department_name || 'No department'}</span>
            </div>
            <div className="d-flex align-items-center gap-2 text-dark">
              <Shield size={14} className="text-muted" />
              <span>{(teacher.roles || []).join(', ') || 'teacher'}</span>
            </div>
          </div>
        ) : null}

        {tab === 'activity' ? (
          <div className="d-grid gap-2">
            <div className="row g-2 text-center">
              <div className="col-6">
                <div className="rounded-3 bg-light border p-2">
                  <div className="fw-bold fs-6 text-dark tabular-nums">{teacher.weekly_lessons ?? 0}</div>
                  <div className="text-muted" style={{ fontSize: 11 }}>Timetable Lessons / Wk</div>
                </div>
              </div>
              <div className="col-6">
                <div className="rounded-3 bg-light border p-2">
                  <div className="fw-bold fs-6 text-dark tabular-nums">{teacher.assignments.length}</div>
                  <div className="text-muted" style={{ fontSize: 11 }}>Assignment Pairs</div>
                </div>
              </div>
            </div>
            <div className="d-flex justify-content-between pt-1">
              <span className="text-muted">Latest Assignment</span>
              <span className="fw-medium">{formatPrettyDate(teacher.assigned_at)}</span>
            </div>
          </div>
        ) : null}

        {/* Quick Actions Footer matching Mockup (2 side-by-side + 1 full width) */}
        <div className="border-top pt-3">
          <div className="fw-bold text-dark mb-2">Quick Actions</div>
          <div className="row g-2">
            <div className="col-6">
              <button
                type="button"
                className="btn btn-sm w-100 rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                style={{ background: '#f5f3ff', color: brandColor, border: '1px solid #ede9fe' }}
                disabled={!canManage}
                onClick={onEditAssignment}
              >
                <Pencil size={13} /> Edit Assignment
              </button>
            </div>
            <div className="col-6">
              <button
                type="button"
                className="btn btn-sm w-100 rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-1 btn-light border"
                onClick={onViewProfile}
              >
                <Eye size={13} /> View Profile
              </button>
            </div>
            {canManage ? (
              <div className="col-12">
                {teacher.assignments.length > 0 ? (
                  <button
                    type="button"
                    className="btn btn-sm w-100 rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                    style={{ background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' }}
                    onClick={onUnassign}
                  >
                    <Ban size={13} /> Unassign
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm w-100 rounded-3 py-2 fw-semibold text-white d-inline-flex align-items-center justify-content-center gap-1"
                    style={{ background: brandColor, borderColor: brandColor }}
                    onClick={onEditAssignment}
                  >
                    <Plus size={13} /> Assign Classes & Subjects
                  </button>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Assign / Edit Teacher Classes & Subjects Modal ────────────────────────────
function groupTeacherAssignmentsByClass(assignments = [], classes = []) {
  const byClass = new Map();
  for (const a of assignments) {
    if (!a.class_id) continue;
    const entry = byClass.get(a.class_id) || {
      class_id: a.class_id,
      subject_ids: [],
      is_homeroom: false,
      query: '',
    };
    if (a.subject_id && !entry.subject_ids.includes(a.subject_id)) {
      entry.subject_ids.push(a.subject_id);
    }
    if (a.is_homeroom) entry.is_homeroom = true;
    byClass.set(a.class_id, entry);
  }
  if (byClass.size > 0) return Array.from(byClass.values());
  return [{ class_id: classes[0]?.id || '', subject_ids: [], is_homeroom: false, query: '' }];
}

function AssignTeacherModal({ open, initialTeacher, teachers, classes, subjects, brandColor, onClose, onSaved }) {
  const [teacherId, setTeacherId] = useState('');
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const t = initialTeacher || teachers[0] || null;
    const id = t?.school_user_id || '';
    setTeacherId(id);
    setRows(groupTeacherAssignmentsByClass(t?.assignments || [], classes));
  }, [open, initialTeacher, teachers, classes]);

  const handleTeacherChange = (nextId) => {
    setTeacherId(nextId);
    const match = teachers.find((t) => t.school_user_id === nextId);
    setRows(groupTeacherAssignmentsByClass(match?.assignments || [], classes));
  };

  const addRow = () => {
    const usedIds = new Set(rows.map((r) => r.class_id));
    const nextClass = classes.find((c) => !usedIds.has(c.id)) || classes[0];
    setRows((prev) => [...prev, { class_id: nextClass?.id || '', subject_ids: [], is_homeroom: false, query: '' }]);
  };

  const updateRow = (idx, patch) => {
    setRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const toggleRowSubject = (idx, subjectId) => {
    setRows((prev) => prev.map((r, i) => {
      if (i !== idx) return r;
      const exists = r.subject_ids.includes(subjectId);
      return {
        ...r,
        subject_ids: exists
          ? r.subject_ids.filter((id) => id !== subjectId)
          : [...r.subject_ids, subjectId],
      };
    }));
  };

  const selectAllRowSubjects = (idx, visibleIds) => {
    setRows((prev) => prev.map((r, i) => (i === idx
      ? { ...r, subject_ids: Array.from(new Set([...r.subject_ids, ...visibleIds])) }
      : r)));
  };

  const removeRow = (idx) => {
    setRows((prev) => prev.filter((_, i) => i !== idx));
  };

  const totalPairsCount = useMemo(
    () => rows.reduce((sum, r) => {
      if (!r.class_id) return sum;
      if (r.subject_ids.length > 0) return sum + r.subject_ids.length;
      return r.is_homeroom ? sum + 1 : sum;
    }, 0),
    [rows],
  );

  const submit = async (e) => {
    e.preventDefault();
    if (!teacherId) {
      toast.error('Choose a teacher first.');
      return;
    }

    const activeRows = rows.filter((r) => r.class_id);
    const incompleteRow = activeRows.find((r) => r.subject_ids.length === 0 && !r.is_homeroom);
    if (incompleteRow) {
      toast.error('For each class, select at least one subject or check Homeroom.');
      return;
    }

    const valid = [];
    for (const r of activeRows) {
      if (r.subject_ids.length > 0) {
        for (const sid of r.subject_ids) {
          valid.push({
            class_id: r.class_id,
            subject_id: sid,
            is_homeroom: Boolean(r.is_homeroom),
          });
        }
      } else if (r.is_homeroom) {
        valid.push({
          class_id: r.class_id,
          subject_id: null,
          is_homeroom: true,
        });
      }
    }

    setBusy(true);
    try {
      await apiPut(`/school/teacher-assignments/teacher/${teacherId}`, { assignments: valid });
      toast.success('Teacher assignments saved.');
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
      icon={Users}
      title="Assign Teacher to Classes & Subjects"
      subtitle="Select the teacher, pick classes, and check one or multiple subjects for each class."
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button
            type="submit"
            form="assign-teacher-form"
            className="btn text-white fw-semibold d-inline-flex align-items-center gap-1"
            style={{ background: brandColor, borderColor: brandColor }}
            disabled={busy || !teacherId}
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : null}
            {` Save Assignments${totalPairsCount > 0 ? ` (${totalPairsCount})` : ''}`}
          </button>
        </>
      )}
    >
      <form id="assign-teacher-form" className="d-grid gap-3 small" onSubmit={submit}>
        <div>
          <label className="form-label fw-semibold">Teacher *</label>
          <select className="form-select" value={teacherId} onChange={(e) => handleTeacherChange(e.target.value)} required>
            <option value="">Choose a teacher...</option>
            {teachers.map((t) => (
              <option key={t.school_user_id} value={t.school_user_id}>
                {t.full_name}{t.department_name ? ` · ${t.department_name}` : ''}
              </option>
            ))}
          </select>
        </div>

        <div>
          <div className="d-flex justify-content-between align-items-center mb-2">
            <span className="fw-semibold text-dark">Classes &amp; Subjects ({rows.length} class{rows.length === 1 ? '' : 'es'})</span>
            <button type="button" className="btn btn-sm btn-light border fw-semibold d-inline-flex align-items-center gap-1" onClick={addRow}>
              <Plus size={13} /> Add Class
            </button>
          </div>

          <div className="d-grid gap-3">
            {rows.map((r, idx) => {
              const q = String(r.query || '').trim().toLowerCase();
              const visibleSubjects = q
                ? subjects.filter((s) => `${s.name} ${s.code || ''}`.toLowerCase().includes(q))
                : subjects;
              return (
                <div key={idx} className="subj-pick-box p-3 d-grid gap-2">
                  <div className="row g-2 align-items-center">
                    <div className="col-sm-7">
                      <select
                        className="form-select form-select-sm fw-semibold"
                        value={r.class_id}
                        onChange={(e) => updateRow(idx, { class_id: e.target.value })}
                        required
                      >
                        <option value="">Select class...</option>
                        {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </div>
                    <div className="col-sm-4">
                      <label className="form-check mb-0">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          checked={r.is_homeroom}
                          onChange={(e) => updateRow(idx, { is_homeroom: e.target.checked })}
                        />
                        <span className="form-check-label fw-medium">Homeroom Teacher</span>
                      </label>
                    </div>
                    <div className="col-sm-1 text-end">
                      <button type="button" className="btn btn-sm btn-link text-danger p-0" title="Remove class" onClick={() => removeRow(idx)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>

                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-2 border-top">
                    <div className="d-flex align-items-center gap-2">
                      <span className="fw-semibold">Subjects for this class</span>
                      <span className="badge text-bg-primary">{r.subject_ids.length} selected</span>
                    </div>
                    <div className="d-flex align-items-center gap-1">
                      {subjects.length > 6 && (
                        <input
                          type="text"
                          className="form-control form-control-sm"
                          style={{ width: 150 }}
                          placeholder="Filter subjects…"
                          value={r.query || ''}
                          onChange={(e) => updateRow(idx, { query: e.target.value })}
                        />
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary py-0 px-2"
                        disabled={visibleSubjects.length === 0}
                        onClick={() => selectAllRowSubjects(idx, visibleSubjects.map((s) => s.id))}
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary py-0 px-2"
                        disabled={r.subject_ids.length === 0}
                        onClick={() => updateRow(idx, { subject_ids: [] })}
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  {subjects.length === 0 ? (
                    <div className="text-muted small py-2">No subjects found in catalog. Create subjects first.</div>
                  ) : visibleSubjects.length === 0 ? (
                    <div className="text-muted small py-2">No subjects match &ldquo;{r.query}&rdquo;.</div>
                  ) : (
                    <div className="row g-2" style={{ maxHeight: 190, overflowY: 'auto' }}>
                      {visibleSubjects.map((s) => {
                        const checked = r.subject_ids.includes(s.id);
                        return (
                          <div key={s.id} className="col-6 col-md-4">
                            <label
                              className={`subj-pick-item d-flex align-items-center gap-2 p-2 ${checked ? 'is-selected' : ''}`}
                              style={{ cursor: 'pointer' }}
                            >
                              <input
                                type="checkbox"
                                className="form-check-input mt-0 flex-shrink-0"
                                checked={checked}
                                onChange={() => toggleRowSubject(idx, s.id)}
                              />
                              <span className="text-truncate fw-medium">{s.name}</span>
                            </label>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {!rows.length ? (
              <div className="text-muted text-center py-3 border rounded-3 bg-light">
                No class/subject rows selected — saving will unassign this teacher.
              </div>
            ) : null}
          </div>
        </div>
      </form>
    </Modal>
  );
}

// ── Full Teacher Assignment & Schedule Modal ──────────────────────────────────
function FullAssignmentModal({ teacher, currentYear, onClose }) {
  if (!teacher) return null;
  const sm = assignmentStatusMeta(teacher.assignment_status);
  return (
    <Modal
      open={Boolean(teacher)}
      size="lg"
      icon={Users}
      title={teacher.full_name}
      subtitle={`${teacher.job_title || 'Teacher'}${teacher.department_name ? ` · ${teacher.department_name}` : ''}`}
      onClose={onClose}
      footer={<button type="button" className="btn btn-outline-secondary" onClick={onClose}>Close</button>}
    >
      <div className="d-grid gap-3 small">
        <div className="d-flex justify-content-between align-items-center p-3 rounded-4 border bg-light">
          <div className="d-flex align-items-center gap-3">
            <TeacherAvatar teacher={teacher} size={52} />
            <div>
              <div className="fw-bold fs-6 text-dark">{teacher.full_name}</div>
              <div className="text-muted">{teacher.email || teacher.phone || '—'}</div>
            </div>
          </div>
          <span className="badge rounded-pill px-3 py-2 fw-semibold" style={{ background: sm.bg, color: sm.color }}>{sm.label}</span>
        </div>

        <div className="row g-2">
          <div className="col-sm-4"><div className="text-muted">Academic Year</div><div className="fw-semibold">{currentYear?.name || 'Not set'}</div></div>
          <div className="col-sm-4"><div className="text-muted">Weekly Timetable Lessons</div><div className="fw-semibold">{teacher.weekly_lessons ?? 0}</div></div>
          <div className="col-sm-4"><div className="text-muted">Last Assigned</div><div className="fw-semibold">{dateOnly(teacher.assigned_at)}</div></div>
        </div>

        <div>
          <div className="fw-bold mb-2">Class & Subject Assignments ({teacher.assignments.length})</div>
          {teacher.assignments.length ? (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0">
                <thead className="table-light">
                  <tr>
                    <th>Class</th>
                    <th>Subject</th>
                    <th>Homeroom</th>
                    <th>Assigned</th>
                  </tr>
                </thead>
                <tbody>
                  {teacher.assignments.map((a) => (
                    <tr key={a.id}>
                      <td className="fw-semibold">{a.class_name || '—'}</td>
                      <td>{a.subject_name || 'Homeroom Duty'}</td>
                      <td>{a.is_homeroom ? 'Yes ★' : 'No'}</td>
                      <td>{dateOnly(a.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-muted">No classes or subjects assigned.</div>
          )}
        </div>
      </div>
    </Modal>
  );
}
