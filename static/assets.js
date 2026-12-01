import { attachmentActions, bindDocumentVersions, documentActions, documentBoardTable, documentReportLink, initialVersionNumber, initialVersionNumberField, reportLink, uploadDocumentFile } from './company-documents.js';

const propertyTypes = [['land', 'أرض'], ['building', 'مبنى'], ['unit', 'وحدة']];
const ownerTypes = [['company', 'شركة'], ['person', 'فرد']];
const uses = [['residential', 'سكني'], ['commercial', 'تجاري'], ['mixed', 'متعدد الاستخدام'], ['industrial', 'صناعي'], ['agricultural', 'زراعي'], ['other', 'أخرى']];
const states = [['active', 'نشط'], ['sold', 'مباع'], ['archived', 'مؤرشف']];
const categories = [
  ['deed', 'صك الملكية'], ['registry', 'صك تسجيل الملكية'], ['survey', 'التقرير المساحي'],
  ['building_permit', 'رخصة البناء'], ['occupancy', 'شهادة الإشغال'], ['municipal_license', 'الرخصة البلدية'],
  ['safety_license', 'ترخيص السلامة'], ['lease', 'عقد الإيجار'], ['management_authorization', 'مستند تفويض أو وكالة'], ['other', 'مستند آخر'],
];
const maxFileBytes = 10 * 1024 * 1024;
const fileTypes = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const limit = 15;

function label(choices, value) {
  return choices.find(([key]) => key === value)?.[1] || value || '—';
}

function assetPath(id = '') {
  return `/api/assets${id ? `/${encodeURIComponent(id)}` : ''}`;
}

function documentPath(asset, document = '') {
  return `${assetPath(asset)}/documents${document ? `/${encodeURIComponent(document)}` : ''}`;
}

function companyChoices(companies) {
  return companies.map((company) => [company.id, company.name]);
}

function options(context, values, selected) {
  return values.map(([key, title]) => `<option value="${context.escape(key)}"${key === selected ? ' selected' : ''}>${context.escape(title)}</option>`).join('');
}

function textValue(context, value, dir = 'auto') {
  return value == null || value === '' ? '<span class="muted">—</span>' : `<bdi dir="${dir}">${context.escape(value)}</bdi>`;
}

function empty(context, icon, title, caption = '') {
  return `<div class="empty asset-empty"><span class="list-icon">${context.icon(icon, 24)}</span><strong>${title}</strong>${caption ? `<p>${context.escape(caption)}</p>` : ''}</div>`;
}

function stateBadge(context, state) {
  const style = states.some(([key]) => key === state) ? state : 'archived';
  return `<span class="asset-badge ${style}">${context.escape(label(states, state))}</span>`;
}

function panel(context, title, icon, content, action = '') {
  return `<section class="panel asset-panel"><header class="asset-panel-head"><h2><span class="list-icon">${context.icon(icon, 18)}</span>${title}</h2>${action}</header>${content}</section>`;
}

function row(context, title, value, dir) {
  return `<div><dt>${title}</dt><dd>${textValue(context, value, dir)}</dd></div>`;
}

function filterField(context, name, title, values, selected) {
  return `<label class="asset-filter"><span>${title}</span><select name="${name}">${options(context, [['', 'الكل'], ...values], selected || '')}</select></label>`;
}

function assetCards(context, results, companyScope) {
  return `<div class="asset-cards">${results.map((asset) => `<a class="asset-card" href="#assets/${encodeURIComponent(asset.id)}">
    <span class="asset-card-head"><span class="list-icon">${context.icon(asset.property_type === 'land' ? 'mapPin' : 'building', 20)}</span>${stateBadge(context, asset.state)}</span>
    <strong>${context.escape(asset.name)}</strong><span class="asset-card-location">${context.escape([label(propertyTypes, asset.property_type), asset.city, asset.district].filter(Boolean).join(' · '))}</span>
    <span class="asset-card-foot"><span>${context.escape(asset.company_name || (companyScope ? '' : 'شركة الإدارة'))}</span>${context.icon('chevronLeft', 17)}</span>
  </a>`).join('')}</div>`;
}

