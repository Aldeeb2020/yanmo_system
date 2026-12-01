import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FileStorage } from './file_storage.mjs';

export function fileRootFor(database) {
  return resolve(database) + '.files';
}

export function removeSnapshotFolder(root, database) {
  if (root !== fileRootFor(database)) throw new Error('مسار مرفقات النسخة غير صالح.');
  rmSync(root, { recursive: true, force: true });
}

export function stageSnapshotFolders(snapshotDatabase, sourceDatabase) {
  const database = new DatabaseSync(snapshotDatabase, { readOnly: true });
  const folder = fileRootFor(snapshotDatabase);
  let staged = false;
  try {
    const hasFiles = database.prepare(
      "SELECT 1 FROM sqlite_master WHERE type='table' AND name='record_files'",
    ).get();
    if (!hasFiles) return null;
    const source = new FileStorage({ db: database }, fileRootFor(sourceDatabase));
    const target = new FileStorage({ db: database }, folder);
    mkdirSync(folder, { mode: 0o700 });
    staged = true;
    for (const { relative_path } of database.prepare('SELECT relative_path FROM record_folders').iterate()) {
      mkdirSync(target.absolutePath(relative_path), { recursive: true, mode: 0o700 });
    }
    for (const entry of source.entries()) {
      const bytes = source.readEntry(entry);
      const filename = target.absolutePath(entry.relative_path);
      mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
      writeFileSync(filename, bytes, { flag: 'wx', mode: 0o600, flush: true });
    }
    return folder;
  } catch (error) {
    if (staged) removeSnapshotFolder(folder, snapshotDatabase);
    throw error;
  } finally {
    database.close();
  }
}

export function installSnapshotFolders(staging, database) {
  if (!staging) return null;
  const destination = fileRootFor(database);
  if (existsSync(destination)) throw new Error('مجلد مرفقات الوجهة موجود. اختر مسارًا جديدًا.');
  renameSync(staging, destination);
  return destination;
}
