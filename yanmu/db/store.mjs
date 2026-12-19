import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { carDocumentCategories, cleanRecord, companyFields, personDocumentCategories, sensitiveRecordFields } from '../features/records/input.mjs';
import { DomainError, expiry_status, mobileNumber, normalizeDigits, normalizeSearch, riyadhDay, shiftDay } from '../shared/domain.mjs';
import { validation } from '../shared/input.mjs';

export { DomainError, expiry_status, expiryStatus, mobileNumber, riyadhDay } from '../shared/domain.mjs';

const migrations = fileURLToPath(new URL('../migrations/', import.meta.url));
const tableRebuildMigrations = [
  '026_people_optional_details.sql', '029_asset_registered_owners.sql', '030_asset_legal_owners.sql',
  '031_attachment_size_limit.sql', '039_independent_stage_statuses.sql',
];
const carOwnerLinkPrefix = 'car-owner-';
const kinds = ['cars', 'people', 'owners'];
const statuses = ['valid', 'soon', 'today', 'expired', 'missing'];
const fields = {
  cars: ['name', 'plate', 'model', 'serial', 'vin', 'owner_id', 'driver_id', ...carDocumentCategories.map((key) => `${key}_expiry`)],
  people: ['type', 'name', 'birth_date', 'address', 'doc_number', 'residency_expiry', 'bank_account', 'iban', 'mobile', 'email'],
  owners: ['type', 'name', 'doc_type', 'doc_number', ...companyFields]
};
const companySelect = `SELECT id, type, name, ${companyFields.join(', ')} FROM owners WHERE type = 'company'`;
const carSelect = `SELECT c.*, coalesce(owner_person.name, owner.name) AS owner_name, owner.type AS owner_type,
  owner.person_id AS owner_person_id, driver.name AS driver_name
  FROM cars c JOIN owners owner ON owner.id = c.owner_id
  LEFT JOIN people owner_person ON owner_person.id = owner.person_id LEFT JOIN people driver ON driver.id = c.driver_id`;
const carOrder = ' ORDER BY nullif(c.insurance_expiry, \'\') IS NULL, c.insurance_expiry, c.name, c.id';

function demoIban(index) {
  const body = `00${String(index).padStart(18, '0')}`;
  const check = String(98n - BigInt(`${body}281000`) % 97n).padStart(2, '0');
  return `SA${check}${body}`;
}

function checkKind(kind) {
  if (!kinds.includes(kind)) throw new DomainError('القسم غير موجود.', 404);
}

function checkPermission(permissions, permission) {
  if (!permissions.has(permission)) throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
}

function dateCondition(conditions, params, field, state, today) {
  if (!statuses.includes(state)) return;
  if (state === 'missing') conditions.push(`nullif(${field}, '') IS NULL`);
  if (state === 'expired') { conditions.push(`nullif(${field}, '') < ?`); params.push(today); }
  if (state === 'today') { conditions.push(`${field} = ?`); params.push(today); }
  if (state === 'soon') { conditions.push(`${field} > ? AND ${field} < ?`); params.push(today, shiftDay(today, 30)); }
  if (state === 'valid') { conditions.push(`${field} >= ?`); params.push(shiftDay(today, 30)); }
}

function addSearch(conditions, params, columns, query, extra = []) {
  const term = normalizeDigits(String(query ?? '').trim()).toLowerCase();
  if (!term) return;
  const pattern = `%${term.replace(/[%_\\]/g, '\\$&')}%`;
  const clauses = columns.map((column) => `yanmu_search_text(${column}) LIKE ? ESCAPE '\\'`);
  params.push(...columns.map(() => pattern));
  for (const [column, value] of extra) {
    if (value) { clauses.push(`${column} = ?`); params.push(value); }
  }
  conditions.push(`(${clauses.join(' OR ')})`);
}

function present(kind, row, permissions, today) {
  const result = { ...row };
  if (!permissions.has('sensitive:view')) for (const field of sensitiveRecordFields) delete result[field];
  if (kind === 'cars') {
    result.driver_name = row.driver_name ?? row.driver_label ?? null;
    result.statuses = Object.fromEntries(carDocumentCategories.map((document) => [document, expiry_status(row[`${document}_expiry`], today)]));
  } else if (kind === 'people') {
    const document = personDocumentCategories[row.type];
    result.statuses = document ? { [document]: expiry_status(row[`${document}_expiry`], today) } : {};
  }
  return result;
}

