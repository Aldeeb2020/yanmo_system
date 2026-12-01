import { randomUUID } from 'node:crypto';
import { DomainError, riyadhDay } from '../../shared/domain.mjs';
import { requireBody, validation } from '../../shared/input.mjs';
import { dateAfter, deadlineStatus, readDocument, readDocumentFile } from './input.mjs';
import { attachmentFilename } from '../../files/storage.mjs';

const supported = ['cars', 'people'];
const fields = ['category', 'name', 'authority', 'reference_number', 'issue_date', 'due_date', 'notes', 'archived'];
const select = `SELECT d.*, f.filename, f.mime_type, f.size, f.version_count, f.version_number FROM record_documents d
  LEFT JOIN current_record_files f ON f.kind = d.kind AND f.record_id = d.record_id AND f.document_id = d.id`;

function allowed(kind, permissions, action) {
  return permissions.has(`${kind}:view`) && permissions.has(`record_docs:${action}`) &&
    (kind !== 'people' || permissions.has('sensitive:view'));
}

function requireAccess(kind, permissions, action) {
  if (!supported.includes(kind)) throw new DomainError('القسم غير موجود.', 404);
  if (!allowed(kind, permissions, action)) throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
}

function present(row, today, recordName) {
  const filename = row.filename ? attachmentFilename(row.name, row.mime_type, recordName, row.version_number, row.version_count) : null;
  return { ...row, filename, version_count: row.version_count ?? 0,
    archived: Boolean(row.archived), status: deadlineStatus(row.due_date, today) };
}

export class RecordDocuments {
  constructor(store, files) {
    this.store = store;
    this.db = store.db;
    this.files = files;
  }

  requireRecord(kind, recordId) {
    const row = this.db.prepare(`SELECT name FROM ${kind} WHERE id = ?`).get(recordId);
    if (!row) throw new DomainError('السجل غير موجود.', 404);
    return row;
  }

  list(kind, recordId, permissions) {
    requireAccess(kind, permissions, 'view');
    const { name } = this.requireRecord(kind, recordId);
    const today = riyadhDay();
    return this.db.prepare(`${select} WHERE d.kind = ? AND d.record_id = ? ORDER BY d.archived, d.due_date IS NULL, d.due_date, d.name, d.id`)
      .all(kind, recordId).map((row) => present(row, today, name));
  }

  save(kind, recordId, payload, actor, permissions, docId = null) {
    requireAccess(kind, permissions, 'edit');
    requireBody(payload);
    const saved = this.store.transaction(() => {
      const { name } = this.requireRecord(kind, recordId);
      const prior = docId ? this.db.prepare('SELECT * FROM record_documents WHERE kind = ? AND record_id = ? AND id = ?')
        .get(kind, recordId, docId) : null;
      if (docId && !prior) throw new DomainError('مستند السجل غير موجود.', 404);
      if (payload.file != null && prior && this.files.attachment(kind, docId)) {
        throw validation({ file: 'استخدم إصدارات المستند لرفع نسخة جديدة.' }, 409);
      }
      const record = readDocument(payload, prior, 'due_date');
      const attachment = readDocumentFile(payload.file, record.name, payload.version_number);
      const savedId = docId || randomUUID();
      const changed = prior ? fields.filter((key) => prior[key] !== record[key]) : fields;
      this.files.ensureRecord(kind, recordId, name);
      if (!prior) {
        const columns = ['id', 'kind', 'record_id', ...fields];
        this.db.prepare(`INSERT INTO record_documents (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
          .run(savedId, kind, recordId, ...fields.map((key) => record[key]));
      } else if (changed.length) {
        this.db.prepare(`UPDATE record_documents SET ${changed.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`)
          .run(...changed.map((key) => record[key]), savedId);
      }
      if (attachment) this.files.attach(kind, recordId, savedId, attachment);
      else if (prior && changed.includes('name')) this.files.syncDocumentPaths(kind, recordId, savedId);
      this.audit(kind, recordId, savedId, actor, prior ? 'update' : 'create', attachment ? [...changed, 'file'] : changed);
      if (!allowed(kind, permissions, 'view')) return { id: savedId };
      return present(this.db.prepare(`${select} WHERE d.id = ?`).get(savedId), riyadhDay(), name);
    });
    if (docId) this.files.flushDeletions();
    return saved;
  }

  delete(kind, recordId, docId, actor, permissions, attachmentOnly = false) {
    requireAccess(kind, permissions, 'edit');
    this.store.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM record_documents WHERE kind = ? AND record_id = ? AND id = ?').get(kind, recordId, docId)) {
        throw new DomainError('مستند السجل غير موجود.', 404);
      }
      this.store.trash?.capture('record_documents', actor, docId, { parentId: recordId, recordKind: kind, attachmentOnly });
      const current = attachmentOnly ? this.files.attachment(kind, docId) : null;
      const detached = this.files.detach(kind, recordId, docId, current?.id);
      if (attachmentOnly) {
        if (!detached) throw new DomainError('المرفق غير موجود.', 404);
        this.audit(kind, recordId, docId, actor, 'update', ['file']);
      } else {
        this.db.prepare('DELETE FROM record_documents WHERE kind = ? AND record_id = ? AND id = ?').run(kind, recordId, docId);
        this.audit(kind, recordId, docId, actor, 'delete', detached ? ['file'] : []);
      }
    });
    this.files.flushDeletions();
  }

  deleteAttachment(kind, recordId, docId, actor, permissions) {
    this.delete(kind, recordId, docId, actor, permissions, true);
  }

  download(kind, recordId, docId, permissions) {
    requireAccess(kind, permissions, 'view');
    return this.files.download(kind, recordId, docId);
  }

  alerts(kind, permissions) {
    if (!supported.includes(kind) || !allowed(kind, permissions, 'view')) return [];
    const today = riyadhDay();
    const rows = this.db.prepare(`SELECT r.id, r.name, d.id AS document_id, d.name AS subtitle, d.due_date AS date
      FROM record_documents d JOIN ${kind} r ON r.id = d.record_id
      WHERE d.kind = ? AND d.archived = 0 AND d.due_date <> '' AND d.due_date < ?
      ORDER BY d.due_date, r.name, d.name, d.id`).all(kind, dateAfter(today, 30));
    return rows.map((row) => ({ ...row, kind, status: deadlineStatus(row.date, today) }));
  }

  audit(kind, recordId, docId, actor, event, changed) {
    if (!changed.length && event !== 'delete') return;
    this.db.prepare(`INSERT INTO record_document_events (event_type, kind, record_id, document_id, actor, changed_fields, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(event, kind, recordId, docId, actor,
      JSON.stringify(changed), new Date().toISOString());
  }

  listAudit(permissions, { unlimited = false } = {}) {
    if (!permissions.has('users:admin')) throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
    const where = permissions.has('sensitive:view') ? '' : " WHERE kind <> 'people'";
    const limit = unlimited ? '' : ' LIMIT 250';
    return this.db.prepare(`SELECT id, event_type, kind AS record_kind, record_id AS parent_id,
      document_id AS record_id, actor, changed_fields, occurred_at FROM record_document_events${where} ORDER BY id DESC${limit}`).all()
      .map((row) => ({ ...row, kind: 'record_documents', changed_fields: JSON.parse(row.changed_fields) }));
  }
}
