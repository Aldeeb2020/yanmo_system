const documentKinds = [
  ['assets', 'مستندات العقارات', ['assets:view']],
  ['owners', 'وثائق الشركات', ['owners:view', 'company_docs:view']],
  ['cars', 'وثائق السيارات', ['cars:view', 'record_docs:view']],
  ['people', 'وثائق الأفراد', ['people:view', 'record_docs:view', 'sensitive:view']],
];

const trashKinds = [
  ['archive_files', 'ملف أرشيف'], ['archive_documents', 'مستند أرشيف'],
  ['cars', 'سيارة'], ['people', 'فرد'], ['owners', 'شركة'], ['assets', 'أصل عقاري'], ['users', 'حساب'],
  ['asset_documents', 'مستند عقاري'], ['company_documents', 'مستند شركة'], ['record_documents', 'مستند سيارة أو فرد'],
  ['attachments', 'مرفق'], ['attendance_employees', 'ملف حضور موظف'], ['attendance_terms', 'شروط الراتب والدوام'],
  ['attendance_days', 'سجل حضور يومي'], ['attendance_company_settings', 'إعدادات حضور الشركة'],
];

const expiryStatuses = [
  ['valid', 'ساري'], ['soon', 'ينتهي قريبًا'], ['today', 'ينتهي اليوم'], ['expired', 'منتهي'], ['missing', 'دون موعد مسجّل'],
];

const workflowStatusOptions = {
  path: '/api/cases/options',
  loading: 'جارٍ تحميل الحالات…',
  failure: 'تعذّر تحميل الحالات',
  values: ({ statuses }) => [['', 'كل الحالات'], ...statuses, ['archived', 'مؤرشفة']],
};

const assetOwnerFields = { company: 'owner_company_id', person: 'owner_person_id' };

function assetOwnerOptions(group, all) {
  return {
    path: '/api/assets/owner-filters',
    loading: 'جارٍ تحميل المالكين…',
    failure: 'تعذّر تحميل المالكين',
    values: (options) => [['', all], ...options[group].map(({ id, name }) => [id, name])],
  };
}

function filterOptions(source) {
  if (typeof source === 'string') return {
    path: source,
    loading: 'جارٍ تحميل الشركات…',
    failure: 'تعذّر تحميل الشركات',
    values: (companies) => [['', 'كل الشركات'], ...companies.map(({ id, name }) => [id, name])],
  };
  return Array.isArray(source) ? null : source;
}

