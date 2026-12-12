import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { FileStorage } from '../yanmu/files/storage.mjs';
import { reportData } from '../yanmu/reports/record-model.mjs';
import { buildReport } from '../yanmu/reports/pdf.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Client, fixtures, runCli, workspace } from './helpers.mjs';

const content = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const file = { name: 'مرفق الاختبار.png', mime: 'image/png', data: content.toString('base64') };
const businessKinds = ['cars', 'people', 'assets', 'owners'];

test('individual reports keep direct fields, respect sensitive data permissions and combine records in tables', async () => {
  const people = Array.from({ length: 8 }, (_, index) => ({
    id: String(index), name: `فرد ${index + 1}`, type: index === 1 ? 'expat' : 'saudi', mobile: '0501234567',
    birth_date: index === 0 ? '1991-03-05' : null,
    national_id_expiry: index === 0 ? '2026-02-18' : null,
    residency_expiry: index === 1 ? '2026-05-27' : null,
    statuses: index === 1 ? { residency: { label: 'منتهي' } } : { national_id: { label: 'ينتهي قريبًا' } },
    doc_number: '1234567890', cars: [{ name: 'سيارة خارج نطاق التقرير', plate: 'TEST-987' }],
  }));
  const context = {
    store: { list: () => people, get: (_kind, id) => people.find((person) => person.id === id) },
    permissions: new Set(['people:view', 'cars:view', 'record_docs:view']),
  };
  const list = reportData('people', null, context);
  assert.equal(list.tables.length, 2);
  assert(list.tables.every(({ rows }) => rows.length === people.length));
  assert.deepEqual(list.tables[0].rows[0].slice(0, 3), [1, 'فرد 1', 'سعودي']);
  assert.ok(list.tables[0].rows[0].includes('1991-03-05\n18/08/1411 هـ'));
  assert.ok(list.tables[0].rows[0].includes('2026-02-18\n01/09/1447 هـ'));
  assert.ok(list.tables[0].rows[1].includes('2026-05-27\n10/12/1447 هـ'));
  assert.doesNotMatch(JSON.stringify(list), /سيارة خارج نطاق التقرير|TEST-987|1234567890/);
  context.permissions.add('sensitive:view');
  const detail = reportData('people', '0', context);
  assert.equal(detail.tables[0].columns.length, 4);
  assert.equal(detail.subtitle, 'فرد 1');
  assert.match(JSON.stringify(detail), /1234567890/);
  assert.ok(detail.tables[0].rows.some((row) => row.includes('انتهاء الهوية الوطنية') && row.includes('حالة الهوية الوطنية')));
  const expat = reportData('people', '1', context);
  assert.ok(expat.tables[0].rows.some((row) => row.includes('انتهاء الإقامة') && row.includes('حالة الإقامة')));
  assert.doesNotMatch(JSON.stringify(detail), /سيارة خارج نطاق التقرير|TEST-987/);
  const dashboard = reportData('dashboard', null, {
    ...context, dashboard: { counts: { alerts: 1 }, groups: [
      { key: 'national_id', items: [{ name: people[0].name, date: people[0].national_id_expiry, status: people[0].statuses.national_id }] },
    ] },
  });
  const identityAlerts = dashboard.tables.find((section) => section.title === 'الهوية الوطنية');
  assert.ok(identityAlerts.rows[0].includes('2026-02-18\n01/09/1447 هـ'));
  const pdf = await buildReport(list);
  assert.equal((pdf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length, 1);
});

function fileRows(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT * FROM record_files ORDER BY kind').all();
  } finally {
    db.close();
  }
}

async function assertPdf(client, path, filename) {
  const response = await client.fetch(path);
  assert.equal(response.status, 200, path);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const disposition = response.headers.get('content-disposition');
  assert.match(disposition, /^attachment;.*\.pdf/);
  if (filename) assert.equal(decodeURIComponent(disposition.split("filename*=UTF-8''").at(-1)), filename, path);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
  assert(bytes.subarray(-40).toString().includes('%%EOF'));
}

