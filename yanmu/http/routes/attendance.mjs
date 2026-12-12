import { attendanceRangeDays } from '../../features/attendance/service.mjs';
import { DomainError } from '../../shared/domain.mjs';
import { downloadSpreadsheet, sendReport } from '../downloads.mjs';
import { json, readBody, requestBody, requirePermission } from '../transport.mjs';

const maxAttendanceFile = 5 * 1024 * 1024;
// JSON can use six bytes per code unit of a 1000-character note.
const maxAttendanceDaysBody = attendanceRangeDays * 6400;

export async function routeAttendance(req, res, path, url, attendance, permissions, refreshUser) {
  const route = /^\/api\/owners\/([a-zA-Z0-9-]{1,64})\/attendance(?:\/(settings|import|template\.xlsx|report\.(?:xlsx|pdf)|employees)(?:\/([a-zA-Z0-9-]{1,64})(?:\/(days|salary)(?:\/(\d{4}-\d{2}(?:-\d{2})?))?)?)?)?$/.exec(path);
  if (!route) throw new DomainError('المسار غير موجود.', 404);
  const [, companyId, section, personId, recordType, date] = route;
  const method = req.method;
  const query = Object.fromEntries(url.searchParams);
  if (method === 'GET' && !personId) {
    if (!section) return json(res, 200, attendance.list(companyId, query, permissions));
    if (section === 'settings') return json(res, 200, attendance.getSettings(companyId, query, permissions));
    if (section === 'template.xlsx') return downloadSpreadsheet(res, attendance.template(companyId, permissions, query.person_id, query.format));
    if (section === 'report.xlsx') return downloadSpreadsheet(res, attendance.exportReport(companyId, query, permissions));
    if (section === 'report.pdf') return sendReport(res, attendance.pdfReport(companyId, query, permissions), query.preview === '1');
  }
  requirePermission(permissions, 'owners:view');
  requirePermission(permissions, 'attendance:edit');
  if (method === 'PATCH' && section === 'settings' && !personId) {
    const body = await requestBody(req);
    const fresh = refreshUser();
    return json(res, 200, attendance.saveSettings(companyId, body, fresh.login, new Set(fresh.permissions)));
  }
  if (method === 'POST' && section === 'import' && !personId) {
    const file = await readBody(req, maxAttendanceFile);
    const fresh = refreshUser();
    return json(res, 200, attendance.importFile(companyId, file, fresh.login, new Set(fresh.permissions), query.person_id));
  }
  if (section === 'employees') {
    if ((method === 'POST' && !personId) || (method === 'PATCH' && personId && recordType !== 'salary')) {
      const body = await requestBody(req, recordType === 'days' && !date ? maxAttendanceDaysBody : undefined);
      const fresh = refreshUser();
      const allowed = new Set(fresh.permissions);
      if (date) return json(res, 200, attendance.saveDay(companyId, personId, date, body, fresh.login, allowed));
      if (recordType === 'days') return json(res, 200, attendance.saveDays(companyId, personId, body, fresh.login, allowed));
      return json(res, personId ? 200 : 201, attendance.saveEmployee(companyId, body, fresh.login, allowed, personId));
    }
    if (method === 'DELETE' && personId) {
      if (recordType && !date) throw new DomainError('المسار غير موجود.', 404);
      const fresh = refreshUser();
      const allowed = new Set(fresh.permissions);
      if (recordType === 'days') attendance.deleteDay(companyId, personId, date, fresh.login, allowed);
      else if (recordType === 'salary') attendance.deleteSalaryTerm(companyId, personId, date, fresh.login, allowed);
      else attendance.deleteEmployee(companyId, personId, fresh.login, allowed);
      return json(res, 200, { ok: true });
    }
  }
  throw new DomainError('المسار غير موجود.', 404);
}
