import { empty, escape, icon, pageHeading, toast } from '/ui.js';
import { pdfReportLink } from '/company-documents.js';
import { editFile, importRegister, inspectFile, removeFile } from '/archive-dialogs.js';

const number = new Intl.NumberFormat('ar-SA-u-nu-latn');
const labels = { filed: 'مفهرس', vacant: 'فارغ', unnamed: 'بلا بيان' };
const listIcon = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.8" aria-hidden="true"><path d="M3 5h.1M8 5h13M3 12h.1M8 12h13M3 19h.1M8 19h13"/></svg>';
const folder = `<svg class="archive-folder" width="24" height="23" viewBox="0 0 32 28" fill="none" aria-hidden="true">
  <path fill="#c18c47" d="M1 6a3 3 0 0 1 3-3h8l4 4h11a3 3 0 0 1 3 3v12H1z"/>
  <rect x="4" y="8" width="23" height="13" rx="1" fill="#fffaf3"/>
  <path fill="#efcb92" stroke="#d8a766" d="M1.3 12.8a2 2 0 0 1 2-2h25.4a2 2 0 0 1 2 2.2l-1.5 10a2.5 2.5 0 0 1-2.5 2H5.3a2.5 2.5 0 0 1-2.5-2z"/>
</svg>`;

function illustration() {
  const covers = ['#e6c191', '#edd7c1', '#b5777c', '#faf0dc'];
  return `<svg class="archive-art" viewBox="0 0 310 154" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="ar-box" x2="0.2" y2="1"><stop stop-color="#fff1dc"/><stop offset="1" stop-color="#d8aa82"/></linearGradient>
      <linearGradient id="ar-side" x2="0.5" y2="1"><stop stop-color="#c98c78"/><stop offset="1" stop-color="#874b4c"/></linearGradient>
    </defs>
    <g stroke="#ffead9" opacity=".22"><circle cx="151" cy="80" r="110"/><circle cx="151" cy="80" r="92"/>
      <path d="M27 68h14m-7-7v14m205-49h16m-8-8v16m22 67h10m-5-5v10"/></g>
    <ellipse cx="150" cy="135" rx="102" ry="10" fill="#411526" opacity=".24"/>
    <path d="M63 65l57-21 122 11-50 23z" fill="#5e3333"/>
    ${covers.map((color, i) => `<g transform="translate(${112 - i * 12} ${12 + 10 * i}) skewY(5)">
      <path d="M0 5Q0 1 5 1H${24 + 16 * i}l7 7H121Q125 8 125 13V69H0Z" fill="${color}" stroke="#804540" stroke-width="1.1"/>
      <rect x="6" y="12" width="111" height="44" rx="2" fill="#fff9ee"/><path d="M13 17h80m-80 4h92" stroke="#c79377" opacity=".7"/>
    </g>`).join('')}
    <path d="M190 76l53-21-4 62-48 23z" fill="url(#ar-side)"/>
    <path d="M63 64l129 12-1 64-120-14z" fill="url(#ar-box)"/>
    <path d="M63 64l129 12 51-21-1 8-50 22L64 72z" fill="#8b5250" opacity=".29"/>
    <path d="M60 59l132 13 53-21v10l-53 21L61 69z" fill="#fff0d9"/>
    <path d="M192 72l53-21v10l-53 21z" fill="#d7a27f"/>
    <g transform="translate(99 85) skewY(6)"><rect width="61" height="31" rx="4" fill="#9f654e"/>
      <rect x="2" y="2" width="57" height="27" rx="2" fill="#eac592"/>
      <rect x="6" y="5" width="49" height="20" rx="1.5" fill="#fff8ec"/>
      <path d="M14 12h33m-33 6h20" stroke="#b3876c" stroke-width="1.8" stroke-linecap="round"/>
    </g>
    <path d="M206 93l22-10v7l-22 10z" fill="#643631"/>
  </svg>`;
}

function cabinetIcon(all) {
  if (all) return icon('grid', 22);
  return `<svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
    <rect x="3.5" y="2" width="17" height="20" rx="2"/><path d="M4 12h16M10 6h4m-4 10h4"/></svg>`;
}

function cabinetButtons(cabinets, selected, total) {
  return [{ cabinet_no: '', total }, ...cabinets].map((item) => {
    const all = !item.cabinet_no;
    return `<button type="button" class="archive-cabinet" data-cabinet="${item.cabinet_no}" aria-pressed="${String(item.cabinet_no) === selected}">
      <span class="archive-cabinet-icon">${cabinetIcon(all)}</span>
      <span>${all ? 'كل الدواليب' : `دولاب ${item.cabinet_no}`}</span>
      <strong>${number.format(item.total)}</strong></button>`;
  }).join('');
}