async function listAssets(context, route, companyId) {
  const canView = context.can('assets:view');
  const canEdit = context.can('assets:edit');
  const companies = await context.api('/api/assets/companies');
  if (!context.root.isConnected) return;
  const chosen = companies.find((company) => company.id === companyId);
  const formCompanyId = chosen?.id || '';
  const routeCompany = route === 'company' ? chosen : null;
  const addLink = `#assets/new${formCompanyId ? `/${encodeURIComponent(formCompanyId)}` : ''}`;
  const actions = `<div class="record-heading-actions">${canView ? reportLink(context, 'assets') : ''}${canEdit ? `<a class="button primary" href="${addLink}">${context.icon('plus', 18)}إضافة أصل عقاري</a>` : ''}</div>`;
  const title = `<div class="page-heading"><div><h1>الأصول العقارية</h1><p>${routeCompany ? context.escape(routeCompany.name) : 'ملفات العقارات والشركات التي تديرها ومستنداتها.'}</p></div>${actions}</div>`;
  context.root.innerHTML = `${title}${canView ? `<section class="panel asset-list"><form class="asset-filters" role="search">
    <label class="asset-search">${context.icon('search', 19)}<input type="search" name="q" placeholder="ابحث باسم الأصل أو بياناته" aria-label="البحث في الأصول العقارية"></label>
    ${filterField(context, 'company_id', 'شركة الإدارة', companyChoices(companies), formCompanyId)}
    ${filterField(context, 'property_type', 'نوع العقار', propertyTypes)}
    ${filterField(context, 'owner_type', 'نوع المالك', ownerTypes)}
    ${filterField(context, 'state', 'الحالة', states)}
    <button class="record-text-button" type="button" data-reset hidden>مسح الفلاتر</button>
  </form><div class="asset-results" data-results aria-busy="true"></div></section>` : `<div class="panel">${empty(context, 'shield', 'عرض الأصول مقيّد', 'يمكن لحسابك إضافة سجل جديد.')}</div>`}`;

  if (canView) {
    const form = context.root.querySelector('form');
    const results = context.root.querySelector('[data-results]');
    const reset = form.querySelector('[data-reset]');
    let visible = [];
    let page = 1;
    let version = 0;
    let pending;
    function draw(active) {
      if (!visible.length) {
        results.innerHTML = Object.keys(active).length ? empty(context, 'search', 'لا توجد نتائج مطابقة', 'جرّب تغيير البحث أو الفلاتر.') : empty(context, 'building', 'لا توجد أصول عقارية مسجلة');
        return;
      }
      const start = (page - 1) * limit;
      const pages = Math.ceil(visible.length / limit);
      results.innerHTML = `<div class="asset-result-count" aria-live="polite">${visible.length} أصل عقاري</div>${assetCards(context, visible.slice(start, start + limit), routeCompany)}${pages > 1 ? `<nav class="asset-pages" aria-label="صفحات الأصول"><button class="button secondary" type="button" data-step="-1" ${page === 1 ? 'disabled' : ''}>السابق</button><span>${page} / ${pages}</span><button class="button secondary" type="button" data-step="1" ${page === pages ? 'disabled' : ''}>التالي</button></nav>` : ''}`;
    }
    function filterValues() {
      return Object.fromEntries([...new FormData(form)].filter(([, value]) => String(value).trim()));
    }
    async function load() {
      clearTimeout(pending);
      const current = ++version;
      const active = filterValues();
      const query = new URLSearchParams(active).toString();
      reset.hidden = !query;
      results.setAttribute('aria-busy', 'true');
      try {
        const records = await context.api(`${assetPath()}${query ? `?${query}` : ''}`);
        if (!results.isConnected || current !== version) return;
        visible = records;
        page = 1;
        draw(active);
      } catch (error) {
        if (results.isConnected && current === version) results.innerHTML = empty(context, 'alert', 'تعذّر تحميل الأصول', error.message);
      } finally {
        if (current === version) results.setAttribute('aria-busy', 'false');
      }
    }
    form.addEventListener('submit', (event) => { event.preventDefault(); load(); });
    form.addEventListener('change', (event) => { if (event.target.matches('select')) load(); });
    form.addEventListener('input', (event) => {
      if (event.target.name !== 'q') return;
      clearTimeout(pending);
      version += 1;
      pending = setTimeout(load, 200);
    });
    reset.addEventListener('click', () => {
      for (const item of form.querySelectorAll('input,select')) item.value = '';
      load();
    });
    results.addEventListener('click', (event) => {
      const step = event.target.closest('[data-step]');
      if (!step || step.disabled) return;
      page += Number(step.dataset.step);
      draw(filterValues());
      results.querySelector('[data-step]:not(:disabled)')?.focus();
    });
    await load();
  }
  if (route === 'new' && canEdit && context.root.isConnected) {
    const node = await showAssetForm(context, null, companies, formCompanyId);
    node?.addEventListener('close', () => {
      if (location.hash === addLink) context.go(formCompanyId ? `assets/company/${formCompanyId}` : 'assets');
    });
  }
}

