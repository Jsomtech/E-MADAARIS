import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useAuth } from './context/AuthContext.jsx';
import { useTenant } from './context/TenantContext.jsx';
import PublicLayout from './components/layout/PublicLayout.jsx';
import SchoolSiteLayout from './components/layout/SchoolSiteLayout.jsx';
import RoleLayout from './components/layout/RoleLayout.jsx';
import { RequireAuth, RequirePlatform, RequireSchool } from './components/RouteGuards.jsx';
import { Spinner } from './components/ui/Basics.jsx';
import BrandLogo from './components/brand/BrandLogo.jsx';
import { useSchoolBranding } from './utils/schoolBranding.js';
import ModulePage from './pages/ModulePage.jsx';
import SchoolSectionPage from './pages/school/SchoolSectionPage.jsx';
import PlatformSectionPage from './pages/platform/PlatformSectionPage.jsx';

const Home = lazy(() => import('./pages/public/Home.jsx'));
const Features = lazy(() => import('./pages/public/Features.jsx'));
const Pricing = lazy(() => import('./pages/public/Pricing.jsx'));
const About = lazy(() => import('./pages/public/About.jsx'));
const Contact = lazy(() => import('./pages/public/Contact.jsx'));
const Faq = lazy(() => import('./pages/public/Faq.jsx'));
const Terms = lazy(() => import('./pages/public/Terms.jsx'));
const Privacy = lazy(() => import('./pages/public/Privacy.jsx'));
const Verify = lazy(() => import('./pages/public/Verify.jsx'));

const Login = lazy(() => import('./pages/auth/Login.jsx'));
const ResetPassword = lazy(() => import('./pages/auth/ResetPassword.jsx'));
const AcceptInvite = lazy(() => import('./pages/auth/AcceptInvite.jsx'));
const ConfirmEmail = lazy(() => import('./pages/auth/ConfirmEmail.jsx'));

const SchoolHome = lazy(() => import('./pages/schoolPublic/SchoolHome.jsx'));
const SchoolAbout = lazy(() => import('./pages/schoolPublic/SchoolAbout.jsx'));
const SchoolAcademics = lazy(() => import('./pages/schoolPublic/SchoolAcademics.jsx'));
const SchoolAdmissions = lazy(() => import('./pages/schoolPublic/SchoolAdmissions.jsx'));
const SchoolNews = lazy(() => import('./pages/schoolPublic/SchoolNews.jsx'));
const SchoolGallery = lazy(() => import('./pages/schoolPublic/SchoolGallery.jsx'));
const SchoolContact = lazy(() => import('./pages/schoolPublic/SchoolContact.jsx'));
const SchoolPortals = lazy(() => import('./pages/schoolPublic/SchoolPortals.jsx'));
const SchoolMaintenance = lazy(() => import('./pages/schoolPublic/SchoolMaintenance.jsx'));
const TenantNotFound = lazy(() => import('./pages/schoolPublic/TenantNotFound.jsx'));

