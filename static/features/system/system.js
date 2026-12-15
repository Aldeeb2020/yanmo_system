import { empty, escape as esc, featureHeading, icon, toast } from '/ui.js';
import { openAction } from '/system-actions.js';

const zones = { live: 'التشغيل الفعلي', staging: 'اختبار معزول', demo: 'بيئة تجريبية' };
const pages = {
  overview: ['صحة النظام', 'pulse'], backups: ['النسخ الاحتياطي', 'database'],
  storage: ['التخزين', 'server'], sessions: ['الجلسات', 'users'],
  updates: ['التحديثات والصيانة', 'refresh'], security: ['الأمان', 'shield'], log: ['سجل التشغيل', 'history'],
};
const kinds = { manual: 'يدوية', upgrade: 'قبل التحديث', interval: 'دورية', daily: 'يومية', weekly: 'أسبوعية', monthly: 'شهرية' };
const actions = {
  backup: 'نسخ احتياطي', check: 'فحص القاعدة', verify: 'فحص الحزمة', test: 'اختبار الاستعادة',
  maintenance: 'الصيانة', revoke: 'إدارة الجلسات', download: 'تنزيل', policy: 'الجدولة',
  release: 'إصدار النظام', mirror: 'النسخة الإضافية', prune: 'فترات الاحتفاظ', scheduler: 'الجدولة',
};
const time = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh',
});
const shortTime = new Intl.DateTimeFormat('ar-SA-u-nu-latn', { timeStyle: 'short', timeZone: 'Asia/Riyadh' });
const stamp = (value) => value ? `<time datetime="${new Date(value).toISOString()}">${time.format(value)}</time>` : '—';
const bytes = (n) => {
  const i = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)));
  return `<bdi dir="ltr">${Number((n / 1024 ** i).toFixed(i ? 1 : 0))} ${['B', 'KB', 'MB', 'GB', 'TB'][i]}</bdi>`;
};
const ttl = (ms) => ms < 60_000 ? 'أقل من دقيقة' : ms < 3600_000 ? `${Math.floor(ms / 60_000)} د` :
  `${Math.floor(ms / 3600_000)} س و${Math.floor(ms % 3600_000 / 60_000)} د`;
const cadence = (hours) => ({ 1: 'كل ساعة', 2: 'كل ساعتين', 12: 'كل 12 ساعة', 24: 'كل يوم' })[hours] || `كل ${hours} ساعات`;
const pill = (label, tone = '') => `<span class="ops-pill ${tone}">${label}</span>`;
const link = (page, text) => `<a class="ops-link" href="#system/${page}">${text}${icon('chevronLeft', 15)}</a>`;
const button = (action, title, symbol, id = '', style = 'secondary') =>
  `<button type="button" class="button ${style}" data-ops="${action}" data-id="${esc(id)}">${symbol ? icon(symbol, 17) : ''}${title}</button>`;
const row = (name, value) => `<div class="ops-kv"><span>${name}</span><strong>${value}</strong></div>`;
const panel = (title, body, extra = '', style = '') => `<section class="panel ops-panel ${style}"><header><h2>${title}</h2>${extra}</header>${body}</section>`;
const note = (text, tone = '', symbol = 'alert') => `<div class="ops-note ${tone}">${icon(symbol, 19)}<span>${text}</span></div>`;
const result = (event) => event?.status === 'ok' ? pill('ناجح', 'good') : event?.status === 'failed' ? pill('تعذّر', 'bad') : pill('لم يُفحص');
const metric = (page, symbol, name, value, description, tone = '') =>
  `<a class="panel ops-metric ${tone}" href="#system/${page}"><div>${icon(symbol, 19)}${name}${icon('chevronLeft', 16)}</div><strong>${value}</strong><small>${description}</small></a>`;

function capacity(volume) {
  const used = volume.total - volume.free;
  const percent = Math.round(used * 1000 / Math.max(1, volume.total)) / 10;
  return `<div class="ops-capacity"><div><strong>${bytes(volume.free)}</strong> متاحة من ${bytes(volume.total)}</div>
    <progress class="${percent >= 90 ? 'warning' : ''}" value="${used}" max="${volume.total}" aria-label="نسبة إشغال القرص"></progress>
    <small>${percent}% مستخدم على القرص</small></div>`;
}

