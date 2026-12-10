// Enriched Teacher Assignments directory & bulk assignment management strictly scoped to school_id.
import { Router } from 'express';
import { z } from 'zod';
import { requireDb } from '../../config/supabase.js';
import { ApiError } from '../../middleware/error.js';
import { requirePermission, requireStaff } from '../../middleware/rbac.js';
import { audit } from '../../services/audit.js';
import { isPortalOnly } from '../../services/scopes.js';
import { isTeacherRole } from '../../services/staffRoles.js';
import { assertSchoolRefs } from '../../services/tenantRefs.js';

export const teacherAssignmentsRouter = Router();
teacherAssignmentsRouter.use(requireStaff());

const UUID_Z = z.string().uuid();

export function classifyAssignmentStatus(assignments = []) {
  if (!assignments.length) return 'unassigned';
  const hasSubjectPair = assignments.some((a) => Boolean(a.class_id && a.subject_id));
  if (hasSubjectPair) return 'assigned';
  return 'partial';
}

export function summarizeTeacherAssignments({ teachers = [], allClasses = [] }) {
  const totalTeachers = teachers.length;
  const assignedTeachers = teachers.filter((t) => t.assignment_status !== 'unassigned').length;
  const unassignedTeachers = totalTeachers - assignedTeachers;

  const coveredClassIds = new Set();
  const coveredSubjectIds = new Set();
  const homeroomClassIds = new Set();
  let totalAssignments = 0;

  for (const t of teachers) {
    for (const a of t.assignments || []) {
      totalAssignments += 1;
      if (a.class_id) coveredClassIds.add(a.class_id);
      if (a.subject_id) coveredSubjectIds.add(a.subject_id);
      if (a.is_homeroom && a.class_id) homeroomClassIds.add(a.class_id);
    }
  }

  const classesAssigned = coveredClassIds.size;
  const subjectsCovered = coveredSubjectIds.size;
  const unassignedClasses = Math.max(0, allClasses.length - classesAssigned);

  return {
    totalTeachers,
    assignedTeachers,
    unassignedTeachers,
    classesAssigned,
    subjectsCovered,
    unassignedClasses,
    homeroomCount: homeroomClassIds.size,
    totalAssignments,
  };
}

export function deduplicateAssignmentSpecs(items = []) {
  const map = new Map();
  for (const raw of items) {
    const classId = raw?.class_id || null;
    const subjectId = raw?.subject_id || null;
    const isHomeroom = Boolean(raw?.is_homeroom);
    if (!classId && !subjectId) continue;
    const key = `${classId || ''}|${subjectId || ''}`;
    const existing = map.get(key);
    if (existing) {
      existing.is_homeroom = existing.is_homeroom || isHomeroom;
    } else {
      map.set(key, { class_id: classId, subject_id: subjectId, is_homeroom: isHomeroom });
    }
  }
  return Array.from(map.values());
}

