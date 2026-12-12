import { formatHijri } from '../shared/calendars.mjs';
import { riyadhDay } from '../shared/domain.mjs';

const gregorianClock = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
});

export function reportDay(value) {
  return value ? [value, formatHijri(value)].filter(Boolean).join('\n') : null;
}

export function hijriReportRange(from, to) {
  const start = from && formatHijri(from);
  if (from === to) return start || '';
  const end = to && formatHijri(to);
  return start && end ? `${start} إلى ${end}` : '';
}

export function reportTimestamp(date = new Date()) {
  return [gregorianClock.format(date), formatHijri(riyadhDay(date))].filter(Boolean).join('\n');
}
