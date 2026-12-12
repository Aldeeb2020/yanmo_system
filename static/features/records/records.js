import { documentTabs, legalForms, renderRecordDocuments, reportLink } from '/company-documents.js';

const sections = {
  cars: {
    title: 'سيارات الشركة', singular: 'السيارة', add: 'إضافة سيارة', icon: 'car',
    headingIcons: ['shield', 'car', 'calendar'],
    description: 'إدارة الأسطول والملكية والتفويض ومواعيد تجديد المستندات.',
    search: 'ابحث باسم السيارة أو المالك أو اللوحة أو الرقم التسلسلي أو الهيكل',
    orderHint: 'مرتبة حسب انتهاء التأمين',
    columns: ['السيارة', 'المالك المسجّل', 'المستخدم الفعلي', 'التأمين', 'الفحص الدوري', 'الاستمارة'],
    empty: 'لا توجد سيارات مسجلة',
  },
  people: {
    title: 'أفراد الشركة', singular: 'الفرد', add: 'إضافة فرد', icon: 'users',
    headingIcons: ['phone', 'users', 'shield'],
    description: 'ملفات الأفراد وبيانات التواصل ومواعيد انتهاء الهوية والإقامة.',
    search: 'ابحث بالاسم أو رقم الهوية أو الإقامة أو الجوال',
    orderHint: 'انتهاء الهوية أو الإقامة · الأقدم أولًا',
    columns: ['الاسم الكامل', 'نوع الفرد', 'الجوال', 'البريد الإلكتروني', 'انتهاء الهوية أو الإقامة'],
    empty: 'لا يوجد أفراد مسجلون',
  },
  owners: {
    title: 'سجل الشركات', singular: 'الشركة', add: 'إضافة شركة', icon: 'building',
    headingIcons: ['file', 'building', 'check'],
    description: 'بيانات الشركات وسجلاتها الرسمية والسيارات المسجلة باسمها.',
    search: 'ابحث باسم الشركة أو السجل التجاري أو الرقم الموحد',
    columns: ['اسم الشركة', 'رقم السجل التجاري', 'الرقم الموحد', 'المدينة'],
    empty: 'لا توجد شركات مسجلة',
  },
};

const vehicleDocuments = [
  ['insurance', 'التأمين', 'shield'], ['inspection', 'الفحص الدوري', 'check'],
  ['registration', 'الاستمارة', 'file'],
];
const identityDocuments = { saudi: ['national_id', 'الهوية الوطنية', 'shield'], expat: ['residency', 'الإقامة', 'user'] };
const statusOptions = [
  ['expired', 'منتهي'], ['today', 'ينتهي اليوم'], ['soon', 'خلال 29 يومًا'],
  ['valid', '30 يومًا فأكثر'], ['missing', 'التاريخ غير مسجل'],
];
const peopleTypes = [['saudi', 'سعودي'], ['expat', 'غير سعودي']];
const carOwnerTypes = [['company', 'شركة'], ['individual', 'شخص']];
const existingIndividualOwner = 'existing-individual-owner';
const filters = new WeakMap();
const companyVisitRequests = new WeakMap();
const pageSize = 12;
const emptyValue = '—';

function typeName(value, types) {
  return types.find(([key]) => key === value)?.[1] || emptyValue;
}

function personDocumentLabel(type) {
  if (type === 'expat') return 'رقم الإقامة';
  if (type === 'saudi') return 'رقم الهوية الوطنية';
  return 'رقم الهوية أو الإقامة';
}

function urlFor(kind, id) {
  return `/api/${kind}${id ? `/${encodeURIComponent(id)}` : ''}`;
}

function valueText(context, value, direction = 'auto') {
  return value ? `<bdi dir="${direction}">${context.escape(value)}</bdi>` : `<span class="muted">${emptyValue}</span>`;
}

function empty(context, icon, title, caption = '') {
  return `<div class="empty records-empty"><span class="records-glyph">${context.icon(icon, 23)}</span><strong>${context.escape(title)}</strong>${caption ? `<p>${context.escape(caption)}</p>` : ''}</div>`;
}

function optionsHTML(context, choices, selected) {
  return choices.map(([value, label]) => `<option value="${context.escape(value)}"${value === selected ? ' selected' : ''}>${context.escape(label)}</option>`).join('');
}

function listFilter(context, name, label, choices, state) {
  return `<label class="record-filter"><span>${label}</span><select name="${name}">${optionsHTML(context, [['', 'الكل'], ...choices], state[name] || '')}</select></label>`;
}

function listFilters(context, kind, state) {
  if (kind === 'cars') {
    return listFilter(context, 'owner_type', 'نوع المالك', carOwnerTypes, state) +
      vehicleDocuments.map(([key, label]) => listFilter(context, `${key}_status`, label, statusOptions, state)).join('');
  }
  if (kind === 'people') {
    return listFilter(context, 'type', 'نوع الفرد', peopleTypes, state) +
      listFilter(context, 'identity_status', 'حالة الهوية أو الإقامة', statusOptions, state);
  }
  return '';
}

