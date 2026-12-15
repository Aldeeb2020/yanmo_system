import { assetOwnerNameSql, assetOwnershipSource } from '../assets/service.mjs';
import { matchesDocument } from '../archive/documents.mjs';
import { archiveCode } from '../archive/register.mjs';
import { actions as auditActions, sections as auditSections, visibleSection } from '../audit/catalog.mjs';
import { CASE_STATUSES } from '../cases/statuses.mjs';
import { deadlineStatus } from '../documents/input.mjs';
import { documentCategoryLabels } from '../documents/categories.mjs';
import { formatHijri } from '../../shared/calendars.mjs';
import { DomainError, expiryStatus, mobileNumber, normalizeSearch, riyadhDay } from '../../shared/domain.mjs';

const documentPermissions = {
  assets: ['assets:view'],
  owners: ['owners:view', 'company_docs:view'],
  cars: ['cars:view', 'record_docs:view'],
  people: ['people:view', 'record_docs:view', 'sensitive:view'],
};
const labels = {
  audit_action: auditActions, audit_section: auditSections,
  category: documentCategoryLabels,
  type: { saudi: 'سعودي', expat: 'غير سعودي', land: 'أرض', building: 'مبنى', unit: 'وحدة' },
  state: { active: 'نشط', sold: 'مباع', archived: 'مؤرشف' },
  case_state: { ...Object.fromEntries(CASE_STATUSES), archived: 'مؤرشفة' },
  case_stage_state: { pending: 'بانتظار البدء', in_progress: 'قيد التنفيذ', blocked: 'متعثرة', completed: 'مكتملة' },
  utility_service: { water: 'المياه', electricity: 'الكهرباء', internet: 'الإنترنت' },
  event: { create: 'إضافة سجل', update: 'تعديل سجل', delete: 'حذف سجل', import: 'استيراد حضور', restore: 'استرجاع سجل', archive_import: 'استيراد الأرشيف' },
  kind: {
    archive: 'الأرشيف', archive_files: 'ملف أرشيف', archive_documents: 'مستند أرشيف',
    cars: 'السيارات', owners: 'الشركات', people: 'الأفراد', assets: 'الأصول العقارية',
    users: 'الحسابات', asset_documents: 'مستندات العقارات', company_documents: 'وثائق الشركات',
    record_documents: 'مستندات السيارات والأفراد', attachments: 'المرفقات', attendance: 'الحضور والرواتب',
    attendance_employees: 'ملف حضور موظف', attendance_terms: 'شروط الراتب والدوام',
    attendance_days: 'سجل حضور يومي', attendance_company_settings: 'إعدادات حضور الشركة',
  },
};
const auditDate = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Riyadh',
});
const sensitiveFields = { doc_number: 'sensitive:view' };
const carOwner = 'coalesce(p.name, o.name)';
const driver = 'coalesce(driver.name, c.driver_label)';
const personExpiry = "CASE p.type WHEN 'saudi' THEN p.national_id_expiry WHEN 'expat' THEN p.residency_expiry END";
const auditKind = "json_extract(e.value, '$.kind')";
const auditActor = "json_extract(e.value, '$.actor')";
const auditEvent = "json_extract(e.value, '$.event_type')";
const auditKey = `${auditKind} || '-' || json_extract(e.value, '$.id')`;
const caseStateLabel = "yanmu_search_label('case_state', c.status)";
const archivedCaseWorkflowLabel = `CASE WHEN c.archived = 1
  THEN yanmu_search_label('case_state', coalesce(c.workflow_status, c.derived_status)) END`;

function label(group, value) {
  return Object.hasOwn(labels[group], value) ? labels[group][value] : value;
}

function documentSource(kind, table, parent, foreignKey, date) {
  const scope = table === 'record_documents' ? `d.kind = '${kind}'` : '';
  const fileNames = `(SELECT group_concat(concat_ws(' ', f.filename, f.original_filename), ' ')
    FROM record_files f WHERE f.kind = '${kind}' AND f.document_id = d.id AND f.record_id = p.id)`;
  return {
    section: 'documents', kind, permissions: documentPermissions[kind],
    from: `${table} d JOIN ${parent} p ON p.id = d.${foreignKey}`,
    scope, id: 'd.id', title: 'd.name', subtitle: 'p.name', parent: 'p.id',
    details: ["yanmu_search_label('category', d.category)", 'd.reference_number', 'd.authority', `d.${date}`, 'd.archived'],
    fields: {
      name: ['d.name'], reference_number: ['d.reference_number'], authority: ['d.authority'],
      record: ['p.name'], filename: [fileNames],
    },
    additionalFields: ['d.category', "yanmu_search_label('category', d.category)"],
    filters: { status: `yanmu_search_due(d.archived, d.${date}, request.today)` },
  };
}

