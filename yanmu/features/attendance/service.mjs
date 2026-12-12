import { DomainError, riyadhDay } from '../../shared/domain.mjs';
import { attendanceOvertimeNote, attendancePdfModel } from './report.mjs';
import { isBiometricXls, readBiometricXls } from '../../formats/biometric-xls.mjs';
import { importRowLimit, readAttendanceWorkbook, writeAttendanceWorkbook, xlsxType } from '../../formats/workbook.mjs';

const minute = 60_000;
const dayLength = 86_400_000;
const defaultPayrollDays = 30;
const standardPayrollCycleDays = 30;
export const attendanceRangeDays = 366;
const monthPattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
const datePattern = /^[1-9]\d{3}-(0[1-9]|1[0-2])-([012]\d|3[01])$/;
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;
const weekdays = [0, 1, 2, 3, 4, 5, 6];
const weekdayNames = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const statuses = {
  unrecorded: 'غير مسجل', work: 'دوام', paid_leave: 'إجازة مدفوعة',
  unpaid_leave: 'إجازة دون أجر', absent: 'غياب', off: 'راحة',
};
const termColumns = ['salary_cents', 'payroll_days', 'scheduled_in', 'scheduled_out', 'weekday_modes', 'grace_minutes', 'weekday_schedule'];
const termInputs = ['monthly_salary', 'workdays', ...termColumns.slice(1)];
const settingsColumns = ['rest_days', 'grace_minutes', 'scheduled_in', 'scheduled_out', 'payroll_days'];
const dayColumns = ['status', 'actual_in', 'actual_out',
  'manual_deduction_cents', 'deduction_override_cents', 'notes'];
const moneyColumns = ['gross', 'late_deduction', 'automatic_deduction', 'manual_deduction', 'override_adjustment', 'deduction', 'net'];
const emptyTerms = { salary_cents: null, payroll_days: null, scheduled_in: null, scheduled_out: null,
  weekday_modes: '{}', grace_minutes: null, weekday_schedule: '{}' };
const defaultSettings = {
  effective_month: null, rest_days: '[5]', grace_minutes: 0, scheduled_in: null, scheduled_out: null, payroll_days: null,
};
const attendanceSelect = `SELECT e.*, p.name, t.effective_month, t.salary_cents, t.payroll_days, t.scheduled_in,
    t.scheduled_out, coalesce(t.weekday_modes, '{}') AS weekday_modes,
    t.grace_minutes, coalesce(t.weekday_schedule, '{}') AS weekday_schedule
  FROM attendance_employees e JOIN people p ON p.id = e.person_id
  LEFT JOIN attendance_terms t ON t.company_id = e.company_id AND t.person_id = e.person_id AND t.effective_month = (
    SELECT MAX(terms.effective_month) FROM attendance_terms terms
    WHERE terms.company_id = e.company_id AND terms.person_id = e.person_id AND terms.effective_month <= ?
  ) WHERE e.company_id = ?`;
const summaryCounts = {
  employee_count: 1, missing_salary_count: 0, work_days: 0, paid_leave_days: 0, unpaid_leave_days: 0,
  absent_days: 0, off_days: 0, unrecorded_days: 0, incomplete_days: 0, worked_minutes: 0,
  late_minutes: 0, late_after_grace_minutes: 0, chargeable_late_minutes: 0, early_minutes: 0, overtime_minutes: 0,
};

function normalize(value) {
  return String(value ?? '').trim().replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16));
}

function codeKey(value) {
  return normalize(value).normalize('NFKC').toLowerCase();
}

function fingerprintNumber(value) {
  const number = typeof value === 'string' ? normalize(value) : value;
  if (number == null || number === '') return null;
  if (typeof number !== 'string' || number.length > 60 || /[\u0000-\u001f\u007f]/.test(number)) {
    throw new DomainError('أدخل رقم بصمة صحيحًا حتى 60 حرفًا.', 400, { fingerprint_code: 'أدخل رقم بصمة صحيحًا.' });
  }
  return number;
}

function normalizedHeader(value) {
  return codeKey(value).replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/[\s_()-]+/g, ' ').trim();
}

function objectBody(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new DomainError('بيانات الحضور غير صحيحة.');
}

function requireAttendance(permissions, mode) {
  if (!permissions.has('owners:view') || !permissions.has(`attendance:${mode}`)) {
    throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
  }
}

function reportMonth(value) {
  if (value == null || value === '') return riyadhDay().slice(0, 7);
  if (typeof value !== 'string' || !monthPattern.test(value)) throw new DomainError('اختر شهرًا صحيحًا.');
  return value;
}

function isDate(value) {
  if (typeof value !== 'string' || !datePattern.test(value)) return false;
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

function monthDays(month) {
  const [year, index] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index, 0)).getUTCDate();
}

function attendancePeriod(query) {
  let { from, to } = query ?? {};
  if (from === undefined && to === undefined) {
    const month = reportMonth(query?.month);
    from = `${month}-01`;
    to = `${month}-${monthDays(month)}`;
  }
  if (!isDate(from) || !isDate(to)) throw new DomainError('أدخل تاريخ بداية ونهاية صالحين للفترة.');
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const days = (end - start) / dayLength + 1;
  if (end < start) throw new DomainError('تاريخ النهاية يجب أن يوافق تاريخ البداية أو يأتي بعده.');
  if (days > attendanceRangeDays) {
    throw new DomainError(`اختر فترة لا تتجاوز ${attendanceRangeDays} يومًا.`);
  }

  const spans = [];
  for (let time = start; time <= end; time += dayLength) {
    const date = new Date(time).toISOString().slice(0, 10);
    const month = date.slice(0, 7);
    if (spans.at(-1)?.month !== month) spans.push({ month, dates: [], calendarDays: monthDays(month) });
    spans.at(-1).dates.push(date);
  }
  const month = to.slice(0, 7);
  const fullMonth = spans.length === 1 && spans[0].dates.length === spans[0].calendarDays;
  let payrollCycleDays = null;
  if (spans.length === 2) {
    const cycleClosingDay = Math.min(Number(from.slice(-2)) - 1, spans[1].calendarDays);
    if (days === standardPayrollCycleDays || Number(to.slice(-2)) === cycleClosingDay) payrollCycleDays = days;
  }
  return { from, to, month, spans, fullMonth, payrollCycleDays, label: fullMonth ? month : `${from} – ${to}` };
}

function times(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !timePattern.test(value)) throw new Error('أدخل وقتًا صحيحًا بصيغة ساعات ودقائق.');
  return value;
}

function weeklySchedule(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('أدخل جدولًا أسبوعيًا صالحًا.');
  const schedule = {};
  for (const [day, shift] of Object.entries(value)) {
    if (!/^[0-6]$/.test(day) || !shift || typeof shift !== 'object' || Array.isArray(shift)) {
      throw new Error('اختر يومًا من أيام الأسبوع.');
    }
    const start = times(shift.scheduled_in);
    const end = times(shift.scheduled_out);
    if (!start || !end || start === end) throw new Error('أدخل وقتَي حضور وانصراف مختلفين لكل يوم مخصص.');
    schedule[day] = { scheduled_in: start, scheduled_out: end };
  }
  return JSON.stringify(schedule);
}

