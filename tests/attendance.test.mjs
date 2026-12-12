import assert from 'node:assert/strict';
import test from 'node:test';
import { Attendance } from '../yanmu/features/attendance/service.mjs';
import { readAttendanceWorkbook, writeAttendanceWorkbook } from '../yanmu/formats/workbook.mjs';
import { buildReport } from '../yanmu/reports/pdf.mjs';
import { Store } from '../yanmu/db/store.mjs';
import { Client, fixtures } from './helpers.mjs';
import { biometricXls } from './fixtures/biometric-xls.mjs';

const permissions = new Set(['owners:view', 'attendance:view', 'attendance:edit', 'users:admin']);

function pageCount(pdf) {
  return [...pdf.toString('latin1').matchAll(/\/Type \/Page\b/g)].length;
}

function reportCalendarRows(labels, rows) {
  const dateColumn = labels.indexOf('التاريخ');
  const weekdayColumn = labels.indexOf('اليوم الأسبوعي');
  assert.notEqual(dateColumn, -1);
  assert.notEqual(weekdayColumn, -1);
  return rows.map((row) => [row[dateColumn], row[weekdayColumn]]);
}

function setup(t) {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.migrate();
  store.seed();
  const [company, otherCompany] = store.db.prepare("SELECT id FROM owners WHERE type = 'company' ORDER BY name").all();
  const [first, second] = store.db.prepare('SELECT id, name FROM people ORDER BY name').all();
  return { store, attendance: new Attendance(store), company: company.id, otherCompany: otherCompany.id, first, second };
}

test('attendance calculates daily deductions, keeps effective salary periods, and scopes removal to the company', (t) => {
  const { attendance, company, otherCompany, first, second, store } = setup(t);
  const employee = { employee_code: '0001', monthly_salary: 3000, effective_month: '2026-10',
    payroll_days: 30, scheduled_in: '22:00', scheduled_out: '06:00' };
  attendance.saveEmployee(company, { ...employee, person_id: first.id }, 'admin', permissions);
  attendance.saveEmployee(otherCompany, { ...employee, person_id: first.id, monthly_salary: 6000 }, 'admin', permissions);
  attendance.saveEmployee(company, { ...employee, person_id: second.id, employee_code: '0002' }, 'admin', permissions);
  assert.throws(() => attendance.list(company, {}, new Set(['owners:view'])), { status: 403 });
  assert.throws(() => attendance.saveDay(company, first.id, '2026-02-29', {}, 'admin', permissions), { status: 400 });
  assert.throws(() => attendance.saveDay(otherCompany, second.id, '2026-10-04', {}, 'admin', permissions), { status: 404 });

  const day = attendance.saveDay(company, first.id, '2026-10-04', {
    actual_in: '22:30', actual_out: '05:30', manual_deduction: 2.5,
  }, 'admin', permissions);
  assert.equal(day.status, 'work');
  assert.deepEqual([day.worked_minutes, day.late_minutes, day.early_minutes], [420, 30, 30]);
  assert.deepEqual([day.automatic_deduction, day.deduction], [6.25, 8.75]);
  attendance.saveDay(company, first.id, '2026-10-05', { status: 'absent' }, 'admin', permissions);
  attendance.saveDay(company, first.id, '2026-10-06', { status: 'unpaid_leave', deduction_override: 0 }, 'admin', permissions);
  attendance.saveDay(company, first.id, '2026-10-07', { status: 'paid_leave' }, 'admin', permissions);
  attendance.saveDay(company, first.id, '2026-10-08', { actual_out: '06:00' }, 'admin', permissions);
  attendance.saveEmployee(company, { monthly_salary: 4500, effective_month: '2026-11' }, 'admin', permissions, first.id);
  const october = attendance.list(company, { month: '2026-10', person_id: first.id }, permissions);
  const firstSummary = october.employees.find(({ person_id }) => person_id === first.id).summary;
  assert.equal(october.days.length, 31);
  assert.equal(october.days.find(({ date }) => date === '2026-10-08').incomplete, true);
  assert.deepEqual([firstSummary.gross, firstSummary.deduction, firstSummary.net], [3000, 108.75, 2891.25]);
  assert.deepEqual([firstSummary.automatic_deduction, firstSummary.manual_deduction, firstSummary.override_adjustment], [206.25, 2.5, -100]);
  assert.equal(october.totals.net, 5891.25);
  assert.equal(attendance.list(company, { month: '2026-11' }, permissions).totals.gross, 7500);
  attendance.deleteSalaryTerm(company, first.id, '2026-11', 'admin', permissions);
  assert.equal(attendance.list(company, { month: '2026-11' }, permissions).totals.gross, 6000);
  attendance.deleteDay(company, first.id, '2026-10-05', 'admin', permissions);
  assert.equal(attendance.list(company, { month: '2026-10' }, permissions).totals.deduction, 8.75);
  attendance.deleteEmployee(company, first.id, 'admin', permissions);
  assert.ok(store.db.prepare('SELECT 1 FROM people WHERE id = ?').get(first.id));
  assert.deepEqual(attendance.list(otherCompany, { month: '2026-10' }, permissions).employees.map(({ person_id }) => person_id), [first.id]);
  assert.equal(store.db.prepare('SELECT count(*) AS count FROM attendance_days').get().count, 0);
  assert.ok(attendance.listAudit(permissions).some(({ event_type }) => event_type === 'delete'));
  assert.deepEqual(attendance.listAudit(new Set(['users:admin', 'owners:view'])), []);
});

test('attendance fingerprint numbers are optional, unique per company, and independent of salary terms', (t) => {
  const { attendance, company, otherCompany, first, second } = setup(t);
  const month = '2026-10';
  const employee = { effective_month: month, person_id: first.id, employee_code: '001', fingerprint_code: ' FP-٠١ ' };
  const added = attendance.saveEmployee(company, employee, 'admin', permissions);
  assert.equal(added.fingerprint_code, 'FP-01');
  assert.equal(attendance.saveEmployee(otherCompany, employee, 'admin', permissions).fingerprint_code, 'FP-01');
  assert.throws(() => attendance.saveEmployee(company, { ...employee, person_id: second.id,
    employee_code: '002', fingerprint_code: 'fp-01' }, 'admin', permissions), { status: 409 });
  const other = attendance.saveEmployee(company, { ...employee, person_id: second.id, employee_code: '002',
    fingerprint_code: '001' }, 'admin', permissions);
  assert.equal(other.fingerprint_code, added.employee_code);
  assert.throws(() => attendance.saveEmployee(company, { fingerprint_code: 123 }, 'admin', permissions, first.id), { status: 400 });

  const getSaved = () => attendance.list(company, { month }, permissions).employees.find(({ person_id }) => person_id === first.id);
  const { salary_terms: terms } = getSaved();
  attendance.saveEmployee(company, { effective_month: '2026-11', employee_code: '003' }, 'admin', permissions, first.id);
  assert.equal(getSaved().fingerprint_code, 'FP-01');
  attendance.saveEmployee(company, { effective_month: '2026-11', fingerprint_code: null }, 'admin', permissions, first.id);
  assert.equal(getSaved().fingerprint_code, null);
  assert.deepEqual(getSaved().salary_terms, terms);
  assert.deepEqual(attendance.listAudit(permissions)[0].changed_fields, ['fingerprint_code']);
});

