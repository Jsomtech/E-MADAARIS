// Enriched Staff Profiles endpoints: directory aggregation (school_users + roles + staff_profiles
// + departments), live qualifications/attendance details, CSV export, and XLSX/CSV profile import.
import { Router } from 'express';
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import multer from 'multer';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { ApiError } from '../../middleware/error.js';
import { requirePermission, requireStaff } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import { isPortalOnly } from '../../services/scopes.js';
import { isTeacherRole } from '../../services/staffRoles.js';

export const staffAdminRouter = Router();
staffAdminRouter.use(requireStaff());

const UUID_Z = z.string().uuid();
const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const PORTAL_ROLES = new Set(['student', 'parent']);
const ADMIN_ROLES = new Set([
  'school_admin', 'principal', 'vice_principal', 'registrar',
  'hr_officer', 'accountant', 'exam_officer', 'receptionist',
]);

const csvEscape = (value) => {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
};

function cellText(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if (Array.isArray(v.richText)) return v.richText.map((t) => t.text).join('');
    if (v.text !== undefined) return String(v.text);
    if (v.result !== undefined) return String(v.result);
    if (v.hyperlink) return String(v.text || v.hyperlink);
    if (v.error) return '';
  }
  return String(v);
}

export function classifyStaffCategory(roles = []) {
  const clean = (roles || []).filter((r) => r && !PORTAL_ROLES.has(r));
  if (clean.some(isTeacherRole)) return 'teaching';
  if (clean.some((r) => ADMIN_ROLES.has(r))) return 'admin';
  return 'others';
}

export function resolveStaffDisplayStatus(accountStatus, employmentStatus) {
  if (employmentStatus === 'on_leave') return 'on_leave';
  if (employmentStatus === 'terminated' || accountStatus === 'inactive') return 'inactive';
  if (accountStatus === 'pending_verification') return 'pending';
  return 'active';
}

export function summarizeStaff(rows) {
  const totalStaff = rows.length;
  let teachingStaff = 0;
  let adminStaff = 0;
  let otherStaff = 0;
  let activeCount = 0;
  let onLeaveCount = 0;
  let inactiveCount = 0;

  for (const r of rows) {
    if (r.category === 'teaching') teachingStaff += 1;
    else if (r.category === 'admin') adminStaff += 1;
    else otherStaff += 1;

    if (r.display_status === 'on_leave') onLeaveCount += 1;
    else if (r.display_status === 'inactive') inactiveCount += 1;
    else activeCount += 1;
  }

  return {
    totalStaff,
    teachingStaff,
    adminStaff,
    otherStaff,
    activeCount,
    onLeaveCount,
    inactiveCount,
  };
}

async function loadEnrichedStaff(schoolId) {
  const supabase = requireDb();
  const [usersRes, roleLinksRes, profilesRes, deptsRes, rolesRes] = await Promise.all([
    supabase.from('school_users')
      .select('id, full_name, email, phone, avatar_url, status, email_verified, created_at, updated_at')
      .eq('school_id', schoolId)
      .order('full_name')
      .limit(5000),
    supabase.from('school_user_roles')
      .select('user_id, school_roles(id, name, description)')
      .eq('school_id', schoolId)
      .limit(10000),
    supabase.from('staff_profiles')
      .select('*, staff_departments(id, name)')
      .eq('school_id', schoolId)
      .limit(5000),
    supabase.from('staff_departments')
      .select('id, name')
      .eq('school_id', schoolId)
      .order('name'),
    supabase.from('school_roles')
      .select('id, name, description')
      .eq('school_id', schoolId)
      .order('name'),
  ]);

  if (usersRes.error) throw new ApiError(500, usersRes.error.message);
  if (roleLinksRes.error) throw new ApiError(500, roleLinksRes.error.message);
  if (profilesRes.error) throw new ApiError(500, profilesRes.error.message);

  const rolesByUser = new Map();
  for (const link of roleLinksRes.data || []) {
    const rName = link.school_roles?.name;
    if (!rName) continue;
    const arr = rolesByUser.get(link.user_id) || [];
    if (!arr.includes(rName)) arr.push(rName);
    rolesByUser.set(link.user_id, arr);
  }

  const profileByUser = new Map((profilesRes.data || []).map((p) => [p.school_user_id, p]));

  const staffRows = [];
  for (const u of usersRes.data || []) {
    const userRoles = rolesByUser.get(u.id) || [];
    const profile = profileByUser.get(u.id) || null;
    const hasStaffRole = userRoles.some((r) => !PORTAL_ROLES.has(r));
    if (!hasStaffRole && !profile) continue;

    const nonPortalRoles = userRoles.filter((r) => !PORTAL_ROLES.has(r));
    const primaryRole = nonPortalRoles[0] || userRoles[0] || 'staff';
    const employmentStatus = profile?.employment_status || (u.status === 'inactive' ? 'terminated' : 'active');
    const displayStatus = resolveStaffDisplayStatus(u.status, employmentStatus);

    staffRows.push({
      id: profile?.id || u.id,
      user_id: u.id,
      profile_id: profile?.id || null,
      full_name: u.full_name,
      email: u.email || null,
      phone: u.phone || null,
      avatar_url: u.avatar_url || null,
      account_status: u.status,
      employment_status: employmentStatus,
      display_status: displayStatus,
      employee_number: profile?.employee_number || null,
      job_title: profile?.job_title || null,
      department_id: profile?.department_id || null,
      department_name: profile?.staff_departments?.name || null,
      hire_date: profile?.hire_date || null,
      roles: nonPortalRoles,
      primary_role: primaryRole,
      category: classifyStaffCategory(nonPortalRoles),
      created_at: u.created_at,
      updated_at: profile?.updated_at || u.updated_at,
    });
  }

  const departments = deptsRes.data || [];
  const staffRoleOptions = (rolesRes.data || []).filter((r) => !PORTAL_ROLES.has(r.name));
  return { staffRows, departments, roles: staffRoleOptions };
}