function dayNumbers(value) {
  if (!Array.isArray(value) || value.some((day) => !weekdays.includes(day))) throw new Error('اختر أيامًا صحيحة من الأسبوع.');
  return [...new Set(value)].sort();
}

function weekdayModes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.entries(value).some(([day, mode]) => !/^[0-6]$/.test(day) || !['work', 'off'].includes(mode))) {
    throw new Error('حدّد دوام أو راحة لأيام الأسبوع التي تريد تخصيصها.');
  }
  return JSON.stringify(value);
}

function graceMinutes(value) {
  if (!Number.isInteger(value) || value < 0 || value > 1439) throw new Error('أدخل عدد دقائق السماح من 0 إلى 1439.');
  return value;
}

function payrollDays(value) {
  if (value == null || value === '') return null;
  if ((typeof value !== 'string' && typeof value !== 'number') || !/^\d{1,2}$/.test(normalize(value)) ||
      Number(normalize(value)) < 1 || Number(normalize(value)) > 31) throw new Error('أدخل عددًا من 1 إلى 31.');
  return Number(normalize(value));
}

function validateShift(result) {
  if ((result.scheduled_in === null) !== (result.scheduled_out === null) ||
      (result.scheduled_in && result.scheduled_in === result.scheduled_out)) {
    throw new DomainError('حدد وقتَي بداية الدوام ونهايته.', 400, { scheduled_out: 'أدخل وقتًا مختلفًا لنهاية الدوام.' });
  }
  return result;
}

function cents(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' && typeof value !== 'number') throw new Error('أدخل مبلغًا صحيحًا.');
  const decimal = normalize(value).replace(/٬/g, '').replace(/٫/g, '.');
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(decimal)) throw new Error('أدخل مبلغًا موجبًا أو صفرًا بمنزلتين عشريتين كحد أقصى.');
  const [whole, fraction = ''] = decimal.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function asMoney(value) {
  return value === null ? null : value / 100;
}

function noteText(value) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.trim().length > 1000) throw new Error('أدخل ملاحظات حتى 1000 حرف.');
  return value.trim() || null;
}

function readValues(payload, prior, specification) {
  objectBody(payload);
  const values = {};
  const errors = {};
  for (const [field, parse, key = field] of specification) {
    try {
      values[key] = Object.hasOwn(payload, field) ? parse(payload[field]) : prior[key];
    } catch (error) {
      errors[field] = error.message;
    }
  }
  if (Object.keys(errors).length) throw new DomainError('راجع بيانات نظام الحضور.', 400, errors);
  return values;
}

function readTerms(payload, prior) {
  const values = readValues(payload, prior, [
    ['monthly_salary', cents, 'salary_cents'],
    ['grace_minutes', (value) => value == null ? null : graceMinutes(value)],
    ['weekday_schedule', weeklySchedule], ['payroll_days', payrollDays],
    ['scheduled_in', times], ['scheduled_out', times],
    ['weekday_modes', weekdayModes],
  ]);
  if (Object.hasOwn(payload, 'workdays') && !Object.hasOwn(payload, 'weekday_modes')) {
    let days;
    try { days = dayNumbers(payload.workdays); }
    catch (error) { throw new DomainError(error.message, 400, { workdays: error.message }); }
    values.weekday_modes = JSON.stringify(Object.fromEntries(weekdays.map((day) => [day, days.includes(day) ? 'work' : 'off'])));
  }
  return validateShift(values);
}

function publicSettings(row) {
  const { effective_month, rest_days, grace_minutes, scheduled_in, scheduled_out, payroll_days } = row;
  return {
    effective_month, rest_days: JSON.parse(rest_days), grace_minutes, scheduled_in, scheduled_out,
    payroll_days, effective_payroll_days: payroll_days ?? defaultPayrollDays,
  };
}

function readDay(payload, prior) {
  const initial = prior ?? { status: 'unrecorded', actual_in: null,
    actual_out: null, manual_deduction_cents: 0, deduction_override_cents: null, notes: null };
  const result = readValues(payload, initial, [
    ['status', (value) => {
      if (typeof value !== 'string' || !Object.hasOwn(statuses, value)) throw new Error('اختر حالة الحضور من القائمة.');
      return value;
    }],
    ['actual_in', times], ['actual_out', times],
    ['manual_deduction', (value) => cents(value) ?? 0, 'manual_deduction_cents'],
    ['deduction_override', cents, 'deduction_override_cents'],
    ['notes', noteText],
  ]);
  const punchEntered = ['actual_in', 'actual_out'].some((field) => Object.hasOwn(payload, field) && result[field]);
  const correctedAbsence = initial.status === 'absent' && result.actual_in && result.actual_out;
  if (!Object.hasOwn(payload, 'status') && punchEntered &&
      (['unrecorded', 'off'].includes(initial.status) || correctedAbsence)) {
    result.status = 'work';
  }
  return result;
}

