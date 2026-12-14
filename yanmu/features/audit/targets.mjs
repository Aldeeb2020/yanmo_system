import { display, documentSections } from './catalog.mjs';

const path = (...parts) => '#' + parts.filter(Boolean).map(encodeURIComponent).join('/');
const title = (...parts) => parts.filter(Boolean).join(' · ');

// Resolve links at read time. An old event need not have a surviving business record.
export function targetFor(db, section, id) {
  if (!id) return null;
  const table = section === 'archive' ? 'archive_files' : section;
  if (['archive_files', 'owners', 'people', 'cars', 'cases', 'assets', 'users'].includes(table)) {
    return db.prepare(`SELECT 1 FROM ${table} WHERE id=?`).get(id) ? { href: path(section, id) } : null;
  }
  if (section === 'attendance') {
    const [company, person] = id.split('/');
    const exists = person ? db.prepare('SELECT 1 FROM attendance_employees WHERE company_id=? AND person_id=?').get(company, person)
      : db.prepare('SELECT 1 FROM owners WHERE id=?').get(company);
    return exists ? { href: path(section, company, person) } : null;
  }
  const parent = Object.keys(documentSections).find((key) => documentSections[key] === section);
  if (parent) {
    const document = parent === 'owners' ? db.prepare('SELECT company_id AS parent FROM company_documents WHERE id=?').get(id)
      : parent === 'assets' ? db.prepare('SELECT asset_id AS parent FROM asset_documents WHERE id=?').get(id)
      : db.prepare('SELECT record_id AS parent FROM record_documents WHERE id=? AND kind=?').get(id, parent);
    return document ? { href: path(parent, document.parent, 'documents', id) } : null;
  }
  if (section === 'utilities') {
    const meter = db.prepare(`SELECT u.id, u.service, a.name FROM utility_services u
      JOIN assets a ON a.id=u.asset_id WHERE u.id=coalesce(
        (SELECT h.service_id FROM utility_bills b JOIN utility_accounts h ON h.id=b.account_id WHERE b.id=?),
        (SELECT service_id FROM utility_accounts WHERE id=?), ?)`).get(id, id, id);
    if (meter) return { href: path(section, meter.id), label: title(meter.name, display('service', meter.service)) };
  }
  if (section === 'rentals') {
    const lease = db.prepare(`WITH period AS (
        SELECT id,contract_id FROM rental_periods WHERE id=coalesce((SELECT period_id FROM rental_payments WHERE id=:id),:id)
      ), contract AS (
        SELECT id,unit_id FROM rental_contracts WHERE id=coalesce((SELECT contract_id FROM period),:id)
      )
      SELECT p.name, u.id AS unit, u.number, (SELECT id FROM contract) AS contract, (SELECT id FROM period) AS period
      FROM rental_units u JOIN rental_properties p ON p.id=u.property_id
      WHERE u.id=coalesce((SELECT unit_id FROM contract),:id)`).get({ id });
    if (lease) return { href: path(section, 'units', lease.unit, lease.contract, lease.period),
      label: title(lease.name, id !== lease.unit && 'وحدة ' + lease.number) };
  }
  return null;
}
