import { AlertTriangle, Clock, Mail, Wrench } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';
import { SchoolCrest } from '../../components/layout/SchoolSiteLayout.jsx';

export default function SchoolMaintenance() {
  const { tenant, school, mode } = useTenant();
  const isSuspended = mode === 'suspended';
  const m = tenant?.maintenance || {};

  return (
    <div className="school-maintenance-shell min-vh-100 d-flex align-items-center justify-content-center px-3 py-5">
      <div className="school-elevated-card p-4 p-md-5 text-center" style={{ maxWidth: 540 }}>
        <div className="d-flex justify-content-center mb-3">
          <SchoolCrest school={school} size={56} />
        </div>
        <div className={`mx-auto mb-3 d-inline-flex align-items-center justify-content-center rounded-circle p-3 ${isSuspended ? 'bg-danger bg-opacity-10 text-danger' : 'bg-warning bg-opacity-10 text-warning'}`}>
          {isSuspended ? <AlertTriangle size={28} /> : <Wrench size={28} />}
        </div>
        <div className="small text-uppercase fw-bold mb-1" style={{ color: '#64748b' }}>{school?.school_name || 'School Portal'}</div>
        <h2 className="fw-bold mb-3" style={{ color: '#0f172a' }}>
          {isSuspended
            ? (school?.status === 'pending_approval'
              ? 'School Portal Pending Approval'
              : school?.status === 'expired'
                ? 'School Subscription Expired'
                : 'School Portal Suspended')
            : 'Scheduled Maintenance in Progress'}
        </h2>
        <p className="mb-3" style={{ color: '#475569' }}>
          {isSuspended
            ? (tenant?.message || 'Access to this school portal is currently suspended. Please contact your school administration.')
            : (m.message || 'This school website and portal are temporarily offline for scheduled maintenance.')}
        </p>
        {!isSuspended && m.eta ? (
          <div className="d-inline-flex align-items-center justify-content-center gap-2 px-3 py-2 rounded-pill border small fw-semibold mb-3" style={{ background: '#f8fafc', color: '#0f172a' }}>
            <Clock size={14} /> Estimated return: {m.eta}
          </div>
        ) : null}
        {school?.email ? (
          <div className="small d-flex align-items-center justify-content-center gap-1 pt-2 border-top" style={{ color: '#475569' }}>
            <Mail size={14} /> Support: {school.email}
          </div>
        ) : null}
      </div>
    </div>
  );
}
