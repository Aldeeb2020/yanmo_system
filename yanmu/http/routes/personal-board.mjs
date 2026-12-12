import { DomainError } from '../../shared/domain.mjs';
import { json, requestBody } from '../transport.mjs';

const route = /^\/api\/personal-board(?:\/([a-f0-9-]{36}))?$/i;
const maxCardBody = 112 * 1024;

export async function routePersonalBoard(req, res, path, board, user, refreshUser) {
  const match = route.exec(path);
  if (match) {
    const [, id] = match;
    const { method } = req;
    if (method === 'GET' && !id) return json(res, 200, board.list(user.id));
    if (method === 'DELETE' && id) return json(res, 200, board.delete(refreshUser().id, id));
    const adding = method === 'POST' && !id;
    if (adding || (method === 'PATCH' && id)) {
      const payload = await requestBody(req, maxCardBody);
      const { id: userId } = refreshUser();
      const card = adding ? board.create(userId, payload) : board.update(userId, id, payload);
      return json(res, adding ? 201 : 200, card);
    }
  }
  throw new DomainError('المسار غير موجود.', 404);
}
