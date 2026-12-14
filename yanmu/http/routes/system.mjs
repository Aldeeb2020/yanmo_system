import { createReadStream, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { backupFile, catalog } from '../../features/system/vault.mjs';
import { DomainError } from '../../shared/domain.mjs';
import { headers, json, requestBody, requirePermission } from '../transport.mjs';

const bundleRoute = /^\/api\/system\/backups\/([0-9a-z-]{34,52})\/(download|verify|test|mirror)$/;

export async function routeSystem(req, res, path, system, token, permissions, refreshUser) {
  requirePermission(permissions, 'users:admin');
  if (req.method === 'GET' && path === '/api/system/notice') return json(res, 200, { message: system.notice() });
  if (req.method === 'GET' && path === '/api/system') return json(res, 200, system.status(token));
  const bundle = bundleRoute.exec(path);
  if (req.method === 'GET' && bundle?.[2] === 'download') {
    const id = bundle[1];
    if (!catalog(system.path).some((entry) => entry.id === id)) throw new DomainError('النسخة غير موجودة.', 404);
    const file = backupFile(system.path, id);
    const actor = refreshUser();
    system.log(actor.login, 'download', 'طلب تنزيل حزمة مشفّرة', 'ok', id);
    res.writeHead(200, headers('application/octet-stream', {
      'Content-Disposition': `attachment; filename="${id}.ymb"`,
      'Content-Length': statSync(file).size,
    }));
    return pipeline(createReadStream(file), res);
  }
  if (req.method !== 'POST') throw new DomainError('المسار غير موجود.', 404);
  const body = await requestBody(req);
  const actor = refreshUser();
  requirePermission(new Set(actor.permissions), 'users:admin');
  if (path === '/api/system/policy') return json(res, 200, system.savePolicy(body, actor.login));
  if (path === '/api/system/maintenance') return json(res, 200, { maintenance: system.setMaintenance(body, actor.login) });
  if (path === '/api/system/revoke') return json(res, 200, system.revoke(body.id, token, actor.login));
  if (path === '/api/system/check') return json(res, 200, await system.run('check', actor.login));
  if (path === '/api/system/backups') {
    if (!['manual', 'upgrade'].includes(body.type)) throw new DomainError('حدد نوع النسخة.');
    return json(res, 201, await system.run('backup', actor.login, { type: body.type }));
  }
  if (bundle && bundle[2] !== 'download') {
    return json(res, 200, await system.run(bundle[2], actor.login, { id: bundle[1] }));
  }
  throw new DomainError('المسار غير موجود.', 404);
}
