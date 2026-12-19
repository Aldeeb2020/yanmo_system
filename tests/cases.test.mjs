import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Store } from '../yanmu/db/store.mjs';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { Client, dateAfter, fixtures, runCli } from './helpers.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const sample = { name: 'original-stage-file.png', mime: 'image/png', data: png.toString('base64') };

function filePath(dbPath, fileId) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const stored = db.prepare('SELECT relative_path FROM case_files WHERE id = ?').get(fileId);
    return join(fileRootFor(dbPath), stored.relative_path);
  } finally {
    db.close();
  }
}

test('transaction stages track progress, responsibility, ordering and history', async (t) => {
  const { admin } = await fixtures(t);
  const company = await admin.add('owners', { name: 'شركة متابعة المعاملات', cr_number: '1019220011', unified_number: '7009220011' });
  const transaction = await admin.add('cases', {
    title: 'إصدار رخصة تشغيل', reference: 'TX-00419', company_id: company.id,
    department: 'قسم التراخيص', owner: 'مها السالم', priority: 'high', due_date: dateAfter(15), description: 'تجديد الرخصة السنوية',
  });
  const path = `cases/${transaction.id}`;
  assert.equal(transaction.company_name, company.name);
  assert.equal(transaction.status, 'pending');
  assert.deepEqual(transaction.stages, []);
  await admin.request(`owners/${company.id}`, { method: 'DELETE', status: 409 });

  const first = await admin.add(`${path}/stages`, {
    title: 'تجهيز المستندات', assignee: 'مها السالم', notes: 'مراجعة المرفقات', status: 'in_progress',
  });
  const draftId = first.stages[0].id;
  assert.equal(first.status, 'pending');
  assert.equal(first.current_stage_id, draftId);
  assert.equal(first.stages[0].assignee, 'مها السالم');
  const second = await admin.add(`${path}/stages`, { title: 'مراجعة الطلب' });
  const reviewId = second.stages[1].id;
  const moved = await admin.request(`${path}/stages/${reviewId}`, { method: 'PATCH', body: { position: 1 } });
  assert.deepEqual(moved.stages.map(({ id }) => id), [reviewId, draftId]);
  assert.equal(moved.stages.find(({ id }) => id === draftId).notes, 'مراجعة المرفقات');

  await admin.request(`${path}/stages/${draftId}`, { method: 'PATCH', body: { status: 'completed' } });
  const complete = await admin.request(`${path}/stages/${reviewId}`, { method: 'PATCH', body: { status: 'completed' } });
  assert.equal(complete.status, 'pending');
  assert.equal(complete.completed_stages, 2);
  assert.equal(complete.current_stage_id, null);
  assert(complete.stages.every(({ completed_at }) => completed_at));
  assert(complete.history.length >= 5);
  const listing = await admin.request('cases?' + new URLSearchParams({ status: 'pending', q: 'TX-٠٠٤١٩' }));
  assert.deepEqual(listing.cases.map(({ id }) => id), [transaction.id]);

  const archived = await admin.request(path, { method: 'PATCH', body: { archived: true } });
  assert.equal(archived.status, 'archived');
  await admin.request(`${path}/stages/${reviewId}`, { method: 'PATCH', status: 409, body: { status: 'pending' } });
  const restored = await admin.request(path, { method: 'PATCH', body: { archived: false } });
  assert.equal(restored.status, 'pending');
});

