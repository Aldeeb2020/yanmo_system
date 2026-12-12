import { randomUUID } from 'node:crypto';
import { DomainError, expiryStatus, normalizeDigits, riyadhDay } from '../../shared/domain.mjs';
import { input, requireBody, validation } from '../../shared/input.mjs';
import { dateAfter, readDocument, readDocumentFile } from '../documents/input.mjs';
import { attachmentFilename, documentFilename } from '../../files/storage.mjs';

const propertyTypes = ['land', 'building', 'unit'];
const uses = ['residential', 'commercial', 'mixed', 'industrial', 'agricultural', 'other'];
const assetStates = ['active', 'sold', 'archived'];
const ownerTypes = ['company', 'person'];
const legacyAssetFields = [
  'name', 'company_id', 'owner_type', 'owner_name', 'property_type', 'use', 'city', 'district', 'address',
  'area', 'parcel_number', 'plan_number', 'deed_number', 'registry_number', 'notes', 'state'
];
const linkedAssetFields = [...legacyAssetFields, 'owner_company_id', 'owner_person_id'];
const assetFields = linkedAssetFields.filter((key) => key !== 'company_id');
const documentFields = ['category', 'name', 'authority', 'reference_number', 'issue_date', 'expiry_date', 'notes', 'archived'];
export const assetOwnerNameSql = `CASE a.owner_type WHEN 'company' THEN coalesce(oc.name, a.owner_name)
  ELSE coalesce(op.name, a.owner_name) END`;
export const assetOwnershipSource = `assets a LEFT JOIN owners oc ON oc.id = a.owner_company_id
  LEFT JOIN people op ON op.id = a.owner_person_id`;
const legacyAssetOwnerNameSql = "CASE a.owner_type WHEN 'company' THEN c.name ELSE a.owner_name END";
const companyOwnerId = {
  6: "CASE WHEN a.owner_type = 'company' THEN a.company_id END",
  29: "CASE WHEN a.owner_type = 'company' THEN coalesce(a.owner_company_id, a.company_id) END",
  30: 'a.owner_company_id',
};
const assetSelect = {
  6: `SELECT a.*, c.name AS company_name, ${legacyAssetOwnerNameSql} AS registered_owner_name
    FROM assets a JOIN owners c ON c.id = a.company_id`,
  29: `SELECT a.*, c.name AS company_name, ${assetOwnerNameSql} AS registered_owner_name
    FROM assets a LEFT JOIN owners c ON c.id = a.company_id
    LEFT JOIN owners oc ON oc.id = ${companyOwnerId[29]}
    LEFT JOIN people op ON op.id = a.owner_person_id`,
  30: `SELECT a.*, a.owner_company_id AS company_id, oc.name AS company_name, ${assetOwnerNameSql} AS registered_owner_name
    FROM ${assetOwnershipSource}`,
};
const documentColumns = 'd.*, a.name AS asset_name, f.filename, f.mime_type, f.size';
const documentSource = 'FROM asset_documents d JOIN assets a ON a.id = d.asset_id';
const legacyDocumentSelect = `SELECT ${documentColumns} ${documentSource}
  LEFT JOIN asset_attachments f ON f.document_id = d.id`;
const fileDocumentSelect = `SELECT ${documentColumns}, f.version_count, f.version_number ${documentSource}
  LEFT JOIN current_record_files f ON f.kind = 'assets' AND f.record_id = d.asset_id AND f.document_id = d.id`;
function requirePermission(permissions, key) {
  if (!permissions.has(key)) throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
}

function missing(message = 'الأصل العقاري غير موجود.') {
  return new DomainError(message, 404);
}

