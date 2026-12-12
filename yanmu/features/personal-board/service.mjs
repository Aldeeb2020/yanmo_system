import { randomUUID } from 'node:crypto';
import { DomainError } from '../../shared/domain.mjs';
import { input, requireBody, validation } from '../../shared/input.mjs';

const cardTypes = ['note', 'todo'];
const colors = ['sand', 'rose', 'mint', 'sky', 'lavender'];
const maxPosition = 200_000;
const maxItems = 50;
const publicColumns = 'id, type, title, body, items, color, x, y, created_at, updated_at';

function publicCard(row) {
  return { ...row, items: JSON.parse(row.items) };
}

function checklist(value, errors) {
  if (!Array.isArray(value) || value.length > maxItems) {
    errors.items = `أدخل قائمة لا تتجاوز ${maxItems} مهمة.`;
    return [];
  }
  const seen = new Set();
  const items = [];
  for (const item of value) {
    const text = typeof item?.text === 'string' ? item.text.trim() : '';
    const id = item?.id === undefined ? randomUUID() : item.id;
    const done = item?.done ?? false;
    if (!text || text.length > 240 || typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id) ||
        typeof done !== 'boolean' || seen.has(id)) {
      errors.items = 'راجع قائمة المهام. لكل مهمة نص من 1 إلى 240 حرفًا ومعرّف مستقل.';
      return [];
    }
    seen.add(id);
    items.push({ id, text, done });
  }
  return items;
}

function cardValues(payload, prior = { type: 'note', color: 'sand', x: 0, y: 0, items: [] }) {
  requireBody(payload);
  const errors = {};
  const read = input(payload, prior, errors);
  const type = read('type', { required: true, options: cardTypes });
  const title = read('title', { max: 100 }) ?? '';
  const body = read('body', { max: 4000 }) ?? '';
  const color = read('color', { required: true, options: colors });
  const items = Object.hasOwn(payload, 'items') ? checklist(payload.items, errors) : prior.items;
  if (type === 'note' && items.length) errors.items = 'أضف المهام إلى بطاقة قائمة المهام.';

  const position = {};
  for (const axis of ['x', 'y']) {
    const number = Object.hasOwn(payload, axis) ? payload[axis] : prior[axis];
    if (typeof number !== 'number' || !Number.isFinite(number)) errors[axis] = 'أدخل إحداثيًا صحيحًا.';
    else position[axis] = Math.min(maxPosition, Math.max(0, Math.round(number)));
  }
  if (Object.keys(errors).length) throw validation(errors);
  return { type, title, body, items, color, ...position };
}

function missingCard() {
  return new DomainError('البطاقة غير موجودة.', 404);
}

export class PersonalBoard {
  constructor(store) {
    this.store = store;
    this.db = store.db;
  }

  list(userId) {
    const rows = this.db.prepare(`SELECT ${publicColumns} FROM personal_board_cards
      WHERE user_id = ? ORDER BY created_at, id`).all(userId);
    return { cards: rows.map(publicCard) };
  }

  create(userId, payload) {
    const card = cardValues(payload);
    const now = new Date().toISOString();
    const row = this.db.prepare(`INSERT INTO personal_board_cards
      (id, user_id, type, title, body, items, color, x, y, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING ${publicColumns}`)
      .get(randomUUID(), userId, card.type, card.title, card.body, JSON.stringify(card.items), card.color, card.x, card.y, now, now);
    return publicCard(row);
  }

  update(userId, id, payload) {
    return this.store.transaction(() => {
      const prior = this.db.prepare(`SELECT ${publicColumns} FROM personal_board_cards WHERE user_id = ? AND id = ?`).get(userId, id);
      if (!prior) throw missingCard();
      const card = cardValues(payload, publicCard(prior));
      const items = JSON.stringify(card.items);
      const updated = this.db.prepare(`UPDATE personal_board_cards SET
        type = ?, title = ?, body = ?, items = ?, color = ?, x = ?, y = ?, updated_at = ?
        WHERE user_id = ? AND id = ? RETURNING ${publicColumns}`)
        .get(card.type, card.title, card.body, items, card.color, card.x, card.y, new Date().toISOString(), userId, id);
      return publicCard(updated);
    });
  }

  delete(userId, id) {
    if (!this.db.prepare('DELETE FROM personal_board_cards WHERE user_id = ? AND id = ?').run(userId, id).changes) {
      throw missingCard();
    }
    return { ok: true };
  }
}
