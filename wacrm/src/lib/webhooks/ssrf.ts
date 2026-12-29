// ============================================================
// SSRF guard for outbound webhook delivery.
//
// A webhook URL is attacker-influenced (any account admin with
// `webhooks:manage` can register one) and our server makes the request,
// so an unguarded fetch is a Server-Side Request Forgery primitive: a
// URL pointing at `127.0.0.1`, a cloud metadata IP (`169.254.169.254`),
// or an RFC1918 host would let a caller probe / POST to internal
// services from the app's network.
//
// `isDeliverableUrl` resolves the host and rejects any address that is
// loopback, private, link-local, ULA, or otherwise non-publicly-
// routable. Combined with `redirect: 'manual'` at the call site (so a
// public URL can't 3xx-bounce to an internal one), this blocks the
// common SSRF vectors. It is NOT a defense against DNS rebinding (a
// host that resolves public here but flips to private before connect) —
// that needs pinning the resolved IP into the socket, which fetch
// doesn't expose; documented as a residual risk.
// ============================================================

import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/** IPv4 ranges that are not public unicast (IANA special-purpose registry). */
const NON_PUBLIC_V4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
] as const) {
  NON_PUBLIC_V4.addSubnet(network, prefix, 'ipv4');
}
NON_PUBLIC_V4.addAddress('168.63.129.16'); // Azure host agent

/** The eight 16-bit groups of an IPv6 address, or null if unparsable. */
function ipv6Groups(ip: string): number[] | null {
  let canonical: string;
  try {
    // The URL parser rewrites every spelling (dotted tail included) as hex.
    canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
  } catch {
    return null; // zone ids and junk
  }
  const [head, tail] = canonical.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const fill =
    tail === undefined
      ? []
      : Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...fill, ...right].map((group) => parseInt(group, 16));
}

/** True for anything that is not a public unicast IPv4 or IPv6 address. */
export function isPrivateOrReservedIp(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '');
  const family = isIP(bare);
  if (family === 4) return NON_PUBLIC_V4.check(bare, 'ipv4');
  if (family !== 6) return true;

  const g = ipv6Groups(bare);
  if (!g) return true;
  // IPv4 carried inside IPv6 (::ffff:a.b.c.d, NAT64) is as public as the IPv4.
  const mapped = g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff;
  const nat64 =
    g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0);
  if (mapped || nat64) {
    return isPrivateOrReservedIp(
      `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`,
    );
  }

  // Only global unicast (2000::/3) is public, minus Teredo, documentation
  // and 6to4 (which embeds an IPv4 address).
  if ((g[0] & 0xe000) !== 0x2000) return true;
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return true;
  if (g[0] === 0x2002) return true;
  if (g[0] === 0x3fff && (g[1] & 0xf000) === 0) return true;
  return false;
}

/**
 * True if `rawUrl` is an http(s) URL without embedded credentials whose
 * host resolves only to publicly-routable address(es). Returns false for a
 * malformed URL, an obvious internal name (`localhost`, `*.local`,
 * `*.internal`, `*.home.arpa`), a literal private IP, or a hostname that
 * resolves to any private/reserved address.
 */
export async function isDeliverableUrl(rawUrl: string): Promise<boolean> {
  let host: string;
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    host = url.hostname.replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }

  if (isIP(host)) return !isPrivateOrReservedIp(host);

  const lower = host.toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.home.arpa')
  ) {
    return false;
  }

  try {
    const results = await lookup(host, { all: true });
    if (results.length === 0) return false;
    return results.every((r) => !isPrivateOrReservedIp(r.address));
  } catch {
    return false; // unresolvable → not deliverable
  }
}

const MAX_MEDIA_REDIRECTS = 3;

/**
 * A media link the MboWazap gateway is about to download from inside its
 * own network, and send to a chat. Our own storage is trusted wherever it
 * lives; anything else must be public, redirects included. Redirects are
 * followed here, checking each hop, so the gateway can refuse them.
 * Returns the URL to hand over, or null if it may not be fetched.
 */
export async function resolveMediaUrl(
  rawUrl: string,
  storageUrl = process.env.NEXT_PUBLIC_SUPABASE_URL,
): Promise<string | null> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (
    storageUrl &&
    url.origin === new URL(storageUrl).origin &&
    url.pathname.startsWith('/storage/v1/object/')
  ) {
    return url.toString();
  }

  for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop++) {
    if (!(await isDeliverableUrl(url.toString()))) return null;
    let res: Response;
    try {
      res = await fetch(url, {
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      return null;
    }
    await res.body?.cancel().catch(() => {});
    if (res.status < 300 || res.status >= 400) return url.toString();
    const location = res.headers.get('location');
    if (!location) return null;
    url = new URL(location, url);
  }
  return null;
}
