/**
 * Supporting modals for the Timetable workspace:
 * - LessonModal (create/edit lesson with live teacher & classroom availability checks)
 * - PeriodsModal (manage school-wide time slots with duration, break & overlap checks)
 * - CopyDayModal (copy one day's lessons to multiple target days)
 * - ConflictsModal (school-wide teacher & classroom clash inspector)
 * - NewSubjectModal / NewClassroomModal (inline quick-create without leaving the grid)
 * - ClearTimetableModal (safe per-class clear vs whole-school sweep)
 */
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  AlertTriangle, ArrowRight, Check, Clock, Copy, DoorOpen, Loader2, Pencil, Plus,
  ShieldAlert, Sparkles, Trash2, X,
} from 'lucide-react';
import { apiDelete, apiPatch, apiPost, apiSweep, sweepFailure } from '../../api/client.js';
import { Modal } from '../ui/Modal.jsx';
import {
  DAYS, DAY_LABEL, DAY_SHORT, clock, detectPeriodIssues, formatDuration,
  minuteOfDay, periodDurationMinutes, periodTime, slotAvailability, timeText,
} from './timetableUtils.js';

// ── Lesson editor modal with live teacher & room availability ────────────────
export function LessonModal({
  open, target, day, classId, className, subjects, teachers, classrooms,
  allEntries, currentYearId, onClassroomCreated, onSubjectCreated, onClose, onSaved,
}) {
  const { t } = useTranslation();
  const period = target?.period || null;
  const entry = target?.entry || null;
  const effectiveClassId = entry?.class_id || classId;
  const effectiveClassName = entry?.classes?.name || className || '';
  const effectiveDay = entry?.day_of_week || day;

  const [form, setForm] = useState({ subject_id: '', teacher_id: '', classroom_id: '' });
  const [extraRooms, setExtraRooms] = useState([]);
  const [extraSubjects, setExtraSubjects] = useState([]);
  const [roomOpen, setRoomOpen] = useState(false);
  const [roomDraft, setRoomDraft] = useState({ name: '', capacity: '' });
  const [roomBusy, setRoomBusy] = useState(false);
  const [subjectOpen, setSubjectOpen] = useState(false);
  const [subjectDraft, setSubjectDraft] = useState({ name: '', code: '' });
  const [subjectBusy, setSubjectBusy] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm({
      subject_id: entry?.subject_id || '',
      teacher_id: entry?.teacher_id || '',
      classroom_id: entry?.classroom_id || '',
    });
    setExtraRooms([]);
    setExtraSubjects([]);
    setRoomOpen(false);
    setRoomDraft({ name: '', capacity: '' });
    setSubjectOpen(false);
    setSubjectDraft({ name: '', code: '' });
  }, [open, entry]);

  const setField = (name, value) => setForm((prev) => ({ ...prev, [name]: value }));

  const roomOptions = useMemo(() => {
    const list = [...classrooms];
    const known = new Set(list.map((o) => o.value));
    for (const room of extraRooms) {
      if (!known.has(room.id)) list.push({ value: room.id, label: room.name });
    }
    return list;
  }, [classrooms, extraRooms]);

  const subjectOptions = useMemo(() => {
    const list = [...subjects];
    const known = new Set(list.map((o) => o.value));
    for (const subj of extraSubjects) {
      if (!known.has(subj.id)) {
        list.push({
          value: subj.id,
          label: subj.code ? `${subj.name} · ${subj.code}` : subj.name,
          linked: true,
        });
      }
    }
    return list;
  }, [subjects, extraSubjects]);

  const availability = useMemo(() => {
    if (!period) return { teacherBusy: new Map(), roomBusy: new Map() };
    return slotAvailability({
      allEntries,
      day: effectiveDay,
      periodId: period.id,
      classId: effectiveClassId,
      ignoreEntryId: entry?.id,
    });
  }, [allEntries, effectiveDay, period, effectiveClassId, entry?.id]);

  const teacherConflicts = form.teacher_id ? (availability.teacherBusy.get(form.teacher_id) || []) : [];
  const roomConflicts = form.classroom_id ? (availability.roomBusy.get(form.classroom_id) || []) : [];

  const createRoom = async () => {
    if (!roomDraft.name.trim()) { toast.error(t('common.required')); return; }
    setRoomBusy(true);
    try {
      const { data } = await apiPost('/classrooms', {
        name: roomDraft.name.trim(),
        ...(roomDraft.capacity === '' ? {} : { capacity: Number(roomDraft.capacity) }),
      });
      setExtraRooms((prev) => [...prev, data]);
      setField('classroom_id', data.id);
      setRoomDraft({ name: '', capacity: '' });
      setRoomOpen(false);
      onClassroomCreated?.();
      toast.success(t('sections.classroomAdded', { defaultValue: '{{name}} added to the classroom list.', name: data.name }));
    } catch (error) { toast.error(error.message); } finally { setRoomBusy(false); }
  };

  const createSubject = async () => {
    if (!subjectDraft.name.trim()) { toast.error(t('common.required')); return; }
    setSubjectBusy(true);
    try {
      const { data: subj } = await apiPost('/subjects', {
        name: subjectDraft.name.trim(),
        ...(subjectDraft.code.trim() ? { code: subjectDraft.code.trim().toUpperCase() } : {}),
      });
      if (effectiveClassId) {
        try { await apiPost('/class-subjects', { class_id: effectiveClassId, subject_id: subj.id }); }
        catch (err) { if (err.status !== 409) throw err; }
      }
      setExtraSubjects((prev) => [...prev, subj]);
      setField('subject_id', subj.id);
      setSubjectDraft({ name: '', code: '' });
      setSubjectOpen(false);
      onSubjectCreated?.();
      toast.success(t('sections.subjectAdded', { defaultValue: '{{name}} added to the subject list.', name: subj.name }));
    } catch (error) { toast.error(error.message); } finally { setSubjectBusy(false); }
  };

  const submit = async () => {
    if (!effectiveClassId || !period) return;
    if (!form.subject_id) {
      toast.error(t('sections.pickSubjectFirst', { defaultValue: 'Pick a subject before saving this lesson.' }));
      return;
    }
    setBusy(true);
    try {
      const payload = {
        subject_id: form.subject_id,
        teacher_id: form.teacher_id || null,
        classroom_id: form.classroom_id || null,
      };
      if (entry?.id) await apiPatch(`/timetable-entries/${entry.id}`, payload);
      else {
        await apiPost('/timetable-entries', {
          class_id: effectiveClassId,
          day_of_week: effectiveDay,
          period_id: period.id,
          ...(currentYearId ? { academic_year_id: currentYearId } : {}),
          ...payload,
        });
      }
      toast.success(t('sections.lessonSaved', { defaultValue: 'Lesson saved.' }));
      onSaved();
      onClose();
    } catch (error) {
      if (error.status === 409 || /duplicate|unique/i.test(error.message)) {
        toast.error(t('sections.lessonConflict', {
          defaultValue: 'That day and period already has a lesson for this class.',
        }));
      } else { toast.error(error.message); }
    } finally { setBusy(false); }
  };

  const removeCurrent = async () => {
    if (!entry?.id) return;
    setBusy(true);
    try {
      await apiDelete(`/timetable-entries/${entry.id}`);
      toast.success(t('sections.lessonRemoved', { defaultValue: 'Lesson removed.' }));
      onSaved();
      onClose();
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };

  const linkedSubjects = subjectOptions.filter((o) => o.linked);
  const otherSubjects = subjectOptions.filter((o) => !o.linked);

  return (
    <Modal open={open} size="md" icon={Pencil}
      title={period
        ? `${period.name} · ${t(DAY_LABEL[effectiveDay] || 'sections.daySat', { defaultValue: DAY_SHORT[effectiveDay] || effectiveDay })}`
        : t('sections.editLesson', { defaultValue: 'Edit lesson' })}
      subtitle={[effectiveClassName, period ? periodTime(period) : ''].filter(Boolean).join(' · ')}
      onClose={onClose}
      footer={(
        <>
          {entry?.id && (
            <button type="button" className="btn btn-outline-danger me-auto d-inline-flex align-items-center gap-1"
              onClick={removeCurrent} disabled={busy}>
              <Trash2 size={14} /> {t('common.remove', { defaultValue: 'Remove' })}
            </button>
          )}
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary d-inline-flex align-items-center gap-2" onClick={submit} disabled={busy}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />}
            {t('common.save')}
          </button>
        </>
      )}>
      <div className="mb-3">
        <div className="d-flex align-items-center justify-content-between mb-1">
          <label className="form-label small fw-semibold mb-0" htmlFor="lesson-subject">
            {t('sections.subject', { defaultValue: 'Subject' })} <span className="text-danger">*</span>
          </label>
          <button type="button" className="btn btn-link btn-sm p-0 d-inline-flex align-items-center gap-1"
            onClick={() => setSubjectOpen((prev) => !prev)}>
            <Plus size={13} /> {t('timetable.newSubject', { defaultValue: 'New subject' })}
          </button>
        </div>
        <select id="lesson-subject" className="form-select" value={form.subject_id}
          onChange={(e) => setField('subject_id', e.target.value)}>
          <option value="">{t('sections.chooseSubject', { defaultValue: '— choose a subject —' })}</option>
          {linkedSubjects.length > 0 && (
            <optgroup label={t('sections.classSubjects', { defaultValue: 'Subjects for this class' })}>
              {linkedSubjects.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          )}
          {otherSubjects.length > 0 && (
            <optgroup label={t('sections.allSubjects', { defaultValue: 'All school subjects' })}>
              {otherSubjects.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </optgroup>
          )}
        </select>

        {subjectOpen && (
          <div className="mt-2 p-2 rounded-3 border" style={{ background: '#fafaff' }}>
            <div className="d-flex align-items-end gap-2">
              <div className="flex-grow-1">
                <label className="form-label small mb-1" htmlFor="lesson-subj-name">
                  {t('sections.subjectName', { defaultValue: 'Subject name' })}
                </label>
                <input id="lesson-subj-name" className="form-control form-control-sm" autoFocus value={subjectDraft.name}
                  placeholder={t('sections.subjectNamePlaceholder', { defaultValue: 'e.g. Arabic' })}
                  onChange={(e) => setSubjectDraft((prev) => ({ ...prev, name: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); createSubject(); } }} />
              </div>
              <div style={{ width: 96 }}>
                <label className="form-label small mb-1" htmlFor="lesson-subj-code">
                  {t('sections.code', { defaultValue: 'Code' })}
                </label>
                <input id="lesson-subj-code" className="form-control form-control-sm" value={subjectDraft.code}
                  placeholder="ARB" onChange={(e) => setSubjectDraft((prev) => ({ ...prev, code: e.target.value }))} />
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={createSubject} disabled={subjectBusy}
                aria-label={t('common.save')} title={t('common.save')}>
                {subjectBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              </button>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setSubjectOpen(false)}
                disabled={subjectBusy} aria-label={t('common.cancel')} title={t('common.cancel')}>
                <X size={14} />
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="lesson-teacher">
          {t('sections.teacher', { defaultValue: 'Teacher' })}
        </label>
        <select id="lesson-teacher" className="form-select" value={form.teacher_id}
          onChange={(e) => setField('teacher_id', e.target.value)}>
          <option value="">{t('sections.noneOption', { defaultValue: '— none —' })}</option>
          {teachers.map((o) => {
            const busyList = availability.teacherBusy.get(o.value);
            const suffix = busyList?.length
              ? ` — ${t('timetable.busyIn', { defaultValue: 'Busy: {{where}}', where: busyList.map((b) => b.classes?.name || 'another class').join(', ') })}`
              : '';
            return <option key={o.value} value={o.value}>{o.label}{suffix}</option>;
          })}
        </select>
        {teacherConflicts.length > 0 && (
          <div className="tt-clash-alert mt-2">
            <AlertTriangle size={14} className="flex-shrink-0 mt-1" />
            <div>
              <strong>{t('timetable.teacherClashTitle', { defaultValue: 'Teacher double-booked' })}:</strong>{' '}
              {teacherConflicts.map((c) => `${c.classes?.name || 'Class'} (${c.subjects?.name || 'Lesson'})`).join(', ')}
            </div>
          </div>
        )}
      </div>

      <div>
        <div className="d-flex align-items-center justify-content-between mb-1">
          <label className="form-label small fw-semibold mb-0" htmlFor="lesson-classroom">
            {t('sections.classroom', { defaultValue: 'Classroom' })}
          </label>
          <button type="button" className="btn btn-link btn-sm p-0 d-inline-flex align-items-center gap-1"
            onClick={() => setRoomOpen((prev) => !prev)}>
            <Plus size={13} /> {t('sections.newClassroom', { defaultValue: 'New classroom' })}
          </button>
        </div>
        <select id="lesson-classroom" className="form-select" value={form.classroom_id}
          onChange={(e) => setField('classroom_id', e.target.value)}>
          <option value="">{t('sections.noneOption', { defaultValue: '— none —' })}</option>
          {roomOptions.map((o) => {
            const busyList = availability.roomBusy.get(o.value);
            const suffix = busyList?.length
              ? ` — ${t('timetable.inUseBy', { defaultValue: 'In use: {{where}}', where: busyList.map((b) => b.classes?.name || 'another class').join(', ') })}`
              : '';
            return <option key={o.value} value={o.value}>{o.label}{suffix}</option>;
          })}
        </select>
        {roomConflicts.length > 0 && (
          <div className="tt-clash-alert mt-2">
            <AlertTriangle size={14} className="flex-shrink-0 mt-1" />
            <div>
              <strong>{t('timetable.roomClashTitle', { defaultValue: 'Room already booked' })}:</strong>{' '}
              {roomConflicts.map((c) => `${c.classes?.name || 'Class'} (${c.subjects?.name || 'Lesson'})`).join(', ')}
            </div>
          </div>
        )}
        {roomOpen && (
          <div className="mt-2 p-2 rounded-3 border" style={{ background: '#fafaff' }}>
            <div className="d-flex align-items-end gap-2">
              <div className="flex-grow-1">
                <label className="form-label small mb-1" htmlFor="lesson-room-name">
                  {t('sections.name', { defaultValue: 'Name' })}
                </label>
                <input id="lesson-room-name" className="form-control form-control-sm" autoFocus value={roomDraft.name}
                  placeholder={t('sections.classroomNamePlaceholder', { defaultValue: 'e.g. Room 1' })}
                  onChange={(e) => setRoomDraft((prev) => ({ ...prev, name: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); createRoom(); } }} />
              </div>
              <div style={{ width: 110 }}>
                <label className="form-label small mb-1" htmlFor="lesson-room-capacity">
                  {t('sections.capacity', { defaultValue: 'Capacity' })}
                </label>
                <input id="lesson-room-capacity" type="number" min="1" className="form-control form-control-sm"
                  value={roomDraft.capacity} placeholder="40"
                  onChange={(e) => setRoomDraft((prev) => ({ ...prev, capacity: e.target.value }))} />
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={createRoom} disabled={roomBusy}
                aria-label={t('common.save')} title={t('common.save')}>
                {roomBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
              </button>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setRoomOpen(false)}
                disabled={roomBusy} aria-label={t('common.cancel')} title={t('common.cancel')}>
                <X size={14} />
              </button>
            </div>
          </div>
        )}
        {roomOptions.length === 0 && !roomOpen && (
          <div className="small text-muted mt-1">
            {t('sections.noClassroomsYet', { defaultValue: 'No classrooms yet — create the first one with “New classroom”.' })}
          </div>
        )}
      </div>
    </Modal>
  );
}

// ── Inline quick-create modals ───────────────────────────────────────────────
export function NewClassroomModal({ open, onClose, onCreated }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [capacity, setCapacity] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!open) { setName(''); setCapacity(''); } }, [open]);

  const submit = async () => {
    if (!name.trim()) { toast.error(t('common.required', { defaultValue: 'This field is required.' })); return; }
    setBusy(true);
    try {
      const { data } = await apiPost('/classrooms', {
        name: name.trim(),
        ...(capacity === '' ? {} : { capacity: Number(capacity) }),
      });
      toast.success(t('sections.classroomAdded', { defaultValue: '{{name}} added to the classroom list.', name: data.name }));
      onCreated(data);
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} size="sm" icon={DoorOpen}
      title={t('sections.addNewClassroomTitle', { defaultValue: 'Add new classroom' })}
      subtitle={t('sections.addNewClassroomHint', {
        defaultValue: 'Classrooms are shared by every class and can be picked in any timetable row.',
      })}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary d-inline-flex align-items-center gap-2" onClick={submit} disabled={busy}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
            {t('common.save')}
          </button>
        </>
      )}>
      <div className="row g-2">
        <div className="col-8">
          <label className="form-label small fw-semibold" htmlFor="new-classroom-name">
            {t('sections.name', { defaultValue: 'Name' })} <span className="text-danger">*</span>
          </label>
          <input id="new-classroom-name" className="form-control" value={name} autoFocus
            placeholder={t('sections.classroomNamePlaceholder', { defaultValue: 'e.g. Room 1' })}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
        </div>
        <div className="col-4">
          <label className="form-label small fw-semibold" htmlFor="new-classroom-capacity">
            {t('sections.capacity', { defaultValue: 'Capacity' })}
          </label>
          <input id="new-classroom-capacity" className="form-control" type="number" min="1" value={capacity}
            placeholder="40" onChange={(e) => setCapacity(e.target.value)} />
        </div>
      </div>
    </Modal>
  );
}

