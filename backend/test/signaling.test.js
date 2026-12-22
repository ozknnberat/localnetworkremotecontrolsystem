import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import { io as connect } from 'socket.io-client';
import { createSignaling } from '../src/signaling.js';

const TOKEN = 'correct-agent-token';
let server, signaling, url, open;

before(async () => {
  server = http.createServer();
  signaling = createSignaling(server, {
    verifyAgentToken: (t) => t === TOKEN,
    allowHost: (h) => h === 'localhost' || h === 'good.example' || h === '127.0.0.1',
    agentGraceMs: 150,
    mediaGraceMs: 150,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => { open?.forEach((s) => s.close()); open = []; signaling._reset(); });
after(async () => { open.forEach((s) => s.close()); await signaling.close(); server.close(); });

const dial = (headers = {}, target = url) => new Promise((resolve, reject) => {
  const s = connect(target, { forceNew: true, reconnection: false, transports: ['websocket'], extraHeaders: headers });
  open.push(s);
  s.on('connect', () => resolve(s));
  s.on('connect_error', reject);
});
const ask = (s, e, d) => s.timeout(1000).emitWithAck(e, d);
const next = (s, e) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`${e} olayı gelmedi`)), 2000);
  s.once(e, (value) => { clearTimeout(timer); resolve(value); });
});
const settle = () => new Promise((r) => setTimeout(r, 40));

// Tam bir oturum kurar: ajan + ekran(media) + kontrolcü, hepsi bağlı.
async function fullSession() {
  const agent = await dial();
  const reg = await ask(agent, 'agent_register', { agentToken: TOKEN, label: 'PC' });
  const media = await dial();
  const mj = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin, sharing: true });
  const client = await dial();
  const cj = await ask(client, 'client_join', { hostId: reg.hostId, code: mj.code });
  return { agent, media, client, reg, code: mj.code, token: cj.token };
}

test('ajan yalnızca doğru sırla kaydolur', async () => {
  const bad = await dial();
  assert.equal((await ask(bad, 'agent_register', { agentToken: 'yanlış' })).error, 'bad_token');
  const ok = await ask(await dial(), 'agent_register', { agentToken: TOKEN, label: 'PC' });
  assert.equal(ok.ok, true);
  assert.match(ok.pin, /^\d{6}$/);
  assert.match(ok.code, /^\d{6}$/);
});

test('ekran paylaşımı doğru PIN ister; kod yalnızca ekrana gider', async () => {
  const agent = await dial();
  const reg = await ask(agent, 'agent_register', { agentToken: TOKEN });
  const media = await dial();
  assert.equal((await ask(media, 'media_join', { hostId: reg.hostId, pin: '000000' === reg.pin ? '111111' : '000000' })).error, 'bad_pin');
  const ok = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  assert.equal(ok.ok, true);
  assert.equal(ok.code, reg.code); // Kodu yalnızca PIN'i bilen ekran görür.
});

test('yalnızca eşleşmiş kontrolcünün komutu ajana ulaşır', async () => {
  const { agent, media, client, reg } = await fullSession();
  const received = [];
  agent.on('remote_control', (m) => received.push(m));

  // Eşleşmemiş yabancı: geçemez.
  const stranger = await dial();
  stranger.emit('remote_control', { type: 'gamepad_key', key: 'W', state: 'pressed' });
  // PIN'i bilen ekran bile, kontrolcü olarak katılmadıkça komut gönderemez.
  media.emit('remote_control', { type: 'gamepad_key', key: 'W', state: 'pressed' });
  await settle();
  assert.equal(received.length, 0);

  // Eşleşmiş kontrolcü: ulaşır, clientId ile etiketli.
  client.emit('remote_control', { type: 'gamepad_key', key: 'W', state: 'pressed' });
  await settle();
  assert.equal(received.length, 1);
  assert.ok(received[0].clientId);
  assert.equal(received[0].data.key, 'W');
  assert.ok(reg.hostId);
});

test('kod tek kullanımlık; jetonla geri dönülür', async () => {
  const { reg, code, client, token } = await fullSession();
  const second = await dial();
  assert.equal((await ask(second, 'client_join', { hostId: reg.hostId, code })).ok, false);
  client.close();
  await settle();
  const back = await dial();
  assert.equal((await ask(back, 'client_join', { hostId: reg.hostId, token })).ok, true);
});

test('5 yanlış kod IP\'yi kilitler', async () => {
  const agent = await dial();
  const reg = await ask(agent, 'agent_register', { agentToken: TOKEN });
  const media = await dial();
  const { code } = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  const attacker = await dial();
  const wrong = code === '000000' ? '000001' : '000000';
  for (let i = 0; i < 5; i++) assert.equal((await ask(attacker, 'client_join', { hostId: reg.hostId, code: wrong })).error, 'bad_code');
  assert.equal((await ask(attacker, 'client_join', { hostId: reg.hostId, code })).error, 'locked');
});

