import { DomainError } from '../../shared/domain.mjs';
import { json, requestBody, requirePermission } from '../transport.mjs';

export const recordRoute = /^\/api\/(cars|people|owners)(?:\/([a-zA-Z0-9-]{1,64})(\/visit)?)?$/;

export function routeOptions(res, store, permissions) {
  const options = { owners: [], people: [] };
  if (permissions.has('cars:edit') || permissions.has('owners:view')) options.owners = store.refs('owners', permissions);
  if (permissions.has('cars:edit') || permissions.has('people:view')) {
    options.people = store.refs('people', permissions);
  }
  return json(res, 200, options);
}

export async function routeRecords(req, res, url, route, store, user, permissions, refreshUser) {
  const [, kind, id, action] = route;
  const { method } = req;
  if (action) {
    if (kind === 'owners' && method === 'POST') return json(res, 200, store.visitCompany(id, user.id, permissions));
    throw new DomainError('المسار غير موجود.', 404);
  }
  if (method === 'GET') {
    const result = id ? store.get(kind, id, permissions) :
      store.list(kind, Object.fromEntries(url.searchParams), permissions, user.id);
    return json(res, 200, result);
  }
  if ((method === 'POST' && !id) || (method === 'PATCH' && id)) {
    requirePermission(permissions, `${kind}:edit`);
    const body = await requestBody(req);
    const fresh = refreshUser();
    return json(res, id ? 200 : 201, store.save(kind, body, fresh.login, new Set(fresh.permissions), id));
  }
  if (method === 'DELETE' && id) {
    requirePermission(permissions, `${kind}:edit`);
    store.delete(kind, id, user.login);
    return json(res, 200, { ok: true });
  }
  throw new DomainError('المسار غير موجود.', 404);
}
