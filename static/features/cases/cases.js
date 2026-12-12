import { maxAttachmentBytes, maxAttachmentMiB } from '/attachment-limits.js';

const stageStatuses = {
  pending: ['بانتظار البدء', 'clock'],
  in_progress: ['قيد التنفيذ', 'clock'],
  blocked: ['متعثرة', 'alert'],
  completed: ['مكتملة', 'check'],
};
const priorities = { low: 'منخفضة', normal: 'عادية', high: 'عالية', urgent: 'عاجلة' };
const metrics = [
  ['open', 'المفتوحة', 'file'], ['in_progress', 'قيد التنفيذ', 'clock'],
  ['overdue', 'المتأخرة', 'calendar'], ['completed', 'المكتملة', 'check'],
];
const fileMimes = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const historyLabels = {
  case_created: 'أضاف المعاملة', case_updated: 'عدّل بيانات المعاملة', case_archived: 'أرشف المعاملة',
  case_reopened: 'أعاد فتح المعاملة', case_status_changed: 'حدّث حالة المعاملة', case_transferred: 'نقل المعاملة',
  stage_created: 'أضاف مرحلة', stage_updated: 'عدّل المرحلة',
  stage_moved: 'غيّر ترتيب المرحلة', stage_status_changed: 'حدّث حالة المرحلة', stage_deleted: 'حذف المرحلة',
  file_added: 'أرفق ملفًا', file_renamed: 'غيّر اسم الملف', file_deleted: 'حذف ملفًا',
};
const navigationState = new WeakMap();
const pageSize = 12;
const digits = new Intl.NumberFormat('ar-SA-u-nu-latn');
const eventDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh',
});
const dateInRiyadh = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', year: 'numeric', month: '2-digit', day: '2-digit' });
const arabicPlural = new Intl.PluralRules('ar');
const countForms = {
  case: ['معاملة واحدة', 'معاملتان', 'معاملات', 'معاملة'],
  stage: ['مرحلة واحدة', 'مرحلتان', 'مراحل', 'مرحلة'],
  file: ['ملف واحد', 'ملفان', 'ملفات', 'ملفًا'],
  event: ['عملية واحدة', 'عمليتان', 'عمليات', 'عملية'],
};

const asCount = (value) => digits.format(value || 0);
const priorityOptions = Object.entries(priorities);
const stageOptions = Object.entries(stageStatuses).map(([key, [name]]) => [key, name]);

function counted(value, key) {
  const [one, two, few, many] = countForms[key];
  const category = arabicPlural.select(value);
  if (category === 'one') return one;
  if (category === 'two') return two;
  return `${asCount(value)} ${category === 'few' ? few : many}`;
}

function casePath(id, stageId, fileId) {
  let path = '/api/cases';
  if (id) path += `/${encodeURIComponent(id)}`;
  if (stageId) path += `/stages/${encodeURIComponent(stageId)}`;
  if (fileId) path += `/files/${encodeURIComponent(fileId)}`;
  return path;
}

function caseRoute(id, stageId) {
  return ['cases', id, stageId].filter(Boolean).map(encodeURIComponent).join('/');
}

function nameOption(context, entries, selected) {
  const { escape } = context;
  return entries.map(([value, name]) => `<option value="${escape(value)}"${value === selected ? ' selected' : ''}>${escape(name)}</option>`).join('');
}

function companyOptions(companies) {
  return companies.map(({ id, name }) => [id, name]);
}

function userOptions(users) {
  return users.map(({ id, name, login }) => [id, name && login && name !== login ? `${name} · ${login}` : name || login]);
}

function action(context, label, symbol, key, style = 'secondary') {
  return `<button type="button" class="button ${style}" data-case-action="${key}">${context.icon(symbol, 17)}${label}</button>`;
}

function statusBadge(context, state, name, symbol) {
  return `<span class="cases-status cases-${state}">${context.icon(symbol, 14)}<span>${context.escape(name)}</span></span>`;
}

function stageStatus(context, status) {
  const state = Object.hasOwn(stageStatuses, status) ? status : 'pending';
  const [name, symbol] = stageStatuses[state];
  return statusBadge(context, state, name, symbol);
}

function workflowLabel(statuses, status) {
  return statuses.find(([key]) => key === status)?.[1];
}

function workflowStatus(context, statuses, status) {
  if (status === 'archived') return statusBadge(context, 'archived', 'مؤرشفة', 'archive');
  const state = Object.hasOwn(stageStatuses, status) ? status : 'pending';
  const [fallback, symbol] = stageStatuses[state];
  return statusBadge(context, state, workflowLabel(statuses, status) || fallback, symbol);
}

function recordStatus(context, statuses, record) {
  const retained = record.workflow_status || record.derived_status;
  return workflowStatus(context, statuses, record.status) +
    (record.archived && retained ? workflowStatus(context, statuses, retained) : '');
}

function priorityBadge(priority) {
  const level = Object.hasOwn(priorities, priority) ? priority : 'normal';
  return `<span class="cases-priority cases-priority-${level}">أولوية ${priorities[level]}</span>`;
}

function caseEmpty(context, symbol, title, detail, button = '') {
  return `<div class="cases-empty">
    <span class="cases-empty-icon">${context.icon(symbol, 25)}</span>
    <div><strong>${title}</strong><p>${detail}</p></div>${button}
  </div>`;
}

function progress(record, showCount = true) {
  const done = Number(record.completed_stages) || 0;
  const max = Number(record.total_stages) || 0;
  return `<div class="cases-progress">
    <progress max="${max || 1}" value="${done}" aria-label="تقدم المعاملة"></progress>
    ${showCount ? `<span><bdi>${asCount(done)} / ${asCount(max)}</bdi></span>` : ''}
  </div>`;
}

function loading(message) {
  return `<div class="loading-block" role="status"><span class="loader"></span>${message}</div>`;
}

