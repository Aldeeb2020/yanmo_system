import { targetFor } from './targets.mjs';
import { captured } from './capture.mjs';
import { changesFor, documentSections, sections } from './catalog.mjs';

const sources = ['audit_events', 'asset_events', 'company_document_events', 'record_document_events',
  'account_events', 'attendance_events', 'archive_events', 'case_events', 'rental_payment_events', 'system_events'];
const kinds = { company_document_events: 'company_documents', record_document_events: 'record_documents',
  account_events: 'users', attendance_events: 'attendance', archive_events: 'archive' };
const namedTables = new Set(['owners', 'cars', 'people', 'assets', 'users', 'asset_documents', 'company_documents', 'record_documents']);

export function savedName(db, table, id) {
  if (!id || !namedTables.has(table)) return '';
  return db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id)?.name;
}

function attendance(audit, row, fields) {
  const { company_id: company, person_id: person, date } = row;
  const recordId = [company, person].filter(Boolean).join('/');
  const name = [savedName(audit.db, 'people', person), savedName(audit.db, 'owners', company), date].filter(Boolean).join(' · ');
  const table = !person ? 'attendance_company_settings' : date?.length === 10 ? 'attendance_days' : 'attendance_terms';
  const { before, after } = captured(audit, table, { company_id: company, person_id: person, date: table === 'attendance_days' ? date : null });
  const keys = fields.length ? fields : Object.keys(before || {});
  return { recordId, title: name || sections.attendance, changes: changesFor(keys, before, after) };
}

function archive(audit, row, fields) {
  const saved = JSON.parse(row.snapshot);
  if (row.event_type === 'archive_import') {
    return { title: 'استيراد فهرس الأرشيف', recordId: null, detail: `عدد الملفات المستوردة ${saved.total}` };
  }
  const keys = fields.length ? fields : ['cabinet_no', 'file_no', 'name'];
  let before = null;
  if (row.event_type === 'update') {
    const previous = audit.db.prepare(`SELECT snapshot FROM archive_events WHERE record_id=? AND id<? ORDER BY id DESC LIMIT 1`)
      .get(row.record_id, row.id);
    before = previous ? JSON.parse(previous.snapshot) : undefined;
  }
  const removed = row.event_type === 'delete';
  return { title: `${saved.code} · ${saved.name || 'بلا بيان'}`,
    changes: changesFor(keys, removed ? saved : before, removed ? null : saved) };
}

function caseData(audit, row) {
  const recordId = row.case_id;
  const details = JSON.parse(row.details || '{}');
  const name = audit.db.prepare('SELECT title FROM cases WHERE id=?').get(recordId)?.title;
  const stage = Boolean(row.stage_id);
  const { before, after } = captured(audit, stage ? 'case_stages' : 'cases', { id: row.stage_id || recordId });
  let changes;
  if (row.event === 'case_transferred') {
    changes = changesFor(['assignee'], { assignee: details.from_name }, { assignee: details.to_name });
  } else if (Object.hasOwn(details, 'from')) {
    const field = row.event === 'file_renamed' ? 'title' : row.event === 'stage_moved' ? 'position' :
      stage ? 'status' : 'workflow_status';
    changes = changesFor([field], { [field]: details.from }, { [field]: details.to });
  } else if (row.event === 'case_archived' || row.event === 'case_reopened') {
    const archived = row.event === 'case_archived';
    changes = changesFor(['archived'], { archived: !archived }, { archived });
  } else if (!row.event.startsWith('file_')) {
    changes = changesFor(details.fields ?? Object.keys(after || before || {}), before, after);
  }
  return { action: row.event, section: 'cases', recordId, title: name || 'معاملة',
    detail: [row.stage_title, row.file_title].filter(Boolean).join(' · '), changes };
}

function payment(db, row) {
  const values = JSON.parse(row.details || '{}');
  const fields = Object.keys(values);
  const side = (key) => Object.fromEntries(fields.map((field) => [field, values[field]?.[key]]));
  return { section: 'rentals', action: `payment_${row.event}`, title: 'دفعة إيجار', recordId: row.payment_id,
    detail: targetFor(db, 'rentals', row.payment_id)?.label, changes: changesFor(fields, side('from'), side('to')) };
}

