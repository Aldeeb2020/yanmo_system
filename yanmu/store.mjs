import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

const migrations = fileURLToPath(new URL('./migrations/', import.meta.url));
const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Riyadh', dateStyle: 'short' });
const dayMilliseconds = 86_400_000;
const carDocuments = ['insurance', 'inspection', 'registration'];
const carOwnerLinkPrefix = 'car-owner-';
const kinds = ['cars', 'people', 'owners'];
const statuses = ['valid', 'soon', 'today', 'expired', 'missing'];
const sensitive = ['doc_number', 'bank_account', 'iban'];
const companyFields = ['cr_number', 'unified_number', 'legal_form', 'activity', 'city', 'address', 'phone', 'email'];
const companyLegalForms = [
  'llc', 'single_member_llc', 'joint_stock', 'simplified_joint_stock', 'general_partnership', 'limited_partnership', 'other'
];
const fields = {
  cars: ['name', 'plate', 'model', 'serial', 'vin', 'owner_id', 'driver_id', ...carDocuments.map((key) => `${key}_expiry`)],
  people: ['type', 'name', 'birth_date', 'address', 'doc_number', 'residency_expiry', 'bank_account', 'iban', 'mobile', 'email'],
  owners: ['type', 'name', 'doc_type', 'doc_number', ...companyFields]
};
const companySelect = `SELECT id, type, name, ${companyFields.join(', ')} FROM owners WHERE type = 'company'`;
const carSelect = `SELECT c.*, coalesce(owner_person.name, owner.name) AS owner_name, owner.type AS owner_type,
  owner.person_id AS owner_person_id, driver.name AS driver_name
  FROM cars c JOIN owners owner ON owner.id = c.owner_id
  LEFT JOIN people owner_person ON owner_person.id = owner.person_id LEFT JOIN people driver ON driver.id = c.driver_id`;
const carOrder = ' ORDER BY nullif(c.insurance_expiry, \'\') IS NULL, c.insurance_expiry, c.name, c.id';

export class DomainError extends Error {
  constructor(message, status = 400, fields = null) {
    super(message);
    this.name = 'DomainError';
    this.status = status;
    this.fields = fields;
  }
}

export function riyadhDay(now = new Date()) {
  return dateFormatter.format(now);
}

function dayValue(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value ? +date : null;
}

function shiftDay(day, count) {
  return new Date(dayValue(day) + count * dayMilliseconds).toISOString().slice(0, 10);
}

export function expiry_status(value, today = riyadhDay()) {
  const expiry = dayValue(value);
  if (expiry === null) return { state: 'missing', days: null, label: 'التاريخ غير مسجل' };
  const days = (expiry - dayValue(today instanceof Date ? riyadhDay(today) : today)) / dayMilliseconds;
  if (days < 0) return { state: 'expired', days, label: `منتهي منذ ${-days} يوم` };
  if (days === 0) return { state: 'today', days, label: 'ينتهي اليوم' };
  return { state: days < 30 ? 'soon' : 'valid', days, label: `متبقي ${days} يوم` };
}

export const expiryStatus = expiry_status;

function normalizeDigits(value) {
  return value.replace(/[٠-٩۰-۹]/g, (digit) => String(digit.codePointAt(0) % 16));
}

export function mobileNumber(value) {
  const number = value.replace(/[\s()-]/g, '');
  const match = number.match(/^(?:0|\+966|00966|966)(5[0-9]{8})$/);
  return match ? `0${match[1]}` : null;
}

function validEmail(value) {
  return /^[^\s@]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)+$/i.test(value);
}

function validIban(value) {
  if (!/^SA[0-9]{4}[A-Z0-9]{18}$/.test(value)) return false;
  let remainder = 0;
  for (const character of value.slice(4) + value.slice(0, 4)) {
    const code = character.charCodeAt(0);
    remainder = code >= 65 ? (remainder * 100 + code - 55) % 97 : (remainder * 10 + code - 48) % 97;
  }
  return remainder === 1;
}

function demoIban(index) {
  const body = `00${String(index).padStart(18, '0')}`;
  const check = String(98n - BigInt(`${body}281000`) % 97n).padStart(2, '0');
  return `SA${check}${body}`;
}

function validationError(errors, status = 400) {
  return new DomainError('راجع الحقول المميزة وحاول مجددًا.', status, errors);
}

function checkKind(kind) {
  if (!kinds.includes(kind)) throw new DomainError('القسم غير موجود.', 404);
}

