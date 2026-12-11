// Generates a gitignored `.env.vercel` file locally from `.env` for Vercel's "Import .env" button.
// Never prints secret values to stdout.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dotenv from 'dotenv';

const rootDir = path.resolve(import.meta.dirname, '../../..');
const sourcePath = path.join(rootDir, '.env');
const outPath = path.join(rootDir, '.env.vercel');

if (!fs.existsSync(sourcePath)) {
  console.error('Missing root .env file.');
  process.exit(1);
}

const parsed = dotenv.parse(fs.readFileSync(sourcePath, 'utf8'));
const clientEnvPath = path.join(rootDir, 'client', '.env');
const clientParsed = fs.existsSync(clientEnvPath)
  ? dotenv.parse(fs.readFileSync(clientEnvPath, 'utf8'))
  : {};
const mergedVite = { ...clientParsed, ...parsed };

// Strip localhost defaults for Vercel deployment; preserve custom production URLs if already set.
const isLocal = (v) => !v || /localhost|127\.0\.0\.1/i.test(v);
const prodUrl = !isLocal(parsed.FRONTEND_URL)
  ? parsed.FRONTEND_URL
  : (!isLocal(parsed.APP_BASE_URL) ? parsed.APP_BASE_URL : '');

const out = {};
const setIfPresent = (k, val) => {
  if (val !== undefined && val !== '') out[k] = String(val);
};

// Core runtime
out.NODE_ENV = 'production';
out.VITE_API_BASE_URL = '/api/v1';
if (prodUrl) {
  out.FRONTEND_URL = prodUrl;
  out.APP_BASE_URL = prodUrl;
  out.CORS_ORIGINS = !isLocal(parsed.CORS_ORIGINS) ? parsed.CORS_ORIGINS : prodUrl;
}

// Supabase (backend + client realtime)
setIfPresent('SUPABASE_URL', parsed.SUPABASE_URL);
setIfPresent('SUPABASE_ANON_KEY', parsed.SUPABASE_ANON_KEY);
setIfPresent('SUPABASE_SERVICE_ROLE_KEY', parsed.SUPABASE_SERVICE_ROLE_KEY);
setIfPresent('VITE_SUPABASE_URL', parsed.VITE_SUPABASE_URL || parsed.SUPABASE_URL);
setIfPresent('VITE_SUPABASE_ANON_KEY', parsed.VITE_SUPABASE_ANON_KEY || parsed.SUPABASE_ANON_KEY);
setIfPresent('JWT_AUDIENCE', parsed.JWT_AUDIENCE);

// Security & Cron secrets (generate real cryptographic keys if missing)
out.CREDENTIALS_KEY = parsed.CREDENTIALS_KEY || crypto.randomBytes(32).toString('base64');
out.CRON_SECRET = parsed.CRON_SECRET || crypto.randomBytes(32).toString('hex');

// Email
setIfPresent('EMAIL_PROVIDER', parsed.EMAIL_PROVIDER);
setIfPresent('EMAIL_API_KEY', parsed.EMAIL_API_KEY || parsed.RESEND_API_KEY);
setIfPresent('EMAIL_FROM', parsed.EMAIL_FROM);
setIfPresent('EMAIL_VERIFICATION_EXPIRY', parsed.EMAIL_VERIFICATION_EXPIRY);
setIfPresent('PLATFORM_SUPPORT_EMAIL', parsed.PLATFORM_SUPPORT_EMAIL);

// Payments
setIfPresent('PAYMENT_PROVIDER', parsed.PAYMENT_PROVIDER);
setIfPresent('PAYMENT_API_KEY', parsed.PAYMENT_API_KEY);
setIfPresent('PAYMENT_WEBHOOK_SECRET', parsed.PAYMENT_WEBHOOK_SECRET);

// Firebase (inline JSON for serverless Vercel)
let fbJson = parsed.FIREBASE_SERVICE_ACCOUNT_JSON || '';
if (!fbJson) {
  const saPath = parsed.FIREBASE_SERVICE_ACCOUNT_PATH || parsed.GOOGLE_APPLICATION_CREDENTIALS;
  if (saPath) {
    const resolved = path.isAbsolute(saPath) ? saPath : path.resolve(rootDir, saPath);
    if (fs.existsSync(resolved)) {
      try {
        fbJson = JSON.stringify(JSON.parse(fs.readFileSync(resolved, 'utf8')));
      } catch { /* ignore unreadable file */ }
    }
  }
}
setIfPresent('FIREBASE_SERVICE_ACCOUNT_JSON', fbJson);
setIfPresent('FIREBASE_PROJECT_ID', parsed.FIREBASE_PROJECT_ID);

// VAPID Web Push
setIfPresent('VAPID_PUBLIC_KEY', parsed.VAPID_PUBLIC_KEY);
setIfPresent('VAPID_PRIVATE_KEY', parsed.VAPID_PRIVATE_KEY);
setIfPresent('VAPID_SUBJECT', parsed.VAPID_SUBJECT);
setIfPresent('PUSH_TTL_SECONDS', parsed.PUSH_TTL_SECONDS);

// Client Firebase VITE_* keys if present (root .env overrides client/.env)
for (const [k, v] of Object.entries(mergedVite)) {
  if (k.startsWith('VITE_') && !(k in out) && v) {
    out[k] = v;
  }
}

const formatEnvVal = (v) => (/[\s#"'\\]/.test(v) ? JSON.stringify(v) : v);
const lines = Object.entries(out).map(([k, v]) => `${k}=${formatEnvVal(v)}`);
fs.writeFileSync(outPath, `${lines.join('\n')}\n`, 'utf8');

console.log(`Generated .env.vercel with ${lines.length} keys: ${Object.keys(out).join(', ')}`);
console.log(`prodUrlPresent=${Boolean(prodUrl)}`);
