const apiRoot = '/api/utilities';
const utilityTypes = {
  water: { name: 'المياه', symbol: 'droplet' },
  electricity: { name: 'الكهرباء', symbol: 'bolt' },
  internet: { name: 'الإنترنت', symbol: 'wifi' },
};
const tabs = [
  ['', 'سجل العدادات', 'building'],
  ['monthly', 'إدخال الفواتير', 'pencil'],
  ['statements', 'التقارير', 'download'],
];
const views = new WeakMap();
const currency = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const counts = new Intl.NumberFormat('ar-SA-u-nu-latn');
const monthLabel = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const localDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' });
const pageSize = 20;

const currentMonth = () => localDay.format().slice(0, 7);
const displayMonth = (value) => monthLabel.format(new Date(`${value}-01T00:00:00Z`));
const amountText = (halalas) => currency.format(halalas / 100);
const countText = (value) => counts.format(value ?? 0);
const serviceChoices = Object.entries(utilityTypes).map(([key, value]) => [key, value.name]);
const allowedMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const fixedNumberLabel = (service) => service === 'internet' ? 'رقم الخدمة الثابت' : 'رقم العداد الثابت';

function pageState(context) {
  let state = views.get(context.user);
  if (!state) {
    state = { month: currentMonth(), registry: { q: '', service: '', asset_id: '', status: 'active', offset: 0 }, monthly: { service: '', asset_id: '' }, drafts: new Map() };
    views.set(context.user, state);
  }
  return state;
}

function rowPath(...segments) {
  return [apiRoot, ...segments.map(encodeURIComponent)].join('/');
}

function getParams(values) {
  return new URLSearchParams(Object.entries(values).filter(([, value]) => value !== '' && value != null));
}

function choice(context, entries, selected) {
  return entries.map(([value, label]) => `<option value="${context.escape(value)}"${value === selected ? ' selected' : ''}>${context.escape(label)}</option>`).join('');
}

function facilitiesChoices(facilities) {
  return facilities.map(({ id, name, company_name }) => [id, [name, company_name].filter(Boolean).join(' · ')]);
}

function symbol(context, service, amount = 19) {
  if (!Object.hasOwn(utilityTypes, service)) return context.icon('building', amount);
  // These are the same stroke size and viewBox used by the application's icons.
  const paths = {
    droplet: '<path d="M12 2.8c3 4.2 6.5 8.2 6.5 12a6.5 6.5 0 0 1-13 0c0-3.8 3.5-7.8 6.5-12Z"/><path d="M8.6 15a3.7 3.7 0 0 0 3.7 3.7"/>',
    bolt: '<path d="m13 2.8-8 11h6l-1 7.4 9-11h-7l1-7.4Z"/>',
    wifi: '<path d="M3 8.8a15 15 0 0 1 18 0M6.2 12a10 10 0 0 1 11.6 0m-8.5 3.1a4.9 4.9 0 0 1 5.4 0"/><circle cx="12" cy="18.7" r=".8"/>',
  };
  return `<svg width="${amount}" height="${amount}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[utilityTypes[service].symbol]}</svg>`;
}

function typeName(service) {
  return Object.hasOwn(utilityTypes, service) ? utilityTypes[service].name : 'خدمة';
}

function utilityBadge(context, service) {
  const key = Object.hasOwn(utilityTypes, service) ? service : 'other';
  return `<span class="utils-type utils-type-${key}">${symbol(context, key, 16)}${typeName(key)}</span>`;
}

function button(context, label, icon, action, style = 'secondary') {
  return `<button type="button" class="button ${style}" data-utility-action="${action}">${context.icon(icon, 17)}${label}</button>`;
}

function reportLinks(context, type, params = {}, { compact = false } = {}) {
  const query = getParams(params).toString();
  const suffix = query ? `?${context.escape(query)}` : '';
  return `<div class="utils-downloads">
    <a href="${apiRoot}/reports/${type}.pdf${suffix}" class="button secondary" download>${context.icon('file', 16)}${compact ? 'PDF' : 'تحميل PDF'}</a>
    <a href="${apiRoot}/reports/${type}.xlsx${suffix}" class="button secondary" download>${context.icon('download', 16)}${compact ? 'Excel' : 'تحميل Excel'}</a>
  </div>`;
}

function loading(message) {
  return `<div class="loading-block" role="status"><span class="loader"></span>${message}</div>`;
}

function empty(context, title, description, action = '') {
  return `<div class="utils-empty"><span class="utils-empty-icon">${context.icon('file', 24)}</span>
    <div><strong>${title}</strong><p>${description}</p></div>${action}</div>`;
}

function utilityHeader(context, view) {
  const editable = context.can('utilities:edit');
  return `<header class="utils-hero">
    <div class="utils-hero-copy"><h1>فواتير المرافق</h1><p>تابع عدادات المياه والكهرباء وخدمات الإنترنت للمنشآت المسجّلة.</p>
      ${editable ? button(context, view === 'monthly' ? 'إضافة رقم حساب' : 'إضافة عداد وحساب', 'plus', view === 'monthly' ? 'account-choice' : 'add-service', 'primary') : ''}
    </div>
    <div class="utils-hero-art" aria-hidden="true">
      <span class="utils-art-line"></span>
      ${Object.keys(utilityTypes).map((type) => `<span class="utils-art-symbol">${symbol(context, type, 23)}</span>`).join('')}
    </div>
  </header>
  <nav class="utils-tabs" aria-label="أقسام متابعة الفواتير">${tabs.map(([key, label, icon]) =>
    `<a href="#utilities${key ? `/${key}` : ''}"${view === key ? ' aria-current="page"' : ''}>${context.icon(icon, 18)}${label}</a>`).join('')}</nav>`;
}

function preparePage(context, view, content) {
  context.root.innerHTML = `<div class="utils-view">${utilityHeader(context, view)}${content}</div>`;
  return context.root.querySelector('.utils-view');
}