const sources = [
  {
    section: 'cars', permissions: ['cars:view'],
    from: `cars c JOIN owners o ON o.id = c.owner_id LEFT JOIN people p ON p.id = o.person_id
      LEFT JOIN people driver ON driver.id = c.driver_id`,
    id: 'c.id', title: 'c.name', subtitle: 'c.model',
    details: ['c.plate', carOwner, driver],
    fields: {
      name: ['c.name'], plate: ['c.plate'], model: ['c.model'], serial: ['c.serial'],
      vin: ['c.vin'], owner: [carOwner], driver: [driver],
    },
    filters: {
      owner_type: 'o.type',
      insurance_status: 'yanmu_search_due(0, c.insurance_expiry, request.today)',
      inspection_status: 'yanmu_search_due(0, c.inspection_expiry, request.today)',
      registration_status: 'yanmu_search_due(0, c.registration_expiry, request.today)',
    },
  },
  {
    section: 'owners', permissions: ['owners:view'], from: 'owners o',
    scope: "o.type = 'company'", id: 'o.id', title: 'o.name', subtitle: 'o.activity',
    details: ['o.city', 'o.cr_number', 'o.unified_number'],
    fields: {
      name: ['o.name'], cr_number: ['o.cr_number'], unified_number: ['o.unified_number'],
      city: ['o.city'], activity: ['o.activity'],
    },
    additionalFields: ['o.address', 'o.phone', 'o.email'],
  },
  {
    section: 'people', permissions: ['people:view'], from: 'people p',
    id: 'p.id', title: 'p.name', subtitle: "yanmu_search_label('type', p.type)",
    details: ['p.mobile', 'p.email', 'p.type', personExpiry],
    fields: { name: ['p.name'], mobile: ['p.mobile'], email: ['p.email'], doc_number: ['p.doc_number'] },
    filters: {
      type: 'p.type',
      residency_status: "CASE WHEN p.type = 'expat' THEN yanmu_search_due(0, p.residency_expiry, request.today) END",
      national_id_status: "CASE WHEN p.type = 'saudi' THEN yanmu_search_due(0, p.national_id_expiry, request.today) END",
      identity_status: `CASE WHEN p.type IN ('saudi', 'expat') THEN yanmu_search_due(0, ${personExpiry}, request.today) END`,
    },
  },
  {
    section: 'assets', permissions: ['assets:view'], from: assetOwnershipSource,
    id: 'a.id', title: 'a.name', subtitle: assetOwnerNameSql,
    details: ["nullif(concat_ws('، ', a.city, a.district), '')", "yanmu_search_label('type', a.property_type)",
      "yanmu_search_label('state', a.state)", 'a.deed_number'],
    fields: {
      name: ['a.name'], company: [`CASE WHEN a.owner_type = 'company' THEN ${assetOwnerNameSql} END`], owner: [assetOwnerNameSql],
      location: ['a.city', 'a.district', 'a.address'], deed_number: ['a.deed_number'],
      registry_number: ['a.registry_number'], parcel_number: ['a.parcel_number'], plan_number: ['a.plan_number'],
    },
    filters: {
      owner_type: 'a.owner_type', owner_company_id: 'a.owner_company_id', owner_person_id: 'a.owner_person_id',
      company_id: 'a.owner_company_id', property_type: 'a.property_type', state: 'a.state',
    },
  },
  {
    section: 'cases', permissions: ['cases:view'], from: 'case_overview c',
    id: 'c.id', title: 'c.title', subtitle: 'c.company_name',
    details: ['c.reference', caseStateLabel, archivedCaseWorkflowLabel, 'c.current_stage_title', 'c.due_date'],
    fields: {
      name: ['c.title'], reference_number: ['c.reference'], company: ['c.company_name'],
      owner: ['c.assignee_name', 'c.owner'], department: ['c.department'],
    },
    additionalFields: ['c.category', 'c.description', 'c.status', caseStateLabel, archivedCaseWorkflowLabel],
    filters: { company_id: 'c.company_id', status: 'c.status', priority: 'c.priority' },
  },
  {
    section: 'cases', kind: 'stage', permissions: ['cases:view'],
    from: 'case_stages s JOIN case_overview c ON c.id = s.case_id',
    id: 's.id', title: 's.title', subtitle: 'c.title', parent: 'c.id',
    details: ['s.assignee', "yanmu_search_label('case_stage_state', s.status)", 's.due_date'],
    fields: {
      stage: ['s.title'], assignee: ['s.assignee'],
      filename: ["(SELECT group_concat(concat_ws(' ', f.title, f.filename, f.original_filename), ' ') FROM case_files f WHERE f.stage_id = s.id)"],
    },
    additionalFields: ['s.description', 's.notes', 's.status', "yanmu_search_label('case_stage_state', s.status)"],
    filters: { company_id: 'c.company_id', status: 'c.status', priority: 'c.priority' },
  },
  {
    section: 'utilities', permissions: ['utilities:view'], from: 'utility_overview u',
    id: 'u.id', title: 'u.meter_number', subtitle: 'u.asset_name',
    details: ["yanmu_search_label('utility_service', u.service)", 'u.current_account_number', 'u.company_name', 'u.provider'],
    fields: {
      meter_number: ['u.meter_number'], facility: ['u.asset_name'], company: ['u.company_name'], provider: ['u.provider'],
      account_number: ["(SELECT group_concat(h.account_number, ' ') FROM utility_accounts h WHERE h.service_id = u.id)"],
    },
    additionalFields: ["yanmu_search_label('utility_service', u.service)", 'u.notes'],
    filters: { service: 'u.service', asset_id: 'u.asset_id' },
  },
  {
    section: 'archive', permissions: ['archive:view'], from: 'archive_files af',
    id: 'af.id', title: "coalesce(nullif(trim(af.name), ''), 'بلا بيان')", subtitle: 'af.code',
    details: ["'دولاب ' || af.cabinet_no", "'ملف ' || af.file_no", 'af.notes', 'af.extra_notes'],
    fields: {
      name: ['af.name'], code: ['af.code', 'af.source_code'], notes: ['af.notes', 'af.extra_notes'],
      cabinet_no: ['af.cabinet_no'], file_no: ['af.file_no'],
    },
  },
  documentSource('assets', 'asset_documents', 'assets', 'asset_id', 'expiry_date'),
  documentSource('owners', 'company_documents', 'owners', 'company_id', 'due_date'),
  documentSource('cars', 'record_documents', 'cars', 'record_id', 'due_date'),
  documentSource('people', 'record_documents', 'people', 'record_id', 'due_date'),
  {
    section: 'attendance', permissions: ['owners:view', 'attendance:view'],
    from: "attendance_employees e JOIN people p ON p.id = e.person_id JOIN owners o ON o.id = e.company_id AND o.type = 'company'",
    id: 'p.id', title: 'p.name', subtitle: 'o.name', parent: 'o.id',
    details: ["'رقم الموظف ' || e.employee_code"],
    fields: { name: ['p.name'], employee_code: ['e.employee_code'], company: ['o.name'] },
    filters: { company_id: 'o.id' },
  },
  {
    section: 'users', permissions: ['users:admin'], from: 'users u',
    id: 'u.id', title: 'u.name', subtitle: 'u.login',
    details: ["CASE u.active WHEN 1 THEN 'نشط' ELSE 'معطّل' END"],
    fields: { name: ['u.name'], login: ['u.login'] },
    filters: { active: 'CAST(u.active AS TEXT)' },
  },
  {
    section: 'audit', permissions: ['users:admin'], from: 'json_each(?) e',
    id: auditKey, title: `yanmu_search_label('event', ${auditEvent})`,
    subtitle: `yanmu_search_label('kind', ${auditKind})`,
    details: [auditActor], sortDate: "json_extract(e.value, '$.occurred_at')",
    fields: { actor: [auditActor], kind: [auditKind, `yanmu_search_label('kind', ${auditKind})`] },
    additionalFields: [auditEvent, `yanmu_search_label('event', ${auditEvent})`],
    filters: { event_type: auditEvent },
  },
  {
    section: 'trash', permissions: ['users:admin'], from: 'trash_entries t',
    id: 't.id', title: 't.title', subtitle: "yanmu_search_label('kind', t.kind)",
    details: ['t.actor'], sortDate: 't.deleted_at',
    fields: { title: ['t.title'], actor: ['t.actor'], kind: ['t.kind', "yanmu_search_label('kind', t.kind)"] },
    filters: { kind: 't.kind' },
  },
];
const sections = new Set(sources.map(({ section }) => section));
const canRead = (source, permissions) => source.permissions.every((permission) => permissions.has(permission));
const canSearchField = (field, permissions) =>
  !Object.hasOwn(sensitiveFields, field) || permissions.has(sensitiveFields[field]);

