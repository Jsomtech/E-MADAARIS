import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db, requireDb } from '../config/supabase.js';
import { env } from '../config/env.js';
import { ApiError } from '../middleware/error.js';
import { assertSchoolRefs } from '../services/tenantRefs.js';
import { isFeatureEnabled } from '../services/entitlement.js';
import { alertUsers, userIdsWithRoles } from '../services/notify.js';
import { multiTenantSchemaReady, publicAnnouncementColumns } from '../services/schemaSupport.js';
import { buildDefaultWebsiteContent } from '../services/tenantDomains.js';

export const publicSiteRouter = Router();
export const seoRouter = Router();

const publicFormLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

function requireResolvedSchool(req) {
  const t = req.tenant;
  if (!t || t.mode !== 'school' || !t.school?.id) {
    throw new ApiError(404, 'No school website exists at this address.');
  }
  return t;
}

function assertSchoolPubliclyAvailable(tenant) {
  const s = tenant.school?.status;
  if (s === 'suspended' || s === 'archived' || s === 'cancelled') {
    throw new ApiError(403, 'This school website is currently unavailable.');
  }
  if (tenant.maintenance?.active) {
    throw new ApiError(503, tenant.maintenance.message || 'School website is under maintenance.', tenant.maintenance);
  }
}

/**
 * Strips private tenant internals and merges default structure with published website snapshot.
 * Never returns draft_content, private emails beyond contact_info, student counts, or settings overrides.
 */
export function buildPublicBootstrapPayload(tenant, publishedConfig = null) {
  if (!tenant || tenant.mode === 'platform') {
    return {
      mode: 'platform',
      host: tenant?.host || '',
      baseDomain: tenant?.baseDomain || env.platformBaseDomain,
    };
  }
  if (tenant.mode === 'reserved' || tenant.mode === 'unknown') {
    return {
      mode: tenant.mode,
      host: tenant.host || '',
      subdomain: tenant.subdomain || null,
      baseDomain: tenant.baseDomain || env.platformBaseDomain,
    };
  }

  const s = tenant.school;
  const rawLogo = s.logo_url || null;
  const safeSchool = {
    id: s.id,
    school_name: s.school_name,
    short_name: s.short_name || s.school_name,
    subdomain: s.subdomain || tenant.subdomain || null,
    school_type: s.school_type,
    educational_levels: Array.isArray(s.educational_levels) ? s.educational_levels : [],
    logo_url: rawLogo,
    logo_palette_url: rawLogo ? `/api/v1/public/site/logo-image?s=${encodeURIComponent(s.id)}` : null,
    banner_url: s.banner_url || null,
    description: s.description || null,
    country: s.country || null,
    region: s.region || null,
    city: s.city || null,
    canonicalOrigin: tenant.primaryOrigin,
    status: s.status,
  };

  if (tenant.maintenance?.active) {
    return {
      mode: 'maintenance',
      host: tenant.host,
      baseDomain: tenant.baseDomain,
      school: safeSchool,
      maintenance: tenant.maintenance,
    };
  }

  if (s.status === 'suspended' || s.status === 'archived' || s.status === 'cancelled') {
    return {
      mode: 'suspended',
      host: tenant.host,
      baseDomain: tenant.baseDomain,
      school: safeSchool,
      message: 'This school portal is temporarily suspended. Contact your school administration.',
    };
  }

  const websiteEnabled = isFeatureEnabled({ type: 'school', school: s, subscription: tenant.subscription }, 'public_website').ok;
  const admissionsEnabled = isFeatureEnabled({ type: 'school', school: s, subscription: tenant.subscription }, 'online_admissions').ok;
  const parentPortalEnabled = isFeatureEnabled({ type: 'school', school: s, subscription: tenant.subscription }, 'parent_portal').ok;

  const defaults = buildDefaultWebsiteContent(s, tenant.settings);
  const pub = publishedConfig?.published_snapshot || {};
  const website = {
    theme: { ...defaults.theme, ...(pub.theme || {}) },
    seo: { ...defaults.seo, ...(pub.seo || {}) },
    navigation: { ...defaults.navigation, ...(pub.navigation || {}) },
    homepage: { ...defaults.homepage, ...(pub.homepage || {}) },
    about: { ...defaults.about, ...(pub.about || {}) },
    academics: { ...defaults.academics, ...(pub.academics || {}) },
    admissions_info: { ...defaults.admissions_info, ...(pub.admissions_info || {}) },
    contact_info: { ...defaults.contact_info, ...(pub.contact_info || {}) },
    published_at: publishedConfig?.published_at || null,
  };

  return {
    mode: websiteEnabled ? 'school' : 'portal_only',
    host: tenant.host,
    baseDomain: tenant.baseDomain,
    school: safeSchool,
    website,
    capabilities: {
      publicWebsite: websiteEnabled,
      onlineAdmissions: admissionsEnabled && website.admissions_info?.onlineApplicationsEnabled !== false,
      parentPortal: parentPortalEnabled,
    },
  };
}

