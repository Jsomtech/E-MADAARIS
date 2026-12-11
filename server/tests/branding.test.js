import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicBootstrapPayload,
  buildTenantManifest,
  resolveManifestTenant,
} from '../src/api/publicSite.routes.js';
import { checkTenantOperationalState } from '../src/middleware/rbac.js';
import { getImageMetadata, sniffFavicon, sniffImage } from '../src/core/images.js';

const schoolA = {
  id: '11111111-1111-1111-1111-111111111111',
  school_name: 'Al-Noor International Academy',
  short_name: 'Al-Noor',
  subdomain: 'alnoor',
  school_type: 'secondary',
  educational_levels: ['secondary'],
  logo_url: 'https://cdn.example/school-logos/1111/logo.png',
  favicon_url: 'https://cdn.example/school-branding/1111/favicon.png',
  primary_color: '#1d4ed8',
  secondary_color: '#0f172a',
  accent_color: '#f59e0b',
  slogan: 'Knowledge Leads the Way',
  status: 'active',
};

const schoolB = {
  id: '22222222-2222-2222-2222-222222222222',
  school_name: 'Qalam STEM Academy',
  short_name: 'Qalam STEM',
  subdomain: 'qalam',
  school_type: 'primary_secondary',
  educational_levels: ['primary', 'secondary'],
  logo_url: 'https://cdn.example/school-logos/2222/logo.webp',
  favicon_url: null,
  primary_color: '#047857',
  secondary_color: '#064e3b',
  accent_color: '#34d399',
  slogan: 'Innovate With Integrity',
  status: 'active',
};

test('Tenant isolation: School A and School B bootstrap payloads stay strictly separate', () => {
  const payloadA = buildPublicBootstrapPayload({
    mode: 'school',
    host: 'alnoor.emadaaris.jsomtech.com',
    subdomain: 'alnoor',
    baseDomain: 'emadaaris.jsomtech.com',
    school: schoolA,
    settings: { branding: { useLogoColors: false } },
    subscription: null,
    maintenance: { active: false },
  });

  const payloadB = buildPublicBootstrapPayload({
    mode: 'school',
    host: 'qalam.emadaaris.jsomtech.com',
    subdomain: 'qalam',
    baseDomain: 'emadaaris.jsomtech.com',
    school: schoolB,
    settings: { branding: { useLogoColors: false } },
    subscription: null,
    maintenance: { active: false },
  });

  const payloadPlatform = buildPublicBootstrapPayload({
    mode: 'platform',
    host: 'emadaaris.jsomtech.com',
    baseDomain: 'emadaaris.jsomtech.com',
  });

  assert.equal(payloadA.school.id, schoolA.id);
  assert.equal(payloadA.school.logo_url, schoolA.logo_url);
  assert.equal(payloadA.school.favicon_url, schoolA.favicon_url);
  assert.equal(payloadA.school.primary_color, '#1d4ed8');
  assert.equal(payloadA.school.slogan, 'Knowledge Leads the Way');

  assert.equal(payloadB.school.id, schoolB.id);
  assert.equal(payloadB.school.logo_url, schoolB.logo_url);
  assert.equal(payloadB.school.primary_color, '#047857');
  assert.notEqual(payloadB.school.logo_url, payloadA.school.logo_url);
  assert.notEqual(payloadB.school.slogan, payloadA.school.slogan);

  assert.equal(payloadPlatform.mode, 'platform');
  assert.equal(payloadPlatform.school, undefined);
});