function readableSize(size) {
  if (!Number.isFinite(size) || size < 0) return '';
  if (size >= 1024 * 1024) return `${new Intl.NumberFormat('ar-SA-u-nu-latn', { maximumFractionDigits: 1 }).format(size / (1024 * 1024))} م.ب`;
  return `${Math.ceil(size / 1024)} ك.ب`;
}

function rulesFor(asset) {
  const built = ['building', 'unit'].includes(asset.property_type);
  const commercial = ['commercial', 'mixed', 'industrial'].includes(asset.use);
  return [
    ['deed', 'صك الملكية', 'مرجع إثبات الملكية والتحقق من بيانات الصك.', 'https://www.najiz.sa/'],
    ['registry', 'صك تسجيل الملكية', 'يُراجع صك التسجيل ورقم العقار عند وقوعه ضمن المناطق العقارية المعلنة.', 'https://rega.gov.sa/rega-services/platforms/real-estate-registry'],
    ...(asset.property_type === 'land' ? [['survey', 'التقرير المساحي', 'يُراجع بحسب بيانات القطعة والإجراء البلدي.', 'https://my.gov.sa/.well-known/services/19127']] : []),
    ...(built ? [
      ['building_permit', 'رخصة البناء', 'تُراجع للمبنى أو المبنى الذي تتبعه الوحدة.', 'https://my.gov.sa/.well-known/services/19127'],
      ['occupancy', 'شهادة الإشغال', 'تُراجع عند اكتمال البناء وفق الإجراء المنطبق.', 'https://www.spa.gov.sa/ar/w2630543'],
    ] : []),
    ...(commercial ? [
      ['municipal_license', 'رخصة النشاط التجاري', 'تُراجع إذا تطلب النشاط في العقار ترخيصًا بلديًا.', 'https://apps.balady.gov.sa/licensestandard/default'],
      ['safety_license', 'ترخيص السلامة', 'يُراجع بحسب اشتراطات النشاط والموقع.', 'https://salamah.998.gov.sa/'],
    ] : []),
    ...(asset.state === 'active' ? [['lease', 'عقد الإيجار', 'يُراجع عند تأجير الأصل.', 'https://www.ejar.sa/ar/e-services']] : []),
    ...(asset.owner_type === 'person' ? [['management_authorization', 'مستند تفويض أو وكالة', 'يُراجع عندما تتصرف الشركة نيابة عن المالك.', 'https://www.najiz.sa/']] : []),
  ];
}

