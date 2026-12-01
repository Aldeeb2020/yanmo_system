import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApp } from '../application.mjs';
import { configureDatabaseMode } from '../db/mode.mjs';
import { copyDatabase } from '../db/snapshots.mjs';
import { Store } from '../db/store.mjs';
import { Accounts } from '../features/accounts/service.mjs';
import { selectLanInterface } from '../network/lan.mjs';
import { inputPassword } from './password.mjs';

const appDir = fileURLToPath(new URL('../../', import.meta.url));

export async function main() {
  const [command, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    db: { type: 'string' }, demo: { type: 'boolean' }, host: { type: 'string' }, lan: { type: 'boolean' },
    port: { type: 'string' }, 'secure-cookie': { type: 'boolean' }, origin: { type: 'string' },
    login: { type: 'string' }, name: { type: 'string' }, out: { type: 'string' },
    from: { type: 'string' },
  } });
  const demoPath = join(appDir, 'data', 'yanmu-demo.db');
  const livePath = join(appDir, 'data', 'yanmu.db');
  const dbPath = resolve(values.db || (values.demo ? demoPath : livePath));
  if (command === 'serve') {
    if (values.lan && (values.demo || values.origin || values['secure-cookie'])) {
      throw new Error('شغّل الشبكة بقاعدة فعلية وعنوان الشبكة مباشرةً.');
    }
    const binding = values.lan ? selectLanInterface(values.host) : null;
    const host = binding?.host || values.host || '127.0.0.1';
    const port = Number(values.port || 8765);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('رقم المنفذ غير صالح.');
    if (values.demo && (dbPath === livePath || host !== '127.0.0.1' || values.origin || values['secure-cookie'])) {
      throw new Error('شغّل وضع التجربة على الجهاز المحلي بقاعدة بيانات تجريبية مستقلة.');
    }
    const origin = values.origin && new URL(values.origin);
    if ((origin && (!['http:', 'https:'].includes(origin.protocol) || origin.href !== `${origin.origin}/`)) ||
        (values['secure-cookie'] && origin?.protocol !== 'https:')) {
      throw new Error('استخدم عنوان الأصل فقط، مع HTTPS عند تفعيل الكوكي الآمن.');
    }
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    const server = await createApp({
      dbPath, demo: values.demo, host, secureCookie: values['secure-cookie'], origin: origin?.origin, lanSubnet: binding?.subnet,
    });
    server.listen(port, host, () => console.log(`Yanmu ready: http://${host}:${server.address().port}`));
    server.once('error', (error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
  } else if (command === 'init-admin') {
    if (values.demo) throw new Error('استخدم serve --demo لتشغيل البيئة التجريبية.');
    const password = await inputPassword();
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    const store = new Store(dbPath);
    try {
      store.migrate();
      configureDatabaseMode(store.db, false);
      await new Accounts(store.db).createInitial(values.login || 'admin', values.name || 'مدير النظام', password);
      console.log('تم إنشاء حساب المدير.');
    } finally {
      store.close();
    }
  } else if (command === 'promote-demo' && values.from && !values.demo) {
    const password = await inputPassword();
    await copyDatabase(resolve(values.from), dbPath, {
      prepare: async (snapshot) => {
        const store = new Store(snapshot);
        try {
          store.migrate();
          await new Accounts(store.db).promoteDemo(values.login || 'admin', values.name, password);
        } finally {
          store.close();
        }
      },
    });
    console.log('تم تجهيز قاعدة الشبكة وحساب المدير.');
  } else if (command === 'backup' && values.out) {
    await copyDatabase(dbPath, resolve(values.out));
    console.log('تم إنشاء نسخة احتياطية وفحص سلامتها.');
  } else if (command === 'restore' && values.from) {
    await copyDatabase(resolve(values.from), dbPath, { resetSessions: true });
    console.log('تم استرجاع النسخة إلى قاعدة بيانات جديدة.');
  } else {
    console.log('node app.mjs <serve [--lan] | init-admin | promote-demo --from FILE | backup --out FILE | restore --from FILE> [--db FILE]');
    process.exitCode = 1;
  }
}
