import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { FileStorage } from '../yanmu/files/storage.mjs';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Client, fixtures, runCli, workspace } from './helpers.mjs';

const versions = [
  { name: 'first.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4\n%first\n%%EOF\n').toString('base64') },
  { name: 'second.png', mime: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' },
  { name: 'third.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4\n%third\n%%EOF\n').toString('base64') },
];

async function downloaded(client, path, filename, data) {
  const result = await client.fetch(path);
  assert.equal(result.status, 200, path);
  assert.equal(decodeURIComponent(result.headers.get('content-disposition').split("filename*=UTF-8''")[1]), filename);
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), Buffer.from(data, 'base64'));
}

test('all document kinds share upload, reordering, and independent downloads', async (t) => {
  const { admin, origin } = await fixtures(t);
  const filesOnly = await admin.add('users', {
    login: 'documents-view', name: 'قارئ الوثائق', password: 'documents-view-password',
    permissions: ['assets:view', 'owners:view', 'company_docs:view', 'cars:view', 'people:view', 'record_docs:view'],
  });
  const viewer = new Client(origin);
  await viewer.login(filesOnly.login, 'documents-view-password');

  for (const kind of ['cars', 'people', 'assets', 'owners']) {
    const [record] = await admin.request(kind);
    const name = 'سند بإصدارات';
    const path = `${kind}/${record.id}/documents`;
    const document = await admin.add(path, { category: 'other', name, file: versions[0] });
    const documentPath = `${path}/${document.id}`;
    const collection = `${documentPath}/versions`;
    assert.equal(document.version_count, 1);
    await admin.request(collection, { method: 'POST', status: 400, body: {} });
    await admin.request(collection, { method: 'POST', status: 403, body: { file: versions[1] }, includeCsrf: false });
    for (const file of versions.slice(1)) await admin.add(collection, { file });

    const initial = await admin.request(collection);
    assert.equal(initial.length, 3);
    assert.deepEqual(initial.map(({ position }) => position), [1, 2, 3]);
    assert.deepEqual(initial.map(({ version_number }) => version_number), [1, 2, 3]);
    assert.ok(initial.every(({ uploaded_at }) => Number.isFinite(Date.parse(uploaded_at))));
    assert.deepEqual(Object.keys(initial[0]).sort(), ['filename', 'id', 'mime_type', 'original_filename', 'position', 'size', 'uploaded_at', 'version_number']);
    assert.deepEqual(initial.map(({ original_filename }) => original_filename), versions.map(({ name }) => name));
    const [first, second, third] = initial;
    await downloaded(admin, `${collection}/${second.id}/download`, `${record.name} - ${name} - نسخة 2.png`, versions[1].data);
    await downloaded(admin, `${documentPath}/download`, `${record.name} - ${name} - نسخة 3.pdf`, versions[2].data);
    await admin.request(collection, { method: 'PATCH', body: { version_ids: [first.id] }, status: 409 });
    await admin.request(collection, { method: 'PATCH', body: { version_ids: [first.id, second.id, second.id] }, status: 400 });
    await viewer.request(collection, { method: 'PATCH', body: { version_ids: [first.id] }, status: 403 });
    await viewer.request(collection, { status: kind === 'people' ? 403 : 200 });
    const desiredOrder = [third.id, first.id, second.id];
    await admin.request(collection, { method: 'PATCH', body: { version_ids: desiredOrder } });
    assert.deepEqual((await admin.request(collection)).map(({ id, position, version_number }) => [id, position, version_number]),
      [[third.id, 1, 3], [first.id, 2, 1], [second.id, 3, 2]]);
    await downloaded(admin, `${documentPath}/download`, `${record.name} - ${name} - نسخة 2.png`, versions[1].data);

    const documents = kind === 'assets' ? (await admin.request(`assets/${record.id}`)).documents : await admin.request(path);
    assert.equal(documents.filter(({ id }) => id === document.id).length, 1);
    assert.equal(documents.find(({ id }) => id === document.id).version_count, 3);
    assert.equal(documents.find(({ id }) => id === document.id).filename, `${record.name} - ${name} - نسخة 2.png`);
    await admin.request(collection.replace(record.id, 'other-record'), { status: 404 });
  }
});

