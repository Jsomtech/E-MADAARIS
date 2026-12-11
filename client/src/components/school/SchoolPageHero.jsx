/**
 * Shared executive hero banner for public school sub-pages
 * (/about, /academics, /admissions, /news, /gallery, /contact).
 */
import { Link } from 'react-router-dom';
import { Home } from 'lucide-react';

export default function SchoolPageHero({
  eyebrow,
  icon: Icon,
  title,
  subtitle,
  breadcrumb,
  chips = [],
  actions = null,
}) {
  return (
    <section className="school-page-hero position-relative overflow-hidden pt-4 pb-5">
      <div
        aria-hidden="true"
        className="position-absolute rounded-circle"
        style={{
          width: 340,
          height: 340,
          right: -90,
          top: -150,
          border: '1px solid rgba(255,255,255,0.12)',
          boxShadow: '0 0 0 64px rgba(255,255,255,0.03)',
          pointerEvents: 'none',
        }}
      />
      <div
        aria-hidden="true"
        className="position-absolute rounded-circle"
        style={{
          width: 220,
          height: 220,
          left: -70,
          bottom: -100,
          background: 'radial-gradient(circle, rgba(255,255,255,0.12) 0%, transparent 70%)',
          pointerEvents: 'none',
        }}
      />

      <div className="container position-relative pb-3" style={{ zIndex: 3 }}>
        {breadcrumb && (
          <nav aria-label="Breadcrumb" className="d-flex align-items-center gap-2 small mb-3" style={{ color: 'rgba(255,255,255,0.78)' }}>
            <Link to="/" className="text-decoration-none d-inline-flex align-items-center gap-1" style={{ color: 'rgba(255,255,255,0.88)' }}>
              <Home size={13} />
              <span>Home</span>
            </Link>
            <span>›</span>
            <span className="fw-semibold text-white">{breadcrumb}</span>
          </nav>
        )}

        <div className="row align-items-center g-4">
          <div className={actions ? 'col-lg-8' : 'col-lg-10'}>
            {eyebrow && (
              <div className="school-eyebrow-pill mb-3">
                {Icon && <Icon size={14} style={{ color: 'var(--school-accent, #38bdf8)' }} />}
                <span>{eyebrow}</span>
              </div>
            )}

            <h1 className="display-6 fw-bold mb-2 lh-sm" style={{ color: '#ffffff' }}>
              {title}
            </h1>

            {subtitle && (
              <p className="mb-0" style={{ color: 'rgba(255, 255, 255, 0.88)', maxWidth: 740, fontSize: '1.05rem', lineHeight: 1.65 }}>
                {subtitle}
              </p>
            )}

            {chips.length > 0 && (
              <div className="d-flex flex-wrap gap-2 mt-3">
                {chips.map((c, idx) => (
                  <span
                    key={idx}
                    className="badge rounded-pill fw-semibold px-3 py-2 d-inline-flex align-items-center gap-2"
                    style={{
                      background: 'rgba(255, 255, 255, 0.14)',
                      border: '1px solid rgba(255, 255, 255, 0.24)',
                      color: '#ffffff',
                      fontSize: 12,
                    }}
                  >
                    {c.icon ? <c.icon size={13} style={{ color: 'var(--school-accent, #38bdf8)' }} /> : null}
                    <span>{c.label}</span>
                  </span>
                ))}
              </div>
            )}
          </div>

          {actions && (
            <div className="col-lg-4 d-flex flex-wrap justify-content-lg-end gap-2">
              {actions}
            </div>
          )}
        </div>
      </div>

      <svg className="school-page-hero-wave" viewBox="0 0 1440 60" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0,24 C420,62 1020,0 1440,34 L1440,60 L0,60 Z" fill="#f8fafc" />
      </svg>
    </section>
  );
}
