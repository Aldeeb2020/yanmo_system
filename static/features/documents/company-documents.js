import { maxAttachmentBytes, maxAttachmentMiB } from '/attachment-limits.js';

export const legalForms = [
  ['llc', 'شركة ذات مسؤولية محدودة'], ['single_member_llc', 'شركة ذات مسؤولية محدودة من شخص واحد'],
  ['joint_stock', 'شركة مساهمة'], ['simplified_joint_stock', 'شركة مساهمة مبسطة'],
  ['general_partnership', 'شركة تضامن'], ['limited_partnership', 'شركة توصية بسيطة'], ['other', 'أخرى'],
];

const companyCategories = [
  ['constitutional_document', 'وثيقة التأسيس'], ['commercial_registration', 'السجل التجاري'],
  ['annual_confirmation', 'التأكيد السنوي للسجل التجاري'], ['national_address', 'العنوان الوطني'],
  ['beneficial_owner', 'بيانات المستفيد الحقيقي'], ['register_partners', 'سجل الشركاء أو المساهمين'],
  ['resolutions', 'قرارات الشركاء أو المساهمين'], ['authorization', 'وكالات وتفويضات'],
  ['activity_license', 'ترخيص النشاط'], ['financial_statements', 'القوائم المالية وإثبات إيداعها'], ['vat', 'التسجيل في ضريبة القيمة المضافة'],
  ['zakat_tax', 'وثائق الزكاة والضريبة'], ['other', 'وثيقة أخرى'],
];
const docSections = {
  owners: {
    title: 'لوحة المستندات', profile: 'بيانات الشركة', permission: 'company_docs',
    headingIcons: ['building', 'file', 'check'], categories: companyCategories,
  },
  cars: {
    title: 'وثائق السيارة', profile: 'بيانات السيارة', permission: 'record_docs',
    headingIcons: ['car', 'file', 'shield'],
    categories: [['insurance', 'التأمين'], ['inspection', 'الفحص الدوري'], ['registration', 'استمارة السيارة'], ['other', 'وثيقة أخرى']],
  },
  people: {
    title: 'وثائق الفرد', profile: 'بيانات الفرد', permission: 'record_docs',
    headingIcons: ['user', 'file', 'shield'],
    categories: [['employment_contract', 'عقد العمل'], ['residency', 'الإقامة'], ['national_id', 'الهوية الوطنية'], ['national_address', 'العنوان الوطني'], ['other', 'وثيقة أخرى']],
  },
};
const fileTypes = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

function pathFor(kind, id, docId = '') {
  return `/api/${kind}/${encodeURIComponent(id)}/documents${docId ? `/${encodeURIComponent(docId)}` : ''}`;
}

function titleFor(kind, category) {
  return docSections[kind].categories.find(([key]) => category === key)?.[1] || category || '';
}

function dueTitle(kind, category) {
  return kind === 'owners' && ['commercial_registration', 'annual_confirmation'].includes(category) ? 'موعد التأكيد السنوي' : 'تاريخ الانتهاء أو الاستحقاق';
}

function tab(context, path, title, active) {
  return `<a ${active ? 'aria-current="page"' : ''} href="${path}">${context.escape(title)}</a>`;
}

function access(context, kind) {
  const canOpen = context.can(`${kind}:view`) && (kind !== 'people' || context.can('sensitive:view'));
  const { permission } = docSections[kind];
  return { view: canOpen && context.can(`${permission}:view`), edit: canOpen && context.can(`${permission}:edit`) };
}

export function documentTabs(context, kind, id, active = 'profile') {
  const permissions = access(context, kind);
  if (!permissions.view && !permissions.edit) return '';
  const section = docSections[kind];
  const profile = `#${kind}/${encodeURIComponent(id)}`;
  return `<nav class="company-profile-tabs" aria-label="أقسام السجل">
    ${tab(context, profile, section.profile, active === 'profile')}
    ${tab(context, `${profile}/documents`, section.title, active === 'documents')}
  </nav>`;
}

export function reportLink(context, kind, id) {
  const path = `/api/reports/${kind}${id ? `/${encodeURIComponent(id)}` : ''}.pdf`;
  return pdfReportLink(context, path, 'معاينة وطباعة تقرير PDF');
}

export function documentReportLink(context, kind, recordId, document) {
  const suffix = document ? `/${encodeURIComponent(document.id)}` : '';
  const path = `/api/reports/${kind}/${encodeURIComponent(recordId)}/documents${suffix}.pdf`;
  const label = document ? `تقرير الوثيقة ${document.name}` : 'تقرير الوثائق';
  return pdfReportLink(context, path, label, { style: document ? 'record-text-button' : 'button secondary', text: document ? 'تقرير PDF' : 'تقرير الوثائق PDF' });
}

export function pdfReportLink(context, path, title, { style = 'button secondary', text = title } = {}) {
  const label = context.escape(title);
  const url = `${path}${path.includes('?') ? '&' : '?'}preview=1`;
  return `<a class="${style}" href="${context.escape(url)}" target="_blank" rel="noopener noreferrer" aria-label="${label}">${context.icon('file', 16)}${context.escape(text)}</a>`;
}

function empty(context, title, icon = 'file', caption = '') {
  return `<div class="empty asset-empty"><span class="list-icon">${context.icon(icon, 24)}</span><strong>${context.escape(title)}</strong>${caption ? `<p>${context.escape(caption)}</p>` : ''}</div>`;
}

function panel(context, title, icon, content, action = '') {
  return `<section class="panel asset-panel"><header class="asset-panel-head"><h2><span class="list-icon">${context.icon(icon, 18)}</span>${title}</h2>${action}</header>${content}</section>`;
}

function description(context, label, value, dir = 'auto') {
  return `<div><dt>${label}</dt><dd>${value ? `<bdi dir="${dir}">${context.escape(value)}</bdi>` : '<span class="muted">—</span>'}</dd></div>`;
}

function documentButton(context, action, value, label, name, icon, danger = false) {
  return `<button class="record-text-button${danger ? ' document-danger' : ''}" type="button" aria-label="${context.escape(`${label} ${name}`)}" data-doc-${action}="${context.escape(value)}">${context.icon(icon, 15)}${label}</button>`;
}

export function attachmentActions(context, kind, recordId, doc, editor) {
  if (!doc.filename) return editor ? documentButton(context, 'upload', doc.id, 'رفع مرفق', doc.name, 'upload') : '';
  const link = `<a class="record-text-button" href="${pathFor(kind, recordId, doc.id)}/download" aria-label="تنزيل مرفق ${context.escape(doc.name)}" download>${context.icon('download', 15)}تنزيل المرفق</a>`;
  return `${link}${documentButton(context, 'versions', doc.id, `الإصدارات (${doc.version_count || 1})`, doc.name, 'history')}`;
}

