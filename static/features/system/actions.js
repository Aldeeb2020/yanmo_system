import { dialog, escape as esc, icon } from '/ui.js';

function confirmAction(title, html, action, submit, danger = false) {
  const node = dialog(title, `<form class="ops-form">${html}<div class="ops-actions">
    <button type="button" class="button secondary" data-dismiss autofocus>إلغاء</button>
    <button class="button ${danger ? 'danger' : 'primary'}" type="submit">${action}</button></div></form>`);
  node.querySelector('[data-dismiss]').onclick = () => node.close();
  const form = node.querySelector('form');
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const values = new FormData(form);
    node.close();
    submit(values);
  }, { once: true });
  return node;
}

function policyForm(current, execute, cadence) {
  const fields = [
    ['hours', 'الدورية بالساعات', 24, 168], ['days', 'اليومية بالأيام', 7, 120],
    ['weeks', 'الأسبوعية بالأسابيع', 1, 52], ['months', 'الشهرية بالشهور', 1, 60],
    ['drillDays', 'الفاصل بين اختبارات الاستعادة بالأيام', 1, 30],
  ];
  const node = confirmAction('جدول النسخ والاحتفاظ', `<label class="ops-toggle"><input type="checkbox" name="enabled" ${current.enabled ? 'checked' : ''}>
      <span>تفعيل النسخ التلقائي واختبار الاستعادة</span></label>
    <div class="ops-fields"><label>التكرار<select name="interval">${[1,2,4,6,12,24].map((n) =>
      `<option value="${n}" ${current.interval === n ? 'selected' : ''}>${cadence(n)}</option>`).join('')}</select></label>
      <label>النسخة اليومية بتوقيت الرياض<input name="at" type="time" required value="${esc(current.at)}"></label></div>
    <h3>فترات الاحتفاظ</h3><div class="ops-fields">
    ${fields.map(([name, label, min, max]) => `<label>${label}<input type="number" required name="${name}" min="${min}" max="${max}" value="${current[name]}"></label>`).join('')}</div>
    <p class="ops-muted">يُحفظ النسخ الأسبوعي يوم الأحد والشهري أول كل شهر. تُطبّق فترات الاحتفاظ بعد نجاح النسخ التلقائي التالي. يجب أن يظل الخادم قيد التشغيل.</p>
    <p class="ops-note warn" data-disable hidden>ستتوقف النسخ الدورية واختبارات الاستعادة التلقائية حتى تعيد تفعيلها. يظل النسخ اليدوي متاحًا.</p>`,
    'حفظ الجدول', (values) => execute('policy', 'policy', {
      revision: current.revision, enabled: values.has('enabled'), at: values.get('at'), interval: Number(values.get('interval')),
      ...Object.fromEntries(fields.map(([name]) => [name, Number(values.get(name))])),
    }));
  const check = node.querySelector('[name="enabled"]');
  const toggle = () => { node.querySelector('[data-disable]').hidden = check.checked; };
  check.addEventListener('change', toggle);
  toggle();
}

