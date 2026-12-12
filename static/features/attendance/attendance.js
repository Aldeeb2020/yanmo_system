import { pdfReportLink } from '/company-documents.js';
import { formatHijri, formatHijriMonthRange } from '/calendars.js';

const statuses = [
  ['work', 'حضور'], ['paid_leave', 'إجازة مدفوعة'], ['unpaid_leave', 'إجازة غير مدفوعة'],
  ['absent', 'غياب'], ['off', 'راحة'], ['unrecorded', 'غير مسجل'],
];
const weekdays = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const defaultPayrollDays = 30;
const headingSymbols = ['calendar', 'clock', 'file'];
const currency = new Intl.NumberFormat('ar-SA-u-nu-latn', {
  style: 'currency', currency: 'SAR', currencyDisplay: 'symbol',
});
const count = new Intl.NumberFormat('ar-SA-u-nu-latn');
const calendarMonth = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  month: 'long', year: 'numeric', timeZone: 'UTC',
});
const tileDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  day: 'numeric', month: 'short', timeZone: 'UTC',
});
const calendarDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
});
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', dateStyle: 'short' });
const calendarStates = {
  present: 'حضور', incomplete: 'بصمة ناقصة', absent: 'غياب',
  leave: 'إجازة', off: 'راحة', unrecorded: 'غير مسجل',
};

function payrollMonthLabel(month) {
  const gregorian = calendarMonth.format(new Date(`${month}-01T00:00:00Z`));
  return [gregorian, formatHijriMonthRange(month)].filter(Boolean).join(' · ');
}

function pathFor(company) {
  return `/api/owners/${encodeURIComponent(company)}/attendance`;
}

function employeePath(company, person) {
  return `${pathFor(company)}/employees${person ? '/' + encodeURIComponent(person) : ''}`;
}

function profileRoute(company, person) {
  return `attendance/${encodeURIComponent(company)}/${encodeURIComponent(person)}`;
}

function money(value) {
  return value == null ? '—' : currency.format(value);
}

function minutes(value) {
  if (value == null) return '—';
  const hours = Math.floor(value / 60);
  const remainder = value % 60;
  return hours ? `${count.format(hours)} س ${count.format(remainder)} د` : `${count.format(remainder)} د`;
}

function overtimeNote(summary) {
  return summary.overtime_minutes > 0
    ? `<p class="attendance-overtime-note">إجمالي الوقت الإضافي بعد الدوام <bdi>${minutes(summary.overtime_minutes)}</bdi></p>` : '';
}

function option(context, value, label, selected) {
  return `<option value="${context.escape(value)}"${value === selected ? ' selected' : ''}>${context.escape(label)}</option>`;
}

function table(columns, body, name) {
  return `<div class="attendance-scroll" tabindex="0" role="region" aria-label="${name}">
    <table class="attendance-table"><thead><tr>${columns.map((column) => `<th scope="col">${column}</th>`).join('')}</tr></thead>
      <tbody>${body}</tbody>
    </table></div>`;
}

function action(context, label, symbol, attribute, style = 'record-text-button') {
  return `<button type="button" class="${style}" ${attribute}>${context.icon(symbol, 16)}${label}</button>`;
}

function download(context, label, url) {
  return `<a class="button secondary" href="${context.escape(url)}" download>${context.icon('download', 17)}${label}</a>`;
}

function range(from, to, separator = '–') {
  return `<bdi dir="ltr">${from || '—'} ${separator} ${to || '—'}</bdi>`;
}

function companySelector(context, companies, selected) {
  return `<label>الشركة<select name="company" data-attendance-company>
    ${option(context, '', 'اختر شركة', selected)}
    ${companies.map((company) => option(context, company.id, company.name, selected)).join('')}
  </select></label>`;
}

function overview(items, label) {
  return `<dl class="attendance-overview" aria-label="${label}">${items.map(([title, value, tone]) =>
    `<div class="attendance-stat${tone ? ` attendance-stat-${tone}` : ''}"><dt>${title}</dt><dd><bdi>${value}</bdi></dd></div>`).join('')}</dl>`;
}

function payrollStats(summary) {
  return [
    ['إجمالي الأجر للفترة', money(summary.gross)],
    ['إجمالي الخصم', money(summary.deduction)],
    ['صافي الفترة', money(summary.net), summary.net == null ? '' : summary.net < 0 ? 'negative' : 'net'],
  ];
}

function lateAfterGraceStat(summary) {
  return ['إجمالي التأخير بعد السماح', minutes(summary.late_after_grace_minutes)];
}

function actionsMenu(context, label, symbol, content) {
  return `<details class="attendance-menu"><summary class="button secondary">${context.icon(symbol, 17)}${label}${context.icon('chevronDown', 15)}</summary>
    <div class="attendance-menu-content">${content}</div></details>`;
}

function profileNavigation(context, company, employees, person) {
  if (employees.length < 2) return '';
  const index = employees.findIndex((employee) => employee.person_id === person.person_id);
  const profileStep = (neighbor, label, icon) => {
    const content = `${context.icon(icon, 16)}${label}`;
    return neighbor
      ? `<a class="button secondary" href="#${profileRoute(company, neighbor.person_id)}" aria-label="${label}، ${context.escape(neighbor.name)}">${content}</a>`
      : `<button type="button" class="button secondary" disabled>${content}</button>`;
  };
  return `<nav class="attendance-profile-nav" aria-label="التنقل بين ملفات الموظفين">
    ${action(context, 'بحث عن موظف', 'search', 'data-pick-employee', 'button secondary attendance-profile-picker')}
    <div class="attendance-profile-steps">${profileStep(employees[index - 1], 'السابق', 'chevronRight')}
      ${profileStep(employees[index + 1], 'التالي', 'chevronLeft')}</div>
  </nav>`;
}

function searchProfiles(context, company, employees, selectedPerson) {
  const node = context.dialog('اختيار ملف موظف', `<label class="attendance-profile-search">${context.icon('search', 18)}
    <input type="search" placeholder="الاسم أو الرقم الوظيفي" aria-label="اسم الموظف أو رقمه الوظيفي" autofocus></label>
    <div class="attendance-profile-results"></div>`);
  const input = node.querySelector('input');
  const results = node.querySelector('.attendance-profile-results');
  const normalize = (value) => value.normalize('NFKC').toLowerCase().replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا').replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16));
  const entries = employees.map((employee) => ({ employee, text: normalize(`${employee.name} ${employee.employee_code}`) }));
  const showMatches = () => {
    const words = normalize(input.value).trim().split(/\s+/);
    const matches = entries.filter(({ text }) => words.every((word) => text.includes(word)));
    results.innerHTML = matches.map(({ employee }) => `
      <a class="quick-row attendance-profile-option" data-profile href="#${profileRoute(company, employee.person_id)}"${employee.person_id === selectedPerson ? ' aria-current="page"' : ''}>
        <span class="list-icon">${context.icon('user', 18)}</span>
        <span><strong><bdi>${context.escape(employee.name)}</bdi></strong><small><bdi>${context.escape(employee.employee_code)}</bdi></small></span>
        ${context.icon('chevronLeft', 17)}</a>`).join('') || '<p class="muted" role="status">لا يوجد موظف مطابق.</p>';
  };
  input.addEventListener('input', showMatches);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) results.querySelector('[data-profile]')?.click();
  });
  results.addEventListener('click', (event) => {
    if (event.target.closest('[data-profile]') && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) node.close();
  });
  showMatches();
}