function toMinutes(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function duration(start, end) {
  return (toMinutes(end) - toMinutes(start) + 1440) % 1440;
}

function roundedQuotient(numerator, denominator) {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

function arrivalOffset(expectedIn, expectedOut, actualIn) {
  const start = toMinutes(expectedIn);
  const end = toMinutes(expectedOut);
  const arrival = toMinutes(actualIn);
  // A daytime shift uses the record date. An overnight shift can start after midnight.
  const followingDay = end < start && (arrival <= end || start - arrival > 720);
  return arrival - start + (followingDay ? 1440 : 0);
}

function presentDay(row, terms, date, divisor) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const isWorkday = terms.workdays.includes(weekday);
  const shift = isWorkday ? terms.weekday_schedule[weekday] : null;
  const status = row?.status ?? (isWorkday ? 'unrecorded' : 'off');
  const expectedIn = isWorkday ? shift?.scheduled_in ?? terms.effective_scheduled_in : null;
  const expectedOut = isWorkday ? shift?.scheduled_out ?? terms.effective_scheduled_out : null;
  const actualIn = row?.actual_in ?? null;
  const actualOut = row?.actual_out ?? null;
  const planned = expectedIn && expectedOut ? duration(expectedIn, expectedOut) : 0;
  const elapsed = actualIn && actualOut ? duration(actualIn, actualOut) : 0;
  const arrival = planned && actualIn ? arrivalOffset(expectedIn, expectedOut, actualIn) : null;
  const departure = arrival !== null && actualOut ? arrival + elapsed : null;
  const overtime = departure === null ? 0 : Math.max(0, departure - Math.max(planned, arrival));
  const incomplete = status === 'work' && (!actualIn || !actualOut);
  const late = status === 'work' && arrival !== null ? Math.max(0, arrival) : 0;
  const early = status === 'work' && departure !== null ? Math.max(0, planned - Math.max(0, departure)) : 0;
  const lateAfterGrace = Math.max(0, late - terms.grace_minutes);
  const chargeableLate = Math.min(planned, lateAfterGrace);
  let auto = 0;
  if (chargeableLate) {
    auto = roundedQuotient((terms.salary_cents ?? 0) * chargeableLate, divisor * planned);
  }
  if (status === 'absent' || status === 'unpaid_leave') auto = roundedQuotient(terms.salary_cents ?? 0, divisor);
  const manual = row?.manual_deduction_cents ?? 0;
  const override = row?.deduction_override_cents ?? null;
  const charge = override ?? auto + manual;
  return {
    date, weekday_name: weekdayNames[weekday], recorded: Boolean(row), status,
    expected_in: expectedIn, expected_out: expectedOut, actual_in: actualIn, actual_out: actualOut,
    worked_minutes: elapsed - overtime, grace_minutes: terms.grace_minutes, late_minutes: late, late_after_grace_minutes: lateAfterGrace,
    chargeable_late_minutes: chargeableLate, overtime_minutes: overtime,
    early_minutes: early, incomplete, notes: row?.notes ?? null,
    manual_deduction: asMoney(manual), deduction_override: asMoney(override), automatic_deduction: asMoney(auto),
    override_adjustment: asMoney(charge - auto - manual), deduction: asMoney(charge),
  };
}

function publicTerms(row, settings) {
  const modes = JSON.parse(row.weekday_modes);
  const shifts = JSON.parse(row.weekday_schedule);
  return {
    effective_month: row.effective_month, monthly_salary: asMoney(row.salary_cents), payroll_days: row.payroll_days,
    scheduled_in: row.scheduled_in, scheduled_out: row.scheduled_out,
    effective_scheduled_in: row.scheduled_in ?? settings.scheduled_in, effective_scheduled_out: row.scheduled_out ?? settings.scheduled_out,
    effective_payroll_days: row.payroll_days ?? settings.effective_payroll_days,
    workdays: weekdays.filter((day) => modes[day] ? modes[day] === 'work' : !settings.rest_days.includes(day)),
    grace_minutes: row.grace_minutes ?? settings.grace_minutes, grace_minutes_override: row.grace_minutes,
    weekday_modes: modes, weekday_schedule: shifts,
  };
}

function publicEmployee(row, settings) {
  return {
    person_id: row.person_id, name: row.name, employee_code: row.employee_code,
    fingerprint_code: row.fingerprint_code, ...publicTerms(row, settings),
  };
}

function presentSummary(summary) {
  return { ...summary, ...Object.fromEntries(moneyColumns.map((field) => [field, asMoney(summary[field])])) };
}

function employeeMonth(row, storedDays, { month, dates, calendarDays, settings }, includeDays, gross) {
  const employee = publicEmployee(row, settings);
  const terms = { ...employee, salary_cents: row.salary_cents };
  const divisor = terms.effective_payroll_days;
  const days = [];
  const summary = { ...summaryCounts, missing_salary_count: Number(row.salary_cents === null), gross,
    late_deduction: 0, automatic_deduction: 0, manual_deduction: 0, override_adjustment: 0, deduction: 0, net: null };
  for (const date of dates) {
    const day = presentDay(storedDays.get(date), terms, date, divisor);
    if (includeDays) days.push(day);
    summary[`${day.status}_days`]++;
    summary.incomplete_days += Number(day.incomplete);
    for (const field of ['worked_minutes', 'late_minutes', 'late_after_grace_minutes', 'chargeable_late_minutes', 'early_minutes', 'overtime_minutes']) {
      summary[field] += day[field];
    }
    for (const field of ['automatic_deduction', 'manual_deduction', 'override_adjustment', 'deduction']) {
      summary[field] += Math.round(day[field] * 100);
    }
    if (day.status === 'work') summary.late_deduction += Math.round(day.automatic_deduction * 100);
  }
  if (summary.gross !== null) summary.net = summary.gross - summary.deduction;
  const payroll = { month, payroll_days: divisor, covered_days: dates.length, calendar_days: calendarDays,
    monthly_salary: employee.monthly_salary, gross: asMoney(gross),
    daily_wage: row.salary_cents === null ? null : asMoney(roundedQuotient(row.salary_cents, divisor)) };
  return { employee, summary, days, payroll };
}

function employeePeriod(personId, storedDays, months, includeDays, payrollCycleDays) {
  let cycleAccrual = 0;
  const parts = months.map((span) => {
    const row = span.staff.get(personId);
    const salary = row.salary_cents;
    let gross = null;
    if (salary !== null) {
      const divisor = payrollCycleDays ?? span.calendarDays;
      const before = payrollCycleDays ? cycleAccrual : salary * (Number(span.dates[0].slice(-2)) - 1);
      const after = before + salary * span.dates.length;
      // Round cumulative amounts so the displayed portions reconcile in cents.
      gross = roundedQuotient(after, divisor) - roundedQuotient(before, divisor);
      if (payrollCycleDays) cycleAccrual = after;
    }
    return employeeMonth(row, storedDays, span, includeDays, gross);
  });
  const summary = sumSummaries(parts.map((part) => part.summary));
  summary.employee_count = 1;
  summary.missing_salary_count = Number(summary.missing_salary_count > 0);
  return { employee: parts.at(-1).employee, summary, days: parts.flatMap((part) => part.days),
    payrollPeriods: parts.map((part) => part.payroll) };
}

function sumSummaries(summaries) {
  const totals = {};
  for (const field of [...Object.keys(summaryCounts), ...moneyColumns]) {
    totals[field] = summaries.reduce((sum, summary) => sum + (summary[field] ?? 0), 0);
  }
  if (totals.missing_salary_count) {
    totals.gross = null;
    totals.net = null;
  }
  return totals;
}

const importHeaders = {
  employee_code: ['الرقم الوظيفي', 'رقم الموظف', 'رمز الموظف', 'معرف الموظف', 'employee_code', 'employee id', 'employee number', 'staff id', 'code'],
  name: ['اسم الموظف', 'الموظف', 'الاسم', 'employee name', 'name'],
  date: ['التاريخ', 'تاريخ', 'تاريخ الدوام', 'تاريخ الحضور', 'date', 'work date'],
  status: ['الحالة', 'حالة الحضور', 'status'],
  actual_in: ['الحضور الفعلي', 'وقت الحضور', 'الحضور', 'ساعة الحضور', 'actual_in', 'check in', 'clock in', 'time in'],
  actual_out: ['الانصراف الفعلي', 'وقت الانصراف', 'الانصراف', 'ساعة الانصراف', 'actual_out', 'check out', 'clock out', 'time out'],
  manual_deduction: ['خصم إضافي', 'الخصم اليدوي', 'manual_deduction'],
  deduction_override: ['الخصم المعتمد', 'الخصم البديل', 'deduction_override'],
  notes: ['ملاحظات', 'notes'],
};
const headerKeys = new Map(Object.entries(importHeaders).flatMap(([key, labels]) =>
  labels.map((label) => [normalizedHeader(label), key])));
const biometricTimestampHeader = 'التاريخ والوقت';
const fingerprintHeaders = new Set(['رقم البصمه', 'رقم البصمة', 'fingerprint number', 'fingerprint code', 'fingerprint id']);
const biometricColumns = [
  { label: 'الإسم', width: 29 }, { label: 'رقم البصمه', width: 18, format: 'text' },
  { label: biometricTimestampHeader, width: 24, format: 'datetime' },
  { label: '', width: 10 }, { label: '', width: 10 }, { label: 'الرقم', width: 14 },
  { label: '', width: 10 }, { label: 'رقم الكارت', width: 16 },
];
const importStatuses = new Map([
  ...Object.entries(statuses).flatMap(([key, label]) => [[normalizedHeader(key), key], [normalizedHeader(label), key]]),
  ['حاضر', 'work'], ['حضور', 'work'], ['غائب', 'absent'], ['اجازة غير مدفوعة', 'unpaid_leave'],
  ['present', 'work'], ['off day', 'off'],
]);

function excelDate(value, date1904) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 2_958_466) {
    const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, value < 60 ? 31 : 30);
    return new Date(epoch + Math.floor(value) * dayLength).toISOString().slice(0, 10);
  }
  const text = normalize(value);
  const match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ].*)?$/);
  if (match) return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  const dayFirst = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (dayFirst) return `${dayFirst[3]}-${dayFirst[2].padStart(2, '0')}-${dayFirst[1].padStart(2, '0')}`;
  return text;
}

