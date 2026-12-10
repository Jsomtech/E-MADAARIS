/**
 * Student Council Elections — the election officer's console.
 *
 * One election at a time: schedule it, register candidates against real learner records,
 * approve and publish them, watch live turnout & countdowns, close it and publish results.
 * The ballot itself lives in the Student Portal; staff consoles only ever see aggregate counts
 * and anonymized participation stats so the secret ballot remains secret.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  Activity, ArrowRight, Ban, BarChart3, Calendar, CheckCircle2, ClipboardList, Clock,
  Download, Edit3, Eye, FileSpreadsheet, FileText, Filter, Flag, History, Layers,
  Loader2, Lock, Megaphone, Pause, Play, Plus, RefreshCw, Search, Settings,
  ShieldCheck, SlidersHorizontal, SquareUser, Timer, Trash2, Trophy, Unlock,
  UserPlus, Users, Vote, X,
} from 'lucide-react';
import { apiDelete, apiPatch, apiPost, downloadFile } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import {
  Badge, EmptyState, ErrorState, PageHeader, Spinner, StatCard, StatusBadge, dateTime,
} from '../../components/ui/Basics.jsx';
import { BarView, ChartCard, DoughnutView } from '../../components/ui/Charts.jsx';
import ResultsBoard from '../../components/elections/ResultsBoard.jsx';
import CandidateRegistrationView from '../../components/elections/CandidateRegistrationView.jsx';
import { Modal, ConfirmDialog } from '../../components/ui/Modal.jsx';

const ELECTION_FILE = 'supabase/migrations/0022_elections.sql';
const isMigrationGap = (error) => /0022_elections\.sql/.test(String(error?.message || ''));

const TABS = ['candidates', 'live', 'results', 'schedule', 'participation', 'reports', 'history', 'audit'];
const TIMEZONES = ['Africa/Mogadishu', 'Africa/Nairobi', 'Africa/Djibouti', 'Africa/Khartoum', 'Europe/London', 'UTC', 'Asia/Dubai'];
const PROGRESS_PALETTE = ['#2563eb', '#16a34a', '#7c3aed', '#10b981', '#0891b2', '#d97706'];

const toLocalInput = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocalInput = (value) => (value ? new Date(value).toISOString() : '');
const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
const pad2 = (n) => String(Math.max(0, Math.floor(n))).padStart(2, '0');

function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || '#5b3df5').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '5').slice(0, 6);
  const int = Number.parseInt(full, 16);
  if (Number.isNaN(int)) return `rgba(91, 61, 245, ${alpha})`;
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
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

function relativeTimeLabel(iso) {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec} sec ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} min ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} hr ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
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

function VotingProgressRing({ percentage = 0, brandColor }) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(percentage) || 0)));
  const r = 34;
  const c = 2 * Math.PI * r;
  const dash = (pct / 100) * c;
  return (
    <svg width="88" height="88" viewBox="0 0 88 88" className="flex-shrink-0" role="img" aria-label={`${pct}% turnout`}>
      <circle cx="44" cy="44" r={r} fill="none" stroke="#e2e8f0" strokeWidth="9" />
      <circle
        cx="44"
        cy="44"
        r={r}
        fill="none"
        stroke={brandColor}
        strokeWidth="9"
        strokeLinecap="round"
        strokeDasharray={`${dash} ${c - dash}`}
        transform="rotate(-90 44 44)"
      />
      <text x="44" y="48" textAnchor="middle" fontSize="15" fontWeight="700" fill="#0f172a">
        {pct}%
      </text>
    </svg>
  );
}

/** A missing migration is a setup step, not a crash: name the file and offer Retry. */
function GapNotice({ error, onRetry, t }) {
  if (!isMigrationGap(error)) return <ErrorState error={error} onRetry={onRetry} />;
  return (
    <div className="card-soft p-4 rounded-4">
      <div className="d-flex gap-3 align-items-start">
        <div className="stat-icon tone-warn flex-shrink-0"><ShieldCheck size={20} /></div>
        <div className="min-width-0">
          <div className="fw-semibold">{t('elections.setupTitle', { defaultValue: 'Elections are not switched on in the database yet' })}</div>
          <div className="small text-muted mt-1">
            {t('elections.setupHint', {
              defaultValue: 'Run {{file}} once in the Supabase SQL editor. It creates the election tables, the one-vote rule and the clock that opens and closes voting, then press Retry here.',
              file: ELECTION_FILE,
            })}
          </div>
          <div className="small font-monospace text-muted mt-2">{ELECTION_FILE}</div>
          <button type="button" className="btn btn-sm btn-outline-primary mt-3" onClick={onRetry}>{t('common.retry', { defaultValue: 'Retry' })}</button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, subtitle, actions, children, className }) {
  return (
    <div className={`bg-white rounded-4 border p-3 p-lg-4 shadow-xs mb-3 ${className || ''}`}>
      <div className="d-flex justify-content-between align-items-start gap-2 mb-3 flex-wrap">
        <div className="min-width-0">
          <div className="fw-bold text-dark">{title}</div>
          {subtitle && <div className="small text-muted">{subtitle}</div>}
        </div>
        {actions}
      </div>
      {children}
    </div>
  );
}