function plan(s) {
  const p = s.policy;
  return `${row('النسخ التلقائي', p.enabled ? pill(cadence(p.interval), 'good') : pill('متوقف', 'warn'))}
    ${row('موعد النسخة اليومية', p.enabled ? `<bdi>${p.at}</bdi> بتوقيت الرياض` : '—')}
    ${row('النسخة القادمة', s.next ? stamp(s.next.at) : '—')}
    ${row('اختبار الاستعادة القادم', s.nextTest ? stamp(s.nextTest) : '—')}
    <div class="ops-actions">${s.mode === 'live' ? button('policy', 'ضبط الجدول', 'settings') : '<small>الجدولة متاحة في بيئة التشغيل الفعلي.</small>'}
    ${link('backups', 'كل النسخ')}</div>`;
}

function events(rows) {
  if (!rows.length) return empty('لا توجد عمليات', 'ستظهر عمليات الإدارة هنا.', 'history');
  return `<ol class="ops-events">${rows.map((event) => `<li><span class="ops-mark ${event.status}">${icon(event.status === 'ok' ? 'check' : 'alert', 17)}</span>
    <div><strong>${esc(actions[event.action] || event.action)}</strong> <small>· <bdi>${esc(event.actor)}</bdi></small>
    <p>${esc(event.detail)}</p></div>${stamp(event.occurred_at)}</li>`).join('')}</ol>`;
}

function overview(s) {
  const latest = s.list[0];
  const problem = s.latest.check?.status === 'failed';
  const space = s.volume.free < Math.max(1024 ** 3, (s.files.bytes + s.dbBytes) * 3);
  return `<div class="ops-metrics">
    ${metric('updates', 'pulse', 'حالة الخادم', s.maintenance ? 'تحت الصيانة' : 'يعمل الآن', 'مدة التشغيل · ' + ttl(s.now - s.started), s.maintenance ? 'warn' : 'good')}
    ${metric('backups', 'database', 'آخر نسخة محفوظة', latest ? shortTime.format(latest.time) : 'لا توجد نسخة',
      latest ? stamp(latest.time) : 'أنشئ أول نسخة مشفّرة', latest && s.latest.backup?.status !== 'failed' ? '' : 'warn')}
    ${metric('sessions', 'users', 'الجلسات السارية', s.sessions.length, 'لعدد ' + new Set(s.sessions.map((i) => i.login)).size + ' من الحسابات')}
    ${metric('storage', 'server', 'مساحة متاحة', bytes(s.volume.free), 'من إجمالي ' + bytes(s.volume.total), space ? 'warn' : '')}
    </div>
    ${space ? note('مساحة قرص البيانات منخفضة. راجع التخزين قبل النسخ أو الاستعادة.', 'warn') : ''}
    <div class="ops-grid">
      ${panel('سلامة البيانات', `<div class="ops-summary">${icon('shield', 25)}<div><strong>${problem ? 'تعذّر آخر فحص' : s.latest.check ? 'اجتازت القاعدة آخر فحص' : 'لم يُنفّذ فحص يدوي بعد'}</strong>
        <small>${s.latest.check ? stamp(s.latest.check.occurred_at) : 'تحقّق من سلامة الجداول والعلاقات بينها.'}</small></div></div>
        ${row('أرقام الأرشيف', s.archive)}${row('المرفقات المسجّلة', s.files.count + ' · ' + bytes(s.files.bytes))}
        ${row('آخر استعادة ناجحة', s.lastTest ? stamp(s.lastTest.occurred_at) : 'لم تُختبر بعد')}
        <div class="ops-actions">${button('check', 'فحص القاعدة', 'pulse')}${latest ? button('test', 'اختبار الاستعادة', 'refresh', latest.id) : ''}</div>`)}
      ${panel('خطة الحماية', plan(s), icon('clock'))}
    </div>
    ${panel('أحدث العمليات', events(s.events.slice(0, 4)), link('log', 'عرض السجل'))}`;
}