const AccountPage = lazy(() => import('./pages/AccountPage.jsx'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage.jsx'));
const NotFound = lazy(() => import('./pages/NotFound.jsx'));

const PlatformSuperAdminDashboard = lazy(() => import('./pages/dashboards/PlatformSuperAdminDashboard.jsx'));
const PlatformSupportDashboard = lazy(() => import('./pages/dashboards/PlatformSupportDashboard.jsx'));
const SchoolAdminDashboard = lazy(() => import('./pages/dashboards/SchoolAdminDashboard.jsx'));
const PrincipalDashboard = lazy(() => import('./pages/dashboards/PrincipalDashboard.jsx'));
const VicePrincipalDashboard = lazy(() => import('./pages/dashboards/VicePrincipalDashboard.jsx'));
const RegistrarDashboard = lazy(() => import('./pages/dashboards/RegistrarDashboard.jsx'));
const TeacherDashboard = lazy(() => import('./pages/dashboards/TeacherDashboard.jsx'));
const AccountantDashboard = lazy(() => import('./pages/dashboards/AccountantDashboard.jsx'));
const ExamOfficerDashboard = lazy(() => import('./pages/dashboards/ExamOfficerDashboard.jsx'));
const InvigilatorDashboard = lazy(() => import('./pages/dashboards/InvigilatorDashboard.jsx'));
const StudentDashboard = lazy(() => import('./pages/dashboards/StudentDashboard.jsx'));
const ParentDashboard = lazy(() => import('./pages/dashboards/ParentDashboard.jsx'));
const StaffDashboard = lazy(() => import('./pages/dashboards/StaffDashboard.jsx'));

const LibrarianDashboard = lazy(() => import('./pages/dashboards/LibrarianDashboard.jsx'));
const HrDashboard = lazy(() => import('./pages/dashboards/HrDashboard.jsx'));
const ReceptionDashboard = lazy(() => import('./pages/dashboards/ReceptionDashboard.jsx'));
const DisciplineDashboard = lazy(() => import('./pages/dashboards/DisciplineDashboard.jsx'));
const TransportDashboard = lazy(() => import('./pages/dashboards/TransportDashboard.jsx'));
const LabDashboard = lazy(() => import('./pages/dashboards/LabDashboard.jsx'));

const STAFF_DASHBOARDS = {
  librarian: LibrarianDashboard, hr: HrDashboard, reception: ReceptionDashboard,
  discipline: DisciplineDashboard, transport: TransportDashboard, lab: LabDashboard,
};

/** Signed-in users land on the dashboard their primary role owns. */
function DashboardRedirect() {
  const { profile } = useAuth();
  return <Navigate to={profile?.dashboardRoute || '/login'} replace />;
}

function StaffRoleDashboard() {
  const { section } = useParams();
  const Page = STAFF_DASHBOARDS[section];
  return Page ? <Page /> : <NotFound />;
}

function BrandedSplash({ school = null }) {
  const name = school?.school_name || 'E-MADAARIS';
  const slogan = school?.slogan || '';
  return (
    <div className="min-vh-100 d-flex flex-column align-items-center justify-content-center p-4 text-center">
      <div className="mb-3">
        <BrandLogo school={school} tile />
      </div>
      <div className="fw-bold text-dark mb-1">{name}</div>
      {slogan ? <div className="small text-muted mb-2">{slogan}</div> : null}
      <Spinner label="Loading workspace…" />
    </div>
  );
}

/** Keeps document title, favicon, PWA manifest, theme-color, and CSS brand variables synchronized for signed-in school accounts. */
function AuthenticatedBrandSync() {
  const branding = useSchoolBranding();
  const { mode: tenantMode } = useTenant();
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const manifestEl = document.head.querySelector('link[rel="manifest"]');
    const iconEl = document.head.querySelector('link[rel="icon"]');
    const touchEl = document.head.querySelector('link[rel="apple-touch-icon"]');
    const metaTheme = document.head.querySelector('meta[name="theme-color"]');
    const appleTitle = document.head.querySelector('meta[name="apple-mobile-web-app-title"]');

    const setManifestHref = (nextHref) => {
      if (!manifestEl) {
        const created = document.createElement('link');
        created.setAttribute('rel', 'manifest');
        created.setAttribute('href', nextHref);
        document.head.appendChild(created);
        return;
      }
      if (manifestEl.getAttribute('href') === nextHref) return;
      const replacement = manifestEl.cloneNode(true);
      replacement.setAttribute('href', nextHref);
      manifestEl.replaceWith(replacement);
    };

    if (branding.isSchool && branding.school?.id) {
      root.style.setProperty('--school-primary', branding.primaryColor);
      root.style.setProperty('--school-secondary', branding.secondaryColor);
      root.style.setProperty('--school-accent', branding.accentColor);
      root.style.setProperty('--school-primary-ink', branding.primaryInk);
      root.style.setProperty('--school-accent-ink', branding.accentInk);
      document.title = `${branding.shortName} Portal`;
      if (metaTheme) metaTheme.setAttribute('content', branding.primaryColor);
      if (appleTitle) appleTitle.setAttribute('content', branding.shortName);
      if (iconEl && branding.faviconUrl) iconEl.setAttribute('href', branding.faviconUrl);
      if (touchEl) touchEl.setAttribute('href', branding.school.favicon_url || branding.school.logo_url || '/apple-touch-icon.png');
      const devSub = import.meta.env.DEV ? (sessionStorage.getItem('emadaaris.devTenant') || '') : '';
      const ver = encodeURIComponent([
        branding.school.id,
        branding.faviconUrl || '',
        branding.logoUrl || '',
        branding.primaryColor,
        branding.name,
      ].join(':'));
      setManifestHref(
        `/api/v1/public/site/manifest.webmanifest?s=${encodeURIComponent(branding.school.id)}&v=${ver}${devSub ? `&__tenant=${encodeURIComponent(devSub)}` : ''}`,
      );
    } else if (tenantMode === 'platform') {
      setManifestHref('/api/v1/public/site/manifest.webmanifest');
    }
  }, [
    tenantMode,
    branding.isSchool,
    branding.school,
    branding.name,
    branding.shortName,
    branding.primaryColor,
    branding.secondaryColor,
    branding.accentColor,
    branding.primaryInk,
    branding.accentInk,
    branding.faviconUrl,
    branding.logoUrl,
  ]);
  return null;
}

