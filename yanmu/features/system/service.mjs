import { createHash } from 'node:crypto';
import { lstatSync, unlinkSync } from 'node:fs';
import { dirname, parse, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { SESSION_SECONDS } from '../accounts/service.mjs';
import { DomainError } from '../../shared/domain.mjs';
import { backupFile, catalog, disk, inventory, keyInfo } from './vault.mjs';
import { day, defaults, expired, parsePolicy, schedule } from './schedule.mjs';
import { release } from './startup.mjs';

const hash = (token) => createHash('sha256').update(token).digest('hex');
const automatic = 'النظام';
const failures = {
  backup: 'تعذّر إنشاء نسخة سليمة. راجع المساحة ومفتاح الاستعادة والمرفقات.',
  check: 'لم يكتمل فحص قاعدة البيانات. راجع سجل التشغيل.',
  verify: 'تعذّر توثيق النسخة بالمفتاح الحالي. احتفظ بالنسخة وافحص المفتاح.',
  test: 'فشل اختبار الاستعادة. راجع المفتاح والنسخة والمساحة المتاحة.',
  mirror: 'تعذّر نسخ الملف إلى الوجهة الإضافية. تحقق من اتصالها وصلاحياتها.',
};
const types = { manual: 'يدوية', upgrade: 'قبل التحديث', interval: 'دورية', daily: 'يومية', weekly: 'أسبوعية', monthly: 'شهرية' };

function windowsDisk(dbPath) {
  const drive = process.env.SystemDrive;
  if (process.platform !== 'win32' || !/^[a-z]:$/i.test(drive) ||
      parse(resolve(dbPath)).root.toUpperCase() === drive.toUpperCase() + '\\') return null;
  try { return { ...disk(drive + '\\'), drive }; } catch { return null; }
}

function runWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), { workerData: data, execArgv: [] });
    worker.once('message', ({ result, code }) => {
      if (result) resolve(result);
      else reject(Object.assign(new Error(), { code }));
    });
    worker.once('error', reject);
    worker.once('exit', () => reject(new Error('تعذّر إتمام العملية.')));
  });
}

export class Operations {
  constructor(store, { dbPath, demo, staging, mirrorDir, secureCookie, upgrade }) {
    this.store = store;
    this.db = store.db;
    this.path = dbPath;
    this.mode = demo ? 'demo' : staging ? 'staging' : 'live';
    this.mirrorDir = this.mode === 'live' && mirrorDir || null;
    this.secure = Boolean(secureCookie);
    this.started = Date.now();
    this.writers = 0;
    this.retryAt = 0;
    this.startedJob = null;
    const old = this.get('release');
    if (old !== release || upgrade) {
      this.store.transaction(() => {
        this.set('release', release);
        this.log(automatic, 'release', `تشغيل الإصدار ${release}${old ? ' بعد ' + old : ''}`);
        if (upgrade) this.recordBackup(automatic, 'upgrade', upgrade);
      });
    }
  }

  get(key) {
    const row = this.db.prepare('SELECT value FROM app_metadata WHERE key=?').get('system.' + key);
    return row?.value;
  }

  set(key, value) {
    this.db.prepare('INSERT OR REPLACE INTO app_metadata VALUES (?,?)').run('system.' + key, value);
  }

  log(actor, action, detail, status = 'ok', id = null) {
    this.db.prepare(`INSERT INTO system_events(occurred_at,actor,action,status,detail,backup_id)
      VALUES (?,?,?,?,?,?)`).run(Date.now(), actor, action, status, detail, id);
  }

  last(action, success = false) {
    return this.db.prepare(`SELECT * FROM system_events WHERE action=? ${success ? "AND status='ok'" : ''}
      ORDER BY id DESC LIMIT 1`).get(action) || null;
  }

  notice() {
    const maintenance = this.maintenance();
    if (maintenance) return 'وضع الصيانة مفعّل. افتح مركز التشغيل لإنهائه.';
    if (this.mode !== 'live') return '';
    const failure = ['backup', 'test', 'check', 'mirror', 'verify', 'scheduler'].map((key) => this.last(key))
      .filter((entry) => entry?.status === 'failed').sort((a, b) => b.id - a.id)[0];
    if (failure) return failure.detail;
    const space = disk(dirname(this.path));
    if (space.free < 1024 ** 3) return 'انخفضت المساحة المتاحة على قرص البيانات عن 1 جيجابايت.';
    if (windowsDisk(this.path)?.free < 1024 ** 3) return 'انخفضت المساحة المتاحة على قرص ويندوز عن 1 جيجابايت. راجع التخزين في مركز التشغيل.';
    if (!this.policy().enabled) return 'النسخ التلقائي متوقف. راجع جدول النسخ الاحتياطي.';
    return '';
  }

  policy() {
    const saved = this.get('policy');
    return saved ? JSON.parse(saved) : { ...defaults, enabled: this.mode === 'live', revision: 0 };
  }

