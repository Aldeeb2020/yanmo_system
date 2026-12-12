import { documentFilename } from '../../files/storage.mjs';
import { writeAttendanceWorkbook, xlsxType } from '../../formats/workbook.mjs';
import { riyadhDay } from '../../shared/domain.mjs';
import { hijriReportRange, reportDay, reportTimestamp } from '../../reports/dates.mjs';

const title = 'تقرير تحصيل الإيجارات';
const dateTime = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
});
const number = new Intl.NumberFormat('ar-SA-u-nu-latn', {
  minimumFractionDigits: 2, maximumFractionDigits: 2,
});
const count = new Intl.NumberFormat('ar-SA-u-nu-latn');
const statuses = { unpaid: 'غير محصّل', partial: 'محصّل جزئيًا', paid: 'محصّل', overdue: 'متأخر' };
const components = [
  ['الإيجار', 'rent'], ['الضريبة', 'tax'], ['الإجمالي شامل الضريبة', 'total'],
];

function field(label, key, width = 19, weight = 1, kind) {
  return { label, width, weight, kind, read: typeof key === 'function' ? key : (record) => record[key] };
}

const sar = (label, key, weight = 1) => field(label, key, 19, weight, 'sar');
const property = field('اسم العقار', 'property_name', 31, 1.8);
const unit = field('رقم الوحدة', 'unit_number', 16, 1);
const unitType = field('نوع الوحدة', 'unit_type', 20, 1);
const unitValue = sar('القيمة الاسمية للوحدة', 'unit_value_halalas');
const contract = field('رقم العقد', 'contract_number', 19);
const tenant = field('المستأجر', 'tenant_name', 28, 1.45);
const phone = field('هاتف المستأجر', 'tenant_phone', 19);
const annualRent = sar('الإيجار السنوي', 'annual_rent_halalas', 1.15);
const collected = sar('المحصّل', 'rent_paid_halalas', 1);
const outstanding = sar('غير المحصّل', 'rent_remaining_halalas', 1.05);
const from = field('بداية الفترة', 'starts_on', 16);
const until = field('نهاية الفترة', 'ends_on', 16);
const dueOn = field('تاريخ الاستحقاق', 'due_on', 18, 1.18, 'date');
const periodDates = field('الفترة', (row) => [reportDay(row.starts_on), reportDay(row.ends_on)].filter(Boolean).join('\n'), 18, 1.18);
const overdue = field('متأخرة', (row) => row.overdue ? 'نعم' : 'لا', 14);
const status = field('حالة التحصيل', (row) => statuses[row.status] ?? row.status, 22, 1.25);
const stateFields = ['due', 'paid', 'remaining'];
const rentTotals = stateFields.map((key) => `rent_${key}_halalas`);
const propertyTotals = ['annual_rent_halalas', ...rentTotals];
const collectionRate = field('نسبة التحصيل (%)', ({ rent_due_halalas: due, rent_paid_halalas: paid }) =>
  due ? paid / due * 100 : null, 20, 1.15, 'percentage');
const propertyColumns = [
  property, annualRent, sar('المستحق للفترة', 'rent_due_halalas', 1.15), collected, outstanding, collectionRate,
];

function summarizeProperties(rows) {
  const groups = new Map();
  const contracts = new Map();
  for (const row of rows) {
    let group = groups.get(row.property_id);
    if (!group) {
      group = { property_name: row.property_name, annual_rent_halalas: 0,
        rent_due_halalas: 0, rent_paid_halalas: 0, rent_remaining_halalas: 0 };
      groups.set(row.property_id, group);
    }
    if (!contracts.has(row.contract_id)) {
      group.annual_rent_halalas += row.annual_rent_halalas ?? 0;
      contracts.set(row.contract_id, row);
    }
    for (const key of rentTotals) group[key] += row[key] ?? 0;
  }
  const properties = [...groups.values()].sort((a, b) => a.property_name.localeCompare(b.property_name, 'ar'));
  const total = { property_name: 'إجمالي العقارات' };
  for (const key of propertyTotals) total[key] = properties.reduce((sum, row) => sum + row[key], 0);
  return { properties, total, contracts: [...contracts.values()] };
}

