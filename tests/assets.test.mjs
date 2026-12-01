import assert from 'node:assert/strict';
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Accounts } from '../yanmu/features/accounts/service.mjs';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { FileStorage } from '../yanmu/files/storage.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Client, dateAfter, fixtures, runCli, workspace } from './helpers.mjs';

const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const sampleFile = { name: 'رخصة-تجريبية.png', mime: 'image/png', data: pngBase64 };
const documentTitle = 'رخصة اختبار المرفق';

function companyInput(digit) {
  return {
    name: 'شركة أصول الاختبار ' + digit, cr_number: '010428268' + digit, unified_number: '700297241' + digit,
  };
}

function assetInput(companyId, fields = {}) {
  return {
    name: 'مبنى التحقق', company_id: companyId, owner_type: 'company', property_type: 'building',
    use: 'commercial', city: 'الرياض', district: 'حي الاختبار', area: 375.5, deed_number: '00078162',
    ...fields,
  };
}

async function verifyDownload(client, path, filename) {
  const result = await client.fetch(path);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('content-type'), 'application/octet-stream');
  const disposition = result.headers.get('content-disposition');
  assert.match(disposition, /^attachment;/i);
  assert.equal(decodeURIComponent(disposition.split("filename*=UTF-8''")[1]), filename);
  assert.equal(result.headers.get('cache-control'), 'no-store');
  assert.deepEqual(Buffer.from(await result.arrayBuffer()), Buffer.from(pngBase64, 'base64'));
}

test('real-estate assets distinguish the registered owner from their associated company', async (t) => {
  const { admin } = await fixtures(t);
  const company = await admin.add('owners', companyInput('1'));
  const otherCompany = await admin.add('owners', companyInput('2'));
  const choices = await admin.request('assets/companies');
  assert(choices.some(({ id, name }) => id === company.id && name === company.name));
  const unknownCompany = await admin.request('assets', {
    method: 'POST', status: 400, body: assetInput('missing-company'),
  });
  assert(unknownCompany.fields.company_id);
  const missingOwner = await admin.request('assets', {
    method: 'POST', status: 400, body: assetInput(company.id, { owner_type: 'person' }),
  });
  assert(missingOwner.fields.owner_name);
  const corporate = await admin.add('assets', assetInput(company.id));
  assert.equal(corporate.owner_type, 'company');
  assert.equal(corporate.owner_name, company.name);
  assert.equal(corporate.company_name, company.name);
  assert.equal(corporate.deed_number, '00078162');
  assert.equal(corporate.area, 375.5);
  const individual = await admin.add('assets', assetInput(company.id, {
    name: 'أرض التحقق', owner_type: 'person', owner_name: 'مالك تجريبي مستقل', property_type: 'land',
  }));
  assert.equal(individual.company_id, company.id);
  assert.equal(individual.company_name, company.name);
  assert.equal(individual.owner_name, 'مالك تجريبي مستقل');
  await admin.add('assets', assetInput(otherCompany.id, { name: 'أصل مستقل' }));
  const inCompany = await admin.request('assets?company_id=' + company.id);
  assert.deepEqual(inCompany.map(({ id }) => id).sort(), [corporate.id, individual.id].sort());
  const personal = await admin.request('assets?company_id=' + company.id + '&owner_type=person&property_type=land');
  assert.deepEqual(personal.map(({ id }) => id), [individual.id]);
  const edited = await admin.request('assets/' + individual.id, { method: 'PATCH', body: { state: 'sold' } });
  assert.equal(edited.owner_name, individual.owner_name);
  assert.equal(edited.company_id, individual.company_id);
  assert.equal(edited.state, 'sold');
  const freshlyRead = await admin.request('assets/' + individual.id);
  assert.equal(freshlyRead.state, 'sold');
  await admin.request('owners/' + company.id, { method: 'DELETE', status: 409 });
});

