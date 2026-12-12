import { DomainError } from '../../shared/domain.mjs';
import { downloadSpreadsheet, sendReport } from '../downloads.mjs';
import { json, requestBody, requirePermission } from '../transport.mjs';

const basePath = '/api/rentals';
const id = '([a-zA-Z0-9-]{1,64})';
const units = `${basePath}/units`;
const unitReport = new RegExp(`^${units}/${id}/report\\.pdf$`);
const contracts = `${units}/${id}/contracts`;
const periods = `${contracts}/${id}/periods`;
const payments = `${periods}/${id}/payments`;
const resources = [
  { path: `${basePath}/properties`, save: 'saveProperty' },
  { path: units, list: 'units', detail: 'unit', save: 'saveUnit' },
  { path: contracts, detail: 'contract', save: 'saveContract' },
  { path: periods, save: 'savePeriod' },
  { path: payments, save: 'savePayment' },
].map((resource) => ({ ...resource, pattern: new RegExp(`^${resource.path}(?:/${id})?$`) }));

export async function routeRentals(req, res, url, rentals, permissions, refreshUser) {
  requirePermission(permissions, 'rentals:view');
  const { method } = req;
  const { pathname: path, searchParams: query } = url;
  if (method === 'GET') {
    if (path === basePath) return json(res, 200, rentals.list(query, permissions));
    if (path === `${basePath}/properties`) return json(res, 200, rentals.properties(permissions));
    if (path === `${basePath}/workbook`) return json(res, 200, rentals.workbookRows(query, permissions));
    const unitMatch = unitReport.exec(path);
    if (unitMatch) {
      const unit = rentals.unit(unitMatch[1], permissions);
      const contracts = unit.contracts.map(({ id }) => rentals.contract(unit.id, id, permissions, { includeHistory: false }));
      const { rentalUnitReportData } = await import('../../features/rentals/reports.mjs');
      return sendReport(res, rentalUnitReportData(unit, contracts), query.get('preview') === '1');
    }
    const report = /^\/api\/rentals\/reports\/collections\.(pdf|xlsx)$/.exec(path);
    if (report) {
      const data = rentals.report(query, permissions);
      const { rentalReportData, rentalWorkbook } = await import('../../features/rentals/reports.mjs');
      if (report[1] === 'pdf') return sendReport(res, rentalReportData(data, query), query.get('preview') === '1');
      return downloadSpreadsheet(res, rentalWorkbook(data, query), 'yanmu-rent-collections.xlsx');
    }
  }

  for (const resource of resources) {
    const match = resource.pattern.exec(path);
    if (!match) continue;
    const recordId = match.at(-1);
    const parents = match.slice(1, -1);
    if (method === 'GET' && !recordId && resource.list) return json(res, 200, rentals[resource.list](query, permissions));
    if (method === 'GET' && recordId && resource.detail) return json(res, 200, rentals[resource.detail](...parents, recordId, permissions));
    const adding = method === 'POST' && !recordId;
    if (adding || (method === 'PATCH' && recordId)) {
      requirePermission(permissions, 'rentals:edit');
      const payload = await requestBody(req);
      const actor = refreshUser();
      const result = rentals[resource.save](...parents, payload, actor.login, new Set(actor.permissions), recordId);
      return json(res, adding ? 201 : 200, result);
    }
    break;
  }
  throw new DomainError('المسار غير موجود.', 404);
}