function documentState(record, key) {
  return record.statuses?.[key] ?? record.statuses?.[`${key}_expiry`];
}

function dateCell(context, record, key) {
  const date = record[`${key}_expiry`];
  return `<div class="record-date">${date ? `<time datetime="${context.escape(date)}">${context.escape(context.formatDate(date))}</time>` : ''}${context.status(documentState(record, key))}</div>`;
}

function recordLink(context, kind, record, caption = '') {
  return `<a class="record-name" href="#${kind}/${encodeURIComponent(record.id)}"><span class="records-glyph">${context.icon(sections[kind].icon, 18)}</span><span><strong>${context.escape(record.name)}</strong>${caption ? `<small>${caption}</small>` : ''}</span></a>`;
}

function listRows(context, kind, records, columns) {
  return records.map((record) => {
    let cells;
    if (kind === 'cars') {
      const caption = [valueText(context, record.plate), record.model && context.escape(record.model)].filter(Boolean).join(' <span aria-hidden="true">·</span> ');
      cells = [
        recordLink(context, kind, record, caption),
        `<div class="record-vehicle-owner">${valueText(context, record.owner_name)}<small>${typeName(record.owner_type, carOwnerTypes)}</small></div>`,
        valueText(context, record.driver_name || 'غير مفوّضة'),
        ...vehicleDocuments.map(([key]) => dateCell(context, record, key)),
      ];
    } else if (kind === 'people') {
      const documentNumber = context.can('sensitive:view') && record.doc_number ? valueText(context, record.doc_number, 'ltr') : '';
      const identity = identityDocuments[record.type];
      cells = [
        recordLink(context, kind, record, documentNumber),
        `<span class="record-tag">${typeName(record.type, peopleTypes)}</span>`,
        valueText(context, record.mobile, 'ltr'),
        valueText(context, record.email, 'ltr'),
        identity ? dateCell(context, record, identity[0]) : `<span class="muted">${emptyValue}</span>`,
      ];
    } else {
      cells = [
        recordLink(context, kind, record),
        valueText(context, record.cr_number, 'ltr'),
        valueText(context, record.unified_number, 'ltr'),
        valueText(context, record.city),
      ];
    }
    return `<tr role="row">
      ${cells.map((cell, index) => `<td role="cell" class="${index === 0 ? 'record-first-cell' : ''}" data-label="${columns[index]}">${cell}</td>`).join('')}
      <td role="cell" class="record-open-cell"><a href="#${kind}/${encodeURIComponent(record.id)}" class="record-open" aria-label="فتح سجل ${context.escape(record.name)}">${context.icon('chevronLeft', 18)}</a></td>
    </tr>`;
  }).join('');
}

function renderTable(context, kind, list, page) {
  const start = (page - 1) * pageSize;
  const columns = sections[kind].columns;
  const pagination = list.length > pageSize ? `<div class="record-pages">
    <button class="record-open" type="button" data-page="${page - 1}" aria-label="الصفحة السابقة" ${page === 1 ? 'disabled' : ''}>${context.icon('chevronRight', 17)}</button>
    <span>${page} / ${Math.ceil(list.length / pageSize)}</span>
    <button class="record-open" type="button" data-page="${page + 1}" aria-label="الصفحة التالية" ${start + pageSize >= list.length ? 'disabled' : ''}>${context.icon('chevronLeft', 17)}</button>
  </div>` : '';
  return `<div class="record-table-wrap"><table role="table" class="record-table">
    <thead role="rowgroup"><tr role="row">${columns.map((column) => `<th role="columnheader" scope="col">${column}</th>`).join('')}<th role="columnheader" scope="col"><span class="record-visually-hidden">فتح السجل</span></th></tr></thead>
    <tbody role="rowgroup">${listRows(context, kind, list.slice(start, start + pageSize), columns)}</tbody>
  </table></div><div class="record-table-foot"><span>عرض ${start + 1}–${Math.min(start + pageSize, list.length)} من ${list.length}</span>${pagination}</div>`;
}

