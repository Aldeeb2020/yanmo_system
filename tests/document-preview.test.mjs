import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client, fixtures } from './helpers.mjs';

const pdf = { name: 'sample.pdf', mime: 'application/pdf', data: Buffer.from('%PDF-1.4\n%%EOF\n').toString('base64') };
const png = { name: 'sample.png', mime: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' };

test('attachment previews preserve version scope, view permissions, and inline content headers', async (t) => {
  const { admin, origin } = await fixtures(t);
  const guest = new Client(origin);
  const viewer = new Client(origin);
  await admin.add('users', {
    login: 'preview-viewer', name: 'Preview Viewer', password: 'preview-viewer-test',
    permissions: ['assets:view', 'cars:view', 'owners:view', 'people:view', 'company_docs:view', 'record_docs:view'],
  });
  await viewer.login('preview-viewer', 'preview-viewer-test');

  for (const kind of ['cars', 'people', 'assets', 'owners']) {
    const [record] = await admin.request(kind);
    const documents = `${kind}/${record.id}/documents`;
    const doc = await admin.add(documents, { category: 'other', name: 'معاينة النسخة', file: pdf });
    const other = await admin.add(documents, { category: 'other', name: 'مستند آخر', file: png });
    const collection = `${documents}/${doc.id}/versions`;
    await admin.add(collection, { file: png });
    const versions = await admin.request(collection);

    for (const [index, expected] of [pdf, png].entries()) {
      const version = `${collection}/${versions[index].id}`;
      const result = await admin.fetch(`${version}/preview`);
      assert.equal(result.status, 200);
      assert.equal(result.headers.get('content-type'), expected.mime);
      assert.equal(result.headers.get('cache-control'), 'no-store');
      assert.equal(result.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(result.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(result.headers.get('cross-origin-resource-policy'), 'same-origin');
      assert.match(result.headers.get('content-security-policy'), /frame-ancestors 'self'/);
      assert.match(result.headers.get('content-disposition'), /^inline;/);
      assert.deepEqual(Buffer.from(await result.arrayBuffer()), Buffer.from(expected.data, 'base64'));

      const download = await admin.fetch(`${version}/download`);
      assert.equal(download.headers.get('content-type'), 'application/octet-stream');
      assert.equal(download.headers.get('x-frame-options'), 'DENY');
      assert.match(download.headers.get('content-disposition'), /^attachment;/);
      await download.arrayBuffer();
      const readOnly = await viewer.fetch(`${version}/preview`);
      assert.equal(readOnly.status, kind === 'people' ? 403 : 200);
      await readOnly.arrayBuffer();
      await guest.request(`${version}/preview`, { status: 401 });
    }

    const versionId = versions[0].id;
    await admin.request(`${documents}/${other.id}/versions/${versionId}/preview`, { status: 404 });
    await admin.request(`${collection}/${versionId}/preview`, { method: 'DELETE', status: 404 });
    assert.equal((await admin.request(collection)).length, 2);
  }
});