const checkBadge = (item) => item.check?.status === 'failed' ? pill('يحتاج مراجعة', 'bad') :
  item.test?.status === 'ok' ? pill('جُرّبت الاستعادة', 'good') : item.test?.status === 'failed' ? pill('تعذّرت الاستعادة', 'bad') :
  item.check?.status === 'ok' ? pill('تم الفحص', 'good') : pill('لم يُفحص هنا');

function backups(s, ui) {
  const filtered = s.list.filter((item) => ui.filter === 'all' || item.type === ui.filter);
  const page = filtered.slice(ui.offset, ui.offset + 8);
  const options = Object.entries({ all: 'كل الأنواع', ...kinds }).map(([id, title]) =>
    `<option value="${id}" ${id === ui.filter ? 'selected' : ''}>${title}</option>`).join('');
  const cards = page.map((item) => `<article class="ops-backup">
    <div class="ops-file">${icon('lock', 21)}<div><strong>${kinds[item.type]} · ${bytes(item.bytes)}</strong>
    <small>${stamp(item.time)}</small></div></div>
    <div>${checkBadge(item)}${s.mirror ? `<small>${item.mirror?.status === 'ok' ? 'نسخة إضافية مؤكدة' : 'لم تُؤكد النسخة الإضافية'}</small>` : ''}</div>
    <div class="ops-actions">${button('verify', 'فحص', 'shield', item.id)}
      ${button('test', 'اختبار الاستعادة', 'refresh', item.id)}
      <a href="/api/system/backups/${item.id}/download" class="button secondary" download>${icon('download', 16)}تنزيل</a>
      ${s.mirror && item.mirror?.status !== 'ok' ? button('mirror', 'نسخ إضافي', 'upload', item.id) : ''}</div></article>`).join('');
  const p = s.policy;
  return `<div class="ops-grid">${panel('الجدولة والاحتفاظ', `${row('النسخ التلقائي', p.enabled ? cadence(p.interval) + ' · يوميًا ' + p.at : pill('متوقف', 'warn'))}
      ${row('النسخة القادمة', s.next ? stamp(s.next.at) : '—')}
      ${row('اختبار الاستعادة', p.enabled ? 'كل ' + p.drillDays + ' يوم' : 'يدوي')}
      <p class="ops-muted">تُحفظ الدورية ${p.hours} ساعة، واليومية ${p.days} يومًا، والأسبوعية ${p.weeks} أسبوعًا، والشهرية ${p.months} شهرًا.</p>`,
      s.mode === 'live' ? button('policy', 'ضبط الجدول', 'settings') : '')}
    ${panel('حماية النسخ', `${row('التشفير', '<bdi>AES-256-GCM</bdi>')}
      ${row('بصمة المفتاح', s.key ? `<bdi>${esc(s.key)}</bdi>` : s.list.length ? pill('المفتاح غير متاح', 'bad') : 'يُنشأ مع أول نسخة')}
      ${row('وجهة إضافية', !s.mirror ? pill('غير مضبوطة', 'warn') : s.latest.mirror ? result(s.latest.mirror) : pill('مضبوطة'))}
      <p class="ops-muted">التنزيل يشمل الحزمة المشفّرة فقط. احفظ المفتاح منفصلًا خارج جهاز التشغيل.</p>`, button('guide', 'دليل الاستعادة', 'key'))}</div>
    ${panel('النسخ المحفوظة (' + filtered.length + ')', (cards || empty('لا توجد نسخ مطابقة', 'تظهر هنا الحزم المشفّرة التي يديرها هذا المركز.', 'database')) +
    pager(filtered.length, ui.offset, 8) + '<p class="ops-muted">النسخ اليدوية ونسخ ما قبل التحديث محفوظة دون حذف تلقائي. النسخ القديمة خارج المركز تظل في مكانها.</p>',
      `<select aria-label="نوع النسخة" data-ops-filter>${options}</select>`)}`;
}

function pager(count, offset, size) {
  return count <= size ? '' : `<div class="ops-pager">${offset ? button('previous', 'السابق', 'chevronRight') : ''}
    <span>${1 + offset} – ${Math.min(offset + size, count)} من ${count}</span>
    ${offset + size < count ? button('next', 'التالي', 'chevronLeft') : ''}</div>`;
}

