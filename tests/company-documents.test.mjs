import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Accounts } from '../yanmu/features/accounts/service.mjs';
import { Assets } from '../yanmu/features/assets/service.mjs';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Client, dateAfter, fixtures, runCli, workspace } from './helpers.mjs';

function blankPdf() {
  const objects = [
    '/Type /Catalog /Pages 2 0 R',
    '/Type /Pages /Kids [3 0 R] /Count 1',
    '/Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >>',
  ];
  let text = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(text.length);
    text += (index + 1) + ' 0 obj\n<< ' + object + ' >>\nendobj\n';
  }
  const startXref = text.length;
  text += 'xref\n0 4\n0000000000 65535 f \n';
  for (const offset of offsets) text += String(offset).padStart(10, '0') + ' 00000 n \n';
  text += 'trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n' + startXref + '\n%%EOF\n';
  return Buffer.from(text, 'ascii');
}

const fileBytes = blankPdf();
const sampleFile = { name: 'سجل-تجريبي.pdf', mime: 'application/pdf', data: fileBytes.toString('base64') };
const docInput = {
  category: 'commercial_registration', name: 'تأكيد سنوي تجريبي', authority: 'جهة تجريبية',
  reference_number: '00093214', issue_date: dateAfter(-60), due_date: dateAfter(1),
};

function companyInput(digit, fields = {}) {
  return {
    name: 'شركة متابعة المستندات ' + digit, cr_number: '010682739' + digit,
    unified_number: '700382391' + digit, ...fields,
  };
}

function documentsPath(companyId) {
  return 'owners/' + companyId + '/documents';
}

function linkedAlerts(dashboard, companyId) {
  return (dashboard.groups.find(({ key }) => key === 'company_documents')?.items || [])
    .filter(({ kind, id }) => kind === 'owners' && id === companyId);
}

async function createReader(admin, origin, login, permissions) {
  const password = 'fixture-company-docs-12';
  await admin.add('users', { login, name: login, password, permissions });
  const client = new Client(origin);
  await client.login(login, password);
  return client;
}

function downloadFilename(response) {
  const disposition = response.headers.get('content-disposition');
  assert.match(disposition, /^attachment;/i);
  return decodeURIComponent(disposition.split("filename*=UTF-8''")[1]);
}

async function checkDownload(client, path, companyName, title = docInput.name) {
  const response = await client.fetch(path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(downloadFilename(response), `${companyName} - ${title}.pdf`);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), fileBytes);
}