test('the section and detail PDFs cover records, documents and management with server-side permissions', async (t) => {
  const { admin, origin } = await fixtures(t);
  const records = {};
  const documentTitle = 'وثيقة التقرير التجريبية';
  for (const kind of businessKinds) {
    [records[kind]] = await admin.request(kind);
    await assertPdf(admin, `reports/${kind}.pdf`);
    await assertPdf(admin, `reports/${kind}/${records[kind].id}.pdf`);
    const { id, name } = records[kind];
    const path = `${kind}/${id}/documents`;
    const doc = await admin.add(path, { name: documentTitle, category: 'other', file });
    records[kind].documentPath = `${path}/${doc.id}`;
    await assertPdf(admin, `reports/${path}.pdf`, `${name} - تقرير المستندات والمرفقات.pdf`);
    await assertPdf(admin, `reports/${records[kind].documentPath}.pdf`, `${name} - تقرير ${documentTitle}.pdf`);
  }
  await assertPdf(admin, 'reports/dashboard.pdf');
  await assertPdf(admin, 'reports/audit.pdf');
  await assertPdf(admin, 'reports/users.pdf');
  const [account] = await admin.request('users');
  await assertPdf(admin, `reports/users/${account.id}.pdf`);
  const [event] = await admin.request('audit');
  await assertPdf(admin, `reports/audit/${event.kind.replaceAll('_', '-')}-${event.id}.pdf`);
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await assertPdf(viewer, `reports/people/${records.people.id}.pdf`);
  await viewer.request(`reports/${records.cars.documentPath}.pdf`, { status: 403 });
  await viewer.request(`reports/people/${records.people.id}/documents.pdf`, { status: 403 });
  await viewer.request('reports/users.pdf', { status: 403 });
  await viewer.request('reports/audit.pdf', { status: 403 });
  await new Client(origin).request('reports/cars.pdf', { status: 401 });
});

test('physical files follow record and document names in every section and in backups', async (t) => {
  const { admin, env, dbPath, origin } = await fixtures(t);
  const folders = { cars: 'السيارات', people: 'الأفراد', assets: 'الأصول العقارية', owners: 'الشركات' };
  const documentTitle = 'وثيقة حفظ الملفات';
  assert.deepEqual(readdirSync(fileRootFor(dbPath)).sort(), Object.values(folders).sort());
  const records = {};
  for (const kind of businessKinds) {
    [records[kind]] = await admin.request(kind);
    const document = await admin.add(`${kind}/${records[kind].id}/documents`, {
      name: documentTitle, category: 'other', file,
    });
    assert.equal(document.filename, `${records[kind].name} - ${documentTitle}.png`);
    records[kind].document = document.id;
  }
  function assertFile(entry, kind, title) {
    assert(entry.relative_path.startsWith(folders[kind] + '/'));
    assert.equal(entry.relative_path.split('/').length, kind === 'assets' ? 4 : 3);
    assert.equal(entry.record_id, records[kind].id);
    assert(entry.relative_path.split('/').at(-2).startsWith(`${records[kind].name} - `));
    assert(entry.relative_path.split('/').at(-1).startsWith(`${records[kind].name} - ${title} - `));
    assert(entry.relative_path.endsWith('.png'));
    assert.deepEqual(readFileSync(join(fileRootFor(dbPath), entry.relative_path)), content);
  }
  const original = fileRows(dbPath);
  assert.equal(original.length, 4);
  const revisedTitle = 'اسم المستند الجديد';
  for (const entry of original) {
    const { kind } = entry;
    const record = records[kind];
    assertFile(entry, kind, documentTitle);
    const revisedName = `${record.name} محدث`;
    await admin.request(`${kind}/${record.id}`, { method: 'PATCH', body: { name: revisedName } });
    record.name = revisedName;
    const moved = fileRows(dbPath).find(({ id }) => id === entry.id);
    assertFile(moved, kind, documentTitle);
    assert.equal(existsSync(join(fileRootFor(dbPath), entry.relative_path)), false);
    const revised = await admin.request(`${kind}/${record.id}/documents/${record.document}`, {
      method: 'PATCH', body: { name: revisedTitle },
    });
    assert.equal(revised.filename, `${revisedName} - ${revisedTitle}.png`);
    assertFile(fileRows(dbPath).find(({ id }) => id === entry.id), kind, revisedTitle);
    assert.equal(existsSync(join(fileRootFor(dbPath), moved.relative_path)), false);
  }
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request(`people/${records.people.id}/documents/${records.people.document}/download`, { status: 403 });
  const backup = env.file('backup.db');
  runCli(['backup', '--db', dbPath, '--out', backup]);
  const entries = fileRows(dbPath);
  for (const entry of entries) assert.deepEqual(readFileSync(join(fileRootFor(backup), entry.relative_path)), content);
  const carFile = entries.find(({ kind }) => kind === 'cars');
  const brokenFile = join(fileRootFor(backup), carFile.relative_path);
  writeFileSync(brokenFile, Buffer.alloc(content.length));
  assert.throws(() => runCli(['restore', '--from', backup, '--db', env.file('bad-restore.db')]));
  writeFileSync(brokenFile, content);
  const restored = env.file('restored-files.db');
  runCli(['restore', '--from', backup, '--db', restored]);
  const copied = new Client(await env.start(restored));
  await copied.login();
  for (const kind of businessKinds) {
    const response = await copied.fetch(`${kind}/${records[kind].id}/documents/${records[kind].document}/download`);
    assert.equal(response.status, 200);
    const expectedFilename = `${records[kind].name} - ${revisedTitle}.png`;
    assert(response.headers.get('content-disposition').includes(encodeURIComponent(expectedFilename)));
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), content);
  }
});