function areaValue(value, errors) {
  if (value == null || value === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') {
    errors.area = 'أدخل مساحة موجبة بالمتر المربع.';
    return null;
  }
  const formatted = normalizeDigits(String(value).trim()).replace('٫', '.');
  if (!formatted) return null;
  const validShape = /^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)(?:\.\d+)?$/.test(formatted);
  const numeric = Number(formatted.replace(/[,٬]/g, ''));
  if (!validShape || !Number.isFinite(numeric) || numeric <= 0) {
    errors.area = 'أدخل مساحة موجبة بالمتر المربع.';
    return null;
  }
  return numeric;
}

function registeredCompany(database, id) {
  return database.prepare("SELECT name FROM owners WHERE id = ? AND type = 'company'").get(id);
}

function readAssetOwner(payload, prior, record, database, errors) {
  const previousOwner = prior?.owner_type === record.owner_type ? prior : null;
  const read = input(payload, previousOwner, errors);
  let companyId = read('owner_company_id', { max: 100 });
  const personId = read('owner_person_id', { max: 100 });
  if (record.owner_type === 'company') {
    if (personId) errors.owner_person_id = 'اختر شركة لتكون المالك المسجل.';
    let companyField = 'owner_company_id';
    if (!companyId && !Object.hasOwn(payload, 'owner_company_id')) {
      if (!previousOwner && record.company_id === undefined && Object.hasOwn(payload, 'company_id')) {
        companyField = 'company_id';
        companyId = read(companyField, { max: 100 });
      } else companyId = previousOwner ? previousOwner.company_id : record.company_id;
    }
    const company = companyId && registeredCompany(database, companyId);
    if (!company) errors[companyField] = 'اختر الشركة المالكة من سجل الشركات.';
    const snapshot = previousOwner?.owner_company_id === companyId && previousOwner?.owner_name;
    return { owner_company_id: companyId, owner_person_id: null, owner_name: snapshot || company?.name || null };
  }
  if (record.owner_type === 'person') {
    if (companyId) errors.owner_company_id = 'اختر فردًا ليكون المالك المسجل.';
    if (personId) {
      const person = database.prepare('SELECT name FROM people WHERE id = ?').get(personId);
      if (!person) errors.owner_person_id = 'اختر المالك من سجل الأفراد.';
      const snapshot = previousOwner?.owner_person_id === personId && previousOwner?.owner_name;
      return { owner_company_id: null, owner_person_id: personId, owner_name: snapshot || person?.name || null };
    }
    const legacyName = input(payload, previousOwner?.owner_person_id ? null : previousOwner, errors)('owner_name', { required: true });
    return { owner_company_id: null, owner_person_id: null, owner_name: legacyName };
  }
  return {};
}

function readAsset(payload, prior, database, schema) {
  requireBody(payload);
  const errors = {};
  const read = input(payload, prior, errors);
  const ownerType = read('owner_type', { required: true, options: ownerTypes });
  const state = Object.hasOwn(payload, 'state') || prior ? read('state', { required: true, options: assetStates }) : 'active';
  const record = {
    name: read('name', { required: true }),
    owner_type: ownerType,
    property_type: read('property_type', { required: true, options: propertyTypes }),
    use: read('use', { required: true, options: uses }),
    city: read('city', { required: true, max: 100 }),
    district: read('district', { max: 100 }),
    address: read('address', { max: 500 }),
    area: Object.hasOwn(payload, 'area') ? areaValue(payload.area, errors) : prior?.area ?? null,
    parcel_number: read('parcel_number', { max: 120, digits: true }),
    plan_number: read('plan_number', { max: 120, digits: true }),
    deed_number: read('deed_number', { max: 120, digits: true }),
    registry_number: read('registry_number', { max: 120, digits: true }),
    notes: read('notes', { max: 4000 }),
    state
  };
  if (schema < 30) {
    record.company_id = read('company_id', { required: schema < 29, max: 100 });
    if (record.company_id && !registeredCompany(database, record.company_id)) errors.company_id = 'اختر شركة من سجل الشركات.';
  }
  if (schema >= 29) Object.assign(record, readAssetOwner(payload, prior, record, database, errors));
  else record.owner_name = ownerType === 'person' ? read('owner_name', { required: true }) : null;
  if (Object.keys(errors).length) throw validation(errors);
  return record;
}

