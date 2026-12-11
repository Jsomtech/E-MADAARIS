/**
 * Shared visual primitives for the Student Portal suite.
 * Uses the active school's dynamic branding color via TenantContext while keeping
 * consistent rounded-4 surfaces, pastel sparkline KPI cards, SVG donuts, and pill tabs.
 */
import { Link } from 'react-router-dom';
import { Home } from 'lucide-react';
import { useSchoolBranding } from '../../utils/schoolBranding.js';
import BrandLogo from '../brand/BrandLogo.jsx';

export function useStudentBrand() {
  const b = useSchoolBranding();
  return {
    brandColor: b.primaryColor || '#2563eb',
    secondaryColor: b.secondaryColor || '#0a2b5c',
    accentColor: b.accentColor || '#38bdf8',
    school: b.school,
    schoolName: b.name,
    slogan: b.slogan,
    logoUrl: b.logoUrl,
  };
}

export function hexToRgba(hex, alpha = 1) {
  const clean = String(hex || '#2563eb').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '6').slice(0, 6);
  const int = Number.parseInt(full, 16);
  if (Number.isNaN(int)) return `rgba(37, 99, 235, ${alpha})`;
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
}

export function initialsOf(name) {
  return String(name || '?').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

export function Spark({ idPrefix, color, path }) {
  const gradId = `${idPrefix}-${String(color || '#2563eb').replace('#', '')}`;
  return (
    <svg className="adm-sparkline" viewBox="0 0 140 34" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.24" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${path} L140,34 L0,34 Z`} fill={`url(#${gradId})`} />
      <path d={path} fill="none" stroke={color} strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

export function StudentBreadcrumb({ current }) {
  const { school, isSchool, name, logoUrl, primaryColor } = useSchoolBranding();
  return (
    <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 no-print mb-1">
      <div className="ttm-breadcrumb small text-muted">
        <Link to="/student" className="text-decoration-none text-muted d-inline-flex align-items-center gap-1">
          <Home size={13} />
          <span>Dashboard</span>
        </Link>
        <span>›</span>
        <strong className="text-dark">{current}</strong>
      </div>
      {isSchool && (
        <div className="d-inline-flex align-items-center gap-1 px-2 py-1 rounded-pill bg-white border" style={{ fontSize: 11.5 }}>
          <BrandLogo school={school} logoUrl={logoUrl} tile style={{ width: 18, height: 18, borderRadius: 4 }} />
          <span className="fw-semibold text-truncate" style={{ color: primaryColor, maxWidth: 180 }}>{name}</span>
        </div>
      )}
    </div>
  );
}

export function StudentHeroBanner({
  icon: Icon,
  title,
  subtitle,
  badge,
  chips = [],
  actions = null,
  brandColor,
}) {
  return (
    <div
      className="rounded-4 border p-3 p-lg-4 position-relative overflow-hidden shadow-xs"
      style={{
        background: `linear-gradient(115deg, ${hexToRgba(brandColor, 0.11)} 0%, ${hexToRgba(brandColor, 0.04)} 52%, #ffffff 100%)`,
        borderColor: hexToRgba(brandColor, 0.2),
      }}
    >
      <div
        aria-hidden="true"
        className="position-absolute rounded-circle"
        style={{
          width: 240,
          height: 240,
          right: -70,
          top: -110,
          background: `radial-gradient(circle, ${hexToRgba(brandColor, 0.16)} 0%, transparent 70%)`,
          pointerEvents: 'none',
        }}
      />
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-3 position-relative" style={{ zIndex: 2 }}>
        <div className="d-flex align-items-center gap-3 min-width-0">
          {Icon && (
            <div
              className="rounded-4 d-inline-flex align-items-center justify-content-center flex-shrink-0 text-white shadow-sm"
              style={{
                width: 54,
                height: 54,
                background: `linear-gradient(135deg, ${brandColor}, ${hexToRgba(brandColor, 0.8)})`,
              }}
            >
              <Icon size={25} />
            </div>
          )}
          <div className="min-width-0">
            <div className="d-flex flex-wrap align-items-center gap-2 mb-1">
              <h1 className="h4 fw-bold mb-0 text-dark">{title}</h1>
              {badge && (
                <span
                  className="badge rounded-pill fw-semibold px-2 py-1"
                  style={{ background: hexToRgba(brandColor, 0.14), color: brandColor, fontSize: 11 }}
                >
                  {badge}
                </span>
              )}
            </div>
            {subtitle && <div className="small text-muted">{subtitle}</div>}
            {chips.length > 0 && (
              <div className="d-flex flex-wrap gap-2 mt-2">
                {chips.map((c, idx) => (
                  <span
                    key={idx}
                    className="badge bg-white text-dark border rounded-pill fw-medium px-2 py-1 d-inline-flex align-items-center gap-1"
                    style={{ fontSize: 11.5 }}
                  >
                    {c.icon ? <c.icon size={12} style={{ color: c.color || brandColor }} /> : null}
                    <span>{c.label}</span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
        {actions && <div className="d-flex flex-wrap align-items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function StudentKpiStrip({ items = [], loading = false, idPrefix = 'stu' }) {
  return (
    <div className="row g-2 g-sm-3 stu-kpi-grid">
      {items.map((k) => {
        const Icon = k.icon;
        return (
          <div key={k.label} className="col-6 col-xl-3">
            <div className="adm-kpi-card stu-kpi-card rounded-4 border p-3 h-100 position-relative overflow-hidden" style={{ background: k.tint }}>
              <div className="d-flex align-items-start justify-content-between gap-2 position-relative" style={{ zIndex: 2 }}>
                <div className="d-flex align-items-center gap-2 gap-sm-3 min-width-0">
                  <span
                    className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0 stu-kpi-icon"
                    style={{ background: k.iconBg, color: k.color }}
                  >
                    <Icon size={19} />
                  </span>
                  <div className="min-width-0">
                    <div className="fw-bold fs-5 lh-sm text-dark tabular-nums text-truncate stu-kpi-value">
                      {loading ? '…' : k.value}
                    </div>
                    <div className="small text-muted stu-kpi-label">{k.label}</div>
                  </div>
                </div>
                {k.sub && (
                  <span className="badge bg-white text-muted border fw-medium d-none d-sm-inline-block" style={{ fontSize: 10.5 }}>
                    {k.sub}
                  </span>
                )}
              </div>
              <Spark idPrefix={idPrefix} color={k.color} path={k.spark || 'M0,26 C26,24 52,16 78,18 C104,20 124,10 140,12'} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function StudentProgressDonut({ percentage = 0, color = '#16a34a', label = 'Average', size = 104 }) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(percentage) || 0)));
  const r = (size - 16) / 2;
  const c = 2 * Math.PI * r;
  const dash = (pct / 100) * c;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="flex-shrink-0" role="img" aria-label={`${pct}% ${label}`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#e2e8f0" strokeWidth="10" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="10"
        strokeLinecap="round"
        strokeDasharray={`${dash} ${c - dash}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x={size / 2} y={(size / 2) + 2} textAnchor="middle" fontSize="18" fontWeight="800" fill="#0f172a">
        {pct}%
      </text>
      <text x={size / 2} y={(size / 2) + 17} textAnchor="middle" fontSize="10" fontWeight="600" fill="#64748b">
        {label}
      </text>
    </svg>
  );
}
