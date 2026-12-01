import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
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
  assert.equal(first.status, 'in_progress');
  assert.equal(first.current_stage_id, draftId);
  assert.equal(first.stages[0].assignee, 'مها السالم');
  const second = await admin.add(`${path}/stages`, { title: 'مراجعة الطلب' });
  const reviewId = second.stages[1].id;
  const moved = await admin.request(`${path}/stages/${reviewId}`, { method: 'PATCH', body: { position: 1 } });
  assert.deepEqual(moved.stages.map(({ id }) => id), [reviewId, draftId]);
  assert.equal(moved.stages.find(({ id }) => id === draftId).notes, 'مراجعة المرفقات');

  await admin.request(`${path}/stages/${draftId}`, { method: 'PATCH', body: { status: 'completed' } });
  const complete = await admin.request(`${path}/stages/${reviewId}`, { method: 'PATCH', body: { status: 'completed' } });
  assert.equal(complete.status, 'completed');
  assert.equal(complete.completed_stages, 2);
  assert.equal(complete.current_stage_id, null);
  assert(complete.stages.every(({ completed_at }) => completed_at));
  assert(complete.history.length >= 5);
  const listing = await admin.request('cases?' + new URLSearchParams({ status: 'completed', q: 'TX-٠٠٤١٩' }));
  assert.deepEqual(listing.cases.map(({ id }) => id), [transaction.id]);

  const archived = await admin.request(path, { method: 'PATCH', body: { archived: true } });
  assert.equal(archived.status, 'archived');
  await admin.request(`${path}/stages/${reviewId}`, { method: 'PATCH', status: 409, body: { status: 'pending' } });
  const restored = await admin.request(path, { method: 'PATCH', body: { archived: false } });
  assert.equal(restored.status, 'completed');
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

  await admin.add('users', { login: 'case-reader', name: 'قارئ المعاملات', password: 'case-reader-2026', permissions: ['cases:view'] });
  const reader = new Client(origin);
  await reader.login('case-reader', 'case-reader-2026');
  assert.equal((await reader.request(path)).id, transaction.id);
  assert.equal((await reader.fetch(downloadPath)).status, 200);
  await reader.request(stagePath, { method: 'PATCH', status: 403, body: { status: 'completed' } });
  await reader.request(`${stagePath}/files`, { method: 'POST', status: 403, body: { title: 'ملف إضافي', file: sample } });
});
