import net from 'node:net';

/** Adresse locale, privée ou réservée : un flux ne doit pas pouvoir y envoyer Ve'a. */
export function adressePrivee(ip) {
  if (net.isIPv6(ip)) {
    const l = ip.toLowerCase(), v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
    return v4 ? adressePrivee(v4[1]) : l === '::' || l === '::1' || /^f[cd]/.test(l) || /^fe[89ab]/.test(l);
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 168 || b === 0));
}