function deadline(context, value, overdue) {
  if (!value) return '<span class="cases-muted">بلا موعد</span>';
  return `<span class="cases-deadline${overdue ? ' cases-late' : ''}">${context.icon('calendar', 15)}<span>${context.formatDate(value)}${overdue ? ' · متأخرة' : ''}</span></span>`;
}

function caseDeadline(context, record) {
  const dueIsLate = record.overdue && record.due_date && record.due_date < dateInRiyadh.format();
  return deadline(context, record.due_date, dueIsLate) +
    (record.overdue && !dueIsLate ? '<span class="cases-stage-warning">مرحلة متأخرة</span>' : '');
}

function overviewHeader(context) {
  return context.featureHeading(
    'متابعة المعاملات',
    'تابع مراحل كل معاملة ومواعيدها ومستنداتها من مكان واحد.',
    context.can('cases:edit') ? action(context, 'معاملة جديدة', 'plus', 'new', 'primary') : '',
    ['check', 'file', 'clock'],
  );
}

function caseRow(context, record, statuses) {
  const { escape, icon } = context;
  const meta = [record.reference, record.company_name, record.owner || record.department].filter(Boolean);
  const ownership = [
    record.creator_name && `أنشأها <bdi>${escape(record.creator_name)}</bdi>`,
    record.assignee_name && record.assignee_user_id !== record.creator_user_id && `المكلّف <bdi>${escape(record.assignee_name)}</bdi>`,
  ].filter(Boolean);
  return `<li>
    <a class="cases-row" href="#${caseRoute(record.id)}">
      <span class="cases-row-main">
        <span class="cases-row-icon">${icon('file', 20)}</span>
        <span><strong><bdi>${escape(record.title)}</bdi></strong>
          <small>${meta.length ? meta.map((item) => `<bdi>${escape(item)}</bdi>`).join('<span aria-hidden="true">·</span>') : 'معاملة داخلية'}</small>
          ${ownership.length ? `<small class="cases-row-ownership">${ownership.map((item) => `<span>${item}</span>`).join('')}</small>` : ''}
        </span>
      </span>
      <span class="cases-row-status">${recordStatus(context, statuses, record)}${record.priority !== 'normal' ? priorityBadge(record.priority) : ''}</span>
      <span class="cases-row-progress">
        <strong>${escape(record.current_stage_title || (record.total_stages ? 'اكتملت كل المراحل' : 'لم تُضف مراحل'))}</strong>
        ${progress(record)}
      </span>
      <span class="cases-row-date">${caseDeadline(context, record)}</span>
      <span class="cases-row-open" aria-hidden="true">${icon('chevronLeft', 18)}</span>
    </a>
  </li>`;
}

