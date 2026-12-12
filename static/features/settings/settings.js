const endpoint = '/api/settings';
const groups = [
  { title: 'السيارات', icon: 'car', sources: [
    ['insurance', 'تأمين السيارات', 'مواعيد انتهاء التأمين.'],
    ['inspection', 'الفحص الدوري', 'مواعيد انتهاء الفحص الدوري.'],
    ['registration', 'استمارات السيارات', 'مواعيد انتهاء رخص السير.'],
  ] },
  { title: 'الأفراد', icon: 'users', sources: [
    ['residency', 'الإقامات', 'مواعيد انتهاء إقامات غير السعوديين.'],
    ['national_id', 'الهويات الوطنية', 'مواعيد انتهاء هويات السعوديين.'],
  ] },
  { title: 'العقارات والمستندات', icon: 'file', sources: [
    ['assets', 'الأصول العقارية', 'تواريخ انتهاء المستندات المرتبطة بالأصول العقارية.'],
    ['company_documents', 'وثائق الشركات', 'تواريخ المتابعة المسجّلة في وثائق الشركات.'],
    ['car_documents', 'مستندات السيارات', 'تواريخ المتابعة المسجّلة في مستندات السيارات.'],
    ['people_documents', 'مستندات الأفراد', 'تواريخ المتابعة المسجّلة في مستندات الأفراد.'],
  ] },
];
const defaults = Object.fromEntries(groups.flatMap(({ sources }) => sources.map(([key]) => [key, true])));
const numbers = new Intl.NumberFormat('ar-SA-u-nu-latn');
const dateInRiyadh = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', dateStyle: 'short' });
const timeInRiyadh = new Intl.DateTimeFormat('ar-SA-u-nu-latn', { timeZone: 'Asia/Riyadh', timeStyle: 'short' });

function sourceOptions(icon, sources) {
  return groups.map((group) => `<fieldset class="settings-group">
    <legend>${icon(group.icon, 17)}${group.title}</legend>
    <div class="settings-options">${group.sources.map(([key, title, description]) => `<label class="settings-option">
      <span class="settings-option-copy"><strong id="settings-${key}-name">${title}</strong>
        <small id="settings-${key}-description">${description}</small></span>
      <span class="settings-switch">
        <input type="checkbox" role="switch" data-settings-source name="${key}"${sources[key] ? ' checked' : ''}
          aria-labelledby="settings-${key}-name" aria-describedby="settings-${key}-description">
        <span class="settings-switch-track" aria-hidden="true"></span>
      </span>
    </label>`).join('')}</div>
  </fieldset>`).join('');
}

function lastUpdate(context, { updated_at, updated_by }) {
  if (!updated_at) return 'تسري الإعدادات الافتراضية.';
  const date = new Date(updated_at);
  if (Number.isNaN(date.getTime())) return '';
  const day = context.formatDate(dateInRiyadh.format(date));
  const person = updated_by ? ` · <bdi>${context.escape(updated_by)}</bdi>` : '';
  return `آخر حفظ <time datetime="${date.toISOString()}">${day} · ${timeInRiyadh.format(date)}</time>${person}`;
}

