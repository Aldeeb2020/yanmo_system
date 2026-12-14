import { archiveAudit } from '../features/archive/service.mjs';
import { visibleLegacy } from '../features/audit/catalog.mjs';
import { documentCategoryLabels } from '../features/documents/categories.mjs';
import { DomainError } from '../shared/domain.mjs';
import { documentFilename } from '../files/storage.mjs';
import { reportDay, reportTimestamp } from './dates.mjs';

const labels = {
  cars: 'السيارات', owners: 'الشركات', people: 'الأفراد', assets: 'الأصول العقارية',
  audit: 'سجل العمليات', users: 'الحسابات والصلاحيات', dashboard: 'لوحة المتابعة',
  asset_documents: 'مستندات العقارات', company_documents: 'وثائق الشركات',
  record_documents: 'مستندات السيارات والأفراد', company_docs: 'وثائق الشركات',
  record_docs: 'مستندات السيارات والأفراد', sensitive: 'الهوية والبيانات البنكية',
  attendance: 'الحضور والرواتب', archive: 'الأرشيف',
};
const values = {
  saudi: 'سعودي', expat: 'غير سعودي', company: 'شركة', individual: 'فرد', person: 'فرد',
  land: 'أرض', building: 'مبنى', unit: 'وحدة', residential: 'سكني', commercial: 'تجاري',
  mixed: 'متعدد الاستخدام', industrial: 'صناعي', agricultural: 'زراعي', other: 'أخرى',
  active: 'نشط', sold: 'مباع', archived: 'مؤرشف',
  llc: 'ذات مسؤولية محدودة', single_member_llc: 'ذات مسؤولية محدودة من شخص واحد',
  joint_stock: 'مساهمة', simplified_joint_stock: 'مساهمة مبسطة',
  general_partnership: 'تضامن', limited_partnership: 'توصية بسيطة',
};
const dates = {
  insurance: 'التأمين', inspection: 'الفحص الدوري', registration: 'الاستمارة',
  national_id: 'الهوية الوطنية', residency: 'الإقامة', assets: 'مستندات العقارات', company_documents: 'وثائق الشركات',
  car_documents: 'مستندات السيارات', people_documents: 'مستندات الأفراد',
};
const commonFields = {
  cabinet_no: 'رقم الدولاب', file_no: 'رقم الملف', extra_notes: 'ملاحظات إضافية',
  name: 'الاسم', type: 'النوع', city: 'المدينة', address: 'العنوان', email: 'البريد الإلكتروني',
  notes: 'الملاحظات', state: 'الحالة', mobile: 'رقم الجوال', area: 'المساحة (متر مربع)',
  model: 'الطراز', plate: 'رقم اللوحة', serial: 'الرقم التسلسلي', vin: 'رقم الهيكل',
  owner_id: 'المالك المسجل', driver_id: 'المستخدم الفعلي', insurance_expiry: 'انتهاء التأمين',
  inspection_expiry: 'انتهاء الفحص الدوري', registration_expiry: 'انتهاء الاستمارة',
  birth_date: 'تاريخ الميلاد', national_id_expiry: 'انتهاء الهوية الوطنية', residency_expiry: 'انتهاء الإقامة',
  bank_account: 'رقم الحساب البنكي',
  iban: 'الآيبان', doc_number: 'رقم الوثيقة', doc_type: 'نوع الوثيقة', person_id: 'سجل الفرد المرتبط',
  cr_number: 'رقم السجل التجاري', unified_number: 'الرقم الموحد', legal_form: 'الشكل القانوني',
  activity: 'النشاط', phone: 'الهاتف', district: 'الحي', parcel_number: 'رقم القطعة',
  plan_number: 'رقم المخطط', deed_number: 'رقم الصك', registry_number: 'رقم العقار في السجل العقاري',
  company_id: 'الشركة المرتبطة', asset_id: 'الأصل العقاري', owner_type: 'نوع المالك المسجل', owner_name: 'المالك المسجل',
  owner_company_id: 'الشركة المالكة', owner_person_id: 'الفرد المالك',
  property_type: 'نوع العقار', use: 'الاستخدام', category: 'نوع المستند', authority: 'الجهة المصدرة',
  reference_number: 'الرقم المرجعي', issue_date: 'تاريخ الإصدار', expiry_date: 'تاريخ الانتهاء',
  due_date: 'تاريخ الاستحقاق', archived: 'الأرشفة', file: 'المرفق', version_order: 'ترتيب الإصدارات', version_number: 'رقم النسخة',
  active: 'الحالة', permissions: 'الصلاحيات', login: 'اسم المستخدم', password_hash: 'كلمة المرور',
  employee_code: 'الرقم الوظيفي', employment: 'عضوية الشركة', terms: 'إعدادات الراتب', days: 'أيام الحضور',
  effective_month: 'شهر بدء التطبيق', salary_cents: 'الراتب الشهري', payroll_days: 'أيام احتساب الراتب',
  workdays: 'أيام الدوام', status: 'الحالة', scheduled_in: 'بداية الدوام', scheduled_out: 'نهاية الدوام',
  weekday_schedule: 'جدول الدوام الأسبوعي', grace_minutes: 'دقائق السماح اليومية',
  weekday_modes: 'حالة أيام الأسبوع', rest_days: 'أيام الراحة الأسبوعية', company_settings: 'إعدادات الحضور العامة',
  actual_in: 'الحضور الفعلي', actual_out: 'الانصراف الفعلي', manual_deduction_cents: 'الخصم اليدوي',
  deduction_override_cents: 'الخصم المحدد',
};
const auditActions = { create: 'إضافة', update: 'تعديل', delete: 'حذف', import: 'استيراد', restore: 'استرجاع', archive_import: 'استيراد الأرشيف' };
const numberFormat = new Intl.NumberFormat('ar-SA-u-nu-latn');