function presentAsset(row) {
  const { registered_owner_name: name, ...asset } = row;
  if (Object.hasOwn(asset, 'owner_company_id') && asset.owner_type === 'company') asset.owner_company_id ??= asset.company_id;
  return { ...asset, owner_name: name };
}

function presentDocument({ asset_name, ...row }, today) {
  const filename = row.filename ? attachmentFilename(row.name, row.mime_type, asset_name, row.version_number, row.version_count) : null;
  return { ...row, filename, version_count: row.version_count ?? Number(Boolean(filename)),
    archived: Boolean(row.archived), status: expiryStatus(row.expiry_date, today) };
}

function writeRecord(database, table, columns, data, prior, id) {
  if (prior) {
    const changed = columns.filter((key) => prior[key] !== data[key]);
    if (changed.length) {
      database.prepare(`UPDATE ${table} SET ${changed.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`)
        .run(...changed.map((key) => data[key]), id);
    }
    return changed;
  }
  const placeholders = Array(columns.length + 1).fill('?').join(', ');
  database.prepare(`INSERT INTO ${table} (id, ${columns.join(', ')}) VALUES (${placeholders})`)
    .run(id, ...columns.map((key) => data[key]));
  return columns;
}

export class Assets {
  constructor(store, files = null) {
    this.store = store;
    this.db = store.db;
    this.files = files;
    this.documentSelect = files ? fileDocumentSelect : legacyDocumentSelect;
  }

  companies(permissions) {
    if (!permissions.has('assets:edit')) requirePermission(permissions, 'assets:view');
    return this.db.prepare("SELECT id, name, type FROM owners WHERE type = 'company' ORDER BY name, id").all();
  }

  ownerOptions(permissions) {
    requirePermission(permissions, 'assets:edit');
    return {
      companies: this.db.prepare("SELECT id, name FROM owners WHERE type = 'company' ORDER BY name, id").all(),
      people: this.db.prepare('SELECT id, name FROM people ORDER BY name, id').all(),
    };
  }

  ownerFilters(permissions) {
    requirePermission(permissions, 'assets:view');
    const schema = this.store.assetOwnerSchema();
    return {
      companies: this.db.prepare(`SELECT DISTINCT o.id, o.name FROM assets a
        JOIN owners o ON o.id = ${companyOwnerId[schema]} WHERE o.type = 'company' ORDER BY o.name, o.id`).all(),
      people: schema < 29 ? [] : this.db.prepare(`SELECT DISTINCT p.id, p.name FROM assets a
        JOIN people p ON p.id = a.owner_person_id ORDER BY p.name, p.id`).all(),
    };
  }

  list(query, permissions) {
    requirePermission(permissions, 'assets:view');
    const schema = this.store.assetOwnerSchema();
    const filters = [];
    const params = [];
    const filterColumns = {
      company_id: schema === 30 ? companyOwnerId[schema] : 'a.company_id',
      owner_company_id: companyOwnerId[schema], owner_person_id: schema >= 29 ? 'a.owner_person_id' : 'NULL',
      owner_type: 'a.owner_type', property_type: 'a.property_type', state: 'a.state',
    };
    for (const [key, column] of Object.entries(filterColumns)) {
      if (typeof query[key] === 'string' && query[key]) {
        filters.push(`${column} = ?`);
        params.push(query[key]);
      }
    }
    const term = normalizeDigits(String(query.q ?? '').trim()).toLowerCase();
    if (term) {
      const columns = ['a.name', schema >= 29 ? assetOwnerNameSql : legacyAssetOwnerNameSql,
        'a.city', 'a.district', 'a.parcel_number', 'a.plan_number', 'a.deed_number', 'a.registry_number'];
      if (schema < 30) columns.push('c.name');
      const pattern = `%${term.replace(/[%_\\]/g, '\\$&')}%`;
      filters.push(`(${columns.map((column) => `yanmu_search_text(${column}) LIKE ? ESCAPE '\\'`).join(' OR ')})`);
      params.push(...columns.map(() => pattern));
    }
    const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
    const paged = /^\d+$/.test(query.limit ?? '');
    if (paged) params.push(Math.max(1, Math.min(500, Number(query.limit))),
      /^\d+$/.test(query.offset ?? '') ? Math.min(1_000_000, Number(query.offset)) : 0);
    return this.db.prepare(`${assetSelect[schema]}${where} ORDER BY a.name, a.id${paged ? ' LIMIT ? OFFSET ?' : ''}`)
      .all(...params).map(presentAsset);
  }

