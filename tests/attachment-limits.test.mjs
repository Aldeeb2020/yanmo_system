import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { configureDatabaseMode } from '../yanmu/db/mode.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Assets } from '../yanmu/features/assets/service.mjs';
import { CaseFiles } from '../yanmu/features/cases/files.mjs';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { FileStorage } from '../yanmu/files/storage.mjs';
import { Client, workspace } from './helpers.mjs';

const mib = 1024 * 1024;

function pdfAttachment(size) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Contents 4 0 R >>',
  ];
  const number = (value) => String(value).padStart(10, '0');
  let text = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, body] of objects.entries()) {
    offsets.push(text.length);
    text += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  offsets.push(text.length);
  const beforeStream = (length) => `${text}4 0 obj\n<< /Length ${number(length)} >>\nstream\n`;
  const closeStream = '\nendstream\nendobj\n';
  const footer = (offset) => `${closeStream}xref\n0 5\n0000000000 65535 f \n` +
    offsets.map((position) => `${number(position)} 00000 n \n`).join('') +
    `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${number(offset)}\n%%EOF\n`;
  // A blank page may contain a stream of whitespace. Padding that stream keeps the PDF valid at any target size.
  const padding = size - beforeStream(0).length - footer(0).length;
  assert(padding >= 0);
  const buffer = Buffer.alloc(size, ' ');
  const prefix = beforeStream(padding);
  const end = prefix.length + padding;
  buffer.write(prefix);
  buffer.write(footer(end + closeStream.length), end);
  return {
    file: { name: `attachment-${size}.pdf`, mime: 'application/pdf', data: buffer.toString('base64') },
    digest: createHash('sha256').update(buffer).digest('hex'),
  };
}

async function assertDownload(client, path, size, digest) {
  const response = await client.fetch(path);
  assert.equal(response.status, 200, path);
  assert.equal(Number(response.headers.get('content-length')), size);
  const downloaded = createHash('sha256');
  for await (const chunk of response.body) downloaded.update(chunk);
  assert.equal(downloaded.digest('hex'), digest, path);
}

function seedLegacyAttachments(dbPath, record, stage, file) {
  const store = new Store(dbPath);
  try {
    store.migrate(30);
    configureDatabaseMode(store.db, true);
    store.seed();
    const now = new Date().toISOString();
    store.db.prepare('INSERT INTO cases (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(record.id, record.title, now, now);
    store.db.prepare('INSERT INTO case_stages (id, case_id, title, position) VALUES (?, ?, ?, 1)')
      .run(stage.id, record.id, stage.title);
    const storage = new FileStorage(store, fileRootFor(dbPath));
    const caseFiles = new CaseFiles(store, storage);
    const stageFile = store.transaction(() => caseFiles.attach(record, stage, { file }, 'admin'));

    const company = store.db.prepare("SELECT id FROM owners WHERE type = 'company' LIMIT 1").get();
    const permissions = new Set(['assets:view', 'assets:edit']);
    const assets = new Assets(store, storage);
    const asset = assets.save({
      name: 'عقار اختبار الترحيل', owner_type: 'company', owner_company_id: company.id,
      property_type: 'building', use: 'commercial', city: 'الرياض',
    }, 'admin', permissions);
    const document = assets.saveDocument(asset.id, { name: 'وثيقة قبل الترحيل', category: 'other', file }, 'admin', permissions);
    return { stageFile, documentPath: `assets/${asset.id}/documents/${document.id}` };
  } finally {
    store.close();
  }
}

test('attachment uploads allow 30 MiB, reject larger files and keep existing stage attachments', async (t) => {
  const env = workspace(t);
  const dbPath = env.file('attachments.db');
  const record = { id: 'legacy-case', title: 'معاملة اختبار المرفقات' };
  const stage = { id: 'legacy-stage', title: 'مرحلة اختبار المرفقات' };
  const previous = pdfAttachment(1024);
  const { stageFile: previousFile, documentPath } = seedLegacyAttachments(dbPath, record, stage, previous.file);
  const admin = new Client(await env.start(dbPath));
  await admin.login();
  const casePath = `cases/${record.id}`;
  const stageFiles = `${casePath}/stages/${stage.id}/files`;
  const versionsPath = `${documentPath}/versions`;
  await assertDownload(admin, `${stageFiles}/${previousFile.id}/download`, 1024, previous.digest);
  await assertDownload(admin, `${documentPath}/download`, 1024, previous.digest);

  {
    const size = 10 * mib + 1;
    const { file } = pdfAttachment(size);
    for (const kind of ['assets', 'owners', 'people', 'cars']) {
      const [parent] = await admin.request(kind);
      const documents = `${kind}/${parent.id}/documents`;
      const saved = await admin.add(documents, { name: 'اختبار رفع المرفق', category: 'other', file });
      assert.equal(saved.size, size, kind);
    }
  }

  const limit = 30 * mib;
  {
    const { file, digest } = pdfAttachment(limit);
    const updated = await admin.add(stageFiles, { file });
    const newFile = updated.stages[0].files.find(({ id }) => id !== previousFile.id);
    assert.equal(newFile.size, limit);
    await assertDownload(admin, `${stageFiles}/${newFile.id}/download`, limit, digest);

    await admin.add(versionsPath, { file });
    const versions = await admin.request(versionsPath);
    assert.deepEqual(versions.map(({ size }) => size), [1024, limit]);
    await assertDownload(admin, `${versionsPath}/${versions[1].id}/download`, limit, digest);
  }

  const { file } = pdfAttachment(limit + 1);
  const rejected = await admin.request(stageFiles, { method: 'POST', status: 413, body: { file } });
  assert.match(rejected.fields.file, /30/);
  const existing = (await admin.request(casePath)).stages[0].files;
  assert.equal(existing.length, 2);
  assert(existing.some(({ id, size }) => id === previousFile.id && size === 1024));
});