async function showList(context, kind, openNew) {
  const meta = sections[kind];
  if (!filters.has(context.user)) filters.set(context.user, new Map());
  const userFilters = filters.get(context.user);
  const state = userFilters.get(kind) || {};
  const canEdit = context.can(`${kind}:edit`);
  const canView = context.can(`${kind}:view`);
  const canSeeSensitive = context.can('sensitive:view');
  const actions = `<div class="record-heading-actions">${canView ? reportLink(context, kind) : ''}${canEdit ? `<a class="button primary" href="#${kind}/new">${context.icon('plus', 19)}${meta.add}</a>` : ''}</div>`;
  const title = context.featureHeading(meta.title, meta.description, actions, meta.headingIcons);
  const openCreation = async () => {
    if (!openNew || !canEdit || !context.root.isConnected) return;
    const node = await launchForm(context, kind, null);
    if (node) node.addEventListener('close', () => {
      if (location.hash === `#${kind}/new`) context.go(kind);
    });
  };
  if (!canView) {
    context.root.innerHTML = `${title}<div class="panel">${empty(context, 'shield', 'عرض السجلات مقيّد', 'يمكن لحسابك إضافة سجلات جديدة.')}</div>`;
    await openCreation();
    return;
  }
  const search = kind === 'people' && !canSeeSensitive ? 'ابحث بالاسم أو الجوال' : meta.search;
  const orderHint = meta.orderHint ? `<span class="record-sort">${context.icon('calendar', 16)}${meta.orderHint}</span>` : '';
  context.root.innerHTML = `${title}
    <section class="panel records-list"><div class="records-toolbar"><div class="records-list-title"><span class="records-glyph">${context.icon(meta.icon)}</span><div><h2>السجلات</h2><p data-result-count aria-live="polite">جارٍ التحميل</p></div></div>${orderHint}</div>
    <form class="record-filters" role="search"><label class="record-search">${context.icon('search', 19)}<input type="search" name="q" value="${context.escape(state.q)}" placeholder="${search}" aria-label="${search}"></label>${listFilters(context, kind, state)}<button class="record-reset" type="button" data-reset hidden>مسح الفلاتر</button></form>
    <div data-record-list aria-busy="true"></div></section>`;
  const form = context.root.querySelector('.record-filters');
  const results = context.root.querySelector('[data-record-list]');
  const count = context.root.querySelector('[data-result-count]');
  const reset = form.querySelector('[data-reset]');
  let version = 0;
  let debounce;
  let list = [];
  let page = 1;

  function draw() {
    results.innerHTML = list.length ? renderTable(context, kind, list, page) : '';
  }

  async function fetchList() {
    clearTimeout(debounce);
    const current = ++version;
    const active = Object.fromEntries([...new FormData(form)].filter(([, value]) => String(value).trim()));
    reset.hidden = Object.keys(active).length === 0;
    userFilters.set(kind, active);
    results.setAttribute('aria-busy', 'true');
    try {
      const pendingVisit = kind === 'owners' ? companyVisitRequests.get(context.user) : null;
      if (pendingVisit) {
        await pendingVisit.promise;
        if (version !== current || !results.isConnected) return;
      }
      const query = new URLSearchParams(active).toString();
      const next = await context.api(`${urlFor(kind)}${query ? `?${query}` : ''}`);
      if (version !== current || !results.isConnected) return;
      list = next;
      page = 1;
      count.textContent = `${list.length} سجل`;
      draw();
      if (!list.length) results.innerHTML = Object.keys(active).length
        ? empty(context, 'search', 'لا توجد نتائج مطابقة', 'جرّب تغيير عبارة البحث أو الفلاتر.')
        : empty(context, meta.icon, meta.empty);
    } catch (error) {
      if (version !== current || !results.isConnected) return;
      count.textContent = 'تعذّر تحميل السجلات';
      results.innerHTML = empty(context, 'alert', 'تعذّر تحميل القائمة', error.message);
    } finally {
      if (version === current) results.setAttribute('aria-busy', 'false');
    }
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); fetchList(); });
  form.addEventListener('input', (event) => {
    if (event.target.name !== 'q') return;
    clearTimeout(debounce);
    version += 1;
    debounce = setTimeout(fetchList, 220);
  });
  form.addEventListener('change', (event) => { if (event.target.matches('select')) fetchList(); });
  reset.addEventListener('click', () => {
    for (const control of form.querySelectorAll('input, select')) control.value = '';
    fetchList();
  });
  results.addEventListener('click', (event) => {
    const button = event.target.closest('[data-page]');
    if (!button || button.disabled) return;
    page = Number(button.dataset.page);
    draw();
    results.querySelector('[data-page]:not(:disabled)')?.focus();
  });
  await fetchList();
  await openCreation();
}

function definition(context, label, value, dir = 'auto') {
  return `<div><dt>${label}</dt><dd>${valueText(context, value, dir)}</dd></div>`;
}

function detailPanel(context, title, icon, html) {
  return `<section class="panel record-detail-panel"><h2><span class="records-glyph">${context.icon(icon, 18)}</span>${title}</h2>${html}</section>`;
}

