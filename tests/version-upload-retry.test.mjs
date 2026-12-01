import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fixtures } from './helpers.mjs';

function file(name, body) {
  return { name, mime: 'application/pdf', data: Buffer.from(`%PDF-1.4\n%${body}\n%%EOF\n`).toString('base64') };
}

test('retrying an upload never duplicates, reorders, or replaces an already-saved version', async (t) => {
  const { admin } = await fixtures(t);
  const [car] = await admin.request('cars');
  const documents = `cars/${car.id}/documents`;
  const document = await admin.add(documents, { name: 'إصدارات الطلب', category: 'other' });
  const other = await admin.add(documents, { name: 'وثيقة أخرى', category: 'other' });
  const path = `${documents}/${document.id}/versions`;
  const first = { upload_id: randomUUID(), file: file('older.pdf', 'old') };
  const second = { upload_id: randomUUID(), file: file('newer.pdf', 'new') };

  await Promise.all([admin.add(path, first), admin.add(path, first)]);
  await admin.add(path, second);
  await admin.add(path, first);
  assert.deepEqual((await admin.request(path)).map(({ id, original_filename }) => [id, original_filename]), [
    [first.upload_id, 'older.pdf'], [second.upload_id, 'newer.pdf'],
  ]);

  await admin.request(path, { method: 'POST', body: { ...first, upload_id: 'malformed' }, status: 400 });
  await admin.request(path, { method: 'POST', body: { ...first, file: file('older.pdf', 'different') }, status: 409 });
  await admin.request(`${documents}/${other.id}/versions`, { method: 'POST', body: first, status: 409 });

  const previousTrash = new Set((await admin.request('trash')).map(({ id }) => id));
  await admin.request(`${path}/${first.upload_id}`, { method: 'DELETE' });
  await admin.request(path, { method: 'POST', body: first, status: 409 });
  assert.deepEqual((await admin.request(path)).map(({ id }) => id), [second.upload_id]);
  const removed = (await admin.request('trash')).find(({ id }) => !previousTrash.has(id));
  await admin.request(`trash/${removed.id}/restore`, { method: 'POST' });
  await admin.add(path, first);
  assert.deepEqual((await admin.request(path)).map(({ id }) => id), [first.upload_id, second.upload_id]);
});
