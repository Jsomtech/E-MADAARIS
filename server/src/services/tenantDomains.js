import { env } from '../config/env.js';

export const DEFAULT_RESERVED_SUBDOMAINS = new Set([
  'www', 'admin', 'superadmin', 'api', 'app', 'mail', 'smtp', 'imap', 'pop', 'webmail',
  'support', 'help', 'billing', 'payments', 'docs', 'status', 'cdn', 'static', 'assets',
  'auth', 'login', 'portal', 'platform', 'emadaaris', 'jsomtech',
]);

export const SUBDOMAIN_RE = /^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$/;
const HOSTNAME_RE = /^[a-z0-9.-]{1,253}$/;

export const SCHOOL_SELECT_FULL = 'id, school_name, short_name, subdomain, registration_number, logo_url, banner_url, description, educational_levels, school_type, email, phone, country, region, city, address, status, maintenance_mode, maintenance_message, maintenance_eta, feature_overrides';
export const SCHOOL_SELECT_LEGACY = 'id, school_name, registration_number, logo_url, school_type, email, phone, country, region, city, address, status';

const tenantCache = new Map();
const verifiedDomainOrigins = new Map(); // host -> expiresAt
const CACHE_TTL_MS = 15_000;

export function invalidateTenantCache(key = null) {
  if (!key) {
    tenantCache.clear();
    verifiedDomainOrigins.clear();
    return;
  }
  const needle = String(key).toLowerCase();
  for (const k of tenantCache.keys()) {
    if (k.includes(needle)) tenantCache.delete(k);
  }
  verifiedDomainOrigins.delete(needle);
}

/** Strips port/trailing dot, lowercases, and rejects invalid hostname syntax. */
export function normalizeHost(rawHost) {
  if (!rawHost) return '';
  const first = String(rawHost).split(',')[0].trim().toLowerCase();
  const withoutPort = first.replace(/:\d+$/, '').replace(/\.$/, '');
  if (!withoutPort || !HOSTNAME_RE.test(withoutPort) || withoutPort.includes('..')) return '';
  return withoutPort;
}

/** Generates a URL-safe subdomain candidate from an arbitrary school name. */
export function slugifySubdomain(name) {
  const base = String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 40)
    .replace(/-+$/, '');
  return base.length >= 3 ? base : '';
}

export function isReservedSubdomain(slug, extraSet = null) {
  const s = String(slug || '').trim().toLowerCase();
  return DEFAULT_RESERVED_SUBDOMAINS.has(s) || Boolean(extraSet?.has?.(s));
}

export function isValidSubdomainSlug(slug, extraReserved = null) {
  const s = String(slug || '').trim().toLowerCase();
  if (!SUBDOMAIN_RE.test(s)) return false;
  if (isReservedSubdomain(s, extraReserved)) return false;
  return true;
}

/**
 * Classifies a normalized request hostname relative to PLATFORM_BASE_DOMAIN (`emadaaris.jsomtech.com`).
 */
export function classifyHost(rawHost, baseDomain = env.platformBaseDomain) {
  const host = normalizeHost(rawHost);
  const base = normalizeHost(baseDomain);
  if (!host) return { kind: 'invalid', host: '', subdomain: null };

  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return { kind: 'local', host, subdomain: null };
  }
  if (host.endsWith('.localhost')) {
    const sub = host.slice(0, -'.localhost'.length);
    if (isReservedSubdomain(sub)) return { kind: 'reserved', host, subdomain: sub };
    if (SUBDOMAIN_RE.test(sub)) return { kind: 'school_subdomain', host, subdomain: sub };
    return { kind: 'invalid', host, subdomain: null };
  }
  if (host.endsWith('.vercel.app')) {
    return { kind: 'platform_preview', host, subdomain: null };
  }
  if (host === base) {
    return { kind: 'platform', host, subdomain: null };
  }
  const suffix = `.${base}`;
  if (host.endsWith(suffix)) {
    const sub = host.slice(0, -suffix.length);
    if (!sub || sub.includes('.')) return { kind: 'invalid', host, subdomain: null };
    if (isReservedSubdomain(sub)) return { kind: 'reserved', host, subdomain: sub };
    if (!SUBDOMAIN_RE.test(sub)) return { kind: 'invalid', host, subdomain: null };
    return { kind: 'school_subdomain', host, subdomain: sub };
  }
  return { kind: 'custom_domain', host, subdomain: null };
}

