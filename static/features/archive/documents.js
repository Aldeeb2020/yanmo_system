import { dialog, escape as esc, icon, toast, confirmRemoval, empty } from '/ui.js';
import { openDocumentPreview } from '/company-documents.js';
import { maxAttachmentBytes, maxAttachmentMiB } from '/attachment-limits.js';

const types = ['عام', 'عقود واتفاقيات', 'صكوك وملكيات', 'خطابات ومراسلات', 'تراخيص وشهادات', 'فواتير وإيصالات', 'مخططات', 'صور', 'محاضر'];
const date = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  timeZone: 'Asia/Riyadh', dateStyle: 'medium', timeStyle: 'short',
});
const size = (n) => n < 1048576 ? Math.ceil(n / 1024) + ' ك.ب' : (n / 1048576).toFixed(1) + ' م.ب';
const kind = (name) => name.split('.').at(-1).toUpperCase().replace('JPEG', 'JPG');
const glyph = (name) => `<span class="ard-format ard-${esc(kind(name))}" dir="ltr">${esc(kind(name))}</span>`;
const canPreview = (v) => ['application/pdf', 'image/jpeg', 'image/png'].includes(v.mime_type);
const versionPath = (path, row) => `${path}/versions/${row.version_id || row.id}`;
const when = (v) => date.format(new Date(v.uploaded_at));
const errorText = (e) => [e.message, ...Object.values(e.fields || {})].join(' · ');
const action = (id, label, symbol, extra = '') => `<button class="ard-action ${extra}" type="button" data-doc-action="${id}">${icon(symbol, 16)}${label}</button>`;
const download = (path) => `<a class="ard-action" href="${path}/download" download>${icon('download', 16)}تنزيل</a>`;
const previewButton = (v) => canPreview(v) ? action('preview', 'معاينة', 'file', 'ard-primary') : '';
const tag = (text) => `<span class="ard-tag">${esc(text)}</span>`;

async function preview(context, path, doc, row) {
  const base = versionPath(path, row);
  const source = base + '/preview';
  const title = `${doc.name} · إصدار ${row.version_number}`;
  if (row.mime_type !== 'application/pdf') {
    return openDocumentPreview(context, { source, download: base + '/download', title, filename: row.original_filename, name: row.original_filename });
  }
  const node = dialog(title, `<div class="ard-preview-actions">
    <button type="button" class="button primary" disabled>${icon('file', 16)}طباعة</button>${download(base)}
    <a class="ard-action" target="_blank" rel="noopener noreferrer" href="${source}">فتح في تبويب</a>
    </div><div class="document-pdf-preview" role="status">جارٍ تجهيز المعاينة…</div>`);
  node.classList.add('document-preview-dialog');
  const container = node.querySelector('.document-pdf-preview');
  try {
    const { mountPdfPreview } = await import('/pdf-preview.js');
    await mountPdfPreview(container, source, { title, printButton: node.querySelector('.ard-preview-actions button') });
  } catch { container.textContent = 'تعذّر فتح المعاينة. يمكنك تنزيل الملف أو فتحه في تبويب.'; }
}

async function versions(context, path, doc, current) {
  const rows = await context.api(`${path}/versions`);
  if (!current()) return;
  const node = dialog('إصدارات المستند', `<h3 class="ard-title">${esc(doc.name)}</h3>
    <div class="ard-versions">${rows.map((v, i) => `<article data-version="${i}">
      <div class="ard-line">${glyph(v.original_filename)}<div><strong>إصدار ${v.version_number}</strong> ${i ? '' : tag('الحالي')}
        <div><bdi>${esc(v.original_filename)}</bdi></div>
        <small>${size(v.size)} · ${when(v)} · <bdi>${esc(v.uploaded_by)}</bdi></small></div></div>
      <div class="ard-actions">${previewButton(v)}${download(versionPath(path, v))}</div>
    </article>`).join('')}</div>`);
  node.querySelectorAll('[data-doc-action=preview]').forEach((button) => {
    button.onclick = () => preview(context, path, doc, rows[button.closest('article').dataset.version]);
  });
}

