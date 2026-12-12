import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../app.mjs';
import { Accounts } from '../yanmu/features/accounts/service.mjs';
import { reportData } from '../yanmu/reports/record-model.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { adminPassword, appFile, Client, dateAfter, fixtures, runCli, workspace } from './helpers.mjs';

function person(type, digit) {
  const bban = "0000000000000000010" + digit;
  const checksum = 98n - BigInt(bban + '281000') % 97n;
  return {
    type, name: type === 'saudi' ? 'أحمد التحقق' : 'مريم التحقق',
    birth_date: '1991-03-05', address: 'الرياض، حي الاختبار',
    doc_number: (type === 'saudi' ? '100428610' : '200428610') + digit,
    bank_account: "000478121" + digit, iban: "SA" + String(checksum).padStart(2, '0') + bban,
    mobile: "055601347" + digit, email: "check" + digit + "@example.com",
  };
}

function company(digit, fields = {}) {
  return {
    name: 'شركة التحقق ' + digit,
    cr_number: '010042861' + digit,
    unified_number: '700428611' + digit,
    ...fields,
  };
}

function arabicDigits(text) {
  return text.replace(/\d/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]);
}

function car(digit, ownerId, fields = {}) {
  return {
    name: "سيارة تحقق الترتيب " + digit, plate: "اختبار 563" + digit, model: 'سيدان تجريبية',
    serial: "000496152" + digit, vin: "1FTFW1E57JFA1034" + digit, owner_id: ownerId,
    insurance_expiry: dateAfter(30), inspection_expiry: dateAfter(30), registration_expiry: dateAfter(30),
    ...fields,
  };
}

test('vehicle relations, normalized search, independent deadlines and renewal audit', async (t) => {
  const { admin } = await fixtures(t);
  const employee = await admin.add('people', person('saudi', '1'));
  const replacementDriver = await admin.add('people', person('saudi', '5'));
  const firstCompany = await admin.add('owners', company('1'));
  const replacementCompany = await admin.add('owners', company('2'));
  const oldVehicle = car('1', firstCompany.id, {
    driver_id: employee.id, insurance_expiry: dateAfter(-1),
    inspection_expiry: dateAfter(0), registration_expiry: dateAfter(29),
  });
  const first = await admin.add('cars', oldVehicle);
  const second = await admin.add('cars', car('2', replacementCompany.id));
  assert.equal(first.owner_id, firstCompany.id);
  assert.equal(second.owner_id, replacementCompany.id);
  const q = encodeURIComponent('سيارة تحقق الترتيب');
  const sorted = await admin.request('cars?q=' + q);
  assert.deepEqual(sorted.map(({ id }) => id), [first.id, second.id]);
  const { statuses } = sorted[0];
  assert.equal(statuses.insurance.state, 'expired');
  assert.equal(statuses.insurance.days, -1);
  assert.equal(statuses.inspection.state, 'today');
  assert.equal(statuses.inspection.days, 0);
  assert.equal(statuses.registration.state, 'soon');
  assert.equal(statuses.registration.days, 29);
  assert.equal(sorted[1].statuses.insurance.state, 'valid');
  assert.equal(sorted[1].statuses.insurance.days, 30);
  const matches = await admin.request('cars?q=' + encodeURIComponent(arabicDigits(oldVehicle.serial)));
  assert.deepEqual(matches.map(({ id }) => id), [first.id]);
  for (const [field, state] of [['insurance', 'expired'], ['inspection', 'today'], ['registration', 'soon']]) {
    const matchingStatus = await admin.request("cars?q=" + q + "&" + field + "_status=" + state);
    assert.deepEqual(matchingStatus.map(({ id }) => id), [first.id]);
  }
  const detail = await admin.request("cars/" + first.id);
  assert.equal(detail.owner.cr_number, firstCompany.cr_number);
  assert.equal(detail.owner.unified_number, firstCompany.unified_number);
  assert.equal(detail.driver.id, employee.id);
  const employeeDetail = await admin.request("people/" + employee.id);
  assert(employeeDetail.cars.some(({ id }) => id === first.id));
  await admin.request("owners/" + firstCompany.id, { method: 'DELETE', status: 409 });
  await admin.request("people/" + employee.id, { method: 'DELETE', status: 409 });

  const renewed = await admin.request("cars/" + first.id, {
    method: 'PATCH', body: { owner_id: replacementCompany.id, driver_id: replacementDriver.id, insurance_expiry: dateAfter(90) },
  });
  assert.equal(renewed.owner_id, replacementCompany.id);
  assert.equal(renewed.driver_id, replacementDriver.id);
  assert.equal(renewed.statuses.insurance.days, 90);
  assert(!(await admin.request("people/" + employee.id)).cars.some(({ id }) => id === first.id));
  assert((await admin.request("people/" + replacementDriver.id)).cars.some(({ id }) => id === first.id));
  const audit = await admin.request('audit');
  const change = audit.find((event) => event.record_id === first.id &&
    ['owner_id', 'driver_id', 'insurance_expiry'].every((field) => event.changed_fields.includes(field)));
  assert.equal(change?.actor, 'admin');
  assert(change.occurred_at);
  assert(!JSON.stringify(audit).includes(employee.doc_number));
  assert(!JSON.stringify(audit).includes(firstCompany.cr_number));
  assert(!JSON.stringify(audit).includes(replacementCompany.unified_number));
});

