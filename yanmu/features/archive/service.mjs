import { ArchiveDocuments, matchesDocument } from './documents.mjs';
import { randomUUID } from 'node:crypto';
import { DomainError, normalizeSearch } from '../../shared/domain.mjs';
import { requireBody, validation } from '../../shared/input.mjs';
import { archiveCode, archiveNumber, parseRegister, textLimits } from './register.mjs';

const fields = ['cabinet_no', 'file_no', ...Object.keys(textLimits)];
const sortOrders = {
  location: 'cabinet_no, file_no',
  reverse: 'cabinet_no DESC, file_no DESC',
  name: 'yanmu_search_normalized(name), cabinet_no, file_no',
  recent: 'updated_at DESC, cabinet_no, file_no',
};
const pageSize = 24;
const noted = "(trim(notes) <> '' OR trim(extra_notes) <> '')";

function requireView(permissions) {
  if (!permissions.has('archive:view')) throw new DomainError('ليست لديك صلاحية عرض الأرشيف.', 403);
}

function requireEdit(permissions) {
  requireView(permissions);
  if (!permissions.has('archive:edit')) throw new DomainError('ليست لديك صلاحية تعديل الأرشيف.', 403);
}

function values(payload, current) {
  const errors = {};
  const result = {};
  for (const key of ['cabinet_no', 'file_no']) {
    result[key] = archiveNumber(Object.hasOwn(payload, key) ? payload[key] : current?.[key]);
    if (!result[key]) errors[key] = 'أدخل رقمًا صحيحًا من 1 إلى 999999.';
  }
  for (const [key, max] of Object.entries(textLimits)) {
    const value = Object.hasOwn(payload, key) ? payload[key] : current?.[key] ?? '';
    if (typeof value !== 'string' || value.includes('\0') || value.length > max) {
      errors[key] = `أدخل نصًا حتى ${max} حرفًا.`;
    } else if (key === 'name' && !value.trim() && (!current || current.name.trim())) {
      errors.name = 'أدخل بيان الملف أو اكتب «فارغ» لتخصيص مكان فارغ.';
    } else {
      // An unrelated edit must not rewrite whitespace or Excel line endings.
      result[key] = current && current[key].replace(/\r\n?/g, '\n') === value ? current[key] : value;
    }
  }
  if (Object.keys(errors).length) throw validation(errors);
  return result;
}

function querySpec(query) {
  const filters = [], params = [];
  if (query.get('cabinet')) {
    const cabinet = archiveNumber(query.get('cabinet'));
    if (!cabinet) throw new DomainError('رقم الدولاب غير صالح.');
    filters.push('cabinet_no = ?');
    params.push(cabinet);
  }
  const state = query.get('state');
  if (state === 'notes') filters.push(noted);
  else if (state === 'documents') filters.push('EXISTS (SELECT 1 FROM archive_documents WHERE archive_id=archive_files.id)');
  else if (state === 'no_documents') filters.push('NOT EXISTS (SELECT 1 FROM archive_documents WHERE archive_id=archive_files.id)');
  else if (state) {
    if (!['filed', 'unnamed', 'vacant'].includes(state)) throw new DomainError('حالة الملف غير صالحة.');
    filters.push('state = ?');
    params.push(state);
  }
  const raw = query.get('q') || '';
  if (raw.length > 160) throw new DomainError('الحد الأقصى للبحث 160 حرفًا.');
  const term = normalizeSearch(raw);
  const code = archiveCode(term);
  if (code) {
    // A reference such as 2026-017 can look like a cabinet/file number.
    filters.push(`(code = ? OR yanmu_search_normalized(source_code) IN (?, ?) OR EXISTS (
      SELECT 1 FROM archive_documents d WHERE d.archive_id=archive_files.id
      AND yanmu_search_normalized(d.reference_number)=?))`);
    params.push(code, code, term, term);
  } else if (term) {
    filters.push(`NOT EXISTS (SELECT 1 FROM json_each(?) t
      WHERE instr(yanmu_search_normalized(concat_ws(' ', name, notes, extra_notes, code, source_code)), t.value) = 0
      AND NOT EXISTS (SELECT 1 FROM archive_documents d WHERE d.archive_id=archive_files.id AND ${matchesDocument('d','t.value')}))`);
    params.push(JSON.stringify(term.split(' ')));
  }
  const sort = query.get('sort') || 'location';
  if (!Object.hasOwn(sortOrders, sort)) throw new DomainError('ترتيب غير صالح.');
  return {
    from: 'FROM archive_files' + (filters.length ? ' WHERE ' + filters.join(' AND ') : ''),
    order: sortOrders[sort], params,
  };
}