const sections = {
  all: { label: 'كل الأقسام', icon: 'grid', placeholder: 'اسم سجل أو مستند، رقم مرجعي، أو رقم لوحة' },
  cases: {
    label: 'المعاملات', icon: 'workflow', permissions: ['cases:view'], placeholder: 'عنوان المعاملة، رقمها المرجعي، أو اسم المرحلة',
    fields: [
      ['name', 'عنوان المعاملة'], ['reference_number', 'الرقم المرجعي'], ['company', 'الشركة'],
      ['owner', 'المسؤول عن المعاملة'], ['department', 'الجهة أو الإدارة'], ['stage', 'اسم المرحلة'],
      ['assignee', 'المسؤول عن المرحلة'], ['filename', 'اسم مرفق المرحلة'],
    ],
    filters: [
      ['status', 'حالة المعاملة', workflowStatusOptions],
      ['priority', 'الأولوية', [['urgent', 'عاجلة'], ['high', 'عالية'], ['normal', 'عادية'], ['low', 'منخفضة']]],
      ['company_id', 'الشركة', '/api/cases/companies'],
    ],
  },
  archive: {
    label: 'الأرشيف', icon: 'archive', permissions: ['archive:view'], placeholder: 'بيان الملف أو رقمه مثل \u20662_49\u2069 أو ملاحظة',
    fields: [
      ['name', 'البيان'], ['code', 'رقم الأرشيف'], ['cabinet_no', 'رقم الدولاب'], ['file_no', 'رقم الملف'], ['notes', 'الملاحظات'],
    ],
  },
  utilities: {
    label: 'الفواتير والعدادات', icon: 'meter', permissions: ['utilities:view'],
    placeholder: 'رقم العداد أو الحساب الحالي أو السابق أو اسم المنشأة',
    fields: [
      ['meter_number', 'رقم العداد أو الخدمة'], ['account_number', 'رقم الحساب الحالي أو السابق'],
      ['facility', 'المنشأة'], ['company', 'الشركة'], ['provider', 'مقدم الخدمة'],
    ],
    filters: [['service', 'الخدمة', [['electricity', 'الكهرباء'], ['water', 'المياه'], ['internet', 'الإنترنت']]]],
  },
  owners: {
    label: 'الشركات', icon: 'building', permissions: ['owners:view'], placeholder: 'اسم الشركة، السجل التجاري، أو الرقم الموحد',
    fields: [['name', 'اسم الشركة'], ['cr_number', 'رقم السجل التجاري'], ['unified_number', 'الرقم الموحد'], ['city', 'المدينة'], ['activity', 'النشاط']],
  },
  assets: {
    label: 'العقارات', icon: 'property', permissions: ['assets:view'], placeholder: 'اسم العقار، المالك، المدينة، أو رقم الصك',
    fields: [
      ['name', 'اسم العقار'], ['owner', 'اسم المالك'], ['location', 'الموقع'],
      ['deed_number', 'رقم الصك'], ['registry_number', 'رقم التسجيل العيني'], ['parcel_number', 'رقم القطعة'], ['plan_number', 'رقم المخطط'],
    ],
    filters: [
      ['owner_type', 'نوع المالك', [['company', 'شركة'], ['person', 'فرد']]],
      [assetOwnerFields.company, 'الشركة المالكة', assetOwnerOptions('companies', 'كل الشركات المالكة')],
      [assetOwnerFields.person, 'الفرد المالك', assetOwnerOptions('people', 'كل الأفراد المالكين')],
      ['property_type', 'نوع العقار', [['land', 'أرض'], ['building', 'مبنى'], ['unit', 'وحدة']]],
      ['state', 'الحالة', [['active', 'نشط'], ['sold', 'مباع'], ['archived', 'مؤرشف']]],
    ],
  },
  cars: {
    label: 'السيارات', icon: 'car', permissions: ['cars:view'], placeholder: 'اسم السيارة، رقم اللوحة، أو رقم الهيكل',
    fields: [
      ['name', 'اسم السيارة'], ['plate', 'رقم اللوحة'], ['model', 'الموديل'], ['serial', 'الرقم التسلسلي'],
      ['vin', 'رقم الهيكل'], ['owner', 'اسم المالك'], ['driver', 'اسم المستخدم الفعلي'],
    ],
    filters: [
      ['owner_type', 'نوع المالك', [['company', 'شركة'], ['individual', 'فرد']]],
      ['insurance_status', 'حالة التأمين', expiryStatuses], ['inspection_status', 'حالة الفحص الدوري', expiryStatuses],
      ['registration_status', 'حالة الاستمارة', expiryStatuses],
    ],
  },
  people: {
    label: 'الأفراد', icon: 'users', permissions: ['people:view'], placeholder: 'اسم الفرد، الجوال، أو البريد الإلكتروني',
    fields: [['name', 'اسم الفرد'], ['mobile', 'الجوال'], ['email', 'البريد الإلكتروني'], ['doc_number', 'رقم الهوية أو الإقامة', ['sensitive:view']]],
    filters: [['type', 'نوع الفرد', [['saudi', 'سعودي'], ['expat', 'غير سعودي']]], ['identity_status', 'حالة الهوية أو الإقامة', expiryStatuses]],
  },
  documents: {
    label: 'المستندات', icon: 'file', placeholder: 'اسم المستند، الرقم المرجعي، أو اسم المرفق',
    fields: [['name', 'اسم المستند'], ['reference_number', 'الرقم المرجعي'], ['authority', 'الجهة المصدرة'], ['record', 'السجل المرتبط'], ['filename', 'اسم المرفق']],
    filters: [
      ['document_kind', 'مجموعة المستندات', documentKinds],
      ['status', 'حالة المستند', [...expiryStatuses, ['archived', 'مؤرشف']]],
    ],
  },
  attendance: {
    label: 'الحضور والرواتب', icon: 'clock', permissions: ['owners:view', 'attendance:view'], placeholder: 'اسم الموظف، رقمه الوظيفي، أو اسم الشركة',
    fields: [['name', 'اسم الموظف'], ['employee_code', 'الرقم الوظيفي'], ['company', 'اسم الشركة']],
    filters: [['company_id', 'الشركة', '/api/owners']],
  },
  users: {
    label: 'الحسابات', icon: 'shield', permissions: ['users:admin'], placeholder: 'اسم المستخدم أو اسم تسجيل الدخول',
    fields: [['name', 'اسم المستخدم'], ['login', 'اسم تسجيل الدخول']],
    filters: [['active', 'حالة الحساب', [['1', 'مفعّل'], ['0', 'موقوف']]]],
  },
  audit: {
    label: 'سجل العمليات', icon: 'history', permissions: ['users:admin'], placeholder: 'اسم منفّذ العملية أو نوع السجل',
    fields: [['actor', 'منفّذ العملية'], ['kind', 'نوع السجل']],
    filters: [['event_type', 'نوع العملية', [['create', 'إضافة'], ['update', 'تعديل'], ['delete', 'حذف'], ['import', 'استيراد حضور'], ['archive_import', 'استيراد الأرشيف'], ['restore', 'استرجاع'], ['login', 'تسجيل دخول'], ['logout', 'تسجيل خروج'], ['rejected', 'رفض طلب'], ['export_pdf', 'تصدير PDF'], ['export_xlsx', 'تصدير Excel'], ['backup', 'نسخ احتياطي']]]],
  },
  trash: {
    label: 'سلة المحذوفات', icon: 'trash', permissions: ['users:admin'], placeholder: 'اسم السجل المحذوف أو اسم منفّذ الحذف',
    fields: [['title', 'اسم السجل'], ['actor', 'منفّذ الحذف'], ['kind', 'نوع السجل']],
    filters: [['kind', 'نوع السجل', trashKinds]],
  },
};

