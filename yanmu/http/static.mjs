import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DomainError } from '../shared/domain.mjs';
import { contentPolicy, headers } from './transport.mjs';

const staticRoot = fileURLToPath(new URL('../../static/', import.meta.url));
const javascript = 'text/javascript; charset=utf-8';
const css = 'text/css; charset=utf-8';

// Public URLs stay stable as source files move between feature directories.
const staticFiles = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['core/app.js', javascript]],
  ['/ui.js', ['core/ui.js', javascript]],
  ['/styles.css', ['core/styles.css', css]],
  ['/assets.js', ['features/assets/assets.js', javascript]],
  ['/assets.css', ['features/assets/assets.css', css]],
  ['/attendance.js', ['features/attendance/attendance.js', javascript]],
  ['/attendance.css', ['features/attendance/attendance.css', css]],
  ['/cases.js', ['features/cases/cases.js', javascript]],
  ['/cases.css', ['features/cases/cases.css', css]],
  ['/company-documents.js', ['features/documents/company-documents.js', javascript]],
  ['/company-documents.css', ['features/documents/company-documents.css', css]],
  ['/document-print.js', ['features/documents/document-print.js', javascript]],
  ['/pdf-preview.js', ['features/documents/pdf-preview.js', javascript]],
  ['/records.js', ['features/records/records.js', javascript]],
  ['/records.css', ['features/records/records.css', css]],
  ['/search.js', ['features/search/search.js', javascript]],
  ['/search.css', ['features/search/search.css', css]],
  ['/utilities.js', ['features/utilities/utilities.js', javascript]],
  ['/utilities.css', ['features/utilities/utilities.css', css]],
  ['/fonts/IBMPlexSansArabic-Regular.woff2', ['fonts/IBMPlexSansArabic-Regular.woff2', 'font/woff2']],
  ['/fonts/IBMPlexSansArabic-Medium.woff2', ['fonts/IBMPlexSansArabic-Medium.woff2', 'font/woff2']],
  ['/fonts/IBMPlexSansArabic-SemiBold.woff2', ['fonts/IBMPlexSansArabic-SemiBold.woff2', 'font/woff2']],
  ['/fonts/IBMPlexSansArabic-Bold.woff2', ['fonts/IBMPlexSansArabic-Bold.woff2', 'font/woff2']],
  ['/pdfjs/pdf.min.mjs', ['pdfjs/pdf.min.mjs', javascript]],
  ['/pdfjs/pdf.worker.min.mjs', ['pdfjs/pdf.worker.min.mjs', javascript]],
  ['/logo.png', ['logo.png', 'image/png']],
  ['/favicon.ico', ['logo.png', 'image/png']],
]);

function pdfSupportFile(path) {
  const match = /^\/pdfjs\/(?:cmaps|iccs|standard_fonts|wasm)\/[A-Za-z0-9_-]+\.(bcmap|icc|pfb|ttf|wasm|js)$/.exec(path);
  if (!match) return null;
  const [, extension] = match;
  const type = extension === 'wasm' ? 'application/wasm' :
    extension === 'js' ? javascript : 'application/octet-stream';
  return [path.slice(1), type];
}

export function serveStatic(req, res, path) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new DomainError('العملية غير متاحة.', 405);
  const entry = staticFiles.get(path) ?? pdfSupportFile(path);
  if (!entry) throw new DomainError('الصفحة غير موجودة.', 404);
  const [name, type] = entry;
  let bytes;
  try { bytes = readFileSync(join(staticRoot, name)); }
  catch (error) {
    if (error.code === 'ENOENT') throw new DomainError('الصفحة غير موجودة.', 404);
    throw error;
  }
  const responseHeaders = { 'Content-Length': bytes.length };
  if (path === '/pdfjs/pdf.worker.min.mjs') {
    responseHeaders['Content-Security-Policy'] = `${contentPolicy}; script-src 'self' 'wasm-unsafe-eval'`;
  }
  res.writeHead(200, headers(type, responseHeaders));
  res.end(req.method === 'HEAD' ? undefined : bytes);
}
