// Enriched Parents & Guardians admin endpoints: directory stats, CSV export,
// Excel/CSV template + bulk import, and Parent Portal account linking/invitation.
import { Router } from 'express';
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { env } from '../../config/env.js';
import { ApiError } from '../../middleware/error.js';
import { requirePermission, requireStaff } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import { assignRole } from '../../services/provisioning.js';
import { isPortalOnly } from '../../services/scopes.js';
import { sendMail } from '../../services/mailer.js';
import { reclaimIdentity, temporaryPassword } from '../../services/authIdentity.js';
import { setIssuedCredential } from '../../services/credentialVault.js';
import { attachStudentPhotos } from '../../services/studentPhotos.js';

export const guardiansAdminRouter = Router();
guardiansAdminRouter.use(requireStaff());

const UUID_Z = z.string().uuid();
const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const csvEscape = (value) => {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

const studentFullName = (s) => s?.full_name || [s?.first_name, s?.middle_name, s?.last_name].filter(Boolean).join(' ') || '—';

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
    if (v.text !== undefined) return String(v.text);
    if (v.result !== undefined) return String(v.result);
    if (v.hyperlink) return String(v.text || v.hyperlink);
    if (v.error) return '';
  }
  return String(v);
}

export function classifyGuardianPortal(guardian, portalUser, pendingInvite) {
  if (portalUser && (portalUser.email_verified || portalUser.status === 'active')) {
    return 'verified';
  }
  if (portalUser?.status === 'pending_verification' || Boolean(pendingInvite)) {
    return 'pending';
  }
  return 'not_verified';
}

async function loadEnrichedGuardians(schoolId) {
  const supabase = requireDb();
  const [gRes, linkRes, inviteRes] = await Promise.all([
    supabase.from('guardians')
      .select('*')
      .eq('school_id', schoolId)
      .order('created_at', { ascending: false })
      .limit(5000),
    supabase.from('student_guardians')
      .select('id, student_id, guardian_id, relationship, is_primary, students(id, user_id, full_name, first_name, middle_name, last_name, admission_number, photo_url, updated_at, status, classes(id, name), sections(id, name))')
      .eq('school_id', schoolId)
      .limit(10000),
    supabase.from('school_invitations')
      .select('id, email, full_name, role_name, status, last_sent_at, created_at')
      .eq('school_id', schoolId)
      .eq('role_name', 'parent')
      .eq('status', 'pending'),
  ]);

  if (gRes.error) throw new ApiError(500, gRes.error.message);
  if (linkRes.error) throw new ApiError(500, linkRes.error.message);

  const guardians = gRes.data || [];
  const userIds = [...new Set(guardians.map((g) => g.user_id).filter(Boolean))];
  let portalUsersMap = new Map();
  if (userIds.length) {
    const { data: suRows, error: suErr } = await supabase
      .from('school_users')
      .select('id, full_name, email, phone, avatar_url, status, email_verified, created_at, updated_at')
      .eq('school_id', schoolId)
      .in('id', userIds);
    if (suErr) throw new ApiError(500, suErr.message);
    portalUsersMap = new Map((suRows || []).map((u) => [u.id, u]));
  }

  const invitesByEmail = new Map();
  for (const inv of inviteRes.data || []) {
    const key = String(inv.email || '').trim().toLowerCase();
    if (key && !invitesByEmail.has(key)) invitesByEmail.set(key, inv);
  }

  const enrichedStudents = await attachStudentPhotos(
    supabase,
    schoolId,
    (linkRes.data || []).map((l) => l.students).filter(Boolean),
  );
  const studentPhotoMap = new Map(enrichedStudents.map((s) => [s.id, s.photo_url || null]));

  const studentsByGuardian = new Map();
  for (const link of linkRes.data || []) {
    if (!link.students) continue;
    const arr = studentsByGuardian.get(link.guardian_id) || [];
    arr.push({
      link_id: link.id,
      student_id: link.student_id,
      full_name: studentFullName(link.students),
      admission_number: link.students.admission_number || null,
      photo_url: studentPhotoMap.get(link.students.id) ?? link.students.photo_url ?? null,
      status: link.students.status || 'active',
      class_name: link.students.classes?.name || null,
      section_name: link.students.sections?.name || null,
      relationship: link.relationship || 'parent',
      is_primary: Boolean(link.is_primary),
    });
    studentsByGuardian.set(link.guardian_id, arr);
  }

  return guardians.map((g) => {
    const linked = (studentsByGuardian.get(g.id) || []).sort((a, b) => Number(b.is_primary) - Number(a.is_primary));
    const portalUser = g.user_id ? portalUsersMap.get(g.user_id) || null : null;
    const emailKey = String(g.email || '').trim().toLowerCase();
    const pendingInvite = emailKey ? invitesByEmail.get(emailKey) || null : null;
    const verificationStatus = classifyGuardianPortal(g, portalUser, pendingInvite);
    const portalActive = Boolean(portalUser && portalUser.status === 'active');

    return {
      ...g,
      students: linked,
      portal_user: portalUser,
      pending_invite: pendingInvite,
      verification_status: verificationStatus,
      portal_active: portalActive,
      avatar_url: portalUser?.avatar_url || null,
    };
  });
}