function renderOverview(context, options) {
  const { root, icon, escape } = context;
  const editable = context.can('cases:edit');
  const admin = context.can('users:admin');
  const { statuses, creators } = options;
  const statusFilters = [
    ['', 'كل الحالات'], ...statuses, ['open', 'المفتوحة'], ['overdue', 'المتأخرة'], ['archived', 'المؤرشفة'],
  ];
  let state = navigationState.get(context.user);
  if (!state) {
    state = { q: '', status: '', priority: '', company: '', creator_id: '', offset: 0 };
    navigationState.set(context.user, state);
  }
  if (!admin || (state.creator_id && !creators.some(({ id }) => id === state.creator_id))) state.creator_id = '';
  root.innerHTML = `<div class="cases-view">
    ${overviewHeader(context)}
    <section class="cases-metrics" aria-label="ملخص المعاملات">
      ${metrics.map(([key, label, symbol]) => `<button type="button" class="cases-metric cases-metric-${key}" data-case-metric="${key}" aria-pressed="${state.status === key}">
        <span class="cases-metric-label"><span>${icon(symbol, 19)}</span>${escape(workflowLabel(statuses, key) || label)}</span>
        <strong data-amount>—</strong><span class="cases-metric-arrow">${icon('chevronLeft', 16)}</span>
      </button>`).join('')}
    </section>
    <section class="cases-list panel" aria-labelledby="cases-list-title">
      <div class="cases-list-head"><h2 id="cases-list-title" tabindex="-1">سجل المعاملات</h2><span class="cases-result-count" data-count aria-live="polite"></span></div>
      <form class="cases-filters${admin ? ' cases-filters-admin' : ''}" role="search" aria-label="البحث في المعاملات">
        <label class="cases-search"><span class="record-visually-hidden">عبارة البحث</span>${icon('search', 20)}
          <input name="q" type="search" autocomplete="off" maxlength="160" placeholder="ابحث بالعنوان أو الرقم المرجعي أو المسؤول" value="${escape(state.q)}">
        </label>
        <label><span>حالة المعاملة</span><select name="status">${nameOption(context, statusFilters, state.status)}</select></label>
        <label><span>الأولوية</span><select name="priority">${nameOption(context, [['', 'كل الأولويات'], ...priorityOptions], state.priority)}</select></label>
        <label><span>الشركة</span><select name="company" disabled><option value="">كل الشركات</option></select></label>
        ${admin ? `<label><span>منشئ المعاملة</span><select name="creator_id">${nameOption(context, [['', 'كل المستخدمين'], ...userOptions(creators)], state.creator_id)}</select></label>` : ''}
        <button class="cases-reset" type="button" data-case-action="reset" hidden>${icon('close', 15)}مسح الفلاتر</button>
      </form>
      <div data-case-results aria-busy="true">${loading('جارٍ تحميل المعاملات…')}</div>
    </section>
  </div>`;
  const filters = root.querySelector('form');
  const results = root.querySelector('[data-case-results]');
  const count = root.querySelector('[data-count]');
  const cards = [...root.querySelectorAll('[data-case-metric]')];
  const reset = root.querySelector('[data-case-action="reset"]');
  let query;
  let timer;
  let companies;

  function getCompanies() {
    if (!companies) companies = context.api('/api/cases/companies').catch((error) => { companies = null; throw error; });
    return companies;
  }

  getCompanies().then((entries) => {
    if (!root.isConnected) return;
    filters.elements.company.innerHTML = nameOption(context, [['', 'كل الشركات'], ...companyOptions(entries)], state.company);
    filters.elements.company.disabled = false;
  }).catch(() => {});

  function filterState() {
    reset.hidden = !Object.keys(state).some((key) => key !== 'offset' && state[key]);
    for (const button of cards) button.setAttribute('aria-pressed', String(state.status === button.dataset.caseMetric));
  }

  function draw({ cases, summary, total, has_more: more }, focusResults) {
    count.textContent = counted(total, 'case');
    for (const button of cards) button.querySelector('[data-amount]').textContent = asCount(summary[button.dataset.caseMetric]);
    if (!cases.length) {
      const hasFilter = Object.keys(state).some((key) => key !== 'offset' && state[key]);
      results.innerHTML = hasFilter
        ? caseEmpty(context, 'search', 'لا توجد معاملات مطابقة', 'جرّب عبارة بحث مختلفة أو امسح الفلاتر.', action(context, 'مسح الفلاتر', 'filter', 'reset'))
        : caseEmpty(context, 'file', 'لا توجد معاملات مسجّلة', editable ? 'ابدأ بإضافة معاملة ثم حدّد مراحلها ومواعيدها.' : 'ستظهر المعاملات هنا عند إضافتها.', editable ? action(context, 'إضافة معاملة', 'plus', 'new') : '');
      if (focusResults) root.querySelector('#cases-list-title').focus();
      return;
    }
    const pager = state.offset || more ? `<nav class="cases-pagination" aria-label="صفحات المعاملات">
      <button type="button" class="button secondary" data-case-action="previous"${state.offset ? '' : ' disabled'}>${icon('chevronRight', 16)}السابق</button>
      <span><bdi>${asCount(state.offset + 1)}–${asCount(state.offset + cases.length)}</bdi> من ${asCount(total)}</span>
      <button type="button" class="button secondary" data-case-action="next"${more ? '' : ' disabled'}>التالي${icon('chevronLeft', 16)}</button>
    </nav>` : '';
    results.innerHTML = `<div class="cases-list-labels" aria-hidden="true"><span>المعاملة</span><span>الحالة</span><span>المرحلة الحالية</span><span>الموعد</span><span></span></div>
      <ul class="cases-rows">${cases.map((row) => caseRow(context, row, statuses)).join('')}</ul>${pager}`;
    if (focusResults) root.querySelector('#cases-list-title').focus();
  }

  async function load(focusResults = false) {
    clearTimeout(timer);
    query?.abort();
    if (!root.isConnected) return;
    const active = new AbortController();
    query = active;
    const params = new URLSearchParams({ limit: pageSize, offset: state.offset });
    for (const [key, value] of Object.entries({
      q: state.q.trim(), status: state.status, priority: state.priority, company_id: state.company,
      creator_id: admin ? state.creator_id : '',
    })) {
      if (value) params.set(key, value);
    }
    filterState();
    results.setAttribute('aria-busy', 'true');
    if (!results.querySelector('.cases-row')) results.innerHTML = loading('جارٍ تحميل المعاملات…');
    try {
      const data = await context.api(`/api/cases?${params}`, { signal: active.signal });
      if (!root.isConnected || active.signal.aborted) return;
      if (state.offset && data.total <= state.offset) {
        state.offset = Math.max(0, Math.ceil(data.total / pageSize) * pageSize - pageSize);
        await load(focusResults);
        return;
      }
      draw(data, focusResults);
    } catch (error) {
      if (!root.isConnected || active.signal.aborted) return;
      count.textContent = '';
      results.innerHTML = caseEmpty(context, 'alert', 'تعذّر تحميل المعاملات', escape(error.message), action(context, 'إعادة المحاولة', 'history', 'retry'));
    } finally {
      if (query === active && root.isConnected) results.setAttribute('aria-busy', 'false');
    }
  }

  function queueSearch() {
    state.q = filters.elements.q.value;
    state.offset = 0;
    query?.abort();
    filterState();
    clearTimeout(timer);
    timer = setTimeout(load, 220);
  }
  filters.elements.q.addEventListener('input', (event) => { if (!event.isComposing) queueSearch(); });
  filters.elements.q.addEventListener('compositionend', queueSearch);
  filters.addEventListener('submit', (event) => { event.preventDefault(); load(); });
  filters.addEventListener('change', ({ target }) => {
    if (target.tagName !== 'SELECT') return;
    state[target.name] = target.value;
    state.offset = 0;
    load();
  });
  root.querySelector('.cases-view').addEventListener('click', (event) => {
    const metric = event.target.closest('[data-case-metric]')?.dataset.caseMetric;
    if (metric) {
      state.status = state.status === metric ? '' : metric;
      filters.elements.status.value = state.status;
      state.offset = 0;
      load();
      return;
    }
    const control = event.target.closest('[data-case-action]');
    if (!control || control.disabled) return;
    switch (control.dataset.caseAction) {
      case 'new': caseEditor(context, null, statuses, getCompanies, (saved) => context.go(caseRoute(saved.id))); break;
      case 'retry': load(); break;
      case 'previous': state.offset = Math.max(0, state.offset - pageSize); load(true); break;
      case 'next': state.offset += pageSize; load(true); break;
      case 'reset':
        Object.assign(state, { q: '', status: '', priority: '', company: '', creator_id: '', offset: 0 });
        for (const input of filters.querySelectorAll('input,select')) input.value = '';
        filters.elements.q.focus();
        load();
        break;
    }
  });
  return load();
}

function description(context, label, value) {
  return value ? `<div><dt>${label}</dt><dd><bdi>${context.escape(value)}</bdi></dd></div>` : '';
}

