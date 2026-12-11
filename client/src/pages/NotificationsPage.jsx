import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Bell,
  BookOpen,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  GraduationCap,
  Home,
  Info,
  Mail,
  Megaphone,
  Search,
  Send,
  Settings,
  SlidersHorizontal,
  Smartphone,
  Tag,
  User,
} from 'lucide-react';
import { apiGet, apiPost, apiPut } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { useNotificationStream } from '../hooks/useNotificationStream.js';
import { useAuth } from '../context/AuthContext.jsx';
import { humanize } from '../config/resources.jsx';
import { EmptyState, ErrorState, Spinner } from '../components/ui/Basics.jsx';
import { Modal } from '../components/ui/Modal.jsx';
import BrandLogo from '../components/brand/BrandLogo.jsx';
import { SchoolIdentityRibbon } from '../components/brand/SchoolIdentityBanner.jsx';
import { hexToRgba, useStudentBrand } from '../components/student/StudentPortalPrimitives.jsx';
import { useSchoolBranding } from '../utils/schoolBranding.js';

const DEFAULT_PAGE_SIZE = 6;
const PAGE_SIZE_OPTIONS = [6, 12, 25];

function timeAgo(iso) {
  if (!iso) return '—';
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (!Number.isFinite(diffSec) || diffSec < 0) return 'just now';
  if (diffSec < 60) return 'just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 604800) return `${Math.floor(diffSec / 86400)}d ago`;
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function formatDetailDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).formatToParts(d);
    const g = (type) => parts.find((p) => p.type === type)?.value || '';
    const dayPeriod = g('dayPeriod') ? ` ${g('dayPeriod')}` : '';
    return `${g('month')} ${g('day')}, ${g('year')} • ${g('hour')}:${g('minute')}${dayPeriod}`;
  } catch {
    return d.toLocaleString();
  }
}

function visualForNotification(item, t) {
  const cat = String(item?.category || 'general').toLowerCase();
  const prio = String(item?.priority || 'normal').toLowerCase();
  const title = String(item?.title || '').toLowerCase();

  if (prio === 'urgent' || prio === 'high') {
    return {
      icon: Megaphone,
      iconTone: 'is-violet',
      pillLabel: prio === 'urgent'
        ? t('notifications.priorities.urgent', { defaultValue: 'Urgent' })
        : t('notifications.badgeImportant', { defaultValue: 'Important' }),
      pillTone: prio === 'urgent' ? 'is-red' : 'is-violet',
    };
  }
  if (cat === 'account' || cat === 'support' || item?.recipient_scope === 'platform') {
    return {
      icon: CheckCircle2,
      iconTone: 'is-emerald',
      pillLabel: cat === 'support'
        ? t('notifications.categories.support', { defaultValue: 'Support' })
        : t('notifications.badgeSystem', { defaultValue: 'System' }),
      pillTone: 'is-slate',
    };
  }
  if (cat === 'academic' || title.includes('assignment')) {
    return {
      icon: Send,
      iconTone: 'is-green',
      pillLabel: title.includes('assignment')
        ? t('notifications.badgeAssignment', { defaultValue: 'Assignment' })
        : t('notifications.categories.academic', { defaultValue: 'Academic' }),
      pillTone: 'is-green',
    };
  }
  if (cat === 'announcements' || cat === 'elections') {
    return {
      icon: Info,
      iconTone: 'is-blue',
      pillLabel: cat === 'elections'
        ? t('notifications.categories.elections', { defaultValue: 'Elections' })
        : t('notifications.badgeEvent', { defaultValue: 'Event' }),
      pillTone: 'is-lavender',
    };
  }
  if (cat === 'results' || cat === 'timetable' || cat === 'attendance' || cat === 'finance') {
    return {
      icon: Bell,
      iconTone: 'is-purple',
      pillLabel: cat === 'results'
        ? t('notifications.badgeUpdate', { defaultValue: 'Update' })
        : t(`notifications.categories.${cat}`, { defaultValue: humanize(cat) }),
      pillTone: 'is-sky',
    };
  }
  return {
    icon: Megaphone,
    iconTone: 'is-amber',
    pillLabel: t('notifications.badgeNotice', { defaultValue: 'Notice' }),
    pillTone: 'is-sky',
  };
}

