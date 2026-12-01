import { randomUUID } from 'node:crypto';
import { DomainError, riyadhDay } from '../../shared/domain.mjs';
import { requireBody, validation } from '../../shared/input.mjs';
import { dateAfter, deadlineStatus, readDocument, readDocumentFile } from './input.mjs';
import { attachmentFilename, documentFilename } from '../../files/storage.mjs';

const fields = ['category', 'name', 'authority', 'reference_number', 'issue_date', 'due_date', 'notes', 'archived'];
const documentColumns = 'd.*, c.name AS company_name, f.filename, f.mime_type, f.size';
const documentSource = 'FROM company_documents d JOIN owners c ON c.id = d.company_id';
const legacySelect = `SELECT ${documentColumns} ${documentSource}
  LEFT JOIN company_document_attachments f ON f.document_id = d.id`;
const fileSelect = `SELECT ${documentColumns}, f.version_count, f.version_number ${documentSource}
  LEFT JOIN current_record_files f ON f.kind = 'owners' AND f.record_id = d.company_id AND f.document_id = d.id`;

function canRead(permissions) {
  return permissions.has('owners:view') && permissions.has('company_docs:view');
}

function requireAccess(allowed) {
  if (!allowed) throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
}

function notFound(message) {
  return new DomainError(message, 404);
}

function presentDocument({ company_name, ...row }, today) {
  const filename = row.filename ? attachmentFilename(row.name, row.mime_type, company_name, row.version_number, row.version_count) : null;
  return { ...row, filename, version_count: row.version_count ?? Number(Boolean(filename)),
    archived: Boolean(row.archived), status: deadlineStatus(row.due_date, today) };
}

export class CompanyDocuments {
  constructor(store, files = null) {
    this.store = store;
    this.db = store.db;
    this.files = files;
    this.select = files ? fileSelect : legacySelect;
  }

  requireCompany(id) {
    if (!this.db.prepare("SELECT 1 FROM owners WHERE type = 'company' AND id = ?").get(id)) {
      throw notFound('الشركة غير موجودة.');
    }
  }

  list(companyId, permissions) {
    requireAccess(canRead(permissions));
    this.requireCompany(companyId);
    const today = riyadhDay();
    return this.db.prepare(`${this.select} WHERE d.company_id = ? ORDER BY d.archived, d.due_date IS NULL, d.due_date, d.name, d.id`)
      .all(companyId).map((row) => presentDocument(row, today));
  }

  save(companyId, payload, actor, permissions, id = null) {
    requireAccess(permissions.has('owners:view') && permissions.has('company_docs:edit'));
    requireBody(payload);
    const saved = this.store.transaction(() => {
      const savedId = this.write(companyId, payload, actor, id);
      if (!canRead(permissions)) return { id: savedId };
      return presentDocument(this.db.prepare(`${this.select} WHERE d.id = ?`).get(savedId), riyadhDay());
    });
    if (id) this.files?.flushDeletions();
    return saved;
  }