  forCompany(companyId, permissions) {
    return this.list({ owner_company_id: companyId }, permissions);
  }

  get(id, permissions) {
    requirePermission(permissions, 'assets:view');
    const select = assetSelect[this.store.assetOwnerSchema()];
    const row = this.db.prepare(`${select} WHERE a.id = ?`).get(id);
    if (!row) throw missing();
    return { ...presentAsset(row), documents: this.readDocuments(id) };
  }

  save(payload, actor, permissions, id = null) {
    requirePermission(permissions, 'assets:edit');
    const saved = this.store.transaction(() => {
      const savedId = this.writeAsset(payload, actor, id);
      return permissions.has('assets:view') ? this.get(savedId, permissions) : { id: savedId };
    });
    if (id) this.files?.flushDeletions();
    return saved;
  }

  writeAsset(payload, actor, id) {
    const prior = id ? this.db.prepare('SELECT * FROM assets WHERE id = ?').get(id) : null;
    if (id && !prior) throw missing();
    const schema = this.store.assetOwnerSchema();
    const record = readAsset(payload, prior, this.db, schema);
    const savedId = id || randomUUID();
    const fields = schema < 29 ? legacyAssetFields : schema === 29 ? linkedAssetFields : assetFields;
    const changed = writeRecord(this.db, 'assets', fields, record, prior, savedId);
    this.files?.ensureRecord('assets', savedId, record.name, Boolean(prior && changed.includes('name')));
    this.audit(prior ? 'update' : 'create', 'assets', savedId, savedId, actor, changed);
    return savedId;
  }

  delete(id, actor, permissions) {
    requirePermission(permissions, 'assets:edit');
    this.store.transaction(() => {
      this.requireAsset(id);
      if (this.db.prepare('SELECT 1 FROM asset_documents WHERE asset_id = ?').get(id)) {
        throw new DomainError('احذف مستندات العقار قبل حذف سجل الأصل.', 409);
      }
      if (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'utility_services'").get() &&
          this.db.prepare('SELECT 1 FROM utility_services WHERE asset_id = ?').get(id)) {
        throw new DomainError('لهذا الأصل سجل عدادات أو فواتير. أرشف الأصل للاحتفاظ بالسجل.', 409);
      }
      this.store.trash?.capture('assets', actor, id);
      this.db.prepare('DELETE FROM assets WHERE id = ?').run(id);
      this.audit('delete', 'assets', id, id, actor, []);
    });
  }

  listDocuments(assetId, permissions) {
    requirePermission(permissions, 'assets:view');
    this.requireAsset(assetId);
    return this.readDocuments(assetId);
  }

  readDocuments(assetId) {
    const today = riyadhDay();
    return this.db.prepare(`${this.documentSelect} WHERE d.asset_id = ? ORDER BY d.archived, d.expiry_date IS NULL, d.expiry_date, d.name, d.id`)
      .all(assetId).map((row) => presentDocument(row, today));
  }

