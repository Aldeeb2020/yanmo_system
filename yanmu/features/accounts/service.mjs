import { createHash, pbkdf2, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DomainError } from '../../shared/domain.mjs';

export const PERMISSIONS = [
  'cars:view', 'cars:edit', 'people:view', 'people:edit',
  'owners:view', 'owners:edit', 'assets:view', 'assets:edit', 'company_docs:view',
  'company_docs:edit', 'record_docs:view', 'record_docs:edit', 'attendance:view', 'attendance:edit',
  'cases:view', 'cases:edit',
  'utilities:view', 'utilities:edit',
  'rentals:view', 'rentals:edit',
  'archive:view', 'archive:edit', 'archive:export', 'archive:delete',
  'sensitive:view', 'users:admin',
];
export const VIEWER_PERMISSIONS = ['cars:view', 'people:view', 'owners:view', 'assets:view'];
export const SESSION_SECONDS = 8 * 60 * 60;
const digest = promisify(pbkdf2);
const iterations = 600_000;
const now = () => Math.floor(Date.now() / 1000);
const tokenHash = (token) => createHash('sha256').update(token).digest('hex');
const normalizeLogin = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const demoPasswords = ['demo-admin', 'demo-viewer'];

async function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = await digest(password, salt, iterations, 32, 'sha256');
  return [iterations, salt, hash.toString('hex')].join('$');
}

async function passwordMatches(password, saved) {
  const [rounds, salt, hash] = (saved || [iterations, '0'.repeat(32), '0'.repeat(64)].join('$')).split('$');
  const actual = await digest(password, salt, Number(rounds), 32, 'sha256');
  return Boolean(saved) && timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}

function userFrom(row) {
  return {
    id: row.id, login: row.login, name: row.name,
    permissions: JSON.parse(row.permissions), active: Boolean(row.active),
  };
}

function accountValues(payload, current, demo = false) {
  const saved = current ? userFrom(current) : {};
  const login = normalizeLogin(payload.login ?? saved.login);
  const rawName = payload.name ?? saved.name ?? '';
  const name = typeof rawName === 'string' ? rawName.trim() : '';
  const password = payload.password ?? '';
  const permissions = payload.permissions ?? saved.permissions ?? [];
  const active = payload.active ?? saved.active ?? true;
  const fields = {};
  if (!/^[a-z0-9][a-z0-9_.-]{2,39}$/.test(login)) {
    fields.login = 'أدخل اسم مستخدم من 3 إلى 40 حرفًا إنجليزيًا أو رقمًا.';
  }
  if (!name || name.length > 100) fields.name = 'أدخل الاسم المعروض حتى 100 حرف.';
  const minimum = demo ? 8 : 12;
  if ((!current || password !== '') &&
      (typeof password !== 'string' || password.length < minimum || password.length > 128)) {
    fields.password = `أدخل كلمة مرور من ${minimum} إلى 128 حرفًا.`;
  }
  if (!Array.isArray(permissions) || permissions.some((value) => !PERMISSIONS.includes(value))) {
    fields.permissions = 'اختر صلاحيات معرّفة في النظام.';
  }
  if (typeof active !== 'boolean') fields.active = 'حدد حالة الحساب.';
  if (Object.keys(fields).length) throw new DomainError('راجع بيانات الحساب.', 400, fields);
  return { login, name, password, permissions: [...new Set(permissions)].sort(), active };
}

export class Accounts {
  constructor(db) {
    this.db = db;
  }

  transaction(operation) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  list() {
    return this.db.prepare('SELECT * FROM users ORDER BY name, login').all().map(userFrom);
  }

  listAudit(permissions, { unlimited = false } = {}) {
    if (!permissions.has('users:admin')) throw new DomainError('لا تملك صلاحية إدارة الحسابات.', 403);
    const limit = unlimited ? '' : ' LIMIT 250';
    return this.db.prepare(`SELECT *, 'users' AS kind FROM account_events ORDER BY id DESC${limit}`).all()
      .map((row) => ({ ...row, changed_fields: JSON.parse(row.changed_fields) }));
  }

