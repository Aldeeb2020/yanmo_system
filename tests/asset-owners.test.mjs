import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { FileStorage } from '../yanmu/files/storage.mjs';
import { Client, fixtures } from './helpers.mjs';

function companyInput(digit, name) {
  return { name, cr_number: '010835416' + digit, unified_number: '700928473' + digit };
}

function assetInput(fields) {
  return { name: 'مبنى اختبار المالك المسجّل', property_type: 'building', use: 'commercial', city: 'الرياض', ...fields };
}

function patchAsset(client, asset, body) {
  return client.request(`assets/${asset.id}`, { method: 'PATCH', body });
}

test('asset owner selection uses registered records and preserves legacy owner names', async (t) => {
  const { admin, origin } = await fixtures(t);
  const unrelated = await admin.add('owners', companyInput('1', 'شركة غير مالكة للتحقق'));
  const company = await admin.add('owners', companyInput('2', 'شركة مالكة للتحقق'));
  const person = await admin.add('people', { name: 'فرد مالك للتحقق', type: 'saudi' });

  const options = await admin.request('assets/owner-options');
  assert(options.companies.some(({ id }) => id === company.id));
  assert(options.people.some(({ id }) => id === person.id));
  for (const option of [...options.companies, ...options.people]) {
    assert.deepEqual(Object.keys(option).sort(), ['id', 'name']);
  }
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request('assets/owner-options', { status: 403 });
  await new Client(origin).request('assets/owner-options', { status: 401 });

  const directOwner = await admin.add('assets', assetInput({ owner_type: 'person', owner_person_id: person.id }));
  assert.equal(directOwner.owner_name, person.name);
  assert.equal(directOwner.owner_person_id, person.id);
  assert.equal(directOwner.owner_company_id, null);
  assert.equal(directOwner.company_id, null);
  assert.equal(directOwner.company_name, null);

  const corporate = await admin.add('assets', assetInput({
    owner_type: 'company', owner_company_id: company.id, company_id: unrelated.id,
  }));
  assert.equal(corporate.owner_company_id, company.id);
  assert.equal(corporate.owner_person_id, null);
  assert.equal(corporate.owner_name, company.name);
  assert.equal(corporate.company_name, company.name);
  assert.equal((await viewer.request(`assets/${directOwner.id}`)).owner_name, person.name);
  const filters = await viewer.request('assets/owner-filters');
  assert(filters.companies.some(({ id }) => id === company.id));
  assert(!filters.companies.some(({ id }) => id === unrelated.id));
  assert(filters.people.some(({ id }) => id === person.id));

  for (const [field, body] of [
    ['owner_person_id', { owner_type: 'person', owner_person_id: company.id }],
    ['owner_company_id', { owner_type: 'company', owner_company_id: person.id }],
    ['owner_person_id', { owner_type: 'company', owner_company_id: company.id, owner_person_id: person.id }],
  ]) {
    const rejected = await admin.request('assets', { method: 'POST', body: assetInput(body), status: 400 });
    assert(rejected.fields[field], field);
  }
  const path = `assets/${directOwner.id}`;
  await admin.request(path, { method: 'PATCH', body: { owner_person_id: 'missing-person' }, status: 400 });
  assert.equal((await admin.request(path)).owner_person_id, person.id);
  await admin.request(`people/${person.id}`, { method: 'DELETE', status: 409 });
  await admin.request(`owners/${company.id}`, { method: 'DELETE', status: 409 });

  const legacy = (await admin.request('assets')).find((asset) => asset.owner_type === 'person' && !asset.owner_person_id);
  assert(legacy?.owner_name);
  const saved = await patchAsset(admin, legacy, { notes: 'تعديل أصل بمالك قديم' });
  assert.equal(saved.owner_name, legacy.owner_name);
  assert.equal(saved.owner_person_id, null);
  assert.equal(saved.company_id, legacy.company_id);
});