const searchStates = new WeakMap();
const pageSize = 15;
const number = new Intl.NumberFormat('ar-SA-u-nu-latn');

function hasPermissions(context, permissions = []) {
  return permissions.every(context.can);
}

function visibleChoices(context, options) {
  return options.filter(([, , permissions]) => hasPermissions(context, permissions));
}

function optionsHTML(context, options, selection) {
  return options.map(([key, label]) => `<option value="${context.escape(key)}"${key === selection ? ' selected' : ''}>${context.escape(label)}</option>`).join('');
}

function searchState(context, available) {
  let state = searchStates.get(context.user);
  if (!state) {
    state = { section: 'all', query: '', filters: {}, offset: 0, browseAll: false };
    searchStates.set(context.user, state);
  }
  if (!available.includes(state.section)) state.section = 'all';
  return state;
}

function emptySearch(context, title, message, iconName = 'search') {
  return `<div class="workspace-search-empty"><span class="workspace-search-empty-icon">${context.icon(iconName, 24)}</span><div><strong>${context.escape(title)}</strong><p>${context.escape(message)}</p></div></div>`;
}

function resultHTML(context, result) {
  const section = sections[result.section];
  if (!section || !result.href?.startsWith('#')) return '';
  const details = result.details?.filter((detail) => detail && detail !== result.title && detail !== result.subtitle) || [];
  return `<li><a class="workspace-search-result" href="${context.escape(result.href)}">
    <span class="workspace-search-result-icon">${context.icon(section.icon, 21)}</span>
    <span class="workspace-search-result-content"><strong><bdi>${context.escape(result.title)}</bdi></strong>
      ${result.subtitle ? `<span class="workspace-search-subtitle"><bdi>${context.escape(result.subtitle)}</bdi></span>` : ''}
      ${details.length ? `<span class="workspace-search-details">${details.map((detail) => `<bdi>${context.escape(detail)}</bdi>`).join('')}</span>` : ''}</span>
    <span class="workspace-search-result-end"><span>${section.label}</span>${context.icon('chevronLeft', 18)}</span>
  </a></li>`;
}

