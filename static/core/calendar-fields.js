import { formatHijriMonthRange, toGregorian, toHijri } from '/calendars.js';

const dateSelector = 'input[type="date"], input[type="month"]';
const supported = Boolean(toHijri('2026-01-01'));
const controls = new WeakMap();
let nextLabelId = 0;

function addCompanion(gregorian) {
  if (controls.has(gregorian)) return;
  const label = gregorian.closest('label');
  if (!label || gregorian.parentElement !== label) return;

  const monthly = gregorian.type === 'month';
  const group = document.createElement('div');
  group.className = label.className;
  group.classList.add('calendar-pair');
  const caption = document.createElement('span');
  caption.className = 'calendar-pair-title';
  const title = document.createElement('span');
  const suffix = document.createElement('small');
  const labelId = `calendar-pair-${++nextLabelId}`;
  title.id = labelId;
  while (label.firstChild !== gregorian) title.append(label.firstChild);
  suffix.className = 'calendar-pair-kind';
  suffix.textContent = monthly ? 'شهر ميلادي' : 'ميلادي';
  caption.append(title, suffix);
  label.insertBefore(caption, gregorian);

  const altLabel = document.createElement('label');
  altLabel.className = 'calendar-pair-alternate';
  const altCaption = document.createElement('span');
  altCaption.className = 'calendar-pair-kind';
  altCaption.id = `${labelId}-hijri`;
  altCaption.textContent = monthly ? 'هجري لاختيار الشهر' : 'هجري · أم القرى';
  const hijri = document.createElement('input');
  hijri.type = 'text';
  hijri.inputMode = 'numeric';
  hijri.dir = 'ltr';
  hijri.placeholder = '1448-06-27';
  hijri.maxLength = 18;
  hijri.autocomplete = 'off';
  hijri.dataset.calendarHijri = '';
  hijri.setAttribute('aria-labelledby', `${labelId} ${altCaption.id}`);
  altLabel.append(altCaption, hijri);

  const error = document.createElement('small');
  error.className = 'calendar-pair-feedback calendar-pair-error';
  error.id = `${labelId}-error`;
  error.hidden = true;
  hijri.setAttribute('aria-describedby', error.id);
  const monthRange = document.createElement('small');
  monthRange.className = 'calendar-pair-feedback';
  monthRange.hidden = true;

  label.className = 'calendar-pair-gregorian';
  label.before(group);
  group.append(label, altLabel, error);
  if (monthly) group.append(monthRange);

  let publishing = false;
  let changed = false;
  function state() {
    hijri.disabled = gregorian.disabled;
    hijri.readOnly = gregorian.readOnly;
  }
  function validation(message, show = Boolean(message)) {
    hijri.setCustomValidity(message);
    if (message && show) hijri.setAttribute('aria-invalid', 'true');
    else hijri.removeAttribute('aria-invalid');
    error.textContent = message;
    error.hidden = !(message && show);
  }
  function updateRange() {
    if (!monthly) return;
    const range = formatHijriMonthRange(gregorian.value);
    monthRange.textContent = range ? `أيام الشهر بالهجري ${range}` : '';
    monthRange.hidden = !range;
  }
  function syncGregorian() {
    if (publishing) return;
    const iso = monthly ? `${gregorian.value}-01` : gregorian.value;
    hijri.value = toHijri(iso) ?? '';
    changed = false;
    validation('');
    updateRange();
  }
  function publish(type) {
    publishing = true;
    try {
      gregorian.dispatchEvent(new Event(type, { bubbles: true }));
    } finally { publishing = false; }
  }
  function readHijri(commit) {
    const value = hijri.value.trim();
    const iso = value ? toGregorian(value) : '';
    if (iso === null) {
      validation('أدخل تاريخًا هجريًا صحيحًا بتقويم أم القرى، بين 1300 و1600 هـ.', commit || value.length >= 8);
      return;
    }
    const next = monthly ? iso.slice(0, 7) : iso;
    if (next && ((gregorian.min && next < gregorian.min) || (gregorian.max && next > gregorian.max))) {
      validation('هذا التاريخ خارج النطاق المسموح للحقل.');
      return;
    }
    validation('');
    if (gregorian.value !== next) {
      gregorian.value = next;
      changed = true;
      updateRange();
      publish('input');
    }
    if (commit) {
      if (iso) hijri.value = toHijri(iso);
      if (changed) publish('change');
      changed = false;
    }
  }

  controls.set(gregorian, { state, syncGregorian });
  gregorian.addEventListener('input', syncGregorian);
  gregorian.addEventListener('change', syncGregorian);
  hijri.addEventListener('input', () => readHijri(false));
  hijri.addEventListener('change', () => readHijri(true));
  hijri.addEventListener('invalid', () => validation(hijri.validationMessage));
  state();
  syncGregorian();
}

export function enhanceCalendarFields(root) {
  if (!supported) return;
  if (root.matches?.(dateSelector)) addCompanion(root);
  root.querySelectorAll?.(dateSelector).forEach(addCompanion);
}

export function watchCalendarFields() {
  if (!supported) return;
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'attributes') controls.get(mutation.target)?.state();
      else for (const node of mutation.addedNodes) if (node.nodeType === Node.ELEMENT_NODE) enhanceCalendarFields(node);
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'readonly'] });
  enhanceCalendarFields(document);
  document.addEventListener('reset', (event) => {
    const form = event.target;
    queueMicrotask(() => form.querySelectorAll(dateSelector).forEach((field) => controls.get(field)?.syncGregorian()));
  });
  // Some forms render their own validation feedback and use novalidate.
  document.addEventListener('submit', (event) => {
    const invalid = event.target.querySelector('[data-calendar-hijri]:invalid');
    if (!invalid) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    invalid.reportValidity();
  }, true);
}
