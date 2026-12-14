import { randomUUID } from 'node:crypto';
import { dayValue, DomainError, normalizeDigits, riyadhDay } from '../../shared/domain.mjs';
import { input, requireBody, validation } from '../../shared/input.mjs';

const maxHalalas = 9_999_999_999;
const totalFields = ['rent_due_halalas', 'tax_due_halalas', 'rent_paid_halalas', 'tax_paid_halalas',
  'rent_remaining_halalas', 'tax_remaining_halalas', 'total_due_halalas', 'total_paid_halalas', 'total_remaining_halalas'];
const reportStatuses = ['all', 'paid', 'partial', 'unpaid', 'overdue'];
const overdue = 'p.inferred_due = 0 AND p.due_on < ? AND p.total_remaining_halalas > 0';
const propertyOverview = `SELECT property.id, property.name, property.notes,
  (SELECT count(*) FROM rental_units u WHERE u.property_id = property.id) AS unit_count
  FROM rental_properties property`;
const unitOverview = `SELECT u.*, property.name AS property_name,
  active.id AS current_contract_id, active.tenant_name AS current_tenant_name,
  (SELECT count(*) FROM rental_contracts rc WHERE rc.unit_id = u.id) AS contract_count
  FROM rental_units u JOIN rental_properties property ON property.id = u.property_id
  LEFT JOIN rental_contracts active ON active.id = (
    SELECT rc.id FROM rental_contracts rc WHERE rc.unit_id = u.id AND rc.starts_on <= ? AND rc.ends_on >= ?
    ORDER BY rc.starts_on DESC, rc.id LIMIT 1
  )`;
const contractLocation = 'u.number AS unit_number, u.type AS unit_type, u.value_halalas AS unit_value_halalas, u.property_id, property.name AS property_name';
const importPropertyNote = 'عقار من كشف الإيجارات المستورد لعام 2026.';
const importRowNote = /^المصدر Excel، ورقة «.+»، صف [1-9]\d*\.$/su;
const workbookReviewText = new Map([
  ['صف من ورقة مخفية للفترة الأولى، محفوظ للرجوع إليه.', 'سجل تاريخي للفترة الأولى.'],
  ['كشف المصدر لا يبيّن المبلغ المستحق لهذه الفترة في خانة مستقلة.', 'مبلغ الإيجار المستحق لهذه الفترة غير محدد.'],
  ['المتبقي في Excel يختلف عن المستحق بعد طرح المحصّل.', 'المتبقي المسجّل يختلف عن المستحق بعد طرح المحصّل.'],
]);

function requirePermission(permissions, edit = false) {
  if (!permissions.has('rentals:view') || (edit && !permissions.has('rentals:edit'))) {
    throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
  }
}

function queryObject(query) {
  return query instanceof URLSearchParams ? Object.fromEntries(query) : (query ?? {});
}

function dateField(read, errors, field, required = true) {
  const date = read(field, { required, digits: true, max: 10 });
  if (date && dayValue(date) === null) errors[field] = 'أدخل تاريخًا صحيحًا.';
  return date;
}

function moneyField(payload, prior, field, errors, fallback) {
  const priorAmount = prior?.[`${field}_halalas`] ?? fallback;
  if (!Object.hasOwn(payload, field) && priorAmount !== undefined) return priorAmount;
  const raw = payload[field];
  if ((raw == null || (typeof raw === 'string' && raw.trim() === '')) && fallback !== undefined) return fallback;
  const text = typeof raw === 'string' || typeof raw === 'number' ? normalizeDigits(String(raw).trim()).replace('٫', '.') : '';
  if (/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)(?:\.\d{1,2})?$/.test(text)) {
    const [whole, fraction = ''] = text.replace(/[,٬]/g, '').split('.');
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (Number.isSafeInteger(amount) && amount <= maxHalalas) return amount;
  }
  errors[field] = 'أدخل مبلغًا من صفر إلى 99999999.99 ريال بمنزلتين عشريتين على الأكثر.';
  return null;
}

function dateOrder(record, errors) {
  if (record.starts_on && record.ends_on && record.ends_on < record.starts_on) {
    errors.ends_on = 'تاريخ النهاية يجب أن يوافق تاريخ البداية أو يأتي بعده.';
  }
}

function validate(errors) {
  if (Object.keys(errors).length) throw validation(errors);
}

