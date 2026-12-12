import { writeAttendanceWorkbook, xlsxType } from '../../formats/workbook.mjs';
import { documentFilename } from '../../files/storage.mjs';
import { formatHijriMonthRange } from '../../shared/calendars.mjs';
import { reportDay, reportTimestamp } from '../../reports/dates.mjs';

const serviceNames = { electricity: 'الكهرباء', water: 'المياه', internet: 'الإنترنت' };
const billStates = {
  paid: 'مدفوعة', unpaid: 'غير مدفوعة', missing: 'بلا قيمة مسجّلة', no_account: 'بلا حساب',
};
const clock = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
});
const money = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const riyadhDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'Asia/Riyadh' });

function label(service) {
  return serviceNames[service] ?? service;
}

function day(value) {
  if (!value || !value.includes('T')) return value;
  const date = new Date(value);
  return Number.isNaN(+date) ? value : riyadhDate.format(date);
}

function column(label, key, weight = 1, options = {}) {
  const read = typeof key === 'function' ? key : (record) => record[key];
  return { label, read, weight, ...options };
}

function sarColumn(label, key, weight = 1.1) {
  return column(label, key, weight, { sar: true, width: 20 });
}

function dateColumn(label, key, weight, width = 17) {
  return column(label, key, weight, { date: true, width });
}

const owner = column('المالك', 'owner_name', 1.25, { excelOnly: true, width: 26 });
const facility = column('المنشأة', 'asset_name', 1.4, {
  width: 27,
  pdfRead: ({ asset_name, owner_name }) => [asset_name, owner_name].filter(Boolean).join('\n'),
});
const service = column('الخدمة', (row) => label(row.service), 0.82, { width: 17 });
const meter = column('رقم العداد', 'meter_number', 1.2, { width: 22 });
const account = column('رقم الحساب', 'account_number', 1.28, { width: 24 });
const from = dateColumn('بداية الحساب', 'effective_from', 1.1);
const until = dateColumn('نهاية الحساب', 'effective_to', 1.1);
const notes = column('الملاحظات', 'notes', 2.2, { width: 48 });
const amount = sarColumn('المبلغ بالريال', 'amount_halalas');
const total = sarColumn('الإجمالي', 'total_halalas');
const paid = sarColumn('المدفوع', 'paid_halalas');
const unpaid = sarColumn('غير المدفوع', 'unpaid_halalas');
const recordedCount = column('فواتير مسجّلة', 'recorded', 0.9);
const missingCount = column('بلا قيمة', 'missing', 0.80);
const noAccountCount = column('بلا حساب', 'no_account', 0.85);
const totalsColumns = [recordedCount, missingCount, noAccountCount, total, paid, unpaid];

function table(title, sheet, columns, records, empty, totals) {
  return { title, sheet, columns, records, empty, totals };
}

function meterTables({ services, summary }) {
  const history = services.flatMap((entry) => entry.accounts.map((term) => ({
    asset_name: entry.asset_name, owner_name: entry.owner_name, service: entry.service,
    meter_number: entry.meter_number, ...term,
  })));
  const serviceCounts = Object.fromEntries(Object.keys(serviceNames).map((key) =>
    [key, services.filter((entry) => entry.service === key).length]));
  const tables = [
    table('ملخص العدادات', 'ملخص العدادات', [
      column('الإجمالي', 'total'), column('نشطة', 'active'), column('مؤرشفة', 'archived'),
      ...Object.entries(serviceNames).map(([key, name]) => column(name, key)),
      column('أرقام الحسابات في السجل', 'history_count', 1.35),
    ], [{ ...summary, ...serviceCounts, history_count: history.length }]),
    table('العدادات والحسابات الحالية', 'العدادات', [
      owner, facility, service, meter, column('المزوّد', 'provider', 1.1, { width: 23 }),
      column('الحالة', (row) => row.archived ? 'مؤرشف' : 'نشط', 0.76),
      column('الحساب الحالي', 'current_account_number', 1.13, { width: 24 }),
      dateColumn('بداية الحساب الحالي', 'current_account_start', 1.05, 20),
    ], services, 'لا توجد عدادات مطابقة'),
    table('السجل الزمني لأرقام الحسابات', 'سجل الحسابات', [
      owner, facility, service, meter, account, from, until, notes,
    ], history, 'لا توجد أرقام حسابات مسجّلة لهذه العدادات'),
  ];
  const noted = services.filter((entry) => entry.notes);
  if (noted.length) tables.push(table('ملاحظات العدادات', 'ملاحظات العدادات', [owner, facility, service, meter, notes], noted));
  return tables;
}

