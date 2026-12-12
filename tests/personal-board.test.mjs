import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, fixtures } from './helpers.mjs';

test('personal board cards persist and remain private to their account, including across account restoration', async (t) => {
  const { origin, admin } = await fixtures(t);
  const route = 'personal-board';
  const login = 'board-test-user';
  const password = 'board-test-password-57';
  const account = await admin.add('users', { login, name: 'صاحب لوحة الاختبار', password, permissions: [] });
  const owner = new Client(origin);
  await owner.login(login, password);
  await new Client(origin).request(route, { status: 401 });

  const privateTitle = 'ملاحظة صاحب الحساب الخاصة';
  const note = await owner.add(route, { type: 'note', title: privateTitle, body: 'نص الملاحظة', x: 36.8, y: -10 });
  assert.deepEqual([note.x, note.y, note.color, note.items], [37, 0, 'sand', []]);
  const todo = await owner.add(route, { type: 'todo', color: 'mint', items: [{ text: 'اتصال' }] });
  assert.deepEqual(todo.items, [{ id: todo.items[0].id, text: 'اتصال', done: false }]);
  const adminCard = await admin.add(route, { title: 'ملاحظة المدير', color: 'sky', user_id: account.id });
  assert.deepEqual(await admin.request(route), { cards: [adminCard] });
  await admin.request(`${route}/${note.id}`, { method: 'PATCH', body: { x: 5 }, status: 404 });
  await admin.request(`${route}/${todo.id}`, { method: 'DELETE', status: 404 });
  await owner.request(`${route}/${adminCard.id}`, { method: 'DELETE', status: 404 });
  await owner.request(`${route}/${todo.id}`, { method: 'PATCH', body: { x: 20 }, includeCsrf: false, status: 403 });

  const todoPath = `${route}/${todo.id}`;
  await Promise.all([
    owner.request(todoPath, { method: 'PATCH', body: { items: [{ ...todo.items[0], done: true }] } }),
    owner.request(todoPath, { method: 'PATCH', body: { x: 260, y: 125 } }),
  ]);
  const rejected = await owner.request(todoPath, { method: 'PATCH', body: { x: 'invalid', items: [{ text: '' }] }, status: 400 });
  assert.ok(rejected.fields.x && rejected.fields.items);
  const freshSession = new Client(origin);
  await freshSession.login(login, password);
  const { cards } = await freshSession.request(route);
  const savedTodo = cards.find(({ id }) => id === todo.id);
  assert.deepEqual([savedTodo.x, savedTodo.y, savedTodo.items[0].done, savedTodo.created_at], [260, 125, true, todo.created_at]);
  assert.deepEqual(cards.find(({ id }) => id === note.id), note);

  await admin.request(`users/${account.id}`, { method: 'DELETE' });
  await owner.request(route, { status: 401 });
  const trash = await admin.request('trash');
  assert.ok(!JSON.stringify(trash).includes(privateTitle));
  const entry = trash.find(({ kind, title }) => kind === 'users' && title === account.name);
  assert.ok(entry);
  assert.deepEqual(await admin.request(`trash/${entry.id}/restore`, { method: 'POST' }), { ok: true });
  await owner.login(login, password);
  assert.deepEqual(await owner.request(route), { cards });

  assert.deepEqual(await owner.request(todoPath, { method: 'DELETE' }), { ok: true });
  assert.deepEqual(await owner.request(route), { cards: [note] });
});
