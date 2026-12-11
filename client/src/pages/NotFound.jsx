import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Compass } from 'lucide-react';
import BrandLogo from '../components/brand/BrandLogo.jsx';
import { useSchoolBranding } from '../utils/schoolBranding.js';

export default function NotFound() {
  const { t } = useTranslation();
  const { school, isSchool, name, primaryColor, primaryInk } = useSchoolBranding();

  return (
    <div className="text-center py-5 px-3">
      <div className="d-inline-flex justify-content-center mb-3">
        <BrandLogo school={school} tile />
      </div>
      <div className="mb-2">
        <Compass size={38} style={{ color: primaryColor }} />
      </div>
      {isSchool ? <div className="small fw-semibold text-muted mb-1">{name}</div> : null}
      <h1 className="h4 fw-bold">404</h1>
      <p className="text-muted">
        {t('errors.notFound', { defaultValue: 'This page does not exist or is not available for your role.' })}
      </p>
      <Link
        to="/"
        className="btn btn-sm fw-semibold px-3"
        style={{ background: primaryColor, borderColor: primaryColor, color: primaryInk }}
      >
        {t('public.backHome', { defaultValue: 'Back to dashboard' })}
      </Link>
    </div>
  );
}