function categoryField(categories, value = 'عام') {
  const names = [...new Set([...types, ...categories.map((c) => c.category)])];
  return `<label>التصنيف<input name="category" list="ard-categories" required maxlength="80" value="${esc(value)}" placeholder="اختر أو اكتب تصنيفًا">
    <datalist id="ard-categories">${names.map((name) => `<option value="${esc(name)}"></option>`).join('')}</datalist></label>`;
}

function extraFields(doc = {}) {
  return `<label>رقم المرجع<input name="reference_number" maxlength="120" value="${esc(doc.reference_number)}" placeholder="اختياري"></label>
    <label>تاريخ المستند<input name="document_date" type="date" value="${esc(doc.document_date)}"></label>
    <label class="ard-wide">ملاحظات<textarea name="notes" maxlength="2000" rows="2">${esc(doc.notes)}</textarea></label>`;
}

function edit(context, path, doc, categories, refresh) {
  const node = dialog('تعديل بيانات المستند', `<form class="ard-form">
    <div class="ard-fields"><label>عنوان المستند<input name="name" maxlength="200" required value="${esc(doc.name)}"></label>
    ${categoryField(categories, doc.category)}${extraFields(doc)}</div>
    <p class="form-error" role="alert" hidden></p>
    <div class="ard-actions"><button type="submit" class="button primary">حفظ التعديلات</button>
    <button type="button" class="button secondary" data-cancel>إلغاء</button></div></form>`);
  node.querySelector('[data-cancel]').onclick = () => node.close();
  node.querySelector('form').onsubmit = async (event) => {
    event.preventDefault();
    const submit = node.querySelector('[type=submit]');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const body = { ...Object.fromEntries(new FormData(event.target)), revision: doc.revision };
      await context.api(path, { method: 'PATCH', body });
      node.close();
      toast('تم حفظ بيانات المستند.');
      await refresh();
    } catch (e) {
      const alert = node.querySelector('[role=alert]');
      alert.hidden = false;
      alert.textContent = errorText(e);
      submit.disabled = false;
    }
  };
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذّرت قراءة الملف.'));
    reader.onload = () => resolve({ name: file.name, data: reader.result.split(',')[1] });
    reader.readAsDataURL(file);
  });
}