test('company documents and their alerts require company and document permissions', async (t) => {
  const { origin, admin } = await fixtures(t);
  const unsupported = await admin.request('owners', {
    method: 'POST', status: 400, body: companyInput('1', { legal_form: 'invalid-form' }),
  });
  assert(unsupported.fields.legal_form);
  const company = await admin.add('owners', companyInput('1', { legal_form: 'single_member_llc' }));
  const detail = await admin.request('owners/' + company.id);
  assert.equal(detail.legal_form, 'single_member_llc');
  const companyDocuments = documentsPath(company.id);
  const badDates = await admin.request(companyDocuments, {
    method: 'POST', status: 400, body: { ...docInput, due_date: '2026-02-30' },
  });
  assert(badDates.fields.due_date);
  const saved = await admin.add(companyDocuments, docInput);
  assert.equal(saved.reference_number, docInput.reference_number);
  assert.equal(saved.due_date, docInput.due_date);
  assert.equal(saved.status.state, 'soon');
  assert.equal(saved.filename, null);
  const overdue = await admin.add(companyDocuments, { ...docInput, name: 'متابعة سابقة', due_date: dateAfter(-1) });
  assert.equal(overdue.status.days, -1);
  assert.match(overdue.status.label, /^متأخر/);
  const alerts = linkedAlerts(await admin.request('dashboard'), company.id);
  assert(alerts.some(({ document_id, date }) => document_id === saved.id && date === docInput.due_date));

  const ordinary = await createReader(admin, origin, 'ordinary-company', ['owners:view']);
  const visibleCompany = await ordinary.request('owners/' + company.id);
  assert.equal(visibleCompany.legal_form, 'single_member_llc');
  assert(!JSON.stringify(visibleCompany).includes(docInput.reference_number));
  await ordinary.request(companyDocuments, { status: 403 });
  assert.deepEqual(linkedAlerts(await ordinary.request('dashboard'), company.id), []);

  const orphans = await createReader(admin, origin, 'docs-without-company', ['company_docs:view', 'company_docs:edit']);
  await orphans.request(companyDocuments, { status: 403 });
  await orphans.request(companyDocuments, { method: 'POST', status: 403, body: docInput });
  assert.deepEqual(linkedAlerts(await orphans.request('dashboard'), company.id), []);

  const reader = await createReader(admin, origin, 'company-docs-reader', ['owners:view', 'company_docs:view']);
  const listed = await reader.request(companyDocuments);
  assert(listed.some(({ id }) => id === saved.id));
  assert(linkedAlerts(await reader.request('dashboard'), company.id).some(({ document_id }) => document_id === saved.id));
  await reader.request(companyDocuments, { method: 'POST', status: 403, body: docInput });

  const editor = await createReader(admin, origin, 'company-docs-editor', ['owners:view', 'company_docs:edit']);
  const second = await editor.add(companyDocuments, { ...docInput, name: 'تسجيل إداري' });
  assert.deepEqual(Object.keys(second), ['id']);
  await editor.request(companyDocuments, { status: 403 });
  assert.deepEqual(linkedAlerts(await editor.request('dashboard'), company.id), []);
});

test('company attachments are private and survive archive and restore', async (t) => {
  const { env, dbPath, origin, admin } = await fixtures(t);
  const company = await admin.add('owners', companyInput('2', { legal_form: 'joint_stock' }));
  const otherCompany = await admin.add('owners', companyInput('3'));
  const path = documentsPath(company.id);
  const invalidFile = await admin.request(path, {
    method: 'POST', status: 400, body: { ...docInput, file: { ...sampleFile, mime: 'image/png' } },
  });
  assert(invalidFile.fields.file);
  const document = await admin.add(path, { ...docInput, file: sampleFile });
  assert.equal(document.filename, `${company.name} - ${docInput.name}.pdf`);
  assert.equal(document.mime_type, sampleFile.mime);
  assert.equal(document.size, fileBytes.length);
  assert(!JSON.stringify(document).includes(sampleFile.data));
  const documentPath = path + '/' + document.id;
  const download = documentPath + '/download';
  await checkDownload(admin, download, company.name);
  await admin.request(documentsPath(otherCompany.id) + '/' + document.id + '/download', { status: 404 });
  await admin.request(documentsPath(otherCompany.id) + '/' + document.id, {
    method: 'PATCH', status: 404, body: { notes: 'تعديل شركة أخرى' },
  });
  const anonymous = new Client(origin);
  await anonymous.request(download, { status: 401 });
  const blocked = await createReader(admin, origin, 'company-without-files', ['owners:view']);
  await blocked.request(download, { status: 403 });
  const reader = await createReader(admin, origin, 'company-with-files', ['owners:view', 'company_docs:view']);
  await checkDownload(reader, download, company.name);

  const replacement = await admin.request(documentPath, {
    method: 'PATCH', status: 409, body: { file: { ...sampleFile, name: 'نسخة-معدلة.pdf' } },
  });
  assert(replacement.fields.file);
  const log = await admin.request('audit');
  const uploaded = log.find(({ kind, record_id }) => kind === 'company_documents' && record_id === document.id);
  assert.equal(uploaded?.actor, 'admin');
  assert(uploaded.changed_fields.includes('file'));
  assert(!JSON.stringify(log).includes(sampleFile.data));
  const updatedCompany = await admin.request('owners/' + company.id, {
    method: 'PATCH', body: { name: 'شركة الملفات العقارية وإدارة المرافق والاستثمارات الجديدة' },
  });
  const updatedTitle = 'التأكيد السنوي المحدث للسجل التجاري';
  const archived = await admin.request(documentPath, { method: 'PATCH', body: { archived: true, name: `${updatedTitle}.pdf` } });
  assert.equal(archived.archived, true);
  assert.equal(archived.filename, `${updatedCompany.name} - ${updatedTitle}.pdf`);
  const listed = (await admin.request(path)).find(({ id }) => id === document.id);
  assert.equal(listed.filename, archived.filename);
  assert.deepEqual(linkedAlerts(await admin.request('dashboard'), company.id), []);
  await checkDownload(admin, download, updatedCompany.name, updatedTitle);
  const report = await admin.fetch(`reports/${documentPath}.pdf`);
  assert.equal(report.status, 200);
  assert.equal(downloadFilename(report), `${updatedCompany.name} - تقرير ${updatedTitle}.pdf`);
  await report.arrayBuffer();
  const reportList = await admin.fetch(`reports/${path}.pdf`);
  assert.equal(reportList.status, 200);
  assert.equal(downloadFilename(reportList), `${updatedCompany.name} - تقرير المستندات والمرفقات.pdf`);
  await reportList.arrayBuffer();
  await admin.request('owners/' + company.id, { method: 'DELETE', status: 409 });

  const backup = env.file('company-backup.db');
  const restore = env.file('company-restored.db');
  runCli(['backup', '--db', dbPath, '--out', backup]);
  runCli(['restore', '--from', backup, '--db', restore]);
  const restored = new Client(await env.start(restore));
  await restored.login();
  const recovered = await restored.request(path);
  assert(recovered.some(({ id, archived }) => id === document.id && archived));
  await checkDownload(restored, download, updatedCompany.name, updatedTitle);
});

