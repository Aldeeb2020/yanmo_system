import { confirmRemoval, dialog, escape, icon, toast } from '/ui.js';

const base = '/api/archive';
const eventLabels = {
  create: 'إضافة الملف', update: 'تعديل الملف', delete: 'نقل إلى المحذوفات',
  restore: 'استرجاع الملف', import_row: 'استيراد من Excel',
};
const fieldLabels = {
  cabinet_no: 'الدولاب', file_no: 'رقم الملف', name: 'البيان', notes: 'الملاحظات', extra_notes: 'الملاحظات الإضافية',
};
const date = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Riyadh',
});

function text(value) {
  return `<div class="archive-text" dir="auto">${escape(value || '—')}</div>`;
}

function fileInfo(file) {
  const source = file.source_code && file.code !== file.source_code;
  return `<div class="archive-ticket">
    <div><span>رقم الأرشيف</span><bdi dir="ltr">${escape(file.code)}</bdi></div>
    <div><span>الدولاب</span><strong>${file.cabinet_no}</strong></div>
    <div><span>الملف</span><strong>${file.file_no}</strong></div>
  </div>
  ${source ? `<p class="archive-origin">الرقم الأصلي في Excel <bdi dir="ltr">${escape(file.source_code)}</bdi> · الصف ${file.source_row}</p>` : ''}
  <h3 class="archive-file-name" dir="auto">${escape(file.name.trim() || 'بلا بيان')}</h3>
  <div class="archive-file-notes"><strong>الملاحظات</strong>${text(file.notes || 'لا توجد ملاحظات')}
  ${file.extra_notes ? `<strong>ملاحظات إضافية</strong>${text(file.extra_notes)}` : ''}</div>`;
}

function timeline(events) {
  return `<details class="archive-log"><summary>${icon('history', 18)}سجل الملف <span>${events.length}</span>${icon('chevronDown', 16)}</summary>
    ${events.map((event) => {
      const snapshot = event.snapshot;
      const changed = event.event_type === 'update' ? event.changed_fields.map((key) => fieldLabels[key]).join('، ') : '';
      const meta = [event.actor, date.format(new Date(event.occurred_at)),
        event.event_type === 'import_row' && `الصف ${snapshot.source_row}`].filter(Boolean);
      return `<details class="archive-log-entry"><summary><strong>${eventLabels[event.event_type]}</strong>
        ${changed ? `<span> · ${escape(changed)}</span>` : ''}<small>${meta.map((value) => `<bdi>${escape(value)}</bdi>`).join(' · ')}</small></summary>
        <bdi dir="ltr">${escape(snapshot.code)}</bdi> ${text(snapshot.name || 'بلا بيان')}
        ${snapshot.notes ? text(snapshot.notes) : ''}${snapshot.extra_notes ? text(snapshot.extra_notes) : ''}</details>`;
    }).join('')}</details>`;
}

export function removeFile(context, actions, file, parent) {
  const label = file.name.trim() || 'بلا بيان';
  confirmRemoval('حذف ملف من الأرشيف',
    `نقل «${label}» من الدولاب ${file.cabinet_no}، ملف ${file.file_no}${file.document_count ? ' مع جميع مستنداته (' + file.document_count + ') وإصداراتها' : ''} إلى سلة المحذوفات؟ يمكن للمدير استرجاعه منها.`,
    () => context.api(`${base}/${file.id}?revision=${file.revision}`, { method: 'DELETE' }),
    () => { parent?.close(); return actions.removed(); });
}

export async function inspectFile(context, actions, id, showDocuments = false) {
  const file = await context.api(`${base}/${encodeURIComponent(id)}`);
  if (!context.root.isConnected || !context.isAccountCurrent()) return;
  const documents = file.document_count == null ? null : await import('/archive-documents.js');
  if (!context.root.isConnected || !context.isAccountCurrent()) return;
  const node = dialog('تفاصيل الملف', `<article class="archive-label" aria-hidden="true">
    <header><strong><img src="/dashboard-logo.png" alt="">ينمو العقارية</strong><span>الأرشيف</span></header>
    <div><bdi dir="ltr">${escape(file.code)}</bdi><span>دولاب <b>${file.cabinet_no}</b> · ملف <b>${file.file_no}</b></span></div>
    <p dir="auto">${escape(file.name.trim() || 'بلا بيان')}</p>
  </article><div class="archive-detail">
    <div class="ar-original">${fileInfo(file)}${timeline(file.history)}</div>
    <div class="record-form-actions">
      <button type="button" class="button secondary" data-print>${icon('file', 17)}طباعة بطاقة</button>
      ${context.can('archive:edit') && context.can('archive:delete') ? `<button type="button" class="button secondary archive-danger" data-delete>${icon('trash', 17)}حذف</button>` : ''}
      ${context.can('archive:edit') ? `<button type="button" class="button primary" data-change>${icon('pencil', 17)}تعديل الملف</button>` : ''}
      <button type="button" class="button secondary" data-close>إغلاق</button>
    </div></div>`);
  if (documents) {
    documents.mountDocuments(context, node, file, actions, showDocuments, (latest) => {
      Object.assign(file, latest);
      node.querySelector('.ar-original').innerHTML = fileInfo(file) + timeline(file.history);
      node.querySelector('.archive-label p').textContent = file.name.trim() || 'بلا بيان';
      node.querySelector('.archive-label bdi').textContent = file.code;
      const numbers = node.querySelectorAll('.archive-label span b');
      numbers[0].textContent = file.cabinet_no;
      numbers[1].textContent = file.file_no;
    });
  }
  node.querySelector('[data-close]').onclick = () => node.close();
  node.querySelector('[data-print]').onclick = async () => {
    const logo = node.querySelector('.archive-label img');
    await Promise.all([document.fonts.ready, logo.decode().catch(() => { logo.hidden = true; })]);
    if (node.open) window.print();
  };
  node.querySelector('[data-delete]')?.addEventListener('click', () => removeFile(context, actions, file, node));
  node.querySelector('[data-change]')?.addEventListener('click', () => editFile(context, actions, file, node));
  node.addEventListener('close', () => {
    if (context.root.isConnected && location.hash === `#archive/${file.id}`) history.replaceState(history.state, '', '#archive');
  });
}

