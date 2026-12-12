import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/** Veriqa opens URLs that users type. Without a check it could be pointed at its own network. */

function privateV4(ip: string) {
  const [a, b] = ip.split('.').map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata (169.254.169.254)
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224 // multicast and reserved
  );
}

/** The eight 16-bit groups of an IPv6 address. */
function groupsOf(ip: string): number[] | null {
  const [head, tail = null] = ip.split('::');
  if (ip.split('::').length > 2) return null;
  const part = (text: string) =>
    text === ''
      ? []
      : text.split(':').flatMap((g) => {
          if (g.includes('.')) {
            const o = g.split('.').map(Number);
            return [(o[0] << 8) | o[1], (o[2] << 8) | o[3]];
          }
          return [parseInt(g, 16)];
        });
  const left = part(head);
  const right = tail === null ? [] : part(tail);
  const missing = 8 - left.length - right.length;
  if (tail === null ? missing !== 0 : missing < 0) return null;
  const all = [
    ...left,
    ...Array<number>(Math.max(0, missing)).fill(0),
    ...right,
  ];
  return all.length === 8 && all.every((n) => n >= 0 && n <= 0xffff)
    ? all
    : null;
}

const v4Of = (hi: number, lo: number) =>
  [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');

export function isPrivateAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return privateV4(ip);
  if (kind !== 6) return true; // not an address we understand: refuse
  const g = groupsOf(ip.toLowerCase());
  if (!g) return true;
  const zeros = (n: number) => g.slice(0, n).every((x) => x === 0);
  // an IPv4 address inside an IPv6 one (::ffff:a.b.c.d is written ::ffff:7f00:1 by URL parsers)
  if (zeros(5) && (g[5] === 0xffff || g[5] === 0)) {
    return g.slice(0, 7).every((x, i) => i === 5 || x === 0) &&
      g[7] === 0 &&
      g[6] === 0
      ? true // :: and the like
      : privateV4(v4Of(g[6], g[7]));
  }
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0))
    return privateV4(v4Of(g[6], g[7])); // NAT64
  if (g[0] === 0x2002) return privateV4(v4Of(g[1], g[2])); // 6to4
  return (
    g.every((x) => x === 0) ||
    (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) || // ::1
    (g[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (g[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (g[0] & 0xff00) === 0xff00 // multicast
  );
}

export class UrlNotAllowed extends Error {}

/** http(s) only; unless private hosts are allowed, every address the name resolves to must be public. */
export async function assertAllowedUrl(
  raw: string,
  allowPrivate: boolean,
): Promise<URL> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new UrlNotAllowed('That is not a valid web address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:')
    throw new UrlNotAllowed('Only http and https addresses can be opened.');
  if (url.username || url.password)
    throw new UrlNotAllowed(
      'Do not put a user name or password in the address.',
    );
  if (allowPrivate) return url;

  const host = url.hostname.replace(/^\[|\]$/g, '');
  let addresses: string[];
  try {
    addresses = isIP(host)
      ? [host]
      : (await lookup(host, { all: true })).map((a) => a.address);
  } catch {
    throw new UrlNotAllowed(`The address ${host} could not be found.`);
  }
  if (!addresses.length || addresses.some(isPrivateAddress))
    throw new UrlNotAllowed(
      'This address points to a private network, which Veriqa does not open.',
    );
  return url;
}
