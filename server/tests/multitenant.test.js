import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  DEFAULT_RESERVED_SUBDOMAINS,
  buildDefaultWebsiteContent,
  classifyHost,
  computeEffectiveFeatures,
  isAllowedDynamicOrigin,
  isReservedSubdomain,
  isValidSubdomainSlug,
  resolveTenantFromRequest,
  schoolCanonicalOrigin,
  slugifySubdomain,
} from '../src/services/tenantDomains.js';
import { validateLoginAgainstTenant } from '../src/api/auth.routes.js';
import { checkTenantOperationalState, requireFeature, requirePermission } from '../src/middleware/rbac.js';
import { isFeatureEnabled, resolveFeatureFlag } from '../src/services/entitlement.js';
import {
  buildPublicBootstrapPayload,
  buildRobotsTxt,
  buildSitemapXml,
} from '../src/api/publicSite.routes.js';

const SCHOOL_A_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const SCHOOL_B_ID = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const SCHOOL_C_ID = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

const SCHOOL_A = {
  id: SCHOOL_A_ID,
  school_name: 'Al Qalam School',
  short_name: 'Al Qalam',
  subdomain: 'alqalam',
  school_type: 'primary_secondary',
  city: 'Mogadishu',
  country: 'Somalia',
  status: 'active',
  maintenance_mode: false,
  feature_overrides: {},
};

const SCHOOL_B = {
  id: SCHOOL_B_ID,
  school_name: 'School B Academy',
  short_name: 'School B',
  subdomain: 'schoolb',
  school_type: 'primary',
  city: 'Hargeisa',
  country: 'Somalia',
  status: 'active',
  maintenance_mode: false,
  feature_overrides: { finance: false, library: false, parent_portal: false, public_website: false },
};

const SCHOOL_C = {
  id: SCHOOL_C_ID,
  school_name: 'School C Secondary',
  short_name: 'School C',
  subdomain: 'schoolc',
  school_type: 'secondary',
  city: 'Garowe',
  country: 'Somalia',
  status: 'trial',
  maintenance_mode: false,
  feature_overrides: {},
};

async function httpRequest(app, method, path, headers = {}) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers });
    const json = await res.json().catch(() => ({}));
    return { status: res.status, json };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test('Domain classification, wildcard subdomains, reserved slugs & dynamic CORS', async () => {
  const base = 'emadaaris.jsomtech.com';
  assert.equal(classifyHost('emadaaris.jsomtech.com', base).kind, 'platform');
  assert.deepEqual(classifyHost('alqalam.emadaaris.jsomtech.com', base), {
    kind: 'school_subdomain',
    host: 'alqalam.emadaaris.jsomtech.com',
    subdomain: 'alqalam',
  });
  assert.equal(classifyHost('schoolb.emadaaris.jsomtech.com:443', base).subdomain, 'schoolb');
  assert.equal(classifyHost('schoolc.emadaaris.jsomtech.com', base).subdomain, 'schoolc');

  for (const reserved of ['www', 'admin', 'api', 'app', 'mail', 'support', 'billing', 'docs', 'status']) {
    assert.equal(isReservedSubdomain(reserved), true, `${reserved} must be reserved`);
    assert.equal(isValidSubdomainSlug(reserved), false, `${reserved} must not be registrable`);
    assert.equal(classifyHost(`${reserved}.${base}`, base).kind, 'reserved');
  }
  assert.equal(DEFAULT_RESERVED_SUBDOMAINS.has('emadaaris'), true);
  assert.equal(classifyHost(`a.b.${base}`, base).kind, 'invalid');
  assert.equal(classifyHost(`-bad.${base}`, base).kind, 'invalid');
  assert.equal(classifyHost('portal.alqalam.edu.so', base).kind, 'custom_domain');
  assert.equal(slugifySubdomain('Al-Qalam International School!!'), 'al-qalam-international-school');

  const mockSupabase = {
    from() {
      return {
        select() { return this; },
        ilike(_col, val) { this._val = val; return this; },
        eq() { return this; },
        async maybeSingle() {
          if (this._val === 'portal.schoolc.edu.so') return { data: { id: 'dom-1', school_id: SCHOOL_C_ID } };
          return { data: null };
        },
      };
    },
  };

  assert.equal(await isAllowedDynamicOrigin(mockSupabase, 'https://emadaaris.jsomtech.com'), true);
  assert.equal(await isAllowedDynamicOrigin(mockSupabase, 'https://alqalam.emadaaris.jsomtech.com'), true);
  assert.equal(await isAllowedDynamicOrigin(mockSupabase, 'https://portal.schoolc.edu.so'), true);
  assert.equal(await isAllowedDynamicOrigin(mockSupabase, 'https://unverified.evil.com'), false);
  assert.equal(await isAllowedDynamicOrigin(mockSupabase, 'http://alqalam.emadaaris.jsomtech.com'), false);
});