test('company board removes and replaces an attachment in place and retains deletion history', async (t) => {
  const { dbPath, origin, admin } = await fixtures(t);
  const company = await admin.add('owners', companyInput('6'));
  const otherCompany = await admin.add('owners', companyInput('7'));
  const path = documentsPath(company.id);
  const name = 'ترخيص مخصص للشركة';
  const doc = await admin.add(path, { category: 'other', name, file: sampleFile });
  const endpoint = `${path}/${doc.id}`;
  const attachment = `${endpoint}/attachment`;
  const download = `${endpoint}/download`;
  const reader = await createReader(admin, origin, 'board-reader', ['owners:view', 'company_docs:view']);
  await reader.request(endpoint, { method: 'DELETE', status: 403 });
  await reader.request(attachment, { method: 'DELETE', status: 403 });
  await admin.request(`${documentsPath(otherCompany.id)}/${doc.id}/attachment`, { method: 'DELETE', status: 404 });
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let physicalPath;
  try {
    const file = db.prepare("SELECT relative_path FROM record_files WHERE kind = 'owners' AND document_id = ?").get(doc.id);
    physicalPath = join(fileRootFor(dbPath), file.relative_path);
    assert(existsSync(physicalPath));
  } finally {
    db.close();
  }
  await admin.request(attachment, { method: 'DELETE' });
  await admin.request(download, { status: 404 });
  assert.equal(existsSync(physicalPath), false);
  const [remaining] = await admin.request(path);
  assert.equal(remaining.id, doc.id);
  assert.equal(remaining.name, name);
  assert.equal(remaining.filename, null);

  const updated = await admin.request(endpoint, { method: 'PATCH', body: { name: `${name} (محدّث)`, file: sampleFile } });
  assert.equal(updated.id, doc.id);
  assert.notEqual(updated.name, name);
  await checkDownload(admin, download, company.name, updated.name);
  await admin.request(endpoint, { method: 'DELETE' });
  await admin.request(download, { status: 404 });
  assert.equal(existsSync(physicalPath), false);
  assert.deepEqual(await admin.request(path), []);
  await admin.request(`owners/${company.id}`, { method: 'DELETE' });
  const history = (await admin.request('audit')).filter((event) => event.record_id === doc.id);
  assert(history.some((event) => event.event_type === 'delete' && event.changed_fields.includes('file')));
  assert(history.some((event) => event.event_type === 'create'));
});

