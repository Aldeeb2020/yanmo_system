import { renderRecords } from './records.js';
import { renderAssets } from './assets.js';
import { renderAttendance } from './attendance.js';
import { pdfReportLink } from './company-documents.js';

const app = document.querySelector('#app');
const dialogs = document.querySelector('#dialogs');
const toasts = document.querySelector('#toasts');
let session;
let demo = false;
let routeVersion = 0;
let shell;
let attendanceView;

const drawing = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  car: '<path d="m5 17-1 1v2m15-3 1 1v2M5 11l1.6-4.1A2 2 0 0 1 8.5 5h7a2 2 0 0 1 1.9 1.9L19 11"/><rect x="3" y="11" width="18" height="6" rx="2"/><path d="M7 14h.01M17 14h.01"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-3-12a4 4 0 0 1 0 8"/><circle cx="9" cy="7" r="4"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h.01M15 7h.01M9 11h.01M15 11h.01M9 15h.01M15 15h.01M10 21v-3h4v3"/>',
  shield: '<path d="M12 22s7-3.3 7-10V5l-7-3-7 3v7c0 6.7 7 10 7 10Z"/><path d="m9 12 2 2 4-4"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18m-12 5h2m3 0h2"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
  logout: '<path d="M10 17l5-5-5-5m5 5H3m9-8h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7"/>',
  history: '<path d="M3 12a9 9 0 1 1 1.9 5.5M3 4v8h8m1-4v5l3 2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  filter: '<path d="M4 7h16M7 12h10m-7 5h4"/>',
  pencil: '<path d="m4 16 12-12 4 4L8 20H4Zm10-10 4 4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  phone: '<path d="M5 3h4l2 5-2 2a13 13 0 0 0 5 5l2-2 5 2v4a2 2 0 0 1-2 2C10 21 3 14 3 5a2 2 0 0 1 2-2Z"/>',
  mapPin: '<path d="M20 10c0 6-8 11-8 11s-8-5-8-11a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  link: '<path d="m9 15 6-6m-4-2 3-3a4 4 0 0 1 6 6l-3 3m-4 4-3 3a4 4 0 0 1-6-6l3-3"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3m3 0-1 14H7L6 6m4 4v6m4-6v6"/>',
  property: '<path d="m3 10 9-7 9 7v10H3Zm6 10v-7h6v7M2 11l10-8 10 8"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5m-13 7v4h16v-4"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 17v4h16v-4"/>',
  archive: '<path d="M4 8h16v13H4Zm-1-5h18v5H3Zm7 9h4"/>',
  workflow: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v6a3 3 0 0 0 3 3h6m-4-12h7m-3-3 3 3-3 3"/>',
  meter: '<path d="M4 16a8 8 0 1 1 16 0v3H4v-3Zm8 0 4-5M8 12h.01M12 9h.01M17 15h.01"/><circle cx="12" cy="16" r="1"/>',
};
const sectionNames = { dashboard: 'لوحة المتابعة', search: 'بحث', cases: 'متابعة المعاملات', utilities: 'الفواتير والعدادات', cars: 'سيارات الشركة', owners: 'سجل الشركات', assets: 'الأصول العقارية', asset_documents: 'مستندات العقارات', company_documents: 'وثائق الشركات', record_documents: 'مستندات السيارات والأفراد', people: 'أفراد الشركة', attendance: 'الحضور والرواتب', users: 'الحسابات والصلاحيات', audit: 'سجل النشاط', trash: 'سلة المحذوفات' };
const sectionIcons = { dashboard: 'grid', search: 'search', cases: 'workflow', utilities: 'meter', cars: 'car', owners: 'building', assets: 'property', asset_documents: 'file', company_documents: 'file', record_documents: 'file', people: 'users', attendance: 'clock', users: 'shield', audit: 'history', trash: 'trash' };
const recordKinds = ['owners', 'assets', 'cars', 'people'];
const docs = { insurance: 'التأمين', inspection: 'الفحص الدوري', registration: 'الاستمارة', residency: 'الإقامة', assets: 'مستندات العقارات', company_documents: 'وثائق الشركات', car_documents: 'مرفقات السيارات', people_documents: 'مرفقات الأفراد' };
const docIcons = { insurance: 'shield', inspection: 'check', registration: 'file', residency: 'user', assets: 'property', company_documents: 'file', car_documents: 'car', people_documents: 'user' };
const documentSections = { owners: 'لوحة المستندات', cars: 'وثائق السيارة', people: 'وثائق الفرد' };
const number = new Intl.NumberFormat('ar-SA-u-nu-latn');
const shortDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});
const fullDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Riyadh',
});

