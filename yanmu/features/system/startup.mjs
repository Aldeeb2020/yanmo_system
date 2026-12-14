import { existsSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import manifest from '../../../package.json' with { type: 'json' };
import { backupFile, keyPath, protect, recover } from './vault.mjs';

export const release = manifest.version;
export const availableSchema = readdirSync(new URL('../../migrations/', import.meta.url))
  .filter((file) => /^\d{3}_.+\.sql$/.test(file)).length;

// Run before opening Store or applying any migration on an existing production installation.
export async function beforeUpgrade(dbPath, { demo, staging, mirrorDir }) {
  if (!existsSync(dbPath)) {
    if (staging) throw new Error('جهّز قاعدة الاختبار المعزولة أولًا.');
    return;
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  let needsBackup = false;
  try {
    const exists = (name) => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
    const metadata = exists('app_metadata') ? Object.fromEntries(db.prepare('SELECT key,value FROM app_metadata').all()
      .map(({ key, value }) => [key, value])) : {};
    if (Boolean(staging) !== (metadata['system.staging'] === '1')) throw new Error('قاعدة الاختبار المعزولة تتطلب تشغيلًا محليًا بخيار --staging.');
    if (metadata.mode && metadata.mode !== (demo ? 'demo' : 'live')) throw new Error('وضع التشغيل لا يطابق قاعدة البيانات.');
    const version = exists('schema_migrations') && db.prepare('SELECT max(version) AS n FROM schema_migrations').get().n;
    if (version > availableSchema) throw new Error('قاعدة البيانات أحدث من هذا الإصدار.');
    needsBackup = !demo && !staging && version && (version < availableSchema || metadata['system.release'] !== release);
  } finally { db.close(); }
  if (needsBackup) {
    const backup = await protect(dbPath, 'upgrade', mirrorDir);
    const rehearsal = await recover(backupFile(dbPath, backup.id), keyPath(dbPath));
    return { ...backup, rehearsal };
  }
}