function fileEntry(row, cards, edit, remove) {
  const name = escape(row.name.trim() || labels.unnamed);
  const location = `دولاب ${row.cabinet_no} · ملف ${row.file_no}`;
  const code = `<div class="archive-position">
    <bdi dir="ltr">${row.code}</bdi><small>${location}</small>
    ${row.source_code && row.source_code !== row.code ? `<small>الأصلي <bdi dir="ltr">${escape(row.source_code)}</bdi></small>` : ''}</div>`;
  const title = `<button type="button" class="archive-open" data-open="${row.id}" aria-label="فتح ${name}، ${location}">
    ${folder}<span class="${row.state === 'filed' ? '' : 'archive-badge ' + row.state}">${name}</span></button>`;
  const documents = row.document_count == null ? '' : `<button type="button" class="archive-doc-link" data-documents="${row.id}"
    aria-label="مستندات ${name} · ${row.document_count}">${icon('file', 15)}المستندات <b>${number.format(row.document_count)}</b></button>`;
  const notes = [row.notes, row.extra_notes].filter((v) => v.trim())
    .map((v) => `<span dir="auto">${escape(v.trim())}</span>`).join('');
  const actions = `<div class="archive-row-actions">
    ${edit ? `<button type="button" class="icon-button" data-edit="${row.id}" aria-label="تعديل ${row.code}" title="تعديل الملف">${icon('pencil', 17)}</button>` : ''}
    ${remove ? `<button type="button" class="icon-button archive-danger" data-remove="${row.id}" aria-label="حذف ${row.code}" title="نقل إلى المحذوفات">${icon('trash', 17)}</button>` : ''}
    <button type="button" class="icon-button" data-open="${row.id}" title="عرض التفاصيل" aria-label="تفاصيل ${row.code}">${icon('chevronLeft', 18)}</button>
  </div>`;
  if (cards) return `<article class="archive-card" data-row="${row.id}">
    <div class="archive-card-head">${code}${documents}</div>${title}
    <div class="archive-notes">${notes}</div>${actions}</article>`;
  return `<tr data-row="${row.id}"><td>${code}</td><td>${title}${documents}</td>
    <td><div class="archive-notes">${notes || '<span class="archive-dash">—</span>'}</div></td><td>${actions}</td></tr>`;
}

function pagination({ page, pages, total, page_size: size }) {
  if (pages < 2) return '';
  return `<nav class="archive-pager" aria-label="تصفح صفحات الأرشيف">
    <span>${number.format((page - 1) * size + 1)} – ${number.format(Math.min(page * size, total))} من ${number.format(total)}</span>
    <div><button type="button" class="icon-button" aria-label="السابق" data-page="${page - 1}" ${page === 1 ? 'disabled' : ''}>${icon('chevronRight', 18)}</button>
    <label>صفحة <select aria-label="رقم الصفحة" data-page-select>${Array.from({ length: pages }, (_, i) =>
      `<option ${i + 1 === page ? 'selected' : ''}>${i + 1}</option>`).join('')}</select> من ${pages}</label>
    <button type="button" class="icon-button" aria-label="التالي" data-page="${page + 1}" ${page === pages ? 'disabled' : ''}>${icon('chevronLeft', 18)}</button></div></nav>`;
}