export function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawing[name] || drawing.file}</svg>`;
}

export function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function formatDate(value) {
  const date = value && new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  return date && !Number.isNaN(date.valueOf()) ? shortDate.format(date) : '—';
}

function status(data) {
  const state = ['valid', 'soon', 'today', 'expired', 'missing'].includes(data?.state) ? data.state : 'missing';
  return `<span class="status ${state}"><span class="status-dot"></span>${escape(data?.label || 'التاريخ غير مسجل')}</span>`;
}

function toast(message, type = 'success') {
  const node = document.createElement('div');
  node.className = `toast ${type === 'error' ? 'error' : ''}`;
  node.innerHTML = `${icon(type === 'error' ? 'alert' : 'check', 19)}<span>${escape(message)}</span><button type="button" class="icon-button" aria-label="إغلاق">${icon('close', 16)}</button>`;
  node.querySelector('button').addEventListener('click', () => node.remove());
  toasts.append(node);
  setTimeout(() => node.remove(), 5200);
}

function dialog(title, html) {
  const node = document.createElement('dialog');
  const titleId = `dialog-${crypto.randomUUID?.() || Math.random().toString(16).slice(2)}`;
  node.className = 'app-dialog';
  node.setAttribute('aria-labelledby', titleId);
  node.innerHTML = `<div class="dialog-head"><h2 id="${titleId}">${escape(title)}</h2><button type="button" class="icon-button" aria-label="إغلاق">${icon('close')}</button></div><div class="dialog-body">${html}</div>`;
  node.querySelector('button').addEventListener('click', () => node.close());
  node.addEventListener('click', (event) => { if (event.target === node) node.close(); });
  node.addEventListener('close', () => node.remove());
  dialogs.append(node);
  node.showModal();
  return node;
}

function closeDialog(node) {
  if (node?.open) node.close();
}

async function api(path, { method = 'GET', body, file, signal } = {}) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (file) headers['Content-Type'] = 'application/octet-stream';
  if (method !== 'GET' && session?.csrf) headers['X-CSRF-Token'] = session.csrf;
  const response = await fetch(path, {
    method, headers, signal, body: file || (body === undefined ? undefined : JSON.stringify(body)),
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && session && path !== '/api/login') {
      session = null;
      showLogin();
    }
    const error = new Error(data.message || 'تعذّر الاتصال بالخادم.');
    error.status = response.status;
    error.fields = data.fields || {};
    throw error;
  }
  return data;
}

function can(permission) {
  return Boolean(session?.user.permissions.includes(permission));
}

function confirmRemoval(title, message, remove, refresh) {
  const node = dialog(title, `<form class="record-delete-form"><p>${escape(message)}</p><div class="form-error" role="alert" hidden></div>
    <div class="record-form-actions"><button type="button" class="button secondary" data-cancel autofocus>إلغاء</button>
    <button type="submit" class="button danger">${icon('trash', 16)}حذف</button></div></form>`);
  node.querySelector('[data-cancel]').addEventListener('click', () => node.close());
  const form = node.querySelector('form');
  const submit = form.querySelector('[type="submit"]');
  const messageNode = form.querySelector('[role="alert"]');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    messageNode.hidden = true;
    submit.disabled = true;
    try {
      await remove();
      node.close();
      toast('تم النقل إلى سلة المحذوفات.');
      await refresh();
    } catch (error) {
      if (node.open) {
        messageNode.textContent = error.message;
        messageNode.hidden = false;
      } else toast(error.message, 'error');
    } finally {
      submit.disabled = false;
    }
  });
}

function logo() {
  return '<span class="brand-logo"><img src="/logo.png" alt=""></span>';
}

function showLogin() {
  routeVersion += 1;
  shell = null;
  attendanceView = null;
  dialogs.querySelectorAll('dialog').forEach(closeDialog);
  app.innerHTML = `<main class="login-layout">
    <div class="login-brand">
      <div class="login-brand-inner">${logo()}<span class="login-company">ينمو العقارية</span>
        <h1>إدارة أعمال الشركة<br>من مكان واحد</h1>
        <p>نظام داخلي لإدارة شركات المجموعة وأصولها وسياراتها وأفرادها ومتابعة مواعيد التجديد.</p>
      </div>
      <div class="login-graphic" aria-hidden="true"></div>
    </div>
    <div class="login-workspace"><section class="login-card" aria-labelledby="login-title">
      <div class="mobile-brand">${logo()}<strong>ينمو العقارية</strong></div>
      <div class="login-lock">${icon('shield', 26)}</div>
      <h2 id="login-title">تسجيل الدخول</h2>
      <p>ادخل إلى مساحة عمل ينمو العقارية.</p>
      <form class="login-form">
        <label>اسم المستخدم<input name="login" dir="ltr" autocomplete="username" required placeholder="اسم المستخدم" maxlength="40"></label>
        <label>كلمة المرور<input type="password" dir="ltr" name="password" autocomplete="current-password" required maxlength="128" placeholder="••••••••••••"></label>
        <p class="form-error" role="alert" hidden></p>
        <button class="button primary" type="submit">دخول إلى النظام</button>
      </form>
      ${demo ? `<div class="demo-hint"><strong>حسابات تجريبية</strong><div><button class="button secondary" type="button" data-demo="admin">مدير النظام</button><button class="button secondary" type="button" data-demo="viewer">مستخدم العرض</button></div><small>اختر حسابًا لتعبئة بياناته تلقائيًا.</small></div>` : ''}
    </section></div>
  </main>`;
  const form = app.querySelector('form');
  const message = form.querySelector('.form-error');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    message.hidden = true;
    try {
      session = await api('/api/login', {
        method: 'POST', body: Object.fromEntries(new FormData(form)),
      });
      showShell();
      showRoute();
    } catch (error) {
      message.textContent = error.message;
      message.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  app.querySelectorAll('[data-demo]').forEach((button) => button.addEventListener('click', () => {
    form.elements.login.value = button.dataset.demo;
    form.elements.password.value = 'demo-' + button.dataset.demo;
    form.querySelector('[type="submit"]').focus();
  }));
}

function nav(name) {
  const style = name === 'search' ? 'sidebar-link sidebar-search' : 'sidebar-link';
  return `<a class="${style}" href="#${name}" data-section="${name}">${icon(sectionIcons[name], 20)}<span>${sectionNames[name]}</span></a>`;
}

function canEnter(kind) {
  return can(`${kind}:view`) || can(`${kind}:edit`);
}

function showShell() {
  app.innerHTML = `<div class="workspace">
    <div class="menu-scrim" hidden></div>
    <aside class="sidebar" id="primary-sidebar">
      <a class="brand" href="#dashboard" aria-label="ينمو العقارية، لوحة المتابعة">${logo()}<span><strong>ينمو العقارية</strong><small>نظام الإدارة الداخلي</small></span></a>
      <nav aria-label="التنقل الرئيسي">
        <span class="sidebar-label">مساحة العمل</span>
        ${nav('search')}
        ${nav('dashboard')}
        ${can('cases:view') ? nav('cases') : ''}
        ${can('utilities:view') ? nav('utilities') : ''}
        ${recordKinds.filter(canEnter).map(nav).join('')}
        ${can('owners:view') && can('attendance:view') ? nav('attendance') : ''}
        ${can('users:admin') ? `<span class="sidebar-label administration">إدارة النظام</span>${nav('users')}${nav('audit')}${nav('trash')}` : ''}
      </nav>
      <div class="sidebar-bottom">
        ${demo ? '<span class="demo-pill"><span></span>بيئة تجريبية</span>' : ''}
        <button type="button" class="sidebar-link sign-out">${icon('logout', 20)}<span>تسجيل الخروج</span></button>
      </div>
    </aside>
    <div class="workarea">
      <header class="topbar">
        <div class="topbar-start">
          <button class="icon-button menu-toggle" type="button" aria-label="فتح قائمة التنقل" aria-expanded="false" aria-controls="primary-sidebar">${icon('menu', 23)}</button>
          <div class="breadcrumb"><a href="#dashboard">نظام الإدارة</a>${icon('chevronLeft', 15)}<strong></strong></div>
        </div>
        <div class="topbar-actions">
          <a href="#search" class="topbar-search" aria-label="فتح البحث في النظام">${icon('search', 19)}<span>بحث</span></a>
          <a class="icon-button notifications" href="#dashboard/alerts" aria-label="مواعيد المتابعة">${icon('bell', 22)}</a>
          <span class="topbar-divider"></span>
          <div class="header-user"><span class="avatar" aria-hidden="true">${escape(session.user.name[0] || 'ي')}</span><div><strong>${escape(session.user.name)}</strong><span>${can('users:admin') ? 'إدارة النظام' : 'مساحة العمل'}</span></div></div>
        </div>
      </header>
      <main id="main-content" class="main-content" tabindex="-1"></main>
    </div>
  </div>`;
  shell = app.querySelector('.workspace');
  shell.querySelector('.sign-out').addEventListener('click', async () => {
    try {
      await api('/api/logout', { method: 'POST' });
      session = null;
      showLogin();
    } catch (error) {
      if (session) toast(error.message, 'error');
    }
  });
  shell.querySelector('.menu-toggle').addEventListener('click', () => setMenu(!shell.classList.contains('menu-open')));
  shell.querySelector('.menu-scrim').addEventListener('click', () => setMenu(false));
  shell.querySelector('.topbar-search').addEventListener('click', () => shell.querySelector('#workspace-search-query')?.focus());
  shell.querySelectorAll('.sidebar-link[href]').forEach((link) => link.addEventListener('click', () => setMenu(false)));
}

function setMenu(open) {
  if (!shell) return;
  shell.classList.toggle('menu-open', open);
  shell.querySelector('.menu-toggle').setAttribute('aria-expanded', String(open));
  shell.querySelector('.menu-scrim').hidden = !open;
}

function go(route) {
  const hash = '#' + route.replace(/^#/, '');
  if (location.hash === hash) showRoute();
  else location.hash = hash;
}

function loading() {
  return '<div class="loading-block" role="status"><span class="loader"></span>جارٍ تحميل البيانات…</div>';
}

function empty(title, message, symbol = 'file') {
  return `<div class="empty"><span class="empty-icon">${icon(symbol, 24)}</span><strong>${escape(title)}</strong><p>${escape(message)}</p></div>`;
}

function pageHeading(title, description, action = '') {
  return `<div class="page-heading"><div><h1>${title}</h1>${description ? `<p>${description}</p>` : ''}</div>${action}</div>`;
}

function reportButton(kind, id, label = 'معاينة وطباعة تقرير PDF') {
  const path = `/api/reports/${kind}${id ? '/' + encodeURIComponent(id) : ''}.pdf`;
  return pdfReportLink({ escape, icon }, path, label, { style: 'button secondary report-button', text: id ? 'PDF' : label });
}

const sections = new Set(['dashboard', 'search', 'cases', 'utilities', ...recordKinds, 'attendance', 'users', 'audit', 'trash']);

function focusSearchResult(root, rawId) {
  if (!rawId) return;
  let id;
  try { id = decodeURIComponent(rawId); }
  catch { return; }
  const row = root.querySelector(`[data-search-id="${CSS.escape(id)}"]`);
  if (!row) return;
  const archive = row.closest('.asset-archived');
  if (archive) archive.open = true;
  row.classList.add('workspace-search-target');
  row.tabIndex = -1;
  row.focus({ preventScroll: true });
  row.scrollIntoView({ block: 'center' });
}

async function showRoute() {
  if (!session || !shell) return;
  const routeHash = location.hash;
  const [kind = 'dashboard', id, routeDetail, nestedId] = (routeHash.slice(1) || 'dashboard').split('/');
  if (!sections.has(kind)) return go('dashboard');
  const current = ++routeVersion;
  if (kind === 'attendance' && id && attendanceView?.companyId === id && attendanceView.root.isConnected) {
    attendanceView.hash = routeHash;
    setMenu(false);
    dialogs.querySelectorAll('dialog').forEach(closeDialog);
    try {
      await attendanceView.selectPerson(routeDetail ?? null);
    } catch (error) {
      if (current === routeVersion) toast(error.message, 'error');
    }
    return;
  }
  attendanceView = null;
  const main = shell.querySelector('#main-content');
  const root = document.createElement('div');
  root.className = 'route-view';
  main.replaceChildren(root);
  root.innerHTML = loading();
  let visibleSection = sectionNames[kind];
  if (kind === 'dashboard' && id === 'alerts') visibleSection = 'مواعيد المتابعة';
  if (kind === 'assets' && routeDetail === 'documents') visibleSection = sectionNames.asset_documents;
  if (routeDetail === 'documents' && documentSections[kind]) visibleSection = documentSections[kind];
  shell.querySelector('.breadcrumb strong').textContent = visibleSection;
  shell.querySelectorAll('[data-section]').forEach((link) => {
    const active = link.dataset.section === kind;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  setMenu(false);
  dialogs.querySelectorAll('dialog').forEach(closeDialog);
  window.scrollTo(0, 0);
  document.title = `${visibleSection} · ينمو العقارية`;
  try {
    if (kind === 'dashboard') await renderDashboard(root, id === 'alerts');
    else if (recordKinds.includes(kind) || ['attendance', 'search', 'cases', 'utilities'].includes(kind)) {
      const context = {
        root, api, can, status, icon, escape, toast, go, dialog, closeDialog, formatDate, confirmRemoval,
        user: session.user, focusSearchResult,
      };
      if (kind === 'search') {
        let search;
        try { search = await import('./search.js'); }
        catch { throw new Error('تعذّر تحميل ملفات البحث. تأكّد من إعادة تشغيل خادم ينمو بعد التحديث، ثم حدّث الصفحة.'); }
        if (current === routeVersion) search.renderSearch(context);
      } else if (kind === 'cases' || kind === 'utilities') {
        if (!can(`${kind}:view`)) {
          root.innerHTML = `<div class="panel">${empty('هذا القسم مقيد', 'حسابك لا يملك صلاحية فتح هذا القسم.', 'shield')}</div>`;
          return;
        }
        const render = kind === 'cases' ? (await import('./cases.js')).renderCases :
          (await import('./utilities.js')).renderUtilities;
        if (current === routeVersion) await render(context, id, routeDetail);
      } else if (kind === 'assets') await renderAssets(context, id, routeDetail, nestedId);
      else if (kind === 'attendance') {
        const view = { companyId: id, hash: routeHash, root };
        context.replaceAttendanceProfile = (personId) => {
          if (!id || !root.isConnected || location.hash !== view.hash) return;
          const personPath = personId ? `/${encodeURIComponent(personId)}` : '';
          const hash = `#attendance/${encodeURIComponent(id)}${personPath}`;
          if (hash === view.hash) return;
          history.replaceState(history.state, '', hash);
          view.hash = hash;
        };
        view.selectPerson = await renderAttendance(context, id, routeDetail);
        if (current === routeVersion && view.selectPerson) attendanceView = view;
      } else await renderRecords(context, kind, id, routeDetail, nestedId);
    } else if (!can('users:admin')) {
      root.innerHTML = `<div class="panel">${empty('هذا القسم مقيد', 'حسابك لا يملك صلاحية فتح هذا القسم.', 'shield')}</div>`;
    } else if (kind === 'users') await renderUsers(root, id);
    else if (kind === 'trash') await renderTrash(root, id);
    else await renderAudit(root, id);
  } catch (error) {
    if (current !== routeVersion) return;
    root.innerHTML = `<div class="panel">${empty('تعذّر فتح الصفحة', error.message || 'حاول مرة أخرى.', 'alert')}<div class="retry"><button type="button" class="button secondary">إعادة المحاولة</button></div></div>`;
    root.querySelector('button').addEventListener('click', showRoute);
  }
}