test('individual and whole-document trash restores retain version bytes and order through backup', async (t) => {
  const { admin, env, dbPath } = await fixtures(t);
  const [record] = await admin.request('cars');
  const name = 'وثيقة متعددة النسخ';
  const document = await admin.add(`cars/${record.id}/documents`, { category: 'other', name });
  const path = `cars/${record.id}/documents/${document.id}`;
  const collection = `${path}/versions`;
  for (const file of versions) await admin.add(collection, { file });
  const initial = await admin.request(collection);
  const middle = `${collection}/${initial[1].id}`;
  const firstDelete = new Set((await admin.request('trash')).map(({ id }) => id));
  await admin.request(middle, { method: 'DELETE' });
  await admin.request(`${middle}/download`, { status: 404 });
  assert.deepEqual((await admin.request(collection)).map(({ position, version_number }) => [position, version_number]), [[1, 1], [2, 3]]);
  const removedVersion = (await admin.request('trash')).find(({ id }) => !firstDelete.has(id));
  assert.equal(removedVersion.kind, 'attachments');
  await admin.request(`trash/${removedVersion.id}/restore`, { method: 'POST' });
  assert.deepEqual(await admin.request(collection), initial);
  await downloaded(admin, `${middle}/download`, initial[1].filename, versions[1].data);

  const secondDelete = new Set((await admin.request('trash')).map(({ id }) => id));
  await admin.request(path, { method: 'DELETE' });
  await admin.request(collection, { status: 404 });
  const removedDocument = (await admin.request('trash')).find(({ id }) => !secondDelete.has(id));
  assert.equal(removedDocument.kind, 'record_documents');
  await admin.request(`trash/${removedDocument.id}/restore`, { method: 'POST' });
  assert.deepEqual(await admin.request(collection), initial);

  const backup = env.file('versions-backup.db');
  runCli(['backup', '--db', dbPath, '--out', backup]);
  const reader = new Client(await env.start(backup));
  await reader.login();
  assert.deepEqual(await reader.request(collection), initial);
  for (const [index, version] of initial.entries()) {
    await downloaded(reader, `${collection}/${version.id}/download`, version.filename, versions[index].data);
  }
});

test('migration preserves existing attachment bytes and startup updates the physical name', async (t) => {
  const env = workspace(t);
  const dbPath = env.file('original.db');
  const store = new Store(dbPath);
  const documentId = 'previous-document';
  const title = 'وثيقة سابقة';
  const bytes = Buffer.from(versions[0].data, 'base64');
  let record, relativePath;
  try {
    store.migrate(15);
    store.db.exec("INSERT INTO app_metadata (key, value) VALUES ('mode', 'demo')");
    store.seed();
    record = store.db.prepare('SELECT id, name FROM cars ORDER BY id LIMIT 1').get();
    const files = new FileStorage(store, fileRootFor(dbPath));
    const folder = files.ensureRecord('cars', record.id, record.name);
    relativePath = `${folder}/old-file.pdf`;
    writeFileSync(files.absolutePath(relativePath), bytes);
    store.db.prepare(`INSERT INTO record_documents (id, kind, record_id, category, name) VALUES (?, 'cars', ?, 'other', ?)`)
      .run(documentId, record.id, title);
    store.db.prepare(`INSERT INTO record_files (kind, record_id, document_id, relative_path, filename, mime_type, size, sha256)
      VALUES ('cars', ?, ?, ?, 'old-file.pdf', 'application/pdf', ?, ?)`).run(record.id, documentId, relativePath, bytes.length,
      createHash('sha256').update(bytes).digest('hex'));
  } finally {
    store.close();
  }
  const backup = env.file('legacy-backup.db');
  runCli(['backup', '--db', dbPath, '--out', backup]);
  const upgraded = new Store(backup);
  let oldRow;
  try {
    upgraded.migrate();
    oldRow = upgraded.db.prepare('SELECT id, relative_path FROM record_files WHERE document_id = ?').get(documentId);
    assert.equal(oldRow.relative_path, relativePath);
  } finally {
    upgraded.close();
  }
  const admin = new Client(await env.start(backup));
  await admin.login();
  const collection = `cars/${record.id}/documents/${documentId}/versions`;
  const [original] = await admin.request(collection);
  assert.equal(original.id, oldRow.id);
  assert.equal(original.position, 1);
  assert.equal(original.version_number, 1);
  assert.equal(original.uploaded_at, null);
  assert.equal(original.original_filename, null);
  await downloaded(admin, `${collection}/${original.id}/download`, `${record.name} - ${title}.pdf`, versions[0].data);
  const current = new Store(backup);
  try {
    const files = new FileStorage(current, fileRootFor(backup));
    const relocated = files.attachment('cars', documentId);
    assert(relocated.relative_path.split('/').at(-1).startsWith(`${record.name} - ${title} - `));
    assert(relocated.relative_path.endsWith('.pdf'));
    assert.deepEqual(readFileSync(files.absolutePath(relocated.relative_path)), bytes);
    assert.equal(existsSync(files.absolutePath(oldRow.relative_path)), false);
    assert.deepEqual(current.db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    current.close();
  }
});