function checklistRow(context, assetId, doc, guide, editable) {
  const [category, defaultName, caption, url] = guide || [];
  const title = doc?.name || defaultName;
  const name = context.escape(title);
  const type = defaultName || label(categories, doc.category);
  const guidance = guide ? `<details class="document-details"><summary>إرشادات المستند</summary><p>${caption}</p>
    <a href="${url}" aria-label="المصدر الرسمي لـ${context.escape(defaultName)}" target="_blank" rel="noopener noreferrer">المصدر الرسمي</a></details>` : '';
  const fields = doc ? [
    doc.authority && row(context, 'الجهة المصدرة', doc.authority),
    doc.reference_number && row(context, 'الرقم المرجعي', doc.reference_number),
    doc.issue_date && row(context, 'تاريخ الإصدار', context.formatDate(doc.issue_date)),
  ].filter(Boolean).join('') : '';
  const metadata = fields || doc?.notes ? `<details class="document-details"><summary>بيانات المستند</summary>
    ${fields ? `<dl class="asset-dl">${fields}</dl>` : ''}${doc.notes ? `<p class="asset-notes">${context.escape(doc.notes)}</p>` : ''}</details>` : '';
  const status = doc ? doc.filename ? 'مرفق محفوظ' : 'بيانات مسجّلة' : 'غير مسجّل';
  const expiry = doc?.expiry_date ? `${textValue(context, context.formatDate(doc.expiry_date))}${context.status(doc.status)}` : '<span class="muted">—</span>';
  const fileActions = doc ? attachmentActions(context, 'assets', assetId, doc, editable)
    : editable ? `<button type="button" class="record-text-button" aria-label="رفع مرفق ${name}" data-doc-upload="" data-doc-category="${category}" data-doc-title="${name}">${context.icon('upload', 15)}رفع مرفق</button>` : '';
  const actions = doc ? documentActions(context, 'assets', assetId, doc, editable)
    : editable ? `<button type="button" class="record-text-button" aria-label="إضافة بيانات ${name}" data-doc-add="${category}" data-doc-title="${name}">${context.icon('plus', 15)}إضافة بيانات</button>` : '';
  const filename = doc?.filename ? `<bdi class="document-filename">${context.escape(doc.filename)} <span class="muted">${readableSize(doc.size)}</span></bdi>` : '';
  return `<tr${doc ? ` data-search-id="${context.escape(doc.id)}"` : ''}>
    <th scope="row"><strong>${name}</strong>${type !== title ? `<small>${context.escape(type)}</small>` : ''}${guidance}${metadata}</th>
    <td><span class="document-availability"><span class="document-check${doc ? ' complete' : ''}">${context.icon(doc ? 'check' : 'file', 16)}</span>${status}</span></td>
    <td><div class="document-due">${expiry}</div></td>
    <td>${filename}${fileActions ? `<div class="document-row-actions">${fileActions}</div>` : '<span class="muted">—</span>'}</td>
    <td>${actions ? `<div class="document-row-actions">${actions}</div>` : '<span class="muted">—</span>'}</td>
  </tr>`;
}

function documentChecklist(context, asset, documents, editable, archiveOpen) {
  const active = documents.filter((doc) => !doc.archived);
  const archived = documents.filter((doc) => doc.archived);
  const byCategory = new Map();
  for (const doc of active) {
    if (!byCategory.has(doc.category)) byCategory.set(doc.category, []);
    byCategory.get(doc.category).push(doc);
  }
  const renderRow = (doc, guide) => checklistRow(context, asset.id, doc, guide, editable);
  const guided = rulesFor(asset).flatMap((guide) => {
    const matches = byCategory.get(guide[0]);
    byCategory.delete(guide[0]);
    return matches ? matches.map((doc, index) => renderRow(doc, index === 0 ? guide : null)) : [renderRow(null, guide)];
  });
  const groups = [['', guided]];
  if (byCategory.size) groups.push(['المستندات الإضافية', active.filter((doc) => byCategory.has(doc.category)).map((doc) => renderRow(doc))]);
  const table = documentBoardTable('قائمة تحقق استرشادية', groups);
  const archive = archived.length ? `<details class="asset-archived"${archiveOpen ? ' open' : ''}><summary>المستندات المؤرشفة (${archived.length})</summary>
    ${documentBoardTable('المستندات المؤرشفة', [['', archived.map((doc) => renderRow(doc))]])}</details>` : '';
  const actions = `<div class="record-heading-actions">${documentReportLink(context, 'assets', asset.id)}${editable ? `<button type="button" class="button secondary" data-doc-add="">${context.icon('plus', 17)}إضافة مستند</button>` : ''}</div>`;
  return panel(context, 'قائمة تحقق استرشادية', 'check', `<p class="asset-check-intro muted">راجع الجهة المختصة حسب العقار والنشاط ومرحلة الإجراء.</p>${table}${archive}`, actions);
}

