import { DomainError } from '../../shared/domain.mjs';
import { json, requestBody, requirePermission } from '../transport.mjs';

export const userRoute = /^\/api\/users(?:\/([a-zA-Z0-9-]{1,64}))?$/;

export async function routeUsers(req, res, id, accounts, user, permissions) {
  const { method } = req;
  requirePermission(permissions, 'users:admin');
  if (method === 'GET' && !id) return json(res, 200, accounts.list());
  if ((method === 'POST' && !id) || (method === 'PATCH' && id)) {
    return json(res, id ? 200 : 201, await accounts.save(await requestBody(req), user.id, id));
  }
  if (method === 'DELETE' && id) {
    accounts.delete(user.id, id);
    return json(res, 200, { ok: true });
  }
  throw new DomainError('المسار غير موجود.', 404);
}