export function documentActions(context, kind, recordId, doc, editor) {
  const report = documentReportLink(context, kind, recordId, doc);
  if (!editor) return report;
  return `${documentButton(context, 'edit', doc.id, 'تعديل', doc.name, 'pencil')}${report}
    ${documentButton(context, 'archive', doc.id, doc.archived ? 'استعادة' : 'أرشفة', doc.name, 'archive')}
    ${documentButton(context, 'delete', doc.id, 'حذف المستند', doc.name, 'trash', true)}`;
}

function docCards(context, kind, record, documents, editor) {
  return `<div class="asset-documents">${documents.map((doc) => {
    const fields = [
      doc.authority && description(context, 'الجهة المصدرة', doc.authority),
      doc.reference_number && description(context, 'الرقم المرجعي', doc.reference_number),
      description(context, 'تاريخ الإصدار', doc.issue_date ? context.formatDate(doc.issue_date) : ''),
      description(context, dueTitle(kind, doc.category), doc.due_date ? context.formatDate(doc.due_date) : ''),
    ].filter(Boolean).join('');
    return `<article class="asset-document" data-search-id="${context.escape(doc.id)}">
      <div class="asset-doc-title"><span class="list-icon">${context.icon('file', 19)}</span><div><h3>${context.escape(doc.name)}</h3><p class="muted">${context.escape(titleFor(kind, doc.category))}</p></div></div>
      <dl class="asset-dl">${fields}</dl>
      ${doc.due_date ? context.status(doc.status) : '<span class="asset-badge archived">دون موعد مسجل</span>'}
      ${doc.filename ? `<p class="asset-filename"><bdi>${context.escape(doc.filename)}</bdi></p>` : ''}
      ${doc.notes ? `<p class="asset-notes">${context.escape(doc.notes)}</p>` : ''}
      <div class="asset-doc-actions">${attachmentActions(context, kind, record.id, doc, editor)}${documentActions(context, kind, record.id, doc, editor)}</div>
    </article>`;
  }).join('')}</div>`;
}

const sources = {
  companies: 'https://mc.gov.sa/ar/do/com-2022.pdf',
  confirmation: 'https://mc.gov.sa/ar/eservices/Pages/ServiceDetails.aspx?sID=2',
  address: 'https://splonline.com.sa/ar/business/national-address-for-business/',
  beneficial: 'https://mc.gov.sa/ar/about/pages/rb.aspx',
  tax: 'https://zatca.gov.sa/ar/HelpCenter/CustomerJourney/Pages/tax-journey.aspx',
  licensing: 'https://rega.gov.sa/rega-services/platforms/fal-real-estate-brokerage/?page=1&amp;tabActive=Platform',
  financial: 'https://mc.gov.sa/ar/Pages/Financial-Statements.aspx',
};

function guideFor(form) {
  const stock = ['joint_stock', 'simplified_joint_stock'].includes(form);
  const partners = ['llc', 'general_partnership', 'limited_partnership'].includes(form);
  const constitution = stock || form === 'single_member_llc' ? 'النظام الأساس'
    : partners ? 'عقد التأسيس' : 'عقد التأسيس أو النظام الأساس';
  const resolution = stock ? 'قرارات المساهمين أو الجمعية المختصة'
    : form === 'single_member_llc' ? 'قرارات مالك رأس المال' : 'قرارات الشركاء بحسب الشكل القانوني';
  const general = [
    ['constitutional_document', constitution, 'احفظ الوثيقة المعتمدة وأحدث تعديلات التأسيس بحسب الشكل القانوني.', sources.companies],
    ['commercial_registration', 'السجل التجاري', 'احفظ بيانات القيد واربطها بموعد التأكيد السنوي.', sources.confirmation],
    ['annual_confirmation', 'التأكيد السنوي للسجل التجاري', 'احتفظ بإثبات تقديم التأكيد السنوي.', sources.confirmation],
    ['national_address', 'العنوان الوطني', 'احتفظ ببيانات العنوان الوطني المحدثة للمنشأة.', sources.address],
  ];
  const conditional = [
    ['beneficial_owner', 'بيانات المستفيد الحقيقي', 'راجع ضوابط الإفصاح والسجل الداخلي والتحديثات بحسب ما ينطبق على الشركة.', sources.beneficial],
    ...(stock || partners ? [['register_partners', stock ? 'سجل المساهمين' : 'سجل الشركاء', 'راجع متطلبات السجل وآلية تحديثه بحسب شكل الشركة.', sources.companies]] : []),
    ['resolutions', resolution, 'احتفظ بالقرارات التي تخص أعمال الشركة وصلاحياتها.', sources.companies],
    ['authorization', 'وكالات وتفويضات', 'احتفظ بالمستند إذا فوّضت الشركة ممثلًا أو وكلته.', sources.companies],
    ['activity_license', 'ترخيص النشاط', 'تحقق من الترخيص بحسب النشاط، مثل ترخيص فال للأنشطة العقارية التي ينطبق عليها.', sources.licensing],
    ['financial_statements', 'القوائم المالية وإثبات إيداعها', 'احتفظ بالقوائم وما يثبت إيداعها بحسب الالتزام المنطبق.', sources.financial],
    ['vat', 'التسجيل في ضريبة القيمة المضافة', 'راجع التسجيل إذا انطبقت الشروط على الشركة.', sources.tax],
    ['zakat_tax', 'وثائق الزكاة والضريبة', 'راجع الالتزامات التي تنطبق بحسب وضع الشركة.', sources.tax],
  ];
  return [['وثائق عامة', general], ['حسب الشكل القانوني والنشاط', conditional]];
}

