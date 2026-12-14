import { parentPort, workerData } from 'node:worker_threads';
import { buildReport } from '../../reports/pdf.mjs';

// Only the permission-filtered, formatted report is sent here. No database or session access.
const bytes = await buildReport(workerData);
parentPort.postMessage(bytes);
