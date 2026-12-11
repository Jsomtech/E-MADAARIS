import { requireDb } from '../config/supabase.js';

/**
 * Migration 0016 adds hemis_id/phone/notes to students. Installations that have not run it yet
 * keep working: the API strips those fields instead of failing every insert with PGRST204.
 * The answer is probed once per process — a missing column is a schema fact, not a transient error.
 */
let studentsProfile = null;

export async function studentsProfileColumns() {
  if (studentsProfile !== null) return studentsProfile;
  const { error } = await requireDb().from('students').select('id, hemis_id, phone, notes').limit(1);
  if (!error) { studentsProfile = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) {
    studentsProfile = false;
    return false;
  }
  // Unknown failure (network, auth): assume the columns exist rather than silently dropping data.
  return true;
}

/**
 * Migration 0019 adds room/teacher_id to classes. Same contract as studentsProfileColumns():
 * probe once, and when the columns are missing the API drops them instead of failing writes.
 */
let classesExtras = null;

export async function classesExtraColumns() {
  if (classesExtras !== null) return classesExtras;
  const { error } = await requireDb().from('classes').select('id, room, teacher_id').limit(1);
  if (!error) { classesExtras = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) {
    classesExtras = false;
    return false;
  }
  return true;
}

/** Migration 0028 adds header_color to classes. Probed safely so older DBs keep working. */
let classesHeaderColor = null;

export async function classesHeaderColorColumn() {
  if (classesHeaderColor === true) return true;
  const { error } = await requireDb().from('classes').select('id, header_color').limit(1);
  if (!error) { classesHeaderColor = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) {
    classesHeaderColor = false;
    return false;
  }
  return true;
}

/** Migration 0036 adds shift ('morning' | 'afternoon') to classes. */
let classesShift = null;

export async function classesShiftColumn() {
  if (classesShift === true) return true;
  const { error } = await requireDb().from('classes').select('id, shift').limit(1);
  if (!error) { classesShift = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) {
    classesShift = false;
    return false;
  }
  return true;
}

/**
 * Migration 0021 adds class_monthly_fees and fee_payments.period_month — the two facts the monthly
 * fee register is built from. Without them the screen cannot say who paid which month, so it asks
 * for the migration instead of failing on the first query.
 *
 * A "not ready" answer is never cached: the school applies the SQL file while this API is running,
 * and the page's Retry button must pick it up without a restart.
 */
let monthlyFees = null;

export async function monthlyFeeSchemaReady() {
  if (monthlyFees === true) return true;
  const [table, column] = await Promise.all([
    requireDb().from('class_monthly_fees').select('class_id, amount').limit(1),
    requireDb().from('fee_payments').select('id, period_month').limit(1),
  ]);
  const error = table.error || column.error;
  if (!error) { monthlyFees = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column|relation/i.test(error.message || '')) {
    return false;
  }
  return true;
}

/**
 * Migration 0020 adds learning_materials.link_url (Google Drive video links) and the
 * student_transfers table. The lessons UI probes this so it can prompt for the migration
 * instead of failing every video save with PGRST204.
 */
let lessonLink = null;

export async function learningMaterialLinkColumn() {
  if (lessonLink !== null) return lessonLink;
  const { error } = await requireDb().from('learning_materials').select('id, link_url').limit(1);
  if (!error) { lessonLink = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) {
    lessonLink = false;
    return false;
  }
  return true;
}

/**
 * Migration 0022 adds the student council election tables and the election_cast_ballot() function.
 * Like the monthly register, a "not ready" answer is never cached — the school pastes the SQL while
 * this API is running, and the page's Retry button must pick it up without a restart.
 */
let electionTables = null;

export async function electionsSchemaReady() {
  if (electionTables === true) return true;
  const [tables, tick] = await Promise.all([
    requireDb().from('elections').select('id, status, start_at, end_at').limit(1),
    requireDb().rpc('election_tick'),
  ]);
  const error = tables.error || tick.error;
  if (!error) { electionTables = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column|function|relation/i.test(error.message || '')) {
    return false;
  }
  return true;
}

/**
 * Migration 0025 adds priority and batch_id to notifications, the queue and delivery-log tables, the
 * push switch on preferences and the tenant's notification_configuration. Ordinary events keep reaching
 * the inbox without it — notify() drops the columns it cannot write — but the composer and the
 * scheduler's clock-driven sweeps need the tables to exist, so they stay idle until the school pastes
 * the file. Like monthlyFeeSchemaReady(), a "not ready" answer is never cached.
 */
let notifyOps = null;

export async function notificationOpsReady() {
  if (notifyOps === true) return true;
  const [queue, columns, logs] = await Promise.all([
    requireDb().from('scheduled_notifications').select('id, status').limit(1),
    requireDb().from('notifications').select('id, priority, batch_id').limit(1),
    requireDb().from('notification_delivery_logs').select('id, channel').limit(1),
  ]);
  const error = queue.error || columns.error || logs.error;
  if (!error) { notifyOps = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column|relation/i.test(error.message || '')) {
    return false;
  }
  return true;
}

/**
 * Migration 0025 also adds the per-category push switch to notification_preferences. The switch is
 * offered only when the column is there: a school that has not pasted the file yet gets the two toggles
 * it can actually keep, not a third that resets on reload.
 */
let pushSwitch = null;

export async function notificationPushPreferenceColumn() {
  if (pushSwitch === true) return true;
  const { error } = await requireDb().from('notification_preferences').select('category, push').limit(1);
  if (!error) { pushSwitch = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) return false;
  return true;
}