test('company-document migration retains fleet and asset records and adds permissions only to administrators', async (t) => {
  const env = workspace(t);
  const previous = env.file('version-1.2.db');
  const staged = env.file('company-documents-migration.db');
  const prior = new Store(previous);
  let asset;
  let document;
  try {
    prior.migrate(6);
    const accounts = new Accounts(prior.db);
    await accounts.createInitial('prior-admin', 'مدير إصدار سابق', 'prior-admin-password',
      ['owners:view', 'cars:view', 'assets:view', 'assets:edit', 'users:admin']);
    await accounts.createInitial('prior-viewer', 'مستخدم إصدار سابق', 'prior-viewer-password',
      ['owners:view', 'assets:view'], true);
    prior.db.prepare(
      'INSERT INTO owners (id,type,name,doc_type,doc_number,cr_number,unified_number) VALUES (?,?,?,?,?,?,?)',
    ).run('company-prior', 'company', 'شركة إصدار سابق', 'cr', '0106827394', '0106827394', '7003823914');
    prior.db.prepare(
      'INSERT INTO cars (id,name,plate,model,serial,vin,owner_id,insurance_expiry) VALUES (?,?,?,?,?,?,?,?)',
    ).run('car-prior', 'سيارة إصدار سابق', 'ت 3510', 'سيدان', '0001', '0002', 'company-prior', dateAfter(2));
    const assets = new Assets(prior);
    const rights = new Set(['assets:view', 'assets:edit']);
    asset = assets.save({
      name: 'أصل إصدار سابق', company_id: 'company-prior', owner_type: 'company', property_type: 'land',
      use: 'commercial', city: 'الرياض',
    }, 'prior-admin', rights);
    document = assets.saveDocument(asset.id, {
      category: 'deed', name: 'صك إصدار سابق', file: sampleFile,
    }, 'prior-admin', rights);
  } finally {
    prior.close();
  }
  runCli(['backup', '--db', previous, '--out', staged]);
  const upgraded = new Store(staged);
  try {
    upgraded.migrate(7);
    upgraded.migrate(7);
    assert.equal(upgraded.db.prepare('SELECT count(*) AS total FROM schema_migrations').get().total, 7);
    assert.deepEqual(upgraded.db.prepare('PRAGMA foreign_key_check').all(), []);
    const accounts = new Accounts(upgraded.db);
    const oldAdmin = await accounts.login('prior-admin', 'prior-admin-password');
    const oldViewer = await accounts.login('prior-viewer', 'prior-viewer-password');
    const permissions = new Set(oldAdmin.user.permissions);
    assert(permissions.has('company_docs:view') && permissions.has('company_docs:edit'));
    assert(!oldViewer.user.permissions.some((permission) => permission.startsWith('company_docs:')));
    const originalCompany = upgraded.get('owners', 'company-prior', permissions);
    assert.equal(originalCompany.legal_form, null);
    assert.equal(originalCompany.unified_number, '7003823914');
    const car = upgraded.get('cars', 'car-prior', permissions);
    assert.equal(car.owner.id, originalCompany.id);
    const assets = new Assets(upgraded);
    assert.equal(assets.get(asset.id, permissions).company_id, originalCompany.id);
    assert.deepEqual(assets.download(asset.id, document.id, permissions).data, fileBytes);
  } finally {
    upgraded.close();
  }
  const original = new DatabaseSync(previous, { readOnly: true });
  try {
    assert.equal(original.prepare('SELECT count(*) AS total FROM schema_migrations').get().total, 6);
  } finally {
    original.close();
  }
});