function checkPermission(permissions, permission) {
  if (!permissions.has(permission)) throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
}

function clean(kind, payload, prior, permitsSensitive, today, allowIncomplete) {
  const record = {};
  const errors = {};
  const protectedEdit = prior && !permitsSensitive;
  const requiredIfPopulated = (key) => prior ? Boolean(prior[key]) : !allowIncomplete;

  function raw(key) {
    return (!Object.hasOwn(payload, key) || (protectedEdit && sensitive.includes(key))) ? prior?.[key] : payload[key];
  }

  function content(key, { required = true, max = 255, digits = false } = {}) {
    const value = raw(key);
    if (value == null || value === '') {
      if (required) errors[key] = 'هذا الحقل مطلوب.';
      return null;
    }
    if (typeof value !== 'string') {
      errors[key] = 'أدخل القيمة كنص.';
      return null;
    }
    const result = digits ? normalizeDigits(value.trim()) : value.trim();
    if (!result && required) errors[key] = 'هذا الحقل مطلوب.';
    if (result.length > max) errors[key] = `الحد الأقصى ${max} حرفًا.`;
    return result || null;
  }

  function dateField(key, required = true) {
    const value = content(key, { required, max: 10, digits: true });
    if (value && dayValue(value) === null) errors[key] = 'أدخل تاريخًا صحيحًا.';
    return value;
  }

  function selected(key, options) {
    const value = content(key, { max: 30 });
    if (value !== null && !options.includes(value)) errors[key] = 'اختر قيمة من القائمة.';
    return value;
  }

  if (kind === 'cars') {
    record.name = content('name');
    for (const key of ['plate', 'model', 'serial', 'vin']) record[key] = content(key, { max: 100, digits: true });
    const selectsPerson = Object.hasOwn(payload, 'owner_person_id') &&
      (!Object.hasOwn(payload, 'owner_id') || Boolean(payload.owner_person_id));
    record.owner_person_id = content('owner_person_id', { max: 100, required: selectsPerson });
    record.owner_id = selectsPerson && !Object.hasOwn(payload, 'owner_id') ? null :
      content('owner_id', { max: 100, required: !selectsPerson });
    if (record.owner_id && record.owner_person_id) errors.owner_person_id = 'اختر شركة أو شخصًا واحدًا لتسجيل ملكية السيارة.';
    record.driver_id = content('driver_id', { max: 100, required: false });
    const driverEdited = Object.hasOwn(payload, 'driver_id') && (record.driver_id || prior?.driver_id);
    record.driver_label = driverEdited && !Object.hasOwn(payload, 'driver_label')
      ? null : content('driver_label', { required: false });
    for (const document of carDocuments) {
      const key = `${document}_expiry`;
      record[key] = dateField(key, requiredIfPopulated(key));
    }
  }

  if (kind === 'people') {
    record.type = selected('type', ['saudi', 'expat']);
    record.name = content('name');
    record.birth_date = dateField('birth_date', requiredIfPopulated('birth_date')) ?? '';
    if (record.birth_date && record.birth_date > today) errors.birth_date = 'تاريخ الميلاد لا يمكن أن يكون في المستقبل.';
    record.address = content('address', { max: 500, required: requiredIfPopulated('address') }) ?? '';
    const requiresResidency = prior?.type === 'expat' ? Boolean(prior.residency_expiry) : !allowIncomplete;
    record.residency_expiry = record.type === 'expat' ? dateField('residency_expiry', requiresResidency) : null;
    if (protectedEdit) {
      for (const key of sensitive) record[key] = prior[key];
    } else {
      record.doc_number = content('doc_number', { max: 10, digits: true });
      if (record.doc_number && !/^\d{10}$/.test(record.doc_number)) errors.doc_number = 'أدخل رقم وثيقة من 10 أرقام.';
      record.bank_account = content('bank_account', { max: 34, digits: true, required: requiredIfPopulated('bank_account') }) ?? '';
      if (record.bank_account && !/^\d+$/.test(record.bank_account)) errors.bank_account = 'أدخل رقم الحساب بالأرقام فقط.';
      record.iban = content('iban', { max: 40, digits: true, required: requiredIfPopulated('iban') })?.replace(/\s/g, '').toUpperCase() ?? '';
      if (record.iban && !validIban(record.iban)) errors.iban = 'أدخل آيبان سعوديًا صحيحًا من 24 خانة.';
    }
    const mobile = content('mobile', { max: 30, digits: true, required: requiredIfPopulated('mobile') });
    record.mobile = mobile ? mobileNumber(mobile) : '';
    if (mobile && !record.mobile) errors.mobile = 'أدخل رقم جوال سعوديًا صحيحًا.';
    record.email = content('email', { max: 254, required: requiredIfPopulated('email') }) ?? '';
    if (record.email && !validEmail(record.email)) errors.email = 'أدخل بريدًا إلكترونيًا صحيحًا.';
    if (protectedEdit && record.type !== prior.type) errors.type = 'تغيير النوع يتطلب صلاحية الاطلاع على وثيقة الفرد.';
  }

  if (kind === 'owners') {
    record.type = 'company';
    if (Object.hasOwn(payload, 'type') && payload.type !== 'company') errors.type = 'سجل الشركات مخصص للشركات فقط.';
    record.name = content('name');
    for (const key of ['cr_number', 'unified_number']) {
      const required = !prior || Boolean(prior[key]) || Object.hasOwn(payload, key);
      record[key] = content(key, { required, max: 30, digits: true });
      if (record[key] && !/^\d{5,30}$/.test(record[key])) errors[key] = 'أدخل رقمًا من 5 إلى 30 خانة.';
    }
    // Keep the original schema's required identifier in sync with the company registry.
    record.doc_type = record.cr_number ? 'cr' : 'unified';
    record.doc_number = record.cr_number ?? record.unified_number;
    record.legal_form = content('legal_form', { required: false, max: 40 });
    if (record.legal_form && !companyLegalForms.includes(record.legal_form)) errors.legal_form = 'اختر شكلًا قانونيًا من القائمة.';
    record.activity = content('activity', { required: false });
    record.city = content('city', { max: 100, required: false });
    record.address = content('address', { max: 500, required: false });
    record.phone = content('phone', { max: 40, required: false, digits: true })?.replace(/[\s()-]/g, '') ?? null;
    if (record.phone && !/^\+?\d{7,15}$/.test(record.phone)) errors.phone = 'أدخل رقم هاتف صحيحًا.';
    record.email = content('email', { max: 254, required: false });
    if (record.email && !validEmail(record.email)) errors.email = 'أدخل بريدًا إلكترونيًا صحيحًا.';
  }

  if (Object.keys(errors).length) throw validationError(errors);
  return record;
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
  if (!permissions.has('sensitive:view')) for (const field of sensitive) delete result[field];
  if (kind === 'cars') {
    result.driver_name = row.driver_name ?? row.driver_label ?? null;
    result.statuses = Object.fromEntries(carDocuments.map((document) => [document, expiry_status(row[`${document}_expiry`], today)]));
  } else if (kind === 'people') {
    result.statuses = row.type === 'expat' ? { residency: expiry_status(row.residency_expiry, today) } : {};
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
    return this.transaction(() => {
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
      return applied;
    });
  }

  list(kind, query, permissions) {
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
      for (const key of carDocuments) dateCondition(conditions, params, `c.${key}_expiry`, query[`${key}_status`], today);
    } else if (kind === 'people') {
      select = 'SELECT * FROM people';
      order = ' ORDER BY name, id';
      const searchFields = ['name', 'mobile'];
      if (permissions.has('sensitive:view')) searchFields.push('doc_number');
      addSearch(conditions, params, searchFields, query.q, [['mobile', mobileNumber(normalizeDigits(String(query.q ?? '').trim()))]]);
      if (['saudi', 'expat'].includes(query.type)) { conditions.push('type = ?'); params.push(query.type); }
      if (statuses.includes(query.residency_status)) {
        conditions.push("type = 'expat'");
        dateCondition(conditions, params, 'residency_expiry', query.residency_status, today);
      }
    } else {
      select = `SELECT * FROM (${companySelect})`;
      order = ' ORDER BY name, id';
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
    const record = clean(kind, payload, prior, permissions.has('sensitive:view'), riyadhDay(), allowIncomplete);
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
    if (kind === 'people' && this.db.prepare('SELECT 1 FROM people WHERE type = ? AND doc_number = ? AND id <> ?').get(record.type, record.doc_number, recordId)) {
      duplicate('doc_number', 'رقم الوثيقة مسجل مسبقًا لهذا النوع.');
    }
    if (kind === 'owners') {
      for (const key of ['cr_number', 'unified_number']) {
        if (record[key] && this.db.prepare(`SELECT 1 FROM owners WHERE type = 'company' AND ${key} = ? AND id <> ?`).get(record[key], recordId)) {
          duplicate(key, key === 'cr_number' ? 'رقم السجل التجاري مسجل مسبقًا.' : 'الرقم الموحد مسجل مسبقًا.');
        }
      }
    }
    if (Object.keys(errors).length) throw validationError(errors, conflict ? 409 : 400);

    if (kind === 'cars' && record.owner_person_id) {
      const owner = this.db.prepare('SELECT id FROM owners WHERE person_id = ?').get(record.owner_person_id);
      record.owner_id = owner?.id ?? `${carOwnerLinkPrefix}${record.owner_person_id}`;
      if (!owner) this.db.prepare("INSERT INTO owners (id, type, person_id) VALUES (?, 'individual', ?)")
        .run(record.owner_id, record.owner_person_id);
    }
    const writesDriverLabel = kind === 'cars' && (record.driver_label !== null || prior?.driver_label !== undefined);
    const columns = writesDriverLabel ? [...fields[kind], 'driver_label'] : fields[kind];
    const changed = prior ? columns.filter((key) => prior[key] !== record[key]) : columns;
    if (!prior) {
      this.db.prepare(`INSERT INTO ${kind} (id, ${columns.join(', ')}) VALUES (${Array(columns.length + 1).fill('?').join(', ')})`)
        .run(recordId, ...columns.map((key) => record[key]));
    } else if (changed.length) {
      this.db.prepare(`UPDATE ${kind} SET ${changed.map((key) => `${key} = ?`).join(', ')} WHERE id = ?`)
        .run(...changed.map((key) => record[key]), recordId);
    }
    this.files?.ensureRecord(kind, recordId, record.name, Boolean(prior && changed.includes('name')));
    if (kind === 'owners' && prior && changed.includes('name')) this.files?.syncCompanyAssets(recordId);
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
      const blocked = kind === 'owners' ? (
        this.db.prepare('SELECT 1 FROM cars WHERE owner_id = ?').get(id) ||
        this.db.prepare('SELECT 1 FROM assets WHERE company_id = ?').get(id) ||
        this.db.prepare('SELECT 1 FROM company_documents WHERE company_id = ?').get(id) ||
        (this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cases'").get() &&
          this.db.prepare('SELECT 1 FROM cases WHERE company_id = ?').get(id))
      ) :
        kind === 'people' && (this.db.prepare('SELECT 1 FROM cars WHERE driver_id = ?').get(id) ||
          this.db.prepare(`SELECT 1 FROM owners o WHERE o.person_id = ? AND
            (o.id <> ? OR EXISTS (SELECT 1 FROM cars WHERE owner_id = o.id))`).get(id, carOwnerLink));
      const hasDocuments = this.files && ['cars', 'people'].includes(kind) &&
        this.db.prepare('SELECT 1 FROM record_documents WHERE kind = ? AND record_id = ?').get(kind, id);
      if (blocked || hasDocuments) throw new DomainError('السجل مرتبط بسجلات أخرى ويجب إزالة الارتباط قبل الحذف.', 409);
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

  dashboard(permissions) {
    const today = riyadhDay();
    const threshold = shiftDay(today, 30);
    const counts = { cars: 0, owners: 0, people: 0, alerts: 0 };
    for (const kind of kinds) {
      const companyOnly = kind === 'owners' ? " WHERE type = 'company'" : '';
      if (permissions.has(`${kind}:view`)) counts[kind] = this.db.prepare(`SELECT count(*) AS count FROM ${kind}${companyOnly}`).get().count;
    }
    const groups = [];
    if (permissions.has('cars:view')) {
      for (const key of carDocuments) {
        const column = `${key}_expiry`;
        const rows = this.db.prepare(`SELECT id, name, plate AS subtitle, ${column} AS date FROM cars
          WHERE ${column} <> '' AND ${column} < ? ORDER BY ${column}, name, id`).all(threshold);
        groups.push({ key, items: rows.map((row) => ({ ...row, kind: 'cars', status: expiry_status(row.date, today) })) });
      }
    }
    if (permissions.has('people:view')) {
      const rows = this.db.prepare(`SELECT id, name, residency_expiry AS date FROM people
        WHERE type = 'expat' AND residency_expiry <> '' AND residency_expiry < ? ORDER BY residency_expiry, name, id`).all(threshold);
      groups.push({ key: 'residency', items: rows.map((row) => ({ ...row, kind: 'people', subtitle: 'غير سعودي', status: expiry_status(row.date, today) })) });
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
