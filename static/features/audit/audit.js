import { closeDialog, dialog, empty, escape as esc, featureHeading, icon, toast } from '/ui.js';

const number = new Intl.NumberFormat('ar-SA-u-nu-latn');
const time = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  timeStyle: 'medium', timeZone: 'Asia/Riyadh', hour12: true,
});
const date = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Riyadh',
});
const symbols = { create: 'plus', update: 'pencil', delete: 'trash', restore: 'history', import: 'upload',
  export: 'download', access: 'shield', system: 'server' };
const stats = [
  ['total', 'كل العمليات', 'history'], ['updated', 'التعديلات', 'pencil'],
  ['removed', 'الحذف', 'trash'], ['attention', 'تحتاج مراجعة', 'alert'],
];
const option = ([value, name]) => `<option value="${esc(value)}">${esc(name)}</option>`;
const options = (items) => Object.entries(items).map(option).join('');
function formatTitle(text) {
  // Keep the cabinet and file in their original order in mixed Arabic text.
  return esc(text).replace(/^(\d+_\d+)(?= · )/, '<bdi dir="ltr">$1</bdi>');
}
const fieldCount = (n) => n === 1 ? 'حقل واحد' : n === 2 ? 'حقلان' : number.format(n) + (n <= 10 ? ' حقول' : ' حقلًا');
const by = (entry) => `<bdi>${esc(entry.actor_name || entry.actor)}</bdi>`;
const mark = (entry) => `<span class="al-mark al-${entry.category}">${icon(symbols[entry.category] || 'history', 17)}</span>`;
const result = (entry) => `<span class="al-status al-${entry.outcome}">${esc(entry.outcomeLabel)}</span>`;
const stamped = (entry) => `<time datetime="${new Date(entry.occurred_at).toISOString()}">${date.format(entry.occurred_at)}
  <small>${time.format(entry.occurred_at)}</small></time>`;
const relative = (day, count) => new Date(Date.parse(day) - (count - 1) * 86400000).toISOString().slice(0, 10);
const controls = (items) => items.map(([value, label]) =>
  `<button type="button" data-days="${value}" aria-pressed="false">${label}</button>`).join('');

function heading() {
  const buttons = `<div class="al-actions">
    <a class="button" data-export="xlsx">${icon('download', 17)}تصدير Excel</a>
    <a class="button" data-export="pdf">${icon('file', 17)}تقرير PDF</a>
  </div>`;
  return featureHeading('سجل العمليات', 'راجع التغييرات في سجلات الشركة ومن نفّذها ومتى، بتوقيت الرياض.', buttons, ['shield', 'history', 'clock']);
}

function template(data) {
  const { sections, actors, categories, actions, outcomes } = data.options;
  return `${heading()}
    <div class="al">
      <div class="al-stats">${stats.map(([key, label, symbol]) => `
        <button type="button" class="panel al-stat al-${key}" data-stat="${key}" aria-pressed="false">
          <span class="al-mark">${icon(symbol, 21)}</span><span>${label}<strong></strong></span>
        </button>`).join('')}</div>
      <section class="panel al-list" aria-label="قائمة العمليات">
        <form class="al-form" role="search" autocomplete="off">
          <div class="al-strip">
            <div class="al-dates">${controls([[0, 'كل الفترات'], [1, 'اليوم'], [7, 'آخر 7 أيام'], [30, 'آخر 30 يومًا']])}</div>
            <button type="button" class="al-text" data-refresh>${icon('refresh', 16)}تحديث</button>
          </div>
          <div class="al-main">
            <label class="al-search">${icon('search', 19)}
              <input name="q" type="search" maxlength="120" placeholder="ابحث بالسجل أو المستخدم أو رقم العملية…" aria-label="بحث في سجل العمليات">
            </label>
            <select aria-label="القسم" name="section"><option value="">كل الأقسام</option>${options(sections)}</select>
            <select aria-label="منفذ العملية" name="actor"><option value="">كل المستخدمين</option>${actors.map((name) => option([name, name])).join('')}</select>
            <button class="button secondary" type="button" data-more aria-expanded="false" aria-controls="al-filters">${icon('filter', 16)}تصفية متقدمة</button>
          </div>
          <div id="al-filters" class="al-more" hidden>
            <div class="al-fields">
              <label>الفئة<select name="category"><option value="">كل الفئات</option>${options(categories)}</select></label>
              <label>نوع العملية<select name="action"><option value="">كل العمليات</option>${options(actions)}</select></label>
              <label>النتيجة<select name="outcome"><option value="">كل النتائج</option>${options(outcomes)}</select></label>
            </div>
            <div class="al-period">
              <label>من تاريخ<input type="date" name="from"></label>
              <label>إلى تاريخ<input type="date" name="to"></label>
            </div>
          </div>
          <div class="al-chips" hidden></div>
        </form>
        <div class="al-error" role="alert" hidden></div>
        <div class="al-strip al-info">
          <div role="status" aria-live="polite"></div>
          <div class="al-sort">
            <select name="sort" aria-label="ترتيب النتائج"><option value="">الأحدث أولًا</option><option value="oldest">الأقدم أولًا</option></select>
            <select name="limit" aria-label="عدد العمليات في الصفحة">${[25, 50, 100].map((n) => option([String(n), n + ' بالصفحة'])).join('')}</select>
          </div>
        </div>
        <div class="al-results"></div>
        <div class="al-pages"></div>
      </section>
    </div>`;
}