/** GET /api/v1/public/site/bootstrap — Host-driven branding, website, or maintenance state. */
publicSiteRouter.get('/bootstrap', async (req, res, next) => {
  try {
    const t = req.tenant;
    if (!t || t.mode !== 'school' || !t.school?.id || !env.configured) {
      res.set('Cache-Control', 'no-store');
      return res.json({ data: buildPublicBootstrapPayload(t, null) });
    }
    const ready = await multiTenantSchemaReady().catch(() => false);
    let published = null;
    if (ready) {
      const { data } = await requireDb().from('school_website_configs')
        .select('status, published_snapshot, published_at')
        .eq('school_id', t.school.id)
        .eq('status', 'published')
        .maybeSingle();
      published = data || null;
    }
    res.set('Cache-Control', 'public, max-age=15');
    res.json({ data: buildPublicBootstrapPayload(t, published) });
  } catch (e) { next(e); }
});

/** Same-origin logo proxy strictly for the resolved school's `logo_url` so browser Canvas palette extraction avoids CORS tainting. */
publicSiteRouter.get('/logo-image', async (req, res, next) => {
  try {
    const t = requireResolvedSchool(req);
    const logoUrl = t.school?.logo_url;
    if (!logoUrl) throw new ApiError(404, 'No logo configured');
    let parsed;
    try { parsed = new URL(logoUrl); } catch { throw new ApiError(400, 'Invalid logo URL'); }
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new ApiError(400, 'Unsupported logo URL protocol');
    const h = parsed.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h)) {
      throw new ApiError(403, 'Blocked internal logo URL');
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const upstream = await fetch(parsed.toString(), { signal: controller.signal }).finally(() => clearTimeout(timer));
    if (!upstream.ok) throw new ApiError(502, 'Unable to fetch school logo');
    const ct = upstream.headers.get('content-type') || 'image/png';
    if (!/^image\//i.test(ct)) throw new ApiError(415, 'Logo resource is not an image');
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > 3 * 1024 * 1024) throw new ApiError(413, 'Logo exceeds limit');
    res.setHeader('Content-Type', ct);
    res.setHeader('Cache-Control', 'public, max-age=600');
    res.send(buf);
  } catch (e) { next(e); }
});

/** GET /api/v1/public/site/news — Strictly public announcements (`is_public = true` & `status = published`). */
publicSiteRouter.get('/news', async (req, res, next) => {
  try {
    const t = requireResolvedSchool(req);
    assertSchoolPubliclyAvailable(t);
    const hasPublic = await publicAnnouncementColumns().catch(() => false);
    if (!hasPublic) return res.json({ data: [], total: 0 });

    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 12));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const { data, count, error } = await requireDb().from('announcements')
      .select('id, title, summary, body, image_url, priority, published_at, created_at', { count: 'exact' })
      .eq('school_id', t.school.id)
      .eq('status', 'published')
      .eq('is_public', true)
      .is('class_id', null)
      .order('published_at', { ascending: false, nullsFirst: false })
      .range(offset, offset + limit - 1);
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [], total: count || 0 });
  } catch (e) { next(e); }
});

/** GET /api/v1/public/site/gallery — Public school photos filtered strictly to this school. */
publicSiteRouter.get('/gallery', async (req, res, next) => {
  try {
    const t = requireResolvedSchool(req);
    assertSchoolPubliclyAvailable(t);
    const ready = await multiTenantSchemaReady().catch(() => false);
    if (!ready) return res.json({ data: [] });

    let q = requireDb().from('school_gallery_items')
      .select('id, title, caption, category, image_url, sort_order, created_at')
      .eq('school_id', t.school.id)
      .eq('is_published', true)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: false })
      .limit(100);
    if (req.query.category) q = q.eq('category', String(req.query.category));
    const { data, error } = await q;
    if (error) throw new ApiError(500, error.message);
    res.json({ data: data || [] });
  } catch (e) { next(e); }
});

