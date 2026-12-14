import { DomainError } from '../shared/domain.mjs';
import { headers } from './transport.mjs';

function disposition(filename, fallback, mode = 'attachment') {
  const encodedName = encodeURIComponent(filename.toWellFormed()).replace(
    /[!'()*]/g, (character) => '%' + character.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `${mode}; filename="${fallback}"; filename*=UTF-8''${encodedName}`;
}

export function sendDocument(res, document, preview = false) {
  const extension = {
    'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  }[document.mime_type] ?? 'bin';
  if (preview && !['pdf', 'jpg', 'png'].includes(extension)) {
    throw new DomainError('نزّل هذا الملف لفتحه في التطبيق المتوافق مع نوعه.', 415);
  }
  const previewHeaders = preview ? {
    'Content-Security-Policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
    'X-Frame-Options': 'SAMEORIGIN',
  } : {};
  res.writeHead(200, headers(preview ? document.mime_type : 'application/octet-stream', {
    'Content-Disposition': disposition(document.filename, `document.${extension}`, preview ? 'inline' : 'attachment'),
    'Content-Length': document.size,
    'Cross-Origin-Resource-Policy': 'same-origin',
    ...previewHeaders,
  }));
  res.end(document.data);
}

export function downloadSpreadsheet(res, file, fallback = 'yanmu-attendance.xlsx') {
  res.writeHead(200, headers(file.mime_type, {
    'Content-Disposition': disposition(file.filename, fallback),
    'Content-Length': file.data.length,
    'Cross-Origin-Resource-Policy': 'same-origin',
  }));
  res.end(file.data);
}

export async function sendReport(res, model, preview = false) {
  const { buildReport } = await import('../reports/pdf.mjs');
  return sendPdf(res, model.filename, await buildReport(model), preview);
}

export function sendPdf(res, filename, pdf, preview = false) {
  res.writeHead(200, headers('application/pdf', {
    'Content-Disposition': disposition(filename, 'yanmu-report.pdf', preview ? 'inline' : 'attachment'),
    'Content-Length': pdf.length,
    'Cross-Origin-Resource-Policy': 'same-origin',
  }));
  res.end(pdf);
}
