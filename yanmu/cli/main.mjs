import { mkdirSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { createSecureContext } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApp } from '../application.mjs';
import { configureDatabaseMode } from '../db/mode.mjs';
import { copyDatabase } from '../db/snapshots.mjs';
import { Store } from '../db/store.mjs';
import { Accounts } from '../features/accounts/service.mjs';
import { directory, keyPath, markStaging, protect, recover } from '../features/system/vault.mjs';
import { selectLanInterface } from '../network/lan.mjs';
import { inputPassword } from './password.mjs';

const appDir = fileURLToPath(new URL('../../', import.meta.url));

// Catch a second launch on the same address before the application opens the
// database for migration. The real HTTP server still handles a later bind error.
async function checkPort(host, port) {
  if (!port) return;
  const probe = createServer((connection) => connection.destroy());
  try {
    probe.listen(port, host);
    await once(probe, 'listening');
  } catch (error) {
    if (error.code === 'EADDRINUSE') throw new Error('منفذ التشغيل مستخدم. تأكد من إيقاف الخادم السابق قبل بدء التحديث.');
    throw error;
  } finally {
    if (probe.listening) await new Promise((done) => probe.close(done));
  }
}

export async function main() {
  const [command, ...args] = process.argv.slice(2);
  const { values } = parseArgs({ args, options: {
    db: { type: 'string' }, demo: { type: 'boolean' }, host: { type: 'string' }, lan: { type: 'boolean' },
    port: { type: 'string' }, 'secure-cookie': { type: 'boolean' }, origin: { type: 'string' },
    login: { type: 'string' }, name: { type: 'string' }, out: { type: 'string' },
    from: { type: 'string' }, 'key-file': { type: 'string' }, 'mirror-dir': { type: 'string' },
    staging: { type: 'boolean' }, 'tls-cert': { type: 'string' }, 'tls-key': { type: 'string' },
  } });
  const demoPath = join(appDir, 'data', 'yanmu-demo.db');
  const livePath = join(appDir, 'data', 'yanmu.db');
  const dbPath = resolve(values.db || (values.demo ? demoPath : livePath));
  const mirrorDir = values['mirror-dir'] && resolve(values['mirror-dir']);
  if (command === 'serve') {
    if (values.staging && (!values.db || values.lan || values.demo || values['secure-cookie'])) {
      throw new Error('اختر قاعدة اختبار منفصلة وشغّلها محليًا.');
    }
    if (Boolean(values['tls-cert']) !== Boolean(values['tls-key']) ||
        (values['tls-cert'] && (values.demo || values.staging || values.origin))) {
      throw new Error('حدّد الشهادة ومفتاحها معًا للتشغيل الفعلي المباشر.');
    }
    const tls = values['tls-cert'] ? {
      cert: readFileSync(values['tls-cert']), key: readFileSync(values['tls-key']),
    } : undefined;
    if (values.lan && (values.demo || values.origin || values['secure-cookie'])) {
      throw new Error('شغّل الشبكة بقاعدة فعلية وعنوان الشبكة مباشرةً.');
    }
    const binding = values.lan ? selectLanInterface(values.host) : null;
    const host = binding?.host || values.host || '127.0.0.1';
    const port = Number(values.port || (values.staging ? 8766 : 8765));
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('رقم المنفذ غير صالح.');
    if (values.demo && (dbPath === livePath || host !== '127.0.0.1' || values.origin || values['secure-cookie'])) {
      throw new Error('شغّل وضع التجربة على الجهاز المحلي بقاعدة بيانات تجريبية مستقلة.');
    }
    const origin = values.origin && new URL(values.origin);
    if ((origin && (!['http:', 'https:'].includes(origin.protocol) || origin.href !== `${origin.origin}/`)) ||
        (values['secure-cookie'] && origin?.protocol !== 'https:')) {
      throw new Error('استخدم عنوان الأصل فقط، مع HTTPS عند تفعيل الكوكي الآمن.');
    }
    if (tls) createSecureContext(tls);
    await checkPort(host, port);
    mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });
    const server = await createApp({
      dbPath, demo: values.demo, host, secureCookie: values['secure-cookie'], origin: origin?.origin, lanSubnet: binding?.subnet,
      staging: values.staging, mirrorDir, tls,
    });
    server.listen(port, host, () => console.log(`Yanmu ready: ${tls ? 'https' : 'http'}://${host}:${server.address().port}`));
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
  } else if (command === 'protect') {
    const result = await protect(dbPath, 'manual', mirrorDir);
    console.log(join(directory(dbPath), result.id + '.ymb'));
    console.log(`احتفظ بنسخة آمنة ومنفصلة من مفتاح الاستعادة في ${keyPath(dbPath)}`);
    if (result.mirrored === false) throw new Error('نجحت النسخة المحلية وتعذّر الحفظ الإضافي.');
  } else if (command === 'rehearse' && values.from && values['key-file']) {
    const result = await recover(resolve(values.from), resolve(values['key-file']));
    console.log(`نجح اختبار الاستعادة. المرفقات ${result.count}، أرقام الأرشيف ${result.archive}.`);
  } else if (['recover', 'stage'].includes(command) && values.from && values.db) {
    const staging = command === 'stage';
    if (staging && [livePath, demoPath].some((p) => p.toLowerCase() === dbPath.toLowerCase())) {
      throw new Error('اختر مسارًا مستقلًا لقاعدة الاختبار.');
    }
    if (values['key-file']) {
      await recover(resolve(values.from), resolve(values['key-file']), { destination: dbPath, staging });
    } else if (staging && !values.from.endsWith('.ymb')) {
      await copyDatabase(resolve(values.from), dbPath, { resetSessions: true, prepare: markStaging });
    } else throw new Error('حدّد ملف مفتاح الاستعادة باستخدام --key-file.');
    console.log(staging ? 'تم تجهيز نسخة اختبار محلية مستقلة.' : 'تمت الاستعادة إلى مسار جديد وإغلاق الجلسات.');
  } else if (command === 'backup' && values.out) {
    await copyDatabase(dbPath, resolve(values.out));
    console.log('تم إنشاء نسخة احتياطية وفحص سلامتها.');
  } else if (command === 'restore' && values.from) {
    await copyDatabase(resolve(values.from), dbPath, { resetSessions: true });
    console.log('تم استرجاع النسخة إلى قاعدة بيانات جديدة.');
  } else {
    console.log('node app.mjs <serve [--lan | --staging] | init-admin | promote-demo --from FILE | backup --out FILE | restore --from FILE | protect [--mirror-dir DIR] | rehearse | stage | recover> [--from FILE --key-file KEY] [--db FILE]');
    process.exitCode = 1;
  }
}
