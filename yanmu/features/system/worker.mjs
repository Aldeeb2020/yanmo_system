import { parentPort, workerData } from 'node:worker_threads';
import { backupFile, keyPath, mirrorCopy, protect, recover, verify } from './vault.mjs';
import { validateSnapshot } from '../../db/snapshots.mjs';

const { operation, db, id, type, mirrorDir } = workerData;
try {
  let result = {};
  switch (operation) {
    case 'backup': result = await protect(db, type, mirrorDir); break;
    case 'test': result = await recover(backupFile(db, id), keyPath(db)); break;
    case 'verify': verify(db, id); break;
    case 'mirror': mirrorCopy(db, id, mirrorDir); break;
    case 'check': validateSnapshot(db); break;
    default: throw new Error('Unknown operation');
  }
  parentPort.postMessage({ result });
} catch (error) {
  parentPort.postMessage({ code: error.code || 'FAILED' });
}
