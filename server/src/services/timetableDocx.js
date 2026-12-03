/**
 * Real OpenXML (.docx) generator and structured-table parser using JSZip.
 * Produces Word templates & formatted timetable exports, and strictly parses
 * predictable structured Word tables for timetable imports.
 */
import JSZip from 'jszip';

export const TIMETABLE_TEMPLATE_HEADERS = [
  'Academic Year',
  'Class',
  'Section',
  'Day',
  'Period Number',
  'Subject',
  'Teacher',
  'Classroom',
  'Start Time',
  'End Time',
  'Lesson Type',
  'Break Name',
  'Notes',
];

function xmlEsc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlUnesc(text) {
  return String(text ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replace(/&amp;/g, '&');
}

function paragraphXml(text, { bold = false, sizeHalfPt = 20, color = '0F172A', spaceAfter = 100 } = {}) {
  const lines = String(text ?? '').split(/\r?\n/);
  const runs = lines.map((line, i) => (
    `${i > 0 ? '<w:br/>' : ''}<w:r><w:rPr>${bold ? '<w:b/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${sizeHalfPt}"/></w:rPr><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r>`
  )).join('');
  return `<w:p><w:pPr><w:spacing w:after="${spaceAfter}"/></w:pPr>${runs}</w:p>`;
}

function cellXml(text, { header = false, fill = null, bold = false, widthDxa = 1100 } = {}) {
  const bg = fill || (header ? '0D47A1' : null);
  const color = header ? 'FFFFFF' : '0F172A';
  const lines = String(text ?? '').split(/\r?\n/);
  const paras = lines.map((line) => (
    `<w:p><w:pPr><w:spacing w:before="30" w:after="30"/></w:pPr><w:r><w:rPr>${(header || bold) ? '<w:b/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${header ? 17 : 16}"/></w:rPr><w:t xml:space="preserve">${xmlEsc(line)}</w:t></w:r></w:p>`
  )).join('');
  return `<w:tc><w:tcPr><w:tcW w:w="${widthDxa}" w:type="dxa"/>${bg ? `<w:shd w:val="clear" w:color="auto" w:fill="${bg}"/>` : ''}<w:vAlign w:val="center"/></w:tcPr>${paras}</w:tc>`;
}

function tableXml(headers, rows, colWidths) {
  const trHeader = `<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${headers.map((h, i) => cellXml(h, { header: true, widthDxa: colWidths[i] || 1100 })).join('')}</w:tr>`;
  const trRows = rows.map((row, rIdx) => {
    const isBreak = String(row._kind || '') === 'break';
    const cells = Array.isArray(row) ? row : row.cells;
    return `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cells.map((v, cIdx) => cellXml(v, {
      fill: isBreak ? 'FEF3C7' : (rIdx % 2 === 1 ? 'F8FAFC' : null),
      widthDxa: colWidths[cIdx] || 1100,
    })).join('')}</w:tr>`;
  }).join('');

  return `<w:tbl>
    <w:tblPr>
      <w:tblW w:w="14400" w:type="dxa"/>
      <w:tblBorders>
        <w:top w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:left w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:bottom w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:right w:val="single" w:sz="6" w:space="0" w:color="CBD5E1"/>
        <w:insideH w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
        <w:insideV w:val="single" w:sz="4" w:space="0" w:color="E2E8F0"/>
      </w:tblBorders>
      <w:tblCellMar><w:top w:w="80" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar>
    </w:tblPr>
    ${trHeader}
    ${trRows}
  </w:tbl>`;
}

async function packDocxXml(bodyXml, { landscape = true } = {}) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/contenttypes">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);

  zip.folder('_rels').file('.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);

  const sectPr = landscape
    ? '<w:sectPr><w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr>'
    : '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr>';

  zip.folder('word').file('document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    ${bodyXml}
    ${sectPr}
  </w:body>
</w:document>`);

  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

export async function buildTimetableDocxTemplate({
  schoolName = 'E-MADAARIS',
  sampleYear = '2026 - 2027',
  sampleClass = 'Form Two',
  sampleSection = 'A',
  sampleSubject = 'Mathematics',
  sampleTeacher = 'Hasan Mohamed',
  sampleRoom = 'Room 101',
} = {}) {
  const widths = [1200, 1200, 800, 1050, 800, 1300, 1300, 1050, 950, 950, 950, 1150, 1700];
  const sampleRows = [
    [
      sampleYear, sampleClass, sampleSection, 'Saturday', '1',
      sampleSubject, sampleTeacher, sampleRoom, '08:00', '08:40', 'Lesson', '',
      '[EXAMPLE] Replace or delete example rows before uploading',
    ],
    [
      sampleYear, sampleClass, sampleSection, 'Saturday', '',
      '', '', '', '09:20', '09:40', 'Break', 'Short Break',
      '[EXAMPLE] Leave Subject/Teacher/Classroom blank for breaks',
    ],
  ];

  const body = [
    paragraphXml(`${schoolName} — Official Timetable Import Template`, { bold: true, sizeHalfPt: 30, color: '0D47A1', spaceAfter: 80 }),
    paragraphXml(
      'Instructions: Keep the table header names unchanged. Match Academic Year, Class, Section, Subject, Teacher, and Classroom to existing records in E-MADAARIS. '
      + 'Use 24-hour HH:MM time format (e.g. 08:00, 09:40). Valid Lesson Type values are "Lesson" or "Break". Rows marked [EXAMPLE] in Notes are ignored automatically.',
      { sizeHalfPt: 18, color: '475569', spaceAfter: 160 },
    ),
    tableXml(TIMETABLE_TEMPLATE_HEADERS, sampleRows, widths),
  ].join('');

  return packDocxXml(body, { landscape: true });
}

export async function buildTimetableDocxExport({
  schoolName = 'E-MADAARIS',
  title = 'Class Timetable',
  subtitle = '',
  metaPairs = [],
  headers = [],
  rows = [],
}) {
  const colWidth = headers.length ? Math.max(900, Math.floor(14400 / headers.length)) : 1800;
  const widths = headers.map(() => colWidth);
  const metaLine = metaPairs.filter((p) => p?.value).map((p) => `${p.label}: ${p.value}`).join('   |   ');

  const body = [
    paragraphXml(schoolName, { bold: true, sizeHalfPt: 22, color: '64748B', spaceAfter: 40 }),
    paragraphXml(title, { bold: true, sizeHalfPt: 32, color: '0D47A1', spaceAfter: 60 }),
    subtitle ? paragraphXml(subtitle, { sizeHalfPt: 19, color: '334155', spaceAfter: 80 }) : '',
    metaLine ? paragraphXml(metaLine, { sizeHalfPt: 17, color: '475569', spaceAfter: 160 }) : '',
    tableXml(headers, rows, widths),
  ].join('');

  return packDocxXml(body, { landscape: true });
}

/**
 * Parses the structured timetable table inside a Word (.docx) upload.
 * Rejects arbitrary Word documents whose structure does not match the template headers.
 */
export async function parseTimetableDocx(buffer) {
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('This file is not a valid Word (.docx) document. Download the official Word template and fill its table.');
  }

  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('The Word document is missing word/document.xml. Use the official E-MADAARIS Word template.');
  }

  const xml = await docFile.async('string');
  const tables = [...xml.matchAll(/<w:tbl\b[\s\S]*?<\/w:tbl>/g)].map((m) => m[0]);
  if (!tables.length) {
    throw new Error('No structured timetable table found in this Word document. Download the official Word template first.');
  }

  const normalize = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  for (const tbl of tables) {
    const trMatches = [...tbl.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)].map((m) => m[0]);
    if (trMatches.length < 2) continue;

    const extractCells = (trXml) => (
      [...trXml.matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)].map((tcMatch) => {
        const tc = tcMatch[0];
        const paragraphs = [...tc.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)].map((pMatch) => {
          const texts = [...pMatch[0].matchAll(/<w:t\b[^>]*>([\s\S]*?)<\/w:t>/g)].map((t) => xmlUnesc(t[1]));
          return texts.join('');
        });
        return paragraphs.join(' ').replace(/\s+/g, ' ').trim();
      })
    );

    const headerCells = extractCells(trMatches[0]);
    const normalizedHeaders = headerCells.map(normalize);
    const hasRequiredCols = normalizedHeaders.includes('class')
      && normalizedHeaders.includes('day')
      && normalizedHeaders.includes('starttime')
      && normalizedHeaders.includes('endtime');

    if (!hasRequiredCols) continue;

    const rows = [];
    for (let r = 1; r < trMatches.length; r += 1) {
      const cells = extractCells(trMatches[r]);
      if (cells.every((c) => !c)) continue;
      rows.push({ rowNumber: r + 1, cells, headers: headerCells });
    }
    return { headers: headerCells, rows };
  }

  throw new Error(
    'The Word table does not match the official E-MADAARIS template columns (Academic Year, Class, Section, Day, Period Number, Subject, Teacher, Classroom, Start Time, End Time, Lesson Type, Break Name, Notes).',
  );
}
