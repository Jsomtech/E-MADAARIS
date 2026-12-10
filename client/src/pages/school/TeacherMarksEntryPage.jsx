// Teacher Marks Entry Dashboard matching E-MADAARIS design system.
// - Teachers can ONLY select classes & subjects they teach in that class.
// - Teachers save drafts ("Save All Marks") and submit to the Exam Officer ("Submit to Exam Officer").
// - Approval & final publication decisions belong strictly to the Exam Officer.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle, ArrowRight, BarChart3, BookOpen, Calendar, CheckCircle2,
  ChevronLeft, ChevronRight, ClipboardCheck, Download, Eye, Filter,
  Hourglass, Info, Lock, PenSquare, Printer, Save, Send, Zap,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { EmptyState, ErrorState, Spinner } from '../../components/ui/Basics.jsx';
import { Modal } from '../../components/ui/Modal.jsx';

const PAGE_SIZE = 8;

function initialsOf(name) {
  return String(name || 'S').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || 'S';
}

function gradeFor(ranges, percent) {
  return (ranges || []).find((r) => percent >= Number(r.min_percent) && percent <= Number(r.max_percent)) || null;
}

function componentKey(c) {
  return c?.id || 'total';
}

function statusPillInfo(status) {
  if (status === 'published') return { label: 'Published by Exam Officer', tone: 'ok' };
  if (status === 'approved') return { label: 'Approved by Exam Officer', tone: 'ok' };
  if (['submitted', 'under_review', 'resubmitted'].includes(status)) {
    return { label: 'Submitted to Exam Officer', tone: 'info' };
  }
  if (status === 'correction_requested' || status === 'reopened') {
    return { label: 'Correction Requested by Exam Officer', tone: 'warn' };
  }
  return { label: 'Ready to Enter Marks', tone: 'ok' };
}

