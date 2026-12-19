import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../yanmu/db/store.mjs';
import { Audit } from '../yanmu/features/audit/service.mjs';
import { listEvents } from '../yanmu/features/audit/query.mjs';
import { readXlsx } from '../yanmu/formats/workbook.mjs';
import { Client, fixtures, workspace } from './helpers.mjs';

const events = (client, query = {}) => client.request('audit/events?' + new URLSearchParams(query));
const details = (client, key) => client.request('audit/events/' + key);
const update = (client, path, body) => client.request(path, { method: 'PATCH', body });
const one = async (client, query) => (await details(client, (await events(client, query)).rows[0].id)).item;
const field = (item, key) => item.changes.find((change) => change.field === key);
const permissions = new Set(['users:admin', 'people:view']);

test('audit backfills over 300 historical events once, remains append-only, and uses Riyadh calendar boundaries', (t) => {
  const path = workspace(t).file('before.db');
  const store = new Store(path);
  try {
    store.migrate(36);
    const insert = store.db.prepare(`INSERT INTO audit_events(event_type,kind,record_id,actor,changed_fields,occurred_at)
      VALUES ('update','people','existing','original','["name"]',?)`);
    store.transaction(() => {
      for (let i = 0; i < 310; i++) insert.run('2026-12-12T20:59:59.999Z');
      insert.run('2026-12-12T21:00:00.000Z');
      insert.run('2026-12-13T20:59:59.999Z');
      insert.run('2026-12-13T21:00:00.000Z');
    });
    assert.deepEqual(store.migrate(), [37, 38, 39]);
    new Audit(store);
    const get = (query) => listEvents(store.db, new URLSearchParams(query), permissions);
    const last = get({ page: 13 });
    assert.equal(last.total, 313);
    assert.equal(last.rows.length, 13);
    assert.equal(last.rows.at(-1).id, 1);
    assert(last.rows.every((row) => row.historical));
    const middle = get({ from: '2026-12-13', to: '2026-12-13', sort: 'oldest' });
    assert.deepEqual(middle.rows.map((row) => row.id), [311, 312]);
    const row = store.db.prepare('SELECT * FROM audit_ledger WHERE id=1').get();
    assert.equal(JSON.parse(row.changes)[0].before, undefined);
    for (const statement of ["UPDATE audit_ledger SET title='x' WHERE id=1", 'DELETE FROM audit_ledger WHERE id=1',
      'INSERT OR REPLACE INTO audit_ledger SELECT * FROM audit_ledger WHERE id=1']) {
      assert.throws(() => store.db.exec(statement), /cannot be/);
    }
    assert.throws(() => store.transaction(() => {
      insert.run('2026-12-13T21:00:00.000Z');
      assert.equal(get({}).total, 314);
      throw new Error('deliberate rollback');
    }), /deliberate rollback/);
    assert.equal(get({}).total, 313);
  } finally { store.close(); }
  const reopened = new Store(path);
  try {
    new Audit(reopened);
    assert.equal(reopened.db.prepare('SELECT count(*) AS n FROM audit_ledger').get().n, 313);
  } finally { reopened.close(); }
});

