import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readAttendanceWorkbook } from '../yanmu/formats/workbook.mjs';
import { Client, fixtures, runCli } from './helpers.mjs';

const from = '2000-01-01';
const to = '2000-12-31';

async function createLease(client, name = 'مبنى الاختبار') {
  const property = await client.add('rentals/properties', { name });
  const unit = await client.add('rentals/units', {
    property_id: property.id, number: '٠٧', type: 'محل', value: '10,000',
  });
  const contractRoot = `rentals/units/${unit.id}/contracts`;
  const contract = await client.add(contractRoot, {
    tenant_name: 'مستأجر تجريبي', tenant_phone: '٠٥٠٠٠٠٠٠٠٠', number: 'R-2000',
    starts_on: from, ends_on: to, annual_rent: '24,000',
  });
  return { property, unit, contract, path: `${contractRoot}/${contract.id}` };
}

test('standalone rentals track contract periods and reconcile rent and tax separately', async (t) => {
  const { admin, dbPath, env } = await fixtures(t);
  assert.deepEqual((await admin.request('rentals/properties')).properties, []);
  const { property, unit, contract, path } = await createLease(admin);
  assert.equal(unit.property_id, property.id);
  assert.equal(unit.property_name, property.name);
  assert.equal(unit.value_halalas, 1_000_000);
  assert.equal(contract.annual_rent_halalas, 2_400_000);
  assert.equal((await admin.request(`rentals/units?property_id=${property.id}`)).units[0].id, unit.id);
  const withoutValue = await admin.add('rentals/units', { property_id: property.id, number: '08', type: 'محل' });
  assert.equal(withoutValue.value_halalas, null);
  await admin.request('rentals/units', {
    method: 'POST', body: { property_id: 'missing-property', number: '01', type: 'محل' }, status: 400,
  });
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.deepEqual(db.prepare('PRAGMA foreign_key_list(rental_units)').all().map((row) => row.table), ['rental_properties']);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_list(rental_properties)').all(), []);
  } finally {
    db.close();
  }

  const withPeriod = await admin.add(`${path}/periods`, {
    starts_on: from, ends_on: '2000-06-30', due_on: from, rent_due: '١٢٬٠٠٠٫٢٥', tax_due: '15.50',
  });
  const period = withPeriod.periods[0];
  assert.equal(period.rent_due_halalas, 1_200_025);
  assert.equal(period.tax_due_halalas, 1550);
  assert.equal(period.status, 'unpaid');
  const periodPath = `${path}/periods/${period.id}`;
  await admin.request(`${path}/periods`, {
    method: 'POST', status: 409,
    body: { starts_on: '2000-06-30', ends_on: '2000-07-30', due_on: from, rent_due: '500' },
  });
  const receipt = {
    paid_on: '2000-01-03', rent_paid: '8000', tax_paid: '10', reference: 'receipt-a', request_id: 'rent-test-a',
  };
  const first = await admin.add(`${periodPath}/payments`, receipt);
  assert.equal(first.periods[0].status, 'partial');
  assert.equal(first.periods[0].rent_remaining_halalas, 400_025);
  assert.equal(first.periods[0].tax_remaining_halalas, 550);
  const retried = await admin.add(`${periodPath}/payments`, receipt);
  assert.equal(retried.periods[0].payments.length, 1);
  assert.equal(retried.periods[0].rent_paid_halalas, 800_000);
  await admin.request(`${periodPath}/payments`, { method: 'POST', body: { ...receipt, rent_paid: '7999' }, status: 409 });
  const filteredQuery = new URLSearchParams({ from, to, property_id: property.id, status: 'overdue' });
  const overdue = await admin.request('rentals?' + filteredQuery);
  assert.equal(overdue.total, 1);
  assert.equal(overdue.summary.rent_paid_halalas, 800_000);
  assert.equal(overdue.summary.total_remaining_halalas, 400_575);
  assert.equal(overdue.summary.overdue_count, 1);
  await admin.request(`${periodPath}/payments`, {
    method: 'POST', status: 409, body: { paid_on: '2000-01-04', rent_paid: '4000.26' },
  });

  const paid = await admin.add(`${periodPath}/payments`, { paid_on: '2000-01-05', rent_paid: '4000.25', tax_paid: '5.50' });
  assert.equal(paid.periods[0].status, 'paid');
  assert.equal(paid.periods[0].total_remaining_halalas, 0);
  assert.equal(paid.periods[0].payments.length, 2);
  assert.equal((await admin.request('rentals?' + filteredQuery)).total, 0);
  const payment = paid.periods[0].payments.find(({ reference }) => reference === 'receipt-a');
  const corrected = await admin.request(`${periodPath}/payments/${payment.id}`, {
    method: 'PATCH', body: { rent_paid: '7999.99' },
  });
  assert.equal(corrected.periods[0].rent_remaining_halalas, 1);
  assert.equal(corrected.periods[0].tax_remaining_halalas, 0);
  assert.equal(corrected.periods[0].status, 'partial');

  const backup = env.file('rentals-backup.db');
  runCli(['backup', '--db', dbPath, '--out', backup]);
  const restored = new Client(await env.start(backup));
  await restored.login();
  assert.equal((await restored.request(path)).periods[0].rent_remaining_halalas, 1);
});