staffAdminRouter.get('/directory', requirePermission('staff.view'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 10));
    const departmentId = String(req.query.department_id || '');
    const roleFilter = String(req.query.role || '');
    const statusFilter = String(req.query.status || '');
    const categoryFilter = String(req.query.category || '');
    const q = String(req.query.q || '').trim().toLowerCase();

    const { staffRows, departments, roles } = await loadEnrichedStaff(req.auth.schoolId);
    const stats = summarizeStaff(staffRows);

    const filtered = staffRows.filter((row) => {
      if (categoryFilter && categoryFilter !== 'all' && row.category !== categoryFilter) return false;
      if (departmentId === 'unassigned' && row.department_id) return false;
      if (departmentId && departmentId !== 'unassigned' && row.department_id !== departmentId) return false;
      if (roleFilter && !row.roles.includes(roleFilter)) return false;
      if (statusFilter && row.display_status !== statusFilter) return false;
      if (q) {
        const hay = [
          row.full_name,
          row.email,
          row.phone,
          row.employee_number,
          row.job_title,
          row.department_name,
          ...row.roles,
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize);

    res.json({ data: paged, total, page, pageSize, stats, departments, roles });
  } catch (e) { next(e); }
});

staffAdminRouter.get('/:userId/details', requirePermission('staff.view'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    const userId = UUID_Z.parse(req.params.userId);
    const schoolId = req.auth.schoolId;
    const supabase = requireDb();

    const { data: user } = await supabase.from('school_users')
      .select('id, full_name, email, phone, status, created_at, updated_at')
      .eq('id', userId).eq('school_id', schoolId).maybeSingle();
    if (!user) throw new ApiError(404, 'Staff member not found in this school');

    const [teachingRes, attendanceRes, leavesRes] = await Promise.all([
      supabase.from('class_subjects')
        .select('id, classes(id, name), subjects(id, name, code)')
        .eq('school_id', schoolId).eq('teacher_id', userId).limit(50),
      supabase.from('staff_attendance')
        .select('attendance_date, attendance_status, remarks')
        .eq('school_id', schoolId).eq('school_user_id', userId)
        .order('attendance_date', { ascending: false }).limit(60),
      supabase.from('leave_requests')
        .select('id, leave_type, start_date, end_date, reason, status, created_at')
        .eq('school_id', schoolId).eq('school_user_id', userId)
        .order('created_at', { ascending: false }).limit(15),
    ]);

    const attRows = attendanceRes.data || [];
    const attendanceSummary = attRows.reduce((acc, r) => {
      acc[r.attendance_status] = (acc[r.attendance_status] || 0) + 1;
      return acc;
    }, { present: 0, absent: 0, late: 0, excused: 0 });

    res.json({
      data: {
        teachingAssignments: (teachingRes.data || []).map((row) => ({
          id: row.id,
          class_name: row.classes?.name || '—',
          subject_name: row.subjects?.name || '—',
          subject_code: row.subjects?.code || null,
        })),
        attendanceSummary: { ...attendanceSummary, total: attRows.length },
        leaveRequests: leavesRes.data || [],
      },
    });
  } catch (e) { next(e); }
});

