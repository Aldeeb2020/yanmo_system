import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { createApp } from '../app.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Operations } from '../yanmu/features/system/service.mjs';
import { defaults, hour, day, expired, parsePolicy, schedule } from '../yanmu/features/system/schedule.mjs';
import { backupFile, catalog, directory, keyPath, protect, recover } from '../yanmu/features/system/vault.mjs';
import { Client, fixtures, runCli, workspace } from './helpers.mjs';

const post = (body = {}, status = 200) => ({ method: 'POST', body, status });

test('operations are administrator-only, guarded by CSRF, and expose revocable public session identifiers', async (t) => {
  const { admin, origin } = await fixtures(t);
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request('system', { status: 403 });
  await viewer.request('system/check', post({}, 403));
  await viewer.request('system/notice', { status: 403 });
  await admin.request('system/check', { ...post({}, 403), includeCsrf: false });
  const state = await admin.request('system');
  assert.equal(state.sessions.length, 2);
  assert(!/token_hash|password_hash|csrf|recovery-key/.test(JSON.stringify(state)));
  const mine = state.sessions.find((s) => s.current);
  const other = state.sessions.find((s) => !s.current);
  assert.equal(mine.login, 'admin');
  await admin.request('system/revoke', post({ id: mine.id }, 409));
  await admin.request('system/revoke', post({ id: other.id }));
  await viewer.request('me', { status: 401 });
  await admin.request('system/check', post());
  assert.equal((await admin.request('system')).latest.check.status, 'ok');
});

test('maintenance blocks ordinary routes, allows admin recovery, expires and checks conflicting changes', async (t) => {
  const { admin, origin, dbPath } = await fixtures(t);
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await admin.request('system/maintenance', post({ enabled: true, previous: 0, minutes: 1500 }, 400));
  const { maintenance } = await admin.request('system/maintenance', post({ enabled: true, previous: 0, minutes: 15 }));
  await admin.request('system/maintenance', post({ enabled: false, previous: 0 }, 409));
  await viewer.request('cars', { status: 503 });
  await admin.request('owners', post({}, 503));
  await viewer.request('system/maintenance', post({ enabled: false, previous: maintenance.until }, 403));
  assert((await admin.request('system/notice')).message);
  await admin.request('system/maintenance', post({ enabled: false, previous: maintenance.until }));
  await viewer.request('cars');
  const db = new DatabaseSync(dbPath);
  db.prepare("UPDATE app_metadata SET value=? WHERE key='system.maintenance'").run(JSON.stringify({ until: Date.now() - 1000 }));
  db.close();
  assert.equal((await admin.request('system')).maintenance, null);
});

test('encrypted backup, independent drill, download, corrupt file and wrong key never replace active data', async (t) => {
  const { admin, origin, dbPath, env } = await fixtures(t);
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  const initial = await admin.request('cars');
  const { id } = await admin.request('system/backups', post({ type: 'manual' }, 201));
  const route = 'system/backups/' + id;
  await viewer.request(route + '/download', { status: 403 });
  const response = await admin.fetch(route + '/download');
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.equal(bytes.subarray(0, 7).toString(), 'YANMU01');
  assert(!bytes.includes(Buffer.from('SQLite format 3')));
  assert.deepEqual(bytes, readFileSync(backupFile(dbPath, id)));
  await admin.request(route + '/verify', post());
  const result = await admin.request(route + '/test', post());
  assert.equal(result.archive, 0);
  assert.equal((await admin.request('system')).list[0].test.status, 'ok');
  const restored = env.file('new.db');
  const args = ['recover', '--from', backupFile(dbPath, id), '--db', restored, '--key-file', keyPath(dbPath)];
  runCli(args);
  assert.throws(() => runCli(args));
  const other = new Client(await env.start(restored), admin.cookie);
  await other.request('me', { status: 401 });
  await other.login();
  assert.deepEqual(await other.request('cars'), initial);
  const invalidKey = env.file('wrong-key');
  writeFileSync(invalidKey, Buffer.alloc(32));
  await assert.rejects(recover(backupFile(dbPath, id), invalidKey, { destination: env.file('bad.db') }));
  assert(!existsSync(env.file('bad.db')));
  bytes[80] ^= 1;
  writeFileSync(backupFile(dbPath, id), bytes);
  await admin.request(route + '/verify', post({}, 503));
  await admin.request(route + '/test', post({}, 503));
  assert.equal((await admin.request('system')).list[0].check.status, 'failed');
  assert.deepEqual(await admin.request('cars'), initial);
  assert(!readdirSync(directory(dbPath)).some((name) => name.startsWith('.yanmu-work-')));
});