function ledgerSource(permissions, params) {
  const allowed = Object.keys(auditSections).filter((key) => visibleSection(key, permissions));
  params.push(...allowed);
  return {
    section: 'audit', from: 'audit_ledger e', scope: `e.section IN (${allowed.map(() => '?').join(',')})`,
    id: 'CAST(e.id AS TEXT)', title: "yanmu_search_label('audit_action', e.action)",
    subtitle: "concat_ws(' · ', yanmu_search_label('audit_section', e.section), e.title)",
    details: ['e.actor', 'e.detail'], sortDate: "strftime('%Y-%m-%dT%H:%M:%fZ', e.occurred_at/1000.0, 'unixepoch')",
    fields: { actor: ['e.actor', 'e.actor_name'], kind: ['e.section', "yanmu_search_label('audit_section', e.section)"] },
    additionalFields: ['e.title', 'e.detail', 'e.action', "yanmu_search_label('audit_action', e.action)"],
    filters: { event_type: 'e.action' },
  };
}

function select(source, query, permissions, term, field, params, caseAssignee) {
  const { section, kind, from, scope, id, title, subtitle, details, parent, sortDate, fields, additionalFields, filters } = source;
  const conditions = scope ? [scope] : [];
  if (section === 'trash' && !permissions.has('archive:view')) conditions.push("t.kind NOT IN ('archive_files','archive_documents')");
  if (section === 'cases' && caseAssignee !== undefined) {
    conditions.push('c.assignee_user_id = ?');
    params.push(caseAssignee);
  }
  let score = '0';
  if (term) {
    const columns = field ? fields[field] : [
      ...Object.entries(fields).filter(([key]) => canSearchField(key, permissions)).flatMap(([, values]) => values),
      ...(additionalFields ?? []),
    ];
    const text = `yanmu_search_normalized(concat_ws(' ', ${columns.join(', ')}))`;
    let matches = `NOT EXISTS (
      SELECT 1 FROM json_each(request.words) WHERE instr(${text}, value) = 0
    )`;
    const mobile = section === 'people' && (!field || field === 'mobile') && mobileNumber(term);
    if (mobile) {
      matches = `(${matches} OR p.mobile = ?)`;
      params.push(mobile);
    }
    if (section === 'archive') {
      const code = archiveCode(term);
      if (code && (!field || field === 'code')) {
        matches = '(af.code = ? OR yanmu_search_normalized(af.source_code) IN (?, request.term))';
        params.push(code, code);
        if (!field) matches = `(${matches} OR EXISTS (SELECT 1 FROM archive_documents d
          WHERE d.archive_id=af.id AND yanmu_search_normalized(d.reference_number)=request.term))`;
      } else if (!field) {
        matches = `NOT EXISTS (SELECT 1 FROM json_each(request.words) t WHERE instr(${text},t.value)=0
          AND NOT EXISTS (SELECT 1 FROM archive_documents d WHERE d.archive_id=af.id AND ${matchesDocument('d','t.value')}))`;
      } else if (field === 'cabinet_no' || field === 'file_no') {
        matches = fields[field][0] + ' = request.term';
      }
    }
    conditions.push(matches);
    const normalizedTitle = `yanmu_search_normalized(${title})`;
    score = `CASE
      WHEN ${normalizedTitle} = request.term THEN 0
      WHEN instr(${normalizedTitle}, request.term) = 1 THEN 1
      WHEN instr(${normalizedTitle}, request.term) > 0 THEN 2
      ELSE 3
    END`;
  }
  for (const [key, expression] of Object.entries(filters ?? {})) {
    const value = query.get(key);
    if (value) {
      conditions.push(`${expression} = ?`);
      params.push(value);
    }
  }
  return `SELECT ${id} AS id, '${section}' AS section, ${kind ? `'${kind}'` : 'NULL'} AS kind,
    ${title} AS title, ${subtitle} AS subtitle, json_array(${details.join(', ')}) AS details,
    ${parent ?? 'NULL'} AS parent_id, ${sortDate ?? 'NULL'} AS sort_date, ${score} AS score,
    ${[...sections].indexOf(section)} AS section_order
    FROM ${from} CROSS JOIN request${conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''}`;
}