function localized(map, key) {
  return Object.hasOwn(map, key) ? map[key] : key;
}

function column(key, weight = 1, label = commonFields[key], read = (record) => record[key]) {
  return { label, weight, read };
}

function dateColumn(key, weight, label = commonFields[key]) {
  return column(key, weight, label, (record) => reportDay(record[key]));
}

function table(title, columns, rows, empty) {
  return { title, columns, rows, empty };
}

function valuesColumn(key, weight = 1, label = commonFields[key]) {
  return column(key, weight, label, (record) => localized(values, record[key]));
}

const name = column('name', 1.65);
const rowNumber = column(null, 0.39, 'م', (_record, index) => index + 1);
const carDates = ['insurance', 'inspection', 'registration'].map((key) =>
  column(`${key}_expiry`, 1.2, commonFields[`${key}_expiry`], (car) =>
    [reportDay(car[`${key}_expiry`]), car.statuses?.[key]?.label].filter(Boolean).join('\n')));
const personDocument = { saudi: 'national_id', expat: 'residency' };

function peopleTables(type) {
  const document = personDocument[type];
  const label = dates[document] ?? 'الهوية أو الإقامة';
  return [
    ['بيانات الفرد', [valuesColumn('type', 0.85, 'نوع الفرد'), dateColumn('birth_date', 1),
      column(null, 1.25, `انتهاء ${label}`, (person) => reportDay(person[`${personDocument[person.type]}_expiry`])),
      column(null, 1.2, `حالة ${label}`, (person) => person.statuses?.[personDocument[person.type]]?.label)]],
    ['بيانات التواصل', [column('mobile', 1.25), column('email', 1.7), column('address', 2.7)]],
    ['الهوية والبيانات البنكية', [column('doc_number'), column('bank_account', 1.45), column('iban', 1.75)], 'sensitive:view'],
  ];
}

const businessTables = {
  cars: [
    ['بيانات السيارة', [column('plate'), column('model'), column('serial', 1.15), column('vin', 1.75)]],
    ['الملكية ومواعيد الانتهاء', [valuesColumn('owner_type', .9), column('owner_name', 1.4),
      column('driver_name', 1.35, 'المستخدم الفعلي'), ...carDates]],
  ],
  people: peopleTables(),
  owners: [
    ['بيانات الشركة', [column('cr_number'), column('unified_number'), valuesColumn('legal_form', 1.45), column('activity', 1.5)]],
    ['بيانات التواصل', [column('city', 0.73), column('phone', 1.18), column('email', 1.95), column('address', 1.54)]],
  ],
  assets: [
    ['بيانات العقار', [valuesColumn('property_type'), valuesColumn('use'), valuesColumn('state'), column('area')]],
    ['الموقع', [column('city'), column('district'), column('address', 2.5)]],
    ['الملكية', [valuesColumn('owner_type'), column('owner_name', 1.65)]],
    ['البيانات المرجعية', ['parcel_number', 'plan_number', 'deed_number', 'registry_number'].map((key) => column(key))],
    ['الملاحظات', [column('notes', 4)]],
  ],
};

function recordTable(title, columns, records, empty) {
  return table(title, columns, records.map((record, index) => columns.map(({ read }) => read(record, index))), empty);
}