export default function ElectionsPage({ query = {} }) {
  const { t, i18n } = useTranslation();
  const { can } = useAuth();
  const { activeColors } = useTenant();
  const brandColor = activeColors?.primaryColor || '#5b3df5';

  const initialTab = query.tab === 'overview' ? 'candidates' : (TABS.includes(query.tab) ? query.tab : 'candidates');
  const [tab, setTab] = useState(initialTab);
  const [selectedId, setSelectedId] = useState(query.election_id || '');
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null);
  const [regView, setRegView] = useState(null); // null | { mode: 'create' | 'edit', row? }
  const [profileCandidate, setProfileCandidate] = useState(null);
  const [decision, setDecision] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const allowed = Boolean(can('elections.view'));
  const list = useApi(allowed ? '/school/elections' : null, null, allowed);
  const elections = list.data?.elections || [];
  const currentId = useMemo(() => {
    if (selectedId && elections.some((e) => e.id === selectedId)) return selectedId;
    const live = elections.find((e) => e.status === 'active') || elections[0];
    return live?.id || '';
  }, [elections, selectedId]);

  const overview = useApi(allowed && currentId ? `/school/elections/${currentId}/overview` : null, null, allowed && Boolean(currentId));
  const candidates = useApi(allowed && currentId ? `/school/elections/${currentId}/candidates` : null, null, allowed && Boolean(currentId));
  const participation = useApi(allowed && currentId ? `/school/elections/${currentId}/participation` : null, null, allowed && Boolean(currentId));
  const auditTrail = useApi(allowed && currentId ? `/school/elections/${currentId}/audit` : null, null, allowed && Boolean(currentId));

  const election = overview.data?.election || elections.find((e) => e.id === currentId) || null;
  const stats = overview.data?.stats || {};
  const positions = overview.data?.positions || candidates.data?.positions || [];
  const candidateRows = candidates.data?.candidates || [];
  const scoreboard = overview.data?.results || [];
  const turnout = participation.data || overview.data?.turnout || {};
  const auditEntries = auditTrail.data?.entries || [];

  const canManage = Boolean(can('elections.manage'));
  const canCreate = Boolean(can('elections.create'));
  const canEdit = Boolean(can('elections.edit'));
  const canApprove = Boolean(can('elections.approve'));
  const canPublish = Boolean(can('elections.publish'));
  const canExport = Boolean(can('elections.export'));
  const locked = Boolean(election?.opened_at) || ['active', 'paused', 'closed', 'cancelled'].includes(election?.status);

  /** Sync live ticking countdown against server clock. */
  const serverDeltaMs = useMemo(() => {
    if (!election?.now) return 0;
    const parsed = new Date(election.now).getTime();
    return Number.isNaN(parsed) ? 0 : parsed - Date.now();
  }, [election?.now]);

  const [nowTick, setNowTick] = useState(Date.now());
  useEffect(() => {
    if (!election || !['active', 'scheduled'].includes(election.status)) return undefined;
    const iv = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [election?.id, election?.status]);

  /** Background 15s data refresh so vote tallies and turnout update live without manual reload. */
  useEffect(() => {
    if (!election || (election.status !== 'active' && election.status !== 'scheduled')) return undefined;
    const timer = setInterval(() => {
      overview.refetch();
      participation.refetch();
      auditTrail.refetch();
    }, 15_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [election?.id, election?.status]);

  const reloadAll = () => {
    list.reload();
    overview.reload();
    candidates.reload();
    participation.reload();
    auditTrail.reload();
  };

  const call = async (fn, message) => {
    setBusy(true);
    try {
      await fn();
      if (message) toast.success(message);
      reloadAll();
      return true;
    } catch (error) {
      toast.error(error.message || String(error));
      return false;
    } finally {
      setBusy(false);
      setConfirming(null);
    }
  };

  const setStatus = (action, reason) => call(
    () => apiPost(`/school/elections/${currentId}/status`, { action, ...(reason ? { reason } : {}) }),
    t('elections.windowUpdated', { defaultValue: 'The voting window was updated.' }),
  );

  /** Lookup live votes/rank/percentage per candidate from scoreboard. */
  const candidateMetricsById = useMemo(() => {
    const map = new Map();
    for (const seat of scoreboard) {
      for (const item of seat.candidates || []) {
        map.set(item.candidate_id, {
          votes: Number(item.votes || 0),
          percentage: Number(item.percentage || 0),
          ranking: item.ranking || null,
          result_status: item.status || null,
          total_seat_votes: Number(seat.total_valid_votes || 0),
        });
      }
    }
    return map;
  }, [scoreboard]);

  /** Sort candidates in display order: rank/votes descending when votes exist, otherwise creation order. */
  const enrichedCandidates = useMemo(() => {
    const posMap = new Map(positions.map((p) => [p.id, p]));
    return candidateRows.map((c, idx) => {
      const m = candidateMetricsById.get(c.id) || { votes: 0, percentage: 0, ranking: null, result_status: null };
      const pos = posMap.get(c.position_id);
      return {
        ...c,
        position_name: pos?.position_name || 'Candidate',
        position_key: pos?.position_key || '',
        votes: m.votes,
        percentage: m.percentage,
        ranking: m.ranking || (idx + 1),
        result_status: m.result_status,
      };
    });
  }, [candidateRows, positions, candidateMetricsById]);

  if (!allowed) {
    return (
      <>
        <PageHeader title={t('elections.title', { defaultValue: 'Student council elections' })} />
        <div className="alert alert-warning small">
          {t('elections.noView', { defaultValue: 'Your role cannot read elections (elections.view).' })}
        </div>
      </>
    );
  }

  const firstError = list.error || overview.error;

  // Dedicated Candidate Registration / Edit screen
  if (regView && election) {
    return (
      <CandidateRegistrationView
        mode={regView.mode}
        row={regView.row}
        election={election}
        positions={positions}
        totalCandidates={candidateRows.length}
        nextRankNumber={regView.mode === 'edit' ? (regView.row?.ranking || 1) : (candidateRows.length + 1)}
        locked={locked}
        onBack={() => setRegView(null)}
        onViewCandidates={() => { setRegView(null); setTab('candidates'); }}
        onSaved={() => {
          setRegView(null);
          setTab('candidates');
          reloadAll();
        }}
        t={t}
        locale={i18n.language}
      />
    );
  }

  const kpis = [
    {
      label: t('elections.kpis.totalStudents', { defaultValue: 'Total Students' }),
      value: Number(stats.registered_learners || 0).toLocaleString(),
      sub: `${candidateRows.length} ${t('elections.running', { defaultValue: 'candidates' })}`,
      icon: Users,
      color: '#2563eb',
      tint: '#eff6ff',
      iconBg: '#dbeafe',
      spark: 'M0,26 C24,25 46,16 70,19 C96,22 118,8 140,12',
    },
    {
      label: t('elections.kpis.eligibleVoters', { defaultValue: 'Eligible Voters' }),
      value: Number(stats.eligible_voters || 0).toLocaleString(),
      sub: stats.registered_learners
        ? `${Math.round(((stats.eligible_voters || 0) / Math.max(1, stats.registered_learners)) * 100)}% active`
        : 'ready',
      icon: ShieldCheck,
      color: '#16a34a',
      tint: '#ecfdf5',
      iconBg: '#dcfce7',
      spark: 'M0,28 C28,22 52,20 78,15 C104,11 122,9 140,7',
    },
    {
      label: t('elections.kpis.votesCast', { defaultValue: 'Votes Cast' }),
      value: Number(stats.votes_cast ?? turnout.voted ?? 0).toLocaleString(),
      sub: `${stats.participation_percentage ?? turnout.percentage ?? 0}% turnout`,
      icon: Vote,
      color: brandColor,
      tint: hexToRgba(brandColor, 0.08),
      iconBg: hexToRgba(brandColor, 0.16),
      spark: 'M0,29 C30,27 56,19 84,14 C110,9 125,6 140,5',
    },
    {
      label: t('elections.kpis.positions', { defaultValue: 'Positions' }),
      value: positions.length || 2,
      sub: `${stats.approved_candidates ?? 0} approved`,
      icon: Trophy,
      color: '#d97706',
      tint: '#fff7ed',
      iconBg: '#ffedd5',
      spark: 'M0,24 C26,22 50,24 76,17 C102,10 124,13 140,9',
    },
  ];

  const navTabs = [
    { key: 'candidates', label: t('elections.tabs.candidates', { defaultValue: 'Candidates' }), icon: Users },
    { key: 'live', label: t('elections.tabs.votingLive', { defaultValue: 'Voting Live' }), icon: Vote },
    { key: 'results', label: t('elections.tabs.results', { defaultValue: 'Results' }), icon: Trophy },
    { key: 'schedule', label: t('elections.tabs.settings', { defaultValue: 'Election Settings' }), icon: Settings },
    { key: 'participation', label: t('elections.tabs.participation', { defaultValue: 'Participation' }), icon: BarChart3 },
    { key: 'reports', label: t('elections.tabs.reports', { defaultValue: 'Reports' }), icon: FileText },
    { key: 'history', label: t('elections.tabs.history', { defaultValue: 'History' }), icon: History },
    { key: 'audit', label: t('elections.tabs.audit', { defaultValue: 'Audit Log' }), icon: ClipboardList },
  ];

  const showSidebar = ['candidates', 'live', 'results', 'schedule'].includes(tab);

  return (
    <div className="d-grid gap-3">
      {/* ── TOP BRANDED HERO BANNER ───────────────────────────────────────── */}
      <div
        className="rounded-4 p-3 p-lg-4 text-white position-relative overflow-hidden shadow-sm"
        style={{
          background: `linear-gradient(120deg, ${brandColor} 0%, ${hexToRgba(brandColor, 0.85)} 62%, ${hexToRgba(brandColor, 0.7)} 100%)`,
        }}
      >
        <div
          aria-hidden="true"
          className="position-absolute rounded-circle"
          style={{ width: 280, height: 280, top: -90, right: -40, background: 'rgba(255,255,255,0.08)' }}
        />
        <div
          aria-hidden="true"
          className="position-absolute rounded-circle"
          style={{ width: 170, height: 170, bottom: -60, right: 180, background: 'rgba(255,255,255,0.06)' }}
        />

        <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 position-relative" style={{ zIndex: 2 }}>
          <div className="d-flex align-items-center gap-3 min-width-0">
            {/* Ballot Box Illustration */}
            <div
              className="rounded-4 d-none d-sm-flex align-items-center justify-content-center flex-shrink-0"
              style={{ width: 76, height: 76, background: 'rgba(255,255,255,0.16)', backdropFilter: 'blur(4px)' }}
            >
              <svg width="52" height="52" viewBox="0 0 64 64" fill="none" aria-hidden="true">
                <rect x="10" y="28" width="44" height="28" rx="6" fill="#ffffff" fillOpacity="0.92" />
                <rect x="20" y="34" width="24" height="4" rx="2" fill={brandColor} fillOpacity="0.7" />
                <rect x="23" y="10" width="18" height="24" rx="3" fill="#fde68a" stroke="#ffffff" strokeWidth="2" transform="rotate(-8 32 22)" />
                <circle cx="32" cy="46" r="5" fill={brandColor} />
                <path d="M29.8 46.2l1.6 1.5 3-3" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>

            <div className="min-width-0">
              <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
                <span className="badge bg-white bg-opacity-25 text-white fw-semibold rounded-pill px-2 py-1" style={{ fontSize: 11 }}>
                  {election?.title || t('elections.title', { defaultValue: 'Student Council' })}
                </span>
                {election?.status && (
                  <span className="badge bg-white text-dark fw-semibold rounded-pill px-2 py-1 text-uppercase" style={{ fontSize: 10.5 }}>
                    {election.status}
                  </span>
                )}
              </div>
              <h1 className="h3 fw-bold mb-1 text-white">
                {t('elections.title', { defaultValue: 'Student Council Elections' })}
              </h1>
              <div className="small text-white text-opacity-90">
                {t('elections.heroSub', { defaultValue: "Let's choose our student leaders together" })}
              </div>
              <div className="small fst-italic text-white text-opacity-75 mt-1">
                “{election?.description || t('elections.heroQuote', { defaultValue: 'Your voice matters for a better school community.' })}”
              </div>
            </div>
          </div>

          {/* Right Side Period + Election Switcher + Actions */}
          <div className="d-flex flex-wrap align-items-center gap-2 ms-auto">
            {election && (
              <div
                className="rounded-3 px-3 py-2 d-flex align-items-center gap-2"
                style={{ background: 'rgba(255,255,255,0.16)', border: '1px solid rgba(255,255,255,0.22)' }}
              >
                <Calendar size={18} className="text-white flex-shrink-0" />
                <div className="lh-sm">
                  <div className="text-white text-opacity-75" style={{ fontSize: 11 }}>
                    {t('elections.electionPeriodLabel', { defaultValue: 'Election Period:' })}
                  </div>
                  <div className="fw-semibold small text-white text-nowrap">
                    {formatPeriodShort(election.start_at, election.end_at, i18n.language)}
                  </div>
                </div>
              </div>
            )}

            {elections.length > 1 && (
              <select
                className="form-select form-select-sm bg-white text-dark fw-semibold border-0 rounded-3"
                style={{ maxWidth: 210, height: 42 }}
                value={currentId}
                onChange={(e) => setSelectedId(e.target.value)}
                aria-label={t('elections.pickElection', { defaultValue: 'Choose an election' })}
              >
                {elections.map((e) => (
                  <option key={e.id} value={e.id}>{e.title} ({e.status})</option>
                ))}
              </select>
            )}

            {election && (
              <button
                type="button"
                className="btn btn-light rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
                style={{ color: brandColor }}
                onClick={() => setTab(tab === 'schedule' ? 'results' : 'schedule')}
              >
                <span>{t('elections.viewDetails', { defaultValue: 'View Details' })}</span>
                <ArrowRight size={14} />
              </button>
            )}

            {canCreate && (
              <button
                type="button"
                className="btn rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 text-white"
                style={{ background: 'rgba(15, 23, 42, 0.25)', border: '1px solid rgba(255,255,255,0.28)' }}
                onClick={() => setCreating(true)}
              >
                <Plus size={14} />
                <span>{t('elections.newElection', { defaultValue: 'New Election' })}</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {list.loading && !elections.length ? <Spinner /> : null}
      {firstError && list.data?.enabled !== false ? <GapNotice error={firstError} onRetry={list.reload} t={t} /> : null}

      {list.data?.enabled === false && (
        <div className="alert alert-warning rounded-4 small d-flex gap-2 align-items-start mb-0">
          <ShieldCheck size={16} className="flex-shrink-0 mt-1" />
          <div className="min-width-0">
            <div className="fw-semibold">{t('elections.disabledTitle', { defaultValue: 'The election module is switched off for this school' })}</div>
            <div>
              {t('elections.disabledHint', { defaultValue: 'The platform administrator controls this. Learners cannot see candidates or cast a ballot until it is turned back on — the schedule and the candidates you have entered are kept.' })}
            </div>
          </div>
        </div>
      )}

      {!list.loading && !firstError && !elections.length && list.data?.enabled !== false && (
        <Section
          title={t('elections.noneYet', { defaultValue: 'No election configured yet' })}
          subtitle={t('elections.noneYetHint', { defaultValue: 'Create an election, register enrolled learners as candidates, approve and publish them, then open the voting window.' })}
        >
          {canCreate ? (
            <button
              type="button"
              className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2"
              style={{ background: brandColor }}
              onClick={() => setCreating(true)}
            >
              <Plus size={14} /> {t('elections.newElection', { defaultValue: 'Create First Election' })}
            </button>
          ) : (
            <div className="small text-muted">{t('elections.needCreate', { defaultValue: 'Creating an election needs the elections.create permission.' })}</div>
          )}
        </Section>
      )}

      {elections.length > 0 && list.data?.enabled !== false && (
        <>
          {/* ── ROW 1: 4 PASTEL SPARKLINE KPI CARDS ──────────────────────── */}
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
                          <div className="fw-bold fs-5 lh-sm text-dark tabular-nums text-truncate">
                            {overview.loading && !overview.data ? '…' : k.value}
                          </div>
                          <div className="small text-muted">{k.label}</div>
                        </div>
                      </div>
                      <span className="badge bg-white text-muted border fw-medium d-none d-sm-inline-block" style={{ fontSize: 10.5 }}>
                        {k.sub}
                      </span>
                    </div>
                    <Spark idPrefix="el" color={k.color} path={k.spark} />
                  </div>
                </div>
              );
            })}
          </div>

          {Number(stats.learners_without_accounts || 0) > 0 && (
            <div className="alert alert-warning rounded-4 small d-flex align-items-center gap-2 mb-0 py-2">
              <ShieldCheck size={15} className="flex-shrink-0" />
              <span>
                {t('elections.noAccountWarning', {
                  defaultValue: '{{n}} active learner(s) have no sign-in account yet, so they cannot cast a ballot and are excluded from Eligible Voters. Create their accounts under Student Records.',
                  n: Number(stats.learners_without_accounts),
                })}
              </span>
            </div>
          )}

          {/* ── ROW 2: PILL TABS BAR + ACTION BUTTONS ─────────────────────── */}
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 bg-white p-2 rounded-4 border shadow-xs">
            <div className="d-flex flex-wrap gap-1">
              {navTabs.map((tb) => {
                const active = tab === tb.key;
                const Icon = tb.icon;
                return (
                  <button
                    key={tb.key}
                    type="button"
                    onClick={() => setTab(tb.key)}
                    className={`btn btn-sm rounded-3 px-3 py-2 d-inline-flex align-items-center gap-2 fw-semibold ${
                      active ? 'text-white' : 'btn-light bg-transparent text-dark border-0'
                    }`}
                    style={active ? { background: brandColor } : undefined}
                  >
                    <Icon size={14} />
                    <span>{tb.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="d-flex align-items-center gap-2">
              {canCreate && !locked && (
                <button
                  type="button"
                  className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1 shadow-xs"
                  style={{ background: brandColor }}
                  onClick={() => setRegView({ mode: 'create' })}
                >
                  <UserPlus size={14} />
                  <span>{t('elections.addCandidate', { defaultValue: 'Register Candidate' })}</span>
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm btn-light border rounded-3 px-2 py-2"
                onClick={reloadAll}
                title={t('common.refresh', { defaultValue: 'Refresh' })}
              >
                <RefreshCw size={14} className={overview.loading || candidates.loading ? 'animate-spin' : ''} />
              </button>
            </div>
          </div>

          {/* ── MAIN WORKSPACE ─────────────────────────────────────────────── */}
          <div className="row g-3 g-lg-4 align-items-start">
            <div className={showSidebar ? 'col-12 col-xl-8' : 'col-12'}>
              {tab === 'candidates' && (
                <CandidatesGridSection
                  election={election}
                  positions={positions}
                  rows={enrichedCandidates}
                  loading={candidates.loading}
                  error={candidates.error}
                  locked={locked}
                  brandColor={brandColor}
                  canCreate={canCreate}
                  canEdit={canEdit}
                  canApprove={canApprove}
                  canPublish={canPublish}
                  onOpenCreate={() => setRegView({ mode: 'create' })}
                  onOpenEdit={(row) => setRegView({ mode: 'edit', row })}
                  onOpenProfile={(row) => setProfileCandidate(row)}
                  onDecision={(row, kind) => setDecision({ row, kind })}
                  onDelete={(row) => setConfirming({
                    title: t('elections.removeCandidate', { defaultValue: 'Remove this candidate?' }),
                    message: `${row.full_name} — ${t('elections.removeCandidateHint', { defaultValue: 'only possible while no ballot names them.' })}`,
                    done: t('elections.candidateRemoved', { defaultValue: 'Candidate removed.' }),
                    action: () => apiDelete(`/school/elections/candidates/${row.id}`),
                  })}
                  onReload={candidates.reload}
                  t={t}
                />
              )}

              {tab === 'live' && (
                <LiveTab scoreboard={scoreboard} turnout={turnout} election={election} loading={overview.loading} brandColor={brandColor} t={t} />
              )}

              {tab === 'results' && (
                <ResultsTab
                  scoreboard={scoreboard}
                  turnout={turnout}
                  election={election}
                  stats={stats}
                  canManage={canManage}
                  canPublish={canPublish}
                  busy={busy}
                  brandColor={brandColor}
                  onPublish={() => call(() => apiPost(`/school/elections/${currentId}/publish`, {}), t('elections.resultsPublishedToast', { defaultValue: 'Results published to learners.' }))}
                  onOpenReports={() => setTab('reports')}
                  t={t}
                />
              )}

              {tab === 'schedule' && (
                <ScheduleTab
                  election={election}
                  canManage={canManage}
                  canEdit={canEdit}
                  canPublish={canPublish}
                  busy={busy}
                  brandColor={brandColor}
                  onEdit={() => setEditing(election)}
                  onStatus={setStatus}
                  onCancel={() => setCancelOpen(true)}
                  onPublish={() => call(() => apiPost(`/school/elections/${currentId}/publish`, {}), t('elections.resultsPublishedToast', { defaultValue: 'Results published to learners.' }))}
                  t={t}
                />
              )}

              {tab === 'participation' && <ParticipationTab turnout={turnout} loading={participation.loading} brandColor={brandColor} t={t} />}
              {tab === 'reports' && <ReportsTab election={election} canExport={canExport} scoreboard={scoreboard} brandColor={brandColor} t={t} />}
              {tab === 'history' && <HistoryTab elections={elections} t={t} />}
              {tab === 'audit' && <AuditTab entries={auditEntries} loading={auditTrail.loading} error={auditTrail.error} onRetry={auditTrail.reload} t={t} />}
            </div>

            {showSidebar && (
              <div className="col-12 col-xl-4 d-grid gap-3">
                <ElectionSidebar
                  election={election}
                  turnout={turnout}
                  stats={stats}
                  nowTick={nowTick + serverDeltaMs}
                  auditEntries={auditEntries}
                  brandColor={brandColor}
                  onViewLive={() => setTab('live')}
                  onViewAudit={() => setTab('audit')}
                  t={t}
                />
              </div>
            )}
          </div>
        </>
      )}

      {/* Candidate Profile & Moderation Modal */}
      {profileCandidate && (
        <CandidateProfileModal
          candidate={enrichedCandidates.find((c) => c.id === profileCandidate.id) || profileCandidate}
          locked={locked}
          brandColor={brandColor}
          canEdit={canEdit}
          canApprove={canApprove}
          canPublish={canPublish}
          onClose={() => setProfileCandidate(null)}
          onEdit={() => {
            const target = enrichedCandidates.find((c) => c.id === profileCandidate.id) || profileCandidate;
            setProfileCandidate(null);
            setRegView({ mode: 'edit', row: target });
          }}
          onDecision={(row, kind) => {
            setProfileCandidate(null);
            setDecision({ row, kind });
          }}
          onDelete={(row) => {
            setProfileCandidate(null);
            setConfirming({
              title: t('elections.removeCandidate', { defaultValue: 'Remove this candidate?' }),
              message: `${row.full_name} — ${t('elections.removeCandidateHint', { defaultValue: 'only possible while no ballot names them.' })}`,
              done: t('elections.candidateRemoved', { defaultValue: 'Candidate removed.' }),
              action: () => apiDelete(`/school/elections/candidates/${row.id}`),
            });
          }}
          t={t}
        />
      )}

      {creating && (
        <ElectionFormModal state={{ mode: 'create' }} brandColor={brandColor} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); list.reload(); }} t={t} />
      )}
      {editing && (
        <ElectionFormModal state={{ mode: 'edit', row: editing }} brandColor={brandColor} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reloadAll(); }} t={t} />
      )}
      {decision && (
        <DecisionModal
          state={decision}
          positions={positions}
          brandColor={brandColor}
          onClose={() => setDecision(null)}
          onSaved={() => { setDecision(null); reloadAll(); }}
          t={t}
        />
      )}
      <ConfirmDialog
        open={Boolean(confirming)}
        title={confirming?.title}
        message={confirming?.message}
        busy={busy}
        onClose={() => setConfirming(null)}
        onConfirm={() => call(() => confirming.action(), confirming.done)}
      />
      {cancelOpen && (
        <CancelElectionModal
          election={election}
          onClose={() => setCancelOpen(false)}
          onDone={() => { setCancelOpen(false); reloadAll(); }}
          t={t}
        />
      )}
    </div>
  );
}

/* ── Sidebar: Election Status Countdown + Voting Progress + Recent Activity ── */

function ElectionSidebar({ election, turnout, stats, nowTick, auditEntries, brandColor, onViewLive, onViewAudit, t }) {
  const status = election?.status || 'draft';
  const startMs = election?.start_at ? new Date(election.start_at).getTime() : 0;
  const endMs = election?.end_at ? new Date(election.end_at).getTime() : 0;

  let countdownMode = 'closed';
  let diffMs = 0;
  if (status === 'scheduled' && startMs > nowTick) {
    countdownMode = 'scheduled';
    diffMs = startMs - nowTick;
  } else if (status === 'active') {
    if (startMs > nowTick) {
      countdownMode = 'scheduled';
      diffMs = startMs - nowTick;
    } else if (endMs > nowTick) {
      countdownMode = 'active';
      diffMs = endMs - nowTick;
    }
  } else if (status === 'paused' && endMs > nowTick) {
    countdownMode = 'paused';
    diffMs = endMs - nowTick;
  }

  const totalSecs = Math.max(0, Math.floor(diffMs / 1000));
  const days = Math.floor(totalSecs / 86400);
  const hours = Math.floor((totalSecs % 86400) / 3600);
  const minutes = Math.floor((totalSecs % 3600) / 60);
  const seconds = totalSecs % 60;

  const pct = stats.participation_percentage ?? turnout.percentage ?? 0;
  const voted = stats.votes_cast ?? turnout.voted ?? 0;
  const remaining = stats.learners_not_voted ?? turnout.not_voted ?? 0;

  const liveBadge = status === 'active'
    ? { bg: '#22c55e', label: t('elections.livePill', { defaultValue: 'LIVE' }) }
    : status === 'paused'
      ? { bg: '#f59e0b', label: t('elections.pausedPill', { defaultValue: 'PAUSED' }) }
      : status === 'scheduled'
        ? { bg: '#0ea5e9', label: t('elections.scheduledPill', { defaultValue: 'SCHEDULED' }) }
        : { bg: '#64748b', label: String(status).toUpperCase() };

  const statusHeadline = countdownMode === 'scheduled'
    ? t('elections.votingOpensSoon', { defaultValue: 'Voting Opens Soon' })
    : countdownMode === 'active'
      ? t('elections.votingInProgress', { defaultValue: 'Voting in Progress' })
      : countdownMode === 'paused'
        ? t('elections.votingPaused', { defaultValue: 'Voting Paused' })
        : t('elections.votingClosedTitle', { defaultValue: 'Voting Closed' });

  const statusSub = countdownMode === 'scheduled'
    ? t('elections.startsInLabel', { defaultValue: 'Starts in:' })
    : countdownMode === 'active' || countdownMode === 'paused'
      ? t('elections.endsInLabel', { defaultValue: 'Ends in:' })
      : t('elections.closedOnLabel', { defaultValue: 'Window completed' });

  const statusAccent = countdownMode === 'active' ? '#16a34a' : countdownMode === 'paused' ? '#d97706' : brandColor;

  return (
    <>
      {/* 1. Election Status Card */}
      <div className="bg-white rounded-4 border overflow-hidden shadow-xs">
        <div
          className="px-3 py-2 text-white d-flex align-items-center justify-content-between"
          style={{ background: brandColor }}
        >
          <div className="d-flex align-items-center gap-2 fw-semibold small">
            <Vote size={15} />
            <span>{t('elections.electionStatusTitle', { defaultValue: 'Election Status' })}</span>
          </div>
          <span
            className="badge rounded-pill px-2 py-1 d-inline-flex align-items-center gap-1 fw-bold"
            style={{ background: liveBadge.bg, color: '#ffffff', fontSize: 10.5 }}
          >
            <span className="rounded-circle bg-white" style={{ width: 6, height: 6 }} />
            {liveBadge.label}
          </span>
        </div>

        <div className="p-3 p-lg-4">
          <div className="d-flex align-items-center gap-3 mb-3">
            <div
              className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
              style={{
                width: 66,
                height: 66,
                border: `5px solid ${statusAccent}`,
                background: hexToRgba(statusAccent, 0.08),
                color: statusAccent,
              }}
            >
              <Vote size={26} />
            </div>
            <div>
              <div className="fw-bold fs-6" style={{ color: statusAccent }}>{statusHeadline}</div>
              <div className="small text-muted">{statusSub}</div>
            </div>
          </div>

          <div className="row g-2 text-center mb-3">
            {[
              [pad2(days), t('elections.days', { defaultValue: 'Days' })],
              [pad2(hours), t('elections.hours', { defaultValue: 'Hours' })],
              [pad2(minutes), t('elections.minutes', { defaultValue: 'Minutes' })],
              [pad2(seconds), t('elections.seconds', { defaultValue: 'Seconds' })],
            ].map(([val, lbl]) => (
              <div className="col-3" key={lbl}>
                <div className="rounded-3 border bg-light-subtle py-2 px-1">
                  <div className="fw-bold fs-5 lh-1 text-dark tabular-nums">{val}</div>
                  <div className="text-muted mt-1" style={{ fontSize: 10.5 }}>{lbl}</div>
                </div>
              </div>
            ))}
          </div>

          <button
            type="button"
            className="btn w-100 text-white rounded-3 py-2 fw-semibold d-inline-flex align-items-center justify-content-center gap-2 shadow-xs"
            style={{ background: brandColor }}
            onClick={onViewLive}
          >
            <BarChart3 size={15} />
            <span>{t('elections.viewLiveResults', { defaultValue: 'View Live Results' })}</span>
          </button>
        </div>
      </div>

      {/* 2. Voting Progress Card */}
      <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
        <div className="d-flex align-items-center gap-2 mb-3">
          <BarChart3 size={16} style={{ color: brandColor }} />
          <h3 className="h6 fw-bold mb-0 text-dark">
            {t('elections.votingProgress', { defaultValue: 'Voting Progress' })}
          </h3>
        </div>

        <div className="d-flex align-items-center justify-content-between gap-3">
          <VotingProgressRing percentage={pct} brandColor={brandColor} />
          <div className="flex-grow-1 d-grid gap-2 small">
            <div className="d-flex align-items-center justify-content-between">
              <span className="d-inline-flex align-items-center gap-2 text-muted">
                <span className="rounded-circle" style={{ width: 8, height: 8, background: brandColor }} />
                {t('elections.kpis.votesCast', { defaultValue: 'Votes Cast' })}
              </span>
              <span className="fw-bold text-dark tabular-nums">{Number(voted).toLocaleString()}</span>
            </div>
            <div className="d-flex align-items-center justify-content-between">
              <span className="d-inline-flex align-items-center gap-2 text-muted">
                <span className="rounded-circle bg-secondary bg-opacity-50" style={{ width: 8, height: 8 }} />
                {t('elections.remainingVoters', { defaultValue: 'Remaining' })}
              </span>
              <span className="fw-bold text-dark tabular-nums">{Number(remaining).toLocaleString()}</span>
            </div>
            {turnout?.last_vote_at && (
              <div className="text-muted border-top pt-1" style={{ fontSize: 11 }}>
                {t('elections.lastBallotAt', { defaultValue: 'Last ballot' })}: {relativeTimeLabel(turnout.last_vote_at)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. Recent Activity Card */}
      <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
        <div className="d-flex align-items-center justify-content-between gap-2 mb-3">
          <div className="d-flex align-items-center gap-2">
            <Activity size={16} style={{ color: brandColor }} />
            <h3 className="h6 fw-bold mb-0 text-dark">
              {t('elections.recentActivity', { defaultValue: 'Recent Activity' })}
            </h3>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-link p-0 text-decoration-none fw-semibold small d-inline-flex align-items-center gap-1"
            style={{ color: brandColor }}
            onClick={onViewAudit}
          >
            <span>{t('elections.viewAll', { defaultValue: 'View All' })}</span>
            <ArrowRight size={13} />
          </button>
        </div>

        {auditEntries.length === 0 ? (
          <div className="small text-muted">{t('elections.noAuditYet', { defaultValue: 'No activity recorded for this election yet.' })}</div>
        ) : (
          <div className="d-grid gap-2">
            {auditEntries.slice(0, 4).map((entry) => {
              const isBallot = /ballot/i.test(entry.action || '');
              const isSettings = /status|updated|created|published/i.test(entry.action || '');
              const dotBg = isBallot ? '#dcfce7' : isSettings ? '#dbeafe' : hexToRgba(brandColor, 0.14);
              const dotColor = isBallot ? '#16a34a' : isSettings ? '#2563eb' : brandColor;
              const Icon = isBallot ? CheckCircle2 : isSettings ? SlidersHorizontal : UserPlus;
              return (
                <div key={entry.id} className="d-flex align-items-start justify-content-between gap-2 py-1 border-bottom border-light-subtle">
                  <div className="d-flex align-items-start gap-2 min-width-0">
                    <span
                      className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0 mt-1"
                      style={{ width: 26, height: 26, background: dotBg, color: dotColor }}
                    >
                      <Icon size={13} />
                    </span>
                    <div className="min-width-0">
                      <div className="small fw-semibold text-dark text-truncate" title={entry.summary}>
                        {entry.summary || entry.action}
                      </div>
                      <div className="text-muted" style={{ fontSize: 11 }}>
                        {relativeTimeLabel(entry.created_at)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

/* ── Candidates Card Grid Workspace ──────────────────────────────────────── */

function CandidatesGridSection({
  election, positions, rows, loading, error, locked, brandColor,
  canCreate, canEdit, canApprove, canPublish, onOpenCreate, onOpenEdit,
  onOpenProfile, onDecision, onDelete, onReload, t,
}) {
  const [search, setSearch] = useState('');
  const [positionFilter, setPositionFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [page, setPage] = useState(1);
  const pageSize = 4;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (positionFilter && r.position_id !== positionFilter) return false;
      if (statusFilter && r.application_status !== statusFilter) return false;
      if (q) {
        const hay = `${r.full_name} ${r.position_name} ${r.campaign_title || ''} ${r.admission_number || ''} ${r.class_name || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [rows, search, positionFilter, statusFilter]);

  useEffect(() => { setPage(1); }, [search, positionFilter, statusFilter, election?.id]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const startNum = filtered.length ? ((safePage - 1) * pageSize) + 1 : 0;
  const endNum = ((safePage - 1) * pageSize) + paged.length;

  if (error) return <GapNotice error={error} onRetry={onReload} t={t} />;
  if (loading && !rows.length) return <Spinner />;

  return (
    <div className="bg-white rounded-4 border p-3 p-lg-4 shadow-xs">
      {/* Header + Search + Filter */}
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div className="d-flex align-items-center gap-2">
          <Trophy size={18} style={{ color: '#d97706' }} />
          <h2 className="h6 fw-bold mb-0 text-dark">
            {t('elections.candidatesHeading', { defaultValue: 'Candidates' })} ({filtered.length})
          </h2>
        </div>

        <div className="d-flex flex-wrap align-items-center gap-2">
          <div className="input-group input-group-sm" style={{ width: 220 }}>
            <span className="input-group-text bg-light border-end-0 text-muted">
              <Search size={13} />
            </span>
            <input
              type="text"
              className="form-control border-start-0"
              placeholder={t('elections.searchCandidates', { defaultValue: 'Search candidates...' })}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          <button
            type="button"
            className={`btn btn-sm rounded-3 px-3 d-inline-flex align-items-center gap-1 fw-semibold ${filterOpen || positionFilter || statusFilter ? 'text-white' : 'btn-light border'}`}
            style={filterOpen || positionFilter || statusFilter ? { background: brandColor } : undefined}
            onClick={() => setFilterOpen((o) => !o)}
          >
            <Filter size={13} />
            <span>{t('common.filter', { defaultValue: 'Filter' })}</span>
          </button>
        </div>
      </div>

      {filterOpen && (
        <div className="row g-2 mb-3 p-2 rounded-3 bg-light-subtle border">
          <div className="col-12 col-sm-5">
            <select className="form-select form-select-sm" value={positionFilter} onChange={(e) => setPositionFilter(e.target.value)}>
              <option value="">{t('elections.allPositions', { defaultValue: 'All Positions' })}</option>
              {positions.map((p) => (
                <option key={p.id} value={p.id}>{p.position_name}</option>
              ))}
            </select>
          </div>
          <div className="col-12 col-sm-5">
            <select className="form-select form-select-sm" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('elections.allStatuses', { defaultValue: 'All Application Statuses' })}</option>
              <option value="approved">{t('elections.approved', { defaultValue: 'Approved' })}</option>
              <option value="pending">{t('elections.pending', { defaultValue: 'Pending Review' })}</option>
              <option value="rejected">{t('elections.rejected', { defaultValue: 'Rejected' })}</option>
              <option value="suspended">{t('elections.suspended', { defaultValue: 'Suspended' })}</option>
            </select>
          </div>
          <div className="col-12 col-sm-2 d-flex justify-content-end">
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary w-100"
              onClick={() => { setPositionFilter(''); setStatusFilter(''); setSearch(''); }}
            >
              {t('common.clear', { defaultValue: 'Clear' })}
            </button>
          </div>
        </div>
      )}

      {locked && (
        <div className="alert alert-warning rounded-3 small d-flex align-items-center gap-2 py-2 mb-3">
          <Lock size={14} className="flex-shrink-0" />
          <span>{t('elections.lockedNote', { defaultValue: 'Voting has begun, so candidate details and manifestos are locked.' })}</span>
        </div>
      )}

      {paged.length === 0 ? (
        <div className="text-center py-5">
          <EmptyState title={t('elections.noCandidatesFound', { defaultValue: 'No candidates stand yet' })} />
          {canCreate && !locked && (
            <button
              type="button"
              className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold mt-2 d-inline-flex align-items-center gap-2"
              style={{ background: brandColor }}
              onClick={onOpenCreate}
            >
              <UserPlus size={14} /> {t('elections.addCandidate', { defaultValue: 'Register Candidate' })}
            </button>
          )}
        </div>
      ) : (
        <div className="row g-3">
          {paged.map((row, idx) => {
            const rankNum = row.ranking || ((safePage - 1) * pageSize + idx + 1);
            const rankBg = rankNum === 1
              ? 'linear-gradient(135deg, #f59e0b, #d97706)'
              : rankNum === 2
                ? 'linear-gradient(135deg, #94a3b8, #64748b)'
                : rankNum === 3
                  ? 'linear-gradient(135deg, #d97706, #b45309)'
                  : '#64748b';
            const barColor = PROGRESS_PALETTE[((safePage - 1) * pageSize + idx) % PROGRESS_PALETTE.length];
            const votePct = Number(row.percentage || 0);
            const voteCount = Number(row.votes || 0);

            return (
              <div key={row.id} className="col-12 col-sm-6 col-lg-3">
                <div className="border rounded-4 p-2 h-100 d-flex flex-column justify-content-between bg-white shadow-xs">
                  <div>
                    {/* Portrait Backdrop Box */}
                    <div
                      className="rounded-3 position-relative overflow-hidden d-flex align-items-end justify-content-center mb-2"
                      style={{ height: 146, background: hexToRgba(brandColor, 0.08) }}
                    >
                      {row.photograph_url ? (
                        <img src={row.photograph_url} alt={row.full_name} className="w-100 h-100 object-fit-cover" />
                      ) : (
                        <div className="w-100 h-100 d-flex align-items-center justify-content-center">
                          <span
                            className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold fs-4 bg-white shadow-xs"
                            style={{ width: 68, height: 68, color: brandColor }}
                          >
                            {initials(row.full_name)}
                          </span>
                        </div>
                      )}

                      <span
                        className="position-absolute top-0 end-0 m-2 badge rounded-pill text-white fw-bold px-2 py-1 shadow-xs"
                        style={{ background: rankBg, fontSize: 11 }}
                      >
                        #{rankNum}
                      </span>

                      <div className="position-absolute bottom-0 start-0 m-2 d-flex gap-1">
                        <StatusBadge value={row.application_status} />
                      </div>
                    </div>

                    {/* Identity + Position + Slogan */}
                    <div className="px-1 text-center">
                      <div className="fw-bold text-dark text-truncate" title={row.full_name} style={{ fontSize: 14 }}>
                        {row.full_name}
                      </div>
                      <div className="small fw-medium text-muted mb-1 text-truncate">
                        {row.position_name}
                      </div>
                      <div
                        className="fst-italic text-truncate mb-2"
                        style={{ fontSize: 11.5, color: brandColor }}
                        title={row.campaign_title || ''}
                      >
                        {row.campaign_title ? `“${row.campaign_title}”` : (row.class_name || '—')}
                      </div>

                      {/* Vote Share Progress */}
                      <div className="d-flex align-items-center justify-content-between gap-2 mb-1" style={{ fontSize: 11.5 }}>
                        <div className="progress flex-grow-1" style={{ height: 6, background: '#e2e8f0' }}>
                          <div
                            className="progress-bar rounded-pill"
                            style={{ width: `${Math.min(100, votePct)}%`, background: barColor }}
                          />
                        </div>
                        <span className="fw-bold text-dark tabular-nums">{votePct}%</span>
                      </div>
                      <div className="text-muted d-flex align-items-center justify-content-center gap-1 mb-2" style={{ fontSize: 11.5 }}>
                        <Users size={12} />
                        <span className="tabular-nums">{voteCount.toLocaleString()} {t('elections.votes', { defaultValue: 'Votes' })}</span>
                        {row.is_published && (
                          <span className="ms-1 text-success fw-semibold">· {t('elections.visibleShort', { defaultValue: 'Published' })}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer Buttons */}
                  <div className="px-1 pb-1 d-grid gap-1">
                    <button
                      type="button"
                      className="btn btn-sm btn-light border rounded-3 fw-semibold d-inline-flex align-items-center justify-content-center gap-1"
                      onClick={() => onOpenProfile(row)}
                    >
                      <Eye size={13} style={{ color: brandColor }} />
                      <span>{t('elections.viewProfile', { defaultValue: 'View Profile' })}</span>
                    </button>

                    {(canApprove || canPublish || (canEdit && !locked)) && (
                      <div className="d-flex align-items-center justify-content-center gap-1">
                        {canEdit && !locked && (
                          <button
                            type="button"
                            className="btn btn-sm btn-light border px-2 py-1"
                            title={t('common.edit', { defaultValue: 'Edit Candidate' })}
                            onClick={() => onOpenEdit(row)}
                          >
                            <Edit3 size={12} />
                          </button>
                        )}
                        {canApprove && !locked && row.application_status !== 'approved' && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-success px-2 py-1"
                            title={t('elections.approve', { defaultValue: 'Approve' })}
                            onClick={() => onDecision(row, 'approve')}
                          >
                            <CheckCircle2 size={12} />
                          </button>
                        )}
                        {canApprove && !locked && row.application_status !== 'rejected' && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger px-2 py-1"
                            title={t('elections.reject', { defaultValue: 'Reject' })}
                            onClick={() => onDecision(row, 'reject')}
                          >
                            <X size={12} />
                          </button>
                        )}
                        {canPublish && row.application_status === 'approved' && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-primary px-2 py-1"
                            title={row.is_published ? t('elections.unpublish', { defaultValue: 'Hide from ballot' }) : t('elections.publish', { defaultValue: 'Publish to ballot' })}
                            onClick={() => onDecision(row, row.is_published ? 'unpublish' : 'publish')}
                          >
                            <Megaphone size={12} />
                          </button>
                        )}
                        {!locked && (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger px-2 py-1"
                            title={t('common.delete', { defaultValue: 'Remove Candidate' })}
                            onClick={() => onDelete(row)}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination Footer */}
      {filtered.length > 0 && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 pt-3 mt-3 border-top small">
          <span className="text-muted">
            {t('elections.showingRange', {
              defaultValue: 'Showing {{start}}–{{end}} of {{total}} candidates',
              start: startNum,
              end: endNum,
              total: filtered.length,
            })}
          </span>
          <div className="d-flex align-items-center gap-1">
            <button
              type="button"
              className="btn btn-sm btn-light border px-2"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              ‹
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1).map((pNum) => (
              <button
                key={pNum}
                type="button"
                className={`btn btn-sm px-2 ${pNum === safePage ? 'text-white fw-bold' : 'btn-light border'}`}
                style={pNum === safePage ? { background: brandColor } : undefined}
                onClick={() => setPage(pNum)}
              >
                {pNum}
              </button>
            ))}
            <button
              type="button"
              className="btn btn-sm btn-light border px-2"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              ›
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Candidate Profile Modal ──────────────────────────────────────────────── */

function CandidateProfileModal({ candidate, locked, brandColor, canEdit, canApprove, canPublish, onClose, onEdit, onDecision, onDelete, t }) {
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={candidate.full_name}
      subtitle={`${candidate.position_name} · ${candidate.admission_number || '—'} · ${candidate.class_name || '—'}`}
      footer={(
        <div className="d-flex flex-wrap justify-content-between align-items-center w-100 gap-2">
          <div className="d-flex flex-wrap gap-1">
            {canApprove && !locked && candidate.application_status !== 'approved' && (
              <button type="button" className="btn btn-sm btn-success" onClick={() => onDecision(candidate, 'approve')}>
                <CheckCircle2 size={14} className="me-1" /> {t('elections.approve', { defaultValue: 'Approve' })}
              </button>
            )}
            {canApprove && !locked && candidate.application_status !== 'rejected' && (
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => onDecision(candidate, 'reject')}>
                <X size={14} className="me-1" /> {t('elections.reject', { defaultValue: 'Reject' })}
              </button>
            )}
            {canApprove && !locked && candidate.application_status === 'approved' && (
              <button type="button" className="btn btn-sm btn-outline-warning" onClick={() => onDecision(candidate, 'suspend')}>
                <Pause size={14} className="me-1" /> {t('elections.suspend', { defaultValue: 'Suspend' })}
              </button>
            )}
            {canPublish && candidate.application_status === 'approved' && (
              <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => onDecision(candidate, candidate.is_published ? 'unpublish' : 'publish')}>
                <Megaphone size={14} className="me-1" /> {candidate.is_published ? t('elections.unpublish', { defaultValue: 'Hide from learners' }) : t('elections.publish', { defaultValue: 'Publish to learners' })}
              </button>
            )}
            {!locked && (
              <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => onDelete(candidate)}>
                <Trash2 size={14} className="me-1" /> {t('common.delete', { defaultValue: 'Remove' })}
              </button>
            )}
          </div>
          <div className="d-flex gap-2">
            {canEdit && !locked && (
              <button type="button" className="btn btn-sm text-white" style={{ background: brandColor }} onClick={onEdit}>
                <Edit3 size={14} className="me-1" /> {t('common.edit', { defaultValue: 'Edit Candidate' })}
              </button>
            )}
            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClose}>
              {t('common.close', { defaultValue: 'Close' })}
            </button>
          </div>
        </div>
      )}
    >
      <div className="row g-3 align-items-start">
        <div className="col-12 col-md-4 text-center">
          <div className="rounded-4 border p-3" style={{ background: hexToRgba(brandColor, 0.06) }}>
            <div className="rounded-circle overflow-hidden mx-auto mb-2 bg-white border d-flex align-items-center justify-content-center" style={{ width: 108, height: 108 }}>
              {candidate.photograph_url ? (
                <img src={candidate.photograph_url} alt={candidate.full_name} className="w-100 h-100 object-fit-cover" />
              ) : (
                <span className="fs-2 fw-bold" style={{ color: brandColor }}>{initials(candidate.full_name)}</span>
              )}
            </div>
            <div className="fw-bold">{candidate.full_name}</div>
            <div className="small text-muted mb-2">{candidate.position_name}</div>
            <div className="d-flex justify-content-center gap-1 flex-wrap mb-2">
              <StatusBadge value={candidate.application_status} />
              <Badge tone={candidate.is_published ? 'ok' : 'neutral'}>
                {candidate.is_published ? t('elections.live', { defaultValue: 'Visible to voters' }) : t('elections.hidden', { defaultValue: 'Hidden' })}
              </Badge>
            </div>
            <div className="row g-2 small pt-2 border-top">
              <div className="col-6">
                <div className="fw-bold text-dark">{candidate.votes ?? 0}</div>
                <div className="text-muted">{t('elections.votes', { defaultValue: 'Votes' })}</div>
              </div>
              <div className="col-6">
                <div className="fw-bold text-dark">{candidate.percentage ?? 0}%</div>
                <div className="text-muted">{t('elections.share', { defaultValue: 'Share' })}</div>
              </div>
            </div>
          </div>
        </div>

        <div className="col-12 col-md-8 d-grid gap-3">
          {candidate.campaign_title && (
            <div className="rounded-3 p-2 px-3 bg-light-subtle border fst-italic" style={{ color: brandColor }}>
              “{candidate.campaign_title}”
            </div>
          )}
          <div>
            <div className="small fw-bold text-muted text-uppercase mb-1">{t('elections.aboutManifesto', { defaultValue: 'About Candidate' })}</div>
            <div className="small text-dark" style={{ whiteSpace: 'pre-line' }}>
              {candidate.introduction || t('elections.noIntro', { defaultValue: 'No biography added yet.' })}
            </div>
          </div>
          <div>
            <div className="small fw-bold text-muted text-uppercase mb-1">{t('elections.promises', { defaultValue: 'Campaign Promises' })}</div>
            {(candidate.manifestos || []).length ? (
              <ul className="small mb-0 ps-3 d-grid gap-1">
                {candidate.manifestos.map((m) => <li key={m.id}>{m.promise_text}</li>)}
              </ul>
            ) : (
              <div className="small text-muted">{t('elections.noPromises', { defaultValue: 'No separate campaign pledges listed yet.' })}</div>
            )}
          </div>
          {candidate.decision_reason && (
            <div className="alert alert-secondary small py-2 mb-0">
              <strong>{t('elections.decisionNote', { defaultValue: 'Decision note:' })}</strong> {candidate.decision_reason}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ── Decision Modal ───────────────────────────────────────────────────────── */

function DecisionModal({ state, onClose, onSaved, positions, brandColor, t }) {
  const { row, kind } = state;
  const needsReason = kind === 'reject' || kind === 'suspend';
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const labels = {
    approve: t('elections.approveTitle', { defaultValue: 'Approve this candidacy' }),
    reject: t('elections.rejectTitle', { defaultValue: 'Reject this candidacy' }),
    suspend: t('elections.suspendTitle', { defaultValue: 'Suspend this candidacy' }),
    publish: t('elections.publishTitle', { defaultValue: 'Show this candidate to learners' }),
    unpublish: t('elections.unpublishTitle', { defaultValue: 'Hide this candidate from learners' }),
  };
  const submit = async () => {
    if (needsReason && reason.trim().length < 3) {
      toast.error(t('elections.reasonNeeded', { defaultValue: 'A reason of at least three characters is required.' }));
      return;
    }
    setBusy(true);
    try {
      await apiPost(`/school/elections/candidates/${row.id}/decision`, { decision: kind, ...(reason.trim() ? { reason: reason.trim() } : {}) });
      toast.success(`${row.full_name}: ${kind}`);
      onSaved();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} size="sm" title={labels[kind] || kind}
      subtitle={`${row.full_name} · ${positions.find((p) => p.id === row.position_id)?.position_name || ''}`}
      footer={(
        <>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-sm text-white" style={{ background: brandColor }} disabled={busy} onClick={submit}>
            {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null}
            {t('common.confirm', { defaultValue: 'Confirm' })}
          </button>
        </>
      )}>
      {needsReason
        ? (
          <>
            <label className="form-label small fw-semibold">{t('elections.reasonLabel', { defaultValue: 'Reason (shown to the candidate and kept in the audit trail)' })}</label>
            <textarea className="form-control form-control-sm" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
          </>
        )
        : <div className="small text-muted">{t('elections.noReasonNeeded', { defaultValue: 'No reason is needed for this one. It is recorded in the audit trail.' })}</div>}
    </Modal>
  );
}

/* ── Results & Publishing Tab ─────────────────────────────────────────────── */

function ResultsTab({ scoreboard, turnout, election, stats, canManage, canPublish, busy, brandColor, onPublish, onOpenReports, t }) {
  if (!election) return <Spinner />;
  const tiedSeats = stats.tied_positions || [];
  return (
    <div className="d-grid gap-3">
      {tiedSeats.length > 0 && (
        <div className="alert alert-warning rounded-4 small d-flex align-items-center gap-2 mb-0">
          <Trophy size={15} className="flex-shrink-0" />
          <span>{t('elections.tiedAlert', { defaultValue: 'Tied seats requiring review:' })} <strong>{tiedSeats.join(', ')}</strong></span>
        </div>
      )}

      <ResultsBoard
        seats={scoreboard}
        turnout={turnout}
        live={election.status === 'active'}
        subtitle={t('elections.percentFormula', { defaultValue: 'Percentage is candidate votes divided by the valid votes for this seat.' })}
        t={t}
      />

      <Section
        title={t('elections.resultsPublishSection', { defaultValue: 'Results Publication & Official Declaration' })}
        subtitle={t('elections.resultsPublishHint', { defaultValue: 'Results become visible across student portals once published after voting closes.' })}
        actions={
          <div className="d-flex flex-wrap gap-2">
            {(canPublish || canManage) && (
              <button
                type="button"
                className="btn btn-sm text-white rounded-3 px-3 py-2 fw-semibold d-inline-flex align-items-center gap-1"
                style={{ background: brandColor }}
                disabled={busy || election.status !== 'closed' || election.results_published}
                onClick={onPublish}
              >
                <Unlock size={14} />
                {election.results_published
                  ? t('elections.resultsAlreadyPublished', { defaultValue: 'Published to Students' })
                  : t('elections.publishResults', { defaultValue: 'Publish Results to Students' })}
              </button>
            )}
            <button type="button" className="btn btn-sm btn-light border rounded-3 px-3 py-2 fw-semibold" onClick={onOpenReports}>
              <FileText size={14} className="me-1" /> {t('elections.openReports', { defaultValue: 'Download Official PDFs' })}
            </button>
          </div>
        }
      >
        <div className="row g-2 small text-muted">
          <div className="col-6 col-md-4">
            <div>{t('elections.publicationStatus', { defaultValue: 'Student Visibility' })}</div>
            <div className="fw-bold text-dark mt-1">
              {election.results_published ? t('elections.published', { defaultValue: 'Published' }) : election.student_live_results_enabled ? t('elections.liveVisible', { defaultValue: 'Live counts enabled' }) : t('elections.hiddenUntilClose', { defaultValue: 'Hidden until closed' })}
            </div>
          </div>
          <div className="col-6 col-md-4">
            <div>{t('elections.totalValidBallots', { defaultValue: 'Valid Ballots' })}</div>
            <div className="fw-bold text-dark mt-1">{turnout.voted ?? 0} / {turnout.eligible ?? 0}</div>
          </div>
          <div className="col-12 col-md-4">
            <div>{t('elections.electionStatusLabel', { defaultValue: 'Window Status' })}</div>
            <div className="fw-bold text-dark mt-1 text-uppercase">{election.status}</div>
          </div>
        </div>
      </Section>
    </div>
  );
}

/* ── Election Settings / Schedule Tab ─────────────────────────────────────── */

function ScheduleTab({ election, canManage, canEdit, canPublish, busy, brandColor, onEdit, onStatus, onCancel, onPublish, t }) {
  if (!election) return <Spinner />;
  const status = election.status;
  const notStartedYet = status === 'active' && new Date(election.start_at) > new Date();
  const pastClose = (status === 'active' || status === 'paused') && new Date(election.end_at) <= new Date();
  const button = (action, label, Icon, tone, enabled) => (
    <button type="button" className={`btn btn-sm btn-outline-${tone} rounded-3 d-inline-flex align-items-center gap-1`} disabled={!enabled || busy} onClick={() => onStatus(action)}>
      <Icon size={14} /> {label}
    </button>
  );
  return (
    <>
      {canManage && notStartedYet && (
        <div className="alert alert-warning rounded-4 small d-flex gap-2 align-items-start">
          <Timer size={16} className="flex-shrink-0 mt-1" />
          <div>
            <div className="fw-semibold">{t('elections.activeButWaiting', { defaultValue: 'Marked open, but the window has not started' })}</div>
            <div>
              {t('elections.activeButWaitingHint', {
                defaultValue: 'Learners see the candidates but cannot cast a ballot until {{open}}. "Open voting now" starts the ballot immediately.',
                open: dateTime(election.start_at),
              })}
            </div>
          </div>
        </div>
      )}
      {canManage && pastClose && (
        <div className="alert alert-warning rounded-4 small d-flex gap-2 align-items-start">
          <Timer size={16} className="flex-shrink-0 mt-1" />
          <div>{t('elections.windowPassed', { defaultValue: 'The closing time has passed. Change the dates and times before opening voting again.' })}</div>
        </div>
      )}

      <Section
        title={t('elections.window', { defaultValue: 'Voting Window & Settings' })}
        subtitle={t('elections.windowHint', { defaultValue: 'The database clock opens and closes voting automatically.' })}
        actions={canEdit && (
          <button type="button" className="btn btn-sm text-white rounded-3 px-3" style={{ background: brandColor }} onClick={onEdit}>
            {t('elections.changeTimes', { defaultValue: 'Edit Election Settings' })}
          </button>
        )}
      >
        <div className="row g-3 small">
          <div className="col-6 col-md-4"><div className="text-muted">{t('elections.opens', { defaultValue: 'Opens' })}</div><div className="fw-semibold text-dark">{dateTime(election.start_at)}</div></div>
          <div className="col-6 col-md-4"><div className="text-muted">{t('elections.closes', { defaultValue: 'Closes' })}</div><div className="fw-semibold text-dark">{dateTime(election.end_at)}</div></div>
          <div className="col-6 col-md-4"><div className="text-muted">{t('elections.timezone', { defaultValue: 'Timezone' })}</div><div className="fw-semibold text-dark">{election.timezone}</div></div>
          <div className="col-6 col-md-4"><div className="text-muted">{t('elections.openedAt', { defaultValue: 'Actually opened' })}</div><div className="fw-semibold text-dark">{election.opened_at ? dateTime(election.opened_at) : t('elections.notYet', { defaultValue: 'not yet' })}</div></div>
          <div className="col-6 col-md-4"><div className="text-muted">{t('elections.closedAt', { defaultValue: 'Actually closed' })}</div><div className="fw-semibold text-dark">{election.closed_at ? dateTime(election.closed_at) : t('elections.notYet', { defaultValue: 'not yet' })}</div></div>
          <div className="col-6 col-md-4"><div className="text-muted">{t('elections.status', { defaultValue: 'Status' })}</div><div className="fw-semibold text-dark text-uppercase">{status}</div></div>
          {election.cancel_reason && <div className="col-12"><div className="text-muted">{t('elections.cancelReason', { defaultValue: 'Cancellation reason' })}</div><div className="fw-semibold text-danger">{election.cancel_reason}</div></div>}
          {election.resolution_note && <div className="col-12"><div className="text-muted">{t('elections.resolution', { defaultValue: 'Tie resolution recorded' })}</div><div className="fw-semibold">{election.resolution_note}</div></div>}
        </div>
      </Section>

      {canManage && (
        <Section
          title={t('elections.manualControl', { defaultValue: 'Manual Election Control' })}
          subtitle={t('elections.manualHint', { defaultValue: 'Every state change is logged in the audit trail.' })}
        >
          <div className="d-flex flex-wrap gap-2">
            {button('open', t('elections.openNow', { defaultValue: 'Open voting now' }), Play, 'success', ['scheduled', 'paused'].includes(status) || notStartedYet)}
            {button('pause', t('elections.pause', { defaultValue: 'Pause' }), Pause, 'warning', status === 'active')}
            {button('resume', t('elections.resume', { defaultValue: 'Resume' }), Play, 'success', status === 'paused')}
            {button('close', t('elections.closeNow', { defaultValue: 'Close and tally' }), Flag, 'danger', ['scheduled', 'active', 'paused'].includes(status))}
            <button type="button" className="btn btn-sm btn-outline-danger rounded-3 d-inline-flex align-items-center gap-1" disabled={busy || status === 'closed' || status === 'cancelled'} onClick={onCancel}>
              <Ban size={14} /> {t('elections.cancel', { defaultValue: 'Cancel election' })}
            </button>
            {canPublish && (
              <button type="button" className="btn btn-sm text-white rounded-3 d-inline-flex align-items-center gap-1" style={{ background: brandColor }} disabled={busy || status !== 'closed' || election.results_published} onClick={onPublish}>
                <Unlock size={14} /> {t('elections.publishResults', { defaultValue: 'Publish results to learners' })}
              </button>
            )}
          </div>
        </Section>
      )}
    </>
  );
}

function CancelElectionModal({ election, onClose, onDone, t }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (reason.trim().length < 3) {
      toast.error(t('elections.reasonNeeded', { defaultValue: 'A reason of at least three characters is required.' }));
      return;
    }
    setBusy(true);
    try {
      await apiPost(`/school/elections/${election.id}/status`, { action: 'cancel', reason: reason.trim() });
      toast.success(t('elections.electionCancelled', { defaultValue: 'The election is cancelled and recorded in the history.' }));
      onDone();
    } catch (error) {
      toast.error(error.message || String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} size="sm" icon={Ban}
      title={t('elections.cancelTitle', { defaultValue: 'Cancel this election?' })}
      subtitle={election.title}
      footer={(
        <>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={submit}>
            {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null}
            {t('elections.cancelConfirm', { defaultValue: 'Cancel election' })}
          </button>
        </>
      )}>
      <div className="small text-muted mb-2">
        {t('elections.cancelHint', { defaultValue: 'Ballots already cast are kept for the record but the election produces no winner.' })}
      </div>
      <label className="form-label small fw-semibold" htmlFor="cancel-reason">
        {t('elections.reasonLabel', { defaultValue: 'Reason (kept in audit trail)' })}
      </label>
      <textarea id="cancel-reason" className="form-control form-control-sm" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
    </Modal>
  );
}

function ElectionFormModal({ state, onClose, onSaved, brandColor, t }) {
  const isEdit = state.mode === 'edit';
  const row = state.row || {};
  const years = useApi('/academic-years', { pageSize: 50 }, true);
  const [values, setValues] = useState({
    title: row.title || '',
    description: row.description || '',
    academic_year_id: row.academic_year_id || '',
    start_at: toLocalInput(row.start_at || new Date(Date.now() + 86400000).toISOString()),
    end_at: toLocalInput(row.end_at || new Date(Date.now() + 3 * 86400000).toISOString()),
    timezone: row.timezone || 'Africa/Mogadishu',
    student_live_results_enabled: row.student_live_results_enabled !== false,
  });
  const [busy, setBusy] = useState(false);
  const set = (key) => (event) => setValues((v) => ({ ...v, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));

  const save = async () => {
    if (values.title.trim().length < 3) {
      toast.error(t('elections.titleNeeded', { defaultValue: 'Give the election a name.' }));
      return;
    }
    if (!values.start_at || !values.end_at || new Date(values.end_at) <= new Date(values.start_at)) {
      toast.error(t('elections.windowNeeded', { defaultValue: 'The closing time must be after the opening time.' }));
      return;
    }
    const body = {
      title: values.title.trim(),
      description: values.description.trim() || null,
      academic_year_id: values.academic_year_id || null,
      start_at: fromLocalInput(values.start_at),
      end_at: fromLocalInput(values.end_at),
      timezone: values.timezone,
      student_live_results_enabled: values.student_live_results_enabled,
    };
    setBusy(true);
    try {
      if (isEdit) await apiPatch(`/school/elections/${row.id}`, body);
      else await apiPost('/school/elections', body);
      toast.success(isEdit ? t('elections.saved', { defaultValue: 'Election updated.' }) : t('elections.created', { defaultValue: 'Election created.' }));
      onSaved();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} size="lg"
      title={isEdit ? t('elections.editElection', { defaultValue: 'Edit election' }) : t('elections.newElection', { defaultValue: 'New election' })}
      subtitle={t('elections.twoSeats', { defaultValue: 'Both seats — President and Vice President — are created together and counted separately.' })}
      footer={(
        <>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className="btn btn-sm text-white" style={{ background: brandColor }} disabled={busy} onClick={save}>
            {busy ? <Loader2 size={14} className="animate-spin me-1" /> : null}
            {t('common.save', { defaultValue: 'Save' })}
          </button>
        </>
      )}>
      <div className="row g-3">
        <div className="col-12">
          <label className="form-label small fw-semibold">{t('elections.electionName', { defaultValue: 'Election name' })}</label>
          <input className="form-control form-control-sm" value={values.title} onChange={set('title')} placeholder={t('elections.exampleName', { defaultValue: 'Student Council Election 2026/2027' })} />
        </div>
        <div className="col-12">
          <label className="form-label small fw-semibold">{t('elections.description', { defaultValue: 'Campaign quote or summary' })}</label>
          <textarea className="form-control form-control-sm" rows={2} value={values.description} onChange={set('description')} />
        </div>
        <div className="col-12 col-md-4">
          <label className="form-label small fw-semibold">{t('elections.year', { defaultValue: 'Academic year' })}</label>
          <select className="form-select form-select-sm" value={values.academic_year_id} onChange={set('academic_year_id')}>
            <option value="">—</option>
            {(years.data || []).map((y) => <option key={y.id} value={y.id}>{y.name}</option>)}
          </select>
        </div>
        <div className="col-12 col-md-4">
          <label className="form-label small fw-semibold">{t('elections.opens', { defaultValue: 'Opens' })}</label>
          <input type="datetime-local" className="form-control form-control-sm" value={values.start_at} onChange={set('start_at')} />
        </div>
        <div className="col-12 col-md-4">
          <label className="form-label small fw-semibold">{t('elections.closes', { defaultValue: 'Closes' })}</label>
          <input type="datetime-local" className="form-control form-control-sm" value={values.end_at} onChange={set('end_at')} />
        </div>
        <div className="col-12 col-md-6">
          <label className="form-label small fw-semibold">{t('elections.timezone', { defaultValue: 'Timezone' })}</label>
          <select className="form-select form-select-sm" value={values.timezone} onChange={set('timezone')}>
            {TIMEZONES.map((zone) => <option key={zone} value={zone}>{zone}</option>)}
          </select>
        </div>
        <div className="col-12 col-md-6 d-flex align-items-center">
          <div className="form-check">
            <input className="form-check-input" type="checkbox" id="election-live-results" checked={values.student_live_results_enabled} onChange={set('student_live_results_enabled')} />
            <label className="form-check-label small" htmlFor="election-live-results">
              {t('elections.showLiveToStudents', { defaultValue: 'Learners may see live vote counts while voting is open' })}
            </label>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ── Live, Participation, Reports, History, Audit Tabs ───────────────────── */

function LiveTab({ scoreboard, turnout, election, loading, brandColor, t }) {
  if (!election) return <Spinner />;
  if (loading && !scoreboard.length) return <Spinner />;
  const hideForStudents = election.status === 'active' && !election.student_live_results_enabled;
  return (
    <div className="d-grid gap-3">
      {hideForStudents && (
        <div className="alert alert-info rounded-4 small d-flex align-items-center gap-2 mb-0">
          <ShieldCheck size={14} />
          {t('elections.liveOffForStudents', { defaultValue: 'You can see these live counts. Learners will only see them if you allow live results, or after voting closes.' })}
        </div>
      )}
      <ResultsBoard seats={scoreboard} turnout={turnout} live={election.status === 'active'}
        subtitle={t('elections.percentFormula', { defaultValue: 'Percentage is candidate votes divided by the valid votes for this seat.' })}
        t={t} />

      <div className="row g-3">
        <div className="col-12 col-md-6">
          <ChartCard title={t('elections.participationChart', { defaultValue: 'Participation' })}
            subtitle={`${turnout.voted ?? 0} / ${turnout.eligible ?? 0}`}>
            <DoughnutView labels={[t('elections.voted', { defaultValue: 'Voted' }), t('elections.notVoted', { defaultValue: 'Not voted' })]}
              data={[turnout.voted ?? 0, turnout.not_voted ?? 0]} height={200} />
          </ChartCard>
        </div>
        <div className="col-12 col-md-6">
          <ChartCard title={t('elections.positionCompare', { defaultValue: 'Valid votes per seat' })}>
            <BarView labels={scoreboard.map((p) => p.position_name)} height={200}
              datasets={[{ label: t('elections.votes', { defaultValue: 'Votes' }), data: scoreboard.map((p) => p.total_valid_votes), backgroundColor: brandColor }]} />
          </ChartCard>
        </div>
        <div className="col-12 col-md-6">
          <ChartCard title={t('elections.classTurnout', { defaultValue: 'Turnout by class' })}>
            <BarView labels={(turnout.by_class || []).map((row) => row.name || '—')} height={200}
              datasets={[
                { label: t('elections.eligible', { defaultValue: 'Eligible' }), data: (turnout.by_class || []).map((row) => row.eligible), backgroundColor: '#94a3b8' },
                { label: t('elections.voted', { defaultValue: 'Voted' }), data: (turnout.by_class || []).map((row) => row.voted), backgroundColor: '#16a34a' },
              ]} />
          </ChartCard>
        </div>
        <div className="col-12 col-md-6">
          <ChartCard title={t('elections.genderTurnout', { defaultValue: 'Turnout by gender' })}>
            <DoughnutView labels={(turnout.by_gender || []).map((row) => row.group || '—')} data={(turnout.by_gender || []).map((row) => row.voted)} height={200} />
          </ChartCard>
        </div>
      </div>
    </div>
  );
}

function ParticipationTab({ turnout, loading, brandColor, t }) {
  if (loading && !turnout.eligible) return <Spinner />;
  const rows = [...(turnout.by_class || []), ...(turnout.by_gender || [])];
  return (
    <>
      <div className="row g-3 mb-3">
        <div className="col-6 col-md-3"><StatCard label={t('elections.eligible', { defaultValue: 'Eligible' })} value={turnout.eligible ?? 0} icon={Users} /></div>
        <div className="col-6 col-md-3"><StatCard label={t('elections.voted', { defaultValue: 'Voted' })} value={turnout.voted ?? 0} icon={Vote} tone="ok" /></div>
        <div className="col-6 col-md-3"><StatCard label={t('elections.notVoted', { defaultValue: 'Not voted' })} value={turnout.not_voted ?? 0} icon={Ban} tone="danger" /></div>
        <div className="col-6 col-md-3"><StatCard label={t('elections.turnout', { defaultValue: 'Turnout' })} value={`${turnout.percentage ?? 0}%`} icon={BarChart3} tone="info" /></div>
      </div>
      <Section title={t('elections.groupsTitle', { defaultValue: 'Turnout by group' })}
        subtitle={t('elections.secrecyNote', { defaultValue: 'Groups only. Nothing here connects a learner to a choice — that is how the ballot stays secret.' })}>
        <div className="table-responsive">
          <table className="table align-middle mb-0">
            <thead><tr className="small text-muted"><th>{t('elections.group', { defaultValue: 'Group' })}</th><th>{t('elections.eligible', { defaultValue: 'Eligible' })}</th><th>{t('elections.voted', { defaultValue: 'Voted' })}</th><th>{t('elections.turnout', { defaultValue: 'Turnout' })}</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={4} className="text-muted small">{t('elections.nothingToCount', { defaultValue: 'Nothing to count yet.' })}</td></tr>}
              {rows.map((row, index) => (
                <tr key={`${row.group}-${index}`}>
                  <td className="small fw-semibold">{row.name || row.group}</td>
                  <td className="small">{row.eligible}</td>
                  <td className="small">{row.voted}</td>
                  <td style={{ minWidth: '9rem' }}>
                    <div className="d-flex align-items-center gap-2">
                      <div className="progress flex-grow-1" style={{ height: 6 }}>
                        <div className="progress-bar" style={{ width: `${Math.min(100, row.percentage)}%`, background: brandColor }} />
                      </div>
                      <span className="small text-muted">{row.percentage}%</span>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </>
  );
}

const REPORTS = [
  ['results.pdf', 'Result sheet (PDF)', FileText, 'elections/export-results-pdf'],
  ['full-report.pdf', 'Full report with manifestos (PDF)', FileText, 'elections/export-full-pdf'],
  ['declaration.pdf', 'Declaration of officeholders (PDF)', Trophy, 'elections/export-declaration-pdf'],
  ['participation.pdf', 'Participation report (PDF)', Users, 'elections/export-participation-pdf'],
  ['results.csv', 'Results (CSV)', FileSpreadsheet, 'elections/export-results-csv'],
  ['candidates.csv', 'Candidate list (CSV)', SquareUser, 'elections/export-candidates-csv'],
  ['participation.csv', 'Participation (CSV)', FileSpreadsheet, 'elections/export-participation-csv'],
  ['audit.csv', 'Audit trail (CSV)', ClipboardList, 'elections/export-audit-csv'],
  ['workbook.xlsx', 'Everything in one spreadsheet', FileSpreadsheet, 'elections/export-workbook'],
];

function ReportsTab({ election, canExport, scoreboard, brandColor, t }) {
  const [saving, setSaving] = useState('');
  if (!election) return <Spinner />;
  const download = async (file) => {
    setSaving(file);
    try {
      await downloadFile(`/school/elections/${election.id}/reports/${file}`, `${String(election.id).slice(0, 8)}-${file}`);
    } catch (error) {
      toast.error(error.message || String(error));
    } finally {
      setSaving('');
    }
  };
  return (
    <>
      {scoreboard.map((position) => (
        <Section key={position.position_id} title={`${position.position_name} — ${position.total_valid_votes} ${t('elections.validVotes', { defaultValue: 'valid votes' })}`}
          subtitle={t('elections.reportNote', { defaultValue: 'School name, election title, candidates, votes, percentages and totals. Never a voter.' })}>
          <div className="table-responsive">
            <table className="table mb-0 small align-middle">
              <thead><tr className="text-muted"><th>#</th><th>{t('elections.candidate', { defaultValue: 'Candidate' })}</th><th>{t('elections.class', { defaultValue: 'Class' })}</th><th>{t('elections.votes', { defaultValue: 'Votes' })}</th><th>%</th><th>{t('elections.result', { defaultValue: 'Result' })}</th></tr></thead>
              <tbody>
                {position.candidates.map((candidate) => (
                  <tr key={candidate.candidate_id}>
                    <td>{candidate.ranking ?? '—'}</td>
                    <td className="fw-semibold">{candidate.full_name}</td>
                    <td>{candidate.class_name || '—'}</td>
                    <td>{candidate.votes}</td>
                    <td>{candidate.percentage}%</td>
                    <td>{candidate.status === 'tied' ? <Badge tone="warn">{t('elections.tied', { defaultValue: 'TIED' })}</Badge>
                      : candidate.status === 'winner' ? <Badge tone="ok">{t('elections.electedFinal', { defaultValue: 'ELECTED' })}</Badge>
                        : <Badge tone="neutral">{t('elections.notElected', { defaultValue: 'not elected' })}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ))}
      <Section title={t('elections.exports', { defaultValue: 'Export and print' })}
        subtitle={canExport ? t('elections.exportsHint', { defaultValue: 'Each file carries the school name, election title, window, and official totals.' })
          : t('elections.exportsLocked', { defaultValue: 'Exporting needs the elections.export permission.' })}>
        <div className="d-flex flex-wrap gap-2">
          {REPORTS.map(([file, label, Icon, key]) => (
            <button type="button" key={file} className="btn btn-sm btn-light border rounded-3 d-inline-flex align-items-center gap-1 fw-semibold"
              disabled={!canExport || saving === file} onClick={() => download(file)}>
              {saving === file ? <Loader2 size={14} className="animate-spin" /> : <Icon size={14} style={{ color: brandColor }} />}
              {t(key, { defaultValue: label })}
            </button>
          ))}
          <button type="button" className="btn btn-sm btn-outline-secondary rounded-3 d-inline-flex align-items-center gap-1" onClick={() => window.print()}>
            <Download size={14} /> {t('elections.print', { defaultValue: 'Print this page' })}
          </button>
        </div>
      </Section>
    </>
  );
}

function HistoryTab({ elections, t }) {
  const past = elections.filter((e) => e.status === 'closed' || e.status === 'cancelled');
  if (!past.length) return <Section title={t('elections.historyTitle', { defaultValue: 'Past elections' })}><EmptyState title={t('elections.noHistory', { defaultValue: 'No finished election yet' })} /></Section>;
  return (
    <Section title={t('elections.historyTitle', { defaultValue: 'Past elections' })} subtitle={t('elections.historyHint', { defaultValue: 'Tally numbers stay preserved across academic years.' })}>
      <div className="table-responsive">
        <table className="table mb-0 small align-middle">
          <thead><tr className="text-muted"><th>{t('elections.election', { defaultValue: 'Election' })}</th><th>{t('elections.status', { defaultValue: 'Status' })}</th><th>{t('elections.closedAt', { defaultValue: 'Closed' })}</th><th>{t('elections.ballots', { defaultValue: 'Ballots' })}</th><th>{t('elections.turnout', { defaultValue: 'Turnout' })}</th><th>{t('elections.resultsPublishedQ', { defaultValue: 'Published' })}</th></tr></thead>
          <tbody>
            {past.map((row) => (
              <tr key={row.id}>
                <td className="fw-semibold">{row.title}</td>
                <td><StatusBadge value={row.status} /></td>
                <td>{row.closed_at ? dateTime(row.closed_at) : '—'}</td>
                <td>{row.votes_cast}</td>
                <td>{row.turnout_percentage}%</td>
                <td>{row.results_published ? <Badge tone="ok">{t('common.yes', { defaultValue: 'yes' })}</Badge> : <Badge tone="neutral">{t('common.no', { defaultValue: 'no' })}</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Section>
  );
}

function AuditTab({ entries, loading, error, onRetry, t }) {
  if (error) return <GapNotice error={error} onRetry={onRetry} t={t} />;
  if (loading && !entries.length) return <Spinner />;
  return (
    <Section title={t('elections.auditTitle', { defaultValue: 'Election Audit Trail' })}
      subtitle={t('elections.auditHint', { defaultValue: 'Every administrative action, schedule change, approval decision, and accepted ballot timestamp — never linking a voter to a candidate.' })}>
      {entries.length === 0 ? <EmptyState title={t('elections.noAudit', { defaultValue: 'Nothing recorded yet.' })} /> : (
        <div className="table-responsive">
          <table className="table mb-0 small align-middle">
            <thead><tr className="text-muted"><th>{t('elections.at', { defaultValue: 'When' })}</th><th>{t('elections.action', { defaultValue: 'Action' })}</th><th>{t('elections.summary', { defaultValue: 'Summary' })}</th><th>{t('elections.actor', { defaultValue: 'Actor' })}</th></tr></thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td className="text-nowrap">{dateTime(entry.created_at)}</td>
                  <td><Badge tone={entry.status === 'success' ? 'neutral' : 'danger'}>{entry.action}</Badge></td>
                  <td>{entry.summary}</td>
                  <td className="text-muted">{entry.user_scope || entry.user_id || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}