export function summarizeGuardians(rows) {
  const total = rows.length;
  const contactAvailable = rows.filter((r) => Boolean((r.phone && r.phone.trim()) || (r.email && r.email.trim()))).length;
  const verified = rows.filter((r) => r.verification_status === 'verified').length;
  const pending = rows.filter((r) => r.verification_status === 'pending').length;
  const notVerified = total - verified;
  const active = rows.filter((r) => r.portal_active).length;
  const inactive = total - active;
  return { total, contactAvailable, verified, pending, notVerified, active, inactive };
}

guardiansAdminRouter.get('/directory', requirePermission('guardians.view'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 10));
    const tab = String(req.query.tab || 'all');
    const statusFilter = String(req.query.status || '');
    const studentId = req.query.student_id ? UUID_Z.parse(req.query.student_id) : null;
    const q = String(req.query.q || '').trim().toLowerCase();

    const allRows = await loadEnrichedGuardians(req.auth.schoolId);
    const stats = summarizeGuardians(allRows);

    const filtered = allRows.filter((row) => {
      if (tab === 'verified' && row.verification_status !== 'verified') return false;
      if (tab === 'not_verified' && row.verification_status === 'verified') return false;
      if (tab === 'active' && !row.portal_active) return false;
      if (tab === 'inactive' && row.portal_active) return false;

      if (statusFilter === 'verified' && row.verification_status !== 'verified') return false;
      if (statusFilter === 'pending' && row.verification_status !== 'pending') return false;
      if (statusFilter === 'not_verified' && row.verification_status !== 'not_verified') return false;
      if (statusFilter === 'active' && !row.portal_active) return false;
      if (statusFilter === 'inactive' && row.portal_active) return false;

      if (studentId && !row.students.some((s) => s.student_id === studentId)) return false;

      if (q) {
        const hay = [
          row.full_name,
          row.phone,
          row.email,
          row.relationship,
          row.occupation,
          row.address,
          ...row.students.map((s) => `${s.full_name} ${s.admission_number || ''}`),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize);

    res.json({ data: paged, total, page, pageSize, stats });
  } catch (e) { next(e); }
});