test('actual punches correct previously absent days and recalculate the salary', (t) => {
  const { attendance, company, first } = setup(t);
  const month = '2026-10';
  const [correctedDate, explicitAbsenceDate, importedDate] = ['2026-10-05', '2026-10-06', '2026-10-07'];
  attendance.saveEmployee(company, { person_id: first.id, employee_code: '001', monthly_salary: 3000,
    effective_month: month, payroll_days: 30, scheduled_in: '08:00', scheduled_out: '16:00' }, 'admin', permissions);
  attendance.saveDays(company, first.id, {
    days: [correctedDate, explicitAbsenceDate, importedDate].map((date) => ({ date, status: 'absent' })),
  }, 'admin', permissions);
  const view = () => attendance.list(company, { month, person_id: first.id }, permissions);
  assert.deepEqual([view().totals.deduction, view().totals.net], [300, 2700]);

  const noted = attendance.saveDay(company, first.id, correctedDate, { notes: 'تمت مراجعة السجل' }, 'admin', permissions);
  assert.deepEqual([noted.status, noted.deduction], ['absent', 100]);
  const arrival = attendance.saveDay(company, first.id, correctedDate, { actual_in: '08:10' }, 'admin', permissions);
  assert.deepEqual([arrival.status, arrival.deduction], ['absent', 100]);
  const explicit = attendance.saveDay(company, first.id, explicitAbsenceDate, {
    status: 'absent', actual_in: '08:00', actual_out: '16:00',
  }, 'admin', permissions);
  assert.deepEqual([explicit.status, explicit.deduction], ['absent', 100]);

  attendance.saveDays(company, first.id, {
    days: [{ date: correctedDate, actual_out: '15:50' }],
  }, 'admin', permissions);
  const workbook = writeAttendanceWorkbook([{
    name: 'سجل الحضور', columns: ['الرقم الوظيفي', 'التاريخ', 'الحضور الفعلي', 'الانصراف الفعلي'].map((label) => ({ label })),
    rows: [['001', importedDate, '08:00', '16:00']],
  }]);
  assert.equal(attendance.importFile(company, workbook, 'admin', permissions).updated, 1);

  const { days, totals } = view();
  const corrected = days.find(({ date }) => date === correctedDate);
  const imported = days.find(({ date }) => date === importedDate);
  assert.deepEqual([corrected.status, corrected.late_minutes, corrected.early_minutes, corrected.deduction], ['work', 10, 10, 2.08]);
  assert.deepEqual([imported.status, imported.deduction], ['work', 0]);
  assert.deepEqual([totals.gross, totals.deduction, totals.net], [3000, 102.08, 2897.92]);
});

test('attendance deducts arrival lateness and reports time after the shift separately', (t) => {
  const { attendance, company, first } = setup(t);
  const month = '2026-10';
  attendance.saveEmployee(company, {
    person_id: first.id, employee_code: '001', monthly_salary: 3000, effective_month: month, payroll_days: 30,
    scheduled_in: '10:00', scheduled_out: '19:00', grace_minutes: 15,
    weekday_schedule: { 3: { scheduled_in: '22:00', scheduled_out: '06:00' } },
  }, 'admin', permissions);
  const logs = [
    { date: '2026-10-04', actual_in: '10:45', actual_out: '20:00' },
    { date: '2026-10-05', actual_in: '10:00', actual_out: '18:00' },
    { date: '2026-10-06', actual_in: '10:20' },
    { date: '2026-10-07', actual_in: '22:45', actual_out: '07:00' },
    { date: '2026-10-08', actual_in: '22:00', actual_out: '07:00' },
    { date: '2026-10-10', actual_in: '09:30', actual_out: '19:30' },
    { date: '2026-10-14', actual_in: '01:00', actual_out: '06:00' },
  ];
  attendance.saveDays(company, first.id, { days: logs }, 'admin', permissions);
  const { days, totals, employees } = attendance.list(company, { month, person_id: first.id }, permissions);
  const workdays = days.filter(({ recorded }) => recorded);
  assert.deepEqual(workdays.map(({ late_minutes, chargeable_late_minutes, worked_minutes, overtime_minutes, automatic_deduction }) =>
    [late_minutes, chargeable_late_minutes, worked_minutes, overtime_minutes, automatic_deduction]), [
    [45, 30, 495, 60, 5.56],
    [0, 0, 480, 0, 0],
    [20, 5, 0, 0, 0.93],
    [45, 30, 435, 60, 6.25],
    [720, 540, 0, 540, 100],
    [0, 0, 570, 30, 0],
    [180, 165, 300, 0, 34.38],
  ]);
  assert.equal(workdays[2].incomplete, true);
  assert.deepEqual(workdays.map(({ grace_minutes }) => grace_minutes), Array(logs.length).fill(15));
  assert.equal(workdays[4].late_after_grace_minutes, 705);
  assert.equal(employees[0].summary.late_after_grace_minutes, 935);
  assert.equal(totals.late_after_grace_minutes, 935);
  const scoped = attendance.list(company, { from: '2026-10-06', to: '2026-10-08', person_id: first.id }, permissions);
  assert.equal(scoped.totals.late_after_grace_minutes, 740);
  assert.deepEqual([totals.worked_minutes, totals.overtime_minutes, totals.deduction, totals.net],
    [2280, 690, 147.12, 2852.88]);

  const { tables } = attendance.pdfReport(company, { month, person_id: first.id }, permissions).sections[0];
  assert.match(tables[1].title, /إجمالي الوقت الإضافي بعد الدوام 11 س 30 د/);
  const totalLateColumn = tables[1].columns.findIndex(({ label }) => label === 'إجمالي التأخير بعد السماح (د)');
  assert.equal(tables[1].rows[0][totalLateColumn], 935);
  assert.ok(!tables.at(-1).columns.some(({ label }) => label.includes('إضافي')));
  const [{ cells: columns }] = readAttendanceWorkbook(attendance.exportReport(company, { month, person_id: first.id }, permissions).data).records;
  assert.ok(!columns.some((label) => label.includes('الوقت الإضافي')));
});

