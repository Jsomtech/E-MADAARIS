// Unified Fee Management & Fee Record Workspace: KPI sparklines, Overview charts (Collection Trend,
// Fee by Class, Student Fee Status), Fee Record screen, Monthly Register, Fee Structure, Discounts & Reports.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  AlertCircle, BadgeCheck, BarChart3, CalendarCheck, CalendarDays,
  CheckCircle2, CircleDollarSign, CreditCard, Download, FileSpreadsheet,
  GraduationCap, Info, Layers, Loader2, MoreHorizontal, Percent, Plus,
  RefreshCw, Search, Settings, Undo2, Users, Wallet, X,
} from 'lucide-react';
import { apiDelete, apiPost, downloadFile } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import {
  EmptyState, ErrorState, PageHeader, Spinner, StatCard, StatusBadge, dateOnly, money,
} from '../../components/ui/Basics.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import FeeRecordView from './FeeRecordView.jsx';

const METHODS = ['cash', 'mobile_money', 'bank', 'other'];
const MONTH_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const DONUT_COLORS = ['#2563eb', '#16a34a', '#d97706', '#7c3aed', '#0891b2'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const monthNow = () => new Date().toISOString().slice(0, 7);
const pad2 = (n) => String(n).padStart(2, '0');
const isMonthKey = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ''));
const toMonthKey = (y, m) => `${String(y).padStart(4, '0')}-${pad2(m)}`;
const isMigrationGap = (error) => /0021_monthly_fees\.sql/.test(String(error?.message || ''));