test('archive trace follows a moved file through deletion and restore, with scoped exports and links', async (t) => {
  const { admin } = await fixtures(t);
  const file = await admin.add('archive', { cabinet_no: '١', file_no: 61, name: 'اتفاقيات الاختبار' });
  const path = 'archive/' + file.id;
  await update(admin, path, { revision: 1, cabinet_no: 3, name: 'اتفاقيّات الفرع', notes: 'ملاحظات غير منشورة' });
  const item = await one(admin, { q: '٣_٦١', action: 'update', actor: 'admin', section: 'archive' });
  assert.equal(item.actor_name, 'مدير النظام');
  assert.equal(item.historical, false);
  assert(item.device && item.address);
  assert.deepEqual(field(item, 'cabinet_no'), { field: 'cabinet_no', label: 'رقم الدولاب', before: '1', after: '3' });
  assert.equal(field(item, 'notes').hidden, true);
  assert.equal((await events(admin, { q: 'اتفاقيات الفرع' })).rows[0].id, item.id);
  assert.equal((await events(admin, { q: '#' + item.id })).total, 1);
  const old = (await admin.request('audit')).find((event) => event.kind === 'archive' && event.event_type === 'update');
  assert.equal((await details(admin, 'archive-' + old.id)).item.id, item.id);
  const search = await admin.request('search?section=audit&q=اتفاقيات&event_type=update');
  assert.equal(search.results[0].href, '#audit/' + item.id);
  await admin.request(path, { method: 'PATCH', body: { revision: 1, name: 'محاولة متأخرة' }, status: 409 });
  await admin.request(path + '?revision=2', { method: 'DELETE' });
  const entry = (await admin.request('trash')).find((row) => row.kind === 'archive_files');
  await admin.request('trash/' + entry.id + '/restore', { method: 'POST' });
  const trace = await events(admin, { record: item.id });
  assert.deepEqual(trace.rows.map((row) => row.action), ['restore', 'delete', 'update', 'create']);
  const chain = await details(admin, item.id);
  assert.equal(chain.timeline.length, 4);
  assert.equal(chain.href, '#archive/' + file.id);
  const rejected = await events(admin, { section: 'archive', focus: 'attention' });
  assert.equal(rejected.total, 1);
  assert.equal(rejected.stats.total, 5);
  assert.equal(rejected.rows[0].outcome, 'failed');
  const excel = await admin.fetch('audit/report.xlsx?record=' + item.id + '&limit=1');
  assert.equal(excel.status, 200);
  const { records } = readXlsx(Buffer.from(await excel.arrayBuffer()));
  assert.equal(records.length, 5);
  assert.equal(records[1].cells[3], 'استرجاع سجل');
  for (const route of ['audit/events/' + item.id + '.pdf', 'audit/report.pdf?section=archive&focus=removed']) {
    const pdf = await admin.fetch(route);
    assert.equal(pdf.status, 200);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
  }
  assert.equal((await events(admin, { section: 'audit', category: 'export' })).total, 3);
});

test('account actions and access denials never log credentials, private boards, untrusted input or protected employee values', async (t) => {
  const { admin, dbPath, origin } = await fixtures(t);
  const other = new Client(origin);
  const pass = 'test-password-never-log-this';
  const user = await admin.add('users', { login: 'test.user', name: 'مراجع', password: pass, permissions: [] });
  await update(admin, 'users/' + user.id, { password: pass + '2', permissions: ['cars:view'] });
  const edit = await one(admin, { section: 'users', action: 'update' });
  assert.equal(field(edit, 'password').hidden, true);
  assert.match(field(edit, 'permissions').after, /السيارات/);
  await other.request('login', { method: 'POST', body: { login: 'arbitrary-secret', password: pass }, status: 401 });
  await other.request('login', { method: 'POST', body: { login: 'test.user', password: pass }, status: 401 });
  const rejected = await one(admin, { action: 'login', outcome: 'denied' });
  assert.equal(rejected.record_id, user.id);
  assert.equal(rejected.actor_id, null);
  const { csrf } = await other.login('test.user', pass + '2');
  await other.add('personal-board', { type: 'note', title: 'مذكرة شخصية محجوبة', body: 'خاص جدًا' });
  await other.request('audit/events', { status: 403 });
  await other.request('logout', { method: 'POST' });
  assert.equal((await one(admin, { action: 'logout' })).actor_id, user.id);
  const person = await admin.add('people', { name: 'عضو جديد', mobile: '0556013471', bank_account: '0004781211' });
  await update(admin, 'people/' + person.id, { name: 'عضو الفرع', mobile: '0556013472' });
  const edited = await one(admin, { section: 'people', action: 'update' });
  assert.equal(field(edited, 'name').before, 'عضو جديد');
  assert.equal(field(edited, 'name').after, 'عضو الفرع');
  assert.equal(field(edited, 'mobile').hidden, true);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const raw = JSON.stringify(db.prepare('SELECT * FROM audit_ledger').all());
    for (const value of [csrf, pass, 'arbitrary-secret', 'password_hash', 'مذكرة شخصية', 'خاص جدًا',
      '0556013471', '0556013472', '0004781211', db.prepare("SELECT password_hash FROM users WHERE login='test.user'").get().password_hash]) {
      assert(!raw.includes(value));
    }
  } finally { db.close(); }
});

