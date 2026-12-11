import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle, Archive, BookOpen, Calendar, CheckCircle2, ChevronDown,
  ChevronRight, Clock, Coffee, Download, Eye, FileSpreadsheet, FileText,
  GitBranch, GraduationCap, Home, Layers, Pencil, Plus, RotateCcw, Save,
  Settings, Sparkles, Upload, Users,
} from 'lucide-react';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { apiGet, apiPatch, apiPost, downloadFile } from '../../api/client.js';
import { ErrorState, Spinner } from '../../components/ui/Basics.jsx';
import { SchoolIdentityRibbon } from '../../components/brand/SchoolIdentityBanner.jsx';
import { isTeacherOnlyAccount } from '../../components/timetable/teacherTimetable.js';
import TeacherTimetablePage from './TeacherTimetablePage.jsx';
import {
  BreakModal,
  ExportTimetableModal,
  ImportTimetableModal,
  LessonModal,
  SCHOOL_DAYS_ORDER,
  TeacherScheduleModal,
  TimetableSettingsModal,
  fmtTimeHHMM,
  subjectColorClass,
} from '../../components/timetable/TimetableWorkspaceModals.jsx';

const DAY_SHORT = {
  Saturday: 'Sat',
  Sunday: 'Sun',
  Monday: 'Mon',
  Tuesday: 'Tue',
  Wednesday: 'Wed',
  Thursday: 'Thu',
  Friday: 'Fri',
};

function shortTeacherName(fullName) {
  if (!fullName) return '';
  const parts = String(fullName).trim().split(/\s+/);
  return parts.length > 1 ? parts[0] : parts[0];
}

function initialsOf(name) {
  return String(name || 'T').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || 'T';
}

function buildMatrixColumns(periodSlots = [], lessons = [], breaks = []) {
  // Always anchor grid columns on the administrator's configured Periods Per Day
  // so adding 1 lesson never collapses or hides the remaining periods on any day.
  const periodMap = new Map();
  const baseSlots = periodSlots.length
    ? periodSlots
    : Array.from({ length: 6 }, (_, i) => {
      const st = `${String(8 + Math.floor((i * 40) / 60)).padStart(2, '0')}:${String((i * 40) % 60).padStart(2, '0')}`;
      const etM = ((8 * 60) + ((i + 1) * 40));
      const et = `${String(Math.floor(etM / 60)).padStart(2, '0')}:${String(etM % 60).padStart(2, '0')}`;
      return { period_number: i + 1, name: `Period ${i + 1}`, start_time: st, end_time: et };
    });

  for (const s of baseSlots) {
    const pNum = Number(s.period_number) || 1;
    const st = fmtTimeHHMM(s.start_time);
    const et = fmtTimeHHMM(s.end_time);
    periodMap.set(pNum, {
      kind: 'period',
      key: `period-${pNum}`,
      periodNumber: pNum,
      label: s.name || `Period ${pNum}`,
      defaultStart: st,
      defaultEnd: et,
      times: new Set(st && et ? [`${st}–${et}`] : []),
      earliest: st || '08:00',
      preserved: false,
    });
  }

  // Merge any occupied lessons (including preserved lessons outside trimmed periods)
  for (const l of lessons) {
    const pNum = Number(l.period_number) || 1;
    const st = fmtTimeHHMM(l.start_time);
    const et = fmtTimeHHMM(l.end_time);
    if (!periodMap.has(pNum)) {
      periodMap.set(pNum, {
        kind: 'period',
        key: `period-${pNum}`,
        periodNumber: pNum,
        label: `Period ${pNum} (Saved)`,
        defaultStart: st || '08:00',
        defaultEnd: et || '08:40',
        times: new Set(st && et ? [`${st}–${et}`] : []),
        earliest: st || '08:00',
        preserved: true,
      });
    } else {
      const entry = periodMap.get(pNum);
      if (st && et) entry.times.add(`${st}–${et}`);
    }
  }

  const periodCols = [...periodMap.values()].map((p) => {
    const defaultSpan = p.defaultStart && p.defaultEnd ? `${p.defaultStart}–${p.defaultEnd}` : '';
    const timeArr = [...p.times];
    return {
      ...p,
      sublabel: defaultSpan || (timeArr.length === 1 ? timeArr[0] : (timeArr.length > 1 ? 'Custom times' : '')),
      sortKey: `${p.earliest}-0-${String(p.periodNumber).padStart(3, '0')}`,
    };
  });

  // Deduplicate breaks matching exact name + start + end into break columns
  const breakGroupMap = new Map();
  for (const b of breaks) {
    const st = fmtTimeHHMM(b.start_time);
    const et = fmtTimeHHMM(b.end_time);
    const k = `${b.break_name}__${st}__${et}`;
    if (!breakGroupMap.has(k)) {
      breakGroupMap.set(k, {
        kind: 'break',
        key: `break-${k}`,
        label: b.break_name || 'Break',
        sublabel: `${st}–${et}`,
        startTime: st,
        endTime: et,
        sortKey: `${st}-1-${b.break_name}`,
        items: [],
      });
    }
    breakGroupMap.get(k).items.push(b);
  }
  const breakCols = [...breakGroupMap.values()];

  return [...periodCols, ...breakCols].sort((a, b) => a.sortKey.localeCompare(b.sortKey));
}

export default function TimetablePage(props = {}) {
  const { profile, can } = useAuth();
  const isPureTeacher = isTeacherOnlyAccount(profile, can);
  if (isPureTeacher && !props.forceManagementView) {
    return <TeacherTimetablePage />;
  }
  return <TimetableManagementWorkspace {...props} />;
}

