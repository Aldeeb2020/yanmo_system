import { DomainError } from '../../shared/domain.mjs';
import { sendDocument } from '../downloads.mjs';
import { json, maxDocumentBody, requestBody, requirePermission } from '../transport.mjs';

export async function routeCases(req, res, path, url, cases, user, permissions, refreshUser) {
  requirePermission(permissions, 'cases:view');
  const { method } = req;
  if (method === 'GET' && path === '/api/cases/companies') return json(res, 200, cases.companies(user));
  if (method === 'GET' && path === '/api/cases/options') return json(res, 200, cases.options(user));
  const assignment = /^\/api\/cases\/([a-zA-Z0-9-]{1,64})\/assignment$/.exec(path);
  if (method === 'PATCH' && assignment) {
    requirePermission(permissions, 'users:admin');
    const body = await requestBody(req);
    return json(res, 200, cases.transfer(assignment[1], body, refreshUser()));
  }
  const route = /^\/api\/cases(?:\/([a-zA-Z0-9-]{1,64})(?:\/(stages)(?:\/([a-zA-Z0-9-]{1,64})(?:\/(files)(?:\/([a-zA-Z0-9-]{1,64})(?:\/(download|preview))?)?)?)?)?)?$/.exec(path);
  if (!route) throw new DomainError('المسار غير موجود.', 404);
  const [, id, stages, stageId, attachments, fileId, action] = route;
  if (method === 'GET') {
    if (action) return sendDocument(res, cases.download(id, stageId, fileId, user), action === 'preview');
    if (!stages) return json(res, 200, id ? cases.get(id, user) : cases.list(url.searchParams, user));
  } else if (!action) {
    const resourceId = attachments ? fileId : stages ? stageId : id;
    const adding = method === 'POST' && !resourceId;
    const editing = method === 'PATCH' && resourceId;
    const removing = method === 'DELETE' && stages && resourceId;
    if (adding || editing || removing) {
      cases.authorizeEdit(id, user);
      const body = removing ? null : await requestBody(req, attachments && adding ? maxDocumentBody : undefined);
      const fresh = refreshUser();
      let result;
      if (attachments) {
        result = removing ? cases.deleteFile(id, stageId, fileId, fresh) :
          cases.saveFile(id, stageId, body, fresh, fileId);
      } else if (stages) {
        result = removing ? cases.deleteStage(id, stageId, fresh) :
          cases.saveStage(id, body, fresh, stageId);
      } else {
        result = cases.save(body, fresh, id);
      }
      return json(res, adding ? 201 : 200, result);
    }
  }
  throw new DomainError('المسار غير موجود.', 404);
}
