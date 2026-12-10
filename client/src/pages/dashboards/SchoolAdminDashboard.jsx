import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { toast } from 'react-toastify';
import {
  Activity, ArrowRight, BarChart3, CalendarClock, CheckCircle2, ChevronDown, ClipboardCheck,
  ClipboardSignature, DatabaseBackup, FileSpreadsheet, Globe, GraduationCap, Layers, Loader2,
  Mail, MapPin, Megaphone, Phone, Recycle, School, Settings, ShieldAlert, Trash2, UserPlus,
  Users, Wallet, Zap,
} from 'lucide-react';
import { useApi } from '../../hooks/useApi.js';
import { apiSweep, sweepFailure } from '../../api/client.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import { extractLogoPalette } from '../../utils/logoPalette.js';
import { getSchoolAccessUrl } from '../../utils/tenantUrl.js';
import { Modal } from '../../components/ui/Modal.jsx';
import { EmptyState, ErrorState, Spinner, money } from '../../components/ui/Basics.jsx';

function formatRelativeTime(iso) {
  if (!iso) return '';
  const diff = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function MiniSparkline({ color, points }) {
  const path = points || 'M0,26 C18,22 28,12 45,16 C62,20 75,6 96,10 C112,13 122,4 140,8';
  return (
    <svg className="sa-sparkline" viewBox="0 0 140 34" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={`grad-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={`${path} L140,34 L0,34 Z`} fill={`url(#grad-${color.replace('#', '')})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  );
}

function TrendSplineChart({ series, primaryColor }) {
  const w = 520;
  const h = 190;
  const padL = 36;
  const padR = 16;
  const padT = 22;
  const padB = 28;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const validPoints = series.map((item, i) => ({
    x: padL + (series.length > 1 ? (i / (series.length - 1)) * plotW : plotW / 2),
    y: item.rate == null ? null : padT + plotH - (Math.min(100, Math.max(0, item.rate)) / 100) * plotH,
    rate: item.rate,
    label: item.label,
  }));

  const measured = validPoints.filter((p) => p.y != null);
  const toSmoothPath = (pts) => {
    if (pts.length < 2) return pts.length ? `M${pts[0].x},${pts[0].y}` : '';
    let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1];
      const cur = pts[i];
      const cx = ((prev.x + cur.x) / 2).toFixed(1);
      d += ` C${cx},${prev.y.toFixed(1)} ${cx},${cur.y.toFixed(1)} ${cur.x.toFixed(1)},${cur.y.toFixed(1)}`;
    }
    return d;
  };

  const mainPath = toSmoothPath(measured);
  const latest = measured[measured.length - 1] || null;
  const accentStroke = primaryColor || '#1d4ed8';

  return (
    <div className="position-relative">
      <svg viewBox={`0 0 ${w} ${h}`} className="w-100" style={{ height: 196 }}>
        {[0, 25, 50, 75, 100].map((tick) => {
          const y = padT + plotH - (tick / 100) * plotH;
          return (
            <g key={tick}>
              <line x1={padL} x2={w - padR} y1={y} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" strokeWidth="1" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fontSize="10" fill="#64748b">{tick}%</text>
            </g>
          );
        })}

        {validPoints.map((pt) => (
          <text key={pt.label} x={pt.x} y={h - 6} textAnchor="middle" fontSize="10.5" fill="#64748b">
            {pt.label}
          </text>
        ))}

        {measured.length >= 2 ? (
          <>
            <defs>
              <linearGradient id="sa-trend-area" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accentStroke} stopOpacity="0.20" />
                <stop offset="100%" stopColor={accentStroke} stopOpacity="0.01" />
              </linearGradient>
            </defs>
            <path
              d={`${mainPath} L${measured[measured.length - 1].x},${padT + plotH} L${measured[0].x},${padT + plotH} Z`}
              fill="url(#sa-trend-area)"
            />
            <path d={mainPath} fill="none" stroke={accentStroke} strokeWidth="2.8" strokeLinecap="round" />
          </>
        ) : null}

        {measured.map((pt) => (
          <circle key={pt.label} cx={pt.x} cy={pt.y} r="4" fill="#ffffff" stroke={accentStroke} strokeWidth="2.4" />
        ))}

        {latest ? (
          <g transform={`translate(${Math.min(w - 48, latest.x)}, ${Math.max(18, latest.y - 16)})`}>
            <rect x="-20" y="-12" width="40" height="20" rx="6" fill={accentStroke} />
            <text x="0" y="2" textAnchor="middle" fontSize="10.5" fontWeight="700" fill="#ffffff">
              {latest.rate}%
            </text>
          </g>
        ) : null}
      </svg>
      {measured.length === 0 ? (
        <div className="position-absolute inset-0 d-flex align-items-center justify-content-center" style={{ top: 0, left: 0, right: 0, bottom: 20 }}>
          <span className="badge text-bg-light border text-muted px-3 py-2">
            Attendance trend appears automatically once teachers mark daily attendance.
          </span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Modern Bento School Administrator Dashboard matching the school's brand palette (logo colors)
 * and displaying 100% live tenant metrics from GET /school/dashboard.
 */
export default function SchoolAdminDashboard() {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const { website, activeColors } = useTenant();
  const { data, loading, error, reload } = useApi('/school/dashboard');
  const [fallbackPalette, setFallbackPalette] = useState(null);

  const [quickOpen, setQuickOpen] = useState(false);
  const quickRef = useRef(null);
  const [dangerOpen, setDangerOpen] = useState(false);
  const [confirmName, setConfirmName] = useState('');
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    const close = (e) => { if (quickRef.current && !quickRef.current.contains(e.target)) setQuickOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const school = data?.school || profile?.school || {};
  const schoolName = school?.school_name || '';

  useEffect(() => {
    let alive = true;
    if (activeColors?.fromLogo || !school?.logo_url) {
      setFallbackPalette(null);
      return undefined;
    }
    extractLogoPalette(school.logo_url).then((pal) => {
      if (alive && pal) setFallbackPalette(pal);
    });
    return () => { alive = false; };
  }, [activeColors?.fromLogo, school?.logo_url]);

  const clearAllData = async () => {
    setClearing(true);
    try {
      const result = await apiSweep('/school/data/clear', { confirm: confirmName });
      setDangerOpen(false);
      setConfirmName('');
      toast.success(t('sections.dataClearedRecoverable', {
        defaultValue: 'School cleared ({{tables}} tables, {{rows}} rows, {{users}} logins removed). Your administrator login stays, and everything is restorable from the recycle bin.',
        tables: result.data?.tables ?? 0, rows: result.data?.rows ?? 0, users: result.data?.users ?? 0,
      }));
      reload();
    } catch (e) {
      toast.error(sweepFailure(e));
    } finally { setClearing(false); }
  };

  // Merge real recent events (admissions, payments, announcements, audit logs) chronologically
  const recentActivities = useMemo(() => {
    const items = [];
    for (const app of data?.recentApplications || []) {
      items.push({
        id: `app-${app.id}`,
        icon: CheckCircle2,
        tone: '#16a34a',
        bg: '#dcfce7',
        title: 'Online admission application',
        subtitle: `${app.first_name} ${app.last_name || ''} · ${app.desired_level || app.application_number}`,
        at: app.created_at,
        to: '/school/admissions',
      });
    }
    for (const pay of data?.recentPayments || []) {
      items.push({
        id: `pay-${pay.id}`,
        icon: Wallet,
        tone: '#2563eb',
        bg: '#dbeafe',
        title: 'Fee payment received',
        subtitle: `${money(pay.amount, pay.currency)} · ${pay.students?.full_name || 'Student'}`,
        at: pay.paid_at,
        to: '/m/fee-management',
      });
    }
    for (const ann of data?.announcements || []) {
      items.push({
        id: `ann-${ann.id}`,
        icon: Megaphone,
        tone: '#7c3aed',
        bg: '#ede9fe',
        title: ann.title,
        subtitle: 'Published announcement',
        at: ann.published_at || ann.created_at,
        to: '/m/announcements',
      });
    }
    for (const log of data?.recentAudits || []) {
      items.push({
        id: `log-${log.id}`,
        icon: Activity,
        tone: '#d97706',
        bg: '#fef3c7',
        title: `${log.module}: ${String(log.action || '').replace(/_/g, ' ')}`,
        subtitle: log.summary || 'School activity recorded',
        at: log.created_at,
        to: '/school/audit',
      });
    }
    return items
      .filter((i) => i.at)
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 4);
  }, [data]);

  if (loading && !data) return <Spinner label={t('common.loading')} />;
  if (error) return <ErrorState error={error} onRetry={reload} />;

  const usage = data?.usage || {};
  const attendance = data?.attendanceToday || {};
  const plan = profile?.subscription?.plan;
  const maxStudents = Number(plan?.max_students || 0);
  const usedStudents = Number(usage.students ?? data?.students ?? 0);
  const usagePct = maxStudents > 0 ? Math.min(100, Math.round((usedStudents / maxStudents) * 100)) : 0;

  const primaryColor = (activeColors?.fromLogo ? activeColors.primaryColor : fallbackPalette?.primaryColor) || activeColors?.primaryColor || '#0f4ea3';
  const secondaryColor = (activeColors?.fromLogo ? activeColors.secondaryColor : fallbackPalette?.secondaryColor) || activeColors?.secondaryColor || '#0a2b5c';
  const bannerImg = website?.homepage?.bannerUrl || school?.banner_url || '';
  const motto = website?.homepage?.loginWaveTagline || website?.homepage?.motto || 'Building a Brighter Future Together';
  const siteUrl = getSchoolAccessUrl(school, '/');

  const kpis = [
    {
      label: t('modules.students', { defaultValue: 'Total Students' }),
      value: data?.students ?? 0,
      hint: `${data?.studentsWithoutClass ?? 0} unassigned`,
      icon: Users,
      tintBg: '#eef4ff',
      iconBg: '#dbeafe',
      color: '#2563eb',
      spark: 'M0,26 C20,24 38,16 56,18 C75,20 96,10 118,12 C128,13 134,8 140,6',
    },
    {
      label: t('modules.teachers', { defaultValue: 'Teachers' }),
      value: data?.teachers ?? 0,
      hint: `${data?.staff ?? 0} total active accounts`,
      icon: GraduationCap,
      tintBg: '#ecfdf5',
      iconBg: '#d1fae5',
      color: '#16a34a',
      spark: 'M0,24 C24,20 44,24 66,14 C88,6 112,18 140,8',
    },
    {
      label: t('modules.classes', { defaultValue: 'Classes' }),
      value: data?.classes ?? 0,
      hint: `${data?.subjects ?? 0} subjects`,
      icon: Layers,
      tintBg: '#f5f3ff',
      iconBg: '#ede9fe',
      color: '#7c3aed',
      spark: 'M0,22 C28,22 52,18 76,12 C98,8 118,16 140,10',
    },
    {
      label: attendance.rate != null ? 'Attendance Today' : 'Collected This Month',
      value: attendance.rate != null ? `${attendance.rate}%` : money(data?.monthCollections),
      hint: attendance.rate != null ? `${attendance.present ?? 0}/${attendance.total ?? 0} present` : `${money(data?.outstandingFees)} due`,
      icon: attendance.rate != null ? ClipboardCheck : Wallet,
      tintBg: '#fff7ed',
      iconBg: '#ffedd5',
      color: '#ea580c',
      spark: 'M0,28 C25,20 45,10 70,15 C95,20 115,6 140,12',
    },
  ];

  const quickGrid = [
    { label: 'Manage Students', to: '/m/students', icon: Users, color: '#2563eb', bg: '#eff6ff' },
    { label: 'Manage Teachers', to: '/m/staff-profiles', icon: GraduationCap, color: '#16a34a', bg: '#ecfdf5' },
    { label: 'Attendance', to: '/m/attendance', icon: ClipboardCheck, color: '#7c3aed', bg: '#f5f3ff' },
    { label: 'Examinations', to: '/m/examinations', icon: ClipboardSignature, color: '#0d9488', bg: '#f0fdfa' },
    { label: 'Finance Reports', to: '/m/fee-management', icon: FileSpreadsheet, color: '#ea580c', bg: '#fff7ed' },
    { label: 'Settings', to: '/school/settings', icon: Settings, color: '#4f46e5', bg: '#eef2ff' },
  ];

  const firstExam = (data?.upcomingExaminations || [])[0] || null;
  const examDateObj = firstExam ? new Date(firstExam.start_date || firstExam.created_at) : null;

  return (
    <div
      className="sa-dashboard d-grid gap-3"
      style={{
        '--school-primary': primaryColor,
        '--school-secondary': secondaryColor,
        '--school-primary-ink': activeColors?.primaryInk || '#ffffff',
      }}
    >
      {/* ── WELCOME HERO BANNER WITH LOGO-DRIVEN BRAND SWOOSH ── */}
      <section className="sa-hero rounded-4 border overflow-hidden position-relative shadow-xs">
        {bannerImg ? (
          <div className="sa-hero-photo" style={{ backgroundImage: `url("${bannerImg}")` }} aria-hidden="true" />
        ) : null}
        <div className="sa-hero-scrim" aria-hidden="true" />

        {/* Right Curved Brand Accent Wave */}
        <svg className="sa-hero-corner-wave" viewBox="0 0 360 220" preserveAspectRatio="none" aria-hidden="true">
          <path d="M90,220 C140,115 240,55 360,0 L360,220 Z" fill={secondaryColor} fillOpacity="0.92" />
          <path d="M135,220 C175,130 260,72 360,28 L360,220 Z" fill={primaryColor} fillOpacity="0.88" />
        </svg>

        <div className="position-relative p-4 p-lg-4 d-flex flex-wrap align-items-center justify-content-between gap-3" style={{ zIndex: 2 }}>
          <div style={{ maxWidth: 560 }}>
            <h1 className="h3 fw-bold text-dark mb-1">
              Welcome back, {profile?.fullName || 'Administrator'}! <span aria-hidden="true">👋</span>
            </h1>
            <p className="small text-secondary mb-3">
              Manage {schoolName || 'your school'} efficiently and provide the best education for our students.
            </p>
            <div className="d-flex flex-wrap align-items-center gap-2" ref={quickRef}>
              {siteUrl ? (
                <a
                  href={siteUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm sa-btn-brand rounded-pill px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2"
                >
                  <Globe size={15} /> View Website <ArrowRight size={14} />
                </a>
              ) : (
                <Link to="/school/website" className="btn btn-sm sa-btn-brand rounded-pill px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2">
                  <Globe size={15} /> Website Studio <ArrowRight size={14} />
                </Link>
              )}

              <div className="position-relative">
                <button
                  type="button"
                  onClick={() => setQuickOpen((v) => !v)}
                  className="btn btn-sm btn-white bg-white border rounded-pill px-3 py-2 fw-semibold d-inline-flex align-items-center gap-2 shadow-xs"
                >
                  <Zap size={14} style={{ color: primaryColor }} /> Quick Actions <ChevronDown size={14} />
                </button>
                {quickOpen ? (
                  <div className="dropdown-menu show shadow border rounded-4 p-2 mt-1" style={{ position: 'absolute', left: 0, minWidth: 230, zIndex: 1050 }}>
                    <Link to="/school/admissions" onClick={() => setQuickOpen(false)} className="dropdown-item rounded-3 py-2 small d-flex align-items-center gap-2">
                      <UserPlus size={14} /> Admit a Student
                    </Link>
                    <Link to="/school/users?new=1" onClick={() => setQuickOpen(false)} className="dropdown-item rounded-3 py-2 small d-flex align-items-center gap-2">
                      <Users size={14} /> Add Staff / Teacher
                    </Link>
                    <Link to="/m/announcements" onClick={() => setQuickOpen(false)} className="dropdown-item rounded-3 py-2 small d-flex align-items-center gap-2">
                      <Megaphone size={14} /> Publish Announcement
                    </Link>
                    <Link to="/school/website" onClick={() => setQuickOpen(false)} className="dropdown-item rounded-3 py-2 small d-flex align-items-center gap-2">
                      <Globe size={14} /> Website Studio
                    </Link>
                    <Link to="/school/backups" onClick={() => setQuickOpen(false)} className="dropdown-item rounded-3 py-2 small d-flex align-items-center gap-2">
                      <DatabaseBackup size={14} /> School Backups
                    </Link>
                    <Link to="/school/trash" onClick={() => setQuickOpen(false)} className="dropdown-item rounded-3 py-2 small d-flex align-items-center gap-2">
                      <Recycle size={14} /> Recycle Bin
                    </Link>
                    <hr className="dropdown-divider my-1" />
                    <button
                      type="button"
                      onClick={() => { setQuickOpen(false); setConfirmName(''); setDangerOpen(true); }}
                      className="dropdown-item rounded-3 py-2 small text-danger d-flex align-items-center gap-2"
                    >
                      <Trash2 size={14} /> Reset School Data
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="d-none d-lg-block text-end text-white pe-2" style={{ maxWidth: 210 }}>
            <div className="fst-italic fw-semibold" style={{ fontSize: '0.96rem', lineHeight: 1.35 }}>
              {motto}
            </div>
          </div>
        </div>
      </section>

      {/* ── ROW 1: 4 PASTEL SPARKLINE KPI CARDS ── */}
      <section className="row g-3">
        {kpis.map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.label} className="col-6 col-xl-3">
              <div className="sa-kpi-card rounded-4 border p-3 h-100 position-relative overflow-hidden" style={{ background: item.tintBg }}>
                <div className="d-flex align-items-start justify-content-between gap-2 position-relative" style={{ zIndex: 2 }}>
                  <div className="d-flex align-items-center gap-2 gap-sm-3">
                    <div
                      className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 42, height: 42, background: item.iconBg, color: item.color }}
                    >
                      <Icon size={20} />
                    </div>
                    <div>
                      <div className="fw-bold fs-4 lh-sm text-dark tabular-nums">{item.value}</div>
                      <div className="small text-muted">{item.label}</div>
                    </div>
                  </div>
                  <span className="badge rounded-pill bg-white text-dark border fw-medium d-none d-sm-inline-block" style={{ fontSize: 11 }}>
                    {item.hint}
                  </span>
                </div>
                <MiniSparkline color={item.color} points={item.spark} />
              </div>
            </div>
          );
        })}
      </section>

      {/* ── ROW 2: TREND CHART + RECENT ACTIVITIES + QUICK LINKS ── */}
      <section className="row g-3">
        {/* Weekly Attendance / Performance Trend */}
        <div className="col-12 col-xl-5">
          <div className="card-soft rounded-4 p-3 h-100 bg-white">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <div className="fw-bold d-flex align-items-center gap-2 text-dark">
                <BarChart3 size={17} style={{ color: primaryColor }} />
                <span>Attendance Performance</span>
              </div>
              <span className="badge text-bg-light border text-dark fw-medium px-2 py-1">Last 6 Weeks</span>
            </div>
            <TrendSplineChart series={data?.weeklyAttendance || []} primaryColor={primaryColor} />
          </div>
        </div>

        {/* Recent Activities Feed */}
        <div className="col-12 col-xl-4">
          <div className="card-soft rounded-4 p-3 h-100 bg-white d-flex flex-column">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <div className="fw-bold d-flex align-items-center gap-2 text-dark">
                <Zap size={17} style={{ color: primaryColor }} />
                <span>Recent Activities</span>
              </div>
              <Link to="/school/audit" className="small text-decoration-none fw-semibold" style={{ color: primaryColor }}>
                View All →
              </Link>
            </div>
            {recentActivities.length === 0 ? (
              <div className="my-auto"><EmptyState title="No recent school activity yet" /></div>
            ) : (
              <div className="d-grid gap-2 mt-1">
                {recentActivities.map((act) => {
                  const Icon = act.icon;
                  return (
                    <Link key={act.id} to={act.to} className="sa-activity-row d-flex align-items-center justify-content-between gap-2 p-2 rounded-3 text-decoration-none">
                      <div className="d-flex align-items-center gap-2 min-width-0">
                        <span
                          className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
                          style={{ width: 34, height: 34, background: act.bg, color: act.tone }}
                        >
                          <Icon size={16} />
                        </span>
                        <div className="min-width-0">
                          <div className="small fw-semibold text-dark text-truncate">{act.title}</div>
                          <div className="text-muted text-truncate" style={{ fontSize: 11.5 }}>{act.subtitle}</div>
                        </div>
                      </div>
                      <span className="text-muted flex-shrink-0" style={{ fontSize: 11 }}>{formatRelativeTime(act.at)}</span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Quick Links 2x3 Tile Grid */}
        <div className="col-12 col-xl-3">
          <div className="card-soft rounded-4 p-3 h-100 bg-white d-flex flex-column">
            <div className="d-flex justify-content-between align-items-center mb-2">
              <div className="fw-bold text-dark">Quick Links</div>
              <Link to="/school/website" className="small text-decoration-none fw-semibold" style={{ color: primaryColor }}>
                Website Studio →
              </Link>
            </div>
            <div className="row g-2 mt-auto mb-auto">
              {quickGrid.map((tile) => {
                const Icon = tile.icon;
                return (
                  <div key={tile.to} className="col-6">
                    <Link
                      to={tile.to}
                      className="sa-quick-tile rounded-3 p-3 d-flex flex-column align-items-center justify-content-center text-center text-decoration-none h-100"
                      style={{ background: tile.bg }}
                    >
                      <Icon size={19} style={{ color: tile.color }} className="mb-1" />
                      <span className="fw-semibold text-dark" style={{ fontSize: 11.5, lineHeight: 1.25 }}>{tile.label}</span>
                    </Link>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── ROW 3: SUBSCRIPTION USAGE + UPCOMING EXAMS + SCHOOL INFORMATION ── */}
      <section className="row g-3">
        {/* Subscription Usage Circular Donut Ring */}
        <div className="col-12 col-lg-4">
          <div className="card-soft rounded-4 p-3 h-100 bg-white">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <div className="fw-bold d-flex align-items-center gap-2 text-dark">
                <BarChart3 size={17} style={{ color: primaryColor }} />
                <span>Subscription Usage</span>
              </div>
              <Link to="/school/subscription" className="small text-decoration-none fw-semibold" style={{ color: primaryColor }}>
                View Details →
              </Link>
            </div>
            <div className="d-flex align-items-center gap-3">
              <div className="position-relative flex-shrink-0" style={{ width: 92, height: 92 }}>
                <svg viewBox="0 0 92 92" width="92" height="92">
                  <circle cx="46" cy="46" r="36" fill="none" stroke="#e2e8f0" strokeWidth="10" />
                  <circle
                    cx="46" cy="46" r="36" fill="none" stroke={primaryColor} strokeWidth="10"
                    strokeDasharray={`${(2 * Math.PI * 36 * usagePct) / 100} ${2 * Math.PI * 36}`}
                    strokeLinecap="round"
                    transform="rotate(-90 46 46)"
                  />
                </svg>
                <div className="position-absolute top-50 start-50 translate-middle fw-bold text-dark" style={{ fontSize: 16 }}>
                  {maxStudents > 0 ? `${usagePct}%` : usedStudents}
                </div>
              </div>
              <div className="flex-grow-1">
                <div className="fw-bold fs-5 text-dark">
                  {usedStudents} / {maxStudents > 0 ? maxStudents : '∞'}
                </div>
                <div className="small text-muted mb-2">
                  Students · {plan?.name || 'Active'} Plan ({usage.staff || 0} / {plan?.max_staff ?? '∞'} staff)
                </div>
                <Link to="/school/subscription" className="btn btn-sm sa-btn-brand rounded-3 px-3 fw-semibold">
                  Upgrade Plan
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Upcoming Examinations */}
        <div className="col-12 col-lg-4">
          <div className="card-soft rounded-4 p-3 h-100 bg-white">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <div className="fw-bold d-flex align-items-center gap-2 text-dark">
                <CalendarClock size={17} style={{ color: primaryColor }} />
                <span>Upcoming Examinations</span>
              </div>
              <Link to="/m/examinations" className="small text-decoration-none fw-semibold" style={{ color: primaryColor }}>
                View All →
              </Link>
            </div>
            {!firstExam ? (
              <div className="py-2">
                <EmptyState title="No examinations scheduled yet" />
              </div>
            ) : (
              <div className="d-grid gap-2">
                <div className="p-2 rounded-3 bg-light border d-flex align-items-center gap-3">
                  <div className="bg-white rounded-3 border px-3 py-2 text-center flex-shrink-0">
                    <div className="small text-uppercase fw-bold" style={{ fontSize: 10, color: primaryColor }}>
                      {examDateObj?.toLocaleString('en-US', { month: 'short' }) || 'EXAM'}
                    </div>
                    <div className="fw-bold fs-5 lh-1 text-dark">{examDateObj?.getDate() || '—'}</div>
                  </div>
                  <div className="min-width-0">
                    <div className="fw-bold text-dark text-truncate">{firstExam.name || firstExam.title}</div>
                    <div className="small text-muted text-capitalize">
                      Status: {String(firstExam.status || '').replace('_', ' ')}
                    </div>
                  </div>
                </div>
                {(data?.upcomingExaminations || []).slice(1, 3).map((ex) => (
                  <div key={ex.id} className="d-flex justify-content-between align-items-center small px-1 border-bottom pb-1">
                    <span className="fw-medium text-truncate me-2">{ex.name || ex.title}</span>
                    <span className="text-muted text-capitalize">{String(ex.status || '').replace('_', ' ')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* School Information Card */}
        <div className="col-12 col-lg-4">
          <div className="card-soft rounded-4 p-3 h-100 bg-white">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <div className="fw-bold d-flex align-items-center gap-2 text-dark">
                <School size={17} style={{ color: primaryColor }} />
                <span>School Information</span>
              </div>
              <span className={`badge rounded-pill ${school.maintenance_mode ? 'text-bg-warning' : 'bg-success bg-opacity-10 text-success'}`}>
                ● {school.maintenance_mode ? 'Maintenance' : (school.status || 'Active')}
              </span>
            </div>
            <div className="d-flex gap-3 align-items-center">
              {bannerImg ? (
                <img
                  src={bannerImg}
                  alt={schoolName}
                  className="rounded-3 border flex-shrink-0"
                  style={{ width: 108, height: 86, objectFit: 'cover' }}
                />
              ) : (
                <div
                  className="rounded-3 d-flex align-items-center justify-content-center text-white flex-shrink-0"
                  style={{ width: 96, height: 82, background: `linear-gradient(135deg, ${secondaryColor}, ${primaryColor})` }}
                >
                  <School size={28} />
                </div>
              )}
              <div className="min-width-0 small d-grid gap-1">
                <div className="fw-bold text-dark text-truncate">{schoolName || 'Your School'}</div>
                {(school.city || school.country) ? (
                  <div className="text-muted text-truncate d-flex align-items-center gap-1">
                    <MapPin size={12} /> {[school.city, school.country].filter(Boolean).join(', ')}
                  </div>
                ) : null}
                {school.phone ? (
                  <div className="text-muted text-truncate d-flex align-items-center gap-1">
                    <Phone size={12} /> {school.phone}
                  </div>
                ) : null}
                {school.email ? (
                  <div className="text-muted text-truncate d-flex align-items-center gap-1">
                    <Mail size={12} /> {school.email}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── RESET DATA SAFETY MODAL (UNCHANGED) ── */}
      <Modal
        open={dangerOpen}
        title={t('sections.clearAllData', { defaultValue: 'Delete all school data' })}
        icon={ShieldAlert}
        size="md"
        onClose={() => { setDangerOpen(false); setConfirmName(''); }}
        footer={(
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => { setDangerOpen(false); setConfirmName(''); }}>
              {t('common.cancel')}
            </button>
            <button
              type="button" className="btn btn-danger d-inline-flex align-items-center gap-2"
              onClick={clearAllData} disabled={clearing || confirmName !== schoolName}
            >
              {clearing ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />}
              {t('sections.clearAllData', { defaultValue: 'Delete all school data' })}
            </button>
          </>
        )}
      >
        <p className="small text-muted">
          {t('sections.clearDataHint', { defaultValue: 'Deletes every student, class, exam, fee, attendance, learning and operations record, and every staff, student and parent login account. Your own administrator login, the school profile, branding, roles and subscription stay, so you can sign in and start over. Everything is snapshotted into the recycle bin first, so the Super Admin can restore it.' })}
        </p>
        <label className="form-label small fw-semibold" htmlFor="danger-confirm">
          {t('sections.typeSchoolName', { defaultValue: 'Type “{{name}}” to confirm', name: schoolName })}
        </label>
        <input
          id="danger-confirm" className="form-control" value={confirmName}
          onChange={(e) => setConfirmName(e.target.value)} placeholder={schoolName} autoComplete="off"
        />
      </Modal>
    </div>
  );
}