function assertCurrent(row, revision) {
  if (String(row.revision) !== String(revision)) {
    throw new DomainError('تغيّر الملف بعد فتحه. أعد فتحه لمراجعة أحدث بياناته قبل المتابعة.', 409);
  }
}

export function logArchiveEvent(db, row, event, actor, changed = []) {
  db.prepare(`INSERT INTO archive_events (record_id, actor, occurred_at, event_type, changed_fields, snapshot)
    VALUES (?, ?, ?, ?, ?, ?)`).run(row.id, actor, new Date().toISOString(), event, JSON.stringify(changed), JSON.stringify(row));
}

export function archiveAudit(db, permissions, { unlimited = false } = {}) {
  if (!permissions.has('users:admin') || !permissions.has('archive:view')) return [];
  return db.prepare(`SELECT id, 'archive' AS kind, record_id, actor, occurred_at, event_type, changed_fields
    FROM archive_events WHERE event_type <> 'import_row' ORDER BY id DESC ${unlimited ? '' : 'LIMIT 300'}`)
    .all().map((row) => ({ ...row, changed_fields: JSON.parse(row.changed_fields) }));
}

export class Archive {
  constructor(store) {
    this.store = store;
    this.db = store.db;
    this.documents = new ArchiveDocuments(this);
  }

