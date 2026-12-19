import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { archiveFolder, FileStorage } from '../yanmu/files/storage.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { backupFile, keyPath, inventory, protect, recover } from '../yanmu/features/system/vault.mjs';
import { writeAttendanceWorkbook, xlsxType } from '../yanmu/formats/workbook.mjs';
import { Client, fixtures } from './helpers.mjs';

const pdf = (label) => ({ name: 'مسح-' + label + '.pdf', mime: 'application/pdf',
  data: Buffer.from('%PDF-1.7\n' + label + '\n%%EOF').toString('base64') });
const payload = { name: 'عقد التوريد', category: 'عقود', document_date: '2026-10-31',
  reference_number: 'REF-285', notes: 'صورة مختومة', file: pdf('first') };
const remove = (client, path, revision, status = 200) =>
  client.request(path + '?revision=' + revision, { method: 'DELETE', status });
const restore = (client, id, status = 200) => client.request('trash/' + id + '/restore', { method: 'POST', status });
const bytes = async (client, path) => {
  const response = await client.fetch(path);
  assert.equal(response.status, 200);
  return Buffer.from(await response.arrayBuffer());
};
async function setup(t) {
  const env = await fixtures(t);
  const file = await env.admin.add('archive', { name: 'الموردون', cabinet_no: 1, file_no: 4 });
  const other = await env.admin.add('archive', { name: 'المشاريع', cabinet_no: 2, file_no: 4 });
  const parent = 'archive/' + file.id;
  return { ...env, file, parent, docs: parent + '/documents', other: 'archive/' + other.id + '/documents' };
}

test('archive documents follow their file on moves, search metadata and preserve immutable named versions', async (t) => {
  const { admin, parent, docs, other, file } = await setup(t);
  const saved = await admin.add(docs, payload);
  const doc = docs + '/' + saved.id;
  const v = doc + '/versions';
  const link = v + '/' + saved.version_id;
  assert.equal((await admin.request(parent)).document_count, 1);
  assert.equal((await admin.request('archive?state=documents')).files[0].id, file.id);
  assert.equal((await admin.request('archive?state=no_documents')).total, 1);
  assert.equal((await admin.request('archive?q=مُختومة')).total, 1);
  assert.equal((await admin.request('search?section=archive&q=REF-٢٨٥')).total, 1);
  assert.equal((await admin.request(docs + '?category=عقود&q=التوريد')).total, 1);
  assert.doesNotMatch(JSON.stringify(await admin.request(docs)), /relative_path|sha256|base64/);
  await admin.request(other + '/' + saved.id + '/versions', { status: 404 });
  await admin.request(other + '/' + saved.id + '/versions/' + saved.version_id + '/download', { status: 404 });
  await admin.request(docs, { method: 'POST', body: { ...payload, file: { ...payload.file, name: 'renamed.pdf' } }, status: 409 });
  await admin.add(other, payload);
  const next = await admin.add(v, { revision: 1, file: pdf('second') });
  assert.equal(next.version_number, 2);
  await admin.request(v, { method: 'POST', body: { revision: 1, file: pdf('third') }, status: 409 });
  await admin.request(doc, { method: 'PATCH', body: { revision: 1, name: 'اختبار' }, status: 409 });
  const changed = await admin.request(doc, { method: 'PATCH', body: { revision: 2, name: 'عقد جديد', category: 'تعاقدات' } });
  await remove(admin, parent, 1, 409);
  const moved = await admin.request(parent, { method: 'PATCH', body: { revision: changed.file_revision, cabinet_no: 3, file_no: 8 } });
  assert.equal(moved.code, '3_8');
  const list = await admin.request(docs + '?q=first');
  assert.equal(list.documents[0].name, 'عقد جديد');
  assert.equal(list.documents[0].version_number, 2);
  assert.equal(list.documents[0].reference_number, payload.reference_number);
  assert.deepEqual((await admin.request(v)).map((row) => row.version_number), [2, 1]);
  assert.deepEqual(await bytes(admin, link + '/preview'), Buffer.from(payload.file.data, 'base64'));
  assert.deepEqual(await bytes(admin, v + '/' + next.version_id + '/download'), Buffer.from(pdf('second').data, 'base64'));
  const audit = await admin.request('audit/events?section=archive');
  for (const action of ['file_added', 'file_updated', 'download_file', 'preview']) {
    assert.ok(audit.rows.some((row) => row.action === action));
  }
  assert.doesNotMatch(JSON.stringify(audit.rows), /صورة مختومة|relative_path|sha256/);
});