function excelTime(value) {
  if (typeof value === 'number' && Number.isFinite(value) && (value >= 0 && value < 1 || value >= 10_000)) {
    const total = Math.min(1439, Math.floor((value % 1) * dayLength / minute + 1e-7));
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }
  const text = normalize(value);
  const match = text.match(/(?:^|[T ])(\d{1,2}):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?\s*(am|pm|ص|م)?$/i);
  if (!match) return text;
  const [, hours, minutes, marker] = match;
  if (!marker) return `${hours.padStart(2, '0')}:${minutes}`;
  const period = marker.toLowerCase();
  if (Number(hours) < 1 || Number(hours) > 12) return text;
  const adjusted = Number(hours) % 12 + (period === 'pm' || period === 'م' ? 12 : 0);
  return `${String(adjusted).padStart(2, '0')}:${minutes}`;
}

function biometricTimestamp(value, date1904) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return [excelDate(value, date1904), excelTime(value % 1)];
  }
  const text = normalize(value).match(/^(\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4})[T ]+(.+)$/);
  return text ? [excelDate(text[1], date1904), excelTime(text[2])] : [];
}

function biometricNumberLookup(staff, fields) {
  const exact = new Map();
  const numeric = new Map();
  const numericKey = (value) => /^\d+$/.test(value) ? value.replace(/^0+(?=\d)/, '') : null;
  const add = (map, key, employee) => {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(employee);
  };
  for (const employee of staff) {
    for (const field of fields) {
      const key = employee[field];
      if (!key) continue;
      add(exact, key, employee);
      const unpadded = numericKey(key);
      if (unpadded !== null) add(numeric, unpadded, employee);
    }
  }
  return (value) => {
    const key = codeKey(value);
    const matches = exact.get(key);
    // Numeric Excel cells may have lost leading zeroes. Their owner must still be unique.
    const found = typeof value === 'number' || !matches ? numeric.get(numericKey(key)) ?? matches : matches;
    return found ? [...found] : [];
  };
}

function biometricRowError(number, message) {
  return new DomainError(`الصف ${number} · ${message}`, 400, { [`row_${number}`]: message });
}

function biometricEmployee(target, codeMatches, fingerprintMatches, knownName, hasCode, number) {
  const [byCode] = codeMatches;
  if (codeMatches.length > 1) {
    throw biometricRowError(number, 'الرقم الوظيفي يطابق أكثر من موظف. اكتب الرقم كاملاً كنص مع الأصفار في بدايته.');
  }
  if (!target && hasCode && !byCode) {
    throw biometricRowError(number, 'الرقم الوظيفي غير مسجل في هذه الشركة.');
  }
  const identified = target || byCode;
  if (!identified && fingerprintMatches.length > 1) {
    throw biometricRowError(number, 'رقم البصمة يطابق أكثر من موظف. أضف الرقم الوظيفي لتحديد الموظف الصحيح.');
  }
  const employee = identified ?? fingerprintMatches[0];
  if (!employee) throw biometricRowError(number, 'رقم البصمة غير مسجل في هذه الشركة.');
  if ((byCode && byCode !== employee) || (knownName && knownName !== employee) ||
      (fingerprintMatches.length && !fingerprintMatches.includes(employee))) {
    throw biometricRowError(number, 'الرقم الوظيفي أو رقم البصمة أو الاسم يشير إلى موظف آخر.');
  }
  return employee;
}

function parseBiometricImport(book, staff, target, names) {
  const [header, ...punches] = book.records;
  const columns = header?.cells.map(normalizedHeader) ?? [];
  const timestamp = columns.indexOf(biometricTimestampHeader);
  if (timestamp < 0 || columns.lastIndexOf(biometricTimestampHeader) !== timestamp || !punches.length) {
    throw new DomainError('ملف جهاز البصمة يجب أن يحتوي على عمود «التاريخ والوقت» وسجل بصمات.');
  }

  const identifiers = columns.map((label) => fingerprintHeaders.has(label) ? 'fingerprint' : headerKeys.get(label));
  const nameIndex = identifiers.indexOf('name');
  const codeIndex = identifiers.indexOf('employee_code');
  const fingerprintIndex = identifiers.indexOf('fingerprint');
  if (['name', 'employee_code', 'fingerprint'].some((key) => identifiers.indexOf(key) !== identifiers.lastIndexOf(key))) {
    throw new DomainError('احذف أعمدة الاسم أو الرقم المكررة من ملف البصمة.');
  }
  if (!target && codeIndex < 0 && fingerprintIndex < 0) {
    throw new DomainError('أضف عمود «رقم البصمة» أو «الرقم الوظيفي» لمطابقة الموظفين في ملف البصمة.');
  }
  const matchCode = biometricNumberLookup(staff, ['code_key']);
  const matchFingerprint = biometricNumberLookup(staff, ['fingerprint_key', 'code_key']);
  const days = new Map();
  const employees = new Set();
  let nameKey = '';
  let fingerprintCode = '';
  for (const { number, cells } of punches) {
    const name = codeKey(cells[nameIndex]);
    const code = cells[codeIndex];
    const fingerprint = codeKey(cells[fingerprintIndex]);
    const hasCode = Boolean(codeKey(code));
    if (!target && !hasCode && !fingerprint) {
      throw biometricRowError(number, 'أدخل الرقم الوظيفي أو رقم البصمة.');
    }
    if (target && ((name && nameKey && name !== nameKey) || (fingerprint && fingerprintCode && fingerprint !== fingerprintCode))) {
      throw biometricRowError(number, 'ملف جهاز البصمة يحتوي على سجلات لأكثر من موظف.');
    }
    nameKey ||= name;
    fingerprintCode ||= fingerprint;
    const employee = biometricEmployee(target, matchCode(code), matchFingerprint(cells[fingerprintIndex]), names.get(name), hasCode, number);
    const [date, time] = biometricTimestamp(cells[timestamp], book.date1904);
    if (!isDate(date) || !timePattern.test(time)) {
      throw biometricRowError(number, 'تاريخ البصمة أو وقتها غير صالح.');
    }
    employees.add(employee);
    const key = `${employee.person_id}/${date}`;
    if (!days.has(key)) days.set(key, { number, cells: [date], employee });
    const times = days.get(key).cells;
    if (time < '13:00') {
      if (!times[1] || time < times[1]) times[1] = time;
    } else if (!times[2] || time > times[2]) times[2] = time;
  }
  const rows = [...days.values()].sort((a, b) => a.cells[0].localeCompare(b.cells[0]));
  const period = { from: rows[0].cells[0], to: rows.at(-1).cells[0] };
  if (!target) period.employee_count = employees.size;
  return { keys: ['date', 'actual_in', 'actual_out'], rows, date1904: false, period };
}