  list(query, permissions, { report = false } = {}) {
    requireView(permissions);
    const { from, order, params } = querySpec(query);
    const sql = `SELECT * ${from} ORDER BY ${order}`;
    if (report) return this.db.prepare(sql).all(...params);
    const cabinets = this.db.prepare(`SELECT cabinet_no, count(*) AS total, max(file_no) AS last_file,
      sum(state = 'vacant') AS vacant, sum(state = 'unnamed') AS unnamed,
      sum(${noted}) AS with_notes FROM archive_files GROUP BY cabinet_no ORDER BY cabinet_no`).all();
    const total = this.db.prepare(`SELECT count(*) AS total ${from}`).get(...params).total;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pages, archiveNumber(query.get('page')) || 1);
    const files = this.db.prepare(`SELECT page.*, (SELECT count(*) FROM archive_documents WHERE archive_id=page.id) AS document_count
      FROM (${sql} LIMIT ? OFFSET ?) page`).all(...params, pageSize, (page - 1) * pageSize);
    const documents = this.db.prepare(`SELECT count(*) AS total, count(DISTINCT archive_id) AS files
      FROM archive_documents WHERE archive_id IS NOT NULL`).get();
    return { files, cabinets, total, page, pages, page_size: pageSize, documents };
  }

  find(id) {
    const row = this.db.prepare('SELECT * FROM archive_files WHERE id = ?').get(id);
    if (!row) throw new DomainError('لم يعد هذا الملف موجودًا في الأرشيف.', 404);
    return row;
  }

  detail(id, permissions) {
    requireView(permissions);
    const file = this.find(id);
    const history = this.db.prepare(`SELECT event_type, occurred_at, actor, snapshot, changed_fields
      FROM archive_events WHERE record_id = ? ORDER BY id DESC`).all(id).map((event) => ({
      ...event, snapshot: JSON.parse(event.snapshot), changed_fields: JSON.parse(event.changed_fields),
    }));
    const { count } = this.db.prepare('SELECT count(*) AS count FROM archive_documents WHERE archive_id=?').get(id);
    return { ...file, history, document_count: count };
  }

  insert(row, now) {
    const id = randomUUID();
    return this.db.prepare(`INSERT INTO archive_files
      (id, cabinet_no, file_no, name, notes, extra_notes, source_code, source_row, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`)
      .get(id, row.cabinet_no, row.file_no, row.name, row.notes, row.extra_notes, row.source_code ?? null, row.source_row ?? null, now);
  }

  save(payload, actor, permissions, id) {
    requireEdit(permissions);
    requireBody(payload);
    const result = this.store.transaction(() => {
      const current = id ? this.find(id) : null;
      if (current) assertCurrent(current, payload.revision);
      const row = values(payload, current);
      const occupied = this.db.prepare('SELECT id FROM archive_files WHERE cabinet_no = ? AND file_no = ?')
        .get(row.cabinet_no, row.file_no);
      if (occupied && occupied.id !== id) {
        const message = `الملف ${row.file_no} مسجّل في الدولاب ${row.cabinet_no}. افتح الملف لتعديله أو اختر رقمًا آخر.`;
        throw new DomainError(message, 409, { file_no: message });
      }
      const changed = fields.filter((key) => row[key] !== current?.[key]);
      if (!changed.length) return current;
      const now = new Date().toISOString();
      const saved = current ? this.db.prepare(`UPDATE archive_files SET cabinet_no = ?, file_no = ?, name = ?,
        notes = ?, extra_notes = ?, revision = revision + 1, updated_at = ? WHERE id = ? RETURNING *`)
        .get(row.cabinet_no, row.file_no, row.name, row.notes, row.extra_notes, now, id) : this.insert(row, now);
      if (current && changed.includes('name')) this.store.files.syncArchiveFolder(saved);
      logArchiveEvent(this.db, saved, current ? 'update' : 'create', actor, changed);
      return saved;
    });
    if (id) this.store.files.flushDeletions();
    return result;
  }

  remove(id, revision, actor, permissions) {
    requireEdit(permissions);
    if (!permissions.has('archive:delete')) throw new DomainError('ليست لديك صلاحية حذف ملفات الأرشيف.', 403);
    return this.store.transaction(() => {
      const file = this.find(id);
      assertCurrent(file, revision);
      this.store.trash.capture('archive_files', actor, id);
      logArchiveEvent(this.db, file, 'delete', actor);
      this.db.prepare('DELETE FROM archive_files WHERE id = ?').run(id);
      return { ok: true };
    });
  }

  importWorkbook(bytes, actor, permissions, confirmation) {
    requireEdit(permissions);
    if (!permissions.has('users:admin')) throw new DomainError('استيراد الفهرس متاح للمدير فقط.', 403);
    const { rows, summary } = parseRegister(bytes);
    if (confirmation != null && confirmation !== summary.digest) {
      throw new DomainError('تغيّر الملف منذ المعاينة. أعد اختياره.', 409);
    }
    return this.store.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM archive_events WHERE event_type = 'archive_import' AND record_id = ?").get(summary.digest)) {
        throw new DomainError('تم استيراد هذا الفهرس من قبل. لم تتغيّر أي بيانات.', 409);
      }
      const used = this.db.prepare('SELECT code FROM archive_files WHERE cabinet_no = ? AND file_no = ?');
      for (const row of rows) {
        const existing = used.get(row.cabinet_no, row.file_no);
        if (existing) throw new DomainError(`الرقم ${existing.code} موجود في الأرشيف. لم يتم استيراد أي صف.`, 409);
      }
      if (confirmation == null) return summary;
      const now = new Date().toISOString();
      for (const row of rows) logArchiveEvent(this.db, this.insert(row, now), 'import_row', actor);
      logArchiveEvent(this.db, { id: summary.digest, ...summary }, 'archive_import', actor, ['cabinet_no', 'file_no', 'name', 'notes', 'extra_notes']);
      return summary;
    });
  }
}