export function NewSubjectModal({ open, classId, className, onClose, onCreated }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!open) { setName(''); setCode(''); } }, [open]);

  const submit = async () => {
    if (!name.trim()) { toast.error(t('common.required', { defaultValue: 'This field is required.' })); return; }
    setBusy(true);
    try {
      const { data: subject } = await apiPost('/subjects', {
        name: name.trim(),
        ...(code.trim() ? { code: code.trim().toUpperCase() } : {}),
      });
      if (classId) {
        try { await apiPost('/class-subjects', { class_id: classId, subject_id: subject.id }); }
        catch (error) { if (error.status !== 409) throw error; }
      }
      toast.success(t('sections.subjectAdded', { defaultValue: '{{name}} added to the subject list.', name: subject.name }));
      onCreated(subject);
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} size="sm" icon={Plus}
      title={t('sections.addNewSubjectTitle', { defaultValue: 'Add new subject' })}
      subtitle={className
        ? t('sections.addNewSubjectHint', { defaultValue: 'It is created once for the school and linked to {{class}} automatically.', class: className })
        : t('sections.addNewSubjectHintNoClass', { defaultValue: 'It is created once for the school and can be used in any class.' })}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary d-inline-flex align-items-center gap-2" onClick={submit} disabled={busy}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}
            {t('sections.createAndAssign', { defaultValue: 'Create & assign' })}
          </button>
        </>
      )}>
      <div className="row g-2">
        <div className="col-8">
          <label className="form-label small fw-semibold" htmlFor="new-subject-name">
            {t('sections.subjectName', { defaultValue: 'Subject name' })}
          </label>
          <input id="new-subject-name" className="form-control" value={name} autoFocus
            placeholder={t('sections.subjectNamePlaceholder', { defaultValue: 'e.g. Arabic' })}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
        </div>
        <div className="col-4">
          <label className="form-label small fw-semibold" htmlFor="new-subject-code">
            {t('sections.code', { defaultValue: 'Code' })}
          </label>
          <input id="new-subject-code" className="form-control" value={code} autoComplete="off"
            placeholder="ARB" onChange={(e) => setCode(e.target.value)} />
        </div>
      </div>
      <div className="small text-muted mt-2">
        {t('sections.subjectCodeHint', { defaultValue: 'The code is optional and helps on report cards.' })}
      </div>
    </Modal>
  );
}