function companyBoardRow(context, companyId, doc, guide, { view, edit }) {
  const [category, defaultName, caption, source] = guide || [];
  const name = doc?.name || defaultName;
  const escapedName = context.escape(name);
  const type = defaultName || titleFor('owners', doc?.category);
  const due = doc?.due_date ? `<span>${context.formatDate(doc.due_date)}</span>${context.status(doc.status)}` : '<span class="muted">—</span>';
  const status = doc ? doc.filename ? 'مرفق محفوظ' : 'بيانات مسجّلة' : view ? 'غير مسجّل' : 'العرض مقيّد';
  const guidance = source ? `<details class="document-details"><summary>إرشادات المستند</summary><p>${caption}</p><a href="${source}" target="_blank" rel="noopener noreferrer">المصدر الرسمي لـ${context.escape(defaultName)}</a></details>` : '';
  const fields = doc ? [
    doc.authority && description(context, 'الجهة المصدرة', doc.authority),
    doc.reference_number && description(context, 'الرقم المرجعي', doc.reference_number),
    doc.issue_date && description(context, 'تاريخ الإصدار', context.formatDate(doc.issue_date)),
  ].filter(Boolean).join('') : '';
  const metadata = fields || doc?.notes ? `<details class="document-details"><summary>بيانات المستند</summary>
    ${fields ? `<dl class="asset-dl">${fields}</dl>` : ''}${doc.notes ? `<p class="asset-notes">${context.escape(doc.notes)}</p>` : ''}</details>` : '';
  const fileActions = doc ? attachmentActions(context, 'owners', companyId, doc, edit)
    : edit ? `<button class="record-text-button" type="button" aria-label="رفع مرفق ${escapedName}" data-doc-upload="" data-doc-category="${category}" data-doc-title="${escapedName}">${context.icon('upload', 15)}رفع مرفق</button>` : '';
  const actions = doc ? documentActions(context, 'owners', companyId, doc, edit)
    : edit ? `<button class="record-text-button" type="button" aria-label="إضافة بيانات ${escapedName}" data-doc-add="${category}" data-doc-title="${escapedName}">${context.icon('plus', 15)}إضافة بيانات</button>` : '';
  return `<tr${doc ? ` data-search-id="${context.escape(doc.id)}"` : ''}>
    <th scope="row"><strong>${escapedName}</strong>${type && type !== name ? `<small>${context.escape(type)}</small>` : ''}${guidance}${metadata}</th>
    <td><span class="document-availability"><span class="document-check${doc ? ' complete' : ''}">${context.icon(doc ? 'check' : 'file', 16)}</span>${status}</span></td>
    <td><div class="document-due">${due}</div></td>
    <td>${doc?.filename ? `<bdi class="document-filename">${context.escape(doc.filename)}</bdi>` : ''}${fileActions ? `<div class="document-row-actions">${fileActions}</div>` : '<span class="muted">—</span>'}</td>
    <td>${actions ? `<div class="document-row-actions">${actions}</div>` : '<span class="muted">—</span>'}</td>
  </tr>`;
}

export function documentBoardTable(title, groups) {
  return `<div class="document-table-scroll" role="region" tabindex="0" aria-label="${title}"><table class="document-table" aria-label="${title}">
    <thead><tr><th scope="col">المستند</th><th scope="col">الحالة</th><th scope="col">موعد الاستحقاق</th><th scope="col">المرفق</th><th scope="col">الإجراءات</th></tr></thead>
    ${groups.map(([name, rows]) => `<tbody>${name ? `<tr class="document-group"><th scope="rowgroup" colspan="5">${name}</th></tr>` : ''}${rows.join('')}</tbody>`).join('')}
  </table></div>`;
}

function companyBoard(context, company, active, archived, permissions) {
  const grouped = new Map();
  for (const doc of active) {
    if (!grouped.has(doc.category)) grouped.set(doc.category, []);
    grouped.get(doc.category).push(doc);
  }
  const row = (doc, guide) => companyBoardRow(context, company.id, doc, guide, permissions);
  const groups = guideFor(company.legal_form).map(([name, rules]) => [name, rules.flatMap((rule) => {
    const matches = grouped.get(rule[0]);
    grouped.delete(rule[0]);
    return matches ? matches.map((doc, index) => row(doc, index ? null : rule)) : [row(null, rule)];
  })]);
  if (grouped.size) groups.push(['المستندات الإضافية', active.filter((doc) => grouped.has(doc.category)).map((doc) => row(doc))]);
  const board = documentBoardTable('مستندات الشركة النشطة', groups);
  const saved = archived.length ? `<details class="asset-archived"><summary>المستندات المؤرشفة (${archived.length})</summary>${documentBoardTable('المستندات المؤرشفة', [['', archived.map((doc) => row(doc))]])}</details>` : '';
  const report = permissions.view ? documentReportLink(context, 'owners', company.id) : '';
  return panel(context, 'مستندات الشركة', 'file', `${board}${saved}`, report);
}

function field(context, name, title, value, settings = {}) {
  const { type = 'text', required = false, wide = false, choices, numeric = false } = settings;
  const attrs = `name="${name}"${required ? ' required' : ''}`;
  let control;
  if (choices) control = `<select ${attrs}>${choices.map(([key, text]) => `<option value="${context.escape(key)}"${key === value ? ' selected' : ''}>${context.escape(text)}</option>`).join('')}</select>`;
  else if (type === 'textarea') control = `<textarea ${attrs} rows="3">${context.escape(value)}</textarea>`;
  else if (type === 'file') control = `<input ${attrs} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">`;
  else control = `<input ${attrs} type="${type}"${type === 'date' || numeric ? ' dir="ltr"' : ''}${numeric ? ' inputmode="numeric"' : ''} value="${context.escape(value)}">`;
  return `<div class="record-field${wide ? ' record-field-full' : ''}"><label><span class="record-label">${title}</span>${control}</label><span class="record-field-error" hidden></span></div>`;
}

function errorsOn(form, error) {
  const alert = form.querySelector('[role="alert"]');
  alert.hidden = !error;
  alert.textContent = error?.message || '';
  for (const feedback of form.querySelectorAll('.record-field-error')) feedback.hidden = true;
  for (const control of form.querySelectorAll('[aria-invalid]')) {
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-describedby');
  }
  let first;
  for (const [name, value] of Object.entries(error?.fields || {})) {
    const control = form.elements.namedItem(name);
    if (!control) continue;
    const feedback = control.closest('.record-field')?.querySelector('.record-field-error');
    if (!feedback) continue;
    feedback.id ||= `company-doc-${name}-${Math.random().toString(36).slice(2)}`;
    feedback.hidden = false;
    feedback.textContent = value;
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', feedback.id);
    first ||= control;
  }
  first?.focus();
}

function openForm(context, title, contents, action, submit, destructive = false) {
  const node = context.dialog(title, `<form class="record-form" novalidate>${contents}
    <div role="alert" class="form-error record-form-error" hidden></div><div class="record-form-actions">
      <button class="button ${destructive ? 'danger' : 'primary'}" type="submit">${context.icon(destructive ? 'trash' : 'check', 17)}${action}</button>
      <button class="button secondary" type="button" data-cancel>إلغاء</button>
    </div></form>`);
  node.classList.add('records-dialog', 'company-document-dialog');
  const form = node.querySelector('form');
  const button = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[data-cancel]');
  cancel.addEventListener('click', () => context.closeDialog(node));
  node.addEventListener('cancel', (event) => { if (button.disabled) event.preventDefault(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    cancel.disabled = true;
    errorsOn(form, null);
    try { await submit(form, node); }
    catch (error) { if (node.open) errorsOn(form, error); else context.toast(error.message, 'error'); }
    finally { button.disabled = false; cancel.disabled = false; }
  });
  return form;
}

function uploadMime(file) {
  const extension = file.name.split('.').at(-1).toLowerCase();
  const mime = Object.hasOwn(fileTypes, extension) ? fileTypes[extension] : undefined;
  let problem;
  if (!mime || (file.type && file.type !== mime)) problem = 'اختر ملف PDF أو JPEG أو PNG.';
  else if (!file.size || file.size > maxAttachmentBytes) problem = `اختر ملفًا لا يتجاوز ${maxAttachmentMiB} ميغابايت.`;
  if (problem) throw Object.assign(new Error('راجع مرفق الوثيقة وحاول مجددًا.'), { fields: { file: problem } });
  return mime;
}

async function readFile(file) {
  if (!file?.name) return undefined;
  const mime = uploadMime(file);
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('تعذّرت قراءة الملف.'));
    reader.readAsDataURL(file);
  });
  return { name: file.name, mime, data: url.slice(url.indexOf(',') + 1) };
}

const versionDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  timeZone: 'Asia/Riyadh',
});

const maxVersionNumber = 999_999_999;

function readVersionNumber(value) {
  const digits = value.normalize('NFKC').replace(/[\u061c\u200e\u200f]/g, '').trim()
    .replace(/[٠-٩۰-۹]/g, (digit) => String(digit.charCodeAt(0) % 16));
  if (!digits) return undefined;
  const number = /^\d+$/.test(digits) ? Number(digits) : NaN;
  return number >= 1 && number <= maxVersionNumber ? number : null;
}

export function initialVersionNumberField(context) {
  return field(context, 'version_number', 'رقم النسخة (اختياري)', '', { numeric: true });
}

export function initialVersionNumber(form) {
  const number = readVersionNumber(form.elements.namedItem('version_number')?.value || '');
  if (number === null) throw Object.assign(new Error('راجع رقم النسخة.'), {
    fields: { version_number: 'اكتب رقمًا صحيحًا من 1 إلى 999999999.' },
  });
  return number;
}

function versionUploadBatch(pending, versions) {
  const used = new Set(versions.map(({ version_number: number }) => number));
  const reserved = new Set(used);
  const entered = new Map();
  for (const item of pending) {
    const number = readVersionNumber(item.numberInput);
    if (number === undefined) continue;
    const problem = number === null ? 'اكتب رقمًا صحيحًا من 1 إلى 999999999.'
      : reserved.has(number) ? 'رقم النسخة مستخدم. اختر رقمًا مختلفًا.' : '';
    if (problem) return { problem, item };
    entered.set(item.id, number);
    reserved.add(number);
  }
  let highest = 0;
  for (const number of used) highest = Math.max(highest, number);
  const batch = pending.slice().reverse().map((item) => {
    const typed = entered.get(item.id);
    if (typed !== undefined) {
      highest = Math.max(highest, typed);
      return { ...item, number: typed };
    }
    const next = highest + 1;
    let available = next;
    // Reserve numbers from the entire batch so automatic uploads cannot claim a typed number.
    if (available > maxVersionNumber) available = 1;
    while (reserved.has(available)) available = available === maxVersionNumber ? 1 : available + 1;
    reserved.add(available);
    highest = Math.max(highest, available);
    return { ...item, number: available === next ? undefined : available };
  });
  return { batch };
}

function newUploadId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [key.slice(0, 8), key.slice(8, 12), key.slice(12, 16), key.slice(16, 20), key.slice(20)].join('-');
}

function reorderHandle(context, name) {
  return `<button class="document-version-handle" type="button" data-version-handle
    aria-label="${context.escape(`اسحب لإعادة ترتيب ${name}`)}" aria-keyshortcuts="ArrowUp ArrowDown Home End"
    title="اسحب أو استخدم مفاتيح الأسهم لتغيير الترتيب"><span aria-hidden="true"></span></button>`;
}

function bindVersionSort(list, enabled, onOrder) {
  const dialog = list.closest('dialog');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const rows = () => [...list.children];
  let drag;
  let frame;

  function track() {
    const { row, y, offset } = drag;
    const top = list.getBoundingClientRect().top;
    const others = rows().filter((item) => item !== row);
    const center = y - offset + row.offsetHeight / 2 - top;
    const next = others.find((item) => center < item.offsetTop + item.offsetHeight / 2) || null;
    if (row.nextElementSibling !== next) {
      const previous = others.map((item) => item.getBoundingClientRect().top);
      list.insertBefore(row, next);
      if (!reducedMotion.matches) others.forEach((item, index) => {
        item.getAnimations().forEach((animation) => animation.cancel());
        const displacement = previous[index] - item.getBoundingClientRect().top;
        if (displacement) item.animate([{ transform: `translateY(${displacement}px)` }, { transform: 'none' }],
          { duration: 160, easing: 'ease-out' });
      });
    }
    row.style.transform = `translateY(${y - offset - top - row.offsetTop}px)`;
  }

  function move() {
    if (!dialog.open) {
      end({ pointerId: drag.pointer }, false);
      return;
    }
    const { top, bottom } = dialog.getBoundingClientRect();
    const zone = 48;
    const towardTop = drag.y - top;
    const towardBottom = bottom - drag.y;
    if (towardTop < zone) dialog.scrollTop -= Math.min(18, (zone - towardTop) / 3);
    else if (towardBottom < zone) dialog.scrollTop += Math.min(18, (zone - towardBottom) / 3);
    track();
    frame = requestAnimationFrame(move);
  }

  function end(event, commit) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { row, initial, moved, pointer } = drag;
    drag = null;
    cancelAnimationFrame(frame);
    if (list.hasPointerCapture(pointer)) list.releasePointerCapture(pointer);
    if (!moved) return;
    delete row.dataset.versionDragging;
    row.style.removeProperty('transform');
    if (!commit) list.append(...initial);
    else {
      const order = rows();
      if (order.some((item, index) => item !== initial[index])) {
        onOrder(order.map((item) => item.dataset.versionId), row.dataset.versionId);
      }
    }
  }

  list.addEventListener('pointerdown', (event) => {
    const handle = event.target.closest('[data-version-handle]');
    const row = event.target.closest('.sortable[data-version-id]');
    if (!row || !event.isPrimary || event.button !== 0 || drag || !enabled()) return;
    if (!handle && (event.pointerType === 'touch' || event.target.closest('a, button, input, label, textarea, select'))) return;
    const initial = rows();
    if (initial.length < 2) return;
    (handle || row.querySelector('[data-version-handle]'))?.focus({ preventScroll: true });
    drag = { row, initial, pointer: event.pointerId, start: event.clientY,
      y: event.clientY, offset: event.clientY - row.getBoundingClientRect().top, moved: false };
    list.setPointerCapture(event.pointerId);
    if (event.pointerType === 'mouse') event.preventDefault();
  });
  list.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return;
    drag.y = event.clientY;
    if (drag.moved || Math.abs(drag.start - drag.y) < 5) return;
    drag.moved = true;
    drag.row.dataset.versionDragging = '';
    move();
  });
  list.addEventListener('pointerup', (event) => {
    if (drag?.moved && event.pointerId === drag.pointer) {
      drag.y = event.clientY;
      track();
    }
    end(event, true);
  });
  list.addEventListener('pointercancel', (event) => end(event, false));
  list.addEventListener('lostpointercapture', (event) => end(event, false));
  list.addEventListener('keydown', (event) => {
    const handle = event.target.closest('[data-version-handle]');
    if (!handle || !enabled() || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const id = handle.closest('[data-version-id]').dataset.versionId;
    const order = rows().map((row) => row.dataset.versionId);
    const from = order.indexOf(id);
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? order.length - 1
      : from + (event.key === 'ArrowUp' ? -1 : 1);
    if (from === to || to < 0 || to >= order.length) return;
    order.splice(from, 1);
    order.splice(to, 0, id);
    onOrder(order, id);
  });
}