function profileTabs(tabs, selectedTab) {
  const buttons = tabs.map(([id, label]) => {
    const selected = id === selectedTab;
    return `<button type="button" class="attendance-profile-tab" role="tab" id="attendance-tab-${id}"
      aria-controls="attendance-panel-${id}" aria-selected="${selected}" tabindex="${selected ? 0 : -1}"
      data-profile-tab="${id}">${label}</button>`;
  }).join('');
  const panels = tabs.map(([id, , content]) => `<div class="attendance-profile-tab-panel" role="tabpanel"
    id="attendance-panel-${id}" aria-labelledby="attendance-tab-${id}" tabindex="0"${id === selectedTab ? '' : ' hidden'}>${content}</div>`).join('');
  return `<div class="attendance-profile-tabs" role="tablist" aria-label="أقسام ملف الموظف">${buttons}</div>${panels}`;
}

function bindProfileTabs(profile, state) {
  const tabList = profile.querySelector('[role="tablist"]');
  const tabs = [...tabList.querySelectorAll('[role="tab"]')];
  const panels = new Map([...profile.querySelectorAll('[role="tabpanel"]')].map((panel) => [panel.id, panel]));
  const select = (tab) => {
    state.tab = tab.dataset.profileTab;
    for (const button of tabs) {
      const active = button === tab;
      button.setAttribute('aria-selected', String(active));
      button.tabIndex = active ? 0 : -1;
      panels.get(button.getAttribute('aria-controls')).hidden = !active;
    }
  };
  tabList.addEventListener('click', (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (tab) select(tab);
  });
  tabList.addEventListener('keydown', (event) => {
    const current = tabs.indexOf(event.target);
    if (current < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    let next;
    if (event.key === 'Home') next = tabs[0];
    else if (event.key === 'End') next = tabs.at(-1);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const rtl = tabList.ownerDocument.defaultView.getComputedStyle(tabList).direction === 'rtl';
      const offset = (event.key === 'ArrowLeft') === rtl ? 1 : -1;
      next = tabs[(current + offset + tabs.length) % tabs.length];
    }
    if (!next) return;
    event.preventDefault();
    select(next);
    next.focus();
  });
}

function dayTone(day) {
  if (day.status === 'work') return day.actual_in && day.actual_out ? 'present' : 'incomplete';
  if (day.status === 'paid_leave' || day.status === 'unpaid_leave') return 'leave';
  return day.status;
}

function calendarTile(context, day, selected, today, draft, crossesMonths) {
  const { date, actual_in, actual_out } = day;
  const timestamp = new Date(`${date}T00:00:00Z`);
  const tone = dayTone(day);
  const dateLabel = crossesMonths ? tileDate.format(timestamp) : count.format(timestamp.getUTCDate());
  const dayLabel = weekdays[timestamp.getUTCDay()];
  const hijri = formatHijri(date);
  const title = [calendarDate.format(timestamp), hijri].filter(Boolean).join('، ');
  const label = `${title}، ${calendarStates[tone]}، حضور ${actual_in || 'غير مسجل'}، انصراف ${actual_out || 'غير مسجل'}${draft ? '، تعديل بانتظار الحفظ' : ''}`;
  return `<button type="button" class="attendance-calendar-day" data-attendance-date="${date}" data-tone="${tone}"
    aria-label="${context.escape(label)}" aria-pressed="${selected}" aria-controls="attendance-day-editor"${date === today ? ' aria-current="date"' : ''}${draft ? ' data-draft' : ''}>
    <span class="attendance-calendar-date${crossesMonths ? ' attendance-calendar-date-range' : ''}"><time datetime="${date}">${dateLabel}</time><small>${dayLabel}</small>
      ${hijri ? `<small class="attendance-calendar-hijri">${context.escape(hijri)}</small>` : ''}</span>
    <span class="attendance-calendar-times"><span><small>حضور</small><bdi dir="ltr">${context.escape(actual_in || '—')}</bdi></span>
      <span><small>انصراف</small><bdi dir="ltr">${context.escape(actual_out || '—')}</bdi></span></span>
    <span class="attendance-calendar-state">${calendarStates[tone]}</span></button>`;
}

function attendanceCalendar(context, days, period, state, today, editable) {
  const { from, to, crossesMonths } = period;
  const legend = Object.entries(calendarStates).map(([tone, label]) =>
    `<li class="attendance-legend-item" data-tone="${tone}">${label}</li>`).join('');
  const tiles = days.map((day) => {
    const draft = state.drafts.get(day.date);
    return `<li class="attendance-calendar-cell">${calendarTile(context, { ...day, ...draft }, state.date === day.date, today, draft, crossesMonths)}</li>`;
  }).join('');
  const start = context.escape(context.formatDate(from));
  const end = context.escape(context.formatDate(to));
  const dates = `<time datetime="${from}">${start}</time>${from === to ? '' : ` إلى <time datetime="${to}">${end}</time>`}`;
  return `<section class="attendance-calendar" data-attendance-calendar aria-labelledby="attendance-calendar-title">
    <div class="attendance-calendar-header"><div><h3 id="attendance-calendar-title">تقويم الحضور والانصراف</h3>
      <p>${dates} · ${editable ? 'اختر يومًا لتسجيل البصمة أو تعديلها' : 'اختر يومًا لعرض تفاصيله'}</p></div></div>
    <ul class="attendance-calendar-legend" aria-label="حالات الحضور">${legend}</ul>
    <ol class="attendance-calendar-grid" aria-label="أيام الفترة">${tiles}</ol>
    <div id="attendance-day-editor" class="attendance-day-editor" data-attendance-day-editor>
      ${dayEditor(context, days, state, editable)}
    </div></section>`;
}

