import { createHash, randomUUID } from 'node:crypto';
import { closeSync, constants, copyFileSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DomainError } from '../shared/domain.mjs';

const sections = {
  cars: 'السيارات', assets: 'الأصول العقارية', people: 'الأفراد', owners: 'الشركات'
};
export const caseFileSection = 'المعاملات';
export const archiveSection = 'الأرشيف';
const storageSections = new Set([...Object.values(sections), caseFileSection, archiveSection]);
const legacySources = [
  { kind: 'assets', files: 'asset_attachments', docs: 'asset_documents', parent: 'asset_id' },
  { kind: 'owners', files: 'company_document_attachments', docs: 'company_documents', parent: 'company_id' }
];
const unsafeChars = /[<>:"/\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/gu;
const slashChars = /[<>:"\\|?*\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u;
const deviceName = /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])(?:\.|$)/i;
const fileError = 'تعذر قراءة المرفق من مجلد الملفات أو التحقق من سلامته.';
const maxVersionNumber = 999_999_999;
export const filenameSuffixBytes = Buffer.byteLength(' - 0000000000000000-0000000000-99');

export function requireVersionNumber(value) {
  if (Number.isInteger(value) && value >= 1 && value <= maxVersionNumber) return;
  const message = 'أدخل رقم نسخة صحيحًا بين 1 و999999999.';
  throw new DomainError(message, 400, { version_number: message });
}

function duplicateVersionNumber() {
  const message = 'رقم النسخة مستخدم في هذا المستند. اختر رقمًا آخر.';
  return new DomainError(message, 409, { version_number: message });
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function safeSegment(value, max) {
  return Array.from(String(value).normalize('NFC').replace(unsafeChars, '-').trim().replace(/^[. ]+|[. ]+$/g, ''))
    .slice(0, max).join('').replace(/[. ]+$/g, '');
}

function fitUtf8(value, byteLimit) {
  let end = 0;
  for (const character of value) {
    byteLimit -= Buffer.byteLength(character);
    if (byteLimit < 0) break;
    end += character.length;
  }
  return value.slice(0, end).replace(/[. ]+$/g, '');
}

function physicalName(value) {
  return deviceName.test(value) ? `_${value}` : value;
}

export function archiveFolder(record) {
  return archiveSection + '/' + folderName(record.name, record.id, 'بلا بيان');
}

export function folderName(name, id, fallback) {
  const label = safeSegment(name, 36) || fallback;
  return physicalName(`${label} - ${hash(JSON.stringify([id, label])).slice(0, 18)}`);
}

function filenameExtension(mime) {
  const extensions = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  };
  return extensions[mime] ?? 'jpg';
}

function safeFilename(name, mime) {
  const matched = /\.(pdf|png|jpe?g)$/i.exec(name);
  const body = matched ? name.slice(0, matched.index) : name;
  return `${safeSegment(body, 75) || 'مرفق'}.${matched ? matched[1] : filenameExtension(mime)}`;
}

export function documentFilename(title, mime, recordName, versionNumber, reservedBytes = 0) {
  const extension = filenameExtension(mime);
  const body = extension === 'docx' || extension === 'xlsx'
    ? title.replace(/\.(docx|xlsx)$/i, '') : title.replace(/\.(pdf|png|jpe?g)$/i, '');
  const suffix = versionNumber === undefined ? '' : ` - نسخة ${versionNumber}`;
  if (recordName === undefined) return physicalName(`${safeSegment(body, 75) || 'مرفق'}${suffix}.${extension}`);

  // Leave room for both parts, the separator, and a possible Windows device-name prefix.
  const budget = 255 - reservedBytes - Buffer.byteLength(`_ - ${suffix}.${extension}`);
  const titleStem = safeSegment(body, 255) || 'مرفق';
  const recordBudget = budget - Math.min(Buffer.byteLength(titleStem), 100);
  const record = fitUtf8(safeSegment(recordName, 255), recordBudget) || 'سجل';
  const document = fitUtf8(titleStem, budget - Buffer.byteLength(record));
  return physicalName(`${record} - ${document}${suffix}.${extension}`);
}

