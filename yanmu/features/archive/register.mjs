import { createHash } from 'node:crypto';
import { readXlsx, writeAttendanceWorkbook, xlsxType } from '../../formats/workbook.mjs';
import { DomainError, normalizeDigits } from '../../shared/domain.mjs';
import { reportTimestamp } from '../../reports/dates.mjs';

export const textLimits = { name: 500, notes: 4000, extra_notes: 4000 };
const columns = [
  ['رقم الأرشيف', 'code', 18], ['البيان', 'name', 78], ['ملاحظات', 'notes', 50],
  ['ملاحظات إضافية', 'extra_notes', 34], ['رقم الدولاب', 'cabinet_no', 16],
  ['رقم الملف', 'file_no', 16], ['الرقم الأصلي', 'source_code', 18],
];

export function archiveNumber(value) {
  if (!['number', 'string'].includes(typeof value)) return null;
  const digits = normalizeDigits(String(value).trim());
  return /^\d{1,6}$/.test(digits) && Number(digits) > 0 ? Number(digits) : null;
}

export function archiveCode(term) {
  const pair = term.match(/^(\d{1,6})\s*[_/-]\s*(\d{1,6})$/);
  return pair ? `${Number(pair[1])}_${Number(pair[2])}` : null;
}

function readRow(number, cells, cabinet, flat) {
  const [code, name = '', notes = '', extra_notes = '', owner, file, original] = cells.map((cell) => String(cell ?? ''));
  const invalid = (reason) => { throw new DomainError(`الصف ${number} · ${reason}`); };
  if (cells.slice(flat ? columns.length : 4).some((v) => v != null && v !== '')) {
    invalid('توجد بيانات خارج أعمدة الفهرس. راجعها قبل الاستيراد.');
  }
  const match = normalizeDigits(code ?? '').trim().match(/^(\d{1,6})\s*[_/-]\s*(\d{1,6})$/);
  if (!match) invalid('رقم الأرشيف غير صحيح.');
  const first = archiveNumber(match[1]);
  const second = archiveNumber(match[2]);
  const cabinet_no = flat ? archiveNumber(owner) : cabinet;
  // In the grouped register, the group header identifies the cabinet, even for inverted codes.
  const file_no = first === cabinet_no ? second : second === cabinet_no && !flat ? first : null;
  if (!cabinet_no || !file_no || (flat && archiveNumber(file) !== file_no)) invalid('الرقم لا يطابق موقع الملف.');
  if (flat && original && !/^\d{1,6}\s*[_/-]\s*\d{1,6}$/.test(normalizeDigits(original).trim())) invalid('الرقم الأصلي غير صالح.');
  const row = { cabinet_no, file_no, name, notes, extra_notes, source_code: (flat && original) || code, source_row: number };
  for (const [field, max] of Object.entries(textLimits)) {
    if (row[field].length > max || row[field].includes('\0')) invalid('النص أطول من المسموح أو يحتوي على محارف غير صالحة.');
  }
  return row;
}

export function parseRegister(bytes) {
  let records;
  try {
    ({ records } = readXlsx(bytes, { singleSheet: true }));
  } catch {
    throw new DomainError('اختر ملف Excel بصيغة XLSX يحتوي على ورقة فهرس واحدة.');
  }
  const rows = [];
  const numbers = new Set();
  const cabinets = new Map();
  const aliases = [];
  let cabinet, header = false;
  const flat = columns.every(([label], i) => records[0]?.cells[i] === label);
  for (const { number, cells } of records) {
    if (flat && number === records[0].number) continue;
    const [title, name, notes] = cells.map((cell) => normalizeDigits(String(cell ?? '').trim()));
    const group = !flat && title?.match(/^(?:ملف|دولاب)\s*رقم\s*\(?(\d{1,6})\)?$/);
    if (group && !cells.slice(1).some(Boolean)) {
      cabinet = archiveNumber(group[1]);
      header = false;
      continue;
    }
    if (cabinet && ['مسلسل', 'م'].includes(title) && ['اسم الملف', 'البيان'].includes(name) &&
        notes === 'ملاحظات' && !cells.slice(3).some(Boolean)) {
      header = true;
      continue;
    }
    if (!flat && !header) throw new DomainError(`تعذّر تحديد الدولاب وأعمدة الفهرس عند الصف ${number}.`);
    const row = readRow(number, cells, cabinet, flat);
    const code = `${row.cabinet_no}_${row.file_no}`;
    if (numbers.has(code)) throw new DomainError(`الصف ${number} · الرقم ${code} مكرر في الملف.`);
    numbers.add(code);
    if (code !== row.source_code) aliases.push({ code, original: row.source_code });
    cabinets.set(row.cabinet_no, (cabinets.get(row.cabinet_no) ?? 0) + 1);
    rows.push(row);
  }
  if (!rows.length) throw new DomainError('لم يُعثر على أرقام ملفات في الفهرس.');
  return {
    rows,
    summary: {
      digest: createHash('sha256').update(bytes).digest('hex'),
      total: rows.length, cabinets: [...cabinets], unnamed: rows.filter((row) => !row.name.trim()).length, aliases,
    },
  };
}

export function archiveWorkbook(rows) {
  return {
    filename: 'ينمو - فهرس الأرشيف.xlsx', mime_type: xlsxType,
    data: writeAttendanceWorkbook([{
      name: 'فهرس الأرشيف',
      columns: columns.map(([label, , width]) => ({ label, width })),
      rows: rows.map((row) => columns.map(([, key]) => row[key])),
    }]),
  };
}

export function archiveReport(rows, query) {
  const cabinet = archiveNumber(query.get('cabinet'));
  const filters = { filed: 'الملفات المفهرسة', vacant: 'الأماكن الفارغة', unnamed: 'أرقام بلا بيان',
    notes: 'بها ملاحظات', documents: 'بها مستندات', no_documents: 'بدون مستندات' };
  const title = 'فهرس الأرشيف';
  const subtitle = [
    cabinet ? `دولاب ${cabinet}` : 'كل الدواليب',
    filters[query.get('state')],
    query.get('q') && `بحث «${query.get('q')}»`, `عدد النتائج ${rows.length}`,
  ].filter(Boolean).join(' · ');
  return {
    title, subtitle, generatedAt: reportTimestamp(), filename: 'ينمو - فهرس الأرشيف.pdf', compact: true,
    tables: [{
      title: 'مواقع الملفات ومحتوياتها', empty: 'لا توجد ملفات مطابقة',
      columns: [
        { label: 'الرقم', weight: 1 }, { label: 'الدولاب', weight: .85 }, { label: 'الملف', weight: .8 },
        { label: 'البيان', weight: 4 }, { label: 'الملاحظات', weight: 2.75 },
      ],
      rows: rows.map((row) => [
        row.code, String(row.cabinet_no), String(row.file_no), row.name || 'بلا بيان',
        [row.notes, row.extra_notes, row.source_code && row.source_code !== row.code && `الرقم الأصلي ${row.source_code}`]
          .filter(Boolean).join('\n'),
      ]),
    }],
  };
}