function parseImport(bytes, personId) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > 5 * 1024 * 1024) {
    throw new DomainError('اختر ملف حضور بحجم يصل إلى 5 ميبيبايت.');
  }
  const legacyXls = isBiometricXls(bytes);
  let book;
  try {
    book = legacyXls ? readBiometricXls(bytes) : readAttendanceWorkbook(bytes);
  } catch {
    if (legacyXls) throw new DomainError('تعذّر قراءة ملف جهاز البصمة بصيغة XLS.');
    throw new DomainError(`تعذّر قراءة الملف. استخدم ملف XLSX أو CSV بترميز UTF-8 ويحتوي على ${importRowLimit} سجل كحد أقصى.`);
  }
  const [header, ...rows] = book.records;
  if (legacyXls || header?.cells.some((cell) => normalizedHeader(cell) === biometricTimestampHeader)) {
    return { biometric: book };
  }
  if (!header || !rows.length) throw new DomainError('الملف لا يحتوي على سجلات حضور.');
  const keys = header.cells.map((cell) => headerKeys.get(normalizedHeader(cell)));
  const discovered = keys.filter(Boolean);
  if (new Set(discovered).size !== discovered.length || !keys.includes('date') ||
      (!personId && !keys.includes('employee_code') && !keys.includes('name'))) {
    throw new DomainError('يجب أن يحتوي الملف على التاريخ والرقم الوظيفي أو اسم الموظف. نزّل نموذج الاستيراد للمطابقة.');
  }
  return { keys, rows, date1904: book.date1904 };
}

function importDay(cells, keys, date1904) {
  const values = {};
  for (const [index, key] of keys.entries()) {
    const raw = cells[index];
    if (!key || raw == null || raw === '') continue;
    if (key === 'date') values.date = excelDate(raw, date1904);
    else if (key === 'status') values.status = importStatuses.get(normalizedHeader(raw)) ?? String(raw);
    else if (key === 'actual_in' || key === 'actual_out') values[key] = excelTime(raw);
    else values[key] = key === 'notes' ? String(raw) : raw;
  }
  return values;
}

function workbook(filename, sheets) {
  return { filename, mime_type: xlsxType, data: writeAttendanceWorkbook(sheets) };
}

const summaryColumns = [
  ['employee_code', 'الرقم الوظيفي'], ['name', 'اسم الموظف', 29], ['employee_count', 'عدد الموظفين'],
  ['missing_salary_count', 'رواتب غير محددة'], ['work_days', 'أيام الدوام'], ['paid_leave_days', 'إجازة مدفوعة'],
  ['unpaid_leave_days', 'إجازة دون أجر'], ['absent_days', 'أيام الغياب'], ['off_days', 'أيام الراحة'],
  ['unrecorded_days', 'أيام غير مسجلة'], ['incomplete_days', 'سجلات دوام ناقصة'], ['worked_minutes', 'دقائق العمل'],
  ['late_minutes', 'دقائق التأخير'], ['chargeable_late_minutes', 'دقائق التأخير المحتسبة'],
  ['early_minutes', 'دقائق الخروج المبكر'], ['gross', 'الراتب الإجمالي (ر.س)'],
  ['automatic_deduction', 'خصم تلقائي (ر.س)'], ['manual_deduction', 'خصم إضافي (ر.س)'],
  ['override_adjustment', 'فرق الاعتماد (ر.س)'], ['deduction', 'إجمالي الخصم (ر.س)'], ['net', 'الصافي (ر.س)'],
  ['overtime_note', 'ملاحظة الوقت الإضافي', 42],
];
const importColumns = Object.entries(importHeaders).map(([key, [label]]) =>
  [key, label, key === 'notes' ? 44 : key === 'name' ? 29 : undefined]);
const detailColumns = [
  ...importColumns.flatMap((column) => column[0] === 'date' ? [column, ['weekday_name', 'اليوم الأسبوعي', 17]] : [column]),
  ['worked_minutes', 'دقائق العمل'],
  ['late_minutes', 'دقائق التأخير'], ['early_minutes', 'دقائق الخروج المبكر'], ['automatic_deduction', 'خصم تلقائي'],
  ['deduction', 'إجمالي خصم اليوم'],
  ['chargeable_late_minutes', 'دقائق التأخير المحتسبة'],
];

function columns(specification) {
  return specification.map(([key, label, width]) => ({ label, width, money: [...moneyColumns, 'deduction_override'].includes(key) }));
}

function sheetRow(specification, data) {
  return specification.map(([key]) => data[key]);
}

export class Attendance {
  constructor(store) {
    this.store = store;
    this.db = store.db;
  }

  requireCompany(companyId) {
    const company = this.db.prepare("SELECT id, name FROM owners WHERE id = ? AND type = 'company'").get(companyId);
    if (!company) throw new DomainError('الشركة غير موجودة.', 404);
    return company;
  }

  requireEmployee(companyId, personId, month) {
    const employee = this.db.prepare(`${attendanceSelect} AND e.person_id = ?`).get(month, companyId, personId);
    if (!employee) throw new DomainError('الموظف غير مسجل في هذه الشركة.', 404);
    return employee;
  }

  settingsRow(companyId, month) {
    return this.db.prepare(`SELECT * FROM attendance_company_settings
      WHERE company_id = ? AND effective_month <= ? ORDER BY effective_month DESC LIMIT 1`).get(companyId, month) ?? defaultSettings;
  }

  getSettings(companyId, query, permissions) {
    requireAttendance(permissions, 'view');
    this.requireCompany(companyId);
    return publicSettings(this.settingsRow(companyId, reportMonth(query.month)));
  }

