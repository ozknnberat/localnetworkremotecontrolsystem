import { randomBytes, randomInt, timingSafeEqual, createHash } from 'node:crypto';
import { Server } from 'socket.io';

const AGENT_GRACE_MS = 60_000; // Ajan (kontrol edilen makine) kısa kopmada oturumu korur.
const MEDIA_GRACE_MS = 30_000; // Ekran paylaşan sekme kısa kopmada yerini korur.
const LOCK_MS = 60_000;
const MAX_LOCK_MS = 15 * 60_000;
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_PER_SESSION = 20;
const DEVICES = ['Telefon', 'Tablet', 'Bilgisayar'];
const MDNS_HOST = /[0-9a-f-]{36}\.local/i;

const newId = () => randomBytes(9).toString('base64url');
const newSecret = () => randomBytes(24).toString('base64url');
const newCode = () => String(randomInt(1_000_000)).padStart(6, '0');
const newPin = () => String(randomInt(1_000_000)).padStart(6, '0');
const hash = (value) => createHash('sha256').update(String(value)).digest();

const safeEqual = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};
const safeEqualHash = (value, digest) => Buffer.isBuffer(digest) && timingSafeEqual(hash(value), digest);

const normalizeIp = (ip = '') => ip.replace(/^::ffff:/i, '').replace(/%.*$/, '');
const isLoopback = (ip) => ip === '::1' || ip.startsWith('127.');

const cleanProfile = (data) => ({
  username: (typeof data?.username === 'string' && data.username.trim().slice(0, 40)) || 'Misafir',
  deviceType: DEVICES.includes(data?.deviceType) ? data.deviceType : 'Bilgisayar',
});
const cleanLabel = (value) => (typeof value === 'string' && value.trim().slice(0, 40)) || 'Bilgisayar';

/**
 * Sinyal + yetkilendirme sunucusu. Üç rol vardır ve yetki tamamen paylaşılan
 * sırlara dayanır (IP'ye değil):
 *   - Girdi ajanı: kontrol edilen makinede çalışan nut.js süreci. `agentToken` ile kaydolur.
 *     Klavye/fare komutlarını YALNIZCA bu alır. Sunucu hiçbir komutu kendi üstünde çalıştırmaz.
 *   - Ekran paylaşan sekme (media): ajanın ürettiği PIN'i girerek oturuma bağlanır.
 *     Eşleştirme kodunu yalnızca bu görür.
 *   - Kontrolcü: ekranda görünen 6 haneli kodla bağlanır, komut gönderir.
 */