function results(rows) {
  if (!rows.length) return `${empty('لا توجد عمليات مطابقة', 'جرّب تغيير الفترة أو إزالة بعض شروط البحث.', 'search')}
    <button type="button" class="button secondary" data-reset>عرض كل العمليات</button>`;
  return `<div class="al-grid al-head" aria-hidden="true"><span>العملية</span><span>السجل والقسم</span>
    <span>نفّذها</span><span>التاريخ والوقت</span><span>النتيجة</span><span></span></div>
    ${rows.map((row) => `<button type="button" class="al-grid al-row" data-event="${row.id}">
      <span class="al-type">${mark(row)}<span><strong>${esc(row.actionLabel)}</strong>
        <small><bdi dir="ltr">#${row.id}</bdi>${row.field_count ? ' · ' + fieldCount(row.field_count) : ''}</small></span></span>
      <span class="al-record"><strong><bdi>${formatTitle(row.title)}</bdi></strong>
        <small>${esc(row.sectionLabel)}${row.detail ? ' · ' + esc(row.detail) : ''}</small></span>
      <span class="al-who">${by(row)}${row.actor_name && row.actor !== row.actor_name ? `<small><bdi>${esc(row.actor)}</bdi></small>` : ''}</span>
      ${stamped(row)}${result(row)}${icon('chevronLeft', 17)}</button>`).join('')}`;
}

function pages(data) {
  if (data.pages <= 1) return '';
  const go = (value, label, symbol, end) => `<button type="button" class="button secondary" data-page="${value}"
    ${end ? 'disabled' : ''}>${icon(symbol, 16)}${label}</button>`;
  return `${go(data.page - 1, 'السابق', 'chevronRight', data.page === 1)}
    <span>صفحة ${number.format(data.page)} من ${number.format(data.pages)}</span>
    ${go(data.page + 1, 'التالي', 'chevronLeft', data.page === data.pages)}`;
}

function comparison(changes) {
  if (!changes.length) return '';
  const value = (text, side) => `<span class="al-${side}">${text == null ? '<em>فارغ</em>' : '<bdi>' + esc(text) + '</bdi>'}</span>`;
  return `<section class="al-diff"><h3>الحقول المتأثرة <small>${changes.length}</small></h3>
    <div class="al-compare"><div><strong>الحقل</strong><strong>قبل</strong><strong>بعد</strong></div>
    ${changes.map((item) => `<div><strong>${esc(item.label)}</strong>
      ${item.hidden ? `<span class="al-private">${icon('lock', 14)}القيم محجوبة للخصوصية</span>` :
        !Object.hasOwn(item, 'before') ? '<span class="al-private">القيم غير مسجّلة</span>' :
        value(item.before, 'before') + value(item.after, 'after')}</div>`).join('')}</div></section>`;
}

