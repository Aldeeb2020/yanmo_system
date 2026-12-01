import { createServer } from 'node:http';
import { BlockList } from 'node:net';
import { networkInterfaces } from 'node:os';
import { mkdirSync, openSync, closeSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { emitKeypressEvents } from 'node:readline';
import { randomUUID } from 'node:crypto';
import { backup as sqliteBackup, DatabaseSync } from 'node:sqlite';
import { Accounts, SESSION_SECONDS, VIEWER_PERMISSIONS } from './yanmu/auth.mjs';
import { Assets } from './yanmu/assets.mjs';
import { Attendance, attendanceRangeDays } from './yanmu/attendance.mjs';
import { Cases } from './yanmu/cases.mjs';
import { CaseFiles } from './yanmu/case_files.mjs';
import { CompanyDocuments } from './yanmu/company_documents.mjs';
import { DocumentVersions, requireVersionAccess } from './yanmu/document_versions.mjs';
import { FileStorage } from './yanmu/file_storage.mjs';
import { RecordDocuments } from './yanmu/record_documents.mjs';
import { fileRootFor, installSnapshotFolders, removeSnapshotFolder, stageSnapshotFolders } from './yanmu/file_snapshot.mjs';
import { documentReportData, reportData } from './yanmu/report_data.mjs';
import { Search } from './yanmu/search.mjs';
import { DomainError, Store } from './yanmu/store.mjs';
import { Trash } from './yanmu/trash.mjs';
import { Utilities } from './yanmu/utilities.mjs';

const appDir = dirname(fileURLToPath(import.meta.url));
const kinds = new Set(['cars', 'people', 'owners']);
const cookieName = 'yanmu_session';
const maxBody = 48 * 1024;
const maxDocumentBody = Math.ceil(10 * 1024 * 1024 / 3) * 4 + 64 * 1024;
const maxUtilityMonthlyBody = 2_250_000;
const maxAttendanceFile = 5 * 1024 * 1024;
// JSON can use six bytes per code unit of a 1000-character note.
const maxAttendanceDaysBody = attendanceRangeDays * 6400;
const staticFiles = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/records.js': ['records.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/fonts/IBMPlexSansArabic-Regular.woff2': ['fonts/IBMPlexSansArabic-Regular.woff2', 'font/woff2'],
  '/fonts/IBMPlexSansArabic-Medium.woff2': ['fonts/IBMPlexSansArabic-Medium.woff2', 'font/woff2'],
  '/fonts/IBMPlexSansArabic-SemiBold.woff2': ['fonts/IBMPlexSansArabic-SemiBold.woff2', 'font/woff2'],
  '/fonts/IBMPlexSansArabic-Bold.woff2': ['fonts/IBMPlexSansArabic-Bold.woff2', 'font/woff2'],
  '/records.css': ['records.css', 'text/css; charset=utf-8'],
  '/search.js': ['search.js', 'text/javascript; charset=utf-8'],
  '/search.css': ['search.css', 'text/css; charset=utf-8'],
  '/cases.js': ['cases.js', 'text/javascript; charset=utf-8'],
  '/cases.css': ['cases.css', 'text/css; charset=utf-8'],
  '/utilities.js': ['utilities.js', 'text/javascript; charset=utf-8'],
  '/utilities.css': ['utilities.css', 'text/css; charset=utf-8'],
  '/assets.js': ['assets.js', 'text/javascript; charset=utf-8'],
  '/assets.css': ['assets.css', 'text/css; charset=utf-8'],
  '/attendance.js': ['attendance.js', 'text/javascript; charset=utf-8'],
  '/attendance.css': ['attendance.css', 'text/css; charset=utf-8'],
  '/company-documents.js': ['company-documents.js', 'text/javascript; charset=utf-8'],
  '/company-documents.css': ['company-documents.css', 'text/css; charset=utf-8'],
  '/pdf-preview.js': ['pdf-preview.js', 'text/javascript; charset=utf-8'],
  '/document-print.js': ['document-print.js', 'text/javascript; charset=utf-8'],
  '/pdfjs/pdf.min.mjs': ['pdfjs/pdf.min.mjs', 'text/javascript; charset=utf-8'],
  '/pdfjs/pdf.worker.min.mjs': ['pdfjs/pdf.worker.min.mjs', 'text/javascript; charset=utf-8'],
  '/logo.png': ['logo.png', 'image/png'],
  '/favicon.ico': ['logo.png', 'image/png'],
};
const contentPolicy = [
  "default-src 'self'", "base-uri 'none'", "object-src 'none'",
  "form-action 'self'", "frame-ancestors 'none'", "img-src 'self' data:",
].join('; ');

function pdfSupportFile(path) {
  const match = /^\/pdfjs\/(cmaps|iccs|standard_fonts|wasm)\/[A-Za-z0-9_-]+\.(bcmap|icc|pfb|ttf|wasm|js)$/.exec(path);
  if (!match) return null;
  const type = match[2] === 'wasm' ? 'application/wasm' :
    match[2] === 'js' ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
  return [path.slice(1), type];
}

function headers(type, extra = {}) {
  return {
    'Content-Type': type, 'Cache-Control': 'no-store',
    'Content-Security-Policy': contentPolicy, 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    ...extra,
  };
}

function json(res, status, value, extra) {
  res.writeHead(status, headers('application/json; charset=utf-8', extra));
  res.end(JSON.stringify(value));
}

