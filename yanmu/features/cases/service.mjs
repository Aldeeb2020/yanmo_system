import { randomUUID } from 'node:crypto';
import { input, requireBody, validation } from '../../shared/input.mjs';
import { DomainError, expiryStatus, normalizeDigits, riyadhDay } from '../../shared/domain.mjs';
import { CASE_STATUSES } from './statuses.mjs';

const priorities = ['low', 'normal', 'high', 'urgent'];
const stageStatuses = ['pending', 'in_progress', 'blocked', 'completed'];
const workflowStatuses = CASE_STATUSES.map(([key]) => key);
const listStatuses = ['all', 'open', 'overdue', 'archived', ...workflowStatuses];
const caseFields = ['title', 'reference', 'category', 'company_id', 'owner', 'department', 'description', 'priority', 'due_date',
  'archived', 'workflow_status'];
const stageFields = ['title', 'assignee', 'description', 'notes', 'due_date', 'status', 'started_at', 'completed_at'];
const openCase = "status NOT IN ('archived', 'processed', 'completed', 'stopped_by_management', 'unable_to_complete', 'agency_rejected', 'cancelled')";
const caseOverview = `SELECT o.*, CASE WHEN ${openCase} AND (
  o.due_date < ? OR EXISTS (
    SELECT 1 FROM case_stages s WHERE s.case_id = o.id AND s.status <> 'completed' AND s.due_date < ?
  )) THEN 1 ELSE 0 END AS overdue FROM case_overview o`;

function requirePermission(user, mode) {
  const permissions = new Set(user?.permissions);
  if (!user?.id || !permissions.has('cases:view') || (mode === 'edit' && !permissions.has('cases:edit'))) {
    throw new DomainError('ليست لديك صلاحية لهذا الإجراء.', 403);
  }
  const admin = permissions.has('users:admin');
  if (mode === 'assign' && !admin) throw new DomainError('نقل المعاملات متاح لإدارة النظام فقط.', 403);
  return admin;
}

function caseScope(user, admin, creatorId) {
  const filters = [];
  const values = [];
  if (!admin) {
    filters.push('o.assignee_user_id = ?');
    values.push(user.id);
  }
  if (creatorId && creatorId !== 'all') {
    filters.push('o.creator_user_id = ?');
    values.push(creatorId);
  }
  return { filters, values };
}

function where(filters) {
  return filters.length ? ` WHERE ${filters.join(' AND ')}` : '';
}

function requireOpen(record) {
  if (record.archived) throw new DomainError('أعد فتح المعاملة المؤرشفة قبل تعديلها.', 409);
}

function readDate(read, errors) {
  const date = read('due_date', { max: 10, digits: true });
  if (date && expiryStatus(date).state === 'missing') errors.due_date = 'أدخل تاريخًا صحيحًا.';
  return date;
}

function readCase(payload, prior, db) {
  requireBody(payload);
  const errors = {};
  const read = input(payload, prior, errors);
  const archived = Object.hasOwn(payload, 'archived') ? payload.archived : Boolean(prior?.archived);
  if (typeof archived !== 'boolean') errors.archived = 'اختر حالة أرشفة صحيحة.';
  const workflowStatus = Object.hasOwn(payload, 'status') ? payload.status : prior?.workflow_status ?? null;
  if (workflowStatus !== null && !workflowStatuses.includes(workflowStatus)) errors.status = 'اختر حالة معاملة صحيحة.';
  const record = {
    title: read('title', { required: true, max: 200 }),
    reference: read('reference', { max: 120, digits: true }),
    category: read('category', { max: 100 }),
    company_id: read('company_id', { max: 100 }),
    owner: read('owner', { max: 150 }),
    department: read('department', { max: 150 }),
    description: read('description', { max: 4000 }),
    priority: prior || Object.hasOwn(payload, 'priority') ? read('priority', { required: true, options: priorities }) : 'normal',
    due_date: readDate(read, errors),
    archived: Number(archived),
    workflow_status: workflowStatus,
  };
  if (record.company_id && !db.prepare("SELECT 1 FROM owners WHERE id = ? AND type = 'company'").get(record.company_id)) {
    errors.company_id = 'اختر شركة من سجل الشركات.';
  }
  if (Object.keys(errors).length) throw validation(errors);
  return record;
}