  saveDocument(assetId, payload, actor, permissions, id = null) {
    requirePermission(permissions, 'assets:edit');
    requireBody(payload);
    const saved = this.store.transaction(() => {
      const savedId = this.writeDocument(assetId, payload, actor, id);
      if (!permissions.has('assets:view')) return { id: savedId };
      const row = this.db.prepare(`${this.documentSelect} WHERE d.id = ?`).get(savedId);
      return presentDocument(row, riyadhDay());
    });
    if (id) this.files?.flushDeletions();
    return saved;
  }

  writeDocument(assetId, payload, actor, id) {
    this.requireAsset(assetId);
    const prior = id ? this.db.prepare('SELECT * FROM asset_documents WHERE id = ? AND asset_id = ?').get(id, assetId) : null;
    if (id && !prior) throw missing('مستند الأصل غير موجود.');
    const existing = payload.file != null && prior && (this.files ? this.files.attachment('assets', id) :
      this.db.prepare('SELECT 1 FROM asset_attachments WHERE document_id = ?').get(id));
    if (existing) {
      const message = this.files ? 'استخدم إصدارات المستند لرفع نسخة جديدة.' : 'أضف مستندًا جديدًا للاحتفاظ بنسخة أخرى.';
      throw validation({ file: message }, 409);
    }
    const record = readDocument(payload, prior, 'expiry_date');
    const attachment = readDocumentFile(payload.file, record.name, payload.version_number);
    const savedId = id || randomUUID();
    const changed = writeRecord(this.db, 'asset_documents', ['asset_id', ...documentFields], { ...record, asset_id: assetId }, prior, savedId);
    if (attachment && this.files) {
      this.files.attach('assets', assetId, savedId, attachment);
    } else if (attachment) {
      this.db.prepare('INSERT INTO asset_attachments (document_id, filename, mime_type, size, data) VALUES (?, ?, ?, ?, ?)')
        .run(savedId, attachment.filename, attachment.mime_type, attachment.size, attachment.data);
    } else if (prior && changed.includes('name')) {
      this.files?.syncDocumentPaths('assets', assetId, savedId);
    }
    this.audit(prior ? 'update' : 'create', 'asset_documents', savedId, assetId, actor, attachment ? [...changed, 'file'] : changed);
    return savedId;
  }