function cookie(req) {
  return (req.headers.cookie || '').split(';').map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
}

function cookieHeader(token, secure, age = SESSION_SECONDS) {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`;
}

async function readBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new DomainError('حجم الطلب أكبر من المسموح.', 413);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new DomainError('حجم الطلب أكبر من المسموح.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function requestBody(req, limit = maxBody) {
  if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new DomainError('أرسل البيانات بصيغة JSON.', 415);
  }
  const data = await readBody(req, limit);
  try {
    const payload = JSON.parse(data.toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('body');
    return payload;
  } catch {
    throw new DomainError('تعذّرت قراءة بيانات الطلب.', 400);
  }
}

function requirePermission(permissions, permission) {
  if (!permissions.has(permission)) throw new DomainError('لا تملك صلاحية تنفيذ هذا الإجراء.', 403);
}

function disposition(filename, fallback, mode = 'attachment') {
  const encodedName = encodeURIComponent(filename.toWellFormed()).replace(
    /[!'()*]/g, (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `${mode}; filename="${fallback}"; filename*=UTF-8''${encodedName}`;
}

function sendDocument(res, document, preview = false) {
  const extension = {
    'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  }[document.mime_type] ?? 'bin';
  if (preview && !['pdf', 'jpg', 'png'].includes(extension)) {
    throw new DomainError('نزّل هذا الملف لفتحه في التطبيق المتوافق مع نوعه.', 415);
  }
  const previewHeaders = preview ? {
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    'X-Frame-Options': 'SAMEORIGIN',
  } : {};
  res.writeHead(200, headers(preview ? document.mime_type : 'application/octet-stream', {
    'Content-Disposition': disposition(document.filename, `document.${extension}`, preview ? 'inline' : 'attachment'),
    'Content-Length': document.size,
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...previewHeaders,
  }));
  res.end(document.data);
}

function downloadSpreadsheet(res, file, fallback = 'yanmu-attendance.xlsx') {
  res.writeHead(200, headers(file.mime_type, {
    'Content-Disposition': disposition(file.filename, fallback),
    'Content-Length': file.data.length,
    'Cross-Origin-Resource-Policy': 'same-origin',
  }));
  res.end(file.data);
}

async function sendReport(res, model, preview = false) {
  const { buildReport } = await import('./yanmu/reports.mjs');
  const pdf = await buildReport(model);
  res.writeHead(200, headers('application/pdf', {
    'Content-Disposition': disposition(model.filename, 'yanmu-report.pdf', preview ? 'inline' : 'attachment'),
    'Content-Length': pdf.length,
    'Cross-Origin-Resource-Policy': 'same-origin',
  }));
  res.end(pdf);
}

async function routeDocumentVersions(req, res, route, versions, permissions, refreshUser) {
  const [, kind, recordId, documentId, versionId, action] = route;
  const method = req.method;
  const updateCollection = !versionId && (method === 'POST' || method === 'PATCH');
  const updateVersion = versionId && !action && (method === 'PATCH' || method === 'DELETE');
  if (method === 'GET') {
    requireVersionAccess(kind, 'view', permissions);
    if (action) return sendDocument(res, versions.download(kind, recordId, documentId, versionId), action === 'preview');
    if (!versionId) return json(res, 200, versions.list(kind, recordId, documentId));
  } else if (updateCollection || updateVersion) {
    requireVersionAccess(kind, 'edit', permissions);
    const body = method === 'DELETE' ? null : await requestBody(req, method === 'POST' ? maxDocumentBody : maxBody);
    const user = refreshUser();
    requireVersionAccess(kind, 'edit', new Set(user.permissions));
    if (method === 'POST') versions.upload(kind, recordId, documentId, body.file, user.login, body.upload_id, body.version_number);
    else if (method === 'PATCH' && versionId) {
      versions.rename(kind, recordId, documentId, versionId, body.version_number, user.login, body.swap_with_version_id);
    }
    else if (method === 'PATCH') versions.reorder(kind, recordId, documentId, body.version_ids, user.login);
    else versions.remove(kind, recordId, documentId, versionId, user.login);
    return json(res, method === 'POST' ? 201 : 200, { ok: true });
  }
  throw new DomainError('المسار غير موجود.', 404);
}

async function routeAssets(req, res, path, url, assets, permissions, refreshUser) {
  const method = req.method;
  if (path === '/api/assets/companies' && method === 'GET') {
    return json(res, 200, assets.companies(permissions));
  }
  const route = /^\/api\/assets(?:\/([a-zA-Z0-9-]{1,64}))?(?:\/(documents)(?:\/([a-zA-Z0-9-]{1,64})(\/(?:download|attachment))?)?)?$/.exec(path);
  if (!route) throw new DomainError('المسار غير موجود.', 404);
  const [, id, documents, documentId, action] = route;
  if (documents && id) {
    if (method === 'GET' && action === '/download') {
      return sendDocument(res, assets.download(id, documentId, permissions));
    }
    if (method === 'DELETE' && documentId && action !== '/download') {
      const user = refreshUser();
      const remove = action === '/attachment' ? 'deleteAttachment' : 'deleteDocument';
      assets[remove](id, documentId, user.login, new Set(user.permissions));
      return json(res, 200, { ok: true });
    }
    if (!action && ((method === 'POST' && !documentId) || (method === 'PATCH' && documentId))) {
      requirePermission(permissions, 'assets:edit');
      const body = await requestBody(req, maxDocumentBody);
      const fresh = refreshUser();
      return json(res, documentId ? 200 : 201, assets.saveDocument(
        id, body, fresh.login, new Set(fresh.permissions), documentId,
      ));
    }
  } else if (!documents) {
    if (method === 'GET') {
      return json(res, 200, id ? assets.get(id, permissions) : assets.list(Object.fromEntries(url.searchParams), permissions));
    }
    if ((method === 'POST' && !id) || (method === 'PATCH' && id)) {
      requirePermission(permissions, 'assets:edit');
      const body = await requestBody(req);
      const fresh = refreshUser();
      return json(res, id ? 200 : 201, assets.save(body, fresh.login, new Set(fresh.permissions), id));
    }
    if (method === 'DELETE' && id) {
      const user = refreshUser();
      assets.delete(id, user.login, new Set(user.permissions));
      return json(res, 200, { ok: true });
    }
  }
  throw new DomainError('المسار غير موجود.', 404);
}

async function routeCases(req, res, path, url, cases, permissions, refreshUser) {
  requirePermission(permissions, 'cases:view');
  const { method } = req;
  if (method === 'GET' && path === '/api/cases/companies') return json(res, 200, cases.companies(permissions));
  const route = /^\/api\/cases(?:\/([a-zA-Z0-9-]{1,64})(?:\/(stages)(?:\/([a-zA-Z0-9-]{1,64})(?:\/(files)(?:\/([a-zA-Z0-9-]{1,64})(?:\/(download|preview))?)?)?)?)?)?$/.exec(path);
  if (!route) throw new DomainError('المسار غير موجود.', 404);
  const [, id, stages, stageId, attachments, fileId, action] = route;
  if (method === 'GET') {
    if (action) return sendDocument(res, cases.download(id, stageId, fileId, permissions), action === 'preview');
    if (!stages) return json(res, 200, id ? cases.get(id, permissions) : cases.list(url.searchParams, permissions));
  } else if (!action) {
    const resourceId = attachments ? fileId : stages ? stageId : id;
    const adding = method === 'POST' && !resourceId;
    const editing = method === 'PATCH' && resourceId;
    const removing = method === 'DELETE' && stages && resourceId;
    if (adding || editing || removing) {
      requirePermission(permissions, 'cases:edit');
      const body = removing ? null : await requestBody(req, attachments && adding ? maxDocumentBody : maxBody);
      const user = refreshUser();
      const fresh = new Set(user.permissions);
      let result;
      if (attachments) {
        result = removing ? cases.deleteFile(id, stageId, fileId, user.login, fresh) :
          cases.saveFile(id, stageId, body, user.login, fresh, fileId);
      } else if (stages) {
        result = removing ? cases.deleteStage(id, stageId, user.login, fresh) :
          cases.saveStage(id, body, user.login, fresh, stageId);
      } else {
        result = cases.save(body, user.login, fresh, id);
      }
      return json(res, adding ? 201 : 200, result);
    }
  }
  throw new DomainError('المسار غير موجود.', 404);
}

async function routeUtilities(req, res, path, url, utilities, permissions, refreshUser) {
  requirePermission(permissions, 'utilities:view');
  const { method } = req;
  const query = url.searchParams;
  if (method === 'GET') {
    if (path === '/api/utilities/facilities') return json(res, 200, utilities.facilities(permissions));
    if (path === '/api/utilities/monthly' || path === '/api/utilities/report-data') {
      return json(res, 200, utilities.report(query, permissions));
    }
    const report = /^\/api\/utilities\/reports\/(meters|bills)\.(pdf|xlsx)$/.exec(path);
    if (report) {
      const [, kind, format] = report;
      const data = kind === 'meters' ? utilities.registryReport(query, permissions) : utilities.report(query, permissions);
      const { utilityReportData, utilityWorkbook } = await import('./yanmu/utility_reports.mjs');
      if (format === 'pdf') return sendReport(res, utilityReportData(kind, data, query), query.get('preview') === '1');
      return downloadSpreadsheet(res, utilityWorkbook(kind, data, query), 'yanmu-utilities.xlsx');
    }
  }
  if (path === '/api/utilities/monthly' && method === 'POST') {
    requirePermission(permissions, 'utilities:edit');
    const body = await requestBody(req, maxUtilityMonthlyBody);
    const user = refreshUser();
    return json(res, 200, utilities.saveMonthly(body, user.login, new Set(user.permissions)));
  }
  const route = /^\/api\/utilities(?:\/([a-zA-Z0-9-]{1,64})(?:\/(accounts)(?:\/([a-zA-Z0-9-]{1,64})\/(bills)(?:\/([a-zA-Z0-9-]{1,64}))?)?)?)?$/.exec(path);
  if (!route) throw new DomainError('المسار غير موجود.', 404);
  const [, id, accounts, accountId, bills, billId] = route;
  if (method === 'GET' && !accounts) return json(res, 200, id ? utilities.get(id, permissions) : utilities.list(query, permissions));

  const key = bills ? billId : accounts ? accountId : id;
  const adding = method === 'POST' && !key;
  const editing = method === 'PATCH' && key && (!accounts || bills);
  if (!adding && !editing) throw new DomainError('المسار غير موجود.', 404);
  requirePermission(permissions, 'utilities:edit');
  const body = await requestBody(req);
  const user = refreshUser();
  const fresh = new Set(user.permissions);
  let result;
  if (bills) result = utilities.saveBill(id, accountId, body, user.login, fresh, billId);
  else if (accounts) result = utilities.addAccount(id, body, user.login, fresh);
  else result = utilities.save(body, user.login, fresh, id);
  return json(res, adding ? 201 : 200, result);
}

async function routeAttendance(req, res, path, url, attendance, permissions, refreshUser) {
  const route = /^\/api\/owners\/([a-zA-Z0-9-]{1,64})\/attendance(?:\/(settings|import|template\.xlsx|report\.(?:xlsx|pdf)|employees)(?:\/([a-zA-Z0-9-]{1,64})(?:\/(days|salary)(?:\/(\d{4}-\d{2}(?:-\d{2})?))?)?)?)?$/.exec(path);
  if (!route) throw new DomainError('المسار غير موجود.', 404);
  const [, companyId, section, personId, recordType, date] = route;
  const method = req.method;
  const query = Object.fromEntries(url.searchParams);
  if (method === 'GET' && !personId) {
    if (!section) return json(res, 200, attendance.list(companyId, query, permissions));
    if (section === 'settings') return json(res, 200, attendance.getSettings(companyId, query, permissions));
    if (section === 'template.xlsx') return downloadSpreadsheet(res, attendance.template(companyId, permissions));
    if (section === 'report.xlsx') return downloadSpreadsheet(res, attendance.exportReport(companyId, query, permissions));
    if (section === 'report.pdf') return sendReport(res, attendance.pdfReport(companyId, query, permissions), query.preview === '1');
  }
  requirePermission(permissions, 'owners:view');
  requirePermission(permissions, 'attendance:edit');
  if (method === 'PATCH' && section === 'settings' && !personId) {
    const body = await requestBody(req);
    const fresh = refreshUser();
    return json(res, 200, attendance.saveSettings(companyId, body, fresh.login, new Set(fresh.permissions)));
  }
  if (method === 'POST' && section === 'import' && !personId) {
    const file = await readBody(req, maxAttendanceFile);
    const fresh = refreshUser();
    return json(res, 200, attendance.importFile(companyId, file, fresh.login, new Set(fresh.permissions), query.person_id));
  }
  if (section === 'employees') {
    if ((method === 'POST' && !personId) || (method === 'PATCH' && personId && recordType !== 'salary')) {
      const body = await requestBody(req, recordType === 'days' && !date ? maxAttendanceDaysBody : undefined);
      const fresh = refreshUser();
      const allowed = new Set(fresh.permissions);
      if (date) return json(res, 200, attendance.saveDay(companyId, personId, date, body, fresh.login, allowed));
      if (recordType === 'days') return json(res, 200, attendance.saveDays(companyId, personId, body, fresh.login, allowed));
      return json(res, personId ? 200 : 201, attendance.saveEmployee(companyId, body, fresh.login, allowed, personId));
    }
    if (method === 'DELETE' && personId) {
      if (recordType && !date) throw new DomainError('المسار غير موجود.', 404);
      const fresh = refreshUser();
      const allowed = new Set(fresh.permissions);
      if (recordType === 'days') attendance.deleteDay(companyId, personId, date, fresh.login, allowed);
      else if (recordType === 'salary') attendance.deleteSalaryTerm(companyId, personId, date, fresh.login, allowed);
      else attendance.deleteEmployee(companyId, personId, fresh.login, allowed);
      return json(res, 200, { ok: true });
    }
  }
  throw new DomainError('المسار غير موجود.', 404);
}

function loginLimiter() {
  const attempts = new Map();
  const windowMs = 60_000;
  return (key) => {
    const now = Date.now();
    for (const [ip, record] of attempts) {
      if (record.expires <= now) attempts.delete(ip);
    }
    if (!attempts.has(key) && attempts.size >= 2000) {
      throw new DomainError('حاول تسجيل الدخول بعد دقيقة.', 429);
    }
    const record = attempts.get(key) || { count: 0, expires: now + windowMs };
    if (record.count >= 15) throw new DomainError('محاولات متكررة. حاول مجددًا بعد دقيقة.', 429);
    record.count += 1;
    attempts.set(key, record);
    return () => { record.count = Math.max(0, record.count - 1); };
  };
}

function configureDatabaseMode(db, demo) {
  const mode = demo ? 'demo' : 'live';
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare("SELECT value FROM app_metadata WHERE key = 'mode'").get();
    const legacyData = !existing && demo && db.prepare(`
      SELECT EXISTS(SELECT 1 FROM users) OR EXISTS(SELECT 1 FROM cars)
        OR EXISTS(SELECT 1 FROM owners) OR EXISTS(SELECT 1 FROM people) AS has_data
    `).get().has_data;
    if ((existing && existing.value !== mode) || legacyData) {
      throw new Error('استخدم قاعدة مستقلة لبيئة التجربة. وضع التشغيل لا يطابق قاعدة البيانات.');
    }
    if (!existing) db.prepare("INSERT INTO app_metadata VALUES ('mode', ?)").run(mode);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function privateIpv4(address) {
  return /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(address);
}

function selectLanInterface(requestedHost) {
  const interfaces = Object.values(networkInterfaces()).flat()
    .filter((entry) => !entry.internal && entry.family === 'IPv4' && entry.cidr && privateIpv4(entry.address));
  const selected = requestedHost ? interfaces.find(({ address }) => address === requestedHost) :
    interfaces.length === 1 ? interfaces[0] : null;
  if (!selected) {
    const choices = [...new Set(interfaces.map(({ address }) => address))];
    throw new Error(choices.length ? `حدد عنوان الشبكة بخيار --host. العناوين المتاحة ${choices.join('، ')}` :
      'لا يوجد عنوان IPv4 خاص. صِل الجهاز بالشبكة المحلية أولًا.');
  }
  const subnet = new BlockList();
  const [, prefix] = selected.cidr.split('/');
  subnet.addSubnet(selected.address, Number(prefix));
  return { host: selected.address, subnet };
}

export async function createApp({ dbPath, demo = false, host = '127.0.0.1', secureCookie = false, origin, lanSubnet } = {}) {
  const store = new Store(dbPath);
  const accounts = new Accounts(store.db);
  const files = new FileStorage(store, fileRootFor(dbPath));
  store.files = files;
  const cases = new Cases(store, new CaseFiles(store, files));
  const utilities = new Utilities(store);
  const trash = new Trash(store, files);
  store.trash = trash;
  accounts.trash = trash;
  const assets = new Assets(store, files);
  const attendance = new Attendance(store);
  const companyDocuments = new CompanyDocuments(store, files);
  const recordDocuments = new RecordDocuments(store, files);
  const versions = new DocumentVersions(store, files, (kind, recordId, documentId, actor, changed) => {
    if (kind === 'assets') assets.audit('update', 'asset_documents', documentId, recordId, actor, changed);
    else if (kind === 'owners') companyDocuments.audit(documentId, recordId, actor, 'update', changed);
    else recordDocuments.audit(kind, recordId, documentId, actor, 'update', changed);
  });
  try {
    store.migrate();
    configureDatabaseMode(store.db, demo);
    if (lanSubnet && (demo || !accounts.list().some(({ active, permissions }) => active && permissions.includes('users:admin')))) {
      throw new Error('تشغيل الشبكة يتطلب قاعدة فعلية وحساب مدير مفعّل.');
    }
    files.prepare();
    if (demo) {
      store.seed();
      assets.seed();
      companyDocuments.seed();
      if (!store.db.prepare("SELECT 1 FROM app_metadata WHERE key = 'seed_demo_accounts'").get()) {
        await accounts.createInitial('admin', 'مدير النظام', 'demo-admin', undefined, true);
        await accounts.createInitial('viewer', 'مستخدم العرض', 'demo-viewer', VIEWER_PERMISSIONS, true);
        store.db.prepare("INSERT OR IGNORE INTO app_metadata VALUES ('seed_demo_accounts', '1')").run();
      }
    }
  } catch (error) {
    store.close();
    throw error;
  }
  const limitLogin = loginLimiter();
  const dashboardFor = (permissions) => {
    const dashboard = store.dashboard(permissions);
    function addItems(key, items) {
      dashboard.counts.alerts += items.length;
      dashboard.groups.push({ key, items });
    }
    if (permissions.has('assets:view')) {
      const { count, items } = assets.alerts(permissions);
      dashboard.counts.assets = count;
      addItems('assets', items);
    }
    if (permissions.has('owners:view') && permissions.has('company_docs:view')) {
      addItems('company_documents', companyDocuments.alerts(permissions));
    }
    if (permissions.has('cars:view') && permissions.has('record_docs:view')) {
      addItems('car_documents', recordDocuments.alerts('cars', permissions));
    }
    if (permissions.has('people:view') && permissions.has('record_docs:view') && permissions.has('sensitive:view')) {
      addItems('people_documents', recordDocuments.alerts('people', permissions));
    }
    return dashboard;
  };
  const auditFor = (permissions) => {
    const entries = [
      ...store.list_audit(permissions), ...assets.listAudit(permissions), ...companyDocuments.listAudit(permissions),
      ...recordDocuments.listAudit(permissions), ...accounts.listAudit(permissions), ...attendance.listAudit(permissions),
    ];
    return entries.sort((left, right) => right.occurred_at.localeCompare(left.occurred_at)).slice(0, 300);
  };
  const search = new Search(store.db, auditFor);
  const server = createServer({ requestTimeout: 60_000, headersTimeout: 10_000 }, async (req, res) => {
    try {
      const peer = req.socket.remoteAddress?.replace(/^::ffff:/i, '');
      if (lanSubnet && (!peer || !privateIpv4(peer) || !lanSubnet.check(peer))) {
        throw new DomainError('الاتصال متاح للأجهزة على الشبكة المحلية نفسها.', 403);
      }
      const port = server.address().port;
      const localNames = new Set([`${host}:${port}`, `127.0.0.1:${port}`, `localhost:${port}`]);
      if (origin) localNames.add(new URL(origin).host);
      if (!localNames.has(req.headers.host)) throw new DomainError('عنوان الطلب غير معتمد.', 400);
      if (!req.url.startsWith('/') || req.url.startsWith('//')) {
        throw new DomainError('مسار الطلب غير معتمد.', 400);
      }
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (!path.startsWith('/api/')) {
        if (req.method !== 'GET' && req.method !== 'HEAD') throw new DomainError('العملية غير متاحة.', 405);
        const entry = Object.hasOwn(staticFiles, path) ? staticFiles[path] : pdfSupportFile(path);
        if (!entry) throw new DomainError('الصفحة غير موجودة.', 404);
        const [name, type] = entry;
        let bytes;
        try { bytes = readFileSync(join(appDir, 'static', name)); }
        catch (error) {
          if (error.code === 'ENOENT') throw new DomainError('الصفحة غير موجودة.', 404);
          throw error;
        }
        const responseHeaders = { 'Content-Length': bytes.length };
        if (path === '/pdfjs/pdf.worker.min.mjs') {
          responseHeaders['Content-Security-Policy'] = `${contentPolicy}; script-src 'self' 'wasm-unsafe-eval'`;
        }
        res.writeHead(200, headers(type, responseHeaders));
        res.end(req.method === 'HEAD' ? undefined : bytes);
        return;
      }
      if (path === '/api/health' && req.method === 'GET') return json(res, 200, { ok: true });

      const method = req.method;
      const expectedOrigin = origin || `http://${req.headers.host}`;
      if (method !== 'GET' &&
          ((req.headers.origin && req.headers.origin !== expectedOrigin) ||
           req.headers['sec-fetch-site'] === 'cross-site')) {
        throw new DomainError('مصدر الطلب غير معتمد.', 403);
      }
      const token = cookie(req);
      if (path === '/api/login' && method === 'POST') {
        const body = await requestBody(req);
        const releaseAttempt = limitLogin(req.socket.remoteAddress);
        const session = await accounts.login(body.login, body.password, { demo });
        releaseAttempt();
        if (token && /^[a-zA-Z0-9_-]{43}$/.test(token)) accounts.logout(token);
        return json(res, 200, { user: session.user, csrf: session.csrf, demo }, {
          'Set-Cookie': cookieHeader(session.token, secureCookie),
        });
      }
      if (path === '/api/config' && method === 'GET') return json(res, 200, { demo });
      const { user, csrf } = accounts.session(token);
      const permissions = new Set(user.permissions);
      if (method !== 'GET' && req.headers['x-csrf-token'] !== csrf) {
        throw new DomainError('تعذّر التحقق من الطلب. حدّث الصفحة وحاول مرة أخرى.', 403);
      }
      if (path === '/api/me' && method === 'GET') return json(res, 200, { user, csrf, demo });
      if (path === '/api/logout' && method === 'POST') {
        accounts.logout(token);
        return json(res, 200, { ok: true }, { 'Set-Cookie': cookieHeader('', secureCookie, 0) });
      }
      if (path === '/api/dashboard' && method === 'GET') {
        return json(res, 200, dashboardFor(permissions));
      }
      if (path === '/api/search' && method === 'GET') {
        return json(res, 200, search.list(url.searchParams, permissions));
      }
      if (path === '/api/cases' || path.startsWith('/api/cases/')) {
        return await routeCases(req, res, path, url, cases, permissions, () => accounts.session(token).user);
      }
      if (path === '/api/utilities' || path.startsWith('/api/utilities/')) {
        return await routeUtilities(req, res, path, url, utilities, permissions, () => accounts.session(token).user);
      }
      if (path === '/api/audit' && method === 'GET') {
        return json(res, 200, auditFor(permissions));
      }
      if (path === '/api/trash' && method === 'GET') return json(res, 200, trash.list(permissions));
      const trashRoute = /^\/api\/trash\/([a-fA-F0-9-]{36})\/restore$/.exec(path);
      if (trashRoute && method === 'POST') return json(res, 200, trash.restore(trashRoute[1], permissions));
      const reportRoute = /^\/api\/reports\/(cars|owners|people|assets|dashboard|users|audit)(?:\/([a-zA-Z0-9-]{1,88}))?\.pdf$/.exec(path);
      const documentReportRoute = /^\/api\/reports\/(cars|owners|people|assets)\/([a-zA-Z0-9-]{1,64})\/documents(?:\/([a-zA-Z0-9-]{1,64}))?\.pdf$/.exec(path);
      if ((reportRoute || documentReportRoute) && method === 'GET') {
        const [, kind, id, documentId] = documentReportRoute || reportRoute;
        const context = {
          store, assets, accounts, companyDocuments, recordDocuments, attendance, permissions,
          dashboard: kind === 'dashboard' ? dashboardFor(permissions) : null,
        };
        const model = documentReportRoute ? documentReportData(kind, id, documentId, context) : reportData(kind, id, context);
        return await sendReport(res, model, url.searchParams.get('preview') === '1');
      }
      const versionRoute = /^\/api\/(assets|owners|cars|people)\/([a-zA-Z0-9-]{1,64})\/documents\/([a-zA-Z0-9-]{1,64})\/versions(?:\/([a-zA-Z0-9-]{1,64})(?:\/(download|preview))?)?$/.exec(path);
      if (versionRoute) {
        return await routeDocumentVersions(req, res, versionRoute, versions, permissions, () => accounts.session(token).user);
      }
      if (path === '/api/assets' || path.startsWith('/api/assets/')) {
        return await routeAssets(req, res, path, url, assets, permissions, () => accounts.session(token).user);
      }
      if (/^\/api\/owners\/[a-zA-Z0-9-]{1,64}\/attendance(?:\/|$)/.test(path)) {
        return await routeAttendance(req, res, path, url, attendance, permissions, () => accounts.session(token).user);
      }
      const companyDocumentRoute = /^\/api\/owners\/([a-zA-Z0-9-]{1,64})\/documents(?:\/([a-zA-Z0-9-]{1,64})(\/(?:download|attachment))?)?$/.exec(path);
      if (companyDocumentRoute) {
        const [, companyId, documentId, action] = companyDocumentRoute;
        if (method === 'GET' && !documentId) {
          return json(res, 200, companyDocuments.list(companyId, permissions));
        }
        if (method === 'GET' && action === '/download') {
          return sendDocument(res, companyDocuments.download(companyId, documentId, permissions));
        }
        if (method === 'DELETE' && documentId && action !== '/download') {
          const remove = action === '/attachment' ? 'deleteAttachment' : 'delete';
          companyDocuments[remove](companyId, documentId, user.login, permissions);
          return json(res, 200, { ok: true });
        }
        if (!action && ((method === 'POST' && !documentId) || (method === 'PATCH' && documentId))) {
          requirePermission(permissions, 'owners:view');
          requirePermission(permissions, 'company_docs:edit');
          const body = await requestBody(req, maxDocumentBody);
          const fresh = accounts.session(token).user;
          return json(res, documentId ? 200 : 201, companyDocuments.save(
            companyId, body, fresh.login, new Set(fresh.permissions), documentId,
          ));
        }
        throw new DomainError('المسار غير موجود.', 404);
      }
      const recordDocumentRoute = /^\/api\/(cars|people)\/([a-zA-Z0-9-]{1,64})\/documents(?:\/([a-zA-Z0-9-]{1,64})(\/(?:download|attachment))?)?$/.exec(path);
      if (recordDocumentRoute) {
        const [, kind, recordId, documentId, action] = recordDocumentRoute;
        if (method === 'GET' && !documentId) {
          return json(res, 200, recordDocuments.list(kind, recordId, permissions));
        }
        if (method === 'GET' && action === '/download') {
          return sendDocument(res, recordDocuments.download(kind, recordId, documentId, permissions));
        }
        if (method === 'DELETE' && documentId && action !== '/download') {
          const remove = action === '/attachment' ? 'deleteAttachment' : 'delete';
          recordDocuments[remove](kind, recordId, documentId, user.login, permissions);
          return json(res, 200, { ok: true });
        }
        if (!action && ((method === 'POST' && !documentId) || (method === 'PATCH' && documentId))) {
          requirePermission(permissions, `${kind}:view`);
          requirePermission(permissions, 'record_docs:edit');
          if (kind === 'people') requirePermission(permissions, 'sensitive:view');
          const body = await requestBody(req, maxDocumentBody);
          const fresh = accounts.session(token).user;
          return json(res, documentId ? 200 : 201, recordDocuments.save(
            kind, recordId, body, fresh.login, new Set(fresh.permissions), documentId,
          ));
        }
        throw new DomainError('المسار غير موجود.', 404);
      }
      if (path === '/api/options' && method === 'GET') {
        const options = { owners: [], people: [] };
        if (permissions.has('cars:edit') || permissions.has('owners:view')) options.owners = store.refs('owners', permissions);
        if (permissions.has('cars:edit') || permissions.has('people:view')) {
          options.people = store.refs('people', permissions);
        }
        return json(res, 200, options);
      }

      const route = /^\/api\/([a-z]+)(?:\/([a-zA-Z0-9-]{1,64}))?$/.exec(path);
      if (!route) throw new DomainError('المسار غير موجود.', 404);
      const [, kind, id] = route;
      if (kind === 'users') {
        requirePermission(permissions, 'users:admin');
        if (method === 'GET' && !id) return json(res, 200, accounts.list());
        if ((method === 'POST' && !id) || (method === 'PATCH' && id)) {
          return json(res, id ? 200 : 201, await accounts.save(await requestBody(req), user.id, id));
        }
        if (method === 'DELETE' && id) {
          accounts.delete(user.id, id);
          return json(res, 200, { ok: true });
        }
      }
      if (kinds.has(kind)) {
        if (method === 'GET') {
          const result = id ? store.get(kind, id, permissions) :
            store.list(kind, Object.fromEntries(url.searchParams), permissions);
          return json(res, 200, result);
        }
        if ((method === 'POST' && !id) || (method === 'PATCH' && id)) {
          requirePermission(permissions, `${kind}:edit`);
          const body = await requestBody(req);
          const fresh = accounts.session(token).user;
          return json(res, id ? 200 : 201, store.save(kind, body, fresh.login, new Set(fresh.permissions), id));
        }
        if (method === 'DELETE' && id) {
          requirePermission(permissions, `${kind}:edit`);
          store.delete(kind, id, user.login);
          return json(res, 200, { ok: true });
        }
      }
      throw new DomainError('المسار غير موجود.', 404);
    } catch (error) {
      if (res.headersSent || res.destroyed) return;
      if (error instanceof DomainError) {
        return json(res, error.status, { message: error.message, fields: error.fields || {} });
      }
      console.error('Yanmu request error:', error.code || error.name, error.stack?.split('\n').slice(1, 3).join('\n'));
      return json(res, 500, { message: 'حدث خطأ في الخادم. حاول مرة أخرى.' });
    }
  });
  server.on('close', () => store.close());
  return server;
}

