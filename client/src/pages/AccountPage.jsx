import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Ban,
  Bell,
  BellOff,
  Building2,
  Camera,
  Check,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe,
  GraduationCap,
  Home,
  Laptop,
  Lock,
  Mail,
  MonitorSmartphone,
  Moon,
  Phone,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  ShieldPlus,
  Smartphone,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { apiGet, apiPatch, apiPost, apiPut, apiUpload, tokens } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { ErrorState, Spinner } from '../components/ui/Basics.jsx';
import { Modal } from '../components/ui/Modal.jsx';
import { humanize } from '../config/resources.jsx';
import { applyTheme, getStoredTheme } from '../services/preferences.js';
import { hexToRgba, useStudentBrand } from '../components/student/StudentPortalPrimitives.jsx';

const TIMEZONE_OPTIONS = [
  'Africa/Mogadishu',
  'Africa/Nairobi',
  'Africa/Addis_Ababa',
  'Africa/Djibouti',
  'Africa/Cairo',
  'Asia/Riyadh',
  'Asia/Dubai',
  'Europe/London',
  'UTC',
  'America/New_York',
];

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return 'U';
  return parts.slice(0, 2).map((p) => p[0].toUpperCase()).join('');
}

function formatActivityDate(iso, timeZone) {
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
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).formatToParts(d);
    const get = (t) => parts.find((p) => p.type === t)?.value || '';
    const dateStr = `${get('month')} ${get('day')}, ${get('year')}`;
    const timeStr = `${get('hour')}:${get('minute')}`;
    return `${dateStr} • ${timeStr}`;
  } catch {
    return d.toLocaleString();
  }
}

function activityDotTone(row) {
  const action = String(row?.action || '').toLowerCase();
  const status = String(row?.status || '').toLowerCase();
  if (status === 'failure' || action === 'deactivated' || action === 'mfa_disabled') return 'is-red';
  if (action === 'login') return 'is-green';
  if (action.includes('view') || action.includes('export') || action === 'listed') return 'is-blue';
  return 'is-purple';
}

function slotIcon(label) {
  const k = String(label || '').toLowerCase();
  if (k.includes('school')) return Building2;
  if (k.includes('class')) return Users;
  if (k.includes('status') || k.includes('work')) return ShieldCheck;
  return GraduationCap;
}

