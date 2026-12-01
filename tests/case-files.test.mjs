import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { writeAttendanceWorkbook, xlsxType } from '../yanmu/formats/workbook.mjs';
import { CaseFiles } from '../yanmu/features/cases/files.mjs';
import { fileRootFor } from '../yanmu/files/snapshot.mjs';
import { FileStorage } from '../yanmu/files/storage.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { workspace } from './helpers.mjs';

test('stage Office attachments keep their validated format and physical filename extension', (t) => {
  const env = workspace(t);
  const database = env.file('stage-office.db');
  const store = new Store(database);
  try {
    store.migrate();
    const now = new Date().toISOString();
    const record = { id: 'review-case', title: 'معاملة العقار' };
    const stage = { id: 'review-stage', title: 'مراجعة الطلب' };
    store.db.prepare('INSERT INTO cases (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run(record.id, record.title, now, now);
    store.db.prepare('INSERT INTO case_stages (id, case_id, title, position) VALUES (?, ?, ?, 1)')
      .run(stage.id, record.id, stage.title);
    const storage = new FileStorage(store, fileRootFor(database));
    const files = new CaseFiles(store, storage);
    const workbook = writeAttendanceWorkbook([{ name: 'مراجعة', columns: [{ label: 'البيان' }], rows: [['العقار']] }]);
    const data = workbook.toString('base64');
    const upload = (file) => store.transaction(() => files.attach(record, stage, { file }, 'reviewer'));

    assert.throws(() => upload({ name: 'ملف Word.docx', data }), { status: 400 });
    assert.throws(() => upload({ name: 'جدول مزيف.xlsx', data: Buffer.from('غير صالح').toString('base64') }), { status: 400 });
    assert.equal(files.list(stage.id).length, 0);

    const saved = upload({ name: 'بيانات.xlsx', mime: xlsxType, data });
    assert.equal(saved.title, 'بيانات');
    assert.equal(saved.filename, 'معاملة العقار - مراجعة الطلب - بيانات.xlsx');
    const original = storage.absolutePath(files.entry(stage.id, saved.id).relative_path);
    assert.deepEqual(readFileSync(original), workbook);

    store.transaction(() => files.rename(record, stage, saved.id, 'بيانات محدثة.xlsx'));
    files.flushDeletions();
    const moved = files.entry(stage.id, saved.id);
    assert.equal(moved.filename, 'معاملة العقار - مراجعة الطلب - بيانات محدثة.xlsx');
    assert.match(moved.relative_path, /^المعاملات\/[^/]+\/[^/]+\/[^/]+\.xlsx$/u);
    assert.equal(existsSync(original), false);
    assert.deepEqual(files.download(stage.id, saved.id).data, workbook);
  } finally {
    store.close();
  }
});