function dayEditor(context, days, state, editable) {
  const index = days.findIndex((day) => day.date === state.date);
  const original = days[index];
  if (!original) return '';
  const draft = state.drafts.get(original.date);
  const day = { ...original, ...draft };
  const status = dayTone(day) === 'incomplete' ? calendarStates.incomplete : statuses.find(([value]) => value === day.status)?.[1];
  const dateLabel = calendarDate.format(new Date(`${day.date}T00:00:00Z`));
  const hijri = formatHijri(day.date);
  const heading = `<div class="attendance-day-editor-heading"><h4 tabindex="-1" data-attendance-day-heading>${dateLabel}
    ${hijri ? `<small class="attendance-day-hijri">${context.escape(hijri)}</small>` : ''}</h4>
    <div class="attendance-day-navigation">
      <button type="button" class="icon-button" data-attendance-step="${days[index - 1]?.date || ''}" aria-label="اليوم السابق"${index === 0 ? ' disabled' : ''}>${context.icon('chevronRight', 18)}</button>
      ${action(context, 'التقويم', 'calendar', 'data-attendance-return')}
      <button type="button" class="icon-button" data-attendance-step="${days[index + 1]?.date || ''}" aria-label="اليوم التالي"${index === days.length - 1 ? ' disabled' : ''}>${context.icon('chevronLeft', 18)}</button>
    </div></div>`;
  const results = [
    ['مدة العمل', original.actual_in && original.actual_out ? minutes(original.worked_minutes) : '—'],
    ['الخصم المحفوظ', original.recorded ? money(original.deduction) : '—'],
  ];
  if (original.late_minutes) {
    results.push(['تأخير الوصول', minutes(original.late_minutes)],
      ['السماح المطبق', minutes(original.grace_minutes)],
      ['التأخير بعد السماح', minutes(original.late_after_grace_minutes)]);
    if (original.chargeable_late_minutes !== original.late_after_grace_minutes) {
      results.push(['التأخير المحتسب للخصم', minutes(original.chargeable_late_minutes)]);
    }
  }
  if (!editable) {
    return `${heading}${overview([
      ['الحالة', status], ['الحضور', context.escape(day.actual_in || '—')],
      ['الانصراف', context.escape(day.actual_out || '—')], ...results,
    ], 'تفاصيل اليوم')}${day.notes ? `<p class="attendance-day-note">${context.escape(day.notes)}</p>` : ''}`;
  }
  return `${heading}<form data-attendance-days>
    <div class="attendance-day-fields">
      ${field(context, 'وقت الحضور', 'actual_in', 'time', day.actual_in, 'dir="ltr"')}
      ${field(context, 'وقت الانصراف', 'actual_out', 'time', day.actual_out, 'dir="ltr"')}
      <label>حالة اليوم<select name="status">${statuses.map(([key, title]) => option(context, key, title, day.status)).join('')}</select></label>
    </div>
    <details class="attendance-day-extra"><summary>الخصم والملاحظات</summary>
      ${overview(results, 'المدة والخصم')}
      <div class="attendance-form-grid">
        ${field(context, 'خصم إضافي (ريال)', 'manual_deduction', 'number', day.manual_deduction || '', 'min="0" step="0.01" dir="ltr"')}
        ${field(context, 'إجمالي خصم مخصص (ريال)', 'deduction_override', 'number', day.deduction_override, 'min="0" step="0.01" dir="ltr"')}
      </div>
      <label>ملاحظات<textarea name="notes" rows="2" maxlength="1000">${context.escape(day.notes)}</textarea></label>
    </details>
    <div class="attendance-editor-actions">
      <button type="submit" class="button primary"${draft ? '' : ' disabled'}>حفظ تعديلات الحضور</button>
      <span class="attendance-draft" data-attendance-changes role="status"></span>
      ${original.recorded ? action(context, 'حذف سجل اليوم', 'trash', 'data-delete-day', 'record-text-button record-delete') : ''}
    </div>
    <p class="form-error" role="alert" hidden></p></form>`;
}

function field(context, label, name, type, value, attributes = '') {
  return `<label>${label}<input type="${type}" name="${name}" value="${context.escape(value)}" ${attributes}></label>`;
}

function payrollDaysField(context, value, inheritedLabel) {
  return `<div class="attendance-payroll-field">
    ${field(context, 'عدد الأيام التي يُقسّم عليها الراتب الشهري', 'payroll_days', 'number', value,
      `dir="ltr" min="1" max="31" step="1" placeholder="${inheritedLabel}"`)}
    <p class="muted">يُستخدم الناتج لحساب خصم اليوم. اترك الحقل فارغًا لاستخدام ${inheritedLabel}.</p>
    <p data-payroll-preview aria-live="polite" hidden></p></div>`;
}

function bindPayrollPreview(form) {
  const divisor = form.elements.payroll_days;
  const salary = form.elements.monthly_salary;
  const preview = form.querySelector('[data-payroll-preview]');
  const refresh = () => {
    const days = divisor.valueAsNumber;
    const amount = salary?.valueAsNumber;
    const wage = divisor.validity.valid && Number.isFinite(days) && Number.isFinite(amount) && salary.validity.valid;
    preview.textContent = [
      wage ? `أجر اليوم للخصومات ${money(amount / days)}.` : '',
      days === 1 ? 'يُعامل الراتب الشهري بالكامل كأجر يوم واحد.' : '',
    ].filter(Boolean).join(' ');
    preview.hidden = !preview.textContent;
    preview.classList.toggle('attendance-payroll-preview-warning', days === 1);
  };
  divisor.addEventListener('input', refresh);
  salary?.addEventListener('input', refresh);
  refresh();
}

function formDialog(context, title, content, label, submitAction, refresh) {
  const node = context.dialog(title, `<form class="attendance-form">${content}<div class="form-error" role="alert" hidden></div>
    <div class="record-form-actions"><button class="button secondary" type="button" data-cancel>إلغاء</button>
      <button class="button primary" type="submit">${label}</button></div></form>`);
  const form = node.querySelector('form');
  const submit = form.querySelector('[type="submit"]');
  const message = form.querySelector('[role="alert"]');
  form.querySelector('[data-cancel]').addEventListener('click', () => node.close());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    message.hidden = true;
    try {
      const result = await submitAction(new FormData(form));
      node.close();
      context.toast(result?.message || 'تم الحفظ.');
      await refresh(result);
    } catch (error) {
      const fields = Object.values(error.fields || {});
      if (node.open) {
        const details = fields.length ? `\n${fields.join('\n')}` : '';
        message.textContent = error.message + details;
        message.hidden = false;
      } else context.toast(error.message, 'error');
    } finally {
      submit.disabled = false;
    }
  });
  return node;
}