function reportInfo(data, query, mime) {
  const filters = query instanceof URLSearchParams ? query : new URLSearchParams(query);
  const propertyName = filters.get('property_id') ? data.rows[0]?.property_name : '';
  const dateRange = data.from === data.to ? data.from : `${data.from} إلى ${data.to}`;
  const isPdf = mime === 'application/pdf';
  const scope = [dateRange, isPdf && hijriReportRange(data.from, data.to), propertyName, statuses[filters.get('status')]]
    .filter(Boolean).join(' · ');
  return {
    title, subtitle: scope, generatedAt: isPdf ? reportTimestamp() : dateTime.format(new Date()),
    filename: documentFilename([title, dateRange, propertyName].filter(Boolean).join(' - '), mime, 'ينمو'),
  };
}

function outputValue(column, record, formatted) {
  const value = column.read(record);
  if (value == null) return null;
  if (column.kind === 'sar') return formatted ? number.format(value / 100) : value / 100;
  if (column.kind === 'percentage') return formatted ? `${number.format(value)}%` : Math.round(value * 100) / 100;
  if (column.kind === 'date' && formatted) return reportDay(value);
  return value;
}

function pdfTable(heading, columns, records, empty = 'لا توجد استحقاقات مطابقة للفترة المحددة') {
  return {
    title: heading, empty,
    columns: columns.map(({ label, weight }) => ({ label, weight })),
    rows: records.map((record) => columns.map((column) => outputValue(column, record, true))),
  };
}

function sheet(name, columns, records, total, filter = true) {
  return {
    name, filter,
    columns: columns.map(({ label, width, kind }) => ({ label, width, money: kind === 'sar' })),
    rows: records.map((record) => columns.map((column) => outputValue(column, record, false))),
    total: total ? columns.map((column) => outputValue(column, total, false)) : undefined,
  };
}

function amountColumns(prefix, suffix = '') {
  return [
    sar(`المستحق${suffix}`, `${prefix}_due_halalas`, 1.14),
    sar(`المحصّل${suffix}`, `${prefix}_paid_halalas`, 1.14),
    sar(`المتبقي${suffix}`, `${prefix}_remaining_halalas`, 1.14),
  ];
}

function paymentTotals(summary) {
  return components.map(([component, prefix]) => ({
    component, prefix, ...Object.fromEntries(stateFields.map((key) => [`total_${key}_halalas`, summary[`${prefix}_${key}_halalas`] ?? 0])),
  }));
}

function periodStatus(row) {
  const label = statuses[row.status] ?? row.status;
  return row.overdue ? [label, 'متأخر'].filter(Boolean).join(' · ') : label;
}

const collectionColumns = [
  field('العقار والوحدة', (row) => [row.property_name, row.unit_number].filter(Boolean).join('\n'), 29, 1.45),
  field('المستأجر والعقد', (row) => [row.tenant_name, row.contract_number].filter(Boolean).join('\n'), 27, 1.55),
  periodDates,
  dueOn, field('الحالة', periodStatus, 20, 1.05),
];

export function rentalReportData(data, query = {}) {
  const { rows, summary } = data;
  const { properties, total, contracts } = summarizeProperties(rows);
  const tables = [
    pdfTable('ملخص الفترة بالريال السعودي', [field('البند', 'component', 30, 1.6), ...amountColumns('total')], paymentTotals(summary)),
    pdfTable('ملخص العقارات بالريال دون الضريبة', propertyColumns, properties.length ? [...properties, total] : []),
    pdfTable('العقود والوحدات', [
      property, field('الوحدة ونوعها', (row) => [row.unit_number, row.unit_type].filter(Boolean).join('\n'), 18, 1.15),
      unitValue, field('العقد ومدته', (row) => [row.contract_number, reportDay(row.contract_starts_on), reportDay(row.contract_ends_on)]
        .filter(Boolean).join('\n'), 24, 1.35),
      field('المستأجر والهاتف', (row) => [row.tenant_name, row.tenant_phone].filter(Boolean).join('\n'), 25, 1.65), annualRent,
    ], contracts),
    pdfTable('تفاصيل تحصيل الإيجار بالريال دون الضريبة', [...collectionColumns, ...amountColumns('rent')], rows),
  ];
  const taxable = rows.filter((row) => stateFields.some((key) => row[`tax_${key}_halalas`]));
  if (taxable.length) {
    tables.push(pdfTable('الضريبة حسب فترة الاستحقاق بالريال', [...collectionColumns, ...amountColumns('tax')], taxable));
  }
  const info = reportInfo(data, query, 'application/pdf');
  const counts = `عدد الاستحقاقات ${count.format(summary.period_count ?? rows.length)} · المتأخرة ${count.format(summary.overdue_count ?? 0)}`;
  return { ...info, subtitle: `${info.subtitle}\n${counts}`, compact: true, tables };
}