function documentPanel(context, record, descriptor, editable) {
  const [key, label, icon] = descriptor;
  const date = record[`${key}_expiry`];
  return `<div class="record-document"><div class="record-document-top"><span class="records-glyph">${context.icon(icon, 19)}</span><strong>${label}</strong></div><div><span class="muted">تاريخ الانتهاء</span>${date ? `<time datetime="${context.escape(date)}">${context.escape(context.formatDate(date))}</time>` : `<span>${emptyValue}</span>`}</div><div class="record-document-actions">${context.status(documentState(record, key))}${editable ? `<button type="button" class="record-text-button" data-renew="${key}_expiry">تحديث التاريخ</button>` : ''}</div></div>`;
}

function relation(context, kind, id, label, name, icon, caption) {
  const body = `<span class="records-glyph">${context.icon(icon, 19)}</span><span><small>${label}</small><strong>${context.escape(name || emptyValue)}</strong>${caption ? `<small>${caption}</small>` : ''}</span>`;
  return id && context.can(`${kind}:view`) ? `<a class="record-relation" href="#${kind}/${encodeURIComponent(id)}">${body}${context.icon('chevronLeft', 17)}</a>` : `<div class="record-relation">${body}</div>`;
}

function associatedCars(context, title, cars) {
  if (!context.can('cars:view') || !Array.isArray(cars)) return '';
  const content = cars.length ? `<div class="record-related-list">${cars.map((car) => relation(context, 'cars', car.id, 'سيارة', car.name, 'car', car.plate ? valueText(context, car.plate) : '')).join('')}</div>` : empty(context, 'car', 'لا توجد سيارات مرتبطة');
  return detailPanel(context, title, 'car', content);
}

function carDetails(context, record, editable) {
  const owner = record.owner || {};
  const individual = (owner.type || record.owner_type) === 'individual';
  const companyNumbers = [
    owner.cr_number && `السجل التجاري ${valueText(context, owner.cr_number, 'ltr')}`,
    owner.unified_number && `الرقم الموحد ${valueText(context, owner.unified_number, 'ltr')}`,
  ].filter(Boolean).join(' <span aria-hidden="true">·</span> ');
  const ownerLink = relation(context, individual ? 'people' : 'owners', individual ? record.owner_person_id : record.owner_id,
    individual ? 'الشخص المالك' : 'الشركة المالكة', owner.name || record.owner_name,
    individual ? 'user' : 'building', individual ? '' : companyNumbers);
  const driverLink = relation(context, 'people', record.driver_id, 'المستخدم الفعلي',
    record.driver?.name || record.driver_name || 'غير مفوّضة', 'user',
    !record.driver_id && record.driver_label ? 'الاسم الوارد في المصدر' : '');
  const info = [['رقم اللوحة', record.plate], ['الطراز', record.model], ['الرقم التسلسلي', record.serial], ['رقم الهيكل', record.vin]];
  return `<div class="record-detail-grid">${detailPanel(context, 'بيانات السيارة', 'car', `<dl class="record-definitions">${info.map(([label, value]) => definition(context, label, value)).join('')}</dl>`)}${detailPanel(context, 'الملكية والتفويض', 'link', `<div class="record-related-list">${ownerLink}${driverLink}</div>`)}</div>
    ${detailPanel(context, 'مواعيد المستندات', 'calendar', `<div class="record-documents">${vehicleDocuments.map((descriptor) => documentPanel(context, record, descriptor, editable)).join('')}</div>`)}`;
}

function peopleDetails(context, record, editable) {
  const identity = identityDocuments[record.type];
  const data = [definition(context, 'نوع الفرد', typeName(record.type, peopleTypes)), definition(context, 'تاريخ الميلاد', record.birth_date ? context.formatDate(record.birth_date) : ''), definition(context, 'العنوان الوطني', record.address)];
  const contacts = [definition(context, 'الجوال', record.mobile, 'ltr'), definition(context, 'البريد الإلكتروني', record.email, 'ltr')];
  if (context.can('sensitive:view')) data.push(definition(context, personDocumentLabel(record.type), record.doc_number, 'ltr'));
  const banking = context.can('sensitive:view') ? detailPanel(context, 'البيانات البنكية', 'shield', `<dl class="record-definitions">${definition(context, 'رقم الحساب البنكي', record.bank_account, 'ltr')}${definition(context, 'الآيبان', record.iban, 'ltr')}</dl>`) : '';
  return `<div class="record-detail-grid">${detailPanel(context, 'البيانات الشخصية', 'user', `<dl class="record-definitions">${data.join('')}</dl>`)}${detailPanel(context, 'بيانات التواصل', 'phone', `<dl class="record-definitions">${contacts.join('')}</dl>`)}</div>
    ${identity ? detailPanel(context, `متابعة ${identity[1]}`, 'calendar', `<div class="record-documents">${documentPanel(context, record, identity, editable)}</div>`) : ''}${banking}
    ${associatedCars(context, 'السيارات المسجلة باسم الفرد', record.owned_cars)}${associatedCars(context, 'السيارات المفوضة', record.cars)}`;
}

