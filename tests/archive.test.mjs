import assert from 'node:assert/strict';
import test from 'node:test';
import { Client, fixtures, workspace } from './helpers.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Accounts } from '../yanmu/features/accounts/service.mjs';
import { Archive } from '../yanmu/features/archive/service.mjs';
import { readXlsx, writeAttendanceWorkbook } from '../yanmu/formats/workbook.mjs';

function workbook(rows) {
  return writeAttendanceWorkbook([{
    name: 'الفهرس', columns: [{ label: 'ملف رقم (1)' }, {}, {}, {}], filter: false,
    rows: [['مسلسل ', 'البيان ', 'ملاحظات '], ...rows],
  }]);
}

test('archive migration preserves existing rows and grants only administrators access, once', async (t) => {
  const env = workspace(t);
  const path = env.file('before.db');
  const original = new Store(path);
  const before = () => original.db.prepare('SELECT * FROM owners ORDER BY id').all();
  let owners;
  try {
    original.migrate(32);
    original.seed();
    owners = before();
    const accounts = new Accounts(original.db);
    await accounts.createInitial('admin', 'المدير', 'demo-admin', ['users:admin', 'people:view'], true);
    await accounts.createInitial('viewer', 'المشاهد', 'demo-viewer', ['people:view'], true);
    assert.deepEqual(original.migrate(33), [33]);
    assert.deepEqual(before(), owners);
    assert(!accounts.list().some((user) => user.permissions.includes('archive:view')));
    assert.deepEqual(original.migrate(34), [34]);
    original.migrate();
    const roles = Object.fromEntries(accounts.list().map((u) => [u.login, u.permissions]));
    assert.deepEqual(roles.viewer, ['people:view']);
    assert.deepEqual(roles.admin.toSorted(), ['archive:delete', 'archive:edit', 'archive:export', 'archive:view', 'people:view', 'users:admin']);
    const archive = new Archive(original);
    const permissions = new Set(roles.admin);
    const bytes = workbook(Array.from({ length: 107 }, (_, i) => [`1_${i + 1}`, 'اسم مكرر', '  ملاحظات  ']));
    const preview = archive.importWorkbook(bytes, 'admin', permissions);
    archive.importWorkbook(bytes, 'admin', permissions, preview.digest);
  } finally { original.close(); }

  const reopened = new Store(path);
  try {
    assert.deepEqual(reopened.migrate(), []);
    const archive = new Archive(reopened);
    const permissions = new Set(['archive:view']);
    const page = archive.list(new URLSearchParams('page=5'), permissions);
    assert.equal(page.total, 107);
    assert.equal(page.files.at(-1).code, '1_107');
    assert.equal(page.files.at(-1).notes, '  ملاحظات  ');
    assert.equal(archive.list(new URLSearchParams('q=1_1'), permissions).total, 1);
    assert.equal(archive.list(new URLSearchParams('sort=reverse'), permissions).files[0].file_no, 107);
    assert.deepEqual(reopened.db.prepare('SELECT * FROM owners ORDER BY id').all(), owners);
    assert.deepEqual(reopened.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally { reopened.close(); }
});

async function upload(client, bytes, digest, expected) {
  const path = '/api/archive/import' + (digest ? '?confirm=' + digest : '');
  const res = await fetch(client.origin + path, {
    method: 'POST', body: bytes,
    headers: { cookie: client.cookie, 'x-csrf-token': client.csrf, 'content-type': 'application/octet-stream' },
  });
  const result = await res.json();
  assert.equal(res.status, expected, result.message);
  return result;
}

test('archive register retains raw codes, multiline text, extra notes and unused numbers, without destructive imports', async (t) => {
  const { admin } = await fixtures(t);
  const body = workbook([
    ['1_1', 'بيان أول'], ['70_1', 'أرض الفَيـحاء \nفيلا  ', 'شراكة \nسالم', '  الشمال'],
    ['ملف رقم (2)'], ['م', 'اسم الملف', 'ملاحظات'], ['2_1', 'فاضى '], ['2_2'],
  ]);
  const summary = await upload(admin, body, null, 200);
  assert.deepEqual(summary.cabinets, [[1, 2], [2, 2]]);
  assert.deepEqual(summary.aliases, [{ code: '1_70', original: '70_1' }]);
  assert.equal((await admin.request('archive')).total, 0);
  await upload(admin, body, 'changed', 409);
  await upload(admin, body, summary.digest, 201);
  await upload(admin, body, summary.digest, 409);
  await upload(admin, workbook([['1_5', 'جديد'], ['1_1', 'تعارض']]), null, 409);
  await upload(admin, workbook([['1_3', 'تكرار'], ['3_1', 'تكرار']]), null, 400);
  await upload(admin, workbook([['2_3', 'رقم خاطئ']]), null, 400);
  await upload(admin, Buffer.from('invalid'), null, 400);
  const data = await admin.request('archive');
  assert.equal(data.total, 4);
  assert.deepEqual(data.files.map((f) => f.state), ['filed', 'filed', 'vacant', 'unnamed']);
  const file = data.files[1];
  assert.equal(file.source_code, '70_1');
  assert.equal(file.name, 'أرض الفَيـحاء \nفيلا  ');
  assert.equal(file.notes, 'شراكة \nسالم');
  assert.equal(file.extra_notes, '  الشمال');
  for (const q of ['70_1', '٧٠/١', '١_٧٠', '١ / ٧٠', 'ارض الفيحاء الشمال', 'سالم فيلا']) {
    const list = await admin.request('archive?q=' + encodeURIComponent(q));
    assert.equal(list.total, 1);
    assert.equal(list.files[0].id, file.id);
  }
  assert.equal((await admin.request('archive?cabinet=٢&state=vacant')).total, 1);
  assert.equal((await admin.request('archive?state=unnamed')).total, 1);
  assert.equal((await admin.request('archive?state=notes')).total, 1);
  const result = await admin.request('search?section=archive&field=notes&q=الشمال');
  assert.equal(result.results[0].href, '#archive/' + file.id);
  assert.equal((await admin.request('search?q=الفيحاء')).results[0].id, file.id);
  assert.equal((await admin.request('search?section=archive&q=٧٠/١')).results[0].id, file.id);
  assert.equal((await admin.request('search?section=archive&field=cabinet_no&q=٢')).total, 2);
  const excel = await admin.fetch('archive/report.xlsx?cabinet=1&state=notes');
  assert.equal(excel.status, 200);
  const bytes = Buffer.from(await excel.arrayBuffer());
  const { records } = readXlsx(bytes);
  assert.deepEqual(records[1].cells, [file.code, file.name, file.notes, file.extra_notes, 1, 70, '70_1']);
  assert.equal(records.length, 2);
  await upload(admin, bytes, null, 409);
  const pdf = await admin.fetch('archive/report.pdf?q=١_٧٠&preview=1');
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-disposition'), /^inline/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
});

test('archive checks composite locations, rejects stale changes, and restores an entire history from trash', async (t) => {
  const { admin } = await fixtures(t);
  const record = { cabinet_no: '١', file_no: '۰۰۹', name: 'عقود المكاتب', notes: 'ملاحظة أولى' };
  for (const bad of [{ name: ' ' }, { cabinet_no: -1 }, { file_no: 1.1 }, { file_no: '0' }, { notes: 'ط'.repeat(4001) }]) {
    await admin.request('archive', { method: 'POST', body: { ...record, ...bad }, status: 400 });
  }
  const file = await admin.add('archive', record);
  assert.equal(file.code, '1_9');
  const path = 'archive/' + file.id;
  await admin.request('archive', { method: 'POST', body: { ...record, file_no: 9 }, status: 409 });
  await admin.add('archive', { ...record, cabinet_no: 2 });
  await admin.request(path, { method: 'PATCH', body: { revision: 1, cabinet_no: 2 }, status: 409 });
  const moved = await admin.request(path, { method: 'PATCH', body: { revision: 1, cabinet_no: 3, name: 'عقود معدّلة' } });
  assert.equal(moved.code, '3_9');
  assert.equal(moved.notes, record.notes);
  assert.equal(moved.revision, 2);
  await admin.request(path, { method: 'PATCH', body: { revision: 1, name: 'متأخر' }, status: 409 });
  await admin.request(path + '?revision=1', { method: 'DELETE', status: 409 });
  await admin.request(path + '?revision=2', { method: 'DELETE' });
  await admin.request(path, { status: 404 });
  assert.equal((await admin.request('search?section=archive&q=معدلة')).total, 0);
  const entry = (await admin.request('trash')).find((row) => row.kind === 'archive_files');
  assert.match(entry.title, /3_9/);
  const replacement = await admin.add('archive', { ...record, cabinet_no: 3 });
  const restore = 'trash/' + entry.id + '/restore';
  await admin.request(restore, { method: 'POST', status: 409 });
  await admin.request('archive/' + replacement.id, { method: 'PATCH', body: { revision: 1, file_no: 12 } });
  await admin.request(restore, { method: 'POST' });
  const restored = await admin.request(path);
  assert.equal(restored.revision, 3);
  assert.equal(restored.code, '3_9');
  assert.equal(restored.history.at(-1).snapshot.name, record.name);
  assert.deepEqual(restored.history.map((e) => e.event_type), ['restore', 'delete', 'update', 'create']);
  const event = (await admin.request('audit')).find((e) => e.kind === 'archive' && e.event_type === 'restore');
  assert.equal(event.actor, 'admin');
  assert.equal((await admin.fetch(`reports/audit/archive-${event.id}.pdf`)).status, 200);
});

test('archive permissions apply to direct URLs, exports, search, import, trash and audit', async (t) => {
  const { admin, origin } = await fixtures(t);
  const file = await admin.add('archive', { name: 'ملف اختباري حصري', cabinet_no: 1, file_no: 7 });
  const other = new Client(origin);
  await other.login('viewer', 'demo-viewer');
  for (const path of ['archive', 'archive/' + file.id, 'archive/report.xlsx', 'archive/report.pdf', 'search?section=archive']) {
    await other.request(path, { status: 403 });
  }
  assert.equal((await other.request('search?q=حصري')).total, 0);
  const login = 'archive-role', password = 'archive-role-test1';
  const role = await admin.add('users', { login, name: 'قارئ الأرشيف', password, permissions: ['archive:view'] });
  await other.login(login, password);
  assert.equal((await other.request('archive')).files[0].code, '1_7');
  assert.equal((await other.request('search?q=حصري')).total, 1);
  await other.request('archive', { method: 'POST', body: {}, status: 403 });
  await other.request('archive/' + file.id + '?revision=1', { method: 'DELETE', status: 403 });
  await admin.request('users/' + role.id, { method: 'PATCH', body: { permissions: ['archive:view', 'archive:edit'] } });
  await other.login(login, password);
  await upload(other, workbook([['1_1', 'تجريبي']]), null, 403);
  await other.request('archive/report.xlsx', { status: 403 });
  await other.request('archive/report.pdf', { status: 403 });
  await other.request('archive/' + file.id + '?revision=1', { method: 'DELETE', status: 403 });
  await admin.request('users/' + role.id, { method: 'PATCH', body: { permissions: ['archive:view', 'archive:edit', 'archive:delete', 'archive:export'] } });
  assert.equal((await other.fetch('archive/report.xlsx')).status, 200);
  await other.request('archive/' + file.id + '?revision=1', { method: 'DELETE' });
  const entry = (await admin.request('trash')).find((row) => row.kind === 'archive_files');
  await admin.request('users/' + role.id, { method: 'PATCH', body: { permissions: ['users:admin'] } });
  await other.login(login, password);
  assert.equal((await other.request('search?q=حصري')).total, 0);
  assert(!(await other.request('trash')).some(({ id }) => id === entry.id));
  assert(!(await other.request('audit')).some(({ kind }) => kind === 'archive'));
  await other.request(`trash/${entry.id}/restore`, { method: 'POST', status: 403 });
});
