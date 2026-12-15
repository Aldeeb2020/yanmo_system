import { createHash, randomUUID } from 'node:crypto';
import { DomainError, normalizeSearch, expiryStatus, riyadhDay } from '../../shared/domain.mjs';
import { input, requireBody, validation } from '../../shared/input.mjs';
import { archiveSection, documentFilename, filenameSuffixBytes } from '../../files/storage.mjs';
import { readDocumentFile, officeFileOptions } from '../documents/input.mjs';
import { changesFor } from '../audit/catalog.mjs';

const metadata = ['name', 'category', 'reference_number', 'document_date', 'notes'];
const versionColumns = 'id, version_number, original_filename, uploaded_at, uploaded_by, mime_type, size';
const pageSize = 20;
const orders = {
  recent: 'd.updated_at DESC, d.id', name: 'yanmu_search_normalized(d.name), d.id',
  date: 'd.document_date DESC, d.updated_at DESC, d.id', size: 'v.size DESC, d.id',
};

function fields(payload, prior) {
  const errors = {};
  const read = input(payload, prior, errors);
  const data = {
    name: read('name', { required: true, max: 200 }),
    category: read('category', { required: true, max: 80 }),
    reference_number: read('reference_number', { max: 120 }),
    document_date: read('document_date', { max: 10, digits: true }),
    notes: read('notes', { max: 2000 }),
  };
  if (data.document_date && expiryStatus(data.document_date, riyadhDay()).state === 'missing') {
    errors.document_date = 'تاريخ المستند غير صحيح.';
  }
  for (const [key, value] of Object.entries(data)) {
    if (value && /[\0\u202a-\u202e\u2066-\u2069]/u.test(value)) errors[key] = 'احذف محارف التحكم من النص.';
  }
  if (Object.keys(errors).length) throw validation(errors);
  return data;
}

function current(doc, revision) {
  if (String(doc.revision) !== String(revision)) {
    throw new DomainError('تم تعديل المستند في جلسة أخرى. حدّث القائمة قبل المتابعة.', 409);
  }
}

function access(permissions, edit = false, remove = false) {
  if (!permissions.has('archive:view') || (edit && !permissions.has('archive:edit')) ||
      (remove && !permissions.has('archive:delete'))) {
    throw new DomainError('ليست لديك صلاحية هذا الإجراء على مستندات الأرشيف.', 403);
  }
}

export function touchArchive(db, id) {
  return db.prepare(`UPDATE archive_files SET updated_at=?, revision=revision+1 WHERE id=?
    RETURNING revision, code`).get(new Date().toISOString(), id);
}

// Main register search also includes previous version names, without reading file bytes.
export function matchesDocument(alias, term) {
  return `(instr(yanmu_search_normalized(concat_ws(' ', ${alias}.name, ${alias}.category, ${alias}.reference_number,
    ${alias}.document_date, ${alias}.notes)), ${term}) > 0 OR EXISTS (
      SELECT 1 FROM archive_document_versions av WHERE av.document_id=${alias}.id
      AND instr(yanmu_search_normalized(av.original_filename), ${term})>0))`;
}

export class ArchiveDocuments {
  constructor(archive) {
    this.archive = archive;
    this.store = archive.store;
    this.db = archive.db;
  }

  find(parent, id) {
    const doc = this.db.prepare('SELECT * FROM archive_documents WHERE archive_id=? AND id=?').get(parent, id);
    if (!doc) throw new DomainError('المستند غير موجود في هذا الملف.', 404);
    return doc;
  }