test('registered owners control asset search, file placement and utility ownership', async (t) => {
  const { admin, dbPath } = await fixtures(t);
  const person = await admin.add('people', { name: 'مالك الاختبار قبل تغيير الاسم', type: 'expat' });
  const unrelated = await admin.add('owners', companyInput('1', 'شركة غير مالكة'));
  const company = await admin.add('owners', companyInput('2', 'شركة ملكية الأصل'));
  const asset = await admin.add('assets', assetInput({ owner_type: 'person', owner_person_id: person.id, company_id: null }));
  const path = `assets/${asset.id}`;
  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const document = await admin.add(`${path}/documents`, {
    name: 'مخطط الأصل المستقل', category: 'other',
    file: { name: 'مخطط.png', mime: 'image/png', data: picture.toString('base64') },
  });
  const facility = (await admin.request('utilities/facilities')).find(({ id }) => id === asset.id);
  assert.equal(facility.company_id, null);
  assert.equal(facility.owner_name, person.name);
  const meter = await admin.add('utilities', {
    asset_id: asset.id, service: 'electricity', meter_number: 'TEST-ASSET-OWNER', account_number: '7000040192', effective_from: '2025-01-01',
  });
  assert.equal(meter.asset_id, asset.id);
  assert.equal(meter.company_id, null);

  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const files = new FileStorage({ db }, fileRootFor(dbPath));
    const stored = () => files.attachment('assets', document.id);
    const original = stored().relative_path;
    const renamedPerson = 'مالك الاختبار بعد تغيير الاسم';
    await admin.request(`people/${person.id}`, { method: 'PATCH', body: { name: renamedPerson } });
    assert.equal((await admin.request(path)).owner_name, renamedPerson);
    const personFolder = stored().relative_path;
    assert.notEqual(personFolder, original);
    assert.ok(personFolder.split('/')[1].startsWith(`${renamedPerson} - `));
    assert.equal(existsSync(files.absolutePath(original)), false);
    const results = await admin.request('assets?' + new URLSearchParams({ q: renamedPerson }));
    assert.deepEqual(results.map(({ id }) => id), [asset.id]);
    const global = await admin.request('search?' + new URLSearchParams({
      section: 'assets', field: 'owner', q: renamedPerson, owner_type: 'person', owner_person_id: person.id,
    }));
    assert.deepEqual(global.results.map(({ href }) => href), [`#${path}`]);

    const oldClientUpdate = await patchAsset(admin, asset, { company_id: unrelated.id });
    assert.equal(oldClientUpdate.company_id, null);
    assert.equal(stored().relative_path, personFolder);

    const corporate = await patchAsset(admin, asset, { owner_type: 'company', owner_company_id: company.id });
    assert.equal(corporate.owner_person_id, null);
    assert.equal(corporate.owner_company_id, company.id);
    assert.equal(corporate.company_id, company.id);
    const companyFolder = stored().relative_path;
    assert.ok(companyFolder.split('/')[1].startsWith(`${company.name} - `));
    assert.equal(existsSync(files.absolutePath(personFolder)), false);
    assert.deepEqual(files.readEntry(stored()), picture);
    assert.equal((await admin.request(`utilities/${meter.id}`)).company_id, company.id);
    const renamedCompany = 'شركة المالك بالاسم المحدّث';
    await admin.request(`owners/${company.id}`, { method: 'PATCH', body: { name: renamedCompany } });
    assert.equal((await admin.request(path)).owner_name, renamedCompany);
    assert.ok(stored().relative_path.split('/')[1].startsWith(`${renamedCompany} - `));
    assert.equal(existsSync(files.absolutePath(companyFolder)), false);
    const owned = await admin.request(`assets?owner_company_id=${company.id}`);
    assert.deepEqual(owned.map(({ id }) => id), [asset.id]);
    assert.deepEqual(await admin.request(`assets?owner_company_id=${unrelated.id}`), []);

    const reassigned = await patchAsset(admin, asset, { owner_type: 'person', owner_person_id: person.id });
    assert.equal(reassigned.company_id, null);
    assert.equal(reassigned.owner_name, renamedPerson);
    assert.equal(stored().relative_path, personFolder);
    const download = await admin.fetch(`${path}/documents/${document.id}/download`);
    assert.equal(download.status, 200);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), picture);
    const { services } = await admin.request(`utilities?asset_id=${asset.id}`);
    assert.deepEqual(services.map(({ id, company_id }) => [id, company_id]), [[meter.id, null]]);
    const docs = await admin.request('search?' + new URLSearchParams({ section: 'documents', document_kind: 'assets', q: document.name }));
    assert.deepEqual(docs.results.map(({ href }) => href), [`#${path}/documents/${document.id}`]);
  } finally {
    db.close();
  }
});
