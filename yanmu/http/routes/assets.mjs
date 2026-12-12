import { DomainError } from '../../shared/domain.mjs';
import { sendDocument } from '../downloads.mjs';
import { json, maxDocumentBody, requestBody, requirePermission } from '../transport.mjs';

export async function routeAssets(req, res, path, url, assets, permissions, refreshUser) {
  const method = req.method;
  if (path === '/api/assets/companies' && method === 'GET') {
    return json(res, 200, assets.companies(permissions));
  }
  if (path === '/api/assets/owner-options' && method === 'GET') {
    return json(res, 200, assets.ownerOptions(permissions));
  }
  if (path === '/api/assets/owner-filters' && method === 'GET') {
    return json(res, 200, assets.ownerFilters(permissions));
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
