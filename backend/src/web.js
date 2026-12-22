import { existsSync } from 'node:fs';
import path from 'node:path';
import express from 'express';

// IP başına basit jeton-kovası: statik dosya sunucusunu sel'e karşı korur (CodeQL: missing-rate-limiting).
const rateLimiter = ({ perSecond = 40, burst = 120 } = {}) => {
  const buckets = new Map();
  setInterval(() => buckets.clear(), 60_000).unref?.();
  return (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'x';
    const now = Date.now();
    const b = buckets.get(ip) ?? { tokens: burst, at: now };
    b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * perSecond) - 1;
    b.at = now;
    buckets.set(ip, b);
    if (b.tokens < 0) return res.status(429).type('text').send('Çok fazla istek.');
    return next();
  };
};

/** Derlenmiş arayüzü güvenlik başlıklarıyla ve hız sınırıyla sunan Express uygulaması. */
export function buildApp(dist, { trustProxy = false, requireBuild = true } = {}) {
  if (requireBuild && !existsSync(path.join(dist, 'index.html'))) {
    console.error('Arayüz derlenmemiş. Proje kök klasöründe "npm start" çalıştırın.');
    process.exit(1);
  }
  const app = express();
  app.disable('x-powered-by');
  app.set('env', 'production'); // Hata yanıtlarında dosya yolları ve yığın izi görünmesin.
  app.set('trust proxy', trustProxy ? 1 : false); // Hız sınırı proxy'yi değil istemciyi saysın.
  app.use(rateLimiter());
  app.use((req, res, next) => {
    res.set({
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Permissions-Policy': 'display-capture=(self), microphone=(), camera=(), geolocation=()',
    });
    next();
  });
  app.use(express.static(dist, { index: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));
  // root ile: proje nokta ile başlayan bir klasördeyse mutlak yol 404 verirdi.
  app.get(/.*/, (req, res) => res.sendFile('index.html', { root: dist }));
  return app;
}
