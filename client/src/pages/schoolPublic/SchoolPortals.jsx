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
      color: '#5b3df5',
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
      disabled: parentDisabled,
    },
    {
      title: 'Teacher Portal',
      description: 'Manage your classes, lessons, assignments, marks entry, attendance, and student notices.',
      to: '/teacher/login',
      icon: BookOpenCheck,
      color: '#0d9488',
      disabled: false,
    },
    {
      title: 'Staff Portal',
      description: 'Registrar, accountant, librarian, HR, exam officer, and support staff workspace.',
      to: '/staff/login',
      icon: Briefcase,
      color: '#d97706',
      disabled: false,
    },
    {
      title: 'School Administration',
      description: 'Principal and School Admin portal for school settings, academics, finance, and website management.',
      to: '/admin/login',
      icon: ShieldCheck,
      color: '#334155',
      disabled: false,
    },
  ];

  return (
    <div className="py-5 bg-light min-vh-100 d-flex align-items-center">
      <div className="container" style={{ maxWidth: 980 }}>
        <div className="text-center mb-5">
          <div className="d-inline-flex align-items-center justify-content-center mb-3">
            <SchoolCrest school={school} size={56} />
          </div>
          <h1 className="fw-bold mb-2">Welcome to {school?.school_name || 'Your School'}</h1>
          <p className="text-muted mb-3">Choose your portal to continue securely.</p>
          {mode !== 'portal_only' ? (
            <Link to="/" className="btn btn-sm btn-outline-secondary rounded-pill d-inline-flex align-items-center gap-1">
              <ArrowLeft size={14} /> Back to School Website
            </Link>
          ) : null}
        </div>

        <div className="row g-4 justify-content-center">
          {cards.map((c) => {
            const Icon = c.icon;
            return (
              <div key={c.title} className="col-md-6 col-lg-4">
                <div className={`card border rounded-4 p-4 h-100 bg-white shadow-xs ${c.disabled ? 'opacity-60' : ''}`}>
                  <div
                    className="d-inline-flex align-items-center justify-content-center rounded-3 text-white mb-3"
                    style={{ width: 46, height: 46, background: c.disabled ? '#94a3b8' : c.color }}
                  >
                    {c.disabled ? <Lock size={20} /> : <Icon size={22} />}
                  </div>
                  <h5 className="fw-bold mb-2">{c.title}</h5>
                  <p className="small text-muted flex-grow-1">{c.description}</p>
                  {c.disabled ? (
                    <span className="badge text-bg-secondary align-self-start">Unavailable</span>
                  ) : (
                    <Link to={c.to} className="btn btn-light border fw-semibold btn-sm d-inline-flex align-items-center justify-content-between">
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