  async createInitial(login, name, password, permissions = PERMISSIONS, demo = false) {
    const values = accountValues({ login, name, password, permissions }, null, demo);
    if (demo && this.db.prepare('SELECT 1 FROM users WHERE login = ?').get(values.login)) return;
    const savedHash = await hashPassword(values.password);
    return this.transaction(() => {
      if (demo && this.db.prepare('SELECT 1 FROM users WHERE login = ?').get(values.login)) return;
      if (!demo && this.db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
        throw new DomainError('أُنشئ الحساب الأول بالفعل. أضف الحسابات من صفحة الصلاحيات.', 409);
      }
      return this.write(values, savedHash, randomUUID());
    });
  }

  async promoteDemo(login, name, password) {
    const mode = this.db.prepare("SELECT value FROM app_metadata WHERE key = 'mode'").get();
    if (mode?.value !== 'demo') throw new Error('اختر قاعدة بيانات التجربة كمصدر للترقية.');

    const users = this.db.prepare('SELECT id, login, name, password_hash, active FROM users').all();
    const existing = users.find((user) => user.login === normalizeLogin(login));
    const values = accountValues({ login, name: name ?? existing?.name ?? 'مدير النظام', password, permissions: PERMISSIONS }, null);
    const passwordHash = await hashPassword(values.password);
    const disable = [];
    for (const user of users) {
      if (!user.active || user.id === existing?.id) continue;
      for (const demoPassword of demoPasswords) {
        if (await passwordMatches(demoPassword, user.password_hash)) {
          disable.push(user.id);
          break;
        }
      }
    }

    this.transaction(() => {
      const id = existing?.id ?? randomUUID();
      this.write(values, passwordHash, id);
      this.audit(existing ? 'update' : 'create', id, values.login, ['password_hash', 'permissions', 'active']);
      const deactivate = this.db.prepare('UPDATE users SET active = 0 WHERE id = ?');
      for (const userId of disable) {
        deactivate.run(userId);
        this.audit('update', userId, values.login, ['active']);
      }
      this.db.prepare('DELETE FROM sessions').run();
      this.db.prepare("UPDATE app_metadata SET value = 'live' WHERE key = 'mode'").run();
    });
  }