/** Computes canonical school origin URL from subdomain or verified primary custom domain. */
export function schoolCanonicalOrigin(school, domains = []) {
  const verifiedPrimary = (domains || []).find(
    (d) => d.is_primary && d.verification_status === 'verified' && d.domain,
  );
  if (verifiedPrimary?.domain) return `https://${verifiedPrimary.domain}`;
  if (school?.subdomain) return `https://${school.subdomain}.${env.platformBaseDomain}`;
  return env.frontendUrl;
}

/** Builds an honest, school-branded default website payload seeded strictly from real school metadata. */
export function buildDefaultWebsiteContent(school, settings = null) {
  const name = school?.school_name || 'Our School';
  const shortName = school?.short_name || name;
  const location = [school?.city, school?.region, school?.country].filter(Boolean).join(', ');
  const levels = Array.isArray(school?.educational_levels) && school.educational_levels.length
    ? school.educational_levels
    : (school?.school_type === 'primary'
      ? ['Primary School']
      : school?.school_type === 'secondary'
        ? ['Secondary School']
        : ['Primary School', 'Secondary School']);
  const brandColors = settings?.branding || {};

  return {
    theme: {
      primaryColor: brandColors.primaryColor || '#0f4ea3',
      secondaryColor: brandColors.secondaryColor || '#0a2b5c',
      accentColor: brandColors.accentColor || '#38bdf8',
      useLogoColors: brandColors.useLogoColors !== false,
      fontFamily: brandColors.fontFamily || 'Inter',
      faviconUrl: brandColors.faviconUrl || school?.logo_url || '',
      footerText: brandColors.footerText || `© ${new Date().getFullYear()} ${name}. All rights reserved.`,
      showPoweredBy: brandColors.showPoweredBy !== false,
    },
    seo: {
      title: `${name} — Official School Portal & Website`,
      description: school?.description || `${name} (${location || 'Somalia'}) — Admissions, Academic Programs, News, and Student/Parent/Staff Portals.`,
      ogImage: school?.banner_url || school?.logo_url || '',
      indexingEnabled: true,
    },
    navigation: {
      showAbout: true,
      showAcademics: true,
      showAdmissions: true,
      showNews: true,
      showGallery: true,
      showContact: true,
      showPortals: true,
    },
    homepage: {
      motto: 'Learn • Excel • Lead',
      welcomeBadge: 'Quality Education for a Better Future',
      headline: `Welcome to ${name}`,
      intro: school?.description || 'Empowering students with knowledge, skills and values to build a brighter tomorrow.',
      bannerUrl: school?.banner_url || '',
      aboutImageUrl: school?.banner_url || '',
      primaryCtaLabel: 'Apply for Admission',
      primaryCtaHref: '/admissions',
      secondaryCtaLabel: 'Explore Our School',
      secondaryCtaHref: '/about',
      loginWaveTagline: 'Building a Brighter Future Together',
      highlights: [
        { title: 'Structured Academics', text: `${levels.join(' & ')} curriculum guided by qualified educators.` },
        { title: 'Parent & Student Portals', text: 'Real-time attendance, exam results, timetables, and school updates.' },
        { title: 'Verified School Records', text: 'Official digital academic tracking and verifiable school credentials.' },
      ],
    },
    about: {
      history: `${name} serves families${location ? ` in ${location}` : ''} with a commitment to academic excellence and community values.`,
      aboutUs: school?.description || `${name} partners with families to provide safe classrooms, continuous assessment, and holistic student development.`,
      mission: 'To inspire lifelong learning through strong teaching, discipline, and supportive school-home collaboration.',
      vision: 'Empowering every learner with academic confidence, integrity, and practical skills for the future.',
      values: ['Academic Excellence', 'Integrity & Respect', 'Community Partnership', 'Continuous Growth'],
      leadership: [],
      achievements: [],
    },
    academics: {
      overview: `Explore the educational levels and core academic programs offered at ${name}.`,
      levels: levels.map((lvl) => ({
        name: lvl,
        description: `Comprehensive instruction and continuous evaluation for ${lvl} learners.`,
      })),
    },
    admissions_info: {
      headline: `Admissions at ${name}`,
      intro: 'Complete the online application below to express interest. Our admissions office reviews every submission and contacts parents with placement details.',
      requirements: [
        'Completed student & guardian contact details',
        'Previous school academic record or transfer reference (if applicable)',
        'Copy of birth record or identification during in-person verification',
      ],
      instructions: 'After submitting your application, keep your confirmation reference number. School administrators will contact you by phone or email for placement confirmation.',
      openingDates: 'Admissions Open',
      onlineApplicationsEnabled: true,
    },
    contact_info: {
      phone: school?.phone || '',
      email: school?.email || '',
      address: school?.address || location,
      locationLabel: location,
      officeHours: 'Saturday – Thursday · 07:30 – 15:30',
      social: { facebook: '', instagram: '', x: '', youtube: '', website: '' },
    },
  };
}