function employeeFields(context, employee, choices, month, settings) {
  const personField = employee
    ? ''
    : `<label>الفرد<select name="person_id" required>${option(context, '', 'اختر فردًا مسجلًا', '')}
        ${choices.map((person) => option(context, person.id, person.name)).join('')}</select></label>`;
  return `${personField}<div class="attendance-form-grid">
    ${field(context, 'رقم الموظف', 'employee_code', 'text', employee?.employee_code, 'dir="ltr" maxlength="60" required')}
    ${field(context, 'رقم البصمة (اختياري)', 'fingerprint_code', 'text', employee?.fingerprint_code, 'dir="ltr" maxlength="60"')}
    ${field(context, 'الراتب الشهري (ريال)', 'monthly_salary', 'number', employee?.monthly_salary, 'dir="ltr" min="0" step="0.01"')}
    ${field(context, 'سريان الإعدادات من شهر', 'effective_month', 'month', month, 'required')}
    ${payrollDaysField(context, employee?.payroll_days, `إعداد الشركة (${count.format(settings.effective_payroll_days)} يومًا)`)}
    ${field(context, 'سماح التأخير للموظف (دقيقة)', 'grace_minutes', 'number', employee?.grace_minutes_override,
      `dir="ltr" min="0" max="1439" step="1" placeholder="سماح الشركة ${settings.grace_minutes}"`)}
    ${field(context, 'الحضور الافتراضي', 'scheduled_in', 'time', employee?.scheduled_in)}
    ${field(context, 'الانصراف الافتراضي', 'scheduled_out', 'time', employee?.scheduled_out)}
    </div><fieldset><legend>الدوام الأسبوعي</legend>
    <p class="muted">اختر حالة كل يوم وحدّد وقتَي الحضور والانصراف. الخانات الفارغة تستخدم الافتراضيات. اترك السماح فارغًا لاعتماد إعداد الشركة.</p>
    <div class="attendance-weekdays">${weekdays.map((day, index) => {
      const shift = employee?.weekday_schedule?.[index];
      const inherited = settings.rest_days.includes(index) ? 'راحة' : 'دوام';
      const mode = employee?.weekday_modes?.[index] ?? '';
      return `<div class="attendance-weekday" data-weekday><label>${day}
        <select name="weekday_mode_${index}" data-weekday-mode aria-label="حالة يوم ${day}">
        ${option(context, '', `حسب الشركة · ${inherited}`, mode)}${option(context, 'work', 'دوام', mode)}${option(context, 'off', 'راحة', mode)}</select></label>
        ${field(context, 'الحضور', `weekday_in_${index}`, 'time', shift?.scheduled_in, `aria-label="حضور ${day}"`)}
        ${field(context, 'الانصراف', `weekday_out_${index}`, 'time', shift?.scheduled_out, `aria-label="انصراف ${day}"`)}</div>`;
    }).join('')}</div></fieldset>`;
}

async function saveEmployeeForm(context, companyId, employee, values) {
  const body = Object.fromEntries(values);
  body.fingerprint_code = body.fingerprint_code.trim() || null;
  body.monthly_salary = body.monthly_salary === '' ? null : Number(body.monthly_salary);
  body.payroll_days = body.payroll_days ? Number(body.payroll_days) : null;
  body.grace_minutes = body.grace_minutes === '' ? null : Number(body.grace_minutes);
  body.weekday_modes = {};
  body.weekday_schedule = {};
  for (const index of weekdays.keys()) {
    const start = `weekday_in_${index}`;
    const end = `weekday_out_${index}`;
    const mode = `weekday_mode_${index}`;
    if (body[mode]) body.weekday_modes[index] = body[mode];
    if (body[mode] !== 'off' && (body[start] || body[end])) {
      body.weekday_schedule[index] = { scheduled_in: body[start], scheduled_out: body[end] };
    }
    delete body[mode];
    delete body[start];
    delete body[end];
  }
  await context.api(employeePath(companyId, employee?.person_id), { method: employee ? 'PATCH' : 'POST', body });
  return { personId: employee?.person_id || body.person_id };
}

function enableEditedWeekday(form) {
  form.addEventListener('input', (event) => {
    if (event.target.type !== 'time' || !event.target.value) return;
    const mode = event.target.closest('[data-weekday]')?.querySelector('[data-weekday-mode]');
    if (mode) mode.value = 'work';
  });
}

function editEmployee(context, companyId, employee, choices, month, settings, refresh) {
  const inputs = employeeFields(context, employee, choices, month, settings);
  const node = formDialog(context, employee ? 'تعديل الموظف وشروط الراتب' : 'ربط موظف بالشركة', inputs, 'حفظ الموظف', async (values) => {
    return saveEmployeeForm(context, companyId, employee, values);
  }, (result) => refresh(result.personId));
  enableEditedWeekday(node.querySelector('form'));
  bindPayrollPreview(node.querySelector('form'));
}

function editSettings(context, path, settings, month, refresh) {
  const fields = `<div class="attendance-form-grid">
    ${field(context, 'تسري الإعدادات من شهر', 'effective_month', 'month', month, 'required')}
    ${field(context, 'سماح التأخير (دقيقة)', 'grace_minutes', 'number', settings.grace_minutes, 'min="0" max="1439" step="1" required')}
    ${field(context, 'الحضور الافتراضي', 'scheduled_in', 'time', settings.scheduled_in)}
    ${field(context, 'الانصراف الافتراضي', 'scheduled_out', 'time', settings.scheduled_out)}
    ${payrollDaysField(context, settings.payroll_days, `${count.format(defaultPayrollDays)} يومًا`)}
    </div><fieldset><legend>أيام الراحة الأسبوعية</legend><div class="attendance-rest-days">
      ${weekdays.map((day, index) => `<label><input type="checkbox" name="rest_days" value="${index}"${settings.rest_days.includes(index) ? ' checked' : ''}>${day}</label>`).join('')}
    </div></fieldset>
    <p class="muted">تسري الإعدادات على الموظفين الذين يعتمدون إعدادات الشركة. يمكن تخصيص الدوام والسماح من بيانات كل موظف.</p>`;
  const node = formDialog(context, 'إعدادات الحضور والانصراف', fields, 'حفظ إعدادات الحضور', async (values) => {
    const body = Object.fromEntries(values);
    body.rest_days = values.getAll('rest_days').map(Number);
    body.grace_minutes = Number(body.grace_minutes);
    body.payroll_days = body.payroll_days ? Number(body.payroll_days) : null;
    await context.api(`${path}/settings`, { method: 'PATCH', body });
    return { message: 'تم حفظ إعدادات الحضور.' };
  }, refresh);
  bindPayrollPreview(node.querySelector('form'));
}