  async login(loginValue, password, { demo = false, device, address } = {}) {
    const login = normalizeLogin(loginValue);
    const invalid = new DomainError('اسم المستخدم أو كلمة المرور غير صحيحة.', 401);
    if (login.length > 40 || typeof password !== 'string' || !password.length || password.length > 128 ||
        (!demo && demoPasswords.includes(password))) {
      throw invalid;
    }
    const row = this.db.prepare('SELECT * FROM users WHERE login = ?').get(login);
    const matches = await passwordMatches(password, row?.password_hash);
    if (!matches || !row?.active) throw invalid;
    const token = randomBytes(32).toString('base64url');
    const csrf = randomBytes(32).toString('base64url');
    return this.transaction(() => {
      const fresh = this.db.prepare('SELECT * FROM users WHERE id = ?').get(row.id);
      if (!fresh?.active || fresh.password_hash !== row.password_hash || fresh.login !== login) {
        throw invalid;
      }
      this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now());
      this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(
        tokenHash(token), fresh.id, csrf, now() + SESSION_SECONDS,
      );
      if (device) this.db.prepare('UPDATE session_details SET device=?, address=? WHERE token_hash=?')
        .run(device, address || null, tokenHash(token));
        const user = userFrom(fresh);
        this.auditLog?.session(user, 'login');
        return { token, user, csrf };
    });
  }

  session(token) {
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) {
      throw new DomainError('سجّل الدخول للمتابعة.', 401);
    }
    const row = this.db.prepare(`
      SELECT users.*, sessions.csrf FROM sessions
      JOIN users ON users.id = sessions.user_id
      WHERE token_hash = ? AND expires_at > ? AND users.active = 1
    `).get(tokenHash(token), now());
    if (!row) throw new DomainError('انتهت الجلسة. سجّل الدخول مرة أخرى.', 401);
    return { user: userFrom(row), csrf: row.csrf };
  }

  logout(token) {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash(token));
  }

  async save(payload, actorId, userId) {
    const current = userId && this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (userId && !current) throw new DomainError('الحساب غير موجود.', 404);
    const values = accountValues(payload, current);
    const newHash = values.password ? await hashPassword(values.password) : null;
    return this.transaction(() => {
      const actor = this.db.prepare('SELECT * FROM users WHERE id = ?').get(actorId);
      if (!actor?.active || !userFrom(actor).permissions.includes('users:admin')) {
        throw new DomainError('لا تملك صلاحية إدارة الحسابات.', 403);
      }
      if (userId && actorId === userId && (!values.active || !values.permissions.includes('users:admin'))) {
        throw new DomainError('احتفظ بصلاحية الإدارة وحالة التفعيل لحسابك الحالي.', 400);
      }
      const id = userId || randomUUID();
      const duplicate = this.db.prepare('SELECT 1 FROM users WHERE login = ? AND id <> ?').get(values.login, id);
      if (duplicate) {
        throw new DomainError('اسم المستخدم مستخدم بالفعل.', 409, { login: 'اختر اسم مستخدم آخر.' });
      }
      const fresh = userId && this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
      const fields = ['login', 'name', 'permissions', 'active', 'password_hash'];
      if (userId && (!fresh || fields.some((field) => fresh[field] !== current[field]))) {
        throw new DomainError('تغيّر الحساب أثناء التعديل. أعد فتحه وحاول مرة أخرى.', 409);
      }
      const result = this.write(values, newHash || fresh?.password_hash, id);
      if (current && (newHash || !values.active)) {
        this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      }
      const changed = fresh ? fields.filter((field) => {
        if (field === 'password_hash') return Boolean(newHash);
        if (field === 'active') return Boolean(fresh.active) !== result.active;
        if (field === 'permissions') return JSON.parse(fresh.permissions).sort().join(',') !== result.permissions.join(',');
        return fresh[field] !== result[field];
      }) : fields;
      if (changed.length) this.audit(fresh ? 'update' : 'create', id, actor.login, changed);
      return result;
    });
  }

  delete(actorId, userId) {
    this.transaction(() => {
      const actor = this.db.prepare('SELECT * FROM users WHERE id = ?').get(actorId);
      if (!actor?.active || !userFrom(actor).permissions.includes('users:admin')) {
        throw new DomainError('لا تملك صلاحية إدارة الحسابات.', 403);
      }
      if (actorId === userId) throw new DomainError('يتطلب حذف حسابك الحالي مديرًا آخر.', 400);
      this.trash?.capture('users', actor.login, userId);
      if (!this.db.prepare('DELETE FROM users WHERE id = ?').run(userId).changes) {
        throw new DomainError('الحساب غير موجود.', 404);
      }
      this.audit('delete', userId, actor.login, []);
    });
  }

  audit(event, id, actor, fields) {
    this.db.prepare(`INSERT INTO account_events (event_type, record_id, actor, changed_fields, occurred_at)
      VALUES (?, ?, ?, ?, ?)`).run(event, id, actor, JSON.stringify(fields), new Date().toISOString());
  }

  write(values, savedHash, id) {
    this.db.prepare(`
      INSERT INTO users (id, login, name, password_hash, permissions, active)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET login=excluded.login, name=excluded.name,
        password_hash=excluded.password_hash, permissions=excluded.permissions, active=excluded.active
    `).run(id, values.login, values.name, savedHash, JSON.stringify(values.permissions), Number(values.active));
    return userFrom(this.db.prepare('SELECT * FROM users WHERE id = ?').get(id));
  }
}
