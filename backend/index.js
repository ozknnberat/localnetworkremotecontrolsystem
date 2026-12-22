import { randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFile } from 'node:fs/promises';
import { createAgent } from './src/agent.js';
import { loadCertificate } from './src/certificate.js';
import { isOwnHostname, lanAddresses } from './src/network.js';
import { createSignaling } from './src/signaling.js';
import { iceServersProvider } from './src/turn.js';
import { buildApp } from './src/web.js';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, '..', 'frontend', 'dist');
const env = process.env;
const mode = process.argv[2] || env.MODE || 'local';

const equals = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
};
const fail = (message) => { console.error(message); process.exit(1); };

// nut.js yerel kütüphane yükler. Relay sunucusunda (ör. ekransız Linux) gerekmediği için
// yalnızca girdi uygulayan modlarda içe aktarılır.
const loadDriver = async () => (await import('./src/nut-driver.js')).nutDriver;

// Çıkarken basılı kalan tuşlar bırakılır. Windows'ta pencere kapatılınca SIGHUP gelir.
const onExit = (cleanup) => {
  const stop = () => {
    setTimeout(() => process.exit(0), 2000).unref();
    cleanup().finally(() => process.exit(0));
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, stop);
};

const listenError = (port) => (err) => fail(err.code === 'EADDRINUSE'
  ? `${port} portu kullanımda. Diğer pencereyi kapatın ya da PORT ile başka port seçin.`
  : String(err));

/* ----------------------------------------------------------------------------
 * YEREL MOD (varsayılan): tek makine, LAN. Sinyal sunucusu + arayüz + nut.js
 * aynı süreçte. Kontrol edilen makine = bu makine. Güvenlik sınırı: terminale
 * yazılan host PIN'i (ekranı yalnızca PIN'i gören paylaşabilir) ve eşleştirme kodu.
 * ------------------------------------------------------------------------- */
async function runLocal() {
  const dev = process.argv.includes('--dev'); // Geliştirmede arayüzü Vite (3000) sunar; backend 3001'e çekilir.
  const port = Number(env.PORT) || (dev ? 3001 : 3000);
  const uiPort = dev ? 3000 : port;
  const agentToken = randomBytes(24).toString('base64url'); // Süreç içi; dışarı çıkmaz.
  const app = buildApp(dist, { requireBuild: !dev });
  const server = https.createServer(await loadCertificate(path.join(root, '.cert')), app);
  const urls = () => lanAddresses().map((ip) => `https://${ip}:${uiPort}`);
  const signaling = createSignaling(server, {
    verifyAgentToken: (t) => equals(t, agentToken),
    allowHost: isOwnHostname,
    injectRealCandidate: true,
    joinBases: urls,
    trustProxy: dev, // Vite proxy'si gerçek istemci adresini iletir (yalnızca 127.0.0.1 dinlenir).
  });
  const agent = createAgent({
    url: `https://127.0.0.1:${port}`,
    token: agentToken,
    label: env.LABEL || 'Bu Bilgisayar',
    driver: await loadDriver(),
    rejectUnauthorized: false, // Kendi kendimize, kendinden imzalı sertifikayla bağlanıyoruz.
    onReady: ({ hostId, pin }) => {
      const open = urls().map((u) => `${u}/share#h=${hostId}&pin=${pin}`);
      console.log('\n✅ Hazır. Ekranı paylaşmak için bu bilgisayarda açın (PIN hazır gelir):');
      console.log(`   https://localhost:${uiPort}/share#h=${hostId}&pin=${pin}`);
      open.forEach((u) => console.log(`   ${u}`));
      console.log(`\n   Host PIN: ${pin}  (başka cihazdan paylaşacaksanız elle girin)`);
      console.log('   Kontrol edecek telefon/bilgisayar aynı Wi-Fi\'den ana adrese bağlanır:');
      urls().forEach((u) => console.log(`   ${u}`));
      console.log('\n   Tarayıcı ilk açılışta sertifika uyarısı verir: "Gelişmiş" > "Devam et".\n');
    },
    onStatus: (s) => { if (s.state === 'error') console.error('Ajan hatası:', s.error); },
  });

  server.on('error', listenError(port));
  server.listen(port, dev ? '127.0.0.1' : '0.0.0.0', () => console.log(`Sinyal sunucusu ${port} portunda.`));
  onExit(async () => { await agent.close(); signaling.close(); });
}

/* ----------------------------------------------------------------------------
 * RELAY MODU: herkese açık sunucuda (VPS) çalışır. YALNIZCA sinyal + arayüz.
 * nut.js yoktur; sunucu hiçbir komutu kendi üstünde çalıştırmaz. Kontrol edilen
 * makineler "agent" moduyla RELAY_SECRET kullanarak dışarıdan kaydolur.
 * ------------------------------------------------------------------------- */
