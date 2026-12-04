import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, BookOpen, Calendar, CheckCircle2, ChevronLeft,
  ChevronRight, Download, Eye, GraduationCap, Home, Info,
  Layers, Pencil, Plus, Search, Settings, Star, Trash2, Upload, Users,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { apiDelete, apiPatch, downloadFile } from '../../api/client.js';
import { ConfirmDialog } from '../../components/ui/Modal.jsx';
import { ErrorState, Spinner } from '../../components/ui/Basics.jsx';
import {
  AssignClassSubjectsModal,
  CategoryManagerModal,
  EditClassSubjectModal,
  ImportSubjectsModal,
  SubjectDetailModal,
  SubjectFormModal,
  categoryBadgeStyle,
} from '../../components/subjects/SubjectWorkspaceModals.jsx';

const PAGE_SIZE = 10;

export default function SubjectsManagementPage() {
  const { can } = useAuth();
  const canManage = can('students.manage') || can('students.create') || can('students.edit') || can('timetable.manage') || can('school.edit');

  const wsReq = useApi('/school/subjects/workspace');
  const ws = wsReq.data;

  // Subjects table state
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Class Subjects panel filters
  const [csYearFilter, setCsYearFilter] = useState('');
  const [csClassFilter, setCsClassFilter] = useState('');
  const [csSectionFilter, setCsSectionFilter] = useState('');

  // Template dropdown + modals
  const [tplOpen, setTplOpen] = useState(false);
  const [subjectModal, setSubjectModal] = useState({ open: false, subject: null });
  const [detailModalId, setDetailModalId] = useState(null);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [editCsTarget, setEditCsTarget] = useState(null);
  const [importOpen, setImportOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [removeCsTarget, setRemoveCsTarget] = useState(null);
  const [removingCs, setRemovingCs] = useState(false);

  // Close template menu on outside click
  useEffect(() => {
    if (!tplOpen) return undefined;
    const close = () => setTplOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [tplOpen]);

  // Set default Class & Academic Year filters once workspace loads
  useEffect(() => {
    if (!ws) return;
    if (!csClassFilter && ws.classes?.length) setCsClassFilter(ws.classes[0].id);
    if (!csYearFilter && ws.defaultAcademicYearId) setCsYearFilter(ws.defaultAcademicYearId);
  }, [ws, csClassFilter, csYearFilter]);

  const categories = useMemo(() => ws?.categories || [], [ws?.categories]);
  const subjects = useMemo(() => ws?.subjects || [], [ws?.subjects]);
  const classSubjects = useMemo(() => ws?.classSubjects || [], [ws?.classSubjects]);
  const classes = useMemo(() => ws?.classes || [], [ws?.classes]);
  const sections = useMemo(() => ws?.sections || [], [ws?.sections]);
  const academicYears = useMemo(() => ws?.academicYears || [], [ws?.academicYears]);
  const teachers = useMemo(() => ws?.teachers || [], [ws?.teachers]);

  // Filtered + paginated subjects
  const filteredSubjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return subjects.filter((s) => {
      if (statusFilter !== 'all' && (s.status || 'active') !== statusFilter) return false;
      if (categoryFilter !== 'all') {
        const matchId = s.category_id === categoryFilter;
        const matchName = String(s.category_name || '').toLowerCase() === String(categoryFilter).toLowerCase();
        if (!matchId && !matchName) return false;
      }
      if (q) {
        const hay = `${s.name} ${s.code || ''} ${s.category_name || ''} ${s.description || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [subjects, searchQuery, statusFilter, categoryFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredSubjects.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedSubjects = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredSubjects.slice(start, start + PAGE_SIZE);
  }, [filteredSubjects, safePage]);

  useEffect(() => { setPage(1); }, [searchQuery, statusFilter, categoryFilter]);

  // Sections belonging to selected Class in Class Subjects panel
  const csAvailableSections = useMemo(
    () => sections.filter((s) => !csClassFilter || s.class_id === csClassFilter),
    [sections, csClassFilter],
  );

  // Filtered Class Subjects rows
  const filteredClassSubjects = useMemo(() => classSubjects.filter((cs) => {
    if (csClassFilter && cs.class_id !== csClassFilter) return false;
    if (ws?.schemaReady && csYearFilter && cs.academic_year_id && cs.academic_year_id !== csYearFilter) return false;
    if (ws?.schemaReady && csSectionFilter) {
      if (cs.section_id && cs.section_id !== csSectionFilter) return false;
    }
    return true;
  }), [classSubjects, csClassFilter, csYearFilter, csSectionFilter, ws?.schemaReady]);

  async function handleToggleSubjectStatus(subj) {
    if (!canManage) return;
    if (!ws?.schemaReady) {
      toast.info('Apply migration 0030_subjects_management.sql to toggle subject status.');
      return;
    }
    const nextStatus = (subj.status || 'active') === 'active' ? 'inactive' : 'active';
    try {
      await apiPatch(`/school/subjects/${subj.id}/status`, { status: nextStatus });
      toast.success(`"${subj.name}" marked ${nextStatus}.`);
      wsReq.refetch();
    } catch (err) {
      toast.error(err.message || 'Could not update subject status.');
    }
  }

  async function confirmDeleteSubject() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiDelete(`/school/subjects/${deleteTarget.id}`);
      toast.success(`Deleted subject "${deleteTarget.name}".`);
      setDeleteTarget(null);
      wsReq.refetch();
    } catch (err) {
      toast.error(err.message || 'Could not delete subject.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  async function confirmRemoveClassSubject() {
    if (!removeCsTarget) return;
    setRemovingCs(true);
    try {
      await apiDelete(`/school/subjects/class-subjects/${removeCsTarget.id}`);
      toast.success(`Removed "${removeCsTarget.subjects?.name || 'subject'}" from class.`);
      setRemoveCsTarget(null);
      wsReq.refetch();
    } catch (err) {
      toast.error(err.message || 'Could not remove assignment.');
    } finally {
      setRemovingCs(false);
    }
  }

  async function handleDownloadTemplate(fmt) {
    try {
      await downloadFile(`/school/subjects/template?format=${fmt}`, `E-MADAARIS_Subjects_Import_Template.${fmt}`);
      toast.success(`Downloaded ${fmt.toUpperCase()} Subjects template.`);
    } catch (err) {
      toast.error(err.message || 'Could not download template.');
    }
  }

  if (wsReq.loading && !ws) return <Spinner label="Loading Subjects Management…" />;
  if (wsReq.error) return <ErrorState error={wsReq.error} onRetry={wsReq.reload} />;

  const stats = ws?.stats || { totalSubjects: 0, assignedSubjects: 0, unassignedSubjects: 0, classesWithSubjects: 0, subjectCategories: 0 };
  const popular = ws?.popularSubjects || [];
  const selectedClassObj = classes.find((c) => c.id === csClassFilter);
  const selectedSectionObj = csAvailableSections.find((s) => s.id === csSectionFilter);
  const showFrom = filteredSubjects.length === 0 ? 0 : ((safePage - 1) * PAGE_SIZE) + 1;
  const showTo = Math.min(filteredSubjects.length, safePage * PAGE_SIZE);

  return (
    <div className="ttm-page">
      {/* Header + Breadcrumb */}
      <div className="ttm-topbar">
        <div className="ttm-title-wrap">
          <div className="ttm-title-icon"><BookOpen size={22} /></div>
          <div>
            <h1 className="ttm-title">Subjects Management</h1>
            <p className="ttm-subtitle">Manage subjects and assign them to classes.</p>
          </div>
        </div>
        <div className="ttm-breadcrumb">
          <Link to="/school" className="text-decoration-none text-muted d-inline-flex align-items-center"><Home size={14} /></Link>
          <span>/</span>
          <span>Academic Management</span>
          <span>/</span>
          <strong>Subjects</strong>
        </div>
      </div>

      {!ws?.schemaReady && (
        <div className="alert alert-warning d-flex align-items-start gap-2 mb-0 small">
          <AlertTriangle size={17} className="mt-1 flex-shrink-0" />
          <div>
            <strong>Database enhancement pending:</strong> Apply <code>supabase/migrations/0030_subjects_management.sql</code> to unlock configurable Subject Categories, Description/Status fields, and Section/Teacher assignments inside Class Subjects.
          </div>
        </div>
      )}

      {/* 4 Summary KPI Cards */}
      <div className="subj-kpi-grid">
        <div className="ttm-kpi-card ttm-kpi-blue">
          <div className="ttm-kpi-icon"><BookOpen size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.totalSubjects}</div>
            <div className="ttm-kpi-lbl">Total Subjects</div>
          </div>
        </div>
        <div className="ttm-kpi-card ttm-kpi-green">
          <div className="ttm-kpi-icon"><CheckCircle2 size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.assignedSubjects}</div>
            <div className="ttm-kpi-lbl">Assigned Subjects</div>
          </div>
        </div>
        <div className="ttm-kpi-card ttm-kpi-purple">
          <div className="ttm-kpi-icon"><Users size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.classesWithSubjects}</div>
            <div className="ttm-kpi-lbl">Classes with Subjects</div>
          </div>
        </div>
        <div
          className="ttm-kpi-card ttm-kpi-amber"
          role={canManage ? 'button' : undefined}
          onClick={() => canManage && setCatModalOpen(true)}
          title={canManage ? 'Click to configure subject categories' : undefined}
        >
          <div className="ttm-kpi-icon"><GraduationCap size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.subjectCategories}</div>
            <div className="ttm-kpi-lbl">Subject Categories</div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Grid: Subjects Catalog (Left) + Class Subjects (Right) */}
      <div className="subj-main-grid">
        {/* Left Card: Subjects Table */}
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title"><GraduationCap size={17} /> Subjects</h2>
            {canManage && (
              <div className="d-flex align-items-center gap-2">
                <button type="button" className="subj-head-btn-ghost" onClick={() => setCatModalOpen(true)}>
                  <Settings size={13} /> Categories
                </button>
                <button type="button" className="subj-head-btn" onClick={() => setSubjectModal({ open: true, subject: null })}>
                  <Plus size={14} /> Add Subject
                </button>
              </div>
            )}
          </div>

          <div className="ttm-card-body justify-content-between">
            <div>
              <div className="subj-filter-bar">
                <div className="subj-search-box">
                  <Search size={14} />
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="Search subjects…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
                <select className="form-select form-select-sm" style={{ width: 135 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="all">All Status</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
                <select className="form-select form-select-sm" style={{ width: 155 }} value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
                  <option value="all">All Categories</option>
                  {categories.map((c) => <option key={c.id} value={c.virtual ? c.name : c.id}>{c.name}</option>)}
                </select>
              </div>

              <div className="subj-table-wrap">
                <table className="subj-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Subject Name</th>
                      <th>Subject Code</th>
                      <th>Category</th>
                      <th>Description</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedSubjects.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="text-center text-muted py-4">
                          No subjects found. {canManage ? 'Click "+ Add Subject" to add your first subject.' : ''}
                        </td>
                      </tr>
                    ) : (
                      pagedSubjects.map((s, idx) => (
                        <tr key={s.id}>
                          <td className="text-muted fw-semibold">{((safePage - 1) * PAGE_SIZE) + idx + 1}</td>
                          <td className="fw-bold">{s.name}</td>
                          <td><span className="text-uppercase fw-semibold text-secondary">{s.code || '—'}</span></td>
                          <td>
                            <span className="subj-cat-pill" style={categoryBadgeStyle(s.category_color)}>
                              {s.category_name}
                            </span>
                          </td>
                          <td className="text-muted" style={{ maxWidth: 180 }}>
                            <span className="d-inline-block text-truncate" style={{ maxWidth: '100%' }} title={s.description || ''}>
                              {s.description || '—'}
                            </span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className={`subj-status-btn ${s.status || 'active'}`}
                              disabled={!canManage}
                              title={canManage ? 'Click to toggle Active / Inactive status' : undefined}
                              onClick={() => handleToggleSubjectStatus(s)}
                            >
                              {(s.status || 'active') === 'active' ? 'Active' : 'Inactive'}
                            </button>
                          </td>
                          <td className="text-end white-space-nowrap">
                            <div className="d-inline-flex gap-1">
                              <button
                                type="button"
                                className="subj-ico-btn subj-ico-view"
                                title="View Subject Details"
                                onClick={() => setDetailModalId(s.id)}
                              >
                                <Eye size={13} />
                              </button>
                              {canManage && (
                                <button
                                  type="button"
                                  className="subj-ico-btn subj-ico-edit"
                                  title="Edit Subject"
                                  onClick={() => setSubjectModal({ open: true, subject: s })}
                                >
                                  <Pencil size={13} />
                                </button>
                              )}
                              {canManage && (
                                <button
                                  type="button"
                                  className="subj-ico-btn subj-ico-del"
                                  title="Delete Subject"
                                  onClick={() => setDeleteTarget(s)}
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Pagination Footer */}
            <div className="subj-pagination">
              <span>Showing {showFrom} to {showTo} of {filteredSubjects.length} subjects</span>
              <div className="subj-page-pills">
                <button type="button" className="subj-page-btn" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                  <ChevronLeft size={14} />
                </button>
                {Array.from({ length: totalPages }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), Math.max(5, safePage + 2)).map((pNum) => (
                  <button
                    key={pNum}
                    type="button"
                    className={`subj-page-btn ${safePage === pNum ? 'active' : ''}`}
                    onClick={() => setPage(pNum)}
                  >
                    {pNum}
                  </button>
                ))}
                <button type="button" className="subj-page-btn" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Card: Class Subjects */}
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title"><Layers size={17} /> Class Subjects</h2>
            {canManage && (
              <button type="button" className="subj-head-btn" onClick={() => setAssignModalOpen(true)}>
                <Users size={14} /> Assign Subjects
              </button>
            )}
          </div>

          <div className="ttm-card-body justify-content-between">
            <div>
              {/* Filters: Academic Year + Class + Section */}
              <div className="row g-2 mb-3">
                {ws?.schemaReady && academicYears.length > 0 && (
                  <div className="col-sm-4">
                    <label className="ttm-field-lbl">Academic Year</label>
                    <select className="form-select form-select-sm" value={csYearFilter} onChange={(e) => setCsYearFilter(e.target.value)}>
                      <option value="">All Years</option>
                      {academicYears.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                    </select>
                  </div>
                )}
                <div className={ws?.schemaReady && academicYears.length > 0 ? 'col-sm-4' : 'col-sm-6'}>
                  <label className="ttm-field-lbl">Select Class</label>
                  <select
                    className="form-select form-select-sm"
                    value={csClassFilter}
                    onChange={(e) => { setCsClassFilter(e.target.value); setCsSectionFilter(''); }}
                  >
                    <option value="">All Classes</option>
                    {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
                {ws?.schemaReady && (
                  <div className={academicYears.length > 0 ? 'col-sm-4' : 'col-sm-6'}>
                    <label className="ttm-field-lbl">Section</label>
                    <select className="form-select form-select-sm" value={csSectionFilter} onChange={(e) => setCsSectionFilter(e.target.value)}>
                      <option value="">All Sections</option>
                      {csAvailableSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                )}
              </div>

              <div className="subj-info-banner">
                <Info size={16} className="flex-shrink-0" />
                <span>
                  Subjects assigned to {selectedClassObj ? selectedClassObj.name : 'all classes'}
                  {selectedSectionObj ? ` — Section ${selectedSectionObj.name}` : ''}
                </span>
              </div>

              <div className="subj-table-wrap">
                <table className="subj-table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Subject Name</th>
                      <th>Subject Code</th>
                      <th>Assigned Teacher</th>
                      <th>Status</th>
                      <th className="text-end">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredClassSubjects.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="text-center text-muted py-4">
                          No subjects assigned to this selection yet.
                        </td>
                      </tr>
                    ) : (
                      filteredClassSubjects.map((cs, i) => (
                        <tr key={cs.id}>
                          <td className="text-muted fw-semibold">{i + 1}</td>
                          <td>
                            <div className="fw-bold">{cs.subjects?.name || 'Subject'}</div>
                            {cs.sections?.name && <div className="text-muted" style={{ fontSize: '0.7rem' }}>Section {cs.sections.name}</div>}
                          </td>
                          <td><span className="text-uppercase fw-semibold text-secondary">{cs.subjects?.code || '—'}</span></td>
                          <td>{cs.teacher?.full_name || <span className="text-muted">Unassigned</span>}</td>
                          <td>
                            <span className={`subj-status-btn ${cs.status || 'active'}`} style={{ cursor: 'default' }}>
                              {(cs.status || 'active') === 'active' ? 'Active' : 'Inactive'}
                            </span>
                          </td>
                          <td className="text-end white-space-nowrap">
                            {canManage ? (
                              <div className="d-inline-flex gap-1">
                                <button
                                  type="button"
                                  className="subj-ico-btn subj-ico-edit"
                                  title="Edit Assignment"
                                  disabled={!ws?.schemaReady}
                                  onClick={() => setEditCsTarget(cs)}
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="subj-ico-btn subj-ico-del"
                                  title="Remove Subject Assignment"
                                  onClick={() => setRemoveCsTarget(cs)}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                            ) : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="d-flex justify-content-between align-items-center pt-3 border-top mt-3 small">
              <strong>Total: {filteredClassSubjects.length} subjects</strong>
              <div className="d-flex gap-2 align-items-center">
                {selectedClassObj && (
                  <Link
                    to={`/school/timetable?class=${selectedClassObj.id}${csSectionFilter ? `&section=${csSectionFilter}` : ''}`}
                    className="text-decoration-none fw-semibold d-inline-flex align-items-center gap-1"
                  >
                    <Calendar size={13} /> View Timetable
                  </Link>
                )}
                {canManage && (
                  <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => setAssignModalOpen(true)}>
                    + Assign
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom 3-Column Strip: Subject Statistics | Popular Subjects | Quick Actions */}
      <div className="subj-bottom-grid">
        {/* Card 1: Subject Statistics */}
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title"><BookOpen size={16} /> Subject Statistics</h2>
          </div>
          <div className="ttm-card-body justify-content-center">
            <div className="subj-mini-stats">
              <div className="subj-mini-card blue">
                <BookOpen size={22} className="flex-shrink-0" />
                <div>
                  <div className="subj-mini-val">{stats.totalSubjects}</div>
                  <div className="subj-mini-lbl">Total</div>
                </div>
              </div>
              <div className="subj-mini-card green">
                <CheckCircle2 size={22} className="flex-shrink-0" />
                <div>
                  <div className="subj-mini-val">{stats.assignedSubjects}</div>
                  <div className="subj-mini-lbl">Assigned</div>
                </div>
              </div>
              <div className="subj-mini-card purple">
                <Layers size={22} className="flex-shrink-0" />
                <div>
                  <div className="subj-mini-val">{stats.unassignedSubjects}</div>
                  <div className="subj-mini-lbl">Unassigned</div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Popular Subjects */}
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title"><Star size={16} /> Popular Subjects</h2>
          </div>
          <div className="ttm-card-body justify-content-center">
            {popular.length === 0 ? (
              <div className="text-center text-muted small py-2">Assign subjects to classes to track curriculum coverage.</div>
            ) : (
              <div className="d-flex flex-column gap-3">
                {popular.slice(0, 3).map((item) => (
                  <div key={item.id} className="subj-popular-row">
                    <span className="fw-semibold text-truncate" title={`${item.classes_count} class(es)`}>{item.name}</span>
                    <div className="subj-progress-track">
                      <div className="subj-progress-fill" style={{ width: `${item.percent}%` }} />
                    </div>
                    <strong className="text-end">{item.percent}%</strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Card 3: Quick Actions */}
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title"><Download size={16} /> Quick Actions</h2>
          </div>
          <div className="ttm-card-body justify-content-center gap-2">
            <div className="position-relative" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="ttm-btn-outline justify-content-center w-100"
                onClick={() => setTplOpen((v) => !v)}
              >
                <Download size={15} /> Download Subjects Template
              </button>
              {tplOpen && (
                <div className="dropdown-menu show w-100 shadow-sm" style={{ zIndex: 40 }}>
                  <button type="button" className="dropdown-item small" onClick={() => { setTplOpen(false); handleDownloadTemplate('xlsx'); }}>Excel Template (.xlsx)</button>
                  <button type="button" className="dropdown-item small" onClick={() => { setTplOpen(false); handleDownloadTemplate('csv'); }}>CSV Template (.csv)</button>
                </div>
              )}
            </div>

            <button
              type="button"
              className="ttm-btn-primary justify-content-center w-100"
              disabled={!canManage}
              onClick={() => setImportOpen(true)}
            >
              <Upload size={15} /> Import Subjects (CSV/XLSX)
            </button>
          </div>
        </div>
      </div>

      {/* Workspace Modals */}
      <SubjectFormModal
        open={subjectModal.open}
        onClose={() => setSubjectModal({ open: false, subject: null })}
        subject={subjectModal.subject}
        categories={categories}
        schemaReady={Boolean(ws?.schemaReady)}
        onSaved={wsReq.refetch}
        onOpenCategories={() => {
          setSubjectModal({ open: false, subject: null });
          setCatModalOpen(true);
        }}
      />

      <SubjectDetailModal
        open={Boolean(detailModalId)}
        onClose={() => setDetailModalId(null)}
        subjectId={detailModalId}
        canManage={canManage && Boolean(ws?.schemaReady)}
        onToggleStatus={handleToggleSubjectStatus}
      />

      <CategoryManagerModal
        open={catModalOpen}
        onClose={() => setCatModalOpen(false)}
        categories={categories}
        schemaReady={Boolean(ws?.schemaReady)}
        onSaved={wsReq.refetch}
      />

      <AssignClassSubjectsModal
        open={assignModalOpen}
        onClose={() => setAssignModalOpen(false)}
        subjects={subjects}
        classes={classes}
        sections={sections}
        academicYears={academicYears}
        teachers={teachers}
        existingAssignments={classSubjects}
        defaultClassId={csClassFilter}
        defaultSectionId={csSectionFilter}
        defaultYearId={csYearFilter}
        schemaReady={Boolean(ws?.schemaReady)}
        onSaved={wsReq.refetch}
      />

      <EditClassSubjectModal
        open={Boolean(editCsTarget)}
        onClose={() => setEditCsTarget(null)}
        assignment={editCsTarget}
        sections={sections}
        academicYears={academicYears}
        teachers={teachers}
        onSaved={wsReq.refetch}
      />

      <ImportSubjectsModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={wsReq.refetch}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.name || 'subject'}?`}
        message="This removes the subject from your catalog. If it is already referenced by classes, timetables, exams, or marks, deletion is blocked cleanly so academic records stay intact."
        confirmLabel="Delete Subject"
        busy={deleting}
        onConfirm={confirmDeleteSubject}
        onClose={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={Boolean(removeCsTarget)}
        title="Remove subject assignment?"
        message={`Remove "${removeCsTarget?.subjects?.name || ''}" from ${removeCsTarget?.classes?.name || 'this class'}?`}
        confirmLabel="Remove Assignment"
        busy={removingCs}
        onConfirm={confirmRemoveClassSubject}
        onClose={() => setRemoveCsTarget(null)}
      />
    </div>
  );
}