test('host listesi yalnızca canlı host etiketini verir (kullanıcı adı yok)', async () => {
  const agent = await dial();
  const reg = await ask(agent, 'agent_register', { agentToken: TOKEN, label: 'Salon PC' });
  const viewer = await dial();
  const updates = [];
  viewer.on('hosts_update', (l) => updates.push(l));
  const media = await dial();
  const update = next(viewer, 'hosts_update');
  await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  const list = await update;
  // Ekran bağlanmadan önceki yayınlar boştu.
  assert.ok(updates.slice(0, -1).every((l) => l.length === 0));
  assert.deepEqual(list, [{ hostId: reg.hostId, label: 'Salon PC' }]);
  assert.equal(JSON.stringify(list).includes('username'), false);
});

test('kopunca ajana release gider', async () => {
  const { agent, client } = await fullSession();
  const got = next(agent, 'release');
  client.close();
  assert.ok((await got).clientId);
});

test('çıkarılan kontrolcünün jetonu geçersizleşir ve komutu kesilir', async () => {
  const agent = await dial();
  const reg = await ask(agent, 'agent_register', { agentToken: TOKEN });
  const media = await dial();
  const mj = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin, sharing: true });
  const client = await dial();
  const viewerJoin = next(media, 'viewer_join');
  const cj = await ask(client, 'client_join', { hostId: reg.hostId, code: mj.code });
  const { clientId } = await viewerJoin;

  const received = [];
  agent.on('remote_control', (m) => received.push(m));
  const join = () => ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin, sharing: true });
  const shown = (await join()).code;
  const ended = next(client, 'host_ended');
  const left = next(media, 'viewer_leave'); // Ekran sekmesi de öğrenmeli, yoksa görüntü akmaya devam eder.
  media.emit('kick', { clientId });
  assert.equal((await ended).reason, 'kicked');
  assert.equal((await left).clientId, clientId);

  client.emit('remote_control', { type: 'gamepad_key', key: 'W', state: 'pressed' });
  await settle();
  assert.equal(received.length, 0);
  assert.equal((await ask(client, 'client_join', { hostId: reg.hostId, token: cj.token })).ok, false);
  assert.notEqual((await join()).code, shown); // Atılan cihazın görmüş olabileceği kod geçmez.
});

test('ajan kopmada oturumu korur, dönmezse biter', async () => {
  const agent = await dial();
  const reg = await ask(agent, 'agent_register', { agentToken: TOKEN });
  const media = await dial();
  await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  const ended = next(media, 'host_ended');
  agent.close();
  assert.equal((await ended).reason, 'agent_offline');
});

test('ajan resume ile aynı oturumu devralır', async () => {
  const agent = await dial();
  const reg = await ask(agent, 'agent_register', { agentToken: TOKEN });
  const media = await dial();
  await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  const back = await dial();
  const resumed = await ask(back, 'agent_resume', { hostId: reg.hostId, agentSecret: reg.agentSecret });
  assert.equal(resumed.ok, true);
  assert.equal(resumed.mediaConnected, true);
  assert.equal((await ask(await dial(), 'agent_resume', { hostId: reg.hostId, agentSecret: 'yanlış' })).error, 'no_session');
});

test('yabancı origin ve DNS rebinding reddedilir', async () => {
  await assert.rejects(dial({ origin: 'https://evil.example', host: 'good.example' }));
  await assert.rejects(dial({ host: 'evil.example' }));
  await dial({ host: 'good.example' });
});

test('paylaşım durdurulunca oturum kalır; kontrolcü erişimi ve eski kod geçersizleşir', async () => {
  const { media, client, reg, token } = await fullSession();
  await settle(); // Katılımın kod yenilemesi ekrana ulaşsın.
  const ended = next(client, 'host_ended');
  const rotated = next(media, 'code_update');
  media.emit('media_stop');
  assert.equal((await ended).reason, 'stopped');
  const { code } = await rotated;
  const again = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  assert.equal(again.ok, true);
  assert.equal(again.code, code);
  assert.deepEqual(again.viewers, []);
  assert.equal((await ask(await dial(), 'client_join', { hostId: reg.hostId, token })).error, 'need_code');
});

test('ekran geri dönmezse kontrolcüler düşer ama oturum ve PIN geçerli kalır', async () => {
  const { media, client, reg, token } = await fullSession();
  const ended = next(client, 'host_ended');
  media.close();
  assert.equal((await ended).reason, 'offline');
  assert.equal((await ask(await dial(), 'media_join', { hostId: reg.hostId, pin: reg.pin })).ok, true);
  assert.equal((await ask(await dial(), 'client_join', { hostId: reg.hostId, token })).error, 'need_code');
});