async function showAsset(context, id, archiveOpen = false, documentId) {
  const asset = await context.api(assetPath(id));
  if (!context.root.isConnected) return;
  const editable = context.can('assets:edit');
  const documents = asset.documents || [];
  const company = asset.owner_type === 'company';
  const owner = [row(context, 'شركة الإدارة', asset.company_name), row(context, 'نوع المالك', label(ownerTypes, asset.owner_type)), row(context, 'اسم المالك', company ? asset.owner_name || asset.company_name : asset.owner_name)];
  const location = [row(context, 'المدينة', asset.city), row(context, 'الحي', asset.district), row(context, 'العنوان', asset.address), row(context, 'المساحة (م²)', asset.area, 'ltr')];
  const registry = [row(context, 'رقم القطعة', asset.parcel_number, 'ltr'), row(context, 'رقم المخطط', asset.plan_number, 'ltr'), row(context, 'رقم الصك', asset.deed_number, 'ltr'), row(context, 'رقم التسجيل العيني', asset.registry_number, 'ltr')];
  context.root.innerHTML = `<div class="asset-detail"><a class="record-back" href="#assets">${context.icon('chevronRight', 16)}الأصول العقارية</a><div class="page-heading"><div><h1>${context.escape(asset.name)}</h1><p>${context.escape([label(propertyTypes, asset.property_type), label(uses, asset.use), asset.city].filter(Boolean).join(' · '))}</p></div><div class="record-heading-actions">${stateBadge(context, asset.state)}${reportLink(context, 'assets', id)}${editable ? `<button type="button" class="button primary" data-edit-asset>${context.icon('pencil', 17)}تعديل الأصل</button>` : ''}</div></div>
    <div class="asset-detail-grid">${panel(context, 'الإدارة والملكية', 'building', `<dl class="asset-dl">${owner.join('')}</dl>`)}${panel(context, 'الموقع والمساحة', 'mapPin', `<dl class="asset-dl">${location.join('')}</dl>`)}</div>
    ${panel(context, 'معرّفات العقار', 'file', `<dl class="asset-dl asset-wide">${registry.join('')}</dl>${asset.notes ? `<div class="asset-note-block"><strong>ملاحظات</strong><p class="asset-notes">${context.escape(asset.notes)}</p></div>` : ''}`)}
    ${documentChecklist(context, asset, documents, editable, archiveOpen)}
    ${editable ? `<div class="record-delete-area"><button class="record-text-button record-delete" type="button" data-delete-asset>${context.icon('trash', 17)}حذف الأصل</button></div>` : ''}</div>`;

  const refresh = () => showAsset(context, id, context.root.querySelector('.asset-archived')?.open)
    .catch((error) => context.toast(error.message, 'error'));
  const byId = new Map(documents.map((doc) => [doc.id, doc]));
  bindDocumentVersions(context, 'assets', asset, byId, editable, refresh);
  context.focusSearchResult(context.root, documentId);
  if (!editable) return;
  context.root.querySelector('[data-edit-asset]').addEventListener('click', async () => {
    try {
      const companies = await context.api('/api/assets/companies');
      if (context.root.isConnected) await showAssetForm(context, asset, companies, '', refresh);
    } catch (error) { context.toast(error.message, 'error'); }
  });
  context.root.querySelectorAll('[data-doc-add]').forEach((button) => button.addEventListener('click', () => {
    showDocumentForm(context, asset, null, { category: button.dataset.docAdd, name: button.dataset.docTitle }, refresh);
  }));
  context.root.querySelectorAll('[data-doc-upload]').forEach((button) => button.addEventListener('click', () => {
    const doc = byId.get(button.dataset.docUpload);
    const suggestion = { category: button.dataset.docCategory, name: button.dataset.docTitle };
    if (doc || suggestion.category) uploadDocumentFile(context, 'assets', asset, doc, suggestion, refresh);
  }));
  context.root.querySelector('[data-delete-asset]').addEventListener('click', () => {
    context.confirmRemoval('حذف الأصل', `هل تريد حذف الأصل ${asset.name}؟`,
      () => context.api(assetPath(id), { method: 'DELETE' }), () => context.go('assets'));
  });
  const removeDocument = (doc) => {
    const files = doc.filename ? ' وجميع إصدارات مرفقه' : '';
    context.confirmRemoval('حذف المستند', `سيُنقل مستند ${doc.name}${files} إلى سلة المحذوفات.`,
      () => context.api(documentPath(id, doc.id), { method: 'DELETE' }), refresh);
  };
  const actions = {
    edit: (doc) => showDocumentForm(context, asset, doc, null, refresh),
    archive: (doc) => changeDocumentArchive(context, asset, doc, refresh),
    delete: removeDocument,
  };
  for (const [action, callback] of Object.entries(actions)) {
    const attribute = `data-doc-${action}`;
    context.root.querySelectorAll(`[${attribute}]`).forEach((button) => button.addEventListener('click', () => {
      const doc = byId.get(button.getAttribute(attribute));
      if (doc) callback(doc);
    }));
  }
}