function periodTotals(periods) {
  const totals = {};
  for (const [, prefix] of components) {
    for (const state of stateFields) {
      const key = `${prefix}_${state}_halalas`;
      totals[key] = periods.reduce((sum, period) => sum + (period[key] ?? 0), 0);
    }
  }
  return totals;
}

function contractStatus(contract, currentId, today) {
  if (contract.id === currentId) return 'عقد سارٍ';
  return contract.starts_on > today ? 'عقد قادم' : 'عقد منتهٍ';
}

const contractReference = field('العقد', 'contract_label', 24, 1.1);
const dateOfPayment = field('تاريخ الدفعة', 'paid_on', 18, 1, 'date');
const recordNotes = field('الملاحظات', 'notes', 45, 3);
const facts = [field('البيان', 'label', 24, 1), field('القيمة', 'value', 52, 2.8)];

function unitFacts(record, contractCount, current) {
  const valueInRiyals = record.value_halalas == null ? null : number.format(record.value_halalas / 100);
  return [
    ['العقار', record.property_name],
    ['رقم الوحدة', record.number],
    ['نوع الوحدة', record.type],
    ['القيمة الاسمية للوحدة بالريال', valueInRiyals],
    ['العقد الساري', current ? current.number ?? 'عقد سارٍ بلا رقم' : 'لا يوجد عقد سارٍ'],
    ['المستأجر الحالي', current?.tenant_name],
    ['هاتف المستأجر الحالي', current?.tenant_phone],
    ['عدد العقود', count.format(contractCount)],
    ...(record.notes ? [['ملاحظات الوحدة', record.notes]] : []),
  ].map(([label, value]) => ({ label, value }));
}