test('stage attachments stay scoped and follow edited names through backup and restore', async (t) => {
  const { admin, dbPath, env } = await fixtures(t);
  const transaction = await admin.add('cases', { title: 'مراجعة عقد التشغيل' });
  const path = `cases/${transaction.id}`;
  const stages = await admin.add(`${path}/stages`, { title: 'مراجعة داخلية' });
  const stage = stages.stages[0];
  const stagePath = `${path}/stages/${stage.id}`;
  const attached = await admin.add(`${stagePath}/files`, { title: 'ملحق المراجعة', file: sample });
  const [{ id: fileId }] = attached.stages[0].files;
  const attachment = `${stagePath}/files/${fileId}`;
  const previous = filePath(dbPath, fileId);
  assert(previous.includes('المعاملات'));
  assert.deepEqual(readFileSync(previous), png);
  await admin.request(`${path}/stages/mismatched-stage/files/${fileId}/download`, { status: 404 });
  await admin.request(stagePath, { method: 'DELETE', status: 409 });

  await admin.request(path, { method: 'PATCH', body: { title: 'عقد التشغيل المحدث' } });
  await admin.request(stagePath, { method: 'PATCH', body: { title: 'المراجعة النهائية' } });
  await admin.request(attachment, { method: 'PATCH', body: { title: 'مستند اعتماد المراجعة' } });
  const next = filePath(dbPath, fileId);
  assert.notEqual(next, previous);
  assert.equal(existsSync(previous), false);
  for (const label of ['عقد التشغيل المحدث', 'المراجعة النهائية', 'مستند اعتماد المراجعة']) assert(next.includes(label), next);
  assert.deepEqual(readFileSync(next), png);
  const preview = await admin.fetch(`${attachment}/preview`);
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'image/png');
  assert.match(preview.headers.get('content-disposition'), /^inline;/);
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), png);

  const result = await admin.request('search?' + new URLSearchParams({ section: 'cases', field: 'filename', q: sample.name }));
  assert.deepEqual(result.results.map(({ href }) => href), [`#cases/${transaction.id}/${stage.id}`]);
  const backup = env.file('cases-backup.db');
  runCli(['backup', '--db', dbPath, '--out', backup]);
  assert.deepEqual(readFileSync(filePath(backup, fileId)), png);
  const restored = env.file('cases-restored.db');
  runCli(['restore', '--from', backup, '--db', restored]);
  const restoredClient = new Client(await env.start(restored));
  await restoredClient.login();
  const download = await restoredClient.fetch(`${attachment}/download`);
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-disposition'), /^attachment;/);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
});

test('case permissions protect records and attachments from unauthorized accounts', async (t) => {
  const { admin, origin } = await fixtures(t);
  const transaction = await admin.add('cases', { title: 'معاملة داخلية للاختبار' });
  const path = `cases/${transaction.id}`;
  const staged = await admin.add(`${path}/stages`, { title: 'مرحلة سرية' });
  const stagePath = `${path}/stages/${staged.stages[0].id}`;
  const attached = await admin.add(`${stagePath}/files`, { title: 'مرفق داخلي', file: sample });
  const downloadPath = `${stagePath}/files/${attached.stages[0].files[0].id}/download`;
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request('cases', { status: 403 });
  await viewer.request(downloadPath, { status: 403 });
  const global = await viewer.request('search?' + new URLSearchParams({ q: transaction.title }));
  assert.equal(global.total, 0);

  const account = await admin.add('users', { login: 'case-reader', name: 'قارئ المعاملات', password: 'case-reader-2026', permissions: ['cases:view'] });
  const reader = new Client(origin);
  await reader.login('case-reader', 'case-reader-2026');
  await reader.request(path, { status: 404 });
  await reader.request(downloadPath, { status: 404 });
  await admin.request(`${path}/assignment`, { method: 'PATCH', body: { user_id: account.id } });
  assert.equal((await reader.request(path)).id, transaction.id);
  assert.equal((await reader.fetch(downloadPath)).status, 200);
  await reader.request(stagePath, { method: 'PATCH', status: 403, body: { status: 'completed' } });
  await reader.request(`${stagePath}/files`, { method: 'POST', status: 403, body: { title: 'ملف إضافي', file: sample } });
});