test('Public bootstrap serves isolated branding per tenant and strips unpublished content', () => {
  const tenantA = {
    mode: 'school',
    host: 'alqalam.emadaaris.jsomtech.com',
    baseDomain: 'emadaaris.jsomtech.com',
    primaryOrigin: 'https://alqalam.emadaaris.jsomtech.com',
    school: SCHOOL_A,
    subscription: { status: 'active', features: {} },
    maintenance: { active: false },
  };
  const pubConfigA = {
    published_snapshot: {
      theme: { primaryColor: '#047857', footerText: 'Al Qalam Official' },
      homepage: { headline: 'Welcome to Al Qalam' },
    },
    published_at: '2026-12-01T00:00:00Z',
  };
  const payloadA = buildPublicBootstrapPayload(tenantA, pubConfigA);
  assert.equal(payloadA.mode, 'school');
  assert.equal(payloadA.school.school_name, 'Al Qalam School');
  assert.equal(payloadA.website.theme.primaryColor, '#047857');
  assert.equal(payloadA.website.homepage.headline, 'Welcome to Al Qalam');
  assert.equal('draft_content' in payloadA.website, false);

  const tenantB = {
    mode: 'school',
    host: 'schoolb.emadaaris.jsomtech.com',
    baseDomain: 'emadaaris.jsomtech.com',
    primaryOrigin: 'https://schoolb.emadaaris.jsomtech.com',
    school: SCHOOL_B,
    subscription: { status: 'active', features: {} },
    maintenance: { active: false },
  };
  const payloadB = buildPublicBootstrapPayload(tenantB, null);
  assert.equal(payloadB.mode, 'portal_only');
  assert.equal(payloadB.capabilities.publicWebsite, false);
  assert.equal(payloadB.school.school_name, 'School B Academy');

  const defaultsC = buildDefaultWebsiteContent(SCHOOL_C);
  assert.match(defaultsC.homepage.headline, /School C Secondary/);
  assert.equal(
    schoolCanonicalOrigin(SCHOOL_C, [{ domain: 'portal.schoolc.edu.so', is_primary: true, verification_status: 'verified' }]),
    'https://portal.schoolc.edu.so',
  );
});