function companyDetails(context, record) {
  const official = [
    definition(context, 'رقم السجل التجاري', record.cr_number, 'ltr'),
    definition(context, 'الرقم الموحد', record.unified_number, 'ltr'),
    definition(context, 'الشكل القانوني', record.legal_form ? typeName(record.legal_form, legalForms) : ''),
    definition(context, 'النشاط', record.activity),
  ];
  const contact = [
    definition(context, 'المدينة', record.city),
    definition(context, 'العنوان', record.address),
    definition(context, 'الهاتف', record.phone, 'ltr'),
    definition(context, 'البريد الإلكتروني', record.email, 'ltr'),
  ];
  return `<div class="record-detail-grid">
    ${detailPanel(context, 'بيانات الشركة', 'building', `<dl class="record-definitions">${official.join('')}</dl>`)}
    ${detailPanel(context, 'العنوان والتواصل', 'phone', `<dl class="record-definitions">${contact.join('')}</dl>`)}
  </div>${associatedCars(context, 'السيارات المسجلة باسم الشركة', record.cars)}
  ${context.can('assets:view') || context.can('assets:edit') ? '<div data-company-assets></div>' : ''}`;
}

async function showCompanyAssets(context, company) {
  const target = context.root.querySelector('[data-company-assets]');
  if (!target) return;
  const companyId = encodeURIComponent(company.id);
  const canEdit = context.can('assets:edit');
  const canView = context.can('assets:view');
  const add = canEdit ? `<a class="button secondary" href="#assets/new/${companyId}">${context.icon('plus', 16)}إضافة أصل عقاري</a>` : '';
  const buttons = (count) => `<div class="company-asset-actions">${canView ? `<a class="button secondary" href="#assets/company/${companyId}">عرض الأصول المملوكة${count === undefined ? '' : ` (${count})`}</a>` : ''}${add}</div>`;
  const title = 'الأصول المملوكة';
  target.innerHTML = detailPanel(context, title, 'property', buttons());
  if (!canView) return;
  try {
    const assets = await context.api(`/api/assets?owner_type=company&owner_company_id=${companyId}`);
    if (!target.isConnected) return;
    const entries = assets.length ? `<div class="record-related-list">${assets.slice(0, 5).map((asset) => relation(context, 'assets', asset.id, 'أصل عقاري', asset.name, 'property', asset.city ? valueText(context, asset.city) : '')).join('')}</div>` : empty(context, 'property', 'لا توجد أصول مسجّلة باسم الشركة');
    target.innerHTML = detailPanel(context, title, 'property', `${entries}${buttons(assets.length)}`);
  } catch (error) {
    if (target.isConnected) target.innerHTML = detailPanel(context, title, 'property', `${empty(context, 'alert', 'تعذّر تحميل الأصول العقارية', error.message)}${buttons()}`);
  }
}

async function showDetail(context, kind, id) {
  const record = await context.api(urlFor(kind, id));
  if (!context.root.isConnected) return;
  const meta = sections[kind];
  const editable = context.can(`${kind}:edit`);
  const caption = kind === 'cars' ? [record.plate, record.model].filter(Boolean).join(' · ')
    : kind === 'people' ? typeName(record.type, peopleTypes) : [record.activity, record.city].filter(Boolean).join(' · ');
  let content;
  if (kind === 'cars') content = carDetails(context, record, editable);
  else if (kind === 'people') content = peopleDetails(context, record, editable);
  else content = companyDetails(context, record);
  const attendance = kind === 'owners' && context.can('attendance:view')
    ? `<a class="button secondary" href="#attendance/${encodeURIComponent(id)}">${context.icon('clock', 17)}الحضور والرواتب</a>` : '';
  const actions = `<div class="record-heading-actions">${reportLink(context, kind, id)}${attendance}${editable ? `<button type="button" class="button primary" data-edit-record>${context.icon('pencil', 17)}تعديل ${meta.singular}</button>` : ''}</div>`;
  context.root.innerHTML = `<div class="record-detail"><a class="record-back" href="#${kind}">${context.icon('chevronRight', 16)}${meta.title}</a>
    <div class="page-heading"><div class="record-detail-heading"><span class="records-glyph">${context.icon(meta.icon, 25)}</span><div><h1>${context.escape(record.name)}</h1>${caption ? `<p><bdi>${context.escape(caption)}</bdi></p>` : ''}</div></div>${actions}</div>
    ${documentTabs(context, kind, id)}${content}${editable ? `<div class="record-delete-area"><button class="record-text-button record-delete" type="button">${context.icon('trash', 17)}حذف ${meta.singular}</button></div>` : ''}</div>`;
  if (kind === 'owners') showCompanyAssets(context, record);
  if (!editable) return true;
  const refresh = () => showDetail(context, kind, id).catch((error) => context.toast(error.message, 'error'));
  context.root.querySelector('[data-edit-record]').addEventListener('click', () => launchForm(context, kind, record, refresh));
  context.root.querySelectorAll('[data-renew]').forEach((button) => button.addEventListener('click', () => launchForm(context, kind, record, refresh, button.dataset.renew)));
  context.root.querySelector('.record-delete').addEventListener('click', () => confirmDelete(context, kind, record));
  return true;
}