export function renderSearch(context) {
  const allowedDocuments = visibleChoices(context, documentKinds);
  const available = Object.keys(sections).filter((scope) => scope === 'documents'
    ? allowedDocuments.length : hasPermissions(context, sections[scope].permissions));
  const { root, icon, escape } = context;
  const state = searchState(context, available);
  const canSearch = available.length > 1;

  root.innerHTML = `<section class="workspace-search" aria-labelledby="workspace-search-title">
    ${context.featureHeading(
      'البحث في النظام',
      canSearch ? 'ابحث في كل الأقسام أو اختر قسمًا للبحث في بياناته.' : 'الأقسام المتاحة للبحث تعتمد على صلاحيات حسابك.',
      '', ['file', 'search', 'filter'], { id: 'workspace-search-title' },
    )}
    ${canSearch ? `<form class="panel workspace-search-form" role="search" aria-label="البحث">
      <div class="workspace-search-bar"><label for="workspace-search-query">${icon('search', 22)}<span class="record-visually-hidden">عبارة البحث</span></label>
        <input type="search" id="workspace-search-query" name="q" dir="auto" autocomplete="off" maxlength="160" value="${escape(state.query)}">
        <button type="button" class="workspace-search-clear icon-button" data-clear aria-label="مسح عبارة البحث" ${state.query ? '' : 'hidden'}>${icon('close', 18)}</button>
        <button type="submit" class="button primary workspace-search-submit">بحث</button></div>
      <div class="workspace-search-scopes" role="group" aria-label="اختيار قسم البحث">
        ${available.map((scope) => `<button type="button" data-scope="${scope}" aria-pressed="${scope === state.section}">${icon(sections[scope].icon, 17)}${sections[scope].label}</button>`).join('')}
      </div>
      <div class="workspace-search-filter-area" data-filter-area hidden>
        <div class="workspace-search-filter-heading"><span>${icon('filter', 19)}خيارات البحث</span><button type="button" class="record-text-button" data-reset hidden>مسح الفلاتر</button></div>
        <div class="workspace-search-filters" data-filters></div>
      </div>
    </form>` : ''}
    <div class="workspace-search-results" data-search-results>${canSearch ? '' : emptySearch(context, 'البحث مقيّد', 'لا توجد أقسام متاحة للبحث لحسابك.', 'shield')}</div>
    <p class="record-visually-hidden" role="status" data-search-announcement></p>
  </section>`;
  if (!canSearch) return;

  const form = root.querySelector('form');
  const input = form.elements.q;
  const clear = form.querySelector('[data-clear]');
  const reset = form.querySelector('[data-reset]');
  const filterArea = form.querySelector('[data-filter-area]');
  const filters = form.querySelector('[data-filters]');
  const announcement = root.querySelector('[data-search-announcement]');
  const results = root.querySelector('[data-search-results]');
  const remoteOptions = new Map();
  let timer;
  let request;

  function syncAssetOwnerFilters(selected) {
    for (const [type, key] of Object.entries(assetOwnerFields)) {
      const control = form.elements[key];
      const visible = selected.owner_type === type;
      control.closest('label').hidden = !visible;
      if (!visible) {
        delete selected[key];
        control.value = '';
      }
    }
  }

  function activateScope() {
    const scope = state.section;
    const section = sections[scope];
    input.placeholder = section.placeholder;
    for (const button of form.querySelectorAll('[data-scope]')) button.setAttribute('aria-pressed', String(button.dataset.scope === scope));

    filterArea.hidden = !section.fields;
    const selected = state.filters[scope] || {};
    if (!section.fields) {
      reset.hidden = true;
      filters.innerHTML = '';
      return;
    }

    const controls = [['field', 'البحث حسب', section.fields], ...(section.filters || [])]
      .map(([key, label, choices]) => ({ key, label, choices, remote: filterOptions(choices) }));
    filters.innerHTML = controls.map(({ key, label, choices, remote }) => {
      const fallback = key === 'field' ? 'كل الحقول' : 'الكل';
      const values = remote ? [['', remote.loading]] : [['', fallback], ...visibleChoices(context, choices)];
      return `<label><span>${label}</span><select name="${key}"${remote ? ' disabled' : ''}>${optionsHTML(context, values, selected[key])}</select></label>`;
    }).join('');
    if (scope === 'assets') syncAssetOwnerFilters(selected);
    reset.hidden = !Object.values(selected).some(Boolean);

    for (const { key, remote } of controls) {
      if (!remote) continue;
      if (!remoteOptions.has(remote.path)) {
        remoteOptions.set(remote.path, context.api(remote.path).catch(() => {
          remoteOptions.delete(remote.path);
          return null;
        }));
      }
      const control = form.elements[key];
      remoteOptions.get(remote.path).then((data) => {
        if (!control.isConnected) return;
        if (!data) {
          control.options[0].textContent = remote.failure;
          return;
        }
        control.innerHTML = optionsHTML(context, remote.values(data), selected[key]);
        control.disabled = false;
      });
    }
  }

  function displayResults(data, term, afterPaging) {
    const { total, has_more: hasMore } = data;
    const matching = data.results.map((result) => resultHTML(context, result)).join('');
    announcement.textContent = `عدد نتائج البحث ${number.format(total)}`;
    const first = state.offset + 1;
    const last = state.offset + data.results.length;
    const previous = state.offset > 0;
    const pagination = previous || hasMore ? `<nav class="workspace-search-pagination" aria-label="صفحات نتائج البحث">
      <button type="button" class="button secondary" data-page="previous" ${previous ? '' : 'disabled'}>${icon('chevronRight', 16)}السابق</button>
      <span>${number.format(first)}–${number.format(last)} من ${number.format(total)}</span>
      <button type="button" class="button secondary" data-page="next" ${hasMore ? '' : 'disabled'}>التالي${icon('chevronLeft', 16)}</button></nav>` : '';
    results.innerHTML = `<div class="workspace-search-results-heading"><div><h2 tabindex="-1">نتائج البحث</h2>
      <p>${term ? `عن <bdi>${escape(term)}</bdi> في ` : ''}${sections[state.section].label}</p></div>
      <span aria-hidden="true" class="workspace-search-result-count">${number.format(total)} نتيجة</span></div>
      ${matching ? `<ul class="workspace-search-results-list">${matching}</ul>${pagination}` : emptySearch(context, 'لا توجد نتائج مطابقة', 'جرّب عبارة مختلفة أو وسّع نطاق البحث.')}`;
    if (afterPaging) results.querySelector('h2').focus();
  }

  async function runSearch({ afterPaging = false } = {}) {
    clearTimeout(timer);
    request?.abort();
    if (!root.isConnected) return;
    const term = state.query.trim();
    if (state.section === 'all' && !term && !state.browseAll) {
      results.setAttribute('aria-busy', 'false');
      announcement.textContent = '';
      results.innerHTML = emptySearch(context, 'ابدأ البحث', 'اكتب كلمة للبحث أو اختر قسمًا لتصفّح سجلاته.');
      return;
    }

    const current = new AbortController();
    request = current;
    const query = new URLSearchParams({ section: state.section, q: term, limit: pageSize, offset: state.offset });
    for (const [key, value] of Object.entries(state.filters[state.section] || {})) if (value) query.set(key, value);
    results.setAttribute('aria-busy', 'true');
    results.innerHTML = '<div class="loading-block"><span class="loader"></span>جارٍ البحث…</div>';
    announcement.textContent = 'جارٍ البحث';
    try {
      const data = await context.api(`/api/search?${query}`, { signal: current.signal });
      if (!root.isConnected || current.signal.aborted) return;
      if (state.offset && state.offset >= data.total) {
        state.offset = Math.max(0, (Math.ceil(data.total / pageSize) - 1) * pageSize);
        await runSearch({ afterPaging });
        return;
      }
      displayResults(data, term, afterPaging);
    } catch (error) {
      if (!root.isConnected || current.signal.aborted) return;
      announcement.textContent = 'تعذّر البحث';
      results.innerHTML = emptySearch(context, 'تعذّر البحث', error.message, 'alert');
    } finally {
      if (request === current && !current.signal.aborted) results.setAttribute('aria-busy', 'false');
    }
  }

  const queueSearch = () => {
    clearTimeout(timer);
    request?.abort();
    state.query = input.value;
    state.browseAll = false;
    clear.hidden = !state.query;
    state.offset = 0;
    timer = setTimeout(runSearch, 250);
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    state.query = input.value;
    state.offset = 0;
    state.browseAll = state.section === 'all' && !state.query.trim();
    runSearch();
  });
  form.addEventListener('click', (event) => {
    const scope = event.target.closest('[data-scope]')?.dataset.scope;
    if (!scope || scope === state.section) return;
    state.section = scope;
    state.offset = 0;
    state.browseAll = false;
    activateScope();
    runSearch();
  });
  filters.addEventListener('change', (event) => {
    const { name, value } = event.target;
    const current = state.filters[state.section] ||= {};
    current[name] = value;
    if (state.section === 'assets' && name === 'owner_type') syncAssetOwnerFilters(current);
    reset.hidden = !Object.values(current).some(Boolean);
    state.offset = 0;
    runSearch();
  });
  input.addEventListener('input', (event) => { if (!event.isComposing) queueSearch(); });
  input.addEventListener('compositionend', queueSearch);
  clear.addEventListener('click', () => {
    input.value = '';
    state.query = '';
    state.offset = 0;
    state.browseAll = false;
    clear.hidden = true;
    input.focus();
    runSearch();
  });
  reset.addEventListener('click', () => {
    delete state.filters[state.section];
    state.offset = 0;
    activateScope();
    filters.querySelector('select').focus();
    runSearch();
  });
  results.addEventListener('click', (event) => {
    const page = event.target.closest('[data-page]');
    if (!page || page.disabled) return;
    state.offset += page.dataset.page === 'next' ? pageSize : -pageSize;
    runSearch({ afterPaging: true });
  });
  activateScope();
  runSearch();
}