test('Authentication enforces strict tenant membership while keeping platform login intact', async () => {
  const teacherA = {
    type: 'school',
    userId: 'user-a1',
    schoolId: SCHOOL_A_ID,
    school: SCHOOL_A,
    roles: ['teacher'],
  };
  const teacherB = {
    type: 'school',
    userId: 'user-b1',
    schoolId: SCHOOL_B_ID,
    school: SCHOOL_B,
    roles: ['teacher'],
  };
  const superAdmin = {
    type: 'platform',
    userId: 'sa-1',
    isSuperAdmin: true,
    roles: ['super_admin'],
  };

  // Teacher A succeeds on School A subdomain
  await validateLoginAgainstTenant({
    tenant: { mode: 'school', host: 'alqalam.emadaaris.jsomtech.com', school: SCHOOL_A },
    headers: {},
    ip: '127.0.0.1',
  }, teacherA);

  // Teacher A is blocked on School B subdomain
  await assert.rejects(
    () => validateLoginAgainstTenant({
      tenant: { mode: 'school', host: 'schoolb.emadaaris.jsomtech.com', school: SCHOOL_B },
      headers: {},
      ip: '127.0.0.1',
    }, teacherA),
    (err) => err.status === 403,
  );

  // Teacher B cannot access School A
  await assert.rejects(
    () => validateLoginAgainstTenant({
      tenant: { mode: 'school', host: 'alqalam.emadaaris.jsomtech.com', school: SCHOOL_A },
      headers: {},
      ip: '127.0.0.1',
    }, teacherB),
    (err) => err.status === 403,
  );

  // Super Admin works on platform root domain and is blocked from signing into a school subdomain
  await validateLoginAgainstTenant({
    tenant: { mode: 'platform', host: 'emadaaris.jsomtech.com', school: null },
    headers: {},
    ip: '127.0.0.1',
  }, superAdmin);
  await assert.rejects(
    () => validateLoginAgainstTenant({
      tenant: { mode: 'school', host: 'alqalam.emadaaris.jsomtech.com', school: SCHOOL_A },
      headers: {},
      ip: '127.0.0.1',
    }, superAdmin),
    (err) => err.status === 403,
  );

  // Root platform login still permits an active school user
  await validateLoginAgainstTenant({
    tenant: { mode: 'platform', host: 'emadaaris.jsomtech.com', school: null },
    headers: {},
    ip: '127.0.0.1',
  }, teacherA);

  // Unknown & reserved hosts rejected
  await assert.rejects(
    () => validateLoginAgainstTenant({ tenant: { mode: 'unknown', host: 'nope.emadaaris.jsomtech.com' }, headers: {} }, teacherA),
    (err) => err.status === 403,
  );
  await assert.rejects(
    () => validateLoginAgainstTenant({ tenant: { mode: 'reserved', host: 'admin.emadaaris.jsomtech.com' }, headers: {} }, superAdmin),
    (err) => err.status === 403,
  );
});

test('Operational & feature isolation: maintenance and disabled modules isolate only School B', async () => {
  const schoolBInMaint = {
    ...SCHOOL_B,
    maintenance_mode: true,
    maintenance_message: 'Grading database maintenance',
    maintenance_eta: '18:00 EAT',
  };

  const authA = {
    type: 'school',
    userId: 'u-a',
    schoolId: SCHOOL_A_ID,
    school: SCHOOL_A,
    subscription: { status: 'active', features: {} },
    roles: ['school_admin'],
    permissions: new Set(['students.view', 'finance.view']),
  };
  const authBStaff = {
    type: 'school',
    userId: 'u-b',
    schoolId: SCHOOL_B_ID,
    school: schoolBInMaint,
    subscription: { status: 'active', features: {} },
    roles: ['school_admin'],
    permissions: new Set(['students.view', 'finance.view']),
  };
  const authBParentOnline = {
    type: 'school',
    userId: 'p-b',
    schoolId: SCHOOL_B_ID,
    school: { ...SCHOOL_B, maintenance_mode: false },
    subscription: { status: 'active', features: {} },
    roles: ['parent'],
    permissions: new Set(['students.view']),
  };

  assert.equal(checkTenantOperationalState(authA), null);
  const maintBlock = checkTenantOperationalState(authBStaff);
  assert.equal(maintBlock.status, 503);
  assert.equal(maintBlock.details.eta, '18:00 EAT');

  const parentBlock = checkTenantOperationalState(authBParentOnline);
  assert.equal(parentBlock.status, 403);

  // Feature override + alias tests (`finance` <-> `fees`)
  assert.equal(resolveFeatureFlag(authBStaff, 'fees').enabled, false);
  assert.equal(isFeatureEnabled(authBStaff, 'finance').ok, false);
  assert.equal(isFeatureEnabled(authA, 'finance').ok, true);
  assert.equal(isFeatureEnabled(authA, 'fees').ok, true);

  const effectiveB = computeEffectiveFeatures({ features: { fees: { enabled: true } } }, SCHOOL_B);
  assert.equal(effectiveB.finance, false);

  // Express middleware verification across School A (200) vs School B (503 / 403)
  const app = express();
  app.use((req, _res, next) => {
    req.auth = req.headers['x-mock-tenant'] === 'B'
      ? { ...authBStaff, school: req.headers['x-mock-maint'] === '1' ? schoolBInMaint : SCHOOL_B }
      : authA;
    next();
  });
  app.get('/students', requirePermission('students.view'), (_req, res) => res.json({ ok: true }));
  app.get('/finance', requirePermission('finance.view'), requireFeature('finance'), (_req, res) => res.json({ ok: true }));

  assert.equal((await httpRequest(app, 'GET', '/students', { 'x-mock-tenant': 'A' })).status, 200);
  assert.equal((await httpRequest(app, 'GET', '/finance', { 'x-mock-tenant': 'A' })).status, 200);
  assert.equal((await httpRequest(app, 'GET', '/students', { 'x-mock-tenant': 'B', 'x-mock-maint': '1' })).status, 503);
  assert.equal((await httpRequest(app, 'GET', '/finance', { 'x-mock-tenant': 'B', 'x-mock-maint': '0' })).status, 403);
});

