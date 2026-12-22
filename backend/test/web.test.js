import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildApp } from '../src/web.js';

test('arayüz, proje nokta ile başlayan bir klasördeyken de açılır', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'web-test-'));
  const dist = path.join(root, '.gizli', 'dist');
  await mkdir(dist, { recursive: true });
  await writeFile(path.join(dist, 'index.html'), '<!doctype html>ARAYUZ');
  const server = buildApp(dist).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  for (const route of ['/', '/share', '/?host=abc']) {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${route}`);
    assert.equal(res.status, 200, route);
    assert.match(await res.text(), /ARAYUZ/);
  }
  // Hata yanıtı sunucudaki dosya yollarını göstermemeli.
  const error = await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { Range: 'bytes=999999-' } });
  assert.doesNotMatch(await error.text(), /node_modules/);
});