function present(row, today) {
  const { id, section, kind, title, subtitle, parent_id: parent, sort_date: timestamp } = row;
  const key = encodeURIComponent(id);
  let href = `#${section}/${key}`;
  let details = JSON.parse(row.details);
  if (section === 'cases') details.push(formatHijri(details.at(-1)));
  if (section === 'people') {
    const [mobile, email, type, date] = details;
    const expiryLabel = type === 'saudi' ? 'انتهاء الهوية الوطنية' : 'انتهاء الإقامة';
    details = [mobile, email, date && `${expiryLabel} · ${date}`, formatHijri(date)];
  }
  if (section === 'documents') {
    href = `#${kind}/${encodeURIComponent(parent)}/documents/${key}`;
    const [category, reference, authority, date, archived] = details;
    const deadline = kind === 'assets' ? expiryStatus : deadlineStatus;
    details = [category, reference, authority, date, formatHijri(date), archived ? 'مؤرشف' : deadline(date, today).label];
  } else if (section === 'attendance') {
    href = `#attendance/${encodeURIComponent(parent)}/${key}`;
  } else if (section === 'cases' && kind === 'stage') {
    href = `#cases/${encodeURIComponent(parent)}/${key}`;
  } else if (timestamp) {
    const date = new Date(timestamp);
    if (Number.isFinite(+date)) details.push(auditDate.format(date));
  }
  return { id, section, title, subtitle, details: details.filter(Boolean), href };
}

