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
import { isIP } from 'node:net';

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] as [
    number,
    number,
    number,
    number,
  ];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  return octets;
}

function isPrivateOrReservedIpv4Octets(
  octets: [number, number, number, number]
): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved + broadcast
  return false;
}

/**
 * Parses an IPv6 literal (compressed, expanded, dotted-IPv4 tail, or
 * hex-normalized IPv4-mapped) into its canonical eight 16-bit groups.
 */
function parseIpv6Groups(raw: string): number[] | null {
  const cleaned = raw.toLowerCase().replace(/^\[|\]$/g, '').split('%')[0] ?? '';
  if (!cleaned || !cleaned.includes(':')) return null;

  // Handle dotted IPv4 tail (e.g. ::ffff:127.0.0.1 or ::127.0.0.1)
  let work = cleaned;
  const lastColon = work.lastIndexOf(':');
  const tail = work.slice(lastColon + 1);
  if (tail.includes('.')) {
    const octets = parseIpv4Octets(tail);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = work.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(':');
    const out: number[] = [];
    for (const tok of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
      out.push(parseInt(tok, 16));
    }
    return out;
  };

  if (doubleColonParts.length === 1) {
    const groups = parseSide(doubleColonParts[0]);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseSide(doubleColonParts[0]);
  const right = parseSide(doubleColonParts[1]);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

/** True for loopback / private / link-local / multicast / reserved IPv4 or IPv6. */
export function isPrivateOrReservedIp(ip: string): boolean {
  const trimmed = ip.trim().replace(/^\[|\]$/g, '');
  const v4 = parseIpv4Octets(trimmed);
  if (v4) return isPrivateOrReservedIpv4Octets(v4);

  const g = parseIpv6Groups(trimmed);
  if (!g) return true; // Fail closed on unparseable IP strings

  const [g0, g1, g2, g3, g4, g5, g6, g7] = g;
  const isAllZeroPrefix = (count: number) =>
    g.slice(0, count).every((x) => x === 0);

  // ::/128 (unspecified) and ::1/128 (loopback)
  if (isAllZeroPrefix(7) && (g7 === 0 || g7 === 1)) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6 — handles BOTH dotted and WHATWG hex forms!)
  if (isAllZeroPrefix(5) && g5 === 0xffff) {
    return isPrivateOrReservedIpv4Octets([
      (g6 >>> 8) & 0xff,
      g6 & 0xff,
      (g7 >>> 8) & 0xff,
      g7 & 0xff,
    ]);
  }

  // ::ffff:0:0:0/96 (IPv4-translated)
  if (isAllZeroPrefix(4) && g4 === 0xffff && g5 === 0) return true;

  // ::/96 (deprecated IPv4-compatible IPv6, e.g. ::127.0.0.1 / ::7f00:1)
  if (isAllZeroPrefix(6)) return true;

  // 64:ff9b::/96 and 64:ff9b:1::/48 (NAT64 well-known / local-use)
  if (g0 === 0x0064 && g1 === 0xff9b) return true;

  // 100::/64 (discard-only)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true;

  // 2001::/32 (Teredo), 2001:db8::/32 (documentation), 2001:10::/28 (ORCHID)
  if (g0 === 0x2001 && (g1 === 0x0000 || g1 === 0x0db8 || (g1 & 0xfff0) === 0x0010 || (g1 & 0xfff0) === 0x0020)) {
    return true;
  }

  // 2002::/16 (6to4 — embeds IPv4 in g1:g2; block all 6to4 or check embedded IPv4)
  if (g0 === 0x2002) return true;

  // fc00::/7 (Unique Local Addresses)
  if ((g0 & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-Local) and fec0::/10 (deprecated Site-Local)
  if ((g0 & 0xffc0) === 0xfe80 || (g0 & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (Multicast)
  if ((g0 & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * True if `rawUrl`'s host is an http(s) URL without embedded credentials
 * whose host resolves only to publicly-routable address(es). Returns false
 * for a malformed URL, non-http(s) protocol, obvious internal name
 * (`localhost`, `*.local`, `*.internal`, `*.home.arpa`), literal private IP,
 * or a hostname that resolves to any private/reserved address.
 */
export async function isDeliverableUrl(rawUrl: string): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }
  if (parsed.username || parsed.password) {
    return false;
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!host) return false;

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
