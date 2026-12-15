import { DomainError } from '../../shared/domain.mjs';
import { archiveReport, archiveWorkbook } from '../../features/archive/register.mjs';
import { downloadSpreadsheet, sendReport, sendDocument } from '../downloads.mjs';
import { json, maxDocumentBody, readBody, requestBody, requirePermission } from '../transport.mjs';

export async function routeArchive(req, res, url, archive, permissions, refreshUser) {
  const { pathname: path, searchParams: query } = url;
  const { method } = req;
  requirePermission(permissions, 'archive:view');
  const documents = /^\/api\/archive\/([a-f0-9-]{36})\/documents(?:\/([a-f0-9-]{36})(?:\/(versions)(?:\/([a-f0-9-]{36})\/(preview|download))?)?)?$/.exec(path);
  if (documents) {
    const [, parent, doc, versions, version, action] = documents;
    const service = archive.documents;
    if (method === 'GET') {
      if (!doc) return json(res, 200, service.list(parent, query, permissions));
      if (version) return sendDocument(res, service.download(parent, doc, version, permissions), action === 'preview');
      if (versions) return json(res, 200, service.versions(parent, doc, permissions));
    } else {
      requirePermission(permissions, 'archive:edit');
      const upload = method === 'POST' && (!doc || (versions && !version));
      if (upload || (method === 'PATCH' && doc && !versions)) {
        const body = await requestBody(req, upload ? maxDocumentBody : undefined);
        const fresh = refreshUser();
        const args = [parent, doc, body, fresh.login, new Set(fresh.permissions)];
        return json(res, upload ? 201 : 200, upload ? service.upload(...args) : service.edit(...args));
      }
      if (method === 'DELETE' && doc && !versions) {
        const fresh = refreshUser();
        return json(res, 200, service.remove(parent, doc, query.get('revision'), fresh.login, new Set(fresh.permissions)));
      }
    }
    throw new DomainError('مسار المستند غير موجود.', 404);
  }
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
