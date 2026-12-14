import { DomainError } from '../../shared/domain.mjs';
import { archiveReport, archiveWorkbook } from '../../features/archive/register.mjs';
import { downloadSpreadsheet, sendReport } from '../downloads.mjs';
import { json, readBody, requestBody, requirePermission } from '../transport.mjs';

export async function routeArchive(req, res, url, archive, permissions, refreshUser) {
  const { pathname: path, searchParams: query } = url;
  const { method } = req;
  requirePermission(permissions, 'archive:view');
  const collection = path === '/api/archive';
  const id = /^\/api\/archive\/([a-f0-9-]{36})$/.exec(path)?.[1];
  if (method === 'GET') {
    if (collection) return json(res, 200, archive.list(query, permissions));
    if (id) return json(res, 200, archive.detail(id, permissions));
    if (path === '/api/archive/report.xlsx' || path === '/api/archive/report.pdf') {
      requirePermission(permissions, 'archive:export');
      const rows = archive.list(query, permissions, { report: true });
      if (path.endsWith('.xlsx')) return downloadSpreadsheet(res, archiveWorkbook(rows), 'yanmu-archive.xlsx');
      return sendReport(res, archiveReport(rows, query), query.get('preview') === '1');
    }
  } else {
    requirePermission(permissions, 'archive:edit');
    if (method === 'POST' && path === '/api/archive/import') {
      requirePermission(permissions, 'users:admin');
      const bytes = await readBody(req, 4 * 1024 * 1024);
      const actor = refreshUser();
      const confirmation = query.get('confirm');
      const result = archive.importWorkbook(bytes, actor.login, new Set(actor.permissions), confirmation);
      return json(res, confirmation ? 201 : 200, result);
    }
    if ((collection && method === 'POST') || (id && method === 'PATCH')) {
      const payload = await requestBody(req);
      const actor = refreshUser();
      return json(res, id ? 200 : 201, archive.save(payload, actor.login, new Set(actor.permissions), id));
    }
    if (method === 'DELETE' && id) {
      const actor = refreshUser();
      return json(res, 200, archive.remove(id, query.get('revision'), actor.login, new Set(actor.permissions)));
    }
  }
  throw new DomainError('المسار غير موجود.', 404);
}