function quickAdd() {
  const choices = [
    ['cars', 'إضافة سيارة', 'سجّل بيانات المركبة ومواعيد مستنداتها'],
    ['people', 'إضافة فرد', 'سجّل بيانات أحد أفراد الشركة'],
    ['owners', 'إضافة شركة', 'سجّل شركة من المجموعة ومعرّفاتها الرسمية'],
    ['assets', 'إضافة عقار', 'سجّل العقار والمالك المسجّل والشركة المتابعة'],
  ].filter(([kind]) => can(`${kind}:edit`));
  if (!choices.length) return;
  dialog('إضافة سجل', `<div class="quick-list">${choices.map(([kind, title, caption]) => `
    <a href="#${kind}/new" class="quick-row"><span class="list-icon">${icon(sectionIcons[kind])}</span><span><strong>${title}</strong><small>${caption}</small></span>${icon('chevronLeft', 17)}</a>`).join('')}</div>`);
}

function kpi(kind, count, label, symbol, caption, href = kind) {
  const tag = href ? 'a' : 'div';
  return `<${tag}${href ? ` href="#${href}"` : ''} class="kpi ${kind === 'alerts' ? 'kpi-alert' : ''}">
    <div class="kpi-top"><span class="kpi-icon ${kind}">${icon(symbol, 21)}</span>${href ? `<span class="kpi-open">${icon('chevronLeft', 16)}</span>` : ''}</div>
    <div class="kpi-value">${number.format(count)}</div>
    <div class="kpi-label">${label}</div>
    ${caption ? `<div class="kpi-caption">${caption}</div>` : ''}
  </${tag}>`;
}

