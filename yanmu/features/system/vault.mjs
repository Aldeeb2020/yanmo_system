import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  closeSync, constants, copyFileSync, existsSync, fsyncSync, lstatSync, mkdirSync,
  mkdtempSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync,
  statfsSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { copyDatabase, validateSnapshot } from '../../db/snapshots.mjs';
import { Store } from '../../db/store.mjs';
import { fileRootFor } from '../../files/snapshot.mjs';
import { FileStorage } from '../../files/storage.mjs';

const magic = Buffer.from('YANMU01\n');
const idFormat = /^([0-9]{13})-(manual|upgrade|interval|daily|weekly|monthly)-[a-f0-9]{16}$/;
const chunkSize = 1024 * 1024;
const fingerprint = (key) => createHash('sha256').update(key).digest('hex').slice(0, 16);
export const directory = (db) => resolve(db) + '.backups';
export const keyPath = (db) => resolve(db) + '.recovery-key';

function regular(path) {
  if (!lstatSync(path).isFile()) throw new Error('الملف غير صالح.');
  return path;
}

function fileDigest(path) {
  const fd = openSync(regular(path), 'r');
  const hash = createHash('sha256');
  try {
    blocks(fd, lstatSync(path).size, (data) => hash.update(data));
    return hash.digest('hex');
  } finally { closeSync(fd); }
}

function folder(path) {
  if (!lstatSync(path).isDirectory()) throw new Error('مسار حفظ النسخ غير صالح.');
  return path;
}

export function backupFile(db, id) {
  if (!idFormat.test(id)) throw new Error('معرّف غير صالح.');
  return regular(join(folder(directory(db)), id + '.ymb'));
}

export function catalog(db) {
  const path = directory(db);
  if (!existsSync(path)) return [];
  const list = [];
  for (const item of readdirSync(folder(path), { withFileTypes: true })) {
    if (!item.isFile() || !item.name.endsWith('.ymb')) continue;
    const id = item.name.slice(0, -4);
    const match = idFormat.exec(id);
    if (!match) continue;
    const stat = lstatSync(join(path, item.name), { throwIfNoEntry: false });
    if (stat?.isFile()) list.push({ id, time: Number(match[1]), type: match[2], bytes: stat.size });
  }
  return list.sort((a, b) => b.time - a.time);
}

function readKey(path) {
  const key = readFileSync(regular(path));
  if (key.length !== 32) throw new Error('مفتاح الاستعادة غير صالح.');
  return key;
}

export function keyInfo(db) {
  try { return fingerprint(readKey(keyPath(db))); } catch { return null; }
}

function provisionKey(db) {
  const path = keyPath(db);
  if (!existsSync(path)) {
    if (catalog(db).length) throw new Error('مفتاح الاستعادة مفقود. أعد المفتاح الأصلي قبل النسخ.');
    writeFileSync(path, randomBytes(32), { mode: 0o600, flag: 'wx', flush: true });
  }
  const key = readKey(path);
  const newest = catalog(db)[0];
  if (newest) {
    const fd = openSync(backupFile(db, newest.id), 'r');
    try {
      const header = Buffer.alloc(24);
      readExact(fd, header);
      if (header.subarray(0, 8).equals(magic) && header.subarray(8).toString() !== fingerprint(key)) {
        throw new Error('مفتاح الاستعادة لا يطابق النسخ السابقة.');
      }
    } finally { closeSync(fd); }
  }
  return key;
}

export function disk(path) {
  const { bsize, blocks, bavail } = statfsSync(path);
  return { total: bsize * blocks, free: bsize * bavail };
}

function room(path, bytes) {
  if (disk(path).free < bytes + 64 * chunkSize) {
    throw Object.assign(new Error('لا تكفي المساحة للعملية.'), { code: 'ENOSPC' });
  }
}

export function inventory(db) {
  const count = (table) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)
    ? db.prepare(`SELECT count(*) count, coalesce(sum(size),0) bytes FROM ${table}`).get() : { count: 0, bytes: 0 };
  const documents = count('record_files');
  const cases = count('case_files');
  const archive = count('archive_document_versions');
  return { documents, cases, archive, count: documents.count + cases.count + archive.count,
    bytes: documents.bytes + cases.bytes + archive.bytes };
}