function versionRow(context, path, version, { current, firstUpload, lastUpload, sortable, editor }) {
  const id = context.escape(version.id);
  const number = context.escape(version.version_number);
  const date = version.uploaded_at ? Date.parse(version.uploaded_at) : NaN;
  const time = Number.isFinite(date) ? `<time title="وقت الرفع" datetime="${context.escape(version.uploaded_at)}">${versionDate.format(date)}</time>` : '';
  const original = version.original_filename;
  const source = `${path}/${encodeURIComponent(version.id)}`;
  const preview = version.mime_type === 'application/pdf'
    ? `<a class="record-text-button" href="${source}/preview" target="_blank" rel="noopener noreferrer" data-version-preview aria-label="معاينة وطباعة النسخة ${number}">معاينة وطباعة</a>`
    : `<button type="button" class="record-text-button" data-version-preview aria-label="معاينة النسخة ${number}">معاينة</button>`;
  return `<li class="document-version-row${sortable ? ' sortable' : ''}" data-version-id="${id}"${current ? ' data-current' : ''}>
    ${sortable ? reorderHandle(context, `النسخة ${version.version_number}`) : ''}
    <div class="document-version-info"><div class="document-version-label"><strong>نسخة ${number}</strong>
      ${editor ? `<button type="button" class="record-text-button document-version-number-edit" data-version-rename aria-label="تعديل رقم النسخة ${number}">${context.icon('pencil', 15)}تعديل الرقم</button>` : ''}
      ${current ? '<span class="asset-badge active">الحالية</span>' : ''}
      ${firstUpload ? '<span class="asset-badge archived">أول رفع</span>' : ''}${lastUpload ? '<span class="asset-badge archived">آخر رفع</span>' : ''}</div>
      <bdi class="document-version-filename"${original ? ` title="${context.escape(version.filename)}"` : ''}>${context.escape(original || version.filename)}</bdi>${time}</div>
    <div class="document-row-actions document-version-actions">
      ${preview}
      <a class="record-text-button" href="${source}/download" aria-label="تنزيل النسخة ${number}" download>${context.icon('download', 15)}تنزيل</a>
      ${editor ? `<button type="button" class="record-text-button document-danger" data-version-delete aria-label="حذف النسخة ${number}">${context.icon('trash', 15)}حذف</button>` : ''}</div>
  </li>`;
}

function previewVersion(context, path, version) {
  const source = `${path}/${encodeURIComponent(version.id)}`;
  openDocumentPreview(context, { source: `${source}/preview`, download: `${source}/download`,
    title: `معاينة النسخة ${version.version_number}`, filename: version.filename,
    name: version.original_filename || version.filename });
}

export function openDocumentPreview(context, { source, download, title, filename, name }) {
  const node = context.dialog(title, `<div class="document-version-preview">
    <bdi>${context.escape(name)}</bdi><img src="${context.escape(source)}" alt="${context.escape(title)}">
    <p class="form-error" role="alert" hidden>تعذّر تحميل المعاينة. أعد فتحها للمحاولة مرة أخرى.</p>
    <div class="record-heading-actions">
      <button type="button" class="button primary" data-print-document disabled>طباعة</button>
      <a class="button secondary" href="${context.escape(download)}" download>${context.icon('download', 16)}تنزيل الملف</a>
    </div></div>`);
  node.classList.add('document-preview-dialog');
  const error = node.querySelector('[role="alert"]');
  const showError = () => { error.hidden = false; };
  const printButton = node.querySelector('[data-print-document]');
  const image = node.querySelector('img');
  const request = new AbortController();
  node.addEventListener('close', () => request.abort(), { once: true });
  image.addEventListener('load', () => { printButton.disabled = false; });
  image.addEventListener('error', showError);
  if (image.naturalWidth) printButton.disabled = false;
  printButton.addEventListener('click', async () => {
    printButton.disabled = true;
    try {
      const { printDocument } = await import('/document-print.js');
      await printDocument(filename, [source], request.signal);
    } catch {
      error.textContent = 'تعذّرت طباعة الصورة. جرّب مرة أخرى.';
      showError();
    } finally {
      printButton.disabled = false;
    }
  });
}

function renameVersionNumber(context, path, version, versions, refresh) {
  const contents = field(context, 'version_number', 'رقم النسخة', version.version_number, { required: true, numeric: true }) +
    '<label class="document-version-swap" hidden><input name="swap_number" type="checkbox"><span></span></label>';
  const title = `تعديل رقم النسخة ${version.version_number}`;
  const conflict = (number) => versions.find((entry) => entry.id !== version.id && entry.version_number === number);
  const form = openForm(context, title, contents, 'حفظ الرقم', async (current, node) => {
    const number = readVersionNumber(current.elements.namedItem('version_number').value) ?? null;
    const swapWith = conflict(number);
    const swapId = current.elements.namedItem('swap_number').checked ? swapWith?.id : undefined;
    await context.api(`${path}/${encodeURIComponent(version.id)}`, {
      method: 'PATCH', body: { version_number: number, swap_with_version_id: swapId },
    });
    context.closeDialog(node);
    await refresh();
  });
  const input = form.elements.namedItem('version_number');
  const swap = form.elements.namedItem('swap_number');
  const label = swap.closest('label');
  input.addEventListener('input', () => {
    const occupied = conflict(readVersionNumber(input.value));
    swap.checked = false;
    label.hidden = !occupied;
    if (occupied) label.querySelector('span').textContent = `رقم ${occupied.version_number} مستخدم. بدّل رقمي هاتين النسختين.`;
  });
  input.focus();
  input.select();
}

function pendingVersionRow(context, item, index, sortable) {
  const filename = context.escape(item.file.name);
  const modified = new Date(item.file.lastModified);
  return `<li class="document-version-row${sortable ? ' sortable' : ''}" data-version-id="${context.escape(item.id)}">
    ${sortable ? reorderHandle(context, item.file.name) : ''}
    <div class="document-version-info"><div class="document-version-label"><bdi>${filename}</bdi>
      ${index === 0 ? '<span class="asset-badge active">ستصبح الحالية</span>' : ''}</div>
      ${Number.isFinite(modified.getTime()) ? `<time datetime="${modified.toISOString()}">آخر تعديل للملف · ${versionDate.format(modified)}</time>` : ''}</div>
    <div class="document-version-pending-actions"><label class="document-version-number-field"><span>رقم النسخة</span>
      <input type="text" dir="ltr" inputmode="numeric" autocomplete="off" placeholder="تلقائي" data-pending-version-number
        aria-label="رقم النسخة للملف ${filename}" value="${context.escape(item.numberInput)}"></label>
      <button type="button" class="record-text-button" data-pending-remove aria-label="إزالة ${filename}">إزالة</button></div></li>`;
}

