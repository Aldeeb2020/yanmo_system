import { createHash } from 'node:crypto';
import { validation } from '../../shared/input.mjs';
import { readDocumentFile } from './input.mjs';
import { requireVersionNumber } from '../../files/storage.mjs';
import { DomainError } from '../../shared/domain.mjs';

const scopes = {
  assets: { table: 'asset_documents', parent: 'asset_id' },
  owners: { table: 'company_documents', parent: 'company_id' },
  cars: { table: 'record_documents', parent: 'record_id' },
  people: { table: 'record_documents', parent: 'record_id' },
};

export function requireVersionAccess(kind, action, permissions) {
  const scope = kind === 'owners' ? 'company_docs' : kind === 'assets' ? 'assets' : 'record_docs';
  const permission = `${scope}:${action}`;
  if (!permissions.has(permission) || (kind !== 'assets' && !permissions.has(`${kind}:view`)) ||
      (kind === 'people' && !permissions.has('sensitive:view'))) {
    throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
  }
}

export class DocumentVersions {
  constructor(store, files, audit) {
    this.store = store;
    this.db = store.db;
    this.files = files;
    this.audit = audit;
  }

  document(kind, recordId, documentId) {
    const { table, parent } = scopes[kind];
    const sharedTable = table === 'record_documents';
    const document = this.db.prepare(`SELECT name FROM ${table} WHERE id = ? AND ${parent} = ?${sharedTable ? ' AND kind = ?' : ''}`)
      .get(documentId, recordId, ...(sharedTable ? [kind] : []));
    if (!document) throw new DomainError('المستند غير موجود في هذا السجل.', 404);
    return document;
  }

  list(kind, recordId, documentId) {
    this.document(kind, recordId, documentId);
    return this.files.listVersions(kind, recordId, documentId);
  }

  download(kind, recordId, documentId, versionId) {
    this.document(kind, recordId, documentId);
    return this.files.download(kind, recordId, documentId, versionId);
  }

  upload(kind, recordId, documentId, file, actor, uploadId, versionNumber) {
    if (uploadId !== undefined && (typeof uploadId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadId))) {
      throw new DomainError('معرّف رفع النسخة غير صالح.', 400);
    }
    const id = uploadId?.toLowerCase();
    this.store.transaction(() => {
      const document = this.document(kind, recordId, documentId);
      if (versionNumber !== undefined) requireVersionNumber(versionNumber);
      const attachment = readDocumentFile(file, document.name);
      if (!attachment) throw validation({ file: 'اختر الملف المطلوب رفعه.' });
      if (id) {
        const existing = this.db.prepare(`SELECT kind, record_id, document_id, mime_type, sha256, original_filename
          FROM record_files WHERE id = ?`).get(id);
        if (existing) {
          const sameDocument = existing.kind === kind && existing.record_id === recordId && existing.document_id === documentId;
          const sameFile = existing.mime_type === attachment.mime_type && existing.original_filename === attachment.original_filename &&
            existing.sha256 === createHash('sha256').update(attachment.data).digest('hex');
          if (sameDocument && sameFile) return;
          throw new DomainError('معرّف الرفع مستخدم لنسخة أخرى. اختر الملف مرة أخرى.', 409);
        }
        if (this.db.prepare('SELECT 1 FROM trash_attachment_versions WHERE version_id = ?').get(id)) {
          throw new DomainError('معرّف الرفع مستخدم لنسخة في سلة المحذوفات.', 409);
        }
      }
      this.audit(kind, recordId, documentId, actor, ['file']);
      this.files.attach(kind, recordId, documentId, attachment, { id, versionNumber });
    });
    this.files.flushDeletions();
  }

  reorder(kind, recordId, documentId, versionIds, actor) {
    this.store.transaction(() => {
      this.document(kind, recordId, documentId);
      this.files.reorder(kind, recordId, documentId, versionIds);
      this.audit(kind, recordId, documentId, actor, ['version_order']);
    });
  }

  rename(kind, recordId, documentId, versionId, versionNumber, actor, swapWithVersionId) {
    this.store.transaction(() => {
      this.document(kind, recordId, documentId);
      if (this.files.renameVersion(kind, recordId, documentId, versionId, versionNumber, swapWithVersionId)) {
        this.audit(kind, recordId, documentId, actor, ['version_number']);
      }
    });
    this.files.flushDeletions();
  }

  remove(kind, recordId, documentId, versionId, actor) {
    this.store.transaction(() => {
      this.document(kind, recordId, documentId);
      this.store.trash.capture(scopes[kind].table, actor, documentId, {
        parentId: recordId, recordKind: kind, attachmentOnly: true, versionId,
      });
      if (!this.files.detach(kind, recordId, documentId, versionId)) throw new DomainError('الإصدار غير موجود.', 404);
      this.audit(kind, recordId, documentId, actor, ['file']);
    });
    this.files.flushDeletions();
  }
}