function detailTable(title, columns, record) {
  const pairs = columns.map(({ label, read }) => [label, read(record)]);
  if (pairs.length === 1) return table('', [{ label: pairs[0][0] }], [[pairs[0][1]]]);
  const headers = [{ label: 'البيان', weight: 0.85 }, { label: 'القيمة', weight: 1.35 }];
  const rows = [];
  for (let index = 0; index < pairs.length; index += 2) rows.push([...pairs[index], ...(pairs[index + 1] ?? ['', ''])]);
  return table(title, [...headers, ...headers], rows);
}

function subjectTables(specifications, records, specific, empty) {
  if (!records.length) {
    const [title, columns] = specifications[0];
    return [recordTable(title, [name, ...columns], records, empty)];
  }
  const populated = specifications.filter(([, columns]) => columns.length > 1 || records.some((record) => columns[0].read(record)));
  if (specific) {
    const [title] = populated[0];
    const fields = populated.filter(([, columns]) => columns.length > 1).flatMap(([, columns]) => columns);
    const wideFields = populated.filter(([, columns]) => columns.length === 1);
    return [detailTable(title, fields, records[0]),
      ...wideFields.map(([heading, columns]) => detailTable(heading, columns, records[0]))];
  }
  return populated.map(([title, columns]) => recordTable(title,
    [...(records.length > 1 ? [rowNumber] : []), name, ...columns], records, empty));
}

function documentTables(documents, specific, kind) {
  const dateKey = kind === 'assets' ? 'expiry_date' : 'due_date';
  const dateLabel = kind === 'owners' ? 'الاستحقاق أو التأكيد السنوي' : commonFields[dateKey];
  return subjectTables([
    ['بيانات المستند', [column('category', 1.35, 'التصنيف', (doc) => localized(documentCategoryLabels, doc.category)),
      column('authority', 1.2), column('reference_number', 1.2), dateColumn('issue_date', 1.05)]],
    ['مواعيد المستند', [dateColumn(dateKey, 1.3, dateLabel), column(null, 1.2, 'حالة الموعد', (doc) => doc.status?.label),
      column('archived', 1, 'حالة المستند', (doc) => doc.archived ? 'مؤرشف' : 'نشط')]],
    ['المرفقات', [column('filename', 1.65, 'اسم الملف'),
      column('size', 0.8, 'الحجم (بايت)', (doc) => doc.size ? numberFormat.format(doc.size) : null)]],
    ['الملاحظات', [column('notes', 4)]],
  ], documents, specific, 'لا توجد مستندات مسجّلة');
}

function auditEntries({ store, assets, accounts, recordDocuments, attendance, permissions }) {
  const db = store.db;
  const business = db.prepare('SELECT * FROM audit_events').all();
  const companies = db.prepare("SELECT *, 'company_documents' AS kind FROM company_document_events").all();
  const options = { unlimited: true };
  return [...business, ...companies, ...assets.listAudit(permissions, options), ...recordDocuments.listAudit(permissions, options),
    ...accounts.listAudit(permissions, options), ...attendance.listAudit(permissions, options), ...archiveAudit(db, permissions, options)]
    .filter((entry) => visibleLegacy(entry, permissions) && (entry.kind !== 'archive' || permissions.has('archive:export')))
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.id - a.id);
}

export function auditReportId(entry) {
  return `${entry.kind.replaceAll('_', '-')}-${entry.id}`;
}

const auditColumns = [
  column('event_type', 1.35, 'العملية', (entry) => localized(auditActions, entry.event_type)),
  column('kind', 1.45, 'القسم', (entry) => localized(labels, entry.kind)),
  column('actor', 1.05, 'المستخدم'),
  column('occurred_at', 1.55, 'وقت العملية', (entry) => reportTimestamp(new Date(entry.occurred_at))),
  column('changed_fields', 2.65, 'الحقول', (entry) => {
    const changed = Array.isArray(entry.changed_fields) ? entry.changed_fields : JSON.parse(entry.changed_fields);
    return changed.map((key) => localized(commonFields, key)).join('، ');
  }),
  column('record_id', 1.6, 'معرّف السجل', (entry) => [entry.record_id, reportDay(entry.date)].filter(Boolean).join('\n')),
];

const accountColumns = [
  column('login', 1.05), column('active', 0.7, 'الحالة', (account) => account.active ? 'مفعّل' : 'موقوف'),
  column('permissions', 3.75, 'الصلاحيات', (account) => {
    const actions = { view: 'عرض', edit: 'تعديل', admin: 'إدارة' };
    return account.permissions.map((permission) => {
      const [subject, action] = permission.split(':');
      return [localized(actions, action), localized(labels, subject)].join(' ');
    }).join('، ');
  }),
];

