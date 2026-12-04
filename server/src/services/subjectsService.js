/**
 * Subjects Management domain service:
 * - Default configurable categories seeding & resolution
 * - Academic dependency counting before subject deletion
 * - Teacher assignment synchronization when class subjects assign a teacher
 * - Official Excel/CSV subject template builders & import parser
 */
import ExcelJS from 'exceljs';
import { Readable } from 'node:stream';
import { csvEscape } from './timetableSpreadsheet.js';

export const DEFAULT_SUBJECT_CATEGORIES = [
  { name: 'Core Subjects', color: '#2563eb', sort_order: 1 },
  { name: 'Science', color: '#059669', sort_order: 2 },
  { name: 'Languages', color: '#7c3aed', sort_order: 3 },
  { name: 'Social Studies', color: '#d97706', sort_order: 4 },
  { name: 'Technology', color: '#0891b2', sort_order: 5 },
  { name: 'Arts', color: '#db2777', sort_order: 6 },
  { name: 'Religious Studies', color: '#16a34a', sort_order: 7 },
  { name: 'Other', color: '#64748b', sort_order: 8 },
];

export const SUBJECT_TEMPLATE_HEADERS = [
  'Subject Name',
  'Subject Code',
  'Category',
  'Description',
  'Status',
];

/**
 * Ensures the school has configurable categories seeded if none exist yet.
 * When migration 0030 is not yet applied, returns the default list with virtual=true.
 */
export async function ensureSchoolSubjectCategories(supabase, schoolId, schemaReady) {
  if (!schemaReady) {
    return DEFAULT_SUBJECT_CATEGORIES.map((c, idx) => ({
      id: `default-${idx + 1}`,
      school_id: schoolId,
      name: c.name,
      color: c.color,
      sort_order: c.sort_order,
      is_default: true,
      virtual: true,
    }));
  }

  const { data: existing, error } = await supabase.from('subject_categories')
    .select('id, school_id, name, color, description, sort_order, is_default, created_at')
    .eq('school_id', schoolId)
    .order('sort_order')
    .order('name');
  if (error) throw new Error(error.message);

  if (existing && existing.length > 0) return existing;

  const { data: seeded, error: seedErr } = await supabase.from('subject_categories')
    .upsert(
      DEFAULT_SUBJECT_CATEGORIES.map((c) => ({
        school_id: schoolId,
        name: c.name,
        color: c.color,
        sort_order: c.sort_order,
        is_default: true,
      })),
      { onConflict: 'school_id,name', ignoreDuplicates: true },
    )
    .select('id, school_id, name, color, description, sort_order, is_default, created_at');
  if (seedErr) throw new Error(seedErr.message);

  return (seeded || []).sort((a, b) => (a.sort_order - b.sort_order) || a.name.localeCompare(b.name));
}

async function safeTableRefCount(supabase, table, schoolId, subjectId) {
  const { count, error } = await supabase.from(table)
    .select('id', { count: 'exact', head: true })
    .eq('school_id', schoolId)
    .eq('subject_id', subjectId);
  if (error) {
    if (/could not find|does not exist|schema cache|relation/i.test(error.message || '')) return 0;
    return 0;
  }
  return count || 0;
}

/**
 * Checks all academic tables referencing subjects.subject_id before permitting deletion.
 */
export async function collectSubjectReferences(supabase, schoolId, subjectId) {
  const checks = [
    ['class_subjects', 'Class Subject Assignments'],
    ['teacher_assignments', 'Teacher Assignments'],
    ['timetable_lessons', 'Timetable Lessons'],
    ['timetable_entries', 'Timetable Slots'],
    ['exam_class_subjects', 'Examination Subjects'],
    ['attendance_sessions', 'Attendance Sessions'],
    ['marks', 'Student Marks'],
    ['learning_materials', 'Learning Materials'],
    ['assignments', 'Assignments'],
  ];

  const counts = await Promise.all(checks.map(([tbl]) => safeTableRefCount(supabase, tbl, schoolId, subjectId)));
  const breakdown = checks
    .map(([key, label], i) => ({ key, label, count: counts[i] }))
    .filter((item) => item.count > 0);
  const totalReferences = breakdown.reduce((sum, item) => sum + item.count, 0);

  return { totalReferences, breakdown };
}

/**
 * Keeps teacher_assignments in sync when a class_subject assigns a teacher,
 * so Timetable validation, Attendance, and Teacher portals immediately stay consistent.
 */
export async function syncTeacherAssignmentForClassSubject({ supabase, schoolId, classId, subjectId, teacherId }) {
  if (!teacherId || !classId || !subjectId) return;
  const { data: existing } = await supabase.from('teacher_assignments')
    .select('id')
    .eq('school_id', schoolId)
    .eq('school_user_id', teacherId)
    .eq('class_id', classId)
    .eq('subject_id', subjectId)
    .maybeSingle();

  if (!existing) {
    await supabase.from('teacher_assignments').insert({
      school_id: schoolId,
      school_user_id: teacherId,
      class_id: classId,
      subject_id: subjectId,
      is_homeroom: false,
    });
  }
}

/**
 * Generates an official .xlsx Subjects import template with Instructions, Example sheet, and category dropdowns.
 */