function alertRows(items, limit) {
  if (!items.length) return empty('لا توجد مواعيد في هذه القائمة', 'تظهر المواعيد المتأخرة أو التي يحل موعدها خلال أقل من 30 يومًا.', 'calendar');
  return items.slice(0, limit).map((item) => `
    <a class="alert-row" href="#${item.kind}/${encodeURIComponent(item.id)}${['company_documents', 'car_documents', 'people_documents'].includes(item.key) ? '/documents' : ''}">
      <span class="list-icon ${item.key}">${icon(docIcons[item.key] || 'file', 20)}</span>
      <span class="alert-record"><strong>${escape(item.name)}</strong><small>${docs[item.key] || ''}${item.subtitle ? ' · ' + escape(item.subtitle) : ''}</small></span>
      <span class="alert-date">${escape(formatDate(item.date))}</span>
      ${status(item.status)}
      <span class="row-open">${icon('chevronLeft', 16)}</span>
    </a>`).join('');
}

async function renderDashboard(root, all) {
  const { counts, groups } = await api('/api/dashboard');
  const items = groups.flatMap((group) => group.items.map((item) => ({ ...item, key: group.key })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'ar'));
  const expired = items.filter((item) => item.status.state === 'expired').length;
  const today = items.filter((item) => item.status.state === 'today').length;
  const soon = items.length - expired - today;
  const hasCreate = recordKinds.some((kind) => can(`${kind}:edit`));
  const date = `<div class="date-chip">${icon('calendar', 18)}<span>${escape(fullDate.format(new Date()))}</span></div>`;
  const visibleGroups = groups.filter(({ key }) => {
    if (key === 'residency') return can('people:view');
    if (key === 'assets') return can('assets:view');
    if (key === 'company_documents') return can('owners:view') && can('company_docs:view');
    if (key === 'car_documents') return can('cars:view') && can('record_docs:view');
    if (key === 'people_documents') return can('people:view') && can('record_docs:view') && can('sensitive:view');
    return can('cars:view');
  });
  root.innerHTML = `
    ${pageHeading(all ? 'مواعيد المتابعة' : 'لوحة المتابعة', all ? 'كل المواعيد التي تحتاج إلى متابعة' : 'نظرة عامة على أصول الشركة ومواعيدها', `<div class="report-heading-actions">${date}${reportButton('dashboard')}</div>`)}
    ${all ? '' : `<section class="welcome">
      <div class="welcome-content">
        <h2>مرحبًا، ${escape(session.user.name)}</h2><p>تابع شركات المجموعة وأصولها والسيارات والأفراد ومواعيد تجديد المستندات.</p>
        ${hasCreate ? `<button type="button" class="button primary add-quick">${icon('plus', 19)}إضافة سجل</button>` : ''}
      </div><div class="welcome-art" aria-hidden="true"><img src="/logo.png" alt=""></div>
    </section>
    <div class="kpi-grid">
      ${can('cars:view') ? kpi('cars', counts.cars, 'سيارات الشركة', 'car') : ''}
      ${can('owners:view') ? kpi('owners', counts.owners, 'شركات المجموعة', 'building') : ''}
      ${can('assets:view') ? kpi('assets', counts.assets, 'الأصول العقارية', 'property') : ''}
      ${can('people:view') ? kpi('people', counts.people, 'أفراد الشركة', 'users') : ''}
      ${kpi('alerts', items.length, 'مواعيد تحتاج متابعة', 'calendar', '', 'dashboard/alerts')}
    </div>`}
    <div class="dashboard-grid ${all ? 'alerts-only' : ''}">
      <section class="panel alerts-panel"><div class="panel-header"><div><h2>${all ? 'قائمة المواعيد' : 'المواعيد التي تحتاج متابعة'}</h2><p>مرتبة حسب التاريخ</p></div>${all ? '' : `<a class="button secondary alert-all" href="#dashboard/alerts">عرض الكل${icon('chevronLeft', 16)}</a>`}</div>
      <div class="alert-tabs" aria-label="نوع المستند">
        <button type="button" data-doc="all" class="selected" aria-pressed="true">الكل <span>${number.format(items.length)}</span></button>
        ${visibleGroups.map((group) => `<button type="button" data-doc="${group.key}" aria-pressed="false">${docs[group.key]} <span>${number.format(group.items.length)}</span></button>`).join('')}
      </div>
      <div class="alert-table"><div class="alert-columns"><span>السجل والمستند</span><span>تاريخ الموعد</span><span>الحالة</span></div><div class="alert-body">${alertRows(items, all ? Infinity : 6)}</div></div>
      </section>
      <aside class="panel breakdown"><div class="panel-header"><div><h2>ملخص المواعيد</h2><p>توزيع المواعيد حسب الحالة</p></div><span class="summary-icon">${icon('clock', 22)}</span></div>
        <div class="chart-area"><div class="donut" role="img" aria-label="${number.format(items.length)} مواعيد تحتاج متابعة"><div><strong>${number.format(items.length)}</strong><span>إجمالي المواعيد</span></div></div></div>
        <div class="chart-legend">
          <div><span class="legend-label"><i class="chart-dot expired"></i>منتهية أو متأخرة</span><strong>${number.format(expired)}</strong></div>
          <div><span class="legend-label"><i class="chart-dot today"></i>موعدها اليوم</span><strong>${number.format(today)}</strong></div>
          <div><span class="legend-label"><i class="chart-dot soon"></i>قريبة الموعد</span><strong>${number.format(soon)}</strong></div>
        </div>
      </aside>
    </div>`;
  const chart = root.querySelector('.donut');
  if (items.length) {
    chart.style.setProperty('--expired', `${expired / items.length * 100}%`);
    chart.style.setProperty('--today', `${(expired + today) / items.length * 100}%`);
    chart.classList.add('has-data');
  }
  root.querySelector('.add-quick')?.addEventListener('click', quickAdd);
  root.querySelector('.alert-tabs').addEventListener('click', (event) => {
    const button = event.target.closest('[data-doc]');
    if (!button) return;
    root.querySelectorAll('[data-doc]').forEach((tab) => {
      tab.classList.toggle('selected', tab === button);
      tab.setAttribute('aria-pressed', String(tab === button));
    });
    root.querySelector('.alert-body').innerHTML = alertRows(
      button.dataset.doc === 'all' ? items : items.filter((item) => item.key === button.dataset.doc),
      all ? Infinity : 6,
    );
  });
}