test('attendance imports Excel serial dates and times, rolls back invalid rows, and exports scoped workbooks', (t) => {
  const { attendance, company, first, second } = setup(t);
  attendance.saveEmployee(company, { person_id: first.id, employee_code: '001', monthly_salary: 2400,
    effective_month: '2026-10' }, 'admin', permissions);
  attendance.saveEmployee(company, { person_id: second.id, employee_code: '002', monthly_salary: 5000,
    effective_month: '2026-10' }, 'admin', permissions);
  const template = attendance.template(company, permissions);
  assert.match(template.mime_type, /spreadsheetml/);
  const [header] = readAttendanceWorkbook(template.data).records;
  assert.ok(!header.cells.some((label) => label.includes('المخطط')));
  const columns = header.cells.map((label) => ({ label }));
  const sheet = (rows) => writeAttendanceWorkbook([{ name: 'سجل الحضور', columns, rows }]);
  const serial = (Date.UTC(2026, 9, 5) - Date.UTC(1899, 11, 30)) / 86_400_000;
  const row = ['001', null, serial, 'دوام', 8.5 / 24, 16 / 24];
  const wrongRow = ['غير معروف', null, serial, 'غياب'];
  assert.throws(() => attendance.importFile(company, sheet([row, wrongRow]), 'admin', permissions),
    (error) => error.status === 400 && error.fields.row_3.includes('الموظف'));
  assert.equal(attendance.list(company, { month: '2026-10', person_id: first.id }, permissions).days[4].recorded, false);
  assert.deepEqual(attendance.importFile(company, sheet([row]), 'admin', permissions), { imported: 1, created: 1, updated: 0, unchanged: 0 });
  assert.deepEqual(attendance.importFile(company, sheet([row]), 'admin', permissions), { imported: 1, created: 0, updated: 0, unchanged: 1 });
  const csv = Buffer.from('employee_code,date,actual_out,notes,scheduled_in,scheduled_out\r\n001,2026-10-05,4:45 PM,"تصحيح، سجل",old,old\r\n');
  assert.deepEqual(attendance.importFile(company, csv, 'admin', permissions), { imported: 1, created: 0, updated: 1, unchanged: 0 });
  const report = attendance.exportReport(company, { month: '2026-10', person_id: first.id }, permissions);
  const records = readAttendanceWorkbook(report.data).records;
  assert.equal(records.length, 32);
  assert.ok(!records[0].cells.some((label) => /المخطط|المطبق/.test(label)));
  assert.equal(records[5].cells[records[0].cells.indexOf('الحضور الفعلي')], '08:30');
  assert.equal(records[5].cells[records[0].cells.indexOf('الانصراف الفعلي')], '16:45');
  assert.equal(records[5].cells[records[0].cells.indexOf('ملاحظات')], 'تصحيح، سجل');
  assert.ok(records.slice(1).every(({ cells }) => cells[0] === '001'));
  const combined = attendance.exportReport(company, { month: '2026-10' }, permissions);
  assert.equal(readAttendanceWorkbook(combined.data).records.length, 63);
});

test('employee device exports group punches into daily attendance and departure', (t) => {
  const { attendance, company, first, second } = setup(t);
  const month = '2026-10';
  attendance.saveEmployee(company, { person_id: first.id, employee_code: '001', effective_month: month }, 'admin', permissions);
  attendance.saveEmployee(company, { person_id: second.id, employee_code: '002', effective_month: month }, 'admin', permissions);
  attendance.saveDay(company, first.id, `${month}-09`, { actual_out: '16:00', notes: 'مراجعة سابقة' }, 'admin', permissions);
  const labels = ['الإسم', 'رقم البصمه', 'التاريخ والوقت'];
  const serial = (day, hour, minute = 0, second = 0) =>
    (Date.UTC(2026, 9, day, hour, minute, second) - Date.UTC(1899, 11, 30)) / 86_400_000;
  const deviceRow = (stamp, name = first.name, id = 'جهاز-20') => [name, id, stamp];
  const rows = [serial(5, 17), serial(5, 9), serial(5, 8, 15), serial(5, 18, 5), serial(5, 8, 15),
    serial(6, 12, 59, 59), serial(7, 15, 32), serial(8, 13), serial(9, 8, 20)].map((value) => deviceRow(value));
  const file = biometricXls(rows, labels);
  assert.throws(() => attendance.importFile(company, file, 'admin', permissions), { status: 400 });
  const results = attendance.importFile(company, file, 'admin', permissions, first.id);
  assert.deepEqual([results.imported, results.created, results.updated, results.unchanged], [5, 4, 1, 0]);
  assert.deepEqual([results.from, results.to], [`${month}-05`, `${month}-09`]);
  const profile = () => attendance.list(company, { month, person_id: first.id }, permissions);
  const days = profile().days.filter(({ recorded }) => recorded);
  assert.deepEqual(days.map(({ actual_in, actual_out, incomplete }) => [actual_in, actual_out, incomplete]), [
    ['08:15', '18:05', false], ['12:59', null, true], [null, '15:32', true], [null, '13:00', true], ['08:20', '16:00', false],
  ]);
  assert.equal(days.at(-1).notes, 'مراجعة سابقة');
  const retry = attendance.importFile(company, file, 'admin', permissions, first.id);
  assert.deepEqual([retry.created, retry.updated, retry.unchanged], [0, 0, 5]);

  const mixed = biometricXls([deviceRow(serial(10, 9)), deviceRow(serial(10, 18), second.name, 'جهاز-21')], labels);
  assert.throws(() => attendance.importFile(company, mixed, 'admin', permissions, first.id), { status: 400 });
  const invalid = biometricXls([deviceRow(serial(10, 9)), deviceRow('وقت غير صالح')], labels);
  assert.throws(() => attendance.importFile(company, invalid, 'admin', permissions, first.id), { status: 400 });
  assert.throws(() => attendance.importFile(company, file.subarray(0, 900), 'admin', permissions, first.id), { status: 400 });
  assert.equal(profile().days[9].recorded, false);
  assert.equal(attendance.list(company, { month, person_id: second.id }, permissions).days.some(({ recorded }) => recorded), false);
});