/**
 * Migration 0027 adds the acknowledgment pair to notifications. An announcement that asks to be
 * acknowledged still arrives whether or not the school has pasted the file — only the extra promise to
 * confirm reading is dropped, because inventing a requirement the database cannot remember would be
 * worse than not offering it.
 */
let ackColumns = null;

export async function notificationAckColumns() {
  if (ackColumns === true) return true;
  const { error } = await requireDb().from('notifications').select('id, ack_required, acknowledged_at').limit(1);
  if (!error) { ackColumns = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) return false;
  return true;
}

/**
 * Migration 0029 adds the full Timetable Management tables (timetables, timetable_days,
 * timetable_lessons, timetable_breaks, timetable_versions, timetable_import_jobs, timetable_audit_logs).
 * Never caches false permanently so running the SQL migration unlocks the module without restart.
 */
let timetableMgmt = null;

export async function timetableMgmtSchemaReady() {
  if (timetableMgmt === true) return true;
  const checks = await Promise.all([
    requireDb().from('timetables').select('id, status, version').limit(1),
    requireDb().from('timetable_days').select('id, day_of_week, is_school_day').limit(1),
    requireDb().from('timetable_lessons').select('id, period_number, start_time, end_time').limit(1),
    requireDb().from('timetable_breaks').select('id, break_type, start_time, end_time').limit(1),
    requireDb().from('timetable_versions').select('id, version_number').limit(1),
    requireDb().from('timetable_import_jobs').select('id, status').limit(1),
    requireDb().from('timetable_audit_logs').select('id, action').limit(1),
  ]);
  const error = checks.find((c) => c.error)?.error;
  if (!error) { timetableMgmt = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column|relation/i.test(error.message || '')) {
    return false;
  }
  return true;
}

/**
 * Migration 0030 adds subject_categories and extended columns on subjects / class_subjects.
 * Never caches false permanently so applying SQL updates works live without restart.
 */
let subjectsMgmt = null;

export async function subjectsMgmtSchemaReady() {
  if (subjectsMgmt === true) return true;
  const checks = await Promise.all([
    requireDb().from('subject_categories').select('id, name, color').limit(1),
    requireDb().from('subjects').select('id, category_id, description, status').limit(1),
    requireDb().from('class_subjects').select('id, academic_year_id, section_id, teacher_id, status').limit(1),
  ]);
  const error = checks.find((c) => c.error)?.error;
  if (!error) { subjectsMgmt = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column|relation/i.test(error.message || '')) {
    return false;
  }
  return true;
}

/**
 * Migration 0031 adds periods_per_day and period_slots jsonb on timetables.
 * Never caches false permanently so applying SQL works without restart.
 */
let timetablePeriodConfig = null;

export async function timetablePeriodConfigColumns() {
  if (timetablePeriodConfig === true) return true;
  const { error } = await requireDb().from('timetables').select('id, periods_per_day, period_slots').limit(1);
  if (!error) { timetablePeriodConfig = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column|relation/i.test(error.message || '')) {
    return false;
  }
  return true;
}

/**
 * Migration 0025 adds priority and scheduled_at on announcements. Probed safely so DBs
 * that only ran 0013 keep working without PGRST204.
 */
let announcementOps = null;

export async function announcementOpsColumns() {
  if (announcementOps === true) return true;
  const { error } = await requireDb().from('announcements').select('id, priority, scheduled_at').limit(1);
  if (!error) { announcementOps = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column|relation/i.test(error.message || '')) {
    announcementOps = false;
    return false;
  }
  return true;
}


/**
 * Migration 0033 adds multi-tenant subdomain columns on schools, school_website_configs,
 * school_gallery_items, admission_applications, school_contact_messages, and tenant_health_events.
 * Never caches false permanently so running the SQL migration enables all multi-tenant website
 * features live without restarting.
 */
let multiTenantReady = null;

export async function multiTenantSchemaReady() {
  if (multiTenantReady === true) return true;
  const checks = await Promise.all([
    requireDb().from('schools').select('id, subdomain, short_name, maintenance_mode, feature_overrides').limit(1),
    requireDb().from('school_website_configs').select('id, status').limit(1),
    requireDb().from('school_gallery_items').select('id').limit(1),
    requireDb().from('admission_applications').select('id, status').limit(1),
    requireDb().from('school_contact_messages').select('id, status').limit(1),
  ]);
  const error = checks.find((c) => c.error)?.error;
  if (!error) { multiTenantReady = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column|relation/i.test(error.message || '')) {
    return false;
  }
  return true;
}

let publicAnnouncementCols = null;

export async function publicAnnouncementColumns() {
  if (publicAnnouncementCols === true) return true;
  const { error } = await requireDb().from('announcements').select('id, is_public, summary, image_url').limit(1);
  if (!error) { publicAnnouncementCols = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) {
    return false;
  }
  return true;
}

/**
 * Migration 0034 adds favicon_url, primary_color, secondary_color, accent_color, and slogan
 * directly on `schools`. Never caches false permanently so running 0034 unlocks columns live.
 */
let schoolBrandingCols = null;

export async function schoolBrandingColumns() {
  if (schoolBrandingCols === true) return true;
  const { error } = await requireDb()
    .from('schools')
    .select('id, favicon_url, primary_color, secondary_color, accent_color, slogan')
    .limit(1);
  if (!error) { schoolBrandingCols = true; return true; }
  if (/could not find|does not exist|schema cache|unknown column/i.test(error.message || '')) {
    return false;
  }
  return true;
}
