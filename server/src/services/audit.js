import { db } from '../config/supabase.js';

/** Parses a browser User-Agent string into a concise human-readable device label. */
export function parseUserAgent(ua) {
  const s = String(ua || '').trim();
  if (!s) return 'Web Browser';
  let browser = 'Web Browser';
  if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Chrome\/|CriOS/i.test(s) && !/Edg\//i.test(s)) browser = 'Chrome';
  else if (/Firefox\/|FxiOS/i.test(s)) browser = 'Firefox';
  else if (/Safari\//i.test(s) && !/Chrome|Chromium/i.test(s)) browser = 'Safari';

  let os = 'Desktop';
  if (/iPhone/i.test(s)) os = 'iPhone';
  else if (/iPad/i.test(s)) os = 'iPad';
  else if (/Android/i.test(s)) os = 'Android';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/Linux/i.test(s)) os = 'Linux';
  return `${browser} on ${os}`;
}

/**
 * Append-only audit trail. Recorded for sensitive operations.
 * Never store passwords/tokens in metadata.
 */
export async function audit(req, { module: mod, action, recordId, summary, status = 'success', metadata = {} }) {
  try {
    const a = req?.auth;
    const ua = req?.headers?.['user-agent'];
    const enrichedMeta = (!metadata?.device && ua)
      ? { ...metadata, device: parseUserAgent(ua) }
      : metadata;
    const row = {
      school_id: a?.type === 'school' ? a.schoolId : null,
      user_id: a?.userId || null,
      user_scope: a?.type || 'anonymous',
      action,
      module: mod,
      record_id: recordId ? String(recordId) : null,
      summary: summary || `${action} ${mod}`,
      ip_address: req?.ip || null,
      metadata: enrichedMeta,
      status,
    };
    await db().from('audit_logs').insert(row);
  } catch (err) {
    // Audit failures must not break the business operation, but must be visible.
    console.error('[audit] failed to record', err.message);
  }
}
