import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell, ChevronDown, Download, Languages, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Search, User, WifiOff, X,
} from 'lucide-react';
import clsx from 'clsx';
import { toast } from 'react-toastify';
import { useAuth } from '../../context/AuthContext.jsx';
import { ICONS, navigationFor, roleConfig } from '../../config/roles.jsx';
import { apiPost } from '../../api/client.js';
import { useApi } from '../../hooks/useApi.js';
import { useNotificationStream } from '../../hooks/useNotificationStream.js';
import { humanize } from '../../config/resources.jsx';
import BrandLogo from '../brand/BrandLogo.jsx';
import { useSchoolBranding } from '../../utils/schoolBranding.js';
import { isRunningStandalone, promptInstall, watchInstallable, watchOnline } from '../../services/pwa.js';
import AcknowledgmentGate from '../notifications/AcknowledgmentGate.jsx';

const POPUP_DURATION_MS = 6200;

function emitLivePopup(detail) {
  if (!detail?.title) return;
  window.dispatchEvent(new CustomEvent('emadaaris:popup-alert', { detail }));
}

function LivePushPopup({ branding, onNavigate }) {
  const { t } = useTranslation();
  const [alert, setAlert] = useState(null);
  const [closing, setClosing] = useState(false);
  const recentKeysRef = useRef(new Map());
  const hideTimerRef = useRef(null);
  const clearTimerRef = useRef(null);

  useEffect(() => {
    const clearTimers = () => {
      clearTimeout(hideTimerRef.current);
      clearTimeout(clearTimerRef.current);
    };

    const dismiss = () => {
      clearTimers();
      setClosing(true);
      clearTimerRef.current = setTimeout(() => {
        setAlert(null);
        setClosing(false);
      }, 240);
    };

    const onPopup = (event) => {
      const detail = event?.detail;
      if (!detail?.title) return;
      const dedupeKey = detail.id
        ? `id:${detail.id}`
        : `txt:${detail.title}|${detail.body || ''}`;
      const now = Date.now();
      const prevTime = recentKeysRef.current.get(dedupeKey);
      if (prevTime && now - prevTime < 8000) return;
      recentKeysRef.current.set(dedupeKey, now);
      if (recentKeysRef.current.size > 40) {
        const firstKey = recentKeysRef.current.keys().next().value;
        recentKeysRef.current.delete(firstKey);
      }

      clearTimers();
      setClosing(false);
      setAlert({
        key: `${now}-${Math.random().toString(36).slice(2, 6)}`,
        title: detail.title,
        body: detail.body || '',
        icon: detail.icon || branding?.logoUrl || '/icon-192.png',
        schoolName: detail.schoolName || branding?.shortName || branding?.name || 'E-MADAARIS',
        url: detail.url || '/notifications',
        priority: detail.priority || 'normal',
      });
      hideTimerRef.current = setTimeout(dismiss, POPUP_DURATION_MS);
    };

    window.addEventListener('emadaaris:popup-alert', onPopup);
    return () => {
      window.removeEventListener('emadaaris:popup-alert', onPopup);
      clearTimers();
    };
  }, [branding?.logoUrl, branding?.shortName, branding?.name]);

  if (!alert) return null;

  const closePopup = (e) => {
    e.stopPropagation();
    clearTimeout(hideTimerRef.current);
    clearTimeout(clearTimerRef.current);
    setClosing(true);
    clearTimerRef.current = setTimeout(() => {
      setAlert(null);
      setClosing(false);
    }, 240);
  };

  return (
    <div className="em-push-popup-wrap" role="status" aria-live="polite">
      <div
        key={alert.key}
        className={clsx('em-push-popup', closing && 'is-closing', alert.priority === 'urgent' && 'is-urgent')}
        onClick={() => {
          closePopup({ stopPropagation: () => {} });
          onNavigate(alert.url || '/notifications');
        }}
      >
        <div className="em-push-popup-avatar">
          {alert.icon ? (
            <img src={alert.icon} alt="" />
          ) : (
            <BrandLogo school={branding?.school} logoUrl={branding?.logoUrl} tile style={{ width: '100%', height: '100%' }} />
          )}
          <span className="em-push-popup-dot" aria-hidden="true" />
        </div>
        <div className="em-push-popup-body">
          <div className="em-push-popup-meta">
            <span className="em-push-popup-school text-truncate">{alert.schoolName}</span>
            <span className="em-push-popup-now">{t('common.now', { defaultValue: 'now' })}</span>
          </div>
          <div className="em-push-popup-title text-truncate">{alert.title}</div>
          {alert.body ? <div className="em-push-popup-text">{alert.body}</div> : null}
        </div>
        <button
          type="button"
          className="em-push-popup-close"
          onClick={closePopup}
          aria-label={t('common.close', { defaultValue: 'Close' })}
        >
          <X size={14} />
        </button>
        <span className="em-push-popup-progress" aria-hidden="true" />
      </div>
    </div>
  );
}