test('Riyadh schedule handles cutoffs, downtime, retention and durable manual and upgrade backups', () => {
  const now = Date.parse('2026-11-01T20:00:00Z');
  assert.equal(schedule(defaults, [], now).type, 'monthly');
  assert.equal(schedule(defaults, [], now + 7 * day).type, 'weekly');
  assert.equal(schedule(defaults, [], now - 60_000).type, 'daily');
  assert.equal(schedule(defaults, [{ time: now - 60_000, type: 'interval' }], now).at, now);
  assert.equal(schedule(defaults, [{ time: now, type: 'monthly' }], now).at, now + 2 * hour);
  assert.equal(schedule({ ...defaults, enabled: false }, [], now), null);
  assert.throws(() => parsePolicy({ ...defaults, at: '23:65' }));
  assert.throws(() => parsePolicy({ ...defaults, hours: 0 }));
  const list = ['interval','manual','upgrade','interval','weekly','daily','monthly','interval'].map((type, id) => ({
    type, id, time: now - 45 * day,
  }));
  assert.deepEqual(expired(defaults, list, now, 7).map((b) => b.id), [3,5]);
});

test('automatic tasks persist policy, prevent overlap, mirror only ciphertext and rehearse without touching unrelated files', async (t) => {
  const env = workspace(t);
  const dbPath = env.file('schedule.db');
  const store = new Store(dbPath);
  try {
    store.migrate();
    const mirrorDir = env.file('mirror');
    mkdirSync(mirrorDir);
    const service = new Operations(store, { dbPath, mirrorDir });
    const previous = service.policy();
    service.savePolicy({ ...previous, enabled: false }, 'admin');
    assert.throws(() => service.savePolicy(previous, 'admin'));
    await service.tick();
    assert.equal(catalog(dbPath).length, 0);
    service.savePolicy({ ...service.policy(), enabled: true }, 'admin');
    const running = service.tick();
    await assert.rejects(service.run('check', 'admin'), { status: 409 });
    await running;
    const [file] = catalog(dbPath);
    assert.deepEqual(readdirSync(mirrorDir), [file.id + '.ymb']);
    assert.deepEqual(readFileSync(env.file('mirror/' + file.id + '.ymb')), readFileSync(backupFile(dbPath, file.id)));
    await service.tick();
    assert.equal(service.last('test').status, 'ok');
    assert.equal(catalog(dbPath).length, 1);
    assert.equal(new Operations(store, { dbPath }).policy().revision, 2);
    const missing = await protect(dbPath, 'manual', env.file('missing-disk'));
    assert.equal(missing.mirrored, false);
    assert(existsSync(backupFile(dbPath, missing.id)));
  } finally { store.close(); }
});

test('retention recognises only logged scheduled backups and keeps the last successful rehearsal', async (t) => {
  const env = workspace(t);
  const dbPath = env.file('retention.db');
  const store = new Store(dbPath);
  try {
    store.migrate();
    const operations = new Operations(store, { dbPath });
    const { id } = await protect(dbPath, 'manual');
    const old = Date.now() - 100 * day;
    const original = backupFile(dbPath, id);
    const files = ['interval', 'interval', 'interval', 'manual', 'upgrade'].map((kind, i) => {
      const copy = `${old + i}-${kind}-0123456789abcdef`;
      copyFileSync(original, env.file('retention.db.backups/' + copy + '.ymb'));
      if (i !== 0) operations.log('test', 'backup', '', 'ok', copy);
      if (i === 1) operations.log('test', 'test', '', 'ok', copy);
      return copy;
    });
    // Use an old date for the scheduled run without touching the system clock.
    renameSync(original, env.file('retention.db.backups/' + (old + 6) + '-manual-fedcba9876543210.ymb'));
    await operations.tick();
    const remaining = new Set(catalog(dbPath).map((entry) => entry.id));
    assert.deepEqual(files.map((key) => remaining.has(key)), [true, true, false, true, true]);
  } finally { store.close(); }
});

test('pre-upgrade safeguard and isolated staging reject accidental promotion or exposure on the LAN', async (t) => {
  const env = workspace(t);
  const dbPath = env.file('real.db');
  const store = new Store(dbPath);
  store.migrate(34);
  store.db.exec("INSERT INTO app_metadata VALUES ('mode','live')");
  store.close();
  const server = await createApp({ dbPath });
  await new Promise((done) => server.close(done));
  const [file] = catalog(dbPath);
  assert.equal(file.type, 'upgrade');
  const restored = env.file('previous.db');
  await recover(backupFile(dbPath, file.id), keyPath(dbPath), { destination: restored });
  const db = new DatabaseSync(restored, { readOnly: true });
  assert.equal(db.prepare('SELECT max(version) AS n FROM schema_migrations').get().n, 34);
  db.close();
  const again = await createApp({ dbPath });
  await new Promise((done) => again.close(done));
  assert.equal(catalog(dbPath).length, 1);
  const staging = env.file('staging.db');
  runCli(['stage', '--from', dbPath, '--db', staging]);
  await assert.rejects(createApp({ dbPath: staging }));
  await assert.rejects(createApp({ dbPath: staging, staging: true, host: '0.0.0.0' }));
  await assert.rejects(createApp({ dbPath, staging: true }));
  const local = await createApp({ dbPath: staging, staging: true });
  await new Promise((done) => local.close(done));
  assert.equal(catalog(staging).length, 0);
});
