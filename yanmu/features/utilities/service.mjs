import { randomUUID } from 'node:crypto';
import { input, requireBody, validation } from '../../shared/input.mjs';
import { DomainError, expiryStatus, normalizeDigits, riyadhDay } from '../../shared/domain.mjs';
import { assetOwnerNameSql, assetOwnershipSource } from '../assets/service.mjs';

const kinds = ['water', 'electricity', 'internet'];
const maxAmount = 9_999_999_999;
const bulkLimit = 500;
const publicAccount = 'id, service_id, account_number, effective_from, effective_to, notes, recorded_at, recorded_by';
const registryOrder = 'ORDER BY u.company_name, u.asset_name, u.service, u.meter_number, u.id';

function requirePermission(permissions, edit = false) {
  if (!permissions.has('utilities:view') || (edit && !permissions.has('utilities:edit'))) {
    throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
  }
}

function parameters(query) {
  return query instanceof URLSearchParams ? Object.fromEntries(query) : (query ?? {});
}

function dateField(read, errors, field, required = false) {
  const date = read(field, { required, digits: true, max: 10 });
  if (date && expiryStatus(date).state === 'missing') errors[field] = 'أدخل تاريخًا صحيحًا.';
  return date;
}

function monthValue(raw, fallback) {
  const month = raw == null || raw === '' ? fallback : typeof raw === 'string' ? normalizeDigits(raw.trim()) : null;
  if (typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return month;
  throw validation({ month: 'اختر شهرًا صحيحًا.' });
}

function amountValue(payload, prior, errors) {
  let amount = prior?.amount_halalas;
  if (Object.hasOwn(payload, 'amount_halalas')) {
    amount = payload.amount_halalas;
  } else if (Object.hasOwn(payload, 'amount')) {
    const value = payload.amount;
    const text = typeof value === 'string' || typeof value === 'number'
      ? normalizeDigits(String(value).trim()).replace('٫', '.') : '';
    if (/^(?:\d+|\d{1,3}(?:[,٬]\d{3})+)(?:\.\d{1,2})?$/.test(text)) {
      const [whole, fraction = ''] = text.replace(/[,٬]/g, '').split('.');
      amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    } else amount = null;
  }
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > maxAmount) {
    errors.amount = 'أدخل مبلغًا من صفر إلى 99999999.99 ريال بمنزلتين عشريتين على الأكثر.';
  }
  return amount;
}

function serviceFields(payload, prior) {
  const errors = {};
  const read = input(payload, prior, errors);
  const archived = Object.hasOwn(payload, 'archived') ? payload.archived : Boolean(prior?.archived_at);
  if (typeof archived !== 'boolean') errors.archived = 'اختر حالة أرشفة صحيحة.';
  const record = {
    asset_id: read('asset_id', { required: true, max: 100 }),
    service: read('service', { required: true, options: kinds }),
    meter_number: read('meter_number', { required: true, digits: true, max: 160 }),
    provider: read('provider', { max: 160 }),
    notes: read('notes', { max: 4000 }),
    archived,
  };
  if (Object.keys(errors).length) throw validation(errors);
  return record;
}

function presentService(service) {
  return { ...service, archived: Boolean(service.archived) };
}

function presentBill(bill) {
  return { ...bill, paid: Boolean(bill.paid_at) };
}

function serviceFilter(query, monthly = false) {
  const { service, asset_id: assetId, company_id: companyId, status } = query;
  const term = normalizeDigits(String(query.q ?? '').trim()).toLowerCase();
  if (service && service !== 'all' && !kinds.includes(service)) throw validation({ service: 'اختر نوع خدمة صحيحًا.' });
  if (status && !['all', 'active', 'archived'].includes(status)) throw validation({ status: 'اختر حالة صحيحة.' });
  if (term.length > 160) throw validation({ q: 'الحد الأقصى للبحث 160 حرفًا.' });
  const filters = [];
  const values = [];
  for (const [column, value] of [['service', service], ['asset_id', assetId], ['company_id', companyId]]) {
    if (value && value !== 'all') {
      filters.push(`u.${column} = ?`);
      values.push(value);
    }
  }
  if (status === 'active') filters.push('u.archived = 0');
  else if (status === 'archived') filters.push('u.archived = 1');
  if (term) {
    const accountFields = monthly ? ', h.account_number, b.account_number' : '';
    const history = monthly ? '' : ` OR EXISTS (SELECT 1 FROM utility_accounts p
      WHERE p.service_id = u.id AND instr(yanmu_search_text(p.account_number), ?) > 0)`;
    filters.push(`(instr(yanmu_search_text(concat_ws(' ', u.meter_number, u.provider, u.asset_name, u.owner_name${accountFields})), ?) > 0${history})`);
    values.push(term);
    if (!monthly) values.push(term);
  }
  return { filters, values };
}

