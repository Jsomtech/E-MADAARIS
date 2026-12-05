import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, ClipboardSignature, FileCheck2,
  Megaphone, Plus, RefreshCw, Send,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { apiPost } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { ConfirmDialog } from '../../components/ui/Modal.jsx';
import {
  PageHeader, StatCard, Spinner, ErrorState, EmptyState, dateOnly,
} from '../../components/ui/Basics.jsx';
import { ChartCard, DoughnutView } from '../../components/ui/Charts.jsx';
import { CompletionBar, SHEET_STATUS, SheetStatus } from '../../components/marks/MarksStatus.jsx';

/**
 * Examination officer home: workflow summary, examination readiness, recent marks
 * sheets and the separate publication action. Full monitoring and filtering lives
 * in Results Management.
 */
export default function ExamOfficerDashboard() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const [filters, setFilters] = useState({ examination_id: '', status: '' });
  const dashboard = useApi('/school/dashboard');
  const workflow = useApi('/examinations/workflow/admin/overview', filters,
    can('results.view') || can('results.manage') || can('results.approve') || can('results.publish') || can('examinations.manage'));
  const [publishing, setPublishing] = useState(null);
  const [busy, setBusy] = useState(false);

  if (dashboard.loading && !dashboard.data && workflow.loading && !workflow.data) {
    return <Spinner label={t('common.loading')} />;
  }
  if (dashboard.error && !workflow.data) {
    return <ErrorState error={dashboard.error} onRetry={dashboard.reload} />;
  }

  const summary = workflow.data?.summary || {};
  const sheets = workflow.data?.sheets || [];
  const exams = workflow.data?.examinations || [];
  const filterOptions = workflow.data?.filters || {};
  const pendingCount = summary.submitted ?? 0;
  const canPublish = can('results.publish');
  const recentSheets = sheets.slice(0, 8);
  const chartTotal = (summary.draft || 0) + (summary.submitted || 0) + (summary.correction_requested || 0)
    + (summary.approved || 0) + (summary.published || 0);

  const publish = async () => {
    if (!publishing) return;
    setBusy(true);
    try {
      await apiPost(`/examinations/${publishing.id}/publish`, {});
      toast.success(t('dashboards.published', { defaultValue: 'Results published' }));
      setPublishing(null);
      await Promise.all([workflow.refetch(), dashboard.reload()]);
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader
        title={t('dashboards.examOfficerHome', { defaultValue: 'Examinations overview' })}
        subtitle={`${dashboard.data?.school?.school_name || ''} · ${dashboard.data?.subscription?.plan?.name || dashboard.data?.subscription?.plan || ''}`}
        actions={(
          <>
            <Link to="/m/examinations" className="btn btn-sm btn-primary d-flex align-items-center gap-1">
              <Plus size={14} /> {t('modules.examinations')}
            </Link>
            <Link to="/m/results" className="btn btn-sm btn-outline-primary d-flex align-items-center gap-1">
              <FileCheck2 size={14} /> Results Management
            </Link>
          </>
        )}
      />

      <div className="row g-3 mb-1">
        <div className="col-6 col-lg-3">
          <StatCard label="Marks sheets" value={summary.total_expected ?? 0} icon={ClipboardSignature}
            hint={`${summary.total_sheets ?? 0} created`} />
        </div>
        <div className="col-6 col-lg-3">
          <StatCard label="Submitted" value={summary.submitted ?? 0} icon={Send} tone={pendingCount ? 'warn' : 'brand'}
            hint="Awaiting review" />
        </div>
        <div className="col-6 col-lg-3">
          <StatCard label="Corrections" value={summary.correction_requested ?? 0} icon={AlertTriangle}
            tone={summary.correction_requested ? 'warn' : 'neutral'} hint="Teacher action needed" />
        </div>
        <div className="col-6 col-lg-3">
          <StatCard label="Approved / published" value={(summary.approved ?? 0) + (summary.published ?? 0)}
            icon={CheckCircle2} tone="ok" hint={`${summary.published ?? 0} published`} />
        </div>
      </div>

      <div className="row g-3 mt-1">
        <div className="col-12 col-lg-4">
          <ChartCard title={t('dashboards.marksProgress', { defaultValue: 'Marks workflow' })}
            subtitle={`${summary.total_expected ?? 0} assigned sheets`}>
            {chartTotal === 0 && (
              <EmptyState title={t('common.none')} hint={t('dashboards.noMarksHint', { defaultValue: 'No marks sheets have been created yet.' })} />
            )}
            {chartTotal > 0 && (
              <DoughnutView
                labels={['Draft', 'Submitted', 'Corrections', 'Approved', 'Published']}
                data={[summary.draft || 0, summary.submitted || 0, summary.correction_requested || 0, summary.approved || 0, summary.published || 0]}
                height={220}
              />
            )}
            <div className="d-flex flex-wrap gap-2 small text-muted mt-2">
              <span>Draft: {summary.draft ?? 0}</span>
              <span>Submitted: {summary.submitted ?? 0}</span>
              <span>Corrections: {summary.correction_requested ?? 0}</span>
              <span>Approved: {summary.approved ?? 0}</span>
              <span>Published: {summary.published ?? 0}</span>
            </div>
          </ChartCard>
        </div>

        <div className="col-12 col-lg-8">
          <div className="card-soft p-3 h-100">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <div className="fw-semibold"><CalendarClock size={15} className="me-1" /> Examination readiness</div>
              <Link to="/m/results" className="small">Full monitoring</Link>
            </div>
            {workflow.error && <ErrorState error={workflow.error} onRetry={() => workflow.refetch()} />}
            {!workflow.error && exams.length === 0 && (
              <EmptyState title={t('common.none')} hint={t('dashboards.createExamHint', { defaultValue: 'Create an examination and assign its class/subject scopes to start collecting marks.' })} />
            )}
            {!workflow.error && exams.length > 0 && (
              <div className="table-responsive">
                <table className="table table-hover align-middle mb-0 small">
                  <thead className="bg-white">
                    <tr>
                      <th>Examination</th>
                      <th>Sheets</th>
                      <th>Approved</th>
                      <th>Pending</th>
                      <th>Status</th>
                      <th className="text-end">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exams.map((exam) => (
                      <tr key={exam.id}>
                        <td className="fw-semibold">{exam.name}</td>
                        <td className="tabular-nums">{exam.total_sheets}</td>
                        <td className="tabular-nums text-success">{exam.approved + exam.published}</td>
                        <td className="tabular-nums">{exam.pending + exam.submitted}</td>
                        <td><SheetStatus status={exam.status || 'draft'} /></td>
                        <td className="text-end">
                          {canPublish && exam.ready_to_publish ? (
                            <button className="btn btn-sm btn-dark" onClick={() => setPublishing(exam)}>
                              <Megaphone size={13} className="me-1" /> Publish
                            </button>
                          ) : (
                            <Link className="btn btn-sm btn-outline-secondary" to={`/m/results?examination_id=${exam.id}`}>
                              Review <ArrowRight size={13} />
                            </Link>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="card-soft p-3 mt-3">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
          <div>
            <div className="fw-semibold"><FileCheck2 size={15} className="me-1" /> Recent marks sheets</div>
            <div className="marks-muted-small">Filter quickly here or open Results Management for year, class, section, subject and teacher filters.</div>
          </div>
          <div className="d-flex flex-wrap align-items-center gap-2">
            <select className="form-select form-select-sm" style={{ width: 190 }} value={filters.examination_id}
              onChange={(event) => setFilters((current) => ({ ...current, examination_id: event.target.value }))}>
              <option value="">All examinations</option>
              {(filterOptions.examinations || []).map((exam) => <option key={exam.id} value={exam.id}>{exam.name}</option>)}
            </select>
            <select className="form-select form-select-sm" style={{ width: 170 }} value={filters.status}
              onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}>
              <option value="">All statuses</option>
              {Object.entries(SHEET_STATUS).map(([value, meta]) => <option key={value} value={value}>{meta.label}</option>)}
            </select>
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => workflow.refetch()} disabled={workflow.loading}>
              <RefreshCw size={14} className={workflow.loading ? 'animate-spin' : ''} /> Refresh
            </button>
            <Link to="/m/results" className="btn btn-sm btn-outline-primary">Open Results Management</Link>
          </div>
        </div>

        {workflow.loading && !workflow.data ? <Spinner label="Loading marks sheets…" /> : recentSheets.length === 0 ? (
          <EmptyState title="No marks sheets match these filters" hint="Adjust the filters or create an examination scope." />
        ) : (
          <div className="table-responsive">
            <table className="table table-hover align-middle mb-0 small">
              <thead>
                <tr>
                  <th>Examination</th>
                  <th>Teacher</th>
                  <th>Class / Section</th>
                  <th>Subject</th>
                  <th>Completion</th>
                  <th>Submitted</th>
                  <th>Status</th>
                  <th className="text-end">Action</th>
                </tr>
              </thead>
              <tbody>
                {recentSheets.map((sheet) => (
                  <tr key={sheet.id}>
                    <td className="fw-semibold">{sheet.examination_name}</td>
                    <td>{sheet.teacher_name || <span className="text-muted">Unassigned</span>}</td>
                    <td>{sheet.class_name || 'Class'}{sheet.section_name ? ` · ${sheet.section_name}` : ''}</td>
                    <td>{sheet.subject_name || 'Subject'}</td>
                    <td>
                      <div className="d-flex align-items-center gap-2">
                        <CompletionBar value={sheet.completion_percent} />
                        <span className="text-muted tabular-nums">{sheet.completion_percent || 0}%</span>
                      </div>
                    </td>
                    <td className="text-muted">{sheet.submitted_at ? dateOnly(sheet.submitted_at) : '—'}</td>
                    <td><SheetStatus status={sheet.status} /></td>
                    <td className="text-end">
                      <Link className="btn btn-sm btn-outline-secondary" to={`/m/results?sheet=${sheet.id}`}>
                        Review <ArrowRight size={13} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(publishing)}
        danger={false}
        title={t('dashboards.publishConfirm', { defaultValue: 'Publish this examination?' })}
        message={`${publishing?.name || publishing?.id || ''} — ${publishing?.ready_to_publish
          ? 'Every marks sheet is approved. Publishing makes results visible to students and parents.'
          : 'Some marks sheets are not approved yet; publication will be refused until they are reviewed.'}`}
        confirmLabel={t('dashboards.publish', { defaultValue: 'Publish results' })}
        busy={busy}
        onConfirm={publish}
        onClose={() => { if (!busy) setPublishing(null); }}
      />
    </>
  );
}