test('asset attachments are grouped by affiliated company and follow company changes', async (t) => {
  const { dbPath, admin } = await fixtures(t);
  const company = await admin.add('owners', companyInput('1'));
  const similarCompany = await admin.add('owners', { ...companyInput('2'), name: company.name });
  const corporate = await admin.add('assets', assetInput(company.id));
  const sameCompany = await admin.add('assets', assetInput(company.id, { name: 'أصل آخر للشركة' }));
  const anotherCompany = await admin.add('assets', assetInput(similarCompany.id));
  const individual = await admin.add('assets', assetInput(company.id, { owner_type: 'person', owner_name: 'المالك / المسجل' }));
  const path = `assets/${individual.id}`;
  const doc = await admin.add(`${path}/documents`, { name: documentTitle, category: 'other', file: sampleFile });
  const download = `${path}/documents/${doc.id}/download`;
  const filename = `${individual.name} - ${documentTitle}.png`;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const files = new FileStorage({ db }, fileRootFor(dbPath));
    const findFolder = db.prepare("SELECT relative_path FROM record_folders WHERE kind = 'assets' AND record_id = ?");
    const folder = (record) => findFolder.get(record.id).relative_path;
    const group = (record) => folder(record).split('/')[1];
    assert.equal(group(corporate), group(sameCompany));
    assert.equal(group(corporate), group(individual));
    assert.notEqual(group(corporate), group(anotherCompany));
    assert.ok(group(corporate).startsWith(`${company.name} - `));

    const oldFolder = folder(individual);
    const oldFile = files.attachment('assets', doc.id).relative_path;
    await admin.request(path, { method: 'PATCH', body: { owner_name: 'اسم المالك بعد التعديل' } });
    assert.equal(folder(individual), oldFolder);
    assert.equal(files.attachment('assets', doc.id).relative_path, oldFile);
    await admin.request(path, { method: 'PATCH', body: { company_id: similarCompany.id } });
    assert.equal(group(individual), group(anotherCompany));
    assert.equal(existsSync(files.absolutePath(oldFolder)), false);
    assert.equal(existsSync(files.absolutePath(oldFile)), false);
    await verifyDownload(admin, download, filename);

    const previousGroup = group(anotherCompany);
    const renamed = await admin.request(`owners/${similarCompany.id}`, { method: 'PATCH', body: { name: 'شركة باسم جديد' } });
    assert.ok(group(individual).startsWith(`${renamed.name} - `));
    assert.equal(group(individual), group(anotherCompany));
    assert.notEqual(group(anotherCompany), previousGroup);
    assert.ok(group(corporate).startsWith(`${company.name} - `));
    assert.equal(existsSync(files.absolutePath(`الأصول العقارية/${previousGroup}`)), false);
    await verifyDownload(admin, download, filename);
  } finally {
    db.close();
  }
});

test('case-only edits update the physical names of a company, asset, and document', async (t) => {
  const { dbPath, admin } = await fixtures(t);
  const company = await admin.add('owners', { ...companyInput('1'), name: 'Joint Holdings' });
  const asset = await admin.add('assets', assetInput(company.id, { name: 'Campus Tower' }));
  const assetPath = `assets/${asset.id}`;
  const doc = await admin.add(`${assetPath}/documents`, { name: 'Floor Plan', category: 'other', file: sampleFile });
  const documentPath = `${assetPath}/documents/${doc.id}`;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const files = new FileStorage({ db }, fileRootFor(dbPath));
    const entry = () => files.attachment('assets', doc.id);
    const original = entry();
    await admin.request(`owners/${company.id}`, { method: 'PATCH', body: { name: 'JOINT HOLDINGS' } });
    const companyRenamed = entry();
    assert(companyRenamed.relative_path.split('/')[1].startsWith('JOINT HOLDINGS - '));
    assert.equal(existsSync(files.absolutePath(original.relative_path)), false);

    await admin.request(assetPath, { method: 'PATCH', body: { name: 'CAMPUS TOWER' } });
    const assetRenamed = entry();
    assert(assetRenamed.relative_path.split('/')[2].startsWith('CAMPUS TOWER - '));
    assert.equal(existsSync(files.absolutePath(companyRenamed.relative_path)), false);

    await admin.request(documentPath, { method: 'PATCH', body: { name: 'FLOOR PLAN' } });
    const renamed = entry();
    assert(renamed.relative_path.split('/')[3].startsWith('CAMPUS TOWER - FLOOR PLAN - '));
    assert.equal(existsSync(files.absolutePath(assetRenamed.relative_path)), false);
    assert.equal(renamed.id, original.id);
    assert.deepEqual(files.readEntry(renamed), Buffer.from(pngBase64, 'base64'));
    await verifyDownload(admin, `${documentPath}/download`, 'CAMPUS TOWER - FLOOR PLAN.png');
  } finally {
    db.close();
  }
});

