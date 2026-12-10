import { db } from '../config/supabase.js';
import { env } from '../config/env.js';
import { isAllowedDynamicOrigin, resolveTenantFromRequest } from '../services/tenantDomains.js';

/**
 * Resolves the active tenant strictly from the server-observed hostname (`req.tenant`).
 * Degrades cleanly to platform mode when Supabase credentials are absent (e.g. `/health` or unit tests).
 */
export async function resolveTenant(req, res, next) {
  try {
    const client = env.configured ? db() : null;
    req.tenant = await resolveTenantFromRequest(req, client);
    if (req.tenant?.school?.id) {
      res.locals.tenantSchoolId = req.tenant.school.id;
    }
    next();
  } catch (err) {
    // Isolate lookup failures so a malformed domain lookup never takes down unrelated routes.
    req.log?.warn?.({ err }, 'tenant resolution warning');
    req.tenant = { mode: 'platform', host: req.headers?.host || '', baseDomain: env.platformBaseDomain, school: null };
    next();
  }
}

/**
 * Dynamic CORS check permitting configured platform origins plus HTTPS school subdomains
 * and verified custom school domains.
 */
export function dynamicCorsOrigin(origin, callback) {
  if (!origin) return callback(null, true);
  if (env.corsOrigins.includes(origin)) return callback(null, true);

  const client = env.configured ? db() : null;
  isAllowedDynamicOrigin(client, origin)
    .then((allowed) => callback(null, allowed))
    .catch(() => callback(null, false));
}