const permissions = {
  'cars:view': 'عرض السيارات', 'cars:edit': 'تعديل السيارات', 'owners:view': 'عرض الشركات',
  'owners:edit': 'تعديل الشركات', 'people:view': 'عرض الأفراد', 'people:edit': 'تعديل الأفراد',
  'assets:view': 'عرض الأصول العقارية ومرفقاتها', 'assets:edit': 'تعديل الأصول وإرفاق المستندات',
  'company_docs:view': 'عرض وثائق الشركات وتنزيلها', 'company_docs:edit': 'إدارة وثائق الشركات ومرفقاتها',
  'record_docs:view': 'عرض مستندات السيارات والأفراد', 'record_docs:edit': 'إدارة مستندات السيارات والأفراد',
  'attendance:view': 'عرض حضور الموظفين ورواتبهم وتنزيل تقاريرهم',
  'attendance:edit': 'إدارة الحضور والرواتب واستيراد السجلات',
  'cases:view': 'عرض المعاملات ومراحلها ومرفقاتها',
  'cases:edit': 'إدارة المعاملات ومراحلها ومرفقاتها',
  'utilities:view': 'عرض العدادات والحسابات والفواتير وتنزيل التقارير',
  'utilities:edit': 'إدارة العدادات والحسابات وإدخال الفواتير',
  'sensitive:view': 'عرض هوية الأفراد وبياناتهم البنكية', 'users:admin': 'إدارة الحسابات والصلاحيات',
};