export function openAction(action, id, state, execute, { stamp, kinds, cadence }) {
  if (action === 'policy') return policyForm(state.policy, execute, cadence);
  if (action === 'check') return execute('check', 'check', {});
  if (action === 'manual' || action === 'upgrade') {
    return confirmAction(action === 'manual' ? 'إنشاء نسخة مشفّرة' : 'نسخة قبل التحديث',
      `<p>ستضم النسخة قاعدة البيانات و${state.files.count} مرفقًا مسجّلًا. سيجري فحصها قبل حفظها على الخادم${state.mirror ? ' ونسخها إلى الوجهة الإضافية' : ''}.</p>
      <div class="ops-note">${icon('key', 18)}احتفظ بمفتاح الاستعادة خارج جهاز التشغيل. يلزم المفتاح لفتح النسخ على جهاز آخر.</div>`,
      'إنشاء النسخة', () => execute(action, 'backups', { type: action }));
  }
  if (action === 'guide') {
    return dialog('الاستعادة والرجوع إلى إصدار سابق', `<div class="ops-form"><h3>حفظ نسخة قابلة للاستعادة</h3>
      <p>نزّل الحزمة المشفّرة بصيغة <bdi>YMB</bdi>. يحتفظ الخادم بالمفتاح بجوار القاعدة في ملف ينتهي بـ <bdi>.recovery-key</bdi>. احتفظ بنسخة من المفتاح في مكان آمن ومنفصل.</p>
      <h3>قبل تبديل النسخة الفعلية</h3>
      <ol class="ops-steps"><li>استخدم «اختبار الاستعادة» لفحص الحزمة والمرفقات على نسخة مؤقتة.</li>
      <li>فعّل الصيانة وخذ نسخة حديثة. ستحتاج إلى مراجعة أي تغييرات أُدخلت بعد تاريخ النسخة المستعادة.</li>
      <li>على الخادم استخدم أمر <bdi>recover</bdi> إلى مسار جديد وفق دليل التشغيل. راجع السجلات والمرفقات على نسخة مستقلة أولًا.</li>
      <li>عند الرجوع لإصدار سابق، شغّل كود ذلك الإصدار مع نسخة متوافقة معه من قبل التحديث. احتفظ بالنسخة الحالية حتى اكتمال التحقق.</li></ol>
      <p class="ops-note">${icon('shield', 19)}اختبار الاستعادة لا يستبدل قاعدة الشركة. يتطلب التحويل الفعلي وصولًا محليًا إلى الخادم.</p></div>`);
  }
  if (action === 'maintenance') {
    const active = state.maintenance;
    return confirmAction(active ? 'إنهاء الصيانة' : 'تفعيل وضع الصيانة',
      active ? '<p>سيتمكن المستخدمون من الوصول إلى أقسام العمل فورًا.</p>' :
      `<p>سيتوقف الوصول لأقسام العمل، وقد يفقد الموظفون تعديلات لم يحفظوها. يظل مركز التشغيل متاحًا للمدير.</p>
       <label>الانتهاء التلقائي<select name="minutes"><option value="15">بعد 15 دقيقة</option>
       <option value="30">بعد 30 دقيقة</option><option value="60">بعد ساعة</option><option value="120">بعد ساعتين</option></select></label>
       <label class="ops-toggle"><input type="checkbox" required>تأكدت من حفظ أعمال الموظفين</label>`,
      active ? 'إنهاء الصيانة' : 'تفعيل الصيانة', (form) => execute('maintenance', 'maintenance', {
        enabled: !active, minutes: Number(form.get('minutes')), previous: active?.until || 0,
      }), !active);
  }
  if (action === 'revoke') {
    const session = state.sessions.find((s) => s.id === id);
    if (!session || session.current) return;
    return confirmAction('إنهاء جلسة', `<p>سيحتاج <strong>${esc(session.name)}</strong> إلى تسجيل الدخول مرة أخرى على هذا الجهاز. تظل جلساته الأخرى مفتوحة.</p>
      <small>${esc(session.device || '')} · ${stamp(session.started)}</small>`,
      'إنهاء الجلسة', () => execute('revoke', 'revoke', { id }), true);
  }
  const backup = state.list.find((item) => item.id === id);
  if (!backup) return;
  const run = () => execute(action, `backups/${id}/${action}`, {});
  if (action === 'verify' || action === 'mirror') return run();
  if (action === 'test') {
    return confirmAction('اختبار الاستعادة', `<p><strong>نسخة ${kinds[backup.type]}</strong> · ${stamp(backup.time)}</p>
      <p>سيفكّ النظام تشفير الحزمة ويستعيدها في مجلد مؤقت، ويفحص قاعدة البيانات والمرفقات ثم يزيل نسخة الاختبار.</p>
      <p class="ops-note">${icon('shield', 19)}ستظل قاعدة التشغيل وجلسات الموظفين كما هي.</p>`, 'بدء الاختبار', run);
  }
}