function storage(s) {
  return `<div class="ops-grid">
    ${panel('قرص البيانات', capacity(s.volume) + row('قاعدة البيانات وسجل الكتابة', bytes(s.dbBytes)) +
      row('المرفقات', bytes(s.files.bytes)) + row('الحزم المشفّرة', bytes(s.backups)) +
      row('إجمالي هذه الملفات', bytes(s.dbBytes + s.files.bytes + s.backups)), icon('server'))}
    ${panel('تفاصيل التخزين', row('مرفقات السجلات وإصداراتها', s.files.documents.count + ' · ' + bytes(s.files.documents.bytes)) +
      (s.files.archive ? row('نسخ مستندات الأرشيف بما فيها المحذوفات', s.files.archive.count + ' · ' + bytes(s.files.archive.bytes)) : '') +
      row('مرفقات المعاملات', s.files.cases.count + ' · ' + bytes(s.files.cases.bytes)) +
      row('عدد النسخ المشفّرة', s.list.length) + row('المساحة المقترحة لاختبار آخر نسخة', s.list.length ? bytes(s.list[0].bytes * 3 + 64 * 1024 ** 2) : '—') +
      '<p class="ops-muted">يشمل الحساب الملفات المسجّلة وحزم هذا المركز. قد يحتوي القرص على ملفات أخرى.</p>', link('backups', 'النسخ'))}
    </div>${s.windows ? panel('قرص ويندوز ' + `<bdi>${esc(s.windows.drive)}</bdi>`, capacity(s.windows),
      s.windows.free < 1024 ** 3 ? pill('المساحة منخفضة', 'bad') : '') : ''}
    ${s.mirror ? note('تُرسل الحزم الجديدة إلى الوجهة المحددة على الخادم بعد تشفيرها، ويُفحص الملف المنسوخ هناك.', '', 'lock')
    : note('النسخ المحلية وحدها لا تكفي عند تعطل القرص. اضبط وجهة إضافية على جهاز مستقل واحفظ المفتاح في مكان منفصل.', 'warn')}`;
}

function sessions(s) {
  return panel('الجلسات السارية (' + s.sessions.length + ')', `<p class="ops-muted">قد يكون للحساب أكثر من جلسة. القائمة تعرض صلاحية تسجيل الدخول حتى إن أُغلق المتصفح.</p>` +
    s.sessions.map((entry) => `<article class="ops-session"><div class="ops-file">${icon('user')}<div><strong>${esc(entry.name)}</strong><small><bdi>${esc(entry.login)}</bdi></small></div></div>
      <div><bdi>${esc(entry.device || 'جلسة سابقة')}</bdi><small><bdi>${esc(entry.address || 'العنوان غير مسجّل')}</bdi></small></div>
      <div><small>الدخول · ${stamp(entry.started)}</small><small>الانتهاء · ${stamp(entry.expires)}</small></div>
      ${entry.current ? pill('جلستك الحالية', 'good') : button('revoke', 'إنهاء الجلسة', 'logout', entry.id)}</article>`).join(''),
    link('security', 'الأمان'));
}