function PushOptInBanner({ profile, branding }) {
  const { t } = useTranslation();
  const [visible, setVisible] = useState(false);
  const [iosHint, setIosHint] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    async function evaluate() {
      if (!profile?.userId) { setVisible(false); return; }
      try {
        const service = await import('../../services/push.js');
        if (!alive) return;
        if (!service.isPushSupported()) {
          if (service.devicePlatform() === 'ios' && !isRunningStandalone() && !service.isPushPromptSnoozed(profile.userId)) {
            setIosHint(true);
            setVisible(true);
          } else {
            setVisible(false);
          }
          return;
        }
        setIosHint(false);
        const perm = service.notificationPermission();
        if (perm !== 'default' || service.isPushOptedOut() || service.isPushPromptSnoozed(profile.userId)) {
          setVisible(false);
          return;
        }
        const keyInfo = await service.getPushPublicKey().catch(() => null);
        if (!alive) return;
        const ready = Boolean(keyInfo?.webpushReady || keyInfo?.fcmReady || keyInfo?.ready || service.isPushConfigured);
        setVisible(ready);
      } catch {
        if (alive) setVisible(false);
      }
    }
    evaluate();
    window.addEventListener('emadaaris:push-status-changed', evaluate);
    return () => {
      alive = false;
      window.removeEventListener('emadaaris:push-status-changed', evaluate);
    };
  }, [profile?.userId]);

  if (!visible) return null;

  const enableNow = async () => {
    setBusy(true);
    try {
      const service = await import('../../services/push.js');
      await service.enablePush();
      setVisible(false);
      toast.success(t('account.pushEnabled', {
        defaultValue: `${branding.shortName} notifications are now active on this device.`,
      }));
    } catch (err) {
      toast.error(err.message || 'Could not enable push notifications.');
      try {
        const service = await import('../../services/push.js');
        if (service.notificationPermission() !== 'default') setVisible(false);
      } catch { /* noop */ }
    } finally {
      setBusy(false);
    }
  };

  const dismissNow = async () => {
    setVisible(false);
    try {
      const service = await import('../../services/push.js');
      service.snoozePushPrompt(profile?.userId || '');
    } catch { /* noop */ }
  };

  return (
    <div className="push-optin-banner no-print mb-3" role="region" aria-label="Push notifications setup">
      <div className="d-flex align-items-center gap-2 gap-md-3 min-width-0">
        <span className="push-optin-logo flex-shrink-0">
          {branding.isSchool
            ? <BrandLogo school={branding.school} logoUrl={branding.logoUrl} tile style={{ width: 34, height: 34, borderRadius: 9 }} />
            : <Bell size={18} />}
        </span>
        <div className="min-width-0">
          <div className="fw-bold small text-truncate">
            {iosHint
              ? `Add ${branding.shortName} to your Home Screen for lock-screen notifications`
              : `Get instant alerts from ${branding.shortName}`}
          </div>
          <div className="small push-optin-sub text-truncate">
            {iosHint
              ? 'On iPhone/iPad Safari, tap Share -> Add to Home Screen, then open the app and turn on notifications.'
              : 'Receive announcements, attendance, exam results, fees, and messages before opening the app.'}
          </div>
        </div>
      </div>
      <div className="d-flex align-items-center gap-2 flex-shrink-0">
        {!iosHint && (
          <button type="button" className="btn btn-sm btn-primary fw-semibold d-inline-flex align-items-center gap-1" disabled={busy} onClick={enableNow}>
            <Bell size={13} />
            <span>{busy ? 'Enabling…' : 'Enable Notifications'}</span>
          </button>
        )}
        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={dismissNow} aria-label="Dismiss notification prompt">
          {iosHint ? 'Got it' : 'Later'}
        </button>
      </div>
    </div>
  );
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'U';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

const COLLAPSE_KEY = 'emadaaris.sidebarCollapsed';