// ── Periods manager modal (duration, breaks & overlap detection) ─────────────
export function PeriodsModal({ open, periods, mayWrite, onClose, onChanged }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState({ name: '', start_time: '', end_time: '', sort_order: '' });
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [clearing, setClearing] = useState(false);
  const [clearText, setClearText] = useState('');
  const [editId, setEditId] = useState(null);
  const [row, setRow] = useState({ name: '', start_time: '', end_time: '', sort_order: '' });
  const [rowBusy, setRowBusy] = useState(false);

  const suggestNext = (list) => {
    const last = list[list.length - 1];
    const lastEnd = minuteOfDay(last?.end_time);
    const startMin = lastEnd != null ? lastEnd : 8 * 60;
    return {
      name: `P${list.length + 1}`,
      start_time: clock(startMin),
      end_time: clock(startMin + 45),
      sort_order: String(list.length + 1),
    };
  };

  useEffect(() => {
    if (!open) {
      setClearing(false);
      setClearText('');
      setEditId(null);
      setRowBusy(false);
      return;
    }
    setDraft(suggestNext(periods));
  }, [open, periods.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const issues = useMemo(() => detectPeriodIssues(periods), [periods]);

  const set = (name, value) => setDraft((prev) => ({ ...prev, [name]: value }));
  const setRowField = (name, value) => setRow((prev) => ({ ...prev, [name]: value }));

  const beginEdit = (period) => {
    setEditId(period.id);
    setRow({
      name: period.name || '',
      start_time: timeText(period.start_time),
      end_time: timeText(period.end_time),
      sort_order: period.sort_order ?? '',
    });
  };

  const cancelEdit = () => { setEditId(null); setRowBusy(false); };

  const saveRow = async () => {
    const period = periods.find((p) => p.id === editId);
    if (!period) { cancelEdit(); return; }
    const name = row.name.trim();
    if (!name) { toast.error(t('common.required')); return; }
    const startMin = minuteOfDay(row.start_time);
    const endMin = minuteOfDay(row.end_time);
    if (startMin != null && endMin != null && endMin <= startMin) {
      toast.error(t('timetable.invalidPeriodTime', { defaultValue: 'End time must be after start time.' }));
      return;
    }
    const patch = {};
    if (name !== period.name) patch.name = name;
    const start = row.start_time.trim();
    const end = row.end_time.trim();
    if (start && start !== timeText(period.start_time)) patch.start_time = start;
    if (end && end !== timeText(period.end_time)) patch.end_time = end;
    if (row.sort_order !== '' && Number(row.sort_order) !== Number(period.sort_order)) {
      patch.sort_order = Number(row.sort_order);
    }
    if (!Object.keys(patch).length) { cancelEdit(); return; }
    setRowBusy(true);
    try {
      await apiPatch(`/timetable-periods/${period.id}`, patch);
      toast.success(t('sections.periodUpdated', { defaultValue: 'Period updated. Every class sees the new name.' }));
      setEditId(null);
      onChanged();
    } catch (error) { toast.error(error.message); } finally { setRowBusy(false); }
  };

  const add = async () => {
    if (!draft.name.trim()) { toast.error(t('common.required')); return; }
    const startMin = minuteOfDay(draft.start_time);
    const endMin = minuteOfDay(draft.end_time);
    if (startMin != null && endMin != null && endMin <= startMin) {
      toast.error(t('timetable.invalidPeriodTime', { defaultValue: 'End time must be after start time.' }));
      return;
    }
    setBusy(true);
    try {
      await apiPost('/timetable-periods', {
        name: draft.name.trim(),
        ...(draft.start_time ? { start_time: draft.start_time } : {}),
        ...(draft.end_time ? { end_time: draft.end_time } : {}),
        sort_order: draft.sort_order === '' ? periods.length + 1 : Number(draft.sort_order),
      });
      toast.success(t('sections.periodAdded', { defaultValue: 'Period added.' }));
      onChanged();
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };

  const addSeven = async () => {
    setBusy(true);
    try {
      const existing = new Set(periods.map((p) => String(p.name).toLowerCase()));
      const start = 8 * 60;
      let created = 0;
      for (let i = 1; i <= 7; i += 1) {
        const name = `P${i}`;
        if (existing.has(name.toLowerCase())) continue;
        await apiPost('/timetable-periods', {
          name,
          start_time: clock(start + (i - 1) * 45),
          end_time: clock(start + i * 45),
          sort_order: i,
        });
        created += 1;
      }
      toast.success(t('sections.periodsAdded', { defaultValue: 'Added {{count}} periods.', count: created }));
      onChanged();
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!removing) return;
    setBusy(true);
    try {
      await apiDelete(`/timetable-periods/${removing.id}`);
      toast.success(t('sections.periodRemoved', { defaultValue: 'Period removed.' }));
      setRemoving(null);
      onChanged();
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };

  const clearAll = async () => {
    setBusy(true);
    try {
      const { data } = await apiSweep('/timetable-periods/delete-all', { confirm: clearText });
      toast.success(t('sections.periodsCleared', {
        defaultValue: 'Deleted {{rows}} periods and their lessons. The recycle bin keeps a restorable snapshot.',
        rows: data?.rows ?? 0,
      }));
      setClearing(false);
      setClearText('');
      onChanged();
    } catch (error) { toast.error(sweepFailure(error)); } finally { setBusy(false); }
  };

  return (
    <>
      <Modal open={open} size="lg" icon={Clock} title={t('sections.managePeriods', { defaultValue: 'Periods' })}
        subtitle={t('sections.managePeriodsHint', { defaultValue: 'The daily lesson slots shared by every class. Gaps of 5+ minutes automatically appear as breaks on the timetable.' })}
        onClose={onClose}
        footer={<button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.close')}</button>}>
        {periods.length === 0 ? (
          <div className="small text-muted mb-3">{t('sections.noPeriodsYet', { defaultValue: 'No periods yet — add the first slot below.' })}</div>
        ) : (
          <div className="table-responsive mb-3 border rounded-3">
            <table className="table table-sm align-middle mb-0">
              <thead>
                <tr>
                  <th>{t('sections.name', { defaultValue: 'Name' })}</th>
                  <th>{t('sections.start', { defaultValue: 'Start' })}</th>
                  <th>{t('sections.end', { defaultValue: 'End' })}</th>
                  <th>{t('timetable.duration', { defaultValue: 'Duration' })}</th>
                  <th>{t('sections.order', { defaultValue: 'Order' })}</th>
                  {mayWrite && <th className="text-end">{t('common.actions')}</th>}
                </tr>
              </thead>
              <tbody>
                {periods.map((p, index) => {
                  const isEditing = editId === p.id;
                  const dur = periodDurationMinutes(p);
                  const rowIssues = issues.get(p.id) || [];
                  const prev = index > 0 ? periods[index - 1] : null;
                  const prevEnd = minuteOfDay(prev?.end_time);
                  const currStart = minuteOfDay(p.start_time);
                  const breakGap = prevEnd != null && currStart != null && currStart - prevEnd >= 5
                    ? currStart - prevEnd
                    : 0;

                  return (
                    <Fragment key={p.id}>
                      {breakGap > 0 && (
                        <tr className="tt-modal-break-row">
                          <td colSpan={mayWrite ? 6 : 5} className="small text-muted py-1 px-3">
                            <span className="d-inline-flex align-items-center gap-2">
                              <Clock size={12} />
                              {t('timetable.breakGap', {
                                defaultValue: 'Break · {{start}} – {{end}} ({{dur}})',
                                start: timeText(prev.end_time),
                                end: timeText(p.start_time),
                                dur: formatDuration(breakGap),
                              })}
                            </span>
                          </td>
                        </tr>
                      )}
                      {isEditing ? (
                        <tr key={p.id} className="table-active">
                          <td>
                            <input className="form-control form-control-sm" value={row.name} autoFocus
                              aria-label={t('sections.name', { defaultValue: 'Name' })}
                              onChange={(e) => setRowField('name', e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') saveRow(); if (e.key === 'Escape') cancelEdit(); }} />
                          </td>
                          <td>
                            <input type="time" className="form-control form-control-sm" style={{ maxWidth: 120 }} value={row.start_time}
                              aria-label={t('sections.start', { defaultValue: 'Start' })}
                              onChange={(e) => setRowField('start_time', e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') saveRow(); if (e.key === 'Escape') cancelEdit(); }} />
                          </td>
                          <td>
                            <input type="time" className="form-control form-control-sm" style={{ maxWidth: 120 }} value={row.end_time}
                              aria-label={t('sections.end', { defaultValue: 'End' })}
                              onChange={(e) => setRowField('end_time', e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') saveRow(); if (e.key === 'Escape') cancelEdit(); }} />
                          </td>
                          <td className="small text-muted">—</td>
                          <td>
                            <input className="form-control form-control-sm" style={{ maxWidth: 74 }} type="number" min="1" value={row.sort_order}
                              aria-label={t('sections.order', { defaultValue: 'Order' })}
                              onChange={(e) => setRowField('sort_order', e.target.value)}
                              onKeyDown={(e) => { if (e.key === 'Enter') saveRow(); if (e.key === 'Escape') cancelEdit(); }} />
                          </td>
                          <td className="text-end text-nowrap">
                            <button type="button" className="btn-icon sm text-success me-1" disabled={rowBusy}
                              aria-label={t('common.save')} title={t('common.save')} onClick={saveRow}>
                              {rowBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                            </button>
                            <button type="button" className="btn-icon sm" disabled={rowBusy}
                              aria-label={t('common.cancel')} title={t('common.cancel')} onClick={cancelEdit}>
                              <X size={14} />
                            </button>
                          </td>
                        </tr>
                      ) : (
                        <tr key={p.id} className={editId ? 'opacity-75' : undefined}>
                          <td>
                            <span className="fw-semibold">{p.name}</span>
                            {rowIssues.length > 0 && (
                              <div className="small text-danger d-flex align-items-center gap-1">
                                <AlertTriangle size={12} /> {rowIssues[0]}
                              </div>
                            )}
                          </td>
                          <td className="tabular-nums">{timeText(p.start_time) || '—'}</td>
                          <td className="tabular-nums">{timeText(p.end_time) || '—'}</td>
                          <td className="tabular-nums small text-muted">{dur ? formatDuration(dur) : '—'}</td>
                          <td className="tabular-nums">{p.sort_order ?? '—'}</td>
                          {mayWrite && (
                            <td className="text-end text-nowrap">
                              <button type="button" className="btn-icon sm me-1" aria-label={t('common.edit')}
                                title={t('common.edit')} disabled={Boolean(editId)} onClick={() => beginEdit(p)}>
                                <Pencil size={14} />
                              </button>
                              <button type="button" className="btn-icon sm text-danger" aria-label={t('common.delete')}
                                title={t('common.delete')} disabled={Boolean(editId)} onClick={() => setRemoving(p)}>
                                <Trash2 size={14} />
                              </button>
                            </td>
                          )}
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {mayWrite && (
          <>
            <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
              <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                onClick={addSeven} disabled={busy}>
                <Sparkles size={14} /> {t('sections.quickSeven', { defaultValue: 'Add 7 periods (08:00, 45 min each)' })}
              </button>
              <span className="small text-muted">{t('sections.quickSevenHint', { defaultValue: 'Creates P1–P7 starting at 08:00. Leave a gap between two periods to show a Break row.' })}</span>
            </div>

            <div className="p-3 rounded-3 border bg-light-subtle">
              <div className="small fw-semibold mb-2">{t('timetable.addPeriodSlot', { defaultValue: 'Add a period slot' })}</div>
              <div className="row align-items-end g-2">
                <div className="col-6 col-md-3">
                  <label className="form-label small mb-1" htmlFor="period-name">{t('sections.name', { defaultValue: 'Name' })}</label>
                  <input id="period-name" className="form-control form-control-sm" placeholder="P1" value={draft.name}
                    onChange={(e) => set('name', e.target.value)} />
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label small mb-1" htmlFor="period-start">{t('sections.start', { defaultValue: 'Start' })}</label>
                  <input id="period-start" type="time" className="form-control form-control-sm" value={draft.start_time}
                    onChange={(e) => set('start_time', e.target.value)} />
                </div>
                <div className="col-6 col-md-3">
                  <label className="form-label small mb-1" htmlFor="period-end">{t('sections.end', { defaultValue: 'End' })}</label>
                  <input id="period-end" type="time" className="form-control form-control-sm" value={draft.end_time}
                    onChange={(e) => set('end_time', e.target.value)} />
                </div>
                <div className="col-4 col-md-2">
                  <label className="form-label small mb-1" htmlFor="period-order">{t('sections.order', { defaultValue: 'Order' })}</label>
                  <input id="period-order" type="number" className="form-control form-control-sm" value={draft.sort_order}
                    onChange={(e) => set('sort_order', e.target.value)} />
                </div>
                <div className="col-2 col-md-1">
                  <button type="button" className="btn btn-sm btn-primary w-100" onClick={add} disabled={busy}
                    title={t('common.add')}>
                    {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {mayWrite && periods.length > 0 && (
          <div className="border-top mt-3 pt-3">
            {!clearing ? (
              <button type="button" className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
                onClick={() => setClearing(true)}>
                <Trash2 size={14} /> {t('sections.deleteAllPeriods', { defaultValue: 'Delete all periods' })}
              </button>
            ) : (
              <div className="rounded-3 border border-danger-subtle p-3" style={{ background: '#fff5f5' }}>
                <div className="d-flex align-items-start gap-2 mb-2">
                  <ShieldAlert size={16} className="text-danger mt-1 flex-shrink-0" />
                  <div>
                    <div className="small fw-semibold text-danger">
                      {t('sections.deleteAllPeriodsConfirm', { defaultValue: 'Delete all {{count}} periods?', count: periods.length })}
                    </div>
                    <div className="small text-muted">
                      {t('sections.deleteAllPeriodsHint', {
                        defaultValue: 'Every period and every lesson sitting in it is removed for the whole school. A restorable snapshot is kept in the recycle bin.',
                      })}
                    </div>
                  </div>
                </div>
                <div className="d-flex flex-wrap gap-2">
                  <input className="form-control form-control-sm" style={{ maxWidth: 200 }} value={clearText}
                    placeholder="DELETE ALL" autoComplete="off"
                    aria-label={t('sections.typeDeleteAll', { defaultValue: 'Type “DELETE ALL” to confirm' })}
                    onChange={(e) => setClearText(e.target.value)} />
                  <button type="button" className="btn btn-sm btn-danger d-inline-flex align-items-center gap-1"
                    onClick={clearAll} disabled={busy || clearText.trim().toUpperCase() !== 'DELETE ALL'}>
                    {busy ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                    {t('sections.deleteAll', { defaultValue: 'Delete all' })}
                  </button>
                  <button type="button" className="btn btn-sm btn-outline-secondary"
                    onClick={() => { setClearing(false); setClearText(''); }}>
                    {t('common.cancel')}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal open={Boolean(removing)} size="sm" icon={Trash2}
        title={t('sections.removePeriod', { defaultValue: 'Remove period' })}
        onClose={() => setRemoving(null)}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setRemoving(null)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-danger" onClick={remove} disabled={busy}>{t('common.delete')}</button>
          </>
        )}>
        <div className="small text-muted">
          {t('sections.removePeriodConfirm', {
            defaultValue: 'Remove {{name}}? Any lesson in this period is removed from the timetable too.',
            name: removing?.name || '',
          })}
        </div>
      </Modal>
    </>
  );
}

// ── Copy one day's lessons to other days of the same class ───────────────────
export function CopyDayModal({ open, classId, className, defaultSourceDay, dayCounts, onClose, onCopied }) {
  const { t } = useTranslation();
  const [sourceDay, setSourceDay] = useState(defaultSourceDay || DAYS[0]);
  const [targets, setTargets] = useState([]);
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setSourceDay(defaultSourceDay || DAYS[0]);
    setTargets([]);
    setOverwrite(false);
  }, [open, defaultSourceDay]);

  const toggleTarget = (dayName) => {
    setTargets((prev) => (prev.includes(dayName) ? prev.filter((d) => d !== dayName) : [...prev, dayName]));
  };

  const sourceCount = dayCounts?.[sourceDay] || 0;

  const submit = async () => {
    if (!classId || !targets.length) return;
    setBusy(true);
    try {
      const { data } = await apiPost('/school/timetable/copy-day', {
        class_id: classId,
        source_day: sourceDay,
        target_days: targets,
        overwrite,
      });
      toast.success(t('timetable.dayCopied', {
        defaultValue: 'Copied {{copied}} lesson(s){{skippedText}}.',
        copied: data?.copied ?? 0,
        skippedText: data?.skipped ? ` (${data.skipped} already filled skipped)` : '',
      }));
      onCopied();
      onClose();
    } catch (error) { toast.error(error.message); } finally { setBusy(false); }
  };

  return (
    <Modal open={open} size="md" icon={Copy}
      title={t('timetable.copyDayTitle', { defaultValue: 'Copy day schedule' })}
      subtitle={className}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-primary d-inline-flex align-items-center gap-2"
            onClick={submit} disabled={busy || !sourceCount || !targets.length}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Copy size={15} />}
            {t('timetable.copyToDays', { defaultValue: 'Copy lessons' })}
          </button>
        </>
      )}>
      <div className="mb-3">
        <label className="form-label small fw-semibold" htmlFor="copy-source-day">
          {t('timetable.copyFrom', { defaultValue: 'Copy lessons from' })}
        </label>
        <select id="copy-source-day" className="form-select" value={sourceDay}
          onChange={(e) => {
            const next = e.target.value;
            setSourceDay(next);
            setTargets((prev) => prev.filter((d) => d !== next));
          }}>
          {DAYS.map((d) => (
            <option key={d} value={d}>
              {t(DAY_LABEL[d], { defaultValue: d })} ({dayCounts?.[d] || 0} {t('timetable.lessonsLower', { defaultValue: 'lessons' })})
            </option>
          ))}
        </select>
        {sourceCount === 0 && (
          <div className="small text-warning mt-1">
            {t('timetable.sourceDayEmpty', { defaultValue: 'Selected day has no lessons yet — pick a day with lessons.' })}
          </div>
        )}
      </div>

      <div className="mb-3">
        <div className="form-label small fw-semibold mb-2">
          {t('timetable.copyTo', { defaultValue: 'Copy to days' })}
        </div>
        <div className="d-flex flex-wrap gap-2">
          {DAYS.filter((d) => d !== sourceDay).map((d) => {
            const selected = targets.includes(d);
            const existing = dayCounts?.[d] || 0;
            return (
              <button key={d} type="button"
                className={`btn btn-sm ${selected ? 'btn-primary' : 'btn-outline-secondary'}`}
                onClick={() => toggleTarget(d)}>
                {t(DAY_LABEL[d], { defaultValue: DAY_SHORT[d] })}
                {existing > 0 && <span className="ms-1 opacity-75">({existing})</span>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="form-check">
        <input id="copy-overwrite" type="checkbox" className="form-check-input" checked={overwrite}
          onChange={(e) => setOverwrite(e.target.checked)} />
        <label htmlFor="copy-overwrite" className="form-check-label small">
          {t('timetable.overwriteOccupied', { defaultValue: 'Replace existing lessons on target days (if unchecked, only empty slots are filled)' })}
        </label>
      </div>
    </Modal>
  );
}

// ── School-wide conflict inspector modal ─────────────────────────────────────
export function ConflictsModal({ open, incidents, onJumpToClass, onClose }) {
  const { t } = useTranslation();

  return (
    <Modal open={open} size="lg" icon={AlertTriangle}
      title={t('timetable.conflictsTitle', { defaultValue: 'Schedule conflicts' })}
      subtitle={t('timetable.conflictsSubtitle', {
        defaultValue: 'Double-booked teachers or classrooms across the school. Jump to any class to reassign.',
      })}
      onClose={onClose}
      footer={<button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.close')}</button>}>
      {incidents.length === 0 ? (
        <div className="text-center py-4 text-muted small">
          <Check size={28} className="text-success mb-2" />
          <div className="fw-semibold text-dark">{t('timetable.noConflicts', { defaultValue: 'No conflicts detected' })}</div>
          <div>{t('timetable.noConflictsHint', { defaultValue: 'Every teacher and classroom is scheduled in at most one class per period.' })}</div>
        </div>
      ) : (
        <div className="d-flex flex-column gap-2">
          {incidents.map((inc) => (
            <div key={inc.id} className="p-3 rounded-3 border border-danger-subtle bg-light-subtle">
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                <div className="d-flex align-items-center gap-2">
                  <span className={`badge-soft ${inc.type === 'teacher' ? 'tone-danger' : 'tone-warn'}`}>
                    <span className="dot" />
                    {inc.type === 'teacher'
                      ? t('timetable.teacherClash', { defaultValue: 'Teacher clash' })
                      : t('timetable.roomClash', { defaultValue: 'Room clash' })}
                  </span>
                  <span className="fw-semibold">{inc.resourceName}</span>
                </div>
                <span className="small text-muted tabular-nums">
                  {t(DAY_LABEL[inc.day] || 'sections.daySat', { defaultValue: inc.day })} · {inc.periodName}
                  {inc.periodStart ? ` (${inc.periodStart})` : ''}
                </span>
              </div>
              <div className="d-flex flex-wrap gap-2">
                {inc.entries.map((entry) => (
                  <button key={entry.id} type="button"
                    className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1 bg-white"
                    onClick={() => { onJumpToClass(entry.class_id, entry.day_of_week); onClose(); }}>
                    <span className="fw-semibold">{entry.classes?.name || 'Class'}</span>
                    <span className="text-muted">· {entry.subjects?.name || 'Subject'}</span>
                    <ArrowRight size={13} className="text-brand" />
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

// ── Safe Clear modal: choose This Class vs Whole School ──────────────────────
export function ClearTimetableModal({
  open, classId, className, classRowCount, totalSchoolRows, onClose, onCleared,
}) {
  const { t } = useTranslation();
  const [scope, setScope] = useState(classId && classRowCount > 0 ? 'class' : 'school');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) { setText(''); return; }
    setScope(classId && classRowCount > 0 ? 'class' : 'school');
  }, [open, classId, classRowCount]);

  const submit = async () => {
    setBusy(true);
    try {
      if (scope === 'class' && classId) {
        const { data } = await apiPost('/school/timetable/clear-class', { class_id: classId });
        toast.success(t('timetable.classCleared', {
          defaultValue: 'Cleared {{rows}} lessons for {{class}}. The recycle bin keeps a restorable snapshot.',
          rows: data?.rows ?? 0,
          class: className || 'this class',
        }));
      } else {
        const { data } = await apiSweep('/timetable-entries/delete-all', { confirm: text });
        toast.success(t('sections.sectionCleared', {
          defaultValue: 'Deleted {{rows}} rows from this section. The recycle bin keeps a restorable snapshot.',
          rows: data?.rows ?? 0,
        }));
      }
      onCleared();
    } catch (error) { toast.error(sweepFailure(error)); } finally { setBusy(false); }
  };

  const canConfirm = scope === 'class' ? classRowCount > 0 : text.trim().toUpperCase() === 'DELETE ALL';

  return (
    <Modal open={open} size="sm" icon={Trash2}
      title={t('timetable.clearScheduleTitle', { defaultValue: 'Clear timetable' })}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-danger d-inline-flex align-items-center gap-2"
            onClick={submit} disabled={busy || !canConfirm}>
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
            {scope === 'class'
              ? t('timetable.clearClassBtn', { defaultValue: 'Clear class' })
              : t('sections.deleteAll', { defaultValue: 'Delete all' })}
          </button>
        </>
      )}>
      {classId && classRowCount > 0 && (
        <div className="d-flex flex-column gap-2 mb-3">
          <label className={`p-2 rounded-3 border d-flex align-items-start gap-2 cursor-pointer ${scope === 'class' ? 'border-primary bg-light' : ''}`}>
            <input type="radio" name="clear-scope" className="form-check-input mt-1" checked={scope === 'class'}
              onChange={() => setScope('class')} />
            <div>
              <div className="small fw-semibold">
                {t('timetable.clearThisClassOnly', { defaultValue: 'Clear only {{class}}', class: className })}
              </div>
              <div className="small text-muted">
                {t('timetable.clearClassCount', { defaultValue: 'Removes {{count}} lesson(s) from this class only. Other classes stay untouched.', count: classRowCount })}
              </div>
            </div>
          </label>
          <label className={`p-2 rounded-3 border d-flex align-items-start gap-2 cursor-pointer ${scope === 'school' ? 'border-danger bg-light' : ''}`}>
            <input type="radio" name="clear-scope" className="form-check-input mt-1" checked={scope === 'school'}
              onChange={() => setScope('school')} />
            <div>
              <div className="small fw-semibold text-danger">
                {t('timetable.clearWholeSchool', { defaultValue: 'Delete entire school timetable' })}
              </div>
              <div className="small text-muted">
                {t('timetable.clearSchoolCount', { defaultValue: 'Removes all {{count}} lesson(s) across every class in the school.', count: totalSchoolRows })}
              </div>
            </div>
          </label>
        </div>
      )}

      {scope === 'school' && (
        <>
          <p className="small text-muted">
            {t('sections.clearTimetableHint', {
              defaultValue: 'This removes all {{rows}} lessons for the whole school, not just this class. The recycle bin keeps a restorable copy.',
              rows: totalSchoolRows,
            })}
          </p>
          <label className="form-label small fw-semibold" htmlFor="clear-timetable-confirm">
            {t('sections.typeDeleteAll', { defaultValue: 'Type “DELETE ALL” to confirm' })}
          </label>
          <input id="clear-timetable-confirm" className="form-control" value={text} autoComplete="off"
            placeholder="DELETE ALL" onChange={(e) => setText(e.target.value)} />
        </>
      )}
    </Modal>
  );
}
