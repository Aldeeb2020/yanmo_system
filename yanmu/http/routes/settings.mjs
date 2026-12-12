import { DomainError } from '../../shared/domain.mjs';
import { json, requestBody, requirePermission } from '../transport.mjs';

export async function routeSettings(req, res, settings, permissions, refreshUser) {
  requirePermission(permissions, 'users:admin');
  if (req.method === 'GET') return json(res, 200, { follow_up: settings.followUp() });
  if (req.method === 'PATCH') {
    const body = await requestBody(req);
    const actor = refreshUser();
    requirePermission(new Set(actor.permissions), 'users:admin');
    return json(res, 200, { follow_up: settings.updateFollowUp(body, actor) });
  }
  throw new DomainError('المسار غير موجود.', 404);
}
