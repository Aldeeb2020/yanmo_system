import { createHash, randomUUID } from 'node:crypto';
import { posix } from 'node:path';
import { matchesOfficePackage, xlsxType } from '../../formats/workbook.mjs';
import { input, requireBody, validation } from '../../shared/input.mjs';
import { readDocumentFile } from '../documents/input.mjs';
import { caseFileSection, documentFilename, filenameSuffixBytes, folderName } from '../../files/storage.mjs';
import { DomainError } from '../../shared/domain.mjs';

const publicColumns = 'id, title, filename, original_filename, mime_type, size, uploaded_at, uploaded_by';
const titleLimit = 200;
const caseFileOptions = {
  message: 'اختر ملف PDF أو JPG أو PNG أو Word (DOCX) أو Excel (XLSX) سليمًا يطابق امتداده.',
  formats: new Map([
    ['docx', {
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      validate: (data) => matchesOfficePackage(data, 'docx'),
    }],
    ['xlsx', { mimeType: xlsxType, validate: (data) => matchesOfficePackage(data, 'xlsx') }],
  ]),
};

function fileTitle(value) {
  const errors = {};
  const read = input({ title: value }, null, errors);
  const title = read('title', { required: true, max: titleLimit });
  if (Object.keys(errors).length) throw validation(errors);
  return title;
}

function stageFolder(record, stage) {
  const caseName = folderName(record.title, record.id, 'معاملة');
  const stageName = folderName(stage.title, stage.id, 'مرحلة');
  return `${caseFileSection}/${caseName}/${stageName}`;
}

function namesFor(record, stage, title, mimeType) {
  const context = `${record.title} - ${stage.title}`;
  return {
    display: documentFilename(title, mimeType, context),
    physical: documentFilename(title, mimeType, context, undefined, filenameSuffixBytes),
  };
}

export class CaseFiles {
  constructor(store, files) {
    this.db = store.db;
    this.files = files;
  }

  list(stageId) {
    return this.db.prepare(`SELECT ${publicColumns} FROM case_files WHERE stage_id = ?
      ORDER BY uploaded_at DESC, id`).all(stageId);
  }

  entry(stageId, fileId) {
    const entry = this.db.prepare('SELECT * FROM case_files WHERE stage_id = ? AND id = ?').get(stageId, fileId);
    if (!entry) throw new DomainError('المرفق غير موجود في هذه المرحلة.', 404);
    return entry;
  }

  attach(record, stage, payload, actor) {
    requireBody(payload);
    const attachment = readDocumentFile(payload.file, undefined, undefined, caseFileOptions);
    if (!attachment) throw validation({ file: 'اختر ملفًا لإرفاقه بالمرحلة.' });
    const { data, mime_type: mimeType, original_filename: originalFilename, size } = attachment;
    const originalTitle = originalFilename.slice(0, originalFilename.lastIndexOf('.')).trim()
      .slice(0, titleLimit).toWellFormed() || 'مرفق';
    const givenTitle = typeof payload.title === 'string' ? payload.title.trim() : payload.title;
    const title = fileTitle(givenTitle === '' || givenTitle == null ? originalTitle : givenTitle);
    const id = randomUUID();
    const sha256 = createHash('sha256').update(data).digest('hex');
    const folder = stageFolder(record, stage);
    const names = namesFor(record, stage, title, mimeType);
    this.files.ensureDirectory(folder);
    const path = this.files.placeAttachment(folder, { id, data, size, sha256 }, names);
    return this.db.prepare(`INSERT INTO case_files
      (id, stage_id, title, relative_path, filename, original_filename, mime_type, size, sha256, uploaded_at, uploaded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${publicColumns}`)
      .get(id, stage.id, title, path, names.display, originalFilename, mimeType, size, sha256, new Date().toISOString(), actor);
  }

  rename(record, stage, fileId, value) {
    const entry = this.entry(stage.id, fileId);
    const title = fileTitle(value);
    if (title === entry.title) return;
    const folder = stageFolder(record, stage);
    this.files.ensureDirectory(folder);
    this.syncEntry(record, stage, folder, entry, title);
  }

  syncCase(record) {
    const stages = this.db.prepare('SELECT id, title FROM case_stages WHERE case_id = ?').all(record.id);
    for (const stage of stages) this.syncStage(record, stage);
  }

  syncStage(record, stage) {
    const entries = this.db.prepare('SELECT * FROM case_files WHERE stage_id = ?').all(stage.id);
    if (!entries.length) return;
    const folder = stageFolder(record, stage);
    this.files.ensureDirectory(folder);
    for (const entry of entries) this.syncEntry(record, stage, folder, entry, entry.title);
  }

  syncEntry(record, stage, folder, entry, title) {
    const names = namesFor(record, stage, title, entry.mime_type);
    const path = this.files.placeAttachment(folder, entry, names);
    if (path !== entry.relative_path) {
      this.files.queueDeletion(entry.relative_path);
      const previousFolder = posix.dirname(entry.relative_path);
      if (previousFolder !== folder) this.files.queueDeletion(previousFolder);
      const previousCase = posix.dirname(previousFolder);
      if (previousCase !== posix.dirname(folder)) this.files.queueDeletion(previousCase);
    }
    this.db.prepare('UPDATE case_files SET title = ?, filename = ?, relative_path = ? WHERE id = ?')
      .run(title, names.display, path, entry.id);
  }

  download(stageId, fileId) {
    const entry = this.entry(stageId, fileId);
    return { filename: entry.filename, mime_type: entry.mime_type, size: entry.size, data: this.files.readEntry(entry) };
  }

  remove(stageId, fileId) {
    const entry = this.entry(stageId, fileId);
    this.db.prepare('DELETE FROM case_files WHERE id = ?').run(entry.id);
    this.files.queueDeletion(entry.relative_path);
    const folder = posix.dirname(entry.relative_path);
    this.files.queueDeletion(folder);
    this.files.queueDeletion(posix.dirname(folder));
  }

  flushDeletions() {
    this.files.flushDeletions();
  }
}
