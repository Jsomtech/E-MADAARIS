import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, FlaskConical, GraduationCap, Layers, Trophy } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet } from '../../api/client.js';
import SchoolPageHero from '../../components/school/SchoolPageHero.jsx';

const LEVEL_STYLES = [
  { icon: BookOpen, bg: '#eff6ff', color: '#0f4ea3', bar: '#2563eb' },
  { icon: GraduationCap, bg: '#ecfdf5', color: '#059669', bar: '#10b981' },
  { icon: FlaskConical, bg: '#f5f3ff', color: '#6d28d9', bar: '#7c3aed' },
  { icon: Trophy, bg: '#fffbeb', color: '#d97706', bar: '#f59e0b' },
];

export default function SchoolAcademics() {
  const { school, website, capabilities } = useTenant();
  const [programs, setPrograms] = useState({ classes: [], subjects: [] });

  useEffect(() => {
    let alive = true;
    apiGet('/public/site/programs').then((r) => { if (alive && r.data) setPrograms(r.data); }).catch(() => {});
    return () => { alive = false; };
  }, [school?.id]);

  const academics = website?.academics || {};
  const levels = Array.isArray(academics.levels) ? academics.levels : [];

  return (
    <div className="pb-5">
      <SchoolPageHero
        eyebrow="Academics"
        icon={BookOpen}
        title="Academic Programs & Curriculum"
        subtitle={academics.overview || `Structured educational pathways designed to build mastery at ${school?.school_name || 'our school'}.`}
        breadcrumb="Academics"
        chips={[
          { icon: GraduationCap, label: `${levels.length || 1} Educational Levels` },
          ...(programs.classes?.length ? [{ icon: Layers, label: `${programs.classes.length} Classes` }] : []),
          ...(programs.subjects?.length ? [{ icon: BookOpen, label: `${programs.subjects.length} Subjects` }] : []),
        ]}
        actions={capabilities?.onlineAdmissions !== false ? (
          <Link to="/admissions" className="btn school-btn-accent rounded-pill fw-bold px-4 d-inline-flex align-items-center gap-2 shadow-sm">
            <span>Apply for Admission</span>
            <ArrowRight size={16} />
          </Link>
        ) : null}
      />

      <div className="container py-5">
        {/* Educational Levels */}
        {levels.length > 0 ? (
          <div className="row g-4 mb-5">
            {levels.map((lvl, idx) => {
              const st = LEVEL_STYLES[idx % LEVEL_STYLES.length];
              const Icon = st.icon;
              return (
                <div key={idx} className="col-md-6">
                  <div className="school-elevated-card is-interactive p-4 p-lg-5 h-100 position-relative overflow-hidden">
                    <div aria-hidden="true" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: st.bar }} />
                    <div className="d-flex align-items-center justify-content-between mb-3">
                      <span
                        className="rounded-3 d-inline-flex align-items-center justify-content-center"
                        style={{ width: 46, height: 46, background: st.bg, color: st.color }}
                      >
                        <Icon size={22} />
                      </span>
                      <span className="small fw-bold tabular-nums" style={{ color: '#94a3b8' }}>
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                    </div>
                    <h2 className="h4 fw-bold mb-2" style={{ color: '#0f172a' }}>{lvl.name}</h2>
                    <p className="mb-0" style={{ color: '#475569', lineHeight: 1.68 }}>{lvl.description}</p>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        <div className="row g-4">
          <div className="col-lg-6">
            <div className="school-elevated-card p-4 h-100">
              <div className="d-flex align-items-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
                <div className="d-flex align-items-center gap-2">
                  <span className="school-icon-badge" style={{ width: 38, height: 38 }}>
                    <Layers size={18} />
                  </span>
                  <h3 className="h5 fw-bold mb-0" style={{ color: '#0f172a' }}>Grades & Classes Offered</h3>
                </div>
                {programs.classes?.length ? (
                  <span className="badge rounded-pill bg-light border px-3 py-1 fw-semibold" style={{ color: '#475569' }}>
                    {programs.classes.length}
                  </span>
                ) : null}
              </div>

              {programs.classes?.length ? (
                <div className="d-flex flex-wrap gap-2">
                  {programs.classes.map((c) => (
                    <span
                      key={c.id}
                      className="rounded-3 border px-3 py-2 fw-semibold small"
                      style={{ background: '#f8fafc', color: '#0f172a' }}
                    >
                      {c.name} {c.level ? <span style={{ color: '#64748b' }}>({c.level})</span> : ''}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="small mb-0" style={{ color: '#475569' }}>Contact our admissions office for current class placements.</p>
              )}
            </div>
          </div>

          <div className="col-lg-6">
            <div className="school-elevated-card p-4 h-100">
              <div className="d-flex align-items-center justify-content-between gap-2 pb-3 mb-3 border-bottom">
                <div className="d-flex align-items-center gap-2">
                  <span className="school-icon-badge" style={{ width: 38, height: 38 }}>
                    <BookOpen size={18} />
                  </span>
                  <h3 className="h5 fw-bold mb-0" style={{ color: '#0f172a' }}>Core Subjects</h3>
                </div>
                {programs.subjects?.length ? (
                  <span className="badge rounded-pill bg-light border px-3 py-1 fw-semibold" style={{ color: '#475569' }}>
                    {programs.subjects.length}
                  </span>
                ) : null}
              </div>

              {programs.subjects?.length ? (
                <div className="d-flex flex-wrap gap-2">
                  {programs.subjects.map((s) => (
                    <span
                      key={s.id}
                      className="rounded-3 border px-3 py-2 fw-semibold small"
                      style={{ background: '#f8fafc', color: '#0f172a' }}
                    >
                      {s.name}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="small mb-0" style={{ color: '#475569' }}>Core academic curriculum aligned with school standards.</p>
              )}
            </div>
          </div>
        </div>

        {capabilities?.onlineAdmissions !== false ? (
          <div className="school-elevated-card mt-5 p-4 p-lg-5 d-flex flex-wrap justify-content-between align-items-center gap-3 position-relative overflow-hidden">
            <div
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                bottom: 0,
                width: 5,
                background: 'linear-gradient(180deg, var(--school-primary, #0f4ea3), var(--school-accent, #38bdf8))',
              }}
            />
            <div className="ps-2">
              <h3 className="h5 fw-bold mb-1" style={{ color: '#0f172a' }}>
                Interested in enrolling for the upcoming term?
              </h3>
              <div className="small" style={{ color: '#475569' }}>
                Submit an online admission application for review by our registrar team.
              </div>
            </div>
            <Link to="/admissions" className="btn school-btn-primary px-4 py-2 rounded-pill fw-semibold d-inline-flex align-items-center gap-2">
              <span>Apply for Admission</span>
              <ArrowRight size={15} />
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}