test('the employee template matches the device export and accepts combined timestamps', async (t) => {
  const { admin, origin } = await fixtures(t);
  const [company] = await admin.request('owners');
  const base = `owners/${company.id}/attendance`;
  const { person_options: [person] } = await admin.request(base);
  await admin.add(`${base}/employees`, { person_id: person.id, employee_code: 'EMP-01', effective_month: '2026-11' });
  const scope = new URLSearchParams({ person_id: person.id });
  const template = await admin.fetch(`${base}/template.xlsx?${scope}`);
  assert.equal(template.status, 200);
  const { records: [header] } = readAttendanceWorkbook(Buffer.from(await template.arrayBuffer()));
  const labels = Array.from(header.cells, (value) => value ?? '');
  assert.deepEqual(labels, ['الإسم', 'رقم البصمه', 'التاريخ والوقت', '', '', 'الرقم', '', 'رقم الكارت']);
  await admin.request(`${base}/template.xlsx?person_id=absent-employee`, { status: 404 });

  const serial = (Date.UTC(2026, 10, 25, 8, 45) - Date.UTC(1899, 11, 30)) / 86_400_000;
  const workbook = writeAttendanceWorkbook([{ name: 'Sheet 1', columns: labels.map((label) => ({ label })), rows: [
    [person.name, '0042', serial, null, null, 1, null, '0009'],
    [person.name, '0042', '25/11/2026 04:20:30 PM', null, null, 2, null, '0009'],
    [person.name, '0042', '2026-11-26 13:00:00'],
  ] }]);
  const upload = (suffix, file, type) => fetch(`${origin}/api/${base}/import${suffix}`, {
    method: 'POST', headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf, 'content-type': type }, body: file,
  });
  const mime = template.headers.get('content-type');
  const bulk = await upload('', workbook, mime);
  assert.equal(bulk.status, 400);
  const saved = await upload(`?${scope}`, workbook, mime);
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { imported: 2, created: 2, updated: 0, unchanged: 0, from: '2026-11-25', to: '2026-11-26' });
  const csv = Buffer.from(`الإسم,رقم البصمه,التاريخ والوقت\n${person.name},0042,27/11/2026 08:30\n`);
  const csvSaved = await upload(`?${scope}`, csv, 'text/csv');
  assert.equal(csvSaved.status, 200);
  const { days } = await admin.request(`${base}?${scope}&from=2026-11-25&to=2026-11-27`);
  assert.deepEqual(days.map(({ actual_in, actual_out }) => [actual_in, actual_out]), [
    ['08:45', '16:20'], [null, '13:00'], ['08:30', null],
  ]);

  const bulkTemplate = await admin.fetch(`${base}/template.xlsx?format=biometric`);
  assert.equal(bulkTemplate.status, 200);
  const { records: [bulkHeader] } = readAttendanceWorkbook(Buffer.from(await bulkTemplate.arrayBuffer()));
  assert.deepEqual(Array.from(bulkHeader.cells, (value) => value ?? ''), [...labels, 'الرقم الوظيفي']);
  await admin.request(`${base}/employees/${person.id}`, { method: 'PATCH', body: { fingerprint_code: '0042' } });
  const bulkSaved = await upload('', workbook, mime);
  assert.equal(bulkSaved.status, 200);
  assert.deepEqual(await bulkSaved.json(), {
    imported: 2, created: 0, updated: 0, unchanged: 2, from: '2026-11-25', to: '2026-11-26', employee_count: 1,
  });
});

test('a company biometric file matches employee or fingerprint numbers without mixing employees or partially importing errors', (t) => {
  const { attendance, company, otherCompany, first, second } = setup(t);
  const month = '2026-11';
  attendance.saveEmployee(company, { person_id: first.id, employee_code: '0042', fingerprint_code: 'BP-42',
    effective_month: month }, 'admin', permissions);
  attendance.saveEmployee(company, { person_id: second.id, employee_code: '0007', fingerprint_code: '0042',
    effective_month: month }, 'admin', permissions);
  attendance.saveEmployee(otherCompany, { person_id: first.id, employee_code: 'OTHER', effective_month: month }, 'admin', permissions);
  const labels = ['الإسم', 'رقم البصمه', 'التاريخ والوقت', 'الرقم الوظيفي'];
  const load = (rows) => attendance.importFile(company, biometricXls(rows, labels), 'admin', permissions);
  const day = `${month}-04`;
  const valid = [
    [first.name, ' bp-42 ', `${day} 18:20`],
    [null, 42, `${day} 08:40`, '٠٠٠٧'],
    [null, 7, `${day} 16:45`],
    [null, null, `${day} 09:05`, '0042'],
    [first.name, 'BP-42', `${day} 09:10`],
  ];
  assert.deepEqual(load(valid), {
    imported: 2, created: 2, updated: 0, unchanged: 0, from: day, to: day, employee_count: 2,
  });
  assert.equal(load(valid).unchanged, 2);
  const recorded = (person) => attendance.list(company, { month, person_id: person.id }, permissions).days.filter((entry) => entry.recorded);
  assert.deepEqual(recorded(first).map(({ actual_in, actual_out }) => [actual_in, actual_out]), [['09:05', '18:20']]);
  assert.deepEqual(recorded(second).map(({ actual_in, actual_out }) => [actual_in, actual_out]), [['08:40', '16:45']]);

  const nextDay = `${month}-05`;
  const invalidRows = [
    { row: [null, 42, `${nextDay} 10:00`], message: /يطابق أكثر من موظف/ },
    { row: [first.name, null, `${nextDay} 10:00`], message: /أدخل الرقم/ },
    { row: [null, null, `${nextDay} 10:00`, 'OTHER'], message: /غير مسجل/ },
    { row: [null, 'BP-42', `${nextDay} 10:00`, '0007'], message: /يشير إلى موظف آخر/ },
    { row: [null, 7, 'bad-date'], message: /تاريخ البصمة/ },
  ];
  for (const { row, message } of invalidRows) {
    assert.throws(() => load([[null, 'BP-42', `${nextDay} 09:00`], row]),
      (error) => error.status === 400 && message.test(error.fields.row_3));
  }
  assert.equal(recorded(first).length, 1);
  assert.equal(recorded(second).length, 1);

  const csv = Buffer.from(`رقم البصمة,التاريخ والوقت\nBP-42,${nextDay} 12:59\n7,${nextDay} 13:00\n`);
  assert.equal(attendance.importFile(company, csv, 'admin', permissions).employee_count, 2);
  assert.deepEqual([recorded(first).at(-1).actual_in, recorded(second).at(-1).actual_out], ['12:59', '13:00']);
});

