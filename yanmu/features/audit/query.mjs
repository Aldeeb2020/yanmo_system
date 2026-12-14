import { DomainError, dayValue, normalizeSearch, riyadhDay } from '../../shared/domain.mjs';
import { targetFor } from './targets.mjs';
import { sections, actions, categories, outcomes, visibleSection } from './catalog.mjs';

const keyPattern = /^(?:\d{1,16}|[a-z_]+-\d{1,16})$/;
const columns = 'id, occurred_at, section, action, category, outcome, actor, actor_name, record_id, title, detail, historical';
const midnight = (day) => dayValue(day) - 3 * 3600000;
const invalid = () => { throw new DomainError('راجع خيارات البحث في سجل العمليات.'); };

function integer(query, key, fallback, max) {
  const raw = query.get(key);
  if (!raw) return fallback;
  if (!/^[1-9]\d{0,7}$/.test(raw) || +raw > max) invalid();
  return Number(raw);
}

function visibility(permissions) {
  if (!permissions.has('users:admin')) throw new DomainError('سجل العمليات مخصص لإدارة النظام.', 403);
  const allowed = Object.keys(sections).filter((key) => visibleSection(key, permissions));
  return { allowed, where: `section IN (${allowed.map(() => '?').join(',')})` };
}

function present(row) {
  return { ...row, historical: Boolean(row.historical), sectionLabel: sections[row.section],
    actionLabel: actions[row.action] ?? 'عملية', outcomeLabel: outcomes[row.outcome],
    ...(row.changes ? { changes: JSON.parse(row.changes) } : {}) };
}

function detail(db, key, scope) {
  if (!keyPattern.test(key)) invalid();
  const match = key.includes('-') ? 'legacy_key' : 'id';
  const row = db.prepare(`SELECT ${columns}, actor_id, address, device, changes FROM audit_ledger
    WHERE ${scope.where} AND ${match} = ?`).get(...scope.allowed, key);
  if (!row) throw new DomainError('العملية غير موجودة أو غير متاحة لحسابك.', 404);
  return present(row);
}

export function eventDetails(db, key, permissions) {
  const scope = visibility(permissions);
  const item = detail(db, key, scope);
  const timeline = item.record_id ? db.prepare(`SELECT ${columns} FROM audit_ledger
    WHERE section=? AND record_id=? ORDER BY occurred_at DESC, id DESC LIMIT 6`)
    .all(item.section, item.record_id).map(present) : [];
  const href = targetFor(db, item.section, item.record_id)?.href;
  return { item, href, timeline, canExport: item.section !== 'archive' || permissions.has('archive:export') };
}

function filters(db, query, scope) {
  const predicates = [scope.where];
  const params = [...scope.allowed];
  for (const [name, options] of Object.entries({ section: sections, action: actions, category: categories, outcome: outcomes, actor: null })) {
    const value = query.get(name);
    if (!value) continue;
    if (value.length > 120 || (options && !Object.hasOwn(options, value))) invalid();
    predicates.push(`${name}=?`);
    params.push(value);
  }
  const from = query.get('from');
  const to = query.get('to');
  if ((from && dayValue(from) === null) || (to && dayValue(to) === null) || (from && to && from > to)) {
    throw new DomainError('تحقق من تاريخ البداية والنهاية وترتيبهما.');
  }
  if (from) { predicates.push('occurred_at>=?'); params.push(midnight(from)); }
  if (to) { predicates.push('occurred_at<?'); params.push(midnight(to) + 86400000); }
  if (query.get('attention') === '1') predicates.push("outcome <> 'ok'");
  if (query.get('record')) {
    const anchor = detail(db, query.get('record'), scope);
    if (!anchor.record_id) invalid();
    predicates.push('section=? AND record_id=?');
    params.push(anchor.section, anchor.record_id);
  }
  const term = normalizeSearch(query.get('q'));
  if (term.length > 120) throw new DomainError('اكتب عبارة بحث أقصر من ١٢١ حرفًا.');
  if (term) {
    if (/^#\d+$/.test(term)) {
      predicates.push('id=?');
      params.push(term.slice(1));
    } else {
      const matches = [`instr(yanmu_search_normalized(concat_ws(' ',actor,actor_name,title,detail,record_id,address,device,id)),?)>0`];
      params.push(term);
      for (const [column, labels] of Object.entries({ section: sections, action: actions, outcome: outcomes })) {
        const keys = Object.keys(labels).filter((key) => normalizeSearch(labels[key]).includes(term));
        if (keys.length) {
          matches.push(`${column} IN (${keys.map(() => '?').join(',')})`);
          params.push(...keys);
        }
      }
      predicates.push(`(${matches.join(' OR ')})`);
    }
  }
  return { where: predicates.join(' AND '), params };
}

export function listEvents(db, query, permissions, { exportLimit } = {}) {
  const scope = visibility(permissions);
  const filtersForUser = filters(db, query, scope);
  const { params } = filtersForUser;
  const focus = query.get('focus');
  const choices = { updated: "category='update'", removed: "category='delete'", attention: "outcome<>'ok'" };
  if (focus && !Object.hasOwn(choices, focus)) invalid();
  const where = filtersForUser.where + (focus ? ' AND ' + choices[focus] : '');
  const order = query.get('sort') === 'oldest' ? 'ASC' : 'DESC';
  const pageSize = integer(query, 'limit', 25, 100);
  const today = riyadhDay();
  const stats = db.prepare(`SELECT count(*) AS total,
    count(*) FILTER (WHERE category='delete') AS removed,
    count(*) FILTER (WHERE category='update') AS updated,
    count(*) FILTER (WHERE outcome<>'ok') AS attention,
    count(*) FILTER (WHERE section='archive'${focus ? ' AND ' + choices[focus] : ''}) AS archive
    FROM audit_ledger WHERE ${filtersForUser.where}`).get(...params);
  const total = stats[focus || 'total'];
  const canExport = !stats.archive || permissions.has('archive:export');
  if (exportLimit && !canExport) throw new DomainError('تصدير هذه النتائج يتطلب صلاحية تصدير الأرشيف. حدّد قسمًا آخر.', 403);
  if (exportLimit && total > exportLimit) {
    throw new DomainError(`النتائج تتجاوز ${exportLimit} عملية. حدّد فترة أقصر أو قسماً معينًا للتصدير.`);
  }
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(pages, integer(query, 'page', 1, 99999999));
  const extra = exportLimit ? ', device, address, changes' : ', json_array_length(changes) AS field_count';
  const rows = db.prepare(`SELECT ${columns}${extra} FROM audit_ledger WHERE ${where}
    ORDER BY occurred_at ${order}, id ${order} LIMIT ? OFFSET ?`)
    .all(...params, exportLimit || pageSize, exportLimit ? 0 : (page - 1) * pageSize).map(present);
  if (exportLimit) return rows;
  const actors = db.prepare(`SELECT DISTINCT actor FROM audit_ledger WHERE ${scope.where} ORDER BY actor COLLATE NOCASE`)
    .all(...scope.allowed).map(({ actor }) => actor);
  const available = db.prepare(`SELECT DISTINCT action FROM audit_ledger WHERE ${scope.where}`)
    .all(...scope.allowed).map(({ action }) => action);
  return { rows, total, stats, today, page, pages, pageSize, canExport,
    options: { actors, outcomes, categories,
      actions: Object.fromEntries(Object.entries(actions).filter(([key]) => available.includes(key))),
      sections: Object.fromEntries(scope.allowed.map((key) => [key, sections[key]])) } };
}
