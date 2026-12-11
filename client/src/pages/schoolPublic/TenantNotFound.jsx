import { Globe, ShieldAlert } from 'lucide-react';
import { useTenant } from '../../context/TenantContext.jsx';

export default function TenantNotFound() {
  const { tenant, mode } = useTenant();
  const baseDomain = tenant?.baseDomain || 'emadaaris.jsomtech.com';
  const isReserved = mode === 'reserved';

  return (
    <div className="school-maintenance-shell min-vh-100 d-flex align-items-center justify-content-center px-3 py-5">
      <div className="school-elevated-card p-4 p-md-5 text-center" style={{ maxWidth: 520 }}>
        <div className="mx-auto mb-3 d-inline-flex align-items-center justify-content-center rounded-circle p-3" style={{ background: '#f1f5f9', color: '#475569' }}>
          {isReserved ? <ShieldAlert size={28} /> : <Globe size={28} />}
        </div>
        <h2 className="fw-bold mb-2" style={{ color: '#0f172a' }}>
          {isReserved ? 'Reserved Platform Subdomain' : 'School Subdomain Not Found'}
        </h2>
        <p className="small mb-4" style={{ color: '#475569' }}>
          {isReserved
            ? `The subdomain "${tenant?.subdomain || ''}" is reserved by the E-MADAARIS platform.`
            : `No active school website or portal is registered at "${tenant?.host || 'this domain'}". Verify the spelling of your school's address or return to the main E-MADAARIS platform.`}
        </p>
        <a href={`https://${baseDomain}`} className="btn btn-primary px-4 rounded-3 fw-semibold">
          Go to E-MADAARIS Platform
        </a>
      </div>
    </div>
  );
}