function readStage(payload, prior, now) {
  requireBody(payload);
  const errors = {};
  const read = input(payload, prior, errors);
  const status = prior || Object.hasOwn(payload, 'status') ? read('status', { required: true, options: stageStatuses }) : 'pending';
  const record = {
    title: read('title', { required: true, max: 200 }),
    assignee: read('assignee', { max: 150 }),
    description: read('description', { max: 4000 }),
    notes: read('notes', { max: 4000 }),
    due_date: readDate(read, errors),
    status,
    started_at: status === 'pending' ? null : prior?.started_at ?? now,
    completed_at: status === 'completed' ? prior?.completed_at ?? now : null,
  };
  if (Object.keys(errors).length) throw validation(errors);
  return record;
}

function updateRecord(db, table, record, changed, id) {
  db.prepare(`UPDATE ${table} SET ${changed.map((field) => `${field} = ?`).join(', ')} WHERE id = ?`)
    .run(...changed.map((field) => record[field]), id);
}

function presentCase(row) {
  return { ...row, archived: Boolean(row.archived), overdue: Boolean(row.overdue) };
}

function pageValue(value, fallback, maximum) {
  return /^\d+$/.test(value ?? '') ? Math.min(Number(value), maximum) : fallback;
}

export class Cases {
  constructor(store, caseFiles) {
    this.store = store;
    this.db = store.db;
    this.caseFiles = caseFiles;
  }

  companies(user) {
    requirePermission(user, 'view');
    return this.db.prepare("SELECT id, name FROM owners WHERE type = 'company' ORDER BY name, id").all();
  }

  options(user) {
    const admin = requirePermission(user, 'view');
    if (!admin) return { statuses: CASE_STATUSES, creators: [], assignees: [] };
    const creators = this.db.prepare(`SELECT authors.id, coalesce(u.name, authors.login) AS name, coalesce(u.login, authors.login) AS login
      FROM (SELECT creator_user_id AS id, max(creator_login) AS login FROM cases
        WHERE creator_user_id IS NOT NULL GROUP BY creator_user_id) authors
      LEFT JOIN users u ON u.id = authors.id ORDER BY name, login, authors.id`).all();
    const assignees = this.db.prepare(`SELECT id, name, login FROM users
      WHERE active = 1 AND EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'cases:view')
      ORDER BY name, login, id`).all();
    return { statuses: CASE_STATUSES, creators, assignees };
  }

  list(query, user) {
    const admin = requirePermission(user, 'view');
    if (query instanceof URLSearchParams) query = Object.fromEntries(query);
    if (!admin && Object.hasOwn(query, 'creator_id')) throw new DomainError('فلترة المعاملات حسب المنشئ متاحة لإدارة النظام.', 403);
    const { status = 'all', priority, company_id: companyId, creator_id: creatorId } = query;
    const term = normalizeDigits(String(query.q ?? '').trim()).toLowerCase();
    if (status && !listStatuses.includes(status)) throw validation({ status: 'اختر حالة صحيحة.' });
    if (priority && priority !== 'all' && !priorities.includes(priority)) throw validation({ priority: 'اختر أولوية صحيحة.' });
    if (term.length > 160) throw validation({ q: 'الحد الأقصى للبحث 160 حرفًا.' });
    const scope = caseScope(user, admin, creatorId);
    const conditions = [...scope.filters];
    const bindings = [...scope.values];
    if (status === 'open') conditions.push(openCase);
    else if (status === 'overdue') conditions.push('overdue = 1');
    else if (status && status !== 'all') {
      conditions.push('status = ?');
      bindings.push(status);
    }
    if (priority && priority !== 'all') {
      conditions.push('priority = ?');
      bindings.push(priority);
    }
    if (companyId && companyId !== 'all') {
      conditions.push('company_id = ?');
      bindings.push(companyId);
    }
    if (term) {
      conditions.push(`(instr(yanmu_search_text(concat_ws(' ', o.title, o.reference, o.category, o.company_name,
        o.owner, o.department, o.description, o.creator_name, o.assignee_name)), ?) > 0 OR EXISTS (
          SELECT 1 FROM case_stages s LEFT JOIN case_files f ON f.stage_id = s.id WHERE s.case_id = o.id
          AND instr(yanmu_search_text(concat_ws(' ', s.title, s.assignee, s.description, s.notes, f.title, f.filename, f.original_filename)), ?) > 0
        ))`);
      bindings.push(term, term);
    }
    const today = riyadhDay();
    const from = `FROM (${caseOverview}) o${where(conditions)}`;
    const limit = Math.max(1, pageValue(query.limit, 20, 100));
    const offset = pageValue(query.offset, 0, 1_000_000);
    const { total } = this.db.prepare(`SELECT count(*) AS total ${from}`).get(today, today, ...bindings);
    const cases = this.db.prepare(`SELECT o.* ${from} ORDER BY updated_at DESC, id LIMIT ? OFFSET ?`)
      .all(today, today, ...bindings, limit, offset).map(presentCase);
    const summary = this.db.prepare(`SELECT count(*) AS total,
      count(*) FILTER (WHERE ${openCase}) AS open,
      count(*) FILTER (WHERE status = 'pending') AS pending,
      count(*) FILTER (WHERE status = 'in_progress') AS in_progress,
      count(*) FILTER (WHERE status = 'blocked') AS blocked,
      count(*) FILTER (WHERE status = 'completed') AS completed,
      count(*) FILTER (WHERE status = 'archived') AS archived,
      count(*) FILTER (WHERE overdue = 1) AS overdue
      FROM (${caseOverview}) o${where(scope.filters)}`).get(today, today, ...scope.values);
    return { cases, summary, total, has_more: offset + cases.length < total };
  }