test('a failed record rename rolls back copied attachments and database changes', async (t) => {
  const { admin, dbPath } = await fixtures(t);
  const [car] = await admin.request('cars');
  const recordPath = `cars/${car.id}`;
  const doc = await admin.add(`${recordPath}/documents`, { name: 'مرفق للتحقق من التراجع', category: 'other', file });
  await admin.add(`${recordPath}/documents/${doc.id}/versions`, { file });
  const original = fileRows(dbPath).filter(({ document_id }) => document_id === doc.id).sort((a, b) => a.position - b.position);
  const section = join(fileRootFor(dbPath), 'السيارات');
  const folders = readdirSync(section).sort();
  const [valid, broken] = original.map(({ relative_path }) => join(fileRootFor(dbPath), relative_path));
  writeFileSync(broken, Buffer.alloc(content.length));

  await admin.request(recordPath, { method: 'PATCH', body: { name: 'اسم سيارة جديد' }, status: 503 });
  assert.equal((await admin.request(recordPath)).name, car.name);
  assert.deepEqual(readdirSync(section).sort(), folders);
  assert.deepEqual(fileRows(dbPath).filter(({ document_id }) => document_id === doc.id).sort((a, b) => a.position - b.position), original);
  assert.deepEqual(readFileSync(valid), content);
});

test('existing database attachments move to files without changing their document IDs', (t) => {
  const env = workspace(t);
  const dbPath = env.file('version-13.db');
  const store = new Store(dbPath);
  try {
    store.migrate(7);
    store.seed();
    const company = store.db.prepare("SELECT id FROM owners WHERE type = 'company' LIMIT 1").get();
    store.db.prepare(`INSERT INTO assets
      (id,name,company_id,owner_type,property_type,use,city) VALUES ('origin-asset','عقار',?,'company','land','residential','الرياض')`).run(company.id);
    store.db.prepare(`INSERT INTO asset_documents (id,asset_id,category,name)
      VALUES ('original-asset-doc','origin-asset','deed','صك سابق')`).run();
    store.db.prepare(`INSERT INTO company_documents (id,company_id,category,name)
      VALUES ('original-company-doc',?,'constitutional_document','عقد سابق')`).run(company.id);
    const oldRows = [
      ['asset_attachments', 'original-asset-doc', 'assets', 'origin-asset'],
      ['company_document_attachments', 'original-company-doc', 'owners', company.id],
    ];
    for (const [table, id] of oldRows) {
      store.db.prepare(`INSERT INTO ${table} (document_id, filename, mime_type, size, data) VALUES (?, ?, ?, ?, ?)`)
        .run(id, file.name, file.mime, content.length, content);
    }
    const snapshot = env.file('before-files.db');
    runCli(['backup', '--db', dbPath, '--out', snapshot]);
    assert(statSync(snapshot).isFile());
    store.migrate();
    const files = new FileStorage(store, fileRootFor(dbPath));
    files.prepare();
    files.prepare();
    for (const [table, id, kind, recordId] of oldRows) {
      assert.equal(store.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0);
      assert.deepEqual(files.download(kind, recordId, id).data, content);
    }
    assert.equal(files.entries().length, 2);
  } finally {
    store.close();
  }
});