function field(context, name, title, value, settings = {}) {
  const { type = 'text', choices, required = false, wide = false, numeric = false, help } = settings;
  const attributes = `name="${name}"${required ? ' required' : ''}${numeric ? ' dir="ltr" inputmode="decimal"' : ''}`;
  let input;
  if (choices) input = `<select ${attributes}>${options(context, choices, value)}</select>`;
  else if (type === 'textarea') input = `<textarea ${attributes} rows="3">${context.escape(value)}</textarea>`;
  else if (type === 'file') input = `<input ${attributes} type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png">`;
  else input = `<input ${attributes} type="${type}" value="${context.escape(value)}" autocomplete="off" ${type === 'date' ? 'dir="ltr"' : ''}>`;
  return `<div class="record-field${wide ? ' record-field-full' : ''}" data-asset-field="${name}"><label><span class="record-label">${title}</span>${input}</label>${help ? `<small class="asset-form-hint">${context.escape(help)}</small>` : ''}<span class="record-field-error" hidden></span></div>`;
}

function formSection(title, content) {
  return `<section class="record-form-group"><h3>${title}</h3><div class="record-form-grid">${content}</div></section>`;
}

function showFormError(form, error) {
  const banner = form.querySelector('[role="alert"]');
  banner.textContent = error?.message || '';
  banner.hidden = !error;
  form.querySelectorAll('.record-field-error').forEach((node) => { node.hidden = true; node.textContent = ''; });
  form.querySelectorAll('[aria-invalid]').forEach((node) => { node.removeAttribute('aria-invalid'); node.removeAttribute('aria-describedby'); });
  if (!error) return;
  let first;
  for (const [name, message] of Object.entries(error.fields || {})) {
    const control = form.elements.namedItem(name);
    if (!control || control.disabled) continue;
    const feedback = control.closest('[data-asset-field]')?.querySelector('.record-field-error');
    if (!feedback) continue;
    feedback.id ||= `asset-error-${name}-${Math.random().toString(36).slice(2)}`;
    feedback.textContent = message;
    feedback.hidden = false;
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', feedback.id);
    first ||= control;
  }
  first?.focus();
}