test('ekran kısa süre koptuğunda eşleşmiş kontrolcü reddedilmez, yabancı giremez', async () => {
  const { media, client, reg, code, token } = await fullSession();
  client.close();
  media.close();
  await settle();
  assert.equal((await ask(await dial(), 'client_join', { hostId: reg.hostId, code })).error, 'no_host');
  assert.equal((await ask(await dial(), 'client_join', { hostId: reg.hostId, token })).ok, true);
});

test('kodsuz katılım need_code döner ve yanlış deneme sayılmaz', async () => {
  const { reg, media } = await fullSession();
  const other = await dial();
  for (let i = 0; i < 6; i++) assert.equal((await ask(other, 'client_join', { hostId: reg.hostId })).error, 'need_code');
  const { code } = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  assert.equal((await ask(other, 'client_join', { hostId: reg.hostId, code })).ok, true);
});

test('oturum kimliği olmadan PIN yalnızca tek oturum varken yeter', async () => {
  const reg = await ask(await dial(), 'agent_register', { agentToken: TOKEN });
  const ok = await ask(await dial(), 'media_join', { hostId: '', pin: reg.pin });
  assert.equal(ok.ok, true);
  assert.equal(ok.hostId, reg.hostId);
  await ask(await dial(), 'agent_register', { agentToken: TOKEN });
  assert.equal((await ask(await dial(), 'media_join', { hostId: '', pin: reg.pin })).error, 'no_session');
});

test('proxy yokken X-Forwarded-For uydurarak sınır aşılamaz', async () => {
  const reg = await ask(await dial(), 'agent_register', { agentToken: TOKEN });
  const { code } = await ask(await dial(), 'media_join', { hostId: reg.hostId, pin: reg.pin });
  const wrong = code === '000000' ? '000001' : '000000';
  const guess = async (ip, c) => (await ask(await dial({ 'x-forwarded-for': ip }), 'client_join', { hostId: reg.hostId, code: c })).error;
  for (let i = 0; i < 5; i++) assert.equal(await guess(`10.0.0.${i}`, wrong), 'bad_code');
  assert.equal(await guess('10.0.0.99', code), 'locked');
});

test('ters proxy arkasında sınır istemci adresine ve ayrıca oturuma göre işler', async (t) => {
  const proxyServer = http.createServer();
  const proxied = createSignaling(proxyServer, { verifyAgentToken: (x) => x === TOKEN, trustProxy: true });
  await new Promise((r) => proxyServer.listen(0, '127.0.0.1', r));
  t.after(async () => { await proxied.close(); proxyServer.close(); });
  const target = `http://127.0.0.1:${proxyServer.address().port}`;
  // Son girdi proxy'nin eklediğidir; önündeki, istemcinin uydurabileceği kısımdır.
  const from = (ip) => dial({ 'x-forwarded-for': `9.9.9.9, ${ip}` }, target);

  const reg = await ask(await dial({}, target), 'agent_register', { agentToken: TOKEN });
  const { code } = await ask(await dial({}, target), 'media_join', { hostId: reg.hostId, pin: reg.pin });
  const wrong = code === '000000' ? '000001' : '000000';
  const guess = async (s, c) => (await ask(s, 'client_join', { hostId: reg.hostId, code: c })).error;

  const first = await from('10.0.0.1');
  for (let i = 0; i < 5; i++) assert.equal(await guess(first, wrong), 'bad_code');
  assert.equal(await guess(first, wrong), 'locked'); // Yalnız bu adres kilitli...
  for (const ip of ['10.0.0.2', '10.0.0.3', '10.0.0.4']) {
    const s = await from(ip);
    for (let i = 0; i < 5; i++) assert.equal(await guess(s, wrong), 'bad_code');
  }
  assert.equal(await guess(await from('10.0.0.5'), code), 'locked'); // ...20. yanlışta oturum kilitlenir.

  const badPin = reg.pin === '000000' ? '111111' : '000000';
  const join = async (s, pin) => (await ask(s, 'media_join', { hostId: reg.hostId, pin })).error;
  for (const ip of ['10.0.1.1', '10.0.1.2', '10.0.1.3', '10.0.1.4']) {
    const s = await from(ip);
    for (let i = 0; i < 5; i++) assert.equal(await join(s, badPin), 'bad_pin');
  }
  assert.equal(await join(await from('10.0.1.5'), reg.pin), 'locked');
});