test('SEO robots.txt & sitemap.xml scope strictly per school and hide private portals', () => {
  const tenantA = {
    mode: 'school',
    host: 'alqalam.emadaaris.jsomtech.com',
    primaryOrigin: 'https://alqalam.emadaaris.jsomtech.com',
    school: SCHOOL_A,
    maintenance: { active: false },
  };
  const robotsA = buildRobotsTxt(tenantA, { published_snapshot: { seo: { indexingEnabled: true } } });
  assert.match(robotsA, /Sitemap: https:\/\/alqalam\.emadaaris\.jsomtech\.com\/sitemap\.xml/);
  assert.match(robotsA, /Disallow: \/student\/login/);
  assert.match(robotsA, /Disallow: \/dashboard/);

  const sitemapA = buildSitemapXml(tenantA, { published_snapshot: { navigation: { showGallery: false } } });
  assert.match(sitemapA, /https:\/\/alqalam\.emadaaris\.jsomtech\.com\/admissions/);
  assert.doesNotMatch(sitemapA, /\/gallery/);

  // Maintenance / disabled indexing turns robots into Disallow: /
  assert.equal(
    buildRobotsTxt({ ...tenantA, maintenance: { active: true } }, null),
    'User-agent: *\nDisallow: /\n',
  );
  assert.equal(
    buildRobotsTxt(tenantA, { published_snapshot: { seo: { indexingEnabled: false } } }),
    'User-agent: *\nDisallow: /\n',
  );
});

test('Tenant resolver cleanly handles platform, reserved, and unknown hosts without DB crashes', async () => {
  const emptySupabase = {
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        ilike() { return this; },
        limit() { return this; },
        maybeSingle: async () => ({ data: null, error: null }),
        then(resolve) { return resolve({ data: [], error: null }); },
      };
    },
  };

  const plat = await resolveTenantFromRequest({ headers: { host: 'emadaaris.jsomtech.com' } }, emptySupabase);
  assert.equal(plat.mode, 'platform');

  const reserved = await resolveTenantFromRequest({ headers: { host: 'billing.emadaaris.jsomtech.com' } }, emptySupabase);
  assert.equal(reserved.mode, 'reserved');

  const unknown = await resolveTenantFromRequest({ headers: { host: 'unknown-school-xyz.emadaaris.jsomtech.com' } }, emptySupabase);
  assert.equal(unknown.mode, 'unknown');
});