export function rentalUnitReportData(record, contracts) {
  const unitTitle = 'تقرير تفاصيل الوحدة الإيجارية';
  const now = new Date();
  const today = riyadhDay(now);
  const current = contracts.find(({ id }) => id === record.current_contract_id);
  const ordered = current ? [current, ...contracts.filter(({ id }) => id !== current.id)] : contracts;
  const ledger = ordered.map((contract) => ({
    ...contract, contract_label: [contract.number, `بداية ${reportDay(contract.starts_on)}`].filter(Boolean).join('\n'),
    contract_status: contractStatus(contract, record.current_contract_id, today),
  }));
  const periods = ledger.flatMap(({ periods, contract_label }) => periods.map((period) => ({ ...period, contract_label })));
  const payments = periods.flatMap(({ payments, contract_label, starts_on, ends_on }) => payments.map((payment) => ({
    ...payment, contract_label, starts_on, ends_on,
    total_paid_halalas: payment.rent_paid_halalas + payment.tax_paid_halalas,
  })));
  const summary = periodTotals(periods);
  const arrears = periodTotals(periods.filter(({ overdue }) => overdue));
  const summaryRows = paymentTotals(summary).map((row) => ({
    ...row, overdue_halalas: arrears[`${row.prefix}_remaining_halalas`],
  }));
  const tables = [
    pdfTable('بيانات الوحدة', facts, unitFacts(record, contracts.length, current)),
    pdfTable('ملخص حساب الوحدة بالريال السعودي', [
      field('البند', 'component', 30, 1.6), ...amountColumns('total'), sar('المتبقي المتأخر', 'overdue_halalas'),
    ], summaryRows),
    pdfTable('المستأجرون والعقود', [
      field('رقم العقد', 'number', 19, 1.1), field('حالة العقد', 'contract_status', 18, 1),
      tenant, phone, field('مدة العقد', periodDates.read, 19, 1.2), annualRent,
    ], ledger, 'لا توجد عقود مسجلة لهذه الوحدة'),
  ];
  if (contracts.length) {
    tables.push(
      pdfTable('أرصدة العقود شاملة الضريبة بالريال السعودي', [contractReference, ...amountColumns('total')],
        ledger.map(({ contract_label, periods }) => ({ contract_label, ...periodTotals(periods) }))),
      pdfTable('فترات الاستحقاق شاملة الضريبة بالريال السعودي', [
        contractReference, periodDates, field('تاريخ الاستحقاق', (row) => row.inferred_due ? 'غير محدد' : reportDay(row.due_on), 18, 1.05),
        field('حالة التحصيل', periodStatus, 20, 1.15), ...amountColumns('total'),
      ], periods, 'لا توجد فترات استحقاق مسجلة لهذه الوحدة'),
      pdfTable('الدفعات المؤرخة بالريال السعودي', [
        contractReference, periodDates, dateOfPayment, sar('الإيجار', 'rent_paid_halalas'),
        sar('الضريبة', 'tax_paid_halalas'), sar('الإجمالي', 'total_paid_halalas'),
        field('المرجع والملاحظات', (row) => [row.reference, row.notes].filter(Boolean).join('\n'), 31, 1.9),
      ], payments, 'لا توجد دفعات مؤرخة مسجلة لهذه الوحدة'),
    );
  }
  const taxable = periods.filter((row) => stateFields.some((key) => row[`tax_${key}_halalas`]));
  if (taxable.length) {
    tables.push(pdfTable('الضريبة حسب الفترة بالريال السعودي', [contractReference, periodDates, ...amountColumns('tax')], taxable));
  }
  const historical = periods.filter((row) => row.imported_rent_paid_halalas || row.imported_tax_paid_halalas);
  if (historical.length) {
    tables.push(pdfTable('تحصيل سابق محسوب ضمن الإجمالي دون تاريخ قبض مسجّل', [
      contractReference, periodDates, sar('الإيجار المحصّل', 'imported_rent_paid_halalas'),
      sar('الضريبة المحصّلة', 'imported_tax_paid_halalas'),
    ], historical));
  }
  const notes = [
    ...ledger.filter((row) => row.notes).map((row) => ({ ...row, record_type: 'عقد' })),
    ...periods.filter((row) => row.notes).map((row) => ({ ...row, record_type: 'فترة استحقاق' })),
  ];
  if (notes.length) {
    tables.push(pdfTable('ملاحظات العقود وفترات الاستحقاق', [
      field('السجل', 'record_type', 16, 1), contractReference, periodDates, recordNotes,
    ], notes));
  }
  const subtitle = `${record.property_name} · الوحدة ${record.number}`;
  return {
    title: unitTitle, subtitle, generatedAt: reportTimestamp(now), compact: true, tables,
    filename: documentFilename(`${unitTitle} - ${record.property_name} - الوحدة ${record.number}`, 'application/pdf', 'ينمو'),
  };
}

export function rentalWorkbook(data, query = {}) {
  const { rows, summary } = data;
  const { properties, total } = summarizeProperties(rows);
  const info = reportInfo(data, query, xlsxType);
  const detail = [property, unit, unitType, unitValue, contract, tenant, phone, annualRent,
    field('بداية العقد', 'contract_starts_on', 16), field('نهاية العقد', 'contract_ends_on', 16),
    from, until, dueOn, status, overdue,
    ...amountColumns('rent', ' من الإيجار'), ...amountColumns('tax', ' من الضريبة'), ...amountColumns('total', ' شامل الضريبة'),
    field('الملاحظات', 'notes', 45)];
  const metadata = [
    { label: 'الفترة', value: info.subtitle },
    { label: 'وقت الإصدار', value: info.generatedAt },
    { label: 'عدد الاستحقاقات', value: summary.period_count ?? rows.length },
    { label: 'الاستحقاقات المتأخرة', value: summary.overdue_count ?? 0 },
    { label: 'وحدة المبالغ', value: 'الريال السعودي' },
    { label: 'الإيجار السنوي في الملخص', value: 'يُحتسب لكل عقد ظاهر مرة واحدة' },
  ];
  const sheets = [
    sheet('ملخص العقارات', propertyColumns, properties, properties.length ? total : undefined),
    sheet('تفاصيل التحصيل', detail, rows, rows.length ? { ...summary, property_name: 'الإجمالي' } : undefined),
    sheet('بيانات التقرير', [field('البيان', 'label', 28), field('القيمة', 'value', 66)], metadata, undefined, false),
  ];
  return { filename: info.filename, mime_type: xlsxType, data: writeAttendanceWorkbook(sheets) };
}