async function loadTeacherDirectoryData(schoolId) {
  const supabase = requireDb();
  const [
    usersRes, roleLinksRes, profilesRes, deptsRes,
    assignRes, classesRes, subjectsRes, yearRes, ttRes,
  ] = await Promise.all([
    supabase.from('school_users')
      .select('id, full_name, email, phone, avatar_url, status, created_at')
      .eq('school_id', schoolId).order('full_name').limit(3000),
    supabase.from('school_user_roles')
      .select('user_id, school_roles(name)')
      .eq('school_id', schoolId).limit(5000),
    supabase.from('staff_profiles')
      .select('school_user_id, job_title, department_id, employee_number, hire_date, staff_departments(id, name)')
      .eq('school_id', schoolId).limit(3000),
    supabase.from('staff_departments')
      .select('id, name').eq('school_id', schoolId).order('name'),
    supabase.from('teacher_assignments')
      .select('id, school_user_id, class_id, subject_id, is_homeroom, created_at, classes(id, name), subjects(id, name, code)')
      .eq('school_id', schoolId).order('created_at', { ascending: false }).limit(10000),
    supabase.from('classes')
      .select('id, name, level').eq('school_id', schoolId).order('name'),
    supabase.from('subjects')
      .select('id, name, code').eq('school_id', schoolId).order('name'),
    supabase.from('academic_years')
      .select('id, name, start_date, end_date, is_current')
      .eq('school_id', schoolId).eq('is_current', true).maybeSingle(),
    supabase.from('timetable_entries')
      .select('teacher_id')
      .eq('school_id', schoolId).not('teacher_id', 'is', null).limit(10000),
  ]);

  if (usersRes.error) throw new ApiError(500, usersRes.error.message);
  if (assignRes.error) throw new ApiError(500, assignRes.error.message);

  const rolesByUser = new Map();
  for (const l of roleLinksRes.data || []) {
    const rName = l.school_roles?.name;
    if (!rName) continue;
    const arr = rolesByUser.get(l.user_id) || [];
    if (!arr.includes(rName)) arr.push(rName);
    rolesByUser.set(l.user_id, arr);
  }

  const profileByUser = new Map((profilesRes.data || []).map((p) => [p.school_user_id, p]));

  const assignmentsByTeacher = new Map();
  for (const row of assignRes.data || []) {
    const arr = assignmentsByTeacher.get(row.school_user_id) || [];
    arr.push({
      id: row.id,
      class_id: row.class_id || null,
      class_name: row.classes?.name || null,
      subject_id: row.subject_id || null,
      subject_name: row.subjects?.name || null,
      subject_code: row.subjects?.code || null,
      is_homeroom: Boolean(row.is_homeroom),
      created_at: row.created_at,
    });
    assignmentsByTeacher.set(row.school_user_id, arr);
  }

  const weeklySlotsByTeacher = new Map();
  for (const row of ttRes.data || []) {
    if (!row.teacher_id) continue;
    weeklySlotsByTeacher.set(row.teacher_id, (weeklySlotsByTeacher.get(row.teacher_id) || 0) + 1);
  }

  const teachers = [];
  for (const u of usersRes.data || []) {
    const userRoles = rolesByUser.get(u.id) || [];
    const list = assignmentsByTeacher.get(u.id) || [];
    if (!userRoles.some(isTeacherRole) && list.length === 0) continue;

    const profile = profileByUser.get(u.id) || null;
    const classMap = new Map();
    const subjectMap = new Map();
    let latestAssignedAt = null;

    for (const a of list) {
      if (a.class_id && a.class_name) classMap.set(a.class_id, { id: a.class_id, name: a.class_name });
      if (a.subject_id && a.subject_name) subjectMap.set(a.subject_id, { id: a.subject_id, name: a.subject_name, code: a.subject_code });
      if (a.created_at && (!latestAssignedAt || a.created_at > latestAssignedAt)) latestAssignedAt = a.created_at;
    }

    teachers.push({
      school_user_id: u.id,
      full_name: u.full_name,
      email: u.email || null,
      phone: u.phone || null,
      avatar_url: u.avatar_url || null,
      account_status: u.status,
      roles: userRoles,
      job_title: profile?.job_title || null,
      employee_number: profile?.employee_number || null,
      department_id: profile?.department_id || null,
      department_name: profile?.staff_departments?.name || null,
      assignments: list,
      classes: Array.from(classMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
      subjects: Array.from(subjectMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
      is_homeroom: list.some((a) => a.is_homeroom),
      assignment_status: classifyAssignmentStatus(list),
      assigned_at: latestAssignedAt,
      weekly_lessons: weeklySlotsByTeacher.get(u.id) || 0,
    });
  }

  return {
    teachers,
    departments: deptsRes.data || [],
    classes: classesRes.data || [],
    subjects: subjectsRes.data || [],
    currentYear: yearRes.data || null,
  };
}

teacherAssignmentsRouter.get('/directory', requirePermission('teachers.view', 'timetable.view'), async (req, res, next) => {
  try {
    if (isPortalOnly(req.auth)) throw new ApiError(403, 'Not available in the student/parent portal');
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 10));
    const tab = String(req.query.tab || 'all'); // 'all' | 'assigned' | 'unassigned'
    const departmentId = String(req.query.department_id || '');
    const classId = req.query.class_id ? UUID_Z.parse(req.query.class_id) : null;
    const subjectId = req.query.subject_id ? UUID_Z.parse(req.query.subject_id) : null;
    const q = String(req.query.q || '').trim().toLowerCase();

    const { teachers, departments, classes, subjects, currentYear } = await loadTeacherDirectoryData(req.auth.schoolId);
    const stats = summarizeTeacherAssignments({ teachers, allClasses: classes });

    const filtered = teachers.filter((row) => {
      if (tab === 'assigned' && row.assignment_status === 'unassigned') return false;
      if (tab === 'unassigned' && row.assignment_status !== 'unassigned') return false;

      if (departmentId === 'unassigned' && row.department_id) return false;
      if (departmentId && departmentId !== 'unassigned' && row.department_id !== departmentId) return false;

      if (classId && !row.assignments.some((a) => a.class_id === classId)) return false;
      if (subjectId && !row.assignments.some((a) => a.subject_id === subjectId)) return false;

      if (q) {
        const hay = [
          row.full_name,
          row.email,
          row.department_name,
          row.job_title,
          ...row.classes.map((c) => c.name),
          ...row.subjects.map((s) => s.name),
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const paged = filtered.slice(start, start + pageSize);

    res.json({
      data: paged,
      total,
      page,
      pageSize,
      stats,
      departments,
      classes,
      subjects,
      currentYear,
      allTeachers: teachers.map((t) => ({
        school_user_id: t.school_user_id,
        full_name: t.full_name,
        department_name: t.department_name,
        assignments: t.assignments,
      })),
    });
  } catch (e) { next(e); }
});

teacherAssignmentsRouter.put(
  '/teacher/:teacherId',
  requirePermission('teachers.edit', 'teachers.create', 'teachers.manage', 'school.edit'),
  async (req, res, next) => {
    try {
      const teacherId = UUID_Z.parse(req.params.teacherId);
      const schoolId = req.auth.schoolId;
      const body = z.object({
        assignments: z.array(z.object({
          class_id: UUID_Z,
          subject_id: UUID_Z.nullable().optional(),
          is_homeroom: z.boolean().optional(),
        })).max(200),
      }).parse(req.body || {});

      const supabase = requireDb();
      const { data: user } = await supabase.from('school_users')
        .select('id, full_name').eq('id', teacherId).eq('school_id', schoolId).maybeSingle();
      if (!user) throw new ApiError(404, 'Teacher not found in this school');

      const deduped = deduplicateAssignmentSpecs(body.assignments);
      for (const spec of deduped) {
        await assertSchoolRefs(schoolId, {
          class_id: spec.class_id,
          ...(spec.subject_id ? { subject_id: spec.subject_id } : {}),
        }, { class_id: 'classes', subject_id: 'subjects' });
      }

      const { data: existing, error: exErr } = await supabase.from('teacher_assignments')
        .select('id, class_id, subject_id, is_homeroom')
        .eq('school_id', schoolId).eq('school_user_id', teacherId);
      if (exErr) throw new ApiError(500, exErr.message);

      const desiredMap = new Map(deduped.map((d) => [`${d.class_id || ''}|${d.subject_id || ''}`, d]));
      const existingMap = new Map((existing || []).map((e) => [`${e.class_id || ''}|${e.subject_id || ''}`, e]));

      const toDeleteIds = [];
      for (const row of existing || []) {
        const key = `${row.class_id || ''}|${row.subject_id || ''}`;
        const want = desiredMap.get(key);
        if (!want) {
          toDeleteIds.push(row.id);
        } else if (Boolean(row.is_homeroom) !== Boolean(want.is_homeroom)) {
          await supabase.from('teacher_assignments')
            .update({ is_homeroom: want.is_homeroom })
            .eq('id', row.id).eq('school_id', schoolId);
        }
      }

      if (toDeleteIds.length) {
        const { error: delErr } = await supabase.from('teacher_assignments')
          .delete().eq('school_id', schoolId).in('id', toDeleteIds);
        if (delErr) throw new ApiError(500, delErr.message);
      }

      const toInsert = deduped
        .filter((d) => !existingMap.has(`${d.class_id || ''}|${d.subject_id || ''}`))
        .map((d) => ({
          school_id: schoolId,
          school_user_id: teacherId,
          class_id: d.class_id,
          subject_id: d.subject_id,
          is_homeroom: d.is_homeroom,
        }));

      if (toInsert.length) {
        const { error: insErr } = await supabase.from('teacher_assignments').insert(toInsert);
        if (insErr) throw new ApiError(500, insErr.message);
      }

      await audit(req, {
        module: 'teachers', action: 'assignments_updated', recordId: teacherId,
        summary: `Updated ${deduped.length} assignments for ${user.full_name}`,
      });

      res.json({ data: { teacher_id: teacherId, count: deduped.length } });
    } catch (e) { next(e); }
  },
);

teacherAssignmentsRouter.delete(
  '/teacher/:teacherId',
  requirePermission('teachers.delete', 'teachers.edit', 'teachers.manage', 'school.edit'),
  async (req, res, next) => {
    try {
      const teacherId = UUID_Z.parse(req.params.teacherId);
      const schoolId = req.auth.schoolId;
      const { error } = await requireDb().from('teacher_assignments')
        .delete().eq('school_id', schoolId).eq('school_user_id', teacherId);
      if (error) throw new ApiError(500, error.message);

      await audit(req, {
        module: 'teachers', action: 'unassigned_all', recordId: teacherId,
        summary: `Cleared all class and subject assignments for teacher ${teacherId}`,
      });
      res.json({ data: { ok: true } });
    } catch (e) { next(e); }
  },
);
