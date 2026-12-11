import { isFeatureEnabled } from '../services/entitlement.js';

/**
 * Authorization middleware. Deny by default. Frontend menu hiding is NOT a control.
 */
export function requirePlatform(...roles) {
  return (req, res, next) => {
    if (!req.auth || req.auth.type !== 'platform') {
      return res.status(403).json({ error: 'Platform access required' });
    }
    if (roles.length && !req.auth.roles.some((r) => roles.includes(r))) {
      return res.status(403).json({ error: 'Insufficient platform role' });
    }
    next();
  };
}

export function requireSuperAdmin(req, res, next) {
  if (!req.auth?.isSuperAdmin) return res.status(403).json({ error: 'Super Admin access required' });
  next();
}

/** Checks tenant suspension / maintenance state cleanly (isolated per school). */
export function checkTenantOperationalState(auth) {
  if (!auth || auth.type !== 'school' || !auth.school) return null;
  const s = auth.school.status;
  if (s === 'pending_approval') {
    return { status: 403, error: 'School account is pending approval and not yet active.' };
  }
  if (s === 'expired') {
    return { status: 403, error: 'School subscription has expired. Contact your administrator.' };
  }
  if (s === 'suspended' || s === 'archived' || s === 'cancelled') {
    return { status: 403, error: 'School account is suspended or inactive' };
  }
  if (auth.school.maintenance_mode || s === 'maintenance') {
    return {
      status: 503,
      error: auth.school.maintenance_message || 'This school portal is temporarily under maintenance. Please try again later.',
      details: { maintenance: true, eta: auth.school.maintenance_eta || null },
    };
  }
  // Parent portal kill-switch enforcement: non-staff parent accounts cannot access APIs when disabled.
  const roles = auth.roles || [];
  const isParentOnly = roles.includes('parent') && roles.every((r) => r === 'parent' || r === 'student') && !roles.includes('student');
  if (isParentOnly) {
    const pp = isFeatureEnabled(auth, 'parent_portal');
    if (!pp.ok) return { status: pp.status, error: pp.error };
  }
  return null;
}

/** Blocks access when a school's module/feature is disabled by Super Admin or plan. */
export function requireFeature(featureKey) {
  return (req, res, next) => {
    const check = isFeatureEnabled(req.auth, featureKey);
    if (!check.ok) return res.status(check.status || 403).json({ error: check.error });
    next();
  };
}

/** School membership + operational status + permission check. */
export function requirePermission(...keys) {
  return (req, res, next) => {
    const a = req.auth;
    if (!a || a.type !== 'school' || !a.schoolId) {
      return res.status(403).json({ error: 'School membership required' });
    }
    const blocked = checkTenantOperationalState(a);
    if (blocked) {
      return res.status(blocked.status).json({ error: blocked.error, ...(blocked.details ? { details: blocked.details } : {}) });
    }
    const ok = keys.some((k) => a.permissions.has(k) || a.isSuperAdmin);
    if (!ok) return res.status(403).json({ error: `Missing permission: ${keys.join(' or ')}` });
    next();
  };
}

/** Any of the given permissions, OR platform-level view (super admin oversight). */
export function requireAnyPermission(keys) {
  return requirePermission(...keys);
}

/** Staff-only guard. Portal accounts (students/parents) must use their own read-only portals. */
export function requireStaff(...roles) {
  return (req, res, next) => {
    const a = req.auth;
    if (!a || a.type !== 'school') return res.status(403).json({ error: 'School staff access required' });
    const blocked = checkTenantOperationalState(a);
    if (blocked) {
      return res.status(blocked.status).json({ error: blocked.error, ...(blocked.details ? { details: blocked.details } : {}) });
    }
    const staffRoles = (a.roles || []).filter((role) => role !== 'student' && role !== 'parent');
    if (!staffRoles.length) return res.status(403).json({ error: 'School staff access required' });
    if (roles.length && !staffRoles.some((role) => roles.includes(role))) {
      return res.status(403).json({ error: 'Insufficient school role' });
    }
    next();
  };
}

/** Tenant status must permit normal operations (past_due = grace, allowed; suspended/maintenance blocked above). */
export function requireActiveTenant(req, res, next) {
  const s = req.auth?.school?.status;
  if (!['pending_approval'].includes(s)) return next();
  res.status(403).json({ error: 'School is pending approval and cannot operate yet' });
}