test('archived document permissions, validation, stale deletions, Office download and scope of the recycle bin', async (t) => {
  const { admin, docs, origin } = await setup(t);
  const user = new Client(origin);
  await user.login('viewer', 'demo-viewer');
  await user.request(docs, { status: 403 });
  await admin.request(docs, { method: 'POST', body: payload, includeCsrf: false, status: 403 });
  for (const invalid of [{ file: null }, { document_date: '2026-02-30' }, { name: ' ' }, { file: { ...pdf('fake'), name: '../bad.pdf' } },
    { file: { ...pdf('wrong'), name: 'invalid.png', mime: 'image/png' } }, { category: 'a'.repeat(81) }]) {
    await admin.request(docs, { method: 'POST', body: { ...payload, ...invalid }, status: 400 });
  }
  assert.equal((await admin.request(docs)).total, 0);
  const xlsx = writeAttendanceWorkbook([{ name: 'سجل', columns: [{ label: 'مستند' }], rows: [['مثال']] }]);
  const saved = await admin.add(docs, { name: 'مستند خاص', file: { name: 'سجل.xlsx', mime: xlsxType, data: xlsx.toString('base64') } });
  const doc = docs + '/' + saved.id;
  const link = doc + '/versions/' + saved.version_id;
  await user.request(link + '/download', { status: 403 });
  const role = await admin.add('users', { login: 'archives-role', name: 'عرض الأرشيف', password: 'archives-test-123', permissions: ['archive:view'] });
  await user.login('archives-role', 'archives-test-123');
  await user.request(link + '/preview', { status: 415 });
  assert.deepEqual(await bytes(user, link + '/download'), xlsx);
  await user.request(docs, { method: 'POST', body: payload, status: 403 });
  await user.request(doc, { method: 'PATCH', body: { revision: 1, notes: 'تغيير' }, status: 403 });
  await admin.request('users/' + role.id, { method: 'PATCH', body: { permissions: ['archive:view', 'archive:edit'] } });
  await remove(user, doc, 1, 403);
  await remove(admin, doc, 3, 409);
  await remove(admin, doc, 1);
  await admin.request(link + '/download', { status: 404 });
  await admin.request('users/' + role.id, { method: 'PATCH', body: { permissions: ['users:admin'] } });
  const [trash] = await admin.request('trash');
  assert(!(await user.request('trash')).some((entry) => entry.id === trash.id));
  assert.equal((await user.request('search?section=trash&q=مستند')).total, 0);
  await restore(user, trash.id, 403);
  await restore(admin, trash.id);
  assert.deepEqual(await bytes(admin, link + '/download'), xlsx);
});

test('encrypted backups carry active and trashed versions, including parent deletion and restore conflicts', async (t) => {
  const { admin, docs, dbPath, env, parent } = await setup(t);
  const one = await admin.add(docs, payload);
  const two = await admin.add(docs, { file: pdf('other') });
  const first = docs + '/' + one.id;
  const next = await admin.add(first + '/versions', { revision: 1, file: pdf('second') });
  const url = first + '/versions/' + next.version_id + '/download';
  await remove(admin, first, 2);
  const docTrash = (await admin.request('trash')).find((entry) => entry.kind === 'archive_documents');
  await remove(admin, parent, (await admin.request(parent)).revision);
  const parentTrash = (await admin.request('trash')).find((entry) => entry.kind === 'archive_files');
  await restore(admin, docTrash.id, 409);
  const { id } = await protect(dbPath, 'manual');
  const destination = env.file('restored.db');
  await recover(backupFile(dbPath, id), keyPath(dbPath), { destination });
  const copy = new Client(await env.start(destination));
  await copy.login();
  await restore(copy, parentTrash.id);
  const list = await copy.request(docs);
  assert.deepEqual(list.documents.map((row) => row.id), [two.id]);
  const dupe = await copy.add(docs, payload);
  await restore(copy, docTrash.id, 409);
  await remove(copy, docs + '/' + dupe.id, 1);
  await restore(copy, docTrash.id);
  assert.deepEqual(await bytes(copy, url), Buffer.from(pdf('second').data, 'base64'));
  await remove(copy, first, 2, 409);
  await admin.request(url, { status: 404 });
  const db = new DatabaseSync(destination, { readOnly: true });
  try {
    assert.equal(inventory(db).archive.count, 4);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    const version = db.prepare('SELECT relative_path FROM archive_document_versions WHERE id=?').get(next.version_id);
    const path = join(fileRootFor(destination), version.relative_path);
    const damaged = readFileSync(path);
    damaged[0] ^= 1;
    writeFileSync(path, damaged);
    await copy.request(url, { status: 503 });
  } finally { db.close(); }
});