function validateSnapshot(filename) {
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

async function copyDatabase(from, dest, { resetSessions = false, prepare } = {}) {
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

async function inputPassword() {
  const { stdin, stderr } = process;
  if (!stdin.isTTY) return readFileSync(0, 'utf8').replace(/\r?\n$/, '');

  const wasRaw = stdin.isRaw;
  const characters = [];
  let firstEntry;
  emitKeypressEvents(stdin);
  stdin.setRawMode(true);
  return new Promise((resolve, reject) => {
    function finish() {
      stdin.off('keypress', onKeypress);
      stdin.off('end', onCancel);
      stdin.pause();
      stdin.setRawMode(wasRaw);
    }

    function onCancel() {
      finish();
      stderr.write('\n');
      reject(new Error('أُلغِي إعداد كلمة المرور.'));
    }

    function onKeypress(text, key) {
      if (key.ctrl && (key.name === 'c' || key.name === 'd')) return onCancel();
      if (key.name === 'backspace') {
        if (characters.pop() !== undefined) stderr.write('\b \b');
      } else if (key.name === 'return' || key.name === 'enter') {
        const entry = characters.join('');
        characters.length = 0;
        stderr.write('\n');
        if (firstEntry === undefined && entry.length >= 12 && entry.length <= 128) {
          firstEntry = entry;
          stderr.write('أعد كلمة المرور: ');
        } else if (entry === firstEntry) {
          finish();
          resolve(firstEntry);
        } else {
          stderr.write(firstEntry === undefined ? 'اكتب كلمة مرور من 12 إلى 128 حرفًا.\n' : 'كلمتا المرور غير متطابقتين. حاول مجددًا.\n');
          firstEntry = undefined;
          stderr.write('كلمة مرور المدير: ');
        }
      } else if (!key.ctrl && !key.meta && text && !/\p{Cc}/u.test(text)) {
        const typed = Array.from(text);
        characters.push(...typed);
        stderr.write('*'.repeat(typed.length));
      }
    }

    stderr.write('كلمة مرور المدير: ');
    stdin.on('keypress', onKeypress).once('end', onCancel);
    stdin.resume();
  });
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    db: { type: 'string' }, demo: { type: 'boolean' }, host: { type: 'string' }, lan: { type: 'boolean' },
    port: { type: 'string' }, 'secure-cookie': { type: 'boolean' }, origin: { type: 'string' },
    login: { type: 'string' }, name: { type: 'string' }, out: { type: 'string' },
    from: { type: 'string' },
  } });
  const demoPath = join(appDir, 'data', 'yanmu-demo.db');
  const livePath = join(appDir, 'data', 'yanmu.db');
  const dbPath = resolve(values.db || (values.demo ? demoPath : livePath));
  if (command === 'serve') {
    if (values.lan && (values.demo || values.origin || values['secure-cookie'])) {
      throw new Error('شغّل الشبكة بقاعدة فعلية وعنوان الشبكة مباشرةً.');
    }
    const binding = values.lan ? selectLanInterface(values.host) : null;
    const host = binding?.host || values.host || '127.0.0.1';
    const port = Number(values.port || 8765);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('رقم المنفذ غير صالح.');
    if (values.demo && (dbPath === livePath || host !== '127.0.0.1' || values.origin || values['secure-cookie'])) {
      throw new Error('شغّل وضع التجربة على الجهاز المحلي بقاعدة بيانات تجريبية مستقلة.');
    }
    const origin = values.origin && new URL(values.origin);
    if ((origin && (!['http:', 'https:'].includes(origin.protocol) || origin.href !== `${origin.origin}/`)) ||
        (values['secure-cookie'] && origin?.protocol !== 'https:')) {
      throw new Error('استخدم عنوان الأصل فقط، مع HTTPS عند تفعيل الكوكي الآمن.');
    }
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    const server = await createApp({
      dbPath, demo: values.demo, host, secureCookie: values['secure-cookie'], origin: origin?.origin, lanSubnet: binding?.subnet,
    });
    server.listen(port, host, () => console.log(`Yanmu ready: http://${host}:${server.address().port}`));
    server.once('error', (error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  } else if (command === 'init-admin') {
    if (values.demo) throw new Error('استخدم serve --demo لتشغيل البيئة التجريبية.');
    const password = await inputPassword();
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    const store = new Store(dbPath);
    try {
      store.migrate();
      configureDatabaseMode(store.db, false);
      await new Accounts(store.db).createInitial(values.login || 'admin', values.name || 'مدير النظام', password);
      console.log('تم إنشاء حساب المدير.');
    } finally {
      store.close();
    }
  } else if (command === 'promote-demo' && values.from && !values.demo) {
    const password = await inputPassword();
    await copyDatabase(resolve(values.from), dbPath, {
      prepare: async (snapshot) => {
        const store = new Store(snapshot);
        try {
          store.migrate();
          await new Accounts(store.db).promoteDemo(values.login || 'admin', values.name, password);
        } finally {
          store.close();
        }
      },
    });
    console.log('تم تجهيز قاعدة الشبكة وحساب المدير.');
  } else if (command === 'backup' && values.out) {
    await copyDatabase(dbPath, resolve(values.out));
    console.log('تم إنشاء نسخة احتياطية وفحص سلامتها.');
  } else if (command === 'restore' && values.from) {
    await copyDatabase(resolve(values.from), dbPath, { resetSessions: true });
    console.log('تم استرجاع النسخة إلى قاعدة بيانات جديدة.');
  } else {
    console.log('node app.mjs <serve [--lan] | init-admin | promote-demo --from FILE | backup --out FILE | restore --from FILE> [--db FILE]');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