function importFile(context, company, refresh, person) {
  const path = pathFor(company.id);
  const query = person ? '?' + new URLSearchParams({ person_id: person.person_id }) : '';
  const help = person ? `اختر ملف جهاز البصمة للموظف ${context.escape(person.name)} أو نزّل القالب بالأعمدة نفسها.`
    : 'ارفع كشف بصمات واحدًا للموظفين. يستخدم النظام الرقم الوظيفي أو رقم البصمة المسجّل في بيانات الموظف. إذا اختلف رقم الجهاز عن الرقم الوظيفي، احفظه في خانة «رقم البصمة».';
  const columns = '<p>أعمدة قالب البصمة هي «الإسم»، «رقم البصمه»، و«التاريخ والوقت». خصّص صفًا لكل بصمة واكتب التاريخ والوقت في خلية واحدة مثل <bdi dir="ltr">2026-11-25 08:30:00</bdi>.</p>';
  const punchHelp = '<p class="muted">أول بصمة قبل <bdi dir="ltr">13:00</bdi> تُسجّل حضورًا، وآخر بصمة من <bdi dir="ltr">13:00</bdi> تُسجّل انصرافًا. البصمة الواحدة تُسجّل في الخانة الموافقة لوقتها.</p>';
  const biometricTemplate = `${path}/template.xlsx${person ? query : '?format=biometric'}`;
  const templates = download(context, 'تنزيل قالب جهاز البصمة', biometricTemplate) +
    (person ? '' : download(context, 'قالب أوقات الحضور والانصراف المنفصلة', `${path}/template.xlsx`));
  formDialog(context, 'استيراد سجل الحضور', `<p>${help} تُحدّث الأوقات بحسب تاريخ كل صف.</p>
    ${columns}
    ${punchHelp}
    <div class="attendance-row-actions">${templates}</div>
    <label>ملف الحضور<input type="file" name="attendance" accept=".xls,.xlsx,.csv" required></label>
    <p class="muted">الحد الأقصى 5 ميبيبايت. الصيغ المدعومة XLS وXLSX وCSV بترميز UTF-8.</p>`,
    'استيراد السجلات', async (values) => {
      const file = values.get('attendance');
      if (file.size > 5 * 1024 * 1024) throw new Error('حجم الملف أكبر من الحد المسموح.');
      const result = await context.api(`${path}/import${query}`, { method: 'POST', file });
      const unit = result.from ? 'سجل حضور' : 'صف';
      const employees = result.employee_count == null ? '' : ` لعدد ${count.format(result.employee_count)} من الموظفين`;
      return { from: result.from, to: result.to,
        message: `تمت معالجة ${count.format(result.imported)} ${unit}${employees}. جديد ${count.format(result.created)}، معدّل ${count.format(result.updated)}، مطابق ${count.format(result.unchanged)}.` };
    }, refresh);
}

function bindCalendar(context, calendar, days, state, today, crossesMonths, editable, save, refresh, remove) {
  const editor = calendar.querySelector('[data-attendance-day-editor]');
  const { drafts } = state;
  const originals = new Map(days.map((day) => [day.date, day]));
  const tile = (date) => calendar.querySelector(`[data-attendance-date="${date}"]`);
  const periodDrafts = () => [...drafts].filter(([date]) => originals.has(date));
  const showChanges = () => {
    const form = editor.querySelector('form');
    if (!form) return;
    const pending = periodDrafts().length;
    for (const control of form.elements) control.disabled = Boolean(state.saving);
    form.querySelector('[type="submit"]').disabled = Boolean(state.saving) || pending === 0;
    form.querySelector('[data-attendance-changes]').textContent = pending
      ? `أيام بانتظار الحفظ ${count.format(pending)}` : '';
  };
  calendar.addEventListener('click', (event) => {
    if (state.saving) return;
    if (event.target.closest('[data-attendance-return]')) {
      tile(state.date)?.focus();
      return;
    }
    const button = event.target.closest('[data-attendance-date]');
    const step = event.target.closest('[data-attendance-step]');
    const date = button?.dataset.attendanceDate || step?.dataset.attendanceStep;
    if (!date) return;
    if (date !== state.date) {
      const form = editor.querySelector('form');
      if (form && !form.reportValidity()) return;
      tile(state.date)?.setAttribute('aria-pressed', 'false');
      state.date = date;
      tile(date).setAttribute('aria-pressed', 'true');
      editor.innerHTML = dayEditor(context, days, state, editable);
      showChanges();
    }
    editor.querySelector('[data-attendance-day-heading]')?.focus();
  });
  if (!editable) return;
  showChanges();
  editor.addEventListener('invalid', (event) => {
    const details = event.target.closest('details');
    if (details) details.open = true;
  }, true);
  editor.addEventListener('click', (event) => {
    if (event.target.closest('[data-delete-day]') && !state.saving) remove(state.date);
  });
  editor.addEventListener('input', (event) => {
    const form = event.target.form;
    if (!form || state.saving) return;
    const original = originals.get(state.date);
    const { status, actual_in: arrival, actual_out: departure } = form.elements;
    const correctedAbsence = original.status === 'absent' && status.value === 'absent' && arrival.value && departure.value;
    const canInferWork = ['unrecorded', 'off'].includes(status.value) || correctedAbsence;
    if (canInferWork && ['actual_in', 'actual_out'].includes(event.target.name) && event.target.value) status.value = 'work';
    const changes = {};
    for (const input of form.querySelectorAll('[name]')) {
      const { name, value } = input;
      const latest = input.type === 'number' ? (value === '' ? null : Number(value)) : value;
      const before = original[name] ?? (input.type === 'number' ? null : '');
      if (name === 'manual_deduction' ? (latest ?? 0) !== (before ?? 0) : latest !== before) changes[name] = latest;
    }
    // Keep the visible selection when the API could infer a different status from the punches.
    if (canInferWork && (changes.actual_in || changes.actual_out)) changes.status = status.value;
    if (Object.keys(changes).length) drafts.set(state.date, changes);
    else drafts.delete(state.date);
    tile(state.date).outerHTML = calendarTile(context, { ...original, ...changes }, true, today, drafts.has(state.date), crossesMonths);
    showChanges();
  });
  editor.addEventListener('submit', async (event) => {
    event.preventDefault();
    const updates = periodDrafts().map(([date, values]) => ({ date, ...values }));
    if (!updates.length || state.saving) return;
    const message = event.target.querySelector('[role="alert"]');
    state.saving = save(updates);
    showChanges();
    message.hidden = true;
    let saved = false;
    try {
      await state.saving;
      for (const { date } of updates) drafts.delete(date);
      saved = true;
    } catch (error) {
      const text = [error.message, ...Object.values(error.fields || {})].join(' · ');
      if (message.isConnected) {
        message.textContent = text;
        message.hidden = false;
      } else context.toast(text, 'error');
    } finally {
      state.saving = null;
      showChanges();
    }
    if (saved || !calendar.isConnected) await refresh();
  });
}