  write(companyId, payload, actor, id) {
    this.requireCompany(companyId);
    const prior = id ? this.db.prepare('SELECT * FROM company_documents WHERE company_id = ? AND id = ?').get(companyId, id) : null;
    if (id && !prior) throw notFound('مستند الشركة غير موجود.');
    const existing = payload.file != null && prior && (this.files ? this.files.attachment('owners', id) :
      this.db.prepare('SELECT 1 FROM company_document_attachments WHERE document_id = ?').get(id));
    if (existing) {
      const message = this.files ? 'استخدم إصدارات المستند لرفع نسخة جديدة.' : 'أضف مستندًا جديدًا للاحتفاظ بنسخة أخرى.';
      throw validation({ file: message }, 409);
    }
    const document = readDocument(payload, prior, 'due_date');
    const attachment = readDocumentFile(payload.file, document.name, payload.version_number);
    const savedId = id || randomUUID();
    const changed = prior ? fields.filter((key) => document[key] !== prior[key]) : fields;
    if (!prior) {
      const columns = ['id', 'company_id', ...fields];
      this.db.prepare(`INSERT INTO company_documents (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
        .run(savedId, companyId, ...fields.map((key) => document[key]));
    } else if (changed.length) {
      this.db.prepare(`UPDATE company_documents SET ${changed.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`)
        .run(...changed.map((key) => document[key]), savedId);
    }
    if (attachment && this.files) {
      this.files.attach('owners', companyId, savedId, attachment);
    } else if (attachment) {
      this.db.prepare('INSERT INTO company_document_attachments (document_id, filename, mime_type, size, data) VALUES (?, ?, ?, ?, ?)')
        .run(savedId, attachment.filename, attachment.mime_type, attachment.size, attachment.data);
    } else if (prior && changed.includes('name')) {
      this.files?.syncDocumentPaths('owners', companyId, savedId);
    }
    this.audit(savedId, companyId, actor, prior ? 'update' : 'create', attachment ? [...changed, 'file'] : changed);
    return savedId;
  }

  delete(companyId, documentId, actor, permissions, attachmentOnly = false) {
    requireAccess(permissions.has('owners:view') && permissions.has('company_docs:edit'));
    this.store.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM company_documents WHERE company_id = ? AND id = ?').get(companyId, documentId)) {
        throw notFound('مستند الشركة غير موجود.');
      }
      this.store.trash?.capture('company_documents', actor, documentId, { parentId: companyId, attachmentOnly });
      const current = attachmentOnly ? this.files?.attachment('owners', documentId) : null;
      const detached = this.files?.detach('owners', companyId, documentId, current?.id);
      const legacy = this.db.prepare('DELETE FROM company_document_attachments WHERE document_id = ?').run(documentId).changes;
      if (attachmentOnly) {
        if (!detached && !legacy) throw notFound('المرفق غير موجود.');
        this.audit(documentId, companyId, actor, 'update', ['file']);
      } else {
        this.db.prepare('DELETE FROM company_documents WHERE company_id = ? AND id = ?').run(companyId, documentId);
        this.audit(documentId, companyId, actor, 'delete', detached || legacy ? ['file'] : []);
      }
    });
    this.files?.flushDeletions();
  }

  deleteAttachment(companyId, documentId, actor, permissions) {
    this.delete(companyId, documentId, actor, permissions, true);
  }

  download(companyId, documentId, permissions) {
    requireAccess(canRead(permissions));
    if (this.files) return this.files.download('owners', companyId, documentId);
    const row = this.db.prepare(`SELECT d.name, c.name AS company_name, f.mime_type, f.size, f.data FROM company_document_attachments f
      JOIN company_documents d ON d.id = f.document_id JOIN owners c ON c.id = d.company_id
      WHERE c.type = 'company' AND d.company_id = ? AND d.id = ?`).get(companyId, documentId);
    if (!row) throw notFound('المرفق غير موجود.');
    const { name, company_name, mime_type, size, data } = row;
    return { filename: documentFilename(name, mime_type, company_name), mime_type, size, data: Buffer.from(data) };
  }

  alerts(permissions) {
    if (!canRead(permissions)) return [];
    const today = riyadhDay();
    const rows = this.db.prepare(`SELECT c.id, c.name, d.id AS document_id, d.name AS subtitle, d.due_date AS date
      FROM company_documents d JOIN owners c ON d.company_id = c.id
      WHERE d.archived = 0 AND c.type = 'company' AND d.due_date <> '' AND d.due_date < ?
      ORDER BY d.due_date, c.name, d.name, d.id`).all(dateAfter(today, 30));
    return rows.map((row) => ({ ...row, kind: 'owners', status: deadlineStatus(row.date, today) }));
  }

  audit(recordId, companyId, actor, event, changed) {
    if (!changed.length && event !== 'delete') return;
    this.db.prepare(`INSERT INTO company_document_events (event_type, record_id, company_id, actor, changed_fields, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(event, recordId, companyId, actor, JSON.stringify(changed), new Date().toISOString());
  }

  listAudit(permissions) {
    requireAccess(permissions.has('users:admin'));
    return this.db.prepare('SELECT * FROM company_document_events ORDER BY id DESC LIMIT 250').all()
      .map((row) => ({ ...row, kind: 'company_documents', changed_fields: JSON.parse(row.changed_fields) }));
  }

  seed() {
    this.store.transaction(() => {
      const key = 'seed_company_documents_v1';
      if (this.db.prepare('SELECT 1 FROM app_metadata WHERE key = ?').get(key)) return;
      const company = this.db.prepare("SELECT id FROM owners WHERE type = 'company' ORDER BY name <> 'ينمو العقارية', name, id LIMIT 1").get();
      if (!company) return;
      if (!this.db.prepare('SELECT 1 FROM company_documents LIMIT 1').get()) {
        const today = riyadhDay();
        this.write(company.id, { category: 'constitutional_document', name: 'عقد تأسيس تجريبي' }, 'demo', null);
        this.write(company.id, { category: 'commercial_registration', name: 'السجل التجاري التجريبي', due_date: dateAfter(today, 22) }, 'demo', null);
      }
      this.db.prepare('INSERT INTO app_metadata (key, value) VALUES (?, ?)').run(key, '1');
    });
  }
}