  get(id, user) {
    const admin = requirePermission(user, 'view');
    const today = riyadhDay();
    const scope = caseScope(user, admin);
    const record = this.db.prepare(`${caseOverview}${where(['o.id = ?', ...scope.filters])}`).get(today, today, id, ...scope.values);
    if (!record) throw new DomainError('المعاملة غير موجودة.', 404);
    const stages = this.db.prepare(`SELECT * FROM case_stages WHERE case_id = ? ORDER BY position`).all(id)
      .map((stage) => ({
        ...stage,
        overdue: Boolean(!record.archived && stage.status !== 'completed' && stage.due_date && stage.due_date < today),
        files: this.caseFiles.list(stage.id),
      }));
    const history = this.db.prepare(`SELECT id, event, stage_id, stage_title, file_title, actor, occurred_at, details
      FROM case_events WHERE case_id = ? ORDER BY id DESC`).all(id)
      .map((entry) => ({ ...entry, details: JSON.parse(entry.details) }));
    return { ...presentCase(record), stages, history };
  }

  caseRecord(id, user, mode = 'view') {
    const admin = requirePermission(user, 'view');
    const scope = caseScope(user, admin);
    const record = this.db.prepare(`SELECT o.* FROM cases o${where(['o.id = ?', ...scope.filters])}`).get(id, ...scope.values);
    if (!record) throw new DomainError('المعاملة غير موجودة.', 404);
    if (mode !== 'view') requirePermission(user, mode);
    return record;
  }

  authorizeEdit(id, user) {
    if (id) return this.caseRecord(id, user, 'edit');
    requirePermission(user, 'edit');
    return null;
  }

  stageRecord(caseId, stageId) {
    const stage = this.db.prepare('SELECT * FROM case_stages WHERE case_id = ? AND id = ?').get(caseId, stageId);
    if (!stage) throw new DomainError('المرحلة غير موجودة في هذه المعاملة.', 404);
    return stage;
  }

  fileRecord(stageId, fileId) {
    const file = this.db.prepare('SELECT id, title FROM case_files WHERE stage_id = ? AND id = ?').get(stageId, fileId);
    if (!file) throw new DomainError('المرفق غير موجود في هذه المرحلة.', 404);
    return file;
  }

  detailForEdit(id, user, changedId) {
    const result = this.get(id, user);
    return changedId ? { ...result, changed_id: changedId } : result;
  }

