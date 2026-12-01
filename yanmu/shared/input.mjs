import { DomainError, normalizeDigits } from './domain.mjs';

export function requireBody(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new DomainError('بيانات السجل غير صحيحة.');
}

export function validation(errors, status = 400) {
  return new DomainError('راجع الحقول المميزة وحاول مجددًا.', status, errors);
}

export function input(payload, prior, errors) {
  return function read(key, { required = false, digits = false, max = 255, options } = {}) {
    const raw = Object.hasOwn(payload, key) ? payload[key] : prior?.[key];
    if (raw != null && typeof raw !== 'string') {
      errors[key] = 'أدخل القيمة كنص.';
      return null;
    }
    const value = raw?.trim();
    if (!value) {
      if (required) errors[key] = 'هذا الحقل مطلوب.';
      return null;
    }
    if (value.length > max) errors[key] = `الحد الأقصى ${max} حرفًا.`;
    if (options && !options.includes(value)) errors[key] = 'اختر قيمة من القائمة.';
    return digits ? normalizeDigits(value) : value;
  };
}