function numberParam(query, key, defaults, min, max) {
  const value = query.get(key);
  return /^\d+$/.test(value ?? '') ? Math.min(max, Math.max(min, Number(value))) : defaults;
}

export class Search {
  constructor(db, auditFor) {
    this.db = db;
    this.auditFor = auditFor;
    db.function('yanmu_search_label', { deterministic: true }, label);
    db.function('yanmu_search_due', { deterministic: true },
      (archived, date, today) => archived ? 'archived' : expiryStatus(date, today).state);
  }

  list(query, permissions, actor) {
    const section = query.get('section') || 'all';
    const field = query.get('field') || '';
    const raw = query.get('q')?.trim() ?? '';
    if (section !== 'all' && !sections.has(section)) throw new DomainError('قسم البحث غير موجود.', 400);
    if (raw.length > 160) throw new DomainError('الحد الأقصى لعبارة البحث 160 حرفًا.', 400);
    if (!canSearchField(field, permissions)) throw new DomainError('ليست لديك صلاحية البحث بهذا الحقل.', 403);
    const term = normalizeSearch(raw);
    let available = sources.filter((source) => (section === 'all' || section === source.section) && canRead(source, permissions));
    if (section !== 'all' && !available.length) throw new DomainError('ليست لديك صلاحية البحث في هذا القسم.', 403);
    if (field) {
      available = available.filter(({ fields }) => Object.hasOwn(fields, field));
      if (!available.length) throw new DomainError('حقل البحث غير متاح لهذا القسم.', 400);
    }
    const documentKind = query.get('document_kind');
    if (documentKind && (section === 'documents' || section === 'all')) {
      if (!Object.hasOwn(documentPermissions, documentKind)) throw new DomainError('قسم المستند غير موجود.', 400);
      if (!documentPermissions[documentKind].every((permission) => permissions.has(permission))) {
        throw new DomainError('ليست لديك صلاحية البحث في مستندات هذا القسم.', 403);
      }
      available = available.filter((source) => source.section !== 'documents' || source.kind === documentKind);
    }
    if (!available.length) return { results: [], total: 0, has_more: false };

    const today = riyadhDay();
    const limit = numberParam(query, 'limit', 20, 1, 50);
    const offset = numberParam(query, 'offset', 0, 0, 1_000_000);
    const params = [term, JSON.stringify(term ? term.split(' ') : []), today];
    const actorId = typeof actor?.id === 'string' && actor.id ? actor.id : null;
    const caseAssignee = actorId && permissions.has('users:admin') ? undefined : actorId;
    const branches = available.map((source) => {
      if (source.section === 'audit') {
        if (this.auditFor) params.push(JSON.stringify(this.auditFor(permissions)));
        else source = ledgerSource(permissions, params);
      }
      return select(source, query, permissions, term, field, params, caseAssignee);
    });
    const order = 'score, section_order, sort_date DESC, title COLLATE NOCASE, kind, parent_id, id';
    const rows = this.db.prepare(`
      WITH request(term, words, today) AS (VALUES (?, ?, ?)),
      matches AS MATERIALIZED (${branches.join(' UNION ALL ')}),
      page AS (SELECT * FROM matches ORDER BY ${order} LIMIT ? OFFSET ?)
      SELECT totals.total, page.* FROM (SELECT count(*) AS total FROM matches) totals
      LEFT JOIN page ON 1 = 1 ORDER BY ${order}
    `).all(...params, limit, offset);
    const total = rows[0].total;
    const results = rows.filter(({ id }) => id != null).map((row) => present(row, today));
    return { results, total, has_more: offset + results.length < total };
  }
}
