/**
 * Fee Management Page
 *
 * Shows the three key figures:
 * 1) Total Revenue
 * 2) Pending Fees
 * 3) Overdue Fees
 *
 * And a primary action to "Record Fee for Month":
 * - Select Month
 * - Select Class
 * - View all students in that class
 * - Filter by Not Paid / Paid / All
 * - Record fees individually or in batch
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  AlertTriangle,
  BadgeCheck,
  CalendarCheck,
  CalendarDays,
  CircleDollarSign,
  Clock,
  Download,
  GraduationCap,
  RefreshCw,
  Search,
  Undo2,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import {
  EmptyState,
  ErrorState,
  PageHeader,
  Spinner,
  StatCard,
  StatusBadge,
  dateOnly,
  money,
} from '../../components/ui/Basics.jsx';
import { Modal } from '../../components/ui/Modal.jsx';

const METHODS = ['cash', 'mobile_money', 'bank', 'other'];
const TABS = [
  { key: 'unpaid', label: 'Not paid yet', tone: 'danger' },
  { key: 'paid', label: 'Paid fees', tone: 'ok' },
  { key: 'all', label: 'All students', tone: 'neutral' },
];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const monthNow = () => new Date().toISOString().slice(0, 7);
const pad2 = (n) => String(n).padStart(2, '0');
const MONTH_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const isMonthKey = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value || ''));
const toMonthKey = (year, num) => `${String(year).padStart(4, '0')}-${pad2(num)}`;

const MONTHLY_FILE = 'supabase/migrations/0021_monthly_fees.sql';
const isMigrationGap = (error) => /0021_monthly_fees\.sql/.test(String(error?.message || ''));

export default function FeeManagementPage({ query = {} }) {
  const { t, i18n } = useTranslation();
  const { can, profile } = useAuth();

  const [recordingOpen, setRecordingOpen] = useState(Boolean(query.class_id || query.month || query.record));
  const [month, setMonth] = useState(isMonthKey(query.month) ? query.month : monthNow());
  const year = Number(month.slice(0, 4));
  const monthNum = Number(month.slice(5, 7));
  const [classId, setClassId] = useState(query.class_id || '');
  const [tab, setTab] = useState('unpaid');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState([]);
  const [feeDraft, setFeeDraft] = useState('');
  const [feeSaving, setFeeSaving] = useState(false);
  const [paying, setPaying] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('cash');
  const [payReference, setPayReference] = useState('');
  const [payBusy, setPayBusy] = useState(false);
  const [undoing, setUndoing] = useState(null);
  const [undoReason, setUndoReason] = useState('');
  const [undoBusy, setUndoBusy] = useState(false);

  const allowed = Boolean(can('finance.view'));
  const canRecord = Boolean(can('finance.create'));
  const canUndo = Boolean(can('finance.approve'));

  // 1. Overview data: Total Revenue, Pending Fees, Overdue Fees
  const overview = useApi(allowed ? '/finance/monthly/overview' : null, {}, allowed);
  const overviewData = overview.data || {};

  // 2. Class & student register data for selected month
  const register = useApi(
    allowed && recordingOpen ? '/finance/monthly' : null,
    { month, class_id: classId || undefined },
    allowed && recordingOpen
  );
  const registerData = register.data || {};
  const classes = registerData.classes || [];
  const rows = registerData.students || [];
  const summary = registerData.summary || {};
  const currency = overviewData.currency || summary.currency || profile?.school?.currency || 'SOS';
  const fee = registerData.monthly_fee;

  const monthLabel = (value) => {
    if (!isMonthKey(value)) return value || '—';
    const num = Number(value.slice(5, 7));
    const fallback = new Date(`${value}-01T00:00:00`).toLocaleDateString(i18n.language, { month: 'long' });
    return `${t(`months.${num}`, { defaultValue: fallback })} ${value.slice(0, 4)}`;
  };

  const yearOptions = useMemo(() => {
    const nowYear = new Date().getFullYear();
    const all = new Set([nowYear, year]);
    for (let y = nowYear; y > nowYear - 6; y -= 1) all.add(y);
    return [...all].filter((y) => y >= 2000 && y <= 2100).sort((a, b) => b - a);
  }, [year]);

  useEffect(() => {
    setPicked([]);
  }, [month, classId, tab]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (tab === 'unpaid' && r.status !== 'unpaid' && r.status !== 'partial') return false;
      if (tab === 'paid' && r.status !== 'paid') return false;
      if (term && !`${r.full_name || ''} ${r.admission_number || ''}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [rows, tab, search]);

  const countOf = (key) => (key === 'all' ? rows.length : rows.filter((r) => (key === 'paid' ? r.status === 'paid' : r.status !== 'paid')).length);

  const reloadAll = () => {
    overview.reload();
    if (recordingOpen) register.reload();
  };

  const openPay = (student) => {
    setPaying(student ? { kind: 'one', students: [student] } : { kind: 'many', students: rows.filter((r) => picked.includes(r.id)) });
    setPayAmount('');
    setPayMethod('cash');
    setPayReference('');
  };
  const closePay = () => setPaying(null);

  const pay = async () => {
    if (!paying) return;
    const ids = paying.students.map((s) => s.id);
    if (!ids.length) return;
    if (paying.kind === 'one' && !(Number(payAmount) > 0) && paying.students[0].amount_due == null) {
      toast.error(t('modules.feeAmountNeeded', { defaultValue: 'Set the monthly fee for this class, or type the amount being paid.' }));
      return;
    }
    setPayBusy(true);
    try {
      const body = await apiPost('/finance/monthly/collect', {
        class_id: classId,
        month,
        student_ids: ids,
        ...(payAmount ? { amount: round2(payAmount) } : {}),
        payment_method: payMethod,
        ...(payReference.trim() ? { provider_reference: payReference.trim() } : {}),
      });
      const out = body.data || {};
      const skippedNote = out.skipped ? ` · ${t('modules.alreadyRecordedCount', { defaultValue: '{{count}} already recorded', count: out.skipped })}` : '';
      toast.success(
        `${t('modules.feesRecorded', { defaultValue: 'Recorded for' })} ${out.recorded || 0} ${t('modules.learners', { defaultValue: 'learner(s)' })} · ${monthLabel(month)}${skippedNote}`
      );
      closePay();
      register.reload();
      overview.reload();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setPayBusy(false);
    }
  };

  const saveFee = async () => {
    const value = Number(feeDraft);
    if (!classId) return;
    if (!Number.isFinite(value) || value < 0) {
      toast.error(t('modules.feeAmountInvalid', { defaultValue: 'Enter the monthly fee as an amount of money.' }));
      return;
    }
    setFeeSaving(true);
    try {
      await apiPost('/finance/monthly/fee', { class_id: classId, amount: round2(value), currency });
      toast.success(t('modules.monthlyFeeSaved', { defaultValue: 'Monthly fee saved for this class' }));
      setFeeDraft('');
      register.reload();
      overview.reload();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setFeeSaving(false);
    }
  };

  const undo = async () => {
    if (!undoing?.payment) return;
    if (undoReason.trim().length < 3) {
      toast.error(t('modules.reverseReasonNeeded', { defaultValue: 'Say why the payment is being removed.' }));
      return;
    }
    setUndoBusy(true);
    try {
      await apiPost(`/finance/payments/${undoing.payment.id}/reverse`, { reason: undoReason.trim() });
      toast.success(t('modules.paymentRemoved', { defaultValue: 'Payment removed — the learner is back on the list to pay.' }));
      setUndoing(null);
      setUndoReason('');
      register.reload();
      overview.reload();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setUndoBusy(false);
    }
  };

  const exportCsv = () => {
    const head = ['Name', 'Admission number', 'Section', 'Fee', 'Paid', 'Status', 'Reference', 'Paid on'];
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [head.map(cell).join(',')];
    for (const r of visible) {
      lines.push([
        r.full_name,
        r.admission_number,
        r.section,
        r.amount_due ?? '',
        r.paid_amount,
        r.status,
        r.payment?.transaction_reference || '',
        r.payment?.paid_at || '',
      ].map(cell).join(','));
    }
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fees-${month}-${(registerData.class_name || 'class').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const gapOrError = (error, reload) => (
    isMigrationGap(error) ? (
      <div className="card-soft p-4">
        <div className="d-flex gap-3 align-items-start">
          <div className="stat-icon tone-warn flex-shrink-0"><CalendarDays size={20} /></div>
          <div className="min-width-0">
            <div className="fw-semibold">{t('modules.monthlyMigrationTitle', { defaultValue: 'The monthly register is not switched on yet' })}</div>
            <div className="small text-muted mt-1">
              {t('modules.monthlyMigrationHint', {
                defaultValue: 'Your school database is missing the table this screen reads. On the platform database, run {{file}} in the SQL editor once, then press Retry here.',
                file: MONTHLY_FILE,
              })}
            </div>
            <div className="small font-monospace text-muted mt-2">{MONTHLY_FILE}</div>
            <button type="button" className="btn btn-sm btn-outline-primary mt-3" onClick={reload}>{t('common.retry', { defaultValue: 'Retry' })}</button>
          </div>
        </div>
      </div>
    ) : (
      <ErrorState error={error} onRetry={reload} />
    )
  );

  return (
    <>
      <PageHeader
        title={t('modules.fee-management', { defaultValue: 'Fee Management' })}
        subtitle={t('modules.feeManagementHint', {
          defaultValue: 'View total revenue, pending and overdue fees, and record fee payments for any month and class.',
        })}
        actions={(
          <div className="d-flex align-items-center gap-2">
            {recordingOpen && visible.length > 0 && (
              <button type="button" className="btn btn-outline-secondary btn-sm d-flex align-items-center gap-1" onClick={exportCsv}>
                <Download size={14} /> {t('common.export')}
              </button>
            )}
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm d-flex align-items-center gap-1"
              onClick={reloadAll}
              title={t('common.refresh')}
            >
              <RefreshCw size={14} /> {t('common.refresh')}
            </button>
            <button
              type="button"
              className={`btn btn-sm d-flex align-items-center gap-1 ${recordingOpen ? 'btn-outline-secondary' : 'btn-primary'}`}
              onClick={() => setRecordingOpen((open) => !open)}
            >
              {recordingOpen ? <X size={14} /> : <CalendarCheck size={14} />}
              {recordingOpen
                ? t('common.close', { defaultValue: 'Close' })
                : t('modules.recordFeeForMonth', { defaultValue: 'Record Fee for Month' })}
            </button>
          </div>
        )}
      />

      {!allowed && (
        <div className="alert alert-warning small">
          {t('modules.noFinanceView', { defaultValue: 'Your role cannot read fee management (finance.view), so there is nothing to show.' })}
        </div>
      )}

      {allowed && (
        <>
          {/* Top Stat Cards: Total Revenue, Pending Fees, Overdue Fees */}
          {overview.error ? (
            gapOrError(overview.error, overview.reload)
          ) : (
            <div className="row g-3 mb-4">
              <div className="col-12 col-md-4">
                <StatCard
                  label={t('modules.totalRevenue', { defaultValue: 'Total Revenue' })}
                  value={overview.loading && !overview.data ? '…' : money(overviewData.revenue ?? 0, currency)}
                  icon={CircleDollarSign}
                  tone="brand"
                  hint={t('modules.totalRevenueHint', { defaultValue: 'Total fees collected to date' })}
                />
              </div>
              <div className="col-12 col-md-4">
                <StatCard
                  label={t('modules.pendingFees', { defaultValue: 'Pending Fees' })}
                  value={overview.loading && !overview.data ? '…' : money(overviewData.pending ?? 0, currency)}
                  icon={Clock}
                  tone={(overviewData.pending ?? 0) > 0 ? 'warn' : 'ok'}
                  hint={t('modules.pendingFeesHint', { defaultValue: 'Owed for the current month' })}
                />
              </div>
              <div className="col-12 col-md-4">
                <StatCard
                  label={t('modules.overdueFees', { defaultValue: 'Overdue Fees' })}
                  value={overview.loading && !overview.data ? '…' : money(overviewData.overdue ?? 0, currency)}
                  icon={AlertTriangle}
                  tone={(overviewData.overdue ?? 0) > 0 ? 'danger' : 'ok'}
                  hint={t('modules.overdueFeesHint', { defaultValue: 'Unpaid from earlier months' })}
                />
              </div>
            </div>
          )}

          {/* Primary Action Button Banner (when recorder is not expanded) */}
          {!recordingOpen && (
            <div className="card-soft p-5 text-center my-3">
              <div className="stat-icon tone-brand mx-auto mb-3" style={{ width: 56, height: 56 }}>
                <CalendarCheck size={28} />
              </div>
              <h4 className="fw-bold mb-2">{t('modules.feeManagementTitle', { defaultValue: 'Record Monthly Fees' })}</h4>
              <p className="text-muted small mx-auto mb-4" style={{ maxWidth: 520 }}>
                {t('modules.recordFeePrompt', {
                  defaultValue: 'Select the month and class to view learners, see who has paid or not paid, and record fee payments.',
                })}
              </p>
              <button
                type="button"
                className="btn btn-primary btn-lg d-inline-flex align-items-center gap-2 shadow-sm px-4"
                onClick={() => setRecordingOpen(true)}
              >
                <CalendarCheck size={20} />
                <span>{t('modules.recordFeeForMonth', { defaultValue: 'Record Fee for Month' })}</span>
              </button>
            </div>
          )}

          {/* Expanded Recording Workspace: Select Month, Select Class, Student Register & Filters */}
          {recordingOpen && (
            <div className="card-soft p-3 mb-4 border border-primary-subtle">
              <div className="d-flex align-items-center justify-content-between pb-3 mb-3 border-bottom">
                <div className="d-flex align-items-center gap-2">
                  <div className="stat-icon tone-brand flex-shrink-0"><CalendarCheck size={18} /></div>
                  <div>
                    <div className="fw-semibold">{t('modules.recordFeeForMonth', { defaultValue: 'Record Fee for Month' })}</div>
                    <div className="small text-muted">{monthLabel(month)}{classId ? ` · ${registerData.class_name || ''}` : ''}</div>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-secondary d-flex align-items-center gap-1"
                  onClick={() => setRecordingOpen(false)}
                >
                  <X size={14} /> {t('common.close', { defaultValue: 'Close' })}
                </button>
              </div>

              {/* Selector Bar: Month and Class */}
              <div className="row g-3 align-items-end mb-3">
                <div className="col-12 col-md-5">
                  <label className="form-label small fw-semibold d-flex align-items-center gap-1" htmlFor="fee-month">
                    <CalendarDays size={14} /> {t('modules.monthToRecord', { defaultValue: 'Month being recorded' })}
                  </label>
                  <div className="d-flex gap-2">
                    <select
                      id="fee-month"
                      className="form-select"
                      value={monthNum}
                      onChange={(e) => setMonth(toMonthKey(year, Number(e.target.value)))}
                    >
                      {MONTH_NUMBERS.map((n) => (
                        <option key={n} value={n}>
                          {t(`months.${n}`, { defaultValue: new Date(2026, n - 1, 1).toLocaleDateString(i18n.language, { month: 'long' }) })}
                        </option>
                      ))}
                    </select>
                    <select
                      className="form-select"
                      style={{ maxWidth: 130 }}
                      value={year}
                      aria-label={t('modules.year', { defaultValue: 'Year' })}
                      onChange={(e) => setMonth(toMonthKey(Number(e.target.value), monthNum))}
                    >
                      {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                </div>

                <div className="col-12 col-md-4">
                  <label className="form-label small fw-semibold d-flex align-items-center gap-1" htmlFor="fee-class">
                    <GraduationCap size={14} /> {t('modules.classToRecord', { defaultValue: 'Class' })}
                  </label>
                  <select
                    id="fee-class"
                    className="form-select"
                    value={classId}
                    disabled={!classes.length}
                    onChange={(e) => setClassId(e.target.value)}
                  >
                    <option value="">
                      {classes.length ? t('modules.chooseClass', { defaultValue: 'Choose a class' }) : t('modules.noClassesYet', { defaultValue: 'No classes in the school yet' })}
                    </option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{c.monthly_fee != null ? ` · ${money(c.monthly_fee, c.currency || currency)}` : ` · ${t('modules.feeNotSet', { defaultValue: 'no monthly fee set' })}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="col-12 col-md-3">
                  <div className="text-muted small fw-semibold d-flex align-items-center gap-1">
                    <CircleDollarSign size={14} /> {t('modules.classMonthlyFee', { defaultValue: 'Monthly fee' })}
                  </div>
                  {!classId ? (
                    <div className="small text-muted">—</div>
                  ) : fee == null ? (
                    <div className="small text-danger">{t('modules.feeMissingShort', { defaultValue: 'No fee set for this class yet' })}</div>
                  ) : (
                    <div className="fs-5 fw-semibold tabular-nums text-primary">{money(fee, currency)}</div>
                  )}
                </div>
              </div>

              {/* Set/Update Monthly Fee for selected class */}
              {classId && (
                <div className="d-flex flex-wrap align-items-center gap-2 mb-3 pt-2 border-top">
                  <span className="small text-muted">{t('modules.changeFeeLabel', { defaultValue: 'Change monthly fee for this class' })}:</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    className="form-control form-control-sm"
                    style={{ maxWidth: 160 }}
                    placeholder={fee == null ? '0.00' : String(fee)}
                    value={feeDraft}
                    aria-label={t('modules.monthlyFee', { defaultValue: 'Monthly fee' })}
                    onChange={(e) => setFeeDraft(e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-outline-primary btn-sm"
                    onClick={saveFee}
                    disabled={feeSaving || !canRecord || !feeDraft}
                  >
                    {feeSaving ? '…' : t('common.save')}
                  </button>
                  {!canRecord && (
                    <span className="small text-muted">{t('modules.needFinanceCreate', { defaultValue: 'Your role can read fees but not change them.' })}</span>
                  )}
                </div>
              )}

              {/* Register Table & Filters */}
              {register.error ? (
                gapOrError(register.error, register.reload)
              ) : !classId ? (
                <div className="bg-white rounded p-4 text-center border">
                  <EmptyState
                    icon={Users}
                    title={t('modules.pickClassFirst', { defaultValue: 'Choose a class' })}
                    hint={t('modules.pickClassFirstHint', { defaultValue: 'Pick a month and class to view students, see paid and unpaid fees, and record payments.' })}
                  />
                </div>
              ) : register.loading && !register.data ? (
                <div className="p-4 text-center"><Spinner label={t('common.loading')} /></div>
              ) : (
                <>
                  {!registerData.fee_configured && (
                    <div className="alert alert-warning small mb-3">
                      {t('modules.feeMissingHint', {
                        defaultValue: 'This class has no monthly fee yet. Set the fee above, or type an amount each time you record a payment.',
                      })}
                    </div>
                  )}

                  {/* Class mini-summary */}
                  <div className="row g-2 mb-3">
                    <div className="col-6 col-lg-3">
                      <StatCard label={t('modules.learnersInClass', { defaultValue: 'Learners' })} value={summary.students ?? 0} icon={Users} />
                    </div>
                    <div className="col-6 col-lg-3">
                      <StatCard
                        label={t('modules.notPaidYet', { defaultValue: 'Not paid yet' })}
                        value={(summary.unpaid ?? 0) + (summary.partial ?? 0)}
                        icon={Wallet}
                        tone={((summary.unpaid ?? 0) + (summary.partial ?? 0)) > 0 ? 'danger' : 'ok'}
                      />
                    </div>
                    <div className="col-6 col-lg-3">
                      <StatCard
                        label={t('modules.paidThisMonth', { defaultValue: 'Paid' })}
                        value={summary.paid ?? 0}
                        icon={BadgeCheck}
                        tone="ok"
                      />
                    </div>
                    <div className="col-6 col-lg-3">
                      <StatCard
                        label={t('modules.collectedThisMonth', { defaultValue: 'Collected' })}
                        value={money(summary.collected, currency)}
                        tone="brand"
                        hint={summary.expected != null ? `${t('modules.expected', { defaultValue: 'Expected' })} ${money(summary.expected, currency)}` : undefined}
                      />
                    </div>
                  </div>

                  {/* Filter Pills: Not Paid / Paid / All + Search */}
                  <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
                    <div className="nav nav-pills gap-1">
                      {TABS.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          className={`nav-link btn-sm ${tab === item.key ? 'active' : ''}`}
                          onClick={() => setTab(item.key)}
                        >
                          {t(`modules.tab.${item.key}`, { defaultValue: item.label })}
                          <span className={`badge ms-2 ${tab === item.key ? 'text-bg-light' : 'text-bg-secondary'}`}>
                            {countOf(item.key)}
                          </span>
                        </button>
                      ))}
                    </div>

                    <div className="position-relative" style={{ minWidth: 220, maxWidth: 300 }}>
                      <input
                        className="form-control form-control-sm ps-4"
                        value={search}
                        placeholder={t('modules.searchInClass', { defaultValue: 'Find a student...' })}
                        onChange={(e) => setSearch(e.target.value)}
                        aria-label={t('common.search')}
                      />
                      <Search size={14} className="position-absolute top-50 start-0 translate-middle-y ms-2 text-muted" />
                    </div>
                  </div>

                  {/* Batch Selection Action Bar */}
                  {tab === 'unpaid' && canRecord && visible.length > 0 && (
                    <div className="d-flex flex-wrap align-items-center gap-2 mb-2 p-2 bg-light rounded border">
                      <span className="small text-muted me-1">{t('modules.selectManyHint', { defaultValue: 'Tick students to record fees in one batch:' })}</span>
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setPicked(visible.map((r) => r.id))}>
                        {t('modules.selectAll', { defaultValue: 'Select all' })}
                      </button>
                      <button type="button" className="btn btn-outline-secondary btn-sm" onClick={() => setPicked([])}>
                        {t('modules.clearSelection', { defaultValue: 'Clear' })}
                      </button>
                      {picked.length > 0 && (
                        <button type="button" className="btn btn-primary btn-sm d-flex align-items-center gap-1 ms-auto" onClick={() => openPay(null)}>
                          <BadgeCheck size={14} /> {t('modules.recordSelected', { defaultValue: 'Record {{count}} student(s)', count: picked.length })}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Student Table */}
                  <div className="card-soft overflow-hidden border">
                    <div className="table-responsive">
                      <table className="table table-sm align-middle mb-0">
                        <thead className="table-light">
                          <tr>
                            {tab === 'unpaid' && canRecord && <th style={{ width: 38 }} aria-label={t('modules.select')} />}
                            <th>{t('transfers.fullName', { defaultValue: 'Student' })}</th>
                            <th>{t('transfers.section', { defaultValue: 'Section' })}</th>
                            <th className="text-end">{t('modules.feeThisMonth', { defaultValue: 'Fee' })}</th>
                            <th className="text-end">{t('modules.paidShort', { defaultValue: 'Paid' })}</th>
                            <th>{t('common.status')}</th>
                            <th className="text-end">{t('modules.action', { defaultValue: 'Action / Receipt' })}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {visible.map((r) => (
                            <tr key={r.id}>
                              {tab === 'unpaid' && canRecord && (
                                <td>
                                  <input
                                    className="form-check-input"
                                    type="checkbox"
                                    checked={picked.includes(r.id)}
                                    onChange={() => setPicked((prev) => (prev.includes(r.id) ? prev.filter((x) => x !== r.id) : [...prev, r.id]))}
                                    aria-label={`${t('modules.select')} ${r.full_name || ''}`}
                                  />
                                </td>
                              )}
                              <td className="small">
                                <div className="fw-semibold">{r.full_name || '—'}</div>
                                <div className="text-muted">{r.admission_number || ''}</div>
                              </td>
                              <td className="small text-muted">{r.section || '—'}</td>
                              <td className="text-end tabular-nums small">{r.amount_due == null ? '—' : money(r.amount_due, currency)}</td>
                              <td className="text-end tabular-nums small fw-semibold">{money(r.paid_amount, currency)}</td>
                              <td><StatusBadge value={r.status} /></td>
                              <td className="text-end small">
                                {r.payment ? (
                                  <span className="text-muted">
                                    <span className="font-monospace">{r.payment.transaction_reference}</span> · {dateOnly(r.payment.paid_at)}
                                    {canUndo && (
                                      <button
                                        type="button"
                                        className="btn btn-link btn-sm text-danger p-0 ms-2 border-0"
                                        onClick={() => { setUndoing(r); setUndoReason(''); }}
                                        title={t('modules.undo', { defaultValue: 'Undo payment' })}
                                      >
                                        <Undo2 size={13} /> {t('modules.undo', { defaultValue: 'Undo' })}
                                      </button>
                                    )}
                                  </span>
                                ) : (
                                  canRecord && (
                                    <button
                                      type="button"
                                      className="btn btn-outline-primary btn-sm"
                                      onClick={() => openPay(r)}
                                      disabled={!classId}
                                    >
                                      {t('modules.recordFee', { defaultValue: 'Record fee' })}
                                    </button>
                                  )
                                )}
                              </td>
                            </tr>
                          ))}
                          {!visible.length && (
                            <tr>
                              <td colSpan={tab === 'unpaid' && canRecord ? 7 : 6} className="py-4">
                                <EmptyState
                                  title={
                                    tab === 'unpaid'
                                      ? t('modules.everyonePaid', { defaultValue: 'Everyone in this class has paid for {{month}}', month: monthLabel(month) })
                                      : tab === 'paid'
                                        ? t('modules.nonePaidYet', { defaultValue: 'No payment has been recorded for {{month}} yet', month: monthLabel(month) })
                                        : search
                                          ? t('modules.noLearnerMatch', { defaultValue: 'No student matches that name' })
                                          : t('modules.noActiveLearners', { defaultValue: 'This class has no active students.' })
                                  }
                                  hint={!rows.length ? t('modules.noActiveLearnersHint', { defaultValue: 'Add active students under Students first.' }) : undefined}
                                />
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </>
      )}

      {/* Record Fee Payment Modal */}
      <Modal
        open={Boolean(paying)}
        size="sm"
        icon={CircleDollarSign}
        title={paying?.kind === 'many'
          ? t('modules.recordManyTitle', { defaultValue: 'Record {{count}} students', count: paying?.students.length || 0 })
          : t('modules.recordOneTitle', { defaultValue: 'Record a fee payment' })}
        subtitle={`${monthLabel(month)} · ${registerData.class_name || ''}`}
        onClose={closePay}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={closePay}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-primary" onClick={pay} disabled={payBusy}>
              {payBusy ? '…' : t('modules.confirmRecord', { defaultValue: 'Confirm and issue receipt' })}
            </button>
          </>
        )}
      >
        {paying?.kind === 'one' && (
          <div className="mb-3 small p-2 bg-light rounded border">
            <div className="fw-semibold">{paying.students[0].full_name}</div>
            <div className="text-muted">
              {t('modules.owesLabel', { defaultValue: 'Still owed this month' })}:{' '}
              <span className="fw-semibold text-danger tabular-nums">
                {money(paying.students[0].amount_due == null ? 0 : Math.max(0, paying.students[0].amount_due - paying.students[0].paid_amount), currency)}
              </span>
            </div>
          </div>
        )}
        {paying?.kind === 'many' && (
          <div className="alert alert-light border small mb-3" style={{ maxHeight: 120, overflowY: 'auto' }}>
            <div className="fw-semibold mb-1">{t('modules.selectedStudents', { defaultValue: 'Selected students:' })}</div>
            {paying.students.map((s) => s.full_name).join(', ')}
          </div>
        )}
        <div className="row g-2">
          <div className="col-12">
            <label className="form-label small fw-semibold" htmlFor="fee-amount">{t('modules.amountPaid', { defaultValue: 'Amount paid' })}</label>
            <input
              id="fee-amount"
              type="number"
              min="0"
              step="any"
              inputMode="decimal"
              className="form-control"
              value={payAmount}
              placeholder={fee == null ? '0.00' : t('modules.fullFeePlaceholder', { defaultValue: 'Leave blank for the full monthly fee ({{fee}})', fee: money(fee, currency) })}
              onChange={(e) => setPayAmount(e.target.value)}
            />
            <div className="form-text small">{t('modules.amountBlankNote', { defaultValue: 'Blank means the fee that is still owing, per student.' })}</div>
          </div>
          <div className="col-12">
            <label className="form-label small fw-semibold" htmlFor="fee-method">{t('modules.paymentMethod', { defaultValue: 'Payment method' })}</label>
            <select id="fee-method" className="form-select" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              {METHODS.map((m) => <option key={m} value={m}>{t(`paymentMethods.${m}`, { defaultValue: m.replace('_', ' ') })}</option>)}
            </select>
          </div>
          <div className="col-12">
            <label className="form-label small fw-semibold" htmlFor="fee-ref">{t('modules.providerReference', { defaultValue: 'Reference (optional)' })}</label>
            <input
              id="fee-ref"
              className="form-control"
              value={payReference}
              onChange={(e) => setPayReference(e.target.value)}
              placeholder={t('modules.providerReferencePlaceholder', { defaultValue: 'Mobile money / bank slip no.' })}
            />
          </div>
        </div>
        <div className="small text-muted mt-3">
          {t('modules.receiptNote', { defaultValue: 'Each student gets a receipt number, and the payment is stamped with {{month}}.', month: monthLabel(month) })}
        </div>
      </Modal>

      {/* Undo Payment Modal */}
      <Modal
        open={Boolean(undoing)}
        size="sm"
        icon={Undo2}
        title={t('modules.undoTitle', { defaultValue: 'Remove this payment' })}
        subtitle={undoing ? `${undoing.full_name} · ${undoing.payment?.transaction_reference || ''}` : ''}
        onClose={() => setUndoing(null)}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setUndoing(null)}>{t('common.cancel')}</button>
            <button type="button" className="btn btn-danger" onClick={undo} disabled={undoBusy}>
              {undoBusy ? '…' : t('modules.confirmUndo', { defaultValue: 'Remove payment' })}
            </button>
          </>
        )}
      >
        <div className="small text-muted mb-2">
          {t('modules.undoHint', { defaultValue: 'The student goes back to the list of learners who still have to pay for {{month}}.', month: monthLabel(month) })}
        </div>
        <label className="form-label small fw-semibold" htmlFor="undo-reason">{t('modules.reason', { defaultValue: 'Why?' })}</label>
        <input
          id="undo-reason"
          className="form-control"
          value={undoReason}
          onChange={(e) => setUndoReason(e.target.value)}
          placeholder={t('modules.undoReasonPlaceholder', { defaultValue: 'Paid twice / wrong learner / cash returned' })}
        />
      </Modal>
    </>
  );
}