  savePolicy(body, actor) {
    const values = parsePolicy(body);
    if (this.mode !== 'live' && values.enabled) throw new DomainError('النسخ التلقائي متاح لبيئة التشغيل الفعلية فقط.');
    return this.store.transaction(() => {
      const previous = this.policy();
      if (previous.revision !== body.revision) throw new DomainError('تغيّر الجدول. حدّث الصفحة وراجع القيم.', 409);
      const policy = { ...values, revision: previous.revision + 1 };
      this.set('policy', JSON.stringify(policy));
      this.log(actor, 'policy', values.enabled ? `النسخ كل ${values.interval} ساعة واليومي عند ${values.at}` : 'إيقاف النسخ التلقائي',
        values.enabled ? 'ok' : 'warning');
      return policy;
    });
  }

  maintenance() {
    const value = JSON.parse(this.get('maintenance') || 'null');
    return value && value.until > Date.now() ? value : null;
  }

  setMaintenance(body, actor) {
    if (body.enabled && this.writers) throw new DomainError('توجد عمليات حفظ قيد التنفيذ. انتظر اكتمالها ثم أعد المحاولة.', 409);
    if (typeof body.enabled !== 'boolean' || (body.enabled && ![15, 30, 60, 120].includes(body.minutes))) {
      throw new DomainError('حدد مدة صيانة صحيحة.');
    }
    return this.store.transaction(() => {
      const state = this.maintenance();
      if ((state?.until || 0) !== body.previous) throw new DomainError('تغيّرت حالة الصيانة. حدّث الصفحة.', 409);
      const value = body.enabled ? { until: Date.now() + body.minutes * 60_000, actor } : null;
      this.set('maintenance', JSON.stringify(value));
      this.log(actor, 'maintenance', body.enabled ? `تفعيل الصيانة لمدة ${body.minutes} دقيقة` : 'إنهاء الصيانة');
      return value;
    });
  }

  sessions(token) {
    return this.db.prepare(`SELECT d.public_id AS id, d.device, d.address, u.name, u.login,
      s.expires_at * 1000 AS expires, (s.expires_at - ?) * 1000 AS started, s.token_hash = ? AS current
      FROM sessions s JOIN users u ON s.user_id=u.id JOIN session_details d ON s.token_hash=d.token_hash
      WHERE u.active=1 AND s.expires_at>unixepoch() ORDER BY current DESC, s.expires_at DESC`)
      .all(SESSION_SECONDS, hash(token));
  }

  revoke(id, token, actor) {
    return this.store.transaction(() => {
      const session = this.sessions(token).find((row) => row.id === id);
      if (!session) throw new DomainError('الجلسة غير موجودة أو انتهت.', 404);
      if (session.current) throw new DomainError('استخدم تسجيل الخروج لإنهاء جلستك الحالية.', 409);
      this.db.prepare('DELETE FROM sessions WHERE token_hash=(SELECT token_hash FROM session_details WHERE public_id=?)').run(id);
      this.log(actor, 'revoke', 'إنهاء جلسة ' + session.login);
      return { ok: true };
    });
  }

  list() {
    const entries = catalog(this.path);
    const checks = this.db.prepare(`SELECT backup_id,action,status,occurred_at FROM system_events
      WHERE id IN (SELECT max(id) FROM system_events WHERE backup_id IS NOT NULL
      AND action IN ('backup','verify','test','mirror') GROUP BY backup_id,action) ORDER BY id`).all();
    const current = new Map(entries.map((entry) => [entry.id, entry]));
    for (const row of checks) {
      const entry = current.get(row.backup_id);
      if (!entry) continue;
      const check = { status: row.status, time: row.occurred_at };
      if (row.action === 'mirror') entry.mirror = check;
      else {
        if (row.action === 'test') entry.test = check;
        entry.check = check;
      }
    }
    return entries;
  }

  status(token) {
    const now = Date.now();
    const list = this.list();
    const policy = this.policy();
    const volume = disk(dirname(this.path));
    const files = inventory(this.db);
    const dbBytes = lstatSync(this.path).size + (lstatSync(this.path + '-wal', { throwIfNoEntry: false })?.size || 0);
    const backups = list.reduce((sum, item) => sum + item.bytes, 0);
    const next = this.mode === 'live' ? schedule(policy, list, now) : null;
    if (next) next.at = Math.max(next.at, this.retryAt);
    const lastTest = this.last('test', true);
    const migrations = this.db.prepare('SELECT version,filename,applied_at FROM schema_migrations ORDER BY version DESC LIMIT 10').all();
    const events = this.db.prepare('SELECT * FROM system_events ORDER BY id DESC LIMIT 150').all();
    const users = this.db.prepare(`SELECT count(*) AS active, sum(EXISTS(SELECT 1 FROM json_each(permissions)
      WHERE value='users:admin')) AS admins FROM users WHERE active=1`).get();
    return {
      now, started: this.started, mode: this.mode, secure: this.secure, release, node: process.versions.node,
      maintenance: this.maintenance(), job: this.startedJob, files, volume, windows: windowsDisk(this.path), dbBytes, backups,
      sessions: this.sessions(token), users, events, migrations, policy, next, list, key: keyInfo(this.path),
      mirror: Boolean(this.mirrorDir), latest: Object.fromEntries(['check','backup','test','mirror','verify','scheduler'].map((k) => [k, this.last(k)])),
      lastTest, nextTest: next && list.length ? Math.max(now, this.retryAt, (lastTest?.occurred_at || 0) + policy.drillDays * day) : null,
      archive: this.db.prepare('SELECT count(*) AS n FROM archive_files').get().n,
    };
  }