function digits(value) {
  return value.trim().replace(/[٠-٩۰-۹]/g, (digit) => String(digit.codePointAt(0) % 16));
}

function locationField(field, title, value, list = '') {
  return `<label>${title}<input name="${field}" value="${value}" dir="ltr" inputmode="numeric" maxlength="6"
      required autocomplete="off" ${list ? `list="${list}"` : ''} aria-describedby="archive-error-${field}">
    <span class="form-error" id="archive-error-${field}" data-error="${field}"></span></label>`;
}

function noteField(key, title, file) {
  const name = key === 'name';
  return `<label>${title}<textarea name="${key}" rows="${name ? 2 : 3}" maxlength="${name ? 500 : 4000}"
      ${name && (!file || file.name.trim()) ? 'required' : ''} placeholder="${name ? 'اسم الملف أو وصف محتوياته' : 'اختياري'}"
      aria-describedby="archive-error-${key}">${escape(file?.[key])}</textarea>
    <span class="form-error" id="archive-error-${key}" data-error="${key}"></span></label>`;
}

export function editFile(context, actions, file, parent) {
  const { cabinets } = actions;
  const cabinet = file?.cabinet_no || Number(actions.cabinet) || cabinets[0]?.cabinet_no || 1;
  const next = (no) => (cabinets.find((c) => c.cabinet_no === no)?.last_file || 0) + 1;
  const suggested = (no) => next(no) <= 999999 ? next(no) : '';
  const node = dialog(file ? 'تعديل ملف الأرشيف' : 'إضافة ملف للأرشيف', `<form class="archive-editor">
    <div class="archive-address">
      ${locationField('cabinet_no', 'رقم الدولاب', cabinet, 'archive-numbers')}
      <datalist id="archive-numbers">${cabinets.map((c) => `<option value="${c.cabinet_no}">دولاب ${c.cabinet_no}</option>`).join('')}</datalist>
      ${locationField('file_no', 'رقم الملف', file?.file_no || suggested(cabinet))}
      <div class="archive-code-preview"><span>رقم الأرشيف</span><output dir="ltr" aria-live="polite"></output></div>
    </div>
    <p class="archive-hint"></p>
    ${noteField('name', 'بيان الملف', file)}
    ${noteField('notes', 'ملاحظات', file)}
    <details class="archive-more" ${file?.extra_notes ? 'open' : ''}><summary>ملاحظات إضافية</summary>
      ${noteField('extra_notes', 'التفاصيل الإضافية', file)}</details>
    <p class="form-error" role="alert"></p>
    <div class="record-form-actions">
      <button type="submit" class="button primary">${icon('check', 17)}${file ? 'حفظ التعديلات' : 'حفظ الملف'}</button>
      <button type="button" class="button secondary" data-cancel>إلغاء</button>
    </div></form>`);
  const form = node.querySelector('form');
  const owner = form.elements.cabinet_no, number = form.elements.file_no;
  const submit = form.querySelector('[type="submit"]'), error = form.querySelector('[role="alert"]');
  const hint = form.querySelector('.archive-hint');
  let manual = Boolean(file);
  function preview() {
    const c = Number(digits(owner.value)), n = Number(digits(number.value));
    const valid = [c, n].every((value) => Number.isInteger(value) && value > 0 && value <= 999999);
    form.querySelector('output').textContent = valid ? `${c}_${n}` : '—';
    const moving = file && valid && (c !== file.cabinet_no || n !== file.file_no);
    hint.textContent = moving ? `سينتقل الملف من الدولاب ${file.cabinet_no}، رقم ${file.file_no} إلى الدولاب ${c}، رقم ${n}.` :
      file ? 'لتغيير مكان الملف عدّل رقم الدولاب أو رقم الملف.' :
      'اقترحنا الرقم التالي. يمكنك تغييره أو كتابة رقم دولاب جديد.';
  }
  owner.addEventListener('input', () => {
    if (!manual) number.value = suggested(Number(digits(owner.value)));
    preview();
  });
  number.addEventListener('input', () => { manual = Boolean(number.value.trim()); preview(); });
  preview();
  form.elements.namedItem('name').focus({ preventScroll: true });
  form.querySelector('[data-cancel]').onclick = () => node.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (submit.disabled) return;
    for (const field of form.querySelectorAll('[data-error]')) field.textContent = '';
    for (const field of form.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid');
    error.textContent = '';
    submit.disabled = true;
    try {
      const body = Object.fromEntries(new FormData(form));
      if (file) body.revision = file.revision;
      const saved = await context.api(file ? `${base}/${file.id}` : base, { method: file ? 'PATCH' : 'POST', body });
      node.close();
      parent?.close();
      if (!context.root.isConnected) return;
      toast(`تم حفظ الملف ${saved.file_no} في الدولاب ${saved.cabinet_no}.`);
      await actions.saved(saved, file);
    } catch (problem) {
      if (!node.open) return;
      for (const field of form.querySelectorAll('[data-error]')) {
        const key = field.dataset.error;
        if (!problem.fields?.[key]) continue;
        field.textContent = problem.fields[key];
        field.closest('details')?.setAttribute('open', '');
        form.elements.namedItem(key).setAttribute('aria-invalid', 'true');
      }
      const invalid = form.querySelector('[aria-invalid]');
      if (invalid) invalid.focus();
      else error.textContent = problem.message;
    } finally { submit.disabled = false; }
  };
}

