import { DomainError, riyadhDay } from '../../shared/domain.mjs';

export const hour = 3600_000;
export const day = 24 * hour;
export const defaults = {
  enabled: true, interval: 2, at: '23:00', hours: 48, days: 30, weeks: 12, months: 12, drillDays: 7,
};

export function parsePolicy(body) {
  if (!body || typeof body.enabled !== 'boolean' || ![1, 2, 4, 6, 12, 24].includes(body.interval) ||
      typeof body.at !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.at)) {
    throw new DomainError('راجع موعد النسخ والفاصل الزمني.');
  }
  for (const [field, min, max] of [['hours', 24, 168], ['days', 7, 120], ['weeks', 1, 52], ['months', 1, 60], ['drillDays', 1, 30]]) {
    if (!Number.isInteger(body[field]) || body[field] < min || body[field] > max) {
      throw new DomainError('راجع حدود فترات الاحتفاظ واختبار الاستعادة.');
    }
  }
  return Object.fromEntries(Object.keys(defaults).map((key) => [key, body[key]]));
}

// Use the Riyadh business day. A longer-lived copy also covers the shorter periods.
// After downtime produce a single current recovery point, never backdate missed copies.
export function schedule(policy, list, now) {
  if (!policy.enabled) return null;
  const today = Date.parse(`${riyadhDay(new Date(now))}T${policy.at}:00+03:00`);
  const cutoff = now < today ? today - day : today;
  const last = list[0]?.time;
  const interval = last ? last + policy.interval * hour : now;
  const daily = list.find((item) => ['daily', 'weekly', 'monthly'].includes(item.type))?.time;
  if ((daily || 0) < cutoff && (!last || last < cutoff)) {
    const local = new Date(cutoff + 3 * hour);
    const type = local.getUTCDate() === 1 ? 'monthly' : local.getUTCDay() === 0 ? 'weekly' : 'daily';
    return { type, at: now };
  }
  return interval < cutoff + day ? { type: 'interval', at: Math.max(interval, now) }
    : { type: 'daily', at: cutoff + day };
}

export function expired(policy, list, now, testedId) {
  const local = new Date(now + 3 * hour);
  const month = local.getUTCMonth() - policy.months;
  const end = new Date(Date.UTC(local.getUTCFullYear(), month + 1, 0)).getUTCDate();
  const monthLimit = Date.UTC(local.getUTCFullYear(), month, Math.min(local.getUTCDate(), end)) - 3 * hour;
  return list.filter(({ id, type, time }, index) => {
    if (index === 0 || id === testedId) return false;
    const age = now - time;
    if (type === 'interval') return age > policy.hours * hour;
    if (!['daily', 'weekly', 'monthly'].includes(type) || age <= policy.days * day) return false;
    if (type !== 'daily' && age <= policy.weeks * 7 * day) return false;
    return type !== 'monthly' || time < monthLimit;
  });
}