export async function buildSubjectsXlsxTemplate({ schoolName = 'E-MADAARIS', categories = DEFAULT_SUBJECT_CATEGORIES } = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'E-MADAARIS';
  wb.created = new Date();

  const ws = wb.addWorksheet('Subjects', { views: [{ state: 'frozen', ySplit: 1 }] });
  const widths = [28, 18, 22, 42, 14];
  ws.columns = SUBJECT_TEMPLATE_HEADERS.map((h, i) => ({ header: h, width: widths[i] || 20 }));

  const head = ws.getRow(1);
  head.height = 26;
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B3C7C' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
  });

  const catNames = categories.length ? categories.map((c) => c.name) : DEFAULT_SUBJECT_CATEGORIES.map((c) => c.name);
  const lists = wb.addWorksheet('_Lists', { state: 'veryHidden' });
  catNames.forEach((name, idx) => { lists.getCell(idx + 1, 1).value = name; });
  ['active', 'inactive'].forEach((st, idx) => { lists.getCell(idx + 1, 2).value = st; });

  for (let r = 2; r <= 201; r += 1) {
    ws.getCell(`C${r}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`'_Lists'!$A$1:$A$${catNames.length}`],
    };
    ws.getCell(`E${r}`).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: ["'_Lists'!$B$1:$B$2"],
    };
  }

  const inst = wb.addWorksheet('Instructions');
  inst.columns = [{ width: 26 }, { width: 82 }];
  [
    [`${schoolName} — Subjects Import Template Instructions`, ''],
    ['1. Sheet to fill', 'Fill in your subjects on the "Subjects" sheet. Keep row 1 column headers unchanged.'],
    ['2. Subject Name', 'Required and unique within the school (e.g. Mathematics, Physics).'],
    ['3. Subject Code', 'Required and unique within the school (e.g. MATH101, PHY101).'],
    ['4. Category', `Pick an existing school category (${catNames.join(', ')}). Defaults to Other if left blank.`],
    ['5. Status', 'Enter "active" or "inactive". Defaults to "active" if omitted.'],
  ].forEach(([k, v], i) => {
    const row = inst.getRow(i + 1);
    row.getCell(1).value = k;
    row.getCell(2).value = v;
    row.getCell(1).font = { bold: true, size: i === 0 ? 13 : 10, color: { argb: i === 0 ? 'FF0B3C7C' : 'FF0F172A' } };
  });

  const ex = wb.addWorksheet('Example');
  ex.columns = SUBJECT_TEMPLATE_HEADERS.map((h, i) => ({ header: h, width: widths[i] || 20 }));
  ex.getRow(1).eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  });
  ex.addRow(['[EXAMPLE] Mathematics', 'MATH101', catNames[0] || 'Core Subjects', 'Algebra, geometry and calculus', 'active']);
  ex.addRow(['[EXAMPLE] Physics', 'PHY101', catNames[1] || 'Science', 'Mechanics and optics', 'active']);

  return wb.xlsx.writeBuffer();
}

export function buildSubjectsCsvTemplate({ categories = DEFAULT_SUBJECT_CATEGORIES } = {}) {
  const c0 = categories[0]?.name || 'Core Subjects';
  const c1 = categories[1]?.name || 'Science';
  const rows = [
    SUBJECT_TEMPLATE_HEADERS,
    ['[EXAMPLE] Mathematics', 'MATH101', c0, 'Algebra, geometry and calculus', 'active'],
    ['[EXAMPLE] Physics', 'PHY101', c1, 'Mechanics and optics', 'active'],
  ];
  return `\uFEFF${rows.map((r) => r.map(csvEscape).join(',')).join('\r\n')}\r\n`;
}

/**
 * Parses an uploaded .xlsx or .csv subjects import file into normalized candidate rows.
 */
export async function parseSubjectsSpreadsheet(buffer, format = 'xlsx') {
  const wb = new ExcelJS.Workbook();
  try {
    if (format === 'csv') await wb.csv.read(Readable.from([buffer]));
    else await wb.xlsx.load(buffer);
  } catch {
    throw new Error('Could not read file. Upload a valid .csv or .xlsx based on the official Subjects template.');
  }

  const sheet = wb.getWorksheet('Subjects') || wb.worksheets[0];
  if (!sheet) throw new Error('The uploaded file does not contain a worksheet.');

  const headerRow = sheet.getRow(1);
  const headers = [];
  headerRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    headers[colNumber - 1] = String(cell.value ?? '').trim();
  });

  const norm = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const idx = {
    name: headers.findIndex((h) => ['subjectname', 'subject', 'name'].includes(norm(h))),
    code: headers.findIndex((h) => ['subjectcode', 'code'].includes(norm(h))),
    category: headers.findIndex((h) => ['category', 'subjectcategory'].includes(norm(h))),
    description: headers.findIndex((h) => ['description', 'desc', 'notes'].includes(norm(h))),
    status: headers.findIndex((h) => ['status'].includes(norm(h))),
  };

  if (idx.name < 0 || idx.code < 0) {
    throw new Error('Missing required headers ("Subject Name" and "Subject Code"). Download the official Subjects template.');
  }

  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    const valAt = (i) => {
      if (i < 0) return '';
      const raw = row.getCell(i + 1).value;
      if (raw && typeof raw === 'object' && raw.text) return String(raw.text).trim();
      return String(raw ?? '').trim();
    };
    const name = valAt(idx.name);
    const code = valAt(idx.code);
    const category = valAt(idx.category);
    const description = valAt(idx.description);
    const status = valAt(idx.status).toLowerCase() || 'active';
    if (!name && !code && !category && !description) return;
    const isExample = /\[example\]/i.test(name);
    rows.push({
      rowNumber,
      isExample,
      raw: { name, code, category, description, status },
    });
  });

  return rows;
}
