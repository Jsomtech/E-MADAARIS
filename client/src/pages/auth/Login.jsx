import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-toastify';
import {
  ArrowLeft, ArrowRight, BarChart3, CheckCircle2, ExternalLink, Eye, EyeOff,
  GraduationCap, Loader2, LockKeyhole, LogIn, Mail, ShieldAlert, ShieldCheck, Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useTenant } from '../../context/TenantContext.jsx';
import BrandLogo from '../../components/brand/BrandLogo.jsx';
import { SchoolCrest } from '../../components/layout/SchoolSiteLayout.jsx';

const PORTAL_META = {
  student: { title: 'Student Portal', subtitle: 'Sign in with your Student ID to view classes, attendance & results.', badge: 'Student Access' },
  parent: { title: 'Parent Portal', subtitle: 'Monitor linked children, attendance, report cards & fees.', badge: 'Parent Access' },
  teacher: { title: 'Teacher Portal', subtitle: 'Manage your classes, lessons, marks and attendance.', badge: 'Teacher Access' },
  staff: { title: 'Staff Portal', subtitle: 'Registrar, finance, library, transport and office portal.', badge: 'Staff Access' },
  admin: { title: 'Admin Portal', subtitle: 'School Administration & Management Workspace.', badge: 'Administration' },
};