staffAdminRouter.put('/:userId/profile', requirePermission('staff.edit', 'staff.create'), async (req, res, next) => {
  try {
    const userId = UUID_Z.parse(req.params.userId);
    const schoolId = req.auth.schoolId;
    const body = z.object({
      full_name: z.string().trim().min(2).max(160).optional(),
      phone: z.string().trim().max(32).nullable().optional(),
      job_title: z.string().trim().max(96).nullable().optional(),
      department_id: UUID_Z.nullable().optional(),
      hire_date: z.string().trim().max(20).nullable().optional(),
      employee_number: z.string().trim().max(32).nullable().optional(),
      employment_status: z.enum(['active', 'on_leave', 'terminated']).optional(),
    }).parse(req.body || {});

    const supabase = requireDb();
    const { data: su, error: suErr } = await supabase.from('school_users')
      .select('id').eq('id', userId).eq('school_id', schoolId).maybeSingle();
    if (suErr) throw new ApiError(500, suErr.message);
    if (!su) throw new ApiError(404, 'Staff member not found in this school');

    if (body.department_id) {
      const { data: dept } = await supabase.from('staff_departments')
        .select('id').eq('id', body.department_id).eq('school_id', schoolId).maybeSingle();
      if (!dept) throw new ApiError(400, 'Selected department does not belong to this school');
    }

    const userUpdate = {};
    if (body.full_name !== undefined) userUpdate.full_name = body.full_name;
    if (body.phone !== undefined) userUpdate.phone = body.phone || null;
    if (Object.keys(userUpdate).length) {
      const { error: uErr } = await supabase.from('school_users')
        .update(userUpdate).eq('id', userId).eq('school_id', schoolId);
      if (uErr) throw new ApiError(500, uErr.message);
    }

    const profilePayload = {
      school_id: schoolId,
      school_user_id: userId,
      job_title: body.job_title !== undefined ? (body.job_title || null) : undefined,
      department_id: body.department_id !== undefined ? (body.department_id || null) : undefined,
      hire_date: body.hire_date !== undefined ? (body.hire_date || null) : undefined,
      employee_number: body.employee_number !== undefined ? (body.employee_number || null) : undefined,
      employment_status: body.employment_status,
    };
    const cleaned = Object.fromEntries(Object.entries(profilePayload).filter(([, v]) => v !== undefined));

    const { data: profile, error: pErr } = await supabase.from('staff_profiles')
      .upsert(cleaned, { onConflict: 'school_id,school_user_id' })
      .select().single();
    if (pErr) throw new ApiError(500, pErr.message);

    await audit(req, {
      module: 'staff', action: 'profile_updated', recordId: profile.id,
      summary: `Updated staff profile for user ${userId}`,
    });
    res.json({ data: profile });
  } catch (e) { next(e); }
});