function labeled(context, name, label, options, value, attributes = '') {
  return `<label class="utils-filter"><span>${label}</span><select name="${name}" ${attributes}>${choice(context, options, value)}</select></label>`;
}

function serviceLine(context, service) {
  const { escape, icon } = context;
  return `<a class="utils-meter-row" href="#utilities/${encodeURIComponent(service.id)}">
    <span class="utils-meter-kind">${utilityBadge(context, service.service)}${service.provider ? `<small><bdi>${escape(service.provider)}</bdi></small>` : ''}</span>
    <span class="utils-meter-cell"><small>${fixedNumberLabel(service.service)}</small><bdi>${escape(service.meter_number)}</bdi></span>
    <span class="utils-meter-cell"><small>رقم الحساب الحالي</small>${service.current_account_number ? `<bdi>${escape(service.current_account_number)}</bdi>` : '<span class="utils-no-account">بلا حساب حالي</span>'}</span>
    <span class="utils-meter-state">${service.archived ? '<span class="utils-status">مؤرشف</span>' : ''}${icon('chevronLeft', 17)}</span>
  </a>`;
}

function groupServices(context, items) {
  const registry = Map.groupBy(items, (service) => service.asset_id);
  return [...registry.values()].map((group) => {
    const { asset_name: facility, company_name: company } = group[0];
    return `<section class="utils-facility">
      <header><span class="utils-facility-icon">${context.icon('building', 20)}</span>
        <div><h3><bdi>${context.escape(facility)}</bdi></h3>
        ${company ? `<p><bdi>${context.escape(company)}</bdi></p>` : ''}</div>
      </header>
      <div>${group.map((item) => serviceLine(context, item)).join('')}</div>
    </section>`;
  }).join('');
}

function bindAddActions(context, root, facilities, onChange, date = () => localDay.format()) {
  root.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-utility-action]');
    if (!trigger || !context.can('utilities:edit')) return;
    if (trigger.dataset.utilityAction === 'add-service') serviceEditor(context, facilities, onChange, null, date());
    if (trigger.dataset.utilityAction === 'account-choice') accountChoice(context, facilities, onChange, date());
  });
}

async function renderRegistry(context, state, facilities) {
  const { escape, icon } = context;
  const filter = state.registry;
  const root = preparePage(context, '', `<section class="panel utils-registry" aria-labelledby="utils-registry-title">
    <header class="utils-panel-head"><div><h2 id="utils-registry-title" tabindex="-1">سجل العدادات والحسابات</h2><p data-utils-count></p></div><div data-utils-exports></div></header>
    <form class="utils-registry-filters" role="search" aria-label="البحث في العدادات والحسابات">
      <label class="utils-search"><span class="record-visually-hidden">عبارة البحث</span>${icon('search', 18)}<input type="search" name="q" value="${escape(filter.q)}" placeholder="رقم العداد أو الحساب أو اسم المنشأة" maxlength="160" autocomplete="off"></label>
      ${labeled(context, 'service', 'نوع الخدمة', [['', 'كل الخدمات'], ...serviceChoices], filter.service)}
      ${labeled(context, 'asset_id', 'المنشأة', [['', 'كل المنشآت'], ...facilitiesChoices(facilities)], filter.asset_id)}
      ${labeled(context, 'status', 'الحالة', [['active', 'نشطة'], ['archived', 'مؤرشفة'], ['all', 'الكل']], filter.status)}
    </form>
    <div class="utils-registry-results" data-utils-results aria-busy="true">${loading('جارٍ تحميل العدادات…')}</div>
  </section>`);
  const form = root.querySelector('form');
  const results = root.querySelector('[data-utils-results]');
  const counter = root.querySelector('[data-utils-count]');
  const exports = root.querySelector('[data-utils-exports]');
  let controller;
  let timer;

  async function load(focus = false) {
    clearTimeout(timer);
    controller?.abort();
    if (!root.isConnected) return;
    const current = new AbortController();
    controller = current;
    const criteria = { q: filter.q.trim(), service: filter.service, asset_id: filter.asset_id, status: filter.status };
    const query = getParams({ ...criteria, limit: pageSize, offset: filter.offset });
    results.setAttribute('aria-busy', 'true');
    counter.textContent = '';
    exports.innerHTML = reportLinks(context, 'meters', criteria, { compact: true });
    try {
      const { services, total, has_more: more } = await context.api(`${apiRoot}?${query}`, { signal: current.signal });
      if (!root.isConnected || current.signal.aborted) return;
      if (filter.offset && total <= filter.offset) {
        filter.offset = Math.max(0, (Math.ceil(total / pageSize) - 1) * pageSize);
        await load(focus);
        return;
      }
      counter.textContent = `عدد السجلات ${countText(total)}`;
      const pager = filter.offset || more ? `<nav class="utils-pager" aria-label="صفحات العدادات">
        <button type="button" class="button secondary" data-utility-action="previous"${filter.offset ? '' : ' disabled'}>السابق</button>
        <span><bdi>${countText(filter.offset + 1)}–${countText(filter.offset + services.length)} / ${countText(total)}</bdi></span>
        <button type="button" class="button secondary" data-utility-action="next"${more ? '' : ' disabled'}>التالي</button></nav>` : '';
      results.innerHTML = services.length ? groupServices(context, services) + pager : empty(context, 'لا توجد عدادات مطابقة',
        'يمكنك تعديل الفلاتر أو تسجيل عداد جديد.', context.can('utilities:edit') ? button(context, 'إضافة عداد وحساب', 'plus', 'add-service') : '');
      if (focus) root.querySelector('h2').focus();
    } catch (error) {
      if (!root.isConnected || current.signal.aborted) return;
      results.innerHTML = empty(context, 'تعذّر تحميل سجل العدادات', escape(error.message), button(context, 'إعادة المحاولة', 'history', 'retry'));
    } finally {
      if (controller === current && root.isConnected) results.setAttribute('aria-busy', 'false');
    }
  }

  function queue() {
    filter.q = form.elements.q.value;
    filter.offset = 0;
    controller?.abort();
    clearTimeout(timer);
    timer = setTimeout(load, 220);
  }
  form.elements.q.addEventListener('input', (event) => { if (!event.isComposing) queue(); });
  form.elements.q.addEventListener('compositionend', queue);
  form.addEventListener('submit', (event) => { event.preventDefault(); load(); });
  form.addEventListener('change', ({ target }) => {
    if (target.tagName !== 'SELECT') return;
    filter[target.name] = target.value;
    filter.offset = 0;
    load();
  });
  results.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-utility-action]');
    if (!trigger || trigger.disabled) return;
    if (trigger.dataset.utilityAction === 'retry') load(true);
    if (trigger.dataset.utilityAction === 'previous' || trigger.dataset.utilityAction === 'next') {
      filter.offset += trigger.dataset.utilityAction === 'next' ? pageSize : -pageSize;
      load(true);
    }
  });
  bindAddActions(context, root, facilities, (saved) => context.go(`utilities/${encodeURIComponent(saved.id)}`));
  await load();
}