guardiansAdminRouter.get('/export', requirePermission('guardians.export', 'reports.export'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    const rows = await loadEnrichedGuardians(req.auth.schoolId);
    const headers = ['Full Name', 'Relationship', 'Phone', 'Email', 'Occupation', 'Address', 'Verification Status', 'Portal Active', 'Linked Students', 'Joined'];
    const lines = [
      headers.map(csvEscape).join(','),
      ...rows.map((r) => [
        r.full_name,
        r.relationship || 'parent',
        r.phone || '',
        r.email || '',
        r.occupation || '',
        r.address || '',
        r.verification_status,
        r.portal_active ? 'Active' : 'Inactive',
        r.students.map((s) => `${s.full_name}${s.admission_number ? ` (${s.admission_number})` : ''}`).join('; '),
        String(r.created_at || '').slice(0, 10),
      ].map(csvEscape).join(',')),
    ];
    await audit(req, { module: 'guardians', action: 'exported', summary: `Exported ${rows.length} guardians` });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="guardians-${Date.now()}.csv"`);
    res.send(lines.join('\r\n'));
  } catch (e) { next(e); }
});

guardiansAdminRouter.get('/import-template', requirePermission('guardians.create'), async (req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Parents & Guardians');
    ws.columns = [
      { key: 'full_name', header: 'Full name *', width: 26 },
      { key: 'relationship', header: 'Relationship', width: 16 },
      { key: 'phone', header: 'Phone', width: 20 },
      { key: 'email', header: 'Email', width: 26 },
      { key: 'occupation', header: 'Occupation', width: 20 },
      { key: 'address', header: 'Address', width: 28 },
      { key: 'student_admission_number', header: 'Student Admission No', width: 22 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.addRow({
      full_name: 'Mohamed Ali Hassan',
      relationship: 'Father',
      phone: '+252 61 1234567',
      email: 'mohamed@example.com',
      occupation: 'Merchant',
      address: 'Mogadishu',
      student_admission_number: '',
    });
    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="guardian-import-template.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (e) { next(e); }
});

guardiansAdminRouter.post('/import', requirePermission('guardians.create'), importUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file?.buffer) throw new ApiError(400, 'Upload an .xlsx or .csv file');
    const wb = new ExcelJS.Workbook();
    const ext = String(req.file.originalname || '').toLowerCase();
    if (ext.endsWith('.csv')) {
      await wb.csv.read(Readable.from(req.file.buffer));
    } else {
      await wb.xlsx.load(req.file.buffer);
    }
    const ws = wb.worksheets[0];
    if (!ws) throw new ApiError(400, 'Spreadsheet contains no sheets');

    const colMap = {};
    const aliases = {
      full_name: ['fullname', 'name', 'parentname', 'guardianname'],
      relationship: ['relationship', 'relation', 'role'],
      phone: ['phone', 'phonenumber', 'mobile', 'contact'],
      email: ['email', 'emailaddress'],
      occupation: ['occupation', 'job'],
      address: ['address', 'location'],
      student_admission_number: ['studentadmissionno', 'admissionnumber', 'studentid', 'admissionno'],
    };
    ws.getRow(1).eachCell((cell, col) => {
      const k = cellText(cell.value).toLowerCase().replace(/[^a-z0-9]/g, '');
      for (const [field, list] of Object.entries(aliases)) {
        if (!colMap[field] && list.includes(k)) colMap[field] = col;
      }
    });
    if (!colMap.full_name) throw new ApiError(400, 'Missing required "Full name *" column');

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    // Optional lookup map from student admission number -> student UUID strictly within this school
    const { data: schoolStudents } = await supabase.from('students')
      .select('id, admission_number').eq('school_id', schoolId).limit(10000);
    const studentByAdm = new Map((schoolStudents || []).map((s) => [String(s.admission_number || '').trim().toLowerCase(), s.id]));

    let imported = 0;
    let linked = 0;
    const errors = [];

    for (let r = 2; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      const getVal = (field) => (colMap[field] ? cellText(row.getCell(colMap[field]).value).trim() : '');
      const full_name = getVal('full_name');
      const phone = getVal('phone') || null;
      const email = getVal('email') || null;
      if (!full_name && !phone && !email) continue;
      if (!full_name || full_name.length < 2) {
        errors.push({ row: r, reason: 'Full name must be at least 2 characters' });
        continue;
      }
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        errors.push({ row: r, reason: `Invalid email "${email}"` });
        continue;
      }
      const { data: inserted, error: insErr } = await supabase.from('guardians').insert({
        school_id: schoolId,
        full_name: full_name.slice(0, 160),
        relationship: (getVal('relationship') || 'parent').slice(0, 32),
        phone: phone ? phone.slice(0, 32) : null,
        email: email ? email.toLowerCase() : null,
        occupation: getVal('occupation') ? getVal('occupation').slice(0, 96) : null,
        address: getVal('address') ? getVal('address').slice(0, 255) : null,
      }).select('id').single();

      if (insErr) {
        errors.push({ row: r, reason: insErr.message });
        continue;
      }
      imported += 1;

      const adm = getVal('student_admission_number').toLowerCase();
      const targetStudentId = adm ? studentByAdm.get(adm) : null;
      if (targetStudentId) {
        const { error: linkErr } = await supabase.from('student_guardians').insert({
          school_id: schoolId,
          student_id: targetStudentId,
          guardian_id: inserted.id,
          relationship: (getVal('relationship') || 'parent').slice(0, 32),
          is_primary: true,
        });
        if (!linkErr) linked += 1;
      }
    }

    await audit(req, {
      module: 'guardians', action: 'imported',
      summary: `Imported ${imported} guardians (${linked} linked to students)`,
    });
    res.json({ data: { imported, linked, errors } });
  } catch (e) { next(e); }
});

guardiansAdminRouter.post('/:id/invite-portal', requirePermission('users.create', 'users.invite'), async (req, res, next) => {
  try {
    const id = UUID_Z.parse(req.params.id);
    const schoolId = req.auth.schoolId;
    const supabase = requireDb();

    const { data: guardian, error: gErr } = await supabase.from('guardians')
      .select('*').eq('id', id).eq('school_id', schoolId).maybeSingle();
    if (gErr) throw new ApiError(500, gErr.message);
    if (!guardian) throw new ApiError(404, 'Parent / guardian not found in this school');
    if (!guardian.email) throw new ApiError(400, 'Add a valid email address to this parent record before inviting them.');

    // Check if an account already exists in this school for the guardian's email
    const { data: existingUser } = await supabase.from('school_users')
      .select('id, status, email_verified').eq('school_id', schoolId).ilike('email', guardian.email).maybeSingle();
    if (existingUser) {
      await assignRole(schoolId, existingUser.id, 'parent');
      await supabase.from('guardians').update({ user_id: existingUser.id }).eq('id', guardian.id).eq('school_id', schoolId);
      await audit(req, { module: 'guardians', action: 'portal_linked', recordId: guardian.id, summary: `Linked ${guardian.full_name} to existing portal user` });
      return res.json({ data: { linked: true, portal_user: existingUser } });
    }

    const origin = req.auth.school?.canonicalOrigin || env.frontendUrl;
    const { data: link, error } = await supabase.auth.admin.generateLink({
      type: 'invite',
      email: guardian.email,
      options: {
        data: { full_name: guardian.full_name, school_id: schoolId, role: 'parent' },
        redirectTo: `${origin}/auth/accept-invite`,
      },
    });
    let authUserId = link?.user?.id || null;
    const invitationLink = link?.properties?.action_link || null;
    let temporary = null;
    if (error) {
      if (!error.message.includes('already')) throw new ApiError(500, error.message);
      temporary = temporaryPassword();
      const reclaim = await reclaimIdentity({
        email: guardian.email,
        password: temporary,
        metadata: { full_name: guardian.full_name, school_id: schoolId, role: 'parent' },
        mustChangePassword: true,
      });
      if (reclaim.status === 'failed') throw new ApiError(500, reclaim.error);
      if (reclaim.status !== 'reclaimed') throw new ApiError(409, 'An account with this email already exists on another school');
      authUserId = reclaim.user.id;
    }

    const { data: su, error: suErr } = await supabase.from('school_users').insert({
      school_id: schoolId,
      auth_user_id: authUserId,
      full_name: guardian.full_name,
      email: guardian.email,
      phone: guardian.phone || null,
      status: temporary ? 'active' : 'pending_verification',
      email_verified: Boolean(temporary),
    }).select().single();
    if (suErr) throw new ApiError(500, suErr.message);

    await assignRole(schoolId, su.id, 'parent');
    await supabase.from('guardians').update({ user_id: su.id }).eq('id', guardian.id).eq('school_id', schoolId);
    await supabase.from('school_invitations').insert({
      school_id: schoolId,
      email: guardian.email,
      full_name: guardian.full_name,
      role_name: 'parent',
      invited_by: req.auth.userId,
      last_sent_at: new Date().toISOString(),
      send_count: 1,
    });
    if (temporary) {
      try {
        await setIssuedCredential(authUserId, { schoolId, membershipId: su.id, password: temporary });
      } catch (credentialError) { req.log?.warn({ err: credentialError }, 'issued credential could not be sealed'); }
    }
    await sendMail({
      to: guardian.email,
      template: 'staff_invitation',
      variables: {
        user_name: guardian.full_name,
        school_name: req.auth.school.school_name,
        role: 'parent',
        personal_message: 'Access your Parent Portal to monitor your child’s attendance, examination results, and notices.',
        invitation_link: invitationLink || `${origin}/login`,
        expires_at: new Date(Date.now() + 7 * 86400000).toDateString(),
      },
    });
    await audit(req, {
      module: 'guardians', action: 'invited_portal', recordId: guardian.id,
      summary: `Invited guardian ${guardian.full_name} (${guardian.email}) to Parent Portal`,
    });
    res.status(201).json({ data: { linked: false, portal_user: su, temporary: Boolean(temporary) } });
  } catch (e) { next(e); }
});
