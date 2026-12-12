import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Assets } from '../yanmu/features/assets/service.mjs';
import { PERMISSIONS, VIEWER_PERMISSIONS } from '../yanmu/features/accounts/service.mjs';
import { CASE_STATUSES } from '../yanmu/features/cases/statuses.mjs';
import { CompanyDocuments } from '../yanmu/features/documents/company.mjs';
import { Search } from '../yanmu/features/search/service.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Client, dateAfter, fixtures } from './helpers.mjs';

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
    find(query, permissions = allPermissions, actor) {
      return search.list(new URLSearchParams(query), new Set(permissions), actor);
    },
  };
}

test('unified search matches normalized words and supports section filters and stable pages', (t) => {
  const { db, find } = searchFixture(t);
  const company = db.prepare("SELECT id FROM owners WHERE name = 'ينمو العقارية'").get();
  const person = db.prepare("SELECT id FROM people WHERE name = 'عبدالله السالم'").get();
  const identityExpiry = dateAfter(-3);
  db.prepare('UPDATE people SET national_id_expiry = ? WHERE id = ?').run(identityExpiry, person.id);
  db.prepare('INSERT INTO attendance_employees (company_id, person_id, employee_code, code_key) VALUES (?, ?, ?, ?)')
    .run(company.id, person.id, 'A-017', 'a-017');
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
  const identityAlert = find({ section: 'people', national_id_status: 'expired' }, VIEWER_PERMISSIONS).results[0];
  assert.equal(identityAlert.id, person.id);
  assert.ok(identityAlert.details.includes(`انتهاء الهوية الوطنية · ${identityExpiry}`));
  assert.deepEqual(new Set(find({ section: 'people', identity_status: 'expired' }).results.map(({ title }) => title)),
    new Set(['عبدالله السالم', 'عمر حمدي']));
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
  db.prepare(`INSERT INTO record_documents (id, kind, record_id, category, name, archived, due_date)
    VALUES ('protected-doc', 'people', ?, 'national_id', 'ملف شخصي خاص', 1, '2026-02-18')`).run(person.id);
  const addFile = db.prepare(`INSERT INTO record_files (id, kind, record_id, document_id, position, relative_path,
    filename, mime_type, size, sha256, original_filename, version_number)
    VALUES (?, 'people', ?, 'protected-doc', ?, ?, ?, 'application/pdf', 1, ?, ?, ?)`);
  addFile.run('first', person.id, 1, 'people/test/first.pdf', 'المرفق - نسخة 1.pdf', 'a'.repeat(64), 'previous.pdf', 1);
  addFile.run('second', person.id, 2, 'people/test/second.pdf', 'المرفق - نسخة 2.pdf', 'b'.repeat(64), 'current.pdf', 2);

  const query = { section: 'documents', document_kind: 'people', field: 'filename', q: 'previous.pdf', status: 'archived' };
  const [document] = find(query).results;
  assert.equal(document.href, `#people/${person.id}/documents/protected-doc`);
  assert(document.details.includes('مؤرشف'));
  assert(document.details.includes('2026-02-18'));
  assert(document.details.includes('01/09/1447 هـ'));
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

test('case search keeps case, stage and attachment matches within the current assignment', (t) => {
  const { db, find } = searchFixture(t);
  const staff = ['cases:view'];
  const first = { id: 'case-reviewer-one' };
  const second = { id: 'case-reviewer-two' };
  const addUser = db.prepare('INSERT INTO users (id, login, name, password_hash, permissions) VALUES (?, ?, ?, ?, ?)');
  addUser.run(first.id, 'reviewer-one', 'موظف المتابعة الأول', 'hash', JSON.stringify(staff));
  addUser.run(second.id, 'reviewer-two', 'موظف المتابعة الثاني', 'hash', JSON.stringify(staff));
  const [status, statusLabel] = CASE_STATUSES.find(([key]) => key === 'awaiting_management_approval');
  const now = new Date().toISOString();
  const addCase = db.prepare(`INSERT INTO cases
    (id, title, reference, created_at, updated_at, assignee_user_id, creator_user_id, workflow_status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  addCase.run('visible-case', 'طلب متابعة مخصص', 'REF-01', now, now, first.id, second.id, status);
  addCase.run('hidden-case', 'طلب محجوب', 'REF-02', now, now, second.id, first.id, status);
  addCase.run('legacy-case', 'طلب بلا تعيين', 'REF-03', now, now, null, null, status);
  addCase.run('archived-case', 'طلب مؤرشف', 'ARCH-01', now, now, first.id, first.id, status);
  db.prepare("UPDATE cases SET archived = 1 WHERE id = 'archived-case'").run();
  const addStage = db.prepare('INSERT INTO case_stages (id, case_id, position, title, status) VALUES (?, ?, 1, ?, ?)');
  addStage.run('visible-stage', 'visible-case', 'مراجعة الطلب الأول', 'in_progress');
  addStage.run('hidden-stage', 'hidden-case', 'مراجعة الطلب الثاني', 'in_progress');
  db.prepare("UPDATE case_stages SET due_date = '2026-05-27' WHERE id = 'visible-stage'").run();
  const addFile = db.prepare(`INSERT INTO case_files (id, stage_id, title, relative_path, filename, original_filename,
    mime_type, size, sha256, uploaded_at, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, 'application/pdf', 1, ?, ?, ?)`);
  addFile.run('visible-file', 'visible-stage', 'مستند المراجعة الأول', 'cases/first.pdf', 'visible-display.pdf',
    'visible-original.pdf', 'a'.repeat(64), now, first.id);
  addFile.run('hidden-file', 'hidden-stage', 'مستند المراجعة الثاني', 'cases/second.pdf', 'hidden-display.pdf',
    'hidden-original.pdf', 'a'.repeat(64), now, second.id);

  const reference = { section: 'cases', field: 'reference_number', q: 'REF-' };
  const references = (...args) => find(reference, ...args).results.map(({ id }) => id).sort();
  assert.deepEqual(references(staff, first), ['visible-case']);
  assert.deepEqual(references(staff, second), ['hidden-case']);
  assert.deepEqual(references(undefined, first), ['hidden-case', 'legacy-case', 'visible-case']);
  assert.deepEqual(references(), []);
  assert.deepEqual(references(staff), []);
  assert.deepEqual(references(staff, { id: '' }), []);

  const ownedStage = find({ section: 'cases', field: 'filename', q: 'visible-display.pdf' }, staff, first).results;
  assert.deepEqual(ownedStage.map(({ href }) => href), ['#cases/visible-case/visible-stage']);
  assert(ownedStage[0].details.includes('قيد التنفيذ'));
  assert(ownedStage[0].details.includes('2026-05-27'));
  assert(ownedStage[0].details.includes('10/12/1447 هـ'));
  assert.equal(find({ q: 'hidden-original.pdf' }, staff, first).total, 0);
  assert.equal(find({ q: 'مراجعة الطلب الثاني' }, staff, first).total, 0);
  assert.equal(find({ section: 'cases', field: 'filename', q: 'hidden-original.pdf' }, staff, second).total, 1);
  assert.equal(find({ section: 'cases', q: 'قيد التنفيذ' }, staff, first).results[0].id, 'visible-stage');
  const matchingCase = find({ section: 'cases', field: 'owner', status, q: 'موظف المتابعة الأول' }, staff, first).results;
  assert.equal(matchingCase[0].id, 'visible-case');
  assert(matchingCase[0].details.includes(statusLabel));
  const archived = find({ section: 'cases', status: 'archived', q: 'مؤرشفة' }, staff, first).results;
  assert.deepEqual(archived.map(({ id }) => id), ['archived-case']);
  assert(archived[0].details.includes('مؤرشفة'));
  assert(archived[0].details.includes(statusLabel));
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
