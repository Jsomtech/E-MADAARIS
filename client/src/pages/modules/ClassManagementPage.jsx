/**
 * Class management: clean 3-column class cards with CSV import/template and a
 * "<Class> - Students" detail view featuring the blue summary header, unassigned
 * student assignment card, and enrolled students roster table.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  ArrowLeft, BarChart2, Building2, CalendarDays, CheckCircle2, ChevronDown, Download, Eye,
  GraduationCap, ListFilter, Loader2, MapPin, Moon, Pencil, Plus, Presentation, School, Search,
  Sun, Trash2, Upload, UserMinus, UserPlus, Users,
} from 'lucide-react';
import { apiDelete, apiPost, downloadFile } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ConfirmDialog } from '../../components/ui/Modal.jsx';
import { EmptyState, ErrorState, Spinner } from '../../components/ui/Basics.jsx';
import ClassFormModal from './ClassFormModal.jsx';
import ClassImportModal from './ClassImportModal.jsx';
import UnassignedStudentsModal from './UnassignedStudentsModal.jsx';
import {
  attendanceTone, DEFAULT_CLASS_COLOR, formatAttendance, initialsOf, normalizeShift, pct,
  resolveClassColor, shiftBadgeStyle, shiftLabel, shortDate, studentNameOf,
} from './classUtils.js';

function StudentCircle({ student }) {
  const [broken, setBroken] = useState(false);
  const name = studentNameOf(student);
  useEffect(() => { setBroken(false); }, [student?.photo_url]);

  return (
    <span className="cls-student-circle" aria-hidden="true">
      {student?.photo_url && !broken
        ? <img src={student.photo_url} alt="" onError={() => setBroken(true)} />
        : initialsOf(name)}
    </span>
  );
}

function TeacherEmblem({ teacherAvatar, teacherName, schoolLogo }) {
  const [broken, setBroken] = useState(false);
  const src = teacherAvatar || schoolLogo || '';
  useEffect(() => { setBroken(false); }, [src]);

  return (
    <span className="cls-teacher-emblem" aria-hidden="true">
      {src && !broken
        ? <img src={src} alt="" onError={() => setBroken(true)} />
        : (teacherName ? initialsOf(teacherName) : <GraduationCap size={18} />)}
    </span>
  );
}

export default function ClassManagementPage() {
  const { t } = useTranslation();
  const { can, profile } = useAuth();

  const mayView = can('students.view');
  const mayCreate = can('students.create');
  const mayEdit = can('students.edit');
  const mayDelete = can('students.delete');
  const mayAssign = can('students.assign') || mayEdit;
  const mayTimetable = can('timetable.view');

  const [selectedId, setSelectedId] = useState(null);
  const [shiftFilter, setShiftFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [modal, setModal] = useState({ open: false, initial: null });
  const [importOpen, setImportOpen] = useState(false);
  const [unassignedOpen, setUnassignedOpen] = useState(false);
  const [downloadingTpl, setDownloadingTpl] = useState(false);
  const [menuId, setMenuId] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const overview = useApi('/school/classes/overview', undefined, mayView);
  const data = overview.data || {};
  const classes = useMemo(() => data.classes || [], [data.classes]);
  const stats = data.stats || {};
  const schoolLogo = profile?.school?.logo_url || '';

  const shiftCounts = useMemo(() => {
    let morning = 0;
    let afternoon = 0;
    let unassigned = 0;
    for (const c of classes) {
      const s = normalizeShift(c.shift);
      if (s === 'morning') morning += 1;
      else if (s === 'afternoon') afternoon += 1;
      else unassigned += 1;
    }
    return { all: classes.length, morning, afternoon, unassigned };
  }, [classes]);

  const visibleClasses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classes.filter((c) => {
      const s = normalizeShift(c.shift);
      if (shiftFilter === 'morning' && s !== 'morning') return false;
      if (shiftFilter === 'afternoon' && s !== 'afternoon') return false;
      if (shiftFilter === 'unassigned' && Boolean(s)) return false;
      if (q && !`${c.name || ''} ${c.room || ''} ${c.teacher_name || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [classes, shiftFilter, searchQuery]);

  useEffect(() => {
    if (!menuId) return undefined;
    const close = () => setMenuId(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menuId]);

  const reloadAll = () => overview.reload();

  const handleDownloadTemplate = async () => {
    setDownloadingTpl(true);
    try {
      await downloadFile('/school/classes/import-template', 'class-import-template.csv');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setDownloadingTpl(false);
    }
  };

  const confirmDeleteClass = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiDelete(`/school/classes/${deleteTarget.id}`);
      toast.success(t('sections.classDeleted', { defaultValue: '{{name}} deleted.', name: deleteTarget.name }));
      setDeleteTarget(null);
      reloadAll();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setDeleting(false);
    }
  };

  if (selectedId) {
    return (
      <ClassDetail
        classId={selectedId}
        onBack={() => { setSelectedId(null); reloadAll(); }}
        onChanged={reloadAll}
        mayAssign={mayAssign}
      />
    );
  }

  return (
    <>
      <div className="cls-page-bar">
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <h1 className="cls-page-title">
            {t('sections.classManagement', { defaultValue: 'Class Management' })}
          </h1>
          <button
            type="button"
            className={`cls-unassigned-pill${Number(stats.unassigned) > 0 ? ' has-items' : ''}`}
            onClick={() => setUnassignedOpen(true)}
            title={t('sections.viewUnassignedHint', { defaultValue: 'View students not yet assigned to a class' })}
          >
            <Users size={13} />
            {t('sections.unassignedStudentsCount', {
              defaultValue: 'Unassigned Students ({{count}})',
              count: stats.unassigned ?? 0,
            })}
          </button>
        </div>

        {mayCreate && (
          <div className="sr-toolbar">
            <button
              type="button"
              className="btn btn-sm btn-sr-template d-inline-flex align-items-center gap-1"
              onClick={handleDownloadTemplate}
              disabled={downloadingTpl}
            >
              {downloadingTpl ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
              {t('sections.downloadTemplate', { defaultValue: 'Download Template' })}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-sr-import d-inline-flex align-items-center gap-1"
              onClick={() => setImportOpen(true)}
            >
              <Upload size={14} />
              {t('sections.importCsv', { defaultValue: 'Import CSV' })}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-sr-navy d-inline-flex align-items-center gap-1"
              onClick={() => setModal({ open: true, initial: null })}
            >
              <Plus size={14} />
              {t('sections.addNewClass', { defaultValue: 'Add New Class' })}
            </button>
          </div>
        )}
      </div>

      {overview.loading && !overview.data && (
        <div className="card-soft p-4"><Spinner label={t('common.loading')} /></div>
      )}
      {overview.error && <ErrorState error={overview.error} onRetry={reloadAll} />}

      {!overview.loading && !overview.error && classes.length === 0 && (
        <div className="card-soft p-4">
          <EmptyState
            icon={School}
            title={t('sections.noClassesYet', { defaultValue: 'No classes yet' })}
            hint={mayCreate
              ? t('sections.noClassesHint', { defaultValue: 'Add your first class — Form Four, Grade 1, or BC01 — or import classes from CSV.' })
              : t('sections.noClassesAskAdmin', { defaultValue: 'A school administrator or registrar can create the first class.' })}
          />
          {mayCreate && (
            <div className="text-center pb-2">
              <button
                type="button"
                className="btn btn-sm btn-sr-navy d-inline-flex align-items-center gap-1"
                onClick={() => setModal({ open: true, initial: null })}
              >
                <Plus size={15} /> {t('sections.addNewClass', { defaultValue: 'Add New Class' })}
              </button>
            </div>
          )}
        </div>
      )}

      {classes.length > 0 && (
        <>
          <div className="cls-shift-filterbar">
            <div className="cls-shift-pills" role="group" aria-label={t('sections.filterByShift', { defaultValue: 'Filter classes by shift' })}>
              <button
                type="button"
                className={`cls-shift-pill${shiftFilter === 'all' ? ' active' : ''}`}
                onClick={() => setShiftFilter('all')}
              >
                <span>{t('sections.allShifts', { defaultValue: 'All Shifts' })}</span>
                <span>({shiftCounts.all})</span>
              </button>
              <button
                type="button"
                className={`cls-shift-pill${shiftFilter === 'morning' ? ' active is-morning' : ''}`}
                onClick={() => setShiftFilter('morning')}
              >
                <Sun size={14} />
                <span>{t('sections.morningShift', { defaultValue: 'Morning Shift' })}</span>
                <span>({shiftCounts.morning})</span>
              </button>
              <button
                type="button"
                className={`cls-shift-pill${shiftFilter === 'afternoon' ? ' active is-afternoon' : ''}`}
                onClick={() => setShiftFilter('afternoon')}
              >
                <Moon size={14} />
                <span>{t('sections.afternoonShift', { defaultValue: 'Afternoon Shift' })}</span>
                <span>({shiftCounts.afternoon})</span>
              </button>
              {shiftCounts.unassigned > 0 && (
                <button
                  type="button"
                  className={`cls-shift-pill${shiftFilter === 'unassigned' ? ' active' : ''}`}
                  onClick={() => setShiftFilter('unassigned')}
                >
                  <span>{t('sections.needsShift', { defaultValue: 'No Shift Yet' })}</span>
                  <span>({shiftCounts.unassigned})</span>
                </button>
              )}
            </div>

            <div className="input-group input-group-sm" style={{ maxWidth: 260 }}>
              <span className="input-group-text bg-white"><Search size={14} /></span>
              <input
                type="search"
                className="form-control"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t('sections.searchClasses', { defaultValue: 'Search class, room, or teacher…' })}
              />
            </div>
          </div>

          {visibleClasses.length === 0 ? (
            <div className="card-soft p-4 text-center">
              <EmptyState
                icon={School}
                title={t('sections.noClassesMatchShift', { defaultValue: 'No classes match this shift filter' })}
                hint={t('sections.tryAnotherShift', { defaultValue: 'Switch to All Shifts or create a class in this shift.' })}
              />
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                onClick={() => { setShiftFilter('all'); setSearchQuery(''); }}
              >
                {t('sections.showAllShifts', { defaultValue: 'Show All Shifts' })}
              </button>
            </div>
          ) : (
            <div className="cls-cards-grid">
              {visibleClasses.map((cls) => {
                const used = Number(cls.student_count) || 0;
                const capacity = Number(cls.capacity) || 0;
                const fill = pct(used, capacity);
                const accent = resolveClassColor(cls);
                const menuOpen = menuId === cls.id;
                const clsShift = normalizeShift(cls.shift);
                const ShiftIcon = clsShift === 'afternoon' ? Moon : Sun;

                return (
                  <article key={cls.id} className="cls-card">
                    <div className="cls-card-head">
                      <div className="min-width-0">
                        <div className="cls-card-title text-truncate">{cls.name}</div>
                        <span
                          className="cls-shift-badge mt-1"
                          style={shiftBadgeStyle(clsShift)}
                        >
                          {clsShift ? <ShiftIcon size={11} /> : null}
                          <span>{shiftLabel(clsShift, t('sections.noShiftAssigned', { defaultValue: 'Shift not set' }))}</span>
                        </span>
                      </div>
                      <div className="cls-menu-wrap" onClick={(e) => e.stopPropagation()}>
                    <button
                      type="button"
                      className="cls-menu-btn"
                      aria-label={t('common.actions', { defaultValue: 'Class actions' })}
                      onClick={() => setMenuId(menuOpen ? null : cls.id)}
                    >
                      <ListFilter size={13} />
                      <ChevronDown size={11} />
                    </button>
                    {menuOpen && (
                      <div className="cls-menu-pop">
                        <button
                          type="button"
                          className="cls-menu-item"
                          onClick={() => { setMenuId(null); setSelectedId(cls.id); }}
                        >
                          <Eye size={14} /> {t('sections.viewStudents', { defaultValue: 'View Students' })}
                        </button>
                        {mayTimetable && (
                          <Link
                            to={`/school/timetable?class=${cls.id}`}
                            className="cls-menu-item"
                            onClick={() => setMenuId(null)}
                          >
                            <CalendarDays size={14} /> {t('sections.classTimetable', { defaultValue: 'Class timetable' })}
                          </Link>
                        )}
                        {mayEdit && (
                          <button
                            type="button"
                            className="cls-menu-item"
                            onClick={() => { setMenuId(null); setModal({ open: true, initial: cls }); }}
                          >
                            <Pencil size={14} /> {t('sections.editClass', { defaultValue: 'Edit class' })}
                          </button>
                        )}
                        {mayDelete && (
                          <button
                            type="button"
                            className="cls-menu-item danger"
                            onClick={() => { setMenuId(null); setDeleteTarget(cls); }}
                          >
                            <Trash2 size={14} /> {t('common.delete', { defaultValue: 'Delete' })}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                <div className="cls-teacher-row">
                  <TeacherEmblem
                    teacherAvatar={cls.teacher_avatar}
                    teacherName={cls.teacher_name}
                    schoolLogo={schoolLogo}
                  />
                  <div className="min-width-0">
                    <div className={`cls-teacher-name${cls.teacher_name ? '' : ' unassigned'}`}>
                      {cls.teacher_name
                        ? cls.teacher_name.toUpperCase()
                        : t('sections.noTeacher', { defaultValue: 'No homeroom teacher' })}
                    </div>
                    <div className="cls-teacher-role">
                      {t('sections.assignedTeacher', { defaultValue: 'Assigned Teacher' })}
                    </div>
                  </div>
                </div>

                <div className="cls-meta-stack">
                  <div className="cls-meta-item">
                    <MapPin size={14} />
                    <span>
                      {t('sections.roomColon', { defaultValue: 'Room:' })}{' '}
                      <strong className="cls-meta-label">{cls.room || '—'}</strong>
                    </span>
                  </div>
                  <div className="cls-meta-item">
                    <Users size={14} />
                    <span>
                      {t('sections.studentsColon', { defaultValue: 'Students:' })}{' '}
                      <strong className="cls-meta-label">{capacity ? `${used} / ${capacity}` : used}</strong>
                    </span>
                  </div>
                </div>

                <div className="cls-bar-track" aria-label={capacity ? `${fill}%` : undefined}>
                  <span
                    className="cls-bar-fill"
                    style={{
                      width: `${capacity ? fill : 0}%`,
                      backgroundColor: accent,
                    }}
                  />
                </div>

                <button
                  type="button"
                  className="btn-cls-view"
                  onClick={() => setSelectedId(cls.id)}
                >
                  <Eye size={15} />
                  {t('sections.viewStudents', { defaultValue: 'View Students' })}
                </button>
              </article>
            );
          })}
            </div>
          )}
        </>
      )}

      <ClassFormModal
        open={modal.open}
        initial={modal.initial}
        teachers={data.teachers || []}
        capabilities={data.capabilities}
        onClose={() => setModal({ open: false, initial: null })}
        onSaved={reloadAll}
      />

      <ClassImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={reloadAll}
      />

      <UnassignedStudentsModal
        open={unassignedOpen}
        onClose={() => setUnassignedOpen(false)}
        classes={classes}
        mayAssign={mayAssign}
        onAssigned={reloadAll}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={t('sections.deleteClass', { defaultValue: 'Delete class' })}
        message={t('sections.deleteClassConfirm', {
          defaultValue: 'Delete {{name}}? Only empty classes can be deleted, so move its students to another class first. This cannot be undone.',
          name: deleteTarget?.name || '',
        })}
        confirmLabel={t('common.delete', { defaultValue: 'Delete' })}
        busy={deleting}
        onConfirm={confirmDeleteClass}
        onClose={() => setDeleteTarget(null)}
      />
    </>
  );
}

/* ── View Students detail screen ──────────────────────────────── */
function ClassDetail({ classId, onBack, onChanged, mayAssign }) {
  const { t } = useTranslation();
  const detail = useApi(`/school/classes/${classId}`);
  const [poolQuery, setPoolQuery] = useState('');
  const [selected, setSelected] = useState([]);
  const [assigning, setAssigning] = useState(false);
  const [removeTarget, setRemoveTarget] = useState(null);
  const [removing, setRemoving] = useState(false);

  const data = detail.data;
  const cls = data?.class;
  const students = useMemo(() => data?.students || [], [data?.students]);
  const unassigned = useMemo(() => data?.unassigned || [], [data?.unassigned]);

  const visiblePool = useMemo(() => {
    const term = poolQuery.trim().toLowerCase();
    if (!term) return unassigned;
    return unassigned.filter((s) => (
      `${studentNameOf(s)} ${s.admission_number || ''} ${s.academic_years?.name || ''}`
        .toLowerCase()
        .includes(term)
    ));
  }, [unassigned, poolQuery]);

  const toggle = (id) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const allVisibleSelected = visiblePool.length > 0 && visiblePool.every((s) => selected.includes(s.id));

  const assign = async () => {
    if (!selected.length) return;
    setAssigning(true);
    try {
      const { data: result } = await apiPost(`/school/classes/${classId}/students`, {
        student_ids: selected,
      });
      toast.success(t('sections.studentsAssigned', {
        defaultValue: '{{count}} student(s) assigned to {{name}}.',
        count: result.assigned,
        name: cls?.name || '',
      }));
      setSelected([]);
      setPoolQuery('');
      detail.reload();
      onChanged?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setAssigning(false);
    }
  };

  const removeStudent = async () => {
    if (!removeTarget) return;
    setRemoving(true);
    try {
      await apiDelete(`/school/classes/${classId}/students/${removeTarget.id}`);
      toast.success(t('sections.studentRemoved', {
        defaultValue: '{{name}} removed from {{class}}.',
        name: studentNameOf(removeTarget),
        class: cls?.name || '',
      }));
      setRemoveTarget(null);
      detail.reload();
      onChanged?.();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setRemoving(false);
    }
  };

  if (detail.loading && !data) {
    return <div className="card-soft p-4"><Spinner label={t('common.loading')} /></div>;
  }
  if (detail.error) {
    return (
      <>
        <div className="cls-page-bar">
          <h1 className="cls-page-title">{t('sections.students', { defaultValue: 'Students' })}</h1>
          <button type="button" className="btn-cls-back" onClick={onBack}>
            <ArrowLeft size={14} /> {t('sections.backToClasses', { defaultValue: 'Back to Classes' })}
          </button>
        </div>
        <ErrorState error={detail.error} onRetry={detail.reload} />
      </>
    );
  }
  if (!cls) return null;

  const used = students.length;
  const capacity = Number(cls.capacity) || 0;
  const fill = pct(used, capacity);
  const accent = resolveClassColor(cls);
  const headerStyle = accent !== DEFAULT_CLASS_COLOR ? { background: accent } : undefined;

  return (
    <>
      <div className="cls-page-bar">
        <h1 className="cls-page-title">{cls.name} - {t('sections.studentsTitle', { defaultValue: 'Students' })}</h1>
        <div className="d-flex align-items-center gap-2 flex-wrap">
          <Link
            to={`/school/timetable?class=${cls.id}`}
            className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
            style={{ borderRadius: 8, fontWeight: 600 }}
          >
            <CalendarDays size={14} /> {t('sections.timetable', { defaultValue: 'Timetable' })}
          </Link>
          <button type="button" className="btn-cls-back" onClick={onBack}>
            <ArrowLeft size={14} /> {t('sections.backToClasses', { defaultValue: 'Back to Classes' })}
          </button>
        </div>
      </div>

      {/* Hero blue summary card */}
      <section className="cls-blue-card">
        <div className="cls-blue-header" style={headerStyle}>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <h2 className="cls-blue-title">{cls.name}</h2>
            {cls.shift && (
              <span className="cls-blue-pill">
                {shiftLabel(cls.shift)}
              </span>
            )}
          </div>
          <span className="cls-blue-pill">
            {t('sections.studentCountLabel', { defaultValue: '{{count}} students', count: used })}
          </span>
        </div>
        <div className="cls-hero-grid">
          <div>
            <div className="cls-hero-label">
              <Presentation size={13} /> {t('sections.teacherUpper', { defaultValue: 'TEACHER' })}
            </div>
            <div className="cls-hero-val">
              {cls.teacher_name ? cls.teacher_name.toUpperCase() : '—'}
            </div>
          </div>
          <div>
            <div className="cls-hero-label">
              <Building2 size={13} /> {t('sections.roomUpper', { defaultValue: 'ROOM' })}
            </div>
            <div className="cls-hero-val">{cls.room || '—'}</div>
          </div>
          <div>
            <div className="cls-hero-label">
              <Users size={13} /> {t('sections.capacityUpper', { defaultValue: 'CAPACITY' })}
            </div>
            <div className="cls-hero-val">{capacity ? `${used} / ${capacity}` : used}</div>
          </div>
          <div>
            <div className="cls-hero-label">
              <BarChart2 size={13} /> {t('sections.utilizationUpper', { defaultValue: 'UTILIZATION' })}
            </div>
            <div className="cls-hero-val">{capacity ? `${fill}%` : '—'}</div>
            <div className="cls-bar-track mt-1">
              <span
                className="cls-bar-fill"
                style={{ width: `${capacity ? fill : 0}%`, backgroundColor: accent }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Assign Students to Class card (unassigned students visible here) */}
      <section className="cls-assign-card">
        <div className="cls-assign-head">
          <div className="d-flex align-items-center gap-2">
            <span className="cls-assign-badge"><UserPlus size={15} /></span>
            <h2 className="h6 fw-bold mb-0 text-dark">
              {t('sections.assignStudentsToClass', { defaultValue: 'Assign Students to Class' })}
            </h2>
          </div>
          <span className="small text-muted">
            {t('sections.availableCount', { defaultValue: '{{count}} available', count: unassigned.length })}
          </span>
        </div>

        <input
          type="search"
          className="form-control cls-assign-search"
          value={poolQuery}
          onChange={(e) => setPoolQuery(e.target.value)}
          placeholder={t('sections.searchUnassignedPlaceholder', {
            defaultValue: 'Search unassigned students by name or grade...',
          })}
          aria-label={t('sections.searchUnassigned', { defaultValue: 'Search unassigned students' })}
        />

        {unassigned.length === 0 ? (
          <div className="cls-assign-empty">
            <CheckCircle2 size={32} color="#16a34a" />
            <span>
              {t('sections.allAssignedMessage', { defaultValue: 'All students are already assigned to a class.' })}
            </span>
          </div>
        ) : visiblePool.length === 0 ? (
          <div className="cls-assign-empty">
            <span>{t('sections.noPoolMatches', { defaultValue: 'No unassigned students match your search.' })}</span>
          </div>
        ) : (
          <>
            {mayAssign && (
              <div className="d-flex align-items-center justify-content-between mt-3 px-1">
                <button
                  type="button"
                  className="btn btn-link btn-sm p-0 text-decoration-none fw-semibold"
                  onClick={() => setSelected(allVisibleSelected ? [] : visiblePool.map((s) => s.id))}
                >
                  {allVisibleSelected
                    ? t('sections.clearSelection', { defaultValue: 'Clear selection' })
                    : t('sections.selectAll', { defaultValue: 'Select all' })}
                </button>
                <span className="small text-muted">
                  {t('sections.showingCount', { defaultValue: 'Showing {{count}} unassigned', count: visiblePool.length })}
                </span>
              </div>
            )}
            <div className="cls-assign-list">
              {visiblePool.map((student) => {
                const name = studentNameOf(student);
                return (
                  <label className="cls-assign-item" key={student.id}>
                    {mayAssign && (
                      <input
                        type="checkbox"
                        className="form-check-input mt-0"
                        checked={selected.includes(student.id)}
                        onChange={() => toggle(student.id)}
                      />
                    )}
                    <StudentCircle student={student} />
                    <span className="min-width-0 flex-grow-1">
                      <span className="d-block small fw-semibold text-truncate text-dark">{name}</span>
                      <span className="d-block small text-muted">
                        {student.admission_number || '—'}
                        {student.academic_years?.name ? ` · ${student.academic_years.name}` : ''}
                      </span>
                    </span>
                    <span className="small text-muted text-nowrap">
                      {shortDate(student.admission_date)}
                    </span>
                  </label>
                );
              })}
            </div>
          </>
        )}

        <div className="cls-assign-foot">
          <span className="small text-muted">
            {t('sections.selectedCountLabel', { defaultValue: '{{count}} students selected', count: selected.length })}
          </span>
          <div className="d-flex align-items-center gap-2 flex-wrap">
            <button
              type="button"
              className="btn btn-cls-assign"
              disabled={!mayAssign || !selected.length || assigning}
              onClick={assign}
            >
              {assigning ? <Loader2 size={15} className="animate-spin" /> : <UserPlus size={15} />}
              {t('sections.assignSelected', { defaultValue: 'Assign Selected' })}
            </button>
          </div>
        </div>
      </section>

      {/* Enrolled Students table card */}
      <section className="cls-blue-card mb-0">
        <div className="cls-blue-header" style={headerStyle}>
          <h2 className="cls-blue-title">
            <Users size={17} />
            {t('sections.enrolledStudents', { defaultValue: 'Enrolled Students' })}
          </h2>
          <span className="cls-blue-pill">{students.length}</span>
        </div>

        {students.length === 0 ? (
          <div className="p-4">
            <EmptyState
              icon={Users}
              title={t('sections.noStudentsInClass', { defaultValue: 'No students in this class yet' })}
              hint={t('sections.assignAboveHint', {
                defaultValue: 'Select unassigned students above to enroll them in {{name}}.',
                name: cls.name,
              })}
            />
          </div>
        ) : (
          <div className="table-responsive">
            <table className="table cls-table mb-0">
              <thead>
                <tr>
                  <th style={{ width: 52 }}>#</th>
                  <th>{t('sections.colStudentUpper', { defaultValue: 'STUDENT' })}</th>
                  <th>{t('sections.colGradeClassUpper', { defaultValue: 'GRADE / CLASS' })}</th>
                  <th>{t('sections.colEnrollmentDateUpper', { defaultValue: 'ENROLLMENT DATE' })}</th>
                  <th>{t('sections.colAttendanceUpper', { defaultValue: 'ATTENDANCE' })}</th>
                  {mayAssign && <th className="text-end">{t('sections.colActionUpper', { defaultValue: 'ACTION' })}</th>}
                </tr>
              </thead>
              <tbody>
                {students.map((student, idx) => {
                  const name = studentNameOf(student);
                  const attLabel = formatAttendance(student.attendance_percent);
                  const tone = attendanceTone(student.attendance_percent);

                  return (
                    <tr key={student.id}>
                      <td className="text-primary fw-semibold">{idx + 1}</td>
                      <td>
                        <div className="d-flex align-items-center gap-2">
                          <StudentCircle student={student} />
                          <span className="fw-medium text-dark">{name}</span>
                        </div>
                      </td>
                      <td>
                        <span className="cls-grade-link">{cls.name}</span>
                        {cls.shift && (
                          <span className="cls-shift-badge ms-2" style={shiftBadgeStyle(cls.shift)}>
                            {shiftLabel(cls.shift)}
                          </span>
                        )}
                      </td>
                      <td className="text-muted text-nowrap">{shortDate(student.admission_date)}</td>
                      <td>
                        {attLabel
                          ? <span className={`fw-semibold tone-text-${tone}`}>{attLabel}</span>
                          : <span className="text-muted">—</span>}
                      </td>
                      {mayAssign && (
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn-cls-remove"
                            onClick={() => setRemoveTarget(student)}
                          >
                            <UserMinus size={13} />
                            {t('sections.remove', { defaultValue: 'Remove' })}
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={t('sections.removeStudent', { defaultValue: 'Remove student from class' })}
        message={t('sections.removeStudentConfirm', {
          defaultValue: 'Remove {{name}} from {{class}}? They become unassigned and can be added to another class.',
          name: studentNameOf(removeTarget),
          class: cls.name,
        })}
        confirmLabel={t('sections.remove', { defaultValue: 'Remove' })}
        busy={removing}
        onConfirm={removeStudent}
        onClose={() => setRemoveTarget(null)}
      />
    </>
  );
}