export function importRegister(context, actions) {
  const node = dialog('استيراد فهرس من Excel', `<form class="archive-import">
    <p>اختر فهرسًا مرتبًا حسب الدولاب أو ملفًا صدّرته من الأرشيف. يعرض النظام ملخصًا قبل الحفظ، ويوقف الاستيراد بالكامل عند تكرار أي رقم.</p>
    <label>ملف الفهرس <small>خصّص ورقة واحدة بصيغة XLSX حتى 4 ميبيبايت.</small><input type="file" accept=".xlsx" required></label>
    <div data-preview aria-live="polite" hidden></div><p class="form-error" role="alert"></p>
    <div class="record-form-actions"><button type="submit" class="button primary" disabled>تأكيد الاستيراد</button>
    <button type="button" class="button secondary" data-cancel>إلغاء</button></div>
  </form>`);
  const form = node.querySelector('form'), input = form.querySelector('input');
  const submit = form.querySelector('[type="submit"]'), error = form.querySelector('[role="alert"]');
  const preview = form.querySelector('[data-preview]');
  let digest;
  form.querySelector('[data-cancel]').onclick = () => node.close();
  input.onchange = async () => {
    const [file] = input.files;
    digest = null;
    submit.disabled = true;
    preview.hidden = true;
    error.textContent = '';
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { error.textContent = 'حجم الملف أكبر من 4 ميبيبايت.'; return; }
    input.disabled = true;
    preview.hidden = false;
    preview.textContent = 'جارٍ فحص الفهرس…';
    try {
      const summary = await context.api(base + '/import', { file, method: 'POST' });
      digest = summary.digest;
      const aliases = summary.aliases.slice(0, 8).map((item) =>
        `<li>الرقم الأصلي <bdi>${escape(item.original)}</bdi> سيُحفظ مع الرقم <bdi>${escape(item.code)}</bdi></li>`).join('');
      preview.innerHTML = `<strong>إجمالي السجلات ${summary.total}</strong>
        <p>${summary.cabinets.map(([no, count]) => `دولاب ${no} (${count})`).join(' · ')}</p>
        ${summary.unnamed ? `<p>أرقام بلا بيان (${summary.unnamed})</p>` : ''}
        ${aliases ? `<p>أرقام تختلف عن ترتيب الدولاب والملف (${summary.aliases.length})</p><ul>${aliases}</ul>` : ''}`;
      submit.disabled = false;
    } catch (problem) {
      preview.hidden = true;
      error.textContent = problem.message;
    } finally { input.disabled = false; }
  };
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (!digest || submit.disabled) return;
    submit.disabled = input.disabled = true;
    try {
      const result = await context.api(`${base}/import?confirm=${digest}`, { file: input.files[0], method: 'POST' });
      node.close();
      if (!context.root.isConnected) return;
      toast(`تم استيراد ${result.total} سجلًا.`);
      await actions.imported();
    } catch (problem) {
      error.textContent = problem.message;
    } finally { submit.disabled = input.disabled = false; }
  };
}