  list(parent, query, permissions) {
    access(permissions);
    const file = this.archive.find(parent);
    const order = query.get('sort') || 'recent';
    const term = normalizeSearch(query.get('q') || '');
    const category = query.get('category');
    if (term.length > 160 || category?.length > 80 || !Object.hasOwn(orders, order)) throw new DomainError('راجع خيارات البحث والترتيب.');
    const categories = this.db.prepare(`SELECT category, count(*) AS count FROM archive_documents
      WHERE archive_id=? GROUP BY category ORDER BY count DESC, category`).all(parent);
    const filters = ['d.archive_id=?'], params = [parent];
    if (category) { filters.push('d.category=?'); params.push(category); }
    if (term) {
      filters.push(`NOT EXISTS (SELECT 1 FROM json_each(?) t WHERE NOT ${matchesDocument('d', 't.value')})`);
      params.push(JSON.stringify(term.split(' ')));
    }
    const where = filters.join(' AND ');
    const total = this.db.prepare(`SELECT count(*) AS total FROM archive_documents d WHERE ${where}`).get(...params).total;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(query.get('page'))) || 1));
    const documents = this.db.prepare(`SELECT d.id, d.name, d.category, d.reference_number, d.notes, d.document_date,
      d.revision, d.updated_at, v.id AS version_id, v.version_number, v.original_filename, v.uploaded_at,
      v.uploaded_by, v.mime_type, v.size
      FROM archive_documents d JOIN archive_document_versions v ON v.id=(
        SELECT id FROM archive_document_versions WHERE document_id=d.id ORDER BY version_number DESC LIMIT 1)
      WHERE ${where} ORDER BY ${orders[order]} LIMIT ? OFFSET ?`).all(...params, pageSize, (page - 1) * pageSize);
    return { documents, total, pages, page, categories, file_revision: file.revision, file_code: file.code };
  }

  versions(parent, id, permissions) {
    access(permissions);
    this.find(parent, id);
    return this.db.prepare(`SELECT ${versionColumns} FROM archive_document_versions
      WHERE document_id=? ORDER BY version_number DESC`).all(id);
  }

  download(parent, id, version, permissions) {
    access(permissions);
    const file = this.archive.find(parent);
    const doc = this.find(parent, id);
    const row = this.db.prepare('SELECT * FROM archive_document_versions WHERE document_id=? AND id=?').get(id, version);
    if (!row) throw new DomainError('الإصدار غير موجود في هذا المستند.', 404);
    const filename = documentFilename(doc.name, row.mime_type, file.code, row.version_number);
    return { filename, mime_type: row.mime_type, size: row.size, data: this.store.files.readEntry(row) };
  }

  event(parent, doc, action, actor, changes = [], detail = '') {
    const { code, revision } = touchArchive(this.db, parent);
    this.store.auditLog?.write({ section: 'archive', action, actor, recordId: parent,
      title: `${code} · ${doc.name}`, detail, changes });
    return { id: doc.id, revision: doc.revision, file_revision: revision };
  }

  upload(parent, id, payload, actor, permissions) {
    access(permissions, true);
    requireBody(payload);
    const file = readDocumentFile(payload.file, undefined, undefined, officeFileOptions);
    if (!file) throw validation({ file: 'اختر ملفًا للرفع.' });
    const sha = createHash('sha256').update(file.data).digest('hex');
    return this.store.transaction(() => {
      this.archive.find(parent);
      const previous = id && this.find(parent, id);
      if (previous) current(previous, payload.revision);
      const duplicate = this.db.prepare(`SELECT d.name, v.version_number FROM archive_document_versions v
        JOIN archive_documents d ON v.document_id=d.id WHERE d.archive_id=? AND v.sha256=? LIMIT 1`).get(parent, sha);
      if (duplicate) throw new DomainError(`هذا المحتوى محفوظ بالفعل في «${duplicate.name}» بالإصدار ${duplicate.version_number}.`, 409);
      const now = new Date().toISOString();
      if (!previous) {
        const title = file.original_filename.replace(/\.[^.]+$/, '').trim() || 'مستند';
        const data = fields(payload, { name: title, category: 'عام' });
        id = randomUUID();
        this.db.prepare(`INSERT INTO archive_documents
          (id, origin_id, archive_id, name, category, reference_number, document_date, notes, updated_at)
          VALUES (?,?,?,?,?,?,?,?,?)`).run(id, parent, parent, ...metadata.map((key) => data[key]), now);
      } else {
        this.db.prepare('UPDATE archive_documents SET revision=revision+1, updated_at=? WHERE id=?').run(now, id);
      }
      const doc = this.find(parent, id);
      const version = this.db.prepare('SELECT coalesce(max(version_number),0)+1 AS n FROM archive_document_versions WHERE document_id=?').get(id).n;
      const versionId = randomUUID();
      // Immutable paths keep filing and renaming fast, even for a large archive.
      const folder = `${archiveSection}/${parent}`;
      const filename = documentFilename(doc.name, file.mime_type, 'مستند', version, filenameSuffixBytes);
      this.store.files.ensureDirectory(folder);
      const relative = this.store.files.placeAttachment(folder, { id: versionId, data: file.data, size: file.size, sha256: sha },
        { display: filename, physical: filename });
      this.db.prepare(`INSERT INTO archive_document_versions
        (id, document_id, version_number, relative_path, original_filename, mime_type, size, sha256, uploaded_at, uploaded_by)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(versionId, id, version, relative, file.original_filename, file.mime_type, file.size, sha, now, actor);
      return { ...this.event(parent, doc, previous ? 'file_updated' : 'file_added', actor,
        changesFor(['version_number'], previous ? { version_number: version - 1 } : null, { version_number: version }),
        `إصدار ${version}`), version_id: versionId, version_number: version };
    });
  }

  edit(parent, id, payload, actor, permissions) {
    access(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      const prior = this.find(parent, id);
      current(prior, payload.revision);
      const data = fields(payload, prior);
      const changed = metadata.filter((key) => data[key] !== prior[key]);
      if (!changed.length) return { id, revision: prior.revision, file_revision: this.archive.find(parent).revision };
      this.db.prepare(`UPDATE archive_documents SET name=?, category=?, reference_number=?, document_date=?,
        notes=?, updated_at=?, revision=revision+1 WHERE id=?`).run(...metadata.map((key) => data[key]), new Date().toISOString(), id);
      return this.event(parent, this.find(parent, id), changed.length === 1 && changed[0] === 'name' ? 'file_renamed' : 'file_updated',
        actor, changesFor(changed, prior, data), 'تعديل بيانات المستند');
    });
  }

  remove(parent, id, revision, actor, permissions) {
    access(permissions, true, true);
    return this.store.transaction(() => {
      const doc = this.find(parent, id);
      current(doc, revision);
      this.store.trash.capture('archive_documents', actor, id, { parentId: parent });
      return this.event(parent, doc, 'file_deleted', actor, [], 'نقل المستند وجميع إصداراته إلى سلة المحذوفات');
    });
  }
}