test('weekday shifts and daily grace apply consistently to imported logs, batch edits and one-page PDFs', async (t) => {
  const { attendance, company, first, second, store } = setup(t);
  const month = '2026-10';
  const firstTerms = {
    person_id: first.id, employee_code: '001', monthly_salary: 3000, payroll_days: 30,
    effective_month: month, scheduled_in: '08:00', scheduled_out: '16:00',
    grace_minutes: 15, workdays: [0, 1, 2, 3, 4, 6],
    weekday_schedule: { 6: { scheduled_in: '09:30', scheduled_out: '17:30' } },
  };
  attendance.saveEmployee(company, firstTerms, 'admin', permissions);
  attendance.saveEmployee(company, { ...firstTerms, person_id: second.id, employee_code: '002' }, 'admin', permissions);
  const scoped = { month, person_id: first.id };
  const times = writeAttendanceWorkbook([{
    name: 'سجل الحضور', columns: ['تاريخ', 'وقت الحضور', 'وقت الانصراف'].map((label) => ({ label })),
    rows: [['2026-10-03', '09:45', '17:30'], ['2026-10-04', '08:25', '15:50']],
  }]);
  assert.throws(() => attendance.importFile(company, times, 'admin', permissions), { status: 400 });
  assert.equal(attendance.importFile(company, times, 'admin', permissions, first.id).created, 2);
  const view = () => attendance.list(company, scoped, permissions);
  const [, , saturday, sunday] = view().days;
  assert.deepEqual([saturday.expected_in, saturday.late_minutes, saturday.chargeable_late_minutes, saturday.deduction],
    ['09:30', 15, 0, 0]);
  assert.deepEqual([sunday.expected_in, sunday.late_minutes, sunday.chargeable_late_minutes, sunday.early_minutes, sunday.deduction],
    ['08:00', 25, 10, 10, 2.08]);
  assert.equal(attendance.list(company, { month, person_id: second.id }, permissions).days[2].recorded, false);
  const monday = { date: '2026-10-05', status: 'paid_leave' };
  const tuesday = { date: '2026-10-06', scheduled_in: '11:00', scheduled_out: '19:00', actual_in: '08:10', actual_out: '16:00' };
  assert.throws(() => attendance.saveDays(company, first.id, { days: [monday, { ...tuesday, actual_in: '25:00' }] }, 'admin', permissions),
    { status: 400 });
  assert.equal(view().days[4].recorded, false);
  attendance.saveDays(company, first.id, { days: [monday, tuesday] }, 'admin', permissions);
  const savedTuesday = view().days[5];
  assert.deepEqual([savedTuesday.expected_in, savedTuesday.expected_out, savedTuesday.actual_in, savedTuesday.actual_out],
    ['08:00', '16:00', '08:10', '16:00']);
  assert.equal(Object.hasOwn(savedTuesday, 'scheduled_in'), false);
  assert.equal(Object.hasOwn(savedTuesday, 'scheduled_out'), false);
  const storedTuesday = store.db.prepare(`SELECT scheduled_in, scheduled_out FROM attendance_days
    WHERE company_id = ? AND person_id = ? AND date = ?`).get(company, first.id, tuesday.date);
  assert.deepEqual([storedTuesday.scheduled_in, storedTuesday.scheduled_out], [null, null]);
  assert.equal(view().totals.net, 5997.92);
  attendance.saveEmployee(company, { effective_month: '2026-11', grace_minutes: 10 }, 'admin', permissions, first.id);
  assert.equal(view().employees[0].grace_minutes, 15);
  assert.equal(attendance.list(company, { month: '2026-11' }, permissions).employees[0].grace_minutes, 10);
  store.db.prepare('UPDATE people SET name = ? WHERE id = ?').run('اسم موظف طويل '.repeat(16), first.id);
  attendance.saveDay(company, first.id, '2026-10-05', { notes: 'ملاحظة طويلة '.repeat(75) }, 'admin', permissions);
  const weekdays = ['الخميس', 'الجمعة', 'السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء'];
  const expectedCalendar = Array.from({ length: 31 }, (_, index) =>
    [`${month}-${String(index + 1).padStart(2, '0')}`, weekdays[index % weekdays.length]]);
  const [{ cells: workbookLabels }, ...workbookRows] =
    readAttendanceWorkbook(attendance.exportReport(company, scoped, permissions).data).records;
  assert.deepEqual(reportCalendarRows(workbookLabels, workbookRows.map(({ cells }) => cells)), expectedCalendar);
  const employeePdf = attendance.pdfReport(company, scoped, permissions);
  const { columns, rows } = employeePdf.sections[0].tables.at(-1);
  const pdfLabels = columns.map(({ label }) => label);
  assert.deepEqual(reportCalendarRows(pdfLabels, rows), expectedCalendar);
  assert.ok(!workbookLabels.includes('التاريخ الهجري'));
  assert.equal(rows[0][pdfLabels.indexOf('التاريخ الهجري')], '20/04/1448');
  assert.match(employeePdf.subtitle, /20\/04\/1448 هـ إلى 20\/05\/1448 هـ/);
  assert.ok(!pdfLabels.some((label) => label.includes('مقرر')));
  assert.equal(pageCount(await buildReport(employeePdf)), 1);
  const companyPdf = attendance.pdfReport(company, { month }, permissions);
  const [companySummary] = companyPdf.sections[0].tables;
  const totalLateColumn = companySummary.columns.findIndex(({ label }) => label === 'إجمالي التأخير بعد السماح (د)');
  assert.equal(companySummary.rows.find((row) => row[1] === '001')[totalLateColumn], 10);
  assert.equal(companySummary.rows.find((row) => row[1] === '002')[totalLateColumn], 0);
  assert.equal(companySummary.rows.at(-1)[totalLateColumn], 10);
  assert.equal(pageCount(await buildReport(companyPdf)), 3);
  assert.throws(() => attendance.pdfReport(company, scoped, new Set(['owners:view'])), { status: 403 });
});

test('company attendance settings are effective by month and use employee schedules over legacy daily times', (t) => {
  const { attendance, company, otherCompany, first, second, store } = setup(t);
  const month = '2026-11';
  const defaultPolicy = attendance.getSettings(company, { month }, permissions);
  assert.deepEqual(defaultPolicy.rest_days, [5]);
  assert.equal(defaultPolicy.grace_minutes, 0);
  assert.throws(() => attendance.saveSettings(company, { rest_days: [7] }, 'admin', permissions), { status: 400 });
  assert.throws(() => attendance.saveSettings(company, {}, 'admin', new Set(['owners:view', 'attendance:view'])), { status: 403 });
  attendance.saveSettings(company, {
    effective_month: month, rest_days: [5, 6], grace_minutes: 15, scheduled_in: '08:00', scheduled_out: '16:00', payroll_days: 30,
  }, 'admin', permissions);
  assert.deepEqual(attendance.getSettings(otherCompany, { month }, permissions), defaultPolicy);
  assert.deepEqual(attendance.getSettings(company, { month: '2026-10' }, permissions), defaultPolicy);
  const shared = { monthly_salary: 3000, effective_month: '2026-10' };
  attendance.saveEmployee(company, { ...shared, person_id: first.id, employee_code: '101' }, 'admin', permissions);
  attendance.saveEmployee(company, { ...shared, person_id: second.id, employee_code: '102', grace_minutes: 10,
    weekday_modes: { 5: 'work', 2: 'off' }, weekday_schedule: { 5: { scheduled_in: '09:00', scheduled_out: '17:00' } },
  }, 'admin', permissions);
  const firstFriday = attendance.saveDay(company, first.id, '2026-11-06', { actual_in: '09:20', actual_out: '17:00' }, 'admin', permissions);
  assert.equal(firstFriday.expected_in, null);
  assert.equal(firstFriday.deduction, 0);
  const secondFriday = attendance.saveDay(company, second.id, '2026-11-06', { actual_in: '09:20', actual_out: '17:00' }, 'admin', permissions);
  assert.deepEqual([secondFriday.expected_in, secondFriday.chargeable_late_minutes, secondFriday.deduction], ['09:00', 10, 2.08]);
  store.db.prepare(`UPDATE attendance_days SET scheduled_in = ?, scheduled_out = ?
    WHERE company_id = ? AND person_id = ? AND date = ?`).run('09:15', '17:00', company, second.id, '2026-11-06');
  const legacy = attendance.list(company, { month, person_id: second.id }, permissions).days[5];
  assert.deepEqual([legacy.expected_in, legacy.deduction], ['09:00', 2.08]);
  const edited = attendance.saveDay(company, second.id, '2026-11-06', { notes: 'تمت المراجعة' }, 'admin', permissions);
  assert.deepEqual([edited.expected_in, edited.deduction], ['09:00', 2.08]);
  assert.equal(store.db.prepare(`SELECT scheduled_in FROM attendance_days
    WHERE company_id = ? AND person_id = ? AND date = ?`).get(company, second.id, '2026-11-06').scheduled_in, '09:15');
  const sunday = attendance.saveDay(company, first.id, '2026-11-08', { actual_in: '08:20', actual_out: '16:00' }, 'admin', permissions);
  assert.deepEqual([sunday.expected_in, sunday.chargeable_late_minutes, sunday.deduction], ['08:00', 5, 1.04]);
  const firstReport = attendance.list(company, { month, person_id: first.id }, permissions);
  assert.equal(firstReport.days[6].status, 'off');
  assert.equal(firstReport.employees[0].grace_minutes_override, null);
  assert.equal(firstReport.employees[0].effective_payroll_days, 30);
  assert.equal(firstReport.totals.net, 5996.88);
  attendance.saveEmployee(company, { effective_month: month, grace_minutes: null }, 'admin', permissions, second.id);
  assert.equal(attendance.list(company, { month }, permissions).employees[1].grace_minutes, 15);
  assert.ok(attendance.listAudit(permissions).some(({ changed_fields }) => changed_fields.includes('company_settings')));
});

