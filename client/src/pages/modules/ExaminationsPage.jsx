/**
 * Examinations: configure the examination, its class/section/subject scopes,
 * flexible assessment components, grading scale, deadline and submission
 * instructions in one controlled operation.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, BookOpen, CalendarClock, ClipboardList, ExternalLink, Info, Plus,
  RefreshCw, Settings2, Trash2, Users,
} from 'lucide-react';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { Badge, EmptyState, PageHeader, Spinner, StatusBadge, dateOnly, dateTime } from '../../components/ui/Basics.jsx';
import { SchoolIdentityRibbon } from '../../components/brand/SchoolIdentityBanner.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import EntityPage from '../../components/EntityPage.jsx';
import { RESOURCES } from '../../config/resources.jsx';
import { isTeacherOnlyAccount } from '../../components/timetable/teacherTimetable.js';
import TeacherExaminationsPage from '../school/TeacherExaminationsPage.jsx';

const STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'scheduled', label: 'Scheduled' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
];

const newScope = () => ({
  class_id: '', section_id: '', subject_id: '', teacher_id: '', total_marks: 100,
  exam_date: '', instructions: '', components: [],
});
const newComponent = () => ({ name: '', weight_percent: 100, maximum_marks: 100, is_required: true });
const emptyForm = () => ({
  name: '', examination_type_id: '', academic_year_id: '', term_id: '', grading_scale_id: '',
  submission_deadline: '', instructions: '', status: 'draft', scopes: [newScope()],
});

export default function ExaminationsPage({ query = {} }) {
  const { profile, can } = useAuth();
  if (isTeacherOnlyAccount(profile, can)) {
    return <TeacherExaminationsPage />;
  }
  return <AdminExaminationsPage query={query} />;
}

function AdminExaminationsPage({ query = {} }) {
  const { t } = useTranslation();
  const { can } = useAuth();

  const [open, setOpen] = useState(Boolean(query.create));
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [form, setForm] = useState(emptyForm);

  const list = useApi('/examinations', { pageSize: 100 });
  const types = useApi('/examination-types', { pageSize: 200 });
  const years = useApi('/academic-years', { pageSize: 200, is_current: true });
  const allYears = useApi('/academic-years', { pageSize: 200 });
  const terms = useApi('/terms', { pageSize: 200, ...(form.academic_year_id ? { academic_year_id: form.academic_year_id } : {}) });
  const classes = useApi('/classes', { pageSize: 200 });
  const sections = useApi('/sections', { pageSize: 500 });
  const subjects = useApi('/subjects', { pageSize: 200 });
  const scopes = useApi('/exam-class-subjects', { pageSize: 300 });
  const teachers = useApi('/school/teachers', undefined, can('users.view') || can('teachers.view') || can('timetable.view'));
  const gradeScales = useApi('/grade-scales', { pageSize: 100 });

  const yearOptions = useMemo(() => (allYears.data?.length ? allYears.data : years.data || []), [allYears.data, years.data]);
  const sectionsByClass = useMemo(() => {
    const map = new Map();
    for (const section of sections.data || []) {
      if (!map.has(section.class_id)) map.set(section.class_id, []);
      map.get(section.class_id).push(section);
    }
    return map;
  }, [sections.data]);

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const setScope = (index, patch) => setForm((prev) => ({
    ...prev,
    scopes: prev.scopes.map((scope, i) => (i === index ? { ...scope, ...patch } : scope)),
  }));
  const setComponent = (scopeIndex, compIndex, patch) => setForm((prev) => ({
    ...prev,
    scopes: prev.scopes.map((scope, i) => (i !== scopeIndex ? scope : {
      ...scope,
      components: scope.components.map((component, j) => (j === compIndex ? { ...component, ...patch } : component)),
    })),
  }));

  function componentSum(scope) {
    return (scope.components || []).reduce((sum, component) => sum + Number(component.maximum_marks || 0), 0);
  }

  function scopeMismatch(scope) {
    if (!scope.components.length) return false;
    return Math.abs(componentSum(scope) - Number(scope.total_marks || 0)) > 0.01;
  }

  async function create() {
    setFormError('');
    const missing = {};
    if (form.name.trim().length < 2) missing.name = t('modules.examNameRequired', { defaultValue: 'Give the examination a name (2+ characters)' });
    const usable = form.scopes.filter((scope) => scope.class_id && scope.subject_id);
    if (!usable.length) missing.scopes = t('modules.needOneScope', { defaultValue: 'Add at least one class + subject scope' });
    if (usable.some(scopeMismatch)) {
      missing.scopes = 'Each scope with assessment components must have component maximums that add up to the total maximum marks.';
    }
    setFieldErrors(missing);
    if (Object.keys(missing).length) return;

    setBusy(true);
    try {
      await apiPost('/examinations', {
        name: form.name.trim(),
        status: form.status,
        ...(form.examination_type_id ? { examination_type_id: form.examination_type_id } : {}),
        ...(form.academic_year_id ? { academic_year_id: form.academic_year_id } : {}),
        ...(form.term_id ? { term_id: form.term_id } : {}),
        ...(form.grading_scale_id ? { grading_scale_id: form.grading_scale_id } : {}),
        ...(form.submission_deadline ? { submission_deadline: new Date(form.submission_deadline).toISOString() } : {}),
        ...(form.instructions.trim() ? { instructions: form.instructions.trim() } : {}),
        scopes: usable.map((scope) => ({
          class_id: scope.class_id,
          ...(scope.section_id ? { section_id: scope.section_id } : {}),
          subject_id: scope.subject_id,
          ...(scope.teacher_id ? { teacher_id: scope.teacher_id } : {}),
          total_marks: Number(scope.total_marks) || 100,
          ...(scope.exam_date ? { exam_date: scope.exam_date } : {}),
          ...(scope.instructions.trim() ? { instructions: scope.instructions.trim() } : {}),
          ...(scope.components.filter((component) => component.name.trim()).length
            ? {
              components: scope.components.filter((component) => component.name.trim()).map((component, index) => ({
                name: component.name.trim(),
                weight_percent: Number(component.weight_percent) || 100,
                maximum_marks: Number(component.maximum_marks) || 0,
                sort_order: index,
                is_required: component.is_required !== false,
              })),
            }
            : {}),
        })),
      });
      toast.success(t('modules.examCreated', { defaultValue: 'Examination created' }));
      setOpen(false);
      setForm(emptyForm());
      setFieldErrors({});
      list.reload();
      scopes.reload();
    } catch (error) {
      setFormError(error.message);
      if (Array.isArray(error.details)) {
        setFieldErrors(Object.fromEntries(error.details.map((detail) => [detail.field, detail.message])));
      } else if (error.details && typeof error.details === 'object') {
        setFieldErrors(error.details);
      }
      if (error.status === 403) {
        setFormError(t('modules.forbiddenCreate', { defaultValue: 'Your role is not allowed to create examinations.' }));
      }
    } finally {
      setBusy(false);
    }
  }

  const columns = [
    {
      key: 'name',
      label: t('modules.examination', { defaultValue: 'Examination' }),
      render: (row) => (
        <div>
          <div className="fw-semibold small">{row.name || row.title || `${String(row.id).slice(0, 8)}`}</div>
          <div className="text-muted small">{dateOnly(row.created_at)}</div>
        </div>
      ),
    },
    {
      key: 'status',
      label: t('common.status'),
      render: (row) => (
        <div className="d-flex flex-column gap-1">
          <StatusBadge value={row.status} />
          <span className="text-muted small">{(scopes.data || []).filter((scope) => scope.examination_id === row.id).length} {t('modules.scopesLower', { defaultValue: 'scopes' })}</span>
        </div>
      ),
    },
    {
      key: 'examination_type_id',
      label: t('modules.examination-types', { defaultValue: 'Examination type' }),
      render: (row) => <span className="small">{row.examination_types?.name || (types.data || []).find((x) => x.id === row.examination_type_id)?.name || '—'}</span>,
    },
    {
      key: 'academic_year_id',
      label: t('modules.academic-years', { defaultValue: 'Academic year' }),
      render: (row) => <span className="small">{row.academic_years?.name || yearOptions.find((year) => year.id === row.academic_year_id)?.name || '—'}</span>,
    },
    {
      key: 'submission_deadline',
      label: 'Submission deadline',
      render: (row) => (
        <div className="small">
          {row.submission_deadline ? dateTime(row.submission_deadline) : <span className="text-muted">Not set</span>}
        </div>
      ),
    },
    {
      key: 'actions',
      label: t('common.actions'),
      render: (row) => (
        <div className="d-flex flex-wrap gap-1">
          <Link className="btn btn-sm btn-outline-primary" to={`/m/marks?examination_id=${row.id}`}>
            <ClipboardList size={13} className="me-1" />{t('modules.marks', { defaultValue: 'Marks' })}
          </Link>
          <Link className="btn btn-sm btn-outline-secondary" to={`/m/results?examination_id=${row.id}`}>
            <Settings2 size={13} className="me-1" />Results
          </Link>
          <Link className="btn btn-sm btn-outline-secondary" to={`/m/report-card?examination_id=${row.id}`}>
            <ExternalLink size={13} className="me-1" />{t('modules.report-card', { defaultValue: 'Report card' })}
          </Link>
        </div>
      ),
    },
  ];

  return (
    <>
      <SchoolIdentityRibbon sectionLabel={t('modules.examinations', { defaultValue: 'Examinations' })} className="mb-3" />
      <PageHeader
        title={t('modules.examinations', { defaultValue: 'Examinations' })}
        subtitle={t('modules.examinationsHint', { defaultValue: 'Configure the examination, its class/section/subject scopes, assessment components, grading scale and submission deadline in one place.' })}
        actions={(
          <>
            <button className="btn btn-outline-secondary btn-sm d-flex align-items-center gap-1"
              onClick={() => { list.reload(); scopes.reload(); }}>
              <RefreshCw size={14} /> {t('common.refresh')}
            </button>
            {can('examinations.create') && (
              <button className="btn btn-primary btn-sm d-flex align-items-center gap-1" onClick={() => { setFormError(''); setFieldErrors({}); setOpen(true); }}>
                <Plus size={14} /> {t('modules.newExamination', { defaultValue: 'New examination' })}
              </button>
            )}
            <Link className="btn btn-outline-dark btn-sm" to="/m/results">{t('modules.results', { defaultValue: 'Results Management' })}</Link>
          </>
        )}
      />

      {list.error && (
        <div className="alert alert-warning d-flex justify-content-between align-items-center">
          <div>
            <div className="fw-semibold">{t('modules.examListMissing', { defaultValue: 'The examination list is not served by the API yet.' })}</div>
            <div className="small">{list.error.message}</div>
          </div>
          <button className="btn btn-sm btn-outline-dark" onClick={list.reload}>{t('common.retry')}</button>
        </div>
      )}

      {list.loading && !list.data && <div className="card-soft p-4"><Spinner label={t('common.loading')} /></div>}

      {!list.loading && !list.error && !(list.data || []).length && (
        <div className="card-soft p-4">
          <EmptyState title={t('modules.noExaminations', { defaultValue: 'No examinations created yet' })}
            hint={t('modules.noExaminationsHint', { defaultValue: 'Create one to open marks entry for its classes and subjects.' })} />
        </div>
      )}

      {!list.loading && !list.error && (list.data || []).length > 0 && (
        <DataTable columns={columns} rows={list.data} loading={list.loading} error={list.error} onRetry={list.reload} />
      )}

      <div className="mt-4">
        <EntityPage config={{ ...RESOURCES['exam-class-subjects'], key: 'exam-class-subjects' }}
          title={t('modules.examScope', { defaultValue: 'Class + subject scope' })}
          subtitle={t('modules.examScopeHint', { defaultValue: 'Add a missing scope to an existing examination, or correct its total marks.' })} />
      </div>

      <Modal open={open} onClose={() => setOpen(false)} size="xl"
        title={t('modules.newExamination', { defaultValue: 'New examination' })}
        subtitle="Name the examination, then configure each class/section/subject scope and its assessment structure."
        footer={(
          <>
            <button className="btn btn-outline-secondary" onClick={() => setOpen(false)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={create} disabled={busy}>{busy ? 'Creating…' : t('modules.createExamination', { defaultValue: 'Create examination' })}</button>
          </>
        )}>
        {formError && <div className="alert alert-danger py-2 small">{formError}</div>}

        <div className="row">
          <div className="col-12 col-md-6 mb-3">
            <label className="form-label small fw-semibold" htmlFor="ex-name">{t('modules.name', { defaultValue: 'Name' })}<span className="text-danger"> *</span></label>
            <input id="ex-name" className={`form-control${fieldErrors.name ? ' is-invalid' : ''}`} value={form.name}
              placeholder={t('modules.examNamePlaceholder', { defaultValue: 'e.g. Term 1 final examination' })}
              onChange={(event) => set({ name: event.target.value })} />
            {fieldErrors.name && <div className="form-text text-danger small">{fieldErrors.name}</div>}
          </div>
          <div className="col-6 col-md-3 mb-3">
            <label className="form-label small fw-semibold" htmlFor="ex-type">{t('modules.examination-types', { defaultValue: 'Examination type' })}</label>
            <select id="ex-type" className="form-select" value={form.examination_type_id} onChange={(event) => set({ examination_type_id: event.target.value })}>
              <option value="">{t('common.none')}</option>
              {(types.data || []).map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-3 mb-3">
            <label className="form-label small fw-semibold" htmlFor="ex-status">{t('common.status')}</label>
            <select id="ex-status" className="form-select" value={form.status} onChange={(event) => set({ status: event.target.value })}>
              {STATUSES.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-4 mb-3">
            <label className="form-label small fw-semibold" htmlFor="ex-year">{t('modules.academic-years', { defaultValue: 'Academic year' })}</label>
            <select id="ex-year" className="form-select" value={form.academic_year_id}
              onChange={(event) => set({ academic_year_id: event.target.value, term_id: '' })}>
              <option value="">{t('common.none')}</option>
              {yearOptions.map((year) => <option key={year.id} value={year.id}>{year.name}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-4 mb-3">
            <label className="form-label small fw-semibold" htmlFor="ex-term">{t('modules.terms', { defaultValue: 'Term' })}</label>
            <select id="ex-term" className="form-select" value={form.term_id} onChange={(event) => set({ term_id: event.target.value })}>
              <option value="">{t('common.none')}</option>
              {(terms.data || []).map((term) => <option key={term.id} value={term.id}>{term.name}</option>)}
            </select>
          </div>
          <div className="col-6 col-md-4 mb-3">
            <label className="form-label small fw-semibold" htmlFor="ex-scale">Grading scale</label>
            <select id="ex-scale" className="form-select" value={form.grading_scale_id} onChange={(event) => set({ grading_scale_id: event.target.value })}>
              <option value="">Use school default</option>
              {(gradeScales.data || []).map((scale) => <option key={scale.id} value={scale.id}>{scale.name}{scale.is_default ? ' (default)' : ''}</option>)}
            </select>
          </div>
          <div className="col-12 col-md-6 mb-3">
            <label className="form-label small fw-semibold" htmlFor="ex-deadline"><CalendarClock size={14} className="me-1" />Submission deadline</label>
            <input id="ex-deadline" type="datetime-local" className="form-control" value={form.submission_deadline}
              onChange={(event) => set({ submission_deadline: event.target.value })} />
            <div className="form-text">Teachers cannot submit after this deadline. Leave blank to allow any time.</div>
          </div>
          <div className="col-12 col-md-6 mb-3">
            <label className="form-label small fw-semibold" htmlFor="ex-instructions">Submission instructions</label>
            <textarea id="ex-instructions" className="form-control" rows={2} value={form.instructions} maxLength={2000}
              placeholder="e.g. Enter marks from the signed mark sheet and check every student before submitting."
              onChange={(event) => set({ instructions: event.target.value })} />
          </div>
        </div>

        <div className="d-flex justify-content-between align-items-center mt-2 mb-2">
          <div>
            <div className="fw-semibold">{t('modules.scopesTitle', { defaultValue: 'Scopes (class / section / subject)' })}</div>
            <div className="marks-muted-small">Each scope becomes one controlled marks sheet for the assigned teacher.</div>
          </div>
          <button type="button" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1"
            onClick={() => set({ scopes: [...form.scopes, newScope()] })}>
            <Plus size={14} /> {t('modules.addScope', { defaultValue: 'Add scope' })}
          </button>
        </div>
        {fieldErrors.scopes && <div className="form-text text-danger small mb-2">{fieldErrors.scopes}</div>}

        {form.scopes.map((scope, index) => {
          const sectionOptions = sectionsByClass.get(scope.class_id) || [];
          const mismatch = scopeMismatch(scope);
          return (
            <div className="card-soft p-3 mb-3" key={index}>
              <div className="d-flex justify-content-between align-items-center mb-2">
                <div className="fw-semibold d-flex align-items-center gap-2">
                  <span className="marks-student-index">{index + 1}</span> Scope {index + 1}
                </div>
                {form.scopes.length > 1 && (
                  <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => set({ scopes: form.scopes.filter((_, i) => i !== index) })}
                    title={t('modules.removeScope', { defaultValue: 'Remove scope' })}>
                    <Trash2 size={13} /> Remove
                  </button>
                )}
              </div>
              <div className="row g-2 align-items-end">
                <div className="col-12 col-md-3">
                  <label className="form-label small fw-semibold mb-1">{t('modules.class', { defaultValue: 'Class' })}</label>
                  <select className="form-select form-select-sm" value={scope.class_id} onChange={(event) => setScope(index, { class_id: event.target.value, section_id: '' })}>
                    <option value="">{t('modules.selectClass', { defaultValue: 'Select class' })}</option>
                    {(classes.data || []).map((cls) => <option key={cls.id} value={cls.id}>{cls.name}</option>)}
                  </select>
                </div>
                <div className="col-6 col-md-2">
                  <label className="form-label small fw-semibold mb-1">Section</label>
                  <select className="form-select form-select-sm" value={scope.section_id} onChange={(event) => setScope(index, { section_id: event.target.value })} disabled={!scope.class_id}>
                    <option value="">All sections</option>
                    {sectionOptions.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
                  </select>
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label small fw-semibold mb-1">{t('modules.subject', { defaultValue: 'Subject' })}</label>
                  <select className="form-select form-select-sm" value={scope.subject_id} onChange={(event) => setScope(index, { subject_id: event.target.value })}>
                    <option value="">{t('modules.selectSubject', { defaultValue: 'Select subject' })}</option>
                    {(subjects.data || []).map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
                  </select>
                </div>
                <div className="col-6 col-md-2">
                  <label className="form-label small fw-semibold mb-1">{t('modules.totalMarks', { defaultValue: 'Total marks' })}</label>
                  <input type="number" min="1" step="any" className="form-control form-control-sm" value={scope.total_marks}
                    onChange={(event) => setScope(index, { total_marks: event.target.value })} />
                </div>
                <div className="col-6 col-md-2">
                  <label className="form-label small fw-semibold mb-1">Exam date</label>
                  <input type="date" className="form-control form-control-sm" value={scope.exam_date}
                    onChange={(event) => setScope(index, { exam_date: event.target.value })} />
                </div>
                <div className="col-12 col-md-4">
                  <label className="form-label small fw-semibold mb-1">Assigned teacher</label>
                  <select className="form-select form-select-sm" value={scope.teacher_id} onChange={(event) => setScope(index, { teacher_id: event.target.value })}>
                    <option value="">Resolve from class/subject assignment</option>
                    {(teachers.data || []).map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.full_name}{teacher.roles?.length ? ` · ${teacher.roles.join(', ')}` : ''}</option>)}
                  </select>
                </div>
                <div className="col-12 col-md-8">
                  <label className="form-label small fw-semibold mb-1">Scope instructions</label>
                  <input className="form-control form-control-sm" value={scope.instructions} maxLength={1000}
                    placeholder="Optional instructions for this class/subject"
                    onChange={(event) => setScope(index, { instructions: event.target.value })} />
                </div>
              </div>

              <div className="d-flex justify-content-between align-items-center mt-3 mb-1">
                <div>
                  <div className="fw-semibold small">Assessment components</div>
                  <div className="marks-muted-small">Leave empty to enter one total mark out of {scope.total_marks || 0}. Components are never hardcoded.</div>
                </div>
                <div className="d-flex align-items-center gap-2">
                  {scope.components.length > 0 && (
                    <Badge tone={mismatch ? 'warn' : 'ok'}>
                      Components total {componentSum(scope)} / {Number(scope.total_marks) || 0}
                    </Badge>
                  )}
                  <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                    onClick={() => setScope(index, { components: [...scope.components, newComponent()] })}>
                    <Plus size={13} /> Add component
                  </button>
                </div>
              </div>

              {scope.components.length > 0 && (
                <div className="marks-component-editor">
                  {scope.components.map((component, compIndex) => (
                    <div className="row g-2 align-items-end mb-1" key={compIndex}>
                      <div className="col-12 col-md-4">
                        <label className="form-label small fw-semibold mb-1">Component name</label>
                        <input className="form-control form-control-sm" value={component.name} placeholder="e.g. Continuous assessment"
                          onChange={(event) => setComponent(index, compIndex, { name: event.target.value })} />
                      </div>
                      <div className="col-4 col-md-2">
                        <label className="form-label small fw-semibold mb-1">Maximum</label>
                        <input type="number" min="0.01" step="any" className="form-control form-control-sm" value={component.maximum_marks}
                          onChange={(event) => setComponent(index, compIndex, { maximum_marks: event.target.value })} />
                      </div>
                      <div className="col-4 col-md-2">
                        <label className="form-label small fw-semibold mb-1">Weight %</label>
                        <input type="number" min="0" max="100" step="any" className="form-control form-control-sm" value={component.weight_percent}
                          onChange={(event) => setComponent(index, compIndex, { weight_percent: event.target.value })} />
                      </div>
                      <div className="col-4 col-md-2">
                        <label className="form-label small fw-semibold mb-1 d-block">Required</label>
                        <div className="form-check form-switch">
                          <input className="form-check-input" type="checkbox" checked={component.is_required !== false}
                            onChange={(event) => setComponent(index, compIndex, { is_required: event.target.checked })} />
                          <span className="form-check-label small">Must be filled</span>
                        </div>
                      </div>
                      <div className="col-12 col-md-2 text-md-end">
                        <button type="button" className="btn btn-sm btn-outline-danger w-100"
                          onClick={() => setScope(index, { components: scope.components.filter((_, i) => i !== compIndex) })}>
                          <Trash2 size={13} /> Remove
                        </button>
                      </div>
                    </div>
                  ))}
                  {mismatch && (
                    <div className="marks-banner marks-banner-warn mt-2">
                      <AlertTriangle size={16} />
                      <div>Component maximums must add up to the scope total marks ({scope.total_marks}).</div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        <div className="marks-banner marks-banner-info">
          <Info size={17} />
          <div>
            The marks sheet shows each configured component with its maximum, auto-calculates the total, percentage and grade,
            and enforces the configured maximums. Teachers only see the scopes assigned to them.
          </div>
        </div>
      </Modal>

      {!can('examinations.create') && (
        <div className="alert alert-light border small mt-3 mb-0">
          {t('modules.cannotCreate', { defaultValue: 'You can review examinations but your role cannot create them.' })}
        </div>
      )}
    </>
  );
}
