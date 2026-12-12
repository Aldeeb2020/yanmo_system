import { formatHijri } from '../../shared/calendars.mjs';
import { hijriReportRange, reportTimestamp } from '../../reports/dates.mjs';

const amounts = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const totalLateLabel = 'إجمالي التأخير بعد السماح (د)';

function money(value) {
  return value == null ? 'غير محدد' : amounts.format(value);
}

export function attendanceOvertimeNote(minutes) {
  if (!minutes) return '';
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  const duration = hours ? `${hours} س ${remainder} د` : `${remainder} د`;
  return `إجمالي الوقت الإضافي بعد الدوام ${duration}`;
}

function table(title, labels, rows, weights = [], maxLines) {
  const columns = labels.map((label, index) => ({ label, weight: weights[index] ?? 1 }));
  return { title, columns, rows, maxLines };
}

function payRow(summary) {
  return [summary.gross, summary.automatic_deduction, summary.manual_deduction,
    summary.override_adjustment, summary.deduction, summary.net].map(money);
}

function periodLabel(period) {
  const cycle = period.payrollCycleDays ? `دورة رواتب شهرية (${period.payrollCycleDays} يومًا)` : '';
  return [period.label, hijriReportRange(period.from, period.to), cycle].filter(Boolean).join(' · ');
}

function employeeSection({ employee, summary, days }, companyName, period, statusLabels) {
  const rows = days.map((day) => [
    day.date, formatHijri(day.date).replace(/ هـ$/, ''), day.weekday_name,
    day.incomplete ? 'حضور ناقص' : statusLabels[day.status],
    day.actual_in, day.actual_out,
    day.worked_minutes, day.late_minutes, day.chargeable_late_minutes, day.early_minutes,
    money(day.deduction), day.notes,
  ]);
  const summaryLabels = ['حضور', 'غياب', 'مدفوعة', 'دون أجر', 'راحة', 'غير مسجل', 'حضور ناقص', totalLateLabel];
  const summaryValues = [summary.work_days, summary.absent_days, summary.paid_leave_days, summary.unpaid_leave_days,
    summary.off_days, summary.unrecorded_days, summary.incomplete_days, summary.late_after_grace_minutes];
  if (period.fullMonth) {
    summaryLabels.push('السماح (د)');
    summaryValues.push(employee.grace_minutes);
  }
  const summaryTitle = ['ملخص الدوام', attendanceOvertimeNote(summary.overtime_minutes)].filter(Boolean).join(' · ');
  return {
    title: 'تقرير حضور وانصراف الموظف',
    subtitle: `${periodLabel(period)} · ${employee.name} · رقم ${employee.employee_code} · ${companyName}`,
    tables: [
      table(period.fullMonth ? 'الراتب والخصومات بالريال' : 'راتب الفترة وخصوماتها بالريال',
        ['الراتب الإجمالي', 'الخصم التلقائي', 'خصم إضافي', 'فرق التعديل', 'إجمالي الخصم', 'صافي الراتب'], [payRow(summary)]),
      table(summaryTitle, summaryLabels, [summaryValues], [1, 1, 1, 1, 1, 1, 1, 2.05]),
      table(period.fullMonth ? 'سجل أيام الشهر بالدقائق' : 'سجل أيام الفترة بالدقائق',
        ['التاريخ', 'التاريخ الهجري', 'اليوم الأسبوعي', 'الحالة', 'حضور فعلي', 'خروج فعلي', 'العمل', 'التأخير',
          'يُخصم', 'خروج مبكر', 'الخصم', 'ملاحظات'], rows,
        [50, 59, 45, 48, 39, 39, 31, 37, 32, 43, 49, 55], 1),
    ],
  };
}

export function attendancePdfModel(company, period, entries, selected, totals, statusLabels) {
  const sections = entries.map((entry) => employeeSection(entry, company.name, period, statusLabels));
  if (!selected) {
    const rows = entries.map(({ employee, summary }) =>
      [employee.name, employee.employee_code, summary.work_days, summary.absent_days, summary.late_after_grace_minutes,
        ...payRow(summary)]);
    rows.push(['إجمالي الشركة', '', totals.work_days, totals.absent_days, totals.late_after_grace_minutes, ...payRow(totals)]);
    const payTitle = period.fullMonth ? 'ملخص الرواتب والخصومات بالريال' : 'ملخص رواتب الفترة وخصوماتها بالريال';
    const summaryTitle = [payTitle, attendanceOvertimeNote(totals.overtime_minutes)].filter(Boolean).join(' · ');
    sections.unshift({
      title: 'تقرير حضور ورواتب الشركة',
      subtitle: `${company.name} · ${periodLabel(period)} · عدد الموظفين ${totals.employee_count}`,
      tables: [table(summaryTitle,
        ['الموظف', 'الرقم الوظيفي', 'حضور', 'غياب', totalLateLabel,
          'الراتب الإجمالي', 'الخصم التلقائي', 'خصم إضافي', 'فرق التعديل', 'إجمالي الخصم', 'الصافي'], rows,
        [2.0, 1.3, .8, .8, 1.6, 1.2, 1.05, 1, 1, 1.1, 1.2])],
    });
  }
  const [{ title, subtitle }] = sections;
  return {
    title, subtitle, compact: true, sections, generatedAt: reportTimestamp(),
    filename: `حضور ورواتب - ${selected ? entries[0].employee.name : company.name} - ${period.label}.pdf`,
  };
}