test('the register counts documents once, filters numeric references and pages the latest revisions', async (t) => {
  const { admin, docs, parent } = await setup(t);
  let last;
  for (let i = 1; i <= 22; i++) {
    const serial = String(i).padStart(2, '0');
    last = await admin.add(docs, {
      name: 'محضر ' + serial, category: i % 2 ? 'محاضر' : 'اجتماعات', reference_number: '2026-' + serial,
      document_date: '2026-12-' + serial, file: pdf(serial),
    });
  }
  await admin.add(docs + '/' + last.id + '/versions', { revision: last.revision, file: pdf('updated-and-longer') });
  const register = await admin.request('archive');
  assert.deepEqual(register.documents, { total: 22, files: 1 });
  assert.equal((await admin.request(parent)).document_count, 22);
  assert.equal((await admin.request('archive?q=٢٠٢٦-٢٢')).total, 1);
  assert.equal((await admin.request('search?section=archive&q=2026-22')).total, 1);
  const first = await admin.request(docs + '?sort=date');
  assert.equal(first.documents.length, 20);
  assert.equal(first.documents[0].version_number, 2);
  assert.equal(first.documents[0].id, last.id);
  assert.equal(first.categories.length, 2);
  const end = await admin.request(docs + '?sort=date&page=99');
  assert.equal(end.page, 2);
  assert.deepEqual(end.documents.map((d) => d.name), ['محضر 02', 'محضر 01']);
  assert.equal((await admin.request(docs + '?sort=size')).documents[0].id, last.id);
  const filtered = await admin.request(docs + '?sort=name&category=اجتماعات&q=محضر');
  assert.equal(filtered.total, 11);
  assert.equal(filtered.documents[0].name, 'محضر 02');
  await admin.request(docs + '?sort=invalid', { status: 400 });
  await remove(admin, docs + '/' + last.id, 2);
  assert.equal((await admin.request('archive?q=2026-22')).total, 0);
  assert.deepEqual((await admin.request('archive')).documents, { total: 21, files: 1 });
});

test('legacy archive directories migrate once, follow renames and retain trashed versions and unrelated files', async (t) => {
  let store;
  t.after(() => store?.close());
  const { admin, docs, parent, dbPath, file } = await setup(t);
  const saved = await admin.add(docs, payload);
  const doc = docs + '/' + saved.id;
  await admin.add(doc + '/versions', { revision: 1, file: pdf('second') });
  const extra = await admin.add(docs, { file: pdf('other') });
  await remove(admin, docs + '/' + extra.id, 1);
  store = new Store(dbPath);
  const root = fileRootFor(dbPath);
  const storage = new FileStorage(store, root);
  const paths = () => store.db.prepare('SELECT id, relative_path FROM archive_document_versions ORDER BY id').all();
  assert.equal(paths().length, 3);
  const old = 'الأرشيف/' + file.id;
  mkdirSync(join(root, old));
  for (const row of paths()) {
    assert.ok(row.relative_path.startsWith('الأرشيف/الموردون - '));
    const legacy = old + '/' + row.relative_path.split('/').at(-1);
    renameSync(join(root, row.relative_path), join(root, legacy));
    store.db.prepare('UPDATE archive_document_versions SET relative_path=? WHERE id=?').run(legacy, row.id);
  }
  storage.prepare();
  assert.ok(!existsSync(join(root, old)));
  const initial = paths();
  storage.prepare();
  assert.deepEqual(paths(), initial);
  const unmanaged = join(dirname(join(root, initial[0].relative_path)), 'manual.txt');
  writeFileSync(unmanaged, 'keep');
  const renamed = await admin.request(parent, { method: 'PATCH', body: {
    revision: (await admin.request(parent)).revision, name: 'عقود / خدمات',
  } });
  assert.equal(readFileSync(unmanaged, 'utf8'), 'keep');
  for (const row of paths()) assert.ok(row.relative_path.startsWith(archiveFolder(renamed) + '/'));
  for (const row of initial) assert.ok(!existsSync(join(root, row.relative_path)));
  await restore(admin, (await admin.request('trash')).find((e) => e.kind === 'archive_documents').id);
  assert.deepEqual(await bytes(admin, doc + '/versions/' + saved.version_id + '/download'), Buffer.from(payload.file.data, 'base64'));
  const prior = paths();
  const bad = join(root, prior.at(-1).relative_path);
  const original = readFileSync(bad);
  writeFileSync(bad, 'broken');
  await admin.request(parent, { method: 'PATCH', status: 503, body: {
    revision: (await admin.request(parent)).revision, name: 'تغيير مرفوض',
  } });
  assert.deepEqual(paths(), prior);
  assert.equal((await admin.request(parent)).name, renamed.name);
  writeFileSync(bad, original);
  for (const entry of storage.entries()) storage.readEntry(entry);
});