export function createSignaling(httpServer, {
  verifyAgentToken,            // (token) => boolean
  allowHost = () => true,      // (hostname) => boolean  (DNS rebinding koruması)
  injectRealCandidate = false, // LAN: mDNS adaylarına gerçek IP eklenir. Relay'de kapalı.
  joinBases = () => [],        // () => string[]  kontrolcünün ulaşabileceği temel adresler
  iceServers = () => [],       // () => RTCIceServer[]  STUN/TURN (relay'de internet için)
  agentGraceMs = AGENT_GRACE_MS,
  mediaGraceMs = MEDIA_GRACE_MS,
  trustProxy = false,          // Önde ters proxy varsa istemci adresi X-Forwarded-For'dan okunur.
}) {
  const sessions = new Map();     // hostId -> session
  const failures = new Map();     // ip -> { count, lockedUntil }

  // Süresi geçmiş deneme kayıtlarını ara ara temizle (bellek birikmesin).
  setInterval(() => {
    const now = Date.now();
    for (const [ip, f] of failures) if (f.lockedUntil < now && f.count === 0) failures.delete(ip);
  }, 5 * 60_000).unref?.();

  const io = new Server(httpServer, {
    maxHttpBufferSize: 100_000,
    // Ağdan sessizce düşen kontrolcünün bastığı tuşlar en geç ~15 sn'de bırakılır.
    pingInterval: 5_000,
    pingTimeout: 10_000,
    allowRequest: (req, callback) => {
      try {
        const { host: hostHeader, origin } = req.headers;
        if (!hostHeader) return callback(null, false);
        const { hostname } = new URL(`http://${hostHeader}`);
        // Tarayıcı dışı istemcilerde (ajan) origin yoktur; origin yalnızca CSRF içindir.
        const sameOrigin = !origin
          || new URL(origin).host === new URL(`${new URL(origin).protocol}//${hostHeader}`).host;
        return callback(null, sameOrigin && allowHost(hostname));
      } catch {
        return callback(null, false);
      }
    },
  });

  /* ---------- Deneme sınırı ---------- */
  const isLocked = (ip) => (failures.get(ip)?.lockedUntil ?? 0) > Date.now();
  // Adres başına sınır tek başına yetmez: çok sayıda adresten deneyen biri için oturum
  // başına da sınır var (guard: session.pinGuard ya da session.codeGuard). Oturum kilitlenince true döner.
  const recordFailure = (ip, guard) => {
    const entry = failures.get(ip) ?? { count: 0, lockedUntil: 0 };
    entry.count += 1;
    if (entry.count >= MAX_FAILS_PER_IP) {
      entry.count = 0;
      entry.lockedUntil = Date.now() + LOCK_MS;
    }
    failures.set(ip, entry);
    guard.fails += 1;
    if (guard.fails < MAX_FAILS_PER_SESSION) return false;
    guard.fails = 0;
    // Deneme sürdükçe kilit uzar; doğru PIN/kod sıfırlar.
    guard.lockedUntil = Date.now() + Math.min(LOCK_MS * 2 ** guard.locks, MAX_LOCK_MS);
    guard.locks += 1;
    return true;
  };
  const clearGuard = (guard) => { guard.fails = 0; guard.locks = 0; };

  /* ---------- Yardımcılar ---------- */
  const ipOf = (socket) => {
    // Proxy'nin kendisinin eklediği son girdiye güvenilir; öncekileri istemci uydurabilir.
    const forwarded = trustProxy && socket.handshake.headers['x-forwarded-for']?.split(',').at(-1).trim();
    return normalizeIp(forwarded || socket.handshake.address);
  };
  const socketById = (id) => io.sockets.sockets.get(id);
  const agentSocket = (session) => session && socketById(session.agentSocketId);
  const mediaSocket = (session) => (session?.mediaSocketId ? socketById(session.mediaSocketId) : null);
  const liveClients = (session) => [...session.clients.values()].filter((c) => c.socketId);
  const clientOf = (socket) => {
    const session = sessions.get(socket.data.hostId);
    if (!session || !socket.data.clientId) return null;
    const client = [...session.clients.values()]
      .find((c) => c.id === socket.data.clientId && c.socketId === socket.id);
    return client ? { session, client } : null;
  };

  const viewerInfo = (c) => ({ clientId: c.id, username: c.username, deviceType: c.deviceType, mode: c.mode });
  const hostList = () => [...sessions.values()]
    .filter((s) => s.mediaSocketId)
    .map((s) => ({ hostId: s.hostId, label: s.label }));
  // Yalnızca canlı host'ların etiketi paylaşılır; kullanıcı adları/geçmiş paylaşılmaz.
  const publishHosts = () => io.emit('hosts_update', hostList());

  const rotateCode = (session) => {
    session.code = newCode();
    session.codeGuard.fails = 0;
    mediaSocket(session)?.emit('code_update', { code: session.code });
  };

  const releaseClient = (session, client, { tellMedia = true } = {}) => {
    if (!client.socketId) return;
    agentSocket(session)?.emit('release', { clientId: client.id });
    const sock = socketById(client.socketId);
    if (sock) sock.data.clientId = null;
    client.socketId = null;
    if (tellMedia) mediaSocket(session)?.emit('viewer_leave', { clientId: client.id });
  };

  const endSession = (session, reason) => {
    if (!sessions.has(session.hostId)) return;
    clearTimeout(session.agentTimer);
    clearTimeout(session.mediaTimer);
    for (const client of session.clients.values()) {
      if (client.socketId) io.to(client.socketId).emit('host_ended', { reason });
    }
    mediaSocket(session)?.emit('host_ended', { reason });
    agentSocket(session)?.emit('session_closed', { reason });
    sessions.delete(session.hostId);
    publishHosts();
  };

  const dropMedia = (session, reason) => {
    session.mediaSocketId = null;
    session.sharing = false;
    for (const client of liveClients(session)) {
      io.to(client.socketId).emit('media_lost', { reason });
    }
    agentSocket(session)?.emit('media_lost', { reason });
    publishHosts();
  };

  // Yayın bitince tüm kontrolcü erişimleri iptal olur. Oturumun kendisi (ajan + PIN) ajan
  // yaşadığı sürece kalır; yoksa her durdurmadan sonra programı yeniden başlatmak gerekirdi.
  const revokeClients = (session, reason) => {
    for (const client of session.clients.values()) {
      if (client.socketId) io.to(client.socketId).emit('host_ended', { reason });
      releaseClient(session, client, { tellMedia: false });
    }
    session.clients.clear();
    rotateCode(session);
  };

  // "Çıkar": cihazın erişimi kalıcı olarak kalkar.
  const removeClient = (session, clientId) => {
    for (const [token, client] of session.clients) {
      if (client.id !== clientId) continue;
      session.clients.delete(token);
      if (client.socketId) io.to(client.socketId).emit('host_ended', { reason: 'kicked' });
      // Ekran sekmesi haber almalı: yoksa atılan cihaza görüntü akmaya devam eder.
      releaseClient(session, client);
      rotateCode(session); // Ekrandaki kodu görmüş olabilir.
    }
  };

  // mDNS adaylarındaki "xxxx.local" yerine gerçek LAN IP'sini koyar (modem multicast'i engellerse).
  const withRealAddress = (candidate, ip) => {
    if (!injectRealCandidate || !ip || isLoopback(ip) || typeof candidate?.candidate !== 'string') return null;
    if (!MDNS_HOST.test(candidate.candidate)) return null;
    return { ...candidate, candidate: candidate.candidate.replace(MDNS_HOST, ip) };
  };

  io.on('connection', (socket) => {
    const ip = ipOf(socket);
    const on = (event, handler) => socket.on(event, (data, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        handler(data ?? {}, reply);
      } catch (err) {
        console.error(`${event} işlenemedi:`, err.message);
        reply({ ok: false, error: 'server_error' });
      }
    });

    socket.emit('hosts_update', hostList());

    /* ---------- Girdi ajanı ---------- */
    on('agent_register', (data, reply) => {
      if (!verifyAgentToken(data.agentToken)) return reply({ ok: false, error: 'bad_token' });
      // Aynı bağlantı yeniden kaydoluyorsa (yanıtı kaybolmuş) eskisi sahipsiz kalmasın.
      const stale = sessions.get(socket.data.hostId);
      if (socket.data.role === 'agent' && stale?.agentSocketId === socket.id) endSession(stale, 'replaced');
      const hostId = newId();
      const session = {
        hostId,
        label: cleanLabel(data.label),
        agentSocketId: socket.id,
        agentSecret: newSecret(),
        pin: newPin(),
        pinHash: null,
        mediaSocketId: null,
        mediaSecret: null, // PIN'i doğru giren ekran sekmesi kopunca bununla geri döner.
        sharing: false,
        code: newCode(),
        pinGuard: { fails: 0, locks: 0, lockedUntil: 0 },
        codeGuard: { fails: 0, locks: 0, lockedUntil: 0 },
        clients: new Map(),
        agentTimer: null,
        mediaTimer: null,
      };
      session.pinHash = hash(session.pin);
      sessions.set(hostId, session);
      socket.data.role = 'agent';
      socket.data.hostId = hostId;
      return reply({ ok: true, hostId, agentSecret: session.agentSecret, pin: session.pin, code: session.code });
    });

    on('agent_resume', (data, reply) => {
      const session = sessions.get(data.hostId);
      if (!session || !safeEqual(data.agentSecret, session.agentSecret)) {
        return reply({ ok: false, error: 'no_session' });
      }
      clearTimeout(session.agentTimer);
      session.agentSocketId = socket.id;
      socket.data.role = 'agent';
      socket.data.hostId = session.hostId;
      return reply({
        ok: true,
        pin: session.pin,
        code: session.code,
        mediaConnected: Boolean(session.mediaSocketId),
        viewers: liveClients(session).map(viewerInfo),
      });
    });

    on('agent_stop', () => {
      if (socket.data.role === 'agent') {
        const session = sessions.get(socket.data.hostId);
        if (session && session.agentSocketId === socket.id) endSession(session, 'stopped');
      }
    });

    /* ---------- Ekran paylaşan sekme (media) ---------- */
    on('media_join', (data, reply) => {
      // Karşılama sayfasından gelindiğinde bağlantıda oturum kimliği olmaz; tek oturum varsa PIN yeter.
      const only = sessions.size === 1 ? sessions.values().next().value : undefined;
      const session = data.hostId ? sessions.get(data.hostId) : only;
      if (!session) return reply({ ok: false, error: 'no_session' });
      // Geri dönen sekme PIN kilidinden etkilenmez: başkasının yanlış denemeleri yayını düşürmesin.
      if (!safeEqual(data.resume, session.mediaSecret)) {
        if (isLocked(ip) || session.pinGuard.lockedUntil > Date.now()) return reply({ ok: false, error: 'locked' });
        if (!safeEqualHash(data.pin, session.pinHash)) {
          recordFailure(ip, session.pinGuard);
          return reply({ ok: false, error: 'bad_pin' });
        }
        failures.delete(ip);
        clearGuard(session.pinGuard);
        // Kendiliğinden geri katılan sekmenin sırrı eskimişse, kopukken oturuma başka bir sekme katılmış:
        // oturumu ondan geri almasın; yalnızca kopukken basılan "Çıkar" uygulanır. (Kullanıcının kendi
        // isteği, ör. yeniden "Ekranı Paylaş", oturumu yine alır.)
        if (data.auto === true && data.resume) {
          if (Array.isArray(data.kick)) data.kick.slice(0, 32).forEach((id) => removeClient(session, id));
          return reply({ ok: false, error: 'replaced' });
        }
        session.mediaSecret = newSecret();
      }
      clearTimeout(session.mediaTimer);
      // Bağlantı kopukken basıldığı için sunucuya ulaşmayan "Durdur" ve "Çıkar" burada uygulanır.
      if (data.revoke === true) revokeClients(session, 'stopped');
      else if (Array.isArray(data.kick)) data.kick.slice(0, 32).forEach((id) => removeClient(session, id));
      // Aynı oturuma ikinci bir ekran bağlanırsa eskisini düşür.
      const previous = mediaSocket(session);
      if (previous && previous.id !== socket.id) previous.emit('host_ended', { reason: 'replaced' });
      session.mediaSocketId = socket.id;
      socket.data.role = 'media';
      socket.data.hostId = session.hostId;
      // Yayındaki sekmenin yerine henüz yayın yapmayan biri geldiyse basılı tuşlar bırakılsın.
      if (session.sharing && data.sharing !== true) {
        agentSocket(session)?.emit('media_lost', { reason: 'replaced' });
        for (const client of liveClients(session)) io.to(client.socketId).emit('media_lost', { reason: 'replaced' });
      }
      session.sharing = data.sharing === true;
      agentSocket(session)?.emit('media_attached');
      publishHosts();
      return reply({
        ok: true,
        hostId: session.hostId,
        resume: session.mediaSecret,
        code: session.code,
        label: session.label,
        urls: joinBases(),
        iceServers: iceServers(),
        viewers: liveClients(session).map(viewerInfo),
      });
    });

    const isMedia = () => {
      const session = sessions.get(socket.data.hostId);
      return session && session.mediaSocketId === socket.id ? session : null;
    };

    // Yanıt döner: ekran sekmesi ulaşmadığını anlarsa isteği yeniden katılırken tekrar iletir.
    on('media_stop', (data, reply) => {
      const session = isMedia();
      if (!session) return reply({ ok: false, error: 'not_media' });
      revokeClients(session, 'stopped');
      session.mediaSocketId = null;
      session.sharing = false;
      agentSocket(session)?.emit('media_lost', { reason: 'stopped' });
      publishHosts();
      return reply({ ok: true });
    });

    on('kick', ({ clientId }, reply) => {
      const session = isMedia();
      if (!session) return reply({ ok: false, error: 'not_media' });
      removeClient(session, clientId);
      return reply({ ok: true });
    });

    /* ---------- Kontrolcü ---------- */
    on('client_join', (data, reply) => {
      const session = sessions.get(data.hostId);
      let token = typeof data.token === 'string' && session?.clients.has(data.token) ? data.token : null;
      // Ekran sekmesi kısa süreliğine koptuysa eşleşmiş kontrolcü reddedilmez, görüntüyü bekler.
      if (!session || (!session.mediaSocketId && !token)) return reply({ ok: false, error: 'no_host' });

      if (!token) {
        if (isLocked(ip) || session.codeGuard.lockedUntil > Date.now()) return reply({ ok: false, error: 'locked' });
        if (!data.code) return reply({ ok: false, error: 'need_code' });
        if (!safeEqual(data.code, session.code)) {
          if (recordFailure(ip, session.codeGuard)) rotateCode(session);
          return reply({ ok: false, error: 'bad_code' });
        }
        failures.delete(ip);
        clearGuard(session.codeGuard);
        token = newSecret();
        session.clients.set(token, { id: newId(), socketId: null });
        rotateCode(session); // Kod tek kullanımlık.
      }

      const client = session.clients.get(token);
      if (client.socketId && client.socketId !== socket.id) {
        io.to(client.socketId).emit('host_ended', { reason: 'replaced' });
        releaseClient(session, client, { tellMedia: false });
      }
      Object.assign(client, cleanProfile(data), {
        socketId: socket.id, ip, mode: data.mode === 'gamer' ? 'gamer' : 'user',
      });
      socket.data.role = 'client';
      socket.data.hostId = session.hostId;
      socket.data.clientId = client.id;
      reply({ ok: true, token, label: session.label, iceServers: iceServers() });
      // TURN kimlikleri kısa ömürlü: ekran sekmesi her katılımda tazesini alır.
      mediaSocket(session)?.emit('viewer_join', { ...viewerInfo(client), iceServers: iceServers() });
    });

    on('client_leave', () => {
      const found = clientOf(socket);
      if (found) releaseClient(found.session, found.client);
    });

    /* ---------- Sinyal taşıma ---------- */
    on('offer', (data) => {
      const session = isMedia();
      const client = session && liveClients(session).find((c) => c.id === data.target);
      if (!client) return;
      io.to(client.socketId).emit('offer', { offer: data.offer });
      const extra = withRealAddress(data.offer, isLoopback(client.ip) ? null : ip);
      if (extra) io.to(client.socketId).emit('offer', { offer: extra });
    });

    for (const event of ['answer', 'ice_candidate']) {
      on(event, (data) => {
        const key = event === 'answer' ? 'answer' : 'candidate';
        const session = isMedia();
        if (session) {
          // media -> kontrolcü
          const client = liveClients(session).find((c) => c.id === data.target);
          if (client) io.to(client.socketId).emit(event, { [key]: data[key] });
          return;
        }
        const found = clientOf(socket);
        if (!found) return;
        const media = mediaSocket(found.session);
        if (!media) return;
        media.emit(event, { [key]: data[key], clientId: found.client.id });
        const extra = withRealAddress(data[key], found.client.ip);
        if (extra) media.emit(event, { [key]: extra, clientId: found.client.id });
      });
    }

    /* ---------- Kontrol komutları: kontrolcü -> ajan ---------- */
    on('remote_control', (data) => {
      const found = clientOf(socket);
      // Ekran paylaşılmıyorsa (sekme kapandı ya da yenilendi) kimse görmeden kontrol edemez.
      if (found?.session.mediaSocketId && found.session.sharing) {
        agentSocket(found.session)?.emit('remote_control', { clientId: found.client.id, data });
      }
    });

    /* ---------- Kopma ---------- */
    socket.on('disconnect', () => {
      const session = sessions.get(socket.data.hostId);
      if (!session) return;
      if (socket.data.role === 'agent' && session.agentSocketId === socket.id) {
        session.agentTimer = setTimeout(() => endSession(session, 'agent_offline'), agentGraceMs);
        session.agentTimer.unref?.();
      } else if (socket.data.role === 'media' && session.mediaSocketId === socket.id) {
        dropMedia(session, 'offline');
        clearTimeout(session.mediaTimer);
        session.mediaTimer = setTimeout(() => {
          if (!session.mediaSocketId) revokeClients(session, 'offline');
        }, mediaGraceMs);
        session.mediaTimer.unref?.();
      } else if (socket.data.role === 'client') {
        const found = clientOf(socket);
        if (found) releaseClient(found.session, found.client);
      }
    });
  });

  return {
    io,
    close: () => {
      for (const session of [...sessions.values()]) endSession(session, 'stopped');
      return io.close();
    },
    _sessions: sessions,
    _reset: () => { // Yalnızca testler arası izolasyon için.
      for (const s of sessions.values()) { clearTimeout(s.agentTimer); clearTimeout(s.mediaTimer); }
      sessions.clear();
      failures.clear();
    },
  };
}
