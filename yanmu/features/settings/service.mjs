import { requireBody, validation } from '../../shared/input.mjs';

const metadataKey = 'follow_up_settings';
const sourceKeys = [
  'insurance', 'inspection', 'registration', 'residency', 'national_id',
  'assets', 'company_documents', 'car_documents', 'people_documents',
];

function sourcePatch(payload) {
  requireBody(payload);
  const followUp = payload.follow_up;
  requireBody(followUp);
  requireBody(followUp.sources);
  if (Object.keys(payload).some((key) => key !== 'follow_up') || Object.keys(followUp).some((key) => key !== 'sources')) {
    throw validation({ follow_up: 'أرسل مصادر المتابعة فقط.' });
  }
  const entries = Object.entries(followUp.sources);
  if (!entries.length) throw validation({ 'follow_up.sources': 'حدّد مصدر متابعة واحدًا على الأقل.' });
  const errors = {};
  for (const [key, enabled] of entries) {
    if (!sourceKeys.includes(key)) errors['follow_up.sources'] = 'مصدر المتابعة غير معروف.';
    else if (typeof enabled !== 'boolean') errors[`follow_up.sources.${key}`] = 'اختر التفعيل أو الإيقاف.';
  }
  if (Object.keys(errors).length) throw validation(errors);
  return followUp.sources;
}

export class Settings {
  constructor(store) {
    this.store = store;
    this.db = store.db;
  }

  followUp() {
    const row = this.db.prepare('SELECT value FROM app_metadata WHERE key = ?').get(metadataKey);
    const saved = row ? JSON.parse(row.value) : null;
    return {
      sources: Object.fromEntries(sourceKeys.map((key) => [key, saved?.sources?.[key] !== false])),
      updated_at: saved?.updated_at ?? null,
      updated_by: saved?.updated_by ?? null,
    };
  }

  updateFollowUp(payload, actor) {
    const patch = sourcePatch(payload);
    return this.store.transaction(() => {
      const previous = this.followUp().sources;
      const followUp = {
        sources: { ...previous, ...patch },
        updated_at: new Date().toISOString(),
        updated_by: actor.name || actor.login,
      };
      this.db.prepare(`INSERT INTO app_metadata (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(metadataKey, JSON.stringify(followUp));
      this.store.auditLog?.settings(previous, followUp.sources, actor.login);
      return followUp;
    });
  }
}