/** GET /api/v1/public/site/programs — Public class levels & website academics (zero private student data). */
publicSiteRouter.get('/programs', async (req, res, next) => {
  try {
    const t = requireResolvedSchool(req);
    assertSchoolPubliclyAvailable(t);
    const supabase = requireDb();
    const [{ data: classes }, { data: subjects }] = await Promise.all([
      supabase.from('classes').select('id, name, level').eq('school_id', t.school.id).order('level', { ascending: true }).limit(50),
      supabase.from('subjects').select('id, name, code').eq('school_id', t.school.id).order('name').limit(60),
    ]);
    res.json({
      data: {
        classes: classes || [],
        subjects: subjects || [],
        educational_levels: t.school.educational_levels || [],
      },
    });
  } catch (e) { next(e); }
});

/**
 * POST /api/v1/public/site/admissions — Submits an online admission APPLICATION (never creates an active student).
 * School Admin or Registrar must explicitly review and approve inside Admissions before student enrollment.
 */
publicSiteRouter.post('/admissions', publicFormLimiter, async (req, res, next) => {
  try {
    const t = requireResolvedSchool(req);
    assertSchoolPubliclyAvailable(t);
    const admGate = isFeatureEnabled({ type: 'school', school: t.school, subscription: t.subscription }, 'online_admissions');
    if (!admGate.ok) throw new ApiError(admGate.status || 403, admGate.error);
    if (!(await multiTenantSchemaReady().catch(() => false))) {
      throw new ApiError(503, 'Online admissions migration is not applied yet.');
    }

    const body = z.object({
      first_name: z.string().trim().min(2).max(80),
      middle_name: z.string().trim().max(80).optional(),
      last_name: z.string().trim().min(2).max(80).optional(),
      gender: z.enum(['male', 'female']),
      date_of_birth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      previous_school: z.string().trim().max(160).optional(),
      desired_class_id: z.string().uuid().optional().nullable(),
      desired_level: z.string().trim().max(80).optional(),
      guardian_name: z.string().trim().min(2).max(140),
      guardian_phone: z.string().trim().min(5).max(40),
      guardian_email: z.string().email().optional().or(z.literal('')),
      address: z.string().trim().max(300).optional(),
      notes: z.string().trim().max(1000).optional(),
    }).parse(req.body || {});

    const supabase = requireDb();
    if (body.desired_class_id) {
      await assertSchoolRefs(t.school.id, { desired_class_id: body.desired_class_id }, { desired_class_id: 'classes' });
    }

    const appNo = `ADM-${new Date().getFullYear()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
    const { data, error } = await supabase.from('admission_applications').insert({
      school_id: t.school.id,
      application_number: appNo,
      first_name: body.first_name,
      middle_name: body.middle_name || null,
      last_name: body.last_name || null,
      gender: body.gender,
      date_of_birth: body.date_of_birth || null,
      previous_school: body.previous_school || null,
      desired_class_id: body.desired_class_id || null,
      desired_level: body.desired_level || null,
      guardian_name: body.guardian_name,
      guardian_phone: body.guardian_phone,
      guardian_email: body.guardian_email || null,
      address: body.address || null,
      notes: body.notes || null,
      status: 'submitted',
    }).select('id, application_number, first_name, last_name, status, created_at').single();
    if (error) throw new ApiError(500, error.message);

    alertUsers(
      { auth: { type: 'school', schoolId: t.school.id }, log: req.log },
      async (client, sid) => userIdsWithRoles(client, sid, ['school_admin', 'registrar', 'principal']),
      {
        scope: 'school',
        schoolId: t.school.id,
        category: 'general',
        title: `New Admission Application (${data.application_number})`,
        body: `${body.first_name}${body.last_name ? ` ${body.last_name}` : ''} applied via your school website. Review inside Admissions before enrolling.`,
        link: '/school/admissions',
      },
    );

    res.status(201).json({ data });
  } catch (e) { next(e); }
});

/** POST /api/v1/public/site/contact — School-scoped public contact form submission. */
publicSiteRouter.post('/contact', publicFormLimiter, async (req, res, next) => {
  try {
    const t = requireResolvedSchool(req);
    assertSchoolPubliclyAvailable(t);
    if (!(await multiTenantSchemaReady().catch(() => false))) {
      throw new ApiError(503, 'School website contact module requires migration 0033.');
    }

    const body = z.object({
      sender_name: z.string().trim().min(2).max(120),
      sender_email: z.string().email(),
      sender_phone: z.string().trim().max(40).optional(),
      subject: z.string().trim().max(180).optional(),
      message: z.string().trim().min(5).max(3000),
    }).parse(req.body || {});

    const { data, error } = await requireDb().from('school_contact_messages').insert({
      school_id: t.school.id,
      sender_name: body.sender_name,
      sender_email: body.sender_email,
      sender_phone: body.sender_phone || null,
      subject: body.subject || 'Website Contact Inquiry',
      message: body.message,
      status: 'new',
    }).select('id, created_at').single();
    if (error) throw new ApiError(500, error.message);

    alertUsers(
      { auth: { type: 'school', schoolId: t.school.id }, log: req.log },
      async (client, sid) => userIdsWithRoles(client, sid, ['school_admin', 'receptionist']),
      {
        scope: 'school',
        schoolId: t.school.id,
        category: 'general',
        title: `New Website Message from ${body.sender_name}`,
        body: body.subject || body.message.slice(0, 120),
        link: '/school/website',
      },
    );

    res.status(201).json({ data });
  } catch (e) { next(e); }
});

// ── Dynamic SEO: /robots.txt & /sitemap.xml ──────────────────────────────
const PRIVATE_DISALLOW_PATHS = [
  '/login', '/student/login', '/parent/login', '/teacher/login', '/staff/login', '/admin/login',
  '/dashboard', '/account', '/notifications', '/super-admin', '/platform', '/school', '/teacher',
  '/student', '/parent', '/staff', '/principal', '/vice-principal', '/registrar', '/accountant',
  '/exam-officer', '/invigilator', '/m/', '/api/', '/auth/',
];

export function buildRobotsTxt(tenant, publishedConfig = null) {
  const host = tenant?.host || env.platformBaseDomain;
  const origin = tenant?.mode === 'school' ? (tenant.primaryOrigin || `https://${host}`) : `https://${env.platformBaseDomain}`;
  if (tenant?.mode === 'unknown' || tenant?.mode === 'reserved' || tenant?.maintenance?.active || tenant?.school?.status === 'suspended') {
    return 'User-agent: *\nDisallow: /\n';
  }
  const seo = publishedConfig?.published_snapshot?.seo || {};
  if (tenant?.mode === 'school' && seo.indexingEnabled === false) {
    return 'User-agent: *\nDisallow: /\n';
  }
  const rules = [
    'User-agent: *',
    'Allow: /',
    ...PRIVATE_DISALLOW_PATHS.map((p) => `Disallow: ${p}`),
    `Sitemap: ${origin}/sitemap.xml`,
  ];
  return `${rules.join('\n')}\n`;
}

export function buildSitemapXml(tenant, publishedConfig = null) {
  const origin = tenant?.mode === 'school'
    ? (tenant.primaryOrigin || `https://${tenant.host || env.platformBaseDomain}`)
    : `https://${env.platformBaseDomain}`;

  if (tenant?.mode === 'unknown' || tenant?.mode === 'reserved' || tenant?.maintenance?.active || tenant?.school?.status === 'suspended') {
    return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>\n';
  }
  if (tenant?.mode === 'school') {
    const nav = publishedConfig?.published_snapshot?.navigation || {};
    const paths = ['/'];
    if (nav.showAbout !== false) paths.push('/about');
    if (nav.showAcademics !== false) paths.push('/academics');
    if (nav.showAdmissions !== false) paths.push('/admissions');
    if (nav.showNews !== false) paths.push('/news');
    if (nav.showGallery !== false) paths.push('/gallery');
    if (nav.showContact !== false) paths.push('/contact');
    paths.push('/portals');
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...paths.map((p) => `  <url><loc>${origin}${p}</loc><changefreq>weekly</changefreq></url>`),
      '</urlset>',
      '',
    ].join('\n');
  }

  const platformPaths = ['/', '/features', '/pricing', '/about', '/contact', '/faq', '/terms', '/privacy', '/verify'];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...platformPaths.map((p) => `  <url><loc>${origin}${p}</loc><changefreq>weekly</changefreq></url>`),
    '</urlset>',
    '',
  ].join('\n');
}

seoRouter.get('/robots.txt', async (req, res) => {
  let published = null;
  if (req.tenant?.mode === 'school' && req.tenant.school?.id && env.configured) {
    published = await db()?.from('school_website_configs')
      .select('published_snapshot').eq('school_id', req.tenant.school.id).maybeSingle().then((r) => r.data).catch(() => null);
  }
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.send(buildRobotsTxt(req.tenant, published));
});

seoRouter.get('/sitemap.xml', async (req, res) => {
  let published = null;
  if (req.tenant?.mode === 'school' && req.tenant.school?.id && env.configured) {
    published = await db()?.from('school_website_configs')
      .select('published_snapshot').eq('school_id', req.tenant.school.id).maybeSingle().then((r) => r.data).catch(() => null);
  }
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.send(buildSitemapXml(req.tenant, published));
});
