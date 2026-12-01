import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, fixtures } from './helpers.mjs';

const month = '2025-06';
const monthPath = `utilities/monthly?month=${month}`;

async function newMeter(admin, assetId, service, meterNumber, accountNumber) {
  return admin.add('utilities', {
    asset_id: assetId, service, meter_number: meterNumber, account_number: accountNumber, effective_from: '2025-01-01',
  });
}

async function checkReport(client, path, format) {
  const response = await client.fetch(path);
  assert.equal(response.status, 200, path);
  assert.match(response.headers.get('content-disposition'), /^attachment;/);
  const bytes = Buffer.from(await response.arrayBuffer());
  const expected = format === 'pdf'
    ? ['application/pdf', '%PDF-']
    : ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'PK'];
  assert.equal(response.headers.get('content-type'), expected[0]);
  assert.equal(bytes.subarray(0, expected[1].length).toString(), expected[1]);
}

test('one meter keeps account periods and separate bills when the account changes mid-month', async (t) => {
  const { admin, origin } = await fixtures(t);
  const [asset] = await admin.request('assets');
  const facilities = await admin.request('utilities/facilities');
  assert(facilities.some(({ id }) => id === asset.id));
  const electric = await newMeter(admin, asset.id, 'electricity', '0001701', 'ELEC-001');
  const water = await newMeter(admin, asset.id, 'water', '0001702', 'WATER-001');
  const internet = await newMeter(admin, asset.id, 'internet', 'LINK-109', 'NET-001');
  const original = electric.accounts[0].id;
  assert.equal(electric.current_account_number, 'ELEC-001');
  const changed = await admin.add(`utilities/${electric.id}/accounts`, { account_number: 'ELEC-002', effective_from: '2025-06-15' });
  assert.equal(changed.meter_number, '0001701');
  assert.equal(changed.current_account_number, 'ELEC-002');
  assert.equal(changed.accounts.find(({ id }) => id === original).effective_to, '2025-06-14');
  const current = changed.accounts.find(({ account_number }) => account_number === 'ELEC-002').id;
  await admin.request(`assets/${asset.id}`, { method: 'DELETE', status: 409 });

  const before = await admin.request(monthPath);
  assert.equal(before.rows.filter(({ service_id }) => service_id === electric.id).length, 2);
  assert.equal(before.summary.recorded, 0);
  assert.equal(before.summary.missing, 4);
  const bills = await admin.request('utilities/monthly', {
    method: 'POST', body: { month, rows: [
      { service_id: electric.id, account_id: original, amount: '١٤٢٫٣٩' },
      { service_id: electric.id, account_id: current, amount_halalas: 2501 },
      { service_id: water.id, account_id: water.accounts[0].id, amount_halalas: 0 },
    ] },
  });
  assert.equal(bills.summary.total_halalas, 16740);
  assert.equal(bills.summary.recorded, 3);
  assert.equal(bills.summary.missing, 1);
  assert.equal(bills.rows.find(({ service_id }) => service_id === water.id).amount_halalas, 0);
  assert.equal(bills.rows.find(({ service_id }) => service_id === internet.id).amount_halalas, null);
  assert.equal(bills.rows.find(({ account_id }) => account_id === original).account_number, 'ELEC-001');
  const nextMonth = await admin.request('utilities/monthly?month=2025-07');
  assert.deepEqual(nextMonth.rows.filter(({ service_id }) => service_id === electric.id).map(({ account_id }) => account_id), [current]);
  const results = await admin.request('search?' + new URLSearchParams({ section: 'utilities', field: 'account_number', q: 'ELEC-001' }));
  assert.deepEqual(results.results.map(({ href }) => href), [`#utilities/${electric.id}`]);

  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request('utilities', { status: 403 });
  await viewer.request(monthPath, { status: 403 });
  await viewer.request('utilities/reports/meters.pdf', { status: 403 });
});

test('monthly form saves a batch atomically and exports the registry and detailed statements', async (t) => {
  const { admin } = await fixtures(t);
  const [asset] = await admin.request('assets');
  const electric = await newMeter(admin, asset.id, 'electricity', 'E-101', '00001111');
  const water = await newMeter(admin, asset.id, 'water', 'W-101', '00002222');
  const electricRow = { service_id: electric.id, account_id: electric.accounts[0].id, amount_halalas: 12345 };
  const waterRow = { service_id: water.id, account_id: water.accounts[0].id, amount_halalas: -7 };
  await admin.request('utilities/monthly', { method: 'POST', status: 400, body: { month, rows: [electricRow, waterRow] } });
  assert.equal((await admin.request(monthPath)).summary.recorded, 0);
  const valid = await admin.request('utilities/monthly', {
    method: 'POST', body: { month, rows: [electricRow, { ...waterRow, amount_halalas: 7 }] },
  });
  assert.equal(valid.summary.total_halalas, 12352);
  const revised = await admin.request('utilities/monthly', {
    method: 'POST', body: { month, rows: [{ ...electricRow, amount_halalas: 100, paid: true }] },
  });
  assert.equal(revised.summary.recorded, 2);
  assert.equal(revised.summary.total_halalas, 107);
  assert.equal(revised.summary.paid_halalas, 100);
  const filtered = await admin.request(`${monthPath}&service=water`);
  assert.equal(filtered.summary.total_halalas, 7);
  for (const format of ['pdf', 'xlsx']) {
    await checkReport(admin, `utilities/reports/meters.${format}`, format);
    await checkReport(admin, `utilities/reports/bills.${format}?month=${month}`, format);
  }
});