function where(filters) {
  return filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
}

function pageValue(value, fallback, max) {
  return /^\d+$/.test(value ?? '') ? Math.min(Number(value), max) : fallback;
}

function billTotals() {
  return { total: 0, recorded: 0, missing: 0, no_account: 0, paid: 0, unpaid: 0, total_halalas: 0, paid_halalas: 0, unpaid_halalas: 0 };
}

function addBill(totals, row) {
  totals.total++;
  totals[row.status]++;
  if (row.bill_id) {
    totals.recorded++;
    totals.total_halalas += row.amount_halalas;
    if (row.paid) totals.paid_halalas += row.amount_halalas;
    else totals.unpaid_halalas += row.amount_halalas;
  }
}

function reportTotals(rows) {
  const summary = billTotals();
  const groups = { by_service: new Map(), by_company: new Map(), by_facility: new Map() };
  for (const row of rows) {
    const { service, company_id, company_name, asset_id, asset_name, owner_name } = row;
    const groupKeys = [
      [groups.by_service, service, { service }],
      [groups.by_company, company_id, { company_id, company_name: company_name || 'أصول يملكها أفراد' }],
      [groups.by_facility, asset_id, { asset_id, asset_name, company_id, company_name, owner_name }],
    ];
    addBill(summary, row);
    for (const [map, id, header] of groupKeys) {
      if (!map.has(id)) map.set(id, { ...header, ...billTotals() });
      addBill(map.get(id), row);
    }
  }
  const totals = Object.fromEntries(Object.entries(groups).map(([key, map]) => [key, [...map.values()]]));
  return { summary, totals };
}

export class Utilities {
  constructor(store) {
    this.store = store;
    this.db = store.db;
  }

  facilities(permissions) {
    requirePermission(permissions);
    return this.db.prepare(`SELECT a.id, a.name, oc.id AS company_id, oc.name AS company_name,
      ${assetOwnerNameSql} AS owner_name FROM ${assetOwnershipSource} ORDER BY owner_name, a.name, a.id`).all();
  }

  summary(filters = [], values = []) {
    return this.db.prepare(`SELECT count(*) AS total, count(*) FILTER (WHERE u.archived = 0) AS active,
      count(*) FILTER (WHERE u.archived = 1) AS archived,
      count(*) FILTER (WHERE u.service = 'water' AND u.archived = 0) AS water,
      count(*) FILTER (WHERE u.service = 'electricity' AND u.archived = 0) AS electricity,
      count(*) FILTER (WHERE u.service = 'internet' AND u.archived = 0) AS internet
      FROM utility_overview u${where(filters)}`).get(...values);
  }

  list(query, permissions) {
    requirePermission(permissions);
    query = parameters(query);
    const { filters, values } = serviceFilter(query);
    const from = `FROM utility_overview u${where(filters)}`;
    const limit = Math.max(1, pageValue(query.limit, 30, 100));
    const offset = pageValue(query.offset, 0, 1_000_000);
    const { total } = this.db.prepare(`SELECT count(*) AS total ${from}`).get(...values);
    const services = this.db.prepare(`SELECT u.* ${from} ${registryOrder} LIMIT ? OFFSET ?`).all(...values, limit, offset).map(presentService);
    return { services, summary: this.summary(), total, has_more: offset + services.length < total };
  }

  registryReport(query, permissions) {
    requirePermission(permissions);
    const { filters, values } = serviceFilter(parameters(query));
    const from = `FROM utility_overview u${where(filters)}`;
    const services = this.db.prepare(`SELECT u.* ${from} ${registryOrder}`).all(...values)
      .map((row) => ({ ...presentService(row), accounts: [] }));
    const grouped = new Map(services.map((row) => [row.id, row.accounts]));
    const history = this.db.prepare(`SELECT ${publicAccount} FROM utility_account_periods
      WHERE service_id IN (SELECT value FROM json_each(?)) ORDER BY effective_from DESC`).iterate(JSON.stringify([...grouped.keys()]));
    for (const row of history) grouped.get(row.service_id).push(row);
    return { services, summary: this.summary(filters, values) };
  }