staffAdminRouter.get('/export', requirePermission('staff.export', 'reports.export'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    const { staffRows } = await loadEnrichedStaff(req.auth.schoolId);
    const headers = ['Name', 'Employee No', 'Job Title', 'Department', 'Role', 'Phone', 'Email', 'Status', 'Joined'];
    const lines = [
      headers.map(csvEscape).join(','),
      ...staffRows.map((r) => [
        r.full_name,
        r.employee_number || '',
        r.job_title || '',
        r.department_name || '',
        r.roles.join('; ') || r.primary_role,
        r.phone || '',
        r.email || '',
        r.display_status,
        String(r.hire_date || r.created_at || '').slice(0, 10),
      ].map(csvEscape).join(',')),
    ];
    await audit(req, { module: 'staff', action: 'exported', summary: `Exported ${staffRows.length} staff profiles` });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="staff-profiles-${Date.now()}.csv"`);
    res.send(lines.join('\r\n'));
  } catch (e) { next(e); }
});

staffAdminRouter.get('/import-template', requirePermission('staff.create'), async (req, res, next) => {
  try {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Staff Profiles');
    ws.columns = [
      { key: 'email', header: 'Email *', width: 28 },
      { key: 'full_name', header: 'Full name', width: 24 },
      { key: 'department', header: 'Department', width: 22 },
      { key: 'job_title', header: 'Job title', width: 22 },
      { key: 'employee_number', header: 'Employee number', width: 18 },
      { key: 'employment_status', header: 'Status (active|on_leave|terminated)', width: 24 },
      { key: 'hire_date', header: 'Hire date (YYYY-MM-DD)', width: 20 },
      { key: 'phone', header: 'Phone', width: 18 },
    ];
    ws.getRow(1).font = { bold: true };
    ws.addRow({
      email: 'teacher@school.edu.so',
      full_name: 'Mohamed Ali Hassan',
      department: 'Academic Affairs',
      job_title: 'Senior Mathematics Teacher',
      employee_number: 'STF-2026-001',
      employment_status: 'active',
      hire_date: '2026-01-15',
      phone: '+252 61 1234567',
    });
    const buffer = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="staff-profiles-template.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (e) { next(e); }
});

staffAdminRouter.post('/import', requirePermission('staff.create'), importUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file?.buffer) throw new ApiError(400, 'Upload an .xlsx or .csv file');
    const wb = new ExcelJS.Workbook();
    const ext = String(req.file.originalname || '').toLowerCase();
    if (ext.endsWith('.csv')) await wb.csv.read(Readable.from(req.file.buffer));
    else await wb.xlsx.load(req.file.buffer);
    const ws = wb.worksheets[0];
    if (!ws) throw new ApiError(400, 'Spreadsheet contains no sheets');

    const colMap = {};
    const aliases = {
      email: ['email', 'emailaddress'],
      full_name: ['fullname', 'name', 'staffname'],
      department: ['department', 'dept'],
      job_title: ['jobtitle', 'title', 'position'],
      employee_number: ['employeenumber', 'staffid', 'empno'],
      employment_status: ['employmentstatus', 'status', 'statusactiveonleaveterminated'],
      hire_date: ['hiredate', 'hiredateyyyymmdd', 'joined'],
      phone: ['phone', 'phonenumber'],
    };
    ws.getRow(1).eachCell((cell, col) => {
      const k = cellText(cell.value).toLowerCase().replace(/[^a-z0-9]/g, '');
      for (const [field, list] of Object.entries(aliases)) {
        if (!colMap[field] && list.includes(k)) colMap[field] = col;
      }
    });
    if (!colMap.email) throw new ApiError(400, 'Missing required "Email *" column to match existing staff accounts');

    const supabase = requireDb();
    const schoolId = req.auth.schoolId;

    const [{ data: users }, { data: depts }] = await Promise.all([
      supabase.from('school_users').select('id, email').eq('school_id', schoolId).limit(5000),
      supabase.from('staff_departments').select('id, name').eq('school_id', schoolId).limit(500),
    ]);
    const userByEmail = new Map((users || []).map((u) => [String(u.email || '').trim().toLowerCase(), u.id]));
    const deptByName = new Map((depts || []).map((d) => [String(d.name || '').trim().toLowerCase(), d.id]));

    let updated = 0;
    const errors = [];

    for (let r = 2; r <= ws.rowCount; r += 1) {
      const row = ws.getRow(r);
      const getVal = (field) => (colMap[field] ? cellText(row.getCell(colMap[field]).value).trim() : '');
      const email = getVal('email').toLowerCase();
      if (!email) continue;
      const userId = userByEmail.get(email);
      if (!userId) {
        errors.push({ row: r, reason: `No existing staff user found for "${email}". Add the user account first.` });
        continue;
      }

      const deptName = getVal('department');
      let department_id = null;
      if (deptName) {
        department_id = deptByName.get(deptName.toLowerCase()) || null;
        if (!department_id) {
          const { data: newDept } = await supabase.from('staff_departments')
            .insert({ school_id: schoolId, name: deptName.slice(0, 96) }).select('id').single();
          if (newDept) {
            department_id = newDept.id;
            deptByName.set(deptName.toLowerCase(), department_id);
          }
        }
      }

      const rawStatus = getVal('employment_status').toLowerCase();
      const employment_status = ['active', 'on_leave', 'terminated'].includes(rawStatus) ? rawStatus : 'active';
      const hire_date = getVal('hire_date') || null;
      const job_title = getVal('job_title') || null;
      const employee_number = getVal('employee_number') || null;
      const phone = getVal('phone') || null;

      if (phone) {
        await supabase.from('school_users').update({ phone }).eq('id', userId).eq('school_id', schoolId);
      }

      const { error: upErr } = await supabase.from('staff_profiles').upsert({
        school_id: schoolId,
        school_user_id: userId,
        department_id,
        job_title,
        employee_number,
        employment_status,
        hire_date,
      }, { onConflict: 'school_id,school_user_id' });

      if (upErr) {
        errors.push({ row: r, reason: upErr.message });
        continue;
      }
      updated += 1;
    }

    await audit(req, { module: 'staff', action: 'imported', summary: `Updated ${updated} staff profiles via spreadsheet` });
    res.json({ data: { updated, errors } });
  } catch (e) { next(e); }
});
