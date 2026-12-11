/**
 * Unified branding resolver across subdomain (`useTenant`) and signed-in school profile (`useAuth`).
 * Ensures every role dashboard, layout header, print card, and module displays the active school's
 * name, slogan, logo, favicon, and colors reliably — with graceful fallback to E-MADAARIS defaults.
 */
import { useAuth } from '../context/AuthContext.jsx';
import { useTenant } from '../context/TenantContext.jsx';
import { DEFAULT_LOGO } from '../components/brand/BrandLogo.jsx';
import { contrastInkFor } from './logoPalette.js';

export function useSchoolBranding() {
  const tenant = useTenant();
  const { profile } = useAuth();

  const tenantSchool = tenant?.school || null;
  const authSchool = profile?.school || null;
  const school = tenantSchool || authSchool || null;

  const isSchool = Boolean(school?.id) && profile?.type !== 'platform';
  const website = tenant?.website || null;

  const name = (isSchool ? school?.school_name : null) || 'E-MADAARIS';
  const shortName = (isSchool ? (school?.short_name || school?.school_name) : null) || 'E-MADAARIS';
  const slogan = isSchool
    ? (school?.slogan || website?.homepage?.motto || '')
    : 'Smart Multi-Tenant School SaaS';

  const logoUrl = (isSchool ? school?.logo_url : null) || DEFAULT_LOGO;
  const hasCustomLogo = Boolean(isSchool && school?.logo_url);
  const faviconUrl = (isSchool ? (school?.favicon_url || website?.theme?.faviconUrl || school?.logo_url) : null) || '/favicon.svg';

  // Prefer explicit configured colors if auto-logo is disabled on authSchool/tenantSchool, else tenant activeColors
  const explicitPrimary = school?.primary_color || null;
  const explicitSecondary = school?.secondary_color || null;
  const explicitAccent = school?.accent_color || null;
  const useAuto = school?.use_logo_colors !== false;

  const primaryColor = isSchool
    ? ((!useAuto && explicitPrimary) || tenant?.activeColors?.primaryColor || explicitPrimary || '#0f4ea3')
    : '#6027ff';
  const secondaryColor = isSchool
    ? ((!useAuto && explicitSecondary) || tenant?.activeColors?.secondaryColor || explicitSecondary || '#0a2b5c')
    : '#130c2d';
  const accentColor = isSchool
    ? ((!useAuto && explicitAccent) || tenant?.activeColors?.accentColor || explicitAccent || '#38bdf8')
    : '#a78bfa';

  return {
    school,
    isSchool,
    name,
    shortName,
    slogan,
    logoUrl,
    hasCustomLogo,
    faviconUrl,
    primaryColor,
    secondaryColor,
    accentColor,
    primaryInk: contrastInkFor(primaryColor),
    accentInk: contrastInkFor(accentColor),
    fromLogo: Boolean(tenant?.activeColors?.fromLogo && useAuto),
  };
}