function initialsOf(name) {
  return String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

function formatMethod(m) {
  switch (m) {
    case 'mobile_money': return 'Mobile Money';
    case 'bank': return 'Bank Transfer';
    case 'cash': return 'Cash';
    default: return String(m || 'Other').replace('_', ' ');
  }
}

function Spark({ idPrefix, color, path }) {
  const gradId = `${idPrefix}-${color.replace('#', '')}`;
  return (
    <svg className="adm-sparkline" viewBox="0 0 140 34" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.25" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${path} L140,34 L0,34 Z`} fill={`url(#${gradId})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

// ── Responsive SVG Dual-Line Collection Trend Chart ────────────────────────────
function CollectionLineChart({ series = [], currency }) {
  if (!series.length) {
    return <EmptyState title="No monthly data yet" />;
  }
  const w = 520;
  const h = 190;
  const padL = 48;
  const padR = 16;
  const padT = 14;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const maxVal = Math.max(
    1,
    ...series.flatMap((d) => [Number(d.collected || 0), Number(d.outstanding || 0)]),
  );

  const toX = (idx) => padL + (series.length <= 1 ? plotW / 2 : (idx / (series.length - 1)) * plotW);
  const toY = (val) => padT + plotH - (Number(val || 0) / maxVal) * plotH;

  const colPoints = series.map((d, i) => [toX(i), toY(d.collected)]);
  const outPoints = series.map((d, i) => [toX(i), toY(d.outstanding)]);
  const colPath = colPoints.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const outPath = outPoints.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const areaPath = `${colPath} L${colPoints[colPoints.length - 1][0].toFixed(1)},${(padT + plotH).toFixed(1)} L${colPoints[0][0].toFixed(1)},${(padT + plotH).toFixed(1)} Z`;

  const yTicks = [0, 0.33, 0.66, 1].map((r) => ({
    y: padT + plotH - r * plotH,
    label: money(Math.round(maxVal * r), currency).replace(/\.\d+$/, ''),
  }));

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-100" style={{ height: 210 }} role="img" aria-label="Fee collection overview chart">
      <defs>
        <linearGradient id="feeColGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2563eb" stopOpacity="0.18" />
          <stop offset="100%" stopColor="#2563eb" stopOpacity="0" />
        </linearGradient>
      </defs>
      {yTicks.map((tk, i) => (
        <g key={i}>
          <line x1={padL} y1={tk.y} x2={w - padR} y2={tk.y} stroke="#e2e8f0" strokeDasharray="3 3" />
          <text x={padL - 6} y={tk.y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">{tk.label}</text>
        </g>
      ))}
      <path d={areaPath} fill="url(#feeColGrad)" />
      <path d={colPath} fill="none" stroke="#2563eb" strokeWidth="2.4" strokeLinecap="round" />
      <path d={outPath} fill="none" stroke="#f59e0b" strokeWidth="2.1" strokeLinecap="round" />
      {colPoints.map(([x, y], i) => (
        <circle key={`c-${i}`} cx={x} cy={y} r="3.5" fill="#2563eb" stroke="#ffffff" strokeWidth="1.5" />
      ))}
      {outPoints.map(([x, y], i) => (
        <circle key={`o-${i}`} cx={x} cy={y} r="3" fill="#f59e0b" stroke="#ffffff" strokeWidth="1.2" />
      ))}
      {series.map((d, i) => (
        <text key={d.key} x={toX(i)} y={h - 6} textAnchor="middle" fontSize="10" fill="#64748b">{d.label}</text>
      ))}
    </svg>
  );
}

// ── Crisp SVG Donut Chart for Fee by Class ─────────────────────────────────────
function ClassDonut({ items = [], totalCollected, currency }) {
  const total = items.reduce((s, x) => s + Number(x.amount || 0), 0);
  if (!total) {
    return (
      <div className="text-center py-4 text-muted small">
        No class payments recorded yet.
      </div>
    );
  }
  const r = 42;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="d-flex flex-column align-items-center gap-3">
      <div className="position-relative" style={{ width: 122, height: 122 }}>
        <svg viewBox="0 0 110 110" className="w-100 h-100" style={{ transform: 'rotate(-90deg)' }}>
          {items.map((item, idx) => {
            const frac = item.amount / total;
            const dash = frac * c;
            const seg = (
              <circle
                key={item.name}
                cx="55"
                cy="55"
                r={r}
                fill="none"
                stroke={DONUT_COLORS[idx % DONUT_COLORS.length]}
                strokeWidth="15"
                strokeDasharray={`${dash} ${c}`}
                strokeDashoffset={-offset}
              />
            );
            offset += dash;
            return seg;
          })}
        </svg>
        <div className="position-absolute top-50 start-50 translate-middle text-center">
          <div className="fw-bold small text-dark text-nowrap">{money(totalCollected, currency)}</div>
          <div className="text-muted" style={{ fontSize: 10 }}>Collected</div>
        </div>
      </div>

      <div className="w-100 d-grid gap-1 small">
        {items.slice(0, 4).map((item, idx) => (
          <div key={item.name} className="d-flex justify-content-between align-items-center">
            <span className="d-inline-flex align-items-center gap-2 text-truncate" style={{ maxWidth: 130 }}>
              <span className="rounded-circle flex-shrink-0" style={{ width: 8, height: 8, background: DONUT_COLORS[idx % DONUT_COLORS.length] }} />
              <span className="text-truncate">{item.name}</span>
            </span>
            <span className="fw-semibold text-dark">{item.percent}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── SVG Ring for Student Fee Status ────────────────────────────────────────────
function StudentStatusRing({ paid = 0, pending = 0, overdue = 0 }) {
  const total = paid + pending + overdue;
  const pct = total > 0 ? Math.round((paid / total) * 100) : 0;
  const r = 38;
  const c = 2 * Math.PI * r;
  const segments = [
    { label: 'Paid', val: paid, color: '#16a34a' },
    { label: 'Pending', val: pending, color: '#f59e0b' },
    { label: 'Overdue', val: overdue, color: '#dc2626' },
  ];
  let offset = 0;

  return (
    <div className="d-flex align-items-center justify-content-between gap-3">
      <div className="position-relative flex-shrink-0" style={{ width: 98, height: 98 }}>
        <svg viewBox="0 0 96 96" className="w-100 h-100" style={{ transform: 'rotate(-90deg)' }}>
          <circle cx="48" cy="48" r={r} fill="none" stroke="#f1f5f9" strokeWidth="11" />
          {total > 0 ? segments.map((s) => {
            if (!s.val) return null;
            const dash = (s.val / total) * c;
            const el = (
              <circle
                key={s.label}
                cx="48"
                cy="48"
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth="11"
                strokeDasharray={`${dash} ${c}`}
                strokeDashoffset={-offset}
              />
            );
            offset += dash;
            return el;
          }) : null}
        </svg>
        <div className="position-absolute top-50 start-50 translate-middle text-center">
          <div className="fw-bold text-dark lh-1" style={{ fontSize: 16 }}>{pct}%</div>
          <div className="text-muted" style={{ fontSize: 10 }}>Paid</div>
        </div>
      </div>

      <div className="flex-grow-1 d-grid gap-1 small">
        {segments.map((s) => (
          <div key={s.label} className="d-flex justify-content-between align-items-center">
            <span className="d-inline-flex align-items-center gap-2 text-muted">
              <span className="rounded-circle" style={{ width: 8, height: 8, background: s.color }} />
              {s.label}
            </span>
            <span className="fw-bold text-dark tabular-nums">{s.val}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function FeeManagementPage({ query = {} }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { resource } = useParams();
  const { can, profile } = useAuth();
  const { activeColors } = useTenant();

  const brandColor = activeColors?.primaryColor || '#5b3df5';
  const allowed = Boolean(can('finance.view'));
  const canRecord = Boolean(can('finance.create'));
  const canEdit = Boolean(can('finance.edit') || can('finance.approve'));
  const canUndo = Boolean(can('finance.approve'));
  const canExport = Boolean(can('finance.export') || can('reports.export') || can('finance.view'));

  // Determine starting tab from route resource or query params cleanly
  const initialTab = useMemo(() => {
    if (query.record) return 'fee_record';
    if (query.class_id || query.month) return 'pending';
    if (resource === 'fee-categories' || resource === 'fee-structures') return 'structure';
    if (resource === 'finance-payments') return 'payments';
    if (resource === 'expenses') return 'reports';
    return 'overview';
  }, [query.record, query.class_id, query.month, resource]);

  const [mainTab, setMainTab] = useState(initialTab);
  const [recordStudentId, setRecordStudentId] = useState('');
  const [setFeeModalOpen, setSetFeeModalOpen] = useState(false);

  // Dashboard API
  const dashboard = useApi(allowed ? '/finance/dashboard' : null, {}, allowed);
  const dash = dashboard.data || {};
  const stats = dash.stats || {
    totalStudents: 0, collected: 0, outstanding: 0, collectionRate: 0,
    paidStudents: 0, pendingStudents: 0, overdueStudents: 0,
  };
  const currency = dash.currency || profile?.school?.currency || 'SOS';
  const recentPayments = dash.recentPayments || [];

  // Preserved Monthly Register state (for Pending Fees tab)
  const [month, setMonth] = useState(isMonthKey(query.month) ? query.month : monthNow());
  const year = Number(month.slice(0, 4));
  const monthNum = Number(month.slice(5, 7));
  const [classId, setClassId] = useState(query.class_id || '');
  const [regTab, setRegTab] = useState('unpaid');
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

  // Payments list search state
  const [payQuery, setPayQuery] = useState('');
  const [methodFilter, setMethodFilter] = useState('');

  // History report year
  const [reportYear, setReportYear] = useState(new Date().getFullYear());
  const history = useApi(
    allowed && mainTab === 'reports' ? '/finance/monthly/history' : null,
    { year: reportYear },
    allowed && mainTab === 'reports',
  );

  const register = useApi(
    allowed && mainTab === 'pending' ? '/finance/monthly' : null,
    { month, class_id: classId || undefined },
    allowed && mainTab === 'pending',
  );
  const registerData = register.data || {};
  const classes = registerData.classes || dash.classes || [];
  const regRows = registerData.students || [];
  const regSummary = registerData.summary || {};
  const classFee = registerData.monthly_fee;

  useEffect(() => {
    setPicked([]);
  }, [month, classId, regTab]);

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

  const visibleReg = useMemo(() => {
    const term = search.trim().toLowerCase();
    return regRows.filter((r) => {
      if (regTab === 'unpaid' && r.status !== 'unpaid' && r.status !== 'partial') return false;
      if (regTab === 'paid' && r.status !== 'paid') return false;
      if (term && !`${r.full_name || ''} ${r.admission_number || ''}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [regRows, regTab, search]);

  const filteredPayments = useMemo(() => {
    const q = payQuery.trim().toLowerCase();
    return recentPayments.filter((p) => {
      if (methodFilter && p.payment_method !== methodFilter) return false;
      if (q) {
        const hay = [
          p.students?.full_name,
          p.students?.admission_number,
          p.students?.classes?.name,
          p.transaction_reference,
          p.provider_reference,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [recentPayments, payQuery, methodFilter]);

  const reloadAll = useCallback(() => {
    dashboard.reload();
    if (mainTab === 'pending') register.reload();
    if (mainTab === 'reports') history.reload();
  }, [dashboard, register, history, mainTab]);

  const openFeeRecord = (studentId = '') => {
    setRecordStudentId(studentId);
    setMainTab('fee_record');
  };

  const handleSaveClassFee = async () => {
    const val = Number(feeDraft);
    if (!classId || !Number.isFinite(val) || val < 0) {
      toast.error('Enter a valid non-negative amount.');
      return;
    }
    setFeeSaving(true);
    try {
      await apiPost('/finance/monthly/fee', { class_id: classId, amount: round2(val), currency });
      toast.success('Monthly fee saved for this class.');
      setFeeDraft('');
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setFeeSaving(false);
    }
  };

  const handleBatchPay = async () => {
    if (!paying) return;
    const ids = paying.students.map((s) => s.id);
    if (!ids.length) return;
    if (paying.kind === 'one' && !(Number(payAmount) > 0) && paying.students[0].amount_due == null) {
      toast.error('Set the monthly fee for this class, or enter the payment amount.');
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
      toast.success(`Recorded ${out.recorded || 0} student fee(s) for ${monthLabel(month)}.`);
      setPaying(null);
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setPayBusy(false);
    }
  };

  const handleUndo = async () => {
    const targetId = undoing?.payment?.id || undoing?.id;
    if (!targetId) return;
    if (undoReason.trim().length < 3) {
      toast.error('Enter a reason (at least 3 characters) for removing this payment.');
      return;
    }
    setUndoBusy(true);
    try {
      await apiPost(`/finance/payments/${targetId}/reverse`, { reason: undoReason.trim() });
      toast.success('Payment reversed.');
      setUndoing(null);
      setUndoReason('');
      reloadAll();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setUndoBusy(false);
    }
  };

  const handleExportPayments = () => {
    downloadFile('/reports/payments', 'fee-payments-export.csv').catch((e) => toast.error(e.message));
  };

  if (!allowed) {
    return (
      <>
        <PageHeader title={t('modules.fee-management', { defaultValue: 'Fee Management' })} />
        <div className="alert alert-warning small">
          {t('modules.noFinanceView', { defaultValue: 'Your role cannot read fee management (finance.view).' })}
        </div>
      </>
    );
  }

  // Dedicated Screen 2: Fee Record screen
  if (mainTab === 'fee_record') {
    return (
      <FeeRecordView
        dashboardData={dash}
        brandColor={brandColor}
        currency={currency}
        initialStudentId={recordStudentId}
        onBack={() => setMainTab('payments')}
        onViewAllPayments={() => setMainTab('payments')}
        onRecorded={reloadAll}
      />
    );
  }

  const kpis = [
    {
      label: 'Total Students',
      value: stats.totalStudents ?? 0,
      sub: 'Active',
      icon: Users,
      tint: '#f0f7ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C25,22 50,15 75,18 C100,21 120,10 140,6',
    },
    {
      label: 'Total Collected',
      value: money(stats.collected ?? 0, currency),
      sub: `${recentPayments.length} receipts`,
      icon: Wallet,
      tint: '#f0fdf4',
      iconBg: '#dcfce7',
      color: '#16a34a',
      spark: 'M0,24 C25,22 50,18 75,12 C100,8 120,14 140,8',
    },
    {
      label: 'Outstanding Balance',
      value: money(stats.outstanding ?? 0, currency),
      sub: `${(stats.pendingStudents ?? 0) + (stats.overdueStudents ?? 0)} owing`,
      icon: CircleDollarSign,
      tint: '#fffaf0',
      iconBg: '#fef3c7',
      color: '#d97706',
      spark: 'M0,25 C30,24 55,16 82,19 C108,22 122,12 140,9',
    },
    {
      label: 'Collection Rate',
      value: `${stats.collectionRate ?? 0}%`,
      sub: `${stats.paidStudents ?? 0} settled`,
      icon: CalendarCheck,
      tint: '#f5f3ff',
      iconBg: '#ede9fe',
      color: '#7c3aed',
      spark: 'M0,24 C25,20 55,16 85,12 C110,9 125,8 140,6',
    },
  ];

  const navTabs = [
    { key: 'overview', label: 'Overview', icon: Layers },
    { key: 'payments', label: 'Payments', icon: CreditCard },
    { key: 'pending', label: 'Pending Fees', icon: AlertCircle },
    { key: 'structure', label: 'Fee Structure', icon: Settings },
    { key: 'discounts', label: 'Discounts', icon: Percent },
    { key: 'reports', label: 'Reports', icon: BarChart3 },
  ];

  return (
    <div className="d-grid gap-3">
      {/* ── TOP HEADER BAR matching Mockup 1 ── */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
        <div className="d-flex align-items-center gap-3">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
            style={{ width: 50, height: 50, background: brandColor }}
          >
            <CreditCard size={22} />
          </span>
          <div>
            <h1 className="h4 fw-bold mb-0 text-dark">Fee Management</h1>
            <div className="small text-muted">Manage fees, collect payments and track student balances</div>
          </div>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          {canRecord ? (
            <>
              <button
                type="button"
                className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
                style={{ background: brandColor, borderColor: brandColor }}
                onClick={() => openFeeRecord()}
              >
                <Plus size={15} /> Record Payment
              </button>
              <button
                type="button"
                className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
                onClick={() => setSetFeeModalOpen(true)}
              >
                <CircleDollarSign size={14} /> Set Fees
              </button>
            </>
          ) : null}

          <button
            type="button"
            className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
            onClick={() => setMainTab('reports')}
          >
            <BarChart3 size={14} /> View Reports
          </button>

          {canExport ? (
            <button
              type="button"
              className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
              onClick={handleExportPayments}
            >
              <Download size={14} /> Export
            </button>
          ) : null}
        </div>
      </div>

      {/* ── ROW 1: 4 PASTEL SPARKLINE KPI CARDS ── */}
      <div className="row g-3">
        {kpis.map((k) => {
          const Icon = k.icon;
          return (
            <div key={k.label} className="col-6 col-xl-3">
              <div className="adm-kpi-card rounded-4 border p-3 h-100 position-relative overflow-hidden" style={{ background: k.tint }}>
                <div className="d-flex align-items-start justify-content-between gap-2 position-relative" style={{ zIndex: 2 }}>
                  <div className="d-flex align-items-center gap-2 gap-sm-3 min-width-0">
                    <span
                      className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 42, height: 42, background: k.iconBg, color: k.color }}
                    >
                      <Icon size={20} />
                    </span>
                    <div className="min-width-0">
                      <div className="fw-bold fs-5 lh-sm text-dark tabular-nums text-truncate">{dashboard.loading && !dashboard.data ? '…' : k.value}</div>
                      <div className="small text-muted">{k.label}</div>
                    </div>
                  </div>
                  <span className="badge bg-white text-muted border fw-medium d-none d-sm-inline-block" style={{ fontSize: 10.5 }}>
                    {k.sub}
                  </span>
                </div>
                <Spark idPrefix="fm" color={k.color} path={k.spark} />
              </div>
            </div>
          );
        })}
      </div>

      {/* ── ROW 2: PILL TAB BAR matching Mockup 1 ── */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 bg-white p-2 rounded-4 border shadow-xs">
        <div className="d-flex flex-wrap gap-1">
          {navTabs.map((tb) => {
            const active = mainTab === tb.key;
            const Icon = tb.icon;
            return (
              <button
                key={tb.key}
                type="button"
                onClick={() => setMainTab(tb.key)}
                className={`btn btn-sm rounded-3 px-3 py-2 d-inline-flex align-items-center gap-2 fw-semibold ${
                  active ? 'text-white' : 'btn-light bg-transparent text-dark border-0'
                }`}
                style={active ? { background: brandColor } : undefined}
              >
                <Icon size={14} /> <span>{tb.label}</span>
              </button>
            );
          })}
        </div>

        <button type="button" className="btn btn-sm btn-light border rounded-3 px-2" onClick={reloadAll} title="Refresh">
          <RefreshCw size={14} className={dashboard.loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {dashboard.error ? <ErrorState error={dashboard.error} onRetry={reloadAll} /> : null}

      {/* ═══════════════════════ TAB: OVERVIEW ═══════════════════════ */}
      {mainTab === 'overview' ? (
        <div className="d-grid gap-3">
          {/* Middle Row: Collection Chart (6) + Fee by Class Donut (3) + Fee Settings (3) */}
          <div className="row g-3 align-items-stretch">
            <div className="col-12 col-xl-6">
              <div className="card-soft rounded-4 p-3 p-lg-4 bg-white h-100 d-flex flex-column justify-content-between">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-2">
                  <div className="fw-bold text-dark d-flex align-items-center gap-2">
                    <BarChart3 size={16} style={{ color: brandColor }} />
                    <span>Fee Collection Overview</span>
                  </div>
                  <div className="d-flex align-items-center gap-3 small">
                    <span className="d-inline-flex align-items-center gap-1"><span className="rounded-circle" style={{ width: 8, height: 8, background: '#2563eb' }} /> Collected</span>
                    <span className="d-inline-flex align-items-center gap-1"><span className="rounded-circle" style={{ width: 8, height: 8, background: '#f59e0b' }} /> Outstanding</span>
                  </div>
                </div>
                <CollectionLineChart series={dash.monthlySeries || []} currency={currency} />
              </div>
            </div>

            <div className="col-12 col-md-6 col-xl-3">
              <div className="card-soft rounded-4 p-3 p-lg-4 bg-white h-100">
                <div className="fw-bold text-dark mb-3">Fee by Class</div>
                <ClassDonut items={dash.byClass || []} totalCollected={stats.collected ?? 0} currency={currency} />
              </div>
            </div>

            <div className="col-12 col-md-6 col-xl-3">
              <div className="card-soft rounded-4 overflow-hidden bg-white h-100 d-flex flex-column p-0">
                <div className="px-3 py-3 text-white fw-bold d-flex align-items-center gap-2" style={{ background: brandColor }}>
                  <Settings size={16} /> <span>Fee Settings</span>
                </div>
                <div className="p-3 small d-grid gap-2 flex-grow-1">
                  <div className="d-flex justify-content-between align-items-center">
                    <span className="text-muted">Academic Year</span>
                    <span className="fw-semibold text-dark">{dash.settings?.academicYear || 'Not Set'}</span>
                  </div>
                  <div className="d-flex justify-content-between align-items-center">
                    <span className="text-muted">Currency</span>
                    <span className="fw-semibold text-dark">{currency}</span>
                  </div>
                  <div className="d-flex justify-content-between align-items-center">
                    <span className="text-muted">Next Due Date</span>
                    <span className="fw-semibold text-dark">{dash.settings?.nextDueDate ? dateOnly(dash.settings.nextDueDate) : 'End of month'}</span>
                  </div>
                  <div className="d-flex justify-content-between align-items-center">
                    <span className="text-muted">Methods</span>
                    <span className="fw-semibold text-dark">Bank, Mobile, Cash</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm btn-light border rounded-3 py-2 fw-semibold mt-auto"
                    onClick={() => navigate('/school/settings')}
                  >
                    <Settings size={13} className="me-1" /> Manage Settings
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Row: Recent Payments (8) + Student Fee Status (4) */}
          <div className="row g-3 align-items-stretch">
            <div className="col-12 col-xl-8">
              <div className="card-soft rounded-4 p-3 p-lg-4 bg-white h-100">
                <div className="d-flex justify-content-between align-items-center pb-2 mb-2 border-bottom">
                  <div className="fw-bold text-dark d-flex align-items-center gap-2">
                    <CreditCard size={16} style={{ color: brandColor }} />
                    <span>Recent Payments</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-link btn-sm text-decoration-none fw-semibold p-0"
                    style={{ color: brandColor }}
                    onClick={() => setMainTab('payments')}
                  >
                    View All →
                  </button>
                </div>

                {!recentPayments.length ? (
                  <EmptyState title="No recent fee payments recorded yet" />
                ) : (
                  <div className="table-responsive">
                    <table className="table table-hover align-middle mb-0 small">
                      <thead className="table-light text-muted">
                        <tr>
                          <th style={{ width: 34 }}>#</th>
                          <th>Student</th>
                          <th>Class</th>
                          <th>Amount</th>
                          <th>Payment Method</th>
                          <th>Date</th>
                          <th>Status</th>
                          <th className="text-end" />
                        </tr>
                      </thead>
                      <tbody>
                        {recentPayments.slice(0, 6).map((p, i) => (
                          <tr key={p.id}>
                            <td className="text-muted tabular-nums">{i + 1}</td>
                            <td>
                              <div className="d-flex align-items-center gap-2">
                                <span className="avatar flex-shrink-0" style={{ width: 30, height: 30, fontSize: 11 }}>
                                  {initialsOf(p.students?.full_name)}
                                </span>
                                <span className="fw-semibold text-dark">{p.students?.full_name || 'Student'}</span>
                              </div>
                            </td>
                            <td>{p.students?.classes?.name || '—'}</td>
                            <td className="fw-bold tabular-nums">{money(p.amount, p.currency || currency)}</td>
                            <td>{formatMethod(p.payment_method)}</td>
                            <td className="text-nowrap text-muted">{dateOnly(p.paid_at)}</td>
                            <td>
                              <span className="badge rounded-pill px-2 py-1 fw-semibold" style={{ background: '#dcfce7', color: '#15803d' }}>
                                Completed
                              </span>
                            </td>
                            <td className="text-end">
                              <button
                                type="button"
                                className="btn btn-sm btn-light border rounded-pill px-2 py-0"
                                onClick={() => openFeeRecord(p.student_id)}
                                title="Record / inspect student fee"
                              >
                                <MoreHorizontal size={13} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            <div className="col-12 col-xl-4">
              <div className="card-soft rounded-4 p-3 p-lg-4 bg-white h-100 d-flex flex-column justify-content-between gap-3">
                <div className="d-flex justify-content-between align-items-center">
                  <div className="fw-bold text-dark">Student Fee Status</div>
                  <button
                    type="button"
                    className="btn btn-link btn-sm text-decoration-none fw-semibold p-0"
                    style={{ color: brandColor }}
                    onClick={() => setMainTab('pending')}
                  >
                    View Details →
                  </button>
                </div>

                <StudentStatusRing
                  paid={stats.paidStudents ?? 0}
                  pending={stats.pendingStudents ?? 0}
                  overdue={stats.overdueStudents ?? 0}
                />

                <div
                  className="rounded-3 p-3 d-flex align-items-start gap-2 small"
                  style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8' }}
                >
                  <Info size={16} className="flex-shrink-0 mt-1" />
                  <div>
                    <div>
                      {(stats.pendingStudents ?? 0) + (stats.overdueStudents ?? 0)} student(s) currently have pending or overdue balances.
                    </div>
                    <button
                      type="button"
                      className="btn btn-link btn-sm p-0 fw-semibold text-decoration-none mt-1"
                      style={{ color: '#1d4ed8' }}
                      onClick={() => navigate('/school/send-notice')}
                    >
                      Send Reminder →
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* ═══════════════════════ TAB: PAYMENTS LEDGER ═══════════════════════ */}
      {mainTab === 'payments' ? (
        <div className="card-soft rounded-4 p-3 p-lg-4 bg-white d-grid gap-3">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pb-2 border-bottom">
            <div className="fw-bold text-dark">All Fee Payments ({filteredPayments.length})</div>
            <div className="d-flex flex-wrap align-items-center gap-2">
              <div className="input-group input-group-sm" style={{ width: 220 }}>
                <span className="input-group-text bg-white text-muted"><Search size={13} /></span>
                <input
                  className="form-control"
                  placeholder="Search student or receipt..."
                  value={payQuery}
                  onChange={(e) => setPayQuery(e.target.value)}
                />
              </div>
              <select className="form-select form-select-sm" style={{ width: 145 }} value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)}>
                <option value="">All Methods</option>
                {METHODS.map((m) => <option key={m} value={m}>{formatMethod(m)}</option>)}
              </select>
              {canRecord ? (
                <button
                  type="button"
                  className="btn btn-sm text-white fw-semibold rounded-3 px-3"
                  style={{ background: brandColor, borderColor: brandColor }}
                  onClick={() => openFeeRecord()}
                >
                  <Plus size={14} className="me-1" /> Open Fee Record
                </button>
              ) : null}
            </div>
          </div>

          {!filteredPayments.length ? (
            <EmptyState title="No recorded payments match your search" />
          ) : (
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0 small">
                <thead className="table-light text-muted">
                  <tr>
                    <th>Date</th>
                    <th>Reference</th>
                    <th>Student</th>
                    <th>Class</th>
                    <th>Period / Note</th>
                    <th>Method</th>
                    <th className="text-end">Amount</th>
                    <th className="text-end">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredPayments.map((p) => (
                    <tr key={p.id}>
                      <td className="text-nowrap">{dateOnly(p.paid_at)}</td>
                      <td className="font-monospace small">{p.transaction_reference}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-link btn-sm p-0 text-decoration-none fw-semibold text-dark"
                          onClick={() => openFeeRecord(p.student_id)}
                        >
                          {p.students?.full_name || 'Student'}
                        </button>
                      </td>
                      <td>{p.students?.classes?.name || '—'}</td>
                      <td className="text-muted">{p.period_month || p.note || 'General fee'}</td>
                      <td>{formatMethod(p.payment_method)}</td>
                      <td className="text-end fw-bold tabular-nums">{money(p.amount, p.currency || currency)}</td>
                      <td className="text-end">
                        {canUndo ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-link text-danger p-0 text-decoration-none"
                            onClick={() => { setUndoing(p); setUndoReason(''); }}
                          >
                            <Undo2 size={13} /> Undo
                          </button>
                        ) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* ═══════════════════════ TAB: PENDING FEES (MONTHLY REGISTER) ═══════════════════════ */}
      {mainTab === 'pending' ? (
        <div className="card-soft rounded-4 p-3 p-lg-4 bg-white d-grid gap-3">
          {register.error ? (
            isMigrationGap(register.error) ? (
              <div className="alert alert-warning small mb-0">
                The monthly fee register table (`supabase/migrations/0021_monthly_fees.sql`) has not been migrated yet.
              </div>
            ) : (
              <ErrorState error={register.error} onRetry={register.reload} />
            )
          ) : (
            <>
              <div className="row g-3 align-items-end">
                <div className="col-12 col-md-4">
                  <label className="form-label small fw-semibold"><CalendarDays size={14} className="me-1" /> Month</label>
                  <div className="d-flex gap-2">
                    <select className="form-select form-select-sm" value={monthNum} onChange={(e) => setMonth(toMonthKey(year, Number(e.target.value)))}>
                      {MONTH_NUMBERS.map((n) => (
                        <option key={n} value={n}>{new Date(2026, n - 1, 1).toLocaleDateString(i18n.language, { month: 'long' })}</option>
                      ))}
                    </select>
                    <select className="form-select form-select-sm" style={{ maxWidth: 110 }} value={year} onChange={(e) => setMonth(toMonthKey(Number(e.target.value), monthNum))}>
                      {yearOptions.map((y) => <option key={y} value={y}>{y}</option>)}
                    </select>
                  </div>
                </div>

                <div className="col-12 col-md-4">
                  <label className="form-label small fw-semibold"><GraduationCap size={14} className="me-1" /> Class</label>
                  <select className="form-select form-select-sm" value={classId} onChange={(e) => setClassId(e.target.value)}>
                    <option value="">Choose a class...</option>
                    {classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{c.monthly_fee != null ? ` · ${money(c.monthly_fee, c.currency || currency)}` : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="col-12 col-md-4 d-flex flex-wrap align-items-center justify-content-between gap-2">
                  <div>
                    <div className="small text-muted">Class Monthly Fee</div>
                    <div className="fw-bold tabular-nums">{classFee != null ? money(classFee, currency) : 'Not set'}</div>
                  </div>
                  {canRecord ? (
                    <button
                      type="button"
                      className="btn btn-sm text-white fw-semibold rounded-3"
                      style={{ background: brandColor, borderColor: brandColor }}
                      onClick={() => openFeeRecord()}
                    >
                      <Plus size={14} className="me-1" /> Fee Record
                    </button>
                  ) : null}
                </div>
              </div>

              {classId && canRecord ? (
                <div className="d-flex flex-wrap align-items-center gap-2 pt-2 border-top small">
                  <span className="text-muted">Update monthly fee for this class:</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    className="form-control form-control-sm"
                    style={{ maxWidth: 140 }}
                    placeholder={classFee == null ? '0.00' : String(classFee)}
                    value={feeDraft}
                    onChange={(e) => setFeeDraft(e.target.value)}
                  />
                  <button type="button" className="btn btn-sm btn-outline-primary" disabled={feeSaving || !feeDraft} onClick={handleSaveClassFee}>
                    {feeSaving ? 'Saving…' : 'Save'}
                  </button>
                </div>
              ) : null}

              {!classId ? (
                <EmptyState icon={Users} title="Pick a class above to manage its monthly fee checklist" />
              ) : register.loading && !register.data ? (
                <Spinner />
              ) : (
                <>
                  <div className="row g-2">
                    <div className="col-6 col-lg-3"><StatCard label="Learners" value={regSummary.students ?? 0} icon={Users} /></div>
                    <div className="col-6 col-lg-3"><StatCard label="Unpaid" value={(regSummary.unpaid ?? 0) + (regSummary.partial ?? 0)} icon={Wallet} tone="danger" /></div>
                    <div className="col-6 col-lg-3"><StatCard label="Paid" value={regSummary.paid ?? 0} icon={BadgeCheck} tone="ok" /></div>
                    <div className="col-6 col-lg-3"><StatCard label="Collected" value={money(regSummary.collected, currency)} tone="brand" /></div>
                  </div>

                  <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                    <div className="btn-group btn-group-sm">
                      {[
                        { key: 'unpaid', label: 'Unpaid' },
                        { key: 'paid', label: 'Paid' },
                        { key: 'all', label: 'All' },
                      ].map((tItem) => (
                        <button
                          key={tItem.key}
                          type="button"
                          onClick={() => setRegTab(tItem.key)}
                          className={`btn ${regTab === tItem.key ? 'text-white' : 'btn-light border'}`}
                          style={regTab === tItem.key ? { background: brandColor, borderColor: brandColor } : undefined}
                        >
                          {tItem.label}
                        </button>
                      ))}
                    </div>

                    <div className="input-group input-group-sm" style={{ maxWidth: 240 }}>
                      <span className="input-group-text bg-white text-muted"><Search size={13} /></span>
                      <input className="form-control" placeholder="Find learner..." value={search} onChange={(e) => setSearch(e.target.value)} />
                    </div>
                  </div>

                  {regTab === 'unpaid' && canRecord && visibleReg.length > 0 ? (
                    <div className="d-flex flex-wrap align-items-center gap-2 p-2 bg-light rounded-3 border small">
                      <button type="button" className="btn btn-sm btn-light border" onClick={() => setPicked(visibleReg.map((r) => r.id))}>Select all</button>
                      <button type="button" className="btn btn-sm btn-light border" onClick={() => setPicked([])}>Clear</button>
                      {picked.length > 0 ? (
                        <button
                          type="button"
                          className="btn btn-sm text-white fw-semibold ms-auto"
                          style={{ background: brandColor }}
                          onClick={() => {
                            setPaying({ kind: 'many', students: regRows.filter((r) => picked.includes(r.id)) });
                            setPayAmount('');
                            setPayMethod('cash');
                            setPayReference('');
                          }}
                        >
                          Record {picked.length} Selected
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  <div className="table-responsive">
                    <table className="table table-sm align-middle mb-0 small">
                      <thead className="table-light">
                        <tr>
                          {regTab === 'unpaid' && canRecord ? <th style={{ width: 34 }} /> : null}
                          <th>Student</th>
                          <th>Section</th>
                          <th className="text-end">Fee</th>
                          <th className="text-end">Paid</th>
                          <th>Status</th>
                          <th className="text-end">Action / Receipt</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleReg.map((r) => (
                          <tr key={r.id}>
                            {regTab === 'unpaid' && canRecord ? (
                              <td>
                                <input
                                  type="checkbox"
                                  className="form-check-input"
                                  checked={picked.includes(r.id)}
                                  onChange={() => setPicked((p) => (p.includes(r.id) ? p.filter((x) => x !== r.id) : [...p, r.id]))}
                                />
                              </td>
                            ) : null}
                            <td>
                              <div className="fw-semibold">{r.full_name}</div>
                              <div className="text-muted" style={{ fontSize: 11 }}>{r.admission_number || ''}</div>
                            </td>
                            <td className="text-muted">{r.section || '—'}</td>
                            <td className="text-end tabular-nums">{r.amount_due == null ? '—' : money(r.amount_due, currency)}</td>
                            <td className="text-end tabular-nums fw-semibold">{money(r.paid_amount, currency)}</td>
                            <td><StatusBadge value={r.status} /></td>
                            <td className="text-end">
                              {r.payment ? (
                                <span className="text-muted">
                                  <span className="font-monospace">{r.payment.transaction_reference}</span> · {dateOnly(r.payment.paid_at)}
                                  {canUndo ? (
                                    <button type="button" className="btn btn-link btn-sm text-danger p-0 ms-2" onClick={() => { setUndoing(r); setUndoReason(''); }}>
                                      Undo
                                    </button>
                                  ) : null}
                                </span>
                              ) : (
                                canRecord ? (
                                  <button type="button" className="btn btn-sm btn-outline-primary py-0 px-2" onClick={() => openFeeRecord(r.id)}>
                                    Record fee
                                  </button>
                                ) : null
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      ) : null}

      {/* ═══════════════════════ TAB: FEE STRUCTURE ═══════════════════════ */}
      {mainTab === 'structure' ? (
        <FeeStructurePanel
          classes={classes}
          monthlyFees={dash.monthlyFees || []}
          categories={dash.feeCategories || []}
          structures={dash.feeStructures || []}
          currency={currency}
          brandColor={brandColor}
          canCreate={canRecord}
          onChanged={reloadAll}
        />
      ) : null}

      {/* ═══════════════════════ TAB: DISCOUNTS ═══════════════════════ */}
      {mainTab === 'discounts' ? (
        <DiscountsPanel
          assignments={dash.assignments || []}
          currency={currency}
          brandColor={brandColor}
          canEdit={canEdit}
          onChanged={reloadAll}
        />
      ) : null}

      {/* ═══════════════════════ TAB: REPORTS ═══════════════════════ */}
      {mainTab === 'reports' ? (
        <div className="card-soft rounded-4 p-3 p-lg-4 bg-white d-grid gap-3">
          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pb-2 border-bottom">
            <div className="fw-bold text-dark d-flex align-items-center gap-2">
              <FileSpreadsheet size={16} style={{ color: brandColor }} />
              <span>Yearly Monthly Fee Income History ({reportYear})</span>
            </div>
            <div className="d-flex gap-2">
              <select className="form-select form-select-sm" style={{ width: 100 }} value={reportYear} onChange={(e) => setReportYear(Number(e.target.value))}>
                {(history.data?.years || yearOptions).map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
              {canExport ? (
                <button type="button" className="btn btn-sm btn-light border fw-semibold" onClick={handleExportPayments}>
                  <Download size={13} className="me-1" /> Export CSV
                </button>
              ) : null}
            </div>
          </div>

          {history.loading && !history.data ? <Spinner /> : history.error ? (
            <ErrorState error={history.error} onRetry={history.reload} />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0 small">
                <thead className="table-light">
                  <tr>
                    <th>Month</th>
                    <th className="text-end">Payments</th>
                    <th className="text-end">Learners</th>
                    <th className="text-end">Collected</th>
                    <th className="text-end">Expected</th>
                  </tr>
                </thead>
                <tbody>
                  {(history.data?.months || []).map((m) => (
                    <tr key={m.month}>
                      <td className="fw-semibold">{monthLabel(m.month)}</td>
                      <td className="text-end tabular-nums">{m.payments}</td>
                      <td className="text-end tabular-nums">{m.learners}</td>
                      <td className="text-end tabular-nums fw-bold">{money(m.collected, history.data?.currency || currency)}</td>
                      <td className="text-end tabular-nums text-muted">{m.expected != null ? money(m.expected, history.data?.currency || currency) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* Batch Payment Modal */}
      <Modal
        open={Boolean(paying)}
        size="sm"
        icon={CircleDollarSign}
        title={`Record ${paying?.students?.length || 0} Learner(s)`}
        subtitle={`${monthLabel(month)}`}
        onClose={() => setPaying(null)}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setPaying(null)}>Cancel</button>
            <button type="button" className="btn text-white fw-semibold" style={{ background: brandColor }} disabled={payBusy} onClick={handleBatchPay}>
              {payBusy ? 'Recording…' : 'Confirm Batch Receipt'}
            </button>
          </>
        )}
      >
        <div className="d-grid gap-2 small">
          <div className="p-2 rounded-3 bg-light border" style={{ maxHeight: 100, overflowY: 'auto' }}>
            {(paying?.students || []).map((s) => s.full_name).join(', ')}
          </div>
          <div>
            <label className="form-label fw-semibold">Amount (Optional — defaults to remaining balance)</label>
            <input type="number" step="any" className="form-control form-control-sm" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} />
          </div>
          <div>
            <label className="form-label fw-semibold">Payment Method</label>
            <select className="form-select form-select-sm" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
              {METHODS.map((m) => <option key={m} value={m}>{formatMethod(m)}</option>)}
            </select>
          </div>
          <div>
            <label className="form-label fw-semibold">Reference (Optional)</label>
            <input className="form-control form-control-sm" value={payReference} onChange={(e) => setPayReference(e.target.value)} />
          </div>
        </div>
      </Modal>

      {/* Undo Payment Modal */}
      <Modal
        open={Boolean(undoing)}
        size="sm"
        icon={Undo2}
        title="Reverse Payment"
        subtitle={undoing ? `${undoing.full_name || undoing.students?.full_name || ''}` : ''}
        onClose={() => setUndoing(null)}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setUndoing(null)}>Cancel</button>
            <button type="button" className="btn btn-danger" disabled={undoBusy} onClick={handleUndo}>
              {undoBusy ? 'Reversing…' : 'Remove Payment'}
            </button>
          </>
        )}
      >
        <label className="form-label small fw-semibold">Reason *</label>
        <input className="form-control" value={undoReason} onChange={(e) => setUndoReason(e.target.value)} placeholder="e.g. Duplicate entry / refund" />
      </Modal>

      {/* Quick Set Monthly Class Fee Modal */}
      <QuickSetFeeModal
        open={setFeeModalOpen}
        classes={classes}
        monthlyFees={dash.monthlyFees || []}
        currency={currency}
        brandColor={brandColor}
        onClose={() => setSetFeeModalOpen(false)}
        onSaved={() => { setSetFeeModalOpen(false); reloadAll(); }}
      />
    </div>
  );
}

// ── Quick Set Monthly Class Fee Modal ─────────────────────────────────────────
function QuickSetFeeModal({ open, classes, monthlyFees, currency, brandColor, onClose, onSaved }) {
  const [selectedClass, setSelectedClass] = useState('');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const cid = classes[0]?.id || '';
    setSelectedClass(cid);
    const existing = monthlyFees.find((f) => f.class_id === cid);
    setAmount(existing?.amount != null ? String(existing.amount) : '');
  }, [open, classes, monthlyFees]);

  const submit = async (e) => {
    e.preventDefault();
    if (!selectedClass || !(Number(amount) >= 0)) return;
    setBusy(true);
    try {
      await apiPost('/finance/monthly/fee', { class_id: selectedClass, amount: round2(amount), currency });
      toast.success('Class monthly fee saved.');
      onSaved();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      size="sm"
      icon={CircleDollarSign}
      title="Set Class Monthly Fee"
      subtitle="Define the recurring monthly tuition rate for a class."
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn btn-outline-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" form="quick-fee-form" className="btn text-white fw-semibold" style={{ background: brandColor }} disabled={busy || !selectedClass}>
            {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null} Save Fee
          </button>
        </>
      )}
    >
      <form id="quick-fee-form" className="d-grid gap-3 small" onSubmit={submit}>
        <div>
          <label className="form-label fw-semibold">Class *</label>
          <select
            className="form-select"
            value={selectedClass}
            onChange={(e) => {
              const cid = e.target.value;
              setSelectedClass(cid);
              const existing = monthlyFees.find((f) => f.class_id === cid);
              setAmount(existing?.amount != null ? String(existing.amount) : '');
            }}
          >
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="form-label fw-semibold">Monthly Tuition Amount ({currency}) *</label>
          <input type="number" min="0" step="any" className="form-control" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
      </form>
    </Modal>
  );
}

// ── Fee Structure & Class Assignment Panel ────────────────────────────────────
function FeeStructurePanel({ classes, monthlyFees, categories, structures, currency, brandColor, canCreate, onChanged }) {
  const [catName, setCatName] = useState('');
  const [structCat, setStructCat] = useState('');
  const [structClass, setStructClass] = useState('');
  const [structAmt, setStructAmt] = useState('');
  const [structDue, setStructDue] = useState('');
  const [busy, setBusy] = useState(false);

  const feeByClass = new Map(monthlyFees.map((f) => [f.class_id, f]));

  const createCategory = async (e) => {
    e.preventDefault();
    if (!catName.trim()) return;
    setBusy(true);
    try {
      await apiPost('/fee-categories', { name: catName.trim() });
      setCatName('');
      toast.success('Fee category created.');
      onChanged();
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };

  const createStructure = async (e) => {
    e.preventDefault();
    if (!structCat || !(Number(structAmt) > 0)) return;
    setBusy(true);
    try {
      await apiPost('/fee-structures', {
        category_id: structCat,
        class_id: structClass || undefined,
        amount: round2(structAmt),
        due_date: structDue || undefined,
        is_active: true,
      });
      setStructAmt('');
      setStructDue('');
      toast.success('Fee structure added.');
      onChanged();
    } catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };

  const applyToClass = async (s) => {
    if (!s.class_id) {
      toast.info('This fee structure has no specific class linked.');
      return;
    }
    try {
      const { data } = await apiPost('/finance/assign-fees', { fee_structure_id: s.id, class_id: s.class_id });
      toast.success(`Assigned fee to ${data.assigned} students.`);
      onChanged();
    } catch (err) { toast.error(err.message); }
  };

  return (
    <div className="row g-3 align-items-start">
      <div className="col-12 col-xl-5">
        <div className="card-soft rounded-4 p-3 p-lg-4 bg-white d-grid gap-3">
          <div className="fw-bold text-dark">Monthly Class Tuition Rates</div>
          {!classes.length ? (
            <EmptyState title="No classes defined yet" />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0 small">
                <thead className="table-light">
                  <tr>
                    <th>Class</th>
                    <th className="text-end">Monthly Fee</th>
                  </tr>
                </thead>
                <tbody>
                  {classes.map((c) => {
                    const f = feeByClass.get(c.id);
                    return (
                      <tr key={c.id}>
                        <td className="fw-semibold">{c.name}</td>
                        <td className="text-end tabular-nums fw-bold">{f ? money(f.amount, f.currency || currency) : <span className="text-muted">Not set</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {canCreate ? (
            <form className="border-top pt-3 d-grid gap-2 small" onSubmit={createCategory}>
              <div className="fw-bold text-dark">Add Fee Category</div>
              <div className="input-group input-group-sm">
                <input className="form-control" placeholder="e.g. Tuition Fee, Exam Fee" value={catName} onChange={(e) => setCatName(e.target.value)} />
                <button type="submit" className="btn text-white fw-semibold" style={{ background: brandColor }} disabled={busy}>Add</button>
              </div>
            </form>
          ) : null}
        </div>
      </div>

      <div className="col-12 col-xl-7">
        <div className="card-soft rounded-4 p-3 p-lg-4 bg-white d-grid gap-3">
          <div className="fw-bold text-dark">Fee Structures & Class Billing</div>

          {canCreate ? (
            <form className="row g-2 p-2 rounded-3 bg-light border align-items-end small" onSubmit={createStructure}>
              <div className="col-sm-3">
                <label className="form-label fw-semibold mb-1">Category *</label>
                <select className="form-select form-select-sm" value={structCat} onChange={(e) => setStructCat(e.target.value)} required>
                  <option value="">Select...</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="col-sm-3">
                <label className="form-label fw-semibold mb-1">Class</label>
                <select className="form-select form-select-sm" value={structClass} onChange={(e) => setStructClass(e.target.value)}>
                  <option value="">All / Optional</option>
                  {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </div>
              <div className="col-sm-2">
                <label className="form-label fw-semibold mb-1">Amount *</label>
                <input type="number" step="any" min="0.01" className="form-control form-control-sm" value={structAmt} onChange={(e) => setStructAmt(e.target.value)} required />
              </div>
              <div className="col-sm-2">
                <label className="form-label fw-semibold mb-1">Due Date</label>
                <input type="date" className="form-control form-control-sm" value={structDue} onChange={(e) => setStructDue(e.target.value)} />
              </div>
              <div className="col-sm-2">
                <button type="submit" className="btn btn-sm text-white fw-semibold w-100" style={{ background: brandColor }} disabled={busy}>Create</button>
              </div>
            </form>
          ) : null}

          {!structures.length ? (
            <EmptyState title="No fee structures created yet" />
          ) : (
            <div className="table-responsive">
              <table className="table table-sm align-middle mb-0 small">
                <thead className="table-light">
                  <tr>
                    <th>Category</th>
                    <th>Class</th>
                    <th className="text-end">Amount</th>
                    <th>Due Date</th>
                    <th className="text-end">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {structures.map((s) => (
                    <tr key={s.id}>
                      <td className="fw-semibold">{s.fee_categories?.name || 'Fee'}</td>
                      <td>{s.classes?.name || 'All classes'}</td>
                      <td className="text-end fw-bold tabular-nums">{money(s.amount, currency)}</td>
                      <td>{dateOnly(s.due_date)}</td>
                      <td className="text-end">
                        {canCreate ? (
                          <div className="d-inline-flex gap-1">
                            {s.class_id ? (
                              <button type="button" className="btn btn-sm btn-outline-primary py-0 px-2" onClick={() => applyToClass(s)}>
                                Bill Class
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-danger py-0 px-2"
                              onClick={() => apiDelete(`/fee-structures/${s.id}`).then(onChanged).catch((e) => toast.error(e.message))}
                            >
                              <X size={12} />
                            </button>
                          </div>
                        ) : null}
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
  );
}

// ── Discounts & Waivers Panel ─────────────────────────────────────────────────
function DiscountsPanel({ assignments, currency, brandColor, canEdit, onChanged }) {
  const [editing, setEditing] = useState(null);
  const [discountVal, setDiscountVal] = useState('');
  const [busy, setBusy] = useState(false);

  const openRows = useMemo(
    () => assignments.filter((a) => a.status !== 'paid'),
    [assignments],
  );

  const applyDiscount = async (waive = false) => {
    if (!editing) return;
    setBusy(true);
    try {
      await apiPost('/finance/discounts', {
        assignment_id: editing.id,
        ...(waive ? { waive: true } : { discount: round2(discountVal) }),
      });
      toast.success(waive ? 'Fee waived.' : 'Discount updated.');
      setEditing(null);
      onChanged();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card-soft rounded-4 p-3 p-lg-4 bg-white d-grid gap-3">
      <div className="fw-bold text-dark">Student Fee Discounts & Waivers ({openRows.length})</div>
      {!openRows.length ? (
        <EmptyState title="No open student fee assignments eligible for discounts" />
      ) : (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0 small">
            <thead className="table-light">
              <tr>
                <th>Student</th>
                <th>Class</th>
                <th>Fee Item</th>
                <th className="text-end">Amount</th>
                <th className="text-end">Discount</th>
                <th className="text-end">Net Due</th>
                <th>Status</th>
                <th className="text-end">Action</th>
              </tr>
            </thead>
            <tbody>
              {openRows.slice(0, 100).map((a) => {
                const net = Math.max(0, round2(a.amount - (a.discount || 0) - (a.paid_amount || 0)));
                return (
                  <tr key={a.id}>
                    <td className="fw-semibold">{a.students?.full_name || 'Student'}</td>
                    <td>{a.students?.classes?.name || '—'}</td>
                    <td>{a.fee_structures?.fee_categories?.name || 'Fee'}</td>
                    <td className="text-end tabular-nums">{money(a.amount, currency)}</td>
                    <td className="text-end tabular-nums text-success">{money(a.discount || 0, currency)}</td>
                    <td className="text-end tabular-nums fw-bold">{money(net, currency)}</td>
                    <td><StatusBadge value={a.status} /></td>
                    <td className="text-end">
                      {canEdit && a.status !== 'waived' ? (
                        <button
                          type="button"
                          className="btn btn-sm btn-outline-primary py-0 px-2"
                          onClick={() => { setEditing(a); setDiscountVal(String(a.discount || 0)); }}
                        >
                          Adjust
                        </button>
                      ) : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={Boolean(editing)}
        size="sm"
        icon={Percent}
        title="Apply Fee Discount"
        subtitle={editing?.students?.full_name || ''}
        onClose={() => setEditing(null)}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setEditing(null)}>Cancel</button>
            <button type="button" className="btn btn-outline-danger" disabled={busy} onClick={() => applyDiscount(true)}>Waive Full Fee</button>
            <button type="button" className="btn text-white fw-semibold" style={{ background: brandColor }} disabled={busy} onClick={() => applyDiscount(false)}>
              Save Discount
            </button>
          </>
        )}
      >
        <label className="form-label small fw-semibold">Discount Amount ({currency})</label>
        <input type="number" min="0" step="any" className="form-control" value={discountVal} onChange={(e) => setDiscountVal(e.target.value)} />
      </Modal>
    </div>
  );
}