function billStatus(row) {
  if (!row.account_id) return '<span class="utils-status">بدون حساب</span>';
  if (row.amount_halalas == null) return '<span class="utils-status utils-status-missing">لم تُدخل</span>';
  return `<span class="utils-status ${row.paid ? 'utils-status-paid' : 'utils-status-saved'}">${row.paid ? 'مدفوعة' : 'مسجّلة'}</span>`;
}

function amountInput(halalas) {
  return halalas == null ? '' : (halalas / 100).toFixed(2);
}

function parseAmount(raw) {
  const value = raw.trim().replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x6f0)).replaceAll('٫', '.')
    .replace(/(?<=\d)[,٬](?=\d{3}\b)/g, '');
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(value)) return null;
  const [riyal, halala = ''] = value.split('.');
  return Number(riyal) * 100 + Number(halala.padEnd(2, '0'));
}

function monthToolbar(context, month, filter, facilities) {
  return `<div class="utils-month-controls">
    <label class="utils-filter"><span>شهر الفاتورة</span><input type="month" name="month" required min="1900-01" max="9999-12" value="${context.escape(month)}"></label>
    ${labeled(context, 'service', 'نوع الخدمة', [['', 'كل الخدمات'], ...serviceChoices], filter.service)}
    ${labeled(context, 'asset_id', 'المنشأة', [['', 'كل المنشآت'], ...facilitiesChoices(facilities)], filter.asset_id)}
  </div>`;
}

function monthStats(context, summary, anticipated) {
  const fallback = { total_halalas: null, recorded: null, missing: null, no_account: null };
  const { total_halalas: sum, recorded, missing, no_account: noAccount } = summary || fallback;
  const value = anticipated === undefined ? sum : anticipated;
  return `<div class="utils-month-kpis">
    <div class="utils-stat utils-stat-total"><span>${context.icon('file', 18)}إجمالي الفواتير</span><strong>${value == null ? '—' : `<bdi>${amountText(value)}</bdi> <small>ر.س</small>`}</strong></div>
    <div class="utils-stat"><span>${context.icon('check', 18)}الفواتير المسجّلة</span><strong>${recorded == null ? '—' : countText(recorded)}</strong></div>
    <div class="utils-stat utils-stat-missing"><span>${context.icon('clock', 18)}بانتظار القيمة</span><strong>${missing == null ? '—' : countText(missing)}</strong></div>
    <div class="utils-stat"><span>${context.icon('link', 18)}الخدمات بلا حساب</span><strong>${noAccount == null ? '—' : countText(noAccount)}</strong></div>
  </div>`;
}

