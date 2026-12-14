import { targetFor } from './targets.mjs';
import { changesFor, display } from './catalog.mjs';

// Only project fields we can show. Private fields are tested with IS NOT in SQLite.
// The two row images live for one HTTP request, never in a shared process cache.
const tracked = {
  owners: 'id name type city legal_form activity',
  people: 'id name type residency_expiry national_id_expiry',
  cars: 'id name model insurance_expiry inspection_expiry registration_expiry',
  assets: 'id name owner_type property_type use city district area state',
  users: 'id name login active permissions',
  asset_documents: 'id name category authority issue_date expiry_date archived',
  company_documents: 'id name category authority issue_date due_date archived',
  record_documents: 'id name category authority issue_date due_date archived',
  record_files: 'id document_id version_number position',
  cases: 'id title category department priority due_date archived workflow_status',
  case_stages: 'id title status position due_date',
  attendance_days: 'company_id person_id date actual_in actual_out scheduled_in scheduled_out status',
  attendance_terms: 'company_id person_id effective_month scheduled_in scheduled_out grace_minutes payroll_days',
  attendance_company_settings: 'company_id effective_month scheduled_in scheduled_out grace_minutes payroll_days',
};
const direct = {
  rental_properties: ['عقار', 'name', 'notes'],
  rental_units: ['وحدة', 'number type value_halalas', 'notes'],
  rental_contracts: ['عقد', 'number starts_on ends_on annual_rent_halalas', 'tenant_name tenant_phone notes'],
  rental_periods: ['فترة إيجار', 'starts_on ends_on due_on rent_due_halalas tax_due_halalas', 'notes'],
  utility_services: ['عداد', 'service provider archived_at', 'meter_number notes'],
  utility_accounts: ['حساب خدمة', 'effective_from', 'account_number notes'],
  utility_bills: ['فاتورة', 'month amount_halalas due_date paid_at', 'notes'],
};

function rowKey(table, row) {
  return [table, row.id ?? row.company_id, row.person_id, row.date].join('/');
}
export function captured(audit, table, row) {
  return audit.context()?.rows.get(rowKey(table, row)) ?? {};
}

function sqlRow(prefix, fields) {
  if (!prefix) return 'NULL';
  return `json_object(${fields.map((name) => `'${name}', ${prefix}.${name}`).join(',')})`;
}

function install(db, table, operation, expression) {
  db.exec(`CREATE TEMP TRIGGER audit_${table}_${operation} AFTER ${operation} ON main.${table}
    BEGIN SELECT ${expression}; END`);
}

export function captureRows(audit) {
  const { db } = audit;
  db.function('audit_remember', (table, prior, saved) => {
    const ctx = audit.context();
    if (ctx) {
      const before = JSON.parse(prior);
      const after = JSON.parse(saved);
      const key = rowKey(table, after || before);
      // Stage reordering sometimes writes the same row several times.
      const first = ctx.rows.get(key);
      ctx.rows.set(key, { before: first ? first.before : before, after });
    }
    return 1;
  });
  for (const [table, columns] of Object.entries(tracked)) {
    for (const operation of ['INSERT', 'UPDATE', 'DELETE']) {
      const fields = columns.split(' ');
      const before = sqlRow(operation !== 'INSERT' && 'OLD', fields);
      const after = sqlRow(operation !== 'DELETE' && 'NEW', fields);
      install(db, table, operation, `audit_remember('${table}',${before},${after})`);
    }
  }

  // These tables have no legacy events. Record their changes inside the same statement,
  // excluding timestamp-only updates on parents when a bill or payment is saved.
  db.function('audit_change', (table, prior, saved, privateFields, actor) => {
    const before = JSON.parse(prior);
    const after = JSON.parse(saved);
    const [label, columns] = direct[table];
    const fields = columns.split(' ').filter((key) => before?.[key] !== after[key] && (before || after[key] != null));
    const flags = JSON.parse(privateFields);
    fields.push(...Object.keys(flags).filter((key) => flags[key]));
    if (!before || fields.length) {
      const section = table.startsWith('rental_') ? 'rentals' : 'utilities';
      const suffix = after.name || after.number || after.starts_on || after.month || display('service', after.service) || after.effective_from;
      const context = targetFor(db, section, after.id)?.label;
      audit.write({ actor, section, action: before ? 'update' : 'create', recordId: after.id, detail: context,
        title: [label, suffix].filter(Boolean).join(' · '), changes: changesFor(fields, before, after) });
    }
    return 1;
  });
  for (const [table, [, columns, hidden]] of Object.entries(direct)) {
    for (const operation of ['INSERT', 'UPDATE']) {
      const update = operation === 'UPDATE';
      const fields = ['id', ...columns.split(' ')];
      const privateFields = hidden.split(' ').map((key) =>
        `'${key}', NEW.${key} IS NOT ${update ? 'OLD.' + key : 'NULL'}`);
      const actor = table === 'utility_accounts' ? 'recorded_by' : 'updated_by';
      install(db, table, operation, `audit_change('${table}', ${sqlRow(update && 'OLD', fields)},
        ${sqlRow('NEW', fields)}, json_object(${privateFields.join(',')}), NEW.${actor})`);
    }
  }
}
