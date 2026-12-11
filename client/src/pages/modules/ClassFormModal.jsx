// Create/edit a class: Class Name, Shift (Morning/Afternoon — required), Assigned Teacher, Room, Capacity, and Header Color.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Loader2, Moon, Sun } from 'lucide-react';
import { apiPatch, apiPost } from '../../api/client.js';
import { Modal } from '../../components/ui/Modal.jsx';
import {
  CLASS_SHIFTS, DEFAULT_CLASS_COLOR, normalizeShift, persistClassColor, resolveClassColor,
} from './classUtils.js';

const EMPTY = {
  name: '',
  shift: '',
  teacher_id: '',
  room: '',
  current_students: 0,
  capacity: '30',
  header_color: DEFAULT_CLASS_COLOR,
};

export default function ClassFormModal({ open, onClose, initial, teachers = [], capabilities, onSaved }) {
  const { t } = useTranslation();
  const editing = Boolean(initial?.id);
  const canRoom = capabilities?.room !== false;
  const canTeacher = capabilities?.teacher !== false;
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setBusy(false);
    setForm(initial ? {
      name: initial.name || '',
      shift: normalizeShift(initial.shift) || '',
      teacher_id: initial.teacher_id || '',
      room: initial.room || '',
      current_students: Number(initial.student_count) || 0,
      capacity: initial.capacity ?? '',
      header_color: resolveClassColor(initial),
    } : { ...EMPTY });
  }, [open, initial]);

  const setField = (key) => (e) => {
    const val = typeof e === 'string' ? e : e.target.value;
    setForm((prev) => ({ ...prev, [key]: val }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: '' } : prev));
  };

  const submit = async (e) => {
    e?.preventDefault?.();
    const next = {};
    if (String(form.name).trim().length < 2) {
      next.name = t('sections.classNameRequired', { defaultValue: 'Enter a class name' });
    }
    const cleanShift = normalizeShift(form.shift);
    if (!cleanShift) {
      next.shift = t('sections.shiftRequired', { defaultValue: 'Select a shift (Morning Shift or Afternoon Shift) for this class' });
    }
    setErrors(next);
    if (Object.keys(next).length) return;

    const payload = {
      name: String(form.name).trim(),
      shift: cleanShift,
      capacity: form.capacity === '' ? null : Number(form.capacity),
      header_color: form.header_color || DEFAULT_CLASS_COLOR,
    };
    if (canRoom) payload.room = String(form.room || '').trim() || null;
    if (canTeacher) payload.teacher_id = form.teacher_id || null;

    setBusy(true);
    try {
      const { data } = editing
        ? await apiPatch(`/school/classes/${initial.id}`, payload)
        : await apiPost('/school/classes', payload);
      persistClassColor(data?.id || initial?.id, payload.header_color);
      toast.success(editing
        ? t('sections.classUpdated', { defaultValue: '{{name}} updated.', name: data.name })
        : t('sections.classCreated', { defaultValue: '{{name}} created.', name: data.name }));
      onSaved?.(data);
      onClose?.();
    } catch (error) {
      setErrors({ form: error.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      size="lg"
      title={editing
        ? t('sections.editClassModalTitle', { defaultValue: 'Edit Class' })
        : t('sections.addNewClass', { defaultValue: 'Add New Class' })}
      onClose={busy ? undefined : onClose}
      footer={(
        <>
          <button type="button" className="btn btn-sr-close" onClick={onClose} disabled={busy}>
            {t('common.close', { defaultValue: 'Close' })}
          </button>
          <button type="button" className="btn btn-sr-navy d-inline-flex align-items-center gap-2" onClick={submit} disabled={busy}>
            {busy && <Loader2 size={15} className="animate-spin" />}
            {busy ? t('common.loading') : t('sections.saveChangesBtn', { defaultValue: 'Save Changes' })}
          </button>
        </>
      )}
    >
      <form className="sr-modal-form" onSubmit={submit}>
        {errors.form && <div className="alert alert-danger small py-2 mb-3">{errors.form}</div>}

        <div className="row g-3">
          {/* Class Name */}
          <div className="col-12">
            <label className="sr-field-label" htmlFor="cls-name">
              {t('sections.className', { defaultValue: 'Class Name' })} <span className="text-danger">*</span>
            </label>
            <input
              id="cls-name"
              type="text"
              className={`form-control sr-input${errors.name ? ' is-invalid' : ''}`}
              value={form.name}
              onChange={setField('name')}
            />
            {errors.name && <div className="field-error mt-1">{errors.name}</div>}
          </div>

          {/* Shift Assignment (Morning Shift / Afternoon Shift) — required */}
          <div className="col-12">
            <label className="sr-field-label">
              {t('sections.classShift', { defaultValue: 'School Shift' })} <span className="text-danger">*</span>
            </label>
            <div className="row g-2">
              {CLASS_SHIFTS.map((opt) => {
                const active = form.shift === opt.value;
                const Icon = opt.value === 'morning' ? Sun : Moon;
                return (
                  <div className="col-12 col-sm-6" key={opt.value}>
                    <button
                      type="button"
                      className={`cls-shift-option w-100${active ? ` active is-${opt.value}` : ''}`}
                      onClick={() => setField('shift')(opt.value)}
                    >
                      <span className="cls-shift-opt-ico">
                        <Icon size={16} />
                      </span>
                      <span className="text-start">
                        <span className="d-block fw-semibold">{opt.label}</span>
                        <span className="d-block small text-muted" style={{ fontSize: '0.73rem' }}>
                          {opt.value === 'morning' ? 'AM classes session' : 'PM classes session'}
                        </span>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
            {errors.shift && <div className="field-error mt-1">{errors.shift}</div>}
          </div>

          {/* Assigned Teacher & Room Number */}
          {canTeacher && (
            <div className={canRoom ? 'col-12 col-md-6' : 'col-12'}>
              <label className="sr-field-label" htmlFor="cls-teacher">
                {t('sections.assignedTeacher', { defaultValue: 'Assigned Teacher' })}
              </label>
              <select
                id="cls-teacher"
                className="form-select sr-input"
                value={form.teacher_id}
                onChange={setField('teacher_id')}
              >
                <option value="">{t('sections.selectTeacherPlaceholder', { defaultValue: 'Select a teacher...' })}</option>
                {teachers.map((teacher) => (
                  <option key={teacher.id} value={teacher.id}>{teacher.full_name}</option>
                ))}
              </select>
            </div>
          )}

          {canRoom && (
            <div className={canTeacher ? 'col-12 col-md-6' : 'col-12'}>
              <label className="sr-field-label" htmlFor="cls-room">
                {t('sections.roomNumberLabel', { defaultValue: 'Room Number' })}
              </label>
              <input
                id="cls-room"
                type="text"
                className="form-control sr-input"
                value={form.room}
                onChange={setField('room')}
              />
            </div>
          )}

          {/* Current Students & Max Capacity */}
          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="cls-current-students">
              {t('sections.currentStudentsLabel', { defaultValue: 'Current Students' })}
            </label>
            <input
              id="cls-current-students"
              type="number"
              className="form-control sr-input sr-input-readonly"
              value={form.current_students}
              readOnly
            />
          </div>

          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="cls-capacity">
              {t('sections.maxCapacityLabel', { defaultValue: 'Max Capacity' })}
            </label>
            <input
              id="cls-capacity"
              type="number"
              min="0"
              className="form-control sr-input"
              value={form.capacity}
              onChange={setField('capacity')}
            />
          </div>

          {/* Header Color */}
          <div className="col-12">
            <label className="sr-field-label" htmlFor="cls-header-color">
              {t('sections.headerColorLabel', { defaultValue: 'Header Color' })}
            </label>
            <label className="cls-color-box" htmlFor="cls-header-color">
              <input
                id="cls-header-color"
                type="color"
                className="cls-color-input"
                value={form.header_color}
                onChange={setField('header_color')}
              />
            </label>
          </div>
        </div>
      </form>
    </Modal>
  );
}