function uploader(context, parent, base, categories, refresh, doc) {
  const multiple = !doc;
  const node = dialog(doc ? 'رفع إصدار جديد' : 'إضافة مستندات', `<form class="ard-form">
    <div class="ard-destination">${icon('archive', 20)}<bdi dir="ltr">${parent.code}</bdi><strong>${esc(doc?.name || parent.name || 'بلا بيان')}</strong></div>
    ${doc ? `<p class="muted">سيصبح هذا الملف الإصدار ${doc.version_number + 1}. يمكنك الرجوع للإصدارات السابقة في أي وقت.</p>` : ''}
    <label class="ard-drop">
      <input type="file" ${multiple ? 'multiple' : ''} accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx" aria-label="اختيار المرفقات">
      ${icon('upload', 26)}<strong>${doc ? 'اختر ملفًا أو اسحبه هنا' : 'اختر ملفات من جهازك أو اسحبها هنا'}</strong>
      <small><bdi dir="ltr">PDF · JPG · PNG · DOCX · XLSX</bdi> حتى ${maxAttachmentMiB} ميجابايت للملف</small>
    </label>
    <div class="ard-queue"></div>
    ${doc ? '' : `<div class="ard-fields">${categoryField(categories)}
      <span class="ard-assist">ينطبق التصنيف على الملفات المحددة، ويمكن تعديله لكل مستند لاحقًا.</span></div>`}
    <p class="form-error" role="alert" hidden></p>
    <div class="ard-actions"><button type="submit" class="button primary" disabled>رفع المستندات</button>
      <button type="button" class="button secondary" data-cancel>إلغاء</button>
      <span class="ard-assist" role="status"></span></div>
    </form>`);
  node.classList.add('ard-upload');
  const form = node.querySelector('form');
  const input = form.querySelector('[type=file]'), queue = form.querySelector('.ard-queue');
  const submit = form.querySelector('[type=submit]'), cancel = form.querySelector('[data-cancel]');
  const alert = form.querySelector('[role=alert]'), progress = form.querySelector('[role=status]');
  const drop = form.querySelector('.ard-drop');
  const pending = [];
  let busy = false, saved = 0;
  const render = () => {
    queue.innerHTML = pending.map(({ file, fields, error }, idx) => `<div class="ard-picked" data-pick="${idx}">
      ${glyph(file.name)}
      <div>${doc ? '' : `<input name="name" required maxlength="200" value="${esc(fields.name)}" aria-label="عنوان المستند ${idx + 1}">`}
        <small><bdi>${esc(file.name)}</bdi> · ${size(file.size)}</small></div>
      <button class="icon-button" type="button" aria-label="إزالة من القائمة">${icon('close', 16)}</button>
      ${doc ? '' : `<details class="ard-extra"><summary>المرجع والتاريخ والملاحظات</summary>
        <div class="ard-fields">${extraFields(fields)}</div></details>`}
      ${error ? `<span class="form-error">${esc(error)}</span>` : ''}
    </div>`).join('');
    submit.textContent = doc ? 'رفع الإصدار' : pending.length ? `رفع المستندات (${pending.length})` : 'رفع المستندات';
    submit.disabled = !pending.length || busy;
    cancel.textContent = saved ? 'إغلاق' : 'إلغاء';
    progress.textContent = saved ? `تم حفظ ${saved}` : pending.length ? 'إجمالي الحجم ' + size(pending.reduce((sum, item) => sum + item.file.size, 0)) : '';
  };
  const add = (files) => {
    if (busy || !files.length) return;
    const issues = [];
    if (doc && files.length !== 1) issues.push('اختر ملفًا واحدًا للإصدار الجديد.');
    else for (const file of files) {
      if (!/\.(pdf|jpe?g|png|docx|xlsx)$/i.test(file.name) || !file.size || file.size > maxAttachmentBytes || file.name.length > 200) {
        issues.push(`${file.name} · راجع الصيغة والحجم وطول اسم الملف.`);
        continue;
      }
      if (doc) pending.length = 0;
      pending.push({ file, fields: { name: file.name.replace(/\.[^.]+$/, '') || 'مستند' } });
    }
    alert.hidden = !issues.length;
    alert.textContent = issues.join('\n');
    render();
  };
  input.onchange = () => { add([...input.files]); input.value = ''; };
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('ard-over'); };
  drop.ondragleave = () => drop.classList.remove('ard-over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('ard-over'); add([...e.dataTransfer.files]); };
  queue.oninput = (e) => {
    if (!e.target.name) return;
    const item = pending[e.target.closest('[data-pick]').dataset.pick];
    item.fields[e.target.name] = e.target.value;
  };
  queue.onclick = (e) => {
    const button = e.target.closest('button');
    if (!button || busy) return;
    pending.splice(Number(button.closest('[data-pick]').dataset.pick), 1);
    render();
  };
  cancel.onclick = () => node.close();
  node.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  node.addEventListener('click', (event) => { if (busy && event.target === node) event.stopImmediatePropagation(); }, true);
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy || !pending.length) return;
    const category = form.elements.category?.value;
    busy = true;
    alert.hidden = true;
    const controls = node.querySelectorAll('input,textarea,button');
    controls.forEach((element) => { element.disabled = true; });
    const failed = [];
    // Only one file is in memory per request. Successful uploads are never resent on retry.
    for (const [index, item] of pending.entries()) {
      if (!node.open || !context.isAccountCurrent()) break;
      progress.textContent = `جارٍ رفع ${index + 1} من ${pending.length} · تم حفظ ${saved}`;
      const line = queue.children[index];
      line.classList.add('ard-busy');
      line.scrollIntoView({ block: 'nearest' });
      try {
        const file = await readFile(item.file);
        if (!node.open || !context.isAccountCurrent()) break;
        const url = doc ? `${base}/${doc.id}/versions` : base;
        const body = doc ? { file, revision: doc.revision } : { ...item.fields, category, file };
        await context.api(url, { method: 'POST', body });
        saved++;
        line.classList.add('ard-done');
      } catch (error) {
        failed.push({ ...item, error: errorText(error) });
      } finally { line.classList.remove('ard-busy'); }
    }
    busy = false;
    controls.forEach((element) => { element.disabled = false; });
    if (!node.open || !context.isAccountCurrent()) return;
    const completed = pending.length - failed.length;
    pending.splice(0, pending.length, ...failed);
    if (!failed.length) {
      node.close();
      toast(doc ? 'تم حفظ الإصدار الجديد.' : saved === 1 ? 'تمت إضافة المستند.' : `عدد المستندات المضافة ${saved}`);
    } else {
      render();
      progress.textContent = `تم حفظ ${saved} · تعذّر رفع ${failed.length}`;
      alert.textContent = 'راجع التنبيه أسفل كل ملف. ستُعاد محاولة رفع الملفات المتبقية فقط.';
      alert.hidden = false;
    }
    if (completed) await refresh(true);
  };
}