test('startup relocates flat and individually grouped asset folders and retries a verified copy', async (t) => {
  const { env, dbPath, admin } = await fixtures(t);
  const company = await admin.add('owners', companyInput('1'));
  const asset = await admin.add('assets', assetInput(company.id));
  const individual = await admin.add('assets', assetInput(company.id, { owner_type: 'person', owner_name: 'مالك مستقل' }));
  const cases = [];
  for (const [record, oldGroup] of [[asset], [individual, 'مالك مستقل - 123456789abc']]) {
    const path = `assets/${record.id}/documents`;
    const doc = await admin.add(path, { name: documentTitle, category: 'other', file: sampleFile });
    cases.push({ record, oldGroup, path, doc });
  }
  const snapshot = env.file('previous-asset-folders.db');
  runCli(['backup', '--db', dbPath, '--out', snapshot]);
  const store = new Store(snapshot);
  try {
    const files = new FileStorage(store, fileRootFor(snapshot));
    store.transaction(() => {
      for (const legacyCase of cases) {
        const { record, doc, oldGroup } = legacyCase;
        const grouped = files.attachment('assets', doc.id);
        const [section, , assetFolder] = grouped.relative_path.split('/');
        const legacy = oldGroup ? `${section}/${oldGroup}/${assetFolder}` : `${section}/${assetFolder}`;
        const legacyFile = `${legacy}/اسم الحفظ السابق.png`;
        files.ensureDirectory(legacy);
        // The destination still contains the original bytes, as after an interrupted migration.
        copyFileSync(files.absolutePath(grouped.relative_path), files.absolutePath(legacyFile));
        store.db.prepare('UPDATE record_files SET relative_path = ? WHERE id = ?').run(legacyFile, grouped.id);
        store.db.prepare("UPDATE record_folders SET relative_path = ? WHERE kind = 'assets' AND record_id = ?").run(legacy, record.id);
        Object.assign(legacyCase, { grouped, legacy, legacyFile });
      }
    });
  } finally {
    store.close();
  }

  const client = new Client(await env.start(snapshot));
  await client.login();
  const db = new DatabaseSync(snapshot, { readOnly: true });
  try {
    const files = new FileStorage({ db }, fileRootFor(snapshot));
    for (const { record, path, doc, grouped, legacy, legacyFile } of cases) {
      await verifyDownload(client, `${path}/${doc.id}/download`, `${record.name} - ${documentTitle}.png`);
      const relocated = files.attachment('assets', doc.id);
      assert.equal(relocated.relative_path, grouped.relative_path);
      assert.equal(relocated.sha256, grouped.sha256);
      assert.deepEqual(readFileSync(files.absolutePath(relocated.relative_path)), Buffer.from(pngBase64, 'base64'));
      assert.equal(existsSync(files.absolutePath(legacyFile)), false);
      assert.equal(existsSync(files.absolutePath(legacy)), false);
    }
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
});

test('asset documents are permission-gated, tracked and restorable with their files', async (t) => {
  const { env, dbPath, origin, admin } = await fixtures(t);
  const company = await admin.add('owners', companyInput('3'));
  const asset = await admin.add('assets', assetInput(company.id));
  const anotherAsset = await admin.add('assets', assetInput(company.id, { name: 'أصل ثان لا يملك المرفق' }));
  const assetPath = 'assets/' + asset.id;
  const documentsPath = assetPath + '/documents';
  const documentInput = {
    name: documentTitle, category: 'municipal_license', authority: 'جهة تجريبية',
    reference_number: '00091368', issue_date: dateAfter(-120), expiry_date: dateAfter(1), file: sampleFile,
  };
  const unsupportedFile = await admin.request(documentsPath, {
    method: 'POST', status: 400, body: { ...documentInput, file: { ...sampleFile, mime: 'application/pdf' } },
  });
  assert(unsupportedFile.fields.file);
  const invalidDates = await admin.request(documentsPath, {
    method: 'POST', status: 400, body: { ...documentInput, issue_date: dateAfter(2) },
  });
  assert(invalidDates.fields.expiry_date);
  const saved = await admin.add(documentsPath, documentInput);
  assert.equal(saved.reference_number, documentInput.reference_number);
  assert.equal(saved.status.state, 'soon');
  const filename = `${asset.name} - ${documentTitle}.png`;
  assert.equal(saved.filename, filename);
  assert.equal(saved.mime_type, sampleFile.mime);
  assert.equal(saved.size, Buffer.from(pngBase64, 'base64').length);
  assert(!JSON.stringify(saved).includes(pngBase64));
  const documentPath = documentsPath + '/' + saved.id;
  const downloadPath = documentPath + '/download';
  const present = await admin.request(assetPath);
  assert.equal(present.documents.find(({ id }) => id === saved.id)?.filename, filename);
  assert(!JSON.stringify(present).includes(pngBase64));
  const replacement = await admin.request(documentPath, {
    method: 'PATCH', status: 409, body: { file: { ...sampleFile, name: 'مرفق-بديل.png' } },
  });
  assert(replacement.fields.file);
  await verifyDownload(admin, downloadPath, filename);
  await admin.request('assets/' + anotherAsset.id + '/documents/' + saved.id + '/download', { status: 404 });

  const assetWithoutFiles = await admin.add('assets/' + anotherAsset.id + '/documents', {
    name: 'مستند مستقل', category: 'building_permit', expiry_date: dateAfter(2),
  });
  assert.equal(assetWithoutFiles.filename, null);
  await admin.request('assets/' + anotherAsset.id, { method: 'PATCH', body: { state: 'sold' } });
  const dashboard = await admin.request('dashboard');
  const alerts = dashboard.groups.flatMap(({ items }) => items);
  assert(alerts.some(({ kind, id, document_id, status }) => kind === 'assets' && id === asset.id &&
    document_id === saved.id && status.state === 'soon'));
  assert(!alerts.some(({ document_id }) => document_id === assetWithoutFiles.id));
  const audit = await admin.request('audit');
  const uploadEvent = audit.find(({ kind, record_id }) => kind === 'asset_documents' && record_id === saved.id);
  assert.equal(uploadEvent?.actor, 'admin');
  assert(uploadEvent.changed_fields.includes('file'));
  assert(!JSON.stringify(audit).includes(pngBase64));
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request(assetPath);
  await verifyDownload(viewer, downloadPath, filename);
  await viewer.request(documentPath, { method: 'PATCH', body: { notes: 'تعديل دون صلاحية' }, status: 403 });
  const password = 'fleet-access-only-12';
  const fleetRole = await admin.add('users', {
    login: 'fleet-only', name: 'مستخدم أسطول تجريبي', password, permissions: ['cars:view'],
  });
  const fleet = new Client(origin);
  await fleet.login(fleetRole.login, password);
  for (const route of ['assets', 'assets/companies', assetPath, downloadPath]) {
    await fleet.request(route, { status: 403 });
  }
  const fleetDashboard = await fleet.request('dashboard');
  assert(!fleetDashboard.groups.flatMap(({ items }) => items).some(({ kind }) => kind === 'assets'));

  const archived = await admin.request(documentPath, { method: 'PATCH', body: { archived: true } });
  assert.equal(archived.archived, true);
  const afterArchive = await admin.request('dashboard');
  assert(!afterArchive.groups.flatMap(({ items }) => items).some(({ kind, id }) => kind === 'assets' && id === asset.id));
  await verifyDownload(admin, downloadPath, filename);
  const snapshot = env.file('assets-backup.db');
  const restored = env.file('assets-restored.db');
  runCli(['backup', '--db', dbPath, '--out', snapshot]);
  runCli(['restore', '--from', snapshot, '--db', restored]);
  const restoredClient = new Client(await env.start(restored));
  await restoredClient.login();
  const restoredAsset = await restoredClient.request(assetPath);
  assert.equal(restoredAsset.company_id, company.id);
  assert(restoredAsset.documents.some(({ id, archived }) => id === saved.id && archived));
  await verifyDownload(restoredClient, downloadPath, filename);

  await viewer.request(documentPath, { method: 'DELETE', status: 403 });
  await admin.request(assetPath, { method: 'DELETE', status: 409 });
  await admin.request(documentPath + '/attachment', { method: 'DELETE' });
  await admin.request(downloadPath, { status: 404 });
  assert((await admin.request(assetPath)).documents.some(({ id, filename }) => id === saved.id && filename === null));
  await admin.request(documentPath, { method: 'PATCH', body: { file: sampleFile } });
  await verifyDownload(admin, downloadPath, filename);
  await admin.request(documentPath, { method: 'DELETE' });
  await admin.request(assetPath, { method: 'DELETE' });
  await admin.request(assetPath, { status: 404 });
  const deletionEvents = (await admin.request('audit')).filter(({ event_type }) => event_type === 'delete');
  assert(deletionEvents.some(({ kind, record_id }) => kind === 'assets' && record_id === asset.id));
  assert(deletionEvents.some(({ kind, record_id }) => kind === 'asset_documents' && record_id === saved.id));
});

test('asset migration keeps prior vehicle data and adds permissions to existing administrators', async (t) => {
  const env = workspace(t);
  const previous = env.file('version-1.1.db');
  const staged = env.file('asset-migration.db');
  const oldStore = new Store(previous);
  try {
    oldStore.migrate(5);
    const accounts = new Accounts(oldStore.db);
    await accounts.createInitial('prior-admin', 'مدير إصدار سابق', 'prior-admin-password',
      ['owners:view', 'cars:view', 'users:admin']);
    await accounts.createInitial('prior-viewer', 'مستخدم إصدار سابق', 'prior-viewer-password',
      ['cars:view'], true);
    oldStore.db.prepare(`INSERT INTO owners
      (id, type, name, doc_type, doc_number, cr_number, unified_number)
      VALUES ('company-1', 'company', 'شركة الإصدار السابق', 'cr', '0104282684', '0104282684', '7002972414')`).run();
    oldStore.db.prepare(`INSERT INTO cars
      (id, name, plate, model, serial, vin, owner_id, insurance_expiry)
      VALUES ('car-1', 'سيارة الإصدار السابق', 'ت 0001', 'سيارة تجريبية', '0001', '0002', 'company-1', ?)`).run(dateAfter(3));
  } finally {
    oldStore.close();
  }
  runCli(['backup', '--db', previous, '--out', staged]);
  const upgraded = new Store(staged);
  try {
    upgraded.migrate();
    upgraded.migrate();
    assert(upgraded.db.prepare('SELECT count(*) AS total FROM schema_migrations').get().total >= 6);
    assert.deepEqual(upgraded.db.prepare('PRAGMA foreign_key_check').all(), []);
    const accounts = new Accounts(upgraded.db);
    const priorAdmin = await accounts.login('prior-admin', 'prior-admin-password');
    const priorViewer = await accounts.login('prior-viewer', 'prior-viewer-password');
    const permissions = new Set(priorAdmin.user.permissions);
    assert(permissions.has('assets:view') && permissions.has('assets:edit'));
    assert(!priorViewer.user.permissions.includes('assets:view'));
    const previousCar = upgraded.get('cars', 'car-1', permissions);
    assert.equal(previousCar.owner.id, 'company-1');
    assert.equal(previousCar.owner.cr_number, '0104282684');
    assert.equal(previousCar.statuses.insurance.days, 3);
  } finally {
    upgraded.close();
  }
  const original = new DatabaseSync(previous, { readOnly: true });
  try {
    assert.equal(original.prepare('SELECT count(*) AS total FROM schema_migrations').get().total, 5);
  } finally {
    original.close();
  }
});