function dashboardTables(dashboard, permissions) {
  const totals = Object.entries(dashboard.counts)
    .filter(([key]) => key === 'alerts' || permissions.has(`${key}:view`))
    .map(([key, count]) => [key === 'alerts' ? 'المواعيد التي تحتاج متابعة' : localized(labels, key), numberFormat.format(count)]);
  const summary = table('ملخص السجلات', [{ label: 'القسم', weight: 2.5 }, { label: 'العدد' }], totals);
  const columns = [name, column('subtitle', 1.6, 'المستند أو السجل'), dateColumn('date', 1, 'الموعد'),
    column('status', 1.3, 'الحالة', (item) => item.status?.label)];
  const alerts = dashboard.groups.filter(({ items }) => items.length).map(({ key, items }) =>
    recordTable(localized(dates, key), columns, items));
  return [summary, ...(alerts.length ? alerts : [table('المواعيد', columns, [], 'لا توجد مواعيد تحتاج إلى متابعة')])];
}

function chooseSingle(items, id, identify = (item) => item.id) {
  if (!id) return items;
  const item = items.find((row) => identify(row) === id);
  if (!item) throw new DomainError('السجل غير موجود.', 404);
  return [item];
}

function requireReportAccess(permissions, permission) {
  if (!permissions.has(permission)) throw new DomainError('لا تملك صلاحية تنزيل هذا التقرير.', 403);
}

function model(title, subtitle, tables, specific = false) {
  return {
    title, subtitle, generatedAt: reportTimestamp(),
    tables,
    filename: `ينمو - ${title}${specific ? ' - ' + subtitle : ''}.pdf`,
  };
}

export function reportData(kind, id, context) {
  const { store, assets, accounts, permissions } = context;
  const title = `تقرير ${labels[kind]}`;
  const specific = Boolean(id);
  let records;
  let tables;
  let subject;
  if (Object.hasOwn(businessTables, kind)) {
    requireReportAccess(permissions, `${kind}:view`);
    if (kind === 'assets') records = id ? [assets.get(id, permissions)] :
      assets.list({ owner_company_id: context.assetOwnerCompanyId }, permissions);
    else records = id ? [store.get(kind, id, permissions)] : store.list(kind, {}, permissions);
    const layout = kind === 'people' && specific ? peopleTables(records[0]?.type) : businessTables[kind];
    const specifications = layout.filter(([, , permission]) => !permission || permissions.has(permission));
    tables = subjectTables(specifications, records, specific);
    subject = records[0]?.name;
  } else if (kind === 'users') {
    requireReportAccess(permissions, 'users:admin');
    records = chooseSingle(accounts.list(), id);
    tables = subjectTables([['بيانات الحساب', accountColumns]], records, specific);
    subject = records[0]?.name;
  } else if (kind === 'audit') {
    requireReportAccess(permissions, 'users:admin');
    records = chooseSingle(auditEntries(context), id, auditReportId);
    tables = [specific ? detailTable('بيانات العملية', auditColumns, records[0])
      : recordTable('العمليات', auditColumns, records)];
    if (specific) subject = `${localized(auditActions, records[0].event_type)} · ${localized(labels, records[0].kind)}`;
  } else if (kind === 'dashboard' && !id) {
    return model(title, 'ملخص السجلات والمواعيد حسب صلاحيات الحساب', dashboardTables(context.dashboard, permissions));
  } else {
    throw new DomainError('التقرير غير موجود.', 404);
  }
  const subtitle = specific ? subject : `عدد السجلات ${numberFormat.format(records.length)}`;
  return model(title, subtitle, tables, specific);
}

export function documentReportData(kind, recordId, documentId, context) {
  const { store, assets, companyDocuments, recordDocuments, permissions } = context;
  requireReportAccess(permissions, `${kind}:view`);
  let record;
  let documents;
  if (kind === 'assets') {
    record = assets.get(recordId, permissions);
    documents = record.documents || [];
  } else {
    if (kind === 'owners') {
      documents = companyDocuments.list(recordId, permissions);
    } else {
      documents = recordDocuments.list(kind, recordId, permissions);
    }
    record = store.get(kind, recordId, permissions);
  }
  const title = documentId ? 'تقرير مستند' : 'تقرير المستندات والمرفقات';
  const selected = chooseSingle(documents, documentId);
  const subtitle = documentId ? `${record.name} · ${selected[0].name}` : `${record.name} · عدد المستندات ${numberFormat.format(selected.length)}`;
  const report = model(title, subtitle, documentTables(selected, Boolean(documentId), kind), true);
  report.filename = documentFilename(documentId ? `تقرير ${selected[0].name}` : title, 'application/pdf', record.name);
  return report;
}