  recordBackup(actor, type, { id, count, mirrored, rehearsal }) {
    this.log(actor, 'backup', `نسخة ${types[type]} تضم ${count} مرفقًا`, 'ok', id);
    if (rehearsal) this.log(actor, 'test', `نجحت تجربة الترقية على نسخة معزولة تضم ${rehearsal.count} مرفقًا و${rehearsal.archive} رقم أرشيف`, 'ok', id);
    if (mirrored !== null) this.log(actor, 'mirror', mirrored ? 'نُسخت الحزمة إلى الوجهة الإضافية' : failures.mirror,
      mirrored ? 'ok' : 'failed', id);
  }

  async run(operation, actor, { id = null, type = 'manual' } = {}) {
    if (this.pending) throw new DomainError('توجد عملية جارية. انتظر انتهاءها ثم أعد المحاولة.', 409);
    if (!Object.hasOwn(failures, operation)) throw new DomainError('عملية غير معروفة.', 404);
    if (operation === 'mirror' && !this.mirrorDir) throw new DomainError('لم تُضبط وجهة إضافية على الخادم.');
    if (['test', 'verify', 'mirror'].includes(operation) && !catalog(this.path).some((item) => item.id === id)) {
      throw new DomainError('النسخة غير موجودة.', 404);
    }
    this.startedJob = { operation, id, since: Date.now() };
    this.pending = runWorker({ operation, db: this.path, id, type, mirrorDir: this.mirrorDir });
    try {
      const result = await this.pending;
      if (operation === 'backup') this.recordBackup(actor, type, result);
      if (operation === 'test') this.log(actor, operation,
        `نجحت استعادة ${result.count} مرفقًا و${result.archive} رقم أرشيف في بيئة معزولة`, 'ok', id);
      if (operation === 'verify') this.log(actor, operation, 'تطابق مفتاح الاستعادة واكتمل فحص الحزمة', 'ok', id);
      if (operation === 'check') this.log(actor, operation, 'اجتازت قاعدة البيانات فحص السلامة والعلاقات');
      if (operation === 'mirror') this.log(actor, operation, 'تم فحص النسخة الإضافية', 'ok', id);
      return result;
    } catch (error) {
      const message = error.code === 'ENOSPC' ? 'مساحة القرص غير كافية لإتمام العملية.' : failures[operation];
      this.log(actor, operation, message, 'failed', id);
      throw new DomainError(message, 503);
    } finally { this.startedJob = this.pending = null; }
  }

  async tick() {
    const now = Date.now();
    if (this.mode !== 'live' || this.pending || now < this.retryAt || !this.policy().enabled) return;
    const policy = this.policy();
    const list = this.list();
    const due = schedule(policy, list, now);
    const tested = this.last('test', true);
    if (due.at <= now) {
      const result = await this.run('backup', automatic, { type: due.type });
      // Only prune our own scheduled files after a successful replacement. Never prune
      // manual, pre-upgrade, external, unrecognised, or most recently rehearsed copies.
      if (result.mirrored === false || !this.policy().enabled) return;
      const managed = this.db.prepare("SELECT 1 FROM system_events WHERE action='backup' AND status='ok' AND backup_id=?");
      const obsolete = expired(this.policy(), catalog(this.path), now, tested?.backup_id).filter((item) => managed.get(item.id));
      for (const item of obsolete) unlinkSync(backupFile(this.path, item.id));
      if (obsolete.length) this.log(automatic, 'prune', `انتهت مدة الاحتفاظ بعدد ${obsolete.length} من النسخ التلقائية`);
    } else if (list.length && now >= (tested?.occurred_at || 0) + policy.drillDays * day) {
      await this.run('test', automatic, { id: list[0].id });
    }
    if (this.last('scheduler')?.status === 'failed') this.log(automatic, 'scheduler', 'عادت الجدولة للعمل.');
  }

  start() {
    if (this.mode !== 'live') return;
    const loop = () => this.tick().catch((error) => {
      this.retryAt = Date.now() + 15 * 60_000;
      if (!(error instanceof DomainError)) {
        console.error('Yanmu scheduler:', error.code || error.name);
        try { this.log(automatic, 'scheduler', 'تعذر إتمام الجدولة. ستتم إعادة المحاولة خلال 15 دقيقة.', 'failed'); }
        catch { /* Disk unavailable. The next tick will retry. */ }
      }
    });
    this.timer = setInterval(loop, 60_000);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
    if (this.pending) this.pending.catch(() => {}).finally(() => this.store.close());
    else this.store.close();
  }
}