function openDocumentVersions(context, kind, record, doc, editor, refresh) {
  const path = `${pathFor(kind, record.id, doc.id)}/versions`;
  const upload = editor ? `<form class="document-version-upload" novalidate>
    <div class="document-version-upload-start"><label class="document-version-dropzone"><span class="record-label">اسحب ملفات الإصدارات هنا أو اخترها</span>
      <small class="muted">PDF أو JPEG أو PNG حتى ${maxAttachmentMiB} ميغابايت لكل ملف</small>
      <input name="files" type="file" multiple accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"></label>
      <button type="submit" class="button primary" disabled>${context.icon('upload', 16)}رفع الملفات</button></div>
    <div data-pending-files hidden><p class="muted">اكتب رقم النسخة أو اتركه للترقيم التلقائي. الملف في أعلى القائمة سيصبح النسخة الحالية.</p>
      <ol class="document-version-list" aria-label="الملفات المختارة للرفع"></ol></div></form>` : '';
  const node = context.dialog(`إصدارات ${doc.name}`, `<div class="document-versions">
    ${editor ? '<p class="muted">استخدم «تعديل الرقم» لكتابته يدويًا. اسحب من المقبض أو استخدم مفاتيح الأسهم عليه لترتيب النسخ.</p>' : ''}
    <p data-version-status class="muted" role="status"></p><p data-version-error class="form-error" role="alert" hidden></p>
    <button class="button secondary" type="button" data-version-retry hidden>إعادة المحاولة</button>
    <ol class="document-version-list" aria-label="النسخة الحالية أولًا" data-saved-versions reversed></ol>${upload}</div>`);
  node.classList.add('document-versions-dialog');
  const list = node.querySelector('[data-saved-versions]');
  const status = node.querySelector('[data-version-status]');
  const error = node.querySelector('[data-version-error]');
  const retry = node.querySelector('[data-version-retry]');
  const form = node.querySelector('form');
  const pendingSection = form?.querySelector('[data-pending-files]');
  const pendingList = pendingSection?.querySelector('ol');
  const input = form?.elements.namedItem('files');
  const uploadButton = form?.querySelector('[type="submit"]');
  const close = node.querySelector('.dialog-head button');
  let versions = [];
  let pending = [];
  let busy = false;
  let changed = false;

  function setBusy(value) {
    busy = value;
    list.inert = value;
    list.setAttribute('aria-busy', String(value));
    close.disabled = value;
    retry.disabled = value;
    if (form) {
      form.inert = value || !retry.hidden;
      uploadButton.disabled = value || !retry.hidden || pending.length === 0;
    }
  }

  function showError(problem) {
    error.textContent = problem?.fields?.version_number || problem?.fields?.file || problem?.message || '';
    error.hidden = !problem;
  }

  async function load(message = '', focusId) {
    setBusy(true);
    retry.hidden = true;
    showError(null);
    status.textContent = 'جارٍ تحميل الإصدارات…';
    try {
      versions = (await context.api(path)).reverse();
      const dated = versions.filter(({ uploaded_at }) => uploaded_at).sort((a, b) => a.uploaded_at.localeCompare(b.uploaded_at));
      const first = dated[0];
      const last = dated.at(-1);
      list.innerHTML = versions.map((version, index) => versionRow(context, path, version, {
        current: index === 0, sortable: editor && versions.length > 1, editor,
        firstUpload: versions.length > 1 && dated.length === versions.length && version === first && first.uploaded_at !== last.uploaded_at,
        lastUpload: versions.length > 1 && version === last && (dated.length === 1 || first.uploaded_at !== last.uploaded_at),
      })).join('');
      status.textContent = message || (versions.length ? '' : 'لا توجد نسخ لهذا المستند.');
    } catch (problem) {
      list.replaceChildren();
      status.textContent = '';
      retry.hidden = false;
      showError(problem);
    } finally {
      setBusy(false);
    }
    if (focusId) {
      const row = list.querySelector(`[data-version-id="${CSS.escape(focusId)}"]`);
      const control = row?.querySelector('[data-version-handle]') || row?.querySelector('[data-version-preview]');
      control?.focus({ preventScroll: true });
    }
  }

  async function saveOrder(order, focusId) {
    if (busy) return;
    setBusy(true);
    showError(null);
    status.textContent = '';
    try {
      // The API stores positions from the oldest to the current version.
      await context.api(path, { method: 'PATCH', body: { version_ids: order.reverse() } });
      changed = true;
      await load('تم حفظ ترتيب الإصدارات.', focusId);
    } catch (problem) {
      await load('', focusId);
      showError(problem);
    } finally {
      setBusy(false);
    }
  }

  list.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || busy) return;
    const id = button.closest('[data-version-id]')?.dataset.versionId;
    const index = versions.findIndex((version) => version.id === id);
    if (index < 0) return;
    const version = versions[index];
    if (button.hasAttribute('data-version-preview')) previewVersion(context, path, version);
    if (editor && button.hasAttribute('data-version-rename')) {
      renameVersionNumber(context, path, version, versions, () => {
        changed = true;
        return load('تم حفظ رقم النسخة.', id);
      });
    }
    if (editor && button.hasAttribute('data-version-delete')) {
      const number = version.version_number;
      context.confirmRemoval(`حذف النسخة ${number}`, `سيتم نقل النسخة ${number} إلى سلة المحذوفات.`,
        () => context.api(`${path}/${encodeURIComponent(id)}`, { method: 'DELETE' }), () => {
          changed = true;
          return load('تم نقل النسخة إلى سلة المحذوفات.', versions[index === 0 ? 1 : index - 1]?.id);
        });
    }
  });

  if (editor) {
    function drawPending(focusId) {
      pendingSection.hidden = pending.length === 0;
      pendingList.innerHTML = pending.map((item, index) => pendingVersionRow(context, item, index, pending.length > 1)).join('');
      uploadButton.disabled = busy || pending.length === 0;
      if (focusId) pendingList.querySelector(`[data-version-id="${CSS.escape(focusId)}"] [data-version-handle]`)?.focus({ preventScroll: true });
    }

    bindVersionSort(list, () => !busy, saveOrder);
    bindVersionSort(pendingList, () => !busy, (order, focusId) => {
      const byId = new Map(pending.map((item) => [item.id, item]));
      pending = order.map((id) => byId.get(id));
      drawPending(focusId);
    });

    function queueFiles(selected) {
      if (busy || !retry.hidden || !selected.length) return;
      showError(null);
      const valid = [];
      for (const file of selected) {
        try {
          uploadMime(file);
          valid.push({ id: newUploadId(), file, numberInput: '' });
        } catch (problem) {
          showError(new Error(`${file.name} · ${problem.fields.file}`));
        }
      }
      pending = [...valid, ...pending];
      drawPending();
    }

    input.addEventListener('change', () => {
      queueFiles([...input.files]);
      input.value = '';
    });
    function isFileDrag(event) {
      return event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files');
    }
    function clearDropMark() {
      delete form.dataset.acceptingVersionFiles;
    }
    node.addEventListener('dragover', (event) => {
      if (!isFileDrag(event)) return;
      event.preventDefault();
      if (busy || !retry.hidden) {
        event.dataTransfer.dropEffect = 'none';
        clearDropMark();
        return;
      }
      event.dataTransfer.dropEffect = 'copy';
      form.dataset.acceptingVersionFiles = '';
    });
    node.addEventListener('dragleave', (event) => {
      if (!(event.relatedTarget instanceof Node) || !node.contains(event.relatedTarget)) clearDropMark();
    });
    node.addEventListener('drop', (event) => {
      if (!isFileDrag(event) && !event.dataTransfer?.files.length) return;
      event.preventDefault();
      clearDropMark();
      queueFiles([...event.dataTransfer.files]);
    });

    pendingList.addEventListener('input', (event) => {
      const control = event.target.closest('[data-pending-version-number]');
      if (!control || busy) return;
      const item = pending.find(({ id }) => id === control.closest('[data-version-id]').dataset.versionId);
      if (!item) return;
      item.numberInput = control.value;
      control.removeAttribute('aria-invalid');
      showError(null);
    });

    pendingList.addEventListener('click', (event) => {
      const remove = event.target.closest('[data-pending-remove]');
      if (!remove || busy) return;
      const id = remove.closest('[data-version-id]').dataset.versionId;
      pending = pending.filter((item) => item.id !== id);
      drawPending();
      input.focus({ preventScroll: true });
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy || !pending.length) return;
      const { batch, problem: invalidNumber, item: invalidItem } = versionUploadBatch(pending, versions);
      if (invalidNumber) {
        showError(new Error(`${invalidItem.file.name} · ${invalidNumber}`));
        const control = pendingList.querySelector(`[data-version-id="${CSS.escape(invalidItem.id)}"] [data-pending-version-number]`);
        control.setAttribute('aria-invalid', 'true');
        control.focus();
        return;
      }
      setBusy(true);
      showError(null);
      let saved = 0;
      try {
        for (const item of batch) {
          status.textContent = `جارٍ رفع الملف ${saved + 1} من ${batch.length}…`;
          const file = await readFile(item.file);
          await context.api(path, { method: 'POST', body: { file, upload_id: item.id, version_number: item.number } });
          saved++;
          changed = true;
          pending = pending.filter(({ id }) => id !== item.id);
          drawPending();
        }
        await load('تم الرفع. النسخة الحالية في أعلى القائمة.', batch.at(-1).id);
        list.firstElementChild?.scrollIntoView({ block: 'nearest' });
      } catch (problem) {
        await load();
        const confirmed = new Set(versions.map(({ id }) => id));
        const remaining = pending.filter(({ id }) => !confirmed.has(id));
        saved += pending.length - remaining.length;
        pending = remaining;
        drawPending();
        if (saved) changed = true;
        if (saved === batch.length) status.textContent = 'تم الرفع. النسخة الحالية في أعلى القائمة.';
        else {
          if (saved) status.textContent = `تم رفع ${saved} من ${batch.length} ملفات. الملفات المتبقية جاهزة لإعادة المحاولة.`;
          showError(problem);
        }
      } finally {
        setBusy(false);
      }
    });
  }

  retry.addEventListener('click', () => load());
  node.addEventListener('cancel', (event) => { if (busy) event.preventDefault(); });
  node.addEventListener('click', (event) => {
    if (busy && event.target === node) event.stopImmediatePropagation();
  }, { capture: true });
  node.addEventListener('close', async () => {
    if (!changed) return;
    await refresh();
    const id = CSS.escape(doc.id);
    context.root.querySelector(`[data-doc-versions="${id}"], [data-doc-upload="${id}"]`)?.focus({ preventScroll: true });
  });
  load();
}