  removeDocumentData(assetId, documentId, actor, permissions, attachmentOnly) {
    requirePermission(permissions, 'assets:edit');
    this.store.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM asset_documents WHERE id = ? AND asset_id = ?').get(documentId, assetId)) {
        throw missing('مستند الأصل غير موجود.');
      }
      this.store.trash?.capture('asset_documents', actor, documentId, { parentId: assetId, attachmentOnly });
      const current = attachmentOnly ? this.files?.attachment('assets', documentId) : null;
      const removed = this.files?.detach('assets', assetId, documentId, current?.id);
      const legacy = this.db.prepare('DELETE FROM asset_attachments WHERE document_id = ?').run(documentId);
      if (attachmentOnly) {
        if (!removed && !legacy.changes) throw missing('المرفق غير موجود.');
        this.audit('update', 'asset_documents', documentId, assetId, actor, ['file']);
      } else {
        this.db.prepare('DELETE FROM asset_documents WHERE id = ?').run(documentId);
        this.audit('delete', 'asset_documents', documentId, assetId, actor, []);
      }
    });
    this.files?.flushDeletions();
  }

  deleteDocument(assetId, documentId, actor, permissions) {
    this.removeDocumentData(assetId, documentId, actor, permissions, false);
  }

  deleteAttachment(assetId, documentId, actor, permissions) {
    this.removeDocumentData(assetId, documentId, actor, permissions, true);
  }

  requireAsset(assetId) {
    if (!this.db.prepare('SELECT 1 FROM assets WHERE id = ?').get(assetId)) throw missing();
  }

  download(assetId, documentId, permissions) {
    requirePermission(permissions, 'assets:view');
    if (this.files) return this.files.download('assets', assetId, documentId);
    const row = this.db.prepare(`SELECT d.name, a.name AS asset_name, f.mime_type, f.size, f.data FROM asset_attachments f
      JOIN asset_documents d ON d.id = f.document_id JOIN assets a ON a.id = d.asset_id
      WHERE d.asset_id = ? AND d.id = ?`).get(assetId, documentId);
    if (!row) throw missing('المرفق غير موجود.');
    const { name, asset_name, mime_type, size, data } = row;
    return { filename: documentFilename(name, mime_type, asset_name), mime_type, size, data: Buffer.from(data) };
  }

  alerts(permissions, { includeItems = true } = {}) {
    if (!permissions.has('assets:view')) return { count: 0, items: [] };
    const { count } = this.db.prepare('SELECT count(*) AS count FROM assets').get();
    if (!includeItems) return { count, items: [] };
    const today = riyadhDay();
    const threshold = dateAfter(today, 30);
    const rows = this.db.prepare(`SELECT a.id, a.name, d.id AS document_id, d.name AS subtitle, d.expiry_date AS date
      FROM asset_documents d JOIN assets a ON a.id = d.asset_id
      WHERE d.archived = 0 AND a.state = 'active' AND d.expiry_date <> '' AND d.expiry_date < ?
      ORDER BY d.expiry_date, a.name, d.name, d.id`).all(threshold);
    const items = rows.map((row) => ({ ...row, kind: 'assets', status: expiryStatus(row.date, today) }));
    return { count, items };
  }

  audit(action, kind, recordId, assetId, actor, changed) {
    if (!changed.length && action !== 'delete') return;
    this.db.prepare(`INSERT INTO asset_events (event_type, kind, record_id, asset_id, actor, changed_fields, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(action, kind, recordId, assetId, actor, JSON.stringify(changed), new Date().toISOString());
  }

  listAudit(permissions, { unlimited = false } = {}) {
    requirePermission(permissions, 'users:admin');
    return this.db.prepare(`SELECT * FROM asset_events ORDER BY id DESC${unlimited ? '' : ' LIMIT 250'}`).all()
      .map((row) => ({ ...row, changed_fields: JSON.parse(row.changed_fields) }));
  }

  seed() {
    this.store.transaction(() => {
      const key = 'seed_assets_v1';
      if (this.db.prepare('SELECT 1 FROM app_metadata WHERE key = ?').get(key)) return;
      if (!this.db.prepare('SELECT 1 FROM assets LIMIT 1').get()) {
        const companies = this.db.prepare("SELECT id FROM owners WHERE type = 'company' ORDER BY name, id LIMIT 3").all();
        const samples = [
          { name: 'مجمع النخيل الإداري', owner_type: 'company', property_type: 'building', use: 'commercial', city: 'الرياض', district: 'حي النخيل', area: 3250 },
          { name: 'أرض الروضة', owner_type: 'person', owner_name: 'سالم العتيبي', property_type: 'land', use: 'residential', city: 'الرياض', district: 'حي الروضة', area: 2100 },
          { name: 'وحدة الواجهة السكنية', owner_type: 'company', property_type: 'unit', use: 'residential', city: 'جدة', district: 'حي الشاطئ', area: 145 }
        ];
        const today = riyadhDay();
        for (const [index, company] of companies.entries()) {
          const assetId = this.writeAsset({ ...samples[index], company_id: company.id, deed_number: `0005100${index + 1}` }, 'demo', null);
          this.writeDocument(assetId, { category: 'deed', name: 'صك الملكية', reference_number: `0005100${index + 1}` }, 'demo', null);
          if (index === 0) this.writeDocument(assetId, {
            category: 'municipal_license', name: 'الرخصة البلدية', authority: 'الأمانة',
            reference_number: '00017019', issue_date: dateAfter(today, -300), expiry_date: dateAfter(today, 18)
          }, 'demo', null);
        }
      }
      this.db.prepare('INSERT INTO app_metadata (key, value) VALUES (?, ?)').run(key, '1');
    });
  }
}
