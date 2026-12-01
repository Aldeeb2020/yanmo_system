import { DomainError } from '../../shared/domain.mjs';
import { sendDocument } from '../downloads.mjs';
import { json, maxDocumentBody, requestBody, requirePermission } from '../transport.mjs';

export async function routeCases(req, res, path, url, cases, permissions, refreshUser) {
  requirePermission(permissions, 'cases:view');
  const { method } = req;
  if (method === 'GET' && path === '/api/cases/companies') return json(res, 200, cases.companies(permissions));
  const route = /^\/api\/cases(?:\/([a-zA-Z0-9-]{1,64})(?:\/(stages)(?:\/([a-zA-Z0-9-]{1,64})(?:\/(files)(?:\/([a-zA-Z0-9-]{1,64})(?:\/(download|preview))?)?)?)?)?)?$/.exec(path);
  if (!route) throw new DomainError('المسار غير موجود.', 404);
  const [, id, stages, stageId, attachments, fileId, action] = route;
  if (method === 'GET') {
    if (action) return sendDocument(res, cases.download(id, stageId, fileId, permissions), action === 'preview');
    if (!stages) return json(res, 200, id ? cases.get(id, permissions) : cases.list(url.searchParams, permissions));
  } else if (!action) {
    const resourceId = attachments ? fileId : stages ? stageId : id;
    const adding = method === 'POST' && !resourceId;
    const editing = method === 'PATCH' && resourceId;
    const removing = method === 'DELETE' && stages && resourceId;
    if (adding || editing || removing) {
      requirePermission(permissions, 'cases:edit');
      const body = removing ? null : await requestBody(req, attachments && adding ? maxDocumentBody : undefined);
      const user = refreshUser();
      const fresh = new Set(user.permissions);
      let result;
      if (attachments) {
        result = removing ? cases.deleteFile(id, stageId, fileId, user.login, fresh) :
          cases.saveFile(id, stageId, body, user.login, fresh, fileId);
      } else if (stages) {
        result = removing ? cases.deleteStage(id, stageId, user.login, fresh) :
          cases.saveStage(id, body, user.login, fresh, stageId);
      } else {
        result = cases.save(body, user.login, fresh, id);
      }
      return json(res, adding ? 201 : 200, result);
    }
  }
  throw new DomainError('المسار غير موجود.', 404);
}
