import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, Award, BookOpen, Calendar, Compass, Eye, FlaskConical,
  GraduationCap, HeartHandshake, Image as ImageIcon, PlayCircle, Sparkles, Trophy, Users,
} from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet } from '../../api/client.js';

const PROGRAM_CARD_STYLES = [
  { tone: 'blue', icon: BookOpen, color: '#0f4ea3' },
  { tone: 'green', icon: GraduationCap, color: '#0d9488' },
  { tone: 'purple', icon: FlaskConical, color: '#7c3aed' },
  { tone: 'amber', icon: Trophy, color: '#d97706' },
];

export default function SchoolHome() {
  const { school, website, capabilities } = useTenant();
  const [news, setNews] = useState([]);
  const [gallery, setGallery] = useState([]);
  const [programs, setPrograms] = useState({ classes: [], subjects: [] });

  useEffect(() => {
    let alive = true;
    apiGet('/public/site/news?limit=2').then((r) => { if (alive) setNews(r.data || []); }).catch(() => {});
    apiGet('/public/site/gallery?limit=5').then((r) => { if (alive) setGallery(r.data || []); }).catch(() => {});
    apiGet('/public/site/programs').then((r) => { if (alive && r.data) setPrograms(r.data); }).catch(() => {});
    return () => { alive = false; };
  }, [school?.id]);

  const hp = website?.homepage || {};
  const about = website?.about || {};
  const academics = website?.academics || {};
  const banner = hp.bannerUrl || school?.banner_url || '';
  const aboutImg = hp.aboutImageUrl || banner || '';
  const name = school?.school_name || 'Our School';

  // Split "Welcome to School Name" cleanly so the school title renders in accent gold
  const rawHeadline = hp.headline || `Welcome to ${name}`;
  const hasWelcomePrefix = /^welcome to\s+/i.test(rawHeadline);
  const heroPrefix = hasWelcomePrefix ? 'Welcome to' : '';
  const heroHighlight = hasWelcomePrefix ? rawHeadline.replace(/^welcome to\s+/i, '') : rawHeadline;

  // Build up to 4 floating bar items: honor Studio custom metrics if defined, else use truthful school data
  const levels = academics.levels || [];
  const defaultStats = [
    {
      icon: GraduationCap,
      value: levels.length || 1,
      label: 'Academic Programs',
      tone: '#0f4ea3',
    },
    {
      icon: BookOpen,
      value: programs.classes?.length || 'Core',
      label: 'Grade Levels',
      tone: '#0d9488',
    },
    {
      icon: FlaskConical,
      value: programs.subjects?.length || 'Full',
      label: 'Subjects Offered',
      tone: '#4f46e5',
    },
    {
      icon: Award,
      value: website?.admissions_info?.openingDates || 'Admissions Open',
      label: [school?.city, school?.country].filter(Boolean).join(', ') || 'Official Portal',
      tone: '#d97706',
    },
  ];
  const barStats = Array.isArray(hp.metrics) && hp.metrics.length
    ? hp.metrics.slice(0, 4).map((m, idx) => ({
      icon: [Users, GraduationCap, BookOpen, Award][idx % 4],
      value: m.value,
      label: m.label,
      tone: ['#0f4ea3', '#0d9488', '#4f46e5', '#d97706'][idx % 4],
    }))
    : defaultStats;

  return (
    <div className="school-home-page" style={{ background: '#f8fafc' }}>
      {/* ── HERO SECTION WITH CURVED GOLD & WHITE WAVE ── */}
      <section className="school-hero-wrap position-relative overflow-hidden text-white">
        <div
          className="school-hero-bg"
          style={banner ? { backgroundImage: `url("${banner}")` } : undefined}
        />
        <div className="school-hero-scrim" />

        <div className="container position-relative py-5" style={{ zIndex: 2, paddingBottom: '5.5rem' }}>
          <div className="row align-items-center py-lg-4">
            <div className="col-lg-7">
              <div className="school-hero-pill d-inline-flex align-items-center gap-2 px-3 py-2 rounded-pill small fw-semibold mb-3">
                <GraduationCap size={16} style={{ color: 'var(--school-accent, #38bdf8)' }} />
                <span>{hp.welcomeBadge || 'Quality Education for a Better Future'}</span>
              </div>

              <h1 className="display-4 fw-bold lh-sm mb-3">
                {heroPrefix ? <span className="d-block text-white">{heroPrefix}</span> : null}
                <span style={{ color: 'var(--school-accent, #38bdf8)' }}>{heroHighlight}</span>
              </h1>

              <p className="lead text-white text-opacity-90 mb-4" style={{ maxWidth: 580, fontSize: '1.08rem' }}>
                {hp.intro || school?.description}
              </p>

              <div className="d-flex flex-wrap align-items-center gap-3">
                {capabilities?.onlineAdmissions !== false ? (
                  <Link
                    to={hp.primaryCtaHref || '/admissions'}
                    className="btn btn-lg school-btn-accent rounded-pill fw-bold px-4 d-inline-flex align-items-center gap-2 shadow-sm"
                  >
                    <span>{hp.primaryCtaLabel || 'Apply for Admission'}</span>
                    <ArrowRight size={18} />
                  </Link>
                ) : null}
                <Link
                  to={hp.secondaryCtaHref || '/about'}
                  className="btn btn-lg school-btn-glass rounded-pill fw-semibold px-4 d-inline-flex align-items-center gap-2"
                >
                  <PlayCircle size={18} />
                  <span>{hp.secondaryCtaLabel || 'Explore Our School'}</span>
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Dual-curve gold + white bottom SVG wave */}
        <svg className="school-hero-wave" viewBox="0 0 1440 120" preserveAspectRatio="none" aria-hidden="true">
          <path
            d="M0,45 C360,115 980,5 1440,68 L1440,120 L0,120 Z"
            fill="var(--school-accent, #38bdf8)"
          />
          <path
            d="M0,66 C390,122 990,26 1440,86 L1440,120 L0,120 Z"
            fill="#f8fafc"
          />
        </svg>
      </section>

      {/* ── FLOATING 4-ITEM HIGHLIGHTS BAR ── */}
      <div className="container position-relative" style={{ marginTop: '-2.6rem', zIndex: 5 }}>
        <div className="school-float-bar bg-white rounded-4 shadow-sm border p-3 p-lg-4">
          <div className="row g-3 align-items-center">
            {barStats.map((st, idx) => {
              const Icon = st.icon;
              return (
                <div key={idx} className={`col-6 col-lg-3 ${idx > 0 ? 'border-lg-start' : ''}`}>
                  <div className="d-flex align-items-center justify-content-lg-center gap-3 px-2">
                    <div
                      className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 44, height: 44, background: `${st.tone}15`, color: st.tone }}
                    >
                      <Icon size={21} />
                    </div>
                    <div className="lh-sm">
                      <div className="fw-bold fs-5 text-dark">{st.value}</div>
                      <div className="small text-muted">{st.label}</div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── ABOUT OUR SCHOOL (3-COLUMN MAGAZINE ROW) ── */}
      <section className="py-5">
        <div className="container py-lg-2">
          <div className="row g-4 align-items-center">
            <div className="col-lg-4">
              <h2 className="fw-bold mb-3" style={{ color: 'var(--school-secondary, #0a2b5c)' }}>
                About Our School
              </h2>
              <p className="text-muted mb-4" style={{ lineHeight: 1.7 }}>
                {about.aboutUs || about.history}
              </p>
              <Link to="/about" className="btn school-btn-secondary rounded-pill px-4 py-2 fw-semibold d-inline-flex align-items-center gap-2">
                Learn More <ArrowRight size={15} />
              </Link>
            </div>

            <div className="col-lg-4">
              <div className="school-about-frame rounded-4 overflow-hidden shadow-sm border bg-white position-relative">
                {aboutImg ? (
                  <img
                    src={aboutImg}
                    alt={name}
                    className="w-100"
                    style={{ height: 270, objectFit: 'cover' }}
                  />
                ) : (
                  <div
                    className="d-flex flex-column align-items-center justify-content-center text-white text-center p-4"
                    style={{
                      height: 270,
                      background: 'linear-gradient(135deg, var(--school-secondary, #0a2b5c), var(--school-primary, #0f4ea3))',
                    }}
                  >
                    <GraduationCap size={44} className="mb-2" style={{ color: 'var(--school-accent, #38bdf8)' }} />
                    <div className="fw-bold fs-5">{name}</div>
                    <div className="small opacity-75">{hp.motto || 'Learn • Excel • Lead'}</div>
                  </div>
                )}
                <div className="p-3 bg-white border-top d-flex align-items-center justify-content-between">
                  <span className="fw-bold small text-dark text-truncate">{name}</span>
                  <span className="badge rounded-pill" style={{ background: 'var(--school-primary, #0f4ea3)', color: '#fff' }}>
                    {school?.city || 'Campus'}
                  </span>
                </div>
              </div>
            </div>

            <div className="col-lg-4 d-grid gap-3">
              {[
                { title: 'Our Mission', text: about.mission, icon: Compass, color: '#0f4ea3' },
                { title: 'Our Vision', text: about.vision, icon: Eye, color: '#0284c7' },
                {
                  title: 'Our Values',
                  text: Array.isArray(about.values) && about.values.length
                    ? about.values.slice(0, 4).map((v) => (typeof v === 'string' ? v : v.title)).join(', ')
                    : 'Integrity, Excellence, Innovation & Community.',
                  icon: HeartHandshake,
                  color: '#0d9488',
                },
              ].map((card) => {
                const Icon = card.icon;
                return (
                  <div key={card.title} className="bg-white rounded-4 border p-3 shadow-xs d-flex align-items-start gap-3">
                    <div
                      className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
                      style={{ width: 42, height: 42, background: `${card.color}15`, color: card.color }}
                    >
                      <Icon size={20} />
                    </div>
                    <div>
                      <h6 className="fw-bold mb-1 text-dark">{card.title}</h6>
                      <p className="small text-muted mb-0" style={{ lineHeight: 1.45 }}>{card.text}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ── ACADEMIC PROGRAMS (PASTEL CARDS ROW) ── */}
      <section className="py-5 bg-white border-top border-bottom">
        <div className="container">
          <div className="text-center mb-4">
            <h2 className="fw-bold mb-1" style={{ color: 'var(--school-secondary, #0a2b5c)' }}>
              Academic Programs
            </h2>
            <p className="text-muted small mb-0">{academics.overview}</p>
          </div>

          <div className="row g-3 align-items-stretch justify-content-center">
            {levels.slice(0, 4).map((lvl, idx) => {
              const st = PROGRAM_CARD_STYLES[idx % PROGRAM_CARD_STYLES.length];
              const Icon = st.icon;
              return (
                <div key={idx} className="col-sm-6 col-lg-3">
                  <div className={`school-program-card school-prog-${st.tone} rounded-4 p-4 h-100 border`}>
                    <div
                      className="rounded-circle bg-white shadow-xs d-inline-flex align-items-center justify-content-center mb-3"
                      style={{ width: 46, height: 46, color: st.color }}
                    >
                      <Icon size={22} />
                    </div>
                    <h6 className="fw-bold text-dark mb-1">{lvl.name}</h6>
                    <p className="small text-muted mb-0">{lvl.description}</p>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="text-center mt-4">
            <Link to="/academics" className="btn school-btn-secondary rounded-pill px-4 py-2 fw-semibold d-inline-flex align-items-center gap-2">
              View All Programs <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </section>

      {/* ── LATEST NEWS & EVENTS + OUR GALLERY SIDE-BY-SIDE ── */}
      <section className="py-5">
        <div className="container">
          <div className="row g-4">
            {/* Left: Latest News & Events */}
            <div className="col-lg-6">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <h4 className="fw-bold mb-0" style={{ color: 'var(--school-secondary, #0a2b5c)' }}>
                  Latest News & Events
                </h4>
                <Link to="/news" className="small fw-semibold text-decoration-none school-accent-text">
                  View All →
                </Link>
              </div>
              {news.length ? (
                <div className="row g-3">
                  {news.map((item) => (
                    <div key={item.id} className="col-sm-6">
                      <Link to="/news" className="text-decoration-none">
                        <article className="card border rounded-4 overflow-hidden h-100 shadow-xs bg-white">
                          {item.image_url ? (
                            <img src={item.image_url} alt={item.title} style={{ height: 140, width: '100%', objectFit: 'cover' }} />
                          ) : (
                            <div
                              className="d-flex align-items-center justify-content-center text-white"
                              style={{ height: 110, background: 'linear-gradient(135deg, var(--school-secondary, #0a2b5c), var(--school-primary, #0f4ea3))' }}
                            >
                              <Sparkles size={26} />
                            </div>
                          )}
                          <div className="card-body p-3">
                            <span
                              className="badge rounded-2 px-2 py-1 mb-2 d-inline-flex align-items-center gap-1"
                              style={{ background: 'var(--school-accent, #38bdf8)', color: 'var(--school-accent-ink, #0f172a)', fontSize: 11 }}
                            >
                              <Calendar size={11} /> {new Date(item.published_at || item.created_at).toLocaleDateString()}
                            </span>
                            <h6 className="fw-bold text-dark mb-2">{item.title}</h6>
                            <span className="small fw-semibold school-accent-text">Read More →</span>
                          </div>
                        </article>
                      </Link>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="card border rounded-4 p-4 bg-white text-muted small h-75 d-flex justify-content-center">
                  Public news and upcoming events published by {name} will appear here.
                </div>
              )}
            </div>

            {/* Right: Our Gallery */}
            <div className="col-lg-6">
              <div className="d-flex justify-content-between align-items-center mb-3">
                <h4 className="fw-bold mb-0" style={{ color: 'var(--school-secondary, #0a2b5c)' }}>
                  Our Gallery
                </h4>
                <Link to="/gallery" className="small fw-semibold text-decoration-none school-accent-text">
                  View All →
                </Link>
              </div>
              {gallery.length ? (
                <div className="row g-2">
                  {gallery.slice(0, 2).map((g) => (
                    <div key={g.id} className="col-6">
                      <Link to="/gallery" className="d-block rounded-3 overflow-hidden border bg-white">
                        <img src={g.image_url} alt={g.title || name} className="w-100" style={{ height: 145, objectFit: 'cover' }} />
                      </Link>
                    </div>
                  ))}
                  {gallery.slice(2, 5).map((g) => (
                    <div key={g.id} className="col-4">
                      <Link to="/gallery" className="d-block rounded-3 overflow-hidden border bg-white">
                        <img src={g.image_url} alt={g.title || name} className="w-100" style={{ height: 96, objectFit: 'cover' }} />
                      </Link>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="card border rounded-4 p-4 bg-white text-muted small h-75 d-flex align-items-center justify-content-center text-center">
                  <div>
                    <ImageIcon size={28} className="mb-2 opacity-50" />
                    <div>Campus & student life photos will appear here once published in Website Management.</div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* ── CURVED READY-TO-JOIN CTA WAVE BAND ── */}
      <section className="school-cta-wave position-relative overflow-hidden text-white pt-5 pb-5">
        <svg className="school-cta-top-curve" viewBox="0 0 1440 70" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0,42 C380,0 1060,65 1440,12 L1440,0 L0,0 Z" fill="#f8fafc" />
          <path d="M0,48 C380,6 1060,70 1440,18 L1440,12 C1060,64 380,0 0,42 Z" fill="var(--school-accent, #38bdf8)" />
        </svg>
        <div className="container position-relative pt-3" style={{ zIndex: 2 }}>
          <div className="d-flex flex-wrap align-items-center justify-content-between gap-4">
            <div className="d-flex align-items-center gap-3">
              <div
                className="rounded-circle d-inline-flex align-items-center justify-content-center flex-shrink-0"
                style={{ width: 58, height: 58, background: 'rgba(255,255,255,0.14)', color: 'var(--school-accent, #38bdf8)' }}
              >
                <GraduationCap size={30} />
              </div>
              <div>
                <h3 className="fw-bold mb-1">Ready to Join Our School?</h3>
                <p className="mb-0 text-white text-opacity-75 small">
                  Take the first step toward enrolling at {name}.
                </p>
              </div>
            </div>
            <div className="d-flex flex-wrap gap-2">
              {capabilities?.onlineAdmissions !== false ? (
                <Link to="/admissions" className="btn btn-lg school-btn-accent rounded-pill fw-bold px-4 d-inline-flex align-items-center gap-2">
                  <span>Start Admission</span>
                  <ArrowRight size={17} />
                </Link>
              ) : null}
              <Link to="/contact" className="btn btn-lg school-btn-glass rounded-pill fw-semibold px-4">
                Contact School
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