export default function AccountPage() {
  const { t, i18n } = useTranslation();
  const { profile, refresh, logout } = useAuth();
  const navigate = useNavigate();

  const isPlatform = profile?.type === 'platform';
  const isStudentLogin = /@students\.e-madaaris\.local$/i.test(profile?.email || '');
  const isStudentOnly = !isPlatform && (profile?.roles || []).includes('student') && (profile?.roles || []).length === 1;
  const isStudentView = !isPlatform && (profile?.primaryRole === 'student' || isStudentOnly);
  const canDeactivateAccount = !isStudentView && !isStudentOnly && !isStudentLogin;
  const { brandColor } = useStudentBrand();

  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  // Avatar upload
  const fileInputRef = useRef(null);
  const [avatarBusy, setAvatarBusy] = useState(false);

  // Edit profile modal
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState({ full_name: '', phone: '' });
  const [editBusy, setEditBusy] = useState(false);

  // Change password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPwd, setShowPwd] = useState({ current: false, next: false, confirm: false });
  const [pwdBusy, setPwdBusy] = useState(false);

  // Platform operator recoverable credential reveal
  const [own, setOwn] = useState({ state: 'idle', password: '', error: '' });

  // Preferences state
  const [themePref, setThemePref] = useState(() => getStoredTheme());
  const [timezonePref, setTimezonePref] = useState('Africa/Mogadishu');
  const [prefBusy, setPrefBusy] = useState(false);

  // Notification toggles (email + device Web Push / FCM)
  const [emailBusy, setEmailBusy] = useState(false);
  const [pushModalOpen, setPushModalOpen] = useState(false);
  const [push, setPush] = useState({
    busy: false,
    configured: null,
    missing: [],
    enabled: false,
    provider: null,
    permission: typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  });

  // 2FA modals (enroll + verify, disable)
  const [enrollModal, setEnrollModal] = useState({ open: false, loading: false, factorId: '', qrCode: '', secret: '', code: '', busy: false });
  const [disableModal, setDisableModal] = useState({ open: false, password: '', busy: false });

  // Sessions modal
  const [sessionsModal, setSessionsModal] = useState({ open: false, loading: false, devices: [], recentLogins: [], busy: false, removingId: '' });

  // Activity modal (paginated)
  const [activityModal, setActivityModal] = useState({ open: false, loading: false, items: [], total: 0, offset: 0 });

  // Download & Deactivate modals
  const [exportBusy, setExportBusy] = useState(false);
  const [deactivateModal, setDeactivateModal] = useState({ open: false, password: '', confirm: '', busy: false });

  const loadOverview = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    setLoadError(null);
    try {
      const { data } = await apiGet('/account/overview');
      setOverview(data);
      const serverPrefs = data?.preferences || {};
      if (serverPrefs.timezone) setTimezonePref(serverPrefs.timezone);
      if (serverPrefs.theme) {
        let localTheme = null;
        try { localTheme = localStorage.getItem('emadaaris.theme'); } catch { /* ignore */ }
        const effective = localTheme || serverPrefs.theme;
        setThemePref(effective);
        applyTheme(effective, { persist: !localTheme });
      }
    } catch (err) {
      setLoadError(err);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    let alive = true;
    const syncPush = () => {
      import('../services/push.js')
        .then(async (service) => {
          const keyInfo = await service.getPushPublicKey().catch(() => null);
          const webpushReady = Boolean(keyInfo?.ready || keyInfo?.webpushReady || keyInfo?.fcmReady);
          if (!alive) return;
          setPush((state) => ({
            ...state,
            configured: service.isPushConfigured || webpushReady,
            missing: service.isPushConfigured ? [] : service.missingPushConfig(),
            enabled: Boolean(service.pushProvider()),
            provider: service.pushProvider(),
            permission: service.notificationPermission(),
          }));
        })
        .catch(() => { if (alive) setPush((state) => ({ ...state, configured: false })); });
    };
    syncPush();
    window.addEventListener('emadaaris:push-status-changed', syncPush);
    return () => {
      alive = false;
      window.removeEventListener('emadaaris:push-status-changed', syncPush);
    };
  }, []);

  const ovProfile = overview?.profile || {};
  const displayName = ovProfile.fullName || profile?.fullName || '';
  const displayEmail = isStudentLogin
    ? t('account.studentLogin', { defaultValue: 'Student ID sign-in' })
    : (ovProfile.email || profile?.email || '');
  const displayPhone = ovProfile.phone ?? profile?.phone ?? null;
  const displayAvatar = ovProfile.avatarUrl ?? profile?.avatarUrl ?? null;
  const displayRoles = ((ovProfile.roles?.length ? ovProfile.roles : profile?.roles) || []).map(humanize).join(', ');
  const twoFactorEnabled = Boolean(overview?.security?.twoFactorEnabled);
  const emailNotificationsEnabled = Boolean(overview?.security?.emailNotificationsEnabled);

  const timezoneChoices = useMemo(() => {
    const list = new Set(TIMEZONE_OPTIONS);
    if (timezonePref) list.add(timezonePref);
    return [...list];
  }, [timezonePref]);

  const roleContextSlots = useMemo(() => {
    if (overview?.context?.slots?.length) return overview.context.slots;
    return [
      { label: 'Role', value: displayRoles || 'User' },
      { label: 'Status', value: 'Active' },
      { label: 'School', value: profile?.school?.school_name || 'E-MADAARIS' },
    ];
  }, [overview?.context?.slots, displayRoles, profile?.school?.school_name]);

  const activityPreview = (overview?.activity || []).slice(0, 3);

  // ---- Handlers ----

  const onAvatarPicked = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error(t('account.avatarTooLarge', { defaultValue: 'Profile photo must be under 2 MB.' }));
      return;
    }
    setAvatarBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      await apiUpload('/account/avatar', fd);
      toast.success(t('account.avatarUpdated', { defaultValue: 'Profile photo updated.' }));
      await Promise.all([refresh(), loadOverview({ silent: true })]);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setAvatarBusy(false);
    }
  };

  const openEditProfile = () => {
    setEditForm({
      full_name: displayName,
      phone: displayPhone || '',
    });
    setEditOpen(true);
  };

  const saveEditProfile = async (e) => {
    e.preventDefault();
    setEditBusy(true);
    try {
      const payload = isStudentOnly
        ? { phone: editForm.phone.trim() || null }
        : { full_name: editForm.full_name.trim(), phone: editForm.phone.trim() || null };
      await apiPatch('/account/profile', payload);
      toast.success(t('account.profileSaved', { defaultValue: 'Profile details updated.' }));
      setEditOpen(false);
      await Promise.all([refresh(), loadOverview({ silent: true })]);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEditBusy(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    if (!profile?.mustChangePassword && !currentPassword) {
      toast.error(t('account.enterCurrentPassword', { defaultValue: 'Enter your current password.' }));
      return;
    }
    if (password.length < 8) {
      toast.error(t('account.passwordMinLength', { defaultValue: 'Use at least 8 characters.' }));
      return;
    }
    if (password !== confirm) {
      toast.error(t('account.passwordMismatch', { defaultValue: 'The two passwords do not match.' }));
      return;
    }
    setPwdBusy(true);
    try {
      const payload = profile?.mustChangePassword
        ? { password }
        : { password, current_password: currentPassword };
      const { data } = await apiPost(
        isPlatform ? '/platform/credentials/me/password' : '/auth/update-password',
        payload,
      );
      if (data?.tokens) tokens.set(data.tokens);
      toast.success(isPlatform
        ? t('account.platformPasswordSaved', { defaultValue: 'Password updated — a recoverable copy is kept for the platform team.' })
        : t('account.passwordChanged', { defaultValue: 'Password updated' }));
      setCurrentPassword('');
      setPassword('');
      setConfirm('');
      setOwn({ state: 'idle', password: '', error: '' });
      await Promise.all([refresh(), loadOverview({ silent: true })]);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPwdBusy(false);
    }
  };

  const revealOwn = async () => {
    setOwn({ state: 'loading', password: '', error: '' });
    try {
      const { data } = await apiGet('/platform/credentials/me');
      setOwn({ state: 'shown', password: data.password, error: '' });
    } catch (err) {
      setOwn({ state: 'error', password: '', error: err.message });
    }
  };

  const copyOwn = async () => {
    try {
      await navigator.clipboard.writeText(own.password);
      toast.success(t('sections.copied', { defaultValue: 'Copied' }));
    } catch {
      toast.error(t('sections.copyFailed', { defaultValue: 'Copying was blocked by the browser.' }));
    }
  };

  const handleToggle2FA = async () => {
    if (twoFactorEnabled) {
      setDisableModal({ open: true, password: '', busy: false });
      return;
    }
    setEnrollModal({ open: true, loading: true, factorId: '', qrCode: '', secret: '', code: '', busy: false });
    try {
      const { data } = await apiPost('/account/mfa/enroll', {});
      setEnrollModal({
        open: true,
        loading: false,
        factorId: data.factorId,
        qrCode: data.qrCode,
        secret: data.secret,
        code: '',
        busy: false,
      });
    } catch (err) {
      setEnrollModal({ open: false, loading: false, factorId: '', qrCode: '', secret: '', code: '', busy: false });
      toast.error(err.message);
    }
  };

  const submitVerify2FA = async (e) => {
    e.preventDefault();
    const cleaned = enrollModal.code.replace(/\D+/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      toast.error(t('account.mfaCodeInvalid', { defaultValue: 'Enter the 6-digit verification code.' }));
      return;
    }
    setEnrollModal((s) => ({ ...s, busy: true }));
    try {
      const { data } = await apiPost('/account/mfa/verify', { factorId: enrollModal.factorId, code: cleaned });
      if (data?.tokens) tokens.set(data.tokens);
      setEnrollModal({ open: false, loading: false, factorId: '', qrCode: '', secret: '', code: '', busy: false });
      toast.success(t('account.mfaEnabledToast', { defaultValue: 'Two-factor authentication is now enabled.' }));
      await loadOverview({ silent: true });
    } catch (err) {
      setEnrollModal((s) => ({ ...s, busy: false }));
      toast.error(err.message);
    }
  };

  const submitDisable2FA = async (e) => {
    e.preventDefault();
    if (!disableModal.password) return;
    setDisableModal((s) => ({ ...s, busy: true }));
    try {
      await apiPost('/account/mfa/disable', { password: disableModal.password });
      setDisableModal({ open: false, password: '', busy: false });
      toast.success(t('account.mfaDisabledToast', { defaultValue: 'Two-factor authentication disabled.' }));
      await loadOverview({ silent: true });
    } catch (err) {
      setDisableModal((s) => ({ ...s, busy: false }));
      toast.error(err.message);
    }
  };

  const handleToggleEmail = async () => {
    if (isPlatform) {
      setPushModalOpen(true);
      return;
    }
    const next = !emailNotificationsEnabled;
    setEmailBusy(true);
    try {
      await apiPut('/account/email-notifications', { enabled: next });
      setOverview((prev) => (prev ? {
        ...prev,
        security: { ...prev.security, emailNotificationsEnabled: next },
      } : prev));
      toast.success(next
        ? t('account.emailNotifOn', { defaultValue: 'Email notifications enabled.' })
        : t('account.emailNotifOff', { defaultValue: 'Email notifications turned off.' }));
      loadOverview({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEmailBusy(false);
    }
  };

  const togglePush = async () => {
    setPush((state) => ({ ...state, busy: true }));
    try {
      const service = await import('../services/push.js');
      if (push.enabled) {
        await service.disablePush();
        setPush((state) => ({ ...state, busy: false, enabled: false, provider: null }));
        toast.success(t('account.pushDisabled', { defaultValue: 'Push notifications turned off on this device' }));
      } else {
        const outcome = await service.enablePush();
        setPush((state) => ({
          ...state,
          busy: false,
          enabled: true,
          provider: outcome?.provider || null,
          permission: 'granted',
        }));
        toast.success(t('account.pushEnabled', { defaultValue: 'Push notifications enabled on this device' }));
      }
      loadOverview({ silent: true });
    } catch (error) {
      setPush((state) => ({
        ...state,
        busy: false,
        permission: typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
      }));
      toast.error(error.message);
    }
  };

  const openSessions = async () => {
    setSessionsModal({ open: true, loading: true, devices: [], recentLogins: [], busy: false, removingId: '' });
    try {
      const { data } = await apiGet('/account/sessions');
      setSessionsModal({
        open: true,
        loading: false,
        devices: data?.devices || [],
        recentLogins: data?.recentLogins || [],
        busy: false,
        removingId: '',
      });
    } catch (err) {
      setSessionsModal((s) => ({ ...s, loading: false }));
      toast.error(err.message);
    }
  };

  const revokeOtherSessions = async () => {
    setSessionsModal((s) => ({ ...s, busy: true }));
    try {
      await apiPost('/account/sessions/revoke', { mode: 'others' });
      toast.success(t('account.otherSessionsSignedOut', { defaultValue: 'Signed out all other active sessions.' }));
      await loadOverview({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSessionsModal((s) => ({ ...s, busy: false }));
    }
  };

  const removeDevice = async (deviceId) => {
    setSessionsModal((s) => ({ ...s, removingId: deviceId }));
    try {
      await apiPost('/account/sessions/revoke', { mode: 'device', deviceId });
      setSessionsModal((s) => ({
        ...s,
        removingId: '',
        devices: s.devices.filter((d) => d.id !== deviceId),
      }));
      toast.success(t('account.deviceRemoved', { defaultValue: 'Device removed.' }));
      loadOverview({ silent: true });
    } catch (err) {
      setSessionsModal((s) => ({ ...s, removingId: '' }));
      toast.error(err.message);
    }
  };

  const updatePreference = async (patch) => {
    setPrefBusy(true);
    try {
      if (patch.language) i18n.changeLanguage(patch.language);
      if (patch.theme) {
        const applied = applyTheme(patch.theme);
        setThemePref(applied);
      }
      if (patch.timezone) setTimezonePref(patch.timezone);

      await apiPatch('/account/preferences', patch);
      toast.success(t('account.preferencesSaved', { defaultValue: 'Preferences saved.' }));
      loadOverview({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setPrefBusy(false);
    }
  };

  const loadActivityPage = async (offset = 0) => {
    setActivityModal((s) => ({ ...s, open: true, loading: true, offset }));
    try {
      const res = await apiGet('/account/activity', { limit: 15, offset });
      setActivityModal({
        open: true,
        loading: false,
        items: res.data || [],
        total: res.total || 0,
        offset,
      });
    } catch (err) {
      setActivityModal((s) => ({ ...s, loading: false }));
      toast.error(err.message);
    }
  };

  const handleDownloadProfile = async () => {
    setExportBusy(true);
    try {
      const { data } = await apiGet('/account/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `emadaaris-profile-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(t('account.exportReady', { defaultValue: 'Profile copy downloaded.' }));
      loadOverview({ silent: true });
    } catch (err) {
      toast.error(err.message);
    } finally {
      setExportBusy(false);
    }
  };

  const handleDeactivate = async (e) => {
    e.preventDefault();
    if (!canDeactivateAccount) return;
    if (deactivateModal.confirm.trim() !== 'DEACTIVATE') {
      toast.error(t('account.confirmDeactivateWord', { defaultValue: 'Type DEACTIVATE to confirm.' }));
      return;
    }
    setDeactivateModal((s) => ({ ...s, busy: true }));
    try {
      await apiPost('/account/deactivate', {
        password: deactivateModal.password,
        confirm: 'DEACTIVATE',
      });
      toast.success(t('account.deactivatedDone', { defaultValue: 'Your account has been deactivated.' }));
      setDeactivateModal({ open: false, password: '', confirm: '', busy: false });
      await logout();
      navigate('/login', { replace: true });
    } catch (err) {
      setDeactivateModal((s) => ({ ...s, busy: false }));
      toast.error(err.message);
    }
  };

  if (loading && !overview) return <Spinner label={t('common.loading', { defaultValue: 'Loading account settings…' })} />;
  if (loadError && !overview) return <ErrorState error={loadError} onRetry={() => loadOverview()} />;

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
      <div className="ttm-breadcrumb small text-muted no-print">
        <Link to={isStudentView ? '/student' : (profile?.dashboardRoute || '/dashboard')} className="text-decoration-none text-muted d-inline-flex align-items-center gap-1">
          <Home size={13} />
          {t('nav.overview', { defaultValue: 'Dashboard' })}
        </Link>
        <span>›</span>
        <strong>{t('common.account', { defaultValue: 'Account & Security' })}</strong>
      </div>

      <div className="tx-hero tas-hero">
        <div className="d-flex align-items-center gap-3 min-width-0">
          <div className="tx-hero-ico tas-hero-ico">
            <Shield size={24} />
          </div>
          <div className="min-width-0">
            <h1 className="h3 fw-bold mb-0 tas-hero-title">{t('common.account', { defaultValue: 'Account & Security' })}</h1>
            <div className="small mt-1 tas-hero-sub">
              {t('account.heroSubtitle', { defaultValue: 'Manage your account settings and keep your account secure' })}
            </div>
          </div>
        </div>

        <div className="d-none d-md-flex align-items-center" aria-hidden="true">
          <svg width="156" height="82" viewBox="0 0 156 82" fill="none" xmlns="http://www.w3.org/2000/svg">
            <ellipse cx="42" cy="54" rx="11" ry="22" transform="rotate(-24 42 54)" fill={isStudentView ? hexToRgba(brandColor, 0.28) : '#c7d2fe'} opacity="0.65" />
            <ellipse cx="32" cy="62" rx="8" ry="15" transform="rotate(-44 32 62)" fill={isStudentView ? hexToRgba(brandColor, 0.2) : '#ddd6fe'} opacity="0.7" />
            <ellipse cx="122" cy="54" rx="11" ry="22" transform="rotate(24 122 54)" fill={isStudentView ? hexToRgba(brandColor, 0.28) : '#c7d2fe'} opacity="0.65" />
            <ellipse cx="132" cy="62" rx="8" ry="15" transform="rotate(44 132 62)" fill={isStudentView ? hexToRgba(brandColor, 0.2) : '#ddd6fe'} opacity="0.7" />
            <path d="M82 8L114 20V43C114 60 100 72 82 78C64 72 50 60 50 43V20L82 8Z" fill="url(#tasShieldGrad)" stroke="#ffffff" strokeWidth="2.5" />
            <path d="M82 14L108 24V42C108 55 96 66 82 71C68 66 56 55 56 42V24L82 14Z" fill={isStudentView ? hexToRgba(brandColor, 0.35) : '#a78bfa'} opacity="0.32" />
            <circle cx="82" cy="43" r="14" fill="#ffffff" opacity="0.95" />
            <circle cx="82" cy="41" r="3.4" fill={isStudentView ? brandColor : '#4f46e5'} />
            <path d="M79.5 44L80.2 50H83.8L84.5 44H79.5Z" fill={isStudentView ? brandColor : '#4f46e5'} />
            <defs>
              <linearGradient id="tasShieldGrad" x1="50" y1="8" x2="114" y2="78" gradientUnits="userSpaceOnUse">
                <stop stopColor={isStudentView ? hexToRgba(brandColor, 0.72) : '#818cf8'} />
                <stop offset="1" stopColor={isStudentView ? brandColor : '#5b3df5'} />
              </linearGradient>
            </defs>
          </svg>
        </div>
      </div>

      {profile?.mustChangePassword && (
        <div className="alert alert-warning d-flex align-items-center gap-2 py-2 px-3 small mb-0" style={{ borderRadius: '.75rem' }}>
          <AlertTriangle size={16} className="flex-shrink-0" />
          <span>
            {t('account.tempPasswordWarning', {
              defaultValue: 'You are still using the temporary password created for you. Set your own password below so only you know it.',
            })}
          </span>
        </div>
      )}

      {/* ============ 2. 6-Card 2-Column Account & Security Grid ============ */}
      <div className="tas-grid">
        {/* ------ Row 1 Left: Profile Information ------ */}
        <section className="tm-card tas-card p-3 p-md-4 d-flex flex-column justify-content-between gap-3">
          <div>
            <div className="tas-card-head">
              <div className="tas-card-title">
                <User size={18} className="tas-head-ico" />
                <span>{t('account.profileInfo', { defaultValue: 'Profile Information' })}</span>
              </div>
              <button type="button" className="tas-outline-btn" onClick={openEditProfile}>
                <span>{t('account.editProfile', { defaultValue: 'Edit Profile' })}</span>
                <ArrowUpRight size={14} />
              </button>
            </div>

            <div className="d-flex align-items-center gap-3 gap-md-4 flex-wrap flex-sm-nowrap py-2">
              <div className="tas-avatar-wrap">
                {displayAvatar ? (
                  <img src={displayAvatar} alt={displayName || 'Avatar'} className="tas-avatar-img" />
                ) : (
                  <div className="tas-avatar-fallback">{initials(displayName)}</div>
                )}
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="d-none"
                  onChange={onAvatarPicked}
                />
                <button
                  type="button"
                  className="tas-avatar-cam"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={avatarBusy}
                  title={t('account.changePhoto', { defaultValue: 'Change profile photo' })}
                  aria-label={t('account.changePhoto', { defaultValue: 'Change profile photo' })}
                >
                  <Camera size={13} />
                </button>
              </div>

              <div className="min-width-0 flex-grow-1">
                <div className="tas-profile-name text-truncate">{displayName || '—'}</div>
                <div className="tas-profile-role text-truncate">{displayRoles || 'Account User'}</div>
                <div className="tas-contact-list mt-2">
                  <div className="tas-contact-row text-truncate" title={displayEmail}>
                    <Mail size={14} className="tas-contact-ico" />
                    <span className="text-truncate">{displayEmail || '—'}</span>
                  </div>
                  <div className="tas-contact-row text-truncate">
                    <Phone size={14} className="tas-contact-ico" />
                    {displayPhone ? (
                      <span className="text-truncate">{displayPhone}</span>
                    ) : (
                      <button type="button" className="btn btn-link btn-sm p-0 text-decoration-none tas-link-muted" onClick={openEditProfile}>
                        {t('account.addPhone', { defaultValue: 'Add phone number' })}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="tas-stat-strip">
            {roleContextSlots.slice(0, 3).map((slot, idx) => {
              const Icon = slotIcon(slot.label);
              const tip = slot.label === 'Subject' && overview?.context?.subjects?.length
                ? overview.context.subjects.join(', ')
                : slot.label === 'Classes' && overview?.context?.classes?.length
                  ? overview.context.classes.join(', ')
                  : slot.value;
              return (
                <div key={`${slot.label}-${idx}`} className="tas-stat-cell" title={tip}>
                  <div className="tas-stat-ico">
                    <Icon size={17} />
                  </div>
                  <div className="tas-stat-val text-truncate">{slot.value || '—'}</div>
                  <div className="tas-stat-lbl text-truncate">{slot.label}</div>
                </div>
              );
            })}
          </div>
        </section>

        {/* ------ Row 1 Right: Change Password ------ */}
        <section className="tm-card tas-card p-3 p-md-4 d-flex flex-column justify-content-between gap-3">
          <form onSubmit={changePassword} className="d-flex flex-column gap-3 h-100">
            <div>
              <div className="tas-card-head mb-1">
                <div className="tas-card-title">
                  <Lock size={18} className="tas-head-ico" />
                  <span>{t('account.changePassword', { defaultValue: 'Change Password' })}</span>
                </div>
              </div>
              <div className="small text-muted">
                {t('account.passwordHint', { defaultValue: 'Keep your account safe with a strong password.' })}
              </div>
            </div>

            <div className="d-flex flex-column gap-2">
              {!profile?.mustChangePassword && (
                <div className="tas-input-wrap">
                  <Lock size={15} className="tas-input-lead" />
                  <input
                    type={showPwd.current ? 'text' : 'password'}
                    className="form-control tas-pwd-input"
                    placeholder={t('account.currentPassword', { defaultValue: 'Current Password' })}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                  <button
                    type="button"
                    className="tas-input-eye"
                    onClick={() => setShowPwd((s) => ({ ...s, current: !s.current }))}
                    aria-label={showPwd.current ? 'Hide password' : 'Show password'}
                  >
                    {showPwd.current ? <Eye size={16} /> : <EyeOff size={16} />}
                  </button>
                </div>
              )}

              <div className="tas-input-wrap">
                <Lock size={15} className="tas-input-lead" />
                <input
                  type={showPwd.next ? 'text' : 'password'}
                  className="form-control tas-pwd-input"
                  placeholder={t('account.newPassword', { defaultValue: 'New Password' })}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="tas-input-eye"
                  onClick={() => setShowPwd((s) => ({ ...s, next: !s.next }))}
                  aria-label={showPwd.next ? 'Hide password' : 'Show password'}
                >
                  {showPwd.next ? <Eye size={16} /> : <EyeOff size={16} />}
                </button>
              </div>

              <div className="tas-input-wrap">
                <Lock size={15} className="tas-input-lead" />
                <input
                  type={showPwd.confirm ? 'text' : 'password'}
                  className="form-control tas-pwd-input"
                  placeholder={t('account.confirmPassword', { defaultValue: 'Confirm New Password' })}
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  className="tas-input-eye"
                  onClick={() => setShowPwd((s) => ({ ...s, confirm: !s.confirm }))}
                  aria-label={showPwd.confirm ? 'Hide password' : 'Show password'}
                >
                  {showPwd.confirm ? <Eye size={16} /> : <EyeOff size={16} />}
                </button>
              </div>
            </div>

            <button type="submit" className="tas-primary-btn mt-auto" disabled={pwdBusy}>
              <Lock size={15} />
              <span>{pwdBusy ? '…' : t('account.updatePassword', { defaultValue: 'Update Password' })}</span>
            </button>
          </form>

          {isPlatform && (
            <div className="pt-2 border-top">
              {own.state === 'idle' && (
                <button type="button" className="btn btn-sm btn-outline-primary d-inline-flex align-items-center gap-1" onClick={revealOwn}>
                  <Eye size={14} /> {t('account.showMyPassword', { defaultValue: 'Show my current password' })}
                </button>
              )}
              {own.state === 'loading' && <Spinner label={t('common.loading')} />}
              {own.state === 'shown' && (
                <div className="credential-card">
                  <div className="credential-row">
                    <span className="small text-muted">{t('sections.password', { defaultValue: 'Password' })}</span>
                    <div className="d-inline-flex align-items-center gap-1">
                      <span className="credential-value">{own.password}</span>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-secondary"
                        aria-label={t('sections.hidePassword', { defaultValue: 'Hide password' })}
                        onClick={() => setOwn({ state: 'idle', password: '', error: '' })}
                      >
                        <EyeOff size={13} />
                      </button>
                      <button type="button" className="btn btn-sm btn-outline-primary" onClick={copyOwn}>
                        {t('sections.copyPassword', { defaultValue: 'Copy' })}
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {own.state === 'error' && (
                <div className="d-flex align-items-center justify-content-between gap-2 small text-danger">
                  <span>{own.error}</span>
                  <button type="button" className="btn btn-sm btn-outline-secondary" onClick={revealOwn}>
                    {t('common.tryAgain', { defaultValue: 'Try again' })}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* ------ Row 2 Left: Security Settings ------ */}
        <section className="tm-card tas-card p-3 p-md-4 d-flex flex-column gap-2">
          <div className="tas-card-head mb-1">
            <div className="tas-card-title">
              <ShieldPlus size={18} className="tas-head-ico" />
              <span>{t('account.securitySettings', { defaultValue: 'Security Settings' })}</span>
            </div>
          </div>

          <div className="tas-sec-list">
            {/* 2FA */}
            <div className="tas-sec-row">
              <div className="tas-sec-ico">
                <Bell size={17} />
              </div>
              <div className="min-width-0 flex-grow-1">
                <div className="fw-semibold tas-sec-label">
                  {t('account.twoFactor', { defaultValue: 'Two-Factor Authentication (2FA)' })}
                </div>
                <div className="small text-muted">
                  {t('account.twoFactorHint', { defaultValue: 'Add an extra layer of security to your account.' })}
                </div>
              </div>
              <div className="d-flex align-items-center gap-2 flex-shrink-0">
                {twoFactorEnabled ? (
                  <span className="tas-enabled-pill">
                    <Check size={12} strokeWidth={2.7} />
                    <span>{t('account.enabled', { defaultValue: 'Enabled' })}</span>
                  </span>
                ) : (
                  <span className="tas-disabled-pill">{t('account.off', { defaultValue: 'Off' })}</span>
                )}
                <button
                  type="button"
                  role="switch"
                  aria-checked={twoFactorEnabled}
                  aria-label="Toggle Two-Factor Authentication"
                  className={`tas-switch ${twoFactorEnabled ? 'on' : ''}`}
                  onClick={handleToggle2FA}
                />
              </div>
            </div>

            {/* Email & Device Push */}
            <div className="tas-sec-row">
              <div className="tas-sec-ico">
                <Mail size={17} />
              </div>
              <div className="min-width-0 flex-grow-1">
                <div className="fw-semibold tas-sec-label">
                  {t('account.emailNotifications', { defaultValue: 'Email Notifications' })}
                </div>
                <div className="small text-muted d-flex flex-wrap align-items-center gap-2">
                  <span>{t('account.emailNotificationsHint', { defaultValue: 'Receive important updates via email.' })}</span>
                  <button
                    type="button"
                    className="btn btn-link btn-sm p-0 text-decoration-none fw-semibold"
                    style={{ fontSize: '.74rem' }}
                    onClick={() => setPushModalOpen(true)}
                  >
                    ({push.enabled ? 'Device Push: On' : 'Device Push: Off'})
                  </button>
                </div>
              </div>
              <div className="d-flex align-items-center flex-shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={emailNotificationsEnabled}
                  aria-label="Toggle Email Notifications"
                  className={`tas-switch ${emailNotificationsEnabled ? 'on' : ''}`}
                  disabled={emailBusy}
                  onClick={handleToggleEmail}
                />
              </div>
            </div>

            {/* Login Sessions */}
            <div className="tas-sec-row">
              <div className="tas-sec-ico">
                <MonitorSmartphone size={17} />
              </div>
              <div className="min-width-0 flex-grow-1">
                <div className="fw-semibold tas-sec-label">
                  {t('account.loginSessions', { defaultValue: 'Login Sessions' })}
                </div>
                <div className="small text-muted">
                  {t('account.loginSessionsHint', { defaultValue: 'Manage your active devices.' })}
                </div>
              </div>
              <button type="button" className="tas-outline-btn flex-shrink-0" onClick={openSessions}>
                <span>{t('account.viewSessions', { defaultValue: 'View Sessions' })}</span>
                <ArrowRight size={14} />
              </button>
            </div>
          </div>
        </section>

        {/* ------ Row 2 Right: Privacy & Preferences ------ */}
        <section className="tm-card tas-card p-3 p-md-4 d-flex flex-column gap-2">
          <div className="tas-card-head mb-1">
            <div className="tas-card-title">
              <Settings size={18} className="tas-head-ico" />
              <span>{t('account.privacyPrefs', { defaultValue: 'Privacy & Preferences' })}</span>
            </div>
          </div>

          <div className="tas-sec-list">
            <div className="tas-sec-row">
              <div className="tas-sec-ico is-round">
                <Globe size={17} />
              </div>
              <div className="min-width-0 flex-grow-1">
                <div className="fw-semibold tas-sec-label">{t('common.language', { defaultValue: 'Language' })}</div>
                <div className="small text-muted">
                  {t('account.languageHint', { defaultValue: 'Choose your preferred language.' })}
                </div>
              </div>
              <select
                aria-label={t('common.language', { defaultValue: 'Language' })}
                className="form-select form-select-sm tas-pref-select"
                value={i18n.language === 'so' ? 'so' : 'en'}
                disabled={prefBusy}
                onChange={(e) => updatePreference({ language: e.target.value })}
              >
                <option value="en">English</option>
                <option value="so">Soomaali</option>
              </select>
            </div>

            <div className="tas-sec-row">
              <div className="tas-sec-ico is-round">
                <Moon size={17} />
              </div>
              <div className="min-width-0 flex-grow-1">
                <div className="fw-semibold tas-sec-label">{t('account.theme', { defaultValue: 'Theme' })}</div>
                <div className="small text-muted">
                  {t('account.themeHint', { defaultValue: 'Select your preferred theme.' })}
                </div>
              </div>
              <select
                aria-label={t('account.theme', { defaultValue: 'Theme' })}
                className="form-select form-select-sm tas-pref-select"
                value={themePref}
                disabled={prefBusy}
                onChange={(e) => updatePreference({ theme: e.target.value })}
              >
                <option value="auto">Auto</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </div>

            <div className="tas-sec-row">
              <div className="tas-sec-ico is-round">
                <Clock size={17} />
              </div>
              <div className="min-width-0 flex-grow-1">
                <div className="fw-semibold tas-sec-label">{t('account.timezone', { defaultValue: 'Timezone' })}</div>
                <div className="small text-muted">
                  {t('account.timezoneHint', { defaultValue: 'Set your timezone.' })}
                </div>
              </div>
              <select
                aria-label={t('account.timezone', { defaultValue: 'Timezone' })}
                className="form-select form-select-sm tas-pref-select"
                value={timezonePref}
                disabled={prefBusy}
                onChange={(e) => updatePreference({ timezone: e.target.value })}
              >
                {timezoneChoices.map((tz) => (
                  <option key={tz} value={tz}>{tz}</option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* ------ Row 3 Left: Account Activity ------ */}
        <section className="tm-card tas-card p-3 p-md-4 d-flex flex-column gap-3">
          <div className="tas-card-head">
            <div className="tas-card-title">
              <Activity size={18} className="tas-head-ico" />
              <span>{t('account.activityTitle', { defaultValue: 'Account Activity' })}</span>
            </div>
            <button type="button" className="tas-view-all-btn" onClick={() => loadActivityPage(0)}>
              <span>{t('common.viewAll', { defaultValue: 'View All' })}</span>
              <ArrowRight size={14} />
            </button>
          </div>

          <div className="table-responsive">
            <table className="table tas-activity-table mb-0">
              <thead>
                <tr>
                  <th>{t('account.colDate', { defaultValue: 'Date & Time' })}</th>
                  <th>{t('account.colAction', { defaultValue: 'Action' })}</th>
                  <th>{t('account.colDevice', { defaultValue: 'Device' })}</th>
                  <th>{t('account.colLocation', { defaultValue: 'Location' })}</th>
                </tr>
              </thead>
              <tbody>
                {activityPreview.length ? activityPreview.map((row) => (
                  <tr key={row.id}>
                    <td className="text-nowrap">{formatActivityDate(row.created_at, timezonePref)}</td>
                    <td>
                      <span className="d-inline-flex align-items-center gap-2 fw-medium">
                        <span className={`tas-dot ${activityDotTone(row)}`} />
                        <span>{row.summary}</span>
                      </span>
                    </td>
                    <td>{row.device || 'Web Browser'}</td>
                    <td className="text-muted">{row.location || 'Local Network'}</td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={4} className="text-center text-muted py-4 small">
                      {t('account.noActivity', { defaultValue: 'No recent activity recorded yet.' })}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* ------ Row 3 Right: Account Actions ------ */}
        <section className="tm-card tas-card p-3 p-md-4 d-flex flex-column justify-content-between gap-3">
          <div className="tas-card-head">
            <div className="tas-card-title">
              <Send size={18} className="tas-head-ico" />
              <span>{t('account.actionsTitle', { defaultValue: 'Account Actions' })}</span>
            </div>
          </div>

          <div
            className="tas-actions-grid my-auto"
            style={!canDeactivateAccount ? { gridTemplateColumns: 'minmax(0, 1fr)' } : undefined}
          >
            <button
              type="button"
              className="tas-action-tile is-download"
              onClick={handleDownloadProfile}
              disabled={exportBusy}
            >
              <div className="tas-action-ico">
                <Download size={20} />
              </div>
              <div className="text-start min-width-0">
                <div className="fw-bold tas-action-title">
                  {exportBusy
                    ? t('account.downloading', { defaultValue: 'Preparing Export…' })
                    : t('account.downloadProfile', { defaultValue: 'Download Profile' })}
                </div>
                <div className="small tas-action-sub">
                  {t('account.downloadProfileHint', { defaultValue: 'Get a copy of your profile' })}
                </div>
              </div>
            </button>

            {canDeactivateAccount && (
              <button
                type="button"
                className="tas-action-tile is-danger"
                onClick={() => setDeactivateModal({ open: true, password: '', confirm: '', busy: false })}
              >
                <div className="tas-action-ico">
                  <Ban size={20} />
                </div>
                <div className="text-start min-width-0">
                  <div className="fw-bold tas-action-title">
                    {t('account.deactivateAccount', { defaultValue: 'Deactivate Account' })}
                  </div>
                  <div className="small tas-action-sub">
                    {t('account.deactivateHint', { defaultValue: 'Temporarily disable your account' })}
                  </div>
                </div>
              </button>
            )}
          </div>
        </section>
      </div>

      {/* ============ Modals ============ */}

      {/* Edit Profile Modal */}
      <Modal
        open={editOpen}
        onClose={() => !editBusy && setEditOpen(false)}
        title={t('account.editProfile', { defaultValue: 'Edit Profile' })}
        subtitle={t('account.editProfileSub', { defaultValue: 'Update your contact details visible across E-MADAARIS.' })}
        icon={User}
        size="md"
        footer={(
          <>
            <button type="button" className="btn btn-sm btn-outline-secondary" disabled={editBusy} onClick={() => setEditOpen(false)}>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </button>
            <button type="submit" form="tas-edit-profile-form" className="btn btn-sm btn-primary" disabled={editBusy}>
              {editBusy ? '…' : t('common.save', { defaultValue: 'Save Changes' })}
            </button>
          </>
        )}
      >
        <form id="tas-edit-profile-form" onSubmit={saveEditProfile} className="d-flex flex-column gap-3">
          <div>
            <label className="form-label small fw-semibold">{t('common.name', { defaultValue: 'Full Name' })}</label>
            <input
              type="text"
              className="form-control"
              value={editForm.full_name}
              onChange={(e) => setEditForm((f) => ({ ...f, full_name: e.target.value }))}
              disabled={isStudentOnly}
              required={!isStudentOnly}
              minLength={2}
              maxLength={120}
            />
            {isStudentOnly && (
              <div className="form-text">{t('account.studentNameLocked', { defaultValue: 'Student legal names are managed by the school office.' })}</div>
            )}
          </div>
          <div>
            <label className="form-label small fw-semibold">{t('common.phone', { defaultValue: 'Phone Number' })}</label>
            <input
              type="tel"
              className="form-control"
              placeholder="+252 61 ..."
              value={editForm.phone}
              onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
              maxLength={32}
            />
          </div>
        </form>
      </Modal>

      {/* Enable 2FA Enrollment Modal */}
      <Modal
        open={enrollModal.open}
        onClose={() => !enrollModal.busy && setEnrollModal({ open: false, loading: false, factorId: '', qrCode: '', secret: '', code: '', busy: false })}
        title={t('account.setup2FA', { defaultValue: 'Enable Two-Factor Authentication' })}
        subtitle={t('account.setup2FASub', { defaultValue: 'Scan this QR code in Google Authenticator, Authy, or 1Password, then enter the 6-digit code.' })}
        icon={ShieldCheck}
        size="md"
        footer={!enrollModal.loading && (
          <>
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              disabled={enrollModal.busy}
              onClick={() => setEnrollModal({ open: false, loading: false, factorId: '', qrCode: '', secret: '', code: '', busy: false })}
            >
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </button>
            <button type="submit" form="tas-verify-2fa-form" className="btn btn-sm btn-primary" disabled={enrollModal.busy}>
              {enrollModal.busy ? '…' : t('account.verifyEnable', { defaultValue: 'Verify & Enable 2FA' })}
            </button>
          </>
        )}
      >
        {enrollModal.loading ? (
          <Spinner label={t('account.generatingQr', { defaultValue: 'Generating authenticator key…' })} />
        ) : (
          <form id="tas-verify-2fa-form" onSubmit={submitVerify2FA} className="d-flex flex-column align-items-center gap-3">
            {enrollModal.qrCode && (
              <div className="p-2 bg-white border rounded-3">
                <img src={enrollModal.qrCode} alt="2FA QR Code" style={{ width: 184, height: 184 }} />
              </div>
            )}
            {enrollModal.secret && (
              <div className="w-100">
                <div className="small text-muted mb-1">{t('account.manualKey', { defaultValue: 'Manual setup key' })}</div>
                <div className="input-group input-group-sm">
                  <input type="text" readOnly className="form-control font-monospace" value={enrollModal.secret} />
                  <button
                    type="button"
                    className="btn btn-outline-secondary"
                    onClick={() => {
                      navigator.clipboard?.writeText(enrollModal.secret);
                      toast.success(t('sections.copied', { defaultValue: 'Copied' }));
                    }}
                  >
                    <Copy size={13} />
                  </button>
                </div>
              </div>
            )}
            <div className="w-100">
              <label className="form-label small fw-semibold">{t('account.verificationCode', { defaultValue: '6-Digit Verification Code' })}</label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                className="form-control text-center fw-bold font-monospace"
                style={{ letterSpacing: '.35em', fontSize: '1.1rem' }}
                placeholder="000000"
                value={enrollModal.code}
                onChange={(e) => setEnrollModal((s) => ({ ...s, code: e.target.value.replace(/\D+/g, '').slice(0, 6) }))}
                autoFocus
                required
              />
            </div>
          </form>
        )}
      </Modal>

      {/* Disable 2FA Modal */}
      <Modal
        open={disableModal.open}
        onClose={() => !disableModal.busy && setDisableModal({ open: false, password: '', busy: false })}
        title={t('account.disable2FA', { defaultValue: 'Disable Two-Factor Authentication' })}
        subtitle={t('account.disable2FASub', { defaultValue: 'Enter your current password to remove 2FA protection from this account.' })}
        icon={Shield}
        size="sm"
        footer={(
          <>
            <button type="button" className="btn btn-sm btn-outline-secondary" disabled={disableModal.busy} onClick={() => setDisableModal({ open: false, password: '', busy: false })}>
              {t('common.cancel', { defaultValue: 'Cancel' })}
            </button>
            <button type="submit" form="tas-disable-2fa-form" className="btn btn-sm btn-danger" disabled={disableModal.busy}>
              {disableModal.busy ? '…' : t('account.turnOff2FA', { defaultValue: 'Disable 2FA' })}
            </button>
          </>
        )}
      >
        <form id="tas-disable-2fa-form" onSubmit={submitDisable2FA} className="d-flex flex-column gap-2">
          <label className="form-label small fw-semibold">{t('account.currentPassword', { defaultValue: 'Current Password' })}</label>
          <input
            type="password"
            className="form-control"
            value={disableModal.password}
            onChange={(e) => setDisableModal((s) => ({ ...s, password: e.target.value }))}
            required
            autoFocus
          />
        </form>
      </Modal>

      {/* Device Push Notifications Modal (preserves existing Web Push / FCM device toggle) */}
      <Modal
        open={pushModalOpen}
        onClose={() => setPushModalOpen(false)}
        title={t('account.pushTitle', { defaultValue: 'Device Push Notifications' })}
        subtitle={t('account.pushHint', { defaultValue: 'Get school updates on this device even when the app is closed.' })}
        icon={Bell}
        size="md"
      >
        {push.configured === null ? (
          <Spinner label={t('common.loading', { defaultValue: 'Checking push status…' })} />
        ) : push.configured ? (
          <div className="d-flex flex-column gap-3">
            <div className="d-flex align-items-center justify-content-between p-3 rounded-3 border bg-light-subtle">
              <div>
                <div className="fw-semibold small">{t('account.thisDevice', { defaultValue: 'This Browser / Device' })}</div>
                <div className="small text-muted">
                  {push.enabled
                    ? t('account.pushOn', { defaultValue: 'Enabled on this device' })
                    : t('account.pushOff', { defaultValue: 'Not enabled' })}
                  {push.provider === 'webpush' ? ` (${t('account.pushViaWebPush', { defaultValue: 'Web Push' })})` : ''}
                </div>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${push.enabled ? 'btn-outline-secondary' : 'btn-primary'} d-inline-flex align-items-center gap-1`}
                onClick={togglePush}
                disabled={push.busy || push.permission === 'unsupported' || push.permission === 'denied'}
              >
                {push.enabled ? <BellOff size={14} /> : <Bell size={14} />}
                <span>
                  {push.busy
                    ? '…'
                    : push.enabled
                      ? t('account.disablePush', { defaultValue: 'Turn off' })
                      : t('account.enablePush', { defaultValue: 'Enable on this device' })}
                </span>
              </button>
            </div>
            {push.permission === 'denied' && (
              <div className="small text-danger">
                {t('account.pushBlocked', { defaultValue: 'Notifications are blocked for this site. Allow them in browser settings, then try again.' })}
              </div>
            )}
            {!push.enabled && push.permission !== 'denied' && (
              <div className="small text-muted">
                {t('account.pushIosHint', { defaultValue: 'On iPhone or iPad, add E-MADAARIS to the Home Screen first — a browser tab on iOS cannot receive notifications.' })}
              </div>
            )}
          </div>
        ) : (
          <div className="small text-muted">
            {t('account.pushNotConfigured', { defaultValue: 'No push sender is configured yet. Add the Firebase web keys to client/.env, or give the server a Web Push key with npm run push:vapid -w server, then restart.' })}
            {push.missing.length ? <div className="mt-2"><code>{push.missing.join(', ')}</code></div> : null}
          </div>
        )}
      </Modal>

      {/* Login Sessions Modal */}
      <Modal
        open={sessionsModal.open}
        onClose={() => !sessionsModal.busy && setSessionsModal((s) => ({ ...s, open: false }))}
        title={t('account.loginSessions', { defaultValue: 'Login Sessions & Devices' })}
        subtitle={t('account.sessionsSub', { defaultValue: 'Review your registered devices and recent sign-in locations.' })}
        icon={MonitorSmartphone}
        size="lg"
        footer={(
          <>
            <button
              type="button"
              className="btn btn-sm btn-outline-danger me-auto"
              disabled={sessionsModal.loading || sessionsModal.busy}
              onClick={revokeOtherSessions}
            >
              {sessionsModal.busy ? '…' : t('account.signOutOthers', { defaultValue: 'Sign Out Other Sessions' })}
            </button>
            <button type="button" className="btn btn-sm btn-secondary" onClick={() => setSessionsModal((s) => ({ ...s, open: false }))}>
              {t('common.close', { defaultValue: 'Close' })}
            </button>
          </>
        )}
      >
        {sessionsModal.loading ? (
          <Spinner label={t('common.loading', { defaultValue: 'Loading active sessions…' })} />
        ) : (
          <div className="d-flex flex-column gap-4">
            <div>
              <div className="fw-semibold small text-uppercase text-muted mb-2">
                {t('account.registeredDevices', { defaultValue: 'Registered Notification Devices' })}
              </div>
              {sessionsModal.devices.length ? (
                <div className="d-flex flex-column gap-2">
                  {sessionsModal.devices.map((dev) => (
                    <div key={dev.id} className="d-flex align-items-center justify-content-between gap-2 p-2 px-3 border rounded-3">
                      <div className="d-flex align-items-center gap-2 min-width-0">
                        {dev.platform === 'android' || dev.platform === 'ios'
                          ? <Smartphone size={16} className="text-brand flex-shrink-0" />
                          : <Laptop size={16} className="text-brand flex-shrink-0" />}
                        <div className="min-width-0">
                          <div className="small fw-semibold text-truncate">{dev.label}</div>
                          <div className="text-muted" style={{ fontSize: '.74rem' }}>
                            Last active {formatActivityDate(dev.last_seen_at, timezonePref)}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="btn btn-sm btn-outline-danger d-inline-flex align-items-center gap-1"
                        disabled={sessionsModal.removingId === dev.id}
                        onClick={() => removeDevice(dev.id)}
                      >
                        <Trash2 size={13} />
                        <span>{t('common.remove', { defaultValue: 'Remove' })}</span>
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="small text-muted">
                  {t('account.noRegisteredDevices', { defaultValue: 'No push devices are registered yet.' })}
                </div>
              )}
            </div>

            <div>
              <div className="fw-semibold small text-uppercase text-muted mb-2">
                {t('account.recentSignIns', { defaultValue: 'Recent Sign-Ins & Security Events' })}
              </div>
              {sessionsModal.recentLogins.length ? (
                <div className="table-responsive">
                  <table className="table table-sm mb-0 tas-activity-table">
                    <thead>
                      <tr>
                        <th>Date &amp; Time</th>
                        <th>Event</th>
                        <th>Device</th>
                        <th>Location</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sessionsModal.recentLogins.map((ev) => (
                        <tr key={ev.id}>
                          <td className="text-nowrap">{formatActivityDate(ev.created_at, timezonePref)}</td>
                          <td>{ev.summary}</td>
                          <td>{ev.device}</td>
                          <td className="text-muted">{ev.location}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="small text-muted">{t('account.noRecentSignIns', { defaultValue: 'No sign-in history recorded yet.' })}</div>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Full Account Activity Modal */}
      <Modal
        open={activityModal.open}
        onClose={() => setActivityModal((s) => ({ ...s, open: false }))}
        title={t('account.activityTitle', { defaultValue: 'Account Activity' })}
        subtitle={t('account.activityModalSub', { defaultValue: 'Your complete sign-in and account security history.' })}
        icon={Activity}
        size="xl"
        footer={(
          <div className="d-flex align-items-center justify-content-between w-100">
            <span className="small text-muted">
              {activityModal.total > 0
                ? `${activityModal.offset + 1}–${Math.min(activityModal.offset + 15, activityModal.total)} of ${activityModal.total}`
                : '0 events'}
            </span>
            <div className="d-flex gap-2">
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                disabled={activityModal.loading || activityModal.offset === 0}
                onClick={() => loadActivityPage(Math.max(0, activityModal.offset - 15))}
              >
                {t('common.previous', { defaultValue: 'Previous' })}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                disabled={activityModal.loading || activityModal.offset + 15 >= activityModal.total}
                onClick={() => loadActivityPage(activityModal.offset + 15)}
              >
                {t('common.next', { defaultValue: 'Next' })}
              </button>
            </div>
          </div>
        )}
      >
        {activityModal.loading ? (
          <Spinner label={t('common.loading', { defaultValue: 'Loading activity…' })} />
        ) : (
          <div className="table-responsive">
            <table className="table tas-activity-table mb-0">
              <thead>
                <tr>
                  <th>Date &amp; Time</th>
                  <th>Action</th>
                  <th>Device</th>
                  <th>Location</th>
                </tr>
              </thead>
              <tbody>
                {activityModal.items.length ? activityModal.items.map((row) => (
                  <tr key={row.id}>
                    <td className="text-nowrap">{formatActivityDate(row.created_at, timezonePref)}</td>
                    <td>
                      <span className="d-inline-flex align-items-center gap-2 fw-medium">
                        <span className={`tas-dot ${activityDotTone(row)}`} />
                        <span>{row.summary}</span>
                      </span>
                    </td>
                    <td>{row.device}</td>
                    <td className="text-muted">{row.location}</td>
                  </tr>
                )) : (
                  <tr>
                    <td colSpan={4} className="text-center text-muted py-4 small">
                      {t('account.noActivity', { defaultValue: 'No activity recorded yet.' })}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* Deactivate Account Modal */}
      {canDeactivateAccount && (
        <Modal
          open={deactivateModal.open}
          onClose={() => !deactivateModal.busy && setDeactivateModal({ open: false, password: '', confirm: '', busy: false })}
          title={t('account.deactivateAccount', { defaultValue: 'Deactivate Account' })}
          subtitle={t('account.deactivateWarn', { defaultValue: 'This will disable your login immediately until an administrator reactivates your account.' })}
          icon={Ban}
          size="md"
          footer={(
            <>
              <button
                type="button"
                className="btn btn-sm btn-outline-secondary"
                disabled={deactivateModal.busy}
                onClick={() => setDeactivateModal({ open: false, password: '', confirm: '', busy: false })}
              >
                {t('common.cancel', { defaultValue: 'Cancel' })}
              </button>
              <button
                type="submit"
                form="tas-deactivate-form"
                className="btn btn-sm btn-danger"
                disabled={deactivateModal.busy || deactivateModal.confirm.trim() !== 'DEACTIVATE' || !deactivateModal.password}
              >
                {deactivateModal.busy ? '…' : t('account.confirmDeactivateBtn', { defaultValue: 'Deactivate My Account' })}
              </button>
            </>
          )}
        >
          <form id="tas-deactivate-form" onSubmit={handleDeactivate} className="d-flex flex-column gap-3">
            <div className="alert alert-danger small py-2 mb-0">
              {t('account.deactivateNotice', {
                defaultValue: 'Your historical school records remain preserved, but all active sessions on every device will be signed out.',
              })}
            </div>
            <div>
              <label className="form-label small fw-semibold">{t('account.currentPassword', { defaultValue: 'Current Password' })}</label>
              <input
                type="password"
                className="form-control"
                value={deactivateModal.password}
                onChange={(e) => setDeactivateModal((s) => ({ ...s, password: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="form-label small fw-semibold">
                {t('account.typeDeactivate', { defaultValue: 'Type DEACTIVATE to confirm' })}
              </label>
              <input
                type="text"
                className="form-control font-monospace"
                placeholder="DEACTIVATE"
                value={deactivateModal.confirm}
                onChange={(e) => setDeactivateModal((s) => ({ ...s, confirm: e.target.value }))}
                required
              />
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
