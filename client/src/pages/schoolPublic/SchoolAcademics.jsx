import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, GraduationCap, Layers } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { apiGet } from '../../api/client.js';

export default function SchoolAcademics() {
  const { school, website, capabilities } = useTenant();
  const [programs, setPrograms] = useState({ classes: [], subjects: [] });

  useEffect(() => {
    let alive = true;
    apiGet('/public/site/programs').then((r) => { if (alive && r.data) setPrograms(r.data); }).catch(() => {});
    return () => { alive = false; };
  }, [school?.id]);

  const academics = website?.academics || {};

  return (
    <div className="py-5">
      <div className="container">
        <div className="mb-5">
          <div className="small text-uppercase fw-bold school-accent-text mb-2">Academics</div>
          <h1 className="fw-bold mb-3">Academic Programs & Curriculum</h1>
          <p className="lead text-muted" style={{ maxWidth: 780 }}>
            {academics.overview || `Structured educational pathways at ${school?.school_name}.`}
          </p>
        </div>

        {/* Educational Levels */}
        {Array.isArray(academics.levels) && academics.levels.length ? (
          <div className="row g-4 mb-5">
            {academics.levels.map((lvl, idx) => (
              <div key={idx} className="col-md-6">
                <div className="card border rounded-4 p-4 h-100 shadow-xs">
                  <div className="school-icon-badge mb-3"><GraduationCap size={20} /></div>
                  <h4 className="fw-bold mb-2">{lvl.name}</h4>
                  <p className="text-muted mb-0">{lvl.description}</p>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <div className="row g-4">
          <div className="col-lg-6">
            <div className="card border rounded-4 p-4 h-100">
              <div className="d-flex align-items-center gap-2 mb-3">
                <Layers size={20} className="school-accent-text" />
                <h5 className="fw-bold mb-0">Grades & Classes Offered</h5>
              </div>
              {programs.classes?.length ? (
                <div className="d-flex flex-wrap gap-2">
                  {programs.classes.map((c) => (
                    <span key={c.id} className="badge text-bg-light border px-3 py-2 fw-medium text-dark">
                      {c.name} {c.level ? `(${c.level})` : ''}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="small text-muted mb-0">Contact our admissions office for current class placements.</p>
              )}
            </div>
          </div>

          <div className="col-lg-6">
            <div className="card border rounded-4 p-4 h-100">
              <div className="d-flex align-items-center gap-2 mb-3">
                <BookOpen size={20} className="school-accent-text" />
                <h5 className="fw-bold mb-0">Core Subjects</h5>
              </div>
              {programs.subjects?.length ? (
                <div className="d-flex flex-wrap gap-2">
                  {programs.subjects.map((s) => (
                    <span key={s.id} className="badge text-bg-light border px-3 py-2 fw-medium text-dark">
                      {s.name}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="small text-muted mb-0">Core academic curriculum aligned with school standards.</p>
              )}
            </div>
          </div>
        </div>

        {capabilities?.onlineAdmissions !== false ? (
          <div className="mt-5 p-4 rounded-4 bg-white border d-flex flex-wrap justify-content-between align-items-center gap-3">
            <div>
              <h5 className="fw-bold mb-1">Interested in enrolling for the upcoming term?</h5>
              <div className="small text-muted">Submit an online admission application for review by our registrar team.</div>
            </div>
            <Link to="/admissions" className="btn school-btn-primary px-4 rounded-3 fw-semibold">
              Apply for Admission
            </Link>
          </div>
        ) : null}
      </div>
    </div>
  );
}