function inspect(path, operation) {
  const db = new DatabaseSync(regular(path), { readOnly: true });
  try { return operation(db); } finally { db.close(); }
}

async function scratch(parent, operation) {
  const prefix = join(resolve(parent), '.yanmu-work-');
  const temp = mkdtempSync(prefix);
  try { return await operation(temp); }
  finally {
    if (dirname(temp) === resolve(parent) && temp.startsWith(prefix) && lstatSync(temp).isDirectory()) {
      rmSync(temp, { recursive: true });
    }
  }
}

// Encrypted payload = SQLite byte length, SQLite, then the registered attachments in
// UTF-8 path order. No user-provided path or database is interpreted before authentication.
function filesFor(database, path) {
  const storage = new FileStorage({ db: database }, fileRootFor(path));
  const list = database.prepare("SELECT 1 FROM sqlite_schema WHERE name='record_files'").get()
    ? storage.entries().sort((a, b) => Buffer.compare(Buffer.from(a.relative_path), Buffer.from(b.relative_path))) : [];
  return { storage, list };
}

function readExact(fd, data, position = null) {
  let offset = 0;
  while (offset < data.length) {
    const n = readSync(fd, data, offset, data.length - offset, position === null ? null : position + offset);
    if (!n) throw new Error('ملف النسخة غير مكتمل.');
    offset += n;
  }
}

function blocks(fd, length, processBlock) {
  const buffer = Buffer.alloc(chunkSize);
  while (length > 0) {
    const data = buffer.subarray(0, Math.min(length, chunkSize));
    readExact(fd, data);
    processBlock(data);
    length -= data.length;
  }
}

function encrypt(snapshot, target, key) {
  const iv = randomBytes(12);
  const header = Buffer.concat([magic, Buffer.from(fingerprint(key)), iv]);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(header);
  const out = openSync(target, 'wx', 0o600);
  try {
    writeFileSync(out, header);
    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(lstatSync(snapshot).size));
    const write = (data) => writeFileSync(out, cipher.update(data));
    write(size);
    const fd = openSync(snapshot, 'r');
    try { blocks(fd, Number(size.readBigUInt64BE()), write); } finally { closeSync(fd); }
    const count = inspect(snapshot, (database) => {
      const { storage, list } = filesFor(database, snapshot);
      for (const entry of list) write(storage.readEntry(entry));
      return list.length;
    });
    writeFileSync(out, cipher.final());
    writeFileSync(out, cipher.getAuthTag());
    fsyncSync(out);
    return count;
  } finally { closeSync(out); }
}

function decrypt(source, key, output) {
  const total = lstatSync(regular(source)).size;
  const fd = openSync(source, 'r');
  try {
    const header = Buffer.alloc(36);
    const tag = Buffer.alloc(16);
    readExact(fd, header);
    readExact(fd, tag, total - tag.length);
    if (!header.subarray(0, 8).equals(magic) || header.subarray(8, 24).toString() !== fingerprint(key)) {
      throw new Error('النسخة أو المفتاح غير مطابق.');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(24));
    decipher.setAAD(header);
    decipher.setAuthTag(tag);
    const sink = output && openSync(output, 'wx', 0o600);
    try {
      blocks(fd, total - header.length - tag.length, (bytes) => {
        const plain = decipher.update(bytes);
        if (output) writeFileSync(sink, plain);
      });
      decipher.final();
    } finally { if (output) closeSync(sink); }
  } finally { closeSync(fd); }
}

function unpack(payload, destination) {
  const fd = openSync(payload, 'r');
  try {
    const size = Buffer.alloc(8);
    readExact(fd, size);
    const length = Number(size.readBigUInt64BE());
    if (!Number.isSafeInteger(length) || length > lstatSync(payload).size - 8) throw new Error('حجم القاعدة غير صالح.');
    const output = openSync(destination, 'wx', 0o600);
    try { blocks(fd, length, (bytes) => writeFileSync(output, bytes)); } finally { closeSync(output); }
    validateSnapshot(destination);
    return inspect(destination, (db) => {
      const { storage, list } = filesFor(db, destination);
      for (const entry of list) {
        const file = storage.absolutePath(entry.relative_path);
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        const out = openSync(file, 'wx', 0o600);
        try { blocks(fd, entry.size, (bytes) => writeFileSync(out, bytes)); } finally { closeSync(out); }
        storage.readEntry(entry);
      }
      if (readSync(fd, Buffer.alloc(1), 0, 1, null)) throw new Error('محتوى زائد في النسخة.');
      return list.length;
    });
  } finally { closeSync(fd); }
}