function detailBody({ item, href, timeline, canExport }) {
  const info = (label, text) => `<div><dt>${label}</dt><dd>${text}</dd></div>`;
  const others = timeline.filter((row) => row.id !== item.id).slice(0, 5);
  return `<div class="al">
    <div class="al-summary">${mark(item)}
      <div><small>${esc(item.sectionLabel)} · ${esc(item.actionLabel)}</small><h3><bdi>${formatTitle(item.title)}</bdi></h3></div>${result(item)}</div>
    ${item.detail ? `<p class="al-note"><bdi>${esc(item.detail)}</bdi></p>` : ''}
    <dl class="al-meta">
      ${info('المستخدم', by(item) + (item.actor_name ? ` · <bdi>${esc(item.actor)}</bdi>` : ''))}
      ${info('بتوقيت الرياض', date.format(item.occurred_at) + ' · ' + time.format(item.occurred_at))}
      ${info('الجهاز والمتصفح', `<bdi>${esc(item.device || 'غير مسجّل')}</bdi>`)}
      ${info('عنوان الاتصال', `<bdi>${esc(item.address || 'غير مسجّل')}</bdi>`)}
    </dl>
    ${item.actor_id || item.record_id ? `<details class="al-ids">
      <summary>معرّفات العملية</summary>
      ${item.actor_id ? `<div>الحساب <bdi dir="ltr">${esc(item.actor_id)}</bdi></div>` : ''}
      ${item.record_id ? `<div>السجل <bdi dir="ltr">${esc(item.record_id)}</bdi></div>` : ''}
    </details>` : ''}
    ${item.historical ? '<p class="al-note">عملية من السجلات السابقة. قد يظهر اسم السجل وقت الترقية إذا لم يُحفظ اسمه وقت التنفيذ.</p>' : ''}
    ${comparison(item.changes)}
    ${item.record_id ? `<section class="al-history"><div class="al-strip"><h3>تاريخ السجل</h3>
      <button type="button" class="al-text" data-trace>كل عمليات السجل ${icon('chevronLeft', 15)}</button></div>
      ${others.map((row) => `<button type="button" data-other="${row.id}">
        ${mark(row)}<span>${esc(row.actionLabel)} · ${by(row)} <small dir="ltr">#${row.id}</small></span>${stamped(row)}${icon('chevronLeft', 15)}</button>`).join('')}
    </section>` : ''}
    <div class="al-actions">
      ${href ? `<a href="${esc(href)}" class="button secondary">${icon('link', 16)}فتح السجل الأصلي</a>` : ''}
      ${canExport ? `<a href="/api/audit/events/${item.id}.pdf" class="button primary" download>${icon('file', 16)}تقرير العملية PDF</a>` : ''}
      <button type="button" data-copy class="button secondary">${icon('link', 16)}نسخ رابط العملية</button>
    </div></div>`;
}