function detailHeader(context, record, statuses, editable, admin) {
  const { escape, icon } = context;
  const nextStage = record.current_stage_title;
  const actions = editable || admin ? `<div class="cases-detail-actions">
    ${editable ? (record.archived
      ? action(context, 'إعادة فتح المعاملة', 'history', 'reopen', 'primary')
      : action(context, 'تعديل المعاملة', 'pencil', 'edit') + action(context, 'أرشفة', 'archive', 'archive')) : ''}
    ${admin ? action(context, 'نقل المعاملة', 'users', 'transfer') : ''}
  </div>` : '';
  return `<header class="cases-detail-header">
    <nav class="cases-detail-breadcrumb" aria-label="مسار المعاملة">
      <a href="#cases">${icon('chevronRight', 16)}سجل المعاملات</a>
      ${record.reference ? `<bdi class="cases-reference">${escape(record.reference)}</bdi>` : ''}
    </nav>
    ${context.pageHeading(`<bdi>${escape(record.title)}</bdi>`, record.description ? `<span class="cases-description" dir="auto">${escape(record.description)}</span>` : '', actions)}
    <section class="panel cases-detail-summary" aria-label="ملخص المعاملة">
      <div class="cases-detail-badges">${recordStatus(context, statuses, record)}${priorityBadge(record.priority)}</div>
      <dl class="cases-detail-meta">
        ${description(context, 'الشركة', record.company_name)}
        ${description(context, 'المسؤول عن المعاملة', record.owner)}
        ${description(context, 'منشئ المعاملة', record.creator_name || record.creator_login || 'غير مسجّل')}
        ${description(context, 'الحساب المكلّف', record.assignee_name || record.assignee_login || 'غير معيّن')}
        ${description(context, 'الجهة', record.department)}
        ${description(context, 'التصنيف', record.category)}
        <div><dt>الموعد المستهدف</dt><dd>${caseDeadline(context, record)}</dd></div>
        <div><dt>آخر تحديث</dt><dd>${context.formatDate(record.updated_at)}</dd></div>
      </dl>
      <div class="cases-detail-progress">
        <div><span class="cases-detail-progress-label">تقدّم المعاملة</span><strong><bdi>${asCount(record.completed_stages)} / ${asCount(record.total_stages)}</bdi> مكتمل</strong></div>
        <div>${progress(record, false)}
          ${nextStage ? `<a href="#${caseRoute(record.id, record.current_stage_id)}" class="cases-current-link">${icon('clock', 16)}<span>المرحلة الحالية <bdi>${escape(nextStage)}</bdi></span>${icon('chevronLeft', 15)}</a>`
            : `<p>${record.total_stages ? 'اكتملت جميع مراحل المعاملة' : 'أضف المراحل لبدء متابعة المعاملة'}</p>`}
        </div>
      </div>
    </section>
  </header>`;
}

function timeline(context, record, selected, editable) {
  const { escape, icon } = context;
  return `<aside class="panel cases-timeline" aria-labelledby="cases-timeline-title">
    <header>
      <div class="cases-panel-title"><span>${icon('history', 20)}</span><h2 id="cases-timeline-title">مسار المعاملة</h2></div>
      <span class="cases-timeline-count">${counted(record.total_stages, 'stage')}</span>
    </header>
    ${record.stages.length ? `<ol class="cases-stages">
      ${record.stages.map((stage) => {
        const [label, symbol] = stageStatuses[stage.status] || stageStatuses.pending;
        return `<li class="cases-stage-node cases-stage-${Object.hasOwn(stageStatuses, stage.status) ? stage.status : 'pending'}">
          <a href="#${caseRoute(record.id, stage.id)}"${selected?.id === stage.id ? ' aria-current="step"' : ''}>
            <span class="cases-stage-number" aria-label="المرحلة ${asCount(stage.position)}">${stage.status === 'pending' ? asCount(stage.position) : icon(symbol, 17)}</span>
            <span class="cases-stage-item">
              <strong><bdi>${escape(stage.title)}</bdi></strong>
              <span><small>${label}</small>${stage.overdue ? '<small class="cases-stage-late">متأخرة</small>' : ''}
              ${stage.files.length ? `<small class="cases-stage-file-count">${icon('file', 13)}<span>${counted(stage.files.length, 'file')}</span></small>` : ''}</span>
            </span>
            ${icon('chevronLeft', 15)}
          </a>
        </li>`;
      }).join('')}
    </ol>` : '<p class="cases-timeline-empty">لم تُضف أي مرحلة بعد.</p>'}
    ${editable ? `<footer>${action(context, 'إضافة مرحلة', 'plus', 'stage-new')}</footer>` : ''}
  </aside>`;
}

function toSize(size) {
  if (size >= 1024 * 1024) return `${digits.format(Math.round(size / (1024 * 1024) * 10) / 10)} ميغابايت`;
  return `${digits.format(Math.max(1, Math.round(size / 1024)))} كيلوبايت`;
}

function fileRow(context, recordId, stageId, file, editable) {
  const { escape, icon } = context;
  const path = casePath(recordId, stageId, file.id);
  const previewable = file.mime_type === 'application/pdf' || /^image\/(jpeg|png)$/.test(file.mime_type);
  return `<li class="cases-file-row">
    <div class="cases-file-main">
      <span class="cases-file-icon">${icon('file', 21)}</span>
      <div><strong><bdi>${escape(file.title)}</bdi></strong>
        <span class="cases-file-filename"><bdi>${escape(file.filename || file.original_filename)}</bdi></span>
        <span class="cases-file-meta">${toSize(file.size)} · ${context.formatDate(file.uploaded_at)}${file.uploaded_by ? ` · <bdi>${escape(file.uploaded_by)}</bdi>` : ''}</span>
      </div>
    </div>
    <div class="cases-file-actions">
      ${previewable ? `<a class="button secondary" href="${path}/preview" target="_blank" rel="noopener noreferrer" aria-label="معاينة ${escape(file.title)}">${icon('file', 15)}معاينة</a>` : ''}
      <a class="button secondary" href="${path}/download" download aria-label="تنزيل ${escape(file.title)}">${icon('download', 16)}تنزيل</a>
      ${editable ? `<button type="button" class="icon-button" aria-label="تعديل اسم ${escape(file.title)}" title="تعديل اسم الملف" data-case-action="file-edit" data-file="${escape(file.id)}">${icon('pencil', 18)}</button>
      <button type="button" class="icon-button cases-danger-icon" aria-label="حذف ${escape(file.title)}" title="حذف الملف" data-case-action="file-delete" data-file="${escape(file.id)}">${icon('trash', 18)}</button>` : ''}
    </div>
  </li>`;
}

