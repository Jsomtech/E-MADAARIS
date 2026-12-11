import { Link } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, BookOpenCheck, Briefcase, GraduationCap, Lock, ShieldCheck, Users,
} from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { SchoolCrest } from '../../components/layout/SchoolSiteLayout.jsx';

export default function SchoolPortals() {
  const { school, capabilities, mode } = useTenant();
  const parentDisabled = capabilities?.parentPortal === false;

  const cards = [
    {
      title: 'Student Portal',
      description: 'Sign in with your Student ID to check schedules, assignments, lessons, attendance, and grades.',
      to: '/student/login',
      icon: GraduationCap,
      color: '#4f46e5',
      bg: '#eef2ff',
      disabled: false,
    },
    {
      title: 'Parent Portal',
      description: parentDisabled
        ? 'Parent Portal access is currently disabled for this school.'
        : 'Monitor linked children’s attendance, term reports, invoices, and notices.',
      to: '/parent/login',
      icon: Users,
      color: '#0284c7',
      bg: '#e0f2fe',
      disabled: parentDisabled,
    },
    {
      title: 'Teacher Portal',
      description: 'Manage your classes, lessons, assignments, marks entry, attendance, and student notices.',
      to: '/teacher/login',
      icon: BookOpenCheck,
      color: '#059669',
      bg: '#ecfdf5',
      disabled: false,
    },
    {
      title: 'Staff Portal',
      description: 'Registrar, accountant, librarian, HR, exam officer, and support staff workspace.',
      to: '/staff/login',
      icon: Briefcase,
      color: '#d97706',
      bg: '#fffbeb',
      disabled: false,
    },
    {
      title: 'School Administration',
      description: 'Principal and School Admin portal for school settings, academics, finance, and website management.',
      to: '/admin/login',
      icon: ShieldCheck,
      color: '#1e293b',
      bg: '#f1f5f9',
      disabled: false,
    },
  ];

  return (
    <div className="school-portals-shell py-5 min-vh-100 d-flex align-items-center">
      <div className="container" style={{ maxWidth: 1020 }}>
        <div className="text-center mb-5">
          <div className="d-inline-flex align-items-center justify-content-center mb-3">
            <SchoolCrest school={school} size={60} />
          </div>
          <div className="small text-uppercase fw-bold school-accent-text mb-1" style={{ letterSpacing: '0.06em' }}>
            Secure Portal Directory
          </div>
          <h1 className="fw-bold mb-2" style={{ color: '#0f172a' }}>
            Welcome to {school?.school_name || 'Your School'}
          </h1>
          <p className="mb-3" style={{ color: '#475569' }}>Choose your portal to continue securely.</p>
          {mode !== 'portal_only' ? (
            <Link to="/" className="btn btn-sm btn-light border rounded-pill px-3 fw-semibold d-inline-flex align-items-center gap-1">
              <ArrowLeft size={14} /> Back to School Website
            </Link>
          ) : null}
        </div>

        <div className="row g-4 justify-content-center">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <div key={c.title} className="col-md-6 col-lg-4">
                <div
                  className={`school-elevated-card is-interactive p-4 h-100 d-flex flex-column position-relative overflow-hidden ${c.disabled ? 'opacity-60' : ''}`}
                >
                  <div
                    aria-hidden="true"
                    style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 4, background: c.disabled ? '#cbd5e1' : c.color }}
                  />
                  <div
                    className="d-inline-flex align-items-center justify-content-center rounded-3 mb-3"
                    style={{ width: 48, height: 48, background: c.disabled ? '#f1f5f9' : c.bg, color: c.disabled ? '#64748b' : c.color }}
                  >
                    {c.disabled ? <Lock size={20} /> : <Icon size={22} />}
                  </div>
                  <h2 className="h5 fw-bold mb-2" style={{ color: '#0f172a' }}>{c.title}</h2>
                  <p className="small flex-grow-1 mb-3" style={{ color: '#475569', lineHeight: 1.55 }}>{c.description}</p>
                  {c.disabled ? (
                    <span className="badge text-bg-secondary align-self-start rounded-pill px-3 py-2">Unavailable</span>
                  ) : (
                    <Link to={c.to} className="btn btn-light border fw-semibold btn-sm rounded-3 py-2 d-inline-flex align-items-center justify-content-between">
                      <span>Continue to Login</span> <ArrowRight size={14} />
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
