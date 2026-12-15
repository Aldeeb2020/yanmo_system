import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspace } from './helpers.mjs';

async function startupScripts(origin, page) {
  const scripts = new Set();
  async function visit(specifier, parent) {
    const url = new URL(specifier, parent);
    assert.equal(url.origin, origin, specifier);
    if (scripts.has(url.pathname)) return;
    scripts.add(url.pathname);

    const response = await fetch(url);
    assert.equal(response.status, 200, url.pathname);
    assert.match(response.headers.get('content-type'), /^text\/javascript/, url.pathname);
    const source = await response.text();
    assert(source.length, url.pathname);
    const imports = source.matchAll(/^\s*(?:import\s+(?:[\w${}*,\s]+\sfrom\s+)?|export\s+[\w${}*,\s]+\sfrom\s+)['"]([^'"]+)['"]/gm);
    await Promise.all(Array.from(imports, ([, dependency]) => visit(dependency, url)));
  }
  const entries = [...page.matchAll(/<script\b[^>]*\bsrc="([^"]+)"[^>]*>/g)];
  assert(entries.length, 'The homepage loads a startup script.');
  await Promise.all(entries.map(([, entry]) => visit(entry, origin)));
  return scripts;
}

test('the homepage and all interface assets load before login', async (t) => {
  const env = workspace(t);
  const origin = await env.start(env.file('interface.db'));
  const page = await fetch(origin + '/');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-type'), /^text\/html/);
  const html = await page.text();
  assert.match(html, /ينمو العقارية/);
  const startup = await startupScripts(origin, html);
  assert(startup.has('/app.js'));
  assert(startup.has('/ui.js'));
  assert(startup.has('/records.js'));
  assert(startup.has('/calendars.js'));
  assert(startup.has('/calendar-fields.js'));
  assert(startup.has('/attachment-limits.js'));
  assert(!startup.has('/search.js'), 'A missing search module must not prevent the login screen from opening.');
  assert(!startup.has('/cases.js'), 'The transaction tracker loads when its section opens.');
  assert(!startup.has('/utilities.js'), 'The utility tracker loads when its section opens.');
  assert(!startup.has('/archive.js'), 'The archive only loads when its section opens.');
  assert(!startup.has('/rentals.js'), 'Rent management loads when its section opens.');
  assert(!startup.has('/personal-board.js'), 'The personal board loads when its section opens.');
  assert(!startup.has('/settings.js'), 'System settings load when the administrator opens the section.');
  assert(!startup.has('/audit.js'), 'The audit log loads only when opened.');
  assert(!startup.has('/system.js'), 'Operations load on demand for administrators.');

  const config = await fetch(origin + '/api/config');
  assert.equal(config.status, 200);
  assert.equal((await config.json()).demo, true);
  const session = await fetch(origin + '/api/me');
  assert.equal(session.status, 401);

  const assets = {
    'app.js': 'text/javascript', 'records.js': 'text/javascript', 'assets.js': 'text/javascript',
    'fonts/IBMPlexSansArabic-Regular.woff2': 'font/woff2', 'fonts/IBMPlexSansArabic-Medium.woff2': 'font/woff2',
    'fonts/IBMPlexSansArabic-SemiBold.woff2': 'font/woff2', 'fonts/IBMPlexSansArabic-Bold.woff2': 'font/woff2',
    'company-documents.js': 'text/javascript', 'styles.css': 'text/css', 'records.css': 'text/css',
    'assets.css': 'text/css', 'company-documents.css': 'text/css', 'logo.png': 'image/png', 'dashboard-logo.png': 'image/png',
    'attendance.js': 'text/javascript', 'attendance.css': 'text/css',
    'search.js': 'text/javascript', 'search.css': 'text/css',
    'cases.js': 'text/javascript', 'cases.css': 'text/css',
    'utilities.js': 'text/javascript', 'utilities.css': 'text/css',
    'archive-documents.js': 'text/javascript', 'archive-documents.css': 'text/css',
    'archive.js': 'text/javascript', 'archive-dialogs.js': 'text/javascript', 'archive.css': 'text/css',
    'rentals.js': 'text/javascript', 'rentals.css': 'text/css',
    'personal-board.js': 'text/javascript', 'personal-board.css': 'text/css',
    'settings.js': 'text/javascript', 'settings.css': 'text/css',
    'audit.js': 'text/javascript', 'audit.css': 'text/css',
    'system.js': 'text/javascript', 'system-actions.js': 'text/javascript', 'system.css': 'text/css',
    'calendar-fields.css': 'text/css',
    'document-print.js': 'text/javascript', 'pdf-preview.js': 'text/javascript',
    'pdfjs/pdf.min.mjs': 'text/javascript', 'pdfjs/wasm/openjpeg.wasm': 'application/wasm',
    'pdfjs/cmaps/78-EUC-H.bcmap': 'application/octet-stream', 'favicon.ico': 'image/png',
  };
  await Promise.all(Object.entries(assets).map(async ([name, contentType]) => {
    if (startup.has('/' + name)) return;
    const response = await fetch(origin + '/' + name);
    assert.equal(response.status, 200, name);
    assert(response.headers.get('content-type').startsWith(contentType), name);
    assert((await response.arrayBuffer()).byteLength > 0, name);
  }));
  const missing = await fetch(origin + '/missing.pdf');
  assert.equal(missing.status, 404);
  const sourcePath = await fetch(origin + '/core/app.js');
  assert.equal(sourcePath.status, 404);

  const worker = await fetch(origin + '/pdfjs/pdf.worker.min.mjs', { method: 'HEAD' });
  assert.equal(worker.status, 200);
  assert.match(worker.headers.get('content-type'), /^text\/javascript/);
  assert.match(worker.headers.get('content-security-policy'), /wasm-unsafe-eval/);
  assert(Number(worker.headers.get('content-length')) > 0);
  assert.equal((await worker.arrayBuffer()).byteLength, 0);
});
