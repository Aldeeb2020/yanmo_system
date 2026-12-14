import { randomUUID } from 'node:crypto';
import { closeSync, mkdirSync, openSync, renameSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import { installSnapshotFolders, removeSnapshotFolder, stageSnapshotFolders } from '../files/snapshot.mjs';

export function validateSnapshot(filename) {
  const database = new DatabaseSync(filename, { readOnly: true });
  try {
    const check = database.prepare('PRAGMA integrity_check').all();
    if (check.length !== 1 || check[0].integrity_check !== 'ok' ||
      database.prepare('PRAGMA foreign_key_check').all().length ||
      !database.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get()) {
      throw new Error('ملف قاعدة البيانات غير سليم أو لا ينتمي للنظام.');
    }
  } finally {
    database.close();
  }
}

function lockSnapshotSource(filename, source) {
  if (source.prepare('PRAGMA journal_mode').get().journal_mode !== 'wal') return null;
  let lock;
  try {
    lock = new DatabaseSync(filename);
    lock.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
    return lock;
  } catch (error) {
    lock?.close();
    // A read-only WAL snapshot can still be copied from protected storage.
    if ([3, 8, 14].includes(error.errcode & 255)) return null;
    throw error;
  }
}

export async function copyDatabase(from, dest, { resetSessions = false, prepare } = {}) {
  if (resolve(from) === resolve(dest)) throw new Error('حدد ملفًا مختلفًا للنسخ.');
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  const temporary = `${dest}.${randomUUID()}.partial`;
  const reservation = openSync(dest, 'wx', 0o600);
  closeSync(reservation);
  let complete = false;
  let stagedFiles;
  let installedFiles;
  try {
    closeSync(openSync(temporary, 'wx', 0o600));
    const source = new DatabaseSync(from, { readOnly: true });
    let lock;
    try {
      // Keep committed attachment paths in place until their bytes have been staged.
      lock = lockSnapshotSource(from, source);
      await sqliteBackup(source, temporary);
      validateSnapshot(temporary);
      stagedFiles = stageSnapshotFolders(temporary, from);
    } finally {
      source.close();
      lock?.close();
    }
    if (prepare) await prepare(temporary);
    const snapshot = new DatabaseSync(temporary);
    try {
      if (resetSessions &&
          snapshot.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sessions'").get()) {
        snapshot.exec('DELETE FROM sessions');
      }
      snapshot.exec('PRAGMA journal_mode = DELETE');
    } finally {
      snapshot.close();
    }
    installedFiles = installSnapshotFolders(stagedFiles, dest);
    renameSync(temporary, dest);
    complete = true;
  } finally {
    if (!complete) rmSync(dest, { force: true });
    if (!complete && installedFiles) removeSnapshotFolder(installedFiles, dest);
    if (stagedFiles) removeSnapshotFolder(stagedFiles, temporary);
    rmSync(temporary, { force: true });
    rmSync(temporary + '-wal', { force: true });
    rmSync(temporary + '-shm', { force: true });
    rmSync(temporary + '-journal', { force: true });
  }
}
