import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configureDatabaseMode } from '../yanmu/db/mode.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Client, workspace } from './helpers.mjs';

test('company lists keep older companies first until a visit promotes one for that account', async (t) => {
  const env = workspace(t);
  const dbPath = env.file('demo.db');
  const prior = new Store(dbPath);
  let initial;
  try {
    prior.migrate(31);
    configureDatabaseMode(prior.db, true);
    prior.seed();
    initial = prior.db.prepare("SELECT id FROM owners WHERE type = 'company' ORDER BY rowid").all().map(({ id }) => id);
  } finally {
    prior.close();
  }
  const origin = await env.start(dbPath);
  const admin = new Client(origin);
  await admin.login();
  const listIds = async (client, filters = {}) => {
    const query = new URLSearchParams(filters);
    return (await client.request(`owners?${query}`)).map(({ id }) => id);
  };
  assert.deepEqual(await listIds(admin), initial);
  const companies = [];
  for (const [index, suffix] of ['جيم', 'باء', 'ألف'].entries()) {
    companies.push(await admin.add('owners', {
      name: `شركة اختبار ترتيب الزيارة ${suffix}`,
      cr_number: `912340000${index}`,
      unified_number: `799340000${index}`,
    }));
  }
  const [{ id: first }, { id: second }, { id: third }] = companies;
  const filters = { q: 'اختبار ترتيب الزيارة' };
  const ordinaryOrder = [...initial, first, second, third];
  assert.deepEqual(await listIds(admin), ordinaryOrder);

  await admin.request(`owners/${third}`);
  await admin.request(`owners/${second}/documents`);
  await admin.request('options');
  assert.deepEqual(await listIds(admin, { ...filters, limit: '1', offset: '1' }), [second]);
  assert.deepEqual(await listIds(admin), ordinaryOrder);

  const visit = (client, id, options = {}) => client.request(`owners/${id}/visit`, {
    method: 'POST', ...options,
  });
  await visit(new Client(origin), first, { status: 401 });
  await visit(admin, first, { includeCsrf: false, status: 403 });
  await visit(admin, 'missing-company', { status: 404 });
  assert.deepEqual(await listIds(admin), ordinaryOrder);

  assert.deepEqual(await visit(admin, third), { ok: true });
  await visit(admin, first);
  assert.deepEqual(await listIds(admin, filters), [first, third, second]);
  await visit(admin, third);
  const visitedOrder = [third, first, ...initial, second];
  assert.deepEqual(await listIds(admin), visitedOrder);
  assert.deepEqual(await listIds(admin, { ...filters, limit: '1', offset: '1' }), [first]);
  assert.deepEqual(await listIds(admin, filters), [third, first, second]);

  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  assert.deepEqual(await listIds(viewer), ordinaryOrder);
  await visit(viewer, second);
  assert.deepEqual(await listIds(viewer, filters), [second, first, third]);
  assert.deepEqual(await listIds(admin), visitedOrder);

  const reopened = new Client(await env.start(dbPath));
  await reopened.login();
  assert.deepEqual(await listIds(reopened), visitedOrder);
});
