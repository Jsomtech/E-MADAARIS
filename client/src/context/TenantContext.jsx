import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { API_BASE, apiGet } from '../api/client.js';
import { contrastInkFor, extractLogoPalette } from '../utils/logoPalette.js';
import { clearTenantPwaCache } from '../services/pwa.js';

const TenantContext = createContext(null);

const PRIVATE_PREFIXES = [
  '/login', '/student/login', '/parent/login', '/teacher/login', '/staff/login', '/admin/login',
  '/dashboard', '/account', '/notifications', '/super-admin', '/platform-support', '/school-admin', '/teacher',
  '/student', '/parent', '/finance', '/registrar', '/hr', '/librarian', '/school', '/m/', '/auth/',
];

function upsertMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!content) {
    if (el) el.remove();
    return;
  }
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel, href) {
  let el = document.head.querySelector(`link[rel="${rel}"]`);
  if (!href) {
    if (el && rel === 'canonical') el.remove();
    return;
  }
  if (rel === 'manifest' && el) {
    if (el.getAttribute('href') === href) return;
    // Replacing the <link rel="manifest"> node prompts Chromium to re-fetch & re-evaluate installability immediately.
    const next = el.cloneNode(true);
    next.setAttribute('href', href);
    el.replaceWith(next);
    return;
  }
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function upsertJsonLd(data) {
  const existing = document.getElementById('school-jsonld');
  if (!data) {
    if (existing) existing.remove();
    return;
  }
  const el = existing || document.createElement('script');
  el.id = 'school-jsonld';
  el.type = 'application/ld+json';
  el.textContent = JSON.stringify(data);
  if (!existing) document.head.appendChild(el);
}

export function TenantProvider({ children }) {
  const location = useLocation();
  const [tenant, setTenant] = useState({ mode: 'platform', school: null, website: null, capabilities: {} });
  const [logoPalette, setLogoPalette] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    try {
      const { data } = await apiGet('/public/site/bootstrap');
      setTenant(data || { mode: 'platform', school: null, website: null, capabilities: {} });
      setError(null);
      return data;
    } catch (e) {
      setError(e?.message || 'Unable to load tenant context');
      setTenant((prev) => prev || { mode: 'platform', school: null, website: null, capabilities: {} });
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap, location.search]);

  useEffect(() => {
    const onUpdated = () => {
      clearTenantPwaCache();
      loadBootstrap();
    };
    window.addEventListener('emadaaris:tenant-branding-updated', onUpdated);
    return () => window.removeEventListener('emadaaris:tenant-branding-updated', onUpdated);
  }, [loadBootstrap]);

  // Automatically extract brand colors from school logo whenever logo_url exists and auto-logo colors are active.
  useEffect(() => {
    let alive = true;
    const logoUrl = tenant?.school?.logo_url;
    if (!logoUrl) {
      setLogoPalette(null);
      return undefined;
    }
    const devSub = import.meta.env.DEV && typeof window !== 'undefined'
      ? (sessionStorage.getItem('emadaaris.devTenant') || '')
      : '';
    const sameOriginLogo = tenant?.school?.id
      ? `${API_BASE}/public/site/logo-image?s=${encodeURIComponent(tenant.school.id)}${devSub ? `&__tenant=${encodeURIComponent(devSub)}` : ''}`
      : null;
    extractLogoPalette(logoUrl, sameOriginLogo).then((pal) => {
      if (alive) setLogoPalette(pal);
    });
    return () => { alive = false; };
  }, [tenant?.school?.logo_url, tenant?.school?.id]);

  // Compute resolved colors consistently across website, dashboards, CSS variables, and PWA metadata.
  const activeColors = useMemo(() => {
    const school = tenant?.school;
    const theme = tenant?.website?.theme || {};
    const useAutoLogo = (school?.use_logo_colors ?? theme?.useLogoColors) !== false && Boolean(logoPalette);
    const primaryColor = useAutoLogo
      ? logoPalette.primaryColor
      : (school?.primary_color || theme?.primaryColor || '#0f4ea3');
    const secondaryColor = useAutoLogo
      ? logoPalette.secondaryColor
      : (school?.secondary_color || theme?.secondaryColor || '#0a2b5c');
    const accentColor = useAutoLogo
      ? logoPalette.accentColor
      : (school?.accent_color || theme?.accentColor || '#38bdf8');
    return {
      primaryColor,
      secondaryColor,
      accentColor,
      accentInk: contrastInkFor(accentColor),
      primaryInk: contrastInkFor(primaryColor),
      fromLogo: useAutoLogo,
    };
  }, [tenant?.school, tenant?.website?.theme, logoPalette]);

  // Apply school CSS variables, document metadata, favicon, manifest, theme-color & JSON-LD
  useEffect(() => {
    const root = document.documentElement;
    const isSchoolHost = ['school', 'portal_only', 'maintenance', 'suspended'].includes(tenant?.mode);
    const school = tenant?.school;
    const theme = tenant?.website?.theme;
    const seo = tenant?.website?.seo;
    const pathname = location.pathname || '/';
    const isPrivate = PRIVATE_PREFIXES.some((p) => pathname === p || pathname.startsWith(p));

    if (isSchoolHost && school) {
      root.style.setProperty('--school-primary', activeColors.primaryColor);
      root.style.setProperty('--school-secondary', activeColors.secondaryColor);
      root.style.setProperty('--school-accent', activeColors.accentColor);
      root.style.setProperty('--school-accent-ink', activeColors.accentInk);
      root.style.setProperty('--school-primary-ink', activeColors.primaryInk);
      if (theme?.fontFamily) {
        root.style.setProperty('--school-font', `${theme.fontFamily}, Inter, system-ui, sans-serif`);
      }

      const shortName = school.short_name || school.school_name || 'School Portal';
      const title = isPrivate
        ? `${shortName} Portal`
        : (seo?.title || `${school.school_name} — Official Website`);
      const description = seo?.description || school.description || `${school.school_name} official website and portals.`;
      const origin = school.canonicalOrigin || window.location.origin;
      const canonical = `${origin}${pathname === '/' ? '' : pathname}`;
      const allowIndex = tenant.mode === 'school' && !isPrivate && seo?.indexingEnabled !== false;
      const iconHref = school.favicon_url || theme?.faviconUrl || school.logo_url || '/favicon.svg';
      const devSub = import.meta.env.DEV && typeof window !== 'undefined'
        ? (sessionStorage.getItem('emadaaris.devTenant') || '')
        : '';
      const manifestVersion = encodeURIComponent(
        [school.id, school.favicon_url || '', school.logo_url || '', activeColors.primaryColor, school.school_name || ''].join(':'),
      );
      const devParam = devSub ? `&__tenant=${encodeURIComponent(devSub)}` : '';

      document.title = title;
      upsertMeta('name', 'description', description);
      upsertMeta('name', 'robots', allowIndex ? 'index, follow' : 'noindex, nofollow');
      upsertMeta('name', 'theme-color', activeColors.primaryColor);
      upsertMeta('name', 'apple-mobile-web-app-title', shortName);
      upsertMeta('property', 'og:type', 'website');
      upsertMeta('property', 'og:title', title);
      upsertMeta('property', 'og:description', description);
      upsertMeta('property', 'og:url', canonical);
      upsertMeta('property', 'og:image', seo?.ogImage || school.banner_url || school.logo_url || '');
      upsertLink('canonical', canonical);
      upsertLink('icon', iconHref);
      upsertLink('apple-touch-icon', school.favicon_url || school.logo_url || '/apple-touch-icon.png');
      upsertLink('manifest', `/api/v1/public/site/manifest.webmanifest?s=${encodeURIComponent(school.id)}&v=${manifestVersion}${devParam}`);

      if (allowIndex) {
        const contact = tenant?.website?.contact_info || {};
        upsertJsonLd({
          '@context': 'https://schema.org',
          '@type': 'EducationalOrganization',
          name: school.school_name,
          description,
          url: origin,
          logo: school.logo_url || undefined,
          email: contact.email || undefined,
          telephone: contact.phone || undefined,
          address: contact.address ? {
            '@type': 'PostalAddress',
            streetAddress: contact.address,
            addressLocality: school.city || undefined,
            addressCountry: school.country || undefined,
          } : undefined,
        });
      } else {
        upsertJsonLd(null);
      }
    } else {
      root.style.removeProperty('--school-primary');
      root.style.removeProperty('--school-secondary');
      root.style.removeProperty('--school-accent');
      root.style.removeProperty('--school-accent-ink');
      root.style.removeProperty('--school-primary-ink');
      root.style.removeProperty('--school-font');
      document.title = 'E-MADAARIS — Smart Multi-Tenant School SaaS';
      upsertMeta('name', 'robots', isPrivate ? 'noindex, nofollow' : 'index, follow');
      upsertMeta('name', 'theme-color', '#6027ff');
      upsertMeta('name', 'apple-mobile-web-app-title', 'E-MADAARIS');
      upsertMeta('property', 'og:image', '');
      upsertLink('icon', '/favicon.svg');
      upsertLink('apple-touch-icon', '/apple-touch-icon.png');
      upsertLink('manifest', '/api/v1/public/site/manifest.webmanifest');
      upsertLink('canonical', null);
      upsertJsonLd(null);
    }
  }, [tenant, activeColors, location.pathname]);

  const value = useMemo(() => ({
    tenant,
    mode: tenant?.mode || 'platform',
    school: tenant?.school || null,
    website: tenant?.website || null,
    capabilities: tenant?.capabilities || {},
    activeColors,
    logoPalette,
    isSchoolHost: ['school', 'portal_only', 'maintenance', 'suspended'].includes(tenant?.mode),
    loading,
    error,
    reload: loadBootstrap,
  }), [tenant, activeColors, logoPalette, loading, error, loadBootstrap]);

  return <TenantContext.Provider value={value}>{children}</TenantContext.Provider>;
}

export function useTenant() {
  const ctx = useContext(TenantContext);
  if (!ctx) throw new Error('useTenant must be used inside TenantProvider');
  return ctx;
}

export function useOptionalTenant() {
  return useContext(TenantContext);
}
