// School notification delivery reports: GET /school/notifications/analytics, /delivery-logs, /batches/:batchId.
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity, AlertCircle, BarChart3, BellRing, CalendarDays, CheckCircle2, Download,
  Eye, List, Mail, Megaphone, RefreshCw, Search, Send, ShieldAlert, ShieldCheck, Users,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import DataTable from '../../components/ui/DataTable.jsx';
import { Badge, EmptyState, ErrorState, PageHeader, Spinner, StatCard, dateTime } from '../../components/ui/Basics.jsx';
import { humanize } from '../../config/resources.jsx';

const WINDOWS = [7, 14, 30, 90];
const LOG_SIZES = [25, 50, 100];
const CHANNELS = ['push', 'email', 'in_app'];
const OUTCOMES = ['sent', 'failed', 'skipped'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const TYPE_STYLES = {
  notice: { label: 'Notice', bg: '#eff6ff', color: '#2563eb' },
  finance: { label: 'Finance', bg: '#ecfdf5', color: '#059669' },
  fee: { label: 'Finance', bg: '#ecfdf5', color: '#059669' },
  exam: { label: 'Exam', bg: '#f5f3ff', color: '#7c3aed' },
  announcement: { label: 'Announcement', bg: '#fff7ed', color: '#d97706' },
  general: { label: 'General', bg: '#f1f5f9', color: '#334155' },
  account: { label: 'Account', bg: '#f0f9ff', color: '#0284c7' },
};

function typeMeta(category) {
  const k = String(category || 'general').toLowerCase();
  return TYPE_STYLES[k] || { label: humanize(category || 'general'), bg: '#f1f5f9', color: '#334155' };
}

function escapeCsvCell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function formatShortDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function formatDayTick(isoDate) {
  if (!isoDate) return '';
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function Spark({ color, path }) {
  return (
    <svg className="ndr-sparkline" viewBox="0 0 140 34" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`ndr-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.26" />
          <stop offset="100%" stopColor={color} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={`${path} L140,34 L0,34 Z`} fill={`url(#ndr-${color.replace('#', '')})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

function DeliverySplineChart({ byDay, brandColor }) {
  const w = 540;
  const h = 210;
  const padL = 38;
  const padR = 20;
  const padT = 28;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const series = (byDay || []).slice(-10);
  const toPoints = (key) => series.map((d, i) => ({
    x: padL + (series.length > 1 ? (i / (series.length - 1)) * plotW : plotW / 2),
    y: padT + plotH - (Math.min(100, Math.max(0, Number(d[key] ?? 0))) / 100) * plotH,
    val: Number(d[key] ?? 0),
    label: formatDayTick(d.date),
  }));

  const smooth = (pts) => {
    if (pts.length === 0) return '';
    if (pts.length === 1) return `M${pts[0].x},${pts[0].y}`;
    let p = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i += 1) {
      const a = pts[i - 1];
      const b = pts[i];
      const cx = ((a.x + b.x) / 2).toFixed(1);
      p += ` C${cx},${a.y.toFixed(1)} ${cx},${b.y.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)}`;
    }
    return p;
  };

  const okPts = toPoints('delivered_rate');
  const failPts = toPoints('failed_rate');
  const okPath = smooth(okPts);
  const failPath = smooth(failPts);
  const latestOk = okPts[okPts.length - 1] || null;
  const latestFail = failPts[failPts.length - 1] || null;
  const strokeMain = brandColor || '#5b3df5';

  const tickStep = series.length > 6 ? Math.ceil(series.length / 6) : 1;

  return (
    <div className="position-relative">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-100" style={{ height: 215 }}>
        {[0, 25, 50, 75, 100].map((tick) => {
          const y = padT + plotH - (tick / 100) * plotH;
          return (
            <g key={tick}>
              <line x1={padL} x2={w - padR} y1={y} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#64748b">{tick}%</text>
            </g>
          );
        })}

        {okPts.map((pt, idx) => (idx % tickStep === 0 || idx === okPts.length - 1) && (
          <text key={`${pt.label}-${idx}`} x={pt.x} y={h - 6} textAnchor="middle" fontSize="10.5" fill="#64748b">
            {pt.label}
          </text>
        ))}

        {okPts.length >= 2 ? (
          <>
            <defs>
              <linearGradient id="ndr-ok-fill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={strokeMain} stopOpacity="0.22" />
                <stop offset="100%" stopColor={strokeMain} stopOpacity="0.01" />
              </linearGradient>
            </defs>
            <path d={`${okPath} L${okPts[okPts.length - 1].x},${padT + plotH} L${okPts[0].x},${padT + plotH} Z`} fill="url(#ndr-ok-fill)" />
            <path d={okPath} fill="none" stroke={strokeMain} strokeWidth="2.6" strokeLinecap="round" />
            <path d={failPath} fill="none" stroke="#f97316" strokeWidth="2.2" strokeLinecap="round" />
          </>
        ) : null}

        {okPts.map((pt, idx) => <circle key={`ok-${idx}`} cx={pt.x} cy={pt.y} r="3.6" fill="#ffffff" stroke={strokeMain} strokeWidth="2.2" />)}
        {failPts.map((pt, idx) => <circle key={`fl-${idx}`} cx={pt.x} cy={pt.y} r="3.2" fill="#ffffff" stroke="#f97316" strokeWidth="2" />)}

        {latestOk ? (
          <g transform={`translate(${Math.min(w - 36, latestOk.x)}, ${Math.max(18, latestOk.y - 16)})`}>
            <rect x="-24" y="-12" width="48" height="19" rx="6" fill={strokeMain} />
            <text x="0" y="1" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff">{latestOk.val}%</text>
          </g>
        ) : null}
        {latestFail ? (
          <g transform={`translate(${Math.min(w - 36, latestFail.x)}, ${Math.max(18, latestFail.y - 14)})`}>
            <rect x="-22" y="-11" width="44" height="18" rx="6" fill="#f97316" />
            <text x="0" y="1" textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#ffffff">{latestFail.val}%</text>
          </g>
        ) : null}
      </svg>

      {series.length === 0 ? (
        <div className="position-absolute inset-0 d-flex align-items-center justify-content-center" style={{ top: 0, left: 0, right: 0, bottom: 24 }}>
          <span className="badge text-bg-light border text-muted px-3 py-2">
            No delivery activity recorded in this period yet.
          </span>
        </div>
      ) : null}
    </div>
  );
}

function ChannelDonut({ channels, inboxCount }) {
  const emailTotal = (channels?.email?.sent ?? 0) + (channels?.email?.failed ?? 0) + (channels?.email?.skipped ?? 0);
  const pushTotal = (channels?.push?.sent ?? 0) + (channels?.push?.failed ?? 0) + (channels?.push?.skipped ?? 0);
  const inAppTotal = (channels?.in_app?.sent ?? 0) + (channels?.in_app?.failed ?? 0) + (channels?.in_app?.skipped ?? 0) || inboxCount || 0;

  const slices = [
    { key: 'email', label: 'Email', count: emailTotal, color: '#2563eb' },
    { key: 'push', label: 'Push Alerts', count: pushTotal, color: '#16a34a' },
    { key: 'in_app', label: 'In-App', count: inAppTotal, color: '#7c3aed' },
  ];
  const grandTotal = slices.reduce((s, r) => s + r.count, 0);
  const circumference = 2 * Math.PI * 38;
  let offset = 0;

  return (
    <div className="d-flex flex-wrap align-items-center justify-content-center gap-4 py-2">
      <div className="position-relative flex-shrink-0" style={{ width: 132, height: 132 }}>
        <svg viewBox="0 0 100 100" width="132" height="132">
          <circle cx="50" cy="50" r="38" fill="none" stroke="#e2e8f0" strokeWidth="14" />
          {grandTotal > 0 ? slices.map((sl) => {
            if (!sl.count) return null;
            const seg = (sl.count / grandTotal) * circumference;
            const dash = `${seg} ${circumference}`;
            const curOffset = -offset;
            offset += seg;
            return (
              <circle
                key={sl.key}
                cx="50" cy="50" r="38"
                fill="none"
                stroke={sl.color}
                strokeWidth="14"
                strokeDasharray={dash}
                strokeDashoffset={curOffset}
                transform="rotate(-90 50 50)"
              />
            );
          }) : null}
        </svg>
        <div className="position-absolute top-50 start-50 translate-middle text-center lh-sm">
          <div className="fw-bold fs-5 text-dark">{grandTotal.toLocaleString()}</div>
          <div className="text-muted" style={{ fontSize: 11 }}>Total</div>
        </div>
      </div>

      <div className="d-grid gap-2" style={{ minWidth: 115 }}>
        {slices.map((sl) => {
          const pct = grandTotal > 0 ? ((sl.count / grandTotal) * 100).toFixed(1) : '0.0';
          return (
            <div key={sl.key} className="d-flex align-items-center justify-content-between gap-3 small">
              <div className="d-flex align-items-center gap-2">
                <span className="rounded-circle d-inline-block" style={{ width: 9, height: 9, background: sl.color }} />
                <span className="text-muted">{sl.label}</span>
              </div>
              <span className="fw-bold text-dark tabular-nums">{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Delivery Reports Dashboard — combines executive delivery KPIs, daily delivery/failure curves,
 * channel breakdown donut, recent batch reports, searchable report table, CSV export, and detailed logs.
 */
export default function NotificationReportPage() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { activeColors } = useTenant();
  const [params, setParams] = useSearchParams();
  const [days, setDays] = useState(30);
  const [tableTab, setTableTab] = useState('reports'); // 'reports' | 'logs'
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [logPage, setLogPage] = useState(1);
  const [logSize, setLogSize] = useState(25);
  const [logChannel, setLogChannel] = useState('');
  const [logStatus, setLogStatus] = useState('');

  const batchId = params.get('batch') || '';
  const trackedBatch = UUID.test(batchId) ? batchId : '';

  const analytics = useApi('/school/notifications/analytics', { days }, can('notifications.export'));
  const logs = useApi('/school/notifications/delivery-logs', {
    days,
    batch_id: trackedBatch || undefined,
    channel: logChannel || undefined,
    delivery_status: logStatus || undefined,
    limit: logSize,
    offset: (logPage - 1) * logSize,
  }, can('notifications.export'));
  const batch = useApi(`/school/notifications/batches/${trackedBatch}`, undefined, Boolean(trackedBatch) && can('notifications.export'));

  const a = analytics.data;
  const totals = a?.totals || {};
  const channels = a?.channels || {};
  const reports = useMemo(() => a?.reports || [], [a?.reports]);
  const brandColor = activeColors?.primaryColor || '#5b3df5';

  const reportTypes = useMemo(
    () => [...new Set(reports.map((r) => String(r.category || 'general').toLowerCase()))],
    [reports],
  );

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((r) => {
      if (typeFilter && String(r.category || '').toLowerCase() !== typeFilter) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (q && !String(r.title || '').toLowerCase().includes(q) && !String(r.category || '').toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [reports, typeFilter, statusFilter, searchQuery]);

  const exportCsv = () => {
    const headers = ['#', 'Message Title', 'Type', 'Recipients', 'Delivered', 'Failed', 'Delivery Rate (%)', 'Sent At', 'Status'];
    const lines = [headers.map(escapeCsvCell).join(',')];
    filteredReports.forEach((r, idx) => {
      lines.push([
        idx + 1,
        r.title,
        typeMeta(r.category).label,
        r.recipients,
        r.delivered,
        r.failed,
        `${r.delivery_rate}%`,
        formatShortDateTime(r.sent_at),
        r.status,
      ].map(escapeCsvCell).join(','));
    });
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `delivery-reports-${days}d.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  if (!can('notifications.export')) {
    return (
      <>
        <PageHeader title={t('notifications.report.title', { defaultValue: 'Delivery Reports' })} />
        <div className="card-soft">
          <EmptyState
            icon={ShieldAlert}
            title={t('notifications.report.needsPermission', { defaultValue: 'Needs notifications.export' })}
            hint={t('notifications.report.needsPermissionHint', { defaultValue: 'Delivery records name every recipient, so the read is limited to roles granted notifications.export.' })}
          />
        </div>
      </>
    );
  }

  const totalMsg = totals.total_messages ?? totals.sent ?? 0;
  const deliveredMsg = totals.delivered ?? totals.sent ?? 0;
  const failedMsg = totals.failed ?? 0;
  const deliveryRate = totals.delivery_rate ?? (totalMsg ? Math.round((deliveredMsg / totalMsg) * 1000) / 10 : 0);

  const kpis = [
    {
      label: 'Total Messages',
      value: totalMsg.toLocaleString(),
      sub: `${totals.sends ?? 0} batches sent`,
      icon: Send,
      tint: '#f3f1ff',
      iconBg: '#e4deff',
      color: brandColor,
      spark: 'M0,26 C22,22 38,14 60,18 C82,22 104,10 140,8',
    },
    {
      label: 'Successfully Delivered',
      value: deliveredMsg.toLocaleString(),
      sub: `${totals.recipients_reached ?? 0} accounts reached`,
      icon: CheckCircle2,
      tint: '#ecfdf5',
      iconBg: '#d1fae5',
      color: '#16a34a',
      spark: 'M0,24 C25,20 48,16 74,10 C98,6 118,14 140,7',
    },
    {
      label: 'Failed Deliveries',
      value: failedMsg.toLocaleString(),
      sub: `${a?.scheduled_pending ?? 0} queued pending`,
      icon: AlertCircle,
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      color: '#ea580c',
      spark: 'M0,26 C28,24 52,20 78,24 C102,28 118,14 140,16',
    },
    {
      label: 'Delivery Rate',
      value: `${deliveryRate}%`,
      sub: `${Math.round((totals.read_rate || 0) * 100)}% read rate`,
      icon: Users,
      tint: '#eff6ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,25 C30,18 55,14 82,12 C108,10 124,6 140,6',
    },
  ];

  return (
    <div className="ndr-page d-grid gap-3">
      {/* ── HEADER BAR ── */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3">
        <div className="d-flex align-items-center gap-3">
          <span
            className="rounded-circle d-inline-flex align-items-center justify-content-center text-white shadow-sm flex-shrink-0"
            style={{ width: 46, height: 46, background: brandColor }}
          >
            <Send size={20} />
          </span>
          <div>
            <h1 className="h4 fw-bold mb-0 text-dark">Delivery Reports</h1>
            <div className="small text-muted">Track and monitor your messages delivery status</div>
          </div>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          <div className="input-group input-group-sm bg-white rounded-3 border" style={{ width: 'auto' }}>
            <span className="input-group-text bg-white border-0 pe-1 text-muted"><CalendarDays size={14} /></span>
            <select
              className="form-select form-select-sm border-0 bg-transparent fw-semibold"
              value={days}
              aria-label="Date window"
              onChange={(e) => { setDays(Number(e.target.value)); setLogPage(1); }}
            >
              {WINDOWS.map((d) => <option key={d} value={d}>Last {d} days</option>)}
            </select>
          </div>

          <button
            type="button"
            onClick={() => { analytics.reload(); logs.reload(); }}
            disabled={analytics.loading || logs.loading}
            className="btn btn-sm btn-light border rounded-3 d-inline-flex align-items-center gap-1"
            title="Refresh"
          >
            <RefreshCw size={14} className={analytics.loading ? 'spin' : ''} />
          </button>

          <button
            type="button"
            onClick={exportCsv}
            disabled={!filteredReports.length}
            className="btn btn-sm text-white rounded-3 px-3 fw-semibold d-inline-flex align-items-center gap-2"
            style={{ background: brandColor, borderColor: brandColor }}
          >
            <Download size={14} /> Export Report
          </button>
        </div>
      </div>

      {analytics.error && <ErrorState error={analytics.error} onRetry={analytics.reload} />}
      {analytics.loading && !a && <Spinner />}

      {a ? (
        <>
          {/* ── ROW 1: 4 SPARKLINE KPI CARDS ── */}
          <div className="row g-3">
            {kpis.map((k) => {
              const Icon = k.icon;
              return (
                <div key={k.label} className="col-6 col-xl-3">
                  <div className="ndr-kpi-card rounded-4 border p-3 h-100 position-relative overflow-hidden" style={{ background: k.tint }}>
                    <div className="d-flex align-items-start justify-content-between gap-2 position-relative" style={{ zIndex: 2 }}>
                      <div className="d-flex align-items-center gap-2 gap-sm-3">
                        <span
                          className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
                          style={{ width: 40, height: 40, background: k.iconBg, color: k.color }}
                        >
                          <Icon size={18} />
                        </span>
                        <div>
                          <div className="fw-bold fs-4 lh-sm text-dark tabular-nums">{k.value}</div>
                          <div className="small text-muted">{k.label}</div>
                        </div>
                      </div>
                      <span className="badge bg-white text-muted border fw-medium d-none d-sm-inline-block" style={{ fontSize: 10.5 }}>
                        {k.sub}
                      </span>
                    </div>
                    <Spark color={k.color} path={k.spark} />
                  </div>
                </div>
              );
            })}
          </div>

          {/* ── ROW 2: DELIVERY OVERVIEW + DELIVERY BY CHANNEL + RECENT REPORTS ── */}
          <div className="row g-3">
            {/* Delivery Overview Spline Chart */}
            <div className="col-12 col-xl-5">
              <div className="card-soft rounded-4 p-3 h-100 bg-white">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <div className="fw-bold d-flex align-items-center gap-2 text-dark">
                    <BarChart3 size={16} style={{ color: brandColor }} />
                    <span>Delivery Overview</span>
                  </div>
                  <div className="d-flex align-items-center gap-3 small">
                    <span className="d-inline-flex align-items-center gap-1 text-muted">
                      <span className="rounded-circle d-inline-block" style={{ width: 8, height: 8, background: brandColor }} /> Delivered
                    </span>
                    <span className="d-inline-flex align-items-center gap-1 text-muted">
                      <span className="rounded-circle d-inline-block" style={{ width: 8, height: 8, background: '#f97316' }} /> Failed
                    </span>
                  </div>
                </div>
                <DeliverySplineChart byDay={a.by_day} brandColor={brandColor} />
              </div>
            </div>

            {/* Delivery by Channel Donut */}
            <div className="col-12 col-md-6 col-xl-3">
              <div className="card-soft rounded-4 p-3 h-100 bg-white d-flex flex-column justify-content-between">
                <div className="fw-bold d-flex align-items-center gap-2 text-dark mb-2">
                  <BarChart3 size={16} style={{ color: brandColor }} />
                  <span>Delivery by Channel</span>
                </div>
                <ChannelDonut channels={channels} inboxCount={totals.sent ?? 0} />
                <div className="small text-muted text-center border-top pt-2 mt-1" style={{ fontSize: 11 }}>
                  {a.devices?.registered ?? 0} registered devices · {a.push_errors?.length ?? 0} push error codes
                </div>
              </div>
            </div>

            {/* Recent Reports Card */}
            <div className="col-12 col-md-6 col-xl-4">
              <div className="card-soft rounded-4 p-3 h-100 bg-white d-flex flex-column">
                <div className="d-flex justify-content-between align-items-center mb-2">
                  <div className="fw-bold d-flex align-items-center gap-2 text-dark">
                    <Megaphone size={16} style={{ color: brandColor }} />
                    <span>Recent Reports</span>
                  </div>
                  <Link to="/school/send-notice" className="small text-decoration-none fw-semibold" style={{ color: brandColor }}>
                    Send Notice →
                  </Link>
                </div>

                {reports.length === 0 ? (
                  <div className="my-auto"><EmptyState icon={BellRing} title="No sent batches in this window" /></div>
                ) : (
                  <div className="d-grid gap-2 mt-1">
                    {reports.slice(0, 4).map((rep) => {
                      const tm = typeMeta(rep.category);
                      return (
                        <button
                          key={rep.batch_id}
                          type="button"
                          onClick={() => setParams({ batch: rep.batch_id })}
                          className="ndr-recent-row d-flex align-items-center justify-content-between gap-2 p-2 rounded-3 border bg-white text-start w-100"
                        >
                          <div className="d-flex align-items-center gap-2 min-width-0">
                            <span
                              className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                              style={{ width: 34, height: 34, background: tm.bg, color: tm.color }}
                            >
                              <Mail size={15} />
                            </span>
                            <div className="min-width-0">
                              <div className="small fw-semibold text-dark text-truncate">{rep.title}</div>
                              <div className="text-muted text-truncate" style={{ fontSize: 11 }}>
                                {formatShortDateTime(rep.sent_at)}
                              </div>
                            </div>
                          </div>
                          <span className={`badge rounded-pill px-2 py-1 flex-shrink-0 ${
                            rep.status === 'delivered'
                              ? 'bg-success bg-opacity-10 text-success'
                              : rep.status === 'failed'
                                ? 'bg-danger bg-opacity-10 text-danger'
                                : 'bg-warning bg-opacity-10 text-warning'
                          }`}>
                            {humanize(rep.status)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      ) : null}

      {trackedBatch ? <BatchCard batch={batch} onClear={() => setParams(() => ({}))} /> : null}

      {/* ── ROW 3: ALL DELIVERY REPORTS TABLE + RAW DELIVERY LOGS TOGGLE ── */}
      <div className="card-soft rounded-4 p-3 bg-white">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pb-3 mb-3 border-bottom">
          <div className="d-flex align-items-center gap-2">
            <List size={17} style={{ color: brandColor }} />
            <h2 className="h6 fw-bold mb-0 text-dark">All Delivery Reports</h2>
            <div className="btn-group btn-group-sm ms-2" role="tablist">
              <button
                type="button"
                className={`btn btn-sm ${tableTab === 'reports' ? 'btn-primary' : 'btn-light border'}`}
                onClick={() => setTableTab('reports')}
              >
                Campaigns ({filteredReports.length})
              </button>
              <button
                type="button"
                className={`btn btn-sm ${tableTab === 'logs' ? 'btn-primary' : 'btn-light border'}`}
                onClick={() => setTableTab('logs')}
              >
                Per-Recipient Log ({logs.total ?? 0})
              </button>
            </div>
          </div>

          {tableTab === 'reports' ? (
            <div className="d-flex flex-wrap align-items-center gap-2">
              <select
                className="form-select form-select-sm"
                style={{ width: 130 }}
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                aria-label="Filter by type"
              >
                <option value="">All Types</option>
                {reportTypes.map((c) => <option key={c} value={c}>{typeMeta(c).label}</option>)}
              </select>
              <select
                className="form-select form-select-sm"
                style={{ width: 130 }}
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
              >
                <option value="">All Status</option>
                <option value="delivered">Delivered</option>
                <option value="partial">Partial</option>
                <option value="failed">Failed</option>
              </select>
              <div className="input-group input-group-sm" style={{ width: 220 }}>
                <input
                  className="form-control"
                  placeholder="Search reports..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <span className="input-group-text text-white border-0" style={{ background: brandColor }}>
                  <Search size={13} />
                </span>
              </div>
            </div>
          ) : (
            <div className="d-flex flex-wrap align-items-center gap-2">
              <select className="form-select form-select-sm" style={{ width: 120 }} value={logChannel}
                onChange={(e) => { setLogChannel(e.target.value); setLogPage(1); }}>
                <option value="">All Channels</option>
                {CHANNELS.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}
              </select>
              <select className="form-select form-select-sm" style={{ width: 120 }} value={logStatus}
                onChange={(e) => { setLogStatus(e.target.value); setLogPage(1); }}>
                <option value="">All Outcomes</option>
                {OUTCOMES.map((s) => <option key={s} value={s}>{humanize(s)}</option>)}
              </select>
              <select className="form-select form-select-sm" style={{ width: 90 }} value={logSize}
                onChange={(e) => { setLogSize(Number(e.target.value)); setLogPage(1); }}>
                {LOG_SIZES.map((s) => <option key={s} value={s}>{s}/pg</option>)}
              </select>
            </div>
          )}
        </div>

        {tableTab === 'reports' ? (
          filteredReports.length === 0 ? (
            <EmptyState icon={BellRing} title="No delivery reports match your filter" />
          ) : (
            <div className="table-responsive">
              <table className="table table-hover align-middle mb-0 small">
                <thead className="table-light text-muted">
                  <tr>
                    <th style={{ width: 42 }}>#</th>
                    <th>Message Title</th>
                    <th>Type</th>
                    <th className="text-end">Recipients</th>
                    <th className="text-end">Delivered</th>
                    <th className="text-end">Failed</th>
                    <th style={{ minWidth: 165 }}>Delivery Rate</th>
                    <th>Sent At</th>
                    <th>Status</th>
                    <th className="text-end">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredReports.map((r, idx) => {
                    const tm = typeMeta(r.category);
                    return (
                      <tr key={r.batch_id}>
                        <td className="text-muted tabular-nums">{idx + 1}</td>
                        <td className="fw-semibold text-dark">{r.title}</td>
                        <td>
                          <span className="badge rounded-2 px-2 py-1 fw-medium" style={{ background: tm.bg, color: tm.color }}>
                            {tm.label}
                          </span>
                        </td>
                        <td className="text-end tabular-nums">{r.recipients}</td>
                        <td className="text-end tabular-nums fw-semibold">{r.delivered}</td>
                        <td className="text-end tabular-nums text-danger">{r.failed}</td>
                        <td>
                          <div className="d-flex align-items-center gap-2">
                            <span className="fw-semibold tabular-nums" style={{ width: 44 }}>{r.delivery_rate}%</span>
                            <div className="progress flex-grow-1" style={{ height: 6 }}>
                              <div
                                className={`progress-bar ${r.delivery_rate >= 90 ? 'bg-success' : r.delivery_rate >= 60 ? 'bg-warning' : 'bg-danger'}`}
                                style={{ width: `${Math.min(100, r.delivery_rate)}%` }}
                              />
                            </div>
                          </div>
                        </td>
                        <td className="text-muted text-nowrap">{formatShortDateTime(r.sent_at)}</td>
                        <td>
                          <span className={`badge rounded-pill px-2 py-1 ${
                            r.status === 'delivered'
                              ? 'bg-success bg-opacity-10 text-success'
                              : r.status === 'failed'
                                ? 'bg-danger bg-opacity-10 text-danger'
                                : 'bg-warning bg-opacity-10 text-warning'
                          }`}>
                            ● {humanize(r.status)}
                          </span>
                        </td>
                        <td className="text-end">
                          <button
                            type="button"
                            className="btn btn-sm btn-light border py-0 px-2"
                            title="Inspect batch details"
                            onClick={() => setParams({ batch: r.batch_id })}
                          >
                            <Eye size={13} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <DataTable
            columns={logColumns(t)}
            rows={logs.data || []}
            total={logs.total ?? 0}
            page={logPage}
            pageSize={logSize}
            onPage={setLogPage}
            loading={logs.loading}
            error={logs.error}
            onRetry={logs.reload}
            dense
            rowKey={(r) => r.id || `${r.recipient_user_id}-${r.channel}-${r.attempt}-${r.created_at}`}
            empty={t('notifications.report.logEmpty', { defaultValue: 'Nothing was delivered in this window with these filters.' })}
          />
        )}
      </div>
    </div>
  );
}

/** One send, every recipient: what the composer's confirmation screen promised and who actually received it. */
function BatchCard({ batch, onClear }) {
  const { t } = useTranslation();
  if (batch.loading && !batch.data) return <div className="card-soft p-3"><Spinner label={t('common.loading')} /></div>;
  if (batch.error) return <div><ErrorState error={batch.error} onRetry={batch.reload} /></div>;
  const b = batch.data;
  if (!b) return null;

  return (
    <div className="card-soft p-3 rounded-4 bg-white border">
      <div className="d-flex justify-content-between align-items-start gap-2 flex-wrap mb-2">
        <div>
          <div className="fw-semibold">{b.title}</div>
          <div className="small text-muted">
            {t(`notifications.categories.${b.category}`, { defaultValue: humanize(b.category) })}
            {b.priority && b.priority !== 'normal' ? <> · {humanize(b.priority)}</> : null}
            <> · {dateTime(b.created_at)}</>
          </div>
        </div>
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClear}>
          Close batch detail
        </button>
      </div>
      <div className="row g-3 mb-3">
        <div className="col-6 col-lg-3">
          <StatCard label="Inboxes written" value={b.recipients} icon={Mail} />
        </div>
        <div className="col-6 col-lg-3">
          <StatCard label="Already opened" value={b.read} icon={Activity} tone="ok" />
        </div>
        {b.requires_ack ? (
          <div className="col-6 col-lg-3">
            <StatCard label="Acknowledged" value={`${b.acknowledged ?? 0}/${b.recipients}`} icon={ShieldCheck}
              tone={b.acknowledged === b.recipients ? 'ok' : 'warn'} />
          </div>
        ) : null}
        <div className="col-12 col-lg-6">
          <div className="small fw-semibold mb-1">Channel tally</div>
          <div className="d-flex flex-wrap gap-1">
            {b.channels.length
              ? b.channels.map((c) => <Badge key={c.key} tone={c.key.endsWith('.sent') ? 'ok' : c.key.endsWith('.failed') ? 'danger' : 'warn'}>{humanize(c.key.replace('.', ' '))} · {c.value}</Badge>)
              : <span className="small text-muted">Inbox-only send (no push/email logs recorded).</span>}
          </div>
        </div>
      </div>
      <DataTable
        columns={logColumns(t)}
        rows={b.deliveries.slice(0, 25)}
        dense
        rowKey={(r) => `${r.recipient_user_id}-${r.channel}-${r.attempt}-${r.sent_at}`}
        empty="No external channel logs for this batch."
      />
    </div>
  );
}

function logColumns(t) {
  return [
    { key: 'created_at', label: t('common.date'), width: 165, render: (r) => <span className="small tabular-nums">{dateTime(r.created_at || r.sent_at)}</span> },
    {
      key: 'channel',
      label: t('notifications.report.channel', { defaultValue: 'Channel' }),
      width: 110,
      render: (r) => <Badge tone={r.channel === 'push' ? 'brand' : r.channel === 'email' ? 'info' : 'neutral'}>{humanize(r.channel)}</Badge>,
    },
    { key: 'delivery_status', label: t('common.status'), type: 'status', width: 110 },
    {
      key: 'recipient_user_id',
      label: t('notifications.report.recipient', { defaultValue: 'Recipient' }),
      width: 130,
      render: (r) => <span className="small text-muted" title={r.recipient_user_id}>{String(r.recipient_user_id || '').slice(0, 8)}</span>,
    },
    {
      key: 'provider_code',
      label: t('notifications.report.code', { defaultValue: 'Answer' }),
      width: 150,
      render: (r) => (r.provider_code ? <span className="small text-capitalize">{r.provider_code}</span> : <span className="text-muted">—</span>),
    },
    { key: 'attempt', label: t('notifications.report.attempt', { defaultValue: 'Try' }), width: 70 },
    {
      key: 'error_message',
      label: t('sections.summary', { defaultValue: 'Detail' }),
      render: (r) => <span className="small">{r.error_message || <span className="text-muted">—</span>}</span>,
    },
  ];
}
