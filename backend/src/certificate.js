import { X509Certificate } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { generate } from 'selfsigned';
import { lanAddresses } from './network.js';

const DAY = 24 * 60 * 60 * 1000;

const isUsable = (pem, addresses) => {
  try {
    const cert = new X509Certificate(pem);
    return Date.parse(cert.validTo) - Date.now() > 7 * DAY && addresses.every((ip) => cert.checkIP(ip));
  } catch {
    return false;
  }
};

/**
 * Ekran yakalama yalnızca HTTPS'te çalışır. Sertifikayı bir kez üretip saklıyoruz ki
 * tarayıcıda verdiğiniz onay her açılışta sıfırlanmasın; IP değişince yenilenir.
 */
export async function loadCertificate(dir) {
  const certPath = path.join(dir, 'cert.pem');
  const keyPath = path.join(dir, 'key.pem');
  const addresses = ['127.0.0.1', ...lanAddresses()];

  try {
    const [cert, key] = await Promise.all([readFile(certPath, 'utf8'), readFile(keyPath, 'utf8')]);
    if (isUsable(cert, addresses)) return { cert, key };
  } catch {
    // İlk çalıştırma: dosyalar henüz yok.
  }

  const pems = await generate([{ name: 'commonName', value: 'Local Remote Control' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate: new Date(Date.now() + 365 * DAY),
    extensions: [
      { name: 'basicConstraints', cA: false, critical: true },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 2, value: os.hostname() },
          ...addresses.map((ip) => ({ type: 7, ip })),
        ],
      },
    ],
  });
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await writeFile(certPath, pems.cert);
  await writeFile(keyPath, pems.private, { mode: 0o600 });
  return { cert: pems.cert, key: pems.private };
}
