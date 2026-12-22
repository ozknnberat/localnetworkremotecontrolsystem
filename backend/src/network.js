import os from 'node:os';

export const normalizeIp = (ip = '') => ip.replace(/^::ffff:/i, '').replace(/%.*$/, '');

export const isLoopback = (ip) => ip === '::1' || ip.startsWith('127.');

const VIRTUAL = /vethernet|virtualbox|vmware|docker|wsl|hyper-v|loopback|^br-|^veth|^utun|^tun|^tap|^wg|tailscale|zerotier|wireguard|wintun|warp|nordlynx|radmin|hamachi/i;
// VirtualBox "yalnızca ana makine" kartı Windows'ta "Ethernet 2" gibi görünür; varsayılan alt ağından tanınır.
const isVirtual = (name, address) => VIRTUAL.test(name) || address.startsWith('192.168.56.');

/** Bu bilgisayarın tüm adresleri (IPv4 ve IPv6). */
export const localAddresses = () =>
  Object.values(os.networkInterfaces()).flat().map((i) => normalizeIp(i.address));

/** Telefonun ulaşabileceği IPv4 adresleri; gerçek ağ kartları sanal olanlardan önce gelir. */
export const lanAddresses = () =>
  Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => list
      .filter((i) => i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
      .map((i) => ({ address: i.address, virtual: isVirtual(name, i.address) })))
    .sort((a, b) => a.virtual - b.virtual)
    .map((i) => i.address);

export const isThisMachine = (ip) => isLoopback(ip) || localAddresses().includes(ip);

/** Host başlığı bu makineye mi ait? DNS rebinding saldırılarını eler. */
export const isOwnHostname = (hostname) => {
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const own = os.hostname().toLowerCase();
  return name === 'localhost' || name === own || name === `${own}.local` || isThisMachine(name);
};
