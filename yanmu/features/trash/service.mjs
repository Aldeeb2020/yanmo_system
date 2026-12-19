import { randomUUID } from 'node:crypto';
import { DomainError } from '../../shared/domain.mjs';
import { documentFilename } from '../../files/storage.mjs';
import { touchArchive } from '../archive/documents.mjs';
import { logArchiveEvent } from '../archive/service.mjs';

const recordKinds = new Set(['cars', 'people', 'owners', 'assets', 'users']);
const documentParents = {
  asset_documents: 'asset_id', company_documents: 'company_id', record_documents: 'record_id',
};
const dates = { attendance_terms: 'effective_month', attendance_days: 'date' };
const tables = new Set([...recordKinds, ...Object.keys(documentParents), ...Object.keys(dates),
  'attendance_employees', 'attendance_company_settings', 'personal_board_cards', 'archive_files', 'archive_documents']);

function requireAdmin(permissions) {
  if (!permissions.has('users:admin')) throw new DomainError('سلة المحذوفات متاحة لإدارة النظام.', 403);
}

function conflict() {
  return new DomainError('تعذّر الاسترجاع. استرجع السجل المرتبط أولًا أو راجع السجل النشط الذي يستخدم نفس البيانات.', 409);
}

export class Trash {
  constructor(store, files) {
    this.store = store;
    this.db = store.db;
    this.files = files;
  }

  list(permissions) {
    requireAdmin(permissions);
    return this.db.prepare(`SELECT id, kind, title, actor, deleted_at FROM trash_entries
      WHERE kind NOT IN ('archive_files','archive_documents') OR ? ORDER BY deleted_at DESC, id`).all(Number(permissions.has('archive:view')));
  }