function TimetableManagementWorkspace({ initialPerspective, initialTeacherId } = {}) {
  const { profile, can } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const dropInputRef = useRef(null);
  const nameInputRef = useRef(null);

  const canManage = can('timetable.manage') || can('timetable.create') || can('timetable.edit') || can('school.edit');
  const canPublish = can('timetable.publish') || can('timetable.manage') || can('school.edit');
  const canExport = can('timetable.export') || can('timetable.view') || canManage;
  const canManageClassSubjects = can('school.edit') || can('classes.manage') || can('subjects.manage') || canManage;

  const isPureTeacher = useMemo(() => {
    if (initialPerspective === 'teacher') return !canManage;
    const roles = profile?.roles || [];
    const staffManager = roles.some((r) => ['school_admin', 'principal', 'vice_principal', 'registrar', 'exam_officer'].includes(r));
    return !canManage && !staffManager && roles.includes('teacher');
  }, [initialPerspective, canManage, profile]);

  const [selectedYearFilter, setSelectedYearFilter] = useState(searchParams.get('year') || '');
  const summaryReq = useApi('/school/timetables/summary', selectedYearFilter ? { academic_year_id: selectedYearFilter } : undefined);
  const summary = summaryReq.data;

  // Selected timetable detail
  const [selectedTimetableId, setSelectedTimetableId] = useState(searchParams.get('timetable') || '');
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Class Management integration state (?class=<id>&section=<id>)
  const queryClassId = searchParams.get('class') || '';
  const querySectionId = searchParams.get('section') || '';
  const queryTeacherId = searchParams.get('teacher') || '';
  const queryView = searchParams.get('view') || '';
  const [missingClassBanner, setMissingClassBanner] = useState(null);

  // View toggle inside Timetable Card: weekly | daily
  const [viewMode, setViewMode] = useState('weekly');
  const [selectedDailyDay, setSelectedDailyDay] = useState('Saturday');

  // Top action dropdowns
  const [openMenu, setOpenMenu] = useState(null);

  // Left card Create/Edit form state
  const [editingMetaId, setEditingMetaId] = useState(null);
  const [form, setForm] = useState({
    academic_year_id: '',
    class_id: '',
    section_id: '',
    name: '',
    effective_start_date: '',
    effective_end_date: '',
    status: 'draft',
  });
  const [formBusy, setFormBusy] = useState(false);

  // Bottom-Left Teacher Preview Card state
  const [previewTeacherId, setPreviewTeacherId] = useState('');
  const [teacherPreview, setTeacherPreview] = useState(null);
  const [teacherPreviewLoading, setTeacherPreviewLoading] = useState(false);

  // Bottom-Center Download / Dropzone state
  const [templateFormat, setTemplateFormat] = useState('xlsx');
  const [dragging, setDragging] = useState(false);
  const [droppedFile, setDroppedFile] = useState(null);

  // Modals state
  const [lessonModal, setLessonModal] = useState({ open: false, lesson: null, presetDay: '', presetPeriod: 1, presetStartTime: '', presetEndTime: '' });
  const [breakModalOpen, setBreakModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState('periods');
  const [importModal, setImportModal] = useState({ open: false, file: null });
  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);

  // Close top dropdown menu on outside click
  useEffect(() => {
    if (!openMenu) return undefined;
    const close = () => setOpenMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [openMenu]);

  // Initialize default form values once summary loads
  useEffect(() => {
    if (!summary) return;
    const defYear = summary.settings?.academic_year_id || summary.academicYears?.[0]?.id || '';
    const yearObj = summary.academicYears?.find((y) => y.id === defYear) || summary.academicYears?.[0];
    setForm((prev) => {
      if (prev.academic_year_id || prev.class_id) return prev;
      const firstClass = summary.classes?.find((c) => c.id === queryClassId) || summary.classes?.[0];
      const matchingSec = summary.sections?.find((s) => s.class_id === firstClass?.id && (!querySectionId || s.id === querySectionId));
      return {
        academic_year_id: defYear,
        class_id: firstClass?.id || '',
        section_id: matchingSec?.id || '',
        name: firstClass ? `${firstClass.name}${matchingSec ? `-${matchingSec.name}` : ''} Timetable` : '',
        effective_start_date: yearObj?.start_date || new Date().toISOString().slice(0, 10),
        effective_end_date: yearObj?.end_date || `${new Date().getFullYear() + 1}-06-30`,
        status: 'draft',
      };
    });

    // Pick initial teacher for Teacher Timetable summary card
    setPreviewTeacherId((prev) => {
      if (prev) return prev;
      if (isPureTeacher) return initialTeacherId || profile?.userId || '';
      if (queryTeacherId) return queryTeacherId;
      return summary.teachers?.[0]?.id || '';
    });

    if (queryView === 'teacher' && queryTeacherId) {
      setTeacherModalOpen(true);
    }
  }, [summary, queryClassId, querySectionId, queryTeacherId, queryView, isPureTeacher, profile?.userId, initialTeacherId]);

  // Resolve URL deep link (?class=...&section=...) from Class Management
  useEffect(() => {
    if (!summary?.schemaReady) return;
    if (queryClassId) {
      apiGet(`/school/timetables/classes/${queryClassId}/resolve`, {
        ...(querySectionId ? { section_id: querySectionId } : {}),
        ...(selectedYearFilter ? { academic_year_id: selectedYearFilter } : {}),
      })
        .then((res) => {
          const match = res.data?.timetable;
          if (match?.id) {
            setSelectedTimetableId(match.id);
            setMissingClassBanner(null);
          } else {
            const clsObj = summary.classes?.find((c) => c.id === queryClassId);
            const secObj = summary.sections?.find((s) => s.id === querySectionId);
            setMissingClassBanner({
              classId: queryClassId,
              sectionId: querySectionId,
              className: clsObj?.name || 'Selected Class',
              sectionName: secObj?.name || '',
            });
          }
        })
        .catch(() => { /* fallback below */ });
      return;
    }
    if (!selectedTimetableId && summary.timetables?.length) {
      const preferred = summary.timetables.find((t) => t.status === 'published') || summary.timetables[0];
      setSelectedTimetableId(preferred.id);
    }
  }, [summary, queryClassId, querySectionId, selectedYearFilter, selectedTimetableId]);

  const loadDetail = useCallback(async (id, { silent = false } = {}) => {
    if (!id) {
      setDetail(null);
      return;
    }
    if (!silent) setDetailLoading(true);
    try {
      const res = await apiGet(`/school/timetables/${id}`);
      setDetail(res.data);
      if (res.data?.enabledDays?.length) {
        setSelectedDailyDay((prev) => (res.data.enabledDays.includes(prev) ? prev : res.data.enabledDays[0]));
      }
    } catch (err) {
      toast.error(err.message || 'Could not load timetable details.');
      if (!silent) setDetail(null);
    } finally {
      if (!silent) setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    if (summary?.schemaReady && selectedTimetableId) {
      loadDetail(selectedTimetableId);
    } else if (!selectedTimetableId) {
      setDetail(null);
    }
  }, [summary?.schemaReady, selectedTimetableId, loadDetail]);

  const loadTeacherPreview = useCallback(async (tid) => {
    if (!tid || !summary?.schemaReady) return;
    setTeacherPreviewLoading(true);
    try {
      const res = await apiGet(`/school/timetables/teachers/${tid}/schedule`, {
        ...(selectedYearFilter ? { academic_year_id: selectedYearFilter } : {}),
      });
      setTeacherPreview(res.data);
    } catch {
      setTeacherPreview(null);
    } finally {
      setTeacherPreviewLoading(false);
    }
  }, [summary?.schemaReady, selectedYearFilter]);

  useEffect(() => {
    if (previewTeacherId && summary?.schemaReady) {
      loadTeacherPreview(previewTeacherId);
    }
  }, [previewTeacherId, summary?.schemaReady, loadTeacherPreview]);

  const refreshAll = useCallback(({ silent = false } = {}) => {
    summaryReq.refetch();
    if (selectedTimetableId) loadDetail(selectedTimetableId, { silent });
    if (previewTeacherId) loadTeacherPreview(previewTeacherId);
  }, [summaryReq, selectedTimetableId, loadDetail, previewTeacherId, loadTeacherPreview]);

  const handleLessonSaved = useCallback((result) => {
    // Update the single changed cell in-place immediately without resetting other cells
    if (result?.lesson) {
      setDetail((prev) => {
        if (!prev) return prev;
        const exists = (prev.lessons || []).some((l) => l.id === result.lesson.id);
        const nextLessons = exists
          ? prev.lessons.map((l) => (l.id === result.lesson.id ? result.lesson : l))
          : [...(prev.lessons || []), result.lesson];
        return { ...prev, lessons: nextLessons };
      });
    } else if (result?.deletedLessonId) {
      setDetail((prev) => (prev
        ? { ...prev, lessons: (prev.lessons || []).filter((l) => l.id !== result.deletedLessonId) }
        : prev));
    }
    refreshAll({ silent: true });
  }, [refreshAll]);

  // Sections filtered by currently picked Class in Create form
  const formSections = useMemo(
    () => (summary?.sections || []).filter((s) => !form.class_id || s.class_id === form.class_id),
    [summary?.sections, form.class_id],
  );

  function resetCreateForm(presetClassId = '', presetSectionId = '') {
    const defYear = selectedYearFilter || summary?.settings?.academic_year_id || summary?.academicYears?.[0]?.id || '';
    const yearObj = summary?.academicYears?.find((y) => y.id === defYear) || summary?.academicYears?.[0];
    const cls = summary?.classes?.find((c) => c.id === presetClassId) || summary?.classes?.[0];
    const secs = (summary?.sections || []).filter((s) => s.class_id === cls?.id);
    const sec = secs.find((s) => s.id === presetSectionId) || secs[0];
    setEditingMetaId(null);
    setForm({
      academic_year_id: defYear,
      class_id: cls?.id || '',
      section_id: sec?.id || '',
      name: cls ? `${cls.name}${sec ? `-${sec.name}` : ''} Timetable` : '',
      effective_start_date: yearObj?.start_date || new Date().toISOString().slice(0, 10),
      effective_end_date: yearObj?.end_date || `${new Date().getFullYear() + 1}-06-30`,
      status: 'draft',
    });
    setTimeout(() => nameInputRef.current?.focus(), 20);
  }

  function loadIntoCreateForm(tt) {
    if (!tt) return;
    setEditingMetaId(tt.id);
    setForm({
      academic_year_id: tt.academic_year_id || '',
      class_id: tt.class_id || '',
      section_id: tt.section_id || '',
      name: tt.name || '',
      effective_start_date: tt.effective_start_date || '',
      effective_end_date: tt.effective_end_date || '',
      status: tt.status === 'published' ? 'published' : 'draft',
    });
  }

  async function handleSaveTimetable(e) {
    e.preventDefault();
    if (!form.academic_year_id || !form.class_id || !form.name.trim()) {
      toast.error('Academic year, class, and timetable name are required.');
      return;
    }
    setFormBusy(true);
    try {
      if (editingMetaId) {
        await apiPatch(`/school/timetables/${editingMetaId}`, {
          name: form.name.trim(),
          effective_start_date: form.effective_start_date,
          effective_end_date: form.effective_end_date,
        });
        if (form.status === 'published' && detail?.timetable?.status === 'draft') {
          await apiPost(`/school/timetables/${editingMetaId}/publish`, {});
          toast.success('Timetable saved and published.');
        } else {
          toast.success('Timetable updated.');
        }
        refreshAll();
      } else {
        const res = await apiPost('/school/timetables', {
          academic_year_id: form.academic_year_id,
          class_id: form.class_id,
          section_id: form.section_id || null,
          name: form.name.trim(),
          effective_start_date: form.effective_start_date,
          effective_end_date: form.effective_end_date,
          status: form.status,
        });
        const created = res.data;
        toast.success(`Timetable "${created.name}" created cleanly.`);
        setMissingClassBanner(null);
        setSelectedTimetableId(created.id);
        setEditingMetaId(created.id);
        refreshAll();
      }
    } catch (err) {
      toast.error(err.message || 'Could not save timetable.');
    } finally {
      setFormBusy(false);
    }
  }

  async function handlePublishCurrent() {
    if (!detail?.timetable?.id) return;
    try {
      await apiPost(`/school/timetables/${detail.timetable.id}/publish`, {});
      toast.success(`"${detail.timetable.name}" published! Students and teachers can now view it.`);
      refreshAll();
    } catch (err) {
      toast.error(err.message || 'Cannot publish timetable yet.');
    }
  }

  async function handleCreateNewVersion() {
    if (!detail?.timetable?.id) return;
    try {
      const res = await apiPost(`/school/timetables/${detail.timetable.id}/new-version`, {});
      const newId = res.data?.id || res.data?.new_timetable_id;
      toast.success(`Draft Version v${res.data?.version} created. Current published schedule remains live until you publish the new version.`);
      if (newId) setSelectedTimetableId(newId);
      refreshAll();
    } catch (err) {
      toast.error(err.message || 'Could not create new draft version.');
    }
  }

  async function handleArchiveCurrent() {
    if (!detail?.timetable?.id) return;
    try {
      await apiPost(`/school/timetables/${detail.timetable.id}/archive`, {});
      toast.success('Timetable archived.');
      refreshAll();
    } catch (err) {
      toast.error(err.message || 'Could not archive timetable.');
    }
  }

  async function handleUnarchiveCurrent() {
    if (!detail?.timetable?.id) return;
    try {
      await apiPost(`/school/timetables/${detail.timetable.id}/unarchive`, {});
      toast.success('Timetable restored to Draft. Review lessons and click Publish when ready.');
      refreshAll();
    } catch (err) {
      toast.error(err.message || 'Could not unarchive timetable.');
    }
  }

  async function handleDownloadTemplate(fmt) {
    try {
      await downloadFile(`/school/timetables/template?format=${fmt}`, `E-MADAARIS_Timetable_Import_Template.${fmt}`);
      toast.success(`Downloaded ${fmt.toUpperCase()} template.`);
    } catch (err) {
      toast.error(err.message || 'Could not download template.');
    }
  }

  function openImportWithFile(file) {
    setDroppedFile(file || null);
    setImportModal({ open: true, file: file || null });
  }

  if (summaryReq.loading) return <Spinner label="Loading Timetable Management…" />;
  if (summaryReq.error) return <ErrorState error={summaryReq.error} onRetry={summaryReq.reload} />;

  const stats = summary?.stats || {
    classesWithTimetables: 0,
    weeklyLessons: 0,
    assignedTeachers: 0,
    schoolDays: 5,
    draftTimetables: 0,
    publishedTimetables: 0,
  };

  const activeTt = detail?.timetable || null;
  const enabledDays = detail?.enabledDays || summary?.settings?.school_working_days || ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday'];
  const periodSlots = detail?.periodSlots || [];
  const lessons = detail?.lessons || [];
  const breaks = detail?.breaks || [];
  const conflicts = detail?.conflicts || [];
  const columns = buildMatrixColumns(periodSlots, lessons, breaks);
  const canEditActiveDraft = canManage && activeTt?.status === 'draft';

  // Daily ordered timeline: all configured period slots (occupied or empty) + preserved extra lessons + breaks
  const periodColsOnly = columns.filter((c) => c.kind === 'period');
  const dailyTimeline = [
    ...periodColsOnly.map((col) => {
      const match = lessons.find((l) => l.day_of_week === selectedDailyDay && Number(l.period_number) === col.periodNumber);
      return {
        kind: match ? 'lesson' : 'empty-period',
        start: match ? fmtTimeHHMM(match.start_time) : (col.defaultStart || '08:00'),
        end: match ? fmtTimeHHMM(match.end_time) : (col.defaultEnd || '08:40'),
        col,
        item: match || null,
      };
    }),
    ...breaks.filter((b) => (b.applicable_days?.length ? b.applicable_days : enabledDays).includes(selectedDailyDay)).map((b) => ({
      kind: 'break',
      start: fmtTimeHHMM(b.start_time),
      end: fmtTimeHHMM(b.end_time),
      item: b,
    })),
  ].sort((a, b) => (a.start || '').localeCompare(b.start || '') || ((a.col?.periodNumber || 99) - (b.col?.periodNumber || 99)));

  function pickNextEmptySlot(preferDay) {
    const daysToScan = preferDay ? [preferDay, ...enabledDays.filter((d) => d !== preferDay)] : enabledDays;
    for (const d of daysToScan) {
      for (const col of periodColsOnly) {
        const occupied = lessons.some((l) => l.day_of_week === d && Number(l.period_number) === col.periodNumber);
        if (!occupied) {
          return {
            day: d,
            period: col.periodNumber,
            start: col.defaultStart || '',
            end: col.defaultEnd || '',
          };
        }
      }
    }
    const nextNum = (periodColsOnly[periodColsOnly.length - 1]?.periodNumber || 0) + 1;
    return { day: preferDay || enabledDays[0] || 'Saturday', period: nextNum, start: '', end: '' };
  }

  const wl = teacherPreview?.workload || { totalLessons: 0, totalHours: 0, classesCount: 0, daysCount: 0, subjects: [] };
  const previewTeacherObj = teacherPreview?.teacher || (summary?.teachers || []).find((t) => t.id === previewTeacherId);

  return (
    <div className="ttm-page">
      <SchoolIdentityRibbon sectionLabel="Timetable Management" className="mb-3" />
      {/* Top Page Header + Breadcrumb */}
      <div className="ttm-topbar">
        <div className="ttm-title-wrap">
          <div className="ttm-title-icon"><Calendar size={22} /></div>
          <div>
            <h1 className="ttm-title">Timetable Management</h1>
            <p className="ttm-subtitle">Create, manage and view class timetables</p>
          </div>
        </div>
        <div className="ttm-breadcrumb">
          <Link to="/school" className="text-decoration-none text-muted d-inline-flex align-items-center"><Home size={14} /></Link>
          <span>/</span>
          <span>Academic Management</span>
          <span>/</span>
          <strong>Timetable</strong>
        </div>
      </div>

      {!summary?.schemaReady && (
        <div className="alert alert-warning d-flex align-items-start gap-2 mb-0">
          <AlertTriangle size={18} className="mt-1 flex-shrink-0" />
          <div>
            <strong>Database migration required:</strong> Apply <code>supabase/migrations/0029_timetable_management.sql</code> to enable full multi-version timetables, breaks, import validation, and exports.
          </div>
        </div>
      )}

      {/* 6 Pastel KPI Summary Cards */}
      <div className="ttm-kpi-grid">
        <div className="ttm-kpi-card ttm-kpi-blue">
          <div className="ttm-kpi-icon"><GraduationCap size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.classesWithTimetables}</div>
            <div className="ttm-kpi-lbl">Classes with Timetables</div>
          </div>
        </div>
        <div className="ttm-kpi-card ttm-kpi-green">
          <div className="ttm-kpi-icon"><BookOpen size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.weeklyLessons}</div>
            <div className="ttm-kpi-lbl">Weekly Lessons</div>
          </div>
        </div>
        <div className="ttm-kpi-card ttm-kpi-purple">
          <div className="ttm-kpi-icon"><Users size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.assignedTeachers}</div>
            <div className="ttm-kpi-lbl">Assigned Teachers</div>
          </div>
        </div>
        <div className="ttm-kpi-card ttm-kpi-amber">
          <div className="ttm-kpi-icon"><Calendar size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.schoolDays}</div>
            <div className="ttm-kpi-lbl">School Days</div>
          </div>
        </div>
        <div className="ttm-kpi-card ttm-kpi-mint">
          <div className="ttm-kpi-icon"><FileText size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.draftTimetables}</div>
            <div className="ttm-kpi-lbl">Draft Timetables</div>
          </div>
        </div>
        <div className="ttm-kpi-card ttm-kpi-sky">
          <div className="ttm-kpi-icon"><CheckCircle2 size={20} /></div>
          <div>
            <div className="ttm-kpi-val">{stats.publishedTimetables}</div>
            <div className="ttm-kpi-lbl">Published</div>
          </div>
        </div>
      </div>

      {/* Main 6-Button Action Bar */}
      <div className="ttm-action-bar">
        {canManage && (
          <button
            type="button"
            className="ttm-btn-primary"
            onClick={() => resetCreateForm()}
          >
            <Plus size={15} /> Create Timetable
          </button>
        )}

        {canManage && (
          <div className="position-relative" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="ttm-btn-outline"
              onClick={() => setOpenMenu((m) => (m === 'tpl' ? null : 'tpl'))}
            >
              <Download size={14} /> Download Template <ChevronDown size={13} />
            </button>
            {openMenu === 'tpl' && (
              <div className="dropdown-menu show shadow-sm" style={{ minWidth: 190, zIndex: 40 }}>
                <button type="button" className="dropdown-item small" onClick={() => { setOpenMenu(null); handleDownloadTemplate('xlsx'); }}>Excel Template (.xlsx)</button>
                <button type="button" className="dropdown-item small" onClick={() => { setOpenMenu(null); handleDownloadTemplate('csv'); }}>CSV Template (.csv)</button>
                <button type="button" className="dropdown-item small" onClick={() => { setOpenMenu(null); handleDownloadTemplate('docx'); }}>Word Template (.docx)</button>
              </div>
            )}
          </div>
        )}

        {canManage && (
          <button
            type="button"
            className="ttm-btn-outline"
            onClick={() => openImportWithFile(null)}
          >
            <Upload size={14} /> Import Timetable <ChevronDown size={13} />
          </button>
        )}

        {!isPureTeacher && (
          <button
            type="button"
            className="ttm-btn-outline"
            onClick={() => {
              const el = document.getElementById('ttm-weekly-board');
              el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            <Eye size={14} /> View Class Timetable
          </button>
        )}

        <button
          type="button"
          className="ttm-btn-outline"
          onClick={() => setTeacherModalOpen(true)}
        >
          <Users size={14} /> View Teacher Timetable
        </button>

        {canExport && (
          <button
            type="button"
            className="ttm-btn-outline"
            onClick={() => setExportModalOpen(true)}
          >
            <FileSpreadsheet size={14} /> Export Timetable <ChevronDown size={13} />
          </button>
        )}

        {(summary?.academicYears?.length || 0) > 1 && (
          <div className="ms-auto d-flex align-items-center gap-2">
            <span className="small text-muted fw-semibold">Academic Year:</span>
            <select
              className="form-select form-select-sm"
              style={{ width: 160 }}
              value={selectedYearFilter}
              onChange={(e) => {
                setSelectedYearFilter(e.target.value);
                setSelectedTimetableId('');
              }}
            >
              <option value="">All Academic Years</option>
              {summary.academicYears.map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Empty Class Timetable Alert (when navigated from Class Management with no timetable yet) */}
      {missingClassBanner && (
        <div className="alert alert-info d-flex align-items-center justify-content-between flex-wrap gap-2 mb-0">
          <div className="d-flex align-items-center gap-2 small">
            <Calendar size={17} />
            <span>
              No timetable exists yet for <strong>{missingClassBanner.className}{missingClassBanner.sectionName ? ` (${missingClassBanner.sectionName})` : ''}</strong>.
            </span>
          </div>
          <div className="d-flex gap-2">
            {canManage && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => {
                  resetCreateForm(missingClassBanner.classId, missingClassBanner.sectionId);
                  setMissingClassBanner(null);
                }}
              >
                <Plus size={14} className="me-1" /> Create Timetable for Class
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              onClick={() => {
                setMissingClassBanner(null);
                setSearchParams({});
              }}
            >
              Show All Timetables
            </button>
          </div>
        </div>
      )}

      {/* Main 2-Column Workspace: Create Timetable (Left) + Weekly/Daily Timetable Matrix (Right) */}
      {!isPureTeacher && (
        <div className="ttm-main-grid" id="ttm-weekly-board">
          {/* Left Panel: Create / Edit Timetable Card */}
          <div className="ttm-card">
            <div className="ttm-navy-head">
              <h2 className="ttm-navy-title">{editingMetaId ? 'Timetable Details' : 'Create Timetable'}</h2>
              {editingMetaId && (
                <button
                  type="button"
                  className="btn btn-sm btn-light py-0 px-2"
                  style={{ fontSize: '0.72rem', fontWeight: 700 }}
                  onClick={() => resetCreateForm()}
                >
                  + New
                </button>
              )}
            </div>
            <form className="ttm-card-body justify-content-between gap-3" onSubmit={handleSaveTimetable}>
              <div className="d-flex flex-column gap-3">
                <div className="ttm-form-grid-3">
                  <div>
                    <label className="ttm-field-lbl">Academic Year <span className="req">*</span></label>
                    <select
                      className="ttm-select"
                      value={form.academic_year_id}
                      disabled={Boolean(editingMetaId)}
                      onChange={(e) => {
                        const y = summary?.academicYears?.find((item) => item.id === e.target.value);
                        setForm((prev) => ({
                          ...prev,
                          academic_year_id: e.target.value,
                          effective_start_date: y?.start_date || prev.effective_start_date,
                          effective_end_date: y?.end_date || prev.effective_end_date,
                        }));
                      }}
                      required
                    >
                      <option value="">Select…</option>
                      {(summary?.academicYears || []).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="ttm-field-lbl">Class <span className="req">*</span></label>
                    <select
                      className="ttm-select"
                      value={form.class_id}
                      disabled={Boolean(editingMetaId)}
                      onChange={(e) => {
                        const clsId = e.target.value;
                        const clsObj = (summary?.classes || []).find((c) => c.id === clsId);
                        const matchingSecs = (summary?.sections || []).filter((s) => s.class_id === clsId);
                        const firstSec = matchingSecs[0];
                        setForm((prev) => ({
                          ...prev,
                          class_id: clsId,
                          section_id: firstSec?.id || '',
                          name: clsObj ? `${clsObj.name}${firstSec ? `-${firstSec.name}` : ''} Timetable` : prev.name,
                        }));
                      }}
                      required
                    >
                      <option value="">Select…</option>
                      {(summary?.classes || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="ttm-field-lbl">Section</label>
                    <select
                      className="ttm-select"
                      value={form.section_id}
                      disabled={Boolean(editingMetaId)}
                      onChange={(e) => {
                        const secId = e.target.value;
                        const clsObj = (summary?.classes || []).find((c) => c.id === form.class_id);
                        const secObj = formSections.find((s) => s.id === secId);
                        setForm((prev) => ({
                          ...prev,
                          section_id: secId,
                          name: clsObj ? `${clsObj.name}${secObj ? `-${secObj.name}` : ''} Timetable` : prev.name,
                        }));
                      }}
                    >
                      <option value="">{formSections.length ? 'All / None' : 'No sections'}</option>
                      {formSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                    </select>
                  </div>
                </div>

                <div className="ttm-form-grid-3">
                  <div>
                    <label className="ttm-field-lbl">Timetable Name</label>
                    <input
                      ref={nameInputRef}
                      type="text"
                      className="ttm-input"
                      placeholder="F2-A Timetable"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="ttm-field-lbl">Start Date <span className="req">*</span></label>
                    <input
                      type="date"
                      className="ttm-input"
                      value={form.effective_start_date}
                      onChange={(e) => setForm({ ...form, effective_start_date: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="ttm-field-lbl">End Date <span className="req">*</span></label>
                    <input
                      type="date"
                      className="ttm-input"
                      value={form.effective_end_date}
                      onChange={(e) => setForm({ ...form, effective_end_date: e.target.value })}
                      required
                    />
                  </div>
                </div>

                <div>
                  <label className="ttm-field-lbl">Status</label>
                  <div className="ttm-radio-row">
                    <label className="ttm-radio-lbl">
                      <input
                        type="radio"
                        name="ttm_form_status"
                        checked={form.status === 'draft'}
                        disabled={!canManage}
                        onChange={() => setForm({ ...form, status: 'draft' })}
                      />
                      Draft
                    </label>
                    <label className="ttm-radio-lbl">
                      <input
                        type="radio"
                        name="ttm_form_status"
                        checked={form.status === 'published'}
                        disabled={!canPublish}
                        onChange={() => setForm({ ...form, status: 'published' })}
                      />
                      Published
                    </label>
                  </div>
                  {form.status === 'published' && !editingMetaId && (
                    <div className="text-muted mt-1" style={{ fontSize: '0.71rem' }}>
                      Note: Save as Draft first to schedule lessons & breaks, then Publish when complete.
                    </div>
                  )}
                </div>
              </div>

              {canManage && (
                <div className="d-flex align-items-center gap-2 pt-2 border-top">
                  <button type="submit" className="ttm-btn-primary" disabled={formBusy}>
                    <Save size={14} /> {formBusy ? 'Saving…' : 'Save Timetable'}
                  </button>
                  <button type="button" className="ttm-btn-outline" onClick={() => resetCreateForm()} disabled={formBusy}>
                    <RotateCcw size={14} /> Reset
                  </button>
                </div>
              )}
            </form>
          </div>

          {/* Right Panel: Weekly / Daily Timetable Matrix Card */}
          <div className="ttm-card">
            <div className="ttm-navy-head flex-wrap">
              <div className="d-flex align-items-center gap-2 min-width-0">
                <h2 className="ttm-navy-title text-truncate">
                  {viewMode === 'weekly' ? 'Weekly Timetable' : `Daily Timetable (${selectedDailyDay})`}
                  {activeTt ? ` – ${activeTt.classes?.name || ''}${activeTt.sections?.name ? ` ${activeTt.sections.name}` : ''}` : ''}
                </h2>
              </div>

              <div className="d-flex align-items-center gap-2">
                {activeTt && (
                  <span className={`ttm-status-pill ttm-status-${activeTt.status}`}>
                    {activeTt.status === 'published' && <CheckCircle2 size={13} />}
                    {activeTt.status.charAt(0).toUpperCase() + activeTt.status.slice(1)} · v{activeTt.version || 1}
                  </span>
                )}
                {(summary?.timetables?.length || 0) > 0 && (
                  <select
                    className="form-select form-select-sm"
                    style={{ maxWidth: 210, fontSize: '0.76rem', fontWeight: 600 }}
                    value={selectedTimetableId}
                    onChange={(e) => {
                      setSelectedTimetableId(e.target.value);
                      const picked = summary.timetables.find((x) => x.id === e.target.value);
                      if (picked) loadIntoCreateForm(picked);
                    }}
                  >
                    {summary.timetables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.classes?.name}{t.sections?.name ? ` (${t.sections.name})` : ''} — {t.status} v{t.version || 1}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {activeTt && (
              <div className="ttm-matrix-toolbar">
                <div className="d-flex align-items-center gap-2 flex-wrap">
                  <div className="ttm-segmented">
                    <button type="button" className={`ttm-seg-btn ${viewMode === 'weekly' ? 'active' : ''}`} onClick={() => setViewMode('weekly')}>
                      Weekly View
                    </button>
                    <button type="button" className={`ttm-seg-btn ${viewMode === 'daily' ? 'active' : ''}`} onClick={() => setViewMode('daily')}>
                      Daily View
                    </button>
                  </div>
                  <span className="small text-muted">
                    {activeTt.academic_years?.name || ''} · {lessons.length} lessons · {breaks.length} breaks
                  </span>
                  {conflicts.length > 0 && (
                    <span className="badge bg-danger-subtle text-danger border border-danger-subtle d-inline-flex align-items-center gap-1">
                      <AlertTriangle size={12} /> {conflicts.length} conflict(s)
                    </span>
                  )}
                </div>

                <div className="d-flex align-items-center gap-1 flex-wrap">
                  {canEditActiveDraft && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary d-inline-flex align-items-center gap-1"
                        style={{ fontSize: '0.76rem' }}
                        onClick={() => {
                          const nextSlot = pickNextEmptySlot(viewMode === 'daily' ? selectedDailyDay : enabledDays[0]);
                          setLessonModal({
                            open: true,
                            lesson: null,
                            presetDay: nextSlot.day,
                            presetPeriod: nextSlot.period,
                            presetStartTime: nextSlot.start,
                            presetEndTime: nextSlot.end,
                          });
                        }}
                      >
                        <Plus size={13} /> Add Lesson
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                        style={{ fontSize: '0.76rem' }}
                        onClick={() => setBreakModalOpen(true)}
                      >
                        <Coffee size={13} /> Breaks
                      </button>
                    </>
                  )}

                  {canManage && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                        style={{ fontSize: '0.76rem' }}
                        onClick={() => { setSettingsInitialTab('periods'); setSettingsModalOpen(true); }}
                      >
                        <Layers size={13} /> Periods ({periodSlots.length})
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                        style={{ fontSize: '0.76rem' }}
                        onClick={() => { setSettingsInitialTab('days'); setSettingsModalOpen(true); }}
                      >
                        <Settings size={13} /> Days &amp; History
                      </button>
                    </>
                  )}

                  {canEditActiveDraft && canPublish && (
                    <button
                      type="button"
                      className="btn btn-sm btn-success d-inline-flex align-items-center gap-1"
                      style={{ fontSize: '0.76rem' }}
                      onClick={handlePublishCurrent}
                    >
                      <Sparkles size={13} /> Publish
                    </button>
                  )}

                  {canManage && activeTt.status === 'published' && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                      style={{ fontSize: '0.76rem' }}
                      onClick={handleCreateNewVersion}
                    >
                      <GitBranch size={13} /> Edit (New Draft v{(activeTt.version || 1) + 1})
                    </button>
                  )}

                  {canManage && activeTt.status !== 'archived' && (
                    <button
                      type="button"
                      className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1"
                      style={{ fontSize: '0.76rem' }}
                      onClick={handleArchiveCurrent}
                    >
                      <Archive size={13} /> Archive
                    </button>
                  )}

                  {canManage && activeTt.status === 'archived' && (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-success d-inline-flex align-items-center gap-1"
                        style={{ fontSize: '0.76rem' }}
                        onClick={handleUnarchiveCurrent}
                      >
                        <RotateCcw size={13} /> Unarchive (Restore to Draft)
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
                        style={{ fontSize: '0.76rem' }}
                        onClick={handleCreateNewVersion}
                      >
                        <GitBranch size={13} /> Clone as Draft v{(activeTt.version || 1) + 1}
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Matrix Content */}
            {detailLoading ? (
              <Spinner label="Loading schedule…" />
            ) : !activeTt ? (
              <div className="p-4 text-center text-muted small">
                {summary?.timetables?.length === 0
                  ? 'No timetables created yet. Fill out "Create Timetable" on the left to build your first class schedule.'
                  : 'Select a timetable from the dropdown above or create a new one on the left.'}
              </div>
            ) : viewMode === 'weekly' ? (
              <div className="ttm-matrix-wrap">
                <table className="ttm-matrix-table">
                  <thead>
                    <tr>
                      <th className="ttm-col-day">Day</th>
                      {columns.map((col) => (
                        <th key={col.key} className={col.kind === 'break' ? 'ttm-col-break' : ''}>
                          {col.label}
                          {col.sublabel && <span className="ttm-col-subtime">{col.sublabel}</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {enabledDays.map((day) => (
                      <tr key={day}>
                        <td className="ttm-day-cell">{day}</td>
                        {columns.map((col) => {
                          if (col.kind === 'break') {
                            const matchBrk = col.items.find((b) => (b.applicable_days?.length ? b.applicable_days : enabledDays).includes(day));
                            return (
                              <td key={col.key} className="ttm-slot-cell is-break">
                                {matchBrk ? (
                                  <div
                                    className="ttm-break-pill"
                                    role={canManage ? 'button' : undefined}
                                    onClick={() => canManage && setBreakModalOpen(true)}
                                    title={matchBrk.description || `${matchBrk.break_name} (${col.sublabel})`}
                                  >
                                    <span>{matchBrk.break_name}</span>
                                    <small>{fmtTimeHHMM(matchBrk.start_time)}–{fmtTimeHHMM(matchBrk.end_time)}</small>
                                  </div>
                                ) : (
                                  <div className="ttm-break-pill" style={{ opacity: 0.45 }}>—</div>
                                )}
                              </td>
                            );
                          }

                          const matchLesson = lessons.find((l) => l.day_of_week === day && Number(l.period_number) === col.periodNumber);
                          const colTimeSplit = col.sublabel && col.sublabel.includes('–') ? col.sublabel.split('–') : [];
                          return (
                            <td key={col.key} className="ttm-slot-cell">
                              {matchLesson ? (
                                <div
                                  className={`ttm-lesson-pill ${subjectColorClass(matchLesson.subject_id, summary?.subjects)}`}
                                  role={canEditActiveDraft ? 'button' : undefined}
                                  onClick={() => canEditActiveDraft && setLessonModal({ open: true, lesson: matchLesson })}
                                  title={`${matchLesson.subjects?.name || ''} · ${matchLesson.school_users?.full_name || ''} · ${fmtTimeHHMM(matchLesson.start_time)}–${fmtTimeHHMM(matchLesson.end_time)}${matchLesson.classrooms?.name ? ` · Room ${matchLesson.classrooms.name}` : ''}`}
                                >
                                  {canEditActiveDraft && (
                                    <span
                                      className="position-absolute top-0 end-0 m-1 opacity-75"
                                      title="Edit lesson"
                                      style={{ fontSize: '0.65rem' }}
                                    >
                                      <Pencil size={11} />
                                    </span>
                                  )}
                                  <div className="ttm-lp-subj">{matchLesson.subjects?.name || 'Subject'}</div>
                                  <div className="ttm-lp-teacher">({shortTeacherName(matchLesson.school_users?.full_name || 'Teacher')})</div>
                                  <div className="ttm-lp-meta">
                                    {matchLesson.classrooms?.name ? `Room ${matchLesson.classrooms.name} · ` : ''}
                                    {fmtTimeHHMM(matchLesson.start_time)}–{fmtTimeHHMM(matchLesson.end_time)}
                                  </div>
                                </div>
                              ) : canEditActiveDraft ? (
                                <button
                                  type="button"
                                  className="ttm-empty-slot"
                                  onClick={() => setLessonModal({
                                    open: true,
                                    lesson: null,
                                    presetDay: day,
                                    presetPeriod: col.periodNumber,
                                    presetStartTime: col.defaultStart || colTimeSplit[0] || '',
                                    presetEndTime: col.defaultEnd || colTimeSplit[1] || '',
                                  })}
                                >
                                  <Plus size={13} /> Add
                                </button>
                              ) : (
                                <div className="ttm-empty-slot" style={{ cursor: 'default', opacity: 0.55 }}>—</div>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              /* Daily View inside the right panel */
              <div className="p-3">
                <div className="d-flex flex-wrap gap-1 mb-3">
                  {enabledDays.map((day) => (
                    <button
                      type="button"
                      key={day}
                      className={`btn btn-sm ${selectedDailyDay === day ? 'btn-primary' : 'btn-outline-secondary'}`}
                      onClick={() => setSelectedDailyDay(day)}
                    >
                      {DAY_SHORT[day] || day} · {day}
                    </button>
                  ))}
                </div>
                {dailyTimeline.length === 0 ? (
                  <div className="p-4 text-center border rounded bg-light text-muted small">
                    No lessons scheduled on {selectedDailyDay}.
                    {canEditActiveDraft && (
                      <div className="mt-2">
                        <button type="button" className="btn btn-sm btn-primary" onClick={() => setLessonModal({ open: true, lesson: null, presetDay: selectedDailyDay, presetPeriod: 1 })}>
                          <Plus size={14} className="me-1" /> Schedule First Lesson
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="row g-2">
                    {dailyTimeline.map((entry, idx) => {
                      if (entry.kind === 'break') {
                        const b = entry.item;
                        return (
                          <div key={`brk-${b.id || idx}`} className="col-12">
                            <div className="d-flex align-items-center justify-content-between p-2 rounded border bg-light" style={{ borderStyle: 'dashed' }}>
                              <div className="d-flex align-items-center gap-2">
                                <Coffee size={16} className="text-secondary" />
                                <strong className="small">{b.break_name}</strong>
                                <span className="badge bg-secondary-subtle text-secondary text-uppercase" style={{ fontSize: '0.67rem' }}>{b.break_type}</span>
                                {b.description && <span className="small text-muted">· {b.description}</span>}
                              </div>
                              <span className="small fw-semibold text-muted">{entry.start} – {entry.end}</span>
                            </div>
                          </div>
                        );
                      }
                      if (entry.kind === 'empty-period') {
                        const col = entry.col;
                        return (
                          <div key={`empty-${col.periodNumber}`} className="col-md-6 col-xl-4">
                            <div className="p-3 rounded border bg-light h-100 d-flex flex-column justify-content-between" style={{ borderStyle: 'dashed' }}>
                              <div>
                                <div className="d-flex justify-content-between align-items-center mb-1">
                                  <span className="badge bg-white text-dark border">{col.label}</span>
                                  <span className="small text-muted fw-semibold">{entry.start} – {entry.end}</span>
                                </div>
                                <div className="text-muted small my-2">No subject scheduled for this period.</div>
                              </div>
                              {canEditActiveDraft && (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-primary align-self-start d-inline-flex align-items-center gap-1"
                                  onClick={() => setLessonModal({
                                    open: true,
                                    lesson: null,
                                    presetDay: selectedDailyDay,
                                    presetPeriod: col.periodNumber,
                                    presetStartTime: col.defaultStart || '',
                                    presetEndTime: col.defaultEnd || '',
                                  })}
                                >
                                  <Plus size={13} /> Add Lesson
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      }
                      const l = entry.item;
                      return (
                        <div key={l.id} className="col-md-6 col-xl-4">
                          <div
                            className={`p-3 rounded border h-100 ${subjectColorClass(l.subject_id, summary?.subjects)}`}
                            style={{ cursor: canEditActiveDraft ? 'pointer' : 'default' }}
                            onClick={() => canEditActiveDraft && setLessonModal({ open: true, lesson: l })}
                          >
                            <div className="d-flex justify-content-between align-items-start mb-1">
                              <span className="badge bg-white text-dark border">Period {l.period_number}</span>
                              <span className="small fw-bold">{entry.start} – {entry.end}</span>
                            </div>
                            <div className="fw-bold fs-6">{l.subjects?.name || 'Subject'}</div>
                            <div className="small mt-1">{l.school_users?.full_name || 'Assigned Teacher'}</div>
                            <div className="small opacity-75">
                              {l.classrooms?.name ? `Room: ${l.classrooms.name}` : 'No room'}
                              {l.notes ? ` · ${l.notes}` : ''}
                            </div>
                            {canEditActiveDraft && (
                              <div className="mt-2">
                                <span className="badge bg-white text-primary border" style={{ fontSize: '0.68rem' }}>
                                  <Pencil size={10} className="me-1" /> Edit
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Pure Teacher Full Schedule Hero when signed in directly as Teacher */}
      {isPureTeacher && (
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title">My Teaching Schedule & Workload</h2>
            <span className="ttm-status-pill ttm-status-published">Published Lessons</span>
          </div>
          <div className="ttm-card-body">
            <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
              <div className="d-flex gap-3 flex-wrap">
                <span className="badge bg-primary-subtle text-primary p-2">Total Lessons: <strong>{wl.totalLessons}</strong></span>
                <span className="badge bg-info-subtle text-info-emphasis p-2">Teaching Hours: <strong>{wl.totalHours}h</strong></span>
                <span className="badge bg-success-subtle text-success p-2">Classes Taught: <strong>{wl.classesCount}</strong></span>
                <span className="badge bg-secondary-subtle text-dark p-2">Teaching Days: <strong>{wl.daysCount}</strong></span>
              </div>
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setTeacherModalOpen(true)}>
                View Detailed Grid <ChevronRight size={14} />
              </button>
            </div>
            {(teacherPreview?.lessons || []).length === 0 ? (
              <div className="text-muted small py-3 text-center">You have no lessons assigned.</div>
            ) : (
              <div className="row g-2">
                {enabledDays.map((day) => {
                  const dayItems = (teacherPreview?.lessons || []).filter((l) => l.day_of_week === day);
                  return (
                    <div key={day} className="col-md-6 col-lg-4">
                      <div className="p-2 border rounded bg-light h-100">
                        <div className="fw-bold small border-bottom pb-1 mb-2 d-flex justify-content-between">
                          <span>{day}</span>
                          <span className="text-muted">{dayItems.length}</span>
                        </div>
                        {dayItems.length === 0 ? (
                          <div className="small text-muted text-center py-2">No lessons</div>
                        ) : (
                          dayItems.map((l) => (
                            <div key={l.id} className="p-2 mb-1 rounded bg-white border small">
                              <div className="fw-bold">{l.subjects?.name} <span className="text-muted">(P{l.period_number})</span></div>
                              <div>{l.classes?.name}{l.sections?.name ? ` (${l.sections.name})` : ''}</div>
                              <div className="text-muted" style={{ fontSize: '0.73rem' }}>{fmtTimeHHMM(l.start_time)}–{fmtTimeHHMM(l.end_time)}{l.classrooms?.name ? ` · ${l.classrooms.name}` : ''}</div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom 3-Column Section: Teacher Timetable | Download & Import Templates | Quick Actions */}
      <div className="ttm-bottom-grid">
        {/* Card 1: Teacher Timetable Summary Card */}
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title">Teacher Timetable</h2>
            {!isPureTeacher && (summary?.teachers?.length || 0) > 0 && (
              <select
                className="form-select form-select-sm"
                style={{ maxWidth: 165, fontSize: '0.74rem' }}
                value={previewTeacherId}
                onChange={(e) => setPreviewTeacherId(e.target.value)}
              >
                {summary.teachers.map((t) => <option key={t.id} value={t.id}>{t.full_name}</option>)}
              </select>
            )}
          </div>
          <div className="ttm-card-body justify-content-between">
            <div>
              <div className="ttm-teacher-head">
                <div className="ttm-teacher-prof">
                  <div className="ttm-teacher-avatar">
                    {previewTeacherObj?.avatar_url
                      ? <img src={previewTeacherObj.avatar_url} alt={previewTeacherObj.full_name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : initialsOf(previewTeacherObj?.full_name)}
                  </div>
                  <div className="min-width-0">
                    <div className="fw-bold text-truncate" style={{ fontSize: '0.93rem' }}>
                      {previewTeacherObj?.full_name || 'No teacher assigned'}
                    </div>
                    <div className="text-muted text-truncate" style={{ fontSize: '0.76rem' }}>
                      {wl.subjects?.length ? `${wl.subjects.slice(0, 2).map((s) => s.name || s).join(', ')} Teacher` : 'Teaching Workload'}
                    </div>
                  </div>
                </div>
                <div className="ttm-teacher-total-pill">
                  <div className="fw-bold" style={{ fontSize: '1.15rem', color: '#0b3c7c' }}>
                    {teacherPreviewLoading ? '…' : wl.totalLessons}
                  </div>
                  <div className="text-muted fw-semibold" style={{ fontSize: '0.7rem' }}>Total Lessons</div>
                </div>
              </div>

              <div className="ttm-teacher-stats">
                <div className="ttm-tstat ttm-kpi-blue">
                  <Clock size={16} className="text-primary flex-shrink-0" />
                  <div>
                    <div className="ttm-tstat-val">{wl.totalHours}h</div>
                    <div className="ttm-tstat-lbl">Teaching Hours</div>
                  </div>
                </div>
                <div className="ttm-tstat ttm-kpi-green">
                  <BookOpen size={16} className="text-success flex-shrink-0" />
                  <div>
                    <div className="ttm-tstat-val">{wl.classesCount}</div>
                    <div className="ttm-tstat-lbl">Classes</div>
                  </div>
                </div>
                <div className="ttm-tstat ttm-kpi-purple">
                  <Calendar size={16} style={{ color: '#6d28d9' }} className="flex-shrink-0" />
                  <div>
                    <div className="ttm-tstat-val">{wl.daysCount}</div>
                    <div className="ttm-tstat-lbl">Days</div>
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              className="ttm-btn-outline justify-content-center w-100"
              onClick={() => setTeacherModalOpen(true)}
            >
              View Full Schedule <ChevronRight size={15} />
            </button>
          </div>
        </div>

        {/* Card 2: Download & Import Templates */}
        {!isPureTeacher && (
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title">Download &amp; Import Templates</h2>
          </div>
          <div className="ttm-card-body">
            <div className="ttm-tpl-split">
              <div className="d-flex flex-column justify-content-between">
                <div className="ttm-tpl-tiles">
                  <button
                    type="button"
                    className={`ttm-tpl-tile ${templateFormat === 'xlsx' ? 'active' : ''}`}
                    onClick={() => setTemplateFormat('xlsx')}
                  >
                    <div className="ttm-tpl-badge" style={{ background: '#15803d' }}>X</div>
                    <div className="fw-bold" style={{ fontSize: '0.76rem' }}>Excel</div>
                    <div className="text-muted" style={{ fontSize: '0.69rem' }}>(.xlsx)</div>
                  </button>
                  <button
                    type="button"
                    className={`ttm-tpl-tile ${templateFormat === 'csv' ? 'active' : ''}`}
                    onClick={() => setTemplateFormat('csv')}
                  >
                    <div className="ttm-tpl-badge" style={{ background: '#2563eb' }}>CSV</div>
                    <div className="fw-bold" style={{ fontSize: '0.76rem' }}>CSV</div>
                    <div className="text-muted" style={{ fontSize: '0.69rem' }}>(.csv)</div>
                  </button>
                  <button
                    type="button"
                    className={`ttm-tpl-tile ${templateFormat === 'docx' ? 'active' : ''}`}
                    onClick={() => setTemplateFormat('docx')}
                  >
                    <div className="ttm-tpl-badge" style={{ background: '#1e40af' }}>W</div>
                    <div className="fw-bold" style={{ fontSize: '0.76rem' }}>Word</div>
                    <div className="text-muted" style={{ fontSize: '0.69rem' }}>(.docx)</div>
                  </button>
                </div>
                <button
                  type="button"
                  className="ttm-btn-primary justify-content-center w-100"
                  onClick={() => handleDownloadTemplate(templateFormat)}
                >
                  <Download size={14} /> Download Template
                </button>
              </div>

              <div className="d-flex flex-column justify-content-between">
                <input
                  ref={dropInputRef}
                  type="file"
                  accept=".xlsx,.xls,.csv,.docx"
                  className="d-none"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) openImportWithFile(f);
                    e.target.value = '';
                  }}
                />
                <div
                  className={`ttm-dropzone ${dragging ? 'dragging' : ''}`}
                  role="button"
                  tabIndex={0}
                  onClick={() => canManage ? dropInputRef.current?.click() : toast.info('Only authorized admins can import timetables.')}
                  onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    if (!canManage) return;
                    const f = e.dataTransfer?.files?.[0];
                    if (f) openImportWithFile(f);
                  }}
                >
                  <Upload size={26} className="text-primary mb-1" />
                  <div className="fw-semibold" style={{ fontSize: '0.78rem' }}>
                    {droppedFile ? droppedFile.name : 'Drag & drop file here or click to upload'}
                  </div>
                  <div className="text-muted" style={{ fontSize: '0.69rem' }}>Supports: XLSX, CSV, DOCX</div>
                </div>
                <button
                  type="button"
                  className="ttm-btn-primary justify-content-center w-100"
                  disabled={!canManage}
                  onClick={() => openImportWithFile(droppedFile)}
                >
                  <Upload size={14} /> Import File
                </button>
              </div>
            </div>
          </div>
        </div>
        )}

        {/* Card 3: Quick Actions */}
        <div className="ttm-card">
          <div className="ttm-navy-head">
            <h2 className="ttm-navy-title">Quick Actions</h2>
          </div>
          <div className="ttm-card-body">
            <div className="ttm-quick-list">
              <button
                type="button"
                className="ttm-quick-row"
                onClick={() => {
                  setViewMode('weekly');
                  document.getElementById('ttm-weekly-board')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
              >
                <span className="d-flex align-items-center gap-2">
                  <span className="ttm-quick-ico" style={{ background: '#fff7ed', color: '#d97706' }}><Calendar size={15} /></span>
                  View Class Timetable
                </span>
                <ChevronRight size={15} className="text-muted" />
              </button>

              <button
                type="button"
                className="ttm-quick-row"
                onClick={() => setTeacherModalOpen(true)}
              >
                <span className="d-flex align-items-center gap-2">
                  <span className="ttm-quick-ico" style={{ background: '#e0f2fe', color: '#0284c7' }}><Users size={15} /></span>
                  View Teacher Timetable
                </span>
                <ChevronRight size={15} className="text-muted" />
              </button>

              <button
                type="button"
                className="ttm-quick-row"
                disabled={!canExport}
                onClick={() => setExportModalOpen(true)}
              >
                <span className="d-flex align-items-center gap-2">
                  <span className="ttm-quick-ico" style={{ background: '#eff6ff', color: '#2563eb' }}><FileSpreadsheet size={15} /></span>
                  Export Timetable
                </span>
                <ChevronRight size={15} className="text-muted" />
              </button>

              <button
                type="button"
                className="ttm-quick-row"
                disabled={!canManage || !activeTt}
                onClick={() => setBreakModalOpen(true)}
              >
                <span className="d-flex align-items-center gap-2">
                  <span className="ttm-quick-ico" style={{ background: '#ffe4e6', color: '#e11d48' }}><Coffee size={15} /></span>
                  Manage Break Times
                </span>
                <ChevronRight size={15} className="text-muted" />
              </button>

              <button
                type="button"
                className="ttm-quick-row"
                disabled={!canManage || !activeTt}
                onClick={() => { setSettingsInitialTab('periods'); setSettingsModalOpen(true); }}
              >
                <span className="d-flex align-items-center gap-2">
                  <span className="ttm-quick-ico" style={{ background: '#dcfce7', color: '#16a34a' }}><Settings size={15} /></span>
                  Timetable Settings &amp; Periods
                </span>
                <ChevronRight size={15} className="text-muted" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Modals */}
      <LessonModal
        open={lessonModal.open}
        onClose={() => setLessonModal((s) => ({ ...s, open: false }))}
        timetable={activeTt}
        enabledDays={enabledDays}
        periodSlots={periodSlots}
        lesson={lessonModal.lesson}
        presetDay={lessonModal.presetDay}
        presetPeriod={lessonModal.presetPeriod}
        presetStartTime={lessonModal.presetStartTime}
        presetEndTime={lessonModal.presetEndTime}
        catalog={summary}
        lessons={lessons}
        breaks={breaks}
        canManageClassSubjects={canManageClassSubjects}
        onSaved={handleLessonSaved}
        onRefreshCatalog={() => summaryReq.refetch()}
      />

      <BreakModal
        open={breakModalOpen}
        onClose={() => setBreakModalOpen(false)}
        timetable={activeTt}
        breaks={breaks}
        enabledDays={enabledDays}
        onSaved={() => refreshAll({ silent: true })}
      />

      <TimetableSettingsModal
        open={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        timetable={activeTt}
        enabledDays={enabledDays}
        periodSlots={periodSlots}
        periodsPerDay={detail?.periodsPerDay || periodSlots.length || 6}
        lessons={lessons}
        breaks={breaks}
        versions={detail?.versions || []}
        auditLogs={detail?.auditLogs || []}
        initialTab={settingsInitialTab}
        onOpenBreaks={() => setBreakModalOpen(true)}
        onSaved={() => refreshAll({ silent: true })}
        onSelectTimetableId={(id) => setSelectedTimetableId(id)}
      />

      <ImportTimetableModal
        open={importModal.open}
        onClose={() => setImportModal({ open: false, file: null })}
        initialFile={importModal.file}
        onImported={(res) => {
          if (res?.timetable_ids?.[0]) setSelectedTimetableId(res.timetable_ids[0]);
          refreshAll();
        }}
      />

      <TeacherScheduleModal
        open={teacherModalOpen}
        onClose={() => setTeacherModalOpen(false)}
        initialTeacherId={previewTeacherId || profile?.userId}
        teachers={summary?.teachers || []}
        academicYearId={selectedYearFilter || summary?.settings?.academic_year_id || ''}
        canChooseTeacher={!isPureTeacher}
        canIncludeDraft={canManage}
      />

      <ExportTimetableModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        timetable={activeTt}
        teachers={summary?.teachers || []}
        defaultTeacherId={previewTeacherId || profile?.userId}
        enabledDays={enabledDays}
        academicYearId={selectedYearFilter || summary?.settings?.academic_year_id || ''}
        pureTeacher={isPureTeacher}
      />
    </div>
  );
}