export function bindDocumentVersions(context, kind, record, byId, editor, refresh) {
  context.root.querySelectorAll('[data-doc-versions]').forEach((button) => button.addEventListener('click', () => {
    const doc = byId.get(button.dataset.docVersions);
    if (doc) openDocumentVersions(context, kind, record, doc, editor, refresh);
  }));
}

function editDocument(context, kind, record, doc, suggestion, refresh) {
  const existing = doc || {};
  const { categories } = docSections[kind];
  const category = existing.category || suggestion?.category || '';
  const choices = [['', 'اختر نوع الوثيقة'], ...categories];
  if (category && !categories.some(([key]) => key === category)) choices.push([category, category]);
  const fields = [
    field(context, 'category', 'نوع الوثيقة', category, { choices, required: true }),
    field(context, 'name', 'اسم الوثيقة', existing.name || suggestion?.name, { required: true }),
    field(context, 'authority', 'الجهة المصدرة', existing.authority),
    field(context, 'reference_number', 'الرقم المرجعي', existing.reference_number),
    field(context, 'issue_date', 'تاريخ الإصدار', existing.issue_date, { type: 'date' }),
    field(context, 'due_date', dueTitle(kind, category), existing.due_date, { type: 'date' }),
    field(context, 'notes', 'ملاحظات', existing.notes, { type: 'textarea', wide: true }),
  ].join('');
  const upload = existing.filename ? `<div class="asset-current-file">${context.icon('file', 17)}<bdi>${context.escape(existing.filename)}</bdi></div>`
    : field(context, 'file', `المرفق (PDF أو JPEG أو PNG حتى ${maxAttachmentMiB} ميغابايت)`, '', { type: 'file', wide: true }) + initialVersionNumberField(context);
  const form = openForm(context, doc ? 'تعديل الوثيقة' : 'إضافة وثيقة', `<div class="record-form-grid">${fields}${upload}</div>`, 'حفظ الوثيقة', async (current, node) => {
    const data = new FormData(current);
    const file = await readFile(data.get('file'));
    data.delete('file');
    data.delete('version_number');
    const body = Object.fromEntries(data);
    if (file) Object.assign(body, { file, version_number: initialVersionNumber(current) });
    await context.api(pathFor(kind, record.id, existing.id), { method: doc ? 'PATCH' : 'POST', body });
    context.closeDialog(node);
    context.toast(doc ? 'تم حفظ التعديلات' : 'تمت إضافة الوثيقة');
    refresh();
  });
  const selector = form.elements.namedItem('category');
  const dateLabel = form.elements.namedItem('due_date').closest('label').querySelector('.record-label');
  selector.addEventListener('change', () => { dateLabel.textContent = dueTitle(kind, selector.value); });
}