test('ekran paylaşılmıyorken komut iletilmez', async () => {
  const { agent, client, reg } = await fullSession();
  const received = [];
  agent.on('remote_control', (m) => received.push(m));
  const press = async () => {
    client.emit('remote_control', { type: 'gamepad_key', key: 'W', state: 'pressed' });
    await settle();
  };
  // Sekme yenilendi: geri bağlandı ama henüz ekran yakalamıyor.
  const released = next(agent, 'media_lost'); // Basılı tuşlar bırakılsın.
  const told = next(client, 'media_lost'); // Kontrolcü donmuş görüntüye bakmasın.
  const reloaded = await dial();
  await ask(reloaded, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  await released;
  assert.equal((await told).reason, 'replaced');
  await press();
  assert.equal(received.length, 0);
  await ask(reloaded, 'media_join', { hostId: reg.hostId, pin: reg.pin, sharing: true });
  await press();
  assert.equal(received.length, 1);
  reloaded.close();
  await settle();
  await press();
  assert.equal(received.length, 1);
});

test('geri dönen ekran sekmesi, başkasının yanlış PIN denemelerinden etkilenmez', async () => {
  const reg = await ask(await dial(), 'agent_register', { agentToken: TOKEN });
  const media = await dial();
  const { resume } = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin });
  const stranger = await dial();
  const badPin = reg.pin === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await ask(stranger, 'media_join', { hostId: reg.hostId, pin: badPin });
  media.close();
  await settle();
  const back = await dial();
  assert.equal((await ask(back, 'media_join', { hostId: reg.hostId, pin: reg.pin })).error, 'locked');
  assert.equal((await ask(back, 'media_join', { hostId: reg.hostId, pin: reg.pin, resume: 'uydurma' })).error, 'locked');
  assert.equal((await ask(back, 'media_join', { hostId: reg.hostId, pin: reg.pin, resume })).ok, true);
});

test('kopukken başka sekme katıldıysa eski sekme oturumu geri alamaz; "Çıkar" yine uygulanır', async () => {
  const { media, client, reg } = await fullSession();
  const { resume, viewers } = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin, sharing: true });
  media.close();
  await settle();
  const other = await dial();
  assert.equal((await ask(other, 'media_join', { hostId: reg.hostId, pin: reg.pin, sharing: true })).ok, true);

  const back = await dial();
  const kicked = next(client, 'host_ended');
  const join = { hostId: reg.hostId, pin: reg.pin, resume, sharing: true, auto: true, kick: [viewers[0].clientId] };
  assert.equal((await ask(back, 'media_join', join)).error, 'replaced');
  assert.equal((await kicked).reason, 'kicked');
  assert.equal((await ask(back, 'media_stop')).error, 'not_media');
  // Kullanıcının kendi isteğiyle (ör. yeniden "Ekranı Paylaş") eski sekme oturumu yine alır.
  const replaced = next(other, 'host_ended');
  assert.equal((await ask(back, 'media_join', { hostId: reg.hostId, pin: reg.pin, resume, sharing: true })).ok, true);
  assert.equal((await replaced).reason, 'replaced');
});

test('aynı bağlantı yeniden kaydolursa eski oturum sahipsiz kalmaz', async () => {
  const agent = await dial();
  await ask(agent, 'agent_register', { agentToken: TOKEN });
  await ask(agent, 'agent_register', { agentToken: TOKEN });
  assert.equal(signaling._sessions.size, 1);
});

test('kopukken basılan "Çıkar" ve "Durdur" ekran geri katılırken uygulanır', async () => {
  const { media, client, reg, token } = await fullSession();
  const second = await dial();
  const { resume, code } = await ask(media, 'media_join', { hostId: reg.hostId, pin: reg.pin, sharing: true });
  const paired = await ask(second, 'client_join', { hostId: reg.hostId, code });
  const { viewers } = await ask(media, 'media_join', { hostId: reg.hostId, resume, sharing: true });
  assert.equal(viewers.length, 2);
  media.close();
  await settle();

  const back = await dial();
  assert.equal((await ask(back, 'media_stop')).error, 'not_media'); // Kopuk sekmenin tamponlanan isteği.
  const kicked = next(client, 'host_ended');
  const rejoin = await ask(back, 'media_join', { hostId: reg.hostId, resume, sharing: true, kick: [viewers[0].clientId] });
  assert.equal((await kicked).reason, 'kicked');
  assert.deepEqual(rejoin.viewers.map((v) => v.clientId), [viewers[1].clientId]);
  assert.equal((await ask(await dial(), 'client_join', { hostId: reg.hostId, token })).error, 'need_code');

  const stopped = next(second, 'host_ended');
  const again = await ask(back, 'media_join', { hostId: reg.hostId, resume, revoke: true });
  assert.equal((await stopped).reason, 'stopped');
  assert.deepEqual(again.viewers, []);
  assert.equal((await ask(await dial(), 'client_join', { hostId: reg.hostId, token: paired.token })).error, 'need_code');
  assert.deepEqual(await ask(back, 'media_stop'), { ok: true });
});