export async function renderAttendance(context, companyId, initialPersonId) {
  const { root } = context;
  if (!context.can('owners:view') || !context.can('attendance:view')) {
    root.innerHTML = '<section class="panel attendance-empty"><h1>الحضور والرواتب</h1><p>حسابك لا يملك صلاحية عرض سجلات الحضور والرواتب.</p></section>';
    return;
  }
  const { owners } = await context.api('/api/options');
  if (!root.isConnected) return;
  const picker = companySelector(context, owners, companyId || '');
  const attachCompanyPicker = () => {
    root.querySelector('[data-attendance-company]').addEventListener('change', (event) => {
      const id = event.target.value;
      context.go(id ? `attendance/${encodeURIComponent(id)}` : 'attendance');
    });
  };
  if (!companyId) {
    root.innerHTML = `${context.featureHeading('الحضور والرواتب', '', '', headingSymbols)}
      <section class="panel attendance-empty">${owners.length ? picker : '<p>أضف شركة من سجل الشركات لبدء إدارة الحضور.</p>'}</section>`;
    if (owners.length) attachCompanyPicker();
    return;
  }
  const path = pathFor(companyId);
  const editable = context.can('attendance:edit');
  let currentPeriod;
  let selectedPerson;
  let pendingRequest = 0;
  let loading = false;
  const employeeStates = new Map();
  const load = async (personId = selectedPerson, period = currentPeriod) => {
    const version = ++pendingRequest;
    loading = true;
    const params = new URLSearchParams(period);
    if (personId) params.set('person_id', personId);
    const stale = () => !root.isConnected || version !== pendingRequest;
    const fetchAttendance = async () => {
      const saving = employeeStates.get(params.get('person_id'))?.saving;
      if (saving) await saving.catch(() => {});
      if (!stale()) return context.api(`${path}?${params}`);
    };
    try {
      let data;
      let missingPerson = false;
      try {
        data = await fetchAttendance();
      } catch (error) {
        if (stale()) return;
        if (!personId || error.status !== 404) throw error;
        missingPerson = true;
        params.delete('person_id');
        data = await fetchAttendance();
      }
      if (stale()) return;
      if (!params.has('person_id') && data.employees.length) {
        params.set('person_id', data.employees[0].person_id);
        params.set('from', data.from);
        params.set('to', data.to);
        data = await fetchAttendance();
      }
      if (stale()) return;
      currentPeriod = { from: data.from, to: data.to };
      selectedPerson = data.selected_person_id;
      draw(data);
      if (!personId || missingPerson) context.replaceAttendanceProfile?.(selectedPerson);
      if (missingPerson) context.toast('ملف الموظف غير متاح في هذه الشركة.', 'error');
    } finally {
      if (version === pendingRequest) loading = false;
    }
  };
  const reload = (personId, period) => load(personId, period).catch((error) => context.toast(error.message, 'error'));
  const showImportedPeriod = ({ from, to }) => {
    if (!root.isConnected) return;
    if (!from || !to) return reload();
    const daySpan = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    const period = daySpan <= 366 ? { from, to } : { month: to.slice(0, 7) };
    const state = employeeStates.get(selectedPerson);
    if (state) {
      state.date = to;
      state.tab = 'calendar';
    }
    return reload(selectedPerson, period);
  };

  function draw(data) {
    const { company, month, from, to, employees, person_options: choices, days, totals, settings,
      payroll_cycle_days: payrollCycleDays } = data;
    const person = employees.find((item) => item.person_id === selectedPerson);
    const crossesMonths = from.slice(0, 7) !== to.slice(0, 7);
    const period = { month, from, to, crossesMonths, payrollCycleDays };
    const periodQuery = new URLSearchParams({ from, to });
    const afterEnd = new Date(`${to}T00:00:00Z`);
    afterEnd.setUTCDate(afterEnd.getUTCDate() + 1);
    const partialMonth = !from.endsWith('-01') || afterEnd.getUTCDate() !== 1;
    const today = localDate.format(new Date());
    if (person && !employeeStates.has(person.person_id)) {
      employeeStates.set(person.person_id, { date: null, drafts: new Map(), saving: null, tab: 'calendar' });
    }
    const state = employeeStates.get(selectedPerson);
    if (state && !days.some((day) => day.date === state.date)) {
      state.date = days.find((day) => day.date === today)?.date ?? days[0]?.date;
    }
    const companyLink = `<a class="record-back" href="#owners/${encodeURIComponent(company.id)}">${context.icon('chevronRight', 16)}سجل الشركة</a>`;
    const report = actionsMenu(context, 'تقارير الشركة', 'file',
      pdfReportLink(context, `${path}/report.pdf?${periodQuery}`, 'معاينة وطباعة PDF') +
      download(context, 'تنزيل Excel', `${path}/report.xlsx?${periodQuery}`));
    const importButton = editable
      ? action(context, 'استيراد حضور الموظفين', 'upload', 'data-import-attendance', 'button secondary') : '';
    const add = editable
      ? action(context, 'إضافة موظف', 'plus', 'data-add-employee', 'button primary') : '';
    const editPolicy = editable
      ? action(context, 'تعديل الإعدادات', 'pencil', 'data-attendance-settings', 'button secondary') : '';
    const restDays = settings.rest_days.map((day) => weekdays[day]).join('، ') || 'بلا أيام راحة عامة';
    const policyMonth = payrollMonthLabel(month);
    const policy = `<section class="panel attendance-policy" aria-label="إعدادات الحضور والانصراف">
      <div><h2>إعدادات الحضور والانصراف</h2><p>${policyMonth} · الراحة الأسبوعية ${restDays} · سماح التأخير ${count.format(settings.grace_minutes)} دقيقة
        ${settings.scheduled_in ? ` · الدوام الافتراضي ${range(settings.scheduled_in, settings.scheduled_out)}` : ''}
        · قسمة الراتب على ${count.format(settings.effective_payroll_days)} يومًا</p></div>
      ${editPolicy}</section>`;
    const summary = overview([
      ['الموظفون', count.format(totals.employee_count)], ['أيام الدوام', count.format(totals.work_days)],
      ['أيام الغياب', count.format(totals.absent_days)], lateAfterGraceStat(totals), ...payrollStats(totals),
    ], 'إجمالي الشركة');
    const companySummary = `<details class="panel attendance-panel attendance-company-summary"><summary>ملخص الشركة للفترة</summary>
      ${summary}${overtimeNote(totals)}${totals.missing_salary_count > 0 ?
        `<p class="attendance-panel-note">الراتب غير محدد لعدد ${count.format(totals.missing_salary_count)} من الموظفين في جزء من الفترة أو كلها.</p>` : ''}
      ${partialMonth && !payrollCycleDays && employees.length ? '<p class="attendance-panel-note">يُحسب الأجر في الشهر الجزئي بنسبة الأيام المختارة من ذلك الشهر.</p>' : ''}</details>`;
    const headingActions = `<div class="record-heading-actions">${importButton}${report}</div>`;
    const heading = context.featureHeading('الحضور والرواتب', `<bdi>${context.escape(company.name)}</bdi>`, headingActions, headingSymbols);
    root.innerHTML = `<div class="attendance-page">${companyLink}${heading}
      <div class="panel attendance-toolbar">${picker}
      <form class="attendance-period" data-attendance-period>
        ${field(context, 'من تاريخ', 'from', 'date', from, 'required')}
        ${field(context, 'إلى تاريخ', 'to', 'date', to, 'required')}
        <button type="submit" class="button secondary">عرض الفترة</button>
      </form>${add}</div>
      ${person ? personSection(context, person, days, editable, path, period, state, today, settings,
        profileNavigation(context, company.id, employees, person)) : '<p class="panel attendance-empty">لا يوجد موظفون مرتبطون بهذه الشركة.</p>'}
      ${companySummary}${policy}</div>`;
    attachCompanyPicker();
    const page = root.querySelector('.attendance-page');
    page.addEventListener('click', (event) => {
      const active = event.target.closest('.attendance-menu > summary')?.parentElement;
      root.querySelectorAll('.attendance-menu[open]').forEach((menu) => {
        if (menu !== active) menu.open = false;
      });
    });
    page.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      const menu = event.target.closest('.attendance-menu[open]');
      if (!menu) return;
      menu.open = false;
      menu.querySelector('summary').focus();
    });
    const periodForm = root.querySelector('[data-attendance-period]');
    const endDate = periodForm.elements.to;
    periodForm.addEventListener('input', () => endDate.setCustomValidity(''));
    periodForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const start = periodForm.elements.from.value;
      const end = endDate.value;
      if (end < start) {
        endDate.setCustomValidity('اختر تاريخ نهاية يساوي تاريخ البداية أو يأتي بعده.');
        endDate.reportValidity();
        return;
      }
      reload(selectedPerson, { from: start, to: end });
    });
    root.querySelector('[data-pick-employee]')?.addEventListener('click', () => searchProfiles(context, company.id, employees, selectedPerson));
    if (person) {
      const profile = root.querySelector('[data-person-detail]');
      bindProfileTabs(profile, state);
      const calendar = profile.querySelector('[data-attendance-calendar]');
      const dayPath = `${employeePath(company.id, person.person_id)}/days`;
      bindCalendar(context, calendar, days, state, today, crossesMonths, editable, async (updates) => {
        await context.api(dayPath, { method: 'PATCH', body: { days: updates } });
        context.toast('تم حفظ تعديلات الحضور وتحديث ملخص الفترة.');
      }, async () => {
        if (!root.isConnected || loading || selectedPerson !== person.person_id) return;
        const restoreFocus = state.tab === 'calendar' && calendar.isConnected &&
          (calendar.contains(document.activeElement) || document.activeElement === document.body);
        await reload();
        if (restoreFocus && state.tab === 'calendar' && selectedPerson === person.person_id) {
          root.querySelector('[data-attendance-day-heading]')?.focus({ preventScroll: true });
        }
      }, (date) => {
        context.confirmRemoval('حذف سجل اليوم', `هل تريد حذف سجل ${person.name} ليوم ${date}؟`,
          () => context.api(`${dayPath}/${date}`, { method: 'DELETE' }),
          () => { state.drafts.delete(date); return reload(); });
      });
    }
    if (!editable) return;
    root.querySelector('[data-attendance-settings]').addEventListener('click', () => {
      editSettings(context, path, settings, month, () => reload());
    });
    root.querySelector('[data-import-attendance]').addEventListener('click', () => importFile(context, company, showImportedPeriod));
    root.querySelector('[data-add-employee]').addEventListener('click', () => {
      if (choices.length) editEmployee(context, company.id, null, choices, month, settings,
        (personId) => context.go(profileRoute(company.id, personId)));
      else context.dialog('إضافة موظف', `<p>لا يوجد أفراد متاحون للربط بهذه الشركة.</p>${context.can('people:edit')
        ? '<a class="button secondary" href="#people/new">إضافة سجل فرد</a>' : ''}`);
    });
    if (!person) return;
    root.querySelector('[data-import-person]').addEventListener('click', () => importFile(context, company, (result) => {
      if (selectedPerson === person.person_id) return showImportedPeriod(result);
    }, person));
    const termsForm = root.querySelector('[data-attendance-terms]');
    enableEditedWeekday(termsForm);
    bindPayrollPreview(termsForm);
    termsForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const submit = termsForm.querySelector('[type="submit"]');
      const message = termsForm.querySelector('[role="alert"]');
      submit.disabled = true;
      message.hidden = true;
      try {
        const values = new FormData(termsForm);
        await saveEmployeeForm(context, company.id, person, values);
        context.toast('تم حفظ الدوام والراتب.');
        await reload(person.person_id);
      } catch (error) {
        message.textContent = [error.message, ...Object.values(error.fields || {})].join(' · ');
        message.hidden = false;
      } finally { submit.disabled = false; }
    });
    root.querySelector('[data-delete-employee]').addEventListener('click', () => {
      context.confirmRemoval('إزالة الموظف من الشركة',
        `سيتم حذف حضور ${person.name} ورواتبه المسجلة لدى هذه الشركة. سيبقى سجله في قسم الأفراد.`,
        () => context.api(employeePath(company.id, person.person_id), { method: 'DELETE' }),
        () => {
          employeeStates.delete(person.person_id);
          return reload(null);
        });
    });
    root.querySelectorAll('[data-salary-term]').forEach((button) => button.addEventListener('click', async () => {
      const term = person.salary_terms.find((entry) => entry.effective_month === button.dataset.salaryTerm);
      try {
        const termSettings = await context.api(`${path}/settings?${new URLSearchParams({ month: term.effective_month })}`);
        if (button.isConnected) editEmployee(context, company.id, { ...person, ...term }, [], term.effective_month, termSettings, reload);
      } catch (error) { context.toast(error.message, 'error'); }
    }));
    root.querySelectorAll('[data-delete-salary]').forEach((button) => button.addEventListener('click', () => {
      const term = button.dataset.deleteSalary;
      context.confirmRemoval('حذف شروط الراتب والدوام',
        `هل تريد حذف الشروط السارية من ${term} للموظف ${person.name}؟ يُعاد حساب الشهر وفق الشروط السابقة إن وجدت.`,
        () => context.api(`${employeePath(company.id, person.person_id)}/salary/${term}`, { method: 'DELETE' }),
        () => reload());
    }));
  }

  await load(initialPersonId ?? null);
  return async (nextPersonId) => {
    await reload(nextPersonId ?? null);
    root.querySelector('[data-person-detail]')?.focus({ preventScroll: true });
  };
}

