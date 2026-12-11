import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowDown, ArrowUp, BookOpen, Calendar, CheckCircle2, Clock, Coffee,
  Download, Edit3, FileSpreadsheet, FileText, GitBranch, History, Layers,
  Plus, Save, Settings, ShieldAlert, Trash2, Upload, Users, XCircle,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { Modal } from '../ui/Modal.jsx';
import { apiDelete, apiGet, apiPatch, apiPost, apiUpload, downloadFile } from '../../api/client.js';

export const SCHOOL_DAYS_ORDER = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

export function fmtTimeHHMM(v) {
  if (!v) return '';
  return String(v).slice(0, 5);
}

export function subjectColorClass(subjectId, subjects = []) {
  const palette = ['ttm-c-blue', 'ttm-c-green', 'ttm-c-purple', 'ttm-c-amber', 'ttm-c-teal', 'ttm-c-indigo', 'ttm-c-rose', 'ttm-c-emerald'];
  if (!subjectId) return palette[0];
  const idx = subjects.findIndex((s) => s.id === subjectId);
  if (idx >= 0) return palette[idx % palette.length];
  let hash = 0;
  for (let i = 0; i < String(subjectId).length; i += 1) {
    hash = ((hash * 31) + String(subjectId).charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

function timesOverlap(aStart, aEnd, bStart, bEnd) {
  const s1 = fmtTimeHHMM(aStart);
  const e1 = fmtTimeHHMM(aEnd);
  const s2 = fmtTimeHHMM(bStart);
  const e2 = fmtTimeHHMM(bEnd);
  if (!s1 || !e1 || !s2 || !e2) return false;
  return s1 < e2 && s2 < e1;
}

// -----------------------------------------------------------------------------
// 1. Add / Edit Lesson Modal
// -----------------------------------------------------------------------------
export function LessonModal({
  open,
  onClose,
  timetable,
  enabledDays = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'],
  periodSlots = [],
  lesson,
  presetDay,
  presetPeriod,
  presetStartTime,
  presetEndTime,
  catalog,
  lessons = [],
  breaks = [],
  canManageClassSubjects,
  onSaved,
  onRefreshCatalog,
}) {
  const [form, setForm] = useState({
    day_of_week: enabledDays[0] || 'Saturday',
    period_number: 1,
    subject_id: '',
    teacher_id: '',
    classroom_id: '',
    start_time: '08:00',
    end_time: '08:40',
    notes: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [showAssignSubj, setShowAssignSubj] = useState(false);
  const [assignSubjectIds, setAssignSubjectIds] = useState([]);
  const [assignSubjQuery, setAssignSubjQuery] = useState('');
  const [assigningSubj, setAssigningSubj] = useState(false);

  // Filter strictly to subjects assigned to this timetable's Class, Section, and Academic Year
  const classSubjects = useMemo(() => {
    if (!timetable?.class_id) return [];
    const linkedIds = new Set(
      (catalog?.classSubjects || [])
        .filter((cs) => (
          cs.class_id === timetable.class_id
          && cs.status !== 'inactive'
          && (!cs.section_id || !timetable.section_id || cs.section_id === timetable.section_id)
          && (!cs.academic_year_id || !timetable.academic_year_id || cs.academic_year_id === timetable.academic_year_id)
        ))
        .map((cs) => cs.subject_id),
    );
    return (catalog?.subjects || []).filter((s) => linkedIds.has(s.id) && s.status !== 'inactive');
  }, [catalog, timetable?.class_id, timetable?.section_id, timetable?.academic_year_id]);

  const unassignedSubjects = useMemo(() => {
    const assignedIds = new Set(classSubjects.map((s) => s.id));
    return (catalog?.subjects || []).filter((s) => !assignedIds.has(s.id));
  }, [catalog, classSubjects]);

  const eligibleTeachers = useMemo(() => {
    const allTeachers = catalog?.teachers || [];
    if (!timetable?.class_id || !form.subject_id) return allTeachers;
    const allRules = catalog?.teacherAssignments || [];
    const subjectScoped = allRules.filter((ta) => ta.subject_id === form.subject_id);
    if (!subjectScoped.length) return allTeachers;
    const classExact = subjectScoped.filter((ta) => ta.class_id === timetable.class_id);
    const schoolWideSubject = subjectScoped.filter((ta) => !ta.class_id);
    const pool = classExact.length > 0 ? classExact : schoolWideSubject;
    if (pool.length > 0) {
      const allowedIds = new Set(pool.map((r) => r.school_user_id));
      return allTeachers.filter((t) => allowedIds.has(t.id));
    }
    const classRules = allRules.filter((ta) => ta.class_id === timetable.class_id && ta.subject_id);
    if (classRules.length > 0) {
      const allowedIds = new Set(subjectScoped.map((r) => r.school_user_id));
      return allTeachers.filter((t) => allowedIds.has(t.id));
    }
    return allTeachers;
  }, [catalog, timetable?.class_id, form.subject_id]);

  useEffect(() => {
    if (!open) return;
    setError('');
    setShowAssignSubj(false);
    setAssignSubjectIds([]);
    setAssignSubjQuery('');
    if (lesson) {
      setForm({
        day_of_week: lesson.day_of_week || enabledDays[0] || 'Saturday',
        period_number: Number(lesson.period_number) || 1,
        subject_id: lesson.subject_id || '',
        teacher_id: lesson.teacher_id || '',
        classroom_id: lesson.classroom_id || '',
        start_time: fmtTimeHHMM(lesson.start_time) || '08:00',
        end_time: fmtTimeHHMM(lesson.end_time) || '08:40',
        notes: lesson.notes || '',
      });
    } else {
      const defPeriod = Number(presetPeriod) || periodSlots[0]?.period_number || 1;
      const configuredSlot = periodSlots.find((s) => Number(s.period_number) === defPeriod);
      const startHour = 7 + Math.min(defPeriod, 12);
      const fallbackStart = `${String(startHour).padStart(2, '0')}:00`;
      const fallbackEnd = `${String(startHour).padStart(2, '0')}:40`;
      setForm({
        day_of_week: presetDay && enabledDays.includes(presetDay) ? presetDay : (enabledDays[0] || 'Saturday'),
        period_number: defPeriod,
        subject_id: classSubjects[0]?.id || '',
        teacher_id: '',
        classroom_id: catalog?.classrooms?.[0]?.id || '',
        start_time: fmtTimeHHMM(presetStartTime) || fmtTimeHHMM(configuredSlot?.start_time) || fallbackStart,
        end_time: fmtTimeHHMM(presetEndTime) || fmtTimeHHMM(configuredSlot?.end_time) || fallbackEnd,
        notes: '',
      });
    }
  }, [open, lesson, presetDay, presetPeriod, presetStartTime, presetEndTime, enabledDays, periodSlots, classSubjects, catalog?.classrooms]);

  // Keep teacher selection valid when subject changes
  useEffect(() => {
    if (!open || !form.subject_id) return;
    if (form.teacher_id && eligibleTeachers.some((t) => t.id === form.teacher_id)) return;
    setForm((prev) => ({
      ...prev,
      teacher_id: eligibleTeachers.length === 1 ? eligibleTeachers[0].id : (prev.teacher_id && eligibleTeachers.some((t) => t.id === prev.teacher_id) ? prev.teacher_id : (eligibleTeachers[0]?.id || '')),
    }));
  }, [open, form.subject_id, eligibleTeachers, form.teacher_id]);

  // Quick local warning for same-timetable break or slot overlap before submit
  const localWarning = useMemo(() => {
    if (!form.start_time || !form.end_time) return '';
    if (form.end_time <= form.start_time) return 'End time must be later than start time.';
    for (const brk of breaks || []) {
      const brkDays = brk.applicable_days?.length ? brk.applicable_days : enabledDays;
      if (brkDays.includes(form.day_of_week) && timesOverlap(form.start_time, form.end_time, brk.start_time, brk.end_time)) {
        return `Overlaps break "${brk.break_name}" (${fmtTimeHHMM(brk.start_time)}–${fmtTimeHHMM(brk.end_time)}).`;
      }
    }
    for (const other of lessons || []) {
      if (lesson && other.id === lesson.id) continue;
      if (other.day_of_week !== form.day_of_week) continue;
      if (Number(other.period_number) === Number(form.period_number)) {
        return `Period ${form.period_number} is already scheduled on ${form.day_of_week}.`;
      }
      if (timesOverlap(form.start_time, form.end_time, other.start_time, other.end_time)) {
        return `Time overlaps Period ${other.period_number} (${fmtTimeHHMM(other.start_time)}–${fmtTimeHHMM(other.end_time)}) on ${form.day_of_week}.`;
      }
    }
    return '';
  }, [form, breaks, enabledDays, lessons, lesson]);

  const filteredUnassignedSubjects = useMemo(() => {
    const q = assignSubjQuery.trim().toLowerCase();
    if (!q) return unassignedSubjects;
    return unassignedSubjects.filter((s) => `${s.name} ${s.code || ''}`.toLowerCase().includes(q));
  }, [unassignedSubjects, assignSubjQuery]);

  function toggleAssignSubjectId(id) {
    setAssignSubjectIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function assignSubjectToClass() {
    if (!assignSubjectIds.length || !timetable?.class_id) return;
    setAssigningSubj(true);
    try {
      await apiPost('/school/subjects/class-subjects', {
        class_id: timetable.class_id,
        section_id: timetable.section_id || null,
        academic_year_id: timetable.academic_year_id || null,
        subject_ids: assignSubjectIds,
      });
      toast.success(`Assigned ${assignSubjectIds.length} subject(s) to class.`);
      const firstId = assignSubjectIds[0];
      setShowAssignSubj(false);
      setAssignSubjectIds([]);
      setAssignSubjQuery('');
      await onRefreshCatalog?.();
      setForm((prev) => ({ ...prev, subject_id: prev.subject_id || firstId }));
    } catch (e) {
      toast.error(e.message || 'Could not assign subject(s) to class.');
    } finally {
      setAssigningSubj(false);
    }
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!form.subject_id) {
      setError('Select an assigned subject for this class.');
      return;
    }
    if (!form.teacher_id) {
      setError('Every lesson must have an assigned teacher.');
      return;
    }
    if (form.end_time <= form.start_time) {
      setError('End time must be strictly after start time.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        day_of_week: form.day_of_week,
        period_number: Number(form.period_number),
        subject_id: form.subject_id,
        teacher_id: form.teacher_id,
        classroom_id: form.classroom_id || null,
        start_time: form.start_time,
        end_time: form.end_time,
        notes: form.notes?.trim() || null,
      };
      let savedLesson = null;
      if (lesson?.id) {
        const res = await apiPatch(`/school/timetables/${timetable.id}/lessons/${lesson.id}`, payload);
        savedLesson = res.data;
        toast.success('Lesson updated.');
      } else {
        const res = await apiPost(`/school/timetables/${timetable.id}/lessons`, payload);
        savedLesson = res.data;
        toast.success('Lesson scheduled.');
      }
      onSaved?.({ lesson: savedLesson });
      onClose();
    } catch (err) {
      setError(err.message || 'Could not save lesson.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!lesson?.id) return;
    setBusy(true);
    setError('');
    try {
      await apiDelete(`/school/timetables/${timetable.id}/lessons/${lesson.id}`);
      toast.success('Lesson removed.');
      onSaved?.({ deletedLessonId: lesson.id });
      onClose();
    } catch (err) {
      setError(err.message || 'Could not delete lesson.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      icon={Calendar}
      title={lesson ? `Edit Lesson — Period ${lesson.period_number}` : 'Schedule Lesson'}
      subtitle={timetable ? `${timetable.classes?.name || ''} ${timetable.sections?.name || ''} · ${timetable.name}` : ''}
      footer={(
        <div className="d-flex w-100 justify-content-between align-items-center flex-wrap gap-2">
          <div>
            {lesson?.id && timetable?.status === 'draft' && (
              <button type="button" className="btn btn-outline-danger btn-sm d-inline-flex align-items-center gap-1" disabled={busy} onClick={handleDelete}>
                <Trash2 size={14} /> Remove Lesson
              </button>
            )}
          </div>
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" form="ttm-lesson-form" className="btn btn-primary d-inline-flex align-items-center gap-1" disabled={busy}>
              <Save size={15} /> {busy ? 'Saving…' : lesson ? 'Save Lesson' : 'Add Lesson'}
            </button>
          </div>
        </div>
      )}
    >
      <form id="ttm-lesson-form" onSubmit={handleSubmit}>
        {timetable && (
          <div className="d-flex flex-wrap gap-2 p-2 px-3 rounded border bg-light mb-3 small">
            <span><strong>Year:</strong> {timetable.academic_years?.name || '—'}</span>
            <span>· <strong>Class:</strong> {timetable.classes?.name || '—'}</span>
            {timetable.sections?.name && <span>· <strong>Section:</strong> {timetable.sections.name}</span>}
            <span>· <strong>Day:</strong> {form.day_of_week}</span>
            <span>· <strong>Period:</strong> {form.period_number}</span>
          </div>
        )}
        {(error || localWarning) && (
          <div className={`alert ${error ? 'alert-danger' : 'alert-warning'} d-flex align-items-start gap-2 py-2 px-3 mb-3`} style={{ fontSize: '0.84rem' }}>
            <AlertTriangle size={17} className="mt-1 flex-shrink-0" />
            <div>{error || localWarning}</div>
          </div>
        )}

        <div className="row g-3">
          <div className="col-md-3">
            <label className="ttm-field-lbl">School Day <span className="req">*</span></label>
            <select
              className="form-select form-select-sm"
              value={form.day_of_week}
              onChange={(e) => setForm({ ...form, day_of_week: e.target.value })}
            >
              {enabledDays.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>

          <div className="col-md-3">
            <label className="ttm-field-lbl">Period <span className="req">*</span></label>
            {periodSlots.length > 0 ? (
              <select
                className="form-select form-select-sm"
                value={form.period_number}
                onChange={(e) => {
                  const pNum = Number(e.target.value) || 1;
                  const slot = periodSlots.find((s) => Number(s.period_number) === pNum);
                  setForm((prev) => ({
                    ...prev,
                    period_number: pNum,
                    start_time: (!lesson && slot?.start_time) ? fmtTimeHHMM(slot.start_time) : prev.start_time,
                    end_time: (!lesson && slot?.end_time) ? fmtTimeHHMM(slot.end_time) : prev.end_time,
                  }));
                }}
              >
                {periodSlots.map((s) => (
                  <option key={s.period_number} value={s.period_number}>
                    {s.name} ({fmtTimeHHMM(s.start_time)}–{fmtTimeHHMM(s.end_time)})
                  </option>
                ))}
                {!periodSlots.some((s) => Number(s.period_number) === Number(form.period_number)) && (
                  <option value={form.period_number}>Period {form.period_number}</option>
                )}
              </select>
            ) : (
              <input
                type="number"
                min={1}
                max={30}
                className="form-control form-control-sm"
                value={form.period_number}
                onChange={(e) => setForm({ ...form, period_number: Number(e.target.value) || 1 })}
                required
              />
            )}
          </div>

          <div className="col-md-3">
            <label className="ttm-field-lbl">Start Time <span className="req">*</span></label>
            <input
              type="time"
              className="form-control form-control-sm"
              value={form.start_time}
              onChange={(e) => setForm({ ...form, start_time: e.target.value })}
              required
            />
          </div>

          <div className="col-md-3">
            <label className="ttm-field-lbl">End Time <span className="req">*</span></label>
            <input
              type="time"
              className="form-control form-control-sm"
              value={form.end_time}
              onChange={(e) => setForm({ ...form, end_time: e.target.value })}
              required
            />
          </div>

          <div className="col-md-6">
            <div className="d-flex justify-content-between align-items-center mb-1">
              <label className="ttm-field-lbl mb-0">Subject (Assigned to Class) <span className="req">*</span></label>
              {canManageClassSubjects && unassignedSubjects.length > 0 && (
                <button
                  type="button"
                  className="btn btn-link btn-sm p-0 text-decoration-none"
                  style={{ fontSize: '0.74rem' }}
                  onClick={() => setShowAssignSubj((v) => !v)}
                >
                  + Assign Class Subject
                </button>
              )}
            </div>
            <select
              className="form-select form-select-sm"
              value={form.subject_id}
              onChange={(e) => setForm({ ...form, subject_id: e.target.value })}
              required
            >
              <option value="">Select subject…</option>
              {classSubjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}{s.code ? ` (${s.code})` : ''}</option>
              ))}
            </select>
            {classSubjects.length === 0 && (
              <div className="text-danger mt-1" style={{ fontSize: '0.73rem' }}>
                No subjects are assigned to this class yet. {canManageClassSubjects ? 'Use "+ Assign Class Subject" above to authorize subjects.' : ''}
              </div>
            )}

            {showAssignSubj && (
              <div className="subj-pick-box mt-2 d-flex flex-column gap-2">
                <div className="d-flex justify-content-between align-items-center gap-2 flex-wrap">
                  <span className="small fw-semibold">
                    Select subjects to authorize ({assignSubjectIds.length} selected)
                  </span>
                  <div className="d-flex gap-1">
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary py-0 px-2"
                      style={{ fontSize: '0.72rem' }}
                      onClick={() => setAssignSubjectIds((prev) => Array.from(new Set([...prev, ...filteredUnassignedSubjects.map((s) => s.id)])))}
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary py-0 px-2"
                      style={{ fontSize: '0.72rem' }}
                      disabled={assignSubjectIds.length === 0}
                      onClick={() => setAssignSubjectIds([])}
                    >
                      Clear
                    </button>
                  </div>
                </div>
                {unassignedSubjects.length > 6 && (
                  <input
                    type="text"
                    className="form-control form-control-sm"
                    placeholder="Filter subjects…"
                    value={assignSubjQuery}
                    onChange={(e) => setAssignSubjQuery(e.target.value)}
                  />
                )}
                <div className="d-grid gap-1" style={{ maxHeight: 150, overflowY: 'auto' }}>
                  {filteredUnassignedSubjects.map((s) => {
                    const checked = assignSubjectIds.includes(s.id);
                    return (
                      <label
                        key={s.id}
                        className={`subj-pick-item d-flex align-items-center gap-2 p-1 px-2 small ${checked ? 'is-selected' : ''}`}
                        style={{ cursor: 'pointer' }}
                      >
                        <input
                          type="checkbox"
                          className="form-check-input mt-0"
                          checked={checked}
                          onChange={() => toggleAssignSubjectId(s.id)}
                        />
                        <span className="fw-semibold text-truncate">{s.name}</span>
                        {s.code && <span className="text-muted">({s.code})</span>}
                      </label>
                    );
                  })}
                  {filteredUnassignedSubjects.length === 0 && (
                    <div className="text-muted small text-center py-2">No matching subjects.</div>
                  )}
                </div>
                <div className="d-flex justify-content-end gap-2">
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    onClick={() => { setShowAssignSubj(false); setAssignSubjectIds([]); }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={assignSubjectIds.length === 0 || assigningSubj}
                    onClick={assignSubjectToClass}
                  >
                    {assigningSubj ? 'Adding…' : `Assign (${assignSubjectIds.length})`}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="col-md-6">
            <label className="ttm-field-lbl">Assigned Teacher <span className="req">*</span></label>
            <select
              className="form-select form-select-sm"
              value={form.teacher_id}
              onChange={(e) => setForm({ ...form, teacher_id: e.target.value })}
              required
            >
              <option value="">Select teacher…</option>
              {eligibleTeachers.map((t) => (
                <option key={t.id} value={t.id}>{t.full_name}{t.email ? ` (${t.email})` : ''}</option>
              ))}
            </select>
            <div className="text-muted mt-1" style={{ fontSize: '0.72rem' }}>
              {form.subject_id && eligibleTeachers.length === 0
                ? 'No qualified/assigned teachers found for this subject. Update Teacher Assignments first.'
                : 'Showing eligible teachers based on subject/class assignment rules.'}
            </div>
          </div>

          <div className="col-md-6">
            <label className="ttm-field-lbl">Classroom</label>
            <select
              className="form-select form-select-sm"
              value={form.classroom_id}
              onChange={(e) => setForm({ ...form, classroom_id: e.target.value })}
            >
              <option value="">Unassigned / Not specified</option>
              {(catalog?.classrooms || []).map((rm) => (
                <option key={rm.id} value={rm.id}>{rm.name}{rm.capacity ? ` (Cap ${rm.capacity})` : ''}</option>
              ))}
            </select>
          </div>

          <div className="col-md-6">
            <label className="ttm-field-lbl">Notes (Optional)</label>
            <input
              type="text"
              maxLength={500}
              className="form-control form-control-sm"
              placeholder="e.g. Lab Session, Quiz, Double Lesson"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </div>
        </div>
      </form>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 2. Break Time Manager Modal
// -----------------------------------------------------------------------------
export function BreakModal({ open, onClose, timetable, breaks = [], enabledDays = [], onSaved }) {
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({
    break_type: 'short',
    break_name: 'Short Break',
    start_time: '09:20',
    end_time: '09:40',
    applicable_days: enabledDays,
    description: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setEditing(null);
    setError('');
    setForm({
      break_type: 'short',
      break_name: 'Short Break',
      start_time: '09:20',
      end_time: '09:40',
      applicable_days: enabledDays.length ? enabledDays : ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'],
      description: '',
    });
  }, [open, enabledDays]);

  function startEdit(brk) {
    setEditing(brk);
    setError('');
    setForm({
      break_type: brk.break_type || 'short',
      break_name: brk.break_name || 'Break',
      start_time: fmtTimeHHMM(brk.start_time) || '09:20',
      end_time: fmtTimeHHMM(brk.end_time) || '09:40',
      applicable_days: brk.applicable_days?.length ? brk.applicable_days : enabledDays,
      description: brk.description || '',
    });
  }

  function toggleDay(day) {
    setForm((prev) => {
      const exists = prev.applicable_days.includes(day);
      const next = exists ? prev.applicable_days.filter((d) => d !== day) : SCHOOL_DAYS_ORDER.filter((d) => prev.applicable_days.includes(d) || d === day);
      return { ...prev, applicable_days: next };
    });
  }

  async function saveBreak(e) {
    e.preventDefault();
    setError('');
    if (!form.applicable_days.length) {
      setError('Select at least one applicable school day for this break.');
      return;
    }
    setBusy(true);
    try {
      if (editing?.id) {
        await apiPatch(`/school/timetables/${timetable.id}/breaks/${editing.id}`, form);
        toast.success('Break updated.');
      } else {
        await apiPost(`/school/timetables/${timetable.id}/breaks`, form);
        toast.success('Break added.');
      }
      setEditing(null);
      onSaved?.();
    } catch (err) {
      setError(err.message || 'Could not save break.');
    } finally {
      setBusy(false);
    }
  }

  async function removeBreak(id) {
    setBusy(true);
    setError('');
    try {
      await apiDelete(`/school/timetables/${timetable.id}/breaks/${id}`);
      toast.success('Break removed.');
      if (editing?.id === id) setEditing(null);
      onSaved?.();
    } catch (err) {
      setError(err.message || 'Could not remove break.');
    } finally {
      setBusy(false);
    }
  }

  const readOnly = timetable?.status !== 'draft';

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      icon={Coffee}
      title="Manage Break Times"
      subtitle={timetable ? `${timetable.name} (${timetable.status})` : 'Configure breaks between lessons'}
    >
      {error && (
        <div className="alert alert-danger py-2 px-3 mb-3" style={{ fontSize: '0.84rem' }}>{error}</div>
      )}

      {readOnly && (
        <div className="alert alert-info py-2 px-3 mb-3" style={{ fontSize: '0.83rem' }}>
          This timetable is <strong>{timetable?.status}</strong>. Create a New Draft Version in Settings or Header to edit break schedules.
        </div>
      )}

      <div className="mb-3">
        <div className="fw-semibold mb-2" style={{ fontSize: '0.85rem' }}>Configured Breaks ({breaks.length})</div>
        {breaks.length === 0 ? (
          <div className="text-muted small border rounded p-3 text-center bg-light">No breaks added yet.</div>
        ) : (
          <div className="d-flex flex-column gap-2">
            {breaks.map((b) => (
              <div key={b.id} className="d-flex align-items-center justify-content-between gap-2 p-2 border rounded bg-light">
                <div>
                  <div className="fw-semibold" style={{ fontSize: '0.86rem' }}>
                    {b.break_name} <span className="badge bg-secondary-subtle text-secondary ms-1 text-uppercase" style={{ fontSize: '0.67rem' }}>{b.break_type}</span>
                  </div>
                  <div className="text-muted" style={{ fontSize: '0.76rem' }}>
                    {fmtTimeHHMM(b.start_time)}–{fmtTimeHHMM(b.end_time)} · Days: {(b.applicable_days || []).join(', ')}
                    {b.description ? ` · ${b.description}` : ''}
                  </div>
                </div>
                {!readOnly && (
                  <div className="d-flex gap-1">
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => startEdit(b)}><Edit3 size={13} /></button>
                    <button type="button" className="btn btn-sm btn-outline-danger" disabled={busy} onClick={() => removeBreak(b.id)}><Trash2 size={13} /></button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {!readOnly && (
        <form onSubmit={saveBreak} className="border-top pt-3">
          <div className="fw-semibold mb-2" style={{ fontSize: '0.86rem' }}>{editing ? `Edit: ${editing.break_name}` : 'Add New Break'}</div>
          <div className="row g-2">
            <div className="col-md-4">
              <label className="ttm-field-lbl">Break Type</label>
              <select
                className="form-select form-select-sm"
                value={form.break_type}
                onChange={(e) => {
                  const val = e.target.value;
                  const defaults = { short: 'Short Break', lunch: 'Lunch Break', prayer: 'Prayer Break', custom: form.break_name || 'Break' };
                  setForm((prev) => ({ ...prev, break_type: val, break_name: editing ? prev.break_name : defaults[val] }));
                }}
              >
                <option value="short">Short Break</option>
                <option value="lunch">Lunch Break</option>
                <option value="prayer">Prayer Break</option>
                <option value="custom">Custom Break</option>
              </select>
            </div>
            <div className="col-md-4">
              <label className="ttm-field-lbl">Break Name <span className="req">*</span></label>
              <input type="text" className="form-control form-control-sm" value={form.break_name} onChange={(e) => setForm({ ...form, break_name: e.target.value })} required />
            </div>
            <div className="col-md-2">
              <label className="ttm-field-lbl">Start <span className="req">*</span></label>
              <input type="time" className="form-control form-control-sm" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} required />
            </div>
            <div className="col-md-2">
              <label className="ttm-field-lbl">End <span className="req">*</span></label>
              <input type="time" className="form-control form-control-sm" value={form.end_time} onChange={(e) => setForm({ ...form, end_time: e.target.value })} required />
            </div>
            <div className="col-12">
              <label className="ttm-field-lbl">Applicable Days</label>
              <div className="d-flex flex-wrap gap-1">
                {SCHOOL_DAYS_ORDER.map((day) => {
                  const on = form.applicable_days.includes(day);
                  return (
                    <button
                      type="button"
                      key={day}
                      className={`btn btn-sm ${on ? 'btn-primary' : 'btn-outline-secondary'}`}
                      style={{ fontSize: '0.73rem', padding: '0.2rem 0.55rem' }}
                      onClick={() => toggleDay(day)}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="col-12">
              <label className="ttm-field-lbl">Optional Description</label>
              <input type="text" className="form-control form-control-sm" placeholder="Optional details (e.g. Dhuhr Prayer)" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
            <div className="col-12 d-flex justify-content-end gap-2 mt-2">
              {editing && (
                <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setEditing(null)}>Cancel Edit</button>
              )}
              <button type="submit" className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1" disabled={busy}>
                <Plus size={14} /> {editing ? 'Update Break' : 'Add Break'}
              </button>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 3. Timetable Settings (Period Configuration + School Days + Breaks + Versions + Audit)
// -----------------------------------------------------------------------------
function minsFromTime(hhmm) {
  const s = fmtTimeHHMM(hhmm);
  if (!s || !s.includes(':')) return 8 * 60;
  const [h, m] = s.split(':').map(Number);
  return ((h || 0) * 60) + (m || 0);
}

function hhmmFromMins(total) {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, total));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}

export function TimetableSettingsModal({
  open,
  onClose,
  timetable,
  enabledDays = [],
  periodSlots = [],
  periodsPerDay = 6,
  lessons = [],
  breaks = [],
  versions = [],
  auditLogs = [],
  initialTab = 'periods',
  onOpenBreaks,
  onSaved,
  onSelectTimetableId,
}) {
  const [tab, setTab] = useState(initialTab);
  const [days, setDays] = useState(enabledDays);
  const [applySchoolWide, setApplySchoolWide] = useState(false);
  const [slots, setSlots] = useState([]);
  const [targetPeriodCount, setTargetPeriodCount] = useState(periodsPerDay || 6);
  const [saveSchoolPeriodsDefault, setSaveSchoolPeriodsDefault] = useState(false);
  const [changeNote, setChangeNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTab(initialTab || 'periods');
    setDays(enabledDays.length ? enabledDays : ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday']);
    const seeded = (periodSlots?.length ? periodSlots : Array.from({ length: periodsPerDay || 6 }, (_, i) => ({
      period_number: i + 1,
      name: `Period ${i + 1}`,
      start_time: hhmmFromMins((8 * 60) + (i * 40)),
      end_time: hhmmFromMins((8 * 60) + ((i + 1) * 40)),
    }))).map((s) => ({
      period_number: Number(s.period_number) || 1,
      name: s.name || `Period ${s.period_number}`,
      start_time: fmtTimeHHMM(s.start_time) || '08:00',
      end_time: fmtTimeHHMM(s.end_time) || '08:40',
    }));
    setSlots(seeded);
    setTargetPeriodCount(seeded.length);
    setSaveSchoolPeriodsDefault(false);
    setError('');
    setChangeNote('');
  }, [open, initialTab, enabledDays, periodSlots, periodsPerDay]);

  const affectedLessonsWarning = useMemo(() => {
    const activeNums = new Set(slots.map((s) => Number(s.period_number)));
    const affected = (lessons || []).filter((l) => !activeNums.has(Number(l.period_number)));
    if (!affected.length) return '';
    const periodsList = [...new Set(affected.map((l) => l.period_number))].sort((a, b) => a - b);
    return `Warning: ${affected.length} existing lesson(s) are scheduled in Period ${periodsList.join(', ')}. Saving will keep those lesson records preserved intact without deleting them.`;
  }, [slots, lessons]);

  function applyPeriodsCount(nextCountRaw) {
    const nextCount = Math.max(1, Math.min(30, Number(nextCountRaw) || 1));
    setTargetPeriodCount(nextCount);
    setSlots((prev) => {
      const copy = [...prev];
      if (nextCount < copy.length) {
        return copy.slice(0, nextCount);
      }
      while (copy.length < nextCount) {
        const prevSlot = copy[copy.length - 1];
        const nextNum = prevSlot ? Number(prevSlot.period_number) + 1 : copy.length + 1;
        const startMins = prevSlot ? minsFromTime(prevSlot.end_time) : (8 * 60);
        copy.push({
          period_number: nextNum,
          name: `Period ${nextNum}`,
          start_time: hhmmFromMins(startMins),
          end_time: hhmmFromMins(startMins + 40),
        });
      }
      return copy;
    });
  }

  function addPeriodRow() {
    applyPeriodsCount(slots.length + 1);
  }

  function removePeriodRow(idx) {
    if (slots.length <= 1) return;
    setSlots((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      setTargetPeriodCount(next.length);
      return next;
    });
  }

  function movePeriodRow(idx, dir) {
    const swapIdx = idx + dir;
    if (swapIdx < 0 || swapIdx >= slots.length) return;
    setSlots((prev) => {
      const next = [...prev];
      const a = next[idx];
      const b = next[swapIdx];
      // Swap position and reassign period numbers cleanly matching row order
      next[idx] = { ...b, period_number: idx + 1, name: /^Period \d+$/i.test(b.name) ? `Period ${idx + 1}` : b.name };
      next[swapIdx] = { ...a, period_number: swapIdx + 1, name: /^Period \d+$/i.test(a.name) ? `Period ${swapIdx + 1}` : a.name };
      return next;
    });
  }

  async function savePeriodConfig() {
    if (!timetable?.id) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiPost(`/school/timetables/${timetable.id}/periods`, {
        periods_per_day: slots.length,
        period_slots: slots,
        save_as_school_default: saveSchoolPeriodsDefault,
      });
      toast.success(`Saved ${slots.length} period(s) per day cleanly.`);
      if (res.data?.warnings?.length) {
        toast.warning(res.data.warnings[0]);
      }
      onSaved?.();
    } catch (err) {
      setError(err.message || 'Could not save period configuration.');
    } finally {
      setBusy(false);
    }
  }

  function toggleDay(day) {
    setDays((prev) => {
      const exists = prev.includes(day);
      if (exists && prev.length <= 1) return prev;
      return exists ? prev.filter((d) => d !== day) : SCHOOL_DAYS_ORDER.filter((d) => prev.includes(d) || d === day);
    });
  }

  async function saveDays() {
    if (!timetable?.id) return;
    setBusy(true);
    setError('');
    try {
      await apiPost(`/school/timetables/${timetable.id}/days`, {
        school_days: days,
        apply_school_wide: applySchoolWide,
      });
      toast.success('Configured school days updated.');
      onSaved?.();
    } catch (err) {
      setError(err.message || 'Could not update school days.');
    } finally {
      setBusy(false);
    }
  }

  async function createNewVersion() {
    if (!timetable?.id) return;
    setBusy(true);
    setError('');
    try {
      const res = await apiPost(`/school/timetables/${timetable.id}/new-version`, { change_note: changeNote.trim() || undefined });
      const newId = res.data?.id || res.data?.new_timetable_id;
      toast.success(`Draft Version v${res.data?.version} created.`);
      onSaved?.();
      if (newId) onSelectTimetableId?.(newId);
      onClose();
    } catch (err) {
      setError(err.message || 'Could not create new draft version.');
    } finally {
      setBusy(false);
    }
  }

  const readOnly = timetable?.status !== 'draft';

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      icon={Settings}
      title="Timetable Settings & Period Configuration"
      subtitle={timetable ? `${timetable.name} · v${timetable.version || 1} (${timetable.status})` : ''}
    >
      <div className="d-flex flex-wrap gap-2 border-bottom pb-2 mb-3">
        <button type="button" className={`btn btn-sm ${tab === 'periods' ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setTab('periods')}>
          <Layers size={14} className="me-1" /> Periods Per Day ({slots.length})
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'days' ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setTab('days')}>
          <Calendar size={14} className="me-1" /> School Days
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'breaks' ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setTab('breaks')}>
          <Coffee size={14} className="me-1" /> Breaks ({breaks.length})
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'versions' ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setTab('versions')}>
          <GitBranch size={14} className="me-1" /> Versions ({versions.length})
        </button>
        <button type="button" className={`btn btn-sm ${tab === 'audit' ? 'btn-primary' : 'btn-outline-secondary'}`} onClick={() => setTab('audit')}>
          <History size={14} className="me-1" /> Audit Log ({auditLogs.length})
        </button>
      </div>

      {error && <div className="alert alert-danger py-2 px-3 mb-3 small">{error}</div>}

      {tab === 'periods' && (
        <div>
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 p-2 px-3 rounded border bg-light mb-3">
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <label className="small fw-bold mb-0">Periods Per Day:</label>
              <input
                type="number"
                min={1}
                max={30}
                className="form-control form-control-sm"
                style={{ width: 78 }}
                value={targetPeriodCount}
                disabled={readOnly}
                onChange={(e) => applyPeriodsCount(e.target.value)}
              />
              <div className="d-flex gap-1 flex-wrap">
                {[5, 6, 7, 8, 9].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={`btn btn-sm ${slots.length === n ? 'btn-primary' : 'btn-outline-secondary'}`}
                    style={{ fontSize: '0.73rem', padding: '0.15rem 0.5rem' }}
                    disabled={readOnly}
                    onClick={() => applyPeriodsCount(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            {!readOnly && (
              <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1" onClick={addPeriodRow}>
                <Plus size={14} /> Add Period
              </button>
            )}
          </div>

          {affectedLessonsWarning && (
            <div className="alert alert-warning py-2 px-3 mb-3 small d-flex align-items-center gap-2">
              <AlertTriangle size={16} className="flex-shrink-0" />
              <span>{affectedLessonsWarning}</span>
            </div>
          )}

          <div className="table-responsive border rounded mb-3" style={{ maxHeight: 330 }}>
            <table className="table table-sm align-middle mb-0" style={{ fontSize: '0.8rem' }}>
              <thead className="table-light sticky-top">
                <tr>
                  <th style={{ width: 90 }}>Period #</th>
                  <th>Period Name</th>
                  <th style={{ width: 145 }}>Start Time</th>
                  <th style={{ width: 145 }}>End Time</th>
                  {!readOnly && <th className="text-end" style={{ width: 120 }}>Order / Remove</th>}
                </tr>
              </thead>
              <tbody>
                {slots.map((slot, idx) => (
                  <tr key={`${slot.period_number}-${idx}`}>
                    <td>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        className="form-control form-control-sm"
                        value={slot.period_number}
                        disabled={readOnly}
                        onChange={(e) => {
                          const v = Number(e.target.value) || 1;
                          setSlots((prev) => prev.map((s, i) => (i === idx ? { ...s, period_number: v } : s)));
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="text"
                        className="form-control form-control-sm"
                        value={slot.name}
                        disabled={readOnly}
                        onChange={(e) => setSlots((prev) => prev.map((s, i) => (i === idx ? { ...s, name: e.target.value } : s)))}
                      />
                    </td>
                    <td>
                      <input
                        type="time"
                        className="form-control form-control-sm"
                        value={slot.start_time}
                        disabled={readOnly}
                        onChange={(e) => setSlots((prev) => prev.map((s, i) => (i === idx ? { ...s, start_time: e.target.value } : s)))}
                      />
                    </td>
                    <td>
                      <input
                        type="time"
                        className="form-control form-control-sm"
                        value={slot.end_time}
                        disabled={readOnly}
                        onChange={(e) => setSlots((prev) => prev.map((s, i) => (i === idx ? { ...s, end_time: e.target.value } : s)))}
                      />
                    </td>
                    {!readOnly && (
                      <td className="text-end white-space-nowrap">
                        <div className="d-inline-flex gap-1">
                          <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-1" disabled={idx === 0} onClick={() => movePeriodRow(idx, -1)} title="Move earlier">
                            <ArrowUp size={13} />
                          </button>
                          <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-1" disabled={idx === slots.length - 1} onClick={() => movePeriodRow(idx, 1)} title="Move later">
                            <ArrowDown size={13} />
                          </button>
                          <button type="button" className="btn btn-sm btn-outline-danger py-0 px-1" disabled={slots.length <= 1} onClick={() => removePeriodRow(idx)} title="Remove period">
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
            <label className="d-flex align-items-center gap-2 small mb-0">
              <input
                type="checkbox"
                checked={saveSchoolPeriodsDefault}
                disabled={readOnly}
                onChange={(e) => setSaveSchoolPeriodsDefault(e.target.checked)}
              />
              Save as default school period template for new timetables
            </label>
            {!readOnly ? (
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={savePeriodConfig}>
                <Save size={14} className="me-1" /> {busy ? 'Saving…' : 'Save Period Configuration'}
              </button>
            ) : (
              <span className="small text-muted">Create a New Draft Version to modify published periods.</span>
            )}
          </div>
        </div>
      )}

      {tab === 'breaks' && (
        <div>
          <div className="d-flex justify-content-between align-items-center mb-2">
            <span className="small text-muted">Breaks appear between lessons in the Weekly &amp; Daily grids and prevent overlapping lessons.</span>
            {onOpenBreaks && (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => { onClose(); onOpenBreaks(); }}>
                <Coffee size={14} className="me-1" /> Open Break Editor
              </button>
            )}
          </div>
          {breaks.length === 0 ? (
            <div className="p-3 border rounded bg-light text-center small text-muted">No break times configured yet.</div>
          ) : (
            <div className="d-flex flex-column gap-2">
              {breaks.map((b) => (
                <div key={b.id} className="p-2 border rounded bg-light d-flex justify-content-between align-items-center small">
                  <div>
                    <strong>{b.break_name}</strong> ({b.break_type}) · {(b.applicable_days || []).join(', ')}
                  </div>
                  <span className="fw-semibold">{fmtTimeHHMM(b.start_time)}–{fmtTimeHHMM(b.end_time)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'days' && (
        <div>
          <p className="text-muted small mb-2">
            Default school week is <strong>Saturday – Wednesday</strong> (Wednesday is the final day). Enable or disable school days below:
          </p>
          <div className="row g-2 mb-3">
            {SCHOOL_DAYS_ORDER.map((day) => {
              const active = days.includes(day);
              return (
                <div key={day} className="col-sm-6 col-md-4">
                  <label className={`d-flex align-items-center justify-content-between p-2 rounded border ${active ? 'border-primary bg-primary-subtle' : 'bg-light'}`} style={{ cursor: timetable?.status === 'draft' ? 'pointer' : 'not-allowed' }}>
                    <span className="fw-semibold small">{day}</span>
                    <input
                      type="checkbox"
                      checked={active}
                      disabled={timetable?.status !== 'draft'}
                      onChange={() => toggleDay(day)}
                    />
                  </label>
                </div>
              );
            })}
          </div>
          <label className="d-flex align-items-center gap-2 small mb-3">
            <input type="checkbox" checked={applySchoolWide} disabled={timetable?.status !== 'draft'} onChange={(e) => setApplySchoolWide(e.target.checked)} />
            Apply as default school working days for future timetables
          </label>
          {timetable?.status === 'draft' ? (
            <div className="d-flex justify-content-end">
              <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={saveDays}>
                <Save size={14} className="me-1" /> {busy ? 'Saving…' : 'Save School Days'}
              </button>
            </div>
          ) : (
            <div className="alert alert-info py-2 px-3 small mb-0">
              Create a New Draft Version on the Versions tab to modify school days without disturbing published students/teachers.
            </div>
          )}
        </div>
      )}

      {tab === 'versions' && (
        <div>
          {timetable && timetable.status !== 'draft' && (
            <div className="p-3 rounded border bg-light mb-3">
              <div className="fw-semibold small mb-2">Create New Editable Draft Version (preserves current v{timetable.version || 1} in history)</div>
              <div className="d-flex gap-2">
                <input
                  type="text"
                  className="form-control form-control-sm"
                  placeholder="Optional change note (e.g. Term 2 teacher swap)"
                  value={changeNote}
                  onChange={(e) => setChangeNote(e.target.value)}
                />
                <button type="button" className="btn btn-sm btn-primary text-nowrap" disabled={busy} onClick={createNewVersion}>
                  <GitBranch size={14} className="me-1" /> Create New Draft
                </button>
              </div>
            </div>
          )}
          {versions.length === 0 ? (
            <div className="text-muted small text-center p-3 border rounded">No version snapshots recorded yet. Publishing automatically creates a snapshot.</div>
          ) : (
            <div className="d-flex flex-column gap-2">
              {versions.map((v) => (
                <div key={v.id} className="p-2 border rounded d-flex justify-content-between align-items-center">
                  <div>
                    <div className="fw-semibold small">Version {v.version_number} <span className="badge bg-secondary-subtle text-dark ms-1">{v.status}</span></div>
                    <div className="text-muted" style={{ fontSize: '0.75rem' }}>{v.change_note || 'Snapshot'} · {(v.snapshot?.lessons || []).length} lessons, {(v.snapshot?.breaks || []).length} breaks</div>
                  </div>
                  <div className="text-muted" style={{ fontSize: '0.73rem' }}>{new Date(v.created_at).toLocaleString()}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'audit' && (
        <div className="d-flex flex-column gap-2" style={{ maxHeight: 340, overflowY: 'auto' }}>
          {auditLogs.length === 0 ? (
            <div className="text-muted small text-center p-3 border rounded">No audit events recorded yet.</div>
          ) : (
            auditLogs.map((log) => (
              <div key={log.id} className="p-2 border rounded bg-light d-flex justify-content-between gap-2">
                <div>
                  <span className="badge bg-primary-subtle text-primary me-2">{log.action}</span>
                  <span className="small">{log.summary}</span>
                </div>
                <span className="text-muted text-nowrap" style={{ fontSize: '0.72rem' }}>{new Date(log.created_at).toLocaleString()}</span>
              </div>
            ))
          )}
        </div>
      )}
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 4. Import Timetable Wizard Modal (.xlsx, .csv, .docx)
// -----------------------------------------------------------------------------
export function ImportTimetableModal({ open, onClose, initialFile, onImported }) {
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setPreview(null);
    setFile(initialFile || null);
    if (initialFile) {
      runPreview(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialFile]);

  async function runPreview(chosen) {
    if (!chosen) return;
    setUploading(true);
    setError('');
    setPreview(null);
    try {
      const fd = new FormData();
      fd.append('file', chosen);
      const res = await apiUpload('/school/timetables/import/preview', fd);
      setPreview(res.data);
    } catch (err) {
      setError(err.message || 'Failed to parse timetable file.');
    } finally {
      setUploading(false);
    }
  }

  async function handleConfirm() {
    if (!preview?.job_id || !preview?.can_import) return;
    setCommitting(true);
    setError('');
    try {
      const res = await apiPost(`/school/timetables/import/${preview.job_id}/confirm`, {});
      toast.success(`Imported ${res.data?.lessons_imported || 0} lesson(s) cleanly as Draft!`);
      onImported?.(res.data);
      onClose();
    } catch (err) {
      setError(err.message || 'Import transaction rejected.');
    } finally {
      setCommitting(false);
    }
  }

  async function handleCancel() {
    if (preview?.job_id) {
      try { await apiPost(`/school/timetables/import/${preview.job_id}/cancel`, {}); } catch { /* ignore */ }
    }
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={handleCancel}
      size="xl"
      icon={Upload}
      title="Import Timetable (.xlsx, .csv, .docx)"
      subtitle="Validate rows & check teacher/classroom/class conflicts before importing as Draft"
      footer={(
        <div className="d-flex w-100 justify-content-between align-items-center flex-wrap gap-2">
          <span className="text-muted small">Imported timetables always save as <strong>Draft</strong> first — review and publish when ready.</span>
          <div className="d-flex gap-2">
            <button type="button" className="btn btn-outline-secondary" onClick={handleCancel} disabled={uploading || committing}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary d-inline-flex align-items-center gap-1"
              disabled={!preview?.can_import || committing || uploading}
              onClick={handleConfirm}
            >
              <CheckCircle2 size={15} /> {committing ? 'Importing…' : 'Confirm Import (Save as Draft)'}
            </button>
          </div>
        </div>
      )}
    >
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 p-2 rounded border bg-light mb-3">
        <div className="d-flex align-items-center gap-2">
          <input
            type="file"
            accept=".xlsx,.xls,.csv,.docx"
            className="form-control form-control-sm"
            style={{ maxWidth: 340 }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) {
                setFile(f);
                runPreview(f);
              }
            }}
          />
          {file && <span className="small text-muted">{file.name}</span>}
        </div>
        <button
          type="button"
          className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
          disabled={!file || uploading}
          onClick={() => runPreview(file)}
        >
          <FileSpreadsheet size={14} /> {uploading ? 'Analyzing…' : 'Re-validate File'}
        </button>
      </div>

      {error && (
        <div className="alert alert-danger d-flex align-items-center gap-2 py-2 px-3 small">
          <XCircle size={16} /> {error}
        </div>
      )}

      {uploading && (
        <div className="text-center py-4 text-muted small">Parsing file & running teacher, room, class, and break conflict validation…</div>
      )}

      {preview && (
        <>
          <div className="row g-2 mb-3">
            <div className="col-6 col-md-3">
              <div className="p-2 rounded border bg-light text-center">
                <div className="fw-bold fs-5">{preview.summary?.total_rows ?? 0}</div>
                <div className="text-muted small">Total Rows</div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="p-2 rounded border bg-success-subtle text-center">
                <div className="fw-bold fs-5 text-success">{preview.summary?.valid_rows ?? 0}</div>
                <div className="text-success small">Valid Rows</div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="p-2 rounded border bg-danger-subtle text-center">
                <div className="fw-bold fs-5 text-danger">{preview.summary?.invalid_rows ?? 0}</div>
                <div className="text-danger small">Validation Errors</div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="p-2 rounded border bg-warning-subtle text-center">
                <div className="fw-bold fs-5 text-warning-emphasis">{preview.summary?.conflict_rows ?? 0}</div>
                <div className="text-warning-emphasis small">Schedule Conflicts</div>
              </div>
            </div>
          </div>

          {!preview.can_import && (
            <div className="alert alert-warning py-2 px-3 small mb-3 d-flex align-items-center gap-2">
              <ShieldAlert size={16} />
              Fix invalid or conflicting rows in your file and re-upload before confirming import. All rows must be valid to maintain schedule integrity.
            </div>
          )}

          <div className="table-responsive" style={{ maxHeight: 360 }}>
            <table className="table table-sm table-bordered align-middle mb-0" style={{ fontSize: '0.78rem' }}>
              <thead className="table-light sticky-top">
                <tr>
                  <th>Row</th>
                  <th>Status</th>
                  <th>Type</th>
                  <th>Class / Section</th>
                  <th>Day</th>
                  <th>Period / Time</th>
                  <th>Subject</th>
                  <th>Teacher</th>
                  <th>Room</th>
                  <th>Validation Details</th>
                </tr>
              </thead>
              <tbody>
                {(preview.rows || []).map((r) => {
                  const errFields = new Set((r.errors || []).map((e) => e.field));
                  const rowCls = r.status === 'valid' ? '' : (r.status === 'conflict' ? 'table-warning' : 'table-danger');
                  return (
                    <tr key={r.rowNumber} className={rowCls}>
                      <td className="fw-semibold">#{r.rowNumber}</td>
                      <td>
                        {r.status === 'valid' && <span className="badge bg-success">Valid</span>}
                        {r.status === 'conflict' && <span className="badge bg-warning text-dark">Conflict</span>}
                        {r.status === 'invalid' && <span className="badge bg-danger">Error</span>}
                      </td>
                      <td>{r.lessonType}</td>
                      <td className={errFields.has('class_name') || errFields.has('section_name') ? 'text-danger fw-bold' : ''}>
                        {r.raw?.class_name || '—'} {r.raw?.section_name ? `/ ${r.raw.section_name}` : ''}
                      </td>
                      <td className={errFields.has('day_of_week') ? 'text-danger fw-bold' : ''}>{r.raw?.day_of_week || '—'}</td>
                      <td className={errFields.has('start_time') || errFields.has('end_time') || errFields.has('period_number') ? 'text-danger fw-bold' : ''}>
                        {r.raw?.period_number ? `P${r.raw.period_number} · ` : ''}{r.raw?.start_time || ''}–{r.raw?.end_time || ''}
                      </td>
                      <td className={errFields.has('subject_name') ? 'text-danger fw-bold' : ''}>{r.raw?.subject_name || r.raw?.break_name || '—'}</td>
                      <td className={errFields.has('teacher') ? 'text-danger fw-bold' : ''}>{r.raw?.teacher || '—'}</td>
                      <td className={errFields.has('classroom') ? 'text-danger fw-bold' : ''}>{r.raw?.classroom || '—'}</td>
                      <td>
                        {r.errors?.length ? (
                          <ul className="mb-0 ps-3 text-danger">
                            {r.errors.map((e, idx) => <li key={idx}><strong>[{e.field}]</strong> {e.message}</li>)}
                          </ul>
                        ) : (
                          <span className="text-success">OK</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 5. Full Teacher Schedule & Workload Modal
// -----------------------------------------------------------------------------
export function TeacherScheduleModal({
  open,
  onClose,
  initialTeacherId,
  teachers = [],
  academicYearId,
  canChooseTeacher,
  canIncludeDraft,
}) {
  const [teacherId, setTeacherId] = useState(initialTeacherId || '');
  const [includeDraft, setIncludeDraft] = useState(false);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setTeacherId(initialTeacherId || teachers[0]?.id || '');
  }, [open, initialTeacherId, teachers]);

  useEffect(() => {
    if (!open || !teacherId) return;
    let active = true;
    setLoading(true);
    setError('');
    apiGet(`/school/timetables/teachers/${teacherId}/schedule`, {
      ...(academicYearId ? { academic_year_id: academicYearId } : {}),
      ...(includeDraft && canIncludeDraft ? { include_draft: 'true' } : {}),
    })
      .then((res) => { if (active) setData(res.data); })
      .catch((err) => { if (active) setError(err.message || 'Could not load teacher timetable.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [open, teacherId, academicYearId, includeDraft, canIncludeDraft]);

  const wl = data?.workload || { totalLessons: 0, totalHours: 0, classesCount: 0, daysCount: 0, subjects: [], classes: [] };
  const byDay = useMemo(() => {
    const map = new Map();
    for (const d of (data?.workingDays || SCHOOL_DAYS_ORDER.slice(0, 5))) map.set(d, []);
    for (const l of (data?.lessons || [])) {
      if (!map.has(l.day_of_week)) map.set(l.day_of_week, []);
      map.get(l.day_of_week).push(l);
    }
    return [...map.entries()];
  }, [data]);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      icon={Users}
      title="Teacher Timetable & Teaching Workload"
      subtitle={data?.teacher ? `${data.teacher.full_name}${data?.academic_year?.name ? ` · ${data.academic_year.name}` : ''}` : 'Weekly teaching assignments'}
    >
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        {canChooseTeacher ? (
          <div className="d-flex align-items-center gap-2">
            <label className="small fw-semibold mb-0">Teacher:</label>
            <select className="form-select form-select-sm" style={{ minWidth: 240 }} value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
            </select>
          </div>
        ) : <div />}

        <div className="d-flex align-items-center gap-3">
          {canIncludeDraft && (
            <label className="small d-flex align-items-center gap-1 mb-0">
              <input type="checkbox" checked={includeDraft} onChange={(e) => setIncludeDraft(e.target.checked)} />
              Include Draft timetables
            </label>
          )}
          {teacherId && (
            <button
              type="button"
              className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
              onClick={() => downloadFile(`/school/timetables/export?format=pdf&scope=teacher&teacher_id=${teacherId}${academicYearId ? `&academic_year_id=${academicYearId}` : ''}`, 'teacher-timetable.pdf')}
            >
              <Download size={14} /> Export PDF
            </button>
          )}
        </div>
      </div>

      {error && <div className="alert alert-danger py-2 px-3 small">{error}</div>}
      {loading && <div className="text-center py-4 text-muted small">Calculating schedule & workload…</div>}

      {!loading && data && (
        <>
          <div className="row g-2 mb-3">
            <div className="col-6 col-md-3">
              <div className="ttm-kpi-card ttm-kpi-blue">
                <div className="ttm-kpi-icon"><BookOpen size={18} /></div>
                <div><div className="ttm-kpi-val">{wl.totalLessons}</div><div className="ttm-kpi-lbl">Total Weekly Lessons</div></div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="ttm-kpi-card ttm-kpi-sky">
                <div className="ttm-kpi-icon"><Clock size={18} /></div>
                <div><div className="ttm-kpi-val">{wl.totalHours}h</div><div className="ttm-kpi-lbl">Total Teaching Hours</div></div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="ttm-kpi-card ttm-kpi-green">
                <div className="ttm-kpi-icon"><Users size={18} /></div>
                <div><div className="ttm-kpi-val">{wl.classesCount}</div><div className="ttm-kpi-lbl">Classes Teaching</div></div>
              </div>
            </div>
            <div className="col-6 col-md-3">
              <div className="ttm-kpi-card ttm-kpi-purple">
                <div className="ttm-kpi-icon"><Calendar size={18} /></div>
                <div><div className="ttm-kpi-val">{wl.daysCount}</div><div className="ttm-kpi-lbl">Teaching Days</div></div>
              </div>
            </div>
          </div>

          {(wl.subjects?.length > 0 || wl.classes?.length > 0) && (
            <div className="d-flex flex-wrap gap-2 mb-3 small text-muted">
              {wl.subjects?.length > 0 && <span><strong>Subjects:</strong> {wl.subjects.map((s) => s.name || s).join(', ')}</span>}
              {wl.classes?.length > 0 && <span>· <strong>Classes:</strong> {wl.classes.map((c) => c.label || c).join(', ')}</span>}
            </div>
          )}

          <div className="row g-2">
            {byDay.map(([day, list]) => (
              <div key={day} className="col-md-6 col-lg-4">
                <div className="border rounded p-2 h-100 bg-light">
                  <div className="d-flex justify-content-between align-items-center border-bottom pb-1 mb-2">
                    <span className="fw-bold small">{day}</span>
                    <span className="badge bg-primary-subtle text-primary">{list.length} lessons</span>
                  </div>
                  {list.length === 0 ? (
                    <div className="text-muted small py-2 text-center">No scheduled classes</div>
                  ) : (
                    <div className="d-flex flex-column gap-2">
                      {list.map((l) => (
                        <div key={l.id} className="p-2 rounded bg-white border">
                          <div className="d-flex justify-content-between align-items-start">
                            <span className="fw-bold small text-primary">{l.subjects?.name || 'Subject'}</span>
                            <span className="badge bg-light text-dark border" style={{ fontSize: '0.68rem' }}>P{l.period_number}</span>
                          </div>
                          <div className="small fw-semibold mt-1">{l.classes?.name || 'Class'}{l.sections?.name ? ` (${l.sections.name})` : ''}</div>
                          <div className="text-muted" style={{ fontSize: '0.73rem' }}>
                            {fmtTimeHHMM(l.start_time)}–{fmtTimeHHMM(l.end_time)}{l.classrooms?.name ? ` · Room ${l.classrooms.name}` : ''}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// 6. Export Timetable Modal (PDF / Excel / CSV / Word across 4 Scopes)
// -----------------------------------------------------------------------------
export function ExportTimetableModal({
  open,
  onClose,
  timetable,
  teachers = [],
  defaultTeacherId,
  enabledDays = [],
  academicYearId,
  pureTeacher,
}) {
  const [scope, setScope] = useState(pureTeacher ? 'teacher' : 'weekly');
  const [format, setFormat] = useState('pdf');
  const [day, setDay] = useState(enabledDays[0] || 'Saturday');
  const [teacherId, setTeacherId] = useState(defaultTeacherId || teachers[0]?.id || '');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setScope(pureTeacher ? 'teacher' : 'weekly');
    setDay(enabledDays[0] || 'Saturday');
    setTeacherId(defaultTeacherId || teachers[0]?.id || '');
  }, [open, pureTeacher, enabledDays, defaultTeacherId, teachers]);

  async function handleExport(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const qs = new URLSearchParams({ format, scope });
      if (scope !== 'teacher' && timetable?.id) qs.set('timetable_id', timetable.id);
      if (scope === 'daily') qs.set('day', day);
      if (scope === 'teacher') {
        if (teacherId) qs.set('teacher_id', teacherId);
        if (academicYearId) qs.set('academic_year_id', academicYearId);
      }
      const ext = format;
      await downloadFile(`/school/timetables/export?${qs.toString()}`, `E-MADAARIS_Timetable_${scope}.${ext}`);
      toast.success(`Exported timetable (${format.toUpperCase()}).`);
      onClose();
    } catch (err) {
      toast.error(err.message || 'Export failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      icon={FileText}
      title="Export Timetable"
      subtitle="Generate printable PDF, Excel, CSV, or Word schedules"
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form="ttm-export-form" className="btn btn-primary d-inline-flex align-items-center gap-1" disabled={busy}>
            <Download size={14} /> {busy ? 'Generating…' : 'Export File'}
          </button>
        </>
      )}
    >
      <form id="ttm-export-form" onSubmit={handleExport} className="row g-3">
        <div className="col-12">
          <label className="ttm-field-lbl">Export Scope</label>
          <select className="form-select form-select-sm" value={scope} onChange={(e) => setScope(e.target.value)} disabled={pureTeacher}>
            {!pureTeacher && <option value="weekly">Weekly Class Timetable (with breaks)</option>}
            {!pureTeacher && <option value="class">Full Class Timetable</option>}
            {!pureTeacher && <option value="daily">Single Day Class Timetable</option>}
            <option value="teacher">Teacher Teaching Schedule & Workload</option>
          </select>
        </div>

        {scope === 'daily' && (
          <div className="col-12">
            <label className="ttm-field-lbl">Select School Day</label>
            <select className="form-select form-select-sm" value={day} onChange={(e) => setDay(e.target.value)}>
              {(enabledDays.length ? enabledDays : SCHOOL_DAYS_ORDER.slice(0, 5)).map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </div>
        )}

        {scope === 'teacher' && !pureTeacher && (
          <div className="col-12">
            <label className="ttm-field-lbl">Teacher</label>
            <select className="form-select form-select-sm" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              {teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
            </select>
          </div>
        )}

        <div className="col-12">
          <label className="ttm-field-lbl">File Format</label>
          <div className="row g-2">
            {[
              { id: 'pdf', label: 'PDF (.pdf)', desc: 'Print-ready landscape sheet' },
              { id: 'xlsx', label: 'Excel (.xlsx)', desc: 'Styled spreadsheet' },
              { id: 'csv', label: 'CSV (.csv)', desc: 'Universal tabular export' },
              { id: 'docx', label: 'Word (.docx)', desc: 'Formatted document table' },
            ].map((opt) => (
              <div key={opt.id} className="col-6">
                <label className={`d-block p-2 rounded border ${format === opt.id ? 'border-primary bg-primary-subtle' : 'bg-light'}`} style={{ cursor: 'pointer' }}>
                  <input type="radio" className="me-2" name="ttm_export_fmt" checked={format === opt.id} onChange={() => setFormat(opt.id)} />
                  <strong className="small">{opt.label}</strong>
                  <div className="text-muted" style={{ fontSize: '0.72rem' }}>{opt.desc}</div>
                </label>
              </div>
            ))}
          </div>
        </div>
      </form>
    </Modal>
  );
}
