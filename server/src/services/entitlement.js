import { db } from '../config/supabase.js';

const OPERATIONAL_STATUSES = ['trial', 'active', 'past_due'];

/**
 * Normalizes equivalent feature keys between legacy plan_features (`fees`, `parent.portal`)
 * and module/UI keys (`finance`, `parent_portal`, etc.).
 */
const FEATURE_ALIASES = {
  finance: ['finance', 'fees'],
  fees: ['fees', 'finance'],
  parent_portal: ['parent_portal', 'parent.portal'],
  'parent.portal': ['parent.portal', 'parent_portal'],
  advanced_reports: ['advanced_reports', 'advanced.analytics'],
  'advanced.analytics': ['advanced.analytics', 'advanced_reports'],
  classes: ['classes', 'classes.subjects'],
  'classes.subjects': ['classes.subjects', 'classes'],
  students: ['students', 'students.management'],
  'students.management': ['students.management', 'students'],
  teachers: ['teachers', 'teachers.management'],
  'teachers.management': ['teachers.management', 'teachers'],
  sms_notifications: ['sms_notifications', 'sms.notifications'],
  public_website: ['public_website', 'public.website'],
  online_admissions: ['online_admissions', 'online.admissions'],
  custom_domain: ['custom_domain', 'custom.domain'],
};

export function resolveFeatureFlag(auth, featureKey) {
  if (!featureKey) return { enabled: true, source: 'default' };
  const keys = FEATURE_ALIASES[featureKey] || [featureKey];
  const overrides = auth?.school?.feature_overrides || {};
  for (const k of keys) {
    if (typeof overrides[k] === 'boolean') {
      return { enabled: overrides[k], source: 'school_override', key: k };
    }
  }
  const planFeatures = auth?.subscription?.features || {};
  for (const k of keys) {
    if (planFeatures[k]) {
      return { enabled: planFeatures[k].enabled !== false, source: 'plan', key: k };
    }
  }
  return { enabled: true, source: 'default' };
}

/**
 * Checks whether a module/feature is enabled for both reads and mutations (per-school overrides + plan).
 * Note: an expired subscription keeps existing historical reads available while blocking new writes,
 * EXCEPT when an admin/Super Admin explicitly disabled that module via `feature_overrides` or plan.
 */
export function isFeatureEnabled(authOrTenant, featureKey) {
  if (!authOrTenant || authOrTenant.type === 'platform') return { ok: true };
  if (!featureKey) return { ok: true };

  const flag = resolveFeatureFlag(authOrTenant, featureKey);
  if (!flag.enabled) {
    return {
      ok: false,
      status: flag.source === 'school_override' ? 403 : 402,
      error: flag.source === 'school_override'
        ? `This module (${featureKey}) is disabled for this school.`
        : `Your plan (${authOrTenant.subscription?.plan?.name || 'current'}) does not include this feature.`,
    };
  }
  return { ok: true };
}

/**
 * Full write-time subscription + feature enforcement — checked server-side per request.
 */
export async function checkEntitlement(auth, featureKey) {
  if (!auth || auth.type !== 'school') return { ok: true };
  const feature = isFeatureEnabled(auth, featureKey);
  if (!feature.ok) return feature;

  const sub = auth.subscription;
  if (!sub) return { ok: false, error: 'No subscription found for this school', status: 403 };
  if (!OPERATIONAL_STATUSES.includes(sub.status)) {
    return { ok: false, status: 403, error: `Subscription is ${sub.status}; changes are restricted until renewed.` };
  }
  return { ok: true };
}

/** Count current usage of a resource for limit enforcement at creation time. */
export async function checkUsageLimit(auth, table, limitKey) {
  const overrideMax = auth.school?.limits_override?.[limitKey] ?? auth.settings?.limits_override?.[limitKey];
  const plan = auth.subscription?.plan;
  const max = overrideMax ?? plan?.[limitKey];
  if (!max || max <= 0) return { ok: true };
  const { count } = await db()
    .from(table)
    .select('*', { count: 'exact', head: true })
    .eq('school_id', auth.schoolId);
  if ((count || 0) >= max) {
    return { ok: false, status: 402, error: `Plan limit reached (${limitKey.replace('max_', '')} ≤ ${max}). Request an upgrade.` };
  }
  return { ok: true };
}