function field(context, name, label, config = {}) {
  const { value, choices, type = 'text', required = false, full = false, numeric = false, disabled = false } = config;
  const attributes = `name="${name}" ${required ? 'required' : ''} ${disabled ? 'disabled' : ''} ${numeric ? 'dir="ltr" inputmode="numeric"' : ''}`;
  let control;
  if (choices) control = `<select ${attributes}>${optionsHTML(context, choices, value)}</select>`;
  else if (type === 'textarea') control = `<textarea ${attributes} rows="2">${context.escape(value)}</textarea>`;
  else control = `<input ${attributes} type="${type}" value="${context.escape(value)}" ${['email', 'date', 'tel'].includes(type) ? 'dir="ltr"' : ''} autocomplete="off">`;
  return `<div class="record-field${full ? ' record-field-full' : ''}" data-field="${name}"><label><span class="record-label">${label}</span>${control}</label><span class="record-field-error" hidden></span></div>`;
}

function formGroup(title, content) {
  return `<section class="record-form-group"><h3>${title}</h3><div class="record-form-grid">${content}</div></section>`;
}

function personOptions(options) {
  return options.map((person) => [person.id, person.name]);
}

function buildCarForm(context, record, options) {
  const input = (key, label, config = {}) => field(context, key, label, { value: record[key], ...config });
  const data = input('name', 'اسم السيارة', { required: true }) + input('plate', 'رقم اللوحة', { required: true }) + input('model', 'الطراز', { required: true }) + input('serial', 'الرقم التسلسلي', { required: true }) + input('vin', 'رقم الهيكل', { required: true, full: true });
  const ownerType = record.owner_type || 'company';
  const currentIndividual = ownerType === 'individual' && !record.owner_person_id;
  const companies = options.owners.filter((owner) => owner.type === 'company').map((owner) => [owner.id, owner.name]);
  const people = personOptions(options.people);
  if (currentIndividual) people.unshift([existingIndividualOwner, record.owner_name]);
  const type = input('owner_type', 'نوع المالك', { choices: carOwnerTypes, value: ownerType, required: true });
  const company = input('owner_id', 'الشركة المالكة', { choices: [['', 'اختر الشركة المالكة'], ...companies], required: true });
  const individual = input('owner_person_id', 'الشخص المالك', {
    choices: [['', 'اختر الشخص المالك'], ...people], value: currentIndividual ? existingIndividualOwner : record.owner_person_id, required: true,
  });
  const addCompany = context.can('owners:edit') ? `<button type="button" class="record-text-button" data-add-company>${context.icon('plus', 16)}إضافة شركة</button>` : '';
  const relations = `${type}<div class="record-owner-select" data-car-company-owner>${company}${addCompany}</div>${individual}` +
    input('driver_id', 'المستخدم الفعلي', { choices: [['', record.driver_label ? `المصدر · ${record.driver_label}` : 'غير مفوّضة'], ...personOptions(options.people)] });
  const expiry = vehicleDocuments.map(([key, label]) => input(`${key}_expiry`, `انتهاء ${label}`, { type: 'date', required: !record.id || Boolean(record[`${key}_expiry`]) })).join('');
  return formGroup('بيانات السيارة', data) + formGroup('الملكية والتفويض', relations) + formGroup('تواريخ الانتهاء', expiry);
}

function buildPersonForm(context, record, editing, sensitive) {
  const input = (key, label, config = {}) => field(context, key, label, { value: record[key], ...config });
  const details = input('name', 'الاسم الكامل', { required: true, full: true })
    + input('type', 'نوع الفرد', { choices: [['', 'غير محدد'], ...peopleTypes], value: record.type ?? '', disabled: editing && !sensitive })
    + input('birth_date', 'تاريخ الميلاد', { type: 'date' })
    + input('national_id_expiry', 'تاريخ انتهاء الهوية الوطنية', { type: 'date' })
    + input('residency_expiry', 'تاريخ انتهاء الإقامة', { type: 'date' })
    + input('address', 'العنوان الوطني', { type: 'textarea', full: true });
  const identity = sensitive || !editing ? input('doc_number', personDocumentLabel(record.type), { numeric: true }) : '';
  const contact = input('mobile', 'الجوال السعودي', { numeric: true }) + input('email', 'البريد الإلكتروني', { type: 'email' });
  const bank = sensitive || !editing ? formGroup('البيانات البنكية', input('bank_account', 'رقم الحساب البنكي', { numeric: true }) + input('iban', 'الآيبان')) : '';
  return formGroup('البيانات الشخصية', details + identity) + formGroup('بيانات التواصل', contact) + bank;
}

