import { DomainError } from '../../shared/domain.mjs';
import { downloadSpreadsheet, sendReport } from '../downloads.mjs';
import { json, requestBody, requirePermission } from '../transport.mjs';

const maxUtilityMonthlyBody = 2_250_000;

export async function routeUtilities(req, res, path, url, utilities, permissions, refreshUser) {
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
      const { utilityReportData, utilityWorkbook } = await import('../../features/utilities/reports.mjs');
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
