// Student registration & edit modal matching the two-column Student Record form design:
// Full Name, Student Record ID, Grade, Attendance %, Enrollment Date, Birth Date, Status,
// Academic Year, Phone Number, Parent Account, Student Photo upload/URL + Student Password.
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  AlertTriangle, BadgeCheck, Camera, ChevronDown, ChevronUp, KeyRound,
  Loader2, Plus, RefreshCw, Shuffle, Trash2, UserRound,
} from 'lucide-react';
import { apiPatch, apiPost, apiPut, apiUpload } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { Modal } from '../../components/ui/Modal.jsx';
import ClassFormModal from '../modules/ClassFormModal.jsx';

const EMPTY = {
  full_name: '',
  admission_number: '',
  class_id: '',
  section_id: '',
  admission_date: '',
  date_of_birth: '',
  status: 'active',
  academic_year_id: '',
  phone: '',
  guardian_id: '',
  photo_url: '',
  password: '',
  gender: '',
  hemis_id: '',
  address: '',
  notes: '',
  g_full_name: '',
  g_relationship: 'parent',
  g_phone: '',
  g_address: '',
};

const today = () => new Date().toISOString().slice(0, 10);

function splitName(full) {
  const parts = String(full || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { first_name: '', middle_name: '', last_name: '' };
  if (parts.length === 1) return { first_name: parts[0], middle_name: '', last_name: '' };
  if (parts.length === 2) return { first_name: parts[0], middle_name: '', last_name: parts[1] };
  return {
    first_name: parts[0],
    middle_name: parts.slice(1, -1).join(' '),
    last_name: parts[parts.length - 1],
  };
}

function generateStudentPassword(prefixHint = '') {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  const buf = new Uint32Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < 8; i += 1) out += alphabet[buf[i] % alphabet.length];
  } else {
    for (let i = 0; i < 8; i += 1) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  const cleanHint = String(prefixHint || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 2);
  return cleanHint ? `${cleanHint}${out.slice(0, 6)}` : out;
}