  saveSettings(companyId, payload, actor, permissions) {
    requireAttendance(permissions, 'edit');
    objectBody(payload);
    const month = reportMonth(payload.effective_month);
    return this.store.transaction(() => {
      this.requireCompany(companyId);
      const prior = this.settingsRow(companyId, month);
      const settings = validateShift(readValues(payload, prior, [
        ['rest_days', (value) => JSON.stringify(dayNumbers(value))], ['grace_minutes', graceMinutes],
        ['scheduled_in', times], ['scheduled_out', times], ['payroll_days', payrollDays],
      ]));
      const changed = settingsColumns.filter((field) => settings[field] !== prior[field]);
      const exists = prior.effective_month === month;
      if (!exists || changed.length) {
        this.db.prepare(`INSERT INTO attendance_company_settings (company_id, effective_month, ${settingsColumns.join(', ')})
          VALUES (?, ?, ${settingsColumns.map(() => '?').join(', ')})
          ON CONFLICT(company_id, effective_month) DO UPDATE SET ${settingsColumns.map((field) => `${field} = excluded.${field}`).join(', ')}`)
          .run(companyId, month, ...settingsColumns.map((field) => settings[field]));
        this.audit(exists ? 'update' : 'create', companyId, null, month, actor, ['company_settings', ...changed]);
      }
      return publicSettings({ ...settings, effective_month: month });
    });
  }

  periodData(companyId, query, forReport = false) {
    const company = this.requireCompany(companyId);
    const period = attendancePeriod(query);
    const selected = query?.person_id || null;
    const scoped = forReport && Boolean(selected);
    const personArgs = scoped ? [selected] : [];
    const staffQuery = this.db.prepare(`${attendanceSelect}${scoped ? ' AND e.person_id = ?' : ''} ORDER BY p.name, e.employee_code`);
    const months = period.spans.map((span) => ({
      ...span,
      staff: new Map(staffQuery.all(span.month, companyId, ...personArgs)
        .map((employee) => [employee.person_id, employee])),
      settings: publicSettings(this.settingsRow(companyId, span.month)),
    }));
    const { staff, settings } = months.at(-1);
    if (selected && !staff.has(selected)) {
      throw new DomainError('الموظف غير مسجل في هذه الشركة.', 404);
    }
    const records = this.db.prepare(`SELECT person_id, date, ${dayColumns.join(', ')}
      FROM attendance_days WHERE company_id = ? AND date BETWEEN ? AND ?${scoped ? ' AND person_id = ?' : ''}`)
      .all(companyId, period.from, period.to, ...personArgs);
    const people = [...staff.keys()];
    const byPerson = new Map(people.map((personId) => [personId, new Map()]));
    for (const day of records) byPerson.get(day.person_id).set(day.date, day);
    const details = people.map((personId) => employeePeriod(personId, byPerson.get(personId), months,
      forReport || personId === selected, period.payrollCycleDays));
    return { company, period, selected, details, settings };
  }

  list(companyId, query, permissions) {
    requireAttendance(permissions, 'view');
    const { company, period: { month, from, to, payrollCycleDays }, selected, details, settings } = this.periodData(companyId, query);
    const policies = this.db.prepare('SELECT * FROM attendance_company_settings WHERE company_id = ? ORDER BY effective_month DESC')
      .all(companyId);
    const terms = new Map(details.map(({ employee }) => [employee.person_id, []]));
    for (const row of this.db.prepare('SELECT * FROM attendance_terms WHERE company_id = ? ORDER BY effective_month DESC').all(companyId)) {
      const policy = policies.find(({ effective_month }) => effective_month <= row.effective_month) ?? defaultSettings;
      terms.get(row.person_id).push(publicTerms(row, publicSettings(policy)));
    }
    return {
      company, month, from, to, payroll_cycle_days: payrollCycleDays, settings, selected_person_id: selected,
      days: details.find(({ employee }) => employee.person_id === selected)?.days ?? [],
      employees: details.map(({ employee, summary, payrollPeriods }) => ({
        ...employee, summary: presentSummary(summary), payroll_periods: payrollPeriods, salary_terms: terms.get(employee.person_id),
      })),
      totals: presentSummary(sumSummaries(details.map(({ summary }) => summary))),
      person_options: permissions.has('attendance:edit') ? this.db.prepare(`SELECT id, name FROM people p
        WHERE NOT EXISTS (SELECT 1 FROM attendance_employees e WHERE e.company_id = ? AND e.person_id = p.id)
        ORDER BY name, id`).all(companyId) : [],
    };
  }

  saveEmployee(companyId, payload, actor, permissions, personId = null) {
    requireAttendance(permissions, 'edit');
    objectBody(payload);
    const month = reportMonth(payload.effective_month);
    return this.store.transaction(() => {
      this.requireCompany(companyId);
      const prior = personId ? this.requireEmployee(companyId, personId, month) : null;
      personId ??= payload.person_id;
      if (typeof personId !== 'string' || !this.db.prepare('SELECT 1 FROM people WHERE id = ?').get(personId)) {
        throw new DomainError('اختر شخصًا مسجلًا.', 400, { person_id: 'اختر شخصًا مسجلًا.' });
      }
      if (!prior && this.db.prepare('SELECT 1 FROM attendance_employees WHERE company_id = ? AND person_id = ?')
        .get(companyId, personId)) throw new DomainError('هذا الشخص مضاف إلى الشركة بالفعل.', 409);
      const rawCode = Object.hasOwn(payload, 'employee_code') ? payload.employee_code : prior?.employee_code;
      const employeeCode = typeof rawCode === 'string' ? normalize(rawCode) : '';
      if (!employeeCode || employeeCode.length > 60 || /[\u0000-\u001f\u007f]/.test(employeeCode)) {
        throw new DomainError('أدخل الرقم الوظيفي حتى 60 حرفًا.', 400, { employee_code: 'أدخل الرقم الوظيفي.' });
      }
      const normalizedCode = codeKey(employeeCode);
      const duplicateCode = this.db.prepare('SELECT 1 FROM attendance_employees WHERE company_id = ? AND code_key = ? AND person_id <> ?')
        .get(companyId, normalizedCode, personId);
      if (duplicateCode) throw new DomainError('الرقم الوظيفي مستخدم في هذه الشركة.', 409, { employee_code: 'اختر رقمًا وظيفيًا آخر.' });
      const fingerprintCode = Object.hasOwn(payload, 'fingerprint_code') ? fingerprintNumber(payload.fingerprint_code) : prior?.fingerprint_code ?? null;
      const fingerprintKey = fingerprintCode === null ? null : codeKey(fingerprintCode);
      if (fingerprintKey && this.db.prepare(`SELECT 1 FROM attendance_employees
        WHERE company_id = ? AND fingerprint_key = ? AND person_id <> ?`).get(companyId, fingerprintKey, personId)) {
        throw new DomainError('رقم البصمة مستخدم في هذه الشركة.', 409, { fingerprint_code: 'اختر رقم بصمة آخر.' });
      }
      const terms = readTerms(payload, prior ?? emptyTerms);
      const termChanges = termColumns.filter((field) => prior && terms[field] !== prior[field]);
      const firstTerms = !prior?.effective_month;
      const newPeriod = Object.hasOwn(payload, 'effective_month') && prior?.effective_month !== month &&
        termInputs.some((field) => Object.hasOwn(payload, field));
      const changedFields = [];
      const codeChanged = employeeCode !== prior?.employee_code;
      const fingerprintChanged = fingerprintCode !== (prior?.fingerprint_code ?? null);
      if (!prior) {
        this.db.prepare(`INSERT INTO attendance_employees
          (company_id, person_id, employee_code, code_key, fingerprint_code, fingerprint_key) VALUES (?, ?, ?, ?, ?, ?)`)
          .run(companyId, personId, employeeCode, normalizedCode, fingerprintCode, fingerprintKey);
        changedFields.push('person_id');
      } else if (codeChanged || fingerprintChanged) {
        this.db.prepare(`UPDATE attendance_employees SET employee_code = ?, code_key = ?, fingerprint_code = ?, fingerprint_key = ?
          WHERE company_id = ? AND person_id = ?`).run(employeeCode, normalizedCode, fingerprintCode, fingerprintKey, companyId, personId);
      }
      if (codeChanged) changedFields.push('employee_code');
      if (fingerprintChanged) changedFields.push('fingerprint_code');
      if (firstTerms || newPeriod || termChanges.length) {
        this.db.prepare(`INSERT INTO attendance_terms (company_id, person_id, effective_month, ${termColumns.join(', ')})
          VALUES (?, ?, ?, ${termColumns.map(() => '?').join(', ')}) ON CONFLICT(company_id, person_id, effective_month)
          DO UPDATE SET ${termColumns.map((field) => `${field} = excluded.${field}`).join(', ')}`)
          .run(companyId, personId, month, ...termColumns.map((field) => terms[field]));
        changedFields.push('effective_month', ...(firstTerms ? termColumns : termChanges));
      }
      if (changedFields.length) this.audit(prior ? 'update' : 'create', companyId, personId, null, actor, changedFields);
      if (!permissions.has('attendance:view')) return { person_id: personId };
      return publicEmployee(this.requireEmployee(companyId, personId, month), publicSettings(this.settingsRow(companyId, month)));
    });
  }