function billTables({ rows, summary, totals }) {
  const tables = [
    table('ملخص المبالغ بالريال السعودي', 'المجاميع', [total, paid, unpaid], [summary]),
    table('حالة تسجيل الفواتير', 'اكتمال التسجيل', [
      column('إجمالي البنود', 'total'), recordedCount, column('مدفوعة', 'paid'), column('غير مدفوعة', 'unpaid'),
      missingCount, noAccountCount,
    ], [summary]),
    table('الإجماليات حسب الخدمة بالريال', 'حسب الخدمة', [
      service, ...totalsColumns,
    ], totals.by_service, 'لا توجد خدمات مطابقة', summary),
    table('الإجماليات حسب المنشأة بالريال', 'حسب المنشأة', [
      facility, owner, ...totalsColumns,
    ], totals.by_facility, 'لا توجد منشآت مطابقة', summary),
  ];
  if (totals.by_company.length > 1) {
    tables.push(table('الإجماليات حسب الشركة بالريال', 'حسب الشركة', [
      column('الشركة المالكة', 'company_name', 1.4, { width: 28 }), ...totalsColumns,
    ], totals.by_company, 'لا توجد شركات مطابقة', summary));
  }
  tables.push(table('تفاصيل الفواتير والحسابات', 'تفاصيل الفواتير', [
    facility, owner, service, meter, account, column('الحالة', (row) => billStates[row.status] ?? row.status, 1.07, { width: 24 }),
    amount, dateColumn('الاستحقاق', 'due_date', 1.1),
    dateColumn('تاريخ السداد', (row) => day(row.paid_at), 1.1),
  ], rows, 'لا توجد بنود للفترة والفلاتر المحددة'));
  const noted = rows.filter((row) => row.notes);
  if (noted.length) tables.push(table('ملاحظات الفواتير', 'ملاحظات الفواتير', [facility, owner, service, meter, account, notes], noted));
  return tables;
}

const reportKinds = {
  meters: { title: 'تقرير العدادات وأرقام الحسابات', records: 'services', tables: meterTables },
  bills: { title: 'تقرير فواتير الخدمات الشهرية', records: 'rows', tables: billTables },
};

function reportDefinition(kind, data, query, extension) {
  const report = reportKinds[kind];
  const read = (key) => query instanceof URLSearchParams ? query.get(key) : query[key];
  const [first] = data[report.records];
  const facility = read('asset_id') ? first?.asset_name : null;
  const company = read('company_id') ? first?.company_name : null;
  const service = read('service') ? label(read('service')) : null;
  const scope = [facility, company, service].filter(Boolean);
  const isPdf = extension === 'pdf';
  const subtitle = [data.month, isPdf && formatHijriMonthRange(data.month), ...scope, read('q') && `بحث «${read('q')}»`].filter(Boolean).join(' · ') ||
    'جميع المنشآت والخدمات المطابقة';
  const subject = [data.month, ...scope].filter(Boolean).join(' - ');
  const mime = isPdf ? 'application/pdf' : xlsxType;
  const filename = documentFilename(subject ? `${report.title} - ${subject}` : report.title, mime, 'ينمو');
  return { title: report.title, subtitle, filename, generatedAt: isPdf ? reportTimestamp() : clock.format(new Date()), tables: report.tables(data) };
}

function cellValue(column, record, pdf) {
  const value = (pdf && column.pdfRead ? column.pdfRead : column.read)(record);
  if (pdf && column.date) return reportDay(value);
  if (!column.sar || value == null) return value;
  const amount = value / 100;
  return pdf ? money.format(amount) : amount;
}

export function utilityReportData(kind, data, query = {}) {
  const report = reportDefinition(kind, data, query, 'pdf');
  const tables = report.tables.map(({ title, columns, records, empty }) => {
    const visible = columns.filter((column) => !column.excelOnly);
    return {
      title, empty,
      columns: visible.map(({ label, weight }) => ({ label, weight })),
      rows: records.map((record) => visible.map((column) => cellValue(column, record, true))),
    };
  });
  return { ...report, tables, compact: true };
}

export function utilityWorkbook(kind, data, query = {}) {
  const report = reportDefinition(kind, data, query, 'xlsx');
  const sheets = [{
    name: 'بيانات التقرير', filter: false,
    columns: [{ label: 'البيان', width: 23 }, { label: 'القيمة', width: 55 }],
    rows: [['التقرير', report.title], ['النطاق', report.subtitle], ['وقت الإصدار', report.generatedAt]],
  }, ...report.tables.map(({ sheet, columns, records, totals }) => ({
    name: sheet,
    columns: columns.map(({ label, width, sar }) => ({ label, width, money: sar })),
    rows: records.map((record) => columns.map((column) => cellValue(column, record, false))),
    total: totals && records.length ? columns.map((column, index) =>
      index === 0 ? 'الإجمالي' : cellValue(column, totals, false)) : undefined,
  }))];
  return { filename: report.filename, mime_type: xlsxType, data: writeAttendanceWorkbook(sheets) };
}