export default function TeacherMarksEntryPage({ query = {} }) {
  const { profile } = useAuth();
  const teacherName = profile?.fullName || profile?.full_name || 'Teacher';

  const overviewReq = useApi('/examinations/workflow/teacher/overview', undefined, true);
  const allSheets = useMemo(() => overviewReq.data?.sheets || [], [overviewReq.data?.sheets]);

  const [yearId, setYearId] = useState('');
  const [examId, setExamId] = useState(query.examination_id || '');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [activeSheetId, setActiveSheetId] = useState(query.sheet || '');

  const [page, setPage] = useState(1);
  const [values, setValues] = useState({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [focusStudentId, setFocusStudentId] = useState('');

  // Derive Cascading Criteria Options strictly from the teacher's authorized sheets
  const years = useMemo(() => {
    const map = new Map();
    for (const s of allSheets) {
      if (s.academic_year_id && !map.has(s.academic_year_id)) {
        map.set(s.academic_year_id, { id: s.academic_year_id, name: s.academic_year_name || 'Current Year' });
      }
    }
    return [...map.values()];
  }, [allSheets]);

  const exams = useMemo(() => {
    const map = new Map();
    for (const s of allSheets) {
      if (yearId && s.academic_year_id !== yearId) continue;
      if (s.examination_id && !map.has(s.examination_id)) {
        map.set(s.examination_id, { id: s.examination_id, name: s.examination_name || 'Examination' });
      }
    }
    return [...map.values()];
  }, [allSheets, yearId]);

  const classes = useMemo(() => {
    const map = new Map();
    for (const s of allSheets) {
      if (yearId && s.academic_year_id !== yearId) continue;
      if (examId && s.examination_id !== examId) continue;
      if (s.class_id && !map.has(s.class_id)) {
        map.set(s.class_id, { id: s.class_id, name: s.class_name || 'Class' });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [allSheets, yearId, examId]);

  const sections = useMemo(() => {
    const map = new Map();
    for (const s of allSheets) {
      if (yearId && s.academic_year_id !== yearId) continue;
      if (examId && s.examination_id !== examId) continue;
      if (classId && s.class_id !== classId) continue;
      if (s.section_id && !map.has(s.section_id)) {
        map.set(s.section_id, { id: s.section_id, name: s.section_name || 'Section' });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [allSheets, yearId, examId, classId]);

  // Subjects are strictly scoped to what THIS teacher teaches in the selected class!
  const subjects = useMemo(() => {
    const map = new Map();
    for (const s of allSheets) {
      if (yearId && s.academic_year_id !== yearId) continue;
      if (examId && s.examination_id !== examId) continue;
      if (classId && s.class_id !== classId) continue;
      if (sectionId && s.section_id !== sectionId) continue;
      if (s.subject_id && !map.has(s.subject_id)) {
        map.set(s.subject_id, { id: s.subject_id, name: s.subject_name || 'Subject' });
      }
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [allSheets, yearId, examId, classId, sectionId]);

  // Initialize default selection cleanly once sheets arrive
  useEffect(() => {
    if (!allSheets.length) return;
    const first = allSheets.find((s) => s.id === activeSheetId) || allSheets[0];
    if (!yearId && first.academic_year_id) setYearId(first.academic_year_id);
    if (!examId && first.examination_id) setExamId(first.examination_id);
    if (!classId && first.class_id) setClassId(first.class_id);
    if (!sectionId && first.section_id) setSectionId(first.section_id);
    if (!subjectId && first.subject_id) setSubjectId(first.subject_id);
    if (!activeSheetId && first.id) setActiveSheetId(first.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allSheets]);

  const matchingSheet = useMemo(() => allSheets.find((s) => (
    (!yearId || s.academic_year_id === yearId)
    && (!examId || s.examination_id === examId)
    && (!classId || s.class_id === classId)
    && (!sectionId || s.section_id === sectionId)
    && (!subjectId || s.subject_id === subjectId)
  )) || null, [allSheets, yearId, examId, classId, sectionId, subjectId]);

  const handleLoadStudents = () => {
    if (!matchingSheet) {
      toast.info('No examination sheet matches the selected class and subject.');
      return;
    }
    setActiveSheetId(matchingSheet.id);
    setPage(1);
  };

  const detailReq = useApi(
    activeSheetId ? `/examinations/workflow/sheets/${activeSheetId}` : null,
    undefined,
    Boolean(activeSheetId),
  );
  const detailData = detailReq.data?.sheet?.id === activeSheetId ? detailReq.data : null;
  const sheet = detailData?.sheet || allSheets.find((s) => s.id === activeSheetId) || null;
  const components = useMemo(() => detailData?.components || [], [detailData?.components]);
  const students = useMemo(() => detailData?.students || [], [detailData?.students]);
  const ranges = useMemo(() => detailData?.grade_ranges || [], [detailData?.grade_ranges]);
  const permissions = detailData?.permissions || {};

  useEffect(() => {
    if (!detailData) return;
    const next = {};
    for (const st of detailData.students || []) {
      for (const m of st.marks || []) {
        next[`${st.id}:${m.component_id || 'total'}`] = m.marks_obtained ?? '';
      }
    }
    setValues(next);
    setDirty(false);
    setPage(1);
  }, [detailData]);

  const totalMaximum = useMemo(
    () => components.reduce((s, c) => s + Number(c.maximum_marks || 0), 0) || Number(sheet?.total_marks || 100),
    [components, sheet?.total_marks],
  );

  const computedRows = useMemo(() => students.map((st) => {
    const parts = components.map((comp) => {
      const key = `${st.id}:${componentKey(comp)}`;
      const raw = values[key] ?? '';
      const num = raw === '' || raw === null || raw === undefined ? null : Number(raw);
      const invalid = raw !== '' && (!Number.isFinite(num) || num < 0 || num > Number(comp.maximum_marks));
      return { comp, key, raw, num: invalid ? null : num, invalid, missing: raw === '' || raw === null || raw === undefined };
    });
    const entered = parts.filter((p) => p.num !== null);
    const total = Math.round(entered.reduce((s, p) => s + Number(p.num || 0), 0) * 100) / 100;
    const percent = totalMaximum ? (total / totalMaximum) * 100 : 0;
    const missingReq = parts.filter((p) => p.comp.is_required !== false && p.missing).length;
    const invalid = parts.some((p) => p.invalid);
    const complete = !invalid && missingReq === 0 && entered.length > 0;
    const grade = entered.length ? gradeFor(ranges, percent) : null;
    return {
      ...st,
      parts,
      total,
      percent: Math.round(percent * 10) / 10,
      grade,
      complete,
      invalid,
      enteredCount: entered.length,
    };
  }), [students, components, values, totalMaximum, ranges]);

  // KPI metrics
  const totalStudentsCount = computedRows.length;
  const enteredStudentsCount = computedRows.filter((r) => r.complete).length;
  const pendingStudentsCount = Math.max(0, totalStudentsCount - enteredStudentsCount);
  const enteredPct = totalStudentsCount ? Math.round((enteredStudentsCount / totalStudentsCount) * 100) : 0;
  const pendingPct = totalStudentsCount ? Math.max(0, 100 - enteredPct) : 0;
  const uniqueSubjectsCount = useMemo(() => new Set(allSheets.map((s) => s.subject_id).filter(Boolean)).size, [allSheets]);

  // Grade Distribution buckets for SVG donut
  const distribution = useMemo(() => {
    const scored = computedRows.filter((r) => r.enteredCount > 0);
    if (!scored.length) return { total: 0, high: 0, mid: 0, low: 0 };
    const high = scored.filter((r) => r.percent >= 80).length;
    const mid = scored.filter((r) => r.percent >= 65 && r.percent < 80).length;
    const low = scored.length - high - mid;
    return {
      total: scored.length,
      high: Math.round((high / scored.length) * 100),
      mid: Math.round((mid / scored.length) * 100),
      low: Math.max(0, 100 - Math.round((high / scored.length) * 100) - Math.round((mid / scored.length) * 100)),
    };
  }, [computedRows]);

  const invalidCount = computedRows.reduce((s, r) => s + r.parts.filter((p) => p.invalid).length, 0);
  const editable = Boolean(permissions.can_save_draft);
  const canSave = editable && !invalidCount && !saving && Boolean(activeSheetId);
  const canSubmitToOfficer = Boolean(permissions.can_submit && !invalidCount && pendingStudentsCount === 0 && totalStudentsCount > 0 && !dirty);

  const handleMarkChange = (key, raw) => {
    if (!editable) return;
    setValues((prev) => ({ ...prev, [key]: raw }));
    setDirty(true);
  };

  const saveAllMarks = async () => {
    if (!activeSheetId || invalidCount) {
      if (invalidCount) toast.error('Fix invalid marks before saving.');
      return;
    }
    setSaving(true);
    try {
      const entries = [];
      for (const st of students) {
        for (const comp of components) {
          const raw = values[`${st.id}:${componentKey(comp)}`];
          entries.push({
            student_id: st.id,
            component_id: comp.id || null,
            marks_obtained: raw === '' || raw === undefined ? null : Number(raw),
          });
        }
      }
      await apiPost(`/examinations/workflow/sheets/${activeSheetId}/draft`, { entries });
      toast.success('All marks saved.');
      setDirty(false);
      detailReq.reload();
      overviewReq.reload();
    } catch (err) {
      toast.error(err.message || 'Failed to save marks.');
    } finally {
      setSaving(false);
    }
  };

  const submitToExamOfficer = async () => {
    if (!activeSheetId || !confirmSubmit) return;
    setSubmitting(true);
    try {
      await apiPost(`/examinations/workflow/sheets/${activeSheetId}/submit`, { confirm: true });
      toast.success('Marks submitted to the Exam Officer for review and decision.');
      setSubmitModalOpen(false);
      setConfirmSubmit(false);
      detailReq.reload();
      overviewReq.reload();
    } catch (err) {
      toast.error(err.message || 'Submission failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const exportCsv = () => {
    if (!computedRows.length) {
      toast.info('Load a class sheet first.');
      return;
    }
    const headers = ['#', 'Student Name', 'Roll No', ...components.map((c) => `${c.name} (${c.maximum_marks})`), `Total (${totalMaximum})`, 'Grade', 'Status'];
    const rows = computedRows.map((r, i) => [
      i + 1,
      r.full_name,
      r.admission_number || '',
      ...r.parts.map((p) => (p.raw === '' ? '' : p.raw)),
      r.total,
      r.grade?.grade_label || '—',
      r.complete ? 'Saved' : 'Pending',
    ]);
    const csv = [headers, ...rows].map((row) => row.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marks-${sheet?.class_name || 'class'}-${sheet?.subject_name || 'subject'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Pagination
  const totalPages = Math.max(1, Math.ceil(computedRows.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageRows = computedRows.slice(pageStart, pageStart + PAGE_SIZE);

  if (overviewReq.loading && !overviewReq.data) return <Spinner label="Loading marks workspace…" />;
  if (overviewReq.error && !overviewReq.data) return <ErrorState error={overviewReq.error} onRetry={overviewReq.reload} />;

  const statusInfo = statusPillInfo(sheet?.status);
  const radius = 48;
  const circ = 2 * Math.PI * radius;
  const segHigh = (distribution.high / 100) * circ;
  const segMid = (distribution.mid / 100) * circ;
  const segLow = (distribution.low / 100) * circ;

  return (
    <div className="teacher-dashboard">
      {/* ============ 1. Breadcrumb & Title Header ============ */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
        <div>
          <div className="ttm-breadcrumb small text-muted mb-1 no-print">
            <Link to="/teacher" className="text-decoration-none text-muted">Dashboard</Link>
            <span>›</span>
            <strong>Marks Entry</strong>
          </div>
          <div className="d-flex align-items-center gap-2">
            <span className="tm-title-ico"><ClipboardCheck size={22} /></span>
            <div>
              <h1 className="h4 fw-bold mb-0" style={{ color: '#0b2554' }}>Marks Entry</h1>
              <div className="small text-muted">Enter and manage students&apos; marks</div>
            </div>
          </div>
        </div>

        <div className="d-flex align-items-center gap-2 no-print">
          <div className="tm-year-pill">
            <Calendar size={14} className="text-primary" />
            <span className="small text-muted">Academic Year:</span>
            <select
              className="form-select form-select-sm border-0 bg-transparent fw-semibold p-0 pe-4"
              value={yearId}
              onChange={(e) => { setYearId(e.target.value); setExamId(''); setClassId(''); setSectionId(''); setSubjectId(''); }}
              aria-label="Academic year"
            >
              {years.length === 0 && <option value="">Current Year</option>}
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* ============ 2. 4 KPI Summary Cards ============ */}
      <div className="ts-kpi-grid">
        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #eef5ff, #e4efff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(37, 99, 235, 0.14)', color: '#1d4ed8' }}>
            <Filter size={20} />
          </div>
          <div>
            <div className="td-kpi-lbl">Total Students</div>
            <div className="td-kpi-val">{totalStudentsCount}</div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #ecfdf5, #dff9ec)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(22, 163, 74, 0.14)', color: '#15803d' }}>
            <CheckCircle2 size={20} />
          </div>
          <div>
            <div className="td-kpi-lbl">Marks Entered</div>
            <div className="td-kpi-val">
              {enteredStudentsCount} <span className="small fw-semibold text-success">({enteredPct}%)</span>
            </div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #fff7ed, #ffedd5)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(217, 119, 6, 0.14)', color: '#d97706' }}>
            <Hourglass size={20} />
          </div>
          <div>
            <div className="td-kpi-lbl">Pending Marks</div>
            <div className="td-kpi-val">
              {pendingStudentsCount} <span className="small fw-semibold" style={{ color: '#d97706' }}>({pendingPct}%)</span>
            </div>
          </div>
        </div>

        <div className="td-kpi-card" style={{ background: 'linear-gradient(135deg, #f5efff, #ece4ff)' }}>
          <div className="td-kpi-ico" style={{ background: 'rgba(109, 40, 217, 0.13)', color: '#6d28d9' }}>
            <BarChart3 size={20} />
          </div>
          <div>
            <div className="td-kpi-lbl">Total Subjects</div>
            <div className="td-kpi-val">{uniqueSubjectsCount}</div>
          </div>
        </div>
      </div>

      {allSheets.length === 0 ? (
        <div className="card-soft p-4">
          <EmptyState
            title="No exam marks sheets assigned to you yet"
            hint="Only subjects you teach in an active examination appear here. Once the Exam Officer schedules your class subjects, you can enter marks."
            icon={ClipboardCheck}
          />
        </div>
      ) : (
        <>
          {/* ============ 3. Select Criteria (Left) + Marks Entry Table (Right) ============ */}
          <div className="tm-main-grid">
            {/* Left Sidebar */}
            <div className="d-flex flex-column gap-3">
              <div className="tm-card p-3">
                <div className="fw-bold d-flex align-items-center gap-2 mb-3" style={{ color: '#0b2554' }}>
                  <Filter size={16} className="text-primary" /> Select Criteria
                </div>

                <div className="d-flex flex-column gap-2">
                  <div>
                    <label className="form-label small fw-semibold mb-1">Academic Year</label>
                    <select className="form-select form-select-sm" value={yearId}
                      onChange={(e) => { setYearId(e.target.value); setExamId(''); setClassId(''); setSectionId(''); setSubjectId(''); }}>
                      {years.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                    </select>
                  </div>

                  {exams.length > 0 && (
                    <div>
                      <label className="form-label small fw-semibold mb-1">Examination</label>
                      <select className="form-select form-select-sm" value={examId}
                        onChange={(e) => { setExamId(e.target.value); setClassId(''); setSectionId(''); setSubjectId(''); }}>
                        {exams.map((ex) => <option key={ex.id} value={ex.id}>{ex.name}</option>)}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="form-label small fw-semibold mb-1">Class</label>
                    <select className="form-select form-select-sm" value={classId}
                      onChange={(e) => { setClassId(e.target.value); setSectionId(''); setSubjectId(''); }}>
                      <option value="">Select Class…</option>
                      {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>

                  {sections.length > 0 && (
                    <div>
                      <label className="form-label small fw-semibold mb-1">Section</label>
                      <select className="form-select form-select-sm" value={sectionId}
                        onChange={(e) => { setSectionId(e.target.value); setSubjectId(''); }}>
                        <option value="">All Sections</option>
                        {sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="form-label small fw-semibold mb-1">Subject (Your Taught Subjects)</label>
                    <select className="form-select form-select-sm" value={subjectId}
                      onChange={(e) => setSubjectId(e.target.value)}>
                      <option value="">Select Subject…</option>
                      {subjects.map((sub) => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                    </select>
                  </div>

                  <button
                    type="button"
                    className="btn btn-primary btn-sm w-100 mt-2 d-flex align-items-center justify-content-center gap-1"
                    style={{ background: '#4f46e5', borderColor: '#4f46e5' }}
                    onClick={handleLoadStudents}
                  >
                    Load Students
                  </button>
                </div>
              </div>

              {/* Quick Info Card */}
              <div className="tm-card p-3">
                <div className="fw-bold d-flex align-items-center gap-2 mb-2" style={{ color: '#0b2554' }}>
                  <Info size={16} className="text-primary" /> Quick Info
                </div>
                <div className="d-flex flex-column gap-1 small mb-3">
                  <div className="d-flex justify-content-between"><span className="text-muted">Class:</span><strong>{sheet?.class_name || '—'}{sheet?.section_name ? ` ${sheet.section_name}` : ''}</strong></div>
                  <div className="d-flex justify-content-between"><span className="text-muted">Subject:</span><strong>{sheet?.subject_name || '—'}</strong></div>
                  <div className="d-flex justify-content-between"><span className="text-muted">Exam:</span><strong className="text-truncate ms-2">{sheet?.examination_name || '—'}</strong></div>
                  <div className="d-flex justify-content-between"><span className="text-muted">Teacher:</span><strong>{teacherName}</strong></div>
                </div>
                <div
                  className="text-center rounded-3 py-2 px-2 small fw-semibold"
                  style={{
                    background: statusInfo.tone === 'ok' ? '#dcfce7' : statusInfo.tone === 'warn' ? '#fef3c7' : '#e0f2fe',
                    color: statusInfo.tone === 'ok' ? '#15803d' : statusInfo.tone === 'warn' ? '#92400e' : '#0369a1',
                  }}
                >
                  {statusInfo.label}
                </div>
              </div>
            </div>

            {/* Right Main Marks Entry Table */}
            <div className="tm-card p-3 d-flex flex-column">
              <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                <div className="fw-bold d-flex align-items-center gap-2" style={{ color: '#0b2554', fontSize: '1.02rem' }}>
                  <BookOpen size={18} className="text-primary" />
                  Marks Entry{sheet?.subject_name ? ` - ${sheet.subject_name}` : ''}
                </div>
                <div className="d-flex align-items-center gap-2 flex-wrap">
                  <span className="badge rounded-pill bg-primary-subtle text-primary px-3 py-2">
                    <Info size={13} className="me-1" /> Enter marks out of {totalMaximum} for each student
                  </span>
                </div>
              </div>

              {!editable && sheet && (
                <div className="alert alert-info py-2 px-3 small d-flex align-items-center gap-2 mb-3">
                  <Lock size={15} className="flex-shrink-0" />
                  <span>
                    This sheet is <strong>{sheet.status?.replace(/_/g, ' ')}</strong>. Final exam approval &amp; result publishing are decided by the <strong>Exam Officer</strong>.
                  </span>
                </div>
              )}

              {detailReq.loading && !detailData ? (
                <Spinner label="Loading students…" />
              ) : computedRows.length === 0 ? (
                <EmptyState title="No students in this sheet" hint="Select a class and subject then click Load Students." icon={BookOpen} />
              ) : (
                <>
                  <div className="table-responsive flex-grow-1">
                    <table className="table table-sm align-middle mb-0 tm-table">
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Student Name</th>
                          <th>Roll No</th>
                          {components.map((c) => (
                            <th key={c.id || c.name} className="text-center">
                              <div>{c.name}</div>
                              <div className="text-muted fw-normal" style={{ fontSize: '.7rem' }}>({c.maximum_marks})</div>
                            </th>
                          ))}
                          <th className="text-center">
                            <div>Total</div>
                            <div className="text-muted fw-normal" style={{ fontSize: '.7rem' }}>({totalMaximum})</div>
                          </th>
                          <th className="text-center">Grade</th>
                          <th className="text-center">Status</th>
                          <th className="text-end no-print">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageRows.map((row, idx) => (
                          <tr key={row.id} className={focusStudentId === row.id ? 'ts-row-active' : ''}>
                            <td className="text-muted small">{pageStart + idx + 1}</td>
                            <td>
                              <div className="d-flex align-items-center gap-2">
                                <span className="ts-mini-avatar" style={{ width: 30, height: 30 }}>
                                  {row.photo_url ? <img src={row.photo_url} alt="" /> : initialsOf(row.full_name)}
                                </span>
                                <span className="fw-semibold" style={{ fontSize: '.84rem' }}>{row.full_name}</span>
                              </div>
                            </td>
                            <td className="small text-muted">{row.admission_number || '—'}</td>
                            {row.parts.map((p) => (
                              <td key={p.key} className="text-center" style={{ width: 88 }}>
                                <input
                                  type="number"
                                  min={0}
                                  max={Number(p.comp.maximum_marks)}
                                  step="0.5"
                                  disabled={!editable}
                                  className={`form-control form-control-sm text-center tm-score-input ${p.invalid ? 'is-invalid' : ''}`}
                                  value={p.raw}
                                  onChange={(e) => handleMarkChange(p.key, e.target.value)}
                                  aria-label={`${row.full_name} ${p.comp.name}`}
                                />
                              </td>
                            ))}
                            <td className="text-center fw-bold" style={{ color: '#0b2554' }}>{row.total}</td>
                            <td className="text-center">
                              <span className={`badge ${row.grade ? 'bg-success-subtle text-success' : 'bg-light text-muted'}`}>
                                {row.grade?.grade_label || '—'}
                              </span>
                            </td>
                            <td className="text-center">
                              {row.invalid ? (
                                <span className="badge bg-danger-subtle text-danger">Invalid</span>
                              ) : row.complete ? (
                                <span className="badge bg-success-subtle text-success">
                                  <CheckCircle2 size={11} className="me-1" />{dirty ? 'Entered' : 'Saved'}
                                </span>
                              ) : (
                                <span className="badge bg-warning-subtle text-warning-emphasis">
                                  <Hourglass size={11} className="me-1" />Pending
                                </span>
                              )}
                            </td>
                            <td className="text-end text-nowrap no-print">
                              <button
                                type="button"
                                className="btn btn-sm btn-outline-primary py-0 px-2 me-1"
                                title="Focus row"
                                onClick={() => setFocusStudentId(row.id)}
                              >
                                <Eye size={13} />
                              </button>
                              {editable && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary py-0 px-2"
                                  title="Edit marks"
                                  onClick={() => setFocusStudentId(row.id)}
                                >
                                  <PenSquare size={13} />
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Pagination Footer */}
                  <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-3 border-top small text-muted no-print">
                    <span>Showing {pageStart + 1} to {Math.min(computedRows.length, pageStart + PAGE_SIZE)} of {computedRows.length} students</span>
                    <div className="d-flex align-items-center gap-1">
                      <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                        <ChevronLeft size={14} />
                      </button>
                      {Array.from({ length: Math.min(totalPages, 5) }, (_, i) => i + 1).map((pNum) => (
                        <button
                          key={pNum}
                          type="button"
                          className={`btn btn-sm py-0 px-2 ${safePage === pNum ? 'btn-primary' : 'btn-outline-secondary'}`}
                          onClick={() => setPage(pNum)}
                        >
                          {pNum}
                        </button>
                      ))}
                      <button type="button" className="btn btn-sm btn-outline-secondary py-0 px-2" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* ============ 4. Bottom 3-Column Row ============ */}
          <div className="td-bottom-grid">
            {/* Grade Distribution Donut */}
            <div className="tm-card p-3">
              <div className="fw-bold d-flex align-items-center gap-2 mb-3" style={{ color: '#0b2554' }}>
                <BarChart3 size={16} className="text-primary" /> Grade Distribution
              </div>
              <div className="d-flex align-items-center justify-content-around gap-3 flex-wrap my-auto">
                <div className="position-relative d-flex align-items-center justify-content-center" style={{ width: 120, height: 120 }}>
                  <svg width="120" height="120" viewBox="0 0 120 120">
                    <circle cx="60" cy="60" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="14" />
                    {distribution.total > 0 && (
                      <>
                        <circle cx="60" cy="60" r={radius} fill="none" stroke="#16a34a" strokeWidth="14"
                          strokeDasharray={`${segHigh} ${circ}`} transform="rotate(-90 60 60)" />
                        <circle cx="60" cy="60" r={radius} fill="none" stroke="#3b82f6" strokeWidth="14"
                          strokeDasharray={`${segMid} ${circ}`} strokeDashoffset={-segHigh} transform="rotate(-90 60 60)" />
                        <circle cx="60" cy="60" r={radius} fill="none" stroke="#f59e0b" strokeWidth="14"
                          strokeDasharray={`${segLow} ${circ}`} strokeDashoffset={-(segHigh + segMid)} transform="rotate(-90 60 60)" />
                      </>
                    )}
                  </svg>
                  <div className="position-absolute text-center">
                    <div className="fw-bold" style={{ fontSize: '1.1rem', color: '#0f172a' }}>{totalStudentsCount}</div>
                    <div className="text-muted" style={{ fontSize: '.7rem' }}>Students</div>
                  </div>
                </div>

                <div className="d-flex flex-column gap-2 small" style={{ minWidth: 135 }}>
                  <div className="d-flex justify-content-between align-items-center gap-2">
                    <span className="d-inline-flex align-items-center gap-2"><span className="rounded-circle" style={{ width: 9, height: 9, background: '#16a34a' }} /> A / A+</span>
                    <strong>{distribution.high}%</strong>
                  </div>
                  <div className="d-flex justify-content-between align-items-center gap-2">
                    <span className="d-inline-flex align-items-center gap-2"><span className="rounded-circle" style={{ width: 9, height: 9, background: '#3b82f6' }} /> B+ / B</span>
                    <strong>{distribution.mid}%</strong>
                  </div>
                  <div className="d-flex justify-content-between align-items-center gap-2">
                    <span className="d-inline-flex align-items-center gap-2"><span className="rounded-circle" style={{ width: 9, height: 9, background: '#f59e0b' }} /> C+ and Below</span>
                    <strong>{distribution.low}%</strong>
                  </div>
                </div>
              </div>
            </div>

            {/* Subject Statistics */}
            <div className="tm-card p-3">
              <div className="d-flex justify-content-between align-items-center mb-2">
                <div className="fw-bold d-flex align-items-center gap-2" style={{ color: '#0b2554' }}>
                  <BarChart3 size={16} className="text-primary" /> Subject Statistics
                </div>
                <Link to="/m/examinations" className="small text-decoration-none d-inline-flex align-items-center gap-1">
                  View Report <ArrowRight size={12} />
                </Link>
              </div>
              <div className="d-flex flex-column gap-2 my-auto">
                {allSheets.slice(0, 4).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`tm-subj-stat-row ${s.id === activeSheetId ? 'active' : ''}`}
                    onClick={() => {
                      setYearId(s.academic_year_id || '');
                      setExamId(s.examination_id || '');
                      setClassId(s.class_id || '');
                      setSectionId(s.section_id || '');
                      setSubjectId(s.subject_id || '');
                      setActiveSheetId(s.id);
                    }}
                  >
                    <span className="d-flex align-items-center gap-2 text-truncate">
                      <BarChart3 size={14} className="text-primary flex-shrink-0" />
                      <span className="fw-semibold text-truncate">{s.subject_name}</span>
                      <span className="text-muted small">({s.class_name})</span>
                    </span>
                    <span className="small text-muted flex-shrink-0">
                      {s.summary?.total_students ?? '—'} students
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Actions */}
            <div className="tm-card p-3 no-print">
              <div className="fw-bold d-flex align-items-center gap-2 mb-3" style={{ color: '#0b2554' }}>
                <Zap size={16} className="text-primary" /> Quick Actions
              </div>
              <div className="d-flex flex-column gap-2">
                <button
                  type="button"
                  className="btn btn-primary btn-sm w-100 d-flex align-items-center justify-content-center gap-2 py-2"
                  style={{ background: '#4f46e5', borderColor: '#4f46e5' }}
                  disabled={!canSave}
                  onClick={saveAllMarks}
                >
                  <Save size={15} /> {saving ? 'Saving…' : 'Save All Marks'}
                </button>

                <button
                  type="button"
                  className="btn btn-outline-primary btn-sm w-100 d-flex align-items-center justify-content-center gap-2 py-2"
                  disabled={!canSubmitToOfficer}
                  title={dirty ? 'Save marks first before submitting to the Exam Officer' : 'Submit to Exam Officer for final decision'}
                  onClick={() => { setConfirmSubmit(false); setSubmitModalOpen(true); }}
                >
                  <Send size={15} /> Submit to Exam Officer
                </button>

                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm w-100 d-flex align-items-center justify-content-center gap-2 py-2"
                  onClick={exportCsv}
                >
                  <Download size={15} /> Export Marks (CSV/Excel)
                </button>

                <button
                  type="button"
                  className="btn btn-outline-secondary btn-sm w-100 d-flex align-items-center justify-content-center gap-2 py-2"
                  onClick={() => window.print()}
                >
                  <Printer size={15} /> Print Report
                </button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Submit to Exam Officer Confirmation Modal */}
      <Modal
        open={submitModalOpen}
        onClose={() => setSubmitModalOpen(false)}
        title="Submit Marks to Exam Officer"
        footer={(
          <>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setSubmitModalOpen(false)}>Cancel</button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!confirmSubmit || submitting}
              onClick={submitToExamOfficer}
            >
              {submitting ? 'Submitting…' : 'Confirm & Submit'}
            </button>
          </>
        )}
      >
        <div className="small">
          <p className="mb-2">
            You are submitting marks for <strong>{sheet?.class_name}</strong> — <strong>{sheet?.subject_name}</strong> ({sheet?.examination_name}).
          </p>
          <p className="text-muted mb-3">
            Once submitted, your marks sheet is locked and sent to the <strong>Exam Officer</strong>, who decides approval, correction requests, and final result publication.
          </p>
          <label className="form-check-label d-flex align-items-center gap-2">
            <input type="checkbox" className="form-check-input mt-0" checked={confirmSubmit} onChange={(e) => setConfirmSubmit(e.target.checked)} />
            <span>I confirm all {totalStudentsCount} students&apos; marks are accurate.</span>
          </label>
        </div>
      </Modal>
    </div>
  );
}
