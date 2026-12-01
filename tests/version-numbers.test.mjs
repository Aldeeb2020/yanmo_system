import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { Client, fixtures } from './helpers.mjs';

function file(value) {
  return { name: `source-${value}.pdf`, mime: 'application/pdf', data: Buffer.from(`%PDF-1.4\n%${value}\n%%EOF\n`).toString('base64') };
}

async function filename(admin, path) {
  const response = await admin.fetch(path);
  assert.equal(response.status, 200);
  await response.arrayBuffer();
  return decodeURIComponent(response.headers.get('content-disposition').split("filename*=UTF-8''")[1]);
}

test('saved version numbers allow gaps and appear in filenames independently of order', async (t) => {
  const { admin, origin } = await fixtures(t);
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  for (const kind of ['cars', 'people', 'assets', 'owners']) {
    const [record] = await admin.request(kind);
    const title = 'سند مرقّم';
    const docs = `${kind}/${record.id}/documents`;
    const doc = await admin.add(docs, { name: title, category: 'other', file: file(1) });
    const path = `${docs}/${doc.id}/versions`;
    await admin.add(path, { file: file(2) });
    const [first, second] = await admin.request(path);
    const range = () => admin.request(path).then((rows) => rows.map((row) => [row.position, row.version_number]));
    const secondPath = `${path}/${second.id}`;
    assert.deepEqual(await range(), [[1, 1], [2, 2]]);
    await viewer.request(secondPath, { method: 'PATCH', body: { version_number: 3 }, status: 403 });
    await admin.request(secondPath, { method: 'PATCH', body: { version_number: 3 }, includeCsrf: false, status: 403 });
    const duplicate = await admin.request(secondPath, { method: 'PATCH', body: { version_number: 1 }, status: 409 });
    assert.ok(duplicate.fields.version_number);
    const invalid = await admin.request(secondPath, { method: 'PATCH', body: { version_number: 2.5 }, status: 400 });
    assert.ok(invalid.fields.version_number);
    await admin.request(secondPath, { method: 'PATCH', body: { version_number: 3 } });
    assert.deepEqual(await range(), [[1, 1], [2, 3]]);
    assert.equal(await filename(admin, `${docs}/${doc.id}/download`), `${record.name} - ${title} - نسخة 3.pdf`);

    const documents = kind === 'assets' ? (await admin.request(`${kind}/${record.id}`)).documents : await admin.request(docs);
    assert.equal(documents.find((entry) => entry.id === doc.id).filename, `${record.name} - ${title} - نسخة 3.pdf`);
    await admin.request(path, { method: 'PATCH', body: { version_ids: [second.id, first.id] } });
    assert.deepEqual(await range(), [[1, 3], [2, 1]]);
    assert.equal(await filename(admin, `${docs}/${doc.id}/download`), `${record.name} - ${title} - نسخة 1.pdf`);
    await admin.add(path, { file: file(4) });
    assert.deepEqual(await range(), [[1, 3], [2, 1], [3, 4]]);
    assert.equal(await filename(admin, `${secondPath}/download`), `${record.name} - ${title} - نسخة 3.pdf`);
  }
});

test('a single renamed version keeps its number in downloads and when restored from trash', async (t) => {
  const { admin } = await fixtures(t);
  const [car] = await admin.request('cars');
  const docs = `cars/${car.id}/documents`;
  const title = 'سند نسخة واحدة';
  const doc = await admin.add(docs, { name: title, category: 'other', file: file(1) });
  const path = `${docs}/${doc.id}/versions`;
  const [version] = await admin.request(path);
  const versionPath = `${path}/${version.id}`;
  await admin.request(versionPath, { method: 'PATCH', body: { version_number: 3 } });
  assert.equal(await filename(admin, `${versionPath}/download`), `${car.name} - ${title} - نسخة 3.pdf`);
  const prior = new Set((await admin.request('trash')).map(({ id }) => id));
  await admin.request(versionPath, { method: 'DELETE' });
  const discarded = (await admin.request('trash')).find(({ id }) => !prior.has(id));
  assert.match(discarded.title, /نسخة 3$/);
  await admin.request(`trash/${discarded.id}/restore`, { method: 'POST' });
  assert.deepEqual((await admin.request(path)).map(({ id, version_number }) => [id, version_number]), [[version.id, 3]]);
  assert.equal(await filename(admin, `${versionPath}/download`), `${car.name} - ${title} - نسخة 3.pdf`);
});

