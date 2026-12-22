import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { createAgent } from '../src/agent.js';
import { createSignaling } from '../src/signaling.js';

const until = async (condition, what) => {
  const end = Date.now() + 3000;
  while (!condition()) {
    if (Date.now() > end) assert.fail(`beklenen olmadı: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};

test('ajan, ekran ya da sunucu bağlantısı gidince basılı tuşları bırakır', async (t) => {
  const server = http.createServer();
  const signaling = createSignaling(server, { verifyAgentToken: (x) => x === 'sir' });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;

  const log = [];
  const record = async (name, down) => log.push(`${name} ${down ? 'down' : 'up'}`);
  const driver = { move: async () => {}, button: record, key: record, scroll: async () => {}, text: async () => {} };
  let session;
  let ready = 0;
  const agent = createAgent({ url, token: 'sir', driver, onReady: (s) => { session = s; ready += 1; } });

  const sockets = [];
  const dial = () => new Promise((resolve, reject) => {
    const s = connect(url, { forceNew: true, reconnection: false, transports: ['websocket'] });
    sockets.push(s);
    s.on('connect', () => resolve(s));
    s.on('connect_error', reject);
  });
  const ask = (s, e, d) => s.timeout(1000).emitWithAck(e, d);
  t.after(async () => {
    sockets.forEach((s) => s.close());
    await agent.close();
    await signaling.close();
    server.close();
  });

  await until(() => session, 'ajan kaydı');
  const share = async () => {
    const socket = await dial();
    const reply = await ask(socket, 'media_join', { hostId: session.hostId, pin: session.pin, sharing: true });
    return { socket, code: reply.code };
  };
  const { socket: media, code } = await share();
  const client = await dial();
  await ask(client, 'client_join', { hostId: session.hostId, code });
  const hold = () => client.emit('remote_control', { type: 'gamepad_key', key: 'W', state: 'pressed' });

  hold();
  await until(() => log.length === 1, 'tuşa basıldı');
  media.close();
  await until(() => log.length === 2, 'ekran gidince bırakıldı');

  await share();
  hold();
  await until(() => log.length === 3, 'tuşa yeniden basıldı');
  agent.socket.io.engine.close(); // Ağ kopması.
  await until(() => log.length === 4, 'bağlantı kopunca bırakıldı');
  assert.deepEqual(log, ['W down', 'W up', 'W down', 'W up']);
  await until(() => ready === 2, 'ajan aynı oturumla geri döndü');
});