function stageFiles(context, record, stage, editable) {
  return `<section class="panel cases-stage-files" aria-labelledby="cases-files-title">
    <header class="cases-panel-header">
      <div class="cases-panel-title"><span>${context.icon('file', 20)}</span><div><h2 id="cases-files-title">مستندات وملفات المرحلة</h2><p>${counted(stage.files.length, 'file')}</p></div></div>
      ${editable ? action(context, 'إضافة ملف', 'upload', 'file-new') : ''}
    </header>
    ${stage.files.length ? `<ul class="cases-files">${stage.files.map((file) => fileRow(context, record.id, stage.id, file, editable)).join('')}</ul>`
      : caseEmpty(context, 'file', 'لا توجد ملفات لهذه المرحلة', editable ? 'أضف المستندات التي تحتاج إلى الرجوع إليها أثناء المتابعة.' : 'تظهر ملفات هذه المرحلة هنا عند إضافتها.')}
  </section>`;
}

function stageWorkspace(context, record, stage, editable) {
  if (!stage) {
    return `<div class="panel cases-stage-placeholder">${caseEmpty(context, 'history', 'ما أول مرحلة؟',
      editable ? 'ضع أول خطوة في مسار المعاملة ثم أضف تفاصيلها ومستنداتها.' : 'لم يُحدّد مسار المعاملة بعد.',
      editable ? action(context, 'إضافة أول مرحلة', 'plus', 'stage-new', 'primary') : '')}</div>`;
  }
  const statusActions = {
    pending: ['ابدأ المرحلة', 'clock'],
    in_progress: ['إكمال المرحلة', 'check'],
    blocked: ['استئناف المرحلة', 'clock'],
    completed: ['إعادة فتح المرحلة', 'history'],
  };
  const [statusLabel, statusIcon] = statusActions[stage.status] || statusActions.pending;
  const { escape, icon } = context;
  return `<div class="cases-stage-workspace" id="cases-stage-workspace">
    <article class="panel cases-stage-detail" aria-labelledby="cases-stage-title">
      <div class="cases-stage-detail-start">
        <div>
          <div class="cases-stage-context"><span>المرحلة ${asCount(stage.position)} من ${asCount(record.total_stages)}</span>
            ${stage.id === record.current_stage_id ? '<span class="cases-stage-current">المرحلة الحالية</span>' : ''}
          </div>
          <h2 id="cases-stage-title" tabindex="-1"><bdi>${escape(stage.title)}</bdi></h2>
        </div>
        ${stageStatus(context, stage.status)}
      </div>
      <dl class="cases-stage-meta">
        ${description(context, 'المسؤول', stage.assignee)}
        <div><dt>موعد المرحلة</dt><dd>${deadline(context, stage.due_date, stage.overdue)}</dd></div>
        ${stage.started_at ? description(context, 'تاريخ البدء', context.formatDate(stage.started_at)) : ''}
        ${stage.completed_at ? description(context, 'تاريخ الإكمال', context.formatDate(stage.completed_at)) : ''}
      </dl>
      ${stage.description ? `<section class="cases-stage-description"><h3>تفاصيل المرحلة</h3><p dir="auto">${escape(stage.description)}</p></section>` : ''}
      ${stage.notes ? `<section class="cases-stage-notes"><h3>${icon('file', 17)}ملاحظات المتابعة</h3><p dir="auto">${escape(stage.notes)}</p></section>` : ''}
      ${editable ? `<footer class="cases-stage-controls">
        ${action(context, statusLabel, statusIcon, 'stage-status', stage.status === 'completed' ? 'secondary' : 'primary')}
        ${action(context, 'تعديل المرحلة', 'pencil', 'stage-edit')}
        <details class="cases-stage-menu">
          <summary class="button secondary">ترتيب وحذف${icon('chevronDown', 16)}</summary>
          <div>
            <button type="button" data-case-action="stage-up"${stage.position === 1 ? ' disabled' : ''}>نقل إلى المرحلة السابقة</button>
            <button type="button" data-case-action="stage-down"${stage.position === record.total_stages ? ' disabled' : ''}>نقل إلى المرحلة التالية</button>
            <button type="button" class="cases-danger-icon" data-case-action="stage-delete"${stage.files.length ? ' disabled' : ''}>حذف المرحلة</button>
            ${stage.files.length ? '<small>احذف ملفات المرحلة أولًا لحذفها.</small>' : ''}
          </div>
        </details>
      </footer>` : ''}
    </article>
    ${stageFiles(context, record, stage, editable)}
  </div>`;
}

