import { createHmac } from 'node:crypto';

/**
 * Geçici TURN kimlik bilgisi (coturn use-auth-secret / REST). Paylaşılan sır istemciye
 * gitmez; her istemci kısa ömürlü bir kullanıcı adı/parola alır.
 */
export function buildIceServers(env) {
  const servers = [];
  const stun = env.STUN_URL || (env.TURN_HOST && `stun:${env.TURN_HOST}:${env.TURN_PORT || 3478}`);
  if (stun) servers.push({ urls: stun });

  if (env.TURN_HOST && env.TURN_SECRET) {
    const port = env.TURN_PORT || 3478;
    const ttl = Number(env.TURN_TTL) || 3600;
    const username = `${Math.floor(Date.now() / 1000) + ttl}`;
    const credential = createHmac('sha1', env.TURN_SECRET).update(username).digest('base64');
    const urls = [`turn:${env.TURN_HOST}:${port}`, `turn:${env.TURN_HOST}:${port}?transport=tcp`];
    if (env.TURNS_PORT) urls.push(`turns:${env.TURN_HOST}:${env.TURNS_PORT}?transport=tcp`);
    servers.push({ urls, username, credential });
  } else if (!stun) {
    // Hiçbir şey ayarlı değilse genel STUN'a düş (yalnızca aday keşfi, veri taşımaz).
    servers.push({ urls: 'stun:stun.l.google.com:19302' });
  }
  return servers;
}

// Kimlik bilgileri kısa ömürlü olduğundan istemci yeniledikçe taze üretilmelidir.
export const iceServersProvider = (env) => () => buildIceServers(env);
