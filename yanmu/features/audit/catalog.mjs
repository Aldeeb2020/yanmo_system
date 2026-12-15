import { CASE_STATUSES } from '../cases/statuses.mjs';
import { documentCategoryLabels } from '../documents/categories.mjs';

export const sections = {
  archive: 'الأرشيف', cases: 'متابعة المعاملات', assets: 'الأصول العقارية', asset_documents: 'مستندات العقارات',
  owners: 'الشركات', company_documents: 'وثائق الشركات', cars: 'السيارات', car_documents: 'مستندات السيارات',
  people: 'الأفراد', people_documents: 'مستندات الأفراد', attendance: 'الحضور والرواتب', rentals: 'الإيجارات',
  utilities: 'الفواتير والعدادات', users: 'الحسابات والصلاحيات', access: 'الدخول والأمان',
  settings: 'إعدادات النظام', system: 'مركز التشغيل', audit: 'سجل العمليات', dashboard: 'لوحة المتابعة',
};
export const documentSections = { owners: 'company_documents', assets: 'asset_documents', cars: 'car_documents', people: 'people_documents' };
const requires = {
  users: [], access: [], settings: [], system: [], audit: [], dashboard: [],
  attendance: ['attendance:view', 'owners:view'], asset_documents: ['assets:view'],
  company_documents: ['owners:view', 'company_docs:view'], car_documents: ['cars:view', 'record_docs:view'],
  people_documents: ['people:view', 'record_docs:view', 'sensitive:view'],
};

export function visibleSection(section, permissions) {
  return permissions.has('users:admin') && Object.hasOwn(sections, section) &&
    (requires[section] ?? [`${section}:view`]).every((key) => permissions.has(key));
}

export function visibleLegacy(entry, permissions) {
  const section = entry.kind === 'record_documents' ? documentSections[entry.record_kind] : entry.kind;
  return visibleSection(section, permissions);
}

export const outcomes = { ok: 'ناجحة', warning: 'تنبيه', failed: 'فشلت', denied: 'مرفوضة' };
export const categories = {
  create: 'الإضافات', update: 'التعديلات', delete: 'الحذف', restore: 'الاسترجاع', import: 'الاستيراد',
  access: 'الدخول والأمان', export: 'التنزيل والتصدير', system: 'التشغيل والنسخ',
};
export const actions = {
  create: 'إضافة سجل', update: 'تعديل سجل', delete: 'حذف سجل', restore: 'استرجاع سجل', restore_file: 'استرجاع مرفق',
  import: 'استيراد الحضور', archive_import: 'استيراد الأرشيف', import_row: 'استيراد ملف',
  case_created: 'فتح معاملة', case_updated: 'تعديل معاملة', case_archived: 'أرشفة معاملة',
  case_reopened: 'إعادة فتح معاملة', case_status_changed: 'تغيير حالة المعاملة', case_transferred: 'تحويل معاملة',
  stage_created: 'إضافة مرحلة', stage_updated: 'تعديل مرحلة', stage_moved: 'تغيير ترتيب مرحلة',
  stage_status_changed: 'تغيير حالة المرحلة', stage_deleted: 'حذف مرحلة', file_added: 'إضافة مرفق',
  file_renamed: 'تسمية مرفق', file_deleted: 'حذف مرفق', file_updated: 'تعديل المرفقات',
  file_number: 'تغيير رقم نسخة', file_order: 'ترتيب الإصدارات',
  payment_created: 'تسجيل دفعة', payment_corrected: 'تصحيح دفعة', confirm_due: 'تأكيد الاستحقاق',
  login: 'تسجيل دخول', logout: 'تسجيل خروج', rejected: 'رفض طلب', unsuccessful: 'تعذّر تنفيذ طلب',
  export_pdf: 'تصدير PDF', export_xlsx: 'تصدير Excel', download_file: 'تنزيل مرفق', preview: 'معاينة ملف',
  backup: 'نسخ احتياطي', download: 'تنزيل نسخة احتياطية', verify: 'التحقق من نسخة', test: 'اختبار الاستعادة',
  check: 'فحص القاعدة', mirror: 'النسخ الإضافي', release: 'تشغيل إصدار', maintenance: 'وضع الصيانة',
  revoke: 'إنهاء جلسة', policy: 'سياسة النسخ', prune: 'تنظيف النسخ', scheduler: 'الجدولة',
};
const groups = {
  create: ['create', 'case_created', 'stage_created', 'file_added', 'payment_created'],
  delete: ['delete', 'stage_deleted', 'file_deleted'], restore: ['restore', 'restore_file'],
  import: ['import', 'archive_import', 'import_row'],
  access: ['login', 'logout', 'rejected', 'unsuccessful', 'revoke'],
  export: ['export_pdf', 'export_xlsx', 'download_file', 'preview', 'download'],
};
export function categoryOf(action, section) {
  return Object.keys(groups).find((key) => groups[key].includes(action)) ?? (section === 'system' ? 'system' : 'update');
}