export default function NotificationsPage() {
  const { t } = useTranslation();
  const { profile, can } = useAuth();
  const { brandColor } = useStudentBrand();
  const branding = useSchoolBranding();
  const [pushReadyState, setPushReadyState] = useState({ supported: false, enabled: false, permission: 'default', busy: false });

  useEffect(() => {
    let alive = true;
    async function syncPushState() {
      try {
        const service = await import('../services/push.js');
        if (!alive) return;
        setPushReadyState((prev) => ({
          ...prev,
          supported: service.isPushSupported(),
          enabled: Boolean(service.pushProvider()),
          permission: service.notificationPermission(),
        }));
      } catch { /* ignore */ }
    }
    syncPushState();
    window.addEventListener('emadaaris:push-status-changed', syncPushState);
    return () => {
      alive = false;
      window.removeEventListener('emadaaris:push-status-changed', syncPushState);
    };
  }, []);

  const handleEnablePushQuick = async () => {
    setPushReadyState((p) => ({ ...p, busy: true }));
    try {
      const service = await import('../services/push.js');
      await service.enablePush();
      toast.success(t('account.pushEnabled', { defaultValue: 'Push notifications enabled on this device' }));
    } catch (err) {
      toast.error(err.message || 'Could not enable push notifications.');
    } finally {
      setPushReadyState((p) => ({ ...p, busy: false }));
    }
  };
  const isStudentView = profile?.primaryRole === 'student'
    || ((profile?.roles || []).includes('student')
      && !(profile?.roles || []).some((r) => ['admin', 'teacher', 'staff', 'parent', 'super_admin'].includes(r)));

  const [bucket, setBucket] = useState('all');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);

  const [searchInput, setSearchInput] = useState('');
  const [filters, setFilters] = useState({ search: '', category: '', priority: '', from: '', to: '' });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);

  const [selectedId, setSelectedId] = useState('');
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [ackBusy, setAckBusy] = useState(false);
  const [readMap, setReadMap] = useState({});

  const params = {
    bucket: bucket !== 'all' ? bucket : undefined,
    unread: unreadOnly ? 'true' : undefined,
    category: filters.category || undefined,
    priority: filters.priority || undefined,
    search: filters.search || undefined,
    from: filters.from || undefined,
    to: filters.to ? `${filters.to}T23:59:59` : undefined,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  };

  const { data, loading, error, reload, unread, total, meta } = useApi('/school/notifications', params);
  const rawItems = Array.isArray(data) ? data : [];
  const items = useMemo(
    () => rawItems.map((n) => (readMap[n.id] ? { ...n, ...readMap[n.id] } : n)),
    [rawItems, readMap],
  );

  // Clear local optimistic overrides whenever a fresh server fetch lands cleanly.
  useEffect(() => {
    setReadMap({});
  }, [data]);

  const categories = meta?.categories || [];
  const priorities = meta?.priorities || [];
  const stats = meta?.stats || {
    total: total ?? items.length,
    unread: unread ?? items.filter((i) => !i.is_read).length,
    read: Math.max(0, (total ?? items.length) - (unread ?? 0)),
    this_week: 0,
    buckets: { all: total ?? items.length, notices: 0, announcements: 0, system: 0 },
  };

  const unreadAdjust = useMemo(
    () => Object.keys(readMap).filter((id) => {
      const orig = rawItems.find((i) => i.id === id);
      return orig && !orig.is_read && readMap[id]?.is_read;
    }).length,
    [readMap, rawItems],
  );

  const effectiveUnread = Math.max(0, (stats.unread ?? 0) - unreadAdjust);
  const effectiveRead = Math.max(0, (stats.read ?? 0) + unreadAdjust);

  const hasExtraFilters = Boolean(unreadOnly || filters.search || filters.category || filters.priority || filters.from || filters.to);
  const clearFilters = () => {
    setSearchInput('');
    setUnreadOnly(false);
    setBucket('all');
    setFilters({ search: '', category: '', priority: '', from: '', to: '' });
    setPage(1);
  };

  // Debounce search text
  useEffect(() => {
    const id = setTimeout(() => {
      const term = searchInput.trim();
      setFilters((prev) => (prev.search === term ? prev : { ...prev, search: term }));
      setPage(1);
    }, 320);
    return () => clearTimeout(id);
  }, [searchInput]);

  // Live SSE notifications stream
  const refreshTimer = useRef(null);
  const { live, offlineReason } = useNotificationStream(() => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(reload, 400);
  });
  useEffect(() => () => clearTimeout(refreshTimer.current), []);

  // Also reload when bell dropdown triggers mark-all-as-read or external changes
  useEffect(() => {
    const onChanged = () => reload();
    window.addEventListener('emadaaris:notifications-changed', onChanged);
    return () => window.removeEventListener('emadaaris:notifications-changed', onChanged);
  }, [reload]);

  const markItemRead = useCallback(async (item) => {
    if (!item || item.is_read) return;
    setReadMap((prev) => ({ ...prev, [item.id]: { ...(prev[item.id] || {}), is_read: true } }));
    try {
      await apiPost(`/school/notifications/${item.id}/read`, {});
      window.dispatchEvent(new Event('emadaaris:notifications-changed'));
    } catch {
      /* revert silently on next reload if failed */
    }
  }, []);

  // Deep link ?open=<id> support
  const [searchParams, setSearchParams] = useSearchParams();
  const [focusId, setFocusId] = useState(() => searchParams.get('open') || '');
  useEffect(() => {
    const id = searchParams.get('open');
    if (id) setFocusId(id);
  }, [searchParams]);

  const handledFocus = useRef('');
  useEffect(() => {
    if (!focusId || handledFocus.current === focusId) return;
    handledFocus.current = focusId;
    setSelectedId(focusId);

    const existing = items.find((n) => n.id === focusId);
    if (existing) {
      setSelectedDetail(existing);
      markItemRead(existing);
    } else {
      apiGet(`/school/notifications/${focusId}`)
        .then(({ data: single }) => {
          if (!single) return;
          setSelectedDetail({ ...single, is_read: true });
          markItemRead(single);
        })
        .catch(() => {});
    }

    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('open');
      return next;
    }, { replace: true });
  }, [focusId, items, markItemRead, setSearchParams]);

  // Keep selected item synced with first item on list changes when nothing explicit is active
  useEffect(() => {
    if (!items.length) {
      if (!focusId) setSelectedDetail(null);
      return;
    }
    const found = items.find((n) => n.id === selectedId);
    if (found) {
      setSelectedDetail(found);
    } else if (!selectedDetail || !items.some((n) => n.id === selectedDetail.id)) {
      setSelectedId(items[0].id);
      setSelectedDetail(items[0]);
    }
  }, [items, selectedId, focusId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectRow = (item) => {
    setSelectedId(item.id);
    setSelectedDetail(item.is_read ? item : { ...item, is_read: true });
    if (!item.is_read) {
      markItemRead(item);
    }
  };

  const handleMarkAll = async () => {
    setMarkingAll(true);
    try {
      await apiPost('/school/notifications/read-all', {});
      toast.success(t('notifications.allMarkedRead', { defaultValue: 'All notifications marked as read.' }));
      setPage(1);
      window.dispatchEvent(new Event('emadaaris:notifications-changed'));
      reload();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setMarkingAll(false);
    }
  };

  const handleAcknowledge = async (item) => {
    if (!item) return;
    setAckBusy(true);
    try {
      const res = await apiPost(`/school/notifications/${item.id}/ack`, {});
      const ackAt = res?.data?.acknowledged_at || new Date().toISOString();
      setReadMap((prev) => ({ ...prev, [item.id]: { is_read: true, acknowledged_at: ackAt } }));
      setSelectedDetail((prev) => (prev?.id === item.id ? { ...prev, is_read: true, acknowledged_at: ackAt } : prev));
      window.dispatchEvent(new Event('emadaaris:acks-changed'));
      window.dispatchEvent(new Event('emadaaris:notifications-changed'));
      toast.success(t('notifications.ackSaved', { defaultValue: 'Your acknowledgment was recorded.' }));
      reload();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setAckBusy(false);
    }
  };

  const toggleWeekFilter = () => {
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    setFilters((prev) => ({
      ...prev,
      from: prev.from === sevenDaysAgo ? '' : sevenDaysAgo,
    }));
    setPage(1);
  };

  const shownTotal = total ?? items.length;
  const totalPages = Math.max(1, Math.ceil(shownTotal / pageSize));
  const firstIdx = shownTotal ? (page - 1) * pageSize + 1 : 0;
  const lastIdx = Math.min(page * pageSize, shownTotal);

  const pageNumbers = useMemo(() => {
    if (totalPages <= 5) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const pages = new Set([1, totalPages, page - 1, page, page + 1].filter((p) => p >= 1 && p <= totalPages));
    return [...pages].sort((a, b) => a - b);
  }, [page, totalPages]);

  const activeDetail = useMemo(() => {
    if (!selectedDetail) return null;
    return readMap[selectedDetail.id] ? { ...selectedDetail, ...readMap[selectedDetail.id] } : selectedDetail;
  }, [selectedDetail, readMap]);

  const activeVisual = activeDetail ? visualForNotification(activeDetail, t) : null;
  const DetailHeadIcon = activeVisual?.icon || Megaphone;

  return (
    <div
      className={isStudentView ? 'teacher-dashboard stu-portal-theme' : 'teacher-dashboard'}
      style={isStudentView ? {
        '--stu-brand': brandColor,
        '--stu-brand-soft': hexToRgba(brandColor, 0.08),
        '--stu-brand-soft-strong': hexToRgba(brandColor, 0.16),
        '--stu-brand-border': hexToRgba(brandColor, 0.22),
      } : undefined}
    >
      {/* ============ 1. Breadcrumb & Hero Banner ============ */}
      <SchoolIdentityRibbon sectionLabel={t('common.notifications', { defaultValue: 'Notifications' })} className="mb-3" />
      <div className="ttm-breadcrumb small text-muted no-print">
        <Link to={isStudentView ? '/student' : (profile?.dashboardRoute || '/dashboard')} className="text-decoration-none text-muted d-inline-flex align-items-center gap-1">
          <Home size={13} />
          {t('nav.overview', { defaultValue: 'Dashboard' })}
        </Link>
        <span>›</span>
        <strong>{t('common.notifications', { defaultValue: 'Notifications' })}</strong>
      </div>

      <div className="tx-hero tnf-hero">
        <div className="d-flex align-items-center gap-3 min-width-0">
          <div className="tx-hero-ico tnf-hero-ico">
            {branding.isSchool && branding.logoUrl
              ? <BrandLogo school={branding.school} logoUrl={branding.logoUrl} tile style={{ width: 40, height: 40, borderRadius: 10 }} />
              : <Bell size={24} />}
          </div>
          <div className="min-width-0">
            <div className="d-flex align-items-center gap-2 flex-wrap">
              <h1 className="h3 fw-bold mb-0 tnf-hero-title">{t('common.notifications', { defaultValue: 'Notifications' })}</h1>
              <span
                className={`tnf-live-chip ${live ? 'is-live' : ''}`}
                title={live
                  ? t('notifications.feedLiveHint', { defaultValue: 'The inbox updates automatically in real time.' })
                  : `${t('notifications.feedPolledHint', { defaultValue: 'Refreshes on reload.' })}${offlineReason ? ` (${offlineReason})` : ''}`}
              >
                <span className="tnf-live-dot" />
                <span>{live ? t('notifications.feedLive', { defaultValue: 'Live' }) : t('notifications.feedPolled', { defaultValue: 'Sync' })}</span>
              </span>
            </div>
            <div className="small mt-1 tnf-hero-sub">
              {t('notifications.heroSubtitle', { defaultValue: 'Stay updated with the latest updates and messages' })}
            </div>
          </div>
        </div>

        <div className="d-flex align-items-center gap-2 flex-wrap">
          {pushReadyState.supported && (!pushReadyState.enabled || pushReadyState.permission !== 'granted') && pushReadyState.permission !== 'denied' && (
            <button
              type="button"
              className="btn btn-sm btn-primary fw-semibold d-inline-flex align-items-center gap-1"
              disabled={pushReadyState.busy}
              onClick={handleEnablePushQuick}
            >
              <Smartphone size={14} />
              <span>{pushReadyState.busy ? 'Enabling…' : t('notifications.enablePushShort', { defaultValue: 'Enable Device Alerts' })}</span>
            </button>
          )}
          <button
            type="button"
            className="tnf-hero-ghost-btn"
            onClick={() => setPrefsOpen(true)}
            title={t('notifications.preferencesTitle', { defaultValue: 'Push & channel preferences' })}
          >
            <SlidersHorizontal size={14} />
            <span className="d-none d-sm-inline">{t('notifications.preferencesShort', { defaultValue: 'Preferences' })}</span>
          </button>
          <button
            type="button"
            className="tnf-mark-all-btn"
            onClick={handleMarkAll}
            disabled={markingAll || effectiveUnread === 0}
          >
            <Check size={15} />
            <span>{markingAll ? '…' : t('notifications.markAllRead', { defaultValue: 'Mark All as Read' })}</span>
          </button>
        </div>
      </div>

      {/* ============ 2. 4 KPI Summary Cards ============ */}
      <div className="tnf-kpi-grid">
        <button
          type="button"
          className={`tnf-kpi-card ${bucket === 'all' && !hasExtraFilters ? 'is-focused' : ''}`}
          onClick={clearFilters}
        >
          <span className="tnf-kpi-ico is-blue">
            <Mail size={18} />
          </span>
          <span className="text-start min-width-0">
            <span className="tnf-kpi-lbl">{t('notifications.kpiTotal', { defaultValue: 'Total Notifications' })}</span>
            <span className="tnf-kpi-val tabular-nums">{stats.total}</span>
          </span>
        </button>

        <button
          type="button"
          className={`tnf-kpi-card ${unreadOnly ? 'is-focused' : ''}`}
          onClick={() => { setUnreadOnly((v) => !v); setPage(1); }}
        >
          <span className="tnf-kpi-ico is-violet">
            <Mail size={18} />
          </span>
          <span className="text-start min-width-0">
            <span className="tnf-kpi-lbl">{t('notifications.kpiUnread', { defaultValue: 'Unread' })}</span>
            <span className="tnf-kpi-val tabular-nums">{effectiveUnread}</span>
          </span>
          {effectiveUnread > 0 && <span className="tnf-kpi-alert-dot" aria-hidden="true">!</span>}
        </button>

        <div className="tnf-kpi-card is-static">
          <span className="tnf-kpi-ico is-green">
            <CheckCircle2 size={18} />
          </span>
          <span className="text-start min-width-0">
            <span className="tnf-kpi-lbl">{t('notifications.kpiRead', { defaultValue: 'Read' })}</span>
            <span className="tnf-kpi-val tabular-nums">{effectiveRead}</span>
          </span>
        </div>

        <button
          type="button"
          className={`tnf-kpi-card ${filters.from ? 'is-focused' : ''}`}
          onClick={toggleWeekFilter}
        >
          <span className="tnf-kpi-ico is-amber">
            <Clock size={18} />
          </span>
          <span className="text-start min-width-0">
            <span className="tnf-kpi-lbl">{t('notifications.kpiThisWeek', { defaultValue: 'This Week' })}</span>
            <span className="tnf-kpi-val tabular-nums">{stats.this_week}</span>
          </span>
        </button>
      </div>

      {/* ============ 3. Asymmetric 2-Column Split: Inbox List (Left) + Details Pane (Right) ============ */}
      <div className="tnf-main-grid">
        {/* -------- Left Column: Category Tabs + Inbox Rows + Pagination -------- */}
        <section className="tm-card tnf-inbox-card d-flex flex-column">
          <div className="tnf-tabs-bar">
            <div className="tnf-tabs" role="tablist" aria-label="Notification categories">
              {[
                { key: 'all', label: t('common.all', { defaultValue: 'All' }), count: stats.buckets?.all ?? stats.total, icon: Bell },
                { key: 'notices', label: t('notifications.tabNotices', { defaultValue: 'Notices' }), count: stats.buckets?.notices ?? 0, icon: FileText },
                { key: 'announcements', label: t('notifications.tabAnnouncements', { defaultValue: 'Announcements' }), count: stats.buckets?.announcements ?? 0, icon: Send },
                { key: 'system', label: t('notifications.tabSystem', { defaultValue: 'System' }), count: stats.buckets?.system ?? 0, icon: Settings },
              ].map((tab) => {
                const TabIcon = tab.icon;
                const active = bucket === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`tnf-tab ${active ? 'active' : ''}`}
                    onClick={() => { setBucket(tab.key); setPage(1); }}
                  >
                    <TabIcon size={14} />
                    <span>{tab.label} ({tab.count})</span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              className={`tnf-filter-toggle ${showFilters || hasExtraFilters ? 'active' : ''}`}
              onClick={() => setShowFilters((v) => !v)}
              title={t('notifications.searchFilter', { defaultValue: 'Search & filters' })}
              aria-label={t('notifications.searchFilter', { defaultValue: 'Search & filters' })}
            >
              <Search size={14} />
            </button>
          </div>

          {(showFilters || hasExtraFilters) && (
            <div className="tnf-filter-drawer">
              <div className="row g-2 align-items-end">
                <div className="col-12 col-sm-5">
                  <div className="input-group input-group-sm">
                    <span className="input-group-text"><Search size={13} /></span>
                    <input
                      type="text"
                      className="form-control"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder={t('notifications.searchPlaceholder', { defaultValue: 'Subject or message text…' })}
                    />
                  </div>
                </div>
                <div className="col-6 col-sm-3">
                  <select
                    aria-label={t('sections.category', { defaultValue: 'Type' })}
                    className="form-select form-select-sm"
                    value={filters.category}
                    onChange={(e) => { setFilters((f) => ({ ...f, category: e.target.value })); setPage(1); }}
                  >
                    <option value="">{t('notifications.allTypes', { defaultValue: 'All types' })}</option>
                    {categories.map((c) => (
                      <option key={c} value={c}>{t(`notifications.categories.${c}`, { defaultValue: humanize(c) })}</option>
                    ))}
                  </select>
                </div>
                <div className="col-6 col-sm-2">
                  <select
                    aria-label={t('sections.priority', { defaultValue: 'Priority' })}
                    className="form-select form-select-sm"
                    value={filters.priority}
                    disabled={!priorities.length}
                    onChange={(e) => { setFilters((f) => ({ ...f, priority: e.target.value })); setPage(1); }}
                  >
                    <option value="">{t('notifications.allPriorities', { defaultValue: 'Priority' })}</option>
                    {priorities.map((p) => (
                      <option key={p} value={p}>{t(`notifications.priorities.${p}`, { defaultValue: humanize(p) })}</option>
                    ))}
                  </select>
                </div>
                <div className="col-6 col-sm-2">
                  <select
                    aria-label={t('sections.perPage', { defaultValue: 'Per page' })}
                    className="form-select form-select-sm"
                    value={pageSize}
                    onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
                  >
                    {PAGE_SIZE_OPTIONS.map((sz) => <option key={sz} value={sz}>{sz} / pg</option>)}
                  </select>
                </div>
                <div className="col-6 col-sm-4">
                  <input
                    type="date"
                    aria-label="From date"
                    className="form-control form-control-sm"
                    value={filters.from}
                    onChange={(e) => { setFilters((f) => ({ ...f, from: e.target.value })); setPage(1); }}
                  />
                </div>
                <div className="col-6 col-sm-4">
                  <input
                    type="date"
                    aria-label="To date"
                    className="form-control form-control-sm"
                    value={filters.to}
                    onChange={(e) => { setFilters((f) => ({ ...f, to: e.target.value })); setPage(1); }}
                  />
                </div>
                <div className="col-6 col-sm-4 d-flex gap-2">
                  <button
                    type="button"
                    className={`btn btn-sm flex-grow-1 ${unreadOnly ? 'btn-primary' : 'btn-outline-secondary'}`}
                    onClick={() => { setUnreadOnly((v) => !v); setPage(1); }}
                  >
                    {t('notifications.unreadOnly', { defaultValue: 'Unread' })}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-outline-secondary"
                    disabled={!hasExtraFilters}
                    onClick={clearFilters}
                  >
                    {t('sections.clear', { defaultValue: 'Clear' })}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="tnf-list flex-grow-1">
            {loading && !items.length && (
              <div className="p-4"><Spinner /></div>
            )}
            {error && (
              <div className="p-3"><ErrorState error={error} onRetry={reload} /></div>
            )}
            {!loading && !error && !items.length && (
              <div className="p-4">
                <EmptyState
                  icon={Bell}
                  title={t('common.none', { defaultValue: 'No notifications found' })}
                  hint={hasExtraFilters || bucket !== 'all'
                    ? t('notifications.noneFiltered', { defaultValue: 'No message matches these filters.' })
                    : t('notifications.noneHint', { defaultValue: 'New notices, announcements and updates will appear here.' })}
                />
              </div>
            )}

            {items.map((item) => {
              const v = visualForNotification(item, t);
              const ItemIcon = v.icon;
              const isSelected = activeDetail?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`tnf-item-row ${isSelected ? 'is-selected' : ''} ${!item.is_read ? 'is-unread' : ''}`}
                  onClick={() => handleSelectRow(item)}
                >
                  <span className={`tnf-unread-dot ${!item.is_read ? 'visible' : ''}`} aria-hidden="true" />
                  <span className={`tnf-item-ico ${v.iconTone} position-relative`}>
                    {branding.isSchool && branding.logoUrl ? (
                      <>
                        <BrandLogo school={branding.school} logoUrl={branding.logoUrl} tile style={{ width: 32, height: 32, borderRadius: 9 }} />
                        <span className="tnf-item-cat-dot" aria-hidden="true">
                          <ItemIcon size={10} />
                        </span>
                      </>
                    ) : (
                      <ItemIcon size={18} />
                    )}
                  </span>
                  <span className="min-width-0 flex-grow-1 text-start">
                    <span className="tnf-item-title d-block text-truncate">{item.title}</span>
                    <span className="tnf-item-snippet d-block text-truncate">
                      {item.body || t('notifications.noBody', { defaultValue: 'This message carries a subject only.' })}
                    </span>
                  </span>
                  <span className="tnf-item-right flex-shrink-0 text-end">
                    <span className="tnf-item-time">{timeAgo(item.created_at)}</span>
                    <span className="d-flex align-items-center justify-content-end gap-1 flex-wrap">
                      {item.ack_required && !item.acknowledged_at && (
                        <span className="tnf-pill is-red">Ack</span>
                      )}
                      <span className={`tnf-pill ${v.pillTone}`}>{v.pillLabel}</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {/* Pagination footer matching screenshot */}
          <div className="tnf-list-footer">
            <div className="d-flex align-items-center gap-1">
              <button
                type="button"
                className="tnf-page-btn"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
              >
                <ChevronLeft size={14} />
              </button>
              {pageNumbers.map((num, idx) => (
                <span key={num} className="d-inline-flex align-items-center gap-1">
                  {idx > 0 && pageNumbers[idx - 1] !== num - 1 && <span className="px-1 text-muted small">…</span>}
                  <button
                    type="button"
                    className={`tnf-page-btn ${num === page ? 'active' : ''}`}
                    onClick={() => setPage(num)}
                    disabled={loading}
                  >
                    {num}
                  </button>
                </span>
              ))}
              <button
                type="button"
                className="tnf-page-btn"
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
              >
                <ChevronRight size={14} />
              </button>
            </div>
            <span className="small text-muted tabular-nums">
              {shownTotal > 0
                ? t('notifications.showingCompact', {
                  defaultValue: 'Showing {{first}}–{{last}} of {{total}}',
                  first: firstIdx,
                  last: lastIdx,
                  total: shownTotal,
                })
                : t('notifications.showingZero', { defaultValue: 'Showing 0 of 0' })}
            </span>
          </div>
        </section>

        {/* -------- Right Column: Notification Details Pane -------- */}
        <section className="tm-card tnf-detail-card p-3 p-md-4 d-flex flex-column justify-content-between gap-3">
          <div>
            <div className="tnf-detail-head pb-3 mb-3 border-bottom">
              <span className={`tnf-detail-head-ico ${activeVisual?.iconTone || 'is-violet'}`}>
                <DetailHeadIcon size={16} />
              </span>
              <span className="fw-bold">{t('notifications.detailsTitle', { defaultValue: 'Notification Details' })}</span>
            </div>

            {!activeDetail ? (
              <div className="text-center py-5 text-muted">
                <Bell size={28} className="mb-2 opacity-50" />
                <div className="fw-semibold small">{t('notifications.selectPrompt', { defaultValue: 'Select a notification' })}</div>
                <div className="small">{t('notifications.selectHint', { defaultValue: 'Choose an item from the list on the left to view full details.' })}</div>
              </div>
            ) : (
              <div className="d-flex flex-column gap-3">
                <div>
                  <h2 className="tnf-detail-title mb-2">{activeDetail.title}</h2>
                  <div className="d-flex align-items-center gap-2 flex-wrap">
                    {activeVisual && (
                      <span className={`tnf-pill ${activeVisual.pillTone}`}>{activeVisual.pillLabel}</span>
                    )}
                    <span className="small text-muted d-inline-flex align-items-center gap-1">
                      <Calendar size={14} />
                      <span>{formatDetailDate(activeDetail.created_at)}</span>
                    </span>
                  </div>
                </div>

                <div className="tnf-detail-body">
                  {activeDetail.body
                    ? <div style={{ whiteSpace: 'pre-line' }}>{activeDetail.body}</div>
                    : <div className="text-muted fst-italic">{t('notifications.noBody', { defaultValue: 'This message carries a subject only.' })}</div>}
                </div>

                <div>
                  <div className="d-flex align-items-center gap-2 fw-bold small mb-2 tnf-rel-heading">
                    <BookOpen size={15} className="text-brand" />
                    <span>{t('notifications.relatedInfo', { defaultValue: 'Related Information' })}</span>
                  </div>

                  <div className="tnf-rel-list">
                    {activeDetail.related?.class_name && (
                      <div className="tnf-rel-row">
                        <span className="tnf-rel-lbl"><Bell size={14} /> {t('notifications.targetClass', { defaultValue: 'Target Class:' })}</span>
                        <span className="tnf-rel-val">{activeDetail.related.class_name}</span>
                      </div>
                    )}
                    {activeDetail.related?.subject_name && (
                      <div className="tnf-rel-row">
                        <span className="tnf-rel-lbl"><GraduationCap size={14} /> {t('common.subject', { defaultValue: 'Subject:' })}</span>
                        <span className="tnf-rel-val">{activeDetail.related.subject_name}</span>
                      </div>
                    )}
                    {activeDetail.related?.deadline && (
                      <div className="tnf-rel-row">
                        <span className="tnf-rel-lbl"><Clock size={14} /> {t('notifications.deadline', { defaultValue: 'Deadline:' })}</span>
                        <span className="tnf-rel-val">{formatDetailDate(activeDetail.related.deadline)}</span>
                      </div>
                    )}
                    {activeDetail.related?.sender_name && (
                      <div className="tnf-rel-row">
                        <span className="tnf-rel-lbl"><User size={14} /> {t('notifications.sentBy', { defaultValue: 'Sent By:' })}</span>
                        <span className="tnf-rel-val">{activeDetail.related.sender_name}</span>
                      </div>
                    )}
                    <div className="tnf-rel-row">
                      <span className="tnf-rel-lbl"><Tag size={14} /> {t('sections.category', { defaultValue: 'Category:' })}</span>
                      <span className="tnf-rel-val">{t(`notifications.categories.${activeDetail.category}`, { defaultValue: humanize(activeDetail.category) })}</span>
                    </div>
                    {activeDetail.sent_at && (
                      <div className="tnf-rel-row">
                        <span className="tnf-rel-lbl"><Send size={14} /> {t('notifications.deliveredAt', { defaultValue: 'Pushed:' })}</span>
                        <span className="tnf-rel-val">{formatDetailDate(activeDetail.sent_at)}</span>
                      </div>
                    )}
                  </div>

                  {((activeDetail.link && activeDetail.link !== '/notifications') || (can('notifications.export') && activeDetail.batch_id)) && (
                    <div className="d-flex flex-wrap gap-3 mt-2 pt-2 border-top small">
                      {activeDetail.link && activeDetail.link !== '/notifications' && (
                        <Link to={activeDetail.link} className="text-decoration-none fw-semibold d-inline-flex align-items-center gap-1">
                          <span>{t('notifications.openRecord', { defaultValue: 'Open the record it refers to' })}</span>
                          <ExternalLink size={13} />
                        </Link>
                      )}
                      {can('notifications.export') && activeDetail.batch_id && (
                        <Link to={`/school/notification-report?batch=${activeDetail.batch_id}`} className="text-decoration-none fw-semibold d-inline-flex align-items-center gap-1">
                          <span>{t('notifications.whoElse', { defaultValue: 'See delivery report' })}</span>
                          <ExternalLink size={13} />
                        </Link>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {activeDetail && (
            activeDetail.ack_required && !activeDetail.acknowledged_at ? (
              <div className="tnf-ack-banner">
                <div>
                  <div className="fw-semibold small text-danger-emphasis">
                    {t('notifications.ackNeeded', { defaultValue: 'Confirmation required' })}
                  </div>
                  <div className="small text-muted">
                    {t('notifications.awaitingAck', { defaultValue: 'The sender is waiting for your acknowledgment.' })}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary flex-shrink-0"
                  disabled={ackBusy}
                  onClick={() => handleAcknowledge(activeDetail)}
                >
                  {ackBusy ? '…' : t('notifications.acknowledge', { defaultValue: 'I have read and understood' })}
                </button>
              </div>
            ) : activeDetail.is_read ? (
              <div className="tnf-read-banner">
                <span className="tnf-read-check">
                  <Check size={14} strokeWidth={2.8} />
                </span>
                <div>
                  <div className="fw-semibold tnf-read-title">
                    {activeDetail.acknowledged_at
                      ? t('notifications.readAndAcked', { defaultValue: 'This notification has been read & acknowledged' })
                      : t('notifications.hasBeenRead', { defaultValue: 'This notification has been read' })}
                  </div>
                  <div className="tnf-read-time">
                    {formatDetailDate(activeDetail.acknowledged_at || activeDetail.sent_at || activeDetail.created_at)}
                  </div>
                </div>
              </div>
            ) : (
              <div className="tnf-unread-banner">
                <span className="small text-muted">
                  {t('notifications.stillUnread', { defaultValue: 'This notification is currently unread.' })}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => markItemRead(activeDetail)}
                >
                  {t('notifications.markRead', { defaultValue: 'Mark as Read' })}
                </button>
              </div>
            )
          )}
        </section>
      </div>

      {/* ============ Preferences & Device Push Modal ============ */}
      <Modal
        open={prefsOpen}
        onClose={() => setPrefsOpen(false)}
        title={t('notifications.preferencesModalTitle', { defaultValue: 'Notification Channels & Device Push' })}
        subtitle={t('notifications.preferencesModalSub', { defaultValue: 'Test browser push delivery and choose which categories notify you.' })}
        icon={SlidersHorizontal}
        size="lg"
      >
        <div className="d-flex flex-column gap-3">
          <DeviceCard />
          {profile?.type === 'school' && <PreferencesCard />}
        </div>
      </Modal>
    </div>
  );
}

/** Preserved device push readiness & test sender panel. */
function DeviceCard() {
  const { t } = useTranslation();
  const { profile, can } = useAuth();
  const branding = useSchoolBranding();
  const maySendNotices = profile?.type === 'platform' || can('notifications.send');
  const [status, setStatus] = useState(null);
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [toggleBusy, setToggleBusy] = useState(false);
  const [clientPush, setClientPush] = useState({ supported: false, enabled: false, permission: 'default', provider: null });

  const refreshPushCard = useCallback(async () => {
    try {
      const service = await import('../services/push.js');
      const data = await service.getPushStatus();
      setStatus(data);
      setClientPush({
        supported: service.isPushSupported(),
        enabled: Boolean(service.pushProvider()),
        permission: service.notificationPermission(),
        provider: service.pushProvider(),
      });
    } catch (error) {
      setFailure(error.message);
    }
  }, []);

  useEffect(() => {
    refreshPushCard();
    window.addEventListener('emadaaris:push-status-changed', refreshPushCard);
    return () => window.removeEventListener('emadaaris:push-status-changed', refreshPushCard);
  }, [refreshPushCard]);

  const toggleDevicePush = async () => {
    setToggleBusy(true);
    setFailure('');
    try {
      const service = await import('../services/push.js');
      if (clientPush.enabled) {
        await service.disablePush();
        toast.success(t('account.pushDisabled', { defaultValue: 'Push notifications turned off on this device' }));
      } else {
        await service.enablePush();
        toast.success(t('account.pushEnabled', { defaultValue: 'Push notifications enabled on this device' }));
      }
      await refreshPushCard();
    } catch (error) {
      setFailure(error.message);
    } finally {
      setToggleBusy(false);
    }
  };

  const sendTest = async () => {
    setBusy(true);
    setFailure('');
    try {
      const service = await import('../services/push.js');
      const outcome = await service.sendTestPush();
      if (outcome.sent) {
        toast.success(t('notifications.testSent', { defaultValue: 'A test notification was pushed to {{count}} device(s)', count: outcome.sent }));
      } else if (outcome.skipped === 'no_registered_devices') {
        setFailure(t('notifications.noDevices', { defaultValue: 'No browser is registered on this account yet. Turn push on below and try again.' }));
      } else {
        setFailure(outcome.error || t('notifications.testFailed', { defaultValue: 'The server could not deliver the test notification.' }));
      }
    } catch (error) {
      setFailure(error.message);
    } finally {
      setBusy(false);
    }
  };

  const summary = () => {
    if (failure) return failure;
    if (!status) return t('common.loading');
    if (!status.ready) {
      return maySendNotices
        ? status.reason
        : t('notifications.senderPendingPortal', { defaultValue: 'Background push delivery is being activated by your school administrator. In-app alerts still update live here.' });
    }
    if (!status.devices) return t('notifications.senderReady', { defaultValue: 'The server can send pushes. This account has no browser registered yet.' });
    const by = status.by_provider || {};
    const transports = [
      by.fcm ? t('notifications.viaFcm', { defaultValue: '{{count}} on Firebase', count: by.fcm }) : null,
      by.webpush ? t('notifications.viaWebPush', { defaultValue: '{{count}} on Web Push', count: by.webpush }) : null,
    ].filter(Boolean).join(' · ');
    return t('notifications.liveOnDevices', {
      defaultValue: 'Push is live: the server is configured and this account has {{count}} browser(s) registered.{{transports}}',
      count: status.devices,
      transports: transports ? ` ${transports}.` : '',
    });
  };

  return (
    <div className="border rounded-3 p-3">
      <div className="d-flex align-items-center justify-content-between gap-2 mb-2">
        <div className="d-flex align-items-center gap-2">
          {branding.isSchool && branding.logoUrl
            ? <BrandLogo school={branding.school} logoUrl={branding.logoUrl} tile style={{ width: 22, height: 22, borderRadius: 6 }} />
            : <Smartphone size={16} className="text-muted" />}
          <strong className="small">{t('notifications.deviceTitle', { defaultValue: 'This device and the sender' })}</strong>
        </div>
        {clientPush.supported && (
          <button
            type="button"
            className={`btn btn-sm ${clientPush.enabled ? 'btn-outline-secondary' : 'btn-primary'} fw-semibold`}
            disabled={toggleBusy || clientPush.permission === 'denied'}
            onClick={toggleDevicePush}
          >
            {toggleBusy ? '…' : clientPush.enabled ? 'Turn Off This Device' : 'Enable on This Device'}
          </button>
        )}
      </div>
      <div className="small text-muted mb-3">{summary()}</div>
      {clientPush.permission === 'denied' && (
        <div className="small text-danger mb-2">
          {t('account.pushBlocked', { defaultValue: 'Notifications are blocked for this site. Allow them in browser settings, then try again.' })}
        </div>
      )}
      <div className="d-flex align-items-center gap-2 flex-wrap">
        {maySendNotices && (
          <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1"
            onClick={sendTest} disabled={busy || !status?.ready}>
            <Send size={14} /> {busy ? t('common.saving') : t('notifications.sendTest', { defaultValue: 'Send a test notification' })}
          </button>
        )}
        <Link to="/account" className="btn btn-sm btn-link text-decoration-none">
          {t('notifications.deviceSettings', { defaultValue: 'Manage device push on Account & Security' })}
        </Link>
      </div>
      {!maySendNotices && (
        <div className="small text-muted mt-2">
          {t('notifications.sendingIsStaff', { defaultValue: 'Only school staff can send messages. This device still receives whatever the school sends you.' })}
        </div>
      )}
    </div>
  );
}

/** Preserved category channel switches (`in_app`, `push`, `email`). */
function PreferencesCard() {
  const { t } = useTranslation();
  const { data, loading, error, reload } = useApi('/school/notifications/preferences');
  const [busyKey, setBusyKey] = useState('');
  const rows = Array.isArray(data) ? data : [];

  const switchKeys = rows.length && rows[0].push !== undefined
    ? ['in_app', 'push', 'email']
    : ['in_app', 'email'];

  const save = async (row, key, value) => {
    const next = { ...row, [key]: value };
    if (!next.in_app) { next.email = false; if (next.push !== undefined) next.push = false; }
    setBusyKey(`${row.category}:${key}`);
    try {
      await apiPut('/school/notifications/preferences', {
        category: row.category, in_app: next.in_app, email: next.email,
        ...(row.push === undefined ? {} : { push: next.push }),
      });
      reload();
    } catch (e) {
      toast.error(e.message);
    } finally {
      setBusyKey('');
    }
  };

  return (
    <div className="border rounded-3 p-3">
      <div className="d-flex align-items-center gap-2 mb-1">
        <SlidersHorizontal size={16} className="text-muted" />
        <strong className="small">{t('notifications.preferencesTitle', { defaultValue: 'What reaches you' })}</strong>
      </div>
      <div className="small text-muted mb-3">
        {t('notifications.preferencesHint', { defaultValue: 'In-app decides whether a message appears in this list at all. Push and email send a copy as well.' })}
      </div>
      {loading && <Spinner />}
      {error && <ErrorState error={error} onRetry={reload} />}
      {!loading && !error && (
        <div className="table-responsive">
          <table className="table table-sm align-middle mb-0">
            <thead>
              <tr>
                <th className="small fw-semibold border-0">{t('common.type', { defaultValue: 'Type' })}</th>
                {switchKeys.map((key) => (
                  <th key={key} className="small fw-semibold border-0 text-center" style={{ width: 90 }}>
                    {key === 'in_app'
                      ? t('notifications.inApp', { defaultValue: 'In-app' })
                      : key === 'push'
                        ? t('notifications.pushShort', { defaultValue: 'Push' })
                        : t('common.email', { defaultValue: 'Email' })}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.category}>
                  <td className="small">{t(`notifications.categories.${row.category}`, { defaultValue: humanize(row.category) })}</td>
                  {switchKeys.map((key) => (
                    <td key={key} className="text-center">
                      <span className="form-check form-switch d-inline-block m-0 ps-0">
                        <input
                          className="form-check-input float-none m-0"
                          type="checkbox"
                          role="switch"
                          checked={Boolean(row[key])}
                          disabled={busyKey === `${row.category}:${key}` || (key !== 'in_app' && !row.in_app)}
                          onChange={(e) => save(row, key, e.target.checked)}
                          aria-label={`${humanize(row.category)} ${key}`}
                        />
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
