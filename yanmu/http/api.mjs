import { DomainError } from '../shared/domain.mjs';
import { routeArchive } from './routes/archive.mjs';
import { routeAssets } from './routes/assets.mjs';
import { routeAttendance } from './routes/attendance.mjs';
import { routeAudit } from './routes/audit.mjs';
import { routeCases } from './routes/cases.mjs';
import {
  companyDocumentRoute, recordDocumentRoute, versionRoute,
  routeCompanyDocuments, routeDocumentVersions, routeRecordDocuments,
} from './routes/documents.mjs';
import { routePersonalBoard } from './routes/personal-board.mjs';
import { recordRoute, routeOptions, routeRecords } from './routes/records.mjs';
import { routeRentals } from './routes/rentals.mjs';
import { routeReport } from './routes/reports.mjs';
import { routeSettings } from './routes/settings.mjs';
import { routeSystem } from './routes/system.mjs';
import { userRoute, routeUsers } from './routes/users.mjs';
import { routeUtilities } from './routes/utilities.mjs';
import { createLoginHandler, deviceName, logout, sessionCookie } from './session.mjs';
import { json } from './transport.mjs';

export function createApiHandler(services, { demo, secureCookie, origin }) {
  const {
    accounts, assets, attendance, auditFor, cases, companyDocuments, dashboardFor,
    personalBoard, recordDocuments, rentals, search, settings, store, trash, utilities, versions,
  } = services;
  const login = createLoginHandler(accounts, { demo, secureCookie });

  function handle(req, res, url) {
    const { method } = req;
    const path = url.pathname;
    if (path === '/api/health' && method === 'GET') return json(res, 200, { ok: true });

    const expectedOrigin = origin || `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;
    if (method !== 'GET' &&
        ((req.headers.origin && req.headers.origin !== expectedOrigin) ||
         req.headers['sec-fetch-site'] === 'cross-site')) {
      throw new DomainError('مصدر الطلب غير معتمد.', 403);
    }
    const token = sessionCookie(req);
    if (path === '/api/login' && method === 'POST') return login(req, res, token);
    if (path === '/api/config' && method === 'GET') return json(res, 200, { demo, system: true, audit: true, staging: services.system.mode === 'staging' });
    const { user, csrf } = accounts.session(token);
    services.audit.context().user = user;
    const permissions = new Set(user.permissions);
    if (method !== 'GET' && req.headers['x-csrf-token'] !== csrf) {
      throw new DomainError('تعذّر التحقق من الطلب. حدّث الصفحة وحاول مرة أخرى.', 403);
    }
    if (path === '/api/me' && method === 'GET') return json(res, 200, { user, csrf, demo });
    if (path === '/api/logout' && method === 'POST') {
      return logout(res, accounts, token, secureCookie, user);
    }

    const checkMaintenance = () => {
      if (services.system.maintenance()) throw new DomainError('النظام في وضع الصيانة مؤقتًا. احفظ ما كتبته وأعد المحاولة بعد انتهاء الصيانة.', 503);
    };
    if (path === '/api/system' || path.startsWith('/api/system/')) {
      return routeSystem(req, res, path, services.system, token, permissions, () => accounts.session(token).user);
    }
    checkMaintenance();
    const refreshUser = () => {
      checkMaintenance();
      return accounts.session(token).user;
    };
    if (path === '/api/settings') return routeSettings(req, res, settings, permissions, refreshUser);
    if (path === '/api/dashboard' && method === 'GET') {
      return json(res, 200, dashboardFor(permissions));
    }
    if (path === '/api/search' && method === 'GET') {
      return json(res, 200, search.list(url.searchParams, permissions, user));
    }
    if (path === '/api/archive' || path.startsWith('/api/archive/')) {
      return routeArchive(req, res, url, services.archive, permissions, refreshUser);
    }
    if (path === '/api/cases' || path.startsWith('/api/cases/')) {
      return routeCases(req, res, path, url, cases, user, permissions, refreshUser);
    }
    if (path === '/api/personal-board' || path.startsWith('/api/personal-board/')) {
      return routePersonalBoard(req, res, path, personalBoard, user, refreshUser);
    }
    if (path === '/api/utilities' || path.startsWith('/api/utilities/')) {
      return routeUtilities(req, res, path, url, utilities, permissions, refreshUser);
    }
    if (path === '/api/rentals' || path.startsWith('/api/rentals/')) {
      return routeRentals(req, res, url, rentals, permissions, refreshUser);
    }
    if (path === '/api/audit' && method === 'GET') {
      return json(res, 200, auditFor(permissions));
    }
    if (path.startsWith('/api/audit/')) return routeAudit(req, res, url, store.db, permissions, refreshUser);
    if (path === '/api/trash' && method === 'GET') return json(res, 200, trash.list(permissions));
    const trashRoute = /^\/api\/trash\/([a-fA-F0-9-]{36})\/restore$/.exec(path);
    if (trashRoute && method === 'POST') return json(res, 200, trash.restore(trashRoute[1], permissions, user.login));
    if (method === 'GET' && path.startsWith('/api/reports/')) {
      return routeReport(res, url, services, permissions);
    }
    const version = versionRoute.exec(path);
    if (version) return routeDocumentVersions(req, res, version, versions, permissions, refreshUser);
    if (path === '/api/assets' || path.startsWith('/api/assets/')) {
      return routeAssets(req, res, path, url, assets, permissions, refreshUser);
    }
    if (/^\/api\/owners\/[a-zA-Z0-9-]{1,64}\/attendance(?:\/|$)/.test(path)) {
      return routeAttendance(req, res, path, url, attendance, permissions, refreshUser);
    }
    const companyDocument = companyDocumentRoute.exec(path);
    if (companyDocument) {
      return routeCompanyDocuments(req, res, companyDocument, companyDocuments, user, permissions, refreshUser);
    }
    const recordDocument = recordDocumentRoute.exec(path);
    if (recordDocument) {
      return routeRecordDocuments(req, res, recordDocument, recordDocuments, user, permissions, refreshUser);
    }
    if (path === '/api/options' && method === 'GET') return routeOptions(res, store, permissions);
    const account = userRoute.exec(path);
    if (account) return routeUsers(req, res, account[1], accounts, user, permissions);
    const record = recordRoute.exec(path);
    if (record) return routeRecords(req, res, url, record, store, user, permissions, refreshUser);
    throw new DomainError('المسار غير موجود.', 404);
  }
  return (req, res, url) => services.audit.request(req, url, deviceName(req.headers['user-agent']),
    () => handle(req, res, url));
}
