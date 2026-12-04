import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, BookOpen, CheckCircle2, FileSpreadsheet, Layers,
  Plus, Save, Search, Tag, Trash2, Upload, Users, XCircle,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { Modal } from '../ui/Modal.jsx';
import { apiDelete, apiGet, apiPatch, apiPost, apiUpload } from '../../api/client.js';

export function categoryBadgeStyle(hexColor = '#64748b') {
  const safe = /^#[0-9a-fA-F]{6}$/.test(String(hexColor || '')) ? hexColor : '#64748b';
  return {
    backgroundColor: `${safe}1a`,
    color: safe,
    border: `1px solid ${safe}33`,
  };
}

// -----------------------------------------------------------------------------
// 1. Add / Edit Subject Modal
// -----------------------------------------------------------------------------
export function SubjectFormModal({ open, onClose, subject, categories = [], schemaReady, onSaved, onOpenCategories }) {
  const [form, setForm] = useState({
    name: '',
    code: '',
    category_id: '',
    category: '',
    description: '',
    status: 'active',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (subject) {
      setForm({
        name: subject.name || '',
        code: subject.code || '',
        category_id: subject.category_id || '',
        category: subject.category_name || subject.category || '',
        description: subject.description || '',
        status: subject.status || 'active',
      });
    } else {
      const defCat = categories[0];
      setForm({
        name: '',
        code: '',
        category_id: defCat && !defCat.virtual ? defCat.id : '',
        category: defCat?.name || 'Core Subjects',
        description: '',
        status: 'active',
      });
    }
  }, [open, subject, categories]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!form.name.trim()) {
      setError('Subject name is required.');
      return;
    }
    if (!form.code.trim()) {
      setError('Subject code is required (for example MATH101).');
      return;
    }

    setBusy(true);
    try {
      const payload = {
        name: form.name.trim(),
        code: form.code.trim().toUpperCase(),
        category_id: form.category_id || null,
        category: form.category || null,
        description: form.description?.trim() || null,
        status: form.status || 'active',
      };
      if (subject?.id) {
        await apiPatch(`/school/subjects/${subject.id}`, payload);
        toast.success(`Updated subject "${payload.name}".`);
      } else {
        await apiPost('/school/subjects', payload);
        toast.success(`Created subject "${payload.name}".`);
      }
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err.message || 'Could not save subject.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      icon={BookOpen}
      title={subject ? `Edit Subject — ${subject.name}` : 'Add New Subject'}
      subtitle="Configure subject name, unique school code, category, description, and active status"
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="subj-form" className="btn btn-primary d-inline-flex align-items-center gap-1" disabled={busy}>
            <Save size={14} /> {busy ? 'Saving…' : subject ? 'Save Changes' : 'Create Subject'}
          </button>
        </>
      )}
    >
      <form id="subj-form" onSubmit={handleSubmit} className="row g-3">
        {error && (
          <div className="col-12">
            <div className="alert alert-danger d-flex align-items-center gap-2 py-2 px-3 mb-0 small">
              <AlertTriangle size={16} /> {error}
            </div>
          </div>
        )}

        <div className="col-md-7">
          <label className="ttm-field-lbl">Subject Name <span className="req">*</span></label>
          <input
            type="text"
            className="form-control form-control-sm"
            placeholder="e.g. Mathematics"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            required
          />
        </div>

        <div className="col-md-5">
          <label className="ttm-field-lbl">Subject Code <span className="req">*</span></label>
          <input
            type="text"
            className="form-control form-control-sm text-uppercase"
            placeholder="e.g. MATH101"
            value={form.code}
            onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
            required
          />
        </div>

        <div className="col-md-7">
          <div className="d-flex justify-content-between align-items-center mb-1">
            <label className="ttm-field-lbl mb-0">Subject Category</label>
            {schemaReady && onOpenCategories && (
              <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none" style={{ fontSize: '0.73rem' }} onClick={onOpenCategories}>
                Manage Categories
              </button>
            )}
          </div>
          <select
            className="form-select form-select-sm"
            value={form.category_id || form.category}
            onChange={(e) => {
              const val = e.target.value;
              const picked = categories.find((c) => (!c.virtual && c.id === val) || c.name === val);
              setForm((prev) => ({
                ...prev,
                category_id: picked && !picked.virtual ? picked.id : '',
                category: picked?.name || val,
              }));
            }}
          >
            <option value="">Uncategorized</option>
            {categories.map((c) => (
              <option key={c.id} value={c.virtual ? c.name : c.id}>{c.name}</option>
            ))}
          </select>
        </div>

        <div className="col-md-5">
          <label className="ttm-field-lbl">Status</label>
          <div className="ttm-radio-row mt-1">
            <label className="ttm-radio-lbl">
              <input type="radio" name="subj_status" checked={form.status === 'active'} onChange={() => setForm({ ...form, status: 'active' })} />
              Active
            </label>
            <label className="ttm-radio-lbl">
              <input type="radio" name="subj_status" checked={form.status === 'inactive'} onChange={() => setForm({ ...form, status: 'inactive' })} />
              Inactive
            </label>
          </div>
        </div>

        <div className="col-12">
          <label className="ttm-field-lbl">Description</label>
          <textarea
            rows={3}
            className="form-control form-control-sm"
            placeholder="Brief syllabus focus, core topics, or notes…"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </div>
      </form>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 2. Subject Details & Safe-Delete Reference Inspector Modal
