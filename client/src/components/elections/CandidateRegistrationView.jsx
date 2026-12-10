/**
 * Candidate Registration & Edit Workspace — dedicated view paired with live preview.
 *
 * Candidates must always come from verified active student enrolments via
 * /school/elections/:id/eligible-candidates; never arbitrary typed names.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, Bold, Calendar, Check, CheckCircle2, CloudUpload, Eye,
  GraduationCap, Italic, List, ListOrdered, Loader2, Lock, PenSquare,
  Plus, RotateCcw, Search, Sparkles, Star, Trophy, UserPlus, Users, Vote, X,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiPatch, apiPost, apiPut, apiUpload } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useTenant } from '../../context/TenantContext.jsx';
import { Spinner, StatusBadge } from '../ui/Basics.jsx';

function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || '#5b3df5').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '5').slice(0, 6);
  const int = Number.parseInt(full, 16);
  if (Number.isNaN(int)) return `rgba(91, 61, 245, ${alpha})`;
  const r = (int >> 16) & 255;
  const g = (int >> 8) & 255;
  const b = int & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function initialsOf(name) {
  return String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

function formatPeriodShort(startAt, endAt, locale) {
  if (!startAt || !endAt) return '—';
  const s = new Date(startAt);
  const e = new Date(endAt);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return '—';
  const sameYear = s.getFullYear() === e.getFullYear();
  const sStr = s.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
  const eStr = e.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return `${sStr} – ${eStr}`;
}

export default function CandidateRegistrationView({
  mode = 'create',
  row = null,
  election,
  positions = [],
  totalCandidates = 0,
  nextRankNumber = 1,
  locked = false,
  onBack,
  onViewCandidates,
  onSaved,
  t,
  locale,
}) {
  const { activeColors } = useTenant();
  const brandColor = activeColors?.primaryColor || '#5b3df5';
  const isEdit = mode === 'edit' && Boolean(row);

  const initialState = useMemo(() => ({
    position_id: row?.position_id || positions[0]?.id || '',
    campaign_title: row?.campaign_title || '',
    introduction: row?.introduction || '',
    photograph_url: row?.photograph_url || '',
    points: (row?.manifestos || []).map((m) => m.promise_text),
  }), [row, positions]);

  const [values, setValues] = useState(initialState);
  const [search, setSearch] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picked, setPicked] = useState(() => (isEdit
    ? {
      id: row.student_id,
      full_name: row.full_name,
      admission_number: row.admission_number,
      class_name: row.class_name,
      photo_url: row.photograph_url,
    }
    : null));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const fileRef = useRef(null);
  const introRef = useRef(null);
  const pickerWrapRef = useRef(null);

  useEffect(() => {
    setValues(initialState);
    if (isEdit && row) {
      setPicked({
        id: row.student_id,
        full_name: row.full_name,
        admission_number: row.admission_number,
        class_name: row.class_name,
        photo_url: row.photograph_url,
      });
    } else {
      setPicked(null);
    }
  }, [initialState, isEdit, row]);

  useEffect(() => {
    const handleOutside = (event) => {
      if (pickerWrapRef.current && !pickerWrapRef.current.contains(event.target)) {
        setPickerOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const eligible = useApi(
    !isEdit && election?.id ? `/school/elections/${election.id}/eligible-candidates` : null,
    { search: search || undefined },
    !isEdit && Boolean(election?.id),
  );

  const setField = (key) => (e) => setValues((prev) => ({ ...prev, [key]: e.target.value }));

  const addPoint = () => setValues((prev) => ({ ...prev, points: [...prev.points, ''] }));
  const updatePoint = (index, nextVal) => setValues((prev) => ({
    ...prev,
    points: prev.points.map((p, i) => (i === index ? nextVal : p)),
  }));
  const removePoint = (index) => setValues((prev) => ({
    ...prev,
    points: prev.points.filter((_, i) => i !== index),
  }));

  const insertSnippet = (before, after = '') => {
    const el = introRef.current;
    const text = values.introduction || '';
    if (!el) {
      setValues((prev) => ({ ...prev, introduction: `${text}${before}${after}` }));
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const selected = text.slice(start, end);
    const next = `${text.slice(0, start)}${before}${selected}${after}${text.slice(end)}`;
    setValues((prev) => ({ ...prev, introduction: next }));
    requestAnimationFrame(() => {
      el.focus();
      const cursor = start + before.length + selected.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const uploadPhoto = async (file) => {
    if (!file || locked || !election?.id) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const { data } = await apiUpload(`/school/elections/${election.id}/candidates/photo`, formData);
      setValues((prev) => ({ ...prev, photograph_url: data.url }));
      toast.success(t('elections.photoUploaded', { defaultValue: 'Candidate photograph uploaded.' }));
    } catch (error) {
      toast.error(error.message || 'Upload failed');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleReset = () => {
    setValues(initialState);
    if (!isEdit) {
      setPicked(null);
      setSearch('');
    }
  };

  const handleSave = async () => {
    if (locked) {
      toast.error(t('elections.lockedNote', { defaultValue: 'Voting has begun, so candidate details are locked.' }));
      return;
    }
    if (!isEdit && !picked) {
      toast.error(t('elections.pickLearner', { defaultValue: 'Choose the eligible student who is standing.' }));
      return;
    }
    const positionObj = positions.find((p) => p.id === values.position_id) || positions[0];
    if (!positionObj) {
      toast.error(t('elections.pickPosition', { defaultValue: 'Choose a seat/position for this candidate.' }));
      return;
    }
    const points = values.points.map((p) => p.trim()).filter(Boolean);
    if (points.some((p) => p.length < 4)) {
      toast.error(t('elections.shortPromise', { defaultValue: 'Each manifesto promise needs at least a few words — or delete the empty line.' }));
      return;
    }

    setBusy(true);
    try {
      const payload = {
        campaign_title: values.campaign_title.trim() || null,
        introduction: values.introduction.trim() || null,
        photograph_url: values.photograph_url || null,
        position_key: positionObj.position_key,
      };
      if (isEdit) {
        await apiPatch(`/school/elections/candidates/${row.id}`, payload);
        await apiPut(`/school/elections/candidates/${row.id}/manifesto`, { points });
        toast.success(t('elections.candidateSaved', { defaultValue: 'Candidate profile updated.' }));
      } else {
        await apiPost(`/school/elections/${election.id}/candidates`, {
          ...payload,
          student_id: picked.id,
          manifestos: points,
        });
        toast.success(t('elections.candidateAdded', { defaultValue: 'Candidate registered.' }));
      }
      onSaved?.();
    } catch (error) {
      toast.error(error.message || 'Could not save candidate');
    } finally {
      setBusy(false);
    }
  };

  const activePosition = positions.find((p) => p.id === values.position_id) || positions[0];
  const previewName = picked?.full_name || t('elections.selectLearnerPreview', { defaultValue: 'Select a Student' });
  const previewPhoto = values.photograph_url || picked?.photo_url || null;
  const previewSlogan = values.campaign_title.trim() || t('elections.sloganPlaceholder', { defaultValue: 'Together for a Better School' });
  const charCount = (values.introduction || '').length;
  const previewVotes = isEdit && Number.isFinite(Number(row?.votes)) ? Number(row.votes) : 0;
  const previewShare = isEdit && Number.isFinite(Number(row?.percentage)) ? Number(row.percentage) : 0;

  return (
    <div className="d-grid gap-3">
      {/* Top Breadcrumb + Page Title Strip */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
        <div className="d-flex align-items-center gap-3 min-width-0">
          <div
            className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0 text-white shadow-sm"
            style={{
              width: 48,
              height: 48,
              background: `linear-gradient(135deg, ${brandColor}, ${hexToRgba(brandColor, 0.78)})`,
            }}
          >
            <Users size={22} />
          </div>
          <div className="min-width-0">
            <div className="small text-muted mb-1">
              {t('elections.title', { defaultValue: 'Student Council' })}
              {' > '}
              <span className="fw-medium">{t('elections.candidatesTab', { defaultValue: 'Candidates' })}</span>
              {' > '}
              <span style={{ color: brandColor }} className="fw-semibold">
                {isEdit ? t('elections.editCandidate', { defaultValue: 'Edit Candidate' }) : t('elections.addCandidate', { defaultValue: 'Candidate Registration' })}
              </span>
            </div>
            <h1 className="h4 fw-bold mb-0 text-dark">
              {isEdit
                ? t('elections.editCandidate', { defaultValue: 'Edit Candidate Profile' })
                : t('elections.registrationTitle', { defaultValue: 'Candidate Registration' })}
            </h1>
            <div className="small text-muted mt-1">
              {t('elections.registrationSub', { defaultValue: 'Register and manage student council candidates from verified school enrolments' })}
            </div>
          </div>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          <button
            type="button"
            className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2"
            onClick={onBack}
          >
            <ArrowLeft size={14} />
            <span>{t('elections.backToElections', { defaultValue: 'Back to Elections' })}</span>
          </button>
          <button
            type="button"
            className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2 shadow-xs"
            style={{ background: brandColor }}
            onClick={onViewCandidates}
          >
            <Eye size={14} />
            <span>{t('elections.viewCandidates', { defaultValue: 'View Candidates' })}</span>
          </button>
        </div>
      </div>

      {locked && (
        <div className="alert alert-warning rounded-4 small d-flex align-items-center gap-2 mb-0">
          <Lock size={15} className="flex-shrink-0" />
          <span>
            {t('elections.lockedNote', { defaultValue: 'Voting has begun, so candidate details and manifestos are locked. They cannot be changed until the election closes.' })}
          </span>
        </div>
      )}

      {/* Main 2-Column Workspace */}
      <div className="row g-3 g-lg-4 align-items-start">
        {/* Left: Candidate Information Form */}
        <div className="col-12 col-xl-8">
          <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
            <div className="d-flex align-items-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
              <div className="d-flex align-items-center gap-2">
                <PenSquare size={18} style={{ color: brandColor }} />
                <h2 className="h6 fw-bold mb-0 text-dark">
                  {t('elections.candidateInfo', { defaultValue: 'Candidate Information' })}
                </h2>
              </div>
              {!isEdit && (
                <span className="badge rounded-pill fw-medium" style={{ background: hexToRgba(brandColor, 0.1), color: brandColor }}>
                  {t('elections.enrolledOnlyBadge', { defaultValue: 'Enrolled Learners Only' })}
                </span>
              )}
            </div>

            {/* Searchable Enrolled Student Picker (Create Mode) */}
            {!isEdit && (
              <div className="mb-3 position-relative" ref={pickerWrapRef}>
                <label className="form-label small fw-semibold text-dark mb-1">
                  {t('elections.selectStudent', { defaultValue: 'Select Enrolled Student' })} <span className="text-danger">*</span>
                </label>
                <div className="input-group input-group-sm">
                  <span className="input-group-text bg-light border-end-0 text-muted">
                    <Search size={14} />
                  </span>
                  <input
                    type="text"
                    className="form-control border-start-0 py-2"
                    placeholder={picked
                      ? `${picked.full_name} (${picked.admission_number || '—'})`
                      : t('elections.searchLearner', { defaultValue: 'Search student by full name or admission number...' })}
                    value={search}
                    onFocus={() => setPickerOpen(true)}
                    onChange={(e) => { setSearch(e.target.value); setPickerOpen(true); }}
                    disabled={locked}
                  />
                  {picked && (
                    <button
                      type="button"
                      className="btn btn-outline-secondary d-inline-flex align-items-center"
                      onClick={() => { setPicked(null); setSearch(''); setPickerOpen(true); }}
                      title={t('common.clear', { defaultValue: 'Clear selected student' })}
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {pickerOpen && (
                  <div
                    className="position-absolute start-0 end-0 mt-1 bg-white border rounded-3 shadow-lg overflow-auto"
                    style={{ maxHeight: 240, zIndex: 30 }}
                  >
                    {eligible.loading && (
                      <div className="p-3 text-center"><Spinner /></div>
                    )}
                    {eligible.error && (
                      <div className="p-2 small text-danger">{eligible.error.message}</div>
                    )}
                    {!eligible.loading && (eligible.data || []).length === 0 && (
                      <div className="p-3 small text-muted">
                        {t('elections.noEligible', { defaultValue: 'No eligible active student matched — learners may already be standing or inactive.' })}
                      </div>
                    )}
                    {(eligible.data || []).map((learner) => {
                      const active = picked?.id === learner.id;
                      return (
                        <button
                          key={learner.id}
                          type="button"
                          onClick={() => {
                            setPicked(learner);
                            setSearch('');
                            setPickerOpen(false);
                          }}
                          className="w-100 text-start border-0 border-bottom px-3 py-2 d-flex align-items-center justify-content-between gap-2"
                          style={{ background: active ? hexToRgba(brandColor, 0.08) : '#ffffff' }}
                        >
                          <div className="d-flex align-items-center gap-2 min-width-0">
                            <span
                              className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0 overflow-hidden fw-bold small"
                              style={{ width: 32, height: 32, background: hexToRgba(brandColor, 0.12), color: brandColor }}
                            >
                              {learner.photo_url ? <img src={learner.photo_url} alt="" className="w-100 h-100 object-fit-cover" /> : initialsOf(learner.full_name)}
                            </span>
                            <div className="min-width-0">
                              <div className="small fw-semibold text-dark text-truncate">{learner.full_name}</div>
                              <div className="text-muted" style={{ fontSize: 11.5 }}>
                                {learner.admission_number || '—'} · {learner.class_name || t('elections.classNotSet', { defaultValue: 'No class assigned' })}
                              </div>
                            </div>
                          </div>
                          {active && <Check size={15} style={{ color: brandColor }} />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Verified Identity Row: Full Name + Student ID */}
            <div className="row g-3 mb-3">
              <div className="col-12 col-md-6">
                <label className="form-label small fw-semibold text-dark mb-1">
                  {t('elections.fullName', { defaultValue: 'Full Name' })} <span className="text-danger">*</span>
                </label>
                <input
                  type="text"
                  className="form-control bg-light-subtle"
                  value={picked?.full_name || ''}
                  placeholder={t('elections.autoFromStudent', { defaultValue: 'Filled automatically from student record' })}
                  readOnly
                />
              </div>
              <div className="col-12 col-md-6">
                <label className="form-label small fw-semibold text-dark mb-1">
                  {t('elections.studentId', { defaultValue: 'Student ID' })} <span className="text-danger">*</span>
                </label>
                <input
                  type="text"
                  className="form-control bg-light-subtle"
                  value={picked?.admission_number || ''}
                  placeholder="STU-2026-..."
                  readOnly
                />
              </div>

              {/* Row 2: Class + Position */}
              <div className="col-12 col-md-6">
                <label className="form-label small fw-semibold text-dark mb-1">
                  {t('elections.class', { defaultValue: 'Class' })} <span className="text-danger">*</span>
                </label>
                <div className="input-group">
                  <span className="input-group-text bg-light text-muted">
                    <GraduationCap size={15} />
                  </span>
                  <input
                    type="text"
                    className="form-control bg-light-subtle"
                    value={picked?.class_name || ''}
                    placeholder={t('elections.autoClass', { defaultValue: 'Assigned class from student profile' })}
                    readOnly
                  />
                </div>
              </div>
              <div className="col-12 col-md-6">
                <label className="form-label small fw-semibold text-dark mb-1">
                  {t('elections.position', { defaultValue: 'Position' })} <span className="text-danger">*</span>
                </label>
                <div className="input-group">
                  <span className="input-group-text bg-light" style={{ color: brandColor }}>
                    <Trophy size={15} />
                  </span>
                  <select
                    className="form-select"
                    value={values.position_id}
                    onChange={setField('position_id')}
                    disabled={locked}
                  >
                    {positions.map((pos) => (
                      <option key={pos.id} value={pos.id}>{pos.position_name}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Row 3: Campaign Slogan */}
              <div className="col-12">
                <label className="form-label small fw-semibold text-dark mb-1">
                  {t('elections.campaignSlogan', { defaultValue: 'Campaign Slogan' })} <span className="text-danger">*</span>
                </label>
                <input
                  type="text"
                  className="form-control"
                  maxLength={120}
                  value={values.campaign_title}
                  onChange={setField('campaign_title')}
                  placeholder={t('elections.sloganPlaceholder', { defaultValue: 'Together for a Better School' })}
                  disabled={locked}
                />
              </div>

              {/* Row 4: Profile Photo + About Me / Manifesto */}
              <div className="col-12 col-lg-5">
                <label className="form-label small fw-semibold text-dark mb-1">
                  {t('elections.profilePhoto', { defaultValue: 'Profile Photo' })} <span className="text-danger">*</span>
                </label>
                <div className="border rounded-3 p-2 bg-light-subtle d-flex align-items-stretch gap-2" style={{ minHeight: 170 }}>
                  <div
                    className="rounded-3 overflow-hidden d-flex align-items-center justify-content-center flex-shrink-0 border bg-white"
                    style={{ width: 112, minHeight: 152 }}
                  >
                    {previewPhoto ? (
                      <img src={previewPhoto} alt="" className="w-100 h-100 object-fit-cover" />
                    ) : (
                      <div className="text-center text-muted small px-2">
                        <Users size={24} className="mb-1 opacity-50" />
                        <div style={{ fontSize: 11 }}>{t('elections.noPhoto', { defaultValue: 'No photo' })}</div>
                      </div>
                    )}
                  </div>

                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => !locked && !uploading && fileRef.current?.click()}
                    onKeyDown={(e) => {
                      if ((e.key === 'Enter' || e.key === ' ') && !locked && !uploading) {
                        e.preventDefault();
                        fileRef.current?.click();
                      }
                    }}
                    onDragOver={(e) => { e.preventDefault(); if (!locked) setDragActive(true); }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      const file = e.dataTransfer.files?.[0];
                      if (file) uploadPhoto(file);
                    }}
                    className="flex-grow-1 rounded-3 d-flex flex-column align-items-center justify-content-center text-center p-2"
                    style={{
                      border: `1.5px dashed ${dragActive ? brandColor : '#cbd5e1'}`,
                      background: dragActive ? hexToRgba(brandColor, 0.06) : '#ffffff',
                      cursor: locked || uploading ? 'not-allowed' : 'pointer',
                    }}
                  >
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="d-none"
                      disabled={locked || uploading}
                      onChange={(e) => uploadPhoto(e.target.files?.[0])}
                    />
                    <span
                      className="rounded-circle d-inline-flex align-items-center justify-content-center mb-2"
                      style={{ width: 34, height: 34, background: hexToRgba(brandColor, 0.12), color: brandColor }}
                    >
                      {uploading ? <Loader2 size={16} className="animate-spin" /> : <CloudUpload size={17} />}
                    </span>
                    <div className="fw-semibold" style={{ fontSize: 12, color: brandColor }}>
                      {t('elections.clickToUpload', { defaultValue: 'Click to upload' })}
                    </div>
                    <div className="text-muted" style={{ fontSize: 11 }}>
                      {t('elections.orDragDrop', { defaultValue: 'or drag and drop' })}
                    </div>
                    <div className="text-muted mt-1" style={{ fontSize: 10 }}>
                      JPG, PNG, WebP (Max 3MB)
                    </div>
                  </div>
                </div>
              </div>

              <div className="col-12 col-lg-7">
                <label className="form-label small fw-semibold text-dark mb-1">
                  {t('elections.aboutManifesto', { defaultValue: 'About Me / Manifesto' })} <span className="text-danger">*</span>
                </label>
                <div className="border rounded-3 overflow-hidden bg-white d-flex flex-column" style={{ minHeight: 170 }}>
                  <div className="px-2 py-1 border-bottom bg-light-subtle d-flex align-items-center justify-content-between gap-1">
                    <div className="d-flex align-items-center gap-1">
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-dark px-2 py-1 text-decoration-none"
                        disabled={locked}
                        onClick={() => insertSnippet('**', '**')}
                        title="Bold emphasis"
                      >
                        <Bold size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-dark px-2 py-1 text-decoration-none"
                        disabled={locked}
                        onClick={() => insertSnippet('_', '_')}
                        title="Italic"
                      >
                        <Italic size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-dark px-2 py-1 text-decoration-none"
                        disabled={locked}
                        onClick={() => insertSnippet('\n• ')}
                        title="Add bullet point"
                      >
                        <List size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-link text-dark px-2 py-1 text-decoration-none"
                        disabled={locked}
                        onClick={() => insertSnippet('\n1. ')}
                        title="Add numbered point"
                      >
                        <ListOrdered size={13} />
                      </button>
                    </div>
                    <span className="small text-muted pe-1" style={{ fontSize: 11 }}>
                      {charCount} {t('elections.characters', { defaultValue: 'characters' })}
                    </span>
                  </div>
                  <textarea
                    ref={introRef}
                    rows={5}
                    maxLength={4000}
                    disabled={locked}
                    value={values.introduction}
                    onChange={setField('introduction')}
                    placeholder={t('elections.aboutPlaceholder', { defaultValue: 'I am committed to representing all students, promoting academic excellence, and supporting innovative ideas for a better school community.' })}
                    className="form-control border-0 shadow-none flex-grow-1"
                    style={{ resize: 'vertical', fontSize: 13.5 }}
                  />
                </div>
              </div>
            </div>

            {/* Structured Campaign Promises (Manifesto Points for Ballot Cards & Reports) */}
            <div className="border rounded-3 p-3 bg-light-subtle mb-3">
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
                <div>
                  <div className="small fw-semibold text-dark d-flex align-items-center gap-1">
                    <Sparkles size={14} style={{ color: brandColor }} />
                    <span>{t('elections.manifestoPointsTitle', { defaultValue: 'Key Campaign Promises (Manifesto Pledges)' })}</span>
                  </div>
                  <div className="text-muted" style={{ fontSize: 11.5 }}>
                    {t('elections.manifestoPointsHint', { defaultValue: 'Shown on student ballot cards and printable reports' })}
                  </div>
                </div>
                {!locked && (
                  <button
                    type="button"
                    className="btn btn-sm rounded-3 px-2 py-1 fw-semibold d-inline-flex align-items-center gap-1 bg-white border"
                    style={{ color: brandColor }}
                    onClick={addPoint}
                  >
                    <Plus size={13} /> {t('elections.addPromise', { defaultValue: 'Add promise' })}
                  </button>
                )}
              </div>
              {values.points.length === 0 ? (
                <div className="small text-muted">
                  {t('elections.noPromises', { defaultValue: 'No separate campaign pledges added yet — click Add promise to list specific pledges.' })}
                </div>
              ) : (
                <div className="d-flex flex-column gap-2">
                  {values.points.map((point, idx) => (
                    <div className="input-group input-group-sm" key={idx}>
                      <span className="input-group-text bg-white fw-semibold" style={{ color: brandColor }}>{idx + 1}</span>
                      <input
                        type="text"
                        className="form-control bg-white"
                        maxLength={600}
                        disabled={locked}
                        value={point}
                        placeholder={t('elections.promisePlaceholder', { defaultValue: 'e.g., Expand library study hours and weekend tutoring' })}
                        onChange={(e) => updatePoint(idx, e.target.value)}
                      />
                      {!locked && (
                        <button type="button" className="btn btn-outline-danger bg-white" onClick={() => removePoint(idx)}>
                          <X size={13} />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Eligibility Checklist Box + Action Buttons */}
            <div className="row g-3 align-items-center">
              <div className="col-12 col-lg-7">
                <div
                  className="rounded-3 p-3 small"
                  style={{ background: hexToRgba(brandColor, 0.06), border: `1px solid ${hexToRgba(brandColor, 0.16)}` }}
                >
                  <div className="d-flex align-items-start gap-2 mb-1">
                    <Check size={14} className="text-primary mt-1 flex-shrink-0" />
                    <span className="text-dark">{t('elections.ruleRegistered', { defaultValue: 'Ensure the candidate is a registered active student.' })}</span>
                  </div>
                  <div className="d-flex align-items-start gap-2 mb-1">
                    <CheckCircle2 size={14} className="text-success mt-1 flex-shrink-0" />
                    <span className="text-dark">{t('elections.ruleEligible', { defaultValue: 'Only eligible students standing once per election can register.' })}</span>
                  </div>
                  <div className="d-flex align-items-start gap-2">
                    {locked ? <Lock size={14} className="text-warning mt-1 flex-shrink-0" /> : <CheckCircle2 size={14} className="text-success mt-1 flex-shrink-0" />}
                    <span className="text-dark">
                      {locked
                        ? t('elections.ruleLocked', { defaultValue: 'Voting has begun — registrations are locked.' })
                        : t('elections.ruleEditable', { defaultValue: 'Candidate applications can be reviewed and approved before voting opens.' })}
                    </span>
                  </div>
                </div>
              </div>

              <div className="col-12 col-lg-5 d-flex justify-content-lg-end gap-2">
                <button
                  type="button"
                  className="btn btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2"
                  disabled={busy}
                  onClick={handleReset}
                >
                  <RotateCcw size={14} />
                  <span>{t('common.reset', { defaultValue: 'Reset' })}</span>
                </button>
                <button
                  type="button"
                  className="btn text-white rounded-3 px-4 py-2 fw-semibold d-inline-flex align-items-center gap-2 shadow-xs"
                  style={{ background: brandColor }}
                  disabled={busy || locked}
                  onClick={handleSave}
                >
                  {busy ? <Loader2 size={15} className="animate-spin" /> : <UserPlus size={15} />}
                  <span>
                    {isEdit
                      ? t('elections.saveCandidateBtn', { defaultValue: 'Save Changes' })
                      : t('elections.registerCandidateBtn', { defaultValue: 'Register Candidate' })}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right: Live Candidate Preview + Election Info */}
        <div className="col-12 col-xl-4 d-grid gap-3">
          {/* Candidate Preview Card */}
          <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs overflow-hidden position-relative">
            <div className="d-flex align-items-center gap-2 mb-3">
              <Star size={17} style={{ color: brandColor, fill: hexToRgba(brandColor, 0.25) }} />
              <h3 className="h6 fw-bold mb-0 text-dark">
                {t('elections.candidatePreview', { defaultValue: 'Candidate Preview' })}
              </h3>
            </div>

            <div
              className="rounded-4 p-4 text-center position-relative overflow-hidden mb-3"
              style={{
                background: `radial-gradient(circle at 50% 35%, ${hexToRgba(brandColor, 0.18)}, ${hexToRgba(brandColor, 0.04)} 70%, #ffffff 100%)`,
                border: `1px solid ${hexToRgba(brandColor, 0.14)}`,
              }}
            >
              <div className="position-relative d-inline-block mb-3">
                <div
                  className="rounded-circle overflow-hidden d-flex align-items-center justify-content-center bg-white shadow-sm"
                  style={{
                    width: 118,
                    height: 118,
                    border: `4px solid ${hexToRgba(brandColor, 0.22)}`,
                  }}
                >
                  {previewPhoto ? (
                    <img src={previewPhoto} alt={previewName} className="w-100 h-100 object-fit-cover" />
                  ) : (
                    <span className="fs-2 fw-bold" style={{ color: brandColor }}>
                      {initialsOf(previewName)}
                    </span>
                  )}
                </div>
                <span
                  className="position-absolute top-0 end-0 badge rounded-pill text-white fw-bold px-2 py-1 shadow-sm"
                  style={{ background: brandColor, fontSize: 11.5 }}
                >
                  #{nextRankNumber}
                </span>
              </div>

              <div className="h5 fw-bold text-dark mb-1 text-truncate">{previewName}</div>
              <div className="mb-2">
                <span
                  className="badge rounded-pill px-3 py-1 fw-semibold"
                  style={{ background: hexToRgba(brandColor, 0.14), color: brandColor }}
                >
                  {activePosition?.position_name || 'President'}
                </span>
              </div>
              <div className="small fst-italic text-muted text-truncate">
                “{previewSlogan}”
              </div>
            </div>

            <div className="row g-2 text-center">
              <div className="col-6">
                <div className="rounded-3 border bg-light-subtle p-2 d-flex align-items-center justify-content-center gap-2">
                  <Vote size={16} style={{ color: brandColor }} />
                  <div className="text-start">
                    <div className="fw-bold lh-1 text-dark tabular-nums">{previewVotes}</div>
                    <div className="text-muted" style={{ fontSize: 11 }}>{t('elections.votes', { defaultValue: 'Votes' })}</div>
                  </div>
                </div>
              </div>
              <div className="col-6">
                <div className="rounded-3 border bg-light-subtle p-2 d-flex align-items-center justify-content-center gap-2">
                  <Sparkles size={16} style={{ color: brandColor }} />
                  <div className="text-start">
                    <div className="fw-bold lh-1 text-dark tabular-nums">{previewShare}%</div>
                    <div className="text-muted" style={{ fontSize: 11 }}>{t('elections.share', { defaultValue: 'Share' })}</div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Election Information Summary Card */}
          <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
            <div className="d-flex align-items-center justify-content-between gap-2 pb-2 mb-3 border-bottom">
              <div className="d-flex align-items-center gap-2">
                <Calendar size={16} style={{ color: brandColor }} />
                <h3 className="h6 fw-bold mb-0 text-dark">
                  {t('elections.electionInfo', { defaultValue: 'Election Information' })}
                </h3>
              </div>
              {election?.status && <StatusBadge value={election.status} />}
            </div>

            <div className="d-grid gap-2 small">
              <div className="d-flex justify-content-between align-items-start gap-2">
                <span className="text-muted">{t('elections.electionPeriod', { defaultValue: 'Election Period:' })}</span>
                <span className="fw-semibold text-dark text-end">
                  {formatPeriodShort(election?.start_at, election?.end_at, locale)}
                </span>
              </div>
              <div className="d-flex justify-content-between align-items-start gap-2">
                <span className="text-muted">{t('elections.positionsLabel', { defaultValue: 'Positions:' })}</span>
                <span className="fw-semibold text-dark text-end">
                  {positions.length ? positions.map((p) => p.position_name).join(', ') : '—'}
                </span>
              </div>
              <div className="d-flex justify-content-between align-items-center gap-2">
                <span className="text-muted">{t('elections.totalCandidates', { defaultValue: 'Total Candidates:' })}</span>
                <span className="fw-bold text-dark tabular-nums">{totalCandidates}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