function versionChanges(ctx, documentId, order) {
  const changes = [];
  const field = order ? 'position' : 'version_number';
  for (const [key, { before, after }] of ctx.rows) {
    if (!key.startsWith('record_files/') || (before || after).document_id !== documentId ||
        before?.[field] === after?.[field]) continue;
    const [change] = changesFor([field], before, after);
    if (order) change.label = 'ترتيب النسخة ' + (before || after).version_number;
    changes.push(change);
  }
  return changes;
}

function project(audit, source, row, historical) {
  if (source === 'system_events') return { section: 'system', action: row.action, outcome: row.status,
    title: sections.system, detail: row.detail, recordId: row.backup_id };
  if (source === 'case_events') return caseData(audit, row);
  if (source === 'rental_payment_events') return payment(audit.db, row);

  const kind = kinds[source] ?? row.kind;
  const recordId = row.document_id ?? row.record_id;
  const fields = JSON.parse(row.changed_fields).map((field) => field === 'password_hash' ? 'password' : field);
  const base = { section: kind, action: row.event_type, legacyKey: `${kind}-${row.id}`, recordId };
  if (kind === 'archive') return { ...base, ...archive(audit, row, fields) };
  if (kind === 'attendance') return { ...base, ...attendance(audit, row, fields) };
  const section = kind === 'record_documents' ? documentSections[row.kind] : kind;
  const { before, after } = captured(audit, kind, { id: recordId });
  const title = after?.name || before?.name || savedName(audit.db, kind, recordId) || sections[section];
  const parent = section === 'asset_documents' ? savedName(audit.db, 'assets', row.asset_id) :
    section === 'company_documents' ? savedName(audit.db, 'owners', row.company_id) :
    kind === 'record_documents' ? savedName(audit.db, row.kind, row.record_id) : '';
  const keys = !fields.length && before && !after ? Object.keys(before) : fields;
  let action = base.action;
  const ctx = audit.context();
  if (!historical && action === 'update' && fields.length === 1 && fields[0] === 'file') {
    action = ctx?.method === 'DELETE' ? 'file_deleted' : ctx?.method === 'POST' ? 'file_added' : 'file_updated';
  }
  let changes = changesFor(keys, before, after);
  if (ctx && section.endsWith('_documents') && fields.some((key) => ['file','version_number','version_order'].includes(key))) {
    const versions = versionChanges(ctx, recordId, fields.includes('version_order'));
    if (versions.length) {
      if (fields.includes('version_number')) action = 'file_number';
      if (fields.includes('version_order')) action = 'file_order';
      changes = changes.filter((item) => !['version_number', 'version_order'].includes(item.field)).concat(versions);
    }
  }
  return { ...base, section, title, detail: parent || '', action, changes };
}

function append(audit, source, row, historical) {
  const at = typeof row.occurred_at === 'number' ? row.occurred_at : Date.parse(row.occurred_at);
  audit.write({ source, sourceId: row.id, actor: row.actor, at, historical, ...project(audit, source, row, historical) });
}

export function connectSources(audit) {
  const { db } = audit;
  // Source ids are local to each append-only event table. Catch up offline imports as well.
  // Each trigger belongs to this connection, so backup/recovery tools need no JS functions.
  db.function('audit_append', (source, id) => {
    if (!sources.includes(source)) throw new Error('Unknown audit source');
    const row = db.prepare(`SELECT * FROM ${source} WHERE id=?`).get(id);
    append(audit, source, row, false);
    return 1;
  });
  for (const source of sources) {
    const rows = db.prepare(`SELECT * FROM ${source} AS e WHERE NOT EXISTS
      (SELECT 1 FROM audit_ledger l WHERE l.source=? AND l.source_id=e.id) ORDER BY e.id`);
    for (const row of rows.iterate(source)) append(audit, source, row, true);
    db.exec(`CREATE TEMP TRIGGER audit_${source} AFTER INSERT ON main.${source}
      BEGIN SELECT audit_append('${source}', NEW.id); END`);
  }
}
