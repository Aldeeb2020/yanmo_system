const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', dateStyle: 'short' });
const dayMilliseconds = 86_400_000;

export class DomainError extends Error {
  constructor(message, status = 400, fields = null) {
    super(message);
    this.name = 'DomainError';
    this.status = status;
    this.fields = fields;
  }
}

export function riyadhDay(now = new Date()) {
  return dateFormatter.format(now);
}

export function dayValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? +date : null;
}

export function shiftDay(day, count) {
  return new Date(dayValue(day) + count * dayMilliseconds).toISOString().slice(0, 10);
}

export function expiry_status(value, today = riyadhDay()) {
  const expiry = dayValue(value);
  if (expiry === null) return { state: 'missing', days: null, label: 'التاريخ غير مسجل' };
  const days = (expiry - dayValue(today instanceof Date ? riyadhDay(today) : today)) / dayMilliseconds;
  if (days < 0) return { state: 'expired', days, label: `منتهي منذ ${-days} يوم` };
  if (days === 0) return { state: 'today', days, label: 'ينتهي اليوم' };
  return { state: days < 30 ? 'soon' : 'valid', days, label: `متبقي ${days} يوم` };
}

export const expiryStatus = expiry_status;

export function normalizeDigits(value) {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.codePointAt(0) % 16));
}

export function normalizeSearch(value) {
  return normalizeDigits(String(value ?? '').normalize('NFKC'))
    .toLowerCase()
    .replace(/[\u0610-\u061a\u0640\u064b-\u065f\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}

export function mobileNumber(value) {
  const number = value.replace(/[\s()-]/g, '');
  const match = number.match(/^(?:0|\+966|00966|966)(5[0-9]{8})$/);
  return match ? `0${match[1]}` : null;
}
