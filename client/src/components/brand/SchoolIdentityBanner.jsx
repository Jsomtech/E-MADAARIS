/**
 * Reusable tenant branding strips for internal school pages, printable report cards,
 * and branded loading/error splash states.
 */
import BrandLogo from './BrandLogo.jsx';
import { useSchoolBranding } from '../../utils/schoolBranding.js';

function hexAlpha(hex, alpha = 0.1) {
  const clean = String(hex || '#0f4ea3').replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean.padEnd(6, '0').slice(0, 6);
  const int = Number.parseInt(full, 16);
  if (Number.isNaN(int)) return `rgba(15, 78, 163, ${alpha})`;
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
}

/**
 * Compact header ribbon showing the active school's logo, name, slogan, and brand accent bar
 * inside operational modules (Attendance, Timetable, Examinations, Notifications, Announcements).
 */
export function SchoolIdentityRibbon({ sectionLabel, className = '' }) {
  const { school, isSchool, name, slogan, primaryColor } = useSchoolBranding();
  if (!isSchool) return null;

  return (
    <div
      className={`d-flex flex-wrap align-items-center justify-content-between gap-2 px-3 py-2 rounded-3 border bg-white no-print ${className}`.trim()}
      style={{
        borderColor: hexAlpha(primaryColor, 0.22),
        borderLeft: `4px solid ${primaryColor}`,
      }}
    >
      <div className="d-flex align-items-center gap-2 min-width-0">
        <BrandLogo school={school} tile style={{ transform: 'scale(0.86)' }} />
        <div className="min-width-0 lh-sm">
          <div className="fw-bold small text-truncate" style={{ color: '#0f172a' }}>{name}</div>
          {slogan ? (
            <div className="text-muted text-truncate" style={{ fontSize: 11.5 }}>{slogan}</div>
          ) : null}
        </div>
      </div>
      {sectionLabel ? (
        <span
          className="badge rounded-pill fw-semibold px-3 py-1"
          style={{ background: hexAlpha(primaryColor, 0.1), color: primaryColor, fontSize: 11.5 }}
        >
          {sectionLabel}
        </span>
      ) : null}
    </div>
  );
}

/**
 * Official printable school header used on Student Report Cards & Transcripts.
 */
export function OfficialReportCardHeader({ title = 'Official Report Card', statusText = '' }) {
  const { school, name, slogan, primaryColor } = useSchoolBranding();

  return (
    <div
      className="d-flex flex-wrap justify-content-between align-items-center gap-3 pb-3 mb-3"
      style={{ borderBottom: `2px solid ${primaryColor}` }}
    >
      <div className="d-flex align-items-center gap-3">
        <BrandLogo school={school} tile />
        <div>
          <div className="h5 mb-0 fw-bold" style={{ color: '#0f172a' }}>{name}</div>
          <div className="small text-muted">
            {slogan || [school?.address, school?.city, school?.country].filter(Boolean).join(', ') || ''}
          </div>
          {(school?.phone || school?.email) ? (
            <div className="small text-muted" style={{ fontSize: 11.5 }}>
              {[school?.phone, school?.email].filter(Boolean).join(' · ')}
            </div>
          ) : null}
        </div>
      </div>
      <div className="text-end">
        <div className="fw-bold text-uppercase" style={{ color: primaryColor }}>{title}</div>
        {statusText ? <div className="small text-muted text-uppercase">{statusText}</div> : null}
      </div>
    </div>
  );
}