test('only the assigned account and administrators can see a transaction and its files', async (t) => {
  const { admin, origin } = await fixtures(t);
  async function createEditor(login, name) {
    const password = 'case-editor-password';
    const account = await admin.add('users', { login, name, password, permissions: ['cases:view', 'cases:edit'] });
    const client = new Client(origin);
    await client.login(login, password);
    return { account, client };
  }
  const author = await createEditor('case-author', 'منشئ المعاملة');
  const receiver = await createEditor('case-receiver', 'الموظف المستلم');
  const transaction = await author.client.add('cases', { title: 'معاملة الموافقة الخاصة', status: 'awaiting_management_approval' });
  const other = await receiver.client.add('cases', { title: 'معاملة أخرى' });
  const path = `cases/${transaction.id}`;
  assert.equal(transaction.creator_user_id, author.account.id);
  assert.equal(transaction.assignee_user_id, author.account.id);
  const staged = await author.client.add(`${path}/stages`, { title: 'مراجعة موافقة الإدارة' });
  const stage = staged.stages[0];
  const stagePath = `${path}/stages/${stage.id}`;
  const attached = await author.client.add(`${stagePath}/files`, { title: 'مرفق الموافقة', file: sample });
  const filePath = `${stagePath}/files/${attached.stages[0].files[0].id}`;
  const resultsFor = (client, query) => client.request('search?' + new URLSearchParams(query));
  const filenameQuery = { section: 'cases', field: 'filename', q: sample.name };

  const originalList = await author.client.request('cases');
  assert.equal(originalList.summary.total, 1);
  assert.deepEqual(originalList.cases.map(({ id }) => id), [transaction.id]);
  assert.deepEqual((await receiver.client.request('cases')).cases.map(({ id }) => id), [other.id]);
  assert.equal((await receiver.client.request('cases')).summary.total, 1);
  assert.equal((await admin.request('cases')).summary.total, 2);
  await receiver.client.request(path, { status: 404 });
  await receiver.client.request(`${filePath}/preview`, { status: 404 });
  await receiver.client.request(stagePath, { method: 'PATCH', body: { status: 'completed' }, status: 404 });
  await author.client.request(`${path}/assignment`, { method: 'PATCH', body: { user_id: receiver.account.id }, status: 403 });
  await receiver.client.request(`cases?creator_id=${author.account.id}`, { status: 403 });
  assert.deepEqual((await receiver.client.request('cases/options')).creators, []);
  assert.deepEqual((await receiver.client.request('cases/options')).assignees, []);
  const adminOptions = await admin.request('cases/options');
  assert(adminOptions.creators.some(({ id }) => id === author.account.id));
  assert(adminOptions.assignees.some(({ id }) => id === receiver.account.id));
  assert(!adminOptions.assignees.some(({ login }) => login === 'viewer'));
  assert.equal((await resultsFor(author.client, filenameQuery)).total, 1);
  assert.equal((await resultsFor(receiver.client, filenameQuery)).total, 0);
  assert.equal((await resultsFor(receiver.client, { q: transaction.title })).total, 0);

  await admin.request(`${path}/assignment`, { method: 'PATCH', body: { user_id: 'missing-account' }, status: 400 });
  const moved = await admin.request(`${path}/assignment`, { method: 'PATCH', body: { user_id: receiver.account.id } });
  assert.equal(moved.creator_user_id, author.account.id);
  assert.equal(moved.creator_name, author.account.name);
  assert.equal(moved.assignee_user_id, receiver.account.id);
  assert.equal(moved.assignee_name, receiver.account.name);
  assert.equal(moved.status, 'awaiting_management_approval');
  assert.equal(moved.stages[0].id, stage.id);
  assert(moved.history.some(({ event, details }) => event === 'case_transferred' && details.to_id === receiver.account.id));

  const creatorFilter = await admin.request('cases?' + new URLSearchParams({ creator_id: author.account.id }));
  assert.deepEqual(creatorFilter.cases.map(({ id }) => id), [transaction.id]);
  assert.equal((await author.client.request('cases')).summary.total, 0);
  await author.client.request(path, { status: 404 });
  await author.client.request(`${filePath}/download`, { status: 404 });
  assert.equal((await resultsFor(author.client, filenameQuery)).total, 0);
  assert.equal((await resultsFor(receiver.client, filenameQuery)).total, 1);
  assert.equal((await resultsFor(admin, filenameQuery)).total, 1);
  const download = await receiver.client.fetch(`${filePath}/download`);
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png);
  const edited = await receiver.client.request(stagePath, { method: 'PATCH', body: { status: 'completed' } });
  assert.equal(edited.status, 'awaiting_management_approval');
});

test('case status options match the workflow order and selection survives archive and reopen', async (t) => {
  const { admin } = await fixtures(t);
  const { statuses } = await admin.request('cases/options');
  assert.deepEqual(statuses.map(([, label]) => label), [
    'بانتظار البدء', 'تجهيز الملفات والمستندات من الموظف', 'بانتظار موافقة الإدارة', 'تمت موافقة الإدارة',
    'قيد التنفيذ', 'تحت الإجراء الحكومي', 'بانتظار التحويل أو السداد', 'تم التحويل أو السداد',
    'بانتظار زيارة الجهة المختصة', 'بانتظار رد الجهة المختصة', 'بانتظار استكمال المتطلبات', 'تمت المعاملة',
    'مكتملة', 'تم إيقافها من الإدارة', 'معلقة مؤقتاً', 'بانتظار توجيه الإدارة',
    'بانتظار موافقة جهة خارجية', 'تعذر إكمال المعاملة', 'مرفوضة من الجهة المختصة', 'ملغاة',
    'تمت مراجعة المعاملة', 'بحاجة إلى تعديل', 'تم إعادة المعاملة للموظف', 'تم رفع الطلب للجهة المختصة',
    'بانتظار إصدار الموافقة', 'تم إصدار الموافقة', 'بانتظار إصدار الفاتورة', 'بانتظار استلام المستندات',
  ]);
  const created = await admin.add('cases', { title: 'متابعة الفاتورة الرسمية', status: 'awaiting_invoice' });
  const path = `cases/${created.id}`;
  assert.equal(created.status, 'awaiting_invoice');
  await admin.request(path, { method: 'PATCH', status: 400, body: { status: 'invalid' } });
  const completed = await admin.request(path, { method: 'PATCH', body: { status: 'completed' } });
  assert.equal(completed.status, 'completed');
  assert(completed.history.some(({ event, details }) => event === 'case_status_changed' && details.to === 'completed'));
  const archived = await admin.request(path, { method: 'PATCH', body: { archived: true } });
  assert.equal(archived.status, 'archived');
  assert.equal(archived.workflow_status, 'completed');
  const reopened = await admin.request(path, { method: 'PATCH', body: { archived: false } });
  assert.equal(reopened.status, 'completed');
  const { cases } = await admin.request('cases?status=completed');
  assert.deepEqual(cases.map(({ id }) => id), [created.id]);
});