function settingsForm(context, panel, initial) {
  const { icon, api, toast } = context;
  panel.innerHTML = `<form data-settings-form>
    <div class="panel-header settings-panel-heading">
      <div><h2>مصادر مواعيد المتابعة</h2><p>اختر المواعيد التي تظهر في لوحة المتابعة وتقرير PDF لجميع الحسابات حسب صلاحياتها. يمكنك مراجعة التواريخ المسجّلة في سجلاتها الأصلية.</p></div>
      <div class="settings-count" aria-live="polite">${icon('bell', 17)}<span data-settings-count></span></div>
    </div>
    <div class="settings-groups">${sourceOptions(icon, initial.sources)}</div>
    <div class="settings-actions">
      <div><p class="settings-change-status" role="status" data-settings-status></p><p class="settings-last-update" data-settings-updated></p></div>
      <div class="settings-action-buttons">
        <button type="button" class="button secondary" data-settings-defaults>${icon('history', 17)}استعادة الافتراضي</button>
        <button type="button" class="button secondary" data-settings-discard>تجاهل التعديلات</button>
        <button type="submit" class="button primary" data-settings-save>${icon('check', 17)}حفظ الإعدادات</button>
      </div>
      <p class="form-error settings-error" role="alert" data-settings-error></p>
    </div>
  </form>`;

  const form = panel.querySelector('form');
  const toggles = [...form.querySelectorAll('[data-settings-source]')];
  const selected = form.querySelector('[data-settings-count]');
  const status = form.querySelector('[data-settings-status]');
  const updated = form.querySelector('[data-settings-updated]');
  const errorMessage = form.querySelector('[data-settings-error]');
  const restore = form.querySelector('[data-settings-defaults]');
  const discard = form.querySelector('[data-settings-discard]');
  const save = form.querySelector('[data-settings-save]');
  let snapshot = initial;
  let saving = false;

  function renderState() {
    const count = toggles.filter((toggle) => toggle.checked).length;
    const dirty = toggles.some((toggle) => toggle.checked !== snapshot.sources[toggle.name]);
    selected.textContent = `${numbers.format(count)} من ${numbers.format(toggles.length)} مفعّلة`;
    status.textContent = saving ? 'جارٍ حفظ الإعدادات…' : dirty ? 'تعديلات بانتظار الحفظ' : '';
    restore.disabled = saving || count === toggles.length;
    discard.disabled = save.disabled = saving || !dirty;
    for (const toggle of toggles) toggle.disabled = saving;
  }

  function setSources(sources) {
    for (const toggle of toggles) toggle.checked = sources[toggle.name];
    errorMessage.textContent = '';
    renderState();
  }

  form.addEventListener('change', () => {
    errorMessage.textContent = '';
    renderState();
  });
  restore.addEventListener('click', () => setSources(defaults));
  discard.addEventListener('click', () => setSources(snapshot.sources));
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (save.disabled) return;
    const sources = Object.fromEntries(toggles.filter((toggle) => toggle.checked !== snapshot.sources[toggle.name])
      .map((toggle) => [toggle.name, toggle.checked]));
    saving = true;
    errorMessage.textContent = '';
    renderState();
    try {
      const result = await api(endpoint, { method: 'PATCH', body: { follow_up: { sources } } });
      if (!panel.isConnected) return;
      snapshot = result.follow_up;
      setSources(snapshot.sources);
      updated.innerHTML = lastUpdate(context, snapshot);
      toast('تم حفظ إعدادات المتابعة.');
    } catch (error) {
      errorMessage.textContent = `تعذّر حفظ الإعدادات. ${error.message}`;
    } finally {
      saving = false;
      renderState();
    }
  });
  updated.innerHTML = lastUpdate(context, snapshot);
  renderState();
}

export async function renderSettings(context) {
  const { root, icon, api, escape } = context;
  root.innerHTML = `<section class="settings-view" aria-labelledby="settings-heading">
    ${context.featureHeading('إعدادات النظام', 'تحكّم في مصادر المواعيد التي تظهر في لوحة المتابعة.',
      `<a class="button secondary" href="#dashboard/alerts">${icon('calendar', 18)}عرض مواعيد المتابعة</a>`,
      ['bell', 'settings', 'shield'], { id: 'settings-heading' })}
    <section class="panel settings-panel" data-settings-panel></section>
  </section>`;
  const panel = root.querySelector('[data-settings-panel]');

  async function loadSettings() {
    panel.setAttribute('aria-busy', 'true');
    panel.innerHTML = '<div class="loading-block" role="status"><span class="loader"></span>جارٍ تحميل الإعدادات…</div>';
    try {
      const { follow_up } = await api(endpoint);
      if (panel.isConnected) settingsForm(context, panel, follow_up);
    } catch (error) {
      if (!panel.isConnected) return;
      panel.innerHTML = `<div class="settings-load-error">
        <p class="form-error" role="alert">تعذّر تحميل إعدادات المتابعة. ${escape(error.message)}</p>
        <button type="button" class="button secondary" data-settings-retry>${icon('history', 17)}إعادة المحاولة</button>
      </div>`;
      panel.querySelector('[data-settings-retry]').addEventListener('click', loadSettings, { once: true });
    } finally {
      panel.removeAttribute('aria-busy');
    }
  }

  await loadSettings();
}
