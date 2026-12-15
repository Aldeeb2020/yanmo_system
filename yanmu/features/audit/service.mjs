import { AsyncLocalStorage } from 'node:async_hooks';
import { categoryOf, changesFor, documentSections, sections } from './catalog.mjs';
import { captureRows } from './capture.mjs';
import { connectSources, savedName } from './sources.mjs';

const failureNames = {
  400: 'بيانات غير مقبولة', 401: 'تعذر التحقق من الهوية', 403: 'غير مصرح به', 404: 'السجل غير متاح',
  409: 'تعارض في البيانات', 413: 'تجاوز الحجم المسموح', 429: 'تجاوز حد المحاولات', 503: 'وضع الصيانة',
};
const verbs = { GET: 'عرض', POST: 'إرسال', PATCH: 'تعديل', DELETE: 'حذف' };

function routeSection(path) {
  const [, , root, child, sub] = path.split('/');
  const key = root === 'reports' ? child?.replace(/\.pdf$/, '') : root;
  if (root === 'owners' && sub === 'attendance') return 'attendance';
  if (path.includes('/documents') && Object.hasOwn(documentSections, key)) return documentSections[key];
  return Object.hasOwn(sections, key) ? key : 'access';
}

export class Audit {
  #request = new AsyncLocalStorage();

  constructor(store) {
    this.db = store.db;
    this.insert = this.db.prepare(`INSERT INTO audit_ledger
      (source, source_id, legacy_key, occurred_at, section, action, category, outcome, actor, actor_id, actor_name,
       device, address, record_id, title, detail, changes, historical)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    store.transaction(() => {
      connectSources(this);
      captureRows(this);
    });
  }

  context() { return this.#request.getStore(); }

  write({ source = null, sourceId = null, legacyKey = null, at = Date.now(), section, action, outcome = 'ok',
    actor, recordId = null, title, detail = '', changes = [], historical = false }) {
    const ctx = this.context();
    const user = ctx?.user;
    const login = actor ?? user?.login ?? 'غير مسجّل';
    const identified = user && login === user.login;
    const includeClient = identified || !user && section === 'access';
    this.insert.run(source, sourceId, legacyKey, at, section, action, categoryOf(action, section), outcome,
      login, identified ? user.id : null, identified ? user.name : null, includeClient ? ctx?.device ?? null : null,
      includeClient ? ctx?.address ?? null : null, recordId, title.slice(0, 560), detail.slice(0, 600),
      JSON.stringify(changes), Number(historical));
    if (ctx && section === 'system' && outcome === 'failed') ctx.systemFailure = true;
  }

  session(user, action) {
    const ctx = this.context();
    if (ctx) ctx.user = user;
    this.write({ section: 'access', action, recordId: user.id, title: user.name });
  }

  loginAttempt(value) {
    // Resolve only an existing account. Do not save whatever was typed in the login field.
    if (typeof value !== 'string' || value.length > 40) return;
    this.context().target = this.db.prepare('SELECT id, login FROM users WHERE login=?').get(value.trim().toLowerCase());
  }

  settings(before, after, actor) {
    const fields = Object.keys(after).filter((key) => before[key] !== after[key]);
    if (fields.length) this.write({ section: 'settings', action: 'update', recordId: 'follow_up',
      actor, title: 'مصادر لوحة المتابعة', changes: changesFor(fields, before, after) });
  }

  restore(entry, snapshot, attachment, actor) {
    if (entry.kind === 'archive_files') return; // Archive maintains its own restore event.
    const row = snapshot[0]?.row;
    const file = entry.kind === 'attachments';
    let section = entry.kind;
    let recordId = row?.id;
    if (file) {
      section = documentSections[attachment?.kind];
      recordId = attachment?.document_id;
    } else if (section === 'record_documents') section = documentSections[row.kind];
    else if (section.startsWith('attendance_')) {
      section = 'attendance';
      recordId = [row.company_id, row.person_id].filter(Boolean).join('/');
    }
    if (Object.hasOwn(sections, section)) this.write({ section, recordId, actor, title: entry.title,
      action: file ? 'restore_file' : 'restore' });
  }

  download(url) {
    const path = url.pathname;
    if (path.startsWith('/api/system/') || !/(\.(pdf|xlsx)|\/(download|preview))$/.test(path)) return;
    const section = routeSection(path);
    const preview = path.endsWith('/preview') || url.searchParams.get('preview') === '1';
    const action = preview ? 'preview' : path.endsWith('.pdf') ? 'export_pdf' :
      path.endsWith('.xlsx') ? 'export_xlsx' : 'download_file';
    const archive = /^\/api\/archive\/([\w-]+)\/documents\/([\w-]+)\/versions\/([\w-]+)\//.exec(path);
    if (archive) {
      const info = this.db.prepare(`SELECT f.code, d.name, v.version_number FROM archive_files f
        JOIN archive_documents d ON d.archive_id=f.id JOIN archive_document_versions v ON v.document_id=d.id
        WHERE f.id=? AND d.id=? AND v.id=?`).get(...archive.slice(1));
      if (info) this.write({ section, action, recordId: archive[1], title: `${info.code} · ${info.name}`,
        detail: `إصدار ${info.version_number}` });
      return;
    }
    const document = /^\/api\/(owners|assets|people|cars)\/[^/]+\/documents\/([\w-]+)\//.exec(path);
    const recordId = document?.[2] || /^\/api\/cases\/([\w-]+)\//.exec(path)?.[1];
    const table = ['car_documents', 'people_documents'].includes(section) ? 'record_documents' : section;
    const title = savedName(this.db, table, recordId) || sections[section];
    this.write({ section, action, title, recordId });
  }

  failed(path, error) {
    const ctx = this.context();
    const status = error.status || 500;
    const login = path === '/api/login' && ctx.method === 'POST';
    if (ctx.systemFailure || path.startsWith('/api/personal-board') ||
        (!login && status !== 403 && (!ctx.user || ctx.method === 'GET'))) return;
    // No arbitrary request content, paths, exception strings or credentials enter the log.
    const section = login ? 'access' : routeSection(path);
    const denied = [401, 403, 429].includes(status);
    const target = login && ctx.target;
    const title = login ? ['محاولة تسجيل دخول', target?.login].filter(Boolean).join(' · ') :
      [verbs[ctx.method], sections[section]].filter(Boolean).join(' · ');
    const detail = [failureNames[status] || 'خطأ أثناء التنفيذ', `HTTP ${status}`].join(' · ');
    this.write({ section, action: login ? 'login' : denied ? 'rejected' : 'unsuccessful',
      outcome: denied ? 'denied' : 'failed', title, detail, recordId: target?.id });
  }

  request(req, url, device, callback) {
    const ctx = { rows: new Map(), device, method: req.method, address: req.socket.remoteAddress?.replace(/^::ffff:/i, '') };
    return this.#request.run(ctx, async () => {
      let result;
      try { result = await callback(); }
      catch (error) {
        try { this.failed(url.pathname, error); }
        catch { console.error('Could not record failed request in audit log.'); }
        throw error;
      }
      if (ctx.user && req.method === 'GET') this.download(url);
      return result;
    });
  }
}