/** Ensures a school query still works cleanly if migration 0033 has not been executed yet. */
export async function fetchSchoolSafe(supabase, column, value) {
  const full = await supabase.from('schools').select(SCHOOL_SELECT_FULL).eq(column, value).maybeSingle();
  if (!full.error) return { data: full.data, schemaReady: true };
  if (!/could not find|does not exist|schema cache|unknown column/i.test(full.error.message || '')) {
    return { data: null, error: full.error, schemaReady: true };
  }
  const legacy = await supabase.from('schools').select(SCHOOL_SELECT_LEGACY).eq(column, value).maybeSingle();
  return { data: legacy.data, error: legacy.error, schemaReady: false };
}

/** Merges subscription plan features with per-school feature_overrides (overrides always win). */
export function computeEffectiveFeatures(subscription, school) {
  const map = {};
  for (const [k, v] of Object.entries(subscription?.features || {})) {
    map[k] = v?.enabled !== false;
  }
  const overrides = school?.feature_overrides || {};
  for (const [k, v] of Object.entries(overrides)) {
    if (typeof v === 'boolean') map[k] = v;
  }
  return map;
}

/** Checks if an origin hostname belongs to any verified school domain (used for dynamic CORS). */
export async function isAllowedDynamicOrigin(supabase, origin) {
  if (!origin) return false;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  const host = normalizeHost(parsed.host);
  if (!host) return false;
  const info = classifyHost(host);
  if (info.kind === 'local' || info.kind === 'platform' || info.kind === 'platform_preview') {
    return true;
  }
  if (info.kind === 'school_subdomain' && parsed.protocol === 'https:') {
    return true;
  }
  if (info.kind === 'custom_domain' && parsed.protocol === 'https:' && supabase) {
    const cached = verifiedDomainOrigins.get(host);
    if (cached && cached > Date.now()) return true;
    const { data } = await supabase.from('school_domains')
      .select('id, school_id')
      .ilike('domain', host)
      .eq('verification_status', 'verified')
      .maybeSingle();
    if (data?.school_id) {
      verifiedDomainOrigins.set(host, Date.now() + CACHE_TTL_MS * 4);
      return true;
    }
  }
  return false;
}

/**
 * Resolves the authoritative tenant from the request hostname.
 * Never trusts body `school_id` for access decisions.
 */