test('legacy transactions only receive an account when the original creator can be matched', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.migrate(21);
  const { db } = store;
  const addUser = db.prepare("INSERT INTO users (id, login, name, password_hash, permissions) VALUES (?, ?, ?, '', '[]')");
  addUser.run('original-id', 'original', 'المنشئ الأصلي');
  addUser.run('reused-id', 'reused', 'حساب أنشئ لاحقًا');
  const creation = db.prepare("INSERT INTO account_events (event_type, record_id, actor, changed_fields, occurred_at) VALUES ('create', ?, 'admin', '[\"login\"]', ?)");
  creation.run('original-id', '2026-09-01T00:00:00.000Z');
  creation.run('reused-id', '2026-11-01T00:00:00.000Z');
  const createdAt = '2026-10-01T00:00:00.000Z';
  const addCase = db.prepare('INSERT INTO cases (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)');
  const addEvent = db.prepare("INSERT INTO case_events (case_id, event, actor, occurred_at, details) VALUES (?, 'case_created', ?, ?, '{}')");
  for (const login of ['original', 'reused', 'missing']) {
    addCase.run(login, login, createdAt, createdAt);
    addEvent.run(login, login, createdAt);
  }
  store.migrate();
  const get = db.prepare('SELECT creator_user_id, assignee_user_id FROM cases WHERE id = ?');
  for (const [id, account] of [['original', 'original-id'], ['reused', null], ['missing', null]]) {
    assert.equal(get.get(id).creator_user_id, account);
    assert.equal(get.get(id).assignee_user_id, account);
  }
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('every workflow option can be chosen independently on a stage', async (t) => {
  const { admin } = await fixtures(t);
  const { statuses } = await admin.request('cases/options');
  const record = await admin.add('cases', { title: 'متابعة', status: 'awaiting_invoice' });
  const path = 'cases/' + record.id;
  const first = await admin.add(path + '/stages', { title: 'الأولى', status: 'paid' });
  const stage = path + '/stages/' + first.stages[0].id;
  await admin.add(path + '/stages', { title: 'الثانية', status: 'reviewed' });
  for (const [status] of statuses) {
    const saved = await admin.request(stage, { method: 'PATCH', body: { status } });
    assert.equal(saved.status, 'awaiting_invoice');
    assert.deepEqual(saved.stages.map((s) => s.status), [status, 'reviewed']);
    assert.equal(saved.completed_stages, Number(['processed', 'completed'].includes(status)));
    assert.equal(Boolean(saved.stages[0].completed_at), Boolean(saved.completed_stages));
  }
  await admin.request(stage, { method: 'PATCH', body: { status: 'invalid' }, status: 400 });
  const updated = await admin.request(path, { method: 'PATCH', body: { status: 'completed' } });
  assert.deepEqual(updated.stages.map((s) => s.status), [statuses.at(-1)[0], 'reviewed']);
  assert.equal((await admin.request('search?section=cases&q=بانتظار استلام المستندات')).total, 1);
});

test('migration freezes previously calculated statuses and preserves stage ids', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.migrate(38);
  const { db } = store;
  db.exec("INSERT INTO cases (id,title,created_at,updated_at) VALUES ('c','case','2026-01-01','2026-01-01')");
  db.exec("INSERT INTO case_stages (id,case_id,title,position,status) VALUES ('s','c','stage',1,'blocked')");
  db.prepare("INSERT INTO case_files VALUES ('f','s','file','files/x.pdf','x.pdf','x.pdf','application/pdf',5,?,'2026-01-01','admin')").run('a'.repeat(64));
  assert.deepEqual(store.migrate(), [39]);
  assert.equal(db.prepare("SELECT stage_id FROM case_files WHERE id = 'f'").get().stage_id, 's');
  db.exec("UPDATE case_stages SET status='paid' WHERE id='s'");
  const row = db.prepare('SELECT * FROM case_overview').get();
  assert.equal(row.status, 'blocked');
  assert.equal(row.current_stage_status, 'paid');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
});