export default function App() {
  const { profile } = useAuth();
  const { mode: tenantMode, loading: tenantLoading, school } = useTenant();
  // A new sign-in (different user or school) must remount the whole tree so no
  // component state from the previous tenant survives in this tab.
  const sessionScope = `${tenantMode}:${school?.id || 'platform'}:${profile?.school?.id || 'anon'}:${profile?.userId || profile?.email || ''}`;

  if (tenantLoading) {
    return <BrandedSplash school={school || profile?.school} />;
  }

  if (tenantMode === 'unknown' || tenantMode === 'reserved') {
    return (
      <Suspense fallback={<BrandedSplash />}>
        <TenantNotFound />
      </Suspense>
    );
  }

  if (tenantMode === 'maintenance' || tenantMode === 'suspended') {
    return (
      <Suspense fallback={<BrandedSplash school={school} />}>
        <SchoolMaintenance />
      </Suspense>
    );
  }

  return (
    <Suspense key={sessionScope} fallback={<BrandedSplash school={school || profile?.school} />}>
      <AuthenticatedBrandSync />
      <Routes>
        {tenantMode === 'school' ? (
          <>
            {/* ── School Public Website ──────────────────────── */}
            <Route element={<SchoolSiteLayout />}>
              <Route index element={<SchoolHome />} />
              <Route path="about" element={<SchoolAbout />} />
              <Route path="academics" element={<SchoolAcademics />} />
              <Route path="admissions" element={<SchoolAdmissions />} />
              <Route path="news" element={<SchoolNews />} />
              <Route path="gallery" element={<SchoolGallery />} />
              <Route path="contact" element={<SchoolContact />} />
              <Route path="verify" element={<Verify />} />
              <Route path="verify/:kind/:value" element={<Verify />} />
            </Route>
            <Route path="portals" element={<SchoolPortals />} />
            <Route path="login" element={<Login />} />
            <Route path="student/login" element={<Login portalRole="student" />} />
            <Route path="parent/login" element={<Login portalRole="parent" />} />
            <Route path="teacher/login" element={<Login portalRole="teacher" />} />
            <Route path="staff/login" element={<Login portalRole="staff" />} />
            <Route path="admin/login" element={<Login portalRole="admin" />} />
            <Route path="auth/reset-password" element={<ResetPassword />} />
            <Route path="auth/accept-invite" element={<AcceptInvite />} />
            <Route path="auth/confirm-email" element={<ConfirmEmail />} />
          </>
        ) : tenantMode === 'portal_only' ? (
          <>
            <Route index element={<SchoolPortals />} />
            <Route path="portals" element={<SchoolPortals />} />
            <Route path="login" element={<Login />} />
            <Route path="student/login" element={<Login portalRole="student" />} />
            <Route path="parent/login" element={<Login portalRole="parent" />} />
            <Route path="teacher/login" element={<Login portalRole="teacher" />} />
            <Route path="staff/login" element={<Login portalRole="staff" />} />
            <Route path="admin/login" element={<Login portalRole="admin" />} />
            <Route path="auth/reset-password" element={<ResetPassword />} />
            <Route path="auth/accept-invite" element={<AcceptInvite />} />
            <Route path="auth/confirm-email" element={<ConfirmEmail />} />
          </>
        ) : (
          /* ── Root Platform Marketing Site ──────────────────── */
          <Route element={<PublicLayout />}>
            <Route index element={<Home />} />
            <Route path="features" element={<Features />} />
            <Route path="pricing" element={<Pricing />} />
            <Route path="about" element={<About />} />
            <Route path="contact" element={<Contact />} />
            <Route path="faq" element={<Faq />} />
            <Route path="terms" element={<Terms />} />
            <Route path="privacy" element={<Privacy />} />
            <Route path="verify" element={<Verify />} />
            <Route path="verify/:kind/:value" element={<Verify />} />
            <Route path="login" element={<Login />} />
            <Route path="student/login" element={<Login portalRole="student" />} />
            <Route path="parent/login" element={<Login portalRole="parent" />} />
            <Route path="teacher/login" element={<Login portalRole="teacher" />} />
            <Route path="staff/login" element={<Login portalRole="staff" />} />
            <Route path="admin/login" element={<Login portalRole="admin" />} />
            <Route path="auth/reset-password" element={<ResetPassword />} />
            <Route path="auth/accept-invite" element={<AcceptInvite />} />
            <Route path="auth/confirm-email" element={<ConfirmEmail />} />
          </Route>
        )}

        {/* ── Authenticated application ─────────────────────────── */}
        <Route path="/" element={<RequireAuth><RoleLayout /></RequireAuth>}>
          <Route path="account" element={<AccountPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="dashboard" element={<DashboardRedirect />} />

          <Route path="super-admin" element={<RequirePlatform><PlatformSuperAdminDashboard /></RequirePlatform>} />
          <Route path="platform-support" element={<RequirePlatform><PlatformSupportDashboard /></RequirePlatform>} />
          <Route path="platform/*" element={<RequirePlatform><PlatformSectionPage /></RequirePlatform>} />

          <Route path="school-admin" element={<RequireSchool><SchoolAdminDashboard /></RequireSchool>} />
          <Route path="principal" element={<RequireSchool><PrincipalDashboard /></RequireSchool>} />
          <Route path="vice-principal" element={<RequireSchool><VicePrincipalDashboard /></RequireSchool>} />
          <Route path="registrar" element={<RequireSchool><RegistrarDashboard /></RequireSchool>} />
          <Route path="teacher" element={<RequireSchool><TeacherDashboard /></RequireSchool>} />
          <Route path="accountant" element={<RequireSchool><AccountantDashboard /></RequireSchool>} />
          <Route path="exam-officer" element={<RequireSchool><ExamOfficerDashboard /></RequireSchool>} />
          <Route path="invigilator" element={<RequireSchool><InvigilatorDashboard /></RequireSchool>} />
          <Route path="student" element={<RequireSchool><StudentDashboard /></RequireSchool>} />
          <Route path="parent" element={<RequireSchool><ParentDashboard /></RequireSchool>} />
          <Route path="staff" element={<RequireSchool><StaffDashboard /></RequireSchool>} />
          <Route path="staff/:section" element={<RequireSchool><StaffRoleDashboard /></RequireSchool>} />

          <Route path="school/:section" element={<RequireSchool><SchoolSectionPage /></RequireSchool>} />
          <Route path="m/:resource" element={<ModulePage />} />
        </Route>

        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}