async function runRelay() {
  const port = Number(env.PORT) || 8443;
  const secret = env.RELAY_SECRET;
  if (!secret || secret.length < 16) fail('RELAY_SECRET gerekli (en az 16 karakter). Örnek: RELAY_SECRET=$(openssl rand -base64 24)');
  const publicHost = env.PUBLIC_HOST?.toLowerCase();
  if (!publicHost) console.warn('UYARI: PUBLIC_HOST ayarlı değil; DNS rebinding koruması gevşek. PUBLIC_HOST=alan-adiniz.com önerilir.');

  const behindProxy = env.BEHIND_PROXY === '1';
  const app = buildApp(dist, { trustProxy: behindProxy });
  let server;
  if (env.TLS_CERT && env.TLS_KEY) {
    const [cert, key] = await Promise.all([readFile(env.TLS_CERT), readFile(env.TLS_KEY)]);
    server = https.createServer({ cert, key }, app);
  } else if (behindProxy) {
    server = http.createServer(app); // TLS'i önündeki ters proxy (Caddy/Nginx) sonlandırır.
  } else {
    server = https.createServer(await loadCertificate(path.join(root, '.cert')), app);
    console.warn('UYARI: Gerçek sertifika yok, kendinden imzalı kullanılıyor. Üretimde TLS_CERT/TLS_KEY verin.');
  }

  // Ters proxy arkasında dışarıdaki port, bu sürecin dinlediği port değildir.
  const publicUrl = env.PUBLIC_URL
    || (publicHost && `https://${publicHost}${behindProxy || port === 443 ? '' : `:${port}`}`);
  createSignaling(server, {
    verifyAgentToken: (t) => equals(t, secret),
    allowHost: (hostname) => !publicHost || hostname === publicHost || hostname === 'localhost',
    injectRealCandidate: false,
    joinBases: () => (publicUrl ? [publicUrl] : []),
    iceServers: iceServersProvider(env),
    trustProxy: behindProxy,
  });
  // Proxy arkasında yalnızca yerelden dinle: doğrudan erişen biri X-Forwarded-For uyduramasın.
  const bind = env.HOST || (behindProxy ? '127.0.0.1' : '0.0.0.0');
  server.on('error', listenError(port));
  server.listen(port, bind, () => {
    console.log(`Relay sinyal sunucusu ${bind}:${port} adresinde.`);
    console.log('Kontrol edilecek makinelerde: RELAY_URL=<bu sunucu> RELAY_SECRET=<aynı sır> npm run agent');
  });
}

/* ----------------------------------------------------------------------------
 * AJAN MODU: kontrol edilecek makinede çalışır, uzak bir relay'e bağlanır.
 * Ekranı, operatör bu makinede relay adresini açıp PIN'i girerek paylaşır.
 * ------------------------------------------------------------------------- */
async function runAgent() {
  const url = env.RELAY_URL;
  const secret = env.RELAY_SECRET;
  if (!url || !secret) fail('RELAY_URL ve RELAY_SECRET gerekli. Örnek: RELAY_URL=https://alan-adiniz.com RELAY_SECRET=... npm run agent');

  const agent = createAgent({
    url,
    token: secret,
    label: env.LABEL || 'Uzak Bilgisayar',
    driver: await loadDriver(),
    rejectUnauthorized: env.ALLOW_SELF_SIGNED !== '1',
    onReady: ({ hostId, pin, resumed }) => {
      if (resumed) { console.log('Bağlantı yenilendi, oturum sürüyor.'); return; }
      const base = url.replace(/\/$/, '');
      console.log('\n✅ Bu makine kaydedildi. Ekranı paylaşmak için BU makinede açın:');
      console.log(`   ${base}/share#h=${hostId}`);
      console.log(`   Sorulunca host PIN'ini girin: ${pin}`);
      console.log('   Kontrol edecek cihaz aynı relay adresine bağlanır ve ekrandaki 6 haneli kodu girer.\n');
    },
    onStatus: (s) => {
      if (s.state === 'error') fail(`Kaydolamadı: ${s.error === 'bad_token' ? 'RELAY_SECRET yanlış.' : s.error}`);
      if (s.state === 'closed') console.log(`Oturum kapandı (${s.reason}).`);
      if (s.state === 'connecting' && s.error) console.warn('Bağlanılıyor...', s.error);
    },
  });
  console.log(`Relay'e bağlanılıyor: ${url}`);
  onExit(() => agent.close());
}

const runners = new Map([['local', runLocal], ['relay', runRelay], ['agent', runAgent]]);
const runner = runners.get(mode);
if (!runner) fail(`Bilinmeyen mod: ${mode}. Kullanım: node index.js [local|relay|agent]`);
Promise.resolve(runner()).catch((err) => fail(String(err)));