function payrollBreakdown({ summary, payroll_periods: periods = [] }, payrollCycleDays) {
  const negative = summary.net < 0;
  const dividesByOne = periods.some(({ payroll_days }) => payroll_days === 1);
  const components = overview([
    ['خصم التأخير بعد السماح', money(summary.late_deduction)],
    ['خصم الغياب والإجازة دون أجر', money(summary.automatic_deduction - summary.late_deduction)],
    ['خصم إضافي', money(summary.manual_deduction)],
    ['فرق الخصم المعتمد', money(summary.override_adjustment)],
    ['أيام الغياب', count.format(summary.absent_days)],
  ], 'مكونات الخصم');
  const rows = periods.map(({ month, payroll_days, covered_days, calendar_days, monthly_salary, gross, daily_wage }) => {
    const monthLabel = calendarMonth.format(new Date(`${month}-01T00:00:00Z`));
    return `<tr><th scope="row">${monthLabel}</th>
      <td>${count.format(covered_days)} من ${count.format(payrollCycleDays ?? calendar_days)}</td>
      <td><bdi>${money(monthly_salary)}</bdi></td><td><bdi>${money(gross)}</bdi></td>
      <td><bdi>${money(daily_wage)}</bdi><small>القسمة على ${count.format(payroll_days)} يومًا</small></td></tr>`;
  }).join('');
  const columns = ['الشهر', payrollCycleDays ? 'الأيام من الدورة' : 'الأيام من الشهر',
    'الراتب الشهري', 'الأجر قبل الخصم للفترة', 'أجر اليوم للخصم'];
  return `<div class="attendance-payroll-breakdown">
    ${overview(payrollStats(summary), 'حساب صافي الفترة')}
    ${summary.missing_salary_count ? '<p class="attendance-panel-note">الراتب الشهري ناقص في شهر من الفترة المختارة.</p>' : ''}
    ${negative ? `<p class="attendance-payroll-alert">الخصومات تتجاوز أجر الفترة بمقدار <bdi>${money(-summary.net)}</bdi>.</p>` : ''}
    ${dividesByOne ? '<p class="attendance-payroll-alert">قسمة الراتب الشهري على يوم واحد تجعل أجر اليوم يساوي راتب شهر كامل.</p>' : ''}
    ${components}${rows ? table(columns, rows, 'حساب أجر الفترة حسب الشهر') : ''}
  </div>`;
}