const fields = {
  cabinet_no: 'رقم الدولاب', file_no: 'رقم الملف', extra_notes: 'ملاحظات إضافية',
  owner_id: 'المالك المسجّل', driver_id: 'المستخدم الفعلي', insurance_expiry: 'انتهاء التأمين',
  inspection_expiry: 'انتهاء الفحص الدوري', registration_expiry: 'انتهاء الاستمارة',
  national_id_expiry: 'انتهاء الهوية الوطنية', residency_expiry: 'انتهاء الإقامة', name: 'الاسم', type: 'النوع', person_id: 'سجل الفرد المرتبط',
  doc_type: 'نوع الوثيقة', doc_number: 'رقم الوثيقة', bank_account: 'الحساب البنكي', iban: 'الآيبان',
  model: 'الطراز', plate: 'اللوحة', serial: 'الرقم التسلسلي', vin: 'رقم الهيكل',
  address: 'العنوان', birth_date: 'تاريخ الميلاد', email: 'البريد الإلكتروني', mobile: 'الجوال',
  cr_number: 'رقم السجل التجاري', unified_number: 'الرقم الموحد', activity: 'النشاط',
  city: 'المدينة', phone: 'هاتف الشركة', legal_form: 'الشكل النظامي',
  company_id: 'الشركة المرتبطة', owner_type: 'نوع المالك المسجل', owner_name: 'اسم المالك المسجل',
  owner_company_id: 'الشركة المالكة', owner_person_id: 'الفرد المالك',
  property_type: 'نوع العقار', use: 'استخدام العقار', district: 'الحي', area: 'المساحة',
  parcel_number: 'رقم القطعة', plan_number: 'رقم المخطط', deed_number: 'رقم الصك',
  registry_number: 'رقم العقار في السجل العقاري', notes: 'الملاحظات', state: 'الحالة',
  category: 'نوع المستند', authority: 'الجهة المصدرة', reference_number: 'رقم المستند',
  document_date: 'تاريخ المستند', issue_date: 'تاريخ الإصدار', expiry_date: 'تاريخ الانتهاء', due_date: 'تاريخ الاستحقاق',
  archived: 'الأرشفة', file: 'المرفق', version_order: 'ترتيب الإصدارات', version_number: 'رقم النسخة',
  login: 'اسم المستخدم', permissions: 'الصلاحيات', active: 'تفعيل الحساب', password: 'كلمة المرور',
  employee_code: 'رقم الموظف', salary_cents: 'الراتب الشهري', payroll_days: 'أيام احتساب أجر اليوم',
  scheduled_in: 'الحضور المقرر', scheduled_out: 'الانصراف المقرر', workdays: 'أيام العمل',
  weekday_schedule: 'جدول الدوام الأسبوعي', grace_minutes: 'دقائق السماح اليومية',
  weekday_modes: 'حالة أيام الأسبوع', rest_days: 'أيام الراحة الأسبوعية', company_settings: 'إعدادات الحضور العامة',
  actual_in: 'الحضور الفعلي', actual_out: 'الانصراف الفعلي', status: 'حالة اليوم',
  manual_deduction_cents: 'الخصم الإضافي', deduction_override_cents: 'الخصم النهائي',
  employment: 'ارتباط الموظف بالشركة', terms: 'شروط الراتب والدوام', days: 'سجلات الحضور',
  effective_month: 'شهر سريان الراتب',
  fingerprint_code: 'رقم البصمة', driver_label: 'اسم المستخدم الفعلي', asset_id: 'العقار',
  title: 'العنوان', workflow_status: 'حالة المعاملة', assignee: 'المسؤول', description: 'الوصف',
  department: 'الإدارة', owner: 'صاحب المعاملة', priority: 'الأولوية', reference: 'المرجع',
  position: 'الترتيب', service: 'الخدمة', provider: 'مقدم الخدمة', archived_at: 'الأرشفة', month: 'الشهر',
  meter_number: 'رقم العداد', account_number: 'رقم الحساب', effective_from: 'بداية السريان',
  amount_halalas: 'قيمة الفاتورة', paid_at: 'تاريخ السداد', number: 'الرقم', value_halalas: 'القيمة',
  starts_on: 'بداية المدة', ends_on: 'نهاية المدة', due_on: 'تاريخ الاستحقاق', paid_on: 'تاريخ الدفع',
  tenant_name: 'المستأجر', tenant_phone: 'هاتف المستأجر', annual_rent_halalas: 'الإيجار السنوي',
  rent_due_halalas: 'الإيجار المستحق', tax_due_halalas: 'الضريبة المستحقة',
  rent_paid_halalas: 'الإيجار المدفوع', tax_paid_halalas: 'الضريبة المدفوعة',
  insurance: 'تأمين المركبات', inspection: 'الفحص الدوري', registration: 'استمارة المركبة',
  residency: 'الإقامة', national_id: 'الهوية الوطنية', assets: 'الأصول العقارية',
  company_documents: 'وثائق الشركات', car_documents: 'مستندات السيارات', people_documents: 'مستندات الأفراد',
};