function updates(s) {
  const upgrade = s.list.find((item) => item.type === 'upgrade');
  const active = s.maintenance;
  return `<div class="ops-grid">${panel('الإصدار الحالي', `<div class="ops-release"><bdi>v${esc(s.release)}</bdi>${pill(zones[s.mode])}</div>
    <p class="ops-muted">أضيف مركز التشغيل والنسخ الآلي المشفّر وفحص الاستعادة وإدارة الجلسات والصيانة.</p>
    ${row('إصدار قاعدة البيانات', s.migrations[0].version)}${row('محرك التشغيل', 'Node.js ' + esc(s.node))}
    ${row('آخر نسخة قبل التحديث', upgrade ? stamp(upgrade.time) : 'لا توجد')}
    <div class="ops-actions">${button('upgrade', 'نسخة قبل التحديث', 'database')}${upgrade ? button('test', 'اختبار النسخة', 'refresh', upgrade.id) : ''}</div>`)}
    ${panel('وضع الصيانة', `<p class="ops-muted">يوقف الوصول إلى أقسام العمل مؤقتًا لجميع الحسابات، ويُبقي مركز التشغيل متاحًا للمدير. أبلغ الموظفين ليحفظوا أعمالهم أولًا.</p>
    ${active ? row('ينتهي تلقائيًا', stamp(active.until)) + row('فعّله', esc(active.actor)) :
      '<ol class="ops-steps"><li>اختبر الإصدار على نسخة معزولة.</li><li>فعّل الصيانة واحفظ نسخة قبل التحديث.</li><li>شغّل الإصدار من الخادم وافحص القاعدة ثم أنهِ الصيانة.</li></ol>'}
      <div class="ops-actions">${button('maintenance', active ? 'إنهاء الصيانة' : 'تفعيل الصيانة', 'settings', '', active ? 'primary' : 'secondary')}
      ${button('guide', 'خطة الرجوع', 'history')}</div>`, active ? pill('مفعّل', 'warn') : pill('متوقف'))}</div>
    ${panel('آخر تحديثات قاعدة البيانات', s.migrations.map((m) => row(`<bdi>${esc(m.filename)}</bdi>`, stamp(Date.parse(m.applied_at)))).join(''))}`;
}

function security(s) {
  return `<div class="ops-grid">
    ${panel('التحكم في الوصول', row('الحسابات المفعّلة', s.users.active) + row('حسابات الإدارة', s.users.admins) +
      row('الجلسات السارية', s.sessions.length) + `<div class="ops-actions"><a class="button secondary" href="#users">${icon('shield', 17)}الحسابات والصلاحيات</a>${link('sessions', 'الجلسات')}</div>`)}
    ${panel('حماية الاتصال والنسخ', row('الاتصال الآمن', s.secure ? pill('HTTPS', 'good') : pill('HTTP', 'warn')) +
      row('صلاحية الجلسة', '8 ساعات') + row('مفتاح الاستعادة', s.key ? pill('موجود', 'good') : pill('غير متاح')) +
      row('وجهة النسخ الإضافية', s.mirror ? 'مضبوطة' : 'غير مضبوطة'))}
    </div>${s.secure ? '' : note('الاتصال الحالي غير مشفّر. يتيح الخادم تفعيل HTTPS بشهادة موثوقة ومفتاحها، أو عبر وكيل عكسي.', 'warn')}
    ${panel('مراجعة التغييرات', `<p class="ops-muted">راجع عمليات الموظفين على السجلات واستعد المحذوفات المتاحة حسب صلاحياتك.</p>
      <div class="ops-actions"><a href="#audit" class="button secondary">${icon('history', 17)}سجل العمليات</a><a href="#trash" class="button secondary">${icon('trash', 17)}سلة المحذوفات</a>${link('log', 'سجل التشغيل')}</div>`)}`;
}

function log(s, ui) {
  const list = s.events.filter((e) => ui.filter === 'all' || e.status === ui.filter);
  return panel('آخر عمليات التشغيل', events(list.slice(ui.offset, ui.offset + 15)) + pager(list.length, ui.offset, 15),
    `<select aria-label="حالة العملية" data-ops-filter>${Object.entries({ all: 'كل الحالات', ok: 'ناجحة', failed: 'متعذرة', warning: 'تنبيهات' })
      .map(([key, label]) => `<option value="${key}" ${ui.filter === key ? 'selected' : ''}>${label}</option>`).join('')}</select>`);
}

const views = { overview, backups, storage, sessions, updates, security, log };