function openForm(context, title, content, callback, action = 'حفظ') {
  const node = context.dialog(title, `<form class="record-form" novalidate>${content}<div class="form-error record-form-error" role="alert" hidden></div><div class="record-form-actions"><button class="button primary" type="submit">${context.icon('check', 18)}${action}</button><button class="button secondary" type="button" data-cancel>إلغاء</button></div></form>`);
  node.classList.add('records-dialog', 'asset-dialog');
  const form = node.querySelector('form');
  const buttons = form.querySelectorAll('[type="submit"], [data-cancel]');
  form.querySelector('[data-cancel]').addEventListener('click', () => context.closeDialog(node));
  let saving = false;
  node.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    saving = true;
    buttons.forEach((button) => { button.disabled = true; });
    showFormError(form, null);
    try { await callback(form, node); }
    catch (error) {
      if (node.open) showFormError(form, error);
      else context.toast(error.message, 'error');
    } finally {
      saving = false;
      buttons.forEach((button) => { button.disabled = false; });
    }
  });
  return node;
}

async function showAssetForm(context, existing, companies, companyId, refresh) {
  const asset = existing || {};
  const input = (name, title, settings, initial) => field(context, name, title, asset[name] ?? initial, settings);
  const type = { choices: [['', 'اختر النوع'], ...propertyTypes], required: true };
  const use = { choices: [['', 'اختر الاستخدام'], ...uses], required: true };
  const orgs = {
    choices: [['', 'اختر شركة الإدارة'], ...companyChoices(companies)], required: true,
    help: companies.length ? '' : 'يلزم تسجيل شركة إدارة في سجل الشركات أولًا.',
  };
  const basic = input('name', 'اسم الأصل العقاري', { wide: true, required: true })
    + input('company_id', 'شركة الإدارة', orgs, companyId)
    + input('state', 'الحالة', { choices: states, required: true }, 'active')
    + input('property_type', 'نوع العقار', type, '') + input('use', 'الاستخدام', use, '')
    + input('owner_type', 'نوع المالك', { choices: ownerTypes, required: true }, 'company')
    + input('owner_name', 'اسم المالك الفرد', { required: true });
  const location = input('city', 'المدينة', { required: true }) + input('district', 'الحي')
    + input('address', 'العنوان', { wide: true }) + input('area', 'المساحة (م²)', { numeric: true });
  const registry = input('parcel_number', 'رقم القطعة') + input('plan_number', 'رقم المخطط')
    + input('deed_number', 'رقم الصك') + input('registry_number', 'رقم التسجيل العيني')
    + input('notes', 'ملاحظات', { type: 'textarea', wide: true });
  const contents = formSection('بيانات الأصل والملكية', basic) + formSection('الموقع والمساحة', location) + formSection('معرّفات العقار', registry);
  const node = openForm(context, existing ? 'تعديل الأصل العقاري' : 'إضافة أصل عقاري', contents, async (form, modal) => {
    const body = Object.fromEntries(new FormData(form));
    if (body.owner_type === 'company') body.owner_name = '';
    const saved = await context.api(assetPath(asset.id), { method: existing ? 'PATCH' : 'POST', body });
    context.closeDialog(modal);
    context.toast(existing ? 'تم حفظ التعديلات' : 'تمت إضافة الأصل العقاري');
    if (refresh) refresh();
    else if (context.root.isConnected) context.go(context.can('assets:view') ? `assets/${saved.id}` : 'assets');
  });
  const form = node.querySelector('form');
  const ownerType = form.elements.namedItem('owner_type');
  const ownerName = form.elements.namedItem('owner_name');
  function ownerFields() {
    const person = ownerType.value === 'person';
    ownerName.closest('[data-asset-field]').hidden = !person;
    ownerName.disabled = !person;
    ownerName.required = person;
  }
  ownerType.addEventListener('change', ownerFields);
  ownerFields();
  form.elements.namedItem('name')?.focus();
  return node;
}

function fileError(message) {
  const error = new Error('راجع مرفق المستند وحاول مجددًا.');
  error.fields = { file: message };
  return error;
}