function accountDialog(root, account) {
  const enabled = account?.active !== false;
  const node = dialog(account ? 'تعديل الحساب' : 'إضافة حساب', `<form class="account-form">
    <div class="account-fields">
      <label>الاسم المعروض<input name="name" required maxlength="100" value="${escape(account?.name)}"><span class="form-error" data-error="name"></span></label>
      <label>اسم المستخدم<input dir="ltr" name="login" required maxlength="40" autocomplete="off" value="${escape(account?.login)}"><span class="form-error" data-error="login"></span></label>
      <label class="wide">${account ? 'كلمة مرور جديدة (اختياري)' : 'كلمة المرور'}<input dir="ltr" type="password" name="password" autocomplete="new-password" maxlength="128" minlength="12" ${account ? '' : 'required'}><span class="form-error" data-error="password"></span></label>
    </div>
    <fieldset><legend>الصلاحيات</legend><div class="permission-grid">${Object.entries(permissions).map(([key, label]) => `
      <label><input type="checkbox" name="permissions" value="${key}" ${account?.permissions.includes(key) ? 'checked' : ''}> ${label}</label>`).join('')}</div><span class="form-error" data-error="permissions"></span></fieldset>
    <label class="checkbox-label"><input type="checkbox" name="active" ${enabled ? 'checked' : ''}>حساب مفعّل</label>
    <p class="form-error account-error" role="alert" hidden></p>
    <div class="dialog-actions"><button type="submit" class="button primary">حفظ الحساب</button><button type="button" class="button secondary cancel-account">إلغاء</button></div>
    </form>`);
  node.querySelector('.cancel-account').addEventListener('click', () => node.close());
  const form = node.querySelector('form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = new FormData(form);
    const errorNode = form.querySelector('.account-error');
    form.querySelectorAll('[data-error]').forEach((element) => { element.textContent = ''; });
    errorNode.hidden = true;
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await api(account ? `/api/users/${account.id}` : '/api/users', {
        method: account ? 'PATCH' : 'POST',
        body: {
          name: values.get('name'), login: values.get('login'), password: values.get('password'),
          active: values.has('active'), permissions: values.getAll('permissions'),
        },
      });
      node.close();
      toast('تم حفظ الحساب.');
      if (account?.id === session.user.id) {
        session = await api('/api/me');
        showShell();
        showRoute();
      } else await renderUsers(root);
    } catch (error) {
      for (const [field, message] of Object.entries(error.fields || {})) {
        const element = [...form.querySelectorAll('[data-error]')].find((item) => item.dataset.error === field);
        if (element) element.textContent = message;
      }
      if (!error.fields || !Object.keys(error.fields).length) {
        errorNode.textContent = error.message;
        errorNode.hidden = false;
      }
    } finally {
      submit.disabled = false;
    }
  });
}