  service(id) {
    const service = this.db.prepare('SELECT * FROM utility_overview WHERE id = ?').get(id);
    if (!service) throw new DomainError('الخدمة غير موجودة.', 404);
    return service;
  }

  account(serviceId, accountId) {
    const account = this.db.prepare('SELECT * FROM utility_account_periods WHERE service_id = ? AND id = ?').get(serviceId, accountId);
    if (!account) throw new DomainError('الحساب غير موجود في هذه الخدمة.', 404);
    return account;
  }

  get(id, permissions) {
    requirePermission(permissions);
    const service = this.service(id);
    const accounts = this.db.prepare(`SELECT ${publicAccount} FROM utility_account_periods
      WHERE service_id = ? ORDER BY effective_from DESC`).all(id).map((row) => ({ ...row, bills: [] }));
    const byAccount = new Map(accounts.map((row) => [row.id, row.bills]));
    const bills = this.db.prepare(`SELECT b.* FROM utility_bills b JOIN utility_accounts h ON h.id = b.account_id
      WHERE h.id IN (SELECT value FROM json_each(?)) ORDER BY b.month DESC, h.effective_from DESC, b.id`)
      .all(JSON.stringify([...byAccount.keys()])).map(presentBill);
    for (const bill of bills) byAccount.get(bill.account_id).push(bill);
    return { ...presentService(service), accounts, bills };
  }