function buildCompanyForm(context, record) {
  const input = (key, label, config = {}) => field(context, key, label, { value: record[key], ...config });
  const official = input('name', 'اسم الشركة', { required: true, full: true })
    + input('cr_number', 'رقم السجل التجاري', { numeric: true, required: !record.id || Boolean(record.cr_number) })
    + input('unified_number', 'الرقم الموحد', { numeric: true, required: !record.id || Boolean(record.unified_number) })
    + input('legal_form', 'الشكل القانوني', { choices: [['', 'غير محدد'], ...legalForms] })
    + input('activity', 'النشاط');
  const contact = input('city', 'المدينة') + input('phone', 'الهاتف', { type: 'tel' })
    + input('address', 'العنوان', { type: 'textarea', full: true })
    + input('email', 'البريد الإلكتروني', { type: 'email', full: true });
  return formGroup('بيانات الشركة', official) + formGroup('العنوان والتواصل', contact);
}

function showField(form, name, visible, required = false) {
  const wrapper = form.querySelector(`[data-field="${name}"]`);
  if (!wrapper) return;
  wrapper.hidden = !visible;
  const control = wrapper.querySelector('input, select, textarea');
  control.disabled = !visible;
  control.required = visible && required;
}

function synchronizeCarOwner(form) {
  const type = form.elements.namedItem('owner_type');
  const company = form.querySelector('[data-car-company-owner]');
  const update = () => {
    const individual = type.value === 'individual';
    company.hidden = individual;
    showField(form, 'owner_id', !individual, true);
    showField(form, 'owner_person_id', individual, true);
  };
  type.addEventListener('change', update);
  update();
}

function synchronizePersonFields(form) {
  const type = form.elements.namedItem('type');
  const update = () => {
    showField(form, 'national_id_expiry', type.value === 'saudi');
    showField(form, 'residency_expiry', type.value === 'expat');
    const documentLabel = form.querySelector('[data-field="doc_number"] .record-label');
    if (documentLabel) documentLabel.textContent = personDocumentLabel(type.value);
  };
  type.addEventListener('change', update);
  update();
}

function formErrors(form, error) {
  for (const fieldError of form.querySelectorAll('.record-field-error')) {
    fieldError.hidden = true;
    fieldError.textContent = '';
  }
  for (const control of form.querySelectorAll('[aria-invalid]')) {
    control.removeAttribute('aria-invalid');
    control.removeAttribute('aria-describedby');
  }
  const banner = form.querySelector('.record-form-error');
  banner.hidden = !error;
  banner.textContent = error?.message || '';
  if (!error) return;
  let first;
  for (const [name, message] of Object.entries(error.fields || {})) {
    const control = form.elements.namedItem(name);
    if (!control || control.disabled) continue;
    const wrapper = control.closest('.record-field');
    const fieldError = wrapper.querySelector('.record-field-error');
    if (!fieldError.id) fieldError.id = `field-error-${name}-${Math.random().toString(36).slice(2)}`;
    fieldError.textContent = message;
    fieldError.hidden = false;
    control.setAttribute('aria-invalid', 'true');
    control.setAttribute('aria-describedby', fieldError.id);
    first ||= control;
  }
  first?.focus();
}