test('role scope applies to list, totals, details, record trace, reports, exports and global search', async (t) => {
  const { admin, origin } = await fixtures(t);
  const file = await admin.add('archive', { cabinet_no: 2, file_no: 17, name: 'محضر حصري' });
  const event = await one(admin, { section: 'archive' });
  const key = 'archive-' + (await admin.request('audit')).find((row) => row.record_id === file.id).id;
  const other = new Client(origin);
  await other.request('audit/events', { status: 401 });
  await other.login('viewer', 'demo-viewer');
  for (const route of ['audit/events', 'audit/events/' + event.id, 'audit/report.pdf', 'audit/report.xlsx']) {
    await other.request(route, { status: 403 });
  }
  const account = { login: 'audit-limited', name: 'مسؤول', password: 'audit-roles-test', permissions: ['users:admin'] };
  const role = await admin.add('users', account);
  await other.login(account.login, account.password);
  const denied = await events(other, { section: 'archive' });
  assert.equal(denied.total, 0);
  assert(!denied.options.sections.archive);
  for (const route of ['audit/events/' + event.id, 'audit/events/' + key, 'audit/events/' + event.id + '.pdf',
    'audit/events?record=' + event.id, 'audit/report.xlsx?record=' + event.id, 'reports/audit/' + key + '.pdf']) {
    await other.request(route, { status: 404 });
  }
  assert.equal((await other.request('search?section=audit&q=حصري')).total, 0);
  await update(admin, 'users/' + role.id, { permissions: ['users:admin', 'archive:view'] });
  await other.login(account.login, account.password);
  assert.equal((await details(other, event.id)).canExport, false);
  for (const path of ['audit/report.xlsx', 'audit/report.pdf?section=archive', 'audit/events/' + event.id + '.pdf']) {
    await other.request(path, { status: 403 });
  }
  await admin.request('audit/events/' + event.id, { method: 'DELETE', status: 405 });
  for (const query of ['limit=1000', 'page=-1', 'from=2026-02-30', 'from=2026-04-14&to=2026-01-01', 'section=unknown']) {
    await admin.request('audit/events?' + query, { status: 400 });
  }
});

