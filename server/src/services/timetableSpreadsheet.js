/**
 * Timetable template generators (XLSX, CSV), file parsers (XLSX, CSV),
 * and multi-format exporters (PDF, XLSX, CSV).
 */
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { TIMETABLE_TEMPLATE_HEADERS } from './timetableDocx.js';
import { parseTimeHHMM, TIMETABLE_DAYS } from './timetableValidation.js';

const HEADER_ALIASES = {
  academic_year: ['academicyear', 'year'],
  class_name: ['class', 'classname', 'grade'],
  section_name: ['section', 'sectionname'],
  day_of_week: ['day', 'dayofweek', 'weekday'],
  period_number: ['periodnumber', 'periodno', 'period', 'lessonnumber'],
  subject_name: ['subject', 'subjectname', 'subjectcode'],
  teacher_name: ['teacher', 'teachername', 'teacheremail', 'assignedteacher'],
  classroom_name: ['classroom', 'room', 'classroomname', 'roomnumber'],
  start_time: ['start', 'starttime'],
  end_time: ['end', 'endtime'],
  lesson_type: ['lessontype', 'type', 'entrytype'],
  break_name: ['breakname', 'break'],
  notes: ['notes', 'note', 'description', 'remarks'],
};

const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return parseTimeHHMM(value) || value.toISOString().slice(0, 10);
  if (typeof value === 'number') return String(value);
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((t) => t.text).join('');
    if (value.text !== undefined) return String(value.text);
    if (value.result !== undefined) return String(value.result);
    if (value.hyperlink) return String(value.text || value.hyperlink);
    if (value.error) return '';
  }
  return String(value).trim();
}

export function mapHeaderColumns(headers) {
  const colIndex = {};
  headers.forEach((h, idx) => {
    const key = norm(h);
    if (!key) return;
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (colIndex[field] === undefined && aliases.includes(key)) {
        colIndex[field] = idx;
      }
    }
  });
  return colIndex;
}

export function normalizeTabularRows(headers, rawRows) {
  const map = mapHeaderColumns(headers);
  if (map.class_name === undefined || map.day_of_week === undefined || map.start_time === undefined || map.end_time === undefined) {
    throw new Error(
      'Missing required columns. Download the official template (Academic Year, Class, Section, Day, Period Number, Subject, Teacher, Classroom, Start Time, End Time, Lesson Type, Break Name, Notes).',
    );
  }

  return rawRows.map(({ rowNumber, cells }) => {
    const get = (field) => {
      const idx = map[field];
      return idx === undefined ? '' : (cells[idx] ?? '');
    };
    const notesVal = String(get('notes') || '').trim();
    const isExampleRow = /\[example\]/i.test(notesVal) || /\[example\]/i.test(String(get('academic_year') || ''));
    return {
      rowNumber,
      isExampleRow,
      raw: {
        academic_year: String(get('academic_year') || '').trim(),
        class_name: String(get('class_name') || '').trim(),
        section_name: String(get('section_name') || '').trim(),
        day_of_week: String(get('day_of_week') || '').trim(),
        period_number: String(get('period_number') || '').trim(),
        subject_name: String(get('subject_name') || '').trim(),
        teacher_name: String(get('teacher_name') || '').trim(),
        classroom_name: String(get('classroom_name') || '').trim(),
        start_time: get('start_time'),
        end_time: get('end_time'),
        lesson_type: String(get('lesson_type') || '').trim(),
        break_name: String(get('break_name') || '').trim(),
        notes: notesVal,
      },
    };
  });
}