function documentRow(base, doc, editor, remove) {
  const path = `${base}/${doc.id}`;
  const meta = [doc.reference_number && `مرجع <bdi>${esc(doc.reference_number)}</bdi>`, doc.document_date && `<bdi>${esc(doc.document_date)}</bdi>`].filter(Boolean);
  return `<article class="ard-row" data-document="${doc.id}">
    <div class="ard-line">${glyph(doc.original_filename)}
      <div class="ard-data">
        <div class="ard-name"><strong><bdi>${esc(doc.name)}</bdi></strong>${tag(doc.category)}</div>
        ${meta.length ? `<div class="ard-meta">${meta.join(' · ')}</div>` : ''}
        <small><bdi>${esc(doc.original_filename)}</bdi> · ${size(doc.size)}</small>
        ${doc.notes ? `<details><summary>ملاحظات</summary><p dir="auto">${esc(doc.notes)}</p></details>` : ''}
      </div>
    </div>
    <div class="ard-change"><small>${when(doc)}</small><small>بواسطة <bdi>${esc(doc.uploaded_by)}</bdi></small></div>
    <div class="ard-actions">${previewButton(doc)}${download(versionPath(path, doc))}
      <button type="button" class="ard-action" data-doc-action="versions" title="عرض الإصدارات" aria-label="إصدارات ${esc(doc.name)}">${icon('history', 16)}الإصدارات (${doc.version_number})</button>
      ${editor ? `<button class="icon-button" type="button" data-doc-action="manage" aria-label="إدارة ${esc(doc.name)}" aria-expanded="false" title="خيارات المستند">${icon('chevronDown', 17)}</button>` : ''}
    </div>
    ${editor ? `<div class="ard-manage" hidden>${action('version', 'رفع إصدار جديد', 'upload')}
      ${action('edit', 'تعديل البيانات', 'pencil')}${remove ? action('remove', 'نقل للمحذوفات', 'trash', 'ard-remove') : ''}</div>` : ''}
  </article>`;
}