function monthlyTable(context, rows, month, drafts, editable) {
  const { escape, icon } = context;
  return `<table class="utils-bill-table">
    <thead><tr><th scope="col">المنشأة والخدمة</th><th scope="col">رقم العداد أو الخدمة</th><th scope="col">رقم الحساب</th><th scope="col">القيمة (ر.س)</th><th scope="col">الحالة والسجل</th></tr></thead>
    <tbody>${rows.map((row) => {
      const draft = drafts.get(row.account_id);
      const account = row.account_number ? `<bdi>${escape(row.account_number)}</bdi>` : '<span class="utils-no-account">—</span>';
      const dates = [
        row.effective_from?.startsWith(month) && new Date(`${row.effective_from}T00:00:00Z`).getUTCDate() > 1 ? `من ${context.formatDate(row.effective_from)}` : '',
        row.effective_to?.startsWith(month) ? `حتى ${context.formatDate(row.effective_to)}` : '',
      ].filter(Boolean).join(' · ');
      const path = `#utilities/${encodeURIComponent(row.service_id)}`;
      const accessibleLabel = escape(`قيمة فاتورة ${typeName(row.service)} للحساب ${row.account_number || ''} في ${row.asset_name}`);
      const field = editable && row.account_id ? `<label class="utils-amount-input">
        <span class="record-visually-hidden">${accessibleLabel}</span><input data-utils-amount="${escape(row.account_id)}" type="text" inputmode="decimal"
          autocomplete="off" spellcheck="false" maxlength="18" dir="ltr" placeholder="0.00" value="${escape(draft ? draft.raw : amountInput(row.amount_halalas))}"${draft?.valid === false ? ' aria-invalid="true"' : ''}>
      </label>` : (row.amount_halalas == null ? '<span class="utils-no-account">—</span>' : `<bdi>${amountText(row.amount_halalas)}</bdi>`);
      return `<tr>
        <td class="utils-bill-main"><span>${utilityBadge(context, row.service)}<strong><bdi>${escape(row.asset_name)}</bdi></strong></span></td>
        <td class="utils-bill-meter" data-mobile-label="${row.service === 'internet' ? 'الخدمة' : 'العداد'}"><bdi>${escape(row.meter_number)}</bdi></td>
        <td class="utils-bill-account" data-mobile-label="الحساب">${account}${dates ? `<small>${dates}</small>` : ''}</td>
        <td class="utils-bill-amount" data-mobile-label="القيمة (ر.س)">${field}</td>
        <td class="utils-bill-status">${billStatus(row)}<a class="utils-row-detail" href="${path}" title="فتح سجل الحساب" aria-label="فتح سجل ${escape(row.meter_number)}">${icon('chevronLeft', 17)}</a></td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;
}

async function renderMonthly(context, state, facilities) {
  const { escape, icon } = context;
  const editable = context.can('utilities:edit');
  const filter = state.monthly;
  const root = preparePage(context, 'monthly', `<section class="panel utils-month" aria-labelledby="utils-month-title">
    <header class="utils-panel-head"><div><h2 id="utils-month-title">إدخال الفواتير الشهرية</h2><p>أدخل قيمة الفاتورة للحساب الساري في الشهر المحدّد.</p></div>
      <div class="utils-month-head-tools"><span class="utils-month-badge">${icon('calendar', 18)}<span data-utils-month-label></span></span>
      <div data-utils-month-downloads></div></div></header>
    <form class="utils-month-form">${monthToolbar(context, state.month, filter, facilities)}
      <div data-utils-kpis>${monthStats(context)}</div>
      <div data-utils-month-rows aria-busy="true">${loading('جارٍ تحميل الحسابات…')}</div>
      ${editable ? `<div class="utils-savebar">
        <div><p data-utils-edit-count aria-live="polite"></p><p class="form-error" data-utils-save-error role="alert"></p></div>
        <div>${button(context, 'تجاهل التعديلات', 'close', 'reset-month')}<button type="submit" class="button primary" disabled>${icon('check', 17)}حفظ الفواتير</button></div>
      </div>` : ''}
    </form>
  </section>`);
  const form = root.querySelector('form');
  const results = root.querySelector('[data-utils-month-rows]');
  const statArea = root.querySelector('[data-utils-kpis]');
  const label = root.querySelector('[data-utils-month-label]');
  const downloads = root.querySelector('[data-utils-month-downloads]');
  const save = form.querySelector('[type="submit"]');
  const reset = form.querySelector('[data-utility-action="reset-month"]');
  const errors = form.querySelector('[data-utils-save-error]');
  const editCount = form.querySelector('[data-utils-edit-count]');
  let request;
  let report;
  let saving = false;

  function draftFor(month = state.month) {
    if (!state.drafts.has(month)) state.drafts.set(month, new Map());
    return state.drafts.get(month);
  }

  function updateChanged() {
    if (!editable) return;
    const drafts = draftFor();
    const invalid = [...drafts.values()].some((draft) => !draft.valid);
    save.disabled = saving || !drafts.size || invalid;
    reset.disabled = saving || !drafts.size;
    editCount.textContent = drafts.size ? `عدد الفواتير بانتظار الحفظ ${countText(drafts.size)}` : 'التغييرات المحفوظة تظهر في التقرير الشهري.';
    if (invalid) errors.textContent = 'راجع القيم المميزة وأدخل مبلغًا صحيحًا حتى خانتين عشريتين.';
    if (report) {
      let estimated = report.summary.total_halalas;
      let recorded = report.summary.recorded;
      let missing = report.summary.missing;
      for (const row of report.rows) {
        const draft = drafts.get(row.account_id);
        if (!draft?.valid) continue;
        estimated += draft.amount - (row.amount_halalas ?? 0);
        if (row.amount_halalas == null) { recorded++; missing--; }
      }
      statArea.innerHTML = monthStats(context, { ...report.summary, recorded, missing }, estimated);
    }
  }

  function draw(data) {
    report = data;
    statArea.innerHTML = monthStats(context, report.summary);
    results.innerHTML = report.rows.length ? monthlyTable(context, report.rows, report.month, draftFor(), editable)
      : empty(context, 'لا توجد حسابات لهذا الشهر', 'اختر شهرًا أو منشأة أخرى، أو أضف حسابًا ساريًا خلال الشهر المطلوب.');
    updateChanged();
  }

  async function load() {
    request?.abort();
    const active = new AbortController();
    request = active;
    report = null;
    label.textContent = displayMonth(state.month);
    downloads.innerHTML = reportLinks(context, 'bills', { month: state.month, ...filter }, { compact: true });
    results.setAttribute('aria-busy', 'true');
    results.innerHTML = loading('جارٍ تحميل الحسابات…');
    statArea.innerHTML = monthStats(context);
    if (errors) errors.textContent = '';
    updateChanged();
    try {
      const data = await context.api(`${apiRoot}/monthly?${getParams({ month: state.month, ...filter })}`, { signal: active.signal });
      if (!root.isConnected || active.signal.aborted) return;
      draw(data);
    } catch (error) {
      if (root.isConnected && !active.signal.aborted) results.innerHTML = empty(context, 'تعذّر تحميل الحسابات', escape(error.message), button(context, 'إعادة المحاولة', 'history', 'retry-month'));
    } finally {
      if (request === active && root.isConnected) results.setAttribute('aria-busy', 'false');
    }
  }

  form.addEventListener('change', ({ target }) => {
    if (target.name === 'month' && allowedMonth(target.value)) state.month = target.value;
    else if (target.name === 'service' || target.name === 'asset_id') filter[target.name] = target.value;
    else return;
    load();
  });
  form.addEventListener('input', ({ target }) => {
    if (!report || !target.dataset.utilsAmount) return;
    const row = report.rows.find((item) => item.account_id === target.dataset.utilsAmount);
    if (!row) return;
    const amount = parseAmount(target.value);
    const drafts = draftFor();
    const unchanged = (amount !== null && amount === row.amount_halalas) || (!target.value.trim() && row.amount_halalas == null);
    if (unchanged) drafts.delete(row.account_id);
    else drafts.set(row.account_id, { raw: target.value, amount, valid: amount !== null, account_id: row.account_id, service_id: row.service_id });
    if (!unchanged && amount === null) target.setAttribute('aria-invalid', 'true');
    else target.removeAttribute('aria-invalid');
    errors.textContent = '';
    updateChanged();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!editable || saving || save.disabled) return;
    const month = state.month;
    const drafts = draftFor(month);
    const rows = [...drafts.values()].slice(0, 500).map(({ account_id, service_id, amount }) => ({ account_id, service_id, amount_halalas: amount }));
    const filters = [...form.querySelectorAll('select, input')];
    saving = true;
    request?.abort();
    filters.forEach((control) => { control.disabled = true; });
    errors.textContent = '';
    updateChanged();
    try {
      const next = await context.api(`${apiRoot}/monthly`, { method: 'POST', body: { month, ...filter, rows } });
      for (const { account_id } of rows) drafts.delete(account_id);
      if (root.isConnected) {
        draw(next);
        context.toast(drafts.size ? `تم حفظ ${countText(rows.length)} فاتورة. باقي التعديلات جاهزة للحفظ.` : 'تم حفظ فواتير الشهر.');
      }
    } catch (error) {
      if (root.isConnected) errors.textContent = error.message;
    } finally {
      saving = false;
      if (root.isConnected) {
        filters.forEach((control) => { control.disabled = false; });
        results.setAttribute('aria-busy', 'false');
        updateChanged();
      }
    }
  });
  root.addEventListener('click', (event) => {
    const actionName = event.target.closest('[data-utility-action]')?.dataset.utilityAction;
    if (actionName === 'reset-month' && !saving && report) {
      draftFor().clear();
      errors.textContent = '';
      draw(report);
    } else if (actionName === 'retry-month' && !saving) load();
  });
  bindAddActions(context, root, facilities, load, () => state.month === currentMonth() ? localDay.format() : `${state.month}-01`);
  await load();
}

function accountState(record, account, today) {
  if (record.current_account_id === account.id) return ['سارٍ الآن', 'utils-status-paid'];
  if (account.effective_from > today) return ['موعد مستقبلي', 'utils-status-saved'];
  return ['حساب سابق', ''];
}

function detailHeader(context, record, editable) {
  const { escape, icon } = context;
  const facility = [record.asset_name, record.company_name].filter(Boolean).map((name) => `<bdi>${escape(name)}</bdi>`).join(' · ');
  return `<header class="utils-detail-head">
    <a class="utils-back" href="#utilities">${icon('chevronRight', 16)}العودة إلى سجل العدادات</a>
    <div class="utils-detail-title">
      <span class="utils-detail-emblem utils-type-${record.service}">${symbol(context, record.service, 27)}</span>
      <div><div class="utils-detail-badges">${utilityBadge(context, record.service)}${record.archived ? '<span class="utils-status">مؤرشف</span>' : ''}</div>
        <h1>${record.provider ? `<bdi>${escape(record.provider)}</bdi>` : typeName(record.service)}</h1><p>${facility}</p>
      </div>
      ${editable ? `<div class="utils-detail-actions">
        ${record.archived ? button(context, 'إعادة تنشيط السجل', 'history', 'restore', 'primary') :
          button(context, record.current_account_number ? 'تسجيل تغيير الحساب' : 'إضافة رقم حساب', 'plus', 'add-account', 'primary') +
          button(context, 'تعديل بيانات الخدمة', 'pencil', 'edit-service')}
      </div>` : ''}
    </div>
    <dl class="utils-number-cards">
      <div><dt>${icon('building', 17)}${fixedNumberLabel(record.service)}</dt><dd><bdi>${escape(record.meter_number)}</bdi></dd></div>
      <div><dt>${icon('link', 17)}رقم الحساب الحالي</dt><dd>${record.current_account_number ? `<bdi>${escape(record.current_account_number)}</bdi>` : 'بلا حساب حالي'}</dd></div>
      ${record.current_account_start ? `<div><dt>${icon('calendar', 17)}بداية الحساب الحالي</dt><dd>${context.formatDate(record.current_account_start)}</dd></div>` : ''}
    </dl>
    ${record.notes ? `<p class="utils-notes" dir="auto">${escape(record.notes)}</p>` : ''}
  </header>`;
}

function accountBills(context, record, account, open) {
  const { escape } = context;
  const [status, tone] = accountState(record, account, localDay.format());
  const bills = [...account.bills].sort((left, right) => right.month.localeCompare(left.month));
  return `<details class="utils-account" data-account-id="${escape(account.id)}"${open ? ' open' : ''}>
    <summary><span class="utils-account-line">
      <span class="utils-timeline-dot ${tone}"></span>
      <span class="utils-account-number"><strong><bdi>${escape(account.account_number)}</bdi></strong><small>${context.formatDate(account.effective_from)} – ${account.effective_to ? context.formatDate(account.effective_to) : 'مفتوح'}</small></span>
      <span class="utils-account-meta"><span class="utils-status ${tone}">${status}</span><small>عدد الفواتير ${countText(bills.length)}</small></span>
      ${context.icon('chevronDown', 17)}
    </span></summary>
    <div class="utils-account-content">
      ${account.notes ? `<p class="utils-notes" dir="auto">${escape(account.notes)}</p>` : ''}
      ${bills.length ? `<table class="utils-history-table">
        <thead><tr><th scope="col">الشهر</th><th scope="col">القيمة (ر.س)</th><th scope="col">الحالة</th><th scope="col">الإدخال</th></tr></thead>
        <tbody>${bills.map((bill) => `<tr><td>${displayMonth(bill.month)}</td><td><bdi>${amountText(bill.amount_halalas)}</bdi></td>
          <td>${billStatus({ ...bill, account_id: account.id })}</td><td><a class="utils-text-link" href="#utilities/monthly" data-bill-month="${escape(bill.month)}">${context.icon('calendar', 14)}عرض الشهر</a></td></tr>`).join('')}</tbody>
      </table>` : '<p class="utils-no-bills">لا توجد فواتير مسجّلة لهذا الحساب.</p>'}
    </div>
  </details>`;
}

async function renderService(context, id, state, facilities) {
  const { root } = context;
  let record = await context.api(rowPath(id));
  if (!root.isConnected) return;
  const editable = context.can('utilities:edit');
  function draw() {
    if (!root.isConnected) return;
    const open = new Map([...root.querySelectorAll('.utils-account')].map((section) => [section.dataset.accountId, section.open]));
    root.innerHTML = `<div class="utils-view utils-detail">
      ${detailHeader(context, record, editable)}
      <section class="panel utils-history" aria-labelledby="utils-history-title">
        <header class="utils-panel-head"><div><h2 id="utils-history-title">سجل الحسابات السابقة والحالية</h2><p>تظهر مدة سريان كل حساب والفواتير المسجّلة عليه.</p></div>
          ${record.archived ? '' : `<a class="button secondary" href="#utilities/monthly" data-bill-month="${state.month}">${context.icon('calendar', 17)}إدخال فاتورة شهرية</a>`}</header>
        ${record.accounts.length ? `<div class="utils-accounts">${record.accounts.map((account, index) =>
          accountBills(context, record, account, open.get(account.id) ?? (account.id === record.current_account_id || (!record.current_account_id && index === 0))),
        ).join('')}</div>` : empty(context, 'لا توجد أرقام حساب لهذا العداد', 'تظهر أرقام الحساب ومدد سريانها هنا عند إضافتها.')}
      </section>
      ${editable && !record.archived ? `<div class="utils-archive-action">${button(context, 'أرشفة العداد', 'archive', 'archive')}</div>` : ''}
    </div>`;
  }
  function save(next) { record = next; draw(); }
  draw();
  root.addEventListener('click', (event) => {
    const monthLink = event.target.closest('[data-bill-month]');
    if (monthLink) {
      state.month = monthLink.dataset.billMonth;
      Object.assign(state.monthly, { asset_id: record.asset_id, service: record.service });
      return;
    }
    const trigger = event.target.closest('[data-utility-action]');
    if (!trigger || trigger.disabled || !editable) return;
    switch (trigger.dataset.utilityAction) {
      case 'add-account': accountEditor(context, record, save, localDay.format()); break;
      case 'edit-service': serviceEditor(context, facilities, save, record); break;
      case 'archive':
        utilityDialog(context, 'أرشفة العداد', 'أرشفة العداد', '<p class="record-field-full">سيبقى سجل الحسابات والفواتير متاحًا بعد الأرشفة.</p>',
          () => context.api(rowPath(record.id), { method: 'PATCH', body: { archived: true } }),
          (next) => { save(next); context.toast('تمت أرشفة العداد.'); });
        break;
      case 'restore':
        trigger.disabled = true;
        context.api(rowPath(record.id), { method: 'PATCH', body: { archived: false } })
          .then((next) => { save(next); context.toast('تمت إعادة تنشيط العداد.'); })
          .catch((error) => context.toast(error.message, 'error')).finally(() => { trigger.disabled = false; });
        break;
    }
  });
}

function statementGroups(context, data) {
  if (!data.totals.by_facility.length) return empty(context, 'لا يوجد سجل لهذا الشهر', 'اختر شهرًا أو أزل أحد الفلاتر.');
  return `<div class="utils-facility-totals">
    <h3>إجمالي الفواتير حسب المنشأة</h3>
    <ul>${data.totals.by_facility.map((group) => `<li><div><strong><bdi>${context.escape(group.asset_name)}</bdi></strong>
      <small><bdi>${context.escape(group.company_name)}</bdi></small></div>
      <span class="utils-facility-recorded">مسجّلة ${countText(group.recorded)} · غير مدخلة ${countText(group.missing)}</span>
      <strong><bdi>${amountText(group.total_halalas)}</bdi> <small>ر.س</small></strong></li>`).join('')}</ul>
  </div>`;
}

async function renderStatements(context, state, facilities) {
  const { icon, escape } = context;
  const filter = state.monthly;
  const root = preparePage(context, 'statements', `<section class="panel utils-statements" aria-labelledby="utils-statements-title">
    <header class="utils-panel-head"><div><h2 id="utils-statements-title">تصدير التقارير</h2><p>اختر المنشأة والخدمة والشهر قبل التنزيل.</p></div></header>
    <form class="utils-report-form">${monthToolbar(context, state.month, filter, facilities)}</form>
    <div class="utils-report-cards">
      <article class="utils-report-card">
        <span class="utils-report-icon">${icon('building', 24)}</span>
        <div><h3>كشف العدادات والحسابات</h3><p>أرقام العدادات والحسابات الحالية والسابقة ومدد سريانها.</p></div><div data-utils-meter-report></div>
      </article>
      <article class="utils-report-card">
        <span class="utils-report-icon">${icon('file', 24)}</span>
        <div><h3>كشف الفواتير الشهري</h3><p>قيم الفواتير لكل حساب وإجمالي كل منشأة وخدمة.</p></div><div data-utils-bill-report></div>
      </article>
    </div>
    <div data-utils-statement-results aria-busy="true">${loading('جارٍ إعداد ملخص الفواتير…')}</div>
  </section>`);
  const results = root.querySelector('[data-utils-statement-results]');
  let request;
  async function load() {
    request?.abort();
    const active = new AbortController();
    request = active;
    root.querySelector('[data-utils-meter-report]').innerHTML = reportLinks(context, 'meters', filter);
    root.querySelector('[data-utils-bill-report]').innerHTML = reportLinks(context, 'bills', { month: state.month, ...filter });
    results.setAttribute('aria-busy', 'true');
    results.innerHTML = loading('جارٍ إعداد ملخص الفواتير…');
    try {
      const data = await context.api(`${apiRoot}/monthly?${getParams({ month: state.month, ...filter })}`, { signal: active.signal });
      if (root.isConnected && !active.signal.aborted) results.innerHTML = `<div class="utils-statement-caption">${icon('calendar', 17)}${displayMonth(state.month)}</div>` +
        monthStats(context, data.summary) + statementGroups(context, data);
    } catch (error) {
      if (root.isConnected && !active.signal.aborted) results.innerHTML = empty(context, 'تعذّر تحميل ملخص الشهر', escape(error.message), button(context, 'إعادة المحاولة', 'history', 'retry-report'));
    } finally {
      if (request === active && root.isConnected) results.setAttribute('aria-busy', 'false');
    }
  }
  const form = root.querySelector('form');
  form.addEventListener('submit', (event) => event.preventDefault());
  form.addEventListener('change', ({ target }) => {
    if (target.name === 'month' && allowedMonth(target.value)) state.month = target.value;
    else if (target.name === 'service' || target.name === 'asset_id') filter[target.name] = target.value;
    else return;
    load();
  });
  results.addEventListener('click', (event) => {
    if (event.target.closest('[data-utility-action="retry-report"]')) load();
  });
  bindAddActions(context, root, facilities, (saved) => context.go(`utilities/${encodeURIComponent(saved.id)}`));
  await load();
}

function utilityField(context, name, label, data = {}, { type = 'text', choices, required = false, max = 150, full = false, autofocus = false, disabled = false } = {}) {
  const { escape } = context;
  const attributes = `name="${name}"${required ? ' required' : ''}${autofocus ? ' autofocus' : ''}${disabled ? ' disabled' : ''}`;
  const value = data?.[name] ?? '';
  let editor;
  if (choices) editor = `<select ${attributes}>${choice(context, choices, value)}</select>`;
  else if (type === 'textarea') editor = `<textarea ${attributes} rows="3" maxlength="${max}" dir="auto">${escape(value)}</textarea>`;
  else editor = `<input type="${type}" ${attributes} value="${escape(value)}"${type === 'text' ? ` maxlength="${max}" dir="auto"` : ''}>`;
  return `<div class="record-field${full ? ' record-field-full' : ''}" data-utility-field="${name}"><label><span class="record-label">${label}</span>${editor}
    <span class="record-field-error" hidden></span></label></div>`;
}

function reportFieldErrors(form, caught) {
  form.querySelector('[role="alert"]').textContent = caught?.message || '';
  for (const field of form.querySelectorAll('[data-utility-field]')) {
    const description = field.querySelector('.record-field-error');
    const control = field.querySelector('input,select,textarea');
    const error = caught?.fields?.[field.dataset.utilityField];
    description.hidden = !error;
    description.textContent = error || '';
    if (error) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
  }
  if (caught) form.querySelector('[aria-invalid="true"]')?.focus();
}

function utilityDialog(context, title, saveLabel, fields, save, onSave) {
  const node = context.dialog(title, `<form class="record-form utils-dialog">
    <div class="record-form-grid">${fields}</div>
    <p class="form-error record-form-error" role="alert"></p>
    <div class="record-form-actions"><button type="button" class="button secondary" data-cancel>إلغاء</button>
      <button type="submit" class="button primary">${context.icon('check', 17)}${saveLabel}</button></div>
  </form>`);
  const form = node.querySelector('form');
  const cancel = node.querySelector('[data-cancel]');
  const submit = node.querySelector('[type="submit"]');
  cancel.addEventListener('click', () => context.closeDialog(node));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    reportFieldErrors(form);
    submit.disabled = true;
    cancel.disabled = true;
    try {
      const saved = await save(Object.fromEntries(new FormData(form)));
      context.closeDialog(node);
      onSave(saved);
    } catch (error) {
      if (node.open) reportFieldErrors(form, error);
      else context.toast(error.message, 'error');
    } finally {
      submit.disabled = false;
      cancel.disabled = false;
    }
  });
  return { node, form, submit };
}

function facilityOptionList(facilities) {
  return [['', 'اختر المنشأة'], ...facilitiesChoices(facilities)];
}

function serviceEditor(context, facilities, onSave, current, effectiveDate = localDay.format()) {
  const creation = !current;
  const details = [utilityField(context, 'asset_id', 'المنشأة المسجّلة', current, {
    choices: facilityOptionList(facilities), required: true, full: true, autofocus: creation, disabled: !creation,
  }), utilityField(context, 'service', 'نوع الخدمة', current ?? { service: 'water' }, {
    choices: serviceChoices, required: true, disabled: !creation,
  }), utilityField(context, 'meter_number', 'رقم العداد أو الخدمة الثابت', current, {
    required: true, max: 120, disabled: !creation,
  }), utilityField(context, 'provider', 'مزود الخدمة', current, { max: 150, full: true, autofocus: !creation })];
  if (creation) {
    details.push(
      utilityField(context, 'account_number', 'رقم الحساب الأول', {}, { max: 120 }),
      utilityField(context, 'effective_from', 'تاريخ سريان الحساب', { effective_from: effectiveDate }, { type: 'date' }),
    );
  }
  details.push(utilityField(context, 'notes', 'ملاحظات', current, { type: 'textarea', max: 4000, full: true }));
  utilityDialog(context, creation ? 'إضافة عداد وحساب' : 'تعديل بيانات الخدمة', creation ? 'تسجيل العداد' : 'حفظ التعديلات', details.join(''),
    (body) => {
      if (!body.account_number) delete body.effective_from;
      return context.api(creation ? apiRoot : rowPath(current.id), { method: creation ? 'POST' : 'PATCH', body });
    },
    (saved) => { context.toast(creation ? 'تم تسجيل العداد.' : 'تم حفظ التعديلات.'); onSave(saved); });
}

function accountEditor(context, record, onSave, effectiveFrom) {
  const { escape } = context;
  const notice = `<div class="utils-dialog-meter record-field-full"><span>${utilityBadge(context, record.service)}</span>
    <span>العداد الثابت <bdi>${escape(record.meter_number)}</bdi></span>
    ${record.current_account_number ? `<span>الحساب الحالي <bdi>${escape(record.current_account_number)}</bdi></span>` : ''}</div>`;
  const fields = [
    notice,
    utilityField(context, 'account_number', 'رقم الحساب الجديد', {}, { required: true, max: 120, autofocus: true }),
    utilityField(context, 'effective_from', 'تاريخ سريان الحساب', { effective_from: effectiveFrom }, { type: 'date', required: true }),
    utilityField(context, 'notes', 'ملاحظات عن تغيير الحساب', {}, { type: 'textarea', max: 4000, full: true }),
  ].join('');
  utilityDialog(context, 'تسجيل رقم حساب', 'حفظ الحساب', fields,
    (body) => context.api(rowPath(record.id, 'accounts'), { method: 'POST', body }),
    (saved) => { context.toast('تم حفظ الحساب في سجل العداد.'); onSave(saved); });
}

function existingAccountEditor(context, facilities, onSave, effectiveFrom) {
  const fields = [
    utilityField(context, 'asset_id', 'المنشأة المسجّلة', {}, { choices: facilityOptionList(facilities), required: true, autofocus: true }),
    utilityField(context, 'service', 'نوع الخدمة', { service: 'water' }, { choices: serviceChoices, required: true }),
    utilityField(context, 'service_id', 'العداد', {}, { choices: [['', 'اختر المنشأة والخدمة أولاً']], required: true, disabled: true, full: true }),
    utilityField(context, 'account_number', 'رقم الحساب الجديد', {}, { required: true, max: 120 }),
    utilityField(context, 'effective_from', 'تاريخ سريان الحساب', { effective_from: effectiveFrom }, { type: 'date', required: true }),
    utilityField(context, 'notes', 'ملاحظات', {}, { type: 'textarea', max: 4000, full: true }),
  ].join('');
  const { form, node, submit } = utilityDialog(context, 'إضافة حساب لعداد موجود', 'حفظ الحساب', fields,
    ({ service_id, account_number, effective_from, notes }) => context.api(rowPath(service_id, 'accounts'), { method: 'POST', body: { account_number, effective_from, notes } }),
    (saved) => { context.toast('تم حفظ الحساب في سجل العداد.'); onSave(saved); });
  const list = form.elements.service_id;
  let request;
  submit.disabled = true;
  node.addEventListener('close', () => request?.abort());
  form.addEventListener('change', async ({ target }) => {
    if (target === list) {
      submit.disabled = !list.value;
      return;
    }
    if (target.name !== 'asset_id' && target.name !== 'service') return;
    request?.abort();
    const assetId = form.elements.asset_id.value;
    const service = form.elements.service.value;
    list.disabled = true;
    submit.disabled = true;
    reportFieldErrors(form);
    if (!assetId || !service) {
      list.innerHTML = choice(context, [['', 'اختر المنشأة والخدمة أولاً']], '');
      return;
    }
    const active = new AbortController();
    request = active;
    list.innerHTML = choice(context, [['', 'جارٍ تحميل العدادات…']], '');
    try {
      const params = getParams({ asset_id: assetId, service, status: 'active', limit: 100 });
      const { services } = await context.api(`${apiRoot}?${params}`, { signal: active.signal });
      if (!node.open || active.signal.aborted) return;
      const meters = services.map((item) => [item.id, [item.meter_number, item.current_account_number].filter(Boolean).join(' · ')]);
      list.innerHTML = choice(context, [['', meters.length ? 'اختر رقم العداد' : 'لا يوجد عداد لهذه الخدمة'], ...meters], '');
      list.disabled = !meters.length;
    } catch (error) {
      if (node.open && !active.signal.aborted) reportFieldErrors(form, error);
    }
  });
}

function accountChoice(context, facilities, onSave, date) {
  const node = context.dialog('إضافة رقم حساب', `<div class="utils-account-choice">
    <button type="button" data-choice="existing"><span>${context.icon('link', 21)}</span><span><strong>لعداد مسجّل</strong><small>أضف رقم الحساب مع الحفاظ على السجل السابق.</small></span>${context.icon('chevronLeft', 16)}</button>
    <button type="button" data-choice="new"><span>${context.icon('plus', 21)}</span><span><strong>لعداد أو خدمة جديدة</strong><small>سجّل العداد والحساب لأول مرة.</small></span>${context.icon('chevronLeft', 16)}</button>
  </div>`);
  node.querySelector('.utils-account-choice').addEventListener('click', (event) => {
    const control = event.target.closest('[data-choice]');
    if (!control) return;
    context.closeDialog(node);
    if (control.dataset.choice === 'new') serviceEditor(context, facilities, onSave, null, date);
    else existingAccountEditor(context, facilities, onSave, date);
  });
}

export async function renderUtilities(context, id) {
  const { root } = context;
  if (!context.can('utilities:view')) {
    root.innerHTML = `<div class="utils-view panel">${empty(context, 'قسم المرافق مقيّد', 'حسابك لا يملك صلاحية عرض فواتير المرافق.')}</div>`;
    return;
  }
  const state = pageState(context);
  const facilities = await context.api(`${apiRoot}/facilities`);
  if (!root.isConnected) return;
  if (id === 'monthly') return renderMonthly(context, state, facilities);
  if (id === 'statements') return renderStatements(context, state, facilities);
  if (id) return renderService(context, id, state, facilities);
  return renderRegistry(context, state, facilities);
}
