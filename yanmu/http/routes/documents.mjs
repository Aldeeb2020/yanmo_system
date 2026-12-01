import { requireVersionAccess } from '../../features/documents/versions.mjs';
import { DomainError } from '../../shared/domain.mjs';
import { sendDocument } from '../downloads.mjs';
import { json, maxDocumentBody, requestBody, requirePermission } from '../transport.mjs';

export const versionRoute = /^\/api\/(assets|owners|cars|people)\/([a-zA-Z0-9-]{1,64})\/documents\/([a-zA-Z0-9-]{1,64})\/versions(?:\/([a-zA-Z0-9-]{1,64})(?:\/(download|preview))?)?$/;
export const companyDocumentRoute = /^\/api\/owners\/([a-zA-Z0-9-]{1,64})\/documents(?:\/([a-zA-Z0-9-]{1,64})(\/(?:download|attachment))?)?$/;
export const recordDocumentRoute = /^\/api\/(cars|people)\/([a-zA-Z0-9-]{1,64})\/documents(?:\/([a-zA-Z0-9-]{1,64})(\/(?:download|attachment))?)?$/;

export async function routeDocumentVersions(req, res, route, versions, permissions, refreshUser) {
  const [, kind, recordId, documentId, versionId, action] = route;
  const method = req.method;
  const updateCollection = !versionId && (method === 'POST' || method === 'PATCH');
  const updateVersion = versionId && !action && (method === 'PATCH' || method === 'DELETE');
  if (method === 'GET') {
    requireVersionAccess(kind, 'view', permissions);
    if (action) return sendDocument(res, versions.download(kind, recordId, documentId, versionId), action === 'preview');
    if (!versionId) return json(res, 200, versions.list(kind, recordId, documentId));
  } else if (updateCollection || updateVersion) {
    requireVersionAccess(kind, 'edit', permissions);
    const body = method === 'DELETE' ? null : await requestBody(req, method === 'POST' ? maxDocumentBody : undefined);
    const user = refreshUser();
    requireVersionAccess(kind, 'edit', new Set(user.permissions));
    if (method === 'POST') versions.upload(kind, recordId, documentId, body.file, user.login, body.upload_id, body.version_number);
    else if (method === 'PATCH' && versionId) {
      versions.rename(kind, recordId, documentId, versionId, body.version_number, user.login, body.swap_with_version_id);
    } else if (method === 'PATCH') versions.reorder(kind, recordId, documentId, body.version_ids, user.login);
    else versions.remove(kind, recordId, documentId, versionId, user.login);
    return json(res, method === 'POST' ? 201 : 200, { ok: true });
  }
  throw new DomainError('المسار غير موجود.', 404);
}

export async function routeCompanyDocuments(req, res, route, companyDocuments, user, permissions, refreshUser) {
  const { method } = req;
  const [, companyId, documentId, action] = route;
  if (method === 'GET' && !documentId) {
    return json(res, 200, companyDocuments.list(companyId, permissions));
  }
  if (method === 'GET' && action === '/download') {
    return sendDocument(res, companyDocuments.download(companyId, documentId, permissions));
  }
  if (method === 'DELETE' && documentId && action !== '/download') {
    const remove = action === '/attachment' ? 'deleteAttachment' : 'delete';
    companyDocuments[remove](companyId, documentId, user.login, permissions);
    return json(res, 200, { ok: true });
  }
  if (!action && ((method === 'POST' && !documentId) || (method === 'PATCH' && documentId))) {
    requirePermission(permissions, 'owners:view');
    requirePermission(permissions, 'company_docs:edit');
    const body = await requestBody(req, maxDocumentBody);
    const fresh = refreshUser();
    return json(res, documentId ? 200 : 201, companyDocuments.save(
      companyId, body, fresh.login, new Set(fresh.permissions), documentId,
    ));
  }
  throw new DomainError('المسار غير موجود.', 404);
}

export async function routeRecordDocuments(req, res, route, recordDocuments, user, permissions, refreshUser) {
  const { method } = req;
  const [, kind, recordId, documentId, action] = route;
  if (method === 'GET' && !documentId) {
    return json(res, 200, recordDocuments.list(kind, recordId, permissions));
  }
  if (method === 'GET' && action === '/download') {
    return sendDocument(res, recordDocuments.download(kind, recordId, documentId, permissions));
  }
  if (method === 'DELETE' && documentId && action !== '/download') {
    const remove = action === '/attachment' ? 'deleteAttachment' : 'delete';
    recordDocuments[remove](kind, recordId, documentId, user.login, permissions);
    return json(res, 200, { ok: true });
  }
  if (!action && ((method === 'POST' && !documentId) || (method === 'PATCH' && documentId))) {
    requirePermission(permissions, `${kind}:view`);
    requirePermission(permissions, 'record_docs:edit');
    if (kind === 'people') requirePermission(permissions, 'sensitive:view');
    const body = await requestBody(req, maxDocumentBody);
    const fresh = refreshUser();
    return json(res, documentId ? 200 : 201, recordDocuments.save(
      kind, recordId, body, fresh.login, new Set(fresh.permissions), documentId,
    ));
  }
  throw new DomainError('المسار غير موجود.', 404);
}
