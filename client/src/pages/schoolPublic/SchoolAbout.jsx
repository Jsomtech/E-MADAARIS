import { Award, CheckCircle2, Compass, Eye, History, Users } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';

export default function SchoolAbout() {
  const { school, website } = useTenant();
  const about = website?.about || {};

  return (
    <div className="py-5">
      <div className="container">
        <div className="mb-5">
          <div className="small text-uppercase fw-bold school-accent-text mb-2">About Us</div>
          <h1 className="fw-bold mb-3">{school?.school_name}</h1>
          <p className="lead text-muted" style={{ maxWidth: 780 }}>
            {about.aboutUs || school?.description}
          </p>
        </div>

        {/* History */}
        {about.history ? (
          <div className="card border rounded-4 p-4 mb-4 shadow-xs">
            <div className="d-flex align-items-center gap-2 mb-2">
              <History size={20} className="school-accent-text" />
              <h4 className="fw-bold mb-0">Our History</h4>
            </div>
            <p className="text-muted mb-0">{about.history}</p>
          </div>
        ) : null}

        {/* Mission & Vision */}
        <div className="row g-4 mb-5">
          <div className="col-md-6">
            <div className="card border rounded-4 p-4 h-100 shadow-xs">
              <div className="school-icon-badge mb-3"><Compass size={20} /></div>
              <h4 className="fw-bold">Our Mission</h4>
              <p className="text-muted mb-0">{about.mission}</p>
            </div>
          </div>
          <div className="col-md-6">
            <div className="card border rounded-4 p-4 h-100 shadow-xs">
              <div className="school-icon-badge mb-3"><Eye size={20} /></div>
              <h4 className="fw-bold">Our Vision</h4>
              <p className="text-muted mb-0">{about.vision}</p>
            </div>
          </div>
        </div>

        {/* Core Values */}
        {Array.isArray(about.values) && about.values.length ? (
          <div className="mb-5">
            <h3 className="fw-bold mb-3">Core Values</h3>
            <div className="row g-3">
              {about.values.map((val, idx) => (
                <div key={idx} className="col-sm-6 col-lg-3">
                  <div className="p-3 rounded-4 bg-white border d-flex align-items-center gap-2 fw-semibold h-100">
                    <CheckCircle2 size={18} className="school-accent-text flex-shrink-0" />
                    <span>{typeof val === 'string' ? val : val?.title}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Leadership */}
        {Array.isArray(about.leadership) && about.leadership.length ? (
          <div className="mb-5">
            <div className="d-flex align-items-center gap-2 mb-3">
              <Users size={22} className="school-accent-text" />
              <h3 className="fw-bold mb-0">School Leadership</h3>
            </div>
            <div className="row g-4">
              {about.leadership.map((leader, idx) => (
                <div key={idx} className="col-md-4">
                  <div className="card border rounded-4 p-4 h-100">
                    <h5 className="fw-bold mb-1">{typeof leader === 'string' ? leader : leader.name}</h5>
                    {leader?.role ? <div className="small fw-semibold school-accent-text mb-2">{leader.role}</div> : null}
                    {leader?.bio ? <p className="small text-muted mb-0">{leader.bio}</p> : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Achievements */}
        {Array.isArray(about.achievements) && about.achievements.length ? (
          <div>
            <div className="d-flex align-items-center gap-2 mb-3">
              <Award size={22} className="school-accent-text" />
              <h3 className="fw-bold mb-0">School Achievements</h3>
            </div>
            <div className="row g-3">
              {about.achievements.map((ach, idx) => (
                <div key={idx} className="col-md-6">
                  <div className="card border rounded-4 p-4 h-100">
                    <div className="d-flex justify-content-between align-items-center mb-1">
                      <h6 className="fw-bold mb-0">{typeof ach === 'string' ? ach : ach.title}</h6>
                      {ach?.year ? <span className="badge text-bg-light">{ach.year}</span> : null}
                    </div>
                    {ach?.description ? <p className="small text-muted mb-0">{ach.description}</p> : null}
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
