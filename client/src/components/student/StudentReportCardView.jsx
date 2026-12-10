/**
 * Student Results & Official Report Card Portal (/m/report-card for student role).
 * Keeps parent & admin workflows intact in ReportCardPage.jsx.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Award, BookOpen, CheckCircle2, GraduationCap, Medal, Printer, RefreshCw, Sparkles, Trophy,
} from 'lucide-react';
import { apiGet } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { EmptyState, Spinner } from '../ui/Basics.jsx';
import {
  StudentBreadcrumb, StudentHeroBanner, StudentKpiStrip, StudentProgressDonut,
  hexToRgba, useStudentBrand,
} from './StudentPortalPrimitives.jsx';

const pct = (obtained, maximum) => (Number(maximum) > 0 ? Math.round((Number(obtained) / Number(maximum)) * 1000) / 10 : null);

export default function StudentReportCardView({ query = {} }) {
  const { t } = useTranslation();
  const { profile, can } = useAuth();
  const { brandColor } = useStudentBrand();

  const [examinationId, setExaminationId] = useState(query.examination_id || '');
  const [card, setCard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const mayView = can('results.view') || can('marks.view');
  const examinations = useApi('/examinations', { pageSize: 200 });
  const myChildren = useApi('/school/me/students', undefined, true);
  const student = (myChildren.data || [])[0] || null;
  const studentId = student?.id || '';

  const publishedExams = useMemo(
    () => (examinations.data || []).filter((e) => e.status === 'published').map((e) => ({ id: e.id, name: e.name || e.title, term: e.term || '' })),
    [examinations.data],
  );

  // Default cleanly to first published exam if none selected yet
  useEffect(() => {
    if (!examinationId && publishedExams.length > 0) {
      setExaminationId(publishedExams[0].id);
    }
  }, [examinationId, publishedExams]);

  const load = useCallback(async () => {
    if (!examinationId || !studentId) {
      setCard(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const body = await apiGet('/examinations/report-card', { examination_id: examinationId, student_id: studentId });
      setCard(body.data || null);
    } catch (err) {
      setCard(null);
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [examinationId, studentId]);

  useEffect(() => { load(); }, [load]);

  const examName = publishedExams.find((e) => e.id === examinationId)?.name || card?.examination?.name || '';

  const kpis = [
    {
      label: t('modules.overallPercent', { defaultValue: 'Overall Average' }),
      value: card?.percent != null ? `${card.percent}%` : '—',
      sub: examName || 'Exam average',
      icon: Trophy,
      color: brandColor,
      tint: hexToRgba(brandColor, 0.08),
      iconBg: hexToRgba(brandColor, 0.16),
      spark: 'M0,29 C30,25 58,18 84,13 C110,8 126,6 140,5',
    },
    {
      label: t('modules.grade', { defaultValue: 'Final Grade' }),
      value: card?.grade || '—',
      sub: 'Official band',
      icon: Award,
      color: '#16a34a',
      tint: '#ecfdf5',
      iconBg: '#dcfce7',
      spark: 'M0,28 C28,22 54,19 80,14 C106,10 124,8 140,6',
    },
    {
      label: t('modules.classRank', { defaultValue: 'Class Rank' }),
      value: card?.class_rank ? `#${card.class_rank}${card.class_size ? ` / ${card.class_size}` : ''}` : '—',
      sub: card?.class_name || student?.classes?.name || 'Class position',
      icon: Medal,
      color: '#d97706',
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      spark: 'M0,24 C28,22 54,24 80,16 C106,10 124,13 140,9',
    },
    {
      label: t('modules.totalScore', { defaultValue: 'Total Score' }),
      value: card ? `${card.total_obtained ?? 0} / ${card.total_maximum ?? 0}` : '—',
      sub: `${(card?.subjects || []).length} subjects`,
      icon: BookOpen,
      color: '#2563eb',
      tint: '#eff6ff',
      iconBg: '#dbeafe',
      spark: 'M0,26 C26,22 52,18 78,20 C104,22 124,10 140,12',
    },
  ];

  return (
    <div className="d-grid gap-3">
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          .rc-print, .rc-print * { visibility: visible !important; }
          .rc-print { position: absolute !important; inset: 0 auto auto 0 !important; width: 100% !important; border: 0 !important; box-shadow: none !important; }
          .rc-no-print { display: none !important; }
        }
      `}</style>

      <StudentBreadcrumb current={t('modules.results', { defaultValue: 'Results & Approvals' })} />

      <div className="rc-no-print">
        <StudentHeroBanner
          icon={Award}
          title={t('modules.studentResultsTitle', { defaultValue: 'Results & Report Card' })}
          subtitle={t('modules.reportCardHint', { defaultValue: 'Verified examination grades, subject percentages, class rank, and printable transcript from approved marks.' })}
          badge={student?.admission_number ? `ID: ${student.admission_number}` : undefined}
          chips={[
            student?.full_name ? { label: student.full_name, icon: GraduationCap } : null,
            (card?.class_name || student?.classes?.name) ? { label: card?.class_name || student.classes.name, icon: CheckCircle2, color: '#16a34a' } : null,
          ].filter(Boolean)}
          brandColor={brandColor}
          actions={(
            <div className="d-flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
                onClick={load}
                disabled={!examinationId || !studentId || loading}
              >
                <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                <span>{t('common.refresh', { defaultValue: 'Refresh' })}</span>
              </button>
              {card && (
                <button
                  type="button"
                  className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
                  style={{ background: brandColor }}
                  onClick={() => window.print()}
                >
                  <Printer size={14} />
                  <span>{t('modules.print', { defaultValue: 'Print Report Card' })}</span>
                </button>
              )}
            </div>
          )}
        />
      </div>

      {/* Examination Picker Pills */}
      <div className="bg-white rounded-4 border p-2 px-3 shadow-xs rc-no-print d-flex flex-wrap align-items-center justify-content-between gap-2">
        <div className="d-flex flex-wrap align-items-center gap-1">
          {publishedExams.length === 0 ? (
            <span className="small text-muted py-1">
              {examinations.loading ? t('common.loading') : t('modules.noPublishedExams', { defaultValue: 'No published examinations available yet.' })}
            </span>
          ) : (
            publishedExams.map((ex) => {
              const active = ex.id === examinationId;
              return (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => setExaminationId(ex.id)}
                  className={`btn btn-sm rounded-3 px-3 py-2 fw-semibold ${active ? 'text-white' : 'btn-light border-0 bg-transparent text-dark'}`}
                  style={active ? { background: brandColor } : undefined}
                >
                  {ex.name}
                </button>
              );
            })
          )}
        </div>
        <span className="small text-muted d-none d-md-inline">
          <CheckCircle2 size={13} className="text-success me-1" />
          {t('modules.publishedOnlyNote', { defaultValue: 'Only published & approved examination results appear here.' })}
        </span>
      </div>

      {!mayView && (
        <div className="alert alert-warning rounded-4 small mb-0">
          {t('modules.noResultsPermission', { defaultValue: 'You do not have permission to view results.' })}
        </div>
      )}

      {card && <div className="rc-no-print"><StudentKpiStrip items={kpis} idPrefix="src" /></div>}

      {!examinationId || !studentId ? (
        <div className="bg-white rounded-4 border p-4 shadow-xs">
          <EmptyState
            icon={GraduationCap}
            title={publishedExams.length ? t('modules.pickExamination', { defaultValue: 'Select a published examination above' }) : t('modules.noPublishedExams', { defaultValue: 'No published examinations yet' })}
            hint={t('modules.notPublishedHint', { defaultValue: 'Results become available once teachers enter marks and the administration approves and publishes the exam.' })}
          />
        </div>
      ) : loading ? (
        <div className="bg-white rounded-4 border p-4 shadow-xs"><Spinner label={t('common.loading')} /></div>
      ) : error ? (
        <div className={`alert ${error?.status === 403 ? 'alert-info' : 'alert-warning'} rounded-4`}>
          <div className="fw-semibold">
            {error?.status === 403
              ? t('modules.notPublishedYet', { defaultValue: 'Results are not published yet' })
              : t('modules.reportCardFailed', { defaultValue: 'Could not load this report card' })}
          </div>
          <div className="small mt-1">{error.message}</div>
        </div>
      ) : card ? (
        <>
          {/* Performance Visual Strip */}
          <div className="row g-3 g-lg-4 align-items-stretch rc-no-print">
            <div className="col-12 col-xl-8">
              <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs h-100">
                <div className="d-flex align-items-center justify-content-between gap-2 mb-3">
                  <div className="fw-bold text-dark d-flex align-items-center gap-2">
                    <Sparkles size={16} style={{ color: brandColor }} />
                    <span>{t('modules.subjectBreakdown', { defaultValue: 'Subject Performance Breakdown' })}</span>
                  </div>
                  <span className="small text-muted">{(card.subjects || []).length} subjects</span>
                </div>

                {(card.subjects || []).length === 0 ? (
                  <EmptyState title={t('modules.noMarksOnCard', { defaultValue: 'No approved marks recorded for this examination yet' })} />
                ) : (
                  <div className="d-grid gap-3">
                    {card.subjects.map((s, idx) => {
                      const ratio = pct(s.obtained, s.maximum) ?? 0;
                      const barColor = ratio >= 80 ? '#16a34a' : ratio >= 60 ? brandColor : ratio >= 45 ? '#d97706' : '#dc2626';
                      return (
                        <div key={`${s.name || 'sub'}-${idx}`}>
                          <div className="d-flex justify-content-between align-items-center small mb-1">
                            <span className="fw-semibold text-dark">{s.name || `Subject ${idx + 1}`}</span>
                            <span className="tabular-nums">
                              <strong>{s.obtained}</strong> / {s.maximum} <span className="text-muted">({ratio}%)</span>
                            </span>
                          </div>
                          <div className="progress" style={{ height: 8, background: '#f1f5f9' }}>
                            <div className="progress-bar rounded-pill" style={{ width: `${Math.min(100, ratio)}%`, background: barColor }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <div className="col-12 col-xl-4">
              <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs h-100 d-flex flex-column justify-content-between">
                <div>
                  <div className="fw-bold text-dark mb-3 d-flex align-items-center gap-2">
                    <Trophy size={16} style={{ color: brandColor }} />
                    <span>{t('modules.approvalSummary', { defaultValue: 'Approval & Standing' })}</span>
                  </div>
                  <div className="d-flex align-items-center gap-3 mb-3">
                    <StudentProgressDonut percentage={card.percent ?? 0} color={brandColor} label="Average" />
                    <div className="small d-grid gap-1">
                      <div>
                        <span className="text-muted">Grade: </span>
                        <strong className="text-dark fs-6">{card.grade || '—'}</strong>
                      </div>
                      <div>
                        <span className="text-muted">Rank: </span>
                        <strong className="text-dark">{card.class_rank ? `${card.class_rank} of ${card.class_size || '—'}` : '—'}</strong>
                      </div>
                      <div>
                        <span className="badge bg-success-subtle text-success border border-success-subtle">
                          Approved & Published
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
                <div className="rounded-3 bg-light-subtle border p-2 px-3 small">
                  <div className="text-muted mb-1" style={{ fontSize: 11 }}>{t('modules.remark', { defaultValue: 'Teacher Remark' })}</div>
                  <div className="fw-semibold text-dark">{card.remark || t('modules.noRemark', { defaultValue: 'Verified academic result.' })}</div>
                </div>
              </div>
            </div>
          </div>

          {/* Official Printable Report Card Transcript */}
          <div className="bg-white rounded-4 border rc-print p-4 shadow-xs">
            <div className="d-flex justify-content-between align-items-start border-bottom pb-3 mb-3">
              <div>
                <div className="h5 mb-0 fw-bold">{profile?.school?.school_name || 'E-MADAARIS'}</div>
                <div className="small text-muted">{profile?.school?.motto || profile?.school?.address || ''}</div>
              </div>
              <div className="text-end">
                <div className="fw-bold" style={{ color: brandColor }}>{t('modules.reportCardTitle', { defaultValue: 'OFFICIAL REPORT CARD' })}</div>
                <div className="small text-muted text-uppercase">{card.examination?.status || ''}</div>
              </div>
            </div>

            <div className="row g-2 mb-3 small">
              <div className="col-6 col-md-3">
                <div className="text-muted">{t('modules.examination', { defaultValue: 'Examination' })}</div>
                <div className="fw-semibold">{card.examination?.name || examName}</div>
              </div>
              <div className="col-6 col-md-3">
                <div className="text-muted">{t('modules.student', { defaultValue: 'Student' })}</div>
                <div className="fw-semibold">{student?.full_name || card.student_id}</div>
              </div>
              <div className="col-6 col-md-3">
                <div className="text-muted">{t('modules.class', { defaultValue: 'Class' })}</div>
                <div className="fw-semibold">{card.class_name || student?.classes?.name || '—'}</div>
              </div>
              <div className="col-6 col-md-3">
                <div className="text-muted">{t('modules.generated', { defaultValue: 'Generated' })}</div>
                <div className="fw-semibold">{new Date().toLocaleDateString()}</div>
              </div>
            </div>

            <div className="table-responsive mb-3">
              <table className="table table-bordered align-middle mb-0 small">
                <thead className="bg-light">
                  <tr>
                    <th>{t('modules.subject', { defaultValue: 'Subject' })}</th>
                    <th className="text-end">{t('modules.obtainedShort', { defaultValue: 'Obtained' })}</th>
                    <th className="text-end">{t('modules.maximumShort', { defaultValue: 'Maximum' })}</th>
                    <th className="text-end">%</th>
                  </tr>
                </thead>
                <tbody>
                  {(card.subjects || []).map((s, i) => (
                    <tr key={`${s.name || 'subject'}-${i}`}>
                      <td className="fw-medium">{s.name || `Subject ${i + 1}`}</td>
                      <td className="text-end tabular-nums">{s.obtained}</td>
                      <td className="text-end tabular-nums">{s.maximum}</td>
                      <td className="text-end tabular-nums fw-semibold">{pct(s.obtained, s.maximum) ?? '—'}%</td>
                    </tr>
                  ))}
                  {!card.subjects?.length && (
                    <tr><td colSpan={4} className="text-center text-muted py-3">{t('modules.noMarksOnCard', { defaultValue: 'No approved marks found' })}</td></tr>
                  )}
                </tbody>
                <tfoot className="fw-bold bg-light-subtle">
                  <tr>
                    <td>{t('common.total')}</td>
                    <td className="text-end tabular-nums">{card.total_obtained}</td>
                    <td className="text-end tabular-nums">{card.total_maximum}</td>
                    <td className="text-end tabular-nums">{card.percent ?? '—'}%</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="small text-muted rc-no-print">
              {t('modules.reportCardFootnote', { defaultValue: 'Generated from approved & published marks in E-MADAARIS.' })}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