/** Desktop rail preference; stored as a plain string so an unparseable value is simply "expanded". */
function readCollapsed() {
  try { return localStorage.getItem(COLLAPSE_KEY) === '1'; } catch { return false; }
}

function Dropdown({ trigger, children, buttonClassName = 'user-chip' }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const onClick = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);
  return (
    <div className="position-relative" ref={ref}>
      <button type="button" className={buttonClassName} onClick={() => setOpen((o) => !o)}>
        {trigger}
      </button>
      {open && (
        <div className="dropdown-panel position-absolute end-0 mt-2" style={{ zIndex: 1090 }} onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

function NotificationBell() {
  const { t } = useTranslation();
  const branding = useSchoolBranding();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();
  const { data, loading, refetch, unread: unreadTotal } = useApi('/school/notifications', { limit: 8 }, true);
  const refreshTimer = useRef(null);
  const knownTopIdRef = useRef(null);
  const primedRef = useRef(false);
  const items = Array.isArray(data) ? data : [];

  useEffect(() => {
    const onClick = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  useEffect(() => {
    if (!items.length) {
      if (!loading) primedRef.current = true;
      return;
    }
    const newest = items[0];
    if (!primedRef.current) {
      knownTopIdRef.current = newest.id;
      primedRef.current = true;
      return;
    }
    if (newest.id && newest.id !== knownTopIdRef.current) {
      knownTopIdRef.current = newest.id;
      if (!newest.is_read) {
        emitLivePopup({
          id: newest.id,
          title: newest.title,
          body: newest.body || '',
          icon: branding.logoUrl || '/icon-192.png',
          schoolName: branding.shortName || branding.name || 'E-MADAARIS',
          url: newest.link || `/notifications?open=${newest.id}`,
          priority: newest.priority || 'normal',
        });
      }
    }
  }, [items, loading, branding.logoUrl, branding.shortName, branding.name]);
  // A push that lands while the tab is open has already been written to the inbox, so the badge can
  // catch up instead of waiting for the next page load.
  useEffect(() => {
    const onRefresh = () => refetch();
    window.addEventListener('emadaaris:push', onRefresh);
    window.addEventListener('emadaaris:notifications-changed', onRefresh);
    return () => {
      window.removeEventListener('emadaaris:push', onRefresh);
      window.removeEventListener('emadaaris:notifications-changed', onRefresh);
    };
  }, [refetch]);
  // The live feed says the same thing sooner and on any browser, including one where push was declined.
  // A broadcast writes hundreds of rows at once, so a burst of events is coalesced into one refresh.
  const { live } = useNotificationStream(() => {
    clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(refetch, 350);
  });
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  // The dropdown shows eight, the badge counts everything waiting.
  const unread = unreadTotal ?? items.filter((i) => !i.is_read).length;

  const openItem = (event, n) => {
    event.preventDefault();
    if (!n.is_read) apiPost(`/school/notifications/${n.id}/read`, {}).then(refetch).catch(() => {});
    setOpen(false);
    navigate(n.link || '/notifications');
  };

  return (
    <div className="position-relative" ref={ref}>
      <button type="button" className="btn-icon position-relative" onClick={() => setOpen((o) => !o)} aria-label={t('common.notifications')}>
        <Bell size={17} />
        {live && (
          <span className="bell-live" title={t('notifications.liveFeed', { defaultValue: 'Updates itself — no refresh needed' })} aria-hidden="true" />
        )}
        {unread > 0 && (
          <span className="position-absolute top-0 start-100 translate-middle badge rounded-pill bg-danger"
            style={{ fontSize: '.6rem', padding: '.25em .45em' }}>
            {unread}
          </span>
        )}
      </button>
      {open && (
        <div className="dropdown-panel position-absolute end-0 mt-2" style={{ width: 'min(340px, calc(100vw - 1.5rem))', zIndex: 1090 }}>
          <div className="d-flex justify-content-between align-items-center px-2 pt-1 pb-2 gap-2">
            <span className="d-inline-flex align-items-center gap-2 min-width-0">
              {branding.isSchool && (
                <BrandLogo school={branding.school} logoUrl={branding.logoUrl} tile style={{ width: 20, height: 20, borderRadius: 5, flexShrink: 0 }} />
              )}
              <strong className="small text-truncate">{t('common.notifications')}</strong>
            </span>
            <button type="button" className="btn btn-sm btn-link p-0 text-decoration-none small flex-shrink-0"
              onClick={() => {
                apiPost('/school/notifications/read-all', {}).then(() => {
                  refetch();
                  window.dispatchEvent(new Event('emadaaris:notifications-changed'));
                }).catch(() => {});
                setOpen(false);
              }}>
              {t('notifications.markAllRead', { defaultValue: 'Mark all as read' })}
            </button>
          </div>
          {loading && <div className="small text-muted px-2 pb-2">{t('common.loading')}</div>}
          {!loading && !items.length && <div className="small text-muted px-2 pb-2">{t('common.none')}</div>}
          <div style={{ maxHeight: 320, overflowY: 'auto' }}>
            {items.slice(0, 8).map((n) => (
              <button type="button" key={n.id} onClick={(e) => openItem(e, n)}
                className={clsx('notification-row w-100 text-start border-0 p-2 rounded-3 mb-1', !n.is_read && 'is-unread')}>
                <div className="small fw-semibold">{n.title}</div>
                {n.body && <div className="small text-muted">{String(n.body).slice(0, 120)}</div>}
              </button>
            ))}
          </div>
          <Link to="/notifications" className="d-block text-center small mt-1 pb-1">{t('common.viewAll')}</Link>
        </div>
      )}
    </div>
  );
}

function Sidebar({ groups, config, open, collapsed, onToggleCollapse, onNavigate }) {
  const { t } = useTranslation();
  const { profile } = useAuth();
  const branding = useSchoolBranding();
  const label = (item) => t(`modules.${item.key}`, { defaultValue: humanize(item.key) });
  return (
    <aside className={clsx('app-sidebar', open && 'show', collapsed && 'collapsed')}>
      <div className="brand">
        <BrandLogo school={branding.school} logoUrl={branding.logoUrl} tile />
        <div className="min-width-0">
          <strong className="text-truncate d-block">{branding.name}</strong>
          <div className="role-label">{config.label}</div>
        </div>
        <button type="button" className="sidebar-toggle d-none d-lg-grid" onClick={onToggleCollapse}
          aria-label={collapsed ? t('common.expandMenu', { defaultValue: 'Expand menu' }) : t('common.collapseMenu', { defaultValue: 'Collapse menu' })}
          title={collapsed ? t('common.expandMenu', { defaultValue: 'Expand menu' }) : t('common.collapseMenu', { defaultValue: 'Collapse menu' })}>
          {collapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
      </div>
      {branding.isSchool && (
        <div className="sidebar-tenant">
          <div className="tenant-name text-truncate">{branding.name}</div>
          {branding.slogan && (
            <div className="small text-truncate" style={{ color: 'rgba(255,255,255,.74)', fontSize: '.72rem' }}>
              {branding.slogan}
            </div>
          )}
          {profile?.subscription?.plan && (
            <span className="plan-pill">{profile.subscription.plan.name} · {humanize(profile.subscription.status)}</span>
          )}
        </div>
      )}
      <nav>
        {groups.map((group) => (
          <div className="app-nav-group" key={group.title}>
            <span>{t(group.title, { defaultValue: group.title })}</span>
            {group.items.map((item) => {
              const Icon = ICONS[item.icon] || ICONS.dashboard;
              const name = label(item);
              return (
                <NavLink key={item.to} to={item.to} end={item.to === config.home} title={name}
                  className={({ isActive }) => clsx('app-nav-link', isActive && 'active')}
                  onClick={onNavigate}>
                  <Icon size={16} />
                  <span className="text-truncate">{name}</span>
                </NavLink>
              );
            })}
          </div>
        ))}
        <div className="app-nav-group" style={{ marginBottom: 0 }}>
          <span>{t('nav.account', { defaultValue: 'Account' })}</span>
          <NavLink to="/account" className="app-nav-link" title={t('common.account')} onClick={onNavigate}><User size={16} /> <span>{t('common.account')}</span></NavLink>
          <NavLink to="/notifications" className="app-nav-link" title={t('common.notifications')} onClick={onNavigate}><Bell size={16} /> <span>{t('common.notifications')}</span></NavLink>
        </div>
      </nav>
      <div className="sidebar-footer">
        <Link to="/account" className="sidebar-user" title={profile?.fullName} onClick={onNavigate}>
          <span className="avatar">
            {profile?.avatarUrl
              ? <img src={profile.avatarUrl} alt={profile?.fullName || 'Avatar'} style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 'inherit' }} />
              : initials(profile?.fullName)}
          </span>
          <span className="min-width-0 flex-grow-1">
            <span className="d-block text-truncate" style={{ fontSize: '.8rem', fontWeight: 600 }}>{profile?.fullName}</span>
            <span className="d-block small text-truncate">{profile?.email}</span>
          </span>
        </Link>
      </div>
    </aside>
  );
}

export default function RoleLayout() {
  const { t, i18n } = useTranslation();
  const { profile, logout } = useAuth();
  const branding = useSchoolBranding();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [query, setQuery] = useState('');
  const [installable, setInstallable] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));

  useEffect(() => {
    if (isRunningStandalone()) return undefined;
    return watchInstallable(setInstallable);
  }, []);

  useEffect(() => watchOnline(setOnline), []);

  const install = async () => {
    const outcome = await promptInstall();
    if (outcome === 'accepted') {
      toast.success(t('pwa.installing', { school: branding.shortName, defaultValue: `${branding.shortName} is being added to this device` }));
    }
  };

  const toggleCollapsed = () => setCollapsed((prev) => {
    const next = !prev;
    try { localStorage.setItem(COLLAPSE_KEY, next ? '1' : '0'); } catch { /* private browsing: the rail just resets */ }
    return next;
  });

  const config = roleConfig(profile?.primaryRole);
  const { groups } = navigationFor(profile);

  useEffect(() => { setMobileOpen(false); }, [location.pathname]);

  useEffect(() => {
    document.body.classList.toggle('em-nav-open', mobileOpen);
    return () => document.body.classList.remove('em-nav-open');
  }, [mobileOpen]);

  // Background pushes are shown by the service worker; while the tab is focused
  // FCM delivers to the page instead, so surface an animated WhatsApp-style heads-up banner.
  useEffect(() => {
    let unlisten;
    let alive = true;
    import('../../services/push.js')
      .then(async (service) => {
        if (!alive || !service.isPushConfigured) return;
        unlisten = await service.listenForForegroundMessages((payload) => {
          const notification = payload?.notification || {};
          const data = payload?.data || {};
          const title = notification.title || data.title;
          if (!title) return;
          const body = notification.body || data.body || '';
          const toastIcon = notification.icon || data.icon || branding.logoUrl || '/icon-192.png';
          window.dispatchEvent(new Event('emadaaris:push'));
          emitLivePopup({
            title,
            body,
            icon: toastIcon,
            schoolName: data.school_name || branding.shortName || branding.name || 'E-MADAARIS',
            url: data.url || data.link || '/notifications',
            priority: data.priority || 'normal',
          });
        });
      })
      .catch(() => {});
    return () => { alive = false; if (typeof unlisten === 'function') unlisten(); };
  }, [branding.logoUrl, branding.shortName, branding.name]);

  // The worker cannot mint a replacement subscription or refresh the page's own state on its own, so it
  // talks through postMessage. Web Push has no foreground delivery path of its own — this is it.
  useEffect(() => {
    const onWorkerMessage = (event) => {
      const type = event.data?.type;
      if (type === 'emadaaris:push-received') {
        window.dispatchEvent(new Event('emadaaris:push'));
        if (event.data?.payload?.title && document.visibilityState === 'visible') {
          emitLivePopup(event.data.payload);
        }
        return;
      }
      if (type === 'emadaaris:push-subscription-changed') {
        import('../../services/push.js').then((service) => service.renewPushSubscription()).catch(() => {});
      }
    };
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage);
    return () => navigator.serviceWorker?.removeEventListener('message', onWorkerMessage);
  }, []);

  const signOut = async () => { await logout(); navigate('/login'); };
  const toggleLang = () => i18n.changeLanguage(i18n.language === 'so' ? 'en' : 'so');

  const homeItem = groups.flatMap((g) => g.items).find((i) => i.to === config.home);
  const current = groups.flatMap((g) => g.items)
    .find((i) => location.pathname.startsWith(i.to));
  const pageKey = (current || homeItem || {}).key || 'dashboard';
  const topTitle = location.pathname === '/account'
    ? t('common.account')
    : location.pathname === '/notifications'
      ? t('common.notifications')
      : t(`modules.${pageKey}`, { defaultValue: humanize(pageKey) });

  const shellStyle = branding.isSchool ? {
    '--school-primary': branding.primaryColor,
    '--school-secondary': branding.secondaryColor,
    '--school-accent': branding.accentColor,
    '--school-primary-ink': branding.primaryInk,
    '--school-accent-ink': branding.accentInk,
  } : undefined;

  return (
    <div className={clsx('app-shell', branding.isSchool && 'school-branded')} style={shellStyle}>
      <LivePushPopup branding={branding} onNavigate={(url) => navigate(url)} />
      <Sidebar groups={groups} config={config} open={mobileOpen} collapsed={collapsed}
        onToggleCollapse={toggleCollapsed} onNavigate={() => setMobileOpen(false)} />
      {mobileOpen && (
        <div className="d-lg-none position-fixed top-0 start-0 w-100 h-100" style={{ background: 'rgba(19,12,45,.45)', zIndex: 1040 }}
          onClick={() => setMobileOpen(false)} />
      )}

      <div className="app-main">
        <header className="app-topbar">
          <button type="button" className="btn-icon d-lg-none" onClick={() => setMobileOpen((o) => !o)} aria-label="Menu">
            {mobileOpen ? <X size={17} /> : <Menu size={17} />}
          </button>
          <BrandLogo school={branding.school} logoUrl={branding.logoUrl} tile className="d-lg-none" />
          <div className="flex-grow-1 min-width-0">
            <div className="topbar-title text-truncate">{topTitle}</div>
            <div className="topbar-sub text-truncate">
              {branding.isSchool ? `${branding.name}${branding.slogan ? ` · ${branding.slogan}` : ''}` : (profile?.email || branding.name)}
            </div>
          </div>
          <form className="topbar-search d-none d-md-block"
            onSubmit={(e) => {
              e.preventDefault();
              if (!query.trim()) return;
              const target = profile?.primaryRole === 'student' ? '/m/learning-materials' : '/m/students';
              navigate(`${target}?q=${encodeURIComponent(query.trim())}`);
            }}>
            <div className="input-group input-group-sm">
              <span className="input-group-text" style={{ background: 'var(--surface-2)', borderColor: 'var(--line)', color: 'var(--muted)' }}><Search size={14} /></span>
              <input className="form-control" placeholder={t('common.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
            </div>
          </form>
          {!online && (
            <span className="badge text-bg-warning align-self-center d-inline-flex align-items-center gap-1"
              title={t('pwa.offlineHint', { defaultValue: 'No connection. The pages you opened are still available; saved data needs the network.' })}>
              <WifiOff size={12} /> <span className="d-none d-md-inline">{t('pwa.offline', { defaultValue: 'Offline' })}</span>
            </span>
          )}
          {installable && (
            <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1" onClick={install}
              title={t('pwa.installHint', { school: branding.shortName, defaultValue: `Put ${branding.shortName} on this device and open it in its own window` })}>
              <Download size={14} /> <span className="d-none d-lg-inline">{t('pwa.install', { defaultValue: 'Install app' })}</span>
            </button>
          )}
          <NotificationBell />
          <button type="button" className="lang-btn" onClick={toggleLang} title={t('common.language')}>
            <Languages size={15} />{i18n.language.toUpperCase()}
          </button>
          <Dropdown trigger={(
            <>
              <span className="avatar" style={{ width: 30, height: 30, flexBasis: 30, fontSize: '.7rem', overflow: 'hidden' }}>
                {profile?.avatarUrl
                  ? <img src={profile.avatarUrl} alt={profile?.fullName || 'Avatar'} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  : initials(profile?.fullName)}
              </span>
              <span className="user-name d-none d-md-inline text-truncate">{profile?.fullName}</span>
              <ChevronDown size={14} className="text-muted" />
            </>
          )}>
            <div className="dropdown-header-block">
              <div className="fw-semibold text-truncate" style={{ fontSize: '.85rem' }}>{profile?.fullName}</div>
              <div className="small text-muted text-truncate">{profile?.email}</div>
            </div>
            <Link className="dropdown-item" to="/account"><User size={15} /> {t('common.account')}</Link>
            <Link className="dropdown-item" to="/notifications"><Bell size={15} /> {t('common.notifications')}</Link>
            <button type="button" className="dropdown-item text-danger border-0 bg-transparent w-100 text-start" onClick={signOut}>
              <LogOut size={15} /> {t('common.logout')}
            </button>
          </Dropdown>
        </header>
        <main className="app-content">
          <PushOptInBanner profile={profile} branding={branding} />
          <Outlet />
          <AcknowledgmentGate />
        </main>
      </div>
    </div>
  );
}