export async function renderArchive(context, initialId) {
  const { root, api, can } = context;
  const edit = can('archive:edit');
  const manage = edit && can('users:admin');
  const actions = `<div class="archive-heading-actions">
    ${edit ? `<button class="button primary" type="button" data-add>${icon('plus', 18)}إضافة ملف</button>` : ''}
    ${manage ? `<button class="button secondary" type="button" data-import>${icon('upload', 17)}استيراد Excel</button>` : ''}
  </div>`;
  const heading = pageHeading('الأرشيف', '<span data-summary></span>', edit ? actions : '');
  root.classList.add('archive-view');
  root.innerHTML = `<div class="feature-heading">${heading}${illustration()}</div>
    <div class="archive-cabinets" role="group" aria-label="اختيار الدولاب"></div>
    <section class="panel archive-register" aria-labelledby="archive-title">
      <header class="archive-header"><h2 id="archive-title">فهرس الملفات <span data-count aria-live="polite"></span></h2>
        <div class="archive-downloads"></div></header>
      <div class="archive-toolbar">
        <label class="record-search">${icon('search', 20)}<input type="search" maxlength="160" autocomplete="off" aria-label="البحث في الأرشيف" title="ابحث في البيان والملاحظات أو اكتب رقمًا مثل &#x2066;2_49&#x2069;"></label>
        <select aria-label="تصفية الملفات" data-state>
          <option value="">كل الملفات</option><option value="filed">الملفات المفهرسة</option><option value="notes">بها ملاحظات</option>
          <option value="vacant">الأماكن الفارغة</option><option value="unnamed">بلا بيان</option>
        </select>
        <select aria-label="ترتيب الملفات" data-sort>
          <option value="location">حسب الرقم</option><option value="reverse">الرقم تنازليًا</option>
          <option value="name">حسب الاسم</option><option value="recent">آخر تعديل</option>
        </select>
        <div class="archive-layout" role="group" aria-label="طريقة العرض">
          <button type="button" class="icon-button" aria-pressed="true" aria-label="عرض القائمة" title="قائمة" data-mode="list">${listIcon}</button>
          <button type="button" class="icon-button" aria-pressed="false" aria-label="عرض البطاقات" title="بطاقات" data-mode="cards">${icon('grid', 18)}</button>
        </div>
      </div>
      <div class="archive-selection" hidden><span></span><button type="button" data-reset>${icon('close', 15)}مسح الفلاتر</button></div>
      <div class="archive-results" aria-busy="true"></div>
    </section>`;
  const get = (selector) => root.querySelector(selector);
  const register = get('.archive-register');
  const search = get('input[type="search"]'), state = get('[data-state]'), sort = get('[data-sort]');
  const results = get('.archive-results'), selection = get('.archive-selection');
  const cabinets = get('.archive-cabinets');
  let data, timer, pending, page = 1, cabinet = '', cards = false;
  const sizeSearch = new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    search.placeholder = width < 190 ? 'بحث في الأرشيف' : width < 330 ? 'ابحث بالاسم أو الرقم' :
      'ابحث بالبيان أو المستند أو الرقم مثل \u20662_49\u2069';
    if (!root.isConnected) sizeSearch.disconnect();
  });
  sizeSearch.observe(search.parentElement);

  function drawFiles() {
    if (!data.files.length) {
      results.innerHTML = data.cabinets.length
        ? empty('لا توجد ملفات مطابقة', 'جرّب رقمًا آخر أو امسح الفلاتر.', 'search')
        : empty('الأرشيف فارغ', edit ? 'أضف أول ملف وحدّد رقم الدولاب ومكان الملف فيه.' : 'ستظهر الملفات هنا عند إضافتها.', 'archive');
      return;
    }
    const entries = data.files.map((row) => fileEntry(row, cards, edit, edit && can('archive:delete'))).join('');
    results.innerHTML = (cards ? `<div class="archive-cards">${entries}</div>`
      : `<table class="archive-table"><thead><tr><th>رقم الأرشيف</th><th>بيان الملف</th><th>الملاحظات</th><th>الإجراءات</th></tr></thead>
          <tbody>${entries}</tbody></table>`) + pagination(data);
  }

  function draw(params) {
    if (data.documents && !state.querySelector('[value="documents"]')) {
      state.add(new Option('بها مستندات', 'documents'));
      state.add(new Option('بدون مستندات', 'no_documents'));
      search.title = 'ابحث في بيانات الملف وعناوين مستنداته وأرقامها المرجعية وأسماء المرفقات';
      if (!document.querySelector('link[href="/archive-documents.css"]')) {
        const style = document.createElement('link');
        style.rel = 'stylesheet';
        style.href = '/archive-documents.css';
        document.head.append(style);
      }
    }
    const totals = data.cabinets.reduce((sum, c) => ({
      count: sum.count + c.total, vacant: sum.vacant + c.vacant, unnamed: sum.unnamed + c.unnamed,
    }), { count: 0, vacant: 0, unnamed: 0 });
    const filed = totals.count - totals.vacant - totals.unnamed;
    get('[data-summary]').textContent = totals.count
      ? [`${number.format(filed)} ملفًا مفهرسًا`,
        data.documents?.total && `المستندات ${number.format(data.documents.total)} · الملفات ذات المرفقات ${number.format(data.documents.files)}`,
        totals.vacant && `${totals.vacant} أماكن فارغة`,
        totals.unnamed && `${totals.unnamed} بلا بيان`].filter(Boolean).join('   ·   ')
      : 'سجّل محتويات الملفات وحدّد مواقعها في الدواليب.';
    cabinets.innerHTML = cabinetButtons(data.cabinets, cabinet, totals.count);
    cabinets.hidden = !totals.count;
    get('[data-count]').textContent = number.format(data.total);
    const tags = [cabinet && `دولاب ${cabinet}`, state.value && state.selectedOptions[0].textContent, params.get('q') && `«\u2068${params.get('q')}\u2069»`].filter(Boolean);
    selection.hidden = !tags.length;
    selection.querySelector('span').textContent = tags.join(' · ');
    params.delete('page');
    get('.archive-downloads').innerHTML = data.total && can('archive:export') ? `<a class="button secondary" href="/api/archive/report.xlsx?${escape(params)}" aria-label="تنزيل النتائج بصيغة Excel">${icon('download',16)}Excel</a>
      ${pdfReportLink(context, '/api/archive/report.pdf?' + params, 'معاينة النتائج وطباعتها', { text: 'PDF' })}` : '';
    drawFiles();
  }

  async function load(scroll = false) {
    clearTimeout(timer);
    pending?.abort();
    pending = new AbortController();
    const { signal } = pending;
    const params = new URLSearchParams({ cabinet, q: search.value.trim(), state: state.value, sort: sort.value, page });
    results.setAttribute('aria-busy', 'true');
    get('.archive-downloads').hidden = true;
    try {
      const response = await api('/api/archive?' + params, { signal });
      if (!root.isConnected || signal.aborted) return;
      data = response;
      page = response.page;
      if (cabinet && !data.cabinets.some((item) => item.cabinet_no === Number(cabinet))) {
        cabinet = '';
        return load(scroll);
      }
      draw(params);
      get('.archive-downloads').hidden = false;
      if (scroll) register.scrollIntoView({ block: 'start' });
    } catch (error) {
      if (signal.aborted || !root.isConnected) return;
      results.innerHTML = `${empty('تعذّر تحميل الأرشيف', error.message, 'alert')}<button type="button" class="button secondary" data-retry>إعادة المحاولة</button>`;
    } finally {
      if (!signal.aborted) results.setAttribute('aria-busy', 'false');
    }
  }

  function clearFilters() {
    cabinet = '';
    state.value = search.value = '';
    search.dir = 'rtl';
    sort.value = 'location';
    page = 1;
  }

  const actionsFor = () => ({
    cabinets: data?.cabinets || [], cabinet,
    async saved(file, previous) {
      if (!root.isConnected) return;
      if (!previous || previous.code !== file.code) {
        clearFilters();
        cabinet = String(file.cabinet_no);
        sort.value = 'recent';
      }
      await load();
      const row = get(`[data-row="${file.id}"]`);
      if (row) {
        row.classList.add('archive-highlight');
        row.scrollIntoView({ block: 'nearest' });
      }
    },
    refresh: () => load(),
    removed: () => load(),
    imported: () => { clearFilters(); return load(); },
  });

  search.addEventListener('input', () => {
    search.dir = /^[\s\d٠-٩۰-۹_/-]+$/.test(search.value) ? 'ltr' : 'rtl';
    clearTimeout(timer);
    pending?.abort();
    page = 1;
    get('.archive-downloads').hidden = true;
    timer = setTimeout(() => load(), 180);
  });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') load(); });
  root.addEventListener('change', (e) => {
    if (e.target === state || e.target === sort) { page = 1; load(); }
    if (e.target.matches('[data-page-select]')) { page = Number(e.target.value); load(true); }
  });
  root.addEventListener('click', (event) => {
    const target = event.target.closest('button, [data-row]');
    if (!target) return;
    const d = target.dataset;
    if ('cabinet' in d) { cabinet = d.cabinet; page = 1; return load(); }
    if ('retry' in d) return load();
    if ('reset' in d) { clearFilters(); return load(); }
    if ('add' in d) return editFile(context, actionsFor());
    if ('import' in d) return importRegister(context, actionsFor());
    if ('page' in d) { page = Number(d.page); return load(true); }
    if ('mode' in d && data) {
      cards = d.mode === 'cards';
      for (const option of root.querySelectorAll('[data-mode]')) option.setAttribute('aria-pressed', String(option === target));
      return drawFiles();
    }
    if (d.row && window.getSelection()?.toString()) return;
    const row = data?.files.find((f) => f.id === (d.open || d.row || d.edit || d.remove || d.documents));
    if (!row) return;
    if (d.edit) return editFile(context, actionsFor(), row);
    if (d.remove) return removeFile(context, actionsFor(), row);
    inspectFile(context, actionsFor(), row.id, Boolean(d.documents)).catch((error) => toast(error.message, 'error'));
  });
  await load();
  if (initialId && root.isConnected && data) {
    try { await inspectFile(context, actionsFor(), initialId); }
    catch (error) { toast(error.message, 'error'); }
  }
}