test('attendance ranges clip days and exports and use the payroll terms of each month', (t) => {
  const { attendance, company, first, second } = setup(t);
  const october = '2026-10';
  const november = '2026-11';
  attendance.saveSettings(company, {
    effective_month: october, rest_days: [5], scheduled_in: '08:00', scheduled_out: '16:00', payroll_days: 30,
  }, 'admin', permissions);
  attendance.saveSettings(company, {
    effective_month: november, rest_days: [1, 5], scheduled_in: '09:00', scheduled_out: '17:00', grace_minutes: 15,
  }, 'admin', permissions);
  attendance.saveEmployee(company, { person_id: first.id, employee_code: '401', effective_month: october,
    monthly_salary: 3000 }, 'admin', permissions);
  attendance.saveEmployee(company, { effective_month: november, monthly_salary: 6000,
    scheduled_in: '10:00', scheduled_out: '18:00' }, 'admin', permissions, first.id);
  attendance.saveEmployee(company, { person_id: second.id, employee_code: '402', effective_month: october,
    monthly_salary: 3100 }, 'admin', permissions);
  attendance.saveEmployee(company, { effective_month: november, monthly_salary: 6200 }, 'admin', permissions, second.id);
  const logs = [
    { date: '2026-10-29', status: 'absent' },
    { date: '2026-10-31', actual_in: '08:20', actual_out: '16:00' },
    { date: '2026-11-01', actual_in: '10:20', actual_out: '18:00' },
    { date: '2026-11-02', status: 'absent' },
    { date: '2026-11-03', status: 'paid_leave', manual_deduction: 20 },
  ];
  assert.equal(attendance.saveDays(company, first.id, { days: logs }, 'admin', permissions).updated, 5);

  const range = { from: '2026-10-30', to: '2026-11-02' };
  const scoped = { ...range, person_id: first.id };
  const result = attendance.list(company, scoped, permissions);
  assert.deepEqual([result.from, result.to, result.month], [range.from, range.to, november]);
  const expectedCalendar = [
    ['2026-10-30', 'الجمعة'], ['2026-10-31', 'السبت'], ['2026-11-01', 'الأحد'], ['2026-11-02', 'الاثنين'],
  ];
  const dates = expectedCalendar.map(([date]) => date);
  assert.deepEqual(result.days.map(({ date }) => date), dates);
  assert.equal(result.days[0].status, 'off');
  for (const [day, expected] of [[result.days[1], ['08:00', 20, 4.17]], [result.days[2], ['10:00', 5, 2.08]]]) {
    assert.deepEqual([day.expected_in, day.chargeable_late_minutes, day.deduction], expected);
  }
  const secondCalendar = attendance.list(company, { ...range, person_id: second.id }, permissions).days;
  assert.deepEqual([secondCalendar[1].expected_in, secondCalendar[2].expected_in, secondCalendar[3].status],
    ['08:00', '09:00', 'off']);

  const summary = result.employees.find(({ person_id }) => person_id === first.id).summary;
  assert.deepEqual([summary.work_days, summary.absent_days, summary.paid_leave_days, summary.off_days], [2, 1, 0, 1]);
  assert.deepEqual([summary.late_deduction, summary.automatic_deduction, result.totals.late_deduction], [6.25, 206.25, 6.25]);
  assert.deepEqual([summary.gross, summary.deduction, summary.net], [593.55, 206.25, 387.3]);
  assert.deepEqual([result.totals.employee_count, result.totals.gross, result.totals.deduction, result.totals.net],
    [2, 1206.88, 206.25, 1000.63]);

  const month = attendance.list(company, { month: october, person_id: first.id }, permissions);
  const fullMonthRange = attendance.list(company, { from: '2026-10-01', to: '2026-10-31', person_id: first.id }, permissions);
  assert.equal(month.days.length, 31);
  assert.deepEqual(month.days, fullMonthRange.days);
  assert.deepEqual(month.totals, fullMonthRange.totals);

  const [{ cells: employeeLabels }, ...employeeRows] =
    readAttendanceWorkbook(attendance.exportReport(company, scoped, permissions).data).records;
  const [{ cells: companyLabels }, ...companyRows] =
    readAttendanceWorkbook(attendance.exportReport(company, range, permissions).data).records;
  assert.deepEqual(reportCalendarRows(employeeLabels, employeeRows.map(({ cells }) => cells)), expectedCalendar);
  assert.ok(employeeRows.every(({ cells }) => cells[0] === '401'));
  for (const employeeCode of ['401', '402']) {
    const rows = companyRows.filter(({ cells }) => cells[0] === employeeCode).map(({ cells }) => cells);
    assert.deepEqual(reportCalendarRows(companyLabels, rows), expectedCalendar);
  }
  const pdf = attendance.pdfReport(company, scoped, permissions);
  assert.equal(pdf.sections.length, 1);
  assert.ok(pdf.filename.includes(range.from) && pdf.filename.includes(range.to));
  const companyPdf = attendance.pdfReport(company, range, permissions);
  assert.equal(companyPdf.sections.length, 3);
  for (const section of [...pdf.sections, ...companyPdf.sections.slice(1)]) {
    const { columns, rows } = section.tables.at(-1);
    assert.deepEqual(reportCalendarRows(columns.map(({ label }) => label), rows), expectedCalendar);
  }
});

