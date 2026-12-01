export function configureDatabaseMode(db, demo) {
  const mode = demo ? 'demo' : 'live';
  db.exec('BEGIN IMMEDIATE');
  try {
    const existing = db.prepare("SELECT value FROM app_metadata WHERE key = 'mode'").get();
    const legacyData = !existing && demo && db.prepare(`
      SELECT EXISTS(SELECT 1 FROM users) OR EXISTS(SELECT 1 FROM cars)
        OR EXISTS(SELECT 1 FROM owners) OR EXISTS(SELECT 1 FROM people) AS has_data
    `).get().has_data;
    if ((existing && existing.value !== mode) || legacyData) {
      throw new Error('استخدم قاعدة مستقلة لبيئة التجربة. وضع التشغيل لا يطابق قاعدة البيانات.');
    }
    if (!existing) db.prepare("INSERT INTO app_metadata VALUES ('mode', ?)").run(mode);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
