import { configureDatabaseMode } from './db/mode.mjs';
import { Store } from './db/store.mjs';
import { Accounts, VIEWER_PERMISSIONS } from './features/accounts/service.mjs';
import { Archive, archiveAudit } from './features/archive/service.mjs';
import { Assets } from './features/assets/service.mjs';
import { Attendance } from './features/attendance/service.mjs';
import { Audit } from './features/audit/service.mjs';
import { visibleLegacy } from './features/audit/catalog.mjs';
import { Cases } from './features/cases/service.mjs';
import { CaseFiles } from './features/cases/files.mjs';
import { CompanyDocuments } from './features/documents/company.mjs';
import { RecordDocuments } from './features/documents/records.mjs';
import { PersonalBoard } from './features/personal-board/service.mjs';
import { Rentals } from './features/rentals/service.mjs';
import { DocumentVersions } from './features/documents/versions.mjs';
import { Search } from './features/search/service.mjs';
import { Settings } from './features/settings/service.mjs';
import { Operations } from './features/system/service.mjs';
import { beforeUpgrade } from './features/system/startup.mjs';
import { Trash } from './features/trash/service.mjs';
import { Utilities } from './features/utilities/service.mjs';
import { fileRootFor } from './files/snapshot.mjs';
import { FileStorage } from './files/storage.mjs';
import { createHttpServer } from './http/server.mjs';

export async function createApp({ dbPath, demo = false, host = '127.0.0.1', secureCookie = false, origin, lanSubnet,
  staging = false, mirrorDir, tls } = {}) {
  if (tls) secureCookie = true;
  if (staging && (demo || host !== '127.0.0.1' || origin || lanSubnet || mirrorDir)) {
    throw new Error('شغّل قاعدة الاختبار المعزولة على الجهاز المحلي فقط.');
  }
  const upgrade = await beforeUpgrade(dbPath, { demo, staging, mirrorDir });
  const store = new Store(dbPath);
  const accounts = new Accounts(store.db);
  const files = new FileStorage(store, fileRootFor(dbPath));
  store.files = files;
  const cases = new Cases(store, new CaseFiles(store, files));
  const utilities = new Utilities(store);
  const rentals = new Rentals(store);
  const personalBoard = new PersonalBoard(store);
  const settings = new Settings(store);
  const trash = new Trash(store, files);
  store.trash = trash;
  accounts.trash = trash;
  const archive = new Archive(store);
  const assets = new Assets(store, files);
  const attendance = new Attendance(store);
  const companyDocuments = new CompanyDocuments(store, files);
  const recordDocuments = new RecordDocuments(store, files);
  const versions = new DocumentVersions(store, files, (kind, recordId, documentId, actor, changed) => {
    if (kind === 'assets') assets.audit('update', 'asset_documents', documentId, recordId, actor, changed);
    else if (kind === 'owners') companyDocuments.audit(documentId, recordId, actor, 'update', changed);
    else recordDocuments.audit(kind, recordId, documentId, actor, 'update', changed);
  });
  try {
    store.migrate();
    configureDatabaseMode(store.db, demo);
    if (lanSubnet && (demo || !accounts.list().some(({ active, permissions }) => active && permissions.includes('users:admin')))) {
      throw new Error('تشغيل الشبكة يتطلب قاعدة فعلية وحساب مدير مفعّل.');
    }
    files.prepare();
    if (demo) {
      store.seed();
      assets.seed();
      companyDocuments.seed();
      if (!store.db.prepare("SELECT 1 FROM app_metadata WHERE key = 'seed_demo_accounts'").get()) {
        await accounts.createInitial('admin', 'مدير النظام', 'demo-admin', undefined, true);
        await accounts.createInitial('viewer', 'مستخدم العرض', 'demo-viewer', VIEWER_PERMISSIONS, true);
        store.db.prepare("INSERT OR IGNORE INTO app_metadata VALUES ('seed_demo_accounts', '1')").run();
      }
    }
  } catch (error) {
    store.close();
    throw error;
  }
  const dashboardFor = (permissions) => {
    const { sources } = settings.followUp();
    const dashboard = store.dashboard(permissions, sources);
    function addItems(key, items) {
      dashboard.counts.alerts += items.length;
      dashboard.groups.push({ key, items });
    }
    if (permissions.has('assets:view')) {
      const { count, items } = assets.alerts(permissions, { includeItems: sources.assets });
      dashboard.counts.assets = count;
      if (sources.assets) addItems('assets', items);
    }
    if (sources.company_documents && permissions.has('owners:view') && permissions.has('company_docs:view')) {
      addItems('company_documents', companyDocuments.alerts(permissions));
    }
    if (sources.car_documents && permissions.has('cars:view') && permissions.has('record_docs:view')) {
      addItems('car_documents', recordDocuments.alerts('cars', permissions));
    }
    if (sources.people_documents && permissions.has('people:view') && permissions.has('record_docs:view') && permissions.has('sensitive:view')) {
      addItems('people_documents', recordDocuments.alerts('people', permissions));
    }
    return dashboard;
  };
  const auditFor = (permissions) => {
    const entries = [
      ...store.list_audit(permissions), ...assets.listAudit(permissions), ...companyDocuments.listAudit(permissions),
      ...recordDocuments.listAudit(permissions), ...accounts.listAudit(permissions), ...attendance.listAudit(permissions),
      ...archiveAudit(store.db, permissions),
    ];
    return entries.filter((entry) => visibleLegacy(entry, permissions))
      .sort((left, right) => right.occurred_at.localeCompare(left.occurred_at)).slice(0, 300);
  };
  const search = new Search(store.db);
  let system;
  try {
    store.auditLog = new Audit(store);
    accounts.auditLog = store.auditLog;
    system = new Operations(store, { dbPath, demo, staging, mirrorDir, secureCookie, upgrade });
  }
  catch (error) { store.close(); throw error; }
  const services = {
    system, audit: store.auditLog,
    store, accounts, archive, trash, assets, attendance, companyDocuments, recordDocuments,
    versions, cases, utilities, rentals, personalBoard, search, settings, dashboardFor, auditFor,
  };
  const server = createHttpServer({ services, demo, host, secureCookie, origin, lanSubnet, tls });
  server.once('listening', () => system.start());
  server.on('close', () => system.stop());
  return server;
}
