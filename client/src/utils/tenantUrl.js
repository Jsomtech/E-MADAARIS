/**
 * Returns a clickable URL for a school tenant:
 * - In local development (`localhost` / `127.0.0.1`), uses `?school=<slug>` on the local dev origin so
 *   links work immediately before production wildcard DNS (`*.emadaaris.jsomtech.com`) is configured.
 * - In production, uses the verified custom domain or `{subdomain}.emadaaris.jsomtech.com`.
 */
export function isLocalDevOrigin() {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1';
}

export function getSchoolAccessUrl(school, path = '/') {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const sub = school?.subdomain;
  if (isLocalDevOrigin() && sub) {
    const sep = cleanPath.includes('?') ? '&' : '?';
    return `${window.location.origin}${cleanPath}${sep}school=${encodeURIComponent(sub)}`;
  }
  if (school?.canonical_url) return `${String(school.canonical_url).replace(/\/$/, '')}${cleanPath}`;
  if (sub) return `https://${sub}.emadaaris.jsomtech.com${cleanPath}`;
  return null;
}

export function getCanonicalSchoolUrl(school) {
  if (school?.canonical_url) return school.canonical_url;
  if (school?.subdomain) return `https://${school.subdomain}.emadaaris.jsomtech.com`;
  return null;
}