export default function StudentFormModal({
  open,
  onClose,
  student = null,
  years = [],
  defaultYearId = '',
  classes = [],
  classesLoading = false,
  defaultClassId = '',
  guardians: guardiansProp = null,
  mayGuardian = false,
  onCreated,
  onSaved,
  onClassesChanged,
}) {
  const { t } = useTranslation();
  const isEdit = Boolean(student?.id);
  const [classFormOpen, setClassFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoFileName, setPhotoFileName] = useState('');
  const [photoBroken, setPhotoBroken] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const [createNewParent, setCreateNewParent] = useState(false);
  const [showMore, setShowMore] = useState(false);
  const photoRef = useRef(null);

  const schema = useApi('/school/students/schema', undefined, open);
  const nextId = useApi(
    '/school/students/next-admission-number',
    { academic_year_id: form.academic_year_id || undefined },
    open && !isEdit,
  );
  const sections = useApi(
    '/sections',
    { pageSize: 200, class_id: form.class_id || undefined },
    open && Boolean(form.class_id),
  );
  const guardiansFetch = useApi('/school/students/guardians-options', undefined, open && guardiansProp == null);
  const guardians = guardiansProp ?? guardiansFetch.data ?? [];

  const profileFields = schema.data ? Boolean(schema.data.profile_fields) : true;

  const blank = () => ({
    ...EMPTY,
    admission_date: today(),
    academic_year_id: defaultYearId || years.find((y) => y.is_current)?.id || years[0]?.id || '',
    class_id: defaultClassId || '',
  });

  useEffect(() => {
    if (!open) return;
    if (isEdit) {
      setForm({
        ...EMPTY,
        full_name: student.full_name
          || [student.first_name, student.middle_name, student.last_name].filter(Boolean).join(' '),
        admission_number: student.admission_number || '',
        class_id: student.class_id || '',
        section_id: student.section_id || '',
        admission_date: String(student.admission_date || '').slice(0, 10),
        date_of_birth: String(student.date_of_birth || '').slice(0, 10),
        status: student.status || 'active',
        academic_year_id: student.academic_year_id || '',
        phone: student.phone || student.emergency_contact || '',
        guardian_id: student.guardian_id || '',
        photo_url: student.photo_url || '',
        password: '',
        gender: student.gender || '',
        hemis_id: student.hemis_id || '',
        address: student.address || '',
        notes: student.notes || '',
      });
      setShowMore(Boolean(student.gender || student.section_id || student.hemis_id || student.address || student.notes));
    } else {
      setForm(blank());
      setShowMore(false);
    }
    setErrors({});
    setPhotoFileName('');
    setPhotoBroken(false);
    setPhotoError('');
    setCreateNewParent(false);
    setClassFormOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, student]);

  useEffect(() => {
    if (!open || isEdit || !defaultYearId) return;
    setForm((prev) => (prev.academic_year_id ? prev : { ...prev, academic_year_id: defaultYearId }));
  }, [open, isEdit, defaultYearId]);

  const setField = (name) => (e) => {
    const val = typeof e === 'string' ? e : e.target.value;
    setForm((prev) => ({ ...prev, [name]: val }));
    setErrors((prev) => (prev[name] ? { ...prev, [name]: '' } : prev));
  };

  const uploadPhoto = async (file) => {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPhotoError(t('sections.photoType', { defaultValue: 'Choose a JPG, PNG or WebP image.' }));
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      setPhotoError(t('sections.photoTooLarge', { defaultValue: 'That image is larger than 3 MB — resize it and try again.' }));
      return;
    }
    setPhotoBusy(true);
    setPhotoError('');
    setPhotoFileName(file.name);
    try {
      const body = new FormData();
      body.append('file', file);
      const { data } = await apiUpload('/school/students/photo', body);
      setPhotoBroken(false);
      setForm((prev) => ({ ...prev, photo_url: data.url }));
    } catch (error) {
      setPhotoError(error.message);
    } finally {
      setPhotoBusy(false);
      if (photoRef.current) photoRef.current.value = '';
    }
  };

  const handleGeneratePassword = () => {
    const hint = form.admission_number || nextId.data?.admission_number || '';
    const pw = generateStudentPassword(hint);
    setForm((prev) => ({ ...prev, password: pw }));
    setErrors((prev) => ({ ...prev, password: '' }));
  };

  const validate = () => {
    const missing = {};
    if (form.full_name.trim().length < 2) {
      missing.full_name = t('sections.fullNameRequired', { defaultValue: 'Enter the student’s full name' });
    }
    const cleanPhoto = form.photo_url.trim();
    if (cleanPhoto && !/^https?:\/\//i.test(cleanPhoto)) {
      missing.photo_url = t('sections.invalidPhotoUrl', { defaultValue: 'Enter a valid http(s) image URL or upload a file.' });
    }
    const cleanPw = form.password.trim();
    if (cleanPw && cleanPw.length < 6) {
      missing.password = t('sections.passwordMin6', { defaultValue: 'Password must be at least 6 characters.' });
    }
    if (createNewParent && mayGuardian && !isEdit) {
      if (form.g_full_name.trim().length < 2) {
        missing.g_full_name = t('sections.guardianNameMin', { defaultValue: 'Parent full name needs at least 2 characters.' });
      }
    }
    return missing;
  };

  const submit = async (e) => {
    e?.preventDefault?.();
    const missing = validate();
    setErrors(missing);
    if (Object.keys(missing).length) {
      toast.error(t('sections.formIncomplete', { defaultValue: 'Please check the highlighted fields.' }));
      return;
    }

    setBusy(true);
    try {
      const name = splitName(form.full_name);
      const payload = {
        ...name,
        status: form.status || 'active',
        admission_date: form.admission_date || today(),
      };

      const nullableFields = ['gender', 'date_of_birth', 'phone', 'address', 'hemis_id', 'notes', 'section_id', 'class_id', 'academic_year_id', 'photo_url'];
      for (const key of nullableFields) {
        const value = String(form[key] ?? '').trim();
        if (value) payload[key] = value;
        else if (isEdit) payload[key] = null;
      }

      if (!isEdit && form.admission_number.trim()) {
        payload.admission_number = form.admission_number.trim().toUpperCase();
      } else if (isEdit && form.admission_number.trim() && form.admission_number.trim() !== student.admission_number) {
        payload.admission_number = form.admission_number.trim().toUpperCase();
      }

      const customPw = form.password.trim();
      if (!isEdit && customPw) payload.password = customPw;

      if (isEdit) {
        const { data: updated } = await apiPatch(`/students/${student.id}`, payload);

        if (customPw) {
          await apiPost(`/school/students/${student.id}/password`, { password: customPw });
        }

        const prevGuardianId = student.guardian_id || '';
        if (form.guardian_id !== prevGuardianId) {
          await apiPut(`/school/students/${student.id}/guardian`, {
            guardian_id: form.guardian_id || null,
          });
        }

        toast.success(t('sections.studentUpdated', { defaultValue: 'Student record updated.' }));
        onSaved?.(updated || student);
        onClose?.();
        return;
      }

      const { data: created } = await apiPost('/students', payload);

      // Link existing parent account OR create a new parent account if chosen
      if (createNewParent && mayGuardian && form.g_full_name.trim()) {
        try {
          const { data: guardian } = await apiPost('/guardians', {
            full_name: form.g_full_name.trim(),
            relationship: form.g_relationship.trim() || 'parent',
            phone: form.g_phone.trim() || undefined,
            address: form.g_address.trim() || undefined,
          });
          await apiPut(`/school/students/${created.id}/guardian`, {
            guardian_id: guardian.id,
            relationship: form.g_relationship.trim() || 'parent',
          });
        } catch (err) {
          toast.warn(t('sections.guardianFailed', { defaultValue: 'Student saved, but parent link failed: {{message}}', message: err.message }));
        }
      } else if (form.guardian_id) {
        try {
          await apiPut(`/school/students/${created.id}/guardian`, { guardian_id: form.guardian_id });
        } catch (err) {
          toast.warn(t('sections.guardianFailed', { defaultValue: 'Student saved, but parent link failed: {{message}}', message: err.message }));
        }
      }

      const issuedPassword = customPw || created.admission_number;
      toast.success(t('sections.studentAdmitted', {
        defaultValue: '{{name}} enrolled as {{adm}}.',
        name: created.full_name || form.full_name,
        adm: created.admission_number,
      }));
      onCreated?.({ ...created, issued_password: issuedPassword });
      onClose?.();
    } catch (error) {
      if (error.status === 403) {
        setErrors({ form: t('sections.admissionsForbidden', { defaultValue: 'Enrolling students needs students.create (and plan feature "students.management").' }) });
      } else if (Array.isArray(error.details)) {
        setErrors({ form: error.details.map((d) => d.message || d.field).join(', ') });
      } else {
        setErrors({ form: error.message });
      }
    } finally {
      setBusy(false);
    }
  };

  const yearOptions = years.map((y) => ({
    value: y.id,
    label: `${y.name}${y.is_current ? ` · ${t('sections.currentYear', { defaultValue: 'current' })}` : ''}`,
  }));
  const sectionOptions = (sections.data || []).map((s) => ({ value: s.id, label: s.name }));
  const attendanceLabel = isEdit
    ? (student?.attendance_percent != null ? `${student.attendance_percent}%` : '—')
    : t('sections.autoOnRecords', { defaultValue: 'Auto from attendance' });

  const footer = (
    <>
      <button type="button" className="btn btn-sr-close" onClick={onClose} disabled={busy}>
        {t('common.close', { defaultValue: 'Close' })}
      </button>
      <button type="button" className="btn btn-sr-navy d-inline-flex align-items-center gap-2" onClick={submit} disabled={busy}>
        {busy && <Loader2 size={15} className="animate-spin" />}
        {busy ? t('common.loading') : t('sections.saveChangesBtn', { defaultValue: 'Save Changes' })}
      </button>
    </>
  );

  return (
    <Modal
      open={open}
      size="lg"
      title={isEdit
        ? t('sections.editStudent', { defaultValue: 'Edit Student' })
        : t('sections.newStudent', { defaultValue: 'Add New Student' })}
      onClose={() => { if (!classFormOpen && !busy) onClose?.(); }}
      footer={footer}
    >
      <form className="sr-modal-form" onSubmit={submit}>
        {errors.form && <div className="alert alert-danger small py-2 mb-3">{errors.form}</div>}

        {!schema.loading && schema.data && !profileFields && (
          <div className="alert alert-warning small py-2 d-flex align-items-start gap-2 mb-3">
            <AlertTriangle size={15} className="mt-1 flex-shrink-0" />
            <div>
              {t('sections.migrationNeeded', { defaultValue: 'HEMIS, phone and notes need supabase/migrations/0016_student_profile.sql applied once.' })}
            </div>
          </div>
        )}

        <div className="row g-3">
          {/* Row 1: Full Name + Student Record ID */}
          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="sr-full-name">
              {t('sections.fullName', { defaultValue: 'Full Name' })} <span className="text-danger">*</span>
            </label>
            <input
              id="sr-full-name"
              type="text"
              className={`form-control sr-input${errors.full_name ? ' is-invalid' : ''}`}
              placeholder={t('sections.fullNameExample', { defaultValue: 'e.g. Asma Abdullahi Mumin' })}
              value={form.full_name}
              onChange={setField('full_name')}
            />
            {errors.full_name && <div className="field-error mt-1">{errors.full_name}</div>}
          </div>

          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="sr-record-id">
              <BadgeCheck size={15} className="text-primary" />
              {t('sections.studentRecordId', { defaultValue: 'Student Record ID' })}
            </label>
            <div className="input-group">
              <input
                id="sr-record-id"
                type="text"
                className="form-control sr-input"
                placeholder={nextId.data?.admission_number || t('sections.autoOnSave', { defaultValue: 'Auto-generated' })}
                value={form.admission_number}
                onChange={(e) => setForm((p) => ({ ...p, admission_number: e.target.value.toUpperCase() }))}
              />
              {!isEdit && (
                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm px-2"
                  title={t('sections.refreshId', { defaultValue: 'Refresh next ID preview' })}
                  onClick={() => nextId.reload()}
                >
                  <RefreshCw size={14} className={nextId.loading ? 'animate-spin' : undefined} />
                </button>
              )}
            </div>
            <div className="sr-field-hint">
              {t('sections.leaveEmptyAutoGen', { defaultValue: 'Leave empty to auto-generate' })}
            </div>
          </div>

          {/* Row 2: Grade + Attendance (%) */}
          <div className="col-12 col-md-6">
            <div className="d-flex align-items-center justify-content-between mb-1">
              <label className="sr-field-label mb-0" htmlFor="sr-grade">
                {t('sections.gradeLabel', { defaultValue: 'Grade' })}
              </label>
              <button
                type="button"
                className="btn btn-link btn-sm p-0 text-decoration-none d-inline-flex align-items-center gap-1"
                onClick={() => setClassFormOpen(true)}
              >
                <Plus size={13} /> {t('sections.createClass', { defaultValue: 'Add grade' })}
              </button>
            </div>
            <select
              id="sr-grade"
              className="form-select sr-input"
              value={form.class_id}
              onChange={(e) => setForm((p) => ({ ...p, class_id: e.target.value, section_id: '' }))}
            >
              <option value="">
                {classesLoading
                  ? t('sections.loadingClasses', { defaultValue: 'Loading classes…' })
                  : t('sections.pickGrade', { defaultValue: '— Select grade / class —' })}
              </option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>

          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="sr-attendance">
              {t('sections.attendancePercent', { defaultValue: 'Attendance (%)' })}
            </label>
            <input
              id="sr-attendance"
              type="text"
              className="form-control sr-input sr-input-readonly"
              value={attendanceLabel}
              readOnly
              tabIndex={-1}
            />
          </div>

          {/* Row 3: Enrollment Date + Birth Date */}
          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="sr-enroll-date">
              {t('sections.enrollmentDate', { defaultValue: 'Enrollment Date' })}
            </label>
            <input
              id="sr-enroll-date"
              type="date"
              className="form-control sr-input"
              value={form.admission_date}
              onChange={setField('admission_date')}
            />
          </div>

          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="sr-birth-date">
              {t('sections.birthDate', { defaultValue: 'Birth Date' })}
            </label>
            <input
              id="sr-birth-date"
              type="date"
              className="form-control sr-input"
              value={form.date_of_birth}
              onChange={setField('date_of_birth')}
            />
          </div>

          {/* Row 4: Status + Academic Year */}
          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="sr-status">
              {t('common.status', { defaultValue: 'Status' })}
            </label>
            <select id="sr-status" className="form-select sr-input" value={form.status} onChange={setField('status')}>
              {['active', 'inactive', 'transferred', 'withdrawn', 'graduated'].map((v) => (
                <option key={v} value={v}>{v.charAt(0).toUpperCase() + v.slice(1)}</option>
              ))}
            </select>
          </div>

          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="sr-academic-year">
              {t('sections.studentAcademicYear', { defaultValue: 'Academic Year' })}
            </label>
            <select
              id="sr-academic-year"
              className="form-select sr-input"
              value={form.academic_year_id}
              onChange={setField('academic_year_id')}
            >
              <option value="">{t('sections.pickYear', { defaultValue: '— Select academic year —' })}</option>
              {yearOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>

          {/* Row 5: Phone Number + Parent Account */}
          <div className="col-12 col-md-6">
            <label className="sr-field-label" htmlFor="sr-phone">
              {t('sections.phoneNumber', { defaultValue: 'Phone Number' })}
            </label>
            <input
              id="sr-phone"
              type="tel"
              className="form-control sr-input"
              placeholder={t('sections.phonePlaceholderExample', { defaultValue: 'e.g. +252 61 500 0000' })}
              value={form.phone}
              onChange={setField('phone')}
              disabled={!profileFields}
            />
          </div>

          <div className="col-12 col-md-6">
            <div className="d-flex align-items-center justify-content-between mb-1">
              <label className="sr-field-label mb-0" htmlFor="sr-parent">
                {t('sections.parentAccountLabel', { defaultValue: 'Parent Account' })}
              </label>
              {!isEdit && mayGuardian && (
                <button
                  type="button"
                  className="btn btn-link btn-sm p-0 text-decoration-none d-inline-flex align-items-center gap-1"
                  onClick={() => {
                    setCreateNewParent((v) => !v);
                    setForm((p) => ({ ...p, guardian_id: '' }));
                  }}
                >
                  <Plus size={13} />
                  {createNewParent
                    ? t('sections.pickExistingParent', { defaultValue: 'Select existing' })
                    : t('sections.newParentQuick', { defaultValue: 'New parent' })}
                </button>
              )}
            </div>
            {!createNewParent ? (
              <select
                id="sr-parent"
                className="form-select sr-input"
                value={form.guardian_id}
                onChange={setField('guardian_id')}
              >
                <option value="">{t('sections.noParentAssigned', { defaultValue: '— No parent assigned —' })}</option>
                {guardians.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.full_name}{g.phone ? ` · ${g.phone}` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <div className="small text-muted border rounded px-2 py-2 bg-light">
                {t('sections.creatingNewParentNote', { defaultValue: 'Fill parent details below to create & link on save.' })}
              </div>
            )}
          </div>

          {createNewParent && !isEdit && mayGuardian && (
            <div className="col-12">
              <div className="sr-subpanel">
                <div className="row g-2">
                  <div className="col-12 col-md-6">
                    <label className="sr-field-label" htmlFor="sr-g-name">
                      {t('sections.guarantorName', { defaultValue: 'Parent / Guarantor Name' })} <span className="text-danger">*</span>
                    </label>
                    <input id="sr-g-name" className={`form-control sr-input${errors.g_full_name ? ' is-invalid' : ''}`}
                      value={form.g_full_name} onChange={setField('g_full_name')} placeholder="Full name" />
                    {errors.g_full_name && <div className="field-error mt-1">{errors.g_full_name}</div>}
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="sr-field-label" htmlFor="sr-g-rel">{t('sections.relationship', { defaultValue: 'Relationship' })}</label>
                    <input id="sr-g-rel" className="form-control sr-input" value={form.g_relationship}
                      onChange={setField('g_relationship')} placeholder="Father, Mother, Guardian" />
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="sr-field-label" htmlFor="sr-g-phone">{t('sections.phoneNumber', { defaultValue: 'Phone Number' })}</label>
                    <input id="sr-g-phone" className="form-control sr-input" value={form.g_phone}
                      onChange={setField('g_phone')} placeholder="+252 61 ..." />
                  </div>
                  <div className="col-12 col-md-6">
                    <label className="sr-field-label" htmlFor="sr-g-addr">{t('sections.address', { defaultValue: 'Address' })}</label>
                    <input id="sr-g-addr" className="form-control sr-input" value={form.g_address}
                      onChange={setField('g_address')} placeholder="District / address" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Row 6: Student Photo (ID Card & Clearance) */}
          <div className="col-12">
            <label className="sr-field-label">
              <Camera size={15} className="text-primary" />
              {t('sections.studentPhotoTitle', { defaultValue: 'Student Photo (ID Card & Clearance)' })}
            </label>
            <div className="row g-2 align-items-center">
              <div className="col-12 col-md-6">
                <div className="sr-file-picker">
                  <input
                    ref={photoRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    hidden
                    onChange={(e) => uploadPhoto(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    className="sr-file-btn"
                    disabled={photoBusy}
                    onClick={() => photoRef.current?.click()}
                  >
                    {photoBusy
                      ? <><Loader2 size={13} className="animate-spin me-1" /> {t('common.loading')}</>
                      : t('sections.chooseFile', { defaultValue: 'Choose File' })}
                  </button>
                  <span className="sr-file-name">
                    {photoFileName || (form.photo_url ? t('sections.photoAttached', { defaultValue: 'Image linked' }) : t('sections.noFileChosen', { defaultValue: 'No file chosen' }))}
                  </span>
                </div>
              </div>
              <div className="col-12 col-md-6">
                <input
                  type="url"
                  className={`form-control sr-input${errors.photo_url ? ' is-invalid' : ''}`}
                  placeholder={t('sections.orPasteImageUrl', { defaultValue: 'Or paste image URL...' })}
                  value={form.photo_url}
                  onChange={(e) => {
                    setPhotoBroken(false);
                    setPhotoError('');
                    setForm((p) => ({ ...p, photo_url: e.target.value }));
                  }}
                />
              </div>
            </div>
            {errors.photo_url && <div className="field-error mt-1">{errors.photo_url}</div>}
            {photoError && <div className="field-error mt-1">{photoError}</div>}

            <div className="d-flex align-items-center gap-3 mt-2">
              <div className="sr-photo-preview">
                {form.photo_url && !photoBroken ? (
                  <img
                    src={form.photo_url}
                    alt={t('sections.studentPhotoPreviewAlt', { defaultValue: 'Student photo' })}
                    onError={() => setPhotoBroken(true)}
                  />
                ) : (
                  <div className="sr-photo-empty">
                    <UserRound size={22} />
                    <span>{t('sections.photoPreviewLabel', { defaultValue: 'Preview' })}</span>
                  </div>
                )}
              </div>
              {form.photo_url && (
                <button
                  type="button"
                  className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
                  onClick={() => { setForm((p) => ({ ...p, photo_url: '' })); setPhotoFileName(''); setPhotoBroken(false); }}
                >
                  <Trash2 size={13} /> {t('common.remove', { defaultValue: 'Remove' })}
                </button>
              )}
            </div>
          </div>

          {/* Row 7: Student Password */}
          <div className="col-12">
            <label className="sr-field-label" htmlFor="sr-student-password">
              <KeyRound size={15} className="text-primary" />
              {t('sections.studentPassword', { defaultValue: 'Student Password' })}
            </label>
            <div className="input-group">
              <input
                id="sr-student-password"
                type="text"
                autoComplete="new-password"
                className={`form-control sr-input${errors.password ? ' is-invalid' : ''}`}
                placeholder={isEdit
                  ? t('sections.keepCurrentPassword', { defaultValue: 'Enter a new password (or leave blank to keep current)' })
                  : (nextId.data?.admission_number
                    ? t('sections.passwordDefaultPlaceholder', { defaultValue: 'Leave blank to use Student ID ({{id}}), or click Generate', id: nextId.data.admission_number })
                    : t('sections.passwordAutoPlaceholder', { defaultValue: 'Leave blank to auto-set, or click Generate' }))}
                value={form.password}
                onChange={setField('password')}
              />
              <button
                type="button"
                className="btn btn-outline-secondary d-inline-flex align-items-center gap-1 px-3"
                onClick={handleGeneratePassword}
              >
                <Shuffle size={14} /> {t('sections.generate', { defaultValue: 'Generate' })}
              </button>
            </div>
            {errors.password && <div className="field-error mt-1">{errors.password}</div>}
            <div className="sr-field-hint mt-1">
              {t('sections.studentPasswordAdminHint', {
                defaultValue: 'Admins can see and set student passwords here. Tell students who forget their password.',
              })}
            </div>
          </div>

          {/* Optional extra profile details (Gender, Section, HEMIS, Address, Notes) */}
          <div className="col-12">
            <button
              type="button"
              className="sr-more-toggle"
              onClick={() => setShowMore((v) => !v)}
            >
              {showMore ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
              {t('sections.moreStudentDetails', { defaultValue: 'Additional details (Gender, Section, HEMIS, Address, Notes)' })}
            </button>
            {showMore && (
              <div className="sr-subpanel mt-2">
                <div className="row g-2">
                  <div className="col-12 col-md-4">
                    <label className="sr-field-label" htmlFor="sr-gender">{t('sections.gender', { defaultValue: 'Gender' })}</label>
                    <select id="sr-gender" className="form-select sr-input" value={form.gender} onChange={setField('gender')}>
                      <option value="">{t('sections.selectGender', { defaultValue: 'Select gender' })}</option>
                      <option value="male">{t('sections.male', { defaultValue: 'Male' })}</option>
                      <option value="female">{t('sections.female', { defaultValue: 'Female' })}</option>
                    </select>
                  </div>
                  <div className="col-12 col-md-4">
                    <label className="sr-field-label" htmlFor="sr-section">{t('sections.section', { defaultValue: 'Section' })}</label>
                    <select id="sr-section" className="form-select sr-input" value={form.section_id} onChange={setField('section_id')} disabled={!form.class_id}>
                      <option value="">{form.class_id ? t('sections.pickSection', { defaultValue: 'Pick a section' }) : t('sections.pickClassFirst', { defaultValue: 'Select grade first' })}</option>
                      {sectionOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  </div>
                  <div className="col-12 col-md-4">
                    <label className="sr-field-label" htmlFor="sr-hemis">{t('sections.hemisNumberOptional', { defaultValue: 'HEMIS ID (optional)' })}</label>
                    <input id="sr-hemis" className="form-control sr-input" value={form.hemis_id} onChange={setField('hemis_id')} placeholder="H-000000" disabled={!profileFields} />
                  </div>
                  <div className="col-12">
                    <label className="sr-field-label" htmlFor="sr-address">{t('sections.address', { defaultValue: 'Address' })}</label>
                    <input id="sr-address" className="form-control sr-input" value={form.address} onChange={setField('address')} placeholder={t('sections.addressExample', { defaultValue: 'District, street, house number' })} />
                  </div>
                  <div className="col-12">
                    <label className="sr-field-label" htmlFor="sr-notes">{t('sections.notes', { defaultValue: 'Notes' })}</label>
                    <textarea id="sr-notes" rows={2} className="form-control sr-input" value={form.notes} onChange={setField('notes')} disabled={!profileFields}
                      placeholder={t('sections.notesPlaceholder', { defaultValue: 'Medical notes, transport, previous school or office notes.' })} />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </form>

      <ClassFormModal
        open={classFormOpen}
        onClose={() => setClassFormOpen(false)}
        capabilities={{ teacher: false }}
        onSaved={(cls) => {
          setForm((prev) => ({ ...prev, class_id: cls.id, section_id: '' }));
          onClassesChanged?.();
        }}
      />
    </Modal>
  );
}