test('rental reports and edits require their own permissions', async (t) => {
  const { admin, origin } = await fixtures(t);
  const { property, unit, path } = await createLease(admin, 'عقار تقرير الاختبار');
  const unitReport = `rentals/units/${unit.id}/report.pdf`;
  const { periods: [period] } = await admin.add(`${path}/periods`, {
    starts_on: from, ends_on: to, due_on: from, rent_due: '500', tax_due: '75',
  });
  await admin.add(`${path}/periods/${period.id}/payments`, { paid_on: from, rent_paid: '100', reference: 'unit-report-payment' });
  const viewer = new Client(origin);
  await viewer.request(unitReport, { status: 401 });
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request(path, { status: 403 });
  await viewer.request('rentals/reports/collections.xlsx', { status: 403 });
  await viewer.request(unitReport, { status: 403 });

  await admin.add('users', { login: 'rent-reader', name: 'قارئ الإيجارات', password: 'rent-reader-2026', permissions: ['rentals:view'] });
  const reader = new Client(origin);
  await reader.login('rent-reader', 'rent-reader-2026');
  assert.equal((await reader.request(path)).tenant_name, 'مستأجر تجريبي');
  await reader.request(`rentals/properties/${property.id}`, {
    method: 'PATCH', body: { name: 'تعديل غير مسموح' }, status: 403,
  });
  const query = new URLSearchParams({ from, to, property_id: property.id });
  const xlsx = await reader.fetch(`rentals/reports/collections.xlsx?${query}`);
  assert.equal(xlsx.status, 200);
  assert.match(xlsx.headers.get('content-type'), /spreadsheetml/);
  const workbook = readAttendanceWorkbook(Buffer.from(await xlsx.arrayBuffer()));
  assert.match(JSON.stringify(workbook), /عقار تقرير الاختبار/);
  const pdf = await reader.fetch(`rentals/reports/collections.pdf?${query}`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');

  const unitPdf = await reader.fetch(unitReport);
  assert.equal(unitPdf.status, 200);
  assert.equal(unitPdf.headers.get('content-type'), 'application/pdf');
  assert.match(unitPdf.headers.get('content-disposition'), /^attachment;.*\.pdf$/);
  assert.equal(Buffer.from(await unitPdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
  await reader.request('rentals/units/missing-unit/report.pdf', { status: 404 });

  const empty = await admin.add('rentals/units', { property_id: property.id, number: '08', type: 'محل' });
  const emptyPdf = await reader.fetch(`rentals/units/${empty.id}/report.pdf`);
  assert.equal(emptyPdf.status, 200);
  assert.equal(Buffer.from(await emptyPdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');
});

test('historical workbook collection counts toward balances without creating a dated payment', async (t) => {
  const { admin, dbPath, origin } = await fixtures(t);
  const { property, unit, contract, path } = await createLease(admin);
  const saved = await admin.add(`${path}/periods`, { starts_on: from, ends_on: to, due_on: from, rent_due: '500' });
  const periodId = saved.periods[0].id;
  const sourceReview = [
    'صف من ورقة مخفية للفترة الأولى، محفوظ للرجوع إليه.',
    'كشف المصدر لا يبيّن المبلغ المستحق لهذه الفترة في خانة مستقلة.',
    'المتبقي في Excel يختلف عن المستحق بعد طرح المحصّل.',
    'يرجى مراجعة المستأجر.',
  ];
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE;');
    db.prepare('INSERT INTO rental_imports VALUES (?, ?, ?, ?)').run('review', 'historical.xlsx', 'test-hash', '2026-01-01');
    db.prepare(`INSERT INTO rental_import_rows VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('row-1', 'review', 'تفاصيل', 7, property.name, unit.number, '{"rent_paid_halalas":35000}', JSON.stringify(sourceReview), unit.id, contract.id, periodId);
    db.prepare('INSERT INTO rental_imported_periods VALUES (?, ?, ?, ?, ?)').run(periodId, 'row-1', 35_000, 0, 1);
    db.exec('COMMIT;');
  } finally {
    db.close();
  }

  const { rows, total } = await admin.request('rentals/workbook');
  assert.equal(total, 1);
  assert.equal(rows[0].data.rent_paid_halalas, 35_000);
  assert.deepEqual(rows[0].review, [
    'سجل تاريخي للفترة الأولى.',
    'مبلغ الإيجار المستحق لهذه الفترة غير محدد.',
    'المتبقي المسجّل يختلف عن المستحق بعد طرح المحصّل.',
    'يرجى مراجعة المستأجر.',
  ]);
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request('rentals/workbook', { status: 403 });
  const [period] = (await admin.request(path)).periods;
  assert.equal(period.rent_paid_halalas, 35_000);
  assert.equal(period.rent_remaining_halalas, 15_000);
  assert.deepEqual(period.payments, []);
  assert.equal(period.overdue, false);
  const periodPath = `${path}/periods/${periodId}`;
  await admin.request(`${periodPath}/payments`, { method: 'POST', status: 409, body: { paid_on: from, rent_paid: '150.01' } });
  const corrected = await admin.request(periodPath, { method: 'PATCH', body: { due_on: from, confirm_due: true } });
  assert.equal(corrected.periods[0].overdue, true);
});

test('rental DTOs hide import markers and blank edits preserve their stored notes', async (t) => {
  const { admin, dbPath } = await fixtures(t);
  const { property, unit, contract, path } = await createLease(admin);
  const saved = await admin.add(`${path}/periods`, { starts_on: from, ends_on: to, due_on: from, rent_due: '500' });
  const periodId = saved.periods[0].id;
  const periodPath = `${path}/periods/${periodId}`;
  const propertyPath = `rentals/properties/${property.id}`;
  const unitPath = `rentals/units/${unit.id}`;
  const propertyNote = 'عقار من كشف الإيجارات المستورد لعام 2026.';
  const sourceNote = 'المصدر Excel، ورقة «كشف التحصيل»، صف 8.';
  const entities = [
    ['rental_properties', property.id, propertyNote],
    ['rental_units', unit.id, sourceNote],
    ['rental_contracts', contract.id, sourceNote],
    ['rental_periods', periodId, sourceNote],
  ];
  const db = new DatabaseSync(dbPath);
  try {
    for (const [table, id, marker] of entities) db.prepare(`UPDATE ${table} SET notes = ? WHERE id = ?`).run(marker, id);
    const prior = entities.map(([table, id]) => db.prepare(`SELECT notes, updated_at FROM ${table} WHERE id = ?`).get(id));

    const [listedProperty] = (await admin.request('rentals/properties')).properties;
    assert.equal(listedProperty.notes, null);
    assert.equal(listedProperty.unit_count, 1);
    assert.equal((await admin.request('rentals/units')).units[0].notes, null);
    const loadedUnit = await admin.request(unitPath);
    assert.equal(loadedUnit.notes, null);
    assert.equal(loadedUnit.contracts[0].notes, null);
    const loadedContract = await admin.request(path);
    assert.equal(loadedContract.notes, null);
    assert.equal(loadedContract.periods[0].notes, null);
    assert.equal((await admin.request(`rentals?from=${from}&to=${to}`)).rows[0].notes, null);

    for (const endpoint of [propertyPath, unitPath, path, periodPath]) {
      await admin.request(endpoint, { method: 'PATCH', body: { notes: '' } });
    }
    assert.deepEqual(entities.map(([table, id]) => db.prepare(`SELECT notes, updated_at FROM ${table} WHERE id = ?`).get(id)), prior);

    const manual = `ملاحظة فريق التحصيل: ${sourceNote}`;
    let edited = await admin.request(periodPath, { method: 'PATCH', body: { notes: manual } });
    assert.equal(edited.periods[0].notes, manual);
    edited = await admin.request(periodPath, { method: 'PATCH', body: { notes: '' } });
    assert.equal(edited.periods[0].notes, null);
    assert.equal(db.prepare('SELECT notes FROM rental_periods WHERE id = ?').get(periodId).notes, null);
  } finally {
    db.close();
  }
});