  save(payload, user, id = null) {
    const saved = this.store.transaction(() => {
      const prior = this.authorizeEdit(id, user);
      const record = readCase(payload, prior, this.db);
      const now = new Date().toISOString();
      if (!prior) {
        id = randomUUID();
        const columns = ['id', ...caseFields, 'creator_user_id', 'creator_login', 'assignee_user_id', 'assignee_login',
          'created_at', 'updated_at'];
        this.db.prepare(`INSERT INTO cases (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
          .run(id, ...caseFields.map((field) => record[field]), user.id, user.login, user.id, user.login, now, now);
        this.audit(id, 'case_created', user.login, now);
      } else {
        const changed = caseFields.filter((field) => prior[field] !== record[field]);
        if (prior.archived && record.archived && changed.length) requireOpen(prior);
        if (changed.length) {
          updateRecord(this.db, 'cases', { ...record, updated_at: now }, [...changed, 'updated_at'], id);
          if (changed.includes('title')) this.caseFiles.syncCase({ id, title: record.title });
          if (changed.includes('archived')) this.audit(id, record.archived ? 'case_archived' : 'case_reopened', user.login, now);
          if (changed.includes('workflow_status')) {
            this.audit(id, 'case_status_changed', user.login, now, { details: { from: prior.workflow_status, to: record.workflow_status } });
          }
          const fields = changed.filter((field) => field !== 'archived' && field !== 'workflow_status');
          if (fields.length) this.audit(id, 'case_updated', user.login, now, { details: { fields } });
        }
      }
      return this.detailForEdit(id, user);
    });
    this.caseFiles.flushDeletions();
    return saved;
  }

  transfer(id, payload, user) {
    requirePermission(user, 'assign');
    requireBody(payload);
    return this.store.transaction(() => {
      const record = this.caseRecord(id, user);
      const errors = {};
      const recipientId = input(payload, null, errors)('user_id', { required: true, max: 100 });
      if (Object.keys(errors).length) throw validation(errors);
      const recipient = this.db.prepare(`SELECT id, login, name FROM users WHERE id = ? AND active = 1
        AND EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value = 'cases:view')`).get(recipientId);
      if (!recipient) throw validation({ user_id: 'اختر مستخدمًا مفعّلًا لديه صلاحية عرض المعاملات.' });
      if (recipient.id !== record.assignee_user_id) {
        const previous = this.db.prepare('SELECT login, name FROM users WHERE id = ?').get(record.assignee_user_id);
        const now = new Date().toISOString();
        this.db.prepare('UPDATE cases SET assignee_user_id = ?, assignee_login = ?, updated_at = ? WHERE id = ?')
          .run(recipient.id, recipient.login, now, id);
        this.audit(id, 'case_transferred', user.login, now, { details: {
          from_id: record.assignee_user_id, from_name: previous?.name ?? record.assignee_login,
          from_login: previous?.login ?? record.assignee_login,
          to_id: recipient.id, to_name: recipient.name, to_login: recipient.login,
        } });
      }
      return this.get(id, user);
    });
  }

  stageOrder(caseId) {
    return this.db.prepare('SELECT id, position FROM case_stages WHERE case_id = ? ORDER BY position').all(caseId);
  }

  reorderStages(caseId, stages) {
    if (!stages.length || stages.every((stage, index) => stage.position === index + 1)) return;
    const offset = stages.reduce((max, stage) => Math.max(max, stage.position), 0);
    this.db.prepare('UPDATE case_stages SET position = position + ? WHERE case_id = ?').run(offset, caseId);
    const write = this.db.prepare('UPDATE case_stages SET position = ? WHERE id = ?');
    stages.forEach(({ id }, index) => write.run(index + 1, id));
  }

  saveStage(caseId, payload, user, stageId = null) {
    const actor = user.login;
    const saved = this.store.transaction(() => {
      const parent = this.caseRecord(caseId, user, 'edit');
      requireOpen(parent);
      const prior = stageId ? this.stageRecord(caseId, stageId) : null;
      const now = new Date().toISOString();
      const record = readStage(payload, prior, now);
      const order = this.stageOrder(caseId);
      const position = Object.hasOwn(payload, 'position') ? payload.position : prior?.position ?? order.length + 1;
      const maximum = order.length + Number(!prior);
      if (!Number.isInteger(position) || position < 1 || position > maximum) {
        throw validation({ position: 'اختر موضعًا صالحًا في ترتيب المراحل.' });
      }
      const stage = { id: stageId ?? randomUUID(), title: record.title };
      let changed = false;
      if (!prior) {
        const columns = ['id', 'case_id', 'position', ...stageFields];
        this.db.prepare(`INSERT INTO case_stages (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
          .run(stage.id, caseId, maximum, ...stageFields.map((field) => record[field]));
        order.splice(position - 1, 0, { id: stage.id, position: maximum });
        this.reorderStages(caseId, order);
        this.audit(caseId, 'stage_created', actor, now, { stage, details: { position } });
        changed = true;
      } else {
        const fields = stageFields.filter((field) => prior[field] !== record[field]);
        if (fields.length) {
          updateRecord(this.db, 'case_stages', record, fields, stage.id);
          if (fields.includes('title')) this.caseFiles.syncStage(parent, stage);
          if (fields.includes('status')) {
            this.audit(caseId, 'stage_status_changed', actor, now, { stage, details: { from: prior.status, to: record.status } });
          }
          const editable = fields.filter((field) => !['status', 'started_at', 'completed_at'].includes(field));
          if (editable.length) this.audit(caseId, 'stage_updated', actor, now, { stage, details: { fields: editable } });
          changed = true;
        }
        if (position !== prior.position) {
          const [moved] = order.splice(prior.position - 1, 1);
          order.splice(position - 1, 0, moved);
          this.reorderStages(caseId, order);
          this.audit(caseId, 'stage_moved', actor, now, { stage, details: { from: prior.position, to: position } });
          changed = true;
        }
      }
      if (changed) this.touch(caseId, now);
      return this.detailForEdit(caseId, user, stage.id);
    });
    this.caseFiles.flushDeletions();
    return saved;
  }

  deleteStage(caseId, stageId, user) {
    return this.store.transaction(() => {
      requireOpen(this.caseRecord(caseId, user, 'edit'));
      const stage = this.stageRecord(caseId, stageId);
      if (this.db.prepare('SELECT 1 FROM case_files WHERE stage_id = ?').get(stageId)) {
        throw new DomainError('أزل مرفقات المرحلة قبل حذفها.', 409);
      }
      this.db.prepare('DELETE FROM case_stages WHERE id = ?').run(stageId);
      this.reorderStages(caseId, this.stageOrder(caseId));
      const now = new Date().toISOString();
      this.audit(caseId, 'stage_deleted', user.login, now, { stage, details: { position: stage.position } });
      this.touch(caseId, now);
      return this.detailForEdit(caseId, user);
    });
  }

  saveFile(caseId, stageId, payload, user, fileId = null) {
    const actor = user.login;
    const saved = this.store.transaction(() => {
      const parent = this.caseRecord(caseId, user, 'edit');
      requireOpen(parent);
      const stage = this.stageRecord(caseId, stageId);
      const prior = fileId ? this.fileRecord(stageId, fileId) : null;
      requireBody(payload);
      const errors = {};
      const title = input(payload, prior, errors)('title', { required: Boolean(prior), max: 200 });
      if (prior && payload.file != null) errors.file = 'ارفع المرفق كمستند جديد للاحتفاظ بالملف السابق.';
      if (Object.keys(errors).length) throw validation(errors);
      const now = new Date().toISOString();
      if (!prior) {
        const file = this.caseFiles.attach(parent, stage, { title, file: payload.file }, actor);
        fileId = file.id;
        this.audit(caseId, 'file_added', actor, now, { stage, fileTitle: file.title });
        this.touch(caseId, now);
      } else if (title !== prior.title) {
        this.caseFiles.rename(parent, stage, fileId, title);
        this.audit(caseId, 'file_renamed', actor, now, { stage, fileTitle: title, details: { from: prior.title, to: title } });
        this.touch(caseId, now);
      }
      return this.detailForEdit(caseId, user, fileId);
    });
    this.caseFiles.flushDeletions();
    return saved;
  }

  deleteFile(caseId, stageId, fileId, user) {
    const saved = this.store.transaction(() => {
      requireOpen(this.caseRecord(caseId, user, 'edit'));
      const stage = this.stageRecord(caseId, stageId);
      const file = this.fileRecord(stageId, fileId);
      const now = new Date().toISOString();
      this.caseFiles.remove(stageId, fileId);
      this.audit(caseId, 'file_deleted', user.login, now, { stage, fileTitle: file.title });
      this.touch(caseId, now);
      return this.detailForEdit(caseId, user);
    });
    this.caseFiles.flushDeletions();
    return saved;
  }

  download(caseId, stageId, fileId, user) {
    this.caseRecord(caseId, user);
    this.stageRecord(caseId, stageId);
    return this.caseFiles.download(stageId, fileId);
  }

  touch(caseId, now) {
    this.db.prepare('UPDATE cases SET updated_at = ? WHERE id = ?').run(now, caseId);
  }

  audit(caseId, event, actor, occurredAt, { stage, fileTitle = null, details = {} } = {}) {
    this.db.prepare(`INSERT INTO case_events (case_id, event, stage_id, stage_title, file_title, actor, occurred_at, details)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(caseId, event, stage?.id ?? null, stage?.title ?? null, fileTitle, actor, occurredAt, JSON.stringify(details));
  }
}