async function renderUsers(root, searchId) {
  const accounts = await api('/api/users');
  if (!root.isConnected) return;
  root.innerHTML = `${pageHeading('الحسابات والصلاحيات', 'إدارة وصول المستخدمين إلى بيانات النظام', `<div class="report-heading-actions">${reportButton('users')}<button class="button primary add-account" type="button">${icon('plus', 19)}إضافة حساب</button></div>`)}
    <section class="panel admin-panel"><div class="panel-header"><div><h2>المستخدمون</h2><p>${number.format(accounts.length)} حساب</p></div></div>
    <div class="admin-rows">${accounts.map((account) => `<div class="admin-row" data-search-id="${escape(account.id)}">
      <span class="list-icon">${icon('user')}</span><div><strong>${escape(account.name)}</strong><small dir="ltr">${escape(account.login)}</small></div>
      <span class="account-state ${account.active ? 'enabled' : ''}">${account.active ? 'مفعّل' : 'موقوف'}</span>
      <div class="admin-actions">${reportButton('users', account.id, `تنزيل تقرير حساب ${account.name} PDF`)}<button class="button secondary" type="button" data-account="${escape(account.id)}">${icon('pencil', 16)}تعديل</button>
      ${account.id !== session.user.id ? `<button class="record-text-button record-delete" type="button" data-delete-account="${escape(account.id)}" aria-label="حذف حساب ${escape(account.name)}">${icon('trash', 16)}حذف</button>` : ''}</div>
    </div>`).join('') || empty('لا توجد حسابات', 'أنشئ حسابًا للبدء.', 'user')}</div></section>`;
  root.querySelector('.add-account').addEventListener('click', () => accountDialog(root));
  root.querySelectorAll('[data-account]').forEach((button) => button.addEventListener('click', () =>
    accountDialog(root, accounts.find(({ id }) => id === button.dataset.account))));
  root.querySelectorAll('[data-delete-account]').forEach((button) => button.addEventListener('click', () => {
    const account = accounts.find(({ id }) => id === button.dataset.deleteAccount);
    confirmRemoval('حذف الحساب', `هل تريد حذف حساب ${account.name} وإنهاء جلساته المفتوحة؟`,
      () => api(`/api/users/${encodeURIComponent(account.id)}`, { method: 'DELETE' }), () => renderUsers(root));
  }));
  focusSearchResult(root, searchId);
}

const auditFields = {
  owner_id: 'المالك المسجّل', driver_id: 'المستخدم الفعلي', insurance_expiry: 'انتهاء التأمين',
  inspection_expiry: 'انتهاء الفحص الدوري', registration_expiry: 'انتهاء الاستمارة',
  residency_expiry: 'انتهاء الإقامة', name: 'الاسم', type: 'النوع', person_id: 'سجل الفرد المرتبط',
  doc_type: 'نوع الوثيقة', doc_number: 'رقم الوثيقة', bank_account: 'الحساب البنكي', iban: 'الآيبان',
  model: 'الطراز', plate: 'اللوحة', serial: 'الرقم التسلسلي', vin: 'رقم الهيكل',
  address: 'العنوان', birth_date: 'تاريخ الميلاد', email: 'البريد الإلكتروني', mobile: 'الجوال',
  cr_number: 'رقم السجل التجاري', unified_number: 'الرقم الموحد', activity: 'النشاط',
  city: 'المدينة', phone: 'هاتف الشركة', legal_form: 'الشكل النظامي',
  company_id: 'الشركة المتابعة', owner_type: 'نوع المالك المسجل', owner_name: 'اسم المالك المسجل',
  property_type: 'نوع العقار', use: 'استخدام العقار', district: 'الحي', area: 'المساحة',
  parcel_number: 'رقم القطعة', plan_number: 'رقم المخطط', deed_number: 'رقم الصك',
  registry_number: 'رقم العقار في السجل العقاري', notes: 'الملاحظات', state: 'الحالة',
  category: 'نوع المستند', authority: 'الجهة المصدرة', reference_number: 'رقم المستند',
  issue_date: 'تاريخ الإصدار', expiry_date: 'تاريخ الانتهاء', due_date: 'تاريخ الاستحقاق',
  archived: 'الأرشفة', file: 'إرفاق ملف', version_order: 'ترتيب الإصدارات', version_number: 'رقم النسخة',
  login: 'اسم المستخدم', permissions: 'الصلاحيات', active: 'تفعيل الحساب', password_hash: 'كلمة المرور',
  employee_code: 'رقم الموظف', salary_cents: 'الراتب الشهري', payroll_days: 'أيام احتساب أجر اليوم',
  scheduled_in: 'الحضور المقرر', scheduled_out: 'الانصراف المقرر', workdays: 'أيام العمل',
  weekday_schedule: 'جدول الدوام الأسبوعي', grace_minutes: 'دقائق السماح اليومية',
  weekday_modes: 'حالة أيام الأسبوع', rest_days: 'أيام الراحة الأسبوعية', company_settings: 'إعدادات الحضور العامة',
  actual_in: 'الحضور الفعلي', actual_out: 'الانصراف الفعلي', status: 'حالة اليوم',
  manual_deduction_cents: 'الخصم الإضافي', deduction_override_cents: 'الخصم النهائي',
  employment: 'ارتباط الموظف بالشركة', terms: 'شروط الراتب والدوام', days: 'سجلات الحضور',
  effective_month: 'شهر سريان الراتب',
};