export async function parseTimetableSpreadsheet(buffer, format = 'xlsx') {
  const wb = new ExcelJS.Workbook();
  try {
    if (format === 'csv') await wb.csv.read(Readable.from([buffer]));
    else await wb.xlsx.load(buffer);
  } catch {
    throw new Error('Could not read that file as a spreadsheet. Download the official template and fill it in.');
  }

  const sheet = wb.getWorksheet('Timetable') || wb.worksheets[0];
  if (!sheet) throw new Error('The uploaded spreadsheet contains no worksheet.');

  let headerRowNum = 0;
  let headers = [];
  for (let r = 1; r <= Math.min(10, sheet.rowCount); r += 1) {
    const row = sheet.getRow(r);
    const vals = [];
    for (let c = 1; c <= Math.max(row.cellCount, TIMETABLE_TEMPLATE_HEADERS.length); c += 1) {
      vals.push(cellText(row.getCell(c).value));
    }
    const map = mapHeaderColumns(vals);
    if (map.class_name !== undefined && map.day_of_week !== undefined && map.start_time !== undefined) {
      headerRowNum = r;
      headers = vals;
      break;
    }
  }

  if (!headerRowNum) {
    throw new Error('Could not find valid timetable headers in the first 10 rows. Use the official E-MADAARIS template.');
  }

  const rows = [];
  const maxRow = Math.min(sheet.rowCount, headerRowNum + 1500);
  for (let r = headerRowNum + 1; r <= maxRow; r += 1) {
    const row = sheet.getRow(r);
    const cells = headers.map((_, idx) => {
      const val = row.getCell(idx + 1).value;
      if (val instanceof Date || typeof val === 'number') return val;
      return cellText(val);
    });
    if (cells.every((v) => v === '' || v === null || v === undefined)) continue;
    rows.push({ rowNumber: r, cells });
  }

  return normalizeTabularRows(headers, rows);
}

export async function buildTimetableXlsxTemplate({
  schoolName = 'E-MADAARIS',
  academicYears = [],
  classes = [],
  sections = [],
  subjects = [],
  teachers = [],
  classrooms = [],
} = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'E-MADAARIS';
  wb.created = new Date();

  const ws = wb.addWorksheet('Timetable', { views: [{ state: 'frozen', ySplit: 1 }] });
  const widths = [18, 18, 12, 14, 14, 22, 24, 16, 12, 12, 14, 18, 28];
  ws.columns = TIMETABLE_TEMPLATE_HEADERS.map((h, i) => ({ header: h, width: widths[i] || 16 }));

  const head = ws.getRow(1);
  head.height = 28;
  head.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D47A1' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
  });

  // Ensure Start Time (col 9) & End Time (col 10) accept HH:MM text cleanly
  ws.getColumn(9).numFmt = '@';
  ws.getColumn(10).numFmt = '@';

  // Build hidden lookup lists sheet from actual database entities for Excel dropdowns
  const listSheet = wb.addWorksheet('_Lists', { state: 'veryHidden' });
  const cols = [
    academicYears.map((y) => y.name),
    classes.map((c) => c.name),
    [...new Set(sections.map((s) => s.name))],
    TIMETABLE_DAYS,
    subjects.map((s) => s.name),
    teachers.map((t) => t.full_name),
    classrooms.map((r) => r.name),
    ['Lesson', 'Break'],
  ];
  cols.forEach((items, idx) => {
    items.forEach((item, rIdx) => {
      listSheet.getCell(rIdx + 1, idx + 1).value = item;
    });
  });

  const colLetters = { 1: 'A', 2: 'B', 3: 'C', 4: 'D', 6: 'F', 7: 'G', 8: 'H', 11: 'K' };
  const listColIdx = { 1: 0, 2: 1, 3: 2, 4: 3, 6: 4, 7: 5, 8: 6, 11: 7 };
  const excelLetters = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

  for (let r = 2; r <= 201; r += 1) {
    for (const [targetCol, listCol] of Object.entries(listColIdx)) {
      const items = cols[listCol];
      if (!items.length) continue;
      const letter = excelLetters[listCol];
      const targetAddr = `${colLetters[targetCol]}${r}`;
      ws.getCell(targetAddr).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`'_Lists'!$${letter}$1:$${letter}$${items.length}`],
      };
    }
  }

  // Instructions sheet
  const inst = wb.addWorksheet('Instructions');
  inst.columns = [{ width: 28 }, { width: 85 }];
  const guide = [
    [`${schoolName} — Timetable Import Instructions`, ''],
    ['1. Sheet to fill', 'Enter your schedule on the "Timetable" tab. Leave column headers on Row 1 unchanged.'],
    ['2. Academic Year / Class / Section', 'Must match existing records in E-MADAARIS. Section is optional when a class has no sections.'],
    ['3. Day', 'Saturday, Sunday, Monday, Tuesday, Wednesday (and Thursday/Friday only if enabled as school days).'],
    ['4. Period Number', 'Positive integer (1, 2, 3, ...). Supports any number of periods per day (4, 6, 7, 8+). Leave blank for Break rows.'],
    ['5. Subject / Teacher / Classroom', 'Must match existing school records. Subject must be assigned to the class. Teachers are checked for eligibility & conflicts.'],
    ['6. Start Time & End Time', 'Use 24-hour HH:MM format (for example 08:00 and 08:40). End Time must be after Start Time.'],
    ['7. Lesson Type & Break Name', 'Enter "Lesson" or "Break". For Break rows, specify Break Name (Short Break, Lunch Break, Prayer Break, or custom name) and leave Subject/Teacher blank.'],
    ['8. Draft Guarantee', 'Imported timetables are saved as Draft for review before publishing.'],
  ];
  guide.forEach(([k, v], i) => {
    const row = inst.getRow(i + 1);
    row.getCell(1).value = k;
    row.getCell(2).value = v;
    row.getCell(1).font = { bold: true, size: i === 0 ? 14 : 10, color: { argb: i === 0 ? 'FF0D47A1' : 'FF0F172A' } };
  });

  // Example sheet clearly marked as examples
  const ex = wb.addWorksheet('Example');
  ex.columns = TIMETABLE_TEMPLATE_HEADERS.map((h, i) => ({ header: h, width: widths[i] || 16 }));
  const exHead = ex.getRow(1);
  exHead.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  });
  const yr = academicYears[0]?.name || '2026 - 2027';
  const cl = classes[0]?.name || 'Form Two';
  const sec = sections.find((s) => s.class_id === classes[0]?.id)?.name || 'A';
  const sb = subjects[0]?.name || 'Mathematics';
  const tc = teachers[0]?.full_name || 'Hasan Mohamed';
  const rm = classrooms[0]?.name || 'Room 101';
  ex.addRow([yr, cl, sec, 'Saturday', 1, sb, tc, rm, '08:00', '08:40', 'Lesson', '', '[EXAMPLE] Regular lesson']);
  ex.addRow([yr, cl, sec, 'Saturday', '', '', '', '', '09:20', '09:40', 'Break', 'Short Break', '[EXAMPLE] Break row']);
  ex.addRow([yr, cl, sec, 'Saturday', 3, sb, tc, rm, '09:40', '10:20', 'Lesson', '', '[EXAMPLE] Period after break']);

  return wb.xlsx.writeBuffer();
}