function archiveDocument(context, kind, record, document, refresh) {
  const archive = !document.archived;
  const title = archive ? 'أرشفة الوثيقة' : 'استعادة الوثيقة';
  const reason = archive ? 'ستبقى الوثيقة وإصدارات مرفقها متاحة في الأرشيف.' : 'ستعود الوثيقة إلى قائمة الوثائق النشطة.';
  openForm(context, title, `<p>${reason}</p>`, title, async (_form, node) => {
    await context.api(pathFor(kind, record.id, document.id), { method: 'PATCH', body: { archived: archive } });
    context.closeDialog(node);
    context.toast(archive ? 'تمت أرشفة الوثيقة' : 'تمت استعادة الوثيقة');
    refresh();
  });
}

export function uploadDocumentFile(context, kind, record, doc, suggestion, refresh) {
  if (doc) {
    openDocumentVersions(context, kind, record, doc, true, refresh);
    return;
  }
  const title = `رفع مرفق ${suggestion.name}`;
  const input = field(context, 'file', `اختر ملف PDF أو JPEG أو PNG حتى ${maxAttachmentMiB} ميغابايت`, '', { type: 'file', required: true }) + initialVersionNumberField(context);
  openForm(context, title, input, 'رفع المرفق', async (form, node) => {
    const file = await readFile(form.elements.namedItem('file').files[0]);
    if (!file) throw Object.assign(new Error('اختر الملف المطلوب رفعه.'), { fields: { file: 'هذا الحقل مطلوب.' } });
    const body = { category: suggestion.category, name: suggestion.name, file, version_number: initialVersionNumber(form) };
    await context.api(pathFor(kind, record.id), { method: 'POST', body });
    context.closeDialog(node);
    context.toast('تم رفع المرفق');
    refresh();
  });
}

function deleteDocument(context, kind, record, doc, refresh) {
  const title = 'حذف المستند';
  const name = `<strong>${context.escape(doc.name)}</strong>`;
  const subject = doc.filename ? 'المستند وجميع إصدارات مرفقه' : 'المستند';
  openForm(context, title, `<p>سيُنقل ${subject} إلى سلة المحذوفات. ${name}</p>`, title, async (_form, node) => {
    await context.api(pathFor(kind, record.id, doc.id), { method: 'DELETE' });
    context.closeDialog(node);
    context.toast('تم النقل إلى سلة المحذوفات.');
    refresh();
  }, true);
}

export async function renderRecordDocuments(context, kind, id, documentId) {
  const section = docSections[kind];
  const { view: mayView, edit: mayEdit } = access(context, kind);
  if (!(mayView || mayEdit)) {
    context.root.innerHTML = `<div class="panel">${empty(context, 'عرض وثائق السجل مقيّد', 'shield')}</div>`;
    return;
  }
  const [record, documents] = await Promise.all([
    context.api(`/api/${kind}/${encodeURIComponent(id)}`),
    mayView ? context.api(pathFor(kind, id)) : [],
  ]);
  if (!context.root.isConnected) return;
  const active = documents.filter((doc) => !doc.archived);
  const archived = documents.filter((doc) => doc.archived);
  const formName = kind === 'owners' ? legalForms.find(([key]) => key === record.legal_form)?.[1] : '';
  const company = kind === 'owners';
  const add = mayEdit ? `<button class="button primary" type="button" data-doc-add="${company ? 'other' : ''}">${context.icon('plus', 18)}${company ? 'إضافة مستند باسم مخصص' : 'إضافة وثيقة'}</button>` : '';
  const headingActions = `<div class="record-heading-actions">${company ? '' : reportLink(context, kind, id)}${add}</div>`;
  const caption = context.escape([record.name, formName].filter(Boolean).join(' · '));
  let body;
  if (company) {
    body = companyBoard(context, record, active, archived, { view: mayView, edit: mayEdit });
  } else if (mayView) {
    const content = active.length ? docCards(context, kind, record, active, mayEdit) : empty(context, 'لا توجد وثائق نشطة');
    const saved = archived.length ? `<details class="asset-archived"><summary>الوثائق المؤرشفة (${archived.length})</summary>${docCards(context, kind, record, archived, mayEdit)}</details>` : '';
    body = panel(context, 'الوثائق المسجلة', 'file', `${content}${saved}`, documentReportLink(context, kind, record.id));
  } else {
    body = `<div class="panel">${empty(context, 'عرض الوثائق مقيّد', 'shield', 'يمكن لحسابك إضافة وثيقة جديدة.')}</div>`;
  }
  context.root.innerHTML = `<div class="company-documents-page">
    <a class="record-back" href="#${kind}/${encodeURIComponent(id)}">${context.icon('chevronRight', 16)}${section.profile}</a>
    ${context.featureHeading(section.title, caption, headingActions, section.headingIcons)}
    ${documentTabs(context, kind, id, 'documents')}
    ${body}
  </div>`;
  const refresh = async () => {
    const archiveOpen = context.root.querySelector('.asset-archived')?.open;
    try {
      await renderRecordDocuments(context, kind, id);
      const archive = context.root.querySelector('.asset-archived');
      if (archive && archiveOpen) archive.open = true;
    } catch (error) { context.toast(error.message, 'error'); }
  };
  const byId = new Map(documents.map((doc) => [doc.id, doc]));
  bindDocumentVersions(context, kind, record, byId, mayEdit, refresh);
  context.focusSearchResult(context.root, documentId);
  if (!mayEdit) return true;
  context.root.querySelectorAll('[data-doc-add]').forEach((button) => button.addEventListener('click', () => {
    editDocument(context, kind, record, null, { category: button.dataset.docAdd, name: button.dataset.docTitle }, refresh);
  }));
  context.root.querySelectorAll('[data-doc-upload]').forEach((button) => button.addEventListener('click', () => {
    const doc = byId.get(button.dataset.docUpload);
    const suggestion = { category: button.dataset.docCategory, name: button.dataset.docTitle };
    if (doc || suggestion.category) uploadDocumentFile(context, kind, record, doc, suggestion, refresh);
  }));
  const actions = {
    edit: (doc) => editDocument(context, kind, record, doc, null, refresh),
    archive: (doc) => archiveDocument(context, kind, record, doc, refresh),
    delete: (doc) => deleteDocument(context, kind, record, doc, refresh),
  };
  for (const [action, callback] of Object.entries(actions)) {
    const attribute = `data-doc-${action}`;
    context.root.querySelectorAll(`[${attribute}]`).forEach((button) => button.addEventListener('click', () => {
      const doc = byId.get(button.getAttribute(attribute));
      if (doc) callback(doc);
    }));
  }
  return true;
}