function historyPanel(context, history, statuses, open) {
  const { escape, icon } = context;
  return `<details class="panel cases-history"${open ? ' open' : ''}>
    <summary><span class="cases-panel-title"><span>${icon('history', 20)}</span><strong>سجل النشاط</strong></span>
      <span class="cases-history-count">${counted(history.length, 'event')}${icon('chevronDown', 18)}</span></summary>
    ${history.length ? `<ol>${history.map((entry) => {
      const date = new Date(entry.occurred_at);
      const timestamp = Number.isFinite(date.valueOf()) ? eventDate.format(date) : '';
      const target = [entry.stage_title, entry.file_title].filter(Boolean).map((text) => `<bdi>${escape(text)}</bdi>`);
      if (entry.event === 'stage_status_changed' && Object.hasOwn(stageStatuses, entry.details?.to)) {
        target.push(stageStatus(context, entry.details.to));
      }
      if (entry.event === 'case_status_changed') {
        const { from, to } = entry.details ?? {};
        const prior = workflowLabel(statuses, from) || 'بحسب المراحل';
        const next = workflowLabel(statuses, to) || 'بحسب المراحل';
        target.push(`<span>من <bdi>${escape(prior)}</bdi> إلى <bdi>${escape(next)}</bdi></span>`);
      }
      if (entry.event === 'case_transferred') {
        const { from_name: fromName, from_login: fromLogin, to_name: toName, to_login: toLogin } = entry.details ?? {};
        const prior = fromName || fromLogin || 'دون حساب مكلّف';
        const next = toName || toLogin;
        if (next) target.push(`<span>من <bdi>${escape(prior)}</bdi> إلى <bdi>${escape(next)}</bdi></span>`);
      }
      return `<li><span class="cases-history-mark"></span><div>
        <strong><bdi>${escape(entry.actor)}</bdi> ${historyLabels[entry.event] || 'حدّث المعاملة'}</strong>
        ${target.length ? `<span class="cases-history-target">${target.join('<span aria-hidden="true">·</span>')}</span>` : ''}
      </div><time datetime="${escape(entry.occurred_at)}">${timestamp}</time></li>`;
    }).join('')}</ol>` : '<p class="cases-timeline-empty">لا توجد عمليات مسجّلة بعد.</p>'}
  </details>`;
}

async function renderDetail(context, id, stageId, { statuses, assignees }) {
  const { root } = context;
  let record = await context.api(casePath(id));
  if (!root.isConnected) return;
  let selected = stageId;
  let activeStage;
  let companyRequest;
  let updating = false;
  const canEdit = context.can('cases:edit');
  const admin = context.can('users:admin');

  function getCompanies() {
    if (!companyRequest) companyRequest = context.api('/api/cases/companies').catch((error) => { companyRequest = null; throw error; });
    return companyRequest;
  }

  function draw(focus = false) {
    if (!root.isConnected) return;
    const historyOpen = root.querySelector('.cases-history')?.open;
    activeStage = record.stages.find((stage) => stage.id === selected) || record.stages.find((stage) =>
      stage.id === record.current_stage_id) || record.stages.at(-1);
    const editable = canEdit && !record.archived;
    root.innerHTML = `<div class="cases-view cases-detail">
      ${detailHeader(context, record, statuses, canEdit, admin)}
      <div class="cases-workspace">${timeline(context, record, activeStage, editable)}${stageWorkspace(context, record, activeStage, editable)}</div>
      ${historyPanel(context, record.history, statuses, historyOpen)}
    </div>`;
    const heading = root.querySelector('.cases-detail-header .page-heading h1');
    heading.id = 'cases-record-title';
    heading.tabIndex = -1;
    if (focus) (root.querySelector('#cases-stage-title') || heading).focus({ preventScroll: true });
  }

  function update(next, stage = activeStage?.id) {
    record = next;
    selected = stage;
    draw(true);
  }

  async function patchStage(control, body, message) {
    updating = true;
    control.disabled = true;
    try {
      update(await context.api(casePath(id, activeStage.id), { method: 'PATCH', body }));
      context.toast(message);
    } catch (error) {
      context.toast(error.message, 'error');
    } finally {
      control.disabled = false;
      updating = false;
    }
  }

  draw();
  if (stageId && activeStage?.id === stageId) {
    const title = root.querySelector('#cases-stage-title');
    title?.focus({ preventScroll: true });
    if (matchMedia('(max-width: 780px)').matches) title?.scrollIntoView({ block: 'start' });
  }
  root.addEventListener('click', (event) => {
    const control = event.target.closest('[data-case-action]');
    if (!control || control.disabled || updating) return;
    const key = control.dataset.caseAction;
    if (key === 'transfer') {
      if (admin) transferEditor(context, record, assignees, (next) => {
        update(next);
        root.querySelector('#cases-record-title')?.focus({ preventScroll: true });
      });
      return;
    }
    if (!canEdit) return;
    switch (key) {
      case 'edit': caseEditor(context, record, statuses, getCompanies, update); break;
      case 'archive':
        confirmChange(context, 'أرشفة المعاملة', 'تظل المعاملة ومرفقاتها متاحة للعرض. يمكنك إعادة فتحها لاحقًا.', 'أرشفة',
          () => context.api(casePath(id), { method: 'PATCH', body: { archived: true } }),
          (next) => { update(next); context.toast('تمت أرشفة المعاملة.'); });
        break;
      case 'reopen':
        updating = true;
        control.disabled = true;
        context.api(casePath(id), { method: 'PATCH', body: { archived: false } })
          .then((next) => { update(next); context.toast('أعيد فتح المعاملة.'); })
          .catch((error) => context.toast(error.message, 'error'))
          .finally(() => { control.disabled = false; updating = false; });
        break;
      case 'stage-new':
        stageEditor(context, id, null, (next) => {
          context.go(caseRoute(id, next.changed_id || next.stages.at(-1)?.id));
        });
        break;
      case 'stage-edit': stageEditor(context, id, activeStage, update); break;
      case 'stage-status':
        patchStage(control, { status: { pending: 'in_progress', in_progress: 'completed', blocked: 'in_progress', completed: 'pending' }[activeStage.status] }, 'تم تحديث حالة المرحلة.');
        break;
      case 'stage-up': patchStage(control, { position: activeStage.position - 1 }, 'تم تحديث ترتيب المرحلة.'); break;
      case 'stage-down': patchStage(control, { position: activeStage.position + 1 }, 'تم تحديث ترتيب المرحلة.'); break;
      case 'stage-delete':
        confirmChange(context, 'حذف المرحلة', `سيتم حذف مرحلة «${activeStage.title}» من المعاملة.`, 'حذف المرحلة',
          () => context.api(casePath(id, activeStage.id), { method: 'DELETE' }),
          () => { context.go(caseRoute(id)); context.toast('تم حذف المرحلة.'); }, true);
        break;
      case 'file-new': fileEditor(context, id, activeStage.id, null, update); break;
      case 'file-edit': {
        const file = activeStage.files.find(({ id: key }) => key === control.dataset.file);
        if (file) fileEditor(context, id, activeStage.id, file, update);
        break;
      }
      case 'file-delete': {
        const file = activeStage.files.find(({ id: key }) => key === control.dataset.file);
        if (file) confirmChange(context, 'حذف الملف', `سيتم حذف الملف «${file.title}» من هذه المرحلة.`, 'حذف الملف',
          () => context.api(casePath(id, activeStage.id, file.id), { method: 'DELETE' }),
          (next) => { update(next); context.toast('تم حذف الملف.'); }, true);
        break;
      }
    }
  });
}

