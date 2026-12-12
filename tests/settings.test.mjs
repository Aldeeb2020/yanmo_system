import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../app.mjs';
import { buildReport } from '../yanmu/reports/pdf.mjs';
import { reportData } from '../yanmu/reports/record-model.mjs';
import { Client, dateAfter, fixtures, workspace } from './helpers.mjs';

const defaultSources = {
  insurance: true, inspection: true, registration: true, residency: true, national_id: true,
  assets: true, company_documents: true, car_documents: true, people_documents: true,
};

function patchSettings(client, sources, options) {
  return client.request('settings', { method: 'PATCH', body: { follow_up: { sources } }, ...options });
}

test('follow-up settings are admin-only and reject invalid updates atomically', async (t) => {
  const { admin, origin } = await fixtures(t);
  const anonymous = new Client(origin);
  await anonymous.request('settings', { status: 401 });
  await patchSettings(anonymous, { insurance: false }, { status: 401 });

  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request('settings', { status: 403 });
  await patchSettings(viewer, { insurance: false }, { status: 403 });
  await patchSettings(admin, { insurance: false }, { status: 403, includeCsrf: false });

  assert.deepEqual(await admin.request('settings'), {
    follow_up: { sources: defaultSources, updated_at: null, updated_by: null },
  });

  const { user } = await admin.request('me');
  const saved = await patchSettings(admin, { residency: false });
  assert.deepEqual(saved.follow_up.sources, { ...defaultSources, residency: false });
  assert.equal(saved.follow_up.updated_by, user.name);
  assert(Number.isFinite(Date.parse(saved.follow_up.updated_at)));

  for (const sources of [
    { residency: true, unknown_source: false },
    { residency: true, assets: 'false' },
    { residency: true, national_id: 0 },
    { residency: true, insurance: null },
    {},
  ]) {
    await patchSettings(admin, sources, { status: 400 });
    assert.deepEqual(await admin.request('settings'), saved);
  }

  const merged = await patchSettings(admin, { national_id: false });
  assert.deepEqual(merged.follow_up.sources, { ...defaultSources, residency: false, national_id: false });
  assert.deepEqual(await admin.request('settings'), merged);
});

function withoutSources(dashboard, disabled) {
  const groups = dashboard.groups.filter(({ key }) => !disabled.includes(key));
  return { counts: { ...dashboard.counts, alerts: groups.reduce((total, { items }) => total + items.length, 0) }, groups };
}

function pdfDigest(bytes) {
  // The creation date and file ID vary between requests for the same report model.
  const normalized = bytes.toString('latin1')
    .replace(/\(D:\d{14}Z\)/, '(D:)')
    .replace(/\/ID \[<[a-f0-9]+> <[a-f0-9]+>\]/i, '/ID []');
  return createHash('sha256').update(normalized, 'latin1').digest('hex');
}

async function withApp(dbPath, run) {
  const server = await createApp({ dbPath, demo: true });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    return await run('http://127.0.0.1:' + server.address().port);
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
}

test('follow-up preferences persist and filter the dashboard and PDF for each permitted account', async (t) => {
  const { file } = workspace(t);
  const dbPath = file('follow-up.db');
  const sources = { residency: false, assets: false };
  const disabled = Object.keys(sources);
  const { initial, filtered, saved } = await withApp(dbPath, async (origin) => {
    const admin = new Client(origin);
    const { user } = await admin.login();
    const viewer = new Client(origin);
    await viewer.login('viewer', 'demo-viewer');
    const expat = await admin.add('people', { name: 'مقيم للتحقق من إعدادات المتابعة', type: 'expat', residency_expiry: dateAfter(2) });
    const citizen = await admin.add('people', { name: 'سعودي للتحقق من إعدادات المتابعة', type: 'saudi', national_id_expiry: dateAfter(4) });

    const initial = await admin.request('dashboard');
    const viewerInitial = await viewer.request('dashboard');
    for (const dashboard of [initial, viewerInitial]) {
      assert(dashboard.groups.find(({ key }) => key === 'residency')?.items.some(({ id }) => id === expat.id));
      assert(dashboard.groups.find(({ key }) => key === 'national_id')?.items.some(({ id }) => id === citizen.id));
      assert(dashboard.groups.find(({ key }) => key === 'assets')?.items.length);
      assert(dashboard.counts.assets > 0);
    }
    assert(initial.groups.find(({ key }) => key === 'company_documents')?.items.length);
    assert(!viewerInitial.groups.some(({ key }) => key === 'company_documents'));

    const saved = await patchSettings(admin, sources);
    const filtered = await admin.request('dashboard');
    assert.deepEqual(filtered, withoutSources(initial, disabled));
    assert.deepEqual(await viewer.request('dashboard'), withoutSources(viewerInitial, disabled));

    const model = reportData('dashboard', null, { dashboard: filtered, permissions: new Set(user.permissions) });
    const response = await admin.fetch('reports/dashboard.pdf');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/pdf');
    assert.equal(pdfDigest(Buffer.from(await response.arrayBuffer())), pdfDigest(await buildReport(model)));
    return { initial, filtered, saved };
  });

  await withApp(dbPath, async (origin) => {
    const admin = new Client(origin);
    await admin.login();
    assert.deepEqual(await admin.request('settings'), saved);
    assert.deepEqual(await admin.request('dashboard'), filtered);
    const restored = await patchSettings(admin, { residency: true, assets: true });
    assert.deepEqual(restored.follow_up.sources, defaultSources);
    assert.deepEqual(await admin.request('dashboard'), initial);
  });
});