export async function renderSystem(context, section) {
  const { root, api } = context;
  const page = Object.hasOwn(views, section) ? section : 'overview';
  const ui = { filter: 'all', offset: 0 };
  let state;
  let busy = false;
  let retry;
  function draw() {
    if (!root.isConnected) return;
    const s = state;
    const failure = Object.values(s.latest).filter((e) => e?.status === 'failed').sort((a, b) => b.id - a.id)[0];
    const running = busy || s.job?.operation;
    root.innerHTML = featureHeading('مركز التشغيل',
      `${zones[s.mode]} · الإصدار <bdi>${esc(s.release)}</bdi> · آخر تحديث ${shortTime.format(s.now)}`,
      `<div class="ops-actions">${button('manual', 'إنشاء نسخة الآن', 'database')}${button('reload', 'تحديث', 'refresh')}</div>`,
      ['database', 'shield', 'server']) +
      `<nav class="ops-tabs" aria-label="أقسام مركز التشغيل">${Object.entries(pages).map(([id, [title, symbol]]) =>
        `<a href="#system/${id}" ${page === id ? 'aria-current="page"' : ''}>${icon(symbol, 17)}${title}</a>`).join('')}</nav>
      <div class="ops-body">
        ${s.maintenance ? note(`وضع الصيانة مفعّل حتى ${stamp(s.maintenance.until)} · ${link('updates', 'إدارة الصيانة')}`, 'warn') : ''}
        ${failure ? note(esc(failure.detail) + ' ' + link('log', 'عرض السجل'), 'bad') : ''}
        ${running ? `<div class="ops-note" role="status"><span class="loader"></span>جارٍ تنفيذ عملية ${esc(actions[running] || 'إدارة النظام')}…</div>` : ''}
        ${views[page](s, ui)}
      </div>`;
    if (running) root.querySelectorAll('button[data-ops]:not([data-ops="reload"])').forEach((b) => { b.disabled = true; });
  }
  async function load() {
    clearTimeout(retry);
    if (!root.isConnected) return;
    state = await api('/api/system');
    if (!root.isConnected) return;
    draw();
    if (state.job) retry = setTimeout(() => load().catch((error) => toast(error.message, 'error')), 3000);
  }
  async function execute(action, path, body) {
    if (busy) return;
    busy = action;
    clearTimeout(retry);
    draw();
    try {
      const data = await api('/api/system/' + path, { method: 'POST', body });
      const messages = {
        manual: 'حُفظت النسخة المشفّرة وفُحصت بنجاح.', upgrade: 'حُفظت نسخة ما قبل التحديث.',
        policy: 'تم حفظ جدول النسخ.', verify: 'اكتمل فحص الحزمة بالمفتاح الحالي.',
        maintenance: data.maintenance ? 'تم تفعيل الصيانة.' : 'انتهت الصيانة وعاد الوصول للأقسام.',
        revoke: 'أُنهيت الجلسة المحددة.', check: 'اجتازت القاعدة فحص السلامة والعلاقات.',
        test: `نجحت الاستعادة المعزولة. ${data.count} مرفقًا و${data.archive} رقم أرشيف.`,
        mirror: 'تم التحقق من النسخة الإضافية.',
      };
      if (data.mirrored === false) toast('نجح الحفظ المحلي وتعذّر الحفظ في الوجهة الإضافية.', 'error');
      else toast(messages[action]);
      if (['manual', 'upgrade'].includes(action)) { ui.filter = 'all'; ui.offset = 0; }
    } catch (error) { toast(error.message, 'error'); }
    finally {
      busy = false;
      try {
        await load();
        const notice = document.querySelector('a.system-notice');
        if (notice && context.isAccountCurrent()) {
          const data = await api('/api/system/notice');
          notice.hidden = !data.message;
          notice.textContent = data.message;
        }
      } catch (error) { draw(); toast(error.message, 'error'); }
    }
  }
  await load();
  root.addEventListener('change', (event) => {
    if (!event.target.matches('[data-ops-filter]')) return;
    ui.filter = event.target.value;
    ui.offset = 0;
    draw();
  });
  root.addEventListener('click', async (event) => {
    const control = event.target.closest('[data-ops]');
    if (!control || busy) return;
    const { ops, id } = control.dataset;
    if (ops === 'reload') {
      try { await load(); } catch (error) { toast(error.message, 'error'); }
    } else if (ops === 'previous' || ops === 'next') {
      ui.offset = Math.max(0, ui.offset + (ops === 'next' ? 1 : -1) * (page === 'log' ? 15 : 8));
      draw();
    } else openAction(ops, id, state, execute, { stamp, kinds, cadence });
  });
}
