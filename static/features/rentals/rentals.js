const apiRoot = '/api/rentals';
const pageSize = 20;
const states = new WeakMap();
const riyadhDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' });
const number = new Intl.NumberFormat('ar-SA-u-nu-latn');
const currency = new Intl.NumberFormat('ar-SA-u-nu-latn', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('ar-SA-u-nu-latn', { style: 'percent', maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh',
});
const collectionStatuses = [
  ['', 'كل الحالات'], ['overdue', 'متأخر'], ['unpaid', 'غير محصّل'], ['partial', 'محصّل جزئيًا'], ['paid', 'محصّل بالكامل'],
];
const paymentStates = { paid: 'محصّل بالكامل', partial: 'محصّل جزئيًا', unpaid: 'غير محصّل' };
const rentalSections = [
  ['collection', 'كشف التحصيل', 'file'],
  ['units', 'العقارات والعقود', 'building'],
];
const workbookFields = [
  ['الوحدة والمستأجر', [
    ['unit_type', 'نوع الوحدة'], ['tenant_name', 'اسم المستأجر'], ['tenant_phone', 'هاتف المستأجر'],
  ]],
  ['الفترة والعقد', [
    ['period_starts_on', 'بداية الفترة'], ['period_ends_on', 'نهاية الفترة'],
    ['contract_starts_on', 'بداية العقد'], ['contract_ends_on', 'نهاية العقد'],
  ]],
  ['مبالغ الإيجار والضريبة', [
    ['unit_value_halalas', 'قيمة الوحدة'], ['annual_rent_halalas', 'الإيجار السنوي'],
    ['rent_due_halalas', 'الإيجار المستحق'], ['rent_paid_halalas', 'الإيجار المحصّل'],
    ['rent_cash_halalas', 'إيجار نقدي'], ['rent_transfer_halalas', 'إيجار تحويل'],
    ['tax_paid_halalas', 'الضريبة المحصّلة'], ['tax_cash_halalas', 'ضريبة نقدية'],
    ['tax_transfer_halalas', 'ضريبة تحويل'], ['rent_remaining_halalas', 'الإيجار المتبقي'],
    ['total_halalas', 'الإجمالي المسجّل'],
  ]],
];

const today = () => riyadhDate.format();
const amount = (halalas) => currency.format((halalas ?? 0) / 100);
const decimal = (halalas) => halalas == null ? '' : (halalas / 100).toFixed(2);
const count = (value) => number.format(value ?? 0);
const date = (context, value) => value ? context.formatDate(value) : '—';

function path(...parts) {
  return [apiRoot, ...parts.map((value) => encodeURIComponent(value))].join('/');
}

function route(...parts) {
  return ['rentals', ...parts.filter(Boolean).map((value) => encodeURIComponent(value))].join('/');
}

function range(kind = 'year') {
  const now = today();
  const year = now.slice(0, 4);
  if (kind === 'year') return { from: `${year}-01-01`, to: `${year}-12-31` };
  const month = now.slice(0, 7);
  const last = new Date(Date.UTC(+year, +month.slice(5), 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${last}` };
}

function stateFor(context) {
  let state = states.get(context.user);
  if (!state) {
    state = {
      collection: { ...range(), status: '', property_id: '', q: '', offset: 0 },
      units: { property_id: '', q: '', offset: 0 },
      review: { property_name: '', review: 'needs_review', q: '', offset: 0 },
    };
    states.set(context.user, state);
  }
  return state;
}

function params(entries) {
  return new URLSearchParams(Object.entries(entries).filter(([, value]) => value !== '' && value != null));
}

function choices(context, options, selected) {
  return options.map(([value, label]) => `<option value="${context.escape(value)}"${value === selected ? ' selected' : ''}>${context.escape(label)}</option>`).join('');
}

function propertyOptions(properties, first) {
  return [['', first], ...properties.map(({ id, name }) => [id, name])];
}

function action(context, label, icon, key, variant = 'secondary', value = '') {
  return `<button type="button" class="button ${variant}" data-rent-action="${key}"${value ? ` data-rent-id="${context.escape(value)}"` : ''}>${context.icon(icon, 17)}${label}</button>`;
}

function link(context, label, icon, href, variant = 'secondary') {
  return `<a class="button ${variant}" href="#${href}">${context.icon(icon, 17)}${label}</a>`;
}

function empty(context, title, hint, control = '') {
  return `<div class="rent-empty"><span>${context.icon('file', 24)}</span><div><strong>${title}</strong><p>${hint}</p></div>${control}</div>`;
}

function loading(label = 'جارٍ تحميل بيانات الإيجارات…') {
  return `<div class="loading-block" role="status"><span class="loader"></span>${label}</div>`;
}

function badge(record) {
  const state = Object.hasOwn(paymentStates, record.status) ? record.status : 'unpaid';
  return `<span class="rent-state rent-state-${state}">${paymentStates[state]}</span>` +
    (record.overdue ? '<span class="rent-state rent-state-overdue">متأخر</span>' : '');
}

function money(value) {
  return `<bdi>${amount(value)}</bdi> <small>ر.س</small>`;
}

function navigation(context, tab) {
  return `<nav class="rent-tabs" aria-label="أقسام إدارة الإيجارات">
    ${rentalSections.map(([key, label, icon]) => `<a href="#${route(key === 'collection' ? '' : key)}"${tab === key ? ' aria-current="page"' : ''}>${context.icon(icon, 18)}${label}</a>`).join('')}
  </nav>`;
}

function rentalsHeader(context, tab) {
  const shortcut = tab !== 'review' ? link(context, 'مراجعة السجلات', 'alert', route('review')) :
    link(context, 'كشف التحصيل', 'chevronRight', route());
  return `<header>${context.featureHeading('إدارة الإيجارات', 'التحصيل والعقود حسب العقار', shortcut, ['key', 'building', 'file'])}
    ${navigation(context, tab)}</header>`;
}

function filterSelect(context, name, label, options, value) {
  return `<label class="rent-filter"><span>${label}</span><select name="${name}">${choices(context, options, value)}</select></label>`;
}

function searchField(context, value, placeholder) {
  return `<label class="rent-search"><span class="record-visually-hidden">عبارة البحث</span>${context.icon('search', 18)}
    <input name="q" type="search" autocomplete="off" dir="auto" maxlength="160" value="${context.escape(value)}" placeholder="${placeholder}"></label>`;
}

function exportLinks(context, filters) {
  const query = context.escape(params(filters).toString());
  return `<details class="rent-report-menu">
    <summary class="button secondary">${context.icon('download', 17)}تنزيل التقرير${context.icon('chevronDown', 15)}</summary>
    <div class="rent-report-options">
      <a href="${apiRoot}/reports/collections.pdf?${query}" download>${context.icon('file', 17)}ملف PDF</a>
      <a href="${apiRoot}/reports/collections.xlsx?${query}" download>${context.icon('grid', 17)}جدول بيانات</a>
    </div></details>`;
}

function collectionStats(context, data) {
  const due = data?.total_due_halalas ?? 0;
  const paid = data?.total_paid_halalas ?? 0;
  const remaining = data?.total_remaining_halalas ?? 0;
  const cells = [
    ['المستحق', 'calendar', due, 'due', 'إيجار وضريبة'],
    ['المحصّل', 'check', paid, 'paid', 'إجمالي التحصيل'],
    ['المتبقي', 'clock', remaining, 'remaining', `الفترات المتأخرة ${count(data?.overdue_count)}`],
    ['نسبة التحصيل', 'history', data?.rent_due_halalas ? percent.format((data.rent_paid_halalas ?? 0) / data.rent_due_halalas) : '—', 'rate', 'من الإيجار المستحق'],
  ];
  return `<div class="rent-stats">${cells.map(([label, icon, value, tone, hint]) => `<article class="rent-stat rent-stat-${tone}">
    <span>${context.icon(icon, 19)}${label}</span><strong>${!data ? '—' : typeof value === 'number' ? money(value) : value}</strong><small>${hint}</small>
  </article>`).join('')}</div>`;
}

function dueTable(context, rows) {
  const { escape, icon } = context;
  return `<table class="rent-due-table">
    <thead><tr><th scope="col">العقار والوحدة</th><th scope="col">المستأجر</th><th scope="col">الفترة</th>
    <th scope="col">المستحق</th><th scope="col">المحصّل</th><th scope="col">المتبقي والحالة</th><th scope="col"><span class="record-visually-hidden">التفاصيل</span></th></tr></thead>
    <tbody>${rows.map((row) => {
      const href = route('units', row.unit_id, row.contract_id, row.period_id ?? row.id);
      return `<tr>
        <td class="rent-due-identity"><strong><bdi>${escape(row.property_name)}</bdi></strong><small>الوحدة <bdi>${escape(row.unit_number)}</bdi>${row.unit_type ? ` · <bdi>${escape(row.unit_type)}</bdi>` : ''}</small></td>
        <td class="rent-due-tenant" data-label="المستأجر"><strong><bdi>${escape(row.tenant_name)}</bdi></strong>${row.tenant_phone ? `<small><bdi>${escape(row.tenant_phone)}</bdi></small>` : ''}</td>
        <td class="rent-due-date" data-label="الفترة"><strong>${date(context, row.starts_on)} – ${date(context, row.ends_on)}</strong>
          <small>${row.inferred_due ? 'الاستحقاق غير محدد' : `الاستحقاق ${date(context, row.due_on)}`}</small></td>
        <td class="rent-due-due" data-label="المستحق"><strong>${money(row.total_due_halalas)}</strong>${row.tax_due_halalas ? `<small>الضريبة ${money(row.tax_due_halalas)}</small>` : ''}</td>
        <td class="rent-due-paid" data-label="المحصّل"><strong>${money(row.total_paid_halalas)}</strong>${row.tax_paid_halalas ? `<small>الضريبة ${money(row.tax_paid_halalas)}</small>` : ''}</td>
        <td class="rent-due-remaining" data-label="المتبقي"><strong>${money(row.total_remaining_halalas)}</strong><span class="rent-badges">${badge(row)}</span></td>
        <td class="rent-due-open"><a class="rent-row-link" href="#${href}" aria-label="عرض فترة ${escape(row.tenant_name)} التي تبدأ في ${date(context, row.starts_on)}">عرض الفترة${icon('chevronLeft', 16)}</a></td>
      </tr>`;
    }).join('')}</tbody>
  </table>`;
}

function dateField(context, name, label, value) {
  return `<label class="rent-filter"><span>${label}</span><input required type="date" name="${name}" value="${context.escape(value)}"></label>`;
}

async function collectionPage(context, properties, filter) {
  const { root, escape } = context;
  root.innerHTML = `<div class="rent-view">${rentalsHeader(context, 'collection')}
    <div class="rent-overview" data-rent-stats aria-label="ملخص التحصيل">${collectionStats(context)}</div>
    <section class="panel rent-panel" aria-labelledby="rent-collection-title">
      <header class="rent-panel-head"><div><h2 id="rent-collection-title" tabindex="-1">كشف التحصيل</h2><p data-rent-range></p></div><div data-rent-exports></div></header>
      <form class="rent-collection-filters" role="search" aria-label="تصفية كشف التحصيل">
        ${searchField(context, filter.q, 'العقار أو الوحدة أو المستأجر')}
        ${filterSelect(context, 'property_id', 'العقار', propertyOptions(properties, 'كل العقارات'), filter.property_id)}
        ${filterSelect(context, 'status', 'حالة التحصيل', collectionStatuses, filter.status)}
        <div class="rent-date-range">${dateField(context, 'from', 'من تاريخ', filter.from)}${dateField(context, 'to', 'إلى تاريخ', filter.to)}</div>
        <div class="rent-shortcuts">${action(context, 'هذا الشهر', 'calendar', 'this-month')}${action(context, 'هذه السنة', 'calendar', 'this-year')}
          ${action(context, 'مسح الفلاتر', 'close', 'clear')}</div>
        <p class="form-error rent-filter-error" role="alert"></p>
      </form>
      <div data-rent-results aria-busy="true">${loading()}</div>
    </section></div>`;
  const page = root.querySelector('.rent-view');
  const form = page.querySelector('form');
  const area = page.querySelector('[data-rent-results]');
  const stats = page.querySelector('[data-rent-stats]');
  const exportArea = page.querySelector('[data-rent-exports]');
  const description = page.querySelector('[data-rent-range]');
  const formError = form.querySelector('[role="alert"]');
  let query;
  let delay;

  function dateRange() {
    const from = form.elements.from.value;
    const to = form.elements.to.value;
    if (!from || !to || !form.elements.from.validity.valid || !form.elements.to.validity.valid || from > to) {
      formError.textContent = 'اختر تاريخ بداية يسبق تاريخ النهاية أو يساويه.';
      exportArea.replaceChildren();
      area.setAttribute('aria-busy', 'false');
      query?.abort();
      return null;
    }
    formError.textContent = '';
    if (from !== filter.from || to !== filter.to) exportArea.replaceChildren();
    return { from, to };
  }

  async function load({ focus = false } = {}) {
    clearTimeout(delay);
    query?.abort();
    if (!page.isConnected) return;
    const dates = dateRange();
    if (!dates) return;
    if (dates.from !== filter.from || dates.to !== filter.to) Object.assign(filter, dates, { offset: 0 });
    const current = new AbortController();
    query = current;
    const { offset, ...filters } = filter;
    filters.q = filters.q.trim();
    exportArea.replaceChildren();
    area.setAttribute('aria-busy', 'true');
    if (!area.querySelector('table')) area.innerHTML = loading();
    try {
      const data = await context.api(`${apiRoot}?${params({ ...filters, offset, limit: pageSize })}`, { signal: current.signal });
      if (!page.isConnected || current.signal.aborted) return;
      if (offset && data.total <= offset) {
        filter.offset = Math.max(0, (Math.ceil(data.total / pageSize) - 1) * pageSize);
        return load({ focus });
      }
      description.textContent = `${date(context, data.from)} – ${date(context, data.to)} · ${count(data.total)} فترة`;
      stats.innerHTML = collectionStats(context, data.summary);
      exportArea.innerHTML = exportLinks(context, filters);
      const paging = offset || data.has_more ? `<nav class="rent-pagination" aria-label="صفحات كشف التحصيل">
        <button type="button" class="button secondary" data-rent-action="previous"${offset ? '' : ' disabled'}>السابق</button>
        <span><bdi>${count(offset + 1)}–${count(offset + data.rows.length)} / ${count(data.total)}</bdi></span>
        <button type="button" class="button secondary" data-rent-action="next"${data.has_more ? '' : ' disabled'}>التالي</button>
      </nav>` : '';
      area.innerHTML = data.rows.length ? dueTable(context, data.rows) + paging : empty(context, 'لا توجد فترات مطابقة',
        'جرّب تغيير التواريخ أو العقار أو حالة التحصيل.', action(context, 'مسح الفلاتر', 'close', 'clear'));
      if (focus) page.querySelector('h2').focus();
    } catch (error) {
      if (!page.isConnected || current.signal.aborted) return;
      area.innerHTML = empty(context, 'تعذّر تحميل كشف التحصيل', escape(error.message), action(context, 'إعادة المحاولة', 'history', 'retry'));
    } finally {
      if (query === current && page.isConnected) area.setAttribute('aria-busy', 'false');
    }
  }

  function queue() {
    filter.q = form.elements.q.value;
    filter.offset = 0;
    exportArea.replaceChildren();
    query?.abort();
    clearTimeout(delay);
    delay = setTimeout(load, 240);
  }

  function applyDateRange() {
    const { from, to } = form.elements;
    from.value = filter.from;
    to.value = filter.to;
    for (const input of [from, to]) input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  form.elements.q.addEventListener('input', (event) => { if (!event.isComposing) queue(); });
  form.elements.q.addEventListener('compositionend', queue);
  form.elements.from.addEventListener('input', dateRange);
  form.elements.to.addEventListener('input', dateRange);
  form.addEventListener('submit', (event) => { event.preventDefault(); load(); });
  form.addEventListener('change', ({ target }) => {
    if (target.name === 'from' || target.name === 'to') {
      const dates = dateRange();
      if (!dates) return;
      Object.assign(filter, dates);
    } else if (target.tagName === 'SELECT') filter[target.name] = target.value;
    else return;
    filter.offset = 0;
    load();
  });
  page.addEventListener('click', (event) => {
    const control = event.target.closest('[data-rent-action]');
    if (!control || control.disabled) return;
    const actionKey = control.dataset.rentAction;
    if (actionKey === 'clear') {
      Object.assign(filter, { ...range(), q: '', property_id: '', status: '', offset: 0 });
      for (const key of ['q', 'property_id', 'status']) form.elements[key].value = filter[key];
      applyDateRange();
      load();
    } else if (actionKey === 'this-month' || actionKey === 'this-year') {
      Object.assign(filter, { ...range(actionKey === 'this-month' ? 'month' : 'year'), offset: 0 });
      applyDateRange();
      load();
    } else if (actionKey === 'next' || actionKey === 'previous') {
      filter.offset = Math.max(0, filter.offset + (actionKey === 'next' ? pageSize : -pageSize));
      load({ focus: true });
    } else if (actionKey === 'retry') load();
  });
  await load();
}

function workbookValue(context, value, monetary = false) {
  if (value == null || value === '') return '<span class="rent-workbook-missing">غير مذكور</span>';
  return monetary && Number.isFinite(value) ? money(value) : `<bdi>${context.escape(value)}</bdi>`;
}

function workbookDate(context, value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `<bdi>${context.escape(date(context, value))}</bdi>` : workbookValue(context, value);
}

function reviewRow(context, row) {
  const { escape, icon } = context;
  const { data, review } = row;
  const recordRoute = route('units', row.unit_id, row.contract_id);
  const records = row.unit_id ? `<div class="rent-actions">
    ${row.period_id && row.contract_id ? link(context, 'عرض الفترة', 'calendar', route('units', row.unit_id, row.contract_id, row.period_id), 'primary') : ''}
    ${link(context, row.contract_id ? 'عرض العقد' : 'عرض الوحدة', row.contract_id ? 'file' : 'building', recordRoute)}
  </div>` : '';
  const periodRange = data.period_starts_on || data.period_ends_on
    ? `${workbookDate(context, data.period_starts_on)} – ${workbookDate(context, data.period_ends_on)}`
    : workbookValue(context, null);
  return `<details class="rent-workbook-row"><summary>
    <span class="rent-workbook-identity"><strong>${workbookValue(context, row.property_name)}</strong><small>الوحدة ${workbookValue(context, row.unit_number)}</small></span>
    <span class="rent-workbook-tenant"><small>المستأجر</small><strong>${workbookValue(context, data.tenant_name)}</strong></span>
    <span class="rent-workbook-period"><small>فترة الإيجار</small><strong>${periodRange}</strong></span>
    <span class="rent-workbook-due"><small>الإيجار المستحق</small><strong>${workbookValue(context, data.rent_due_halalas, true)}</strong></span>
    <span class="rent-workbook-source">${review.length ? '<span class="rent-state rent-state-overdue">يحتاج مراجعة</span>' : row.period_id
      ? '<span class="rent-state rent-state-paid">مرتبط باستحقاق</span>' : '<span class="rent-state">بيانات مرجعية</span>'}</span>
    <span class="rent-workbook-chevron">${icon('chevronDown', 16)}</span>
  </summary><div class="rent-workbook-detail">
    ${review.length ? `<div class="rent-workbook-review"><strong>${icon('alert', 17)}ملاحظات المراجعة</strong><ul>
      ${review.map((reason) => `<li dir="auto">${escape(reason)}</li>`).join('')}
    </ul></div>` : ''}
    <div class="rent-workbook-groups">
      ${workbookFields.map(([label, fields]) => `<section class="rent-workbook-group"><h3>${label}</h3><dl>
        ${fields.map(([key, field]) => metaField(field, key.endsWith('_on') ? workbookDate(context, data[key])
          : workbookValue(context, data[key], key.endsWith('_halalas')))).join('')}
      </dl></section>`).join('')}
    </div>
    ${data.notes ? `<div class="rent-workbook-notes"><strong>ملاحظات</strong><p dir="auto">${workbookValue(context, data.notes)}</p></div>` : ''}
    ${records ? `<footer class="rent-workbook-footer">${records}</footer>` : ''}
  </div></details>`;
}

function workbookQuery(value) {
  return value.trim().toLocaleLowerCase('ar').replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16));
}

async function reviewPage(context, filter) {
  const { root } = context;
  root.innerHTML = `<div class="rent-view">${rentalsHeader(context, 'review')}
    <section class="panel rent-panel" aria-labelledby="rent-workbook-title">
      <header class="rent-panel-head"><div><h2 id="rent-workbook-title" tabindex="-1">مراجعة السجلات</h2><p>دقّق التواريخ والمبالغ، وافتح الوحدة أو العقد المرتبط عند الحاجة.</p></div></header>
      <div data-rent-workbook-controls></div><div data-rent-workbook-rows aria-busy="true">${loading('جارٍ تحميل السجلات…')}</div>
    </section></div>`;
  const { rows } = await context.api(path('workbook'));
  if (!root.isConnected) return;
  const controls = root.querySelector('[data-rent-workbook-controls]');
  const results = root.querySelector('[data-rent-workbook-rows]');
  results.setAttribute('aria-busy', 'false');
  if (!rows.length) {
    results.innerHTML = empty(context, 'لا توجد سجلات للمراجعة', 'يمكنك متابعة الفترات والدفعات من كشف التحصيل.');
    return;
  }

  const needed = rows.filter(({ review }) => review.length).length;
  const posted = rows.filter(({ period_id: id }) => id).length;
  const properties = [...new Set(rows.map(({ property_name }) => property_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ar'));
  if (!properties.includes(filter.property_name)) filter.property_name = '';
  controls.innerHTML = `<div class="rent-review-stats" aria-label="ملخص المراجعة">
    ${[['كل السجلات', rows.length, ''], ['تحتاج مراجعة', needed, 'needs_review'], ['مرتبطة باستحقاقات', posted, 'posted']]
      .map(([label, value, key]) => `<button type="button" class="rent-review-stat" data-rent-review-filter="${key}" aria-pressed="${filter.review === key}"><strong>${count(value)}</strong><span>${label}</span></button>`).join('')}
    </div><form class="rent-workbook-filters" role="search" aria-label="البحث في سجلات الإيجارات">
    ${searchField(context, filter.q, 'العقار أو الوحدة أو المستأجر')}
    ${filterSelect(context, 'property_name', 'العقار', [['', 'كل العقارات'], ...properties.map((name) => [name, name])], filter.property_name)}
  </form><p class="rent-workbook-count" data-rent-workbook-count aria-live="polite"></p>`;
  const form = controls.querySelector('form');
  const counter = controls.querySelector('[data-rent-workbook-count]');

  function draw() {
    const query = workbookQuery(filter.q);
    const matches = rows.filter((row) => {
      if (filter.property_name && filter.property_name !== row.property_name) return false;
      if (filter.review === 'needs_review' && !row.review.length) return false;
      if (filter.review === 'posted' && !row.period_id) return false;
      const { tenant_name, tenant_phone, unit_type } = row.data;
      return !query || workbookQuery([row.property_name, row.unit_number, tenant_name, tenant_phone, unit_type].filter(Boolean).join(' ')).includes(query);
    });
    filter.offset = Math.min(filter.offset, Math.max(0, (Math.ceil(matches.length / pageSize) - 1) * pageSize));
    const { offset } = filter;
    const shown = matches.slice(offset, offset + pageSize);
    const hasMore = offset + shown.length < matches.length;
    counter.textContent = `${count(matches.length)} سجل`;
    const paging = offset || hasMore ? `<nav class="rent-pagination" aria-label="صفحات مراجعة السجلات">
      <button type="button" class="button secondary" data-rent-workbook-page="previous"${offset ? '' : ' disabled'}>السابق</button>
      <span><bdi>${count(offset + 1)}–${count(offset + shown.length)} / ${count(matches.length)}</bdi></span>
      <button type="button" class="button secondary" data-rent-workbook-page="next"${hasMore ? '' : ' disabled'}>التالي</button>
    </nav>` : '';
    results.innerHTML = shown.length ? `<div class="rent-workbook-list">
      ${shown.map((row) => reviewRow(context, row)).join('')}
    </div>${paging}` : empty(context, 'لا توجد سجلات مطابقة', 'جرّب بحثًا آخر أو اعرض كل السجلات.');
  }

  function applyFilters() {
    Object.assign(filter, { q: form.elements.q.value, property_name: form.elements.property_name.value, offset: 0 });
    draw();
  }
  form.elements.q.addEventListener('input', (event) => { if (!event.isComposing) applyFilters(); });
  form.elements.q.addEventListener('compositionend', applyFilters);
  form.addEventListener('change', ({ target }) => { if (target.tagName === 'SELECT') applyFilters(); });
  form.addEventListener('submit', (event) => { event.preventDefault(); applyFilters(); });
  controls.querySelector('.rent-review-stats').addEventListener('click', ({ target }) => {
    const control = target.closest('[data-rent-review-filter]');
    if (!control) return;
    filter.review = control.dataset.rentReviewFilter;
    filter.offset = 0;
    for (const button of controls.querySelectorAll('[data-rent-review-filter]')) {
      button.setAttribute('aria-pressed', String(button === control));
    }
    draw();
  });
  results.addEventListener('click', ({ target }) => {
    const control = target.closest('[data-rent-workbook-page]');
    if (!control || control.disabled) return;
    filter.offset = Math.max(0, filter.offset + (control.dataset.rentWorkbookPage === 'next' ? pageSize : -pageSize));
    draw();
    root.querySelector('#rent-workbook-title').focus();
  });
  draw();
}

function propertySwitcher(context, properties, propertyId) {
  if (!properties.length) return '';
  const all = { id: '', name: 'كل العقارات', unit_count: properties.reduce((total, entry) => total + (entry.unit_count ?? 0), 0) };
  return `<div class="rent-property-switcher"><div class="rent-property-tabs" role="group" aria-label="اختيار العقار">
    ${[all, ...properties].map(({ id, name, unit_count: units }) => `<button type="button" class="rent-property-choice"
      data-rent-action="select-property" data-rent-id="${context.escape(id)}" aria-pressed="${id === propertyId}">
      <bdi>${context.escape(name)}</bdi><span class="rent-property-choice-count">${count(units)}</span></button>`).join('')}
  </div><div data-rent-property-actions></div></div>`;
}

function unitCards(context, units) {
  return `<ul class="rent-unit-grid">${units.map((unit) => `<li>
    <a class="rent-unit-card" href="#${route('units', unit.id)}">
      <div class="rent-unit-title"><span class="rent-unit-icon">${context.icon('building', 23)}</span><div>
        <strong><bdi>${context.escape(unit.number)}</bdi></strong>
        <span><bdi>${context.escape(unit.property_name)}</bdi> · <bdi>${context.escape(unit.type)}</bdi></span></div>
        <span class="rent-unit-arrow">${context.icon('chevronLeft', 18)}</span>
      </div>
      <dl><div><dt>المستأجر الحالي</dt><dd><bdi>${context.escape(unit.current_tenant_name || 'بلا عقد سارٍ')}</bdi></dd></div>
        <div><dt>القيمة الاسمية</dt><dd>${unit.value_halalas == null ? '—' : money(unit.value_halalas)}</dd></div></dl>
      <span class="rent-unit-count">عدد العقود ${count(unit.contract_count)}</span>
    </a>
  </li>`).join('')}</ul>`;
}

async function unitsPage(context, properties, filter) {
  const { root, escape } = context;
  const editable = context.can('rentals:edit');
  if (filter.property_id && !properties.some(({ id }) => id === filter.property_id)) {
    Object.assign(filter, { property_id: '', offset: 0 });
  }
  root.innerHTML = `<div class="rent-view">${rentalsHeader(context, 'units')}
    <section class="panel rent-panel" aria-labelledby="rent-units-title">
      <header class="rent-panel-head"><div><h2 id="rent-units-title" tabindex="-1">الوحدات</h2><p data-rent-units-count aria-live="polite"></p></div>
        ${editable ? `<div class="rent-actions">${action(context, 'إضافة عقار', 'plus', 'new-property')}
          ${properties.length ? action(context, 'إضافة وحدة', 'plus', 'new-unit', 'primary') : ''}</div>` : ''}</header>
      ${propertySwitcher(context, properties, filter.property_id)}
      ${properties.length ? `<form class="rent-units-filters" role="search" aria-label="البحث في الوحدات">
        ${searchField(context, filter.q, 'رقم الوحدة أو اسم المستأجر')}</form>` : ''}
      <div data-rent-units aria-busy="true">${loading('جارٍ تحميل الوحدات…')}</div>
    </section></div>`;
  const page = root.querySelector('.rent-view');
  const form = page.querySelector('form');
  const results = page.querySelector('[data-rent-units]');
  const counter = page.querySelector('[data-rent-units-count]');
  const propertyActions = page.querySelector('[data-rent-property-actions]');
  let currentUnits = [];
  let query;
  let delay;

  function drawUnits() {
    filter.offset = Math.min(filter.offset, Math.max(0, (Math.ceil(currentUnits.length / pageSize) - 1) * pageSize));
    const { offset } = filter;
    const shown = currentUnits.slice(offset, offset + pageSize);
    const hasMore = offset + shown.length < currentUnits.length;
    const pager = offset || hasMore ? `<nav class="rent-pagination" aria-label="صفحات الوحدات">
      <button type="button" class="button secondary" data-rent-action="previous-unit-page"${offset ? '' : ' disabled'}>السابق</button>
      <span><bdi>${count(offset + 1)}–${count(offset + shown.length)} / ${count(currentUnits.length)}</bdi></span>
      <button type="button" class="button secondary" data-rent-action="next-unit-page"${hasMore ? '' : ' disabled'}>التالي</button></nav>` : '';
    counter.textContent = `${count(currentUnits.length)} وحدة`;
    results.innerHTML = shown.length ? unitCards(context, shown) + pager : empty(context, 'لا توجد وحدات مطابقة',
      filter.q || filter.property_id ? 'جرّب البحث برقم الوحدة أو اختر عقارًا آخر.' : 'أضف وحدة إلى أحد العقارات لبدء تسجيل العقود.',
      editable ? action(context, 'إضافة وحدة', 'plus', 'new-unit') : '');
  }

  function drawSelectedProperty() {
    if (!propertyActions) return;
    const property = properties.find(({ id }) => id === filter.property_id);
    for (const control of page.querySelectorAll('[data-rent-action="select-property"]')) {
      control.setAttribute('aria-pressed', String(control.dataset.rentId === filter.property_id));
    }
    propertyActions.innerHTML = property ? `<div class="rent-property-current"><span><strong>${escape(property.name)}</strong>
      ${property.notes ? `<small dir="auto">${escape(property.notes)}</small>` : ''}</span>
      ${editable ? action(context, 'تعديل العقار', 'pencil', 'edit-property', 'secondary', property.id) : ''}</div>` : '';
  }

  async function load() {
    clearTimeout(delay);
    query?.abort();
    if (!page.isConnected) return;
    if (!properties.length) {
      results.setAttribute('aria-busy', 'false');
      results.innerHTML = empty(context, 'لا توجد عقارات إيجارية',
        editable ? 'أضف عقارًا، ثم سجّل وحداته وعقودها.' : 'تظهر العقارات ووحداتها عند تسجيلها.',
        editable ? action(context, 'إضافة أول عقار', 'plus', 'new-property', 'primary') : '');
      return;
    }
    const current = new AbortController();
    query = current;
    results.setAttribute('aria-busy', 'true');
    try {
      const { units } = await context.api(`${path('units')}?${params({ property_id: filter.property_id, q: filter.q.trim() })}`, { signal: current.signal });
      if (!page.isConnected || current.signal.aborted) return;
      currentUnits = units;
      drawUnits();
    } catch (error) {
      if (!page.isConnected || current.signal.aborted) return;
      results.innerHTML = empty(context, 'تعذّر تحميل الوحدات', escape(error.message), action(context, 'إعادة المحاولة', 'history', 'retry'));
    } finally {
      if (query === current && page.isConnected) results.setAttribute('aria-busy', 'false');
    }
  }

  if (form) {
    function queue() {
      filter.q = form.elements.q.value;
      filter.offset = 0;
      query?.abort();
      clearTimeout(delay);
      delay = setTimeout(load, 240);
    }
    form.elements.q.addEventListener('input', (event) => { if (!event.isComposing) queue(); });
    form.elements.q.addEventListener('compositionend', queue);
    form.addEventListener('submit', (event) => { event.preventDefault(); load(); });
  }
  page.addEventListener('click', (event) => {
    const control = event.target.closest('[data-rent-action]');
    if (!control || control.disabled) return;
    const key = control.dataset.rentAction;
    if (key === 'retry') { load(); return; }
    if (key === 'select-property') {
      Object.assign(filter, { property_id: control.dataset.rentId, offset: 0 });
      drawSelectedProperty();
      results.innerHTML = loading('جارٍ تحميل الوحدات…');
      load();
      return;
    }
    if (key === 'next-unit-page' || key === 'previous-unit-page') {
      filter.offset = Math.max(0, filter.offset + (key === 'next-unit-page' ? pageSize : -pageSize));
      drawUnits();
      page.querySelector('#rent-units-title').focus();
      return;
    }
    if (!editable) return;
    if (key === 'new-property' || key === 'edit-property') {
      const property = properties.find(({ id }) => id === control.dataset.rentId);
      propertyEditor(context, property, (saved) => {
        if (!property) Object.assign(filter, { property_id: saved.id, q: '', offset: 0 });
        if (page.isConnected) unitsPage(context,
          property ? properties.map((item) => item.id === saved.id ? { ...item, ...saved } : item) : [...properties, saved], filter);
      });
    } else if (key === 'new-unit') {
      unitEditor(context, properties, null, filter.property_id, (saved) => context.go(route('units', saved.id)));
    }
  });
  drawSelectedProperty();
  await load();
}

function contractTone(unit, contract) {
  if (unit.current_contract_id === contract.id) return ['عقد سارٍ', 'paid'];
  if (contract.starts_on > today()) return ['عقد قادم', 'partial'];
  return ['عقد منتهٍ', 'unpaid'];
}

function metaField(label, content) {
  return `<div><dt>${label}</dt><dd>${content || '—'}</dd></div>`;
}

function breadcrumbs(context, items) {
  return `<nav class="rent-breadcrumbs" aria-label="مسار سجل الإيجار">${items.map(([label, href]) =>
    `<a href="#${href}">${context.icon('chevronRight', 15)}<bdi>${context.escape(label)}</bdi></a>`).join('')}</nav>`;
}

function unitDetails(context, unit, property, editable) {
  const { escape, icon } = context;
  const actions = `<div class="rent-actions">
    <a class="button secondary" href="${path('units', unit.id, 'report.pdf')}" download>${icon('download', 17)}تنزيل تقرير الوحدة PDF</a>
    ${editable ? action(context, 'تعديل الوحدة', 'pencil', 'edit-unit') + action(context, 'إضافة عقد', 'plus', 'new-contract', 'primary') : ''}
  </div>`;
  return `<div class="rent-view rent-detail">
    <header>
      ${breadcrumbs(context, [['العقارات والعقود', route('units')]])}
      ${context.pageHeading(`الوحدة <bdi>${escape(unit.number)}</bdi>`, `<bdi>${escape(unit.property_name)}</bdi>`, actions)}
      ${navigation(context, 'units')}
    </header>
    <section class="panel rent-panel rent-detail-summary" aria-label="بيانات الوحدة">
      <dl class="rent-meta">${metaField('نوع الوحدة', escape(unit.type))}
        ${metaField('القيمة الاسمية', unit.value_halalas == null ? '' : money(unit.value_halalas))}
        ${metaField('المستأجر الحالي', escape(unit.current_tenant_name))}
        ${metaField('عدد العقود', count(unit.contract_count))}</dl>
      ${unit.notes ? `<p class="rent-note" dir="auto">${escape(unit.notes)}</p>` : ''}
      ${property?.notes ? `<p class="rent-note" dir="auto"><strong>ملاحظات العقار</strong> ${escape(property.notes)}</p>` : ''}
    </section>
    <section class="panel rent-panel" aria-labelledby="rent-contracts-title">
      <header class="rent-panel-head"><div><h2 id="rent-contracts-title">عقود الوحدة</h2><p>افتح العقد لعرض فترات استحقاقه والدفعات المسجّلة.</p></div></header>
      ${unit.contracts.length ? `<ul class="rent-contract-list">${unit.contracts.map((contract) => {
        const [label, tone] = contractTone(unit, contract);
        return `<li><a href="#${route('units', unit.id, contract.id)}">
          <span class="rent-contract-icon">${icon('file', 21)}</span><span class="rent-contract-person"><strong><bdi>${escape(contract.tenant_name)}</bdi></strong>
            <small>${contract.number ? `العقد <bdi>${escape(contract.number)}</bdi> · ` : ''}${date(context, contract.starts_on)} – ${date(context, contract.ends_on)}</small></span>
          <span class="rent-contract-money"><small>الإيجار السنوي</small><strong>${money(contract.annual_rent_halalas)}</strong></span>
          <span class="rent-state rent-state-${tone}">${label}</span><span class="rent-unit-arrow">${icon('chevronLeft', 18)}</span></a></li>`;
      }).join('')}</ul>` : empty(context, 'لا توجد عقود للوحدة',
        editable ? 'أضف عقدًا لتسجيل بيانات المستأجر وفترات الاستحقاق.' : 'تظهر عقود الوحدة عند تسجيلها.',
        editable ? action(context, 'إضافة عقد', 'plus', 'new-contract', 'primary') : '')}
    </section></div>`;
}

async function unitPage(context, properties, id) {
  const { root } = context;
  let unit = await context.api(path('units', id));
  if (!root.isConnected) return;
  const editable = context.can('rentals:edit');
  function draw() {
    if (root.isConnected) root.innerHTML = unitDetails(context, unit, properties.find((property) => property.id === unit.property_id), editable);
  }
  draw();
  root.addEventListener('click', (event) => {
    const control = event.target.closest('[data-rent-action]');
    if (!control || control.disabled || !editable) return;
    if (control.dataset.rentAction === 'edit-unit') {
      unitEditor(context, properties, unit, unit.property_id, (next) => { unit = next; draw(); });
    } else if (control.dataset.rentAction === 'new-contract') {
      contractEditor(context, unit.id, null, (next) => context.go(route('units', unit.id, next.changed_id || next.id)));
    }
  });
}

const totalFields = ['rent_due_halalas', 'tax_due_halalas', 'rent_paid_halalas', 'tax_paid_halalas', 'rent_remaining_halalas',
  'tax_remaining_halalas', 'total_due_halalas', 'total_paid_halalas', 'total_remaining_halalas'];

function contractTotals(periods) {
  const totals = Object.fromEntries(totalFields.map((key) => [key, 0]));
  for (const period of periods) for (const key of totalFields) totals[key] += period[key] ?? 0;
  totals.overdue_count = periods.filter((period) => period.overdue).length;
  return totals;
}

function contractHeader(context, contract, editable) {
  const { escape } = context;
  const description = `<bdi>${escape(contract.property_name)}</bdi>${contract.number ? ` · العقد <bdi>${escape(contract.number)}</bdi>` : ''}`;
  const actions = editable ? `<div class="rent-actions">${action(context, 'تعديل العقد', 'pencil', 'edit-contract')}${action(context, 'إضافة فترة استحقاق', 'plus', 'new-period', 'primary')}</div>` : '';
  return `<header>
    ${breadcrumbs(context, [['العقارات والعقود', route('units')], [contract.unit_number, route('units', contract.unit_id)]])}
    ${context.pageHeading(`<bdi>${escape(contract.tenant_name)}</bdi>`, description, actions)}
    ${navigation(context, 'units')}
  </header>
  <section class="panel rent-panel rent-detail-summary" aria-label="بيانات العقد">
    <dl class="rent-meta">
      ${metaField('هاتف المستأجر', contract.tenant_phone ? `<bdi>${escape(contract.tenant_phone)}</bdi>` : '')}
      ${metaField('بداية العقد', date(context, contract.starts_on))}
      ${metaField('نهاية العقد', date(context, contract.ends_on))}
      ${metaField('الإيجار السنوي', money(contract.annual_rent_halalas))}
    </dl>
    ${contract.notes ? `<p class="rent-note" dir="auto">${escape(contract.notes)}</p>` : ''}
  </section>`;
}

function periodsList(context, contract, selected, editable) {
  const { icon } = context;
  return `<aside class="panel rent-period-nav" aria-labelledby="rent-periods-title">
    <header class="rent-panel-head"><div><h2 id="rent-periods-title">فترات الاستحقاق</h2><p>عدد الفترات ${count(contract.periods.length)}</p></div></header>
    ${contract.periods.length ? `<ol class="rent-period-list">${contract.periods.map((period) => `<li>
      <a href="#${route('units', contract.unit_id, contract.id, period.id)}"${period.id === selected?.id ? ' aria-current="true"' : ''}>
        <span class="rent-period-icon">${icon('calendar', 18)}</span><span><strong>${date(context, period.due_on)}</strong>
          <small>${date(context, period.starts_on)} – ${date(context, period.ends_on)}</small>
          <span class="rent-badges">${badge(period)}${period.inferred_due ? '<span class="rent-state">دون تاريخ استحقاق</span>' : ''}</span></span>${icon('chevronLeft', 16)}
      </a>
    </li>`).join('')}</ol>` : '<p class="rent-period-empty">لم تُسجّل فترات بعد.</p>'}
    ${editable ? `<footer>${action(context, 'إضافة فترة', 'plus', 'new-period')}</footer>` : ''}
  </aside>`;
}

function splitTotals(record) {
  return `<table class="rent-split-table">
    <thead><tr><th scope="col">البند</th><th scope="col">المستحق</th><th scope="col">المحصّل</th><th scope="col">المتبقي</th></tr></thead>
    <tbody>${[['rent', 'الإيجار'], ['tax', 'ضريبة القيمة المضافة'], ['total', 'الإجمالي']].map(([key, label]) => `<tr>
      <th scope="row">${label}</th><td>${money(record[`${key}_due_halalas`])}</td>
      <td>${money(record[`${key}_paid_halalas`])}</td><td>${money(record[`${key}_remaining_halalas`])}</td></tr>`).join('')}</tbody>
  </table>`;
}

function paymentHistory(context, payment) {
  const corrections = payment.history?.filter(({ event }) => event === 'corrected') || [];
  if (!corrections.length) return '';
  const { escape } = context;
  const fields = [
    ['paid_on', 'تاريخ الدفعة', (value) => date(context, value)],
    ['rent_paid_halalas', 'الإيجار', (value) => money(value)],
    ['tax_paid_halalas', 'الضريبة', (value) => money(value)],
    ['reference', 'المرجع', (value) => value ? `<bdi>${escape(value)}</bdi>` : '—'],
  ];
  return `<details class="rent-payment-history"><summary>سجل التصحيحات (${count(corrections.length)})</summary>
    <ol>${corrections.map((event) => {
      const time = new Date(event.occurred_at);
      const recordedAt = Number.isFinite(+time) ? timestamp.format(time) : '';
      const changes = fields.flatMap(([key, label, format]) => {
        const change = event.details?.[key];
        return change ? [`<li><b>${label}</b> من ${format(change.from)} إلى ${format(change.to)}</li>`] : [];
      });
      if (event.details?.notes) changes.push('<li>تعديل الملاحظات</li>');
      return `<li><strong><bdi>${escape(event.actor)}</bdi></strong> <time datetime="${escape(event.occurred_at)}">${recordedAt}</time>
        <ul>${changes.join('')}</ul></li>`;
    }).join('')}</ol></details>`;
}

function paymentList(context, period, editable) {
  const { escape } = context;
  return `<section class="panel rent-panel" aria-labelledby="rent-payments-title">
    <header class="rent-panel-head"><div><h2 id="rent-payments-title">الدفعات المؤرخة</h2><p>عدد الدفعات ${count(period.payments.length)}</p></div>
      ${editable && period.total_remaining_halalas > 0 ? action(context, 'تسجيل دفعة', 'plus', 'new-payment', 'primary') : ''}</header>
    ${period.payments.length ? `<table class="rent-payment-table">
      <thead><tr><th scope="col">تاريخ الدفعة</th><th scope="col">الإيجار</th><th scope="col">الضريبة</th><th scope="col">الإجمالي</th><th scope="col">المرجع</th>${editable ? '<th scope="col"><span class="record-visually-hidden">التعديل</span></th>' : ''}</tr></thead>
      <tbody>${period.payments.map((payment) => `<tr>
        <td class="rent-payment-date" data-label="تاريخ الدفعة">${date(context, payment.paid_on)}</td>
        <td data-label="الإيجار">${money(payment.rent_paid_halalas)}</td>
        <td data-label="الضريبة">${money(payment.tax_paid_halalas)}</td>
        <td class="rent-payment-total" data-label="الإجمالي"><strong>${money((payment.rent_paid_halalas ?? 0) + (payment.tax_paid_halalas ?? 0))}</strong></td>
        <td class="rent-payment-reference" data-label="المرجع">${payment.reference ? `<bdi>${escape(payment.reference)}</bdi>` : '—'}
          ${payment.notes ? `<small dir="auto">${escape(payment.notes)}</small>` : ''}${paymentHistory(context, payment)}</td>
        ${editable ? `<td class="rent-payment-edit">${action(context, 'تعديل', 'pencil', 'edit-payment', 'secondary', payment.id)}</td>` : ''}
      </tr>`).join('')}</tbody></table>` : empty(context, 'لا توجد دفعات مؤرخة لهذه الفترة',
        period.total_remaining_halalas ? 'يمكنك تسجيل دفعة جزئية أو تسديد كامل المستحق.' : 'لا يوجد مبلغ مستحق لهذه الفترة.')}
  </section>`;
}

function historicalCollection(context, period) {
  const rent = period.imported_rent_paid_halalas ?? 0;
  const tax = period.imported_tax_paid_halalas ?? 0;
  if (!rent && !tax && !period.inferred_due) return '';
  const title = rent || tax ? 'تحصيل سابق' : 'تاريخ الاستحقاق';
  return `<aside class="rent-workbook-period-notice" aria-label="${title}">
    <div><strong>${context.icon('history', 18)}${title}</strong>
      ${rent || tax ? `<dl><div><dt>إيجار محصّل سابقًا</dt><dd>${money(rent)}</dd></div>
        <div><dt>ضريبة محصّلة سابقًا</dt><dd>${money(tax)}</dd></div></dl>
        <p>هذه المبالغ محسوبة ضمن التحصيل. تاريخ قبضها غير مسجّل.</p>` : ''}
      ${period.inferred_due ? '<p>تدخل الفترة في حساب المتأخرات بعد تحديد تاريخ استحقاقها.</p>' : ''}
    </div>
  </aside>`;
}

function periodDetails(context, period, editable) {
  if (!period) return `<div class="panel rent-panel">${empty(context, 'لا توجد فترة استحقاق',
    editable ? 'أضف تاريخ الاستحقاق وقيمة الإيجار والضريبة إن وُجدت.' : 'تظهر تفاصيل الاستحقاق هنا عند تسجيلها.',
    editable ? action(context, 'إضافة أول فترة', 'plus', 'new-period', 'primary') : '')}</div>`;
  return `<div class="rent-period-workspace"><section class="panel rent-panel" aria-labelledby="rent-period-title">
    <header class="rent-panel-head"><div><h2 id="rent-period-title" tabindex="-1">${period.inferred_due ? 'الفترة الإيجارية' : `استحقاق ${date(context, period.due_on)}`}</h2>
      <p>${date(context, period.starts_on)} – ${date(context, period.ends_on)}</p></div>
      <div class="rent-actions"><span class="rent-badges">${badge(period)}</span>${editable ? action(context, period.inferred_due ? 'تحديد الاستحقاق' : 'تعديل الفترة', 'pencil', 'edit-period') : ''}</div>
    </header>
    ${splitTotals(period)}
    ${historicalCollection(context, period)}
    ${period.notes ? `<p class="rent-note rent-period-note" dir="auto">${context.escape(period.notes)}</p>` : ''}
  </section>${paymentList(context, period, editable)}</div>`;
}

async function contractPage(context, unitId, contractId, periodId) {
  const { root } = context;
  let contract = await context.api(path('units', unitId, 'contracts', contractId));
  if (!root.isConnected) return;
  const editable = context.can('rentals:edit');
  let chosen = periodId;
  let selected;
  function draw(moveFocus = false) {
    if (!root.isConnected) return;
    selected = chosen ? contract.periods.find((period) => period.id === chosen) :
      contract.periods.find((period) => period.overdue) ??
      contract.periods.find((period) => period.status !== 'paid') ?? contract.periods.at(-1);
    const workspace = chosen && !selected
      ? `<section class="panel rent-panel">${empty(context, 'الفترة غير موجودة في هذا العقد', 'اختر فترة من القائمة لعرض استحقاقها ودفعاتها.',
        link(context, 'العودة إلى العقد', 'chevronRight', route('units', unitId, contractId)))}</section>`
      : periodDetails(context, selected, editable);
    root.innerHTML = `<div class="rent-view rent-detail">${contractHeader(context, contract, editable)}
      <section class="rent-contract-summary" aria-label="إجمالي فترات العقد">${collectionStats(context, contractTotals(contract.periods))}</section>
      <div class="rent-contract-workspace">${periodsList(context, contract, selected, editable)}${workspace}</div></div>`;
    if (moveFocus) root.querySelector('#rent-period-title')?.focus({ preventScroll: true });
  }
  function update(next) { contract = next; chosen = selected?.id || chosen; draw(true); }
  draw(Boolean(periodId));
  if (periodId && matchMedia('(max-width: 680px)').matches) root.querySelector('#rent-period-title')?.scrollIntoView({ block: 'start' });
  root.addEventListener('click', (event) => {
    const control = event.target.closest('[data-rent-action]');
    if (!control || control.disabled || !editable) return;
    switch (control.dataset.rentAction) {
      case 'edit-contract': contractEditor(context, unitId, contract, update); break;
      case 'new-period':
        periodEditor(context, contract, null, (next) => context.go(route('units', unitId, contractId, next.changed_id || next.periods.at(-1)?.id)));
        break;
      case 'edit-period': if (selected) periodEditor(context, contract, selected, update); break;
      case 'new-payment': if (selected) paymentEditor(context, contract, selected, null, update); break;
      case 'edit-payment': {
        const payment = selected?.payments.find(({ id }) => id === control.dataset.rentId);
        if (payment) paymentEditor(context, contract, selected, payment, update);
        break;
      }
    }
  });
}

function editorField(context, name, label, value, config = {}) {
  const { type = 'text', required, full, max, choices: options, autofocus, disabled, min, upper } = config;
  const attr = `name="${name}"${required ? ' required' : ''}${disabled ? ' disabled' : ''}${autofocus ? ' autofocus' : ''}`;
  const escaped = context.escape(value);
  let input;
  if (options) input = `<select ${attr}>${choices(context, options, value)}</select>`;
  else if (type === 'textarea') input = `<textarea ${attr} rows="3" maxlength="${max || 4000}" dir="auto">${escaped}</textarea>`;
  else if (type === 'amount') input = `<input ${attr} type="text" inputmode="decimal" maxlength="20" value="${escaped}" placeholder="0.00" dir="ltr" autocomplete="off">`;
  else input = `<input ${attr} type="${type}" value="${escaped}"${max ? ` maxlength="${max}"` : ''}
    ${min ? ` min="${context.escape(min)}"` : ''}${upper ? ` max="${context.escape(upper)}"` : ''}${type === 'text' ? ' dir="auto"' : ''}>`;
  return `<div class="record-field${full ? ' record-field-full' : ''}" data-rent-field="${name}">
    <label><span class="record-label">${label}</span>${input}<span class="record-field-error" hidden></span></label>
  </div>`;
}

function fieldErrors(form, error) {
  const box = form.querySelector('[role="alert"]');
  box.textContent = error?.fields?.request_id || error?.message || '';
  for (const field of form.querySelectorAll('[data-rent-field]')) {
    const control = field.querySelector('input,select,textarea');
    const hint = field.querySelector('.record-field-error');
    const message = error?.fields?.[field.dataset.rentField];
    hint.hidden = !message;
    hint.textContent = message || '';
    if (message) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
  }
  if (error) form.querySelector('[aria-invalid="true"]')?.focus();
}

function editor(context, title, submitLabel, fields, save) {
  const { dialog, closeDialog, icon } = context;
  const node = dialog(title, `<form class="record-form rent-form">
    <div class="record-form-grid">${fields.join('')}</div>
    <p class="form-error record-form-error" role="alert"></p>
    <div class="record-form-actions"><button type="button" class="button secondary" data-rent-cancel>إلغاء</button>
      <button type="submit" class="button primary">${icon('check', 17)}${submitLabel}</button></div>
  </form>`);
  const form = node.querySelector('form');
  const cancel = form.querySelector('[data-rent-cancel]');
  const submit = form.querySelector('[type="submit"]');
  cancel.addEventListener('click', () => closeDialog(node));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    cancel.disabled = true;
    fieldErrors(form);
    try {
      const finish = await save(Object.fromEntries(new FormData(form)));
      closeDialog(node);
      finish?.();
    } catch (error) {
      if (node.open) fieldErrors(form, error);
      else context.toast(error.message, 'error');
    } finally {
      submit.disabled = false;
      cancel.disabled = false;
    }
  });
}

function saveEditor(context, resource, original, labels, fields, onSave, normalize = (body) => body) {
  const [createTitle, editTitle, createButton, done] = labels;
  const method = original ? 'PATCH' : 'POST';
  editor(context, original ? editTitle : createTitle, original ? 'حفظ التعديلات' : createButton, fields, async (body) => {
    const next = await context.api(resource, { method, body: normalize(body) });
    return () => {
      onSave(next);
      context.toast(done);
    };
  });
}

function propertyEditor(context, property, onSave) {
  const fields = [
    editorField(context, 'name', 'اسم العقار', property?.name, { required: true, full: true, autofocus: true, max: 200 }),
    editorField(context, 'notes', 'ملاحظات العقار', property?.notes, { type: 'textarea', full: true }),
  ];
  const endpoint = property ? path('properties', property.id) : path('properties');
  saveEditor(context, endpoint, property, ['إضافة عقار', 'تعديل العقار', 'حفظ العقار', 'تم حفظ العقار.'], fields, onSave);
}

function unitEditor(context, properties, unit, propertyId, onSave) {
  const fields = [
    editorField(context, 'property_id', 'العقار', unit?.property_id || propertyId, {
      choices: propertyOptions(properties, 'اختر العقار'), required: true, full: true, disabled: Boolean(unit?.contract_count),
    }),
    editorField(context, 'number', 'رقم الوحدة', unit?.number, { required: true, max: 100, autofocus: true }),
    editorField(context, 'type', 'نوع الوحدة', unit?.type, { required: true, max: 100 }),
    editorField(context, 'value', 'القيمة الاسمية (ر.س)', decimal(unit?.value_halalas), { type: 'amount', full: true }),
    editorField(context, 'notes', 'ملاحظات الوحدة', unit?.notes, { type: 'textarea', full: true }),
  ];
  const endpoint = unit ? path('units', unit.id) : path('units');
  saveEditor(context, endpoint, unit, ['إضافة وحدة', 'تعديل الوحدة', 'حفظ الوحدة', 'تم حفظ الوحدة.'], fields, onSave);
}

function contractEditor(context, unitId, contract, onSave) {
  const fields = [
    editorField(context, 'tenant_name', 'اسم المستأجر', contract?.tenant_name, { required: true, full: true, autofocus: true, max: 200 }),
    editorField(context, 'number', 'رقم العقد', contract?.number, { max: 120 }),
    editorField(context, 'tenant_phone', 'هاتف المستأجر', contract?.tenant_phone, { type: 'tel', max: 60 }),
    editorField(context, 'starts_on', 'بداية العقد', contract?.starts_on, { type: 'date', required: true }),
    editorField(context, 'ends_on', 'نهاية العقد', contract?.ends_on, { type: 'date', required: true }),
    editorField(context, 'annual_rent', 'الإيجار السنوي (ر.س)', decimal(contract?.annual_rent_halalas), { type: 'amount', required: true, full: true }),
    editorField(context, 'notes', 'ملاحظات العقد', contract?.notes, { type: 'textarea', full: true }),
  ];
  const endpoint = contract ? path('units', unitId, 'contracts', contract.id) : path('units', unitId, 'contracts');
  saveEditor(context, endpoint, contract, ['إضافة عقد', 'تعديل العقد', 'حفظ العقد', 'تم حفظ العقد.'], fields, onSave);
}

function periodDefaults(contract) {
  const latest = contract.periods.map(({ ends_on }) => ends_on).sort().at(-1);
  if (!latest) return { starts_on: contract.starts_on, due_on: contract.starts_on };
  const start = new Date(`${latest}T00:00:00Z`);
  start.setUTCDate(start.getUTCDate() + 1);
  const suggested = start.toISOString().slice(0, 10);
  return suggested > contract.ends_on ? {} : { starts_on: suggested, due_on: suggested };
}

function periodEditor(context, contract, period, onSave) {
  const initial = period || periodDefaults(contract);
  const { starts_on: min, ends_on: upper } = contract;
  const unspecifiedDue = Boolean(period?.inferred_due);
  const fields = [
    editorField(context, 'starts_on', 'بداية فترة الإيجار', initial.starts_on, { type: 'date', required: true, autofocus: !unspecifiedDue, min, upper }),
    editorField(context, 'ends_on', 'نهاية فترة الإيجار', initial.ends_on, { type: 'date', required: true, min, upper }),
    editorField(context, 'due_on', 'تاريخ الاستحقاق', unspecifiedDue ? '' : initial.due_on,
      { type: 'date', required: !unspecifiedDue, full: true, autofocus: unspecifiedDue }),
    editorField(context, 'rent_due', 'الإيجار المستحق (ر.س)', decimal(period?.rent_due_halalas), { type: 'amount', required: true }),
    editorField(context, 'tax_due', 'ضريبة القيمة المضافة (ر.س)', decimal(period?.tax_due_halalas), { type: 'amount' }),
    editorField(context, 'notes', 'ملاحظات الفترة', period?.notes, { type: 'textarea', full: true }),
  ];
  const base = path('units', contract.unit_id, 'contracts', contract.id, 'periods');
  const endpoint = period ? `${base}/${encodeURIComponent(period.id)}` : base;
  saveEditor(context, endpoint, period, ['إضافة فترة استحقاق', 'تعديل الفترة', 'حفظ الفترة', 'تم حفظ فترة الاستحقاق.'],
    fields, onSave, ({ due_on: dueOn, ...body }) => ({ ...body, tax_due: body.tax_due.trim() || '0',
      ...(dueOn ? { due_on: dueOn, ...(unspecifiedDue ? { confirm_due: true } : {}) } : {}) }));
}

function paymentEditor(context, contract, period, payment, onSave) {
  const availableRent = period.rent_remaining_halalas + (payment?.rent_paid_halalas ?? 0);
  const availableTax = period.tax_remaining_halalas + (payment?.tax_paid_halalas ?? 0);
  const requestId = payment ? null : (crypto.randomUUID?.() ||
    Array.from(crypto.getRandomValues(new Uint32Array(4)), (value) => value.toString(16)).join('-'));
  const fields = [
    `<div class="rent-current-balance record-field-full">
      <span>${payment ? 'الحد المتاح للإيجار' : 'الإيجار المتبقي'} <strong>${money(availableRent)}</strong></span>
      <span>${payment ? 'الحد المتاح للضريبة' : 'الضريبة المتبقية'} <strong>${money(availableTax)}</strong></span>
    </div>`,
    editorField(context, 'paid_on', 'تاريخ الدفعة', payment?.paid_on || today(), { type: 'date', required: true, autofocus: true }),
    editorField(context, 'reference', 'مرجع الدفعة', payment?.reference, { max: 120 }),
    editorField(context, 'rent_paid', 'الإيجار المحصّل (ر.س)', decimal(payment?.rent_paid_halalas), { type: 'amount' }),
    editorField(context, 'tax_paid', 'الضريبة المحصّلة (ر.س)', decimal(payment?.tax_paid_halalas), { type: 'amount' }),
    editorField(context, 'notes', 'ملاحظات الدفعة', payment?.notes, { type: 'textarea', full: true }),
  ];
  const base = path('units', contract.unit_id, 'contracts', contract.id, 'periods', period.id, 'payments');
  const endpoint = payment ? `${base}/${encodeURIComponent(payment.id)}` : base;
  saveEditor(context, endpoint, payment, ['تسجيل دفعة', 'تعديل الدفعة', 'حفظ الدفعة', 'تم حفظ الدفعة.'], fields, onSave,
    (body) => ({ ...body, rent_paid: body.rent_paid.trim() || '0', tax_paid: body.tax_paid.trim() || '0',
      ...(requestId ? { request_id: requestId } : {}) }));
}

export async function renderRentals(context, parts = []) {
  if (!context.can('rentals:view')) {
    context.root.innerHTML = `<div class="rent-view panel">${empty(context, 'قسم الإيجارات مقيّد', 'حسابك لا يملك صلاحية عرض قسم الإيجارات.')}</div>`;
    return;
  }
  const [tab, unitId, contractId, periodId] = parts;
  const state = stateFor(context);
  if (tab === 'review' || tab === 'workbook') return reviewPage(context, state.review);
  if (tab === 'units' && unitId && contractId) return contractPage(context, unitId, contractId, periodId);
  const { properties } = await context.api(path('properties'));
  if (!context.root.isConnected) return;
  if (tab === 'units' && unitId) return unitPage(context, properties, unitId);
  if (tab === 'units') return unitsPage(context, properties, state.units);
  return collectionPage(context, properties, state.collection);
}