function persist(db, table, record, actor, prior = null) {
  const changed = Object.keys(record).filter((field) => !prior || record[field] !== prior[field]);
  const id = prior?.id ?? randomUUID();
  const now = new Date().toISOString();
  if (!prior) {
    const columns = ['id', ...changed, 'recorded_at', 'recorded_by', 'updated_at', 'updated_by'];
    db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
      .run(id, ...changed.map((field) => record[field]), now, actor, now, actor);
  } else if (changed.length) {
    db.prepare(`UPDATE ${table} SET ${changed.map((field) => `${field} = ?`).join(', ')}, updated_at = ?, updated_by = ? WHERE id = ?`)
      .run(...changed.map((field) => record[field]), now, actor, id);
  }
  return { id, changed, now };
}

function termValue(query) {
  const term = normalizeDigits(String(query.q ?? '').trim()).toLowerCase();
  if (term.length > 160) throw validation({ q: 'الحد الأقصى للبحث 160 حرفًا.' });
  return term;
}

function pageValue(value, fallback, max) {
  return /^\d+$/.test(value ?? '') ? Math.min(Number(value), max) : fallback;
}

function isImportNote(note) {
  return note === importPropertyNote || (typeof note === 'string' && importRowNote.test(note));
}

function rentalNotes(read, prior) {
  const notes = read('notes', { max: 4000 });
  return notes ?? (isImportNote(prior?.notes) ? prior.notes : null);
}

function presentRecord(record) {
  return isImportNote(record.notes) ? { ...record, notes: null } : record;
}

function presentPeriod(row) {
  return { ...presentRecord(row), overdue: Boolean(row.overdue), inferred_due: Boolean(row.inferred_due) };
}

function queryBounds(query, today) {
  const year = today.slice(0, 4);
  const errors = {};
  const read = input(query, null, errors);
  const from = dateField(read, errors, 'from', false) ?? `${year}-01-01`;
  const to = dateField(read, errors, 'to', false) ?? `${year}-12-31`;
  if (to < from) errors.to = 'تاريخ نهاية الفترة يجب أن يوافق بدايتها أو يأتي بعدها.';
  validate(errors);
  return { from, to };
}

export class Rentals {
  constructor(store) {
    this.store = store;
    this.db = store.db;
  }

  properties(permissions) {
    requirePermission(permissions);
    return { properties: this.db.prepare(`${propertyOverview} ORDER BY property.name, property.id`).all().map(presentRecord) };
  }

  workbookRows(rawQuery, permissions) {
    requirePermission(permissions);
    const query = queryObject(rawQuery);
    const term = termValue(query);
    const filters = [];
    const values = [];
    if (query.property_name && query.property_name !== 'all') {
      filters.push('r.property_name = ?');
      values.push(query.property_name);
    }
    if (term) {
      filters.push("instr(yanmu_search_text(concat_ws(' ', r.property_name, r.unit_number, r.sheet, r.data, r.review)), ?) > 0");
      values.push(term);
    }
    const where = filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
    const imports = this.db.prepare('SELECT id, filename, recorded_at FROM rental_imports ORDER BY recorded_at DESC, id').all();
    const rows = this.db.prepare(`SELECT r.id, r.import_id, r.sheet, r.row_number, r.property_name, r.unit_number,
      r.data, r.review, r.unit_id, r.contract_id, r.period_id FROM rental_import_rows r
      JOIN rental_imports batch ON batch.id = r.import_id${where}
      ORDER BY batch.recorded_at DESC, batch.id, r.sheet, r.row_number`).all(...values)
      .map((row) => ({ ...row, data: JSON.parse(row.data), review: JSON.parse(row.review).map((note) => workbookReviewText.get(note) ?? note) }));
    return { imports, rows, total: rows.length };
  }

  propertyRecord(id) {
    const property = this.db.prepare('SELECT * FROM rental_properties WHERE id = ?').get(id);
    if (!property) throw new DomainError('العقار غير موجود في قسم الإيجارات.', 404);
    return property;
  }