function profileEmployeeDetails(context, person, editable, month, settings) {
  if (editable) {
    return `<form class="attendance-form attendance-inline-form" data-attendance-terms>${employeeFields(context, person, [], month, settings)}
      <p class="form-error" role="alert" hidden></p><div class="attendance-row-actions"><button class="button primary" type="submit">حفظ الدوام والراتب</button>
        ${action(context, 'إزالة الموظف', 'trash', 'data-delete-employee', 'record-text-button record-delete')}</div>
    </form>`;
  }
  const monthlyDetails = overview([
    ['الراتب الشهري', money(person.monthly_salary)],
    ['عدد أيام قسمة الراتب', count.format(person.effective_payroll_days)],
    ['سماح التأخير بالدقائق', count.format(person.grace_minutes)],
  ], 'بيانات الدوام والراتب');
  const rows = weekdays.map((name, index) => {
    const works = person.workdays.includes(index);
    const shift = person.weekday_schedule[index];
    const times = works ? range(shift?.scheduled_in ?? person.effective_scheduled_in, shift?.scheduled_out ?? person.effective_scheduled_out) : '—';
    return `<tr><th scope="row">${name}</th><td>${works ? 'دوام' : 'راحة'}</td><td>${times}</td></tr>`;
  }).join('');
  return `<p class="attendance-panel-note">الإعدادات السارية في ${payrollMonthLabel(month)}</p>
    ${monthlyDetails}${table(['اليوم', 'الحالة', 'ساعات الدوام'], rows, 'الدوام الأسبوعي')}`;
}

function personSection(context, person, days, editable, path, period, state, today, settings, navigation) {
  const { month, from, to, payrollCycleDays } = period;
  const graceValues = new Set(days.filter((day) => day.expected_in).map((day) => day.grace_minutes));
  const grace = graceValues.values().next().value ?? person.grace_minutes;
  const graceLabel = graceValues.size > 1 ? 'سماح التأخير حسب إعدادات كل يوم' : `سماح التأخير ${count.format(grace)} دقيقة`;
  const query = new URLSearchParams({ from, to, person_id: person.person_id });
  const reports = pdfReportLink(context, `${path}/report.pdf?${query}`, 'معاينة وطباعة PDF') +
    download(context, 'تنزيل Excel', `${path}/report.xlsx?${query}`);
  const { summary } = person;
  const metrics = overview([
    lateAfterGraceStat(summary),
    ...payrollStats(summary),
    ['إجازة مدفوعة', count.format(summary.paid_leave_days)], ['إجازة دون أجر', count.format(summary.unpaid_leave_days)],
    ['أيام الراحة', count.format(summary.off_days)], ['أيام غير مسجلة', count.format(summary.unrecorded_days)],
    ['بصمات ناقصة', count.format(summary.incomplete_days)], ['إجمالي مدة العمل', minutes(summary.worked_minutes)],
  ], 'ملخص أيام الموظف');
  const tabs = [
    ['calendar', 'التقويم', `${attendanceCalendar(context, days, period, state, today, editable)}
      <div class="panel-header"><h3>ملخص الموظف للفترة</h3>
        ${payrollCycleDays ? `<p>دورة رواتب شهرية كاملة · ${count.format(payrollCycleDays)} يومًا</p>` : ''}</div>
      ${metrics}${overtimeNote(summary)}`],
    ['deductions', 'حساب الراتب والخصومات', payrollBreakdown(person, payrollCycleDays)],
    ['details', 'بيانات الموظف والدوام الأسبوعي', profileEmployeeDetails(context, person, editable, month, settings)],
    ['history', 'سجل شروط الراتب والدوام', salaryHistory(context, person.salary_terms || [], editable)],
  ];
  return `<section class="panel attendance-panel attendance-person" aria-labelledby="attendance-profile-name" data-person-detail tabindex="-1">
    <div class="panel-header attendance-person-heading"><div><h2 id="attendance-profile-name"><bdi>${context.escape(person.name)}</bdi></h2>
      <p>رقم الموظف <bdi>${context.escape(person.employee_code)}</bdi>
        ${person.fingerprint_code ? `· رقم البصمة <bdi>${context.escape(person.fingerprint_code)}</bdi>` : ''} · ${graceLabel}</p></div>
      <div class="attendance-row-actions">${editable ? action(context, 'استيراد بصمات الموظف', 'upload', 'data-import-person', 'button secondary') : ''}
        ${actionsMenu(context, 'تقارير الموظف', 'file', reports)}</div></div>
    ${navigation}${profileTabs(tabs, state.tab)}</section>`;
}

function salaryHistory(context, terms, editable) {
  if (!terms.length) return '<p class="attendance-panel-note">لا توجد شروط راتب ودوام محفوظة لهذا الموظف.</p>';
  const columns = ['السريان من شهر', 'الراتب الشهري', 'عدد أيام قسمة الراتب', 'الدوام المعتاد', 'دقائق السماح'];
  if (editable) columns.push('الإجراءات');
  const rows = terms.map((term) => {
    const month = context.escape(term.effective_month);
    const hijri = formatHijriMonthRange(term.effective_month);
    const actions = editable ? `<td><div class="attendance-row-actions">
      ${action(context, 'تعديل', 'pencil', `data-salary-term="${month}"`)}
      ${action(context, 'حذف', 'trash', `data-delete-salary="${month}"`, 'record-text-button record-delete')}
    </div></td>` : '';
    return `<tr><th scope="row"><bdi dir="ltr">${month}</bdi>${hijri ? `<small>${context.escape(hijri)}</small>` : ''}</th><td><bdi>${money(term.monthly_salary)}</bdi></td>
      <td>${count.format(term.effective_payroll_days)}</td><td>${range(term.scheduled_in, term.scheduled_out)}</td><td>${term.grace_minutes}</td>${actions}</tr>`;
  }).join('');
  return table(columns, rows, 'سجل شروط الراتب والدوام');
}