test('physical version names follow numbering, title changes, and trash restore', async (t) => {
  const { admin, dbPath } = await fixtures(t);
  const [car] = await admin.request('cars');
  const title = 'سند لمراجعة الأسماء';
  const doc = await admin.add(`cars/${car.id}/documents`, { name: title, category: 'other', file: file(1) });
  const documentPath = `cars/${car.id}/documents/${doc.id}`;
  const versions = `${documentPath}/versions`;
  const [first] = await admin.request(versions);
  const storage = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const select = storage.prepare('SELECT relative_path FROM record_files WHERE id = ?');
    function assertPhysical(id, contents, documentTitle, suffix = '') {
      const { relative_path: path } = select.get(id);
      assert(path.split('/').at(-1).startsWith(`${car.name} - ${documentTitle}${suffix} - `));
      assert(path.endsWith('.pdf'));
      const absolute = join(fileRootFor(dbPath), path);
      assert.deepEqual(readFileSync(absolute), Buffer.from(file(contents).data, 'base64'));
      return absolute;
    }

    const unnamedVersion = assertPhysical(first.id, 1, title);
    await admin.add(versions, { file: file(2) });
    const [, second] = await admin.request(versions);
    const firstPath = assertPhysical(first.id, 1, title, ' - نسخة 1');
    const secondPath = assertPhysical(second.id, 2, title, ' - نسخة 2');
    assert.equal(existsSync(unnamedVersion), false);
    await admin.request(`${versions}/${first.id}`, {
      method: 'PATCH', body: { version_number: 2, swap_with_version_id: second.id },
    });
    const swappedFirst = assertPhysical(first.id, 1, title, ' - نسخة 2');
    const swappedSecond = assertPhysical(second.id, 2, title, ' - نسخة 1');
    assert.equal(existsSync(firstPath), false);
    assert.equal(existsSync(secondPath), false);

    const renamed = 'عنوان جديد للسند';
    await admin.request(documentPath, { method: 'PATCH', body: { name: renamed } });
    assert.equal(existsSync(swappedFirst), false);
    assert.equal(existsSync(swappedSecond), false);
    const renamedFirst = assertPhysical(first.id, 1, renamed, ' - نسخة 2');
    const renamedSecond = assertPhysical(second.id, 2, renamed, ' - نسخة 1');
    await admin.request(`${versions}/${first.id}`, { method: 'DELETE' });
    assert.equal(existsSync(renamedFirst), false);
    assert.equal(existsSync(renamedSecond), false);
    const remaining = assertPhysical(second.id, 2, renamed);
    const [removed] = await admin.request('trash');
    await admin.request(`trash/${removed.id}/restore`, { method: 'POST' });
    assert.equal(existsSync(remaining), false);
    assertPhysical(first.id, 1, renamed, ' - نسخة 2');
    assertPhysical(second.id, 2, renamed, ' - نسخة 1');
  } finally {
    storage.close();
  }
});

test('the first attachment can be numbered when the parent document is created', async (t) => {
  const { admin } = await fixtures(t);
  for (const kind of ['assets', 'owners', 'cars', 'people']) {
    const [record] = await admin.request(kind);
    const path = `${kind}/${record.id}/documents`;
    const doc = await admin.add(path, { category: 'other', name: 'وثيقة سابقة', file: file(3), version_number: 3 });
    const [first] = await admin.request(`${path}/${doc.id}/versions`);
    assert.deepEqual([first.position, first.version_number], [1, 3]);
    assert.match(first.filename, /نسخة 3\.pdf$/);
  }
});

test('an optional upload number preserves gaps and never changes on an upload retry', async (t) => {
  const { admin } = await fixtures(t);
  const [car] = await admin.request('cars');
  const docs = `cars/${car.id}/documents`;
  const doc = await admin.add(docs, { name: 'أرقام إصدارات يدوية', category: 'other' });
  const path = `${docs}/${doc.id}/versions`;
  const first = { upload_id: randomUUID(), file: file(1), version_number: 3 };
  await admin.add(path, first);

  for (const value of [0, 1.5, null, '3', 1_000_000_000]) {
    const rejected = await admin.request(path, { method: 'POST', body: { file: file(2), version_number: value }, status: 400 });
    assert.ok(rejected.fields.version_number);
  }
  const collision = await admin.request(path, { method: 'POST', body: { file: file(2), version_number: 3 }, status: 409 });
  assert.ok(collision.fields.version_number);
  await admin.add(path, { file: file(2), version_number: 1 });
  await admin.add(path, { file: file(3) });
  const orderedNumbers = async () => (await admin.request(path)).map(({ version_number, position }) => [version_number, position]);
  assert.deepEqual(await orderedNumbers(), [[3, 1], [1, 2], [4, 3]]);

  await admin.request(`${path}/${first.upload_id}`, { method: 'PATCH', body: { version_number: 8 } });
  await admin.add(path, first);
  assert.deepEqual(await orderedNumbers(), [[8, 1], [1, 2], [4, 3]]);
});