  deleteEmployee(companyId, personId, actor, permissions) {
    requireAttendance(permissions, 'edit');
    return this.store.transaction(() => {
      this.requireCompany(companyId);
      this.store.trash?.capture('attendance_employees', actor, personId, { parentId: companyId });
      const result = this.db.prepare('DELETE FROM attendance_employees WHERE company_id = ? AND person_id = ?').run(companyId, personId);
      if (!result.changes) throw new DomainError('الموظف غير مسجل في هذه الشركة.', 404);
      this.audit('delete', companyId, personId, null, actor, ['employment', 'terms', 'days']);
    });
  }

  deleteSalaryTerm(companyId, personId, month, actor, permissions) {
    requireAttendance(permissions, 'edit');
    if (typeof month !== 'string' || !monthPattern.test(month)) throw new DomainError('اختر شهرًا صحيحًا.');
    return this.store.transaction(() => {
      this.requireCompany(companyId);
      this.requireEmployee(companyId, personId, month);
      this.store.trash?.capture('attendance_terms', actor, personId, { parentId: companyId, date: month });
      const result = this.db.prepare('DELETE FROM attendance_terms WHERE company_id = ? AND person_id = ? AND effective_month = ?')
        .run(companyId, personId, month);
      if (!result.changes) throw new DomainError('إعدادات الراتب لهذا الشهر غير موجودة.', 404);
      this.audit('delete', companyId, personId, month, actor, ['terms']);
    });
  }

  writeDay(companyId, personId, date, payload, actor) {
    const prior = this.db.prepare(`SELECT ${dayColumns.join(', ')} FROM attendance_days
      WHERE company_id = ? AND person_id = ? AND date = ?`)
      .get(companyId, personId, date);
    const row = readDay(payload, prior);
    const changed = dayColumns.filter((field) => !prior || row[field] !== prior[field]);
    const event = changed.length ? (prior ? 'update' : 'create') : null;
    if (event) {
      this.db.prepare(`INSERT INTO attendance_days (company_id, person_id, date, ${dayColumns.join(', ')})
        VALUES (?, ?, ?, ${dayColumns.map(() => '?').join(', ')}) ON CONFLICT(company_id, person_id, date)
        DO UPDATE SET ${dayColumns.map((field) => `${field} = excluded.${field}`).join(', ')}`)
        .run(companyId, personId, date, ...dayColumns.map((field) => row[field]));
      if (actor) this.audit(event, companyId, personId, date, actor, changed);
    }
    return { row, event };
  }

  saveDay(companyId, personId, date, payload, actor, permissions) {
    requireAttendance(permissions, 'edit');
    if (!isDate(date)) throw new DomainError('اختر تاريخًا صحيحًا.');
    return this.store.transaction(() => {
      this.requireCompany(companyId);
      const month = date.slice(0, 7);
      const employee = this.requireEmployee(companyId, personId, month);
      const { row } = this.writeDay(companyId, personId, date, payload, actor);
      if (!permissions.has('attendance:view')) return { person_id: personId, date };
      const terms = publicTerms(employee, publicSettings(this.settingsRow(companyId, month)));
      return presentDay(row, { ...terms, salary_cents: employee.salary_cents }, date, terms.effective_payroll_days);
    });
  }

  saveDays(companyId, personId, payload, actor, permissions) {
    requireAttendance(permissions, 'edit');
    objectBody(payload);
    const { days } = payload;
    if (!Array.isArray(days) || !days.length || days.length > attendanceRangeDays) {
      throw new DomainError(`أرسل من يوم إلى ${attendanceRangeDays} يومًا.`);
    }
    const dates = new Set();
    return this.store.transaction(() => {
      this.requireCompany(companyId);
      this.requireEmployee(companyId, personId, riyadhDay().slice(0, 7));
      for (const day of days) {
        objectBody(day);
        if (!isDate(day.date) || dates.has(day.date)) throw new DomainError('تأكد من صحة التواريخ وعدم تكرارها.');
        dates.add(day.date);
        try {
          this.writeDay(companyId, personId, day.date, day, actor);
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          throw new DomainError(`${day.date} · ${error.message}`, error.status, error.fields);
        }
      }
      return { updated: days.length };
    });
  }

  deleteDay(companyId, personId, date, actor, permissions) {
    requireAttendance(permissions, 'edit');
    if (!isDate(date)) throw new DomainError('اختر تاريخًا صحيحًا.');
    return this.store.transaction(() => {
      this.requireCompany(companyId);
      this.store.trash?.capture('attendance_days', actor, personId, { parentId: companyId, date });
      const result = this.db.prepare('DELETE FROM attendance_days WHERE company_id = ? AND person_id = ? AND date = ?')
        .run(companyId, personId, date);
      if (!result.changes) throw new DomainError('سجل اليوم غير موجود.', 404);
      this.audit('delete', companyId, personId, date, actor, []);
    });
  }