export async function resolveTenantFromRequest(req, supabase) {
  const overrideSlug = env.allowTenantHeaderOverride
    ? String(req.headers['x-tenant-subdomain'] || req.query?.__tenant || '').trim().toLowerCase()
    : '';

  const rawHost = req.headers['x-forwarded-host'] || req.headers.host || '';
  const classification = overrideSlug
    ? (isReservedSubdomain(overrideSlug)
      ? { kind: 'reserved', host: `${overrideSlug}.${env.platformBaseDomain}`, subdomain: overrideSlug }
      : (SUBDOMAIN_RE.test(overrideSlug)
        ? { kind: 'school_subdomain', host: `${overrideSlug}.${env.platformBaseDomain}`, subdomain: overrideSlug }
        : { kind: 'invalid', host: rawHost, subdomain: null }))
    : classifyHost(rawHost);

  if (classification.kind === 'platform' || classification.kind === 'platform_preview' || classification.kind === 'local') {
    return {
      mode: 'platform',
      host: classification.host,
      baseDomain: env.platformBaseDomain,
      subdomain: null,
      school: null,
    };
  }
  if (classification.kind === 'reserved') {
    return {
      mode: 'reserved',
      host: classification.host,
      baseDomain: env.platformBaseDomain,
      subdomain: classification.subdomain,
      school: null,
    };
  }
  if (classification.kind === 'invalid' || !supabase) {
    return {
      mode: 'unknown',
      host: classification.host,
      baseDomain: env.platformBaseDomain,
      subdomain: null,
      school: null,
    };
  }

  const cacheKey = classification.kind === 'school_subdomain'
    ? `sub:${classification.subdomain}`
    : `dom:${classification.host}`;
  const cached = tenantCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  let school = null;
  if (classification.kind === 'school_subdomain') {
    const res = await fetchSchoolSafe(supabase, 'subdomain', classification.subdomain);
    school = res.data;
    if (!school) {
      // Fallback: check verified subdomain row in school_domains
      const fullHost = `${classification.subdomain}.${env.platformBaseDomain}`;
      const { data: dom } = await supabase.from('school_domains')
        .select('school_id')
        .ilike('domain', fullHost)
        .eq('verification_status', 'verified')
        .maybeSingle();
      if (dom?.school_id) {
        const resById = await fetchSchoolSafe(supabase, 'id', dom.school_id);
        school = resById.data;
      }
    }
  } else if (classification.kind === 'custom_domain') {
    const { data: dom } = await supabase.from('school_domains')
      .select('school_id, verification_status')
      .ilike('domain', classification.host)
      .eq('verification_status', 'verified')
      .maybeSingle();
    if (dom?.school_id) {
      const resById = await fetchSchoolSafe(supabase, 'id', dom.school_id);
      school = resById.data;
    }
  }

  if (!school) {
    const unknownResult = {
      mode: 'unknown',
      host: classification.host,
      baseDomain: env.platformBaseDomain,
      subdomain: classification.subdomain,
      school: null,
    };
    tenantCache.set(cacheKey, { expiresAt: Date.now() + 5000, value: unknownResult });
    return unknownResult;
  }

  const [settingsRes, subsRes, domainsRes] = await Promise.all([
    supabase.from('school_settings').select('*').eq('school_id', school.id).maybeSingle(),
    supabase.from('school_subscriptions')
      .select('id, status, billing_cycle, start_date, end_date, trial_end_date, grace_period_end, plan_id')
      .eq('school_id', school.id).order('created_at', { ascending: false }).limit(1),
    supabase.from('school_domains').select('*').eq('school_id', school.id).order('is_primary', { ascending: false }),
  ]);

  let subscription = subsRes.data?.[0] || null;
  if (subscription?.plan_id) {
    const [{ data: plan }, { data: pf }] = await Promise.all([
      supabase.from('subscription_plans').select('id, name, max_students, max_staff, max_storage_mb, trial_days')
        .eq('id', subscription.plan_id).maybeSingle(),
      supabase.from('plan_features').select('feature_key, enabled, limit_value')
        .eq('plan_id', subscription.plan_id),
    ]);
    subscription = {
      ...subscription,
      plan: plan || null,
      features: Object.fromEntries((pf || []).map((f) => [f.feature_key, { enabled: f.enabled, limit: f.limit_value }])),
    };
  }

  const domains = domainsRes.data || [];
  const features = computeEffectiveFeatures(subscription, school);
  const maintenance = {
    active: Boolean(school.maintenance_mode) || school.status === 'maintenance',
    message: school.maintenance_message || 'This school portal is undergoing scheduled maintenance. Please check back shortly.',
    eta: school.maintenance_eta || null,
  };

  const resolved = {
    mode: 'school',
    host: classification.host,
    baseDomain: env.platformBaseDomain,
    subdomain: school.subdomain || classification.subdomain,
    school,
    settings: settingsRes.data || null,
    subscription,
    features,
    domains,
    primaryOrigin: schoolCanonicalOrigin(school, domains),
    maintenance,
  };
  tenantCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: resolved });
  return resolved;
}