async function renderAudit(root, searchId) {
  const entries = await api('/api/audit');
  if (!root.isConnected) return;
  const actions = { create: 'إضافة سجل', update: 'تعديل سجل', delete: 'حذف سجل', import: 'استيراد حضور' };
  const auditDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
  });
  root.innerHTML = `${pageHeading('سجل النشاط', 'تابع تعديلات السجلات وتوقيتها بحسب توقيت الرياض', reportButton('audit'))}
    <section class="panel admin-panel"><div class="panel-header"><div><h2>آخر العمليات</h2><p>${number.format(entries.length)} عملية</p></div></div>
    <div class="admin-rows">${entries.map((entry) => {
      const timestamp = new Date(entry.occurred_at);
      const fields = entry.changed_fields.map((field) => auditFields[field]).filter(Boolean).join('، ');
      const caption = [sectionNames[entry.kind], fields].filter(Boolean).join(' · ');
      return `<div class="admin-row audit-row" data-search-id="${escape(`${entry.kind}-${entry.id}`)}"><span class="list-icon">${icon(sectionIcons[entry.kind] || 'history')}</span>
        <div><strong>${actions[entry.event_type] || 'عملية على سجل'}</strong><small>${escape(caption)}</small></div>
        <span dir="auto" class="audit-actor">${escape(entry.actor)}</span>
        <div class="audit-entry-actions"><time>${escape(Number.isNaN(timestamp.valueOf()) ? '—' : auditDate.format(timestamp))}</time>
        ${reportButton('audit', `${entry.kind.replaceAll('_', '-')}-${entry.id}`, 'تنزيل تقرير العملية PDF')}</div></div>`;
    }).join('') || empty('لا توجد عمليات مسجلة', 'تظهر هنا العمليات بعد إضافة السجلات أو تعديلها.', 'history')}</div></section>`;
  focusSearchResult(root, searchId);
}

async function renderTrash(root, searchId) {
  let entries = await api('/api/trash');
  if (!root.isConnected) return;
  const types = { cars: 'سيارة', people: 'فرد', owners: 'شركة', assets: 'أصل عقاري', users: 'حساب',
    asset_documents: 'مستند عقاري', company_documents: 'مستند شركة', record_documents: 'مستند سيارة أو فرد',
    attachments: 'مرفق', attendance_employees: 'ملف حضور موظف', attendance_terms: 'شروط الراتب والدوام',
    attendance_days: 'سجل حضور يومي', attendance_company_settings: 'إعدادات حضور الشركة' };
  const timestamp = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
  });
  root.innerHTML = `${pageHeading('سلة المحذوفات', 'استرجع السجلات والمرفقات المحذوفة إلى أقسامها في النظام.')}
    <section class="panel admin-panel"><div class="trash-toolbar">
      <label class="record-search">${icon('search', 19)}<input type="search" placeholder="ابحث بالاسم أو نوع السجل" aria-label="البحث في المحذوفات"></label>
      <p class="muted" data-trash-count aria-live="polite"></p></div><div class="admin-rows" data-trash-results></div></section>`;
  const search = root.querySelector('input[type="search"]');
  const count = root.querySelector('[data-trash-count]');
  const results = root.querySelector('[data-trash-results]');
  const restoring = new Set();
  const draw = () => {
    const query = search.value.trim().toLocaleLowerCase('ar');
    const matches = entries.filter(({ title, kind }) => `${title} ${types[kind] ?? ''}`.toLocaleLowerCase('ar').includes(query));
    count.textContent = `${number.format(matches.length)} سجل`;
    results.innerHTML = matches.map((entry) => `<div class="trash-row" data-search-id="${escape(entry.id)}"><span class="list-icon">${icon(sectionIcons[entry.kind] || 'file', 18)}</span>
      <div><strong><bdi>${escape(entry.title)}</bdi></strong><small>${escape(types[entry.kind] || 'سجل')}
        · <time datetime="${escape(entry.deleted_at)}">${escape(timestamp.format(new Date(entry.deleted_at)))}</time>
        · <bdi>${escape(entry.actor)}</bdi></small></div>
      <button type="button" class="button secondary" data-trash-restore="${escape(entry.id)}" aria-label="استرجاع ${escape(entry.title)}"${restoring.has(entry.id) ? ' disabled' : ''}>
        ${icon('history', 16)}استرجاع</button></div>`).join('') || (query
      ? empty('لا توجد نتائج مطابقة', '', 'search') : empty('سلة المحذوفات فارغة', '', 'trash'));
  };
  search.addEventListener('input', draw);
  results.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-trash-restore]');
    if (!button) return;
    const id = button.dataset.trashRestore;
    if (restoring.has(id)) return;
    restoring.add(id);
    button.disabled = true;
    try {
      await api(`/api/trash/${encodeURIComponent(id)}/restore`, { method: 'POST' });
      entries = entries.filter((entry) => entry.id !== id);
      toast('تم استرجاع السجل.');
      draw();
      search.focus({ preventScroll: true });
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    } finally {
      restoring.delete(id);
      const current = results.querySelector(`[data-trash-restore="${CSS.escape(id)}"]`);
      if (current) current.disabled = false;
    }
  });
  draw();
  focusSearchResult(root, searchId);
}

window.addEventListener('hashchange', showRoute);
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && shell?.classList.contains('menu-open')) {
    setMenu(false);
    shell.querySelector('.menu-toggle').focus();
  }
});

const startup = new AbortController();
const startupTimeout = setTimeout(() => startup.abort(), 15_000);
try {
  const config = await api('/api/config', { signal: startup.signal });
  demo = config.demo;
  session = await api('/api/me', { signal: startup.signal });
  showShell();
  showRoute();
} catch (error) {
  if (error.status === 401) showLogin();
  else {
    app.innerHTML = `<main class="initial-loading">${logo()}<strong>تعذّر الاتصال بالنظام</strong><p>أعد تحميل الصفحة بعد التأكد من تشغيل الخادم.</p><button class="button primary" type="button">إعادة المحاولة</button></main>`;
    app.querySelector('button').addEventListener('click', () => location.reload());
  }
} finally {
  clearTimeout(startupTimeout);
}