  capture(kind, actor, recordId, { parentId, recordKind, date, attachmentOnly = false, versionId, includeSettings = true } = {}) {
    if (!this.db.isTransaction) throw new Error('Trash capture requires the delete transaction.');
    if (!tables.has(kind)) throw new Error('Unsupported trash entry kind.');
    const snapshot = [];
    const collect = (table, predicate, ...parameters) => {
      const rows = this.db.prepare(`SELECT * FROM ${table} WHERE ${predicate}`).all(...parameters);
      snapshot.push(...rows.map((row) => ({ table, row })));
      return rows[0];
    };
    let title;
    let versions = [];
    let legacyAttachment;
    if (kind === 'archive_files') {
      const file = collect(kind, 'id = ?', recordId);
      if (!file) return;
      title = `${file.code} · ${file.name || 'بلا بيان'}`;
    } else if (kind === 'archive_documents') {
      const doc = this.db.prepare(`SELECT d.name, f.code FROM archive_documents d
        JOIN archive_files f ON f.id=d.archive_id WHERE d.id=? AND f.id=?`).get(recordId, parentId);
      if (!doc) throw new DomainError('المستند غير موجود.', 404);
      title = `${doc.code} · ${doc.name}`;
    } else if (recordKinds.has(kind)) {
      const original = collect(kind, 'id = ?', recordId);
      if (!original) return;
      title = original.name;
      if (kind === 'people') collect('owners', 'person_id = ?', recordId);
      if (kind === 'owners' && includeSettings) collect('attendance_company_settings', 'company_id = ?', recordId);
      if (kind === 'users') collect('personal_board_cards', 'user_id = ?', recordId);
    } else if (Object.hasOwn(documentParents, kind)) {
      const parentColumn = documentParents[kind];
      const scope = kind === 'record_documents' ? ' AND kind = ?' : '';
      const args = [recordId, parentId, ...(scope ? [recordKind] : [])];
      const document = collect(kind, `id = ? AND ${parentColumn} = ?${scope}`, ...args);
      if (!document) return;
      title = document.name;
      const storageKind = kind === 'asset_documents' ? 'assets' : kind === 'company_documents' ? 'owners' : recordKind;
      versions = this.files.versions(storageKind, parentId, recordId);
      if (attachmentOnly) {
        versions = versionId ? versions.filter(({ id }) => id === versionId) : versions.slice(-1);
        if (versionId && !versions.length) return;
        if (versionId) title = `${title} - نسخة ${versions[0].version_number}`;
        snapshot.length = 0;
      }
      if (!versions.length) legacyAttachment = this.readLegacyAttachment(storageKind, recordId);
      if (attachmentOnly && !versions.length && !legacyAttachment) return;
    } else if (kind === 'attendance_company_settings') {
      if (!collect(kind, 'company_id = ? AND effective_month = ?', recordId, date)) return;
      const company = this.db.prepare('SELECT name FROM owners WHERE id = ?').get(recordId);
      title = `${company.name} · ${date}`;
    } else {
      const match = 'company_id = ? AND person_id = ?';
      if (kind === 'attendance_employees') {
        if (!collect(kind, match, parentId, recordId)) return;
        collect('attendance_terms', match, parentId, recordId);
        collect('attendance_days', match, parentId, recordId);
      } else if (!collect(kind, `${match} AND ${dates[kind]} = ?`, parentId, recordId, date)) return;
      const person = this.db.prepare('SELECT name FROM people WHERE id = ?').get(recordId);
      const company = this.db.prepare('SELECT name FROM owners WHERE id = ?').get(parentId);
      title = [person.name, company.name, date].filter(Boolean).join(' · ');
    }

    const id = randomUUID();
    this.db.prepare('INSERT INTO trash_entries (id, kind, title, actor, deleted_at, snapshot) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, attachmentOnly ? 'attachments' : kind, title, actor, new Date().toISOString(), JSON.stringify(snapshot));
    if (kind === 'archive_files' || kind === 'archive_documents') {
      const parent = kind === 'archive_files' ? recordId : parentId;
      this.db.prepare(`UPDATE archive_documents SET archive_id=NULL, trash_id=?, revision=revision+1
        WHERE archive_id=? AND (? IS NULL OR id=?)`).run(id, parent, kind === 'archive_files' ? null : recordId, recordId);
    }
    if (versions.length) {
      const archive = this.db.prepare(`INSERT INTO trash_attachment_versions
        (entry_id, version_id, kind, record_id, document_id, position, uploaded_at, filename, mime_type, data, exclusive_restore, original_filename, version_number)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      const exclusiveRestore = Number(attachmentOnly && !versionId && versions[0].position === 1);
      for (const version of versions) {
        archive.run(id, version.id, version.kind, parentId, recordId, version.position, version.uploaded_at,
          version.filename, version.mime_type, this.files.readEntry(version), exclusiveRestore, version.original_filename, version.version_number);
      }
    } else if (legacyAttachment) {
      this.db.prepare('INSERT INTO trash_attachments (entry_id, kind, record_id, document_id, filename, mime_type, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(id, legacyAttachment.kind, parentId, recordId, legacyAttachment.filename, legacyAttachment.mime_type, legacyAttachment.data);
    }
    return id;
  }

  readLegacyAttachment(kind, documentId) {
    const legacyTable = kind === 'assets' ? 'asset_attachments' : kind === 'owners' ? 'company_document_attachments' : null;
    const legacy = legacyTable && this.db.prepare(`SELECT filename, mime_type, data FROM ${legacyTable} WHERE document_id = ?`).get(documentId);
    return legacy ? { ...legacy, kind } : null;
  }

  insertSnapshot({ table, row }) {
    if (!tables.has(table)) throw new Error('Unsupported table in trash snapshot.');
    if (table === 'assets' && this.store.assetOwnerSchema() === 30 && row.owner_type === 'company' && !row.owner_company_id) {
      const company = this.db.prepare("SELECT id, name FROM owners WHERE id = ? AND type = 'company'").get(row.company_id ?? null);
      if (!company) throw conflict();
      row = { ...row, owner_company_id: company.id, owner_name: company.name };
    }
    if (table === 'record_documents') {
      if (row.kind !== 'cars' && row.kind !== 'people') throw new Error('Invalid record document kind.');
      if (!this.db.prepare(`SELECT 1 FROM ${row.kind} WHERE id = ?`).get(row.record_id)) throw conflict();
      this.files.ensureRecord(row.kind, row.record_id);
    }
    const columns = this.db.prepare(`PRAGMA table_info(${table})`).all().map(({ name }) => name)
      .filter((column) => Object.hasOwn(row, column));
    this.db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(...columns.map((column) => row[column]));
    if (recordKinds.has(table) && table !== 'users' && (table !== 'owners' || row.type === 'company')) {
      this.files.ensureRecord(table, row.id, row.name, true);
    }
  }

  restoreAttachment(attachment) {
    const { kind, record_id: parentId, document_id: documentId, version_id: versionId } = attachment;
    const table = kind === 'assets' ? 'asset_documents' : kind === 'owners' ? 'company_documents' : 'record_documents';
    const scope = table === 'record_documents' ? ' AND kind = ?' : '';
    const document = this.db.prepare(`SELECT name FROM ${table} WHERE id = ? AND ${documentParents[table]} = ?${scope}`)
      .get(documentId, parentId, ...(scope ? [kind] : []));
    const current = this.files.attachment(kind, documentId);
    if (!document || (current && (!versionId || attachment.exclusive_restore))) throw conflict();
    const position = Math.min(attachment.position || 1, (current?.position || 0) + 1);
    let versionNumber = attachment.version_number ?? undefined;
    if (versionNumber === undefined && attachment.position) {
      // Archive entries predating stable numbers kept only the historical sorting position.
      const used = this.files.versions(kind, parentId, documentId).some((row) => row.version_number === attachment.position);
      if (!used) versionNumber = attachment.position;
    }
    return this.files.attach(kind, parentId, documentId, {
      filename: documentFilename(document.name, attachment.mime_type), mime_type: attachment.mime_type,
      original_filename: attachment.original_filename,
      data: Buffer.from(attachment.data), size: attachment.data.length,
    }, { id: versionId, position, versionNumber, uploadedAt: attachment.uploaded_at ?? null });
  }

  restore(id, permissions, actor) {
    requireAdmin(permissions);
    try {
      this.store.transaction(() => {
        const entry = this.db.prepare('SELECT kind, title, snapshot FROM trash_entries WHERE id = ?').get(id);
        if (!entry) throw new DomainError('السجل غير موجود في سلة المحذوفات.', 404);
        const archive = ['archive_files', 'archive_documents'].includes(entry.kind);
        if (archive && (!permissions.has('archive:view') || !permissions.has('archive:edit'))) {
          throw new DomainError('استرجاع الملف يتطلب صلاحية تعديل الأرشيف.', 403);
        }
        const snapshot = JSON.parse(entry.snapshot);
        for (const item of snapshot) {
          if (item.table === 'archive_files') {
            const { row } = item;
            if (this.db.prepare('SELECT 1 FROM archive_files WHERE cabinet_no = ? AND file_no = ?').get(row.cabinet_no, row.file_no)) {
              throw new DomainError(`الرقم ${row.code} مستخدم حاليًا. غيّر رقم الملف النشط قبل الاسترجاع.`, 409);
            }
            row.revision++;
            row.updated_at = new Date().toISOString();
            logArchiveEvent(this.db, row, 'restore', actor);
          }
          this.insertSnapshot(item);
          if (item.table === 'archive_files') this.files.syncArchiveFolder(item.row);
        }
        if (archive) {
          const doc = this.db.prepare('SELECT origin_id FROM archive_documents WHERE trash_id=? LIMIT 1').get(id);
          if (entry.kind === 'archive_documents') {
            if (!doc || !this.db.prepare('SELECT 1 FROM archive_files WHERE id=?').get(doc.origin_id)) throw conflict();
            const duplicate = this.db.prepare(`SELECT 1 FROM archive_documents old
              JOIN archive_document_versions v ON v.document_id=old.id
              JOIN archive_document_versions other ON other.sha256=v.sha256
              JOIN archive_documents active ON active.id=other.document_id AND active.archive_id=old.origin_id
              WHERE old.trash_id=? LIMIT 1`).get(id);
            if (duplicate) throw new DomainError('توجد نسخة مطابقة في الملف. راجع المستند الحالي قبل الاسترجاع.', 409);
            touchArchive(this.db, doc.origin_id);
            this.store.auditLog?.write({ section: 'archive', action: 'restore_file', actor, recordId: doc.origin_id, title: entry.title });
          }
          this.db.prepare(`UPDATE archive_documents SET archive_id=origin_id, trash_id=NULL, revision=revision+1
            WHERE trash_id=?`).run(id);
        }
        const attachment = this.db.prepare('SELECT * FROM trash_attachments WHERE entry_id = ?').get(id);
        if (attachment) this.restoreAttachment(attachment);
        const versions = this.db.prepare('SELECT version_id, kind, document_id FROM trash_attachment_versions WHERE entry_id = ? ORDER BY position').all(id);
        const getVersion = this.db.prepare('SELECT * FROM trash_attachment_versions WHERE entry_id = ? AND version_id = ?');
        for (const { version_id: versionId } of versions) {
          this.restoreAttachment(getVersion.get(id, versionId));
        }
        this.store.auditLog?.restore(entry, snapshot, attachment ?? versions[0], actor);
        this.db.prepare('DELETE FROM trash_entries WHERE id = ?').run(id);
      });
    } catch (error) {
      if ((error.errcode & 255) === 19) throw conflict();
      throw error;
    }
    this.files.flushDeletions();
    return { ok: true };
  }
}