  saveProperty(payload, actor, permissions, id = null) {
    requirePermission(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      const prior = id ? this.propertyRecord(id) : null;
      const errors = {};
      const read = input(payload, prior, errors);
      const record = { name: read('name', { required: true, max: 200 }), notes: rentalNotes(read, prior) };
      validate(errors);
      if (this.db.prepare('SELECT 1 FROM rental_properties WHERE name = ? AND id <> ?').get(record.name, id ?? '')) {
        throw validation({ name: 'هذا العقار مسجل مسبقًا في قسم الإيجارات.' }, 409);
      }
      const saved = persist(this.db, 'rental_properties', record, actor, prior);
      return presentRecord(this.db.prepare(`${propertyOverview} WHERE property.id = ?`).get(saved.id));
    });
  }

  units(rawQuery, permissions) {
    requirePermission(permissions);
    const query = queryObject(rawQuery);
    const term = termValue(query);
    const today = riyadhDay();
    const conditions = [];
    const values = [today, today];
    if (query.property_id && query.property_id !== 'all') {
      conditions.push('u.property_id = ?');
      values.push(query.property_id);
    }
    if (term) {
      conditions.push(`(instr(yanmu_search_text(concat_ws(' ', property.name, u.number, u.type, u.notes)), ?) > 0 OR EXISTS (
        SELECT 1 FROM rental_contracts rc WHERE rc.unit_id = u.id
        AND instr(yanmu_search_text(concat_ws(' ', rc.number, rc.tenant_name, rc.tenant_phone)), ?) > 0
      ))`);
      values.push(term, term);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
    const units = this.db.prepare(`${unitOverview}${where} ORDER BY property.name, u.number, u.id`).all(...values).map(presentRecord);
    return { units };
  }

  unit(id, permissions) {
    requirePermission(permissions);
    const today = riyadhDay();
    const unit = this.db.prepare(`${unitOverview} WHERE u.id = ?`).get(today, today, id);
    if (!unit) throw new DomainError('الوحدة الإيجارية غير موجودة.', 404);
    const contracts = this.db.prepare(`SELECT c.*, (SELECT count(*) FROM rental_periods p WHERE p.contract_id = c.id) AS period_count
      FROM rental_contracts c WHERE c.unit_id = ? ORDER BY c.starts_on DESC, c.id`).all(id).map(presentRecord);
    return { ...presentRecord(unit), contracts };
  }

  unitRecord(id) {
    const unit = this.db.prepare('SELECT * FROM rental_units WHERE id = ?').get(id);
    if (!unit) throw new DomainError('الوحدة الإيجارية غير موجودة.', 404);
    return unit;
  }

  saveUnit(payload, actor, permissions, id = null) {
    requirePermission(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      const prior = id ? this.unitRecord(id) : null;
      const errors = {};
      const read = input(payload, prior, errors);
      const record = {
        property_id: read('property_id', { required: true, max: 100 }),
        number: read('number', { required: true, digits: true, max: 100 }),
        type: read('type', { required: true, max: 100 }),
        value_halalas: moneyField(payload, prior, 'value', errors, null),
        notes: rentalNotes(read, prior),
      };
      if (record.property_id && !this.db.prepare('SELECT 1 FROM rental_properties WHERE id = ?').get(record.property_id)) {
        errors.property_id = 'اختر عقارًا مسجّلًا في قسم الإيجارات.';
      }
      validate(errors);
      if (prior && record.property_id !== prior.property_id &&
          this.db.prepare('SELECT 1 FROM rental_contracts WHERE unit_id = ?').get(prior.id)) {
        throw validation({ property_id: 'تبقى الوحدة مرتبطة بعقارها بعد تسجيل عقد إيجار عليها.' }, 409);
      }
      if (this.db.prepare('SELECT 1 FROM rental_units WHERE property_id = ? AND number = ? AND id <> ?')
        .get(record.property_id, record.number, id ?? '')) {
        throw validation({ number: 'رقم الوحدة مسجّل مسبقًا في هذا العقار.' }, 409);
      }
      const saved = persist(this.db, 'rental_units', record, actor, prior);
      return { ...this.unit(saved.id, permissions), changed_id: saved.id };
    });
  }

  contractRecord(unitId, contractId) {
    const contract = this.db.prepare('SELECT * FROM rental_contracts WHERE unit_id = ? AND id = ?').get(unitId, contractId);
    if (!contract) throw new DomainError('العقد غير موجود في هذه الوحدة.', 404);
    return contract;
  }

  contract(unitId, contractId, permissions, { includeHistory = true } = {}) {
    requirePermission(permissions);
    const contract = this.db.prepare(`SELECT c.*, ${contractLocation} FROM rental_contracts c
      JOIN rental_units u ON u.id = c.unit_id JOIN rental_properties property ON property.id = u.property_id
      WHERE c.unit_id = ? AND c.id = ?`).get(unitId, contractId);
    if (!contract) throw new DomainError('العقد غير موجود في هذه الوحدة.', 404);
    const periods = this.db.prepare(`SELECT p.*, (${overdue}) AS overdue FROM rental_period_balances p
      WHERE p.contract_id = ? ORDER BY p.starts_on, p.due_on, p.id`).all(riyadhDay(), contractId)
      .map((row) => ({ ...presentPeriod(row), payments: [] }));
    const paymentsByPeriod = new Map(periods.map((period) => [period.id, period.payments]));
    const payments = this.db.prepare(`SELECT r.* FROM rental_payments r JOIN rental_periods p ON p.id = r.period_id
      WHERE p.contract_id = ? ORDER BY r.paid_on, r.recorded_at, r.id`).all(contractId);
    for (const receipt of payments) {
      receipt.history = [];
      paymentsByPeriod.get(receipt.period_id)?.push(receipt);
    }
    if (includeHistory && payments.length) {
      const historyByPayment = new Map(payments.map(({ id, history }) => [id, history]));
      const events = this.db.prepare(`SELECT e.* FROM rental_payment_events e JOIN rental_payments r ON r.id = e.payment_id
        JOIN rental_periods p ON p.id = r.period_id WHERE p.contract_id = ? ORDER BY e.id DESC`).iterate(contractId);
      for (const event of events) historyByPayment.get(event.payment_id)?.push({ ...event, details: JSON.parse(event.details) });
    }
    return { ...presentRecord(contract), period_count: periods.length, periods };
  }

  saveContract(unitId, payload, actor, permissions, contractId = null) {
    requirePermission(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      this.unitRecord(unitId);
      const prior = contractId ? this.contractRecord(unitId, contractId) : null;
      const errors = {};
      const read = input(payload, prior, errors);
      const record = {
        unit_id: unitId,
        number: read('number', { max: 120, digits: true }),
        tenant_name: read('tenant_name', { required: true, max: 200 }),
        tenant_phone: read('tenant_phone', { max: 60, digits: true }),
        starts_on: dateField(read, errors, 'starts_on'),
        ends_on: dateField(read, errors, 'ends_on'),
        annual_rent_halalas: moneyField(payload, prior, 'annual_rent', errors),
        notes: rentalNotes(read, prior),
      };
      dateOrder(record, errors);
      validate(errors);
      if (this.db.prepare(`SELECT 1 FROM rental_contracts WHERE unit_id = ? AND id <> ?
        AND starts_on <= ? AND ends_on >= ?`).get(unitId, contractId ?? '', record.ends_on, record.starts_on)) {
        throw validation({ starts_on: 'مدة العقد تتداخل مع عقد آخر لهذه الوحدة.' }, 409);
      }
      if (prior && this.db.prepare('SELECT 1 FROM rental_periods WHERE contract_id = ? AND (starts_on < ? OR ends_on > ?)')
        .get(contractId, record.starts_on, record.ends_on)) {
        throw validation({ ends_on: 'مدة العقد يجب أن تشمل جميع الفترات المسجلة عليه.' }, 409);
      }
      const saved = persist(this.db, 'rental_contracts', record, actor, prior);
      return { ...this.contract(unitId, saved.id, permissions), changed_id: saved.id };
    });
  }

  periodRecord(contractId, periodId) {
    const period = this.db.prepare('SELECT * FROM rental_periods WHERE contract_id = ? AND id = ?').get(contractId, periodId);
    if (!period) throw new DomainError('الفترة غير موجودة في هذا العقد.', 404);
    return period;
  }

  collections(periodId, exclude = '') {
    return this.db.prepare(`SELECT p.rent_paid_halalas - coalesce(receipt.rent_paid_halalas, 0) AS rent,
      p.tax_paid_halalas - coalesce(receipt.tax_paid_halalas, 0) AS tax
      FROM rental_period_balances p LEFT JOIN rental_payments receipt ON receipt.period_id = p.id AND receipt.id = ?
      WHERE p.id = ?`).get(exclude, periodId);
  }

  savePeriod(unitId, contractId, payload, actor, permissions, periodId = null) {
    requirePermission(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      const contract = this.contractRecord(unitId, contractId);
      const prior = periodId ? this.periodRecord(contractId, periodId) : null;
      const errors = {};
      const read = input(payload, prior, errors);
      const record = {
        contract_id: contractId,
        starts_on: dateField(read, errors, 'starts_on'),
        ends_on: dateField(read, errors, 'ends_on'),
        due_on: dateField(read, errors, 'due_on'),
        rent_due_halalas: moneyField(payload, prior, 'rent_due', errors),
        tax_due_halalas: moneyField(payload, prior, 'tax_due', errors, 0),
        notes: rentalNotes(read, prior),
      };
      dateOrder(record, errors);
      validate(errors);
      if (record.starts_on < contract.starts_on || record.ends_on > contract.ends_on) {
        throw validation({ starts_on: 'أدخل فترة تقع ضمن مدة العقد.' });
      }
      if (this.db.prepare(`SELECT 1 FROM rental_periods WHERE contract_id = ? AND id <> ?
        AND starts_on <= ? AND ends_on >= ?`).get(contractId, periodId ?? '', record.ends_on, record.starts_on)) {
        throw validation({ starts_on: 'تتداخل هذه الفترة مع فترة أخرى في العقد.' }, 409);
      }
      if (prior) {
        const collected = this.collections(periodId);
        if (record.rent_due_halalas < collected.rent) errors.rent_due = 'قيمة الإيجار أقل من الإيجار المحصّل لهذه الفترة.';
        if (record.tax_due_halalas < collected.tax) errors.tax_due = 'قيمة الضريبة أقل من الضريبة المحصّلة لهذه الفترة.';
        if (Object.keys(errors).length) throw validation(errors, 409);
      }
      const saved = persist(this.db, 'rental_periods', record, actor, prior);
      const confirmedDue = payload.confirm_due === true && Object.hasOwn(payload, 'due_on');
      if (prior && (record.due_on !== prior.due_on || confirmedDue)) {
        const result = this.db.prepare('UPDATE rental_imported_periods SET inferred_due = 0 WHERE period_id = ? AND inferred_due = 1').run(prior.id);
        if (result.changes && !saved.changed.length) {
          this.db.prepare('UPDATE rental_periods SET updated_at = ?, updated_by = ? WHERE id = ?').run(saved.now, actor, prior.id);
          this.store.auditLog?.write({ section: 'rentals', actor, recordId: prior.id, action: 'confirm_due', title: 'فترة إيجار · ' + record.starts_on });
        }
      }
      return { ...this.contract(unitId, contractId, permissions), changed_id: saved.id };
    });
  }

  savePayment(unitId, contractId, periodId, payload, actor, permissions, paymentId = null) {
    requirePermission(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      this.contractRecord(unitId, contractId);
      const period = this.periodRecord(contractId, periodId);
      const prior = paymentId && this.db.prepare('SELECT * FROM rental_payments WHERE period_id = ? AND id = ?').get(periodId, paymentId);
      if (paymentId && !prior) throw new DomainError('الدفعة غير موجودة في هذه الفترة.', 404);
      const errors = {};
      const read = input(payload, prior, errors);
      const hasRequestId = !paymentId && Object.hasOwn(payload, 'request_id');
      const requestId = hasRequestId ? payload.request_id : null;
      if (hasRequestId && (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(requestId))) {
        errors.request_id = 'معرّف تسجيل الدفعة غير صالح.';
      }
      const record = {
        period_id: periodId,
        paid_on: dateField(read, errors, 'paid_on'),
        rent_paid_halalas: moneyField(payload, prior, 'rent_paid', errors, 0),
        tax_paid_halalas: moneyField(payload, prior, 'tax_paid', errors, 0),
        reference: read('reference', { max: 120, digits: true }),
        notes: read('notes', { max: 4000 }),
      };
      validate(errors);
      if (record.rent_paid_halalas + record.tax_paid_halalas === 0) {
        throw validation({ rent_paid: 'أدخل مبلغًا موجبًا في الإيجار أو الضريبة.' });
      }
      if (requestId) {
        const receipt = this.db.prepare(`SELECT r.id, e.details FROM rental_payments r
          LEFT JOIN rental_payment_events e ON e.payment_id = r.id AND e.event = 'created'
          WHERE r.period_id = ? AND r.request_id = ?`).get(periodId, requestId);
        if (receipt) {
          const original = receipt.details ? JSON.parse(receipt.details) : {};
          if (Object.entries(record).some(([field, value]) => !Object.hasOwn(original, field) || original[field].to !== value)) {
            const message = 'سُجّلت دفعة من هذا النموذج ببيانات مختلفة. افتح نموذجًا جديدًا لتسجيل دفعة أخرى.';
            throw new DomainError(message, 409, { request_id: message });
          }
          return { ...this.contract(unitId, contractId, permissions), changed_id: receipt.id };
        }
      }
      const collected = this.collections(periodId, paymentId ?? '');
      if (record.rent_paid_halalas > period.rent_due_halalas - collected.rent) {
        errors.rent_paid = 'مبلغ الإيجار أكبر من الرصيد المستحق لهذه الفترة.';
      }
      if (record.tax_paid_halalas > period.tax_due_halalas - collected.tax) {
        errors.tax_paid = 'مبلغ الضريبة أكبر من الرصيد المستحق لهذه الفترة.';
      }
      if (Object.keys(errors).length) throw validation(errors, 409);
      const data = requestId ? { ...record, request_id: requestId } : record;
      const saved = persist(this.db, 'rental_payments', data, actor, prior || null);
      if (saved.changed.length) {
        const changes = Object.fromEntries(saved.changed.filter((field) => field !== 'request_id')
          .map((field) => [field, { from: prior?.[field] ?? null, to: record[field] }]));
        this.db.prepare(`INSERT INTO rental_payment_events (payment_id, event, actor, occurred_at, details)
          VALUES (?, ?, ?, ?, ?)`).run(saved.id, prior ? 'corrected' : 'created', actor, saved.now, JSON.stringify(changes));
      }
      return { ...this.contract(unitId, contractId, permissions), changed_id: saved.id };
    });
  }

  list(query, permissions) {
    return this.statement(query, permissions, true);
  }

  report(query, permissions) {
    return this.statement(query, permissions, false);
  }

  statement(rawQuery, permissions, paged) {
    requirePermission(permissions);
    const query = queryObject(rawQuery);
    const today = riyadhDay();
    const { from, to } = queryBounds(query, today);
    const term = termValue(query);
    const { status, property_id: propertyId } = query;
    if (status && !reportStatuses.includes(status)) throw validation({ status: 'اختر حالة سداد صحيحة.' });
    const filters = ['p.due_on BETWEEN ? AND ?'];
    const values = [from, to];
    if (propertyId && propertyId !== 'all') {
      filters.push('u.property_id = ?');
      values.push(propertyId);
    }
    if (status === 'overdue') {
      filters.push(overdue);
      values.push(today);
    } else if (status && status !== 'all') {
      filters.push('p.status = ?');
      values.push(status);
    }
    if (term) {
      filters.push(`(instr(yanmu_search_text(concat_ws(' ', property.name, u.number, u.type, c.number, c.tenant_name, c.tenant_phone, p.notes)), ?) > 0
        OR EXISTS (SELECT 1 FROM rental_payments r WHERE r.period_id = p.id AND instr(yanmu_search_text(r.reference), ?) > 0))`);
      values.push(term, term);
    }
    const source = `FROM rental_period_balances p JOIN rental_contracts c ON c.id = p.contract_id
      JOIN rental_units u ON u.id = c.unit_id JOIN rental_properties property ON property.id = u.property_id
      WHERE ${filters.join(' AND ')}`;
    const totals = totalFields.map((field) => `coalesce(sum(p.${field}), 0) AS ${field}`);
    const summary = this.db.prepare(`SELECT ${totals.join(', ')}, count(*) AS period_count,
      count(*) FILTER (WHERE ${overdue}) AS overdue_count ${source}`).get(today, ...values);
    const offset = paged ? pageValue(query.offset, 0, 1_000_000) : 0;
    const page = paged ? [Math.max(1, pageValue(query.limit, 30, 100)), offset] : [];
    const rows = this.db.prepare(`SELECT p.*, c.unit_id, c.number AS contract_number,
      c.starts_on AS contract_starts_on, c.ends_on AS contract_ends_on, c.annual_rent_halalas, c.tenant_name, c.tenant_phone,
      ${contractLocation}, (${overdue}) AS overdue ${source}
      ORDER BY p.due_on, property.name, u.number, p.id${paged ? ' LIMIT ? OFFSET ?' : ''}`)
      .all(today, ...values, ...page).map(presentPeriod);
    const total = summary.period_count;
    return { from, to, rows, summary, total, has_more: offset + rows.length < total };
  }
}
