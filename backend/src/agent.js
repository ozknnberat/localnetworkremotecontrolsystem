import { io } from 'socket.io-client';
import { createInput } from './input.js';

/**
 * Girdi ajanı: kontrol edilen makinede çalışır, bir sinyal sunucusuna İSTEMCİ olarak bağlanır.
 * Klavye/fare komutlarını yalnızca bu süreç, yalnızca bu makinede uygular. Sunucu (relay)
 * hiçbir komutu kendi üstünde çalıştırmaz. Ajan, PIN ve kodu sunucudan alıp çağırana bildirir;
 * ekranı paylaşan tarayıcı bu PIN ile aynı oturuma bağlanır.
 */
export function createAgent({ url, token, label, driver, rejectUnauthorized = true, onReady, onStatus }) {
  const input = createInput(driver);
  const socket = io(url, {
    transports: ['websocket'],
    rejectUnauthorized,
    reconnection: true,
    reconnectionDelayMax: 5000,
  });

  let session = null; // { hostId, agentSecret, pin, code }
  let connection = 0;

  const register = async () => {
    const current = connection;
    const resume = Boolean(session);
    const event = resume ? 'agent_resume' : 'agent_register';
    const payload = resume
      ? { hostId: session.hostId, agentSecret: session.agentSecret }
      : { agentToken: token, label };
    const reply = await socket.timeout(8000).emitWithAck(event, payload).catch(() => ({ ok: false, error: 'timeout' }));

    if (current !== connection) return undefined; // Yeni bağlantı kaydı devraldı.
    if (reply.error === 'timeout') {
      // Yanıt yok: oturumu atma. Bağlantı duruyorsa yeniden dene, koptuysa 'connect' yeniden kaydeder.
      return socket.connected ? register() : undefined;
    }
    if (!reply.ok && resume) {
      // Oturum sunucuda kalmamış (sunucu yeniden başlamış): yeni oturum aç.
      session = null;
      return register();
    }
    if (!reply.ok) {
      onStatus?.({ state: 'error', error: reply.error });
      if (reply.error === 'bad_token') socket.close(); // Yanlış sır: tekrar denemenin anlamı yok.
      return undefined;
    }
    if (!resume) session = { hostId: reply.hostId, agentSecret: reply.agentSecret };
    session.pin = reply.pin;
    session.code = reply.code;
    onReady?.({ hostId: session.hostId, pin: reply.pin, code: reply.code, resumed: Boolean(resume) });
    onStatus?.({ state: 'ready', mediaConnected: reply.mediaConnected ?? false });
    return undefined;
  };

  socket.on('connect', () => { connection += 1; register(); });
  socket.on('connect_error', (err) => onStatus?.({ state: 'connecting', error: err.message }));

  // Bağlantı ya da ekran giderse "bırakıldı" olayları gelemez: hiçbir tuş basılı kalmasın.
  socket.on('disconnect', () => {
    input.releaseEverything();
    onStatus?.({ state: 'connecting' });
  });
  socket.on('media_lost', () => {
    input.releaseEverything();
    onStatus?.({ state: 'ready', mediaConnected: false });
  });
  socket.on('session_closed', ({ reason }) => {
    input.releaseEverything();
    onStatus?.({ state: 'closed', reason });
  });

  socket.on('remote_control', ({ clientId, data }) => input.handle(clientId, data));
  socket.on('release', ({ clientId }) => input.releaseAll(clientId));
  socket.on('media_attached', () => onStatus?.({ state: 'ready', mediaConnected: true }));

  return {
    socket,
    getSession: () => session,
    close: async () => {
      await input.releaseEverything();
      socket.emit('agent_stop');
      socket.close();
    },
  };
}
