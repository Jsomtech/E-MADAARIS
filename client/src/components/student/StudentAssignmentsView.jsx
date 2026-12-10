/**
 * Student Assignments Portal (/m/assignments for student role).
 * Teacher & admin modules remain untouched in AssignmentsModulePage.jsx.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Award, BookOpen, Calendar, CheckCircle2, ClipboardList, Clock, ExternalLink,
  FileText, Paperclip, RefreshCw, Search, Sparkles,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { EmptyState, ErrorState, Spinner, StatusBadge, dateOnly } from '../ui/Basics.jsx';
import {
  StudentBreadcrumb, StudentHeroBanner, StudentKpiStrip, hexToRgba, useStudentBrand,
} from './StudentPortalPrimitives.jsx';

function dueLabel(dueDate) {
  if (!dueDate) return null;
  const target = new Date(dueDate);
  if (Number.isNaN(target.getTime())) return null;
  const diffDays = Math.ceil((target.getTime() - Date.now()) / 86_400_000);
  if (diffDays < 0) return { text: `${Math.abs(diffDays)}d overdue`, tone: 'danger' };
  if (diffDays === 0) return { text: 'Due today', tone: 'warning' };
  if (diffDays <= 3) return { text: `Due in ${diffDays}d`, tone: 'warning' };
  return { text: `Due ${dateOnly(dueDate)}`, tone: 'info' };
}

export default function StudentAssignmentsView() {
  const { t } = useTranslation();
  const { brandColor } = useStudentBrand();

  const [tab, setTab] = useState('all'); // all | open | closed
  const [subjectFilter, setSubjectFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');

  const assignmentsReq = useApi('/assignments', { pageSize: 100 });
  const submissionsReq = useApi('/assignment-submissions', { pageSize: 200 });
  const gradesReq = useApi('/assignment-grades', { pageSize: 200 });

  const assignments = useMemo(() => assignmentsReq.data || [], [assignmentsReq.data]);
  const submissions = useMemo(() => submissionsReq.data || [], [submissionsReq.data]);
  const grades = useMemo(() => gradesReq.data || [], [gradesReq.data]);

  const submissionByAssignment = useMemo(() => {
    const map = new Map();
    for (const s of submissions) map.set(s.assignment_id, s);
    return map;
  }, [submissions]);

  const gradeByAssignment = useMemo(() => {
    const map = new Map();
    for (const g of grades) {
      const aId = g.assignment_id || g.assignment_submissions?.assignment_id;
      if (aId) map.set(aId, g);
    }
    return map;
  }, [grades]);

  const subjectOptions = useMemo(() => {
    const map = new Map();
    for (const a of assignments) {
      if (a.subject_id && a.subjects?.name) map.set(a.subject_id, a.subjects.name);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [assignments]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assignments.filter((a) => {
      if (tab !== 'all' && a.status !== tab) return false;
      if (subjectFilter && a.subject_id !== subjectFilter) return false;
      if (q) {
        const hay = `${a.title || ''} ${a.instructions || ''} ${a.subjects?.name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [assignments, tab, subjectFilter, search]);

  useEffect(() => {
    if (!filtered.length) {
      setSelectedId('');
      return;
    }
    if (!selectedId || !filtered.some((a) => a.id === selectedId)) {
      setSelectedId(filtered[0].id);
    }
  }, [filtered, selectedId]);

  const active = useMemo(() => filtered.find((a) => a.id === selectedId) || null, [filtered, selectedId]);
  const attachmentsReq = useApi(
    active?.id ? '/assignment-attachments' : null,
    active?.id ? { assignment_id: active.id, pageSize: 50 } : undefined,
    Boolean(active?.id),
  );
  const activeAttachments = attachmentsReq.data || [];
  const activeSub = active ? submissionByAssignment.get(active.id) : null;
  const activeGrade = active ? (activeSub?.assignment_grades?.[0] || gradeByAssignment.get(active.id)) : null;

  const openCount = assignments.filter((a) => a.status === 'open').length;
  const closedCount = assignments.filter((a) => a.status === 'closed').length;

  const kpis = [
    {
      label: t('modules.totalAssignments', { defaultValue: 'Total Assignments' }),
      value: assignments.length,
      sub: `${subjectOptions.length} subjects`,
      icon: ClipboardList,
      color: '#2563eb',
      tint: '#eff6ff',
      iconBg: '#dbeafe',
      spark: 'M0,26 C26,22 52,18 78,20 C104,22 124,10 140,12',
    },
    {
      label: t('modules.openAssignments', { defaultValue: 'Open Tasks' }),
      value: openCount,
      sub: 'Active homework',
      icon: Clock,
      color: '#d97706',
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      spark: 'M0,24 C28,22 54,24 80,16 C106,10 124,13 140,9',
    },
    {
      label: t('modules.submittedWork', { defaultValue: 'Submitted' }),
      value: submissions.length,
      sub: 'Handed in',
      icon: CheckCircle2,
      color: '#16a34a',
      tint: '#ecfdf5',
      iconBg: '#dcfce7',
      spark: 'M0,28 C28,22 54,19 80,14 C106,10 124,8 140,6',
    },
    {
      label: t('modules.gradedWork', { defaultValue: 'Graded' }),
      value: grades.length,
      sub: `${closedCount} closed`,
      icon: Award,
      color: brandColor,
      tint: hexToRgba(brandColor, 0.08),
      iconBg: hexToRgba(brandColor, 0.16),
      spark: 'M0,29 C30,25 58,18 84,13 C110,8 126,6 140,5',
    },
  ];

  const reloadAll = () => {
    assignmentsReq.reload();
    submissionsReq.reload();
    gradesReq.reload();
  };

  return (
    <div className="d-grid gap-3">
      <StudentBreadcrumb current={t('modules.assignments', { defaultValue: 'Assignments' })} />

      <StudentHeroBanner
        icon={ClipboardList}
        title={t('modules.myAssignmentsTitle', { defaultValue: 'My Assignments & Homework' })}
        subtitle={t('modules.myAssignmentsSub', { defaultValue: 'Review class instructions, check due dates, download handouts, and read teacher marks & feedback.' })}
        badge={`${openCount} open`}
        brandColor={brandColor}
        actions={(
          <button
            type="button"
            className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2"
            onClick={reloadAll}
          >
            <RefreshCw size={14} className={assignmentsReq.loading ? 'animate-spin' : ''} />
            <span>{t('common.refresh', { defaultValue: 'Refresh' })}</span>
          </button>
        )}
      />

      <StudentKpiStrip items={kpis} loading={assignmentsReq.loading && !assignments.length} idPrefix="sas" />

      {/* Filter Strip */}
      <div className="bg-white rounded-4 border p-2 px-3 shadow-xs d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div className="d-flex flex-wrap gap-1">
          {[
            ['all', `All (${assignments.length})`],
            ['open', `Open (${openCount})`],
            ['closed', `Closed (${closedCount})`],
          ].map(([key, lbl]) => {
            const on = tab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`btn btn-sm rounded-3 px-3 py-2 fw-semibold ${on ? 'text-white' : 'btn-light border-0 bg-transparent text-dark'}`}
                style={on ? { background: brandColor } : undefined}
              >
                {lbl}
              </button>
            );
          })}
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          <div className="input-group input-group-sm" style={{ width: 210 }}>
            <span className="input-group-text bg-light border-end-0 text-muted"><Search size={13} /></span>
            <input
              type="text"
              className="form-control border-start-0"
              placeholder="Search assignments..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {subjectOptions.length > 0 && (
            <select className="form-select form-select-sm" style={{ width: 170 }} value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)}>
              <option value="">All Subjects</option>
              {subjectOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
        </div>
      </div>

      {assignmentsReq.error ? (
        <ErrorState error={assignmentsReq.error} onRetry={reloadAll} />
      ) : assignmentsReq.loading && !assignments.length ? (
        <div className="bg-white rounded-4 border p-4 shadow-xs"><Spinner label={t('common.loading')} /></div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-4 border p-4 shadow-xs">
          <EmptyState
            icon={ClipboardList}
            title={t('modules.noAssignmentsFound', { defaultValue: 'No assignments match this filter' })}
            hint={t('modules.noAssignmentsHint', { defaultValue: 'Assignments published by your teachers for your class appear here automatically.' })}
          />
        </div>
      ) : (
        <div className="row g-3 g-lg-4 align-items-start">
          {/* Left: Assignment Cards List */}
          <div className="col-12 col-xl-7 d-grid gap-2">
            {filtered.map((item) => {
              const isSelected = active?.id === item.id;
              const sub = submissionByAssignment.get(item.id);
              const grade = sub?.assignment_grades?.[0] || gradeByAssignment.get(item.id);
              const badge = dueLabel(item.due_date);

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className="text-start bg-white rounded-4 border p-3 shadow-xs w-100"
                  style={{
                    borderColor: isSelected ? brandColor : undefined,
                    boxShadow: isSelected ? `0 0 0 2px ${hexToRgba(brandColor, 0.16)}` : undefined,
                  }}
                >
                  <div className="d-flex align-items-start justify-content-between gap-2 mb-1">
                    <div className="d-flex align-items-center gap-2 min-width-0">
                      <span
                        className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                        style={{ width: 38, height: 38, background: hexToRgba(brandColor, 0.12), color: brandColor }}
                      >
                        <BookOpen size={18} />
                      </span>
                      <div className="min-width-0">
                        <div className="fw-bold text-dark text-truncate">{item.title}</div>
                        <div className="small text-muted">
                          {item.subjects?.name || 'General'} · {item.classes?.name || 'Class'} · Max {item.maximum_marks ?? 100} pts
                        </div>
                      </div>
                    </div>
                    <div className="d-flex align-items-center gap-1 flex-shrink-0">
                      {grade && <span className="badge bg-success-subtle text-success border border-success-subtle">{grade.marks} / {item.maximum_marks ?? 100}</span>}
                      <StatusBadge value={item.status} />
                    </div>
                  </div>

                  {item.instructions && (
                    <div className="small text-muted mt-2" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {item.instructions}
                    </div>
                  )}

                  <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mt-2 pt-2 border-top small">
                    <span className="text-muted d-inline-flex align-items-center gap-1">
                      <Calendar size={13} />
                      {badge ? badge.text : 'No deadline set'}
                    </span>
                    <span className="fw-semibold" style={{ color: sub ? '#16a34a' : brandColor }}>
                      {sub ? 'Submitted ✓' : 'View instructions →'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right: Selected Assignment Inspector */}
          <div className="col-12 col-xl-5">
            {active && (
              <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs sticky-top" style={{ top: '1rem' }}>
                <div className="d-flex align-items-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
                  <div className="min-width-0">
                    <span className="badge rounded-pill mb-1" style={{ background: hexToRgba(brandColor, 0.12), color: brandColor }}>
                      {active.subjects?.name || 'Subject'}
                    </span>
                    <h2 className="h5 fw-bold text-dark mb-0">{active.title}</h2>
                  </div>
                  <StatusBadge value={active.status} />
                </div>

                <div className="row g-2 small mb-3">
                  <div className="col-6">
                    <div className="rounded-3 bg-light-subtle border p-2">
                      <div className="text-muted" style={{ fontSize: 11 }}>Due Date</div>
                      <div className="fw-bold text-dark">{active.due_date ? dateOnly(active.due_date) : '—'}</div>
                    </div>
                  </div>
                  <div className="col-6">
                    <div className="rounded-3 bg-light-subtle border p-2">
                      <div className="text-muted" style={{ fontSize: 11 }}>Maximum Marks</div>
                      <div className="fw-bold text-dark">{active.maximum_marks ?? 100} points</div>
                    </div>
                  </div>
                </div>

                <div className="mb-3">
                  <div className="small fw-bold text-muted text-uppercase mb-1">Instructions</div>
                  <div className="small text-dark p-3 rounded-3 bg-light-subtle border" style={{ whiteSpace: 'pre-line', minHeight: 84 }}>
                    {active.instructions || 'No additional written instructions provided by teacher.'}
                  </div>
                </div>

                {/* Teacher Attachments */}
                <div className="mb-3">
                  <div className="small fw-bold text-muted text-uppercase mb-1 d-flex align-items-center gap-1">
                    <Paperclip size={12} /> Attachments
                  </div>
                  {attachmentsReq.loading ? (
                    <div className="small text-muted">Checking attachments…</div>
                  ) : activeAttachments.length === 0 ? (
                    <div className="small text-muted">No files attached.</div>
                  ) : (
                    <div className="d-grid gap-1">
                      {activeAttachments.map((att) => (
                        <a
                          key={att.id}
                          href={att.file_path}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-sm btn-light border rounded-3 d-flex align-items-center justify-content-between text-decoration-none text-dark"
                        >
                          <span className="d-inline-flex align-items-center gap-2 text-truncate">
                            <FileText size={14} style={{ color: brandColor }} />
                            <span className="text-truncate">{att.file_name || 'Open attachment'}</span>
                          </span>
                          <ExternalLink size={13} className="text-muted flex-shrink-0" />
                        </a>
                      ))}
                    </div>
                  )}
                </div>

                {/* Submission & Grade Status */}
                <div className="rounded-3 border p-3" style={{ background: activeGrade ? '#ecfdf5' : hexToRgba(brandColor, 0.05) }}>
                  <div className="small fw-bold text-dark d-flex align-items-center gap-2 mb-1">
                    <Sparkles size={14} style={{ color: activeGrade ? '#16a34a' : brandColor }} />
                    <span>{activeGrade ? 'Graded Result' : activeSub ? 'Submission Recorded' : 'Submission Status'}</span>
                  </div>
                  {activeGrade ? (
                    <div className="small">
                      <div className="fw-bold text-success fs-6">{activeGrade.marks} / {active.maximum_marks ?? 100} marks</div>
                      {activeGrade.feedback && <div className="text-dark mt-1">Feedback: “{activeGrade.feedback}”</div>}
                    </div>
                  ) : activeSub ? (
                    <div className="small text-muted">
                      Your work has been recorded{activeSub.is_late ? ' (submitted after deadline)' : ''}. Awaiting teacher grading.
                    </div>
                  ) : (
                    <div className="small text-muted">
                      Not marked as submitted yet. Follow your teacher&apos;s classroom submission instructions before {active.due_date ? dateOnly(active.due_date) : 'the deadline'}.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