// -----------------------------------------------------------------------------
export function SubjectDetailModal({ open, onClose, subjectId, onToggleStatus, canManage }) {
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !subjectId) return;
    let active = true;
    setLoading(true);
    setError('');
    apiGet(`/school/subjects/${subjectId}/details`)
      .then((res) => { if (active) setData(res.data); })
      .catch((err) => { if (active) setError(err.message || 'Could not load subject details.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, subjectId]);

  const subj = data?.subject;
  const refs = data?.references || { totalReferences: 0, breakdown: [] };
  const assignments = data?.assignments || [];

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      icon={BookOpen}
      title={subj ? `${subj.name} (${subj.code || '—'})` : 'Subject Details'}
      subtitle="Curriculum metadata, class assignments, and academic record usage"
    >
      {loading && <div className="text-center py-4 text-muted small">Loading subject details…</div>}
      {error && <div className="alert alert-danger small py-2">{error}</div>}
      {!loading && subj && (
        <div className="d-flex flex-column gap-3">
          <div className="p-3 rounded border bg-light d-flex justify-content-between align-items-start flex-wrap gap-2">
            <div>
              <div className="d-flex align-items-center gap-2 flex-wrap mb-1">
                <strong className="fs-5">{subj.name}</strong>
                <span className="badge bg-white text-dark border">{subj.code || 'No code'}</span>
                <span className="subj-cat-pill" style={categoryBadgeStyle(subj.category_color)}>{subj.category_name}</span>
                <span className={`subj-status-btn ${subj.status}`} style={{ cursor: 'default' }}>
                  {subj.status === 'active' ? 'Active' : 'Inactive'}
                </span>
              </div>
              <div className="small text-muted">{subj.description || 'No description provided.'}</div>
            </div>
            {canManage && onToggleStatus && (
              <button
                type="button"
                className={`btn btn-sm ${subj.status === 'active' ? 'btn-outline-secondary' : 'btn-outline-success'}`}
                onClick={async () => {
                  await onToggleStatus(subj);
                  const refreshed = await apiGet(`/school/subjects/${subj.id}/details`);
                  setData(refreshed.data);
                }}
              >
                {subj.status === 'active' ? 'Deactivate Subject' : 'Activate Subject'}
              </button>
            )}
          </div>

          <div>
            <div className="fw-bold small mb-2">Assigned Classes &amp; Teachers ({assignments.length})</div>
            {assignments.length === 0 ? (
              <div className="text-muted small border rounded p-3 text-center">Not currently assigned to any classes.</div>
            ) : (
              <div className="subj-table-wrap">
                <table className="subj-table">
                  <thead>
                    <tr>
                      <th>Class</th>
                      <th>Section</th>
                      <th>Assigned Teacher</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assignments.map((a) => (
                      <tr key={a.id}>
                        <td className="fw-semibold">{a.classes?.name || 'Class'}</td>
                        <td>{a.sections?.name || <span className="text-muted">All sections</span>}</td>
                        <td>{a.school_users?.full_name || <span className="text-muted">Unassigned</span>}</td>
                        <td><span className={`subj-status-btn ${a.status || 'active'}`} style={{ cursor: 'default' }}>{a.status || 'active'}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <div className="fw-bold small mb-2">Academic Record References ({refs.totalReferences})</div>
            {refs.totalReferences === 0 ? (
              <div className="alert alert-success py-2 px-3 small mb-0">
                This subject is not referenced by any timetable lessons, exams, attendance sessions, or marks. It can be safely deleted if needed.
              </div>
            ) : (
              <div className="p-2 px-3 rounded border bg-warning-subtle small">
                <div className="fw-semibold mb-1 text-warning-emphasis">
                  Protected from hard deletion while referenced by active school records:
                </div>
                <div className="d-flex flex-wrap gap-2">
                  {refs.breakdown.map((b) => (
                    <span key={b.key} className="badge bg-white text-dark border">
                      {b.label}: <strong>{b.count}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 3. Configurable Subject Categories Modal
// -----------------------------------------------------------------------------
export function CategoryManagerModal({ open, onClose, categories = [], schemaReady, onSaved }) {
  const [name, setName] = useState('');
  const [color, setColor] = useState('#2563eb');
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setEditing(null);
    setName('');
    setColor('#2563eb');
    setError('');
  }, [open]);

  async function saveCategory(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    try {
      if (editing) {
        await apiPatch(`/school/subjects/categories/${editing.id}`, { name: name.trim(), color });
        toast.success('Category updated.');
      } else {
        await apiPost('/school/subjects/categories', { name: name.trim(), color });
        toast.success('Category added.');
      }
      setEditing(null);
      setName('');
      onSaved?.();
    } catch (err) {
      setError(err.message || 'Could not save category.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteCategory(cat) {
    setBusy(true);
    setError('');
    try {
      await apiDelete(`/school/subjects/categories/${cat.id}`);
      toast.success(`Deleted category "${cat.name}".`);
      onSaved?.();
    } catch (err) {
      setError(err.message || 'Cannot delete category.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      icon={Tag}
      title="Subject Categories"
      subtitle="Manage configurable categories used to organize your school curriculum"
    >
      {!schemaReady && (
        <div className="alert alert-warning small py-2">
          Apply <code>0030_subjects_management.sql</code> to customize and persist school-specific categories.
        </div>
      )}
      {error && <div className="alert alert-danger small py-2">{error}</div>}

      <form onSubmit={saveCategory} className="d-flex gap-2 align-items-end mb-3 pb-3 border-bottom">
        <div className="flex-grow-1">
          <label className="ttm-field-lbl">{editing ? `Rename "${editing.name}"` : 'New Category Name'}</label>
          <input type="text" className="form-control form-control-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Vocational Studies" required disabled={!schemaReady} />
        </div>
        <div>
          <label className="ttm-field-lbl">Color</label>
          <input type="color" className="form-control form-control-color form-control-sm" value={color} onChange={(e) => setColor(e.target.value)} disabled={!schemaReady} style={{ width: 46, height: 31 }} />
        </div>
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !schemaReady}>
          <Plus size={14} /> {editing ? 'Update' : 'Add'}
        </button>
        {editing && (
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => { setEditing(null); setName(''); }}>Cancel</button>
        )}
      </form>

      <div className="d-flex flex-column gap-2" style={{ maxHeight: 310, overflowY: 'auto' }}>
        {categories.map((cat) => (
          <div key={cat.id} className="d-flex align-items-center justify-content-between p-2 border rounded bg-light">
            <span className="subj-cat-pill" style={categoryBadgeStyle(cat.color)}>{cat.name}</span>
            {!cat.virtual && (
              <div className="d-flex gap-1">
                <button
                  type="button"
                  className="btn btn-sm btn-outline-primary py-0 px-2"
                  style={{ fontSize: '0.73rem' }}
                  onClick={() => { setEditing(cat); setName(cat.name); setColor(cat.color || '#2563eb'); }}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger py-0 px-2"
                  disabled={busy}
                  onClick={() => deleteCategory(cat)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 4. Assign Subjects to Class / Section Modal (supports batch selection)
// -----------------------------------------------------------------------------
export function AssignClassSubjectsModal({
  open,
  onClose,
  subjects = [],
  classes = [],
  sections = [],
  academicYears = [],
  teachers = [],
  existingAssignments = [],
  defaultClassId,
  defaultSectionId,
  defaultYearId,
  schemaReady,
  onSaved,
}) {
  const [classId, setClassId] = useState(defaultClassId || '');
  const [sectionId, setSectionId] = useState(defaultSectionId || '');
  const [yearId, setYearId] = useState(defaultYearId || '');
  const [teacherId, setTeacherId] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setQuery('');
    setSelectedIds([]);
    setTeacherId('');
    setClassId(defaultClassId || classes[0]?.id || '');
    setSectionId(defaultSectionId || '');
    setYearId(defaultYearId || '');
  }, [open, defaultClassId, defaultSectionId, defaultYearId, classes]);

  const classSections = useMemo(
    () => sections.filter((s) => s.class_id === classId),
    [sections, classId],
  );

  const alreadyAssignedIds = useMemo(() => new Set(
    existingAssignments
      .filter((cs) => cs.class_id === classId
        && (!schemaReady || ((!sectionId && !cs.section_id) || cs.section_id === sectionId))
        && (!schemaReady || !yearId || !cs.academic_year_id || cs.academic_year_id === yearId))
      .map((cs) => cs.subject_id),
  ), [existingAssignments, classId, sectionId, yearId, schemaReady]);

  const availableSubjects = useMemo(() => {
    const term = query.trim().toLowerCase();
    return subjects.filter((s) => {
      if (s.status === 'inactive') return false;
      if (alreadyAssignedIds.has(s.id)) return false;
      if (!term) return true;
      return `${s.name} ${s.code || ''} ${s.category_name || ''}`.toLowerCase().includes(term);
    });
  }, [subjects, alreadyAssignedIds, query]);

  function toggleId(id) {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!classId || selectedIds.length === 0) {
      setError('Select a class and at least one subject.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiPost('/school/subjects/class-subjects', {
        class_id: classId,
        section_id: sectionId || null,
        academic_year_id: yearId || null,
        teacher_id: teacherId || null,
        subject_ids: selectedIds,
        status: 'active',
      });
      toast.success(`Assigned ${selectedIds.length} subject(s) successfully.`);
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err.message || 'Could not assign subjects.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      icon={Layers}
      title="Assign Subjects to Class"
      subtitle="Link active curriculum subjects to a class/section and optionally assign a default teacher"
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form="assign-cs-form" className="btn btn-primary d-inline-flex align-items-center gap-1" disabled={busy || selectedIds.length === 0}>
            <Save size={14} /> {busy ? 'Assigning…' : `Assign (${selectedIds.length})`}
          </button>
        </>
      )}
    >
      <form id="assign-cs-form" onSubmit={handleSubmit}>
        {error && <div className="alert alert-danger py-2 px-3 small mb-3">{error}</div>}
        <div className="row g-2 mb-3">
          {schemaReady && (
            <div className="col-md-3">
              <label className="ttm-field-lbl">Academic Year</label>
              <select className="form-select form-select-sm" value={yearId} onChange={(e) => setYearId(e.target.value)}>
                <option value="">All / General</option>
                {academicYears.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
              </select>
            </div>
          )}
          <div className={schemaReady ? 'col-md-3' : 'col-md-6'}>
            <label className="ttm-field-lbl">Class <span className="req">*</span></label>
            <select
              className="form-select form-select-sm"
              value={classId}
              onChange={(e) => { setClassId(e.target.value); setSectionId(''); setSelectedIds([]); }}
              required
            >
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          {schemaReady && (
            <div className="col-md-3">
              <label className="ttm-field-lbl">Section</label>
              <select className="form-select form-select-sm" value={sectionId} onChange={(e) => { setSectionId(e.target.value); setSelectedIds([]); }}>
                <option value="">All Sections (Whole Class)</option>
                {classSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
          )}
          <div className={schemaReady ? 'col-md-3' : 'col-md-6'}>
            <label className="ttm-field-lbl">Default Teacher (Optional)</label>
            <select className="form-select form-select-sm" value={teacherId} onChange={(e) => setTeacherId(e.target.value)} disabled={!schemaReady}>
              <option value="">Assign teacher later…</option>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
            </select>
          </div>
        </div>

        <div className="d-flex justify-content-between align-items-center mb-2 gap-2">
          <div className="subj-search-box" style={{ maxWidth: 320 }}>
            <Search size={14} />
            <input type="text" className="form-control form-control-sm" placeholder="Filter available subjects…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </div>
          <div className="d-flex gap-2 small">
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setSelectedIds(availableSubjects.map((s) => s.id))}>Select All</button>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setSelectedIds([])}>Clear</button>
          </div>
        </div>

        <div className="border rounded p-2 bg-light" style={{ maxHeight: 280, overflowY: 'auto' }}>
          {availableSubjects.length === 0 ? (
            <div className="text-center text-muted small py-3">
              All active subjects are already assigned to this class/section (or none match your filter).
            </div>
          ) : (
            <div className="row g-2">
              {availableSubjects.map((s) => {
                const checked = selectedIds.includes(s.id);
                return (
                  <div key={s.id} className="col-md-6">
                    <label className={`d-flex align-items-center justify-content-between p-2 rounded border bg-white ${checked ? 'border-primary bg-primary-subtle' : ''}`} style={{ cursor: 'pointer' }}>
                      <div className="d-flex align-items-center gap-2 min-width-0">
                        <input type="checkbox" checked={checked} onChange={() => toggleId(s.id)} />
                        <span className="fw-semibold small text-truncate">{s.name}</span>
                        <span className="text-muted small">({s.code || '—'})</span>
                      </div>
                      <span className="subj-cat-pill" style={categoryBadgeStyle(s.category_color)}>{s.category_name}</span>
                    </label>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 5. Edit Class Subject Assignment Modal (Teacher, Section, Year, Status)
// -----------------------------------------------------------------------------
export function EditClassSubjectModal({ open, onClose, assignment, sections = [], academicYears = [], teachers = [], onSaved }) {
  const [form, setForm] = useState({ section_id: '', academic_year_id: '', teacher_id: '', status: 'active' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || !assignment) return;
    setError('');
    setForm({
      section_id: assignment.section_id || '',
      academic_year_id: assignment.academic_year_id || '',
      teacher_id: assignment.teacher_id || '',
      status: assignment.status || 'active',
    });
  }, [open, assignment]);

  const classSections = useMemo(
    () => sections.filter((s) => !assignment?.class_id || s.class_id === assignment.class_id),
    [sections, assignment?.class_id],
  );

  async function handleSave(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await apiPatch(`/school/subjects/class-subjects/${assignment.id}`, {
        section_id: form.section_id || null,
        academic_year_id: form.academic_year_id || null,
        teacher_id: form.teacher_id || null,
        status: form.status || 'active',
      });
      toast.success('Class subject assignment updated.');
      onSaved?.();
      onClose();
    } catch (err) {
      setError(err.message || 'Could not update class subject assignment.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      icon={Users}
      title={assignment ? `Edit Class Subject — ${assignment.subjects?.name || ''}` : 'Edit Assignment'}
      subtitle={assignment?.classes?.name || ''}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form="edit-cs-form" className="btn btn-primary" disabled={busy}>
            <Save size={14} className="me-1" /> {busy ? 'Saving…' : 'Save Assignment'}
          </button>
        </>
      )}
    >
      <form id="edit-cs-form" onSubmit={handleSave} className="row g-3">
        {error && <div className="col-12"><div className="alert alert-danger py-2 small mb-0">{error}</div></div>}

        <div className="col-md-6">
          <label className="ttm-field-lbl">Academic Year</label>
          <select className="form-select form-select-sm" value={form.academic_year_id} onChange={(e) => setForm({ ...form, academic_year_id: e.target.value })}>
            <option value="">All / General</option>
            {academicYears.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
          </select>
        </div>

        <div className="col-md-6">
          <label className="ttm-field-lbl">Section</label>
          <select className="form-select form-select-sm" value={form.section_id} onChange={(e) => setForm({ ...form, section_id: e.target.value })}>
            <option value="">All Sections (Whole Class)</option>
            {classSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>

        <div className="col-md-7">
          <label className="ttm-field-lbl">Assigned Teacher</label>
          <select className="form-select form-select-sm" value={form.teacher_id} onChange={(e) => setForm({ ...form, teacher_id: e.target.value })}>
            <option value="">Unassigned</option>
            {teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
          </select>
        </div>

        <div className="col-md-5">
          <label className="ttm-field-lbl">Status</label>
          <select className="form-select form-select-sm" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </form>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 6. Import Subjects Modal (CSV / XLSX preview & commit)
// -----------------------------------------------------------------------------
export function ImportSubjectsModal({ open, onClose, onImported }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setPreview(null);
    setError('');
  }, [open]);

  async function runPreview(chosen) {
    if (!chosen) return;
    setBusy(true);
    setError('');
    setPreview(null);
    try {
      const fd = new FormData();
      fd.append('file', chosen);
      const res = await apiUpload('/school/subjects/import/preview', fd);
      setPreview(res.data);
    } catch (err) {
      setError(err.message || 'Could not parse uploaded file.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCommit() {
    if (!preview?.can_import) return;
    setBusy(true);
    setError('');
    try {
      const rows = (preview.rows || []).filter((r) => r.valid).map((r) => ({
        name: r.name,
        code: r.code,
        category_id: r.category_id,
        category: r.category_name,
        description: r.description,
        status: r.status,
      }));
      const res = await apiPost('/school/subjects/import/commit', { rows });
      toast.success(`Imported ${res.data?.created || rows.length} subject(s).`);
      onImported?.();
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to import subjects.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      icon={Upload}
      title="Import Subjects (CSV / XLSX)"
      subtitle="Upload the completed Subjects template to validate duplicates and import into your catalog"
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!preview?.can_import || busy} onClick={handleCommit}>
            <CheckCircle2 size={14} className="me-1" /> {busy ? 'Importing…' : `Import ${preview?.valid_rows || 0} Subject(s)`}
          </button>
        </>
      )}
    >
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 p-2 rounded border bg-light mb-3">
        <input
          type="file"
          accept=".csv,.xlsx,.xls"
          className="form-control form-control-sm"
          style={{ maxWidth: 360 }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) { setFile(f); runPreview(f); }
          }}
        />
        {file && (
          <button type="button" className="btn btn-sm btn-outline-primary" disabled={busy} onClick={() => runPreview(file)}>
            <FileSpreadsheet size={14} className="me-1" /> Re-check File
          </button>
        )}
      </div>

      {error && <div className="alert alert-danger py-2 small d-flex align-items-center gap-2"><XCircle size={15} /> {error}</div>}
      {busy && <div className="text-center py-4 small text-muted">Validating subjects against existing catalog…</div>}

      {preview && (
        <>
          <div className="d-flex gap-3 mb-2 small">
            <span>Total: <strong>{preview.total_rows}</strong></span>
            <span className="text-success">Valid: <strong>{preview.valid_rows}</strong></span>
            <span className="text-danger">Errors: <strong>{preview.invalid_rows}</strong></span>
          </div>
          <div className="table-responsive" style={{ maxHeight: 330 }}>
            <table className="table table-sm table-bordered mb-0" style={{ fontSize: '0.79rem' }}>
              <thead className="table-light">
                <tr>
                  <th>Row</th>
                  <th>Status</th>
                  <th>Subject Name</th>
                  <th>Code</th>
                  <th>Category</th>
                  <th>Description</th>
                  <th>Validation</th>
                </tr>
              </thead>
              <tbody>
                {(preview.rows || []).map((r) => (
                  <tr key={r.rowNumber} className={r.valid ? '' : 'table-danger'}>
                    <td>#{r.rowNumber}</td>
                    <td>{r.valid ? <span className="badge bg-success">Valid</span> : <span className="badge bg-danger">Error</span>}</td>
                    <td>{r.name || '—'}</td>
                    <td>{r.code || '—'}</td>
                    <td>{r.category_name || 'Other'}</td>
                    <td>{r.description || '—'}</td>
                    <td className="text-danger">{r.errors?.join(' ') || <span className="text-success">OK</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}