  importFile(companyId, bytes, actor, permissions, personId = null) {
    requireAttendance(permissions, 'edit');
    this.requireCompany(companyId);
    const parsed = parseImport(bytes, personId);
    return this.store.transaction(() => {
      this.requireCompany(companyId);
      const staff = this.db.prepare(`SELECT e.person_id, e.code_key, e.fingerprint_key, p.name FROM attendance_employees e
        JOIN people p ON p.id = e.person_id WHERE e.company_id = ?`).all(companyId);
      const target = personId && staff.find((person) => person.person_id === personId);
      if (personId && !target) throw new DomainError('الموظف غير مسجل في هذه الشركة.', 404);
      const codes = new Map(staff.map((person) => [person.code_key, person]));
      const names = new Map();
      for (const person of staff) {
        const key = codeKey(person.name);
        names.set(key, names.has(key) ? null : person);
      }
      const { keys, rows, date1904, period } = parsed.biometric ? parseBiometricImport(parsed.biometric, staff, target, names) : parsed;
      const mistakes = {};
      const seen = new Set();
      const counts = { imported: 0, created: 0, updated: 0, unchanged: 0 };
      let rejected = 0;
      for (const { cells, number, employee: matchedEmployee } of rows) {
        try {
          const { employee_code: code, name, date, ...day } = importDay(cells, keys, date1904);
          const employee = matchedEmployee ?? (codeKey(code) ? codes.get(codeKey(code)) : codeKey(name) ? names.get(codeKey(name)) : target);
          if (!employee || (target && employee.person_id !== target.person_id)) {
            throw new DomainError('تعذّر مطابقة الموظف مع نطاق الاستيراد. تحقق من الاسم أو الرقم الوظيفي.');
          }
          if (!isDate(date)) throw new DomainError('أدخل تاريخًا صالحًا.');
          if (Object.keys(day).length === 0) throw new DomainError('أدخل حالة الحضور أو وقتًا أو بيانات للدوام.');
          const identity = `${employee.person_id}/${date}`;
          if (seen.has(identity)) throw new DomainError('يتكرر سجل الموظف في هذا اليوم داخل الملف.');
          seen.add(identity);
          const { event } = this.writeDay(companyId, employee.person_id, date, day, null);
          counts.imported++;
          counts[event === 'create' ? 'created' : (event === 'update' ? 'updated' : 'unchanged')]++;
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          if (++rejected <= 25) mistakes[`row_${number}`] = `الصف ${number} · ${error.fields ? Object.values(error.fields).join(' ') : error.message}`;
        }
      }
      if (rejected) throw new DomainError(`تعذّر استيراد الملف بسبب ${rejected} صف به أخطاء.`, 400, mistakes);
      if (counts.created || counts.updated) this.audit('import', companyId, null, null, actor, ['days']);
      return { ...counts, ...period };
    });
  }

  template(companyId, permissions, personId = null, format = null) {
    if (permissions.has('attendance:edit')) requireAttendance(permissions, 'edit');
    else requireAttendance(permissions, 'view');
    this.requireCompany(companyId);
    if (personId) {
      this.requireEmployee(companyId, personId, riyadhDay().slice(0, 7));
      return workbook('قالب جهاز البصمة.xlsx', [{ name: 'Sheet 1', columns: biometricColumns, rows: [], filter: false }]);
    }
    if (format === 'biometric') {
      const columns = [...biometricColumns, { label: 'الرقم الوظيفي', width: 18, format: 'text' }];
      return workbook('قالب جهاز البصمة لجميع الموظفين.xlsx', [{ name: 'Sheet 1', columns, rows: [], filter: false }]);
    }
    const employees = this.db.prepare(`${attendanceSelect} ORDER BY p.name, e.employee_code`)
      .all(riyadhDay().slice(0, 7), companyId);
    return workbook('نموذج استيراد الحضور.xlsx', [
      { name: 'سجل الحضور', columns: columns(importColumns), rows: [] },
      { name: 'الأرقام الوظيفية', columns: columns(summaryColumns.slice(0, 2)), rows: employees.map((employee) => [employee.employee_code, employee.name]) },
      { name: 'حالات الحضور', columns: [{ label: 'الحالة', width: 29 }], rows: Object.values(statuses).map((label) => [label]) },
    ]);
  }

  exportReport(companyId, query, permissions) {
    requireAttendance(permissions, 'view');
    const { company, period, selected, details } = this.periodData(companyId, query, true);
    const totals = presentSummary(sumSummaries(details.map(({ summary }) => summary)));
    const cover = { name: 'الفترة', filter: false,
      columns: [{ label: 'الشركة', width: 39 }, ...(period.fullMonth
        ? [{ label: 'الشهر' }] : [{ label: 'من تاريخ' }, { label: 'إلى تاريخ' }])],
      rows: [[company.name, ...(period.fullMonth ? [period.month] : [period.from, period.to])]],
    };
    if (period.payrollCycleDays) {
      cover.columns.push({ label: 'أيام دورة الرواتب الشهرية', width: 25 });
      cover.rows[0].push(period.payrollCycleDays);
    }
    const summarySpec = period.fullMonth ? summaryColumns : summaryColumns.map(([key, label, width]) => [
      key, key === 'gross' ? 'إجمالي الراتب للفترة (ر.س)' : key === 'net' ? 'صافي الفترة (ر.س)' : label, width,
    ]);
    const summary = {
      name: 'الرواتب والخصومات',
      columns: columns(summarySpec),
      rows: details.map(({ employee, summary: values }) => sheetRow(summarySpec, {
        ...employee, ...presentSummary(values), overtime_note: attendanceOvertimeNote(values.overtime_minutes),
      })),
      total: selected ? null : sheetRow(summarySpec, {
        name: 'إجمالي الشركة', ...totals, overtime_note: attendanceOvertimeNote(totals.overtime_minutes),
      }),
    };
    const days = {
      name: 'سجل الحضور',
      columns: columns(detailColumns),
      rows: details.flatMap(({ employee, days: logs }) => logs.map((day) =>
        sheetRow(detailColumns, { ...employee, ...day, status: statuses[day.status] }))),
    };
    return workbook(`حضور ورواتب - ${selected ? details[0].employee.name : company.name} - ${period.label}.xlsx`, [summary, days, cover]);
  }

  pdfReport(companyId, query, permissions) {
    requireAttendance(permissions, 'view');
    const { company, period, selected, details } = this.periodData(companyId, query, true);
    const totals = presentSummary(sumSummaries(details.map(({ summary }) => summary)));
    return attendancePdfModel(company, period, details.map((entry) => ({
      ...entry, summary: presentSummary(entry.summary),
    })), selected, totals, statuses);
  }

  audit(event, companyId, personId, date, actor, changed) {
    this.db.prepare(`INSERT INTO attendance_events (event_type, company_id, person_id, date, record_id, actor, changed_fields, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(event, companyId, personId, date, personId ?? companyId, actor, JSON.stringify(changed), new Date().toISOString());
  }

  listAudit(permissions, { unlimited = false } = {}) {
    if (!permissions.has('users:admin') || !permissions.has('owners:view') || !permissions.has('attendance:view')) return [];
    return this.db.prepare(`SELECT * FROM attendance_events ORDER BY id DESC${unlimited ? '' : ' LIMIT 250'}`).all()
      .map((row) => ({ ...row, kind: 'attendance', changed_fields: JSON.parse(row.changed_fields) }));
  }
}
