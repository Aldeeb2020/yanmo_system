import { Worker } from 'node:worker_threads';
import { eventDetails, listEvents } from '../../features/audit/query.mjs';
import { writeAttendanceWorkbook, xlsxType } from '../../formats/workbook.mjs';
import { reportTimestamp } from '../../reports/dates.mjs';
import { DomainError } from '../../shared/domain.mjs';
import { downloadSpreadsheet, sendPdf, sendReport } from '../downloads.mjs';
import { json, requirePermission } from '../transport.mjs';

const clock = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Riyadh' });
const who = (row) => [row.actor_name, row.actor].filter(Boolean).join(' · ');
function comparison(change) {
  if (change.hidden) return [change.label, 'محجوبة', 'محجوبة'];
  if (!Object.hasOwn(change, 'before')) return [change.label, 'غير مسجّلة', 'غير مسجّلة'];
  return [change.label, change.before ?? '—', change.after ?? '—'];
}
function workbook(rows) {
  const sheet = (name, labels, data) => ({ name, columns: labels.map((label) => ({ label, width: 25 })), rows: data });
  return {
    filename: 'ينمو - سجل العمليات.xlsx', mime_type: xlsxType,
    data: writeAttendanceWorkbook([
      sheet('سجل العمليات', ['رقم العملية', 'التوقيت بالرياض', 'القسم', 'العملية', 'النتيجة', 'اسم المستخدم', 'الاسم',
        'السجل', 'التفاصيل', 'الجهاز', 'عنوان الاتصال', 'المصدر'],
      rows.map((row) => [String(row.id), clock.format(row.occurred_at), row.sectionLabel, row.actionLabel,
        row.outcomeLabel, row.actor, row.actor_name || '', row.title, row.detail, row.device || '', row.address || '',
        row.historical ? 'سجل سابق' : 'سجل العمليات'])),
      sheet('الحقول', ['رقم العملية', 'الحقل', 'قبل', 'بعد'],
        rows.flatMap((row) => row.changes.map((change) => [String(row.id), ...comparison(change)]))),
    ]),
  };
}
function table(title, fields, rows) {
  return { title, columns: fields.map(([label, weight]) => ({ label, weight })), rows, empty: 'لا توجد نتائج مطابقة' };
}
function pdf(rows, single) {
  const first = rows[0];
  const title = single ? `تفاصيل العملية رقم ${first.id}` : 'سجل العمليات';
  const tables = [table('العمليات', [['رقم', .55], ['توقيت الرياض', 1.6], ['المستخدم', 1.5], ['القسم', 1.45],
    ['العملية', 1.45], ['السجل', 2.6], ['النتيجة', .85]],
  rows.map((row) => [String(row.id), clock.format(row.occurred_at), who(row), row.sectionLabel, row.actionLabel,
    [row.title, row.detail].filter(Boolean).join('\n'), row.outcomeLabel]))];
  if (single) {
    tables.push(table('مصدر العملية', [['الجهاز', 2], ['عنوان الاتصال', 1.5], ['التوثيق', 2.5]],
      [[first.device || '—', first.address || '—', first.historical ? 'سجل سابق، قد لا تتوفر جميع التفاصيل' : 'سجل العمليات']]));
    if (first.changes.length) tables.push(table('تفاصيل التغيير', [['الحقل', 1], ['قبل', 2], ['بعد', 2]], first.changes.map(comparison)));
  }
  return { title, subtitle: single ? first.actionLabel : `عدد العمليات ${rows.length} · بتوقيت الرياض`,
    generatedAt: reportTimestamp(), filename: `ينمو - ${title}.pdf`, compact: true, tables };
}

// Avoid blocking other employees' requests while laying out a long Arabic PDF.
const queue = new WeakMap();
async function largeReport(db, res, model, permissions, refreshUser) {
  const previous = queue.get(db);
  const job = (async () => {
    if (previous) await previous.catch(() => {});
    if (res.destroyed) return;
    const bytes = await new Promise((resolve, reject) => {
      const worker = new Worker(new URL('../../features/audit/pdf-worker.mjs', import.meta.url), {
        workerData: model, execArgv: [],
      });
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(new DomainError('تعذّر تجهيز تقرير العمليات.', 500)));
    });
    if (res.destroyed) return;
    const fresh = new Set(refreshUser().permissions);
    if ([...permissions].some((permission) => !fresh.has(permission))) {
      throw new DomainError('تغيّرت صلاحيات الحساب أثناء إعداد التقرير. حدّث الصفحة.', 403);
    }
    sendPdf(res, model.filename, bytes);
  })();
  queue.set(db, job);
  try { await job; }
  finally { if (queue.get(db) === job) queue.delete(db); }
}

export function routeAudit(req, res, url, db, permissions, refreshUser) {
  requirePermission(permissions, 'users:admin');
  if (req.method !== 'GET') throw new DomainError('سجل العمليات للقراءة فقط.', 405);
  const { pathname: path, searchParams: query } = url;
  if (path === '/api/audit/events') return json(res, 200, listEvents(db, query, permissions));
  const match = /^\/api\/audit\/events\/([a-z_\d-]+)(\.pdf)?$/.exec(path);
  if (match) {
    const details = eventDetails(db, match[1], permissions);
    if (!match[2]) return json(res, 200, details);
    if (!details.canExport) throw new DomainError('تصدير هذه العملية يتطلب صلاحية تصدير الأرشيف.', 403);
    return sendReport(res, pdf([details.item], true));
  }
  if (path === '/api/audit/report.xlsx') {
    const rows = listEvents(db, query, permissions, { exportLimit: 10000 });
    return downloadSpreadsheet(res, workbook(rows), 'yanmu-audit.xlsx');
  }
  if (path === '/api/audit/report.pdf') {
    const rows = listEvents(db, query, permissions, { exportLimit: 1000 });
    const model = pdf(rows, false);
    return rows.length > 75 ? largeReport(db, res, model, permissions, refreshUser) : sendReport(res, model);
  }
  throw new DomainError('المسار غير موجود.', 404);
}