test('School status validation blocks inactive, pending, expired, and maintenance tenants', () => {
  for (const status of ['pending_approval', 'expired', 'suspended', 'archived', 'cancelled']) {
    const publicResult = buildPublicBootstrapPayload({
      mode: 'school',
      host: 'alnoor.emadaaris.jsomtech.com',
      subdomain: 'alnoor',
      baseDomain: 'emadaaris.jsomtech.com',
      school: { ...schoolA, status },
      maintenance: { active: false },
    });
    assert.equal(publicResult.mode, 'suspended', `expected public mode=suspended for ${status}`);

    const apiBlock = checkTenantOperationalState({
      type: 'school',
      roles: ['school_admin'],
      school: { ...schoolA, status },
    });
    assert.equal(apiBlock?.status, 403, `expected API 403 block for ${status}`);
  }

  const maintResult = buildPublicBootstrapPayload({
    mode: 'school',
    host: 'alnoor.emadaaris.jsomtech.com',
    subdomain: 'alnoor',
    baseDomain: 'emadaaris.jsomtech.com',
    school: schoolA,
    maintenance: { active: true, message: 'Upgrading servers' },
  });
  assert.equal(maintResult.mode, 'maintenance');

  const maintApiBlock = checkTenantOperationalState({
    type: 'school',
    roles: ['student'],
    school: { ...schoolA, maintenance_mode: true, maintenance_message: 'Upgrading' },
  });
  assert.equal(maintApiBlock?.status, 503);

  const activeApi = checkTenantOperationalState({
    type: 'school',
    roles: ['student'],
    school: schoolA,
  });
  assert.equal(activeApi, null);
});

test('PWA manifests are isolated per school subdomain with platform defaults fallback', () => {
  const platformManifest = buildTenantManifest({ mode: 'platform' });
  assert.equal(platformManifest.short_name, 'E-MADAARIS');
  assert.equal(platformManifest.theme_color, '#6027ff');
  assert.equal(platformManifest.id, '/');

  const manifestA = buildTenantManifest({
    mode: 'school',
    school: schoolA,
    settings: {},
  });
  const manifestB = buildTenantManifest({
    mode: 'school',
    school: schoolB,
    settings: {},
  });

  assert.equal(manifestA.id, '/?tenant=alnoor');
  assert.equal(manifestA.short_name, 'Al-Noor');
  assert.equal(manifestA.theme_color, '#1d4ed8');
  assert.equal(manifestA.name, 'Al-Noor International Academy');
  assert.equal(manifestA.icons.length, 2);
  assert.ok(manifestA.icons.every((ic) => ic.src.includes(schoolA.id)));
  assert.equal(manifestA.icons[0].type, 'image/png');

  assert.equal(manifestB.id, '/?tenant=qalam');
  assert.equal(manifestB.theme_color, '#047857');
  assert.equal(manifestB.name, 'Qalam STEM Academy');
  assert.ok(manifestB.icons.length >= 1);
  assert.ok(manifestB.icons.every((ic) => ic.src.includes(schoolB.id)));
  assert.equal(manifestB.icons[0].type, 'image/webp');
  assert.notEqual(manifestA.id, manifestB.id);

  // School with neither uploaded logo nor favicon falls back cleanly to default platform PWA icons
  const defaultSchoolManifest = buildTenantManifest({
    mode: 'school',
    school: { ...schoolB, logo_url: null, favicon_url: null },
    settings: {},
  });
  assert.ok(defaultSchoolManifest.icons.some((ic) => ic.src === '/icon-192.png'));
});

test('Image and favicon magic-byte sniffing rejects untrusted SVG/script payloads', () => {
  const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
  const icoBytes = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10]);
  const svgScriptBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

  assert.equal(sniffImage(pngBytes), 'png');
  assert.equal(sniffFavicon(pngBytes), 'png');
  assert.equal(sniffFavicon(icoBytes), 'ico');
  assert.equal(sniffImage(icoBytes), null);
  assert.equal(sniffImage(svgScriptBytes), null);
  assert.equal(sniffFavicon(svgScriptBytes), null);

  // PNG dimension parser verification (256x256 header)
  const pngWithDims = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(pngWithDims, 0);
  pngWithDims.writeUInt32BE(256, 16);
  pngWithDims.writeUInt32BE(256, 20);
  assert.deepEqual(getImageMetadata(pngWithDims), {
    ext: 'png',
    mime: 'image/png',
    width: 256,
    height: 256,
  });
});

test('Manifest tenant resolution strictly ignores ?s= overrides on school subdomains', async () => {
  const tenantA = { mode: 'school', school: schoolA, host: 'alnoor.emadaaris.jsomtech.com' };
  const resolved = await resolveManifestTenant({
    tenant: tenantA,
    query: { s: schoolB.id },
  });
  assert.equal(resolved.school.id, schoolA.id);
});
