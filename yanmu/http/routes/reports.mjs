import { documentReportData, reportData } from '../../reports/record-model.mjs';
import { DomainError } from '../../shared/domain.mjs';
import { sendReport } from '../downloads.mjs';

export function routeReport(res, url, { store, assets, accounts, companyDocuments, recordDocuments, attendance, dashboardFor }, permissions) {
  const path = url.pathname;
  const reportRoute = /^\/api\/reports\/(cars|owners|people|assets|dashboard|users|audit)(?:\/([a-zA-Z0-9-]{1,88}))?\.pdf$/.exec(path);
  const documentReportRoute = /^\/api\/reports\/(cars|owners|people|assets)\/([a-zA-Z0-9-]{1,64})\/documents(?:\/([a-zA-Z0-9-]{1,64}))?\.pdf$/.exec(path);
  const route = documentReportRoute || reportRoute;
  if (!route) throw new DomainError('المسار غير موجود.', 404);
  const [, kind, id, documentId] = route;
  const context = {
    store, assets, accounts, companyDocuments, recordDocuments, attendance, permissions,
    dashboard: kind === 'dashboard' ? dashboardFor(permissions) : null,
    assetOwnerCompanyId: kind === 'assets' && !id ? url.searchParams.get('owner_company_id') : null,
  };
  const model = documentReportRoute ? documentReportData(kind, id, documentId, context) : reportData(kind, id, context);
  return sendReport(res, model, url.searchParams.get('preview') === '1');
}
