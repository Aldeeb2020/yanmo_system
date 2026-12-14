import { createServer } from 'node:http';
import { createServer as createSecureServer } from 'node:https';
import { privateIpv4 } from '../network/lan.mjs';
import { DomainError } from '../shared/domain.mjs';
import { createApiHandler } from './api.mjs';
import { serveStatic } from './static.mjs';
import { json } from './transport.mjs';

export function createHttpServer({ services, demo, host, secureCookie, origin, lanSubnet, tls }) {
  const handleApi = createApiHandler(services, { demo, secureCookie, origin });
  const listen = tls ? createSecureServer : createServer;
  const server = listen({ ...tls, requestTimeout: 60_000, headersTimeout: 10_000 }, async (req, res) => {
    try {
      const peer = req.socket.remoteAddress?.replace(/^::ffff:/i, '');
      if (lanSubnet && (!peer || !privateIpv4(peer) || !lanSubnet.check(peer))) {
        throw new DomainError('الاتصال متاح للأجهزة على الشبكة المحلية نفسها.', 403);
      }
      const port = server.address().port;
      const localNames = new Set([`${host}:${port}`, `127.0.0.1:${port}`, `localhost:${port}`]);
      if (origin) localNames.add(new URL(origin).host);
      if (!localNames.has(req.headers.host)) throw new DomainError('عنوان الطلب غير معتمد.', 400);
      if (!req.url.startsWith('/') || req.url.startsWith('//')) {
        throw new DomainError('مسار الطلب غير معتمد.', 400);
      }
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if (!path.startsWith('/api/')) return serveStatic(req, res, path);
      const writing = req.method !== 'GET' && !path.startsWith('/api/system/') && !['/api/login', '/api/logout'].includes(path);
      if (writing) services.system.writers++;
      try { return await handleApi(req, res, url); }
      finally { if (writing) services.system.writers--; }
    } catch (error) {
      if (res.headersSent || res.destroyed) return;
      if (error instanceof DomainError) {
        return json(res, error.status, { message: error.message, fields: error.fields || {} });
      }
      console.error('Yanmu request error:', error.code || error.name, error.stack?.split('\n').slice(1, 3).join('\n'));
      return json(res, 500, { message: 'حدث خطأ في الخادم. حاول مرة أخرى.' });
    }
  });
  return server;
}