test('a long PDF runs in the background while the same user can still query the ledger', async (t) => {
  const env = workspace(t);
  const path = env.file('report.db');
  const store = new Store(path);
  try {
    store.migrate();
    store.db.exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<78)
      INSERT INTO audit_events(event_type, kind, record_id, actor, changed_fields, occurred_at)
      SELECT 'update','people','old-' || n,'archived-admin','["name"]','2026-06-30T03:00:00Z' FROM seq`);
  } finally { store.close(); }
  const admin = new Client(await env.start(path));
  await admin.login();
  const [output, read] = await Promise.all([
    admin.fetch('audit/report.pdf?actor=archived-admin'),
    events(admin, { q: 'تعديل سجل', actor: 'archived-admin' }),
  ]);
  assert.equal(read.total, 78);
  assert.equal(output.status, 200);
  assert.equal(Buffer.from(await output.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
});

test('document revisions record safe version changes, previews and stable links across attachment restore', async (t) => {
  const { admin } = await fixtures(t);
  const [owner] = await admin.request('owners');
  const docs = `owners/${owner.id}/documents`;
  const doc = await admin.add(docs, { name: 'ملف داخلي', category: 'other' });
  const versions = `${docs}/${doc.id}/versions`;
  const file = { name: 'confidential.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4\n%document\n%%EOF\n').toString('base64') };
  await admin.add(versions, { file });
  const [version] = await admin.request(versions);
  const route = versions + '/' + version.id;
  await update(admin, route, { version_number: 9 });
  const item = await one(admin, { action: 'file_number' });
  assert.equal(field(item, 'version_number').before, '1');
  assert.equal(field(item, 'version_number').after, '9');
  assert.equal((await admin.fetch(route + '/preview')).status, 200);
  const link = await details(admin, item.id);
  assert.equal(link.href, `#owners/${owner.id}/documents/${doc.id}`);
  assert.equal(link.timeline[0].action, 'preview');
  assert(!JSON.stringify(link).includes(file.name));
  await admin.request(route, { method: 'DELETE' });
  const entry = (await admin.request('trash')).find((record) => record.kind === 'attachments');
  await admin.request('trash/' + entry.id + '/restore', { method: 'POST' });
  assert.deepEqual((await events(admin, { record: item.id })).rows.map((row) => row.action),
    ['restore_file', 'file_deleted', 'preview', 'file_number', 'file_added', 'create']);
});

test('business events include utilities, rents, cases, settings, attendance and ordinary trash restores without duplicate touches', async (t) => {
  const { admin } = await fixtures(t);
  const [asset] = await admin.request('assets');
  const service = await admin.add('utilities', { asset_id: asset.id, service: 'water', meter_number: 'T-11234',
    account_number: 'UT-99883', effective_from: '2025-01-01' });
  const bill = { month: '2025-02', rows: [{ service_id: service.id, account_id: service.accounts[0].id, amount: '60' }] };
  await admin.request('utilities/monthly', { method: 'POST', body: bill });
  bill.rows[0].amount = '72.29';
  await admin.request('utilities/monthly', { method: 'POST', body: bill });
  const utilities = await events(admin, { section: 'utilities' });
  assert.equal(utilities.total, 4);
  assert.equal((await details(admin, utilities.rows[0].id)).href, '#utilities/' + service.id);
  const billEdit = (await details(admin, utilities.rows[0].id)).item;
  assert.equal(field(billEdit, 'amount_halalas').after, '72.29 ر.س');
  const property = await admin.add('rentals/properties', { name: 'مبنى الاختبار' });
  await update(admin, 'rentals/properties/' + property.id, { name: 'عمارة الاختبار' });
  assert.equal(field(await one(admin, { section: 'rentals' }), 'name').before, 'مبنى الاختبار');
  const job = await admin.add('cases', { title: 'طلب تجريبي' });
  await update(admin, 'cases/' + job.id, { title: 'طلب معدّل' });
  assert.equal(field(await one(admin, { section: 'cases' }), 'title').after, 'طلب معدّل');
  await update(admin, 'settings', { follow_up: { sources: { residency: false } } });
  assert.equal(field(await one(admin, { section: 'settings' }), 'residency').after, 'لا');
  const [company] = await admin.request('owners');
  const base = 'owners/' + company.id + '/attendance';
  const { person_options: [person] } = await admin.request(base);
  await admin.add(base + '/employees', { person_id: person.id, employee_code: 'EMP-01', effective_month: '2026-11' });
  assert.equal(field(await one(admin, { section: 'attendance' }), 'employee_code').hidden, true);
  const newPerson = await admin.add('people', { name: 'استعادة تجريبية' });
  await admin.request('people/' + newPerson.id, { method: 'DELETE' });
  const removed = (await admin.request('trash')).find((entry) => entry.title === newPerson.name);
  await admin.request('trash/' + removed.id + '/restore', { method: 'POST' });
  const restored = await one(admin, { section: 'people', action: 'restore' });
  assert.equal(restored.record_id, newPerson.id);
  assert.equal((await events(admin, { record: restored.id })).total, 3);
});
