import assert from 'node:assert/strict';
import test from 'node:test';
import { Client, dateAfter, fixtures } from './helpers.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const file = { name: 'trash-check.png', mime: 'image/png', data: png.toString('base64') };
const companyData = { name: 'شركة اختبار سلة المحذوفات', cr_number: '0187630429', unified_number: '7987630412' };

async function discard(admin, path, kind) {
  const before = new Set((await admin.request('trash')).map(({ id }) => id));
  await admin.request(path, { method: 'DELETE' });
  const entries = (await admin.request('trash')).filter(({ id }) => !before.has(id));
  assert.equal(entries.length, 1, path);
  const [entry] = entries;
  assert.equal(entry.kind, kind);
  assert.equal(typeof entry.title, 'string');
  assert.equal(entry.actor, 'admin');
  assert.ok(Number.isFinite(Date.parse(entry.deleted_at)));
  return entry;
}

async function restore(client, entry, options = {}) {
  return client.request(`trash/${entry.id}/restore`, { method: 'POST', ...options });
}

async function checkFile(admin, path) {
  const response = await admin.fetch(path);
  assert.equal(response.status, 200);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), png);
}

test('trash is restricted to administrators and preserves deleted company records through identity conflicts', async (t) => {
  const { admin, origin } = await fixtures(t);
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request('trash', { status: 403 });
  await new Client(origin).request('trash', { status: 401 });

  const company = await admin.add('owners', companyData);
  const path = `owners/${company.id}`;
  const entry = await discard(admin, path, 'owners');
  await admin.request(path, { status: 404 });
  assert.ok(!(await admin.request('owners')).some(({ id }) => id === company.id));
  await restore(viewer, entry, { status: 403 });
  await restore(admin, entry, { includeCsrf: false, status: 403 });

  const replacement = await admin.add('owners', { ...companyData, name: 'شركة أخرى بنفس الأرقام' });
  await restore(admin, entry, { status: 409 });
  assert.equal((await admin.request(`owners/${replacement.id}`)).name, replacement.name);
  assert.ok((await admin.request('trash')).some(({ id }) => id === entry.id));
  await discard(admin, `owners/${replacement.id}`, 'owners');
  assert.deepEqual(await restore(admin, entry), { ok: true });
  const restored = await admin.request(path);
  for (const [key, value] of Object.entries(companyData)) assert.equal(restored[key], value);
  assert.ok(!(await admin.request('trash')).some(({ id }) => id === entry.id));
});

test('trash restores exact attachment bytes and keeps parent and replacement safeguards', async (t) => {
  const { admin } = await fixtures(t);
  const owner = await admin.add('owners', companyData);
  const car = await admin.add('cars', {
    name: 'سيارة اختبار الاستعادة', plate: 'QA 46932', model: '2024', serial: 'S46932', vin: 'VIN46932', owner_id: owner.id,
    insurance_expiry: dateAfter(60), inspection_expiry: dateAfter(60), registration_expiry: dateAfter(60),
  });
  const carPath = `cars/${car.id}`;
  const document = await admin.add(`${carPath}/documents`, { category: 'other', name: 'وثيقة اختبار الاستعادة', file });
  const documentPath = `${carPath}/documents/${document.id}`;
  const download = `${documentPath}/download`;
  const attachment = await discard(admin, `${documentPath}/attachment`, 'attachments');
  await admin.request(download, { status: 404 });
  const [withoutFile] = await admin.request(`${carPath}/documents`);
  assert.equal(withoutFile.id, document.id);
  assert.equal(withoutFile.filename, null);

  await admin.request(documentPath, { method: 'PATCH', body: { file: { ...file, name: 'replacement.png' } } });
  await restore(admin, attachment, { status: 409 });
  const [withReplacement] = await admin.request(`${carPath}/documents`);
  assert.equal(withReplacement.filename, `${car.name} - ${document.name}.png`);
  await discard(admin, `${documentPath}/attachment`, 'attachments');
  await restore(admin, attachment);
  await checkFile(admin, download);

  const deletedDocument = await discard(admin, documentPath, 'record_documents');
  assert.deepEqual(await admin.request(`${carPath}/documents`), []);
  const deletedCar = await discard(admin, carPath, 'cars');
  await restore(admin, deletedDocument, { status: 409 });
  await restore(admin, deletedCar);
  assert.equal((await admin.request(carPath)).owner_id, owner.id);
  await restore(admin, deletedDocument);
  const [restored] = await admin.request(`${carPath}/documents`);
  assert.equal(restored.id, document.id);
  assert.equal(restored.filename, `${car.name} - ${document.name}.png`);
  await checkFile(admin, download);
});

test('trash restores attendance days, salary terms, and the full employee membership', async (t) => {
  const { admin } = await fixtures(t);
  const [company] = await admin.request('owners');
  const base = `owners/${company.id}/attendance`;
  const [person] = (await admin.request(base)).person_options;
  const month = '2026-10';
  await admin.add(`${base}/employees`, {
    person_id: person.id, employee_code: 'TRASH-01', fingerprint_code: 'DEVICE-010', effective_month: month, monthly_salary: 3000,
    scheduled_in: '08:00', scheduled_out: '16:00',
  });
  const employee = `${base}/employees/${person.id}`;
  const dayPath = `${employee}/days/${month}-05`;
  const termPath = `${employee}/salary/2026-11`;
  const list = () => admin.request(`${base}?month=${month}&person_id=${person.id}`);
  await admin.request(dayPath, { method: 'PATCH', body: { actual_in: '09:00', actual_out: '16:00', deduction_override: 4.5 } });
  await admin.request(employee, { method: 'PATCH', body: { effective_month: '2026-11', monthly_salary: 3200 } });
  const original = await list();

  const day = await discard(admin, dayPath, 'attendance_days');
  assert.equal((await list()).days[4].recorded, false);
  await restore(admin, day);
  assert.deepEqual((await list()).days, original.days);

  const term = await discard(admin, termPath, 'attendance_terms');
  assert.equal((await list()).employees[0].salary_terms.length, 1);
  await restore(admin, term);
  assert.deepEqual((await list()).employees[0].salary_terms, original.employees[0].salary_terms);

  const membership = await discard(admin, employee, 'attendance_employees');
  assert.deepEqual((await admin.request(`${base}?month=${month}`)).employees, []);
  await restore(admin, membership);
  const result = await list();
  assert.deepEqual(result.days, original.days);
  assert.deepEqual(result.employees[0], original.employees[0]);
  assert.equal(result.employees[0].fingerprint_code, 'DEVICE-010');
});

test('trash restores deleted accounts without restoring old sessions or exposing credentials', async (t) => {
  const { origin, admin } = await fixtures(t);
  const login = 'trashed-qa-user';
  const password = 'test-trash-session-4851';
  const account = await admin.add('users', { login, name: 'حساب اختبار الاستعادة', password, permissions: ['cars:view'] });
  const user = new Client(origin);
  await user.login(login, password);
  const entry = await discard(admin, `users/${account.id}`, 'users');
  assert.ok(!(await admin.request('users')).some(({ id }) => id === account.id));
  await user.request('cars', { status: 401 });
  assert.doesNotMatch(JSON.stringify(entry), /password|scrypt|hash|salt|test-trash-session/);
  await restore(admin, entry);
  await user.request('cars', { status: 401 });
  await user.login(login, password);
  await user.request('cars');
  await user.request('trash', { status: 403 });
  assert.deepEqual((await admin.request('users')).find(({ id }) => id === account.id).permissions, account.permissions);
});