  save(payload, actor, permissions, id = null) {
    requirePermission(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      const prior = id ? this.service(id) : null;
      const record = serviceFields(payload, prior);
      const now = new Date().toISOString();
      if (prior) {
        const locked = ['asset_id', 'service', 'meter_number'].filter((field) => prior[field] !== record[field]);
        if (locked.length) throw validation(Object.fromEntries(locked.map((field) => [field, 'هذه البيانات ثابتة بعد تسجيل الخدمة.'])), 409);
        if (Object.hasOwn(payload, 'account_number') || Object.hasOwn(payload, 'effective_from')) {
          throw validation({ account_number: 'أضف تغيير رقم الحساب من سجل الحسابات.' });
        }
        const archivedAt = record.archived ? (prior.archived_at ?? now) : null;
        if (record.provider !== prior.provider || record.notes !== prior.notes || archivedAt !== prior.archived_at) {
          this.db.prepare(`UPDATE utility_services SET provider = ?, notes = ?, archived_at = ?, updated_at = ?, updated_by = ?
            WHERE id = ?`).run(record.provider, record.notes, archivedAt, now, actor, id);
        }
        return this.get(id, permissions);
      }
      if (!this.db.prepare('SELECT 1 FROM assets WHERE id = ?').get(record.asset_id)) {
        throw validation({ asset_id: 'اختر منشأة مسجّلة.' });
      }
      if (this.db.prepare('SELECT 1 FROM utility_services WHERE service = ? AND meter_number = ?').get(record.service, record.meter_number)) {
        throw validation({ meter_number: 'رقم العداد أو معرّف الخدمة مسجّل مسبقًا لهذا النوع.' }, 409);
      }
      const savedId = randomUUID();
      this.db.prepare(`INSERT INTO utility_services
        (id, asset_id, service, meter_number, provider, notes, archived_at, created_at, created_by, updated_at, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(savedId, record.asset_id, record.service, record.meter_number,
        record.provider, record.notes, record.archived ? now : null, now, actor, now, actor);
      const effectiveFrom = payload.effective_from ?? '';
      if (payload.account_number != null && payload.account_number !== '') {
        this.writeAccount(savedId, {
          account_number: payload.account_number, effective_from: effectiveFrom === '' ? riyadhDay() : effectiveFrom,
        }, actor, now);
      } else if (effectiveFrom !== '') {
        throw validation({ account_number: 'أدخل رقم الحساب لتسجيل تاريخ سريانه.' });
      }
      return this.get(savedId, permissions);
    });
  }

  addAccount(id, payload, actor, permissions) {
    requirePermission(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      const service = this.service(id);
      if (service.archived) throw new DomainError('أعد فتح الخدمة المؤرشفة لإضافة حساب.', 409);
      const now = new Date().toISOString();
      const changedId = this.writeAccount(id, payload, actor, now);
      this.touch(id, actor, now);
      return { ...this.get(id, permissions), changed_id: changedId };
    });
  }

  writeAccount(id, payload, actor, now) {
    const errors = {};
    const read = input(payload, null, errors);
    const number = read('account_number', { required: true, digits: true, max: 160 });
    const date = dateField(read, errors, 'effective_from', true);
    const notes = read('notes', { max: 4000 });
    if (Object.keys(errors).length) throw validation(errors);
    if (this.db.prepare('SELECT 1 FROM utility_accounts WHERE service_id = ? AND effective_from = ?').get(id, date)) {
      throw validation({ effective_from: 'يوجد حساب مسجّل بتاريخ السريان نفسه.' }, 409);
    }
    const previous = this.db.prepare(`SELECT id, account_number FROM utility_accounts
      WHERE service_id = ? AND effective_from < ? ORDER BY effective_from DESC LIMIT 1`).get(id, date);
    const next = this.db.prepare(`SELECT account_number FROM utility_accounts
      WHERE service_id = ? AND effective_from > ? ORDER BY effective_from LIMIT 1`).get(id, date);
    if ([previous, next].some((account) => account?.account_number.toUpperCase() === number.toUpperCase())) {
      throw validation({ account_number: 'هذا الحساب مسجّل بالفعل للفترة المجاورة.' }, 409);
    }
    if (previous && this.db.prepare("SELECT 1 FROM utility_bills WHERE account_id = ? AND month || '-01' >= ?").get(previous.id, date)) {
      throw validation({ effective_from: 'يتعارض تاريخ السريان مع فواتير سُجّلت للحساب السابق. راجع تاريخ تغيّر الحساب.' }, 409);
    }
    const accountId = randomUUID();
    this.db.prepare(`INSERT INTO utility_accounts (id, service_id, account_number, effective_from, notes, recorded_at, recorded_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(accountId, id, number, date, notes, now, actor);
    return accountId;
  }

  saveBill(id, accountId, payload, actor, permissions, billId = null) {
    requirePermission(permissions, true);
    requireBody(payload);
    return this.store.transaction(() => {
      const service = this.service(id);
      const changedId = this.writeBill(service, accountId, payload, actor, new Date().toISOString(), { billId });
      return { ...this.get(id, permissions), changed_id: changedId };
    });
  }

  writeBill(service, accountId, payload, actor, now, { billId = null, upsert = false } = {}) {
    const account = this.account(service.id, accountId);
    let prior = null;
    if (billId) {
      prior = this.db.prepare('SELECT * FROM utility_bills WHERE account_id = ? AND id = ?').get(accountId, billId);
      if (!prior) throw new DomainError('الفاتورة غير موجودة لهذا الحساب.', 404);
    }
    const month = monthValue(payload.month, prior?.month);
    const existing = this.db.prepare('SELECT * FROM utility_bills WHERE account_id = ? AND month = ?').get(accountId, month);
    if (upsert) prior = existing;
    else if (existing && existing.id !== prior?.id) throw validation({ month: 'لهذا الحساب فاتورة مسجّلة في الشهر المحدد.' }, 409);
    if (account.effective_from > `${month}-31` || (account.effective_to && account.effective_to < `${month}-01`)) {
      throw validation({ month: 'هذا الحساب لا يسري في الشهر المحدد. اختر الحساب الساري لهذا الشهر.' }, 409);
    }
    if (service.archived_at && month !== prior?.month && month > riyadhDay(new Date(service.archived_at)).slice(0, 7)) {
      throw validation({ month: 'يمكن تسجيل فواتير هذه الخدمة حتى شهر أرشفتها.' }, 409);
    }
    const errors = {};
    const read = input(payload, prior, errors);
    const amount = amountValue(payload, prior, errors);
    const dueDate = dateField(read, errors, 'due_date');
    const notes = read('notes', { max: 4000 });
    const paid = Object.hasOwn(payload, 'paid') ? payload.paid : Boolean(prior?.paid_at);
    if (typeof paid !== 'boolean') errors.paid = 'اختر حالة سداد صحيحة.';
    if (Object.keys(errors).length) throw validation(errors);
    const paidAt = paid ? (prior?.paid_at ?? now) : null;
    if (prior) {
      if (month !== prior.month || amount !== prior.amount_halalas || dueDate !== prior.due_date ||
          paidAt !== prior.paid_at || notes !== prior.notes) {
        this.db.prepare(`UPDATE utility_bills SET month = ?, amount_halalas = ?, due_date = ?, paid_at = ?, notes = ?,
          updated_at = ?, updated_by = ? WHERE id = ?`).run(month, amount, dueDate, paidAt, notes, now, actor, prior.id);
        this.touch(service.id, actor, now);
      }
      return prior.id;
    }
    const savedId = randomUUID();
    this.db.prepare(`INSERT INTO utility_bills
      (id, account_id, account_number, month, amount_halalas, due_date, paid_at, notes, created_at, created_by, updated_at, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(savedId, accountId, account.account_number, month,
      amount, dueDate, paidAt, notes, now, actor, now, actor);
    this.touch(service.id, actor, now);
    return savedId;
  }

  saveMonthly(payload, actor, permissions) {
    requirePermission(permissions, true);
    requireBody(payload);
    const month = monthValue(payload.month);
    if (!Array.isArray(payload.rows) || !payload.rows.length || payload.rows.length > bulkLimit) {
      throw validation({ rows: `أرسل من صف واحد إلى ${bulkLimit} صف لتسجيل الفواتير.` });
    }
    const seen = new Set();
    for (const [index, row] of payload.rows.entries()) {
      requireBody(row);
      if (typeof row.service_id !== 'string' || typeof row.account_id !== 'string' || !row.service_id || !row.account_id) {
        throw validation({ rows: `حدّد الخدمة والحساب في الصف ${index + 1}.` });
      }
      if (seen.has(row.account_id)) throw validation({ rows: `الحساب مكرّر في الصف ${index + 1}.` });
      seen.add(row.account_id);
    }
    return this.store.transaction(() => {
      const now = new Date().toISOString();
      for (const [index, row] of payload.rows.entries()) {
        try {
          this.writeBill(this.service(row.service_id), row.account_id, { ...row, month }, actor, now, { upsert: true });
        } catch (error) {
          if (!(error instanceof DomainError)) throw error;
          const reason = Object.values(error.fields ?? {})[0] ?? error.message;
          throw new DomainError(`الصف ${index + 1}: ${reason}`, error.status, { ...error.fields, row: index + 1 });
        }
      }
      return this.report({ ...payload, month }, permissions);
    });
  }

  report(query, permissions) {
    requirePermission(permissions);
    query = parameters(query);
    const month = monthValue(query.month, riyadhDay().slice(0, 7));
    const first = `${month}-01`;
    const last = `${month}-31`;
    const { filters, values } = serviceFilter(query, true);
    filters.push("(h.id IS NOT NULL OR date(u.created_at, '+3 hours') <= ?)",
      "(u.archived_at IS NULL OR date(u.archived_at, '+3 hours') >= ? OR b.id IS NOT NULL)");
    const rows = this.db.prepare(`SELECT u.id AS service_id, h.id AS account_id, u.asset_id, u.asset_name,
      u.company_id, u.company_name, u.owner_name, u.service, u.meter_number, u.provider, u.archived,
      coalesce(b.account_number, h.account_number) AS account_number, h.effective_from, h.effective_to,
      b.id AS bill_id, b.amount_halalas, b.due_date, b.paid_at, b.notes,
      CASE WHEN h.id IS NULL THEN 'no_account' WHEN b.id IS NULL THEN 'missing'
        WHEN b.paid_at IS NULL THEN 'unpaid' ELSE 'paid' END AS status
      FROM utility_overview u
      LEFT JOIN utility_account_periods h ON h.service_id = u.id AND h.effective_from <= ?
        AND (h.effective_to IS NULL OR h.effective_to >= ?)
      LEFT JOIN utility_bills b ON b.account_id = h.id AND b.month = ?
      ${where(filters)} ${registryOrder}, h.effective_from`)
      .all(last, first, month, ...values, last, first).map((row) => ({ ...presentBill(row), archived: Boolean(row.archived) }));
    return { month, rows, ...reportTotals(rows) };
  }

  touch(id, actor, now) {
    this.db.prepare('UPDATE utility_services SET updated_at = ?, updated_by = ? WHERE id = ?').run(now, actor, id);
  }
}