test('cross-month payroll cycles pay one monthly salary and weight terms by their effective days', (t) => {
  const { attendance, company, first, second } = setup(t);
  const october = '2026-10';
  const november = '2026-11';
  attendance.saveSettings(company, { effective_month: october, scheduled_in: '10:00', scheduled_out: '19:00',
    grace_minutes: 15, payroll_days: 30 }, 'admin', permissions);
  attendance.saveSettings(company, { effective_month: november, scheduled_in: '09:00', scheduled_out: '17:00',
    grace_minutes: 20, payroll_days: 25 }, 'admin', permissions);
  attendance.saveEmployee(company, { person_id: first.id, employee_code: '411', effective_month: october,
    monthly_salary: 1500 }, 'admin', permissions);
  attendance.saveEmployee(company, { person_id: second.id, employee_code: '412', effective_month: october,
    monthly_salary: 1500 }, 'admin', permissions);
  attendance.saveEmployee(company, { effective_month: november, monthly_salary: 1800 }, 'admin', permissions, second.id);
  attendance.saveDays(company, first.id, { days: [
    { date: '2026-10-31', actual_in: '10:17', actual_out: '19:00' },
    { date: '2026-11-24', actual_in: '09:35', actual_out: '17:00' },
  ] }, 'admin', permissions);

  const query = { from: '2026-10-26', to: '2026-11-24', person_id: first.id };
  const result = attendance.list(company, query, permissions);
  assert.equal(result.payroll_cycle_days, 30);
  assert.equal(result.days.length, 30);
  assert.deepEqual(result.days.filter(({ recorded }) => recorded).map(({ expected_in, grace_minutes, deduction }) =>
    [expected_in, grace_minutes, deduction]), [['10:00', 15, 0.19], ['09:00', 20, 1.88]]);
  const fixed = result.employees.find(({ person_id }) => person_id === first.id);
  assert.deepEqual([fixed.summary.gross, fixed.summary.deduction, fixed.summary.net], [1500, 2.07, 1497.93]);
  assert.deepEqual(fixed.payroll_periods.map(({ gross }) => gross), [300, 1200]);
  assert.equal(result.employees.find(({ person_id }) => person_id === second.id).summary.gross, 1740);
  assert.equal(result.totals.gross, 3240);

  const monthly = attendance.list(company, { ...query, from: '2026-10-25' }, permissions);
  assert.equal(monthly.payroll_cycle_days, 31);
  assert.deepEqual(monthly.employees.find(({ person_id }) => person_id === first.id).payroll_periods.map(({ gross }) => gross),
    [338.71, 1161.29]);
  assert.equal(monthly.employees.find(({ person_id }) => person_id === second.id).summary.gross, 1732.26);
  const shortMonth = attendance.list(company, { ...query, from: '2027-01-31', to: '2027-02-28' }, permissions);
  assert.equal(shortMonth.payroll_cycle_days, 29);
  assert.equal(shortMonth.employees.find(({ person_id }) => person_id === first.id).summary.gross, 1500);

  const pdf = attendance.pdfReport(company, query, permissions);
  assert.match(pdf.subtitle, /دورة رواتب شهرية \(30 يومًا\)/);
  assert.deepEqual(pdf.sections[0].tables[0].rows[0], ['1,500.00', '2.07', '0.00', '0.00', '2.07', '1,497.93']);
});

test('attendance defaults to 30 payroll days and respects effective overrides', (t) => {
  const { attendance, company, first, second } = setup(t);
  const october = '2026-10';
  const november = '2026-11';
  const defaultPolicy = attendance.getSettings(company, { month: october }, permissions);
  assert.equal(defaultPolicy.payroll_days, null);
  assert.equal(defaultPolicy.effective_payroll_days, 30);
  attendance.saveSettings(company, { effective_month: november, payroll_days: 25 }, 'admin', permissions);
  const restoredPolicy = attendance.saveSettings(company, { effective_month: '2026-12', payroll_days: null }, 'admin', permissions);
  assert.equal(restoredPolicy.payroll_days, null);
  assert.equal(restoredPolicy.effective_payroll_days, 30);
  attendance.saveEmployee(company, { person_id: first.id, employee_code: '501', effective_month: october,
    monthly_salary: 1500 }, 'admin', permissions);
  attendance.saveEmployee(company, { effective_month: november, payroll_days: 1 }, 'admin', permissions, first.id);
  attendance.saveEmployee(company, { person_id: second.id, employee_code: '502', effective_month: november,
    monthly_salary: 1500 }, 'admin', permissions);
  const defaultDeduction = attendance.saveDay(company, first.id, '2026-10-31', { status: 'absent' }, 'admin', permissions);
  assert.equal(defaultDeduction.deduction, 50);
  attendance.saveDay(company, first.id, '2026-11-01', { status: 'absent' }, 'admin', permissions);

  const result = attendance.list(company, { from: '2026-10-31', to: '2026-11-01', person_id: first.id }, permissions);
  const firstView = result.employees.find(({ person_id }) => person_id === first.id);
  const secondView = result.employees.find(({ person_id }) => person_id === second.id);
  assert.deepEqual(firstView.payroll_periods, [
    { month: october, payroll_days: 30, covered_days: 1, calendar_days: 31, monthly_salary: 1500, gross: 48.39, daily_wage: 50 },
    { month: november, payroll_days: 1, covered_days: 1, calendar_days: 30, monthly_salary: 1500, gross: 50, daily_wage: 1500 },
  ]);
  assert.deepEqual(secondView.payroll_periods, [
    { month: october, payroll_days: 30, covered_days: 1, calendar_days: 31, monthly_salary: null, gross: null, daily_wage: null },
    { month: november, payroll_days: 25, covered_days: 1, calendar_days: 30, monthly_salary: 1500, gross: 50, daily_wage: 60 },
  ]);
  assert.deepEqual(result.days.map(({ deduction }) => deduction), [50, 1500]);
  assert.deepEqual([firstView.summary.gross, firstView.summary.deduction, firstView.summary.net], [98.39, 1550, -1451.61]);
});

test('attendance date ranges validate calendar bounds and support a year of batch edits', (t) => {
  const { attendance, company, first } = setup(t);
  attendance.saveEmployee(company, { person_id: first.id, employee_code: '401', effective_month: '2024-01' }, 'admin', permissions);
  const invalidRanges = [
    { from: '2026-11-01' }, { to: '2026-11-01' },
    { from: '2026-02-29', to: '2026-03-01' },
    { from: '2026-11-02', to: '2026-11-01' },
    { from: '2024-01-01', to: '2025-01-01' },
  ];
  for (const range of invalidRanges) assert.throws(() => attendance.list(company, range, permissions), { status: 400 });
  assert.throws(() => attendance.exportReport(company, invalidRanges[0], permissions), { status: 400 });
  assert.throws(() => attendance.pdfReport(company, invalidRanges[1], permissions), { status: 400 });

  const leapYear = { from: '2024-01-01', to: '2024-12-31', person_id: first.id };
  const { days } = attendance.list(company, leapYear, permissions);
  assert.equal(days.length, 366);
  assert.deepEqual([days[0].date, days[59].date, days.at(-1).date], [leapYear.from, '2024-02-29', leapYear.to]);
  const updates = days.map(({ date }) => ({ date, status: 'off' }));
  assert.equal(attendance.saveDays(company, first.id, { days: updates }, 'admin', permissions).updated, 366);
  const leapDay = attendance.list(company, { from: '2024-02-29', to: '2024-02-29', person_id: first.id }, permissions);
  assert.deepEqual(leapDay.days.map(({ date, recorded, status }) => [date, recorded, status]), [['2024-02-29', true, 'off']]);
});