export function csvEscape(value) {
  const s = String(value ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function buildTimetableCsvTemplate({
  academicYear = '2026 - 2027',
  className = 'Form Two',
  sectionName = 'A',
  subjectName = 'Mathematics',
  teacherName = 'Hasan Mohamed',
  classroomName = 'Room 101',
} = {}) {
  const rows = [
    TIMETABLE_TEMPLATE_HEADERS,
    [academicYear, className, sectionName, 'Saturday', '1', subjectName, teacherName, classroomName, '08:00', '08:40', 'Lesson', '', '[EXAMPLE] Replace or remove before upload'],
    [academicYear, className, sectionName, 'Saturday', '', '', '', '', '09:20', '09:40', 'Break', 'Short Break', '[EXAMPLE] Break entry'],
  ];
  return `\uFEFF${rows.map((r) => r.map(csvEscape).join(',')).join('\r\n')}\r\n`;
}

export function buildTimetableCsvExport(headers, rows) {
  const lines = [headers, ...rows.map((r) => (Array.isArray(r) ? r : r.cells))];
  return `\uFEFF${lines.map((r) => r.map(csvEscape).join(',')).join('\r\n')}\r\n`;
}

export async function buildTimetableXlsxExport({
  schoolName = 'E-MADAARIS',
  title = 'Timetable Export',
  metaPairs = [],
  headers = [],
  rows = [],
}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'E-MADAARIS';
  const ws = wb.addWorksheet('Schedule');

  const span = Math.max(headers.length, 4);
  ws.mergeCells(1, 1, 1, span);
  const titleCell = ws.getCell(1, 1);
  titleCell.value = `${schoolName} — ${title}`;
  titleCell.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0D47A1' } };
  titleCell.alignment = { vertical: 'middle', indent: 1 };
  ws.getRow(1).height = 30;

  ws.mergeCells(2, 1, 2, span);
  const metaCell = ws.getCell(2, 1);
  metaCell.value = metaPairs.filter((p) => p?.value).map((p) => `${p.label}: ${p.value}`).join('   |   ');
  metaCell.font = { size: 10, color: { argb: 'FF334155' } };
  metaCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
  ws.getRow(2).height = 22;

  const headRow = ws.getRow(4);
  headers.forEach((h, i) => {
    const cell = headRow.getCell(i + 1);
    cell.value = h;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    ws.getColumn(i + 1).width = Math.max(15, String(h).length + 5);
  });
  headRow.height = 24;

  rows.forEach((row, rIdx) => {
    const isBreak = String(row._kind || '') === 'break';
    const cells = Array.isArray(row) ? row : row.cells;
    const out = ws.getRow(5 + rIdx);
    out.height = 32;
    cells.forEach((val, cIdx) => {
      const c = out.getCell(cIdx + 1);
      c.value = val;
      c.alignment = { vertical: 'middle', horizontal: cIdx === 0 ? 'left' : 'center', wrapText: true };
      if (isBreak) {
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
        c.font = { bold: true, color: { argb: 'FF92400E' }, size: 10 };
      } else if (rIdx % 2 === 1) {
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
      }
      c.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
    });
  });

  return wb.xlsx.writeBuffer();
}

export async function buildTimetablePdfExport({
  schoolName = 'E-MADAARIS',
  title = 'Timetable',
  metaPairs = [],
  headers = [],
  rows = [],
}) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageW = doc.page.width - 64;
    doc.rect(32, 28, pageW, 52).fill('#0D47A1');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(15).text(`${schoolName} — ${title}`, 44, 38, { width: pageW - 24 });
    const metaText = metaPairs.filter((p) => p?.value).map((p) => `${p.label}: ${p.value}`).join('   |   ');
    doc.font('Helvetica').fontSize(9).fillColor('#DBEAFE').text(metaText || `Generated ${new Date().toLocaleDateString()}`, 44, 58, { width: pageW - 24 });

    let y = 92;
    const colCount = Math.max(headers.length, 1);
    const colW = pageW / colCount;

    const drawHeader = () => {
      doc.rect(32, y, pageW, 24).fill('#0F172A');
      headers.forEach((h, i) => {
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(8)
          .text(String(h), 36 + i * colW, y + 6, { width: colW - 8, height: 16, ellipsis: true });
      });
      y += 24;
    };

    drawHeader();

    rows.forEach((row, idx) => {
      const isBreak = String(row._kind || '') === 'break';
      const cells = Array.isArray(row) ? row : row.cells;
      const maxLines = Math.max(1, ...cells.map((c) => String(c || '').split(/\r?\n/).length));
      const rowH = Math.max(22, maxLines * 11 + 10);

      if (y + rowH > doc.page.height - 36) {
        doc.addPage({ size: 'A4', layout: 'landscape', margin: 32 });
        y = 32;
        drawHeader();
      }

      if (isBreak) doc.rect(32, y, pageW, rowH).fill('#FEF3C7');
      else if (idx % 2 === 1) doc.rect(32, y, pageW, rowH).fill('#F8FAFC');

      doc.rect(32, y, pageW, rowH).strokeColor('#CBD5E1').lineWidth(0.5).stroke();
      cells.forEach((val, i) => {
        doc.fillColor(isBreak ? '#92400E' : '#0F172A')
          .font(isBreak || i === 0 ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(7.5)
          .text(String(val ?? '—'), 36 + i * colW, y + 5, { width: colW - 8, height: rowH - 8 });
      });
      y += rowH;
    });

    doc.end();
  });
}