export class Store {
  constructor(dbPath) {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    this.db.function('yanmu_search_text', { deterministic: true },
      (value) => typeof value === 'string' ? normalizeDigits(value).toLowerCase() : value);
    this.db.function('yanmu_search_normalized', { deterministic: true }, normalizeSearch);
  }

  close() {
    if (this.db.isOpen) this.db.close();
  }

  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    const rollbackActions = this.rollbackActions = [];
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      for (const cleanup of rollbackActions.reverse()) {
        try { cleanup(); } catch { /* Preserve the original mutation error. */ }
      }
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.rollbackActions = null;
    }
  }

  onRollback(action) {
    if (!this.rollbackActions) throw new Error('Rollback actions require a store transaction.');
    this.rollbackActions.push(action);
  }

  migrate(target) {
    const files = readdirSync(migrations).filter((file) => /^\d{3}_.+\.sql$/.test(file)).sort();
    const hasHistory = this.db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'schema_migrations'").get();
    const rebuildsTable = tableRebuildMigrations.some((file) => {
      const version = files.indexOf(file) + 1;
      return version > 0 && (target === undefined || target >= version) &&
        !(hasHistory && this.db.prepare('SELECT 1 FROM schema_migrations WHERE version = ?').get(version));
    });
    const applyMigrations = () => {
      this.db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY, filename TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL
      )`);
      const previous = this.db.prepare('SELECT * FROM schema_migrations ORDER BY version').all();
      if (previous.length > files.length) throw new Error('Database schema is newer than this release.');
      const applied = [];
      for (const [index, filename] of files.entries()) {
        const version = Number(filename.slice(0, 3));
        if (version !== index + 1) throw new Error(`Invalid migration sequence at ${filename}`);
        if (target !== undefined && version > target) break;
        const sql = readFileSync(join(migrations, filename), 'utf8').replace(/\r\n/g, '\n');
        const checksum = createHash('sha256').update(sql).digest('hex');
        const existing = previous[index];
        if (existing) {
          if (existing.version !== version || existing.filename !== filename || existing.checksum !== checksum) {
            throw new Error(`Migration does not match the applied migration: ${filename}`);
          }
          continue;
        }
        this.db.exec(sql);
        this.db.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?, ?)').run(version, filename, checksum, new Date().toISOString());
        applied.push(version);
      }
      if (rebuildsTable && this.db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Database migration left invalid foreign-key references.');
      }
      return applied;
    };
    if (!rebuildsTable) return this.transaction(applyMigrations);

    // Rebuilding the referenced table must leave its child records in place.
    this.db.exec('PRAGMA foreign_keys = OFF');
    try {
      return this.transaction(applyMigrations);
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON');
    }
  }

  assetOwnerSchema() {
    const columns = new Set(this.db.prepare("SELECT name FROM pragma_table_info('assets')").all().map(({ name }) => name));
    if (!columns.has('owner_company_id')) return 6;
    return columns.has('company_id') ? 29 : 30;
  }

  list(kind, query, permissions, userId = null) {
    checkKind(kind);
    checkPermission(permissions, `${kind}:view`);
    const conditions = [];
    const params = [];
    const today = riyadhDay();
    let select;
    let order;
    if (kind === 'cars') {
      select = carSelect;
      order = carOrder;
      addSearch(conditions, params, ['c.name', 'c.plate', 'c.serial', 'c.vin', 'coalesce(owner_person.name, owner.name)'], query.q);
      if (['company', 'individual'].includes(query.owner_type)) {
        conditions.push('owner.type = ?');
        params.push(query.owner_type);
      }
      for (const key of carDocumentCategories) dateCondition(conditions, params, `c.${key}_expiry`, query[`${key}_status`], today);
    } else if (kind === 'people') {
      select = 'SELECT * FROM people';
      const hasNationalIdExpiry = this.db.prepare("SELECT 1 FROM pragma_table_info('people') WHERE name = 'national_id_expiry'").get();
      const identityExpiry = hasNationalIdExpiry
        ? "CASE type WHEN 'saudi' THEN national_id_expiry WHEN 'expat' THEN residency_expiry END"
        : "CASE WHEN type = 'expat' THEN residency_expiry END";
      order = ` ORDER BY nullif(${identityExpiry}, '') ASC NULLS LAST, name, id`;
      const searchFields = ['name', 'mobile'];
      if (permissions.has('sensitive:view')) searchFields.push('doc_number');
      addSearch(conditions, params, searchFields, query.q, [['mobile', mobileNumber(normalizeDigits(String(query.q ?? '').trim()))]]);
      if (['saudi', 'expat'].includes(query.type)) { conditions.push('type = ?'); params.push(query.type); }
      if (statuses.includes(query.identity_status)) {
        conditions.push("type IN ('saudi', 'expat')");
        dateCondition(conditions, params, identityExpiry, query.identity_status, today);
      }
      if (statuses.includes(query.residency_status)) {
        conditions.push("type = 'expat'");
        dateCondition(conditions, params, 'residency_expiry', query.residency_status, today);
      }
    } else {
      select = `SELECT company.* FROM (${companySelect}) company`;
      order = ' ORDER BY company.name, company.id';
      if (userId) {
        select += ` LEFT JOIN company_visits visit ON visit.company_id = company.id AND visit.user_id = ?
          LEFT JOIN company_creation_order created ON created.company_id = company.id`;
        order = ' ORDER BY visit.sequence DESC, created.sequence ASC NULLS LAST, company.id';
        params.push(userId);
      }
      addSearch(conditions, params, ['name', 'cr_number', 'unified_number', 'city'], query.q);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    const page = [];
    if (/^\d+$/.test(query.limit ?? '')) page.push(Math.min(Math.max(Number(query.limit), 1), 500));
    if (page.length) page.push(/^\d+$/.test(query.offset ?? '') ? Math.min(Number(query.offset), 1_000_000) : 0);
    const pagination = page.length ? ' LIMIT ? OFFSET ?' : '';
    return this.db.prepare(select + where + order + pagination).all(...params, ...page)
      .map((row) => present(kind, row, permissions, today));
  }

  visitCompany(id, userId, permissions) {
    checkPermission(permissions, 'owners:view');
    const result = this.db.prepare(`INSERT INTO company_visits (user_id, company_id)
      SELECT ?, id FROM owners WHERE id = ? AND type = 'company'
      ON CONFLICT (user_id, company_id) DO UPDATE SET sequence = excluded.sequence`).run(userId, id);
    if (!result.changes) throw new DomainError('السجل غير موجود.', 404);
    return { ok: true };
  }

  refs(kind, permissions) {
    if (!['people', 'owners'].includes(kind)) throw new DomainError('السجل غير موجود.', 404);
    const fullPeople = permissions.has('people:view');
    const ownAccess = kind === 'owners' ? permissions.has('owners:view') : fullPeople;
    if (!ownAccess && !permissions.has('cars:edit')) checkPermission(permissions, `${kind}:view`);
    const query = kind === 'owners' ? `SELECT id, name, type FROM (${companySelect})` :
      `SELECT id, name${fullPeople ? ', type' : ''} FROM people`;
    return this.db.prepare(`${query} ORDER BY name, id`).all();
  }

  get(kind, id, permissions) {
    checkKind(kind);
    checkPermission(permissions, `${kind}:view`);
    return this.detail(kind, id, permissions);
  }

  detail(kind, id, permissions) {
    const today = riyadhDay();
    const select = { cars: `${carSelect} WHERE c.id = ?`, people: 'SELECT * FROM people WHERE id = ?', owners: `${companySelect} AND id = ?` };
    const row = this.db.prepare(select[kind]).get(id);
    if (!row) throw new DomainError('السجل غير موجود.', 404);
    const result = present(kind, row, permissions, today);
    if (kind === 'cars') {
      result.owner = row.owner_type === 'company' && permissions.has('owners:view')
        ? present('owners', this.db.prepare(`${companySelect} AND id = ?`).get(row.owner_id), permissions, today)
        : { id: row.owner_id, type: row.owner_type, name: row.owner_name };
      result.driver = row.driver_id ? { id: row.driver_id, name: row.driver_name } : null;
    } else if (permissions.has('cars:view')) {
      const key = kind === 'owners' ? 'owner_id' : 'driver_id';
      result.cars = this.db.prepare(`${carSelect} WHERE c.${key} = ?${carOrder}`).all(id)
        .map((car) => present('cars', car, permissions, today));
      if (kind === 'people') {
        result.owned_cars = this.db.prepare(`${carSelect} WHERE owner.person_id = ?${carOrder}`).all(id)
          .map((car) => present('cars', car, permissions, today));
      }
    }
    return result;
  }

  save(kind, payload, actor, permissions, id = null) {
    checkKind(kind);
    checkPermission(permissions, `${kind}:edit`);
    const result = this.transaction(() => {
      const saved = this.write(kind, payload, actor, permissions, id);
      if (permissions.has(`${kind}:view`)) return this.detail(kind, saved, permissions);
      if (kind === 'owners' && permissions.has('cars:edit')) {
        return this.db.prepare(`SELECT id, name, type FROM (${companySelect}) WHERE id = ?`).get(saved);
      }
      return { id: saved };
    });
    if (id) this.files?.flushDeletions();
    return result;
  }

  write(kind, payload, actor, permissions, id = null, { allowIncomplete = false, newId } = {}) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new DomainError('بيانات السجل غير صحيحة.');
    const prior = id ? this.db.prepare(`SELECT * FROM ${kind} WHERE id = ?${kind === 'owners' ? " AND type = 'company'" : ''}`).get(id) : null;
    if (id && !prior) throw new DomainError('السجل غير موجود.', 404);
    const record = cleanRecord(kind, payload, prior, permissions.has('sensitive:view'), riyadhDay(), allowIncomplete);
    const recordId = id || newId || randomUUID();
    let conflict = false;
    const errors = {};
    function duplicate(key, message) {
      errors[key] = message;
      conflict = true;
    }
    if (kind === 'cars') {
      if (record.owner_person_id) {
        if (!this.db.prepare('SELECT 1 FROM people WHERE id = ?').get(record.owner_person_id)) errors.owner_person_id = 'اختر شخصًا مسجلًا.';
      } else {
        const owner = this.db.prepare('SELECT type FROM owners WHERE id = ?').get(record.owner_id);
        if (!owner || (owner.type !== 'company' && prior?.owner_id !== record.owner_id)) errors.owner_id = 'اختر شركة مسجلة في سجل الشركات.';
      }
      if (record.driver_id && !this.db.prepare('SELECT 1 FROM people WHERE id = ?').get(record.driver_id)) errors.driver_id = 'اختر شخصًا مسجلًا.';
      if (this.db.prepare('SELECT 1 FROM cars WHERE plate = ? AND id <> ?').get(record.plate, recordId)) duplicate('plate', 'رقم اللوحة مسجل مسبقًا.');
    }
    if (kind === 'people' && record.doc_number && this.db.prepare('SELECT 1 FROM people WHERE type IS ? AND doc_number = ? AND id <> ?')
      .get(record.type, record.doc_number, recordId)) {
      duplicate('doc_number', 'رقم الوثيقة مسجل مسبقًا لهذا النوع.');
    }
    if (kind === 'owners') {
      for (const key of ['cr_number', 'unified_number']) {
        if (record[key] && this.db.prepare(`SELECT 1 FROM owners WHERE type = 'company' AND ${key} = ? AND id <> ?`).get(record[key], recordId)) {
          duplicate(key, key === 'cr_number' ? 'رقم السجل التجاري مسجل مسبقًا.' : 'الرقم الموحد مسجل مسبقًا.');
        }
      }
    }
    if (Object.keys(errors).length) throw validation(errors, conflict ? 409 : 400);

    if (kind === 'cars' && record.owner_person_id) {
      const owner = this.db.prepare('SELECT id FROM owners WHERE person_id = ?').get(record.owner_person_id);
      record.owner_id = owner?.id ?? `${carOwnerLinkPrefix}${record.owner_person_id}`;
      if (!owner) this.db.prepare("INSERT INTO owners (id, type, person_id) VALUES (?, 'individual', ?)")
        .run(record.owner_id, record.owner_person_id);
    }
    const writesDriverLabel = kind === 'cars' && (record.driver_label !== null || prior?.driver_label !== undefined);
    const columns = [...fields[kind]];
    if (writesDriverLabel) columns.push('driver_label');
    // Only mention this nullable column when there is a date to save or clear, including in legacy fixtures.
    if (kind === 'people' && (record.national_id_expiry != null || prior?.national_id_expiry != null)) columns.push('national_id_expiry');
    const changed = prior ? columns.filter((key) => prior[key] !== record[key]) : columns;
    if (!prior) {
      this.db.prepare(`INSERT INTO ${kind} (id, ${columns.join(', ')}) VALUES (${Array(columns.length + 1).fill('?').join(', ')})`)
        .run(recordId, ...columns.map((key) => record[key]));
    } else if (changed.length) {
      this.db.prepare(`UPDATE ${kind} SET ${changed.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`)
        .run(...changed.map((key) => record[key]), recordId);
    }
    this.files?.ensureRecord(kind, recordId, record.name, Boolean(prior && changed.includes('name')));
    if (['owners', 'people'].includes(kind) && prior && changed.includes('name')) this.files?.syncOwnedAssets(kind, recordId);
    if (changed.length) this.audit(prior ? 'update' : 'create', kind, recordId, actor,
      kind === 'owners' ? changed.filter((key) => key !== 'doc_type' && key !== 'doc_number') : changed);
    return recordId;
  }

  delete(kind, id, actor) {
    checkKind(kind);
    this.transaction(() => {
      const companyOnly = kind === 'owners' ? " AND type = 'company'" : '';
      if (!this.db.prepare(`SELECT 1 FROM ${kind} WHERE id = ?${companyOnly}`).get(id)) throw new DomainError('السجل غير موجود.', 404);
      const carOwnerLink = `${carOwnerLinkPrefix}${id}`;
      const assetSchema = kind !== 'cars' && this.assetOwnerSchema();
      const retainedFormerCompany = kind === 'owners' && assetSchema < 30 &&
        this.db.prepare('SELECT 1 FROM assets WHERE company_id = ?').get(id);
      const blocked = kind === 'owners' ? (
        this.db.prepare('SELECT 1 FROM cars WHERE owner_id = ?').get(id) ||
        this.db.prepare('SELECT 1 FROM company_documents WHERE company_id = ?').get(id) ||
        (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cases'").get() &&
          this.db.prepare('SELECT 1 FROM cases WHERE company_id = ?').get(id))
      ) :
        kind === 'people' && (this.db.prepare('SELECT 1 FROM cars WHERE driver_id = ?').get(id) ||
          this.db.prepare(`SELECT 1 FROM owners o WHERE o.person_id = ? AND
            (o.id <> ? OR EXISTS (SELECT 1 FROM cars WHERE owner_id = o.id))`).get(id, carOwnerLink));
      const hasDocuments = this.files && ['cars', 'people'].includes(kind) &&
        this.db.prepare('SELECT 1 FROM record_documents WHERE kind = ? AND record_id = ?').get(kind, id);
      const ownerColumn = kind === 'owners' ? 'owner_company_id' : 'owner_person_id';
      const ownsAsset = assetSchema >= 29 &&
        this.db.prepare(`SELECT 1 FROM assets WHERE ${ownerColumn} = ?`).get(id);
      if (blocked || hasDocuments || ownsAsset || retainedFormerCompany) {
        throw new DomainError('السجل مرتبط بسجلات أخرى ويجب إزالة الارتباط قبل الحذف.', 409);
      }
      if (kind !== 'cars') {
        const field = kind === 'owners' ? 'company_id' : 'person_id';
        if (this.db.prepare(`SELECT 1 FROM attendance_employees WHERE ${field} = ?`).get(id)) {
          throw new DomainError('أزل ارتباط الفرد بسجلات الحضور والرواتب قبل حذف السجل.', 409);
        }
      }
      this.trash?.capture(kind, actor, id);
      if (kind === 'people') this.db.prepare('DELETE FROM owners WHERE id = ? AND person_id = ?').run(carOwnerLink, id);
      this.db.prepare(`DELETE FROM ${kind} WHERE id = ?`).run(id);
      this.audit('delete', kind, id, actor, []);
    });
  }

  audit(event, kind, id, actor, changed) {
    this.db.prepare(`INSERT INTO audit_events (event_type, kind, record_id, actor, changed_fields, occurred_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(event, kind, id, actor, JSON.stringify(changed), new Date().toISOString());
  }

  list_audit(permissions) {
    checkPermission(permissions, 'users:admin');
    return this.db.prepare('SELECT * FROM audit_events ORDER BY id DESC LIMIT 250').all()
      .map((event) => ({ ...event, changed_fields: JSON.parse(event.changed_fields) }));
  }

  dashboard(permissions, sources = {}) {
    const today = riyadhDay();
    const threshold = shiftDay(today, 30);
    const counts = { cars: 0, owners: 0, people: 0, alerts: 0 };
    for (const kind of kinds) {
      const companyOnly = kind === 'owners' ? " WHERE type = 'company'" : '';
      if (permissions.has(`${kind}:view`)) counts[kind] = this.db.prepare(`SELECT count(*) AS count FROM ${kind}${companyOnly}`).get().count;
    }
    const groups = [];
    if (permissions.has('cars:view')) {
      for (const key of carDocumentCategories) {
        if (sources[key] === false) continue;
        const column = `${key}_expiry`;
        const rows = this.db.prepare(`SELECT id, name, plate AS subtitle, ${column} AS date FROM cars
          WHERE ${column} <> '' AND ${column} < ? ORDER BY ${column}, name, id`).all(threshold);
        groups.push({ key, items: rows.map((row) => ({ ...row, kind: 'cars', status: expiry_status(row.date, today) })) });
      }
    }
    if (permissions.has('people:view')) {
      for (const [type, key] of Object.entries(personDocumentCategories)) {
        if (sources[key] === false) continue;
        const column = `${key}_expiry`;
        const subtitle = type === 'saudi' ? 'سعودي' : 'غير سعودي';
        const rows = this.db.prepare(`SELECT id, name, ${column} AS date FROM people
          WHERE type = '${type}' AND ${column} <> '' AND ${column} < ? ORDER BY ${column}, name, id`).all(threshold);
        groups.push({ key, items: rows.map((row) => ({ ...row, kind: 'people', subtitle, status: expiry_status(row.date, today) })) });
      }
    }
    for (const group of groups) counts.alerts += group.items.length;
    return { counts, groups };
  }

  seed() {
    this.transaction(() => {
      if (kinds.some((kind) => this.db.prepare(`SELECT 1 FROM ${kind} LIMIT 1`).get())) return;
      const permissions = new Set(['sensitive:view']);
      const today = riyadhDay();
      const actor = 'demo';
      const entries = [
        ['عبدالله السالم', 'saudi'], ['عمر حمدي', 'expat', -3], ['ريم الحربي', 'saudi'],
        ['يوسف منصور', 'expat', 24], ['نورة القحطاني', 'saudi'], ['أحمد فؤاد', 'expat', 190]
      ];
      const people = entries.map(([name, type, days], index) => {
        const indexText = String(index + 1);
        return this.write('people', {
          type, name, birth_date: `199${index}-04-15`, address: `الرياض، عنوان تجريبي ${indexText}`,
          doc_number: `${type === 'saudi' ? '1' : '2'}00000000${indexText}`,
          residency_expiry: days === undefined ? null : shiftDay(today, days),
          bank_account: `00000000000${indexText}`, iban: demoIban(index + 1),
          mobile: `050000000${indexText}`, email: `person${indexText}@example.invalid`
        }, actor, permissions);
      });
      const owners = [
        { name: 'ينمو العقارية', cr_number: '1000000000', unified_number: '7000000000', activity: 'التطوير العقاري', city: 'الرياض', address: 'عنوان تجريبي، الرياض', phone: '0110000000', email: 'yanmu@example.invalid' },
        { name: 'شركة الواجهة العقارية', cr_number: '1000000100', unified_number: '7000000100', activity: 'إدارة الأملاك', city: 'الرياض' },
        { name: 'شركة رواسي للاستثمار', cr_number: '1000000200', unified_number: '7000000200', activity: 'الاستثمار العقاري', city: 'الدمام' },
        { name: 'شركة أفق للمرافق', cr_number: '1000000300', unified_number: '7000000300', activity: 'إدارة المرافق', city: 'جدة' }
      ].map((owner) => this.write('owners', owner, actor, permissions));
      const demoCars = [
        ['تويوتا كامري', 'أ ب ج 1234', '2022', 0, 0, -7, 81, 205],
        ['هيونداي سوناتا', 'ك ل م 4567', '2023', 0, 1, 0, -11, 75],
        ['نيسان باترول', 'ح د ر 7281', '2024', 1, 2, 12, 111, 29],
        ['كيا سبورتاج', 'ع ن س 5629', '2024', 2, 3, 29, 0, 150],
        ['تويوتا هايلكس', 'ط ق ن 3482', '2021', 3, 4, 30, 22, 150],
        ['مازدا CX-5', 'م هـ د 9201', '2025', 0, null, 235, 130, 132]
      ];
      for (const [index, [name, plate, model, owner, driver, insurance, inspection, registration]] of demoCars.entries()) {
        this.write('cars', {
          name, plate, model, serial: `0000${index + 1}`, vin: `DEMO000000000000${index + 1}`,
          owner_id: owners[owner], driver_id: driver === null ? null : people[driver],
          insurance_expiry: shiftDay(today, insurance), inspection_expiry: shiftDay(today, inspection),
          registration_expiry: shiftDay(today, registration)
        }, actor, permissions);
      }
    });
  }
}