const labels = {
  type: { saudi: 'سعودي', expat: 'غير سعودي', company: 'شركة', person: 'فرد' },
  owner_type: { company: 'شركة', person: 'فرد' }, property_type: { building: 'مبنى', land: 'أرض', unit: 'وحدة' },
  service: { water: 'مياه', electricity: 'كهرباء', internet: 'إنترنت' },
  priority: { high: 'مرتفعة', low: 'منخفضة', normal: 'عادية', urgent: 'عاجلة' },
  category: documentCategoryLabels, state: { active: 'نشط', archived: 'مؤرشف', sold: 'مباع' },
  status: { ...Object.fromEntries(CASE_STATUSES), present: 'حضور', absent: 'غياب', leave: 'إجازة', rest: 'راحة' },
  workflow_status: Object.fromEntries(CASE_STATUSES),
};
const permissionNames = { ...sections, record_docs: 'مستندات الأفراد والسيارات', company_docs: 'وثائق الشركات', sensitive: 'البيانات الحساسة' };
const verbs = { view: 'عرض', edit: 'تعديل', delete: 'حذف', export: 'تصدير', admin: 'إدارة' };

export function display(field, value) {
  if (value == null || value === '') return null;
  if (field === 'permissions') {
    return JSON.parse(value).map((permission) => {
      const [scope, verb] = permission.split(':');
      return [verbs[verb], permissionNames[scope]].join(' ');
    }).join('، ') || 'بلا صلاحيات';
  }
  if (field.endsWith('_halalas')) return (Number(value) / 100).toFixed(2) + ' ر.س';
  if (typeof value === 'boolean' || ['active', 'archived'].includes(field)) return value ? 'نعم' : 'لا';
  if (Object.hasOwn(labels, field) && Object.hasOwn(labels[field], value)) return labels[field][value];
  return String(value).slice(0, 500);
}

// Values are opt-in. In particular never copy notes, credentials, IDs, contact data or payroll amounts.
const allowed = new Set(`name type model city legal_form activity insurance_expiry inspection_expiry registration_expiry
  residency_expiry national_id_expiry property_type owner_type use district area state category authority issue_date
  document_date expiry_date due_date archived version_number login permissions active scheduled_in scheduled_out grace_minutes
  payroll_days actual_in actual_out effective_month status cabinet_no file_no title workflow_status priority position
  department assignee service provider archived_at effective_from month amount_halalas paid_at number value_halalas
  starts_on ends_on due_on paid_on annual_rent_halalas rent_due_halalas tax_due_halalas rent_paid_halalas tax_paid_halalas
  insurance inspection registration residency national_id assets company_documents car_documents people_documents`.split(/\s+/));

export function changesFor(keys, before, after) {
  return keys.filter((key) => Object.hasOwn(fields, key)).map((key) => {
    const base = { field: key, label: fields[key] };
    if (!allowed.has(key)) return { ...base, hidden: true };
    if (before === undefined || after === undefined ||
        (before && !Object.hasOwn(before, key)) || (after && !Object.hasOwn(after, key))) return base;
    return { ...base, before: display(key, before?.[key]), after: display(key, after?.[key]) };
  }).filter((change) => change.before !== null || change.after !== null);
}