test('vehicle ownership can switch between a registered person and a company independently of the driver', async (t) => {
  const { admin, dbPath, origin } = await fixtures(t);
  const owner = await admin.add('people', { ...person('saudi', '6'), name: 'مالك المركبة التجريبية' });
  const driver = await admin.add('people', { ...person('saudi', '7'), name: 'مستخدم المركبة التجريبية' });
  const firm = await admin.add('owners', company('4'));
  const input = car('6', undefined, { driver_id: driver.id });
  const missing = await admin.request('cars', {
    method: 'POST', status: 400, body: { ...input, owner_person_id: 'missing-person' },
  });
  assert(missing.fields.owner_person_id);
  const ambiguous = await admin.request('cars', {
    method: 'POST', status: 400, body: { ...input, owner_id: firm.id, owner_person_id: owner.id },
  });
  assert(ambiguous.fields.owner_person_id);

  const personal = await admin.add('cars', { ...input, owner_person_id: owner.id });
  const corporate = await admin.add('cars', car('7', firm.id));
  assert.equal(personal.owner_type, 'individual');
  assert.equal(personal.owner_person_id, owner.id);
  assert.equal(personal.owner_name, owner.name);
  assert.equal(personal.owner.name, owner.name);
  assert.equal(personal.driver.id, driver.id);
  assert.equal(corporate.owner_type, 'company');
  assert.equal(corporate.owner_person_id, null);
  assert.equal(corporate.owner.id, firm.id);
  const ownerSearch = await admin.request('cars?q=' + encodeURIComponent(owner.name));
  assert.deepEqual(ownerSearch.map(({ id }) => id), [personal.id]);
  const ownerFiltered = await admin.request('cars?owner_type=individual&q=' + encodeURIComponent(input.plate));
  assert.deepEqual(ownerFiltered.map(({ id }) => id), [personal.id]);
  const otherType = await admin.request('cars?owner_type=company&q=' + encodeURIComponent(input.plate));
  assert.deepEqual(otherType, []);
  const ownerDetails = await admin.request('people/' + owner.id);
  assert.deepEqual(ownerDetails.owned_cars.map(({ id }) => id), [personal.id]);
  assert.deepEqual(ownerDetails.cars, []);
  const driverDetails = await admin.request('people/' + driver.id);
  assert.deepEqual(driverDetails.cars.map(({ id }) => id), [personal.id]);
  assert.deepEqual(driverDetails.owned_cars, []);
  await admin.request('people/' + owner.id, { method: 'DELETE', status: 409 });

  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  const visible = await viewer.request('cars/' + personal.id);
  assert.equal(visible.owner.name, owner.name);
  const visibleJson = JSON.stringify(visible);
  assert(!visibleJson.includes(owner.doc_number));
  assert(!visibleJson.includes(owner.iban));
  const report = await viewer.fetch('reports/cars/' + personal.id + '.pdf');
  assert.equal(report.status, 200);
  assert.equal(report.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await report.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  const store = new Store(dbPath);
  try {
    const model = reportData('cars', personal.id, { store, permissions: new Set(['cars:view']) });
    assert(model.tables.some(({ rows }) => rows.some((row) => row.includes(owner.name))));
    assert(model.tables.some(({ rows }) => rows.some((row) => row.includes('نوع المالك المسجل') && row.includes('فرد'))));
  } finally {
    store.close();
  }

  const inherited = await admin.request('cars/' + corporate.id, { method: 'PATCH', body: { owner_person_id: owner.id } });
  assert.equal(inherited.owner_type, 'individual');
  assert.equal(inherited.owner_person_id, owner.id);
  assert.equal(inherited.owner_name, owner.name);
  assert.equal(inherited.owner_id, personal.owner_id);
  const moved = await admin.request('cars/' + personal.id, { method: 'PATCH', body: { owner_id: firm.id } });
  assert.equal(moved.owner_type, 'company');
  assert.equal(moved.owner_person_id, null);
  assert.equal(moved.owner.id, firm.id);
  assert.equal(moved.driver.id, driver.id);
  assert.deepEqual((await admin.request('owners/' + firm.id)).cars.map(({ id }) => id), [personal.id]);
  assert.deepEqual((await admin.request('people/' + owner.id)).owned_cars.map(({ id }) => id), [corporate.id]);
  await admin.request('cars/' + corporate.id, { method: 'PATCH', body: { owner_id: firm.id } });
  await admin.request('people/' + owner.id, { method: 'DELETE' });
  await admin.request('people/' + owner.id, { status: 404 });
});

test('the company registry validates, stores and exposes independent business numbers', async (t) => {
  const { origin, admin } = await fixtures(t);
  const missing = await admin.request('owners', {
    method: 'POST', status: 400, body: { name: 'شركة غير مكتملة' },
  });
  assert(missing.fields.cr_number && missing.fields.unified_number);
  await admin.request('owners', {
    method: 'POST', status: 400, body: {
      type: 'individual', name: 'مالك خارج السجل', doc_type: 'national_id', doc_number: '1004286111',
    },
  });
  const original = company('6', {
    activity: 'إدارة الأصول', city: 'الرياض', address: 'حي الاختبار',
    phone: '0112345678', email: 'company@example.com',
  });
  const created = await admin.add('owners', {
    ...original, cr_number: arabicDigits(original.cr_number), unified_number: arabicDigits(original.unified_number),
  });
  assert.equal(created.type, 'company');
  for (const [key, value] of Object.entries(original)) assert.equal(created[key], value);
  for (const field of ['cr_number', 'unified_number']) {
    const duplicate = await admin.request('owners', {
      method: 'POST', status: 409, body: company('7', { [field]: original[field] }),
    });
    assert(duplicate.fields[field]);
    const results = await admin.request('owners?q=' + encodeURIComponent(arabicDigits(original[field])));
    assert.deepEqual(results.map(({ id }) => id), [created.id]);
  }
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  const visible = await viewer.request('owners/' + created.id);
  assert.equal(visible.cr_number, original.cr_number);
  assert.equal(visible.unified_number, original.unified_number);
  await viewer.request('owners/' + created.id, { method: 'PATCH', body: { city: 'جدة' }, status: 403 });
  const edited = await admin.request('owners/' + created.id, { method: 'PATCH', body: { city: 'جدة' } });
  assert.equal(edited.city, 'جدة');
  assert.equal(edited.cr_number, original.cr_number);
  assert.equal(edited.unified_number, original.unified_number);
});

test('a person can be added by name alone and optional details can be added or cleared later', async (t) => {
  const { admin } = await fixtures(t);
  const first = await admin.add('people', { name: '  فرد جديد  ' });
  const second = await admin.add('people', {
    name: 'فرد جديد آخر', type: '', doc_number: '', birth_date: '', address: '', mobile: '', email: '', bank_account: '', iban: '',
  });
  assert.notEqual(first.id, second.id);
  assert.equal(first.name, 'فرد جديد');
  for (const person of [first, second]) {
    assert.equal(person.type, null);
    assert.equal(person.doc_number, null);
  }
  const missing = await admin.request('people', { method: 'POST', body: { name: '   ' }, status: 400 });
  assert.deepEqual(Object.keys(missing.fields), ['name']);

  const path = `people/${first.id}`;
  const updated = await admin.request(path, { method: 'PATCH', body: { doc_number: '1004286108', email: 'new@example.com' } });
  assert.equal(updated.doc_number, '1004286108');
  assert.equal(updated.type, null);
  const duplicate = await admin.request('people', {
    method: 'POST', body: { name: 'فرد برقم مكرر', doc_number: updated.doc_number }, status: 409,
  });
  assert.ok(duplicate.fields.doc_number);
  const cleared = await admin.request(path, { method: 'PATCH', body: { doc_number: '', email: '' } });
  assert.equal(cleared.doc_number, null);
  assert.equal(cleared.email, '');
});

test('the people registry sorts applicable identity expirations before missing dates', async (t) => {
  const { admin, dbPath } = await fixtures(t);
  const prefix = 'Expiry order fixture';
  const add = (suffix, fields) => admin.add('people', { name: `${prefix} ${suffix}`, ...fields });
  const noDate = await add('A', { type: 'saudi' });
  const unclassified = await add('B');
  const emptyDate = await add('C', { type: 'expat' });
  const sameDate = dateAfter(5);
  const thirdTie = await add('E', { type: 'saudi', national_id_expiry: sameDate });
  const firstTie = await add('D', { type: 'expat', residency_expiry: sameDate });
  const secondTie = await add('D', { type: 'saudi', national_id_expiry: sameDate });
  const far = await add('F', { type: 'expat', residency_expiry: dateAfter(45) });
  const overdue = await add('Y', { type: 'expat', residency_expiry: dateAfter(-1) });
  const upcoming = await add('Z', { type: 'saudi', national_id_expiry: dateAfter(2) });

  const db = new DatabaseSync(dbPath);
  try {
    // Retained legacy rows can have an empty date or an expiry with no classified identity type.
    const update = db.prepare('UPDATE people SET residency_expiry = ? WHERE id = ?');
    update.run('', emptyDate.id);
    update.run(dateAfter(-90), unclassified.id);
  } finally {
    db.close();
  }

  const tied = [firstTie.id, secondTie.id].sort();
  const expected = [overdue.id, upcoming.id, ...tied, thirdTie.id, far.id, noDate.id, unclassified.id, emptyDate.id];
  const ids = new Set(expected);
  const all = await admin.request('people');
  assert.deepEqual(all.filter(({ id }) => ids.has(id)).map(({ id }) => id), expected);

  const search = async (filters) => (
    await admin.request('people?' + new URLSearchParams({ q: prefix, ...filters }))
  ).map(({ id }) => id);
  assert.deepEqual(await search(), expected);
  assert.deepEqual(await search({ limit: 2, offset: 2 }), tied);
  assert.deepEqual(await search({ identity_status: 'soon' }), [upcoming.id, ...tied, thirdTie.id]);
  assert.deepEqual(await search({ type: 'expat' }), [overdue.id, firstTie.id, far.id, emptyDate.id]);

  const { people } = await admin.request('options');
  assert.deepEqual(people.filter(({ id }) => ids.has(id)).map(({ id }) => id), [
    noDate.id, unclassified.id, emptyDate.id, ...tied, thirdTie.id, far.id, overdue.id, upcoming.id,
  ]);
});

test('employee validation, identity and residence alerts, and server-enforced permissions', async (t) => {
  const { origin, admin } = await fixtures(t);
  const expatFields = person('expat', '2');
  const invalid = await admin.request('people', {
    method: 'POST', status: 400, body: {
      ...expatFields, residency_expiry: dateAfter(1), mobile: '123', email: 'bad', iban: 'SA0000',
    },
  });
  assert(invalid.fields.mobile && invalid.fields.email && invalid.fields.iban);
  const expat = await admin.add('people', expatFields);
  assert.equal(expat.statuses.residency.state, 'missing');
  await admin.request(`people/${expat.id}`, { method: 'PATCH', body: { residency_expiry: dateAfter(1) } });
  const duplicate = await admin.request('people', {
    method: 'POST', status: 409, body: { ...expatFields, residency_expiry: dateAfter(1) },
  });
  assert(duplicate.fields.doc_number);
  const employee = await admin.request("people/" + expat.id);
  assert.equal(employee.bank_account, expatFields.bank_account);
  assert.equal(employee.statuses.residency.state, 'soon');
  assert.equal(employee.national_id_expiry, null);
  const saudi = await admin.add('people', { name: 'فرد سعودي لاختبار الهوية', type: 'saudi' });
  assert.equal(saudi.statuses.national_id.state, 'missing');
  const invalidIdDate = await admin.request(`people/${saudi.id}`, {
    method: 'PATCH', body: { national_id_expiry: '2025-02-30' }, status: 400,
  });
  assert.ok(invalidIdDate.fields.national_id_expiry);
  const renewed = await admin.request(`people/${saudi.id}`, {
    method: 'PATCH', body: { national_id_expiry: dateAfter(2) },
  });
  assert.deepEqual([renewed.national_id_expiry, renewed.residency_expiry], [dateAfter(2), null]);
  assert.equal(renewed.statuses.national_id.state, 'soon');
  const dashboard = await admin.request('dashboard');
  const group = dashboard.groups.find(({ key }) => key === 'residency');
  assert(group.items.some(({ id, kind }) => id === expat.id && kind === 'people'));
  const nationalAlerts = dashboard.groups.find(({ key }) => key === 'national_id');
  assert(nationalAlerts.items.some(({ id, kind, date }) => id === saudi.id && kind === 'people' && date === dateAfter(2)));
  const employees = await admin.request('people?type=expat&residency_status=soon');
  assert(employees.some(({ id }) => id === expat.id));
  assert(!employees.some(({ id }) => id === saudi.id));
  const expiring = await admin.request('people?identity_status=soon');
  assert(expiring.some(({ id }) => id === expat.id));
  assert(expiring.some(({ id }) => id === saudi.id));
  const owner = await admin.add('owners', company('3'));
  const vehicle = await admin.add('cars', car('3', owner.id, { driver_id: expat.id }));

  const viewer = new Client(origin);
  await viewer.request('people', { status: 401 });
  await viewer.login('viewer', 'demo-viewer');
  const visibleEmployee = await viewer.request("people/" + expat.id);
  for (const field of ['doc_number', 'bank_account', 'iban']) {
    assert(!Object.hasOwn(visibleEmployee, field));
  }
  assert.equal((await viewer.request(`people/${saudi.id}`)).national_id_expiry, dateAfter(2));
  const visibleVehicle = await viewer.request("cars/" + vehicle.id);
  assert.equal(visibleVehicle.owner.cr_number, owner.cr_number);
  assert(!Object.hasOwn(visibleVehicle.driver, 'doc_number'));
  assert(!JSON.stringify(await viewer.request('options')).includes(expatFields.doc_number));
  const hiddenSearch = await viewer.request('people?q=' + expatFields.doc_number);
  assert(!hiddenSearch.some(({ id }) => id === expat.id));
  await viewer.request("cars/" + vehicle.id, {
    method: 'PATCH', body: { insurance_expiry: dateAfter(45) }, status: 403,
  });
  await viewer.request('users', { status: 403 });
  await admin.request("cars/" + vehicle.id, {
    method: 'PATCH', body: { insurance_expiry: dateAfter(45) }, status: 403, includeCsrf: false,
  });

  const password = 'test-car-permission-12';
  const role = await admin.add('users', {
    login: 'fleet-view', name: 'مستخدم تحقق الأسطول', password, permissions: ['cars:view'],
  });
  const limited = new Client(origin);
  await limited.login(role.login, password);
  await limited.request("cars/" + vehicle.id);
  await limited.request('people', { status: 403 });
  await admin.request("users/" + role.id, { method: 'PATCH', body: { permissions: ['cars:view', 'cars:edit'] } });
  const limitedRenewal = await limited.request("cars/" + vehicle.id, {
    method: 'PATCH', body: { insurance_expiry: dateAfter(45) },
  });
  assert.equal(limitedRenewal.insurance_expiry, dateAfter(45));
  await admin.request("users/" + role.id, { method: 'PATCH', body: { active: false } });
  await limited.request('cars', { status: 401 });
  await admin.request("users/" + role.id, { method: 'PATCH', body: { active: true } });
  await limited.login(role.login, password);
  const { user } = await admin.request('me');
  await admin.request('users/' + user.id, { method: 'DELETE', status: 400 });
  await admin.request('users/' + role.id, { method: 'DELETE' });
  await limited.request('cars', { status: 401 });
  assert(!(await admin.request('users')).some(({ id }) => id === role.id));
  assert((await admin.request('audit')).some(({ kind, record_id, event_type }) =>
    kind === 'users' && record_id === role.id && event_type === 'delete'));
});

test('a copied prior database migrates company numbers and preserves historical relations', async (t) => {
  const env = workspace(t);
  const legacyPath = env.file('legacy.db');
  const stagedPath = env.file('staged.db');
  const password = 'old-admin-pass-1124';
  const employee = person('expat', '4');
  const store = new Store(legacyPath);
  try {
    store.migrate(4);
    assert.equal(store.db.prepare('SELECT count(*) AS total FROM schema_migrations').get().total, 4);
    await new Accounts(store.db).createInitial('original-admin', 'مدير سابق', password);
    store.db.prepare('INSERT INTO people VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
      'person-legacy', employee.type, employee.name, employee.birth_date, employee.address,
      employee.doc_number, null, employee.bank_account, employee.iban, employee.mobile, employee.email,
    );
    store.db.prepare("INSERT INTO owners (id,type,person_id) VALUES (?, 'individual', ?)").run('owner-legacy', 'person-legacy');
    const oldCompany = store.db.prepare(
      "INSERT INTO owners (id,type,name,doc_type,doc_number) VALUES (?, 'company', ?, ?, ?)",
    );
    oldCompany.run('company-legacy-cr', 'شركة قديمة برقم سجل تجاري', 'cr', '0100428618');
    oldCompany.run('company-legacy-unified', 'شركة قديمة برقم موحد', 'unified', '7004286119');
    const oldCar = store.db.prepare('INSERT INTO cars VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    oldCar.run(
      'car-legacy', 'سيارة قديمة', 'قديم 4521', 'سيدان', '000123', '000456',
      'owner-legacy', 'person-legacy', null, null, null,
    );
    oldCar.run(
      'car-legacy-cr', 'سيارة شركة قديمة', 'قديم 4522', 'سيدان', '000124', '000457',
      'company-legacy-cr', null, dateAfter(1), dateAfter(29), dateAfter(30),
    );
    oldCar.run(
      'car-legacy-unified', 'سيارة شركة قديمة', 'قديم 4523', 'سيدان', '000125', '000458',
      'company-legacy-unified', 'person-legacy', dateAfter(2), dateAfter(29), dateAfter(30),
    );
    store.db.prepare('INSERT INTO audit_events (event_type,kind,record_id,actor,changed_fields,occurred_at) VALUES (?,?,?,?,?,?)').run(
      'update', 'cars', 'car-legacy-cr', 'original-admin', '["owner_id"]', new Date().toISOString(),
    );
  } finally {
    store.close();
  }
  runCli(['backup', '--db', legacyPath, '--out', stagedPath]);
  const upgraded = new Store(stagedPath);
  try {
    upgraded.migrate();
    upgraded.migrate();
    assert(upgraded.db.prepare('SELECT count(*) AS total FROM schema_migrations').get().total >= 5);
    assert.deepEqual(upgraded.db.prepare('PRAGMA foreign_key_check').all(), []);
    const permissions = new Set([
      'cars:view', 'cars:edit', 'people:view', 'owners:view', 'owners:edit', 'sensitive:view', 'users:admin',
    ]);
    const session = await new Accounts(upgraded.db).login('original-admin', password);
    assert.equal(session.user.login, 'original-admin');
    assert(upgraded.list_audit(permissions).some(({ record_id, actor }) => record_id === 'car-legacy-cr' && actor === 'original-admin'));
    const legacy = upgraded.get('cars', 'car-legacy', permissions);
    assert.equal(legacy.owner.id, 'owner-legacy');
    assert.equal(legacy.owner.type, 'individual');
    assert.equal(legacy.owner.name, employee.name);
    assert.equal(legacy.owner_person_id, 'person-legacy');
    const legacyPerson = upgraded.get('people', 'person-legacy', permissions);
    assert.equal(legacyPerson.doc_number, employee.doc_number);
    assert.deepEqual(legacyPerson.owned_cars.map(({ id }) => id), ['car-legacy']);
    const masked = upgraded.get('cars', 'car-legacy', new Set(['cars:view']));
    assert(!Object.hasOwn(masked.owner, 'doc_number'));
    assert.equal(legacy.driver.id, 'person-legacy');
    assert.equal(legacy.statuses.insurance.state, 'missing');
    assert.equal(legacy.statuses.insurance.label, 'التاريخ غير مسجل');
    assert.equal(upgraded.get('people', 'person-legacy', permissions).statuses.residency.state, 'missing');
    const companies = upgraded.list('owners', {}, permissions);
    assert.deepEqual(companies.map(({ id }) => id).sort(), ['company-legacy-cr', 'company-legacy-unified']);
    assert(!upgraded.refs('owners', permissions).some(({ id }) => id === 'owner-legacy'));
    assert.throws(() => upgraded.get('owners', 'owner-legacy', permissions), { status: 404 });
    const crCompany = upgraded.get('cars', 'car-legacy-cr', permissions).owner;
    const unifiedCompany = upgraded.get('cars', 'car-legacy-unified', permissions).owner;
    assert.equal(crCompany.id, 'company-legacy-cr');
    assert.equal(crCompany.cr_number, '0100428618');
    assert.equal(crCompany.unified_number, null);
    assert.equal(unifiedCompany.id, 'company-legacy-unified');
    assert.equal(unifiedCompany.cr_number, null);
    assert.equal(unifiedCompany.unified_number, '7004286119');
    assert.throws(() => upgraded.save('cars', car('8', 'owner-legacy'), 'original-admin', permissions), { status: 400 });
    assert.throws(() => upgraded.save(
      'cars', { owner_id: 'owner-legacy' }, 'original-admin', permissions, 'car-legacy-cr',
    ), { status: 400 });
    const updated = upgraded.save('cars', { name: 'السيارة القديمة بعد التحديث' }, 'original-admin', permissions, 'car-legacy');
    assert.equal(updated.owner_id, 'owner-legacy');
    const completed = upgraded.save(
      'owners', { unified_number: '7004286118' }, 'original-admin', permissions, 'company-legacy-cr',
    );
    assert.equal(completed.cr_number, '0100428618');
    assert.equal(completed.unified_number, '7004286118');
    assert.equal(upgraded.get('cars', 'car-legacy-cr', permissions).owner.unified_number, completed.unified_number);
  } finally {
    upgraded.close();
  }
  const original = new DatabaseSync(legacyPath, { readOnly: true });
  try {
    assert.equal(original.prepare('SELECT count(*) AS total FROM schema_migrations').get().total, 4);
    assert.equal(original.prepare("SELECT doc_number FROM owners WHERE id = 'company-legacy-cr'").get().doc_number, '0100428618');
  } finally {
    original.close();
  }
});

test('SQLite backup restores records and users but closes existing sessions', async (t) => {
  const { env, dbPath, admin } = await fixtures(t);
  const source = await admin.request('cars');
  const owner = await admin.add('owners', company('4', { name: 'شركة اختبار النسخ' }));
  const vehicle = await admin.add('cars', car('4', owner.id));
  const snapshot = env.file('snapshot.db');
  const restored = env.file('restored.db');
  runCli(['backup', '--db', dbPath, '--out', snapshot]);
  runCli(['restore', '--from', snapshot, '--db', restored]);
  assert.throws(() => runCli(['restore', '--from', snapshot, '--db', restored]));
  await assert.rejects(createApp({ dbPath: restored }), /base|بيانات|demo/i);
  const restoredOrigin = await env.start(restored);
  const newClient = new Client(restoredOrigin, admin.cookie);
  await newClient.request('me', { status: 401 });
  await newClient.login();
  const cars = await newClient.request('cars');
  assert.equal(cars.length, source.length + 1);
  assert.equal((await newClient.request("cars/" + vehicle.id)).owner.id, owner.id);
});

test('live setup creates an administrator and a database separate from demo', async (t) => {
  const env = workspace(t);
  const dbPath = env.file('live.db');
  const password = 'local-admin-pass-1124';
  execFileSync(process.execPath, [appFile, 'init-admin', '--login', 'operations', '--db', dbPath], {
    timeout: 10_000, input: password + '\n',
  });
  const origin = await env.start(dbPath, false);
  const client = new Client(origin);
  assert.equal((await client.request('config')).demo, false);
  await client.request('login', { method: 'POST', body: { login: 'admin', password: adminPassword }, status: 401 });
  const session = await client.login('operations', password);
  assert(session.user.permissions.includes('users:admin'));
  assert.deepEqual(await client.request('cars'), []);
  await assert.rejects(createApp({ dbPath, demo: true }), /بيانات/);
});

test('LAN promotion preserves records and attachments while retiring demo access', async (t) => {
  const { env, dbPath, admin } = await fixtures(t);
  const demoUser = (await admin.request('me')).user;
  const [vehicle] = await admin.request('cars');
  const path = `cars/${vehicle.id}`;
  const attachment = Buffer.from('%PDF-1.4\n%%EOF\n');
  const document = await admin.add(`${path}/documents`, {
    name: 'مرفق الترقية', category: 'other',
    file: { name: 'migration.pdf', mime: 'application/pdf', data: attachment.toString('base64') },
  });
  const staff = await admin.add('users', {
    login: 'staff-test', name: 'موظف اختباري', permissions: ['cars:view'], password: 'test-staff-4587',
  });
  const live = env.file('network.db');
  const args = [appFile, 'promote-demo', '--from', dbPath, '--db', live];
  const promote = (password) => execFileSync(process.execPath, args, {
    timeout: 10_000, input: password + '\n', stdio: ['pipe', 'pipe', 'pipe'],
  });
  assert.throws(() => promote('short'));
  assert.equal(existsSync(live), false);
  assert.equal(existsSync(live + '.files'), false);
  const password = 'new-network-admin-3921';
  promote(password);
  assert.throws(() => promote(password));

  const origin = await env.start(live, false);
  const client = new Client(origin, admin.cookie);
  await client.request('me', { status: 401 });
  await client.request('login', { method: 'POST', body: { login: 'admin', password: adminPassword }, status: 401 });
  assert.equal((await client.login('admin', password)).user.id, demoUser.id);
  assert.equal((await client.request(path)).id, vehicle.id);
  assert.equal((await client.request('users')).find(({ login }) => login === 'viewer').active, false);
  const download = await client.fetch(`${path}/documents/${document.id}/download`);
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), attachment);
  assert.equal((await new Client(origin).login('staff-test', 'test-staff-4587')).user.id, staff.id);
  assert.equal((await admin.request('config')).demo, true);
  await new Client(admin.origin).login('viewer', 'demo-viewer');
});