export async function renderAudit({ root, api }, searchId) {
  const request = (params, signal) => api('/api/audit/events?' + params, { signal });
  let data = await request('');
  if (!root.isConnected) return;
  root.innerHTML = template(data);
  const find = (selector) => root.querySelector(selector);
  const form = find('.al-form');
  const control = (key) => find(`[name="${key}"]`);
  const error = find('.al-error');
  const list = find('.al-results');
  let timer, pending, record, focus = '', detailVersion = 0;
  const params = () => {
    const values = new URLSearchParams();
    for (const [key, value] of new FormData(form)) if (value.trim()) values.set(key, value.trim());
    if (focus) values.set('focus', focus);
    if (record) values.set('record', record.id);
    if (control('sort').value) values.set('sort', control('sort').value);
    values.set('limit', control('limit').value);
    return values;
  };

  function drawChips() {
    const chips = [];
    if (record) chips.push(['record', record.title]);
    if (focus) chips.push(['focus', stats.find(([key]) => key === focus)[1]]);
    for (const [key, value] of new FormData(form)) {
      if (!value || ['q', 'from', 'to'].includes(key)) continue;
      chips.push([key, control(key).selectedOptions[0].textContent]);
    }
    const from = control('from').value, to = control('to').value;
    const ranges = [...root.querySelectorAll('[data-days]')];
    for (const button of ranges) {
      const days = Number(button.dataset.days);
      button.setAttribute('aria-pressed', days ? to === data.today && from === relative(data.today, days) : !from && !to);
    }
    if ((from || to) && !ranges.some((b) => b.getAttribute('aria-pressed') === 'true')) {
      chips.push(['date', [from && 'من ' + from, to && 'إلى ' + to].filter(Boolean).join(' ')]);
    }
    const box = find('.al-chips');
    box.hidden = !chips.length && !control('q').value;
    box.innerHTML = chips.map(([key, label]) => `<button type="button" data-clear="${key}"><bdi>${formatTitle(label)}</bdi>${icon('close', 14)}</button>`).join('') +
      '<button type="button" data-reset class="al-text">مسح الكل</button>';
  }

  function draw() {
    for (const [key] of stats) {
      const card = find(`[data-stat="${key}"]`);
      card.setAttribute('aria-pressed', key === (focus || 'total'));
      card.querySelector('strong').textContent = number.format(data.stats[key]);
    }
    drawChips();
    list.innerHTML = results(data.rows);
    find('.al-pages').innerHTML = pages(data);
    const start = (data.page - 1) * data.pageSize;
    find('.al-info [role="status"]').textContent = data.total ?
      `عرض ${number.format(start + 1)} – ${number.format(start + data.rows.length)} من ${number.format(data.total)} عملية` : 'لا توجد نتائج';
    for (const button of root.querySelectorAll('[data-export]')) {
      const type = button.dataset.export;
      const max = type === 'pdf' ? 1000 : 10000;
      const issue = !data.canExport ? 'اختر قسمًا آخر أو اطلب صلاحية تصدير الأرشيف.' :
        !data.total ? 'لا توجد نتائج للتصدير.' : data.total > max ? `حدّد نطاقًا أصغر للتصدير، بحد أقصى ${number.format(max)} عملية.` : '';
      button.setAttribute('aria-disabled', Boolean(issue));
      button.title = issue || 'تصدير جميع النتائج المطابقة';
      button.tabIndex = 0;
      if (issue) button.removeAttribute('href');
      else button.href = `/api/audit/report.${type}?${params()}`;
    }
  }

  async function refresh(page = 1, scroll = false) {
    clearTimeout(timer);
    pending?.abort();
    const current = pending = new AbortController();
    error.hidden = true;
    drawChips();
    list.setAttribute('aria-busy', 'true');
    const query = params();
    query.set('page', page);
    try {
      const next = await request(query, current.signal);
      if (!root.isConnected || current !== pending) return;
      for (const [name, entries] of [['actor', next.options.actors.map((login) => [login, login])],
        ['action', Object.entries(next.options.actions)]]) {
        const select = control(name);
        const value = select.value;
        const first = select.options[0];
        select.replaceChildren(first, ...entries.map(([key, label]) => new Option(label, key)));
        select.value = value;
        if (select.selectedIndex < 0) select.selectedIndex = 0;
      }
      data = next;
      draw();
      if (scroll) find('.al-list').scrollIntoView({ block: 'start' });
    } catch (err) {
      if (err.name === 'AbortError' || current !== pending || !root.isConnected) return;
      error.textContent = err.message;
      error.hidden = false;
      list.replaceChildren();
      find('.al-pages').replaceChildren();
      find('.al-info [role="status"]').textContent = 'تعذّر عرض النتائج';
    } finally {
      if (current === pending) list.removeAttribute('aria-busy');
    }
  }

  function dates(from = '', to = '') {
    for (const [key, value] of [['from', from], ['to', to]]) {
      control(key).value = value;
      control(key).dispatchEvent(new Event('input'));
    }
  }
  function reset() {
    form.reset();
    record = null;
    focus = '';
  }

  async function open(key, previous) {
    const version = ++detailVersion;
    if (!/^(?:\d+|[a-z_]+-\d+)$/.test(key)) return;
    try {
      const details = await api('/api/audit/events/' + key);
      if (version !== detailVersion || !root.isConnected || (previous && !previous.open)) return;
      if (previous) closeDialog(previous);
      const item = details.item;
      const modal = dialog(`تفاصيل العملية رقم ${item.id}`, detailBody(details));
      modal.classList.add('al-dialog');
      modal.querySelector('[data-trace]')?.addEventListener('click', () => {
        closeDialog(modal);
        reset();
        record = item;
        refresh(1, true);
      });
      modal.querySelectorAll('[data-other]').forEach((button) => button.addEventListener('click', () => open(button.dataset.other, modal)));
      modal.querySelector('[data-copy]').addEventListener('click', async () => {
        const url = new URL('#audit/' + item.id, location.href).href;
        try { await navigator.clipboard.writeText(url); toast('تم نسخ رابط العملية'); }
        catch {
          const field = document.createElement('input');
          field.value = url;
          field.readOnly = true;
          field.dir = 'ltr';
          field.setAttribute('aria-label', 'رابط العملية للنسخ');
          modal.querySelector('[data-copy]').replaceWith(field);
          field.select();
          toast('انسخ الرابط المحدد');
        }
      });
    } catch (err) { if (root.isConnected) toast(err.message, 'error'); }
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); refresh(); });
  control('q').addEventListener('input', () => {
    clearTimeout(timer);
    pending?.abort();
    timer = setTimeout(() => { if (root.isConnected) refresh(); }, 260);
  });
  root.addEventListener('change', (event) => {
    if (event.target.matches('select, input[type="date"]')) refresh();
  });
  root.addEventListener('click', (event) => {
    const button = event.target.closest('button, [data-export]');
    if (!button) return;
    const d = button.dataset;
    if (d.export) {
      if (button.getAttribute('aria-disabled') === 'true' || !error.hidden || list.hasAttribute('aria-busy') ||
          button.search.slice(1) !== params().toString()) {
        event.preventDefault();
        toast(button.hasAttribute('href') ? 'انتظر اكتمال البحث قبل التصدير.' : button.title, 'error');
      }
      return;
    }
    if (d.event) return open(d.event);
    if (d.page) return refresh(Number(d.page), true);
    if ('more' in d) {
      const box = find('.al-more');
      box.hidden = !box.hidden;
      button.setAttribute('aria-expanded', !box.hidden);
      return;
    }
    if ('refresh' in d) return refresh();
    if ('reset' in d) reset();
    else if (d.stat) focus = d.stat === 'total' || focus === d.stat ? '' : d.stat;
    else if (d.clear === 'record') record = null;
    else if (d.clear === 'focus') focus = '';
    else if (d.clear === 'date') dates();
    else if (d.clear) control(d.clear).value = '';
    else if ('days' in d) d.days === '0' ? dates() : dates(relative(data.today, Number(d.days)), data.today);
    else return;
    refresh();
  });
  draw();
  if (searchId) await open(searchId);
}