export function mountDocuments(context, node, file, actions, showDocuments, syncInfo) {
  const base = `/api/archive/${file.id}/documents`;
  const editAllowed = context.can('archive:edit');
  const deleteAllowed = editAllowed && context.can('archive:delete');
  node.classList.add('ard-dialog');
  const info = node.querySelector('.archive-detail');
  info.insertAdjacentHTML('beforebegin', `<div class="ard-banner">
    <div class="ard-file"><span>${icon('archive', 23)}</span><div><h3 dir="auto"></h3><small></small></div></div>
    ${editAllowed ? `<button class="button primary" type="button" data-add-doc>${icon('plus', 17)}إضافة مستندات</button>` : ''}
    </div>
    <nav class="ard-tabs" aria-label="أقسام ملف الأرشيف">
      <button type="button" data-show-docs>${icon('file', 17)}المستندات <b>${file.document_count}</b></button>
      <button type="button" data-show-info>${icon('archive', 17)}بيانات الملف وسجله</button>
    </nav>
    <section class="ard-area" hidden>
      <div class="ard-tools">
        <label>${icon('search', 17)}<input type="search" aria-label="البحث في المستندات" placeholder="عنوان أو مرجع أو اسم المرفق أو ملاحظة" maxlength="160"></label>
        <select data-category aria-label="تصنيف المستندات"><option value="">كل التصنيفات</option></select>
        <select data-order aria-label="ترتيب المستندات">
          <option value="recent">الأحدث تعديلًا</option><option value="date">تاريخ المستند</option>
          <option value="name">حسب العنوان</option><option value="size">الأكبر حجمًا</option>
        </select>
        <button type="button" class="icon-button" data-reload aria-label="تحديث المستندات" title="تحديث">${icon('refresh', 17)}</button>
      </div>
      <div class="ard-summary" role="status"></div>
      <div class="ard-results"></div>
      <div class="ard-pager"></div>
    </section>`);
  const find = (q) => node.querySelector(q);
  const area = find('.ard-area'), results = find('.ard-results'), pager = find('.ard-pager');
  const search = find('input[type=search]'), category = find('[data-category]'), order = find('[data-order]');
  const summary = find('.ard-summary'), docsTab = find('[data-show-docs]'), infoTab = find('[data-show-info]');
  let data, page = 1, timer, pending, dirty = false;
  function header() {
    find('.ard-file h3').textContent = file.name.trim() || 'بلا بيان';
    find('.ard-file small').innerHTML = `<bdi dir="ltr">${file.code}</bdi> · دولاب ${file.cabinet_no} · ملف ${file.file_no}`;
    find('[data-show-docs] b').textContent = file.document_count;
  }
  const current = () => node.open && context.root.isConnected && context.isAccountCurrent();
  function clear() {
    page = 1;
    search.value = category.value = '';
    order.value = 'recent';
  }
  async function load() {
    if (!current()) return;
    clearTimeout(timer);
    pending?.abort();
    pending = new AbortController();
    const { signal } = pending;
    const params = new URLSearchParams({ q: search.value.trim(), category: category.value, sort: order.value, page });
    results.setAttribute('aria-busy', 'true');
    summary.textContent = 'جارٍ عرض المستندات…';
    try {
      const result = await context.api(`${base}?${params}`, { signal });
      if (!current() || signal.aborted) return;
      if (result.file_revision !== file.revision) {
        const latest = await context.api(`/api/archive/${file.id}`, { signal });
        if (!current() || signal.aborted) return;
        syncInfo(latest);
        dirty = true;
        header();
      }
      data = result;
      page = result.page;
      const previous = category.value;
      category.innerHTML = '<option value="">كل التصنيفات</option>' + result.categories.map((item) =>
        `<option value="${esc(item.category)}">${esc(item.category)} (${item.count})</option>`).join('');
      category.value = previous;
      if (previous && !category.value) { page = 1; return load(); }
      summary.textContent = result.total ? `عدد النتائج ${result.total} · يظهر أحدث إصدار لكل مستند` : '';
      results.innerHTML = result.documents.map((doc) => documentRow(base, doc, editAllowed, deleteAllowed)).join('') ||
        (category.value || search.value.trim()
          ? empty('لا توجد مستندات مطابقة', 'جرّب كلمة مختلفة أو امسح التصفية.', 'search') + action('clear', 'مسح التصفية', 'close')
          : empty('لا توجد مستندات مرفقة', editAllowed ? 'استخدم «إضافة مستندات» لرفع ملف واحد أو مجموعة من الملفات.' : 'ستظهر المستندات المرتبطة هنا.', 'file'));
      pager.innerHTML = result.pages < 2 ? '' : `<button type="button" class="button secondary" data-step="-1" ${page === 1 ? 'disabled' : ''}>السابق</button>
        صفحة ${page} من ${result.pages}<button type="button" class="button secondary" data-step="1" ${page === result.pages ? 'disabled' : ''}>التالي</button>`;
    } catch (error) {
      if (signal.aborted || !current()) return;
      data = null;
      results.innerHTML = empty('تعذّر تحميل المستندات', error.message, 'alert');
      pager.innerHTML = '';
      summary.textContent = '';
    } finally { if (!signal.aborted) results.setAttribute('aria-busy', 'false'); }
  }
  function show(docs) {
    area.hidden = !docs;
    info.hidden = docs;
    docsTab.setAttribute('aria-pressed', docs);
    infoTab.setAttribute('aria-pressed', !docs);
    if (docs && !data) return load();
  }
  function refresh(reset) {
    dirty = true;
    if (!current()) return;
    if (reset) clear();
    data = null;
    return show(true);
  }
  node.addEventListener('close', () => {
    clearTimeout(timer);
    pending?.abort();
    if (dirty && context.root.isConnected && context.isAccountCurrent()) actions.refresh();
  });
  header();
  docsTab.onclick = () => show(true);
  infoTab.onclick = () => show(false);
  find('[data-reload]').onclick = () => load();
  find('[data-add-doc]')?.addEventListener('click', () => uploader(context, file, base, data?.categories || [], refresh));
  search.oninput = () => {
    page = 1;
    clearTimeout(timer);
    pending?.abort();
    timer = setTimeout(load, 175);
  };
  search.onkeydown = (event) => { if (event.key === 'Enter') load(); };
  category.onchange = order.onchange = () => { page = 1; load(); };
  pager.onclick = (event) => {
    const button = event.target.closest('[data-step]');
    if (!button) return;
    page += Number(button.dataset.step);
    load();
    area.scrollIntoView({ block: 'start' });
  };
  results.onclick = async (event) => {
    const button = event.target.closest('[data-doc-action]');
    if (!button) return;
    const task = button.dataset.docAction;
    if (task === 'clear') { clear(); return load(); }
    const row = button.closest('[data-document]');
    const doc = data.documents.find((entry) => entry.id === row.dataset.document);
    const path = `${base}/${doc.id}`;
    if (task === 'manage') {
      const panel = row.querySelector('.ard-manage');
      const expand = panel.hidden;
      results.querySelectorAll('.ard-manage').forEach((item) => { item.hidden = true; });
      results.querySelectorAll('[data-doc-action=manage]').forEach((item) => item.setAttribute('aria-expanded', false));
      panel.hidden = !expand;
      button.setAttribute('aria-expanded', expand);
    } else if (task === 'preview') preview(context, path, doc, doc);
    else if (task === 'versions') {
      button.disabled = true;
      try { await versions(context, path, doc, current); } catch (e) { toast(e.message, 'error'); }
      finally { button.disabled = false; }
    } else if (task === 'edit') edit(context, path, doc, data.categories, refresh);
    else if (task === 'version') uploader(context, file, base, data.categories, refresh, doc);
    else if (task === 'remove') confirmRemoval('نقل المستند للمحذوفات',
      `نقل «${doc.name}» بجميع إصداراته (${doc.version_number}) إلى سلة المحذوفات؟ سيبقى ملف الأرشيف وباقي مستنداته كما هي.`,
      () => context.api(`${path}?revision=${doc.revision}`, { method: 'DELETE' }), () => refresh());
  };
  show(showDocuments || file.document_count > 0);
}
