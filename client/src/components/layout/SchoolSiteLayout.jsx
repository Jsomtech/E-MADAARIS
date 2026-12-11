import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown, Facebook, Globe, GraduationCap, Languages, Linkedin, LogIn,
  Mail, MapPin, Menu, Phone, ShieldCheck, Twitter, Users, X, Youtube,
} from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { useAuth } from '../../context/AuthContext.jsx';

function SchoolCrest({ school, size = 44 }) {
  const [imgErr, setImgErr] = useState(false);
  const initials = (school?.short_name || school?.school_name || 'SC')
    .split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
  if (school?.logo_url && !imgErr) {
    return (
      <img
        src={school.logo_url}
        alt={school.school_name}
        width={size}
        height={size}
        onError={() => setImgErr(true)}
        style={{ width: size, height: size, objectFit: 'contain', borderRadius: 12 }}
        className="bg-white p-1 border flex-shrink-0 shadow-xs"
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="d-inline-flex align-items-center justify-content-center fw-bold flex-shrink-0 shadow-xs"
      style={{
        width: size, height: size, borderRadius: 12, fontSize: Math.round(size * 0.36),
        background: 'var(--school-primary, #0f4ea3)',
        color: 'var(--school-primary-ink, #ffffff)',
      }}
    >
      {initials || 'SC'}
    </span>
  );
}

export { SchoolCrest };

export default function SchoolSiteLayout() {
  const { i18n } = useTranslation();
  const { school, website, capabilities } = useTenant();
  const { isAuthenticated, profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [portalMenu, setPortalMenu] = useState(false);
  const dropRef = useRef(null);

  useEffect(() => {
    const close = (e) => {
      if (dropRef.current && !dropRef.current.contains(e.target)) setPortalMenu(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);

  const nav = website?.navigation || {};
  const contact = website?.contact_info || {};
  const theme = website?.theme || {};
  const hp = website?.homepage || {};
  const name = school?.school_name || 'School Portal';
  const shortName = school?.short_name || name;
  const motto = hp.motto || 'Learn • Excel • Lead';
  const social = contact.social || {};

  const links = [
    { to: '/', label: 'Home', end: true, show: true },
    { to: '/about', label: 'About Us', show: nav.showAbout !== false },
    { to: '/academics', label: 'Academics', show: nav.showAcademics !== false },
    { to: '/admissions', label: 'Admissions', show: nav.showAdmissions !== false },
    { to: '/news', label: 'News & Events', show: nav.showNews !== false },
    { to: '/gallery', label: 'Gallery', show: nav.showGallery !== false },
    { to: '/contact', label: 'Contact', show: nav.showContact !== false },
  ].filter((l) => l.show);

  const isSameSchoolSignedIn = isAuthenticated && profile?.school?.id === school?.id;
  const portalTarget = isSameSchoolSignedIn ? (profile?.dashboardRoute || '/dashboard') : '/portals';

  return (
    <div className="school-site-shell d-flex flex-column min-vh-100" style={{ fontFamily: 'var(--school-font, inherit)' }}>
      {/* Top School Utility Bar */}
      <div className="school-top-strip py-2 px-3 small">
        <div className="container d-flex flex-wrap justify-content-between align-items-center gap-2">
          <div className="d-flex flex-wrap align-items-center gap-3 gap-lg-4">
            {(contact.address || contact.locationLabel) ? (
              <span className="d-inline-flex align-items-center gap-1 opacity-90">
                <MapPin size={13} /> {contact.address || contact.locationLabel}
              </span>
            ) : null}
            {contact.phone ? (
              <span className="d-inline-flex align-items-center gap-1 opacity-90">
                <Phone size={13} /> {contact.phone}
              </span>
            ) : null}
            {contact.email ? (
              <span className="d-none d-sm-inline-flex align-items-center gap-1 opacity-90">
                <Mail size={13} /> {contact.email}
              </span>
            ) : null}
          </div>
          <div className="d-flex align-items-center gap-3">
            <div className="d-none d-md-flex align-items-center gap-2 opacity-90">
              {social.facebook ? <a href={social.facebook} target="_blank" rel="noreferrer" className="text-white" aria-label="Facebook"><Facebook size={13} /></a> : null}
              {social.x ? <a href={social.x} target="_blank" rel="noreferrer" className="text-white" aria-label="X"><Twitter size={13} /></a> : null}
              {social.youtube ? <a href={social.youtube} target="_blank" rel="noreferrer" className="text-white" aria-label="YouTube"><Youtube size={13} /></a> : null}
              {social.website ? <a href={social.website} target="_blank" rel="noreferrer" className="text-white" aria-label="Website"><Linkedin size={13} /></a> : null}
            </div>
            <button
              type="button"
              className="btn btn-sm btn-link text-white text-decoration-none p-0 d-inline-flex align-items-center gap-1 opacity-90"
              onClick={() => i18n.changeLanguage(i18n.language === 'so' ? 'en' : 'so')}
            >
              <Languages size={13} /> {String(i18n.language || 'en').toUpperCase()}
            </button>
          </div>
        </div>
      </div>

      {/* Main Sticky Header */}
      <header className="school-site-header sticky-top bg-white border-bottom shadow-xs">
        <div className="container py-2 py-lg-3 d-flex align-items-center justify-content-between gap-2">
          <Link to="/" className="d-flex align-items-center gap-2 text-decoration-none text-dark" onClick={() => setOpen(false)}>
            <SchoolCrest school={school} size={46} />
            <div className="lh-sm">
              <div className="fw-bold" style={{ fontSize: '1rem', maxWidth: 230, color: '#0f172a' }}>{name}</div>
              <div className="fst-italic fw-semibold" style={{ fontSize: 12, color: 'var(--school-primary, #0f4ea3)' }}>
                {motto}
              </div>
            </div>
          </Link>

          <nav className="d-none d-xl-flex align-items-center gap-1" aria-label="School navigation">
            {links.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `school-nav-link px-3 py-2 rounded-3 text-decoration-none small fw-semibold ${isActive ? 'active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          <div className="d-flex align-items-center gap-2 position-relative" ref={dropRef}>
            {nav.showPortals !== false ? (
              isSameSchoolSignedIn ? (
                <Link to={portalTarget} className="btn btn-sm school-btn-secondary d-inline-flex align-items-center gap-2 fw-semibold px-3 py-2 rounded-3 shadow-xs">
                  <LogIn size={15} /> Open Portal
                </Link>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setPortalMenu((v) => !v)}
                    className="btn btn-sm school-btn-secondary d-inline-flex align-items-center gap-2 fw-semibold px-3 py-2 rounded-3 shadow-xs"
                  >
                    <ShieldCheck size={15} />
                    <span>Portal Login</span>
                    <ChevronDown size={14} />
                  </button>
                  {portalMenu ? (
                    <div
                      className="dropdown-menu dropdown-menu-end show shadow-lg border rounded-4 p-2 mt-2 bg-white"
                      style={{ position: 'absolute', top: '100%', right: 0, minWidth: 256, zIndex: 1050 }}
                    >
                      <div className="px-2 py-1 small fw-bold text-uppercase" style={{ fontSize: 10.5, letterSpacing: '0.06em', color: '#64748b' }}>
                        Select Your Portal
                      </div>
                      <Link to="/student/login" onClick={() => setPortalMenu(false)} className="dropdown-item rounded-3 py-2 px-2 small d-flex align-items-center gap-2">
                        <span className="rounded-2 d-inline-flex align-items-center justify-content-center" style={{ width: 28, height: 28, background: '#eef2ff', color: '#4f46e5' }}>
                          <GraduationCap size={15} />
                        </span>
                        <span className="fw-semibold" style={{ color: '#0f172a' }}>Student Portal</span>
                      </Link>
                      {capabilities?.parentPortal !== false ? (
                        <Link to="/parent/login" onClick={() => setPortalMenu(false)} className="dropdown-item rounded-3 py-2 px-2 small d-flex align-items-center gap-2">
                          <span className="rounded-2 d-inline-flex align-items-center justify-content-center" style={{ width: 28, height: 28, background: '#ecfdf5', color: '#059669' }}>
                            <Users size={15} />
                          </span>
                          <span className="fw-semibold" style={{ color: '#0f172a' }}>Parent Portal</span>
                        </Link>
                      ) : null}
                      <Link to="/teacher/login" onClick={() => setPortalMenu(false)} className="dropdown-item rounded-3 py-2 px-2 small d-flex align-items-center gap-2">
                        <span className="rounded-2 d-inline-flex align-items-center justify-content-center" style={{ width: 28, height: 28, background: '#eff6ff', color: '#2563eb' }}>
                          <ShieldCheck size={15} />
                        </span>
                        <span className="fw-semibold" style={{ color: '#0f172a' }}>Teacher Portal</span>
                      </Link>
                      <Link to="/staff/login" onClick={() => setPortalMenu(false)} className="dropdown-item rounded-3 py-2 px-2 small d-flex align-items-center gap-2">
                        <span className="rounded-2 d-inline-flex align-items-center justify-content-center" style={{ width: 28, height: 28, background: '#fff7ed', color: '#d97706' }}>
                          <LogIn size={15} />
                        </span>
                        <span className="fw-semibold" style={{ color: '#0f172a' }}>Staff Portal</span>
                      </Link>
                      <Link to="/admin/login" onClick={() => setPortalMenu(false)} className="dropdown-item rounded-3 py-2 px-2 small d-flex align-items-center gap-2">
                        <span className="rounded-2 d-inline-flex align-items-center justify-content-center" style={{ width: 28, height: 28, background: '#f1f5f9', color: '#0f172a' }}>
                          <ShieldCheck size={15} />
                        </span>
                        <span className="fw-semibold" style={{ color: '#0f172a' }}>School Administration</span>
                      </Link>
                      <hr className="dropdown-divider my-1" />
                      <Link to="/portals" onClick={() => setPortalMenu(false)} className="dropdown-item rounded-3 py-2 small text-center fw-bold school-accent-text">
                        All Portals Overview →
                      </Link>
                    </div>
                  ) : null}
                </>
              )
            ) : null}

            <button
              type="button"
              className="btn btn-light border btn-sm d-xl-none"
              aria-label="Toggle navigation"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {/* Mobile Drawer */}
        {open ? (
          <div className="d-xl-none border-top bg-white px-3 py-3">
            <div className="d-grid gap-1">
              {links.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) => `school-nav-link px-3 py-2 rounded-3 text-decoration-none small fw-semibold ${isActive ? 'active' : ''}`}
                >
                  {item.label}
                </NavLink>
              ))}
              {nav.showPortals !== false ? (
                <Link to={portalTarget} onClick={() => setOpen(false)} className="btn school-btn-secondary btn-sm mt-2">
                  <LogIn size={14} className="me-1" /> Student / Parent / Staff Portals
                </Link>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      <main className="flex-grow-1">
        <Outlet />
      </main>

      {/* Deep Curved School Footer */}
      <footer className="school-site-footer text-light pt-5 pb-4">
        <div className="container">
          <div className="row g-4 pb-4 border-bottom border-light border-opacity-15">
            <div className="col-lg-3">
              <div className="d-flex align-items-center gap-2 mb-2">
                <SchoolCrest school={school} size={46} />
                <div>
                  <div className="fw-bold text-white lh-sm">{shortName}</div>
                  <div className="small fst-italic" style={{ color: 'var(--school-accent, #38bdf8)' }}>{motto}</div>
                </div>
              </div>
              <p className="small text-white-50 mb-0 mt-2">
                {website?.about?.mission || school?.description || 'Dedicated to academic excellence and future-ready education.'}
              </p>
            </div>

            <div className="col-md-4 col-lg-3">
              <h6 className="fw-bold text-white mb-3">Quick Links</h6>
              <div className="d-flex flex-wrap gap-2 small">
                {links.map((l) => (
                  <Link key={l.to} to={l.to} className="text-white-50 text-decoration-none me-2">
                    {l.label}
                  </Link>
                ))}
              </div>
            </div>

            <div className="col-md-4 col-lg-3">
              <h6 className="fw-bold text-white mb-3">Contact Us</h6>
              <ul className="list-unstyled d-grid gap-2 small text-white-50 mb-0">
                {contact.address ? <li className="d-flex gap-2 align-items-start"><MapPin size={14} className="mt-1 flex-shrink-0" /> <span>{contact.address}</span></li> : null}
                {contact.phone ? <li className="d-flex gap-2 align-items-center"><Phone size={14} /> {contact.phone}</li> : null}
                {contact.email ? <li className="d-flex gap-2 align-items-center"><Mail size={14} /> {contact.email}</li> : null}
              </ul>
            </div>

            <div className="col-md-4 col-lg-3">
              <h6 className="fw-bold text-white mb-3">Follow Us</h6>
              <div className="d-flex flex-wrap gap-2">
                {Object.entries(social).filter(([, href]) => href).map(([platform, href]) => (
                  <a
                    key={platform}
                    href={href}
                    target="_blank"
                    rel="noreferrer"
                    className="school-social-pill d-inline-flex align-items-center justify-content-center text-decoration-none"
                    title={platform}
                    aria-label={platform}
                  >
                    <Globe size={15} />
                  </a>
                ))}
                {!Object.values(social).some(Boolean) ? (
                  <Link to="/contact" className="btn btn-sm btn-outline-light rounded-pill px-3">
                    Contact Office
                  </Link>
                ) : null}
              </div>
            </div>
          </div>

          <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 pt-3 small text-white-50">
            <div>{theme.footerText || `© ${new Date().getFullYear()} ${name}. All rights reserved.`}</div>
            {theme.showPoweredBy !== false ? (
              <div className="d-inline-flex align-items-center gap-1">
                Powered by{' '}
                <a href="https://emadaaris.jsomtech.com" target="_blank" rel="noreferrer" className="text-white text-decoration-none fw-semibold">
                  E-MADAARIS
                </a>
              </div>
            ) : null}
          </div>
        </div>
      </footer>
    </div>
  );
}