async function launchForm(context, kind, existing, onSuccess, focusName) {
  let options = { owners: [], people: [] };
  try {
    if (kind === 'cars') options = await context.api('/api/options');
  } catch (error) {
    context.toast(error.message, 'error');
    return null;
  }
  if (!context.root.isConnected) return null;
  const meta = sections[kind];
  const record = existing || {};
  const editing = Boolean(existing);
  const sensitive = context.can('sensitive:view');
  let fields;
  if (kind === 'cars') fields = buildCarForm(context, record, options);
  else if (kind === 'people') fields = buildPersonForm(context, record, editing, sensitive);
  else fields = buildCompanyForm(context, record);
  const node = context.dialog(editing ? `تعديل ${meta.singular}` : meta.add, `<form class="record-form" novalidate>${fields}<div role="alert" class="form-error record-form-error" hidden></div><div class="record-form-actions"><button type="submit" class="button primary">${context.icon('check', 18)}حفظ ${editing ? 'التعديلات' : meta.singular}</button><button type="button" class="button secondary" data-cancel>إلغاء</button></div></form>`);
  node.classList.add('records-dialog');
  const form = node.querySelector('form');
  const submit = form.querySelector('[type="submit"]');
  const cancel = form.querySelector('[data-cancel]');
  let saving = false;
  if (kind === 'people') synchronizePersonFields(form);
  if (kind === 'cars') synchronizeCarOwner(form);
  form.elements.namedItem(focusName || 'name')?.focus();
  if (focusName) form.elements.namedItem(focusName)?.scrollIntoView({ block: 'center' });
  cancel.addEventListener('click', () => context.closeDialog(node));
  node.addEventListener('cancel', (event) => { if (saving) event.preventDefault(); });
  form.querySelector('[data-add-company]')?.addEventListener('click', async () => {
    await launchForm(context, 'owners', null, (company) => {
      if (!node.open) return;
      const option = new Option(company.name, company.id, true, true);
      form.elements.owner_id.add(option);
      form.elements.owner_id.value = company.id;
      form.elements.owner_id.focus();
    });
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (saving) return;
    formErrors(form, null);
    const body = Object.fromEntries(new FormData(form));
    if (kind === 'cars') {
      const individual = body.owner_type === 'individual';
      const ownerField = individual ? 'owner_person_id' : 'owner_id';
      if (!body[ownerField]) {
        formErrors(form, { message: 'حدّد مالك السيارة.', fields: {
          [ownerField]: individual ? 'اختر الشخص المالك.' : 'اختر الشركة المالكة.',
        } });
        return;
      }
      if (body.owner_person_id === existingIndividualOwner) {
        body.owner_id = record.owner_id;
        delete body.owner_person_id;
      }
      delete body.owner_type;
    }
    if (kind === 'owners' && editing) {
      for (const key of ['cr_number', 'unified_number']) {
        if (!record[key] && !body[key].trim()) delete body[key];
      }
    }
    saving = true;
    submit.disabled = true;
    cancel.disabled = true;
    try {
      const saved = await context.api(urlFor(kind, record.id), { method: editing ? 'PATCH' : 'POST', body });
      context.closeDialog(node);
      context.toast(editing ? 'تم حفظ التعديلات' : 'تمت إضافة السجل');
      if (onSuccess) onSuccess(saved);
      else if (context.root.isConnected) context.go(context.can(`${kind}:view`) ? `${kind}/${saved.id}` : kind);
    } catch (error) {
      if (node.open) formErrors(form, error);
      else context.toast(error.message, 'error');
    } finally {
      saving = false;
      submit.disabled = false;
      cancel.disabled = false;
    }
  });
  return node;
}

function confirmDelete(context, kind, record) {
  const meta = sections[kind];
  const node = context.dialog(`حذف ${meta.singular}`, `<form class="record-delete-form"><p>سيُنقل سجل <strong>${context.escape(record.name)}</strong> إلى سلة المحذوفات.</p><div role="alert" class="form-error" hidden></div><div class="record-form-actions"><button type="button" class="button secondary" data-cancel autofocus>إلغاء</button><button type="submit" class="button danger">${context.icon('trash', 17)}حذف السجل</button></div></form>`);
  const form = node.querySelector('form');
  form.querySelector('[data-cancel]').addEventListener('click', () => context.closeDialog(node));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await context.api(urlFor(kind, record.id), { method: 'DELETE' });
      context.closeDialog(node);
      context.toast('تم النقل إلى سلة المحذوفات.');
      context.go(kind);
    } catch (error) {
      const banner = form.querySelector('[role="alert"]');
      banner.hidden = false;
      banner.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
}

function recordCompanyVisit(context, kind, id) {
  if (kind !== 'owners' || !context.user || !context.root.isConnected) return;
  const previous = companyVisitRequests.get(context.user);
  if (previous?.id === id) return;
  const visit = async () => {
    if (context.isAccountCurrent?.() === false) return;
    try {
      await context.api(`${urlFor(kind, id)}/visit`, { method: 'POST', signal: AbortSignal.timeout(3000) });
    } catch { /* The record remains open if recency cannot be saved. */ }
  };
  const pending = { id, promise: previous ? previous.promise.then(visit) : visit() };
  companyVisitRequests.set(context.user, pending);
  void pending.promise.then(() => {
    if (companyVisitRequests.get(context.user) === pending) companyVisitRequests.delete(context.user);
  });
}

export async function renderRecords(context, kind, id, mode, documentId) {
  if (id && id !== 'new' && mode === 'documents') {
    if (await renderRecordDocuments(context, kind, id, documentId)) recordCompanyVisit(context, kind, id);
    return;
  }
  const meta = sections[kind];
  if (!context.can(`${kind}:view`) && (!context.can(`${kind}:edit`) || (id && id !== 'new'))) {
    context.root.innerHTML = `<div class="panel">${empty(context, 'shield', 'هذا القسم مقيد', `حسابك لا يملك صلاحية عرض ${meta.title}.`)}</div>`;
    return;
  }
  if (id && id !== 'new') {
    if (await showDetail(context, kind, id)) recordCompanyVisit(context, kind, id);
  } else await showList(context, kind, id === 'new');
}