/** Public sign-in: authenticates through the API and routes the user to its own dashboard. */
export default function Login({ portalRole = null }) {
  const { t } = useTranslation();
  const { login, loginStudent, verifyMfaLogin, logout, isAuthenticated, profile } = useAuth();
  const { isSchoolHost, school, website, capabilities, mode: tenantMode } = useTenant();
  const navigate = useNavigate();
  const location = useLocation();

  const from = location.state?.from || profile?.dashboardRoute || '/dashboard';
  const [mode, setMode] = useState(portalRole === 'student' ? 'student' : 'staff');
  useEffect(() => {
    setMode(portalRole === 'student' ? 'student' : 'staff');
  }, [portalRole]);

  const [email, setEmail] = useState('');
  const [studentId, setStudentId] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [mfaChallenge, setMfaChallenge] = useState(null);
  const [mfaCode, setMfaCode] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (mfaChallenge) {
      const cleaned = mfaCode.trim();
      if (!/^\d{6}$/.test(cleaned)) {
        setError({ status: 0, message: t('auth.needMfaCode', { defaultValue: 'Enter the 6-digit code from your authenticator app.' }) });
        return;
      }
      setBusy(true);
      try {
        const signedIn = await verifyMfaLogin({ ...mfaChallenge, code: cleaned }, { remember });
        toast.success(t('auth.welcome', { defaultValue: 'Welcome back' }));
        navigate(location.state?.from || signedIn?.dashboardRoute || from, { replace: true });
      } catch (err) {
        setError({ status: err.status || 401, message: err.message || 'Invalid verification code.' });
      } finally { setBusy(false); }
      return;
    }

    const identifier = mode === 'student' ? studentId.trim() : email.trim();
    if (!identifier || !password) {
      setError({
        status: 0,
        message: mode === 'student'
          ? t('auth.needStudentId', { defaultValue: 'Enter your student ID and password.' })
          : t('auth.needBoth', { defaultValue: 'Enter your email and password.' }),
      });
      return;
    }
    setBusy(true);
    try {
      const signedIn = mode === 'student'
        ? await loginStudent(identifier, password, { remember })
        : await login(identifier, password, { remember });
      if (signedIn?.mfaRequired) {
        setMfaChallenge(signedIn);
        setMfaCode('');
        return;
      }
      toast.success(t('auth.welcome', { defaultValue: 'Welcome back' }));
      navigate(location.state?.from || signedIn?.dashboardRoute || from, { replace: true });
    } catch (err) {
      const status = err.status;
      if (status === 403) {
        setError({ status, message: err.message || t('auth.notActivated', { defaultValue: 'This account is not activated yet. Ask your school administrator to activate it.' }) });
      } else if (status === 401) {
        setError({
          status,
          message: mode === 'student'
            ? t('auth.badStudentCredentials', { defaultValue: 'Invalid student ID or password. Your first password is your student ID.' })
            : t('auth.badCredentials', { defaultValue: 'Invalid email or password.' }),
        });
      } else if (status === 429) {
        setError({ status, message: t('auth.tooMany', { defaultValue: 'Too many attempts. Please wait a minute and try again.' }) });
      } else {
        setError({ status, message: err.message });
      }
    } finally { setBusy(false); }
  };

  /** Drops this browser's session so a different account can sign in here. */
  const switchAccount = async () => {
    await logout();
    setPassword('');
    setError(null);
  };

  const renderFormFields = (brandedSubmit = false) => (
    <form onSubmit={submit} noValidate className="login-form">
      {mfaChallenge ? (
        <>
          <div className="login-field">
            <label className="form-label" htmlFor="l-mfa">
              {t('auth.mfaCode', { defaultValue: 'Two-Factor Verification Code' })}
            </label>
            <div className="login-input">
              <ShieldCheck size={16} />
              <input
                id="l-mfa" type="text" inputMode="numeric" maxLength={6} autoFocus
                value={mfaCode} onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456" required
              />
            </div>
            <div className="form-text small">
              {t('auth.mfaHint', { defaultValue: 'Open your authenticator app and enter the 6-digit code to finish signing in.' })}
            </div>
          </div>
          <button
            type="submit"
            className={`login-submit ${brandedSubmit ? 'school-login-submit' : ''}`}
            disabled={busy}
          >
            {busy
              ? <><Loader2 size={17} className="animate-spin" /> {t('common.loading', { defaultValue: 'Verifying…' })}</>
              : <><ShieldCheck size={17} /> {t('auth.verifyCode', { defaultValue: 'Verify & Sign in' })}</>}
          </button>
          <button
            type="button" className="btn btn-sm btn-outline-secondary w-100 mt-2"
            onClick={() => { setMfaChallenge(null); setMfaCode(''); setError(null); }}
          >
            {t('common.back', { defaultValue: 'Use a different account' })}
          </button>
        </>
      ) : (
        <>
          {mode === 'staff' ? (
            <div className="login-field">
              <label className="form-label" htmlFor="l-email">{t('auth.email', { defaultValue: 'Email Address' })}</label>
              <div className="login-input">
                <Mail size={16} />
                <input
                  id="l-email" type="email" value={email} autoComplete="username"
                  onChange={(e) => setEmail(e.target.value)} placeholder="name@school.edu" required
                />
              </div>
            </div>
          ) : (
            <div className="login-field">
              <label className="form-label" htmlFor="l-student-id">{t('auth.studentId', { defaultValue: 'Student ID' })}</label>
              <div className="login-input">
                <GraduationCap size={16} />
                <input
                  id="l-student-id" type="text" value={studentId} autoComplete="username"
                  onChange={(e) => setStudentId(e.target.value)} placeholder="e.g. AQ260001" required
                />
              </div>
              <div className="form-text small">
                {t('auth.studentIdHint', { defaultValue: 'Use the ID printed on your student card. Your first password is the same ID.' })}
              </div>
            </div>
          )}

          <div className="login-field">
            <label className="form-label" htmlFor="l-password">{t('auth.password', { defaultValue: 'Password' })}</label>
            <div className="login-input">
              <LockKeyhole size={16} />
              <input
                id="l-password" type={show ? 'text' : 'password'} value={password}
                autoComplete="current-password" onChange={(e) => setPassword(e.target.value)} required
              />
              <button
                type="button" className="reveal" onClick={() => setShow((s) => !s)}
                aria-label={show ? t('login.hidePassword', { defaultValue: 'Hide password' }) : t('login.showPassword', { defaultValue: 'Show password' })}
              >
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          {brandedSubmit ? (
            <div className="d-flex justify-content-between align-items-center small my-1">
              <label className="d-inline-flex align-items-center gap-2 mb-0" style={{ cursor: 'pointer' }}>
                <input className="form-check-input mt-0" type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
                <span className="text-muted">Remember me</span>
              </label>
              <button
                type="button"
                className="btn btn-link btn-sm p-0 text-decoration-none school-accent-text fw-medium"
                onClick={() => setForgotOpen((v) => !v)}
              >
                Forgot Password?
              </button>
            </div>
          ) : (
            <label className="login-remember">
              <input
                className="form-check-input" type="checkbox" checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
              />
              <span>
                {t('auth.rememberMe', { defaultValue: 'Keep me signed in on this computer' })}
                <em>{t('auth.rememberMeHint', { defaultValue: 'Unchecked: only this tab stays signed in, so another tab can open a different account.' })}</em>
              </span>
            </label>
          )}

          {forgotOpen ? (
            <div className="alert alert-light border small py-2 mb-1">
              Ask your school administrator to reset or issue a temporary password from <strong>Users</strong>.
            </div>
          ) : null}

          <button
            type="submit"
            className={`login-submit ${brandedSubmit ? 'school-login-submit rounded-3' : ''}`}
            disabled={busy}
          >
            {busy
              ? <><Loader2 size={17} className="animate-spin" /> {t('common.loading', { defaultValue: 'Signing in…' })}</>
              : brandedSubmit
                ? <><span>{t('auth.signIn', { defaultValue: 'Sign In' })}</span> <ArrowRight size={17} /></>
                : <><LogIn size={17} /> {t('auth.signIn', { defaultValue: 'Sign in' })}</>}
          </button>
        </>
      )}
    </form>
  );

  // ── SCHOOL SUBDOMAIN MOCKUP-MATCHED PORTAL LOGIN VIEW ─────────────────────
  if (isSchoolHost && school) {
    const hp = website?.homepage || {};
    const motto = hp.motto || 'Learn • Excel • Lead';
    const banner = hp.bannerUrl || school.banner_url || '';
    const parentDisabled = capabilities?.parentPortal === false;

    return (
      <div className="school-login-shell min-vh-100 d-flex flex-column justify-content-between position-relative overflow-hidden">
        {banner ? (
          <div className="school-login-backdrop" style={{ backgroundImage: `url("${banner}")` }} aria-hidden="true" />
        ) : null}
        <div className="school-login-wash" aria-hidden="true" />

        <div className="container position-relative py-4 py-lg-5 flex-grow-1 d-flex flex-column align-items-center justify-content-center" style={{ zIndex: 2 }}>
          {/* Crest + School Name + Motto Header */}
          <div className="text-center mb-3">
            <div className="d-inline-flex mb-2">
              <SchoolCrest school={school} size={68} />
            </div>
            <h1 className="h4 fw-bold mb-1 text-dark">{school.school_name}</h1>
            <div className="fst-italic fw-semibold small" style={{ color: 'var(--school-primary, #0f4ea3)' }}>
              {motto}
            </div>
          </div>

          {/* Centered White Card */}
          <div className="school-login-card bg-white rounded-4 shadow-lg border p-4 p-sm-4 w-100" style={{ maxWidth: 430 }}>
            <div className="text-center mb-3">
              <h2 className="h4 fw-bold mb-1" style={{ color: 'var(--school-secondary, #0a2b5c)' }}>
                {PORTAL_META[portalRole]?.title || 'Welcome Back!'}
              </h2>
              <p className="small text-muted mb-0">
                {PORTAL_META[portalRole]?.subtitle || 'Sign in to your account to continue'}
              </p>
            </div>

            {error ? (
              <div className={`login-alert ${error.status === 403 ? 'warn' : 'danger'} mb-3`} role="alert">
                <ShieldAlert size={17} className="flex-shrink-0" />
                <div className="small">{error.message}</div>
              </div>
            ) : null}

            {renderFormFields(true)}

            {isAuthenticated ? (
              <div className="login-alert info mt-3">
                <CheckCircle2 size={17} className="flex-shrink-0" />
                <div className="small">
                  Signed in as <b>{profile?.fullName || profile?.email}</b>.{' '}
                  <Link to={location.state?.from || profile?.dashboardRoute || '/dashboard'} className="login-inline-link">
                    Open dashboard →
                  </Link>{' '}
                  <button type="button" className="login-inline-link border-0 bg-transparent p-0" onClick={switchAccount}>
                    Switch account
                  </button>
                </div>
              </div>
            ) : null}

            {/* Divider */}
            <div className="d-flex align-items-center gap-2 my-3">
              <div className="flex-grow-1 border-top" />
              <span className="small text-muted fw-semibold">OR</span>
              <div className="flex-grow-1 border-top" />
            </div>

            {/* Quick-Switch Portal Tiles */}
            <div className="row g-2 mb-2">
              <div className="col-4">
                <Link
                  to="/student/login"
                  className={`school-portal-chip chip-blue d-flex align-items-center justify-content-center gap-1 rounded-3 p-2 text-decoration-none small fw-semibold ${portalRole === 'student' ? 'active-chip' : ''}`}
                >
                  <GraduationCap size={14} /> <span>Student</span>
                </Link>
              </div>
              <div className="col-4">
                {parentDisabled ? (
                  <span className="school-portal-chip chip-muted d-flex align-items-center justify-content-center gap-1 rounded-3 p-2 small fw-semibold opacity-50">
                    <Users size={14} /> <span>Parent</span>
                  </span>
                ) : (
                  <Link
                    to="/parent/login"
                    className={`school-portal-chip chip-green d-flex align-items-center justify-content-center gap-1 rounded-3 p-2 text-decoration-none small fw-semibold ${portalRole === 'parent' ? 'active-chip' : ''}`}
                  >
                    <Users size={14} /> <span>Parent</span>
                  </Link>
                )}
              </div>
              <div className="col-4">
                <Link
                  to="/teacher/login"
                  className={`school-portal-chip chip-purple d-flex align-items-center justify-content-center gap-1 rounded-3 p-2 text-decoration-none small fw-semibold ${portalRole === 'teacher' ? 'active-chip' : ''}`}
                >
                  <ShieldCheck size={14} /> <span>Teacher</span>
                </Link>
              </div>
              <div className="col-12">
                <Link
                  to="/admin/login"
                  className={`school-portal-chip chip-slate d-flex align-items-center justify-content-center gap-2 rounded-3 p-2 text-decoration-none small fw-semibold ${portalRole === 'admin' ? 'active-chip' : ''}`}
                >
                  <ShieldCheck size={14} /> <span>Admin & Staff Portal</span>
                </Link>
              </div>
            </div>

            <div className="text-center mt-3 small text-muted">
              Don&apos;t have an account? Contact the school administration.
            </div>
          </div>

          <div className="mt-3">
            <Link to={tenantMode === 'portal_only' ? '/portals' : '/'} className="btn btn-sm btn-light border rounded-pill px-3 shadow-xs d-inline-flex align-items-center gap-1">
              <ArrowLeft size={13} /> {tenantMode === 'portal_only' ? 'All Portals' : 'Back to School Website'}
            </Link>
          </div>
        </div>

        {/* Bottom Curved Gold & Deep Secondary Motto Wave */}
        <div className="school-login-bottom-wave position-relative text-center text-white pb-3 pt-4" style={{ zIndex: 2 }}>
          <svg className="school-login-wave-svg" viewBox="0 0 1440 90" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0,38 C420,90 960,-10 1440,52 L1440,90 L0,90 Z" fill="var(--school-accent, #38bdf8)" />
            <path d="M0,48 C420,95 960,2 1440,62 L1440,90 L0,90 Z" fill="var(--school-secondary, #0a2b5c)" />
          </svg>
          <div className="position-relative" style={{ zIndex: 2 }}>
            <div className="fst-italic fw-semibold fs-6" style={{ color: 'var(--school-accent, #38bdf8)' }}>
              {hp.loginWaveTagline || 'Building a Brighter Future'}
            </div>
            <div className="small text-white-50">Together</div>
          </div>
        </div>
      </div>
    );
  }

  // ── ROOT PLATFORM LOGIN VIEW (emadaaris.jsomtech.com) ────────────────────
  return (
    <section className="login-page">
      <div className="login-card">
        <aside className="login-hero">
          <div className="login-hero-top">
            <BrandLogo tile className="login-hero-logo" />
            <div className="login-eyebrow">E-MADAARIS</div>
            <h2 className="login-hero-title">
              {t('login.heroTitle', { defaultValue: 'One secure workspace for your whole school.' })}
            </h2>
            <p className="login-hero-copy">
              {t('login.heroCopy', {
                defaultValue: 'Students, staff, parents, attendance, results and fees — connected in one tenant-isolated platform.',
              })}
            </p>
            <ul className="login-points">
              <li><ShieldCheck size={17} /> {t('login.pointIsolation', { defaultValue: 'Every school’s data stays fully separate' })}</li>
              <li><Users size={17} /> {t('login.pointPortals', { defaultValue: 'Portal accounts for staff, students and parents' })}</li>
              <li><BarChart3 size={17} /> {t('login.pointInsight', { defaultValue: 'Attendance, results and fees in one place' })}</li>
            </ul>
          </div>
          <div className="login-hero-foot">
            <CheckCircle2 size={15} />
            {t('login.heroFoot', { defaultValue: 'Safe sign-in · Role-aware access · Recoverable data' })}
          </div>
        </aside>

        <div className="login-panel">
          <div className="login-panel-head">
            <div className="login-badge">{PORTAL_META[portalRole]?.badge || t('login.secureBadge', { defaultValue: 'Secure sign-in' })}</div>
            <h1>{PORTAL_META[portalRole]?.title || t('auth.loginTitle', { defaultValue: 'Welcome back' })}</h1>
            <p>{t('auth.loginSubtitle', { defaultValue: 'Sign in with the account your school created for you.' })}</p>
          </div>

          <div className="login-tabs" role="tablist" aria-label={t('auth.loginMode', { defaultValue: 'Sign-in type' })}>
            <button
              type="button" role="tab" aria-selected={mode === 'staff'}
              className={mode === 'staff' ? 'active' : ''}
              onClick={() => { setMode('staff'); setMfaChallenge(null); setMfaCode(''); setError(null); }}
            >
              <Mail size={15} /> {t('auth.modeStaff', { defaultValue: 'Staff & parents' })}
            </button>
            <button
              type="button" role="tab" aria-selected={mode === 'student'}
              className={mode === 'student' ? 'active' : ''}
              onClick={() => { setMode('student'); setMfaChallenge(null); setMfaCode(''); setError(null); }}
            >
              <GraduationCap size={16} /> {t('auth.modeStudent', { defaultValue: 'Student' })}
            </button>
          </div>

          {error ? (
            <div className={`login-alert ${error.status === 403 ? 'warn' : 'danger'}`} role="alert">
              <ShieldAlert size={17} className="flex-shrink-0" />
              <div className="small">
                <div>{error.message}</div>
                {error.status === 403 ? (
                  <div className="mt-1 opacity-75">
                    {t('auth.inactiveHint', { defaultValue: 'Ask your school administrator to activate the account — once it is active you can sign in here with the password they give you.' })}
                  </div>
                ) : null}
                {error.status === 401 ? (
                  <div className="mt-1 opacity-75">
                    {t('auth.forgotHint', { defaultValue: 'Forgot your password? Ask your school administrator — they can hand you a temporary password from the Users page.' })}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {renderFormFields(false)}

          {isAuthenticated ? (
            <div className="login-alert info mt-3">
              <CheckCircle2 size={17} className="flex-shrink-0" />
              <div className="small">
                {t('auth.alreadySignedIn', { defaultValue: 'You are already signed in as' })} <b>{profile?.fullName || profile?.email}</b>{t('auth.inThisTab', { defaultValue: ' in this tab' })}.{' '}
                <Link to={location.state?.from || profile?.dashboardRoute || '/dashboard'} className="login-inline-link">
                  {t('public.openDashboard', { defaultValue: 'Open dashboard' })} →
                </Link>{' '}
                {profile?.school?.canonicalOrigin ? (
                  <a href={`${profile.school.canonicalOrigin}/portals`} className="login-inline-link d-inline-flex align-items-center gap-1 ms-1">
                    Open {profile.school.school_name} portal <ExternalLink size={12} />
                  </a>
                ) : null}{' '}
                <button type="button" className="login-inline-link border-0 bg-transparent p-0" onClick={switchAccount}>
                  {t('auth.useAnotherAccount', { defaultValue: 'or sign in as another account' })}
                </button>
              </div>
            </div>
          ) : null}

          <div className="login-meta">
            {t('login.studentNote', { defaultValue: 'Students sign in with their Student ID; the first password is the same ID. Staff and parents use the email account their school created.' })}
          </div>

          <p className="login-terms">
            {t('login.termsNote', { defaultValue: 'By signing in you accept the' })}{' '}
            <Link to="/terms">{t('public.terms', { defaultValue: 'terms of service' })}</Link>{' '}
            {t('register.and', { defaultValue: 'and' })}{' '}
            <Link to="/privacy">{t('public.privacy', { defaultValue: 'privacy policy' })}</Link>.
          </p>
        </div>
      </div>
    </section>
  );
}
