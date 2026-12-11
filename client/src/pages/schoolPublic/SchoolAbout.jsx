import { Link } from 'react-router-dom';
import {
  ArrowRight, Award, BookOpen, CheckCircle2, Compass, Eye,
  GraduationCap, History, MapPin, Sparkles, Users,
} from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import SchoolPageHero from '../../components/school/SchoolPageHero.jsx';
import { SchoolCrest } from '../../components/layout/SchoolSiteLayout.jsx';

function leaderInitials(name) {
  return String(name || 'S').trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '').join('') || 'S';
}

export default function SchoolAbout() {
  const { school, website, capabilities } = useTenant();
  const about = website?.about || {};
  const hp = website?.homepage || {};
  const contact = website?.contact_info || {};
  const schoolName = school?.school_name || 'Our School';
  const locationText = contact.address || [school?.city, school?.country].filter(Boolean).join(', ');

  return (
    <div className="school-about-page pb-5">
      <SchoolPageHero
        eyebrow="About Us"
        icon={GraduationCap}
        title={schoolName}
        subtitle={
          about.aboutUs
          || school?.description
          || `${schoolName} partners with families to provide safe classrooms, continuous assessment, and holistic student development.`
        }
        breadcrumb="About Us"
        chips={[
          ...(locationText ? [{ icon: MapPin, label: locationText }] : []),
          { icon: Sparkles, label: hp.motto || 'Learn • Excel • Lead' },
        ]}
        actions={(
          <>
            {capabilities?.onlineAdmissions !== false && (
              <Link
                to="/admissions"
                className="btn school-btn-accent rounded-pill fw-bold px-4 d-inline-flex align-items-center gap-2 shadow-sm"
              >
                <span>Apply Now</span>
                <ArrowRight size={16} />
              </Link>
            )}
            <Link
              to="/academics"
              className="btn school-btn-glass rounded-pill fw-semibold px-4 d-inline-flex align-items-center gap-2"
            >
              <BookOpen size={16} />
              <span>Academics</span>
            </Link>
          </>
        )}
      />

      <div className="container py-5">
        {/* ── 1. Our History + School Identity Card ── */}
        <div className="row g-4 mb-5 align-items-stretch">
          <div className={about.history ? 'col-lg-8' : 'col-lg-12'}>
            <div className="school-elevated-card p-4 p-lg-5 h-100 position-relative overflow-hidden">
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  height: 4,
                  background: 'linear-gradient(90deg, var(--school-primary, #0f4ea3), var(--school-accent, #38bdf8))',
                }}
              />
              <div className="d-flex align-items-center gap-3 mb-3">
                <div className="school-icon-badge flex-shrink-0">
                  <History size={22} />
                </div>
                <div>
                  <div className="small text-uppercase fw-bold school-accent-text" style={{ letterSpacing: '0.06em', fontSize: 11.5 }}>
                    School Heritage
                  </div>
                  <h2 className="h4 fw-bold mb-0" style={{ color: '#0f172a' }}>Our History & Story</h2>
                </div>
              </div>
              <p className="mb-0" style={{ color: '#475569', fontSize: '1.02rem', lineHeight: 1.75 }}>
                {about.history || about.aboutUs || `${schoolName} is committed to academic excellence, character development, and strong community partnership.`}
              </p>
            </div>
          </div>

          {about.history ? (
            <div className="col-lg-4">
              <div className="school-elevated-card p-4 h-100 d-flex flex-column justify-content-between" style={{ background: '#ffffff' }}>
                <div>
                  <div className="d-flex align-items-center gap-3 pb-3 mb-3 border-bottom">
                    <SchoolCrest school={school} size={52} />
                    <div className="min-width-0">
                      <div className="fw-bold text-truncate" style={{ color: '#0f172a' }}>{schoolName}</div>
                      <div className="small fw-semibold fst-italic school-accent-text">
                        {hp.motto || 'Learn • Excel • Lead'}
                      </div>
                    </div>
                  </div>
                  <div className="d-grid gap-2 small">
                    {locationText ? (
                      <div className="d-flex align-items-start gap-2" style={{ color: '#475569' }}>
                        <MapPin size={15} className="school-accent-text flex-shrink-0 mt-1" />
                        <span>{locationText}</span>
                      </div>
                    ) : null}
                    <div className="d-flex align-items-center gap-2" style={{ color: '#475569' }}>
                      <CheckCircle2 size={15} className="school-accent-text flex-shrink-0" />
                      <span>Dedicated Student, Parent & Teacher Portals</span>
                    </div>
                  </div>
                </div>

                <Link
                  to="/contact"
                  className="btn btn-light border rounded-3 fw-semibold btn-sm mt-4 d-inline-flex align-items-center justify-content-between"
                >
                  <span>Visit or Contact Us</span>
                  <ArrowRight size={14} />
                </Link>
              </div>
            </div>
          ) : null}
        </div>

        {/* ── 2. Mission & Vision Executive Cards ── */}
        <div className="row g-4 mb-5">
          <div className="col-md-6">
            <div className="school-elevated-card is-interactive p-4 p-lg-5 h-100 position-relative overflow-hidden">
              <div
                aria-hidden="true"
                style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: 'var(--school-primary, #0f4ea3)' }}
              />
              <div className="d-flex align-items-center gap-3 mb-3">
                <div
                  className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                  style={{ width: 48, height: 48, background: '#eff6ff', color: '#0f4ea3' }}
                >
                  <Compass size={22} />
                </div>
                <div>
                  <div className="small text-uppercase fw-bold" style={{ color: '#0f4ea3', letterSpacing: '0.06em', fontSize: 11 }}>
                    Purpose
                  </div>
                  <h3 className="h4 fw-bold mb-0" style={{ color: '#0f172a' }}>Our Mission</h3>
                </div>
              </div>
              <p className="mb-0" style={{ color: '#475569', lineHeight: 1.7 }}>
                {about.mission || 'To inspire lifelong learning through strong teaching, discipline, and supportive school-home collaboration.'}
              </p>
            </div>
          </div>

          <div className="col-md-6">
            <div className="school-elevated-card is-interactive p-4 p-lg-5 h-100 position-relative overflow-hidden">
              <div
                aria-hidden="true"
                style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: 'var(--school-accent, #0284c7)' }}
              />
              <div className="d-flex align-items-center gap-3 mb-3">
                <div
                  className="rounded-3 d-inline-flex align-items-center justify-content-center flex-shrink-0"
                  style={{ width: 48, height: 48, background: '#ecfeff', color: '#0284c7' }}
                >
                  <Eye size={22} />
                </div>
                <div>
                  <div className="small text-uppercase fw-bold" style={{ color: '#0284c7', letterSpacing: '0.06em', fontSize: 11 }}>
                    Direction
                  </div>
                  <h3 className="h4 fw-bold mb-0" style={{ color: '#0f172a' }}>Our Vision</h3>
                </div>
              </div>
              <p className="mb-0" style={{ color: '#475569', lineHeight: 1.7 }}>
                {about.vision || 'Empowering every learner with academic confidence, integrity, and practical skills for the future.'}
              </p>
            </div>
          </div>
        </div>

        {/* ── 3. Core Values Grid ── */}
        {Array.isArray(about.values) && about.values.length ? (
          <div className="mb-5">
            <div className="d-flex flex-wrap align-items-end justify-content-between gap-2 mb-4">
              <div>
                <div className="small text-uppercase fw-bold school-accent-text mb-1" style={{ letterSpacing: '0.06em', fontSize: 11.5 }}>
                  Guiding Principles
                </div>
                <h2 className="h3 fw-bold mb-0" style={{ color: '#0f172a' }}>Core Values</h2>
              </div>
              <span className="badge rounded-pill bg-white border px-3 py-2 fw-semibold" style={{ color: '#475569' }}>
                {about.values.length} Pillars of Character
              </span>
            </div>

            <div className="row g-3">
              {about.values.map((val, idx) => {
                const title = typeof val === 'string' ? val : val?.title;
                const desc = typeof val === 'object' ? val?.description : '';
                return (
                  <div key={idx} className="col-sm-6 col-lg-3">
                    <div className="school-elevated-card is-interactive p-4 h-100 d-flex flex-column justify-content-between">
                      <div>
                        <div className="d-flex align-items-center justify-content-between mb-3">
                          <span className="school-icon-badge" style={{ width: 40, height: 40 }}>
                            <CheckCircle2 size={19} />
                          </span>
                          <span className="fw-bold small tabular-nums" style={{ color: '#94a3b8' }}>
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                        </div>
                        <h4 className="h6 fw-bold mb-1" style={{ color: '#0f172a' }}>{title}</h4>
                        {desc ? <p className="small mb-0 mt-1" style={{ color: '#475569' }}>{desc}</p> : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* ── 4. School Leadership ── */}
        {Array.isArray(about.leadership) && about.leadership.length ? (
          <div className="mb-5">
            <div className="d-flex align-items-center gap-2 mb-4">
              <div className="school-icon-badge" style={{ width: 38, height: 38 }}>
                <Users size={19} />
              </div>
              <div>
                <div className="small text-uppercase fw-bold school-accent-text" style={{ letterSpacing: '0.06em', fontSize: 11 }}>
                  Administration
                </div>
                <h2 className="h3 fw-bold mb-0" style={{ color: '#0f172a' }}>School Leadership</h2>
              </div>
            </div>
            <div className="row g-4">
              {about.leadership.map((leader, idx) => {
                const leaderName = typeof leader === 'string' ? leader : leader.name;
                return (
                  <div key={idx} className="col-md-4">
                    <div className="school-elevated-card is-interactive p-4 h-100">
                      <div className="d-flex align-items-center gap-3 mb-3">
                        <span
                          className="rounded-circle d-inline-flex align-items-center justify-content-center fw-bold text-white flex-shrink-0"
                          style={{
                            width: 48,
                            height: 48,
                            background: 'linear-gradient(135deg, var(--school-secondary, #0a2b5c), var(--school-primary, #0f4ea3))',
                          }}
                        >
                          {leaderInitials(leaderName)}
                        </span>
                        <div className="min-width-0">
                          <h3 className="h6 fw-bold mb-0 text-truncate" style={{ color: '#0f172a' }}>{leaderName}</h3>
                          {leader?.role ? (
                            <div className="small fw-semibold school-accent-text">{leader.role}</div>
                          ) : null}
                        </div>
                      </div>
                      {leader?.bio ? (
                        <p className="small mb-0" style={{ color: '#475569', lineHeight: 1.6 }}>{leader.bio}</p>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* ── 5. School Achievements ── */}
        {Array.isArray(about.achievements) && about.achievements.length ? (
          <div>
            <div className="d-flex align-items-center gap-2 mb-4">
              <div className="school-icon-badge" style={{ width: 38, height: 38 }}>
                <Award size={19} />
              </div>
              <div>
                <div className="small text-uppercase fw-bold school-accent-text" style={{ letterSpacing: '0.06em', fontSize: 11 }}>
                  Recognition
                </div>
                <h2 className="h3 fw-bold mb-0" style={{ color: '#0f172a' }}>School Achievements</h2>
              </div>
            </div>
            <div className="row g-3">
              {about.achievements.map((ach, idx) => (
                <div key={idx} className="col-md-6">
                  <div className="school-elevated-card is-interactive p-4 h-100">
                    <div className="d-flex justify-content-between align-items-start gap-2 mb-2">
                      <h3 className="h6 fw-bold mb-0" style={{ color: '#0f172a' }}>
                        {typeof ach === 'string' ? ach : ach.title}
                      </h3>
                      {ach?.year ? (
                        <span
                          className="badge rounded-pill px-2 py-1 fw-semibold"
                          style={{ background: '#eff6ff', color: '#0f4ea3', border: '1px solid #bfdbfe' }}
                        >
                          {ach.year}
                        </span>
                      ) : null}
                    </div>
                    {ach?.description ? (
                      <p className="small mb-0" style={{ color: '#475569', lineHeight: 1.6 }}>{ach.description}</p>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