export function attachmentFilename(title, mime, recordName, versionNumber, count, reservedBytes) {
  return documentFilename(title, mime, recordName, count > 1 || versionNumber > 1 ? versionNumber : undefined, reservedBytes);
}

function existing(path) {
  try { return lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function flush(path, flags = 'r') {
  const fd = openSync(path, flags);
  try { fsyncSync(fd); } finally { closeSync(fd); }
}

function createFile(destination, bytes) {
  const directory = dirname(destination);
  const temporary = resolve(directory, `.upload-${randomUUID()}.tmp`);
  let created = false;
  let published = false;
  try {
    const fd = openSync(temporary, 'wx', 0o600);
    created = true;
    try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
    try {
      linkSync(temporary, destination);
      published = true;
    } catch (error) {
      if (!['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS'].includes(error.code)) throw error;
      copyFileSync(temporary, destination, constants.COPYFILE_EXCL);
      published = true;
      flush(destination, 'r+');
    }
    if (process.platform !== 'win32') flush(directory);
  } catch (error) {
    if (published) {
      try { unlinkSync(destination); } catch { /* Preserve the publication error. */ }
    }
    throw error;
  } finally {
    if (created) unlinkSync(temporary);
  }
}

export class FileStorage {
  constructor(store, rootPath) {
    this.store = store;
    this.db = store.db;
    this.rootPath = resolve(rootPath);
  }

  absolutePath(relativePath) {
    if (typeof relativePath !== 'string' || slashChars.test(relativePath)) throw new Error('Invalid stored file path.');
    const segments = relativePath.split('/');
    if (!storageSections.has(segments[0]) || segments.some((segment) =>
      !segment || segment === '.' || segment === '..' || /[. ]$/.test(segment) || deviceName.test(segment))) {
      throw new Error('Invalid stored file path.');
    }
    let path = this.rootPath;
    if (existing(path)?.isSymbolicLink()) throw new Error('File root cannot be a symbolic link.');
    for (const segment of segments) {
      path = resolve(path, segment);
      if (existing(path)?.isSymbolicLink()) throw new Error('Stored file paths cannot contain symbolic links.');
    }
    return path;
  }

  ensureDirectory(relativePath) {
    const path = this.absolutePath(relativePath);
    const firstCreated = mkdirSync(path, { recursive: true, mode: 0o700 });
    if (firstCreated && this.db.isTransaction) {
      this.store.onRollback(() => {
        let directory = path;
        while (directory !== firstCreated) {
          rmdirSync(directory);
          directory = dirname(directory);
        }
        rmdirSync(firstCreated);
      });
    }
    if (!existing(path)?.isDirectory()) throw new Error('Stored file directory is not a directory.');
    return path;
  }

  ensureRecord(kind, id, name, syncFiles = false) {
    if (!Object.hasOwn(sections, kind)) throw new DomainError('القسم غير موجود.', 404);
    const current = this.recordFolder(kind, id);
    const next = kind === 'assets' ? this.assetFolder(id) : this.sectionFolder(kind, id, name);
    this.ensureDirectory(next);
    if (!current) {
      this.db.prepare('INSERT INTO record_folders (kind, record_id, relative_path) VALUES (?, ?, ?)').run(kind, id, next);
      return next;
    }
    if (syncFiles || current !== next) {
      const documents = this.db.prepare('SELECT DISTINCT document_id FROM record_files WHERE kind = ? AND record_id = ?').all(kind, id);
      for (const { document_id: documentId } of documents) this.syncDocumentPaths(kind, id, documentId, next);
    }
    if (current !== next) {
      this.db.prepare('UPDATE record_folders SET relative_path = ? WHERE kind = ? AND record_id = ?').run(next, kind, id);
      this.queueDeletion(current);
      if (kind === 'assets' && current.split('/').length === 3) {
        const companyFolder = current.slice(0, current.lastIndexOf('/'));
        if (!this.db.prepare("SELECT 1 FROM record_folders WHERE relative_path >= ? AND relative_path < ?")
          .get(`${companyFolder}/`, `${companyFolder}0`)) this.queueDeletion(companyFolder);
      }
    }
    return next;
  }

  recordFolder(kind, id) {
    return this.db.prepare('SELECT relative_path FROM record_folders WHERE kind = ? AND record_id = ?').get(kind, id)?.relative_path;
  }

  sectionFolder(kind, id, name) {
    if (name === undefined) {
      const company = kind === 'owners' ? " AND type = 'company'" : '';
      const row = this.db.prepare(`SELECT name FROM ${kind} WHERE id = ?${company}`).get(id);
      if (!row) throw new DomainError('السجل غير موجود.', 404);
      name = row.name;
    }
    return `${sections[kind]}/${folderName(name, id, 'سجل')}`;
  }

  assetFolder(id) {
    const legacy = this.store.assetOwnerSchema() < 30;
    const asset = legacy ? this.db.prepare(`SELECT a.name, a.company_id AS owner_id, c.name AS owner_name, 'company' AS group_type
      FROM assets a LEFT JOIN owners c ON c.id = a.company_id WHERE a.id = ?`).get(id) :
      this.db.prepare(`SELECT a.name, coalesce(a.owner_company_id, a.owner_person_id) AS owner_id,
        coalesce(c.name, p.name, a.owner_name) AS owner_name, a.owner_type AS group_type
        FROM assets a LEFT JOIN owners c ON c.id = a.owner_company_id
        LEFT JOIN people p ON p.id = a.owner_person_id WHERE a.id = ?`).get(id);
    if (!asset) throw new DomainError('الأصل العقاري غير موجود.', 404);
    const group = asset.owner_id ? folderName(asset.owner_name, asset.owner_id, asset.group_type === 'company' ? 'شركة' : 'فرد') :
      legacy ? 'بدون شركة إدارة' : 'أصول بأسماء محفوظة';
    return `${sections.assets}/${group}/${folderName(asset.name, id, 'عقار')}`;
  }

  syncOwnedAssets(kind, ownerId) {
    const legacy = this.store.assetOwnerSchema() < 30;
    if (legacy && kind === 'people') return;
    const ownerColumn = legacy ? 'company_id' : kind === 'owners' ? 'owner_company_id' : 'owner_person_id';
    for (const { id } of this.db.prepare(`SELECT id FROM assets WHERE ${ownerColumn} = ?`).iterate(ownerId)) {
      this.ensureRecord('assets', id);
    }
  }

  syncArchiveFolder(record) {
    const folder = archiveFolder(record);
    // Include separately trashed documents so restoring them never revives a stale path.
    const rows = this.db.prepare(`SELECT v.*, d.name FROM archive_document_versions v
      JOIN archive_documents d ON d.id=v.document_id
      WHERE d.archive_id=? OR (d.trash_id IS NOT NULL AND d.origin_id=?)`).all(record.id, record.id);
    const moving = rows.filter((row) => !row.relative_path.startsWith(folder + '/'));
    if (!moving.length) return;
    this.ensureDirectory(folder);
    const update = this.db.prepare('UPDATE archive_document_versions SET relative_path=? WHERE id=?');
    for (const entry of moving) {
      const filename = documentFilename(entry.name, entry.mime_type, 'مستند', entry.version_number, filenameSuffixBytes);
      const path = this.placeAttachment(folder, entry, { display: filename, physical: filename });
      update.run(path, entry.id);
      this.queueDeletion(entry.relative_path);
      this.queueDeletion(entry.relative_path.slice(0, entry.relative_path.lastIndexOf('/')));
    }
  }

  syncFolders() {
    mkdirSync(this.rootPath, { recursive: true, mode: 0o700 });
    this.store.transaction(() => {
      for (const [kind, label] of Object.entries(sections)) {
        this.ensureDirectory(label);
        const where = kind === 'owners' ? " WHERE type = 'company'" : '';
        for (const row of this.db.prepare(`SELECT id, name FROM ${kind}${where}`).iterate()) this.ensureRecord(kind, row.id, row.name, true);
      }
    });
  }

  folders() {
    return this.db.prepare('SELECT * FROM record_folders ORDER BY kind, record_id').all();
  }

  entries() {
    // Snapshot copies also read databases created before attachments had versions.
    const entries = this.db.prepare('SELECT * FROM record_files ORDER BY kind, record_id, document_id, relative_path').all();
    if (this.hasCaseFiles()) {
      for (const entry of this.db.prepare('SELECT * FROM case_files ORDER BY stage_id, relative_path').iterate()) {
        entries.push(entry);
      }
    }
    if (this.hasArchiveVersions()) {
      for (const entry of this.db.prepare('SELECT * FROM archive_document_versions ORDER BY relative_path').iterate()) {
        entries.push(entry);
      }
    }
    return entries;
  }

  hasArchiveVersions() {
    return Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='archive_document_versions'").get());
  }

  hasCaseFiles() {
    return Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'case_files'").get());
  }

  attachment(kind, documentId, versionId) {
    if (versionId !== undefined) {
      return this.db.prepare('SELECT * FROM record_files WHERE kind = ? AND document_id = ? AND id = ?')
        .get(kind, documentId, versionId);
    }
    return this.db.prepare('SELECT * FROM record_files WHERE kind = ? AND document_id = ? ORDER BY position DESC LIMIT 1')
      .get(kind, documentId);
  }

  versions(kind, recordId, documentId) {
    return this.db.prepare('SELECT * FROM record_files WHERE kind = ? AND record_id = ? AND document_id = ? ORDER BY position')
      .all(kind, recordId, documentId);
  }

  attachmentSubject(kind, recordId, documentId) {
    if (!Object.hasOwn(sections, kind)) return;
    const source = legacySources.find((entry) => entry.kind === kind);
    if (source) {
      return this.db.prepare(`SELECT d.name AS title, r.name AS record_name FROM ${source.docs} d
        JOIN ${kind} r ON r.id = d.${source.parent} WHERE d.id = ? AND r.id = ?`).get(documentId, recordId);
    }
    return this.db.prepare(`SELECT d.name AS title, r.name AS record_name FROM record_documents d
      JOIN ${kind} r ON r.id = d.record_id WHERE d.kind = ? AND d.id = ? AND r.id = ?`).get(kind, documentId, recordId);
  }

  listVersions(kind, recordId, documentId) {
    const rows = this.versions(kind, recordId, documentId);
    const subject = this.attachmentSubject(kind, recordId, documentId);
    return rows.map((row) => ({
      id: row.id, position: row.position, version_number: row.version_number, uploaded_at: row.uploaded_at,
      mime_type: row.mime_type, size: row.size,
      original_filename: row.original_filename,
      filename: subject ? attachmentFilename(subject.title, row.mime_type, subject.record_name, row.version_number, rows.length) : row.filename,
    }));
  }

  readEntry(entry) {
    const absolute = this.absolutePath(entry.relative_path);
    const stat = existing(absolute);
    if (!stat?.isFile() || stat.size !== entry.size) throw new DomainError(fileError, 503);
    let data;
    try { data = readFileSync(absolute); } catch { throw new DomainError(fileError, 503); }
    if (data.length !== entry.size || hash(data) !== entry.sha256) throw new DomainError(fileError, 503);
    return data;
  }

  queueDeletion(path) {
    this.db.prepare('INSERT OR IGNORE INTO pending_file_deletions (relative_path) VALUES (?)').run(path);
  }

  syncDocumentPaths(kind, recordId, documentId, folder = this.recordFolder(kind, recordId)) {
    const rows = this.versions(kind, recordId, documentId);
    if (!rows.length) return;
    const subject = this.attachmentSubject(kind, recordId, documentId);
    const changePath = this.db.prepare('UPDATE record_files SET relative_path = ?, filename = ? WHERE id = ?');
    for (const row of rows) {
      const names = this.attachmentNames(subject, row, rows.length);
      const path = this.placeAttachment(folder, row, names);
      if (path !== row.relative_path) this.queueDeletion(row.relative_path);
      if (path !== row.relative_path || names.display !== row.filename) changePath.run(path, names.display, row.id);
    }
  }

  attachmentNames(subject, entry, count) {
    if (!subject) {
      const name = safeFilename(entry.filename, entry.mime_type);
      return { display: name, physical: name };
    }
    const { title, record_name: record } = subject;
    return {
      display: attachmentFilename(title, entry.mime_type, record, entry.version_number, count),
      physical: attachmentFilename(title, entry.mime_type, record, entry.version_number, count, filenameSuffixBytes),
    };
  }

  placeAttachment(folder, entry, names) {
    if (!this.db.isTransaction) throw new Error('Attachment publication requires a transaction.');
    const extensionAt = names.physical.lastIndexOf('.');
    const stem = names.physical.slice(0, extensionAt);
    const extension = names.physical.slice(extensionAt);
    // Including the label keeps case-only renames distinct on case-insensitive filesystems.
    const fileKey = hash(JSON.stringify([entry.id, names.display])).slice(0, 16);
    const table = folder.startsWith(`${caseFileSection}/`) ? 'case_files'
      : folder.startsWith(`${archiveSection}/`) ? 'archive_document_versions' : 'record_files';
    const registered = this.db.prepare(`SELECT 1 FROM ${table} WHERE relative_path = ?`);
    let data = entry.data;
    for (let attempt = 0; attempt < 100; attempt++) {
      const suffix = attempt === 0 ? '' : `-${entry.sha256.slice(0, 10)}-${attempt}`;
      const path = `${folder}/${stem} - ${fileKey}${suffix}${extension}`;
      if (path === entry.relative_path) return path;
      if (registered.get(path)) continue;
      const destination = this.absolutePath(path);
      const stat = existing(destination);
      if (stat && (!stat.isFile() || stat.size !== entry.size || hash(readFileSync(destination)) !== entry.sha256)) continue;
      // An interrupted operation may have left a verified copy at the target path.
      data ??= this.readEntry(entry);
      if (!stat) {
        createFile(destination, data);
        this.store.onRollback(() => unlinkSync(destination));
        this.readEntry({ ...entry, relative_path: path });
      }
      return path;
    }
    throw new Error('No unique path could be reserved for the attachment.');
  }

  attach(kind, recordId, documentId, attachment, { id = randomUUID(), position, versionNumber = attachment.version_number, uploadedAt = new Date().toISOString() } = {}) {
    const siblings = this.versions(kind, recordId, documentId);
    const target = position ?? siblings.length + 1;
    if (!Number.isSafeInteger(target) || target < 1 || target > siblings.length + 1) {
      throw new DomainError('موضع الإصدار خارج ترتيب النسخ.', 409);
    }
    if (this.db.prepare('SELECT 1 FROM record_files WHERE id = ?').get(id)) {
      throw new DomainError('هذا الإصدار محفوظ بالفعل.', 409);
    }
    const number = versionNumber === undefined
      ? siblings.reduce((highest, row) => Math.max(highest, row.version_number), 0) + 1 : versionNumber;
    if (versionNumber === undefined && number > maxVersionNumber) {
      throw new DomainError('وصل الترقيم التلقائي للنسخ إلى الحد الأعلى. اختر رقم نسخة غير مستخدم.', 409);
    }
    requireVersionNumber(number);
    if (siblings.some((row) => row.version_number === number)) throw duplicateVersionNumber();
    const folder = this.ensureRecord(kind, recordId);
    const sha256 = hash(attachment.data);
    const subject = this.attachmentSubject(kind, recordId, documentId);
    const entry = { ...attachment, id, sha256, version_number: number };
    const names = this.attachmentNames(subject, entry, siblings.length + 1);
    const relativePath = this.placeAttachment(folder, entry, names);
    const move = this.db.prepare('UPDATE record_files SET position = ? WHERE id = ?');
    for (const row of siblings.slice(target - 1).reverse()) move.run(row.position + 1, row.id);
    const saved = this.db.prepare(`INSERT INTO record_files
      (id, kind, record_id, document_id, position, uploaded_at, relative_path, filename, mime_type, size, sha256, original_filename, version_number)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
      .get(id, kind, recordId, documentId, target, uploadedAt, relativePath, names.display, attachment.mime_type, attachment.size, sha256,
        attachment.original_filename ?? null, number);
    if (siblings.length === 1) this.syncDocumentPaths(kind, recordId, documentId, folder);
    return saved;
  }

  download(kind, recordId, documentId, versionId) {
    const row = this.attachment(kind, documentId, versionId);
    if (!row || row.record_id !== recordId || !Object.hasOwn(sections, kind)) throw new DomainError('المرفق غير موجود.', 404);
    const subject = this.attachmentSubject(kind, recordId, documentId);
    const multiple = this.db.prepare(`SELECT 1 FROM record_files
      WHERE kind = ? AND record_id = ? AND document_id = ? AND position = 2`).get(kind, recordId, documentId);
    const filename = subject ? attachmentFilename(subject.title, row.mime_type, subject.record_name, row.version_number, multiple ? 2 : 1) : row.filename;
    return { filename, mime_type: row.mime_type, size: row.size, data: this.readEntry(row) };
  }

  renameVersion(kind, recordId, documentId, versionId, versionNumber, swapWithVersionId) {
    const row = this.attachment(kind, documentId, versionId);
    if (!row || row.record_id !== recordId) throw new DomainError('الإصدار غير موجود.', 404);
    requireVersionNumber(versionNumber);
    if (row.version_number === versionNumber) return false;
    const occupied = this.db.prepare('SELECT id FROM record_files WHERE kind = ? AND record_id = ? AND document_id = ? AND version_number = ?')
      .get(kind, recordId, documentId, versionNumber);
    if (swapWithVersionId === undefined && occupied) throw duplicateVersionNumber();
    if (swapWithVersionId !== undefined && occupied?.id !== swapWithVersionId) {
      throw new DomainError('تغيّر رقم إحدى النسخ. أغلق مربع التعديل وحدّث الإصدارات قبل إعادة المحاولة.', 409);
    }
    const update = this.db.prepare('UPDATE record_files SET version_number = ? WHERE id = ?');
    if (occupied) {
      const used = new Set(this.versions(kind, recordId, documentId).map(({ version_number: number }) => number));
      let temporary = 1;
      while (used.has(temporary)) temporary++;
      requireVersionNumber(temporary);
      update.run(temporary, row.id);
      update.run(row.version_number, occupied.id);
    }
    update.run(versionNumber, row.id);
    this.syncDocumentPaths(kind, recordId, documentId);
    return true;
  }

  reorder(kind, recordId, documentId, versionIds) {
    if (!Array.isArray(versionIds) || versionIds.some((id) => typeof id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(id)) ||
        new Set(versionIds).size !== versionIds.length) {
      throw new DomainError('أرسل ترتيبًا يحتوي على كل إصدار مرة واحدة.', 400);
    }
    const rows = this.versions(kind, recordId, documentId);
    const supplied = new Set(versionIds);
    if (rows.length !== supplied.size || rows.some(({ id }) => !supplied.has(id))) {
      throw new DomainError('تغيّرت قائمة الإصدارات. حدّثها ثم أعد الترتيب.', 409);
    }
    if (rows.every(({ id }, index) => id === versionIds[index])) return;
    // Move the old positions out of the way before writing their final values.
    this.db.prepare(`UPDATE record_files SET position = position + ? WHERE kind = ? AND record_id = ? AND document_id = ?`)
      .run(rows.length, kind, recordId, documentId);
    const move = this.db.prepare('UPDATE record_files SET position = ? WHERE id = ?');
    versionIds.forEach((id, index) => move.run(index + 1, id));
  }

  detach(kind, recordId, documentId, versionId) {
    const rows = this.versions(kind, recordId, documentId);
    const removed = versionId === undefined ? rows : rows.filter(({ id }) => id === versionId);
    if (!removed.length) return false;
    const enqueue = this.db.prepare('INSERT OR IGNORE INTO pending_file_deletions (relative_path) VALUES (?)');
    const remove = this.db.prepare('DELETE FROM record_files WHERE id = ?');
    for (const row of removed) {
      enqueue.run(row.relative_path);
      remove.run(row.id);
    }
    if (versionId !== undefined) {
      const move = this.db.prepare('UPDATE record_files SET position = ? WHERE id = ?');
      for (const row of rows.slice(removed[0].position)) move.run(row.position - 1, row.id);
      if (rows.length === 2) this.syncDocumentPaths(kind, recordId, documentId);
    }
    return true;
  }

  flushDeletions() {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pending_file_deletions'").get()) return;
    this.store.transaction(() => {
      const pending = this.db.prepare('SELECT relative_path FROM pending_file_deletions ORDER BY length(relative_path) DESC').all();
      const registered = this.db.prepare(`SELECT 1 FROM record_files WHERE relative_path = ?
        UNION ALL SELECT 1 FROM record_folders WHERE relative_path = ?`);
      const registeredCasePath = this.hasCaseFiles() && this.db.prepare(`SELECT 1 FROM case_files WHERE relative_path = ?
        OR (relative_path >= ? AND relative_path < ?) LIMIT 1`);
      const archivePaths = this.hasArchiveVersions() && this.db.prepare(`SELECT 1 FROM archive_document_versions
        WHERE relative_path = ? OR (relative_path >= ? AND relative_path < ?) LIMIT 1`);
      const complete = this.db.prepare('DELETE FROM pending_file_deletions WHERE relative_path = ?');
      for (const { relative_path: relativePath } of pending) {
        const casePath = relativePath.startsWith(`${caseFileSection}/`) &&
          registeredCasePath && registeredCasePath.get(relativePath, `${relativePath}/`, `${relativePath}0`);
        const archivePath = relativePath.startsWith(`${archiveSection}/`) && archivePaths &&
          archivePaths.get(relativePath, `${relativePath}/`, `${relativePath}0`);
        if (!casePath && !archivePath && !registered.get(relativePath, relativePath)) {
          try {
            const path = this.absolutePath(relativePath);
            const stat = existing(path);
            if (stat) {
              if (stat.isDirectory()) rmdirSync(path);
              else unlinkSync(path);
              if (process.platform !== 'win32') flush(dirname(path));
            }
          } catch {
            continue; // Retain the queue entry and retry on the next cleanup.
          }
        }
        complete.run(relativePath);
      }
    });
  }

  prepare() {
    this.syncFolders();
    if (this.hasArchiveVersions()) {
      const records = this.db.prepare(`SELECT f.id, f.name, min(v.relative_path) AS first, max(v.relative_path) AS last
        FROM archive_document_versions v JOIN archive_documents d ON d.id=v.document_id
        JOIN archive_files f ON f.id=d.origin_id GROUP BY f.id`).all();
      for (const record of records) {
        const prefix = archiveFolder(record) + '/';
        if (record.first.startsWith(prefix) && record.last.startsWith(prefix)) continue;
        this.store.transaction(() => this.syncArchiveFolder(record));
      }
    }
    this.flushDeletions();
    const priorMode = this.db.prepare('PRAGMA secure_delete').get().secure_delete;
    this.db.exec('PRAGMA secure_delete = ON');
    try {
      for (const source of legacySources) {
        const ids = this.db.prepare(`SELECT document_id FROM ${source.files}`).all();
        for (const { document_id: documentId } of ids) this.migrateAttachment(source, documentId);
      }
    } finally {
      this.db.exec(`PRAGMA secure_delete = ${priorMode}`);
    }
  }

  migrateAttachment(source, documentId) {
    this.store.transaction(() => {
      const row = this.db.prepare(`SELECT f.*, d.${source.parent} AS parent_id, d.name AS document_title FROM ${source.files} f
        JOIN ${source.docs} d ON d.id = f.document_id WHERE f.document_id = ?`).get(documentId);
      if (!row) return;
      const data = Buffer.from(row.data);
      if (data.length !== row.size) throw new Error('Legacy attachment did not match its recorded size.');
      const prior = this.attachment(source.kind, documentId);
      if (!prior) this.attach(source.kind, row.parent_id, documentId,
        { ...row, filename: documentFilename(row.document_title, row.mime_type), data }, { uploadedAt: null });
      else if (prior.record_id !== row.parent_id || !this.readEntry(prior).equals(data)) {
        throw new Error('Legacy bytes differ from the filesystem attachment.');
      }
      this.db.prepare(`DELETE FROM ${source.files} WHERE document_id = ?`).run(documentId);
    });
  }
}
