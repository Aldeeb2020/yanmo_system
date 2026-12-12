import { DomainError } from '../shared/domain.mjs';
import { maxAttachmentBase64Length } from '../shared/attachment-limits.mjs';

const maxBody = 48 * 1024;
export const maxDocumentBody = maxAttachmentBase64Length + 64 * 1024;
export const contentPolicy = [
  "default-src 'self'", "base-uri 'none'", "object-src 'none'",
  "form-action 'self'", "frame-ancestors 'none'", "img-src 'self' data:",
].join('; ');

export function headers(type, extra = {}) {
  return {
    'Content-Type': type, 'Cache-Control': 'no-store',
    'Content-Security-Policy': contentPolicy, 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    ...extra,
  };
}

export function json(res, status, value, extra) {
  res.writeHead(status, headers('application/json; charset=utf-8', extra));
  res.end(JSON.stringify(value));
}

export async function readBody(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new DomainError('حجم الطلب أكبر من المسموح.', 413);
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new DomainError('حجم الطلب أكبر من المسموح.', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function requestBody(req, limit = maxBody) {
  if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new DomainError('أرسل البيانات بصيغة JSON.', 415);
  }
  const data = await readBody(req, limit);
  try {
    const payload = JSON.parse(data.toString('utf8'));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('body');
    return payload;
  } catch {
    throw new DomainError('تعذّرت قراءة بيانات الطلب.', 400);
  }
}

export function requirePermission(permissions, permission) {
  if (!permissions.has(permission)) throw new DomainError('لا تملك صلاحية تنفيذ هذا الإجراء.', 403);
}