// A recovery never overwrites an open database. A rehearsal also exercises the
// restore path, session reset and this release's migrations on the isolated copy.
export async function recover(source, secret, { destination, staging = false } = {}) {
  const parent = dirname(resolve(destination || source));
  const key = readKey(secret);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  room(parent, lstatSync(source).size * 3);
  return scratch(parent, async (temp) => {
    const payload = join(temp, 'payload');
    const snapshot = join(temp, 'source.db');
    decrypt(source, key, payload);
    const count = unpack(payload, snapshot);
    unlinkSync(payload);
    const target = destination || join(temp, 'restored.db');
    await copyDatabase(snapshot, target, { resetSessions: true, prepare: staging ? markStaging : undefined });
    if (destination) return { count };
    const store = new Store(target);
    try {
      store.migrate();
      if (store.db.prepare('SELECT 1 FROM sessions').get()) throw new Error('لم يتم تصفير الجلسات.');
      const { storage, list } = filesFor(store.db, target);
      if (list.length !== count) throw new Error('عدد المرفقات غير متطابق.');
      for (const entry of list) storage.readEntry(entry);
      const archive = store.db.prepare('SELECT count(*) n FROM archive_files').get().n;
      return { count, archive };
    } finally { store.close(); validateSnapshot(target); }
  });
}

export function markStaging(path) {
  const db = new DatabaseSync(path);
  try {
    db.prepare("INSERT OR REPLACE INTO app_metadata VALUES ('system.staging','1')").run();
    db.prepare("DELETE FROM app_metadata WHERE key='system.maintenance'").run();
  } finally { db.close(); }
}

export function verify(db, id) {
  decrypt(backupFile(db, id), readKey(keyPath(db)));
}

export function mirrorCopy(db, id, mirrorDir) {
  const source = backupFile(db, id);
  const target = join(folder(resolve(mirrorDir)), id + '.ymb');
  if (target === source) throw new Error('اختر مجلدًا مستقلًا للنسخة الإضافية.');
  const temp = target + '.' + randomBytes(8).toString('hex') + '.partial';
  if (existsSync(target)) {
    if (fileDigest(source) !== fileDigest(target)) throw new Error('الملف الموجود في الوجهة مختلف.');
    decrypt(target, readKey(keyPath(db)));
    return;
  }
  room(mirrorDir, lstatSync(source).size);
  copyFileSync(source, temp, constants.COPYFILE_EXCL);
  try {
    decrypt(temp, readKey(keyPath(db)));
    renameSync(temp, target);
  } finally { if (existsSync(temp)) unlinkSync(temp); }
}

export async function protect(db, type, mirrorDir) {
  const root = directory(db);
  const id = `${Date.now()}-${type}-${randomBytes(8).toString('hex')}`;
  if (!idFormat.test(id)) throw new Error('نوع النسخة غير صالح.');
  const total = inspect(db, (database) => inventory(database).bytes +
    database.prepare('PRAGMA page_count').get().page_count * database.prepare('PRAGMA page_size').get().page_size);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  room(folder(root), total * 2);
  const key = provisionKey(db);
  const count = await scratch(root, async (temp) => {
    const snapshot = join(temp, 'snapshot.db');
    const output = join(temp, 'sealed.partial');
    await copyDatabase(db, snapshot);
    const n = encrypt(snapshot, output, key);
    decrypt(output, key);
    renameSync(output, join(root, id + '.ymb'));
    return n;
  });
  let mirrored = null;
  if (mirrorDir) {
    try { mirrorCopy(db, id, mirrorDir); mirrored = true; }
    catch { mirrored = false; }
  }
  return { id, count, mirrored };
}