test('upgrading keeps the configured weekdays, grace and shifts of existing employees', (t) => {
  const store = new Store(':memory:');
  t.after(() => store.close());
  store.migrate(12);
  store.seed();
  const { id: company } = store.db.prepare("SELECT id FROM owners WHERE type = 'company' LIMIT 1").get();
  const { id: person } = store.db.prepare('SELECT id FROM people LIMIT 1').get();
  store.db.prepare('INSERT INTO attendance_employees VALUES (?, ?, ?, ?)').run(company, person, '123', '123');
  const shift = { 6: { scheduled_in: '09:00', scheduled_out: '17:00' } };
  store.db.prepare(`INSERT INTO attendance_terms (company_id, person_id, effective_month, salary_cents, payroll_days,
    scheduled_in, scheduled_out, workdays, grace_minutes, weekday_schedule) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(company, person, '2026-10', 300000, 30, '08:00', '16:00', '[1,3,6]', 0, JSON.stringify(shift));
  store.migrate();
  const attendance = new Attendance(store);
  attendance.saveSettings(company, { effective_month: '2026-10', rest_days: [5, 6], grace_minutes: 12 }, 'admin', permissions);
  const migrated = attendance.list(company, { month: '2026-10', person_id: person }, permissions);
  assert.equal(migrated.employees[0].fingerprint_code, null);
  assert.deepEqual(migrated.employees[0].workdays, [1, 3, 6]);
  assert.deepEqual(migrated.employees[0].weekday_schedule, shift);
  assert.equal(migrated.employees[0].grace_minutes_override, 0);
  assert.equal(migrated.days[2].expected_in, '09:00');
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('company attendance API enforces permissions and supports the payroll workflow', async (t) => {
  const { origin, admin } = await fixtures(t);
  const [company, otherCompany] = await admin.request('owners');
  const base = `owners/${company.id}/attendance`;
  const month = '2026-10';
  const attendance = await admin.request(`${base}?month=${month}`);
  const [person] = attendance.person_options;
  const individual = `${base}/employees/${person.id}`;
  const day = `${individual}/days/${month}-05`;
  const employee = { person_id: person.id, employee_code: 'A-001', effective_month: month, monthly_salary: 3000,
    payroll_days: 30, scheduled_in: '08:00', scheduled_out: '16:00' };
  const viewer = new Client(origin);
  await viewer.login('viewer', 'demo-viewer');
  await viewer.request(base, { status: 403 });
  const policyRoute = `${base}/settings`;
  await viewer.request(policyRoute, { status: 403 });
  await admin.request(policyRoute, { method: 'PATCH', status: 403, includeCsrf: false, body: { effective_month: month } });
  await admin.request(policyRoute, { method: 'PATCH', body: { effective_month: month, rest_days: [5, 6], grace_minutes: 15 } });
  const policy = await admin.request(`${policyRoute}?month=${month}`);
  assert.equal(policy.grace_minutes, 15);
  assert.deepEqual(policy.rest_days, [5, 6]);
  await viewer.request(`${base}/employees`, { method: 'POST', body: employee, status: 403 });
  await admin.request(`${base}/employees`, { method: 'POST', body: employee, status: 403, includeCsrf: false });
  await admin.request(`${base}/employees`, { method: 'POST', body: employee, status: 201 });
  await admin.request(`owners/${otherCompany.id}/attendance?person_id=${person.id}`, { status: 404 });

  const template = await admin.fetch(`${base}/template.xlsx`);
  assert.equal(template.status, 200);
  assert.match(template.headers.get('content-type'), /spreadsheetml/);
  const [header] = readAttendanceWorkbook(Buffer.from(await template.arrayBuffer())).records;
  const workbook = writeAttendanceWorkbook([{ name: 'سجل الحضور', columns: header.cells.map((label) => ({ label })),
    rows: [['A-001', null, `${month}-05`, 'دوام', '09:00', '16:00']] }]);
  const upload = await fetch(`${origin}/api/${base}/import`, {
    method: 'POST', headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf, 'content-type': template.headers.get('content-type') },
    body: workbook,
  });
  assert.equal(upload.status, 200);
  assert.deepEqual(await upload.json(), { imported: 1, created: 1, updated: 0, unchanged: 0 });
  const corrected = await admin.request(day, { method: 'PATCH', body: { deduction_override: 4.5 } });
  assert.deepEqual([corrected.automatic_deduction, corrected.deduction], [9.38, 4.5]);
  const report = await admin.fetch(`${base}/report.xlsx?month=${month}&person_id=${person.id}`);
  assert.equal(report.status, 200);
  assert.match(report.headers.get('content-disposition'), /attachment.*xlsx/);
  const exported = readAttendanceWorkbook(Buffer.from(await report.arrayBuffer())).records;
  assert.equal(exported[5].cells[exported[0].cells.indexOf('الخصم المعتمد')], 4.5);
  const scopedUpload = await fetch(`${origin}/api/${base}/import?person_id=${person.id}`, {
    method: 'POST', headers: { cookie: admin.cookie, 'x-csrf-token': admin.csrf, 'content-type': 'text/csv' },
    body: `date,actual_in,actual_out\n${month}-06,08:10,16:00\n`,
  });
  assert.equal(scopedUpload.status, 200);
  assert.equal((await scopedUpload.json()).created, 1);
  await admin.request(`${individual}/days`, { method: 'PATCH', body: {
    days: [{ date: `${month}-05`, notes: 'تمت المراجعة' }, { date: `${month}-06`, deduction_override: 0 }],
  } });
  for (const [query, pages] of [[`month=${month}&person_id=${person.id}`, 1], [`month=${month}`, 2]]) {
    const pdf = await admin.fetch(`${base}/report.pdf?${query}`);
    assert.equal(pdf.status, 200);
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal(pageCount(Buffer.from(await pdf.arrayBuffer())), pages);
  }
  await viewer.request(`${base}/report.pdf?month=${month}`, { status: 403 });
  await admin.request(individual, { method: 'PATCH', body: { effective_month: '2026-11', monthly_salary: 3200 } });
  await admin.request(`${individual}/salary/2026-11`, { method: 'DELETE' });
  const previous = await admin.request(`${base}?month=2026-11`);
  assert.equal(previous.employees[0].monthly_salary, 3000);
  assert.equal(previous.employees[0].salary_terms.length, 1);
  await admin.request(day, { method: 'DELETE' });
  await admin.request(individual, { method: 'DELETE' });
  const audit = await admin.request('audit');
  assert.ok(audit.some(({ kind, event_type }) => kind === 'attendance' && event_type === 'import'));
});