function field(context, type, name, label, data, options = {}) {
  const { escape } = context;
  const { values, max, required, full, autofocus, placeholder } = options;
  const parameters = `name="${name}"${required ? ' required' : ''}${autofocus ? ' autofocus' : ''}${max ? ` maxlength="${max}"` : ''}
    ${placeholder ? ` placeholder="${escape(placeholder)}"` : ''}`;
  const value = escape(data?.[name]);
  let control;
  if (type === 'select') control = `<select ${parameters}>${nameOption(context, values, data?.[name] || '')}</select>`;
  else if (type === 'textarea') control = `<textarea ${parameters} rows="3" dir="auto">${value}</textarea>`;
  else control = `<input type="${type}" ${parameters} value="${value}"${type === 'text' ? ' dir="auto"' : ''}>`;
  return `<div class="record-field${full ? ' record-field-full' : ''}" data-case-field="${name}">
    <label><span class="record-label">${label}</span>${control}<span class="record-field-error" hidden></span></label>
  </div>`;
}

function showFormError(form, error) {
  const errorBox = form.querySelector('[role="alert"]');
  errorBox.textContent = error?.message || '';
  for (const fieldBox of form.querySelectorAll('[data-case-field]')) {
    const message = error?.fields?.[fieldBox.dataset.caseField];
    const control = fieldBox.querySelector('input, textarea, select');
    const feedback = fieldBox.querySelector('.record-field-error');
    if (!control || !feedback) continue;
    feedback.textContent = message || '';
    feedback.hidden = !message;
    if (message) control.setAttribute('aria-invalid', 'true');
    else control.removeAttribute('aria-invalid');
  }
  if (error) form.querySelector('[aria-invalid="true"]')?.focus();
}

function formDialog(context, title, submitLabel, fields, submit, danger = false) {
  const { dialog, closeDialog, icon } = context;
  const node = dialog(title, `<form class="record-form cases-form">
    <div class="record-form-grid">${fields}</div>
    <p class="form-error record-form-error" role="alert"></p>
    <div class="record-form-actions">
      <button type="button" class="button secondary" data-cancel>إلغاء</button>
      <button type="submit" class="button ${danger ? 'danger' : 'primary'}">${icon(danger ? 'trash' : 'check', 17)}${submitLabel}</button>
    </div>
  </form>`);
  const form = node.querySelector('form');
  const cancel = form.querySelector('[data-cancel]');
  const save = form.querySelector('[type="submit"]');
  cancel.addEventListener('click', () => closeDialog(node));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showFormError(form, null);
    save.disabled = true;
    cancel.disabled = true;
    try {
      const finish = await submit(form);
      closeDialog(node);
      finish?.();
    } catch (error) {
      if (node.open) showFormError(form, error);
      else context.toast(error.message, 'error');
    } finally {
      save.disabled = false;
      cancel.disabled = false;
    }
  });
  return form;
}

async function caseEditor(context, current, statuses, getCompanies, onSave) {
  try {
    const companies = await getCompanies();
    if (!context.root.isConnected) return;
    const initialStatus = current?.workflow_status || current?.status || statuses[0]?.[0];
    const caseFields = [
      field(context, 'text', 'title', 'عنوان المعاملة', current, { max: 200, required: true, autofocus: true, full: true, placeholder: 'مثال: تجديد رخصة المبنى' }),
      field(context, 'text', 'reference', 'الرقم المرجعي', current, { max: 120 }),
      field(context, 'select', 'company_id', 'الشركة المرتبطة', current, { values: [['', 'بدون شركة مرتبطة'], ...companyOptions(companies)] }),
      field(context, 'text', 'owner', 'المسؤول عن المعاملة', current, { max: 150 }),
      field(context, 'text', 'department', 'الجهة أو الإدارة', current, { max: 150 }),
      field(context, 'text', 'category', 'التصنيف', current, { max: 100, placeholder: 'مثال: تراخيص' }),
      field(context, 'date', 'due_date', 'الموعد المستهدف', current, { full: true }),
      field(context, 'select', 'status', 'حالة المعاملة', { status: initialStatus }, { values: statuses, required: true }),
      field(context, 'select', 'priority', 'الأولوية', current || { priority: 'normal' }, { values: priorityOptions }),
      field(context, 'textarea', 'description', 'وصف المعاملة', current, { max: 4000, full: true }),
    ].join('');
    formDialog(context, current ? 'تعديل المعاملة' : 'معاملة جديدة', current ? 'حفظ التعديلات' : 'إنشاء المعاملة', caseFields,
      async (form) => {
        const body = Object.fromEntries(new FormData(form));
        if (current && !current.workflow_status && body.status === initialStatus) delete body.status;
        const saved = await context.api(casePath(current?.id), {
          method: current ? 'PATCH' : 'POST',
          body,
        });
        return () => {
          onSave(saved);
          context.toast(current ? 'تم حفظ بيانات المعاملة.' : 'تم إنشاء المعاملة.');
        };
      });
  } catch (error) {
    context.toast(error.message, 'error');
  }
}

