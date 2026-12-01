import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Assets } from '../yanmu/features/assets/service.mjs';
import { PERMISSIONS, VIEWER_PERMISSIONS } from '../yanmu/features/accounts/service.mjs';
import { CompanyDocuments } from '../yanmu/features/documents/company.mjs';
import { Search } from '../yanmu/features/search/service.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Client, fixtures } from './helpers.mjs';

function searchFixture(t) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.migrate();
  store.seed();
  const assets = new Assets(store);
  const companyDocuments = new CompanyDocuments(store);
  assets.seed();
  companyDocuments.seed();
  const search = new Search(store.db, (permissions) => [
    ...store.list_audit(permissions), ...assets.listAudit(permissions), ...companyDocuments.listAudit(permissions),
  ]);
  const allPermissions = new Set(PERMISSIONS);
  return {
    db: store.db,
    find(query, permissions = allPermissions) {
      return search.list(new URLSearchParams(query), new Set(permissions));
    },
  };
}

test('unified search matches normalized words and supports section filters and stable pages', (t) => {
  const { db, find } = searchFixture(t);
  const company = db.prepare("SELECT id FROM owners WHERE name = 'ينمو العقارية'").get();
  const person = db.prepare("SELECT id FROM people WHERE name = 'عبدالله السالم'").get();
  db.prepare('INSERT INTO attendance_employees VALUES (?, ?, ?, ?)').run(company.id, person.id, 'A-017', 'a-017');
  db.prepare("INSERT INTO users VALUES ('disabled', 'examiner', 'مستخدم الاختبار', 'hash', '[]', 0)").run();
  db.prepare("INSERT INTO trash_entries VALUES ('removed', 'assets', 'عقار الاختبار', 'admin', ?, '{}')")
    .run(new Date().toISOString());

  const across = find({ q: 'يَنْمُو العَقاريّة' });
  for (const section of ['owners', 'cars', 'documents', 'attendance']) {
    assert(across.results.some((row) => row.section === section), section);
  }
  assert.equal(across.results[0].href, `#owners/${company.id}`);
  assert.equal(find({ section: 'assets', field: 'deed_number', q: '٠٠٠٥١٠٠١', property_type: 'building' }).total, 1);
  assert.equal(find({ section: 'assets', field: 'deed_number', q: '٠٠٠٥١٠٠١', property_type: 'land' }).total, 0);
  assert.equal(find({ section: 'cars', insurance_status: 'expired' }).results[0].title, 'تويوتا كامري');
  assert.equal(find({ section: 'people', field: 'mobile', q: '+٩٦٦ (٥٠) ٠٠٠ ٠٠٠١' }).results[0].id, person.id);
  assert.equal(find({ section: 'people', residency_status: 'expired' }).results[0].title, 'عمر حمدي');
  assert.equal(find({ section: 'attendance', field: 'employee_code', q: 'a-٠١٧', company_id: company.id }).results[0].href,
    `#attendance/${company.id}/${person.id}`);
  assert.equal(find({ section: 'users', field: 'login', q: 'exam', active: '0' }).results[0].href, '#users/disabled');
  assert.match(find({ section: 'audit', field: 'actor', q: 'demo', event_type: 'create' }).results[0].href, /^#audit\/\w+-\d+$/);
  assert.equal(find({ section: 'trash', kind: 'assets', q: 'الاختبار' }).results[0].href, '#trash/removed');
  assert.equal(find({ q: '%_\\' }).total, 0);

  const first = find({ section: 'cars', limit: 2 });
  const next = find({ section: 'cars', limit: 2, offset: 2 });
  assert.equal(first.total, 6);
  assert.equal(first.has_more, true);
  assert.equal(next.total, first.total);
  assert(next.results.every(({ id }) => !first.results.some((row) => row.id === id)));
  assert.deepEqual(find({ section: 'cars', offset: 6 }), { results: [], total: 6, has_more: false });
});

test('unified search follows document and sensitive-field permissions in every scope', (t) => {
  const { db, find } = searchFixture(t);
  const person = db.prepare("SELECT id, doc_number FROM people WHERE name = 'عبدالله السالم'").get();
  db.prepare('INSERT INTO record_folders VALUES (?, ?, ?)').run('people', person.id, 'people/test');
  db.prepare(`INSERT INTO record_documents (id, kind, record_id, category, name, archived)
    VALUES ('protected-doc', 'people', ?, 'national_id', 'ملف شخصي خاص', 1)`).run(person.id);
  const addFile = db.prepare(`INSERT INTO record_files (id, kind, record_id, document_id, position, relative_path,
    filename, mime_type, size, sha256, original_filename, version_number)
    VALUES (?, 'people', ?, 'protected-doc', ?, ?, ?, 'application/pdf', 1, ?, ?, ?)`);
  addFile.run('first', person.id, 1, 'people/test/first.pdf', 'المرفق - نسخة 1.pdf', 'a'.repeat(64), 'previous.pdf', 1);
  addFile.run('second', person.id, 2, 'people/test/second.pdf', 'المرفق - نسخة 2.pdf', 'b'.repeat(64), 'current.pdf', 2);

  const query = { section: 'documents', document_kind: 'people', field: 'filename', q: 'previous.pdf', status: 'archived' };
  const [document] = find(query).results;
  assert.equal(document.href, `#people/${person.id}/documents/protected-doc`);
  assert(document.details.includes('مؤرشف'));
  assert.equal(find({ ...query, status: 'missing' }).total, 0);
  assert.equal(find({ q: 'previous.pdf' }, VIEWER_PERMISSIONS).total, 0);
  assert.throws(() => find(query, VIEWER_PERMISSIONS), { status: 403 });
  assert.throws(() => find(query, [...VIEWER_PERMISSIONS, 'record_docs:view']), { status: 403 });
  assert.equal(find({ section: 'documents', document_kind: 'assets' }, VIEWER_PERMISSIONS).total, 4);

  const identity = { section: 'people', q: person.doc_number };
  assert.equal(find(identity).results[0].href, `#people/${person.id}`);
  assert.equal(find(identity, VIEWER_PERMISSIONS).total, 0);
  assert.throws(() => find({ ...identity, field: 'doc_number' }, VIEWER_PERMISSIONS), { status: 403 });
  assert.throws(() => find({ section: 'audit' }, VIEWER_PERMISSIONS), { status: 403 });
  assert.deepEqual(find({ q: 'ينمو' }, []), { results: [], total: 0, has_more: false });
});

test('the search endpoint requires a session and applies the signed-in account permissions', async (t) => {
  const { admin, origin } = await fixtures(t);
  const documentName = 'مستند اختبار البحث المركزي';
  const [company] = await admin.request('owners');
  const document = await admin.add(`owners/${company.id}/documents`, { name: documentName, category: 'other' });
  const query = 'search?' + new URLSearchParams({ section: 'documents', q: documentName });
  const visitor = new Client(origin);
  await visitor.request(query, { status: 401 });
  await visitor.login('viewer', 'demo-viewer');
  assert.equal((await visitor.request(query)).total, 0);
  const { results, total } = await admin.request(query);
  assert.equal(total, 1);
  assert.equal(results[0].href, `#owners/${company.id}/documents/${document.id}`);
});
