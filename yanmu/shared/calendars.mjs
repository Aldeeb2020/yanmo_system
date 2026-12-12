const dayMilliseconds = 86_400_000;
const isoPattern = /^\d{4}-\d{2}-\d{2}$/;
const calendar = 'islamic-umalqura';

// ICU's Umm al-Qura table covers 1300–1600 AH. Outside it ICU uses the civil calendar.
const firstDay = Date.UTC(1882, 10, 12) / dayMilliseconds;
const lastDay = Date.UTC(2174, 10, 25) / dayMilliseconds;

const formatter = createFormatter();

function createFormatter() {
  try {
    const dateFormatter = new Intl.DateTimeFormat('en', {
      calendar, numberingSystem: 'latn', timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric',
    });
    return dateFormatter.resolvedOptions().calendar === calendar && typeof dateFormatter.formatToParts === 'function'
      ? dateFormatter : null;
  } catch {
    return null;
  }
}

function dateKey(year, month, day) {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function hijriKey(date) {
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({ type, value }) => [type, value]));
  return dateKey(parts.year, parts.month, parts.day);
}

export function toHijri(iso) {
  if (!formatter || typeof iso !== 'string' || !isoPattern.test(iso)) return null;
  const date = new Date(`${iso}T00:00:00Z`);
  const day = date.getTime() / dayMilliseconds;
  if (!Number.isFinite(day) || day < firstDay || day > lastDay || date.toISOString().slice(0, 10) !== iso) return null;
  return hijriKey(date);
}

function normalizedHijri(input) {
  if (typeof input !== 'string') return null;
  const text = input.replace(/[\u061c\u200e\u200f]/g, '').trim().replace(/\s*(?:هـ?|AH)$/iu, '').trim()
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.codePointAt(0) % 16));
  const yearFirst = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text) || /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  const dayFirst = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!yearFirst && !dayFirst) return null;
  const year = yearFirst?.[1] ?? dayFirst[3];
  const month = Number((yearFirst ?? dayFirst)[2]);
  const day = Number(yearFirst?.[3] ?? dayFirst[1]);
  if (+year < 1300 || +year > 1600 || month < 1 || month > 12 || day < 1 || day > 30) return null;
  return dateKey(year, month, day);
}

export function toGregorian(input) {
  const target = normalizedHijri(input);
  if (!formatter || !target) return null;
  let low = firstDay;
  let high = lastDay;
  while (low <= high) {
    const midpoint = Math.floor((low + high) / 2);
    const date = new Date(midpoint * dayMilliseconds);
    const hijri = hijriKey(date);
    if (hijri === target) return date.toISOString().slice(0, 10);
    if (hijri < target) low = midpoint + 1;
    else high = midpoint - 1;
  }
  return null;
}

export function formatHijri(iso) {
  const hijri = toHijri(iso);
  if (!hijri) return '';
  const [year, month, day] = hijri.split('-');
  return `${day}/${month}/${year} هـ`;
}

export function formatHijriMonthRange(month) {
  if (typeof month !== 'string' || !/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) return '';
  const firstDay = `${month}-01`;
  const start = formatHijri(firstDay);
  if (!start) return '';
  const date = new Date(`${firstDay}T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  const end = formatHijri(date.toISOString().slice(0, 10));
  return end ? `${start} إلى ${end}` : '';
}