function transferEditor(context, record, assignees, onSave) {
  const available = assignees.filter(({ id }) => id !== record.assignee_user_id);
  if (!available.length) {
    context.dialog('نقل المعاملة', '<p>لا يوجد حساب آخر متاح لنقل المعاملة إليه.</p>');
    return;
  }
  const current = record.assignee_name || record.assignee_login || 'غير معيّن';
  const fields = `<p class="record-field-full cases-transfer-note">الحساب المكلّف حاليًا <bdi>${context.escape(current)}</bdi></p>` +
    field(context, 'select', 'user_id', 'الحساب الذي تُنقل إليه المعاملة', null, {
      values: [['', 'اختر حسابًا'], ...userOptions(available)], required: true, autofocus: true, full: true,
    });
  formDialog(context, 'نقل المعاملة', 'تأكيد النقل', fields, async (form) => {
    const next = await context.api(`${casePath(record.id)}/assignment`, {
      method: 'PATCH', body: { user_id: form.elements.user_id.value },
    });
    return () => {
      onSave(next);
      context.toast('تم نقل المعاملة إلى الحساب المختار.');
    };
  });
}

function stageEditor(context, id, stage, onSave) {
  const fields = [
    field(context, 'text', 'title', 'اسم المرحلة', stage, { max: 200, required: true, full: true, autofocus: true, placeholder: 'مثال: مراجعة الطلب' }),
    field(context, 'text', 'assignee', 'المسؤول عن المرحلة', stage, { max: 150 }),
    field(context, 'select', 'status', 'حالة المرحلة', stage || { status: 'pending' }, { values: stageOptions }),
    field(context, 'date', 'due_date', 'الموعد المستهدف', stage, { full: true }),
    field(context, 'textarea', 'description', 'تفاصيل المرحلة', stage, { max: 4000, full: true }),
    field(context, 'textarea', 'notes', 'ملاحظات المتابعة', stage, { max: 4000, full: true }),
  ].join('');
  formDialog(context, stage ? 'تعديل المرحلة' : 'إضافة مرحلة', stage ? 'حفظ التعديلات' : 'إضافة المرحلة', fields,
    async (form) => {
      const next = await context.api(casePath(id, stage?.id) + (stage ? '' : '/stages'), {
        method: stage ? 'PATCH' : 'POST',
        body: Object.fromEntries(new FormData(form)),
      });
      return () => {
        onSave(next);
        context.toast(stage ? 'تم حفظ تفاصيل المرحلة.' : 'تمت إضافة المرحلة.');
      };
    });
}

function fileInputError(message) {
  return Object.assign(new Error('راجع الملف المختار وحاول مجددًا.'), { fields: { file: message } });
}

async function filePayload(file) {
  if (!file?.name) throw fileInputError('اختر ملفًا من جهازك.');
  const extension = file.name.split('.').at(-1).toLowerCase();
  if (!Object.hasOwn(fileMimes, extension)) throw fileInputError('اختر ملف PDF أو صورة JPG أو PNG أو ملف Word أو Excel.');
  if (!file.size || file.size > maxAttachmentBytes) throw fileInputError(`اختر ملفًا صالحًا لا يتجاوز ${maxAttachmentMiB} ميغابايت.`);
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(fileInputError('تعذّرت قراءة الملف.'));
    reader.readAsDataURL(file);
  });
  return { name: file.name, mime: fileMimes[extension], data: url.slice(url.indexOf(',') + 1) };
}

function fileEditor(context, id, stageId, file, onSave) {
  const input = file ? '' : `<div class="record-field record-field-full" data-case-field="file">
    <label class="cases-file-picker"><span class="cases-file-picker-title">${context.icon('upload', 23)}<span><strong>اختر ملفًا من جهازك</strong>
      <small>PDF أو JPG أو PNG أو DOCX أو XLSX حتى ${maxAttachmentMiB} ميغابايت</small></span></span>
      <input type="file" name="file" accept="${Object.keys(fileMimes).map((extension) => `.${extension}`).join(',')}" required>
      <span class="record-field-error" hidden></span>
    </label>
  </div>`;
  const titleInput = field(context, 'text', 'title', 'اسم الملف في المعاملة', file, { max: 200, required: true, full: true, autofocus: Boolean(file) });
  const form = formDialog(context, file ? 'تعديل اسم الملف' : 'إضافة ملف إلى المرحلة', file ? 'حفظ الاسم' : 'رفع الملف', input + titleInput,
    async (submitted) => {
      const title = submitted.elements.title.value;
      const path = casePath(id, stageId, file?.id) + (file ? '' : '/files');
      const body = file ? { title } : { title, file: await filePayload(submitted.elements.file.files[0]) };
      const next = await context.api(path, { method: file ? 'PATCH' : 'POST', body });
      return () => {
        onSave(next);
        context.toast(file ? 'تم تحديث اسم الملف.' : 'تم رفع الملف.');
      };
    });
  if (!file) {
    let suggestedTitle = '';
    form.elements.file.addEventListener('change', () => {
      const selected = form.elements.file.files[0];
      if (selected && (!form.elements.title.value || form.elements.title.value === suggestedTitle)) {
        suggestedTitle = selected.name.replace(/\.[^.]+$/, '').slice(0, 200);
        form.elements.title.value = suggestedTitle;
      }
    });
  }
}

function confirmChange(context, title, message, label, save, onSave, danger = false) {
  formDialog(context, title, label, `<p class="record-field-full">${context.escape(message)}</p>`,
    async () => {
      const next = await save();
      return () => onSave(next);
    }, danger);
}

export async function renderCases(context, id, stageId) {
  if (!context.can('cases:view')) {
    context.root.innerHTML = `<div class="cases-view"><div class="panel">${caseEmpty(context, 'shield', 'قسم المعاملات مقيّد', 'حسابك لا يملك صلاحية عرض المعاملات.')}</div></div>`;
    return;
  }
  const options = await context.api('/api/cases/options');
  if (!context.root.isConnected) return;
  if (id) await renderDetail(context, id, stageId, options);
  else await renderOverview(context, options);
}