async function encodeFile(file) {
  if (!file?.name) return null;
  const extension = file.name.split('.').at(-1).toLowerCase();
  const mime = fileTypes[extension];
  if (!mime || (file.type && file.type !== mime)) throw fileError('اختر ملف PDF أو JPEG أو PNG.');
  if (!file.size || file.size > maxFileBytes) throw fileError('اختر ملفًا لا يتجاوز 10 ميغابايت.');
  const dataURL = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(fileError('تعذّرت قراءة الملف.'));
    reader.readAsDataURL(file);
  });
  return { name: file.name, mime, data: dataURL.slice(dataURL.indexOf(',') + 1) };
}

function showDocumentForm(context, asset, existing, suggestion, refresh) {
  const doc = existing || {};
  const initialCategory = doc.category || suggestion?.category || '';
  const choices = [['', 'اختر النوع'], ...categories];
  if (initialCategory && !categories.some(([key]) => key === initialCategory)) choices.push([initialCategory, initialCategory]);
  const input = (name, title, settings, fallback) => field(context, name, title, doc[name] ?? fallback, settings);
  const attachment = doc.filename
    ? `<div class="asset-current-file">${context.icon('file', 17)}<div>${textValue(context, doc.filename)}<p class="muted">تقدر ترفع نسخة جديدة من «الإصدارات».</p></div></div>`
    : input('file', 'اختيار ملف', { type: 'file', wide: true, help: 'PDF أو JPEG أو PNG حتى 10 ميغابايت.' }) + initialVersionNumberField(context);
  const contents = formSection('بيانات المستند', input('category', 'نوع المستند', { choices, required: true }, initialCategory)
    + input('name', 'اسم المستند', { required: true }, suggestion?.name)
    + input('authority', 'الجهة المصدرة') + input('reference_number', 'الرقم المرجعي')
    + input('issue_date', 'تاريخ الإصدار', { type: 'date' }) + input('expiry_date', 'تاريخ الانتهاء', { type: 'date' })
    + input('notes', 'ملاحظات', { type: 'textarea', wide: true }))
    + formSection('المرفق', attachment);
  openForm(context, existing ? 'تعديل المستند' : 'إضافة مستند', contents, async (form, node) => {
    const values = new FormData(form);
    const file = await encodeFile(values.get('file'));
    values.delete('file');
    values.delete('version_number');
    const body = Object.fromEntries(values);
    if (file) Object.assign(body, { file, version_number: initialVersionNumber(form) });
    await context.api(documentPath(asset.id, doc.id), { method: existing ? 'PATCH' : 'POST', body });
    context.closeDialog(node);
    context.toast(existing ? 'تم حفظ المستند' : 'تمت إضافة المستند');
    refresh();
  });
}

function changeDocumentArchive(context, asset, doc, refresh) {
  const archive = !doc.archived;
  const action = archive ? 'أرشفة المستند' : 'استعادة المستند';
  openForm(context, action, `<p>${archive ? 'سيظهر هذا المستند في قائمة المستندات المؤرشفة.' : 'سيعود هذا المستند إلى قائمة المستندات النشطة.'}</p>`, async (_form, node) => {
    await context.api(documentPath(asset.id, doc.id), { method: 'PATCH', body: { archived: archive } });
    context.closeDialog(node);
    context.toast(archive ? 'تمت أرشفة المستند' : 'تمت استعادة المستند');
    refresh();
  }, action);
}

export async function renderAssets(context, id, routeDetail, documentId) {
  const view = context.can('assets:view');
  const listRoute = !id || ['new', 'company'].includes(id);
  if (!(view || (listRoute && context.can('assets:edit')))) {
    context.root.innerHTML = `<div class="panel">${empty(context, 'shield', 'هذا القسم مقيّد', 'حسابك لا يملك صلاحية عرض الأصول العقارية.')}</div>`;
    return;
  }
  if (listRoute) await listAssets(context, id, routeDetail);
  else await showAsset(context, id, false, routeDetail === 'documents' ? documentId : undefined);
}
