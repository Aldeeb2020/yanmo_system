import { enhanceCalendarFields } from '/calendar-fields.js';
import { formatHijri } from '/calendars.js';

const dialogs = document.querySelector('#dialogs');
const toasts = document.querySelector('#toasts');

const drawing = {
  server: '<rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.1M7 17.5h.1M13 6.5h4m-4 11h4"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  pulse: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  refresh: '<path d="M20 10a8 8 0 0 0-14-3L4 10m0-6v6h6m-6 4a8 8 0 0 0 14 3l2-3m0 6v-6h-6"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v2"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/>',
  car: '<path d="m5 17-1 1v2m15-3 1 1v2M5 11l1.6-4.1A2 2 0 0 1 8.5 5h7a2 2 0 0 1 1.9 1.9L19 11"/><rect x="3" y="11" width="18" height="6" rx="2"/><path d="M7 14h.01M17 14h.01"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-4m-3-12a4 4 0 0 1 0 8"/><circle cx="9" cy="7" r="4"/>',
  building: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 7h.01M15 7h.01M9 11h.01M15 11h.01M9 15h.01M15 15h.01M10 21v-3h4v3"/>',
  shield: '<path d="M12 22s7-3.3 7-10V5l-7-3-7 3v7c0 6.7 7 10 7 10Z"/><path d="m9 12 2 2 4-4"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8m-8 4h6"/>',
  stickyNote: '<path d="M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h9l7-7V5a2 2 0 0 0-2-2Z"/><path d="M14 21v-5a2 2 0 0 1 2-2h5M7 8h10M7 12h5"/>',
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
  settings: '<path d="M4 6h6m4 0h6M4 12h10m4 0h2M4 18h2m4 0h10"/><circle cx="12" cy="6" r="2"/><circle cx="16" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  pencil: '<path d="m4 16 12-12 4 4L8 20H4Zm10-10 4 4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/>',
  phone: '<path d="M5 3h4l2 5-2 2a13 13 0 0 0 5 5l2-2 5 2v4a2 2 0 0 1-2 2C10 21 3 14 3 5a2 2 0 0 1 2-2Z"/>',
  mapPin: '<path d="M20 10c0 6-8 11-8 11s-8-5-8-11a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
  link: '<path d="m9 15 6-6m-4-2 3-3a4 4 0 0 1 6 6l-3 3m-4 4-3 3a4 4 0 0 1-6-6l3-3"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3m3 0-1 14H7L6 6m4 4v6m4-6v6"/>',
  property: '<path d="m3 10 9-7 9 7v10H3Zm6 10v-7h6v7M2 11l10-8 10 8"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m11 12 9-9 2 2-3 3 1 1-2 2-1-1-4 4"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5m-13 7v4h16v-4"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 17v4h16v-4"/>',
  archive: '<path d="M4 8h16v13H4Zm-1-5h18v5H3Zm7 9h4"/>',
  workflow: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><path d="M6 9v6a3 3 0 0 0 3 3h6m-4-12h7m-3-3 3 3-3 3"/>',
  meter: '<path d="M4 16a8 8 0 1 1 16 0v3H4v-3Zm8 0 4-5M8 12h.01M12 9h.01M17 15h.01"/><circle cx="12" cy="16" r="1"/>',
  droplet: '<path d="M12 2.8c3 4.2 6.5 8.2 6.5 12a6.5 6.5 0 0 1-13 0c0-3.8 3.5-7.8 6.5-12Z"/><path d="M8.6 15a3.7 3.7 0 0 0 3.7 3.7"/>',
  bolt: '<path d="m13 2.8-8 11h6l-1 7.4 9-11h-7l1-7.4Z"/>',
  wifi: '<path d="M3 8.8a15 15 0 0 1 18 0M6.2 12a10 10 0 0 1 11.6 0m-8.5 3.1a4.9 4.9 0 0 1 5.4 0"/><circle cx="12" cy="18.7" r=".8"/>',
};

const shortDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

export function icon(name, size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${drawing[name] || drawing.file}</svg>`;
}

export function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

export function formatDate(value) {
  if (!value) return '—';
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(day ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.valueOf())) return '—';
  const gregorian = shortDate.format(date);
  const hijri = day ? formatHijri(value) : '';
  return hijri ? `${gregorian} م · ${hijri}` : gregorian;
}

export function status(data) {
  const state = ['valid', 'soon', 'today', 'expired', 'missing'].includes(data?.state) ? data.state : 'missing';
  return `<span class="status ${state}"><span class="status-dot"></span>${escape(data?.label || 'التاريخ غير مسجل')}</span>`;
}

export function toast(message, type = 'success') {
  const node = document.createElement('div');
  node.className = `toast ${type === 'error' ? 'error' : ''}`;
  node.innerHTML = `${icon(type === 'error' ? 'alert' : 'check', 19)}<span>${escape(message)}</span><button type="button" class="icon-button" aria-label="إغلاق">${icon('close', 16)}</button>`;
  node.querySelector('button').addEventListener('click', () => node.remove());
  toasts.append(node);
  setTimeout(() => node.remove(), 5200);
}

export function dialog(title, html) {
  const node = document.createElement('dialog');
  const titleId = `dialog-${crypto.randomUUID?.() || Math.random().toString(16).slice(2)}`;
  node.className = 'app-dialog';
  node.setAttribute('aria-labelledby', titleId);
  node.innerHTML = `<div class="dialog-head"><h2 id="${titleId}">${escape(title)}</h2><button type="button" class="icon-button" aria-label="إغلاق">${icon('close')}</button></div><div class="dialog-body">${html}</div>`;
  node.querySelector('button').addEventListener('click', () => node.close());
  node.addEventListener('click', (event) => { if (event.target === node) node.close(); });
  node.addEventListener('close', () => node.remove());
  enhanceCalendarFields(node);
  dialogs.append(node);
  node.showModal();
  return node;
}

export function closeDialog(node) {
  if (node?.open) node.close();
}

export function closeDialogs() {
  dialogs.querySelectorAll('dialog').forEach(closeDialog);
}

export function confirmRemoval(title, message, remove, refresh) {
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

export function loading() {
  return '<div class="loading-block" role="status"><span class="loader"></span>جارٍ تحميل البيانات…</div>';
}

export function empty(title, message, symbol = 'file') {
  return `<div class="empty"><span class="empty-icon">${icon(symbol, 24)}</span><strong>${escape(title)}</strong><p>${escape(message)}</p></div>`;
}

export function pageHeading(title, description, action = '', { id } = {}) {
  return `<div class="page-heading"><div><h1${id ? ` id="${escape(id)}"` : ''}>${title}</h1>${description ? `<p>${description}</p>` : ''}</div>${action}</div>`;
}

export function featureHeading(title, description, action, symbols, { id, showLogo = false } = {}) {
  return `<div class="feature-heading">
    ${pageHeading(title, description, action, { id })}
    <div class="feature-heading-art" aria-hidden="true">${symbols.map((name) => `<span>${icon(name, 28)}</span>`).join('')}
      ${showLogo ? '<span class="feature-heading-logo"></span>' : ''}</div>
  </div>`;
}
