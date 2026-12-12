import { dayValue, mobileNumber, normalizeDigits } from '../../shared/domain.mjs';
import { validation } from '../../shared/input.mjs';

export const carDocumentCategories = ['insurance', 'inspection', 'registration'];
export const personDocumentCategories = { expat: 'residency', saudi: 'national_id' };
export const sensitiveRecordFields = ['doc_number', 'bank_account', 'iban'];
export const companyFields = ['cr_number', 'unified_number', 'legal_form', 'activity', 'city', 'address', 'phone', 'email'];
const companyLegalForms = [
  'llc', 'single_member_llc', 'joint_stock', 'simplified_joint_stock', 'general_partnership', 'limited_partnership', 'other'
];

function validEmail(value) {
  return /^[^\s@]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+$/i.test(value);
}

function validIban(value) {
  if (!/^SA[0-9]{4}[A-Z0-9]{18}$/.test(value)) return false;
  let remainder = 0;
  for (const character of value.slice(4) + value.slice(0, 4)) {
    const code = character.charCodeAt(0);
    remainder = code >= 65 ? (remainder * 100 + code - 55) % 97 : (remainder * 10 + code - 48) % 97;
  }
  return remainder === 1;
}

export function cleanRecord(kind, payload, prior, permitsSensitive, today, allowIncomplete) {
  const record = {};
  const errors = {};
  const protectedEdit = prior && !permitsSensitive;
  const requiredIfPopulated = (key) => prior ? Boolean(prior[key]) : !allowIncomplete;

  function raw(key) {
    return (!Object.hasOwn(payload, key) || (protectedEdit && sensitiveRecordFields.includes(key))) ? prior?.[key] : payload[key];
  }

  function content(key, { required = true, max = 255, digits = false } = {}) {
    const value = raw(key);
    if (value == null || value === '') {
      if (required) errors[key] = 'هذا الحقل مطلوب.';
      return null;
    }
    if (typeof value !== 'string') {
      errors[key] = 'أدخل القيمة كنص.';
      return null;
    }
    const result = digits ? normalizeDigits(value.trim()) : value.trim();
    if (!result && required) errors[key] = 'هذا الحقل مطلوب.';
    if (result.length > max) errors[key] = `الحد الأقصى ${max} حرفًا.`;
    return result || null;
  }

  function dateField(key, required = true) {
    const value = content(key, { required, max: 10, digits: true });
    if (value && dayValue(value) === null) errors[key] = 'أدخل تاريخًا صحيحًا.';
    return value;
  }

  if (kind === 'cars') {
    record.name = content('name');
    for (const key of ['plate', 'model', 'serial', 'vin']) record[key] = content(key, { max: 100, digits: true });
    const selectsPerson = Object.hasOwn(payload, 'owner_person_id') &&
      (!Object.hasOwn(payload, 'owner_id') || Boolean(payload.owner_person_id));
    record.owner_person_id = content('owner_person_id', { max: 100, required: selectsPerson });
    record.owner_id = selectsPerson && !Object.hasOwn(payload, 'owner_id') ? null :
      content('owner_id', { max: 100, required: !selectsPerson });
    if (record.owner_id && record.owner_person_id) errors.owner_person_id = 'اختر شركة أو شخصًا واحدًا لتسجيل ملكية السيارة.';
    record.driver_id = content('driver_id', { max: 100, required: false });
    const driverEdited = Object.hasOwn(payload, 'driver_id') && (record.driver_id || prior?.driver_id);
    record.driver_label = driverEdited && !Object.hasOwn(payload, 'driver_label')
      ? null : content('driver_label', { required: false });
    for (const document of carDocumentCategories) {
      const key = `${document}_expiry`;
      record[key] = dateField(key, requiredIfPopulated(key));
    }
  }

  if (kind === 'people') {
    record.name = content('name');
    record.type = content('type', { max: 30, required: false });
    if (record.type && !['saudi', 'expat'].includes(record.type)) errors.type = 'اختر قيمة من القائمة.';
    record.birth_date = dateField('birth_date', false) ?? '';
    if (record.birth_date && record.birth_date > today) errors.birth_date = 'تاريخ الميلاد لا يمكن أن يكون في المستقبل.';
    record.address = content('address', { max: 500, required: false }) ?? '';
    for (const [type, document] of Object.entries(personDocumentCategories)) {
      const key = `${document}_expiry`;
      record[key] = record.type === type ? dateField(key, false) : null;
    }
    if (protectedEdit) {
      for (const key of sensitiveRecordFields) record[key] = prior[key];
    } else {
      record.doc_number = content('doc_number', { max: 10, digits: true, required: false });
      if (record.doc_number && !/^\d{10}$/.test(record.doc_number)) errors.doc_number = 'أدخل رقم وثيقة من 10 أرقام.';
      record.bank_account = content('bank_account', { max: 34, digits: true, required: false }) ?? '';
      if (record.bank_account && !/^\d+$/.test(record.bank_account)) errors.bank_account = 'أدخل رقم الحساب بالأرقام فقط.';
      record.iban = content('iban', { max: 40, digits: true, required: false })?.replace(/\s/g, '').toUpperCase() ?? '';
      if (record.iban && !validIban(record.iban)) errors.iban = 'أدخل آيبان سعوديًا صحيحًا من 24 خانة.';
    }
    const mobile = content('mobile', { max: 30, digits: true, required: false });
    record.mobile = mobile ? mobileNumber(mobile) : '';
    if (mobile && !record.mobile) errors.mobile = 'أدخل رقم جوال سعوديًا صحيحًا.';
    record.email = content('email', { max: 254, required: false }) ?? '';
    if (record.email && !validEmail(record.email)) errors.email = 'أدخل بريدًا إلكترونيًا صحيحًا.';
    if (protectedEdit && record.type !== prior.type) errors.type = 'تغيير النوع يتطلب صلاحية الاطلاع على وثيقة الفرد.';
  }

  if (kind === 'owners') {
    record.type = 'company';
    if (Object.hasOwn(payload, 'type') && payload.type !== 'company') errors.type = 'سجل الشركات مخصص للشركات فقط.';
    record.name = content('name');
    for (const key of ['cr_number', 'unified_number']) {
      const required = prior ? Boolean(prior[key]) : !allowIncomplete;
      record[key] = content(key, { required, max: 30, digits: true });
      if (record[key] && !/^\d{5,30}$/.test(record[key])) errors[key] = 'أدخل رقمًا من 5 إلى 30 خانة.';
    }
    if (!record.cr_number && !record.unified_number && !errors.cr_number && !errors.unified_number) {
      errors.cr_number = 'أدخل رقم السجل التجاري أو الرقم الموحد.';
    }
    // Keep the original schema's required identifier in sync with the company registry.
    record.doc_type = record.cr_number ? 'cr' : 'unified';
    record.doc_number = record.cr_number ?? record.unified_number;
    record.legal_form = content('legal_form', { required: false, max: 40 });
    if (record.legal_form && !companyLegalForms.includes(record.legal_form)) errors.legal_form = 'اختر شكلًا قانونيًا من القائمة.';
    record.activity = content('activity', { required: false });
    record.city = content('city', { max: 100, required: false });
    record.address = content('address', { max: 500, required: false });
    record.phone = content('phone', { max: 40, required: false, digits: true })?.replace(/[\s()-]/g, '') ?? null;
    if (record.phone && !/^\+?\d{7,15}$/.test(record.phone)) errors.phone = 'أدخل رقم هاتف صحيحًا.';
    record.email = content('email', { max: 254, required: false });
    if (record.email && !validEmail(record.email)) errors.email = 'أدخل بريدًا إلكترونيًا صحيحًا.';
  }

  if (Object.keys(errors).length) throw validation(errors);
  return record;
}
