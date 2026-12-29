/**
 * Which addresses the gateway may fetch on someone else's say-so.
 * Mirrors wacrm's src/lib/webhooks/ssrf.ts.
 */

const dns = require('node:dns/promises');
const net = require('node:net');

const NON_PUBLIC_V4 = new net.BlockList();
for (const [network, prefix] of [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) {
    NON_PUBLIC_V4.addSubnet(network, prefix, 'ipv4');
}
NON_PUBLIC_V4.addAddress('168.63.129.16'); // Azure host agent

/** The eight 16-bit groups of an IPv6 address, or null if unparsable. */
function ipv6Groups(ip) {
    let canonical;
    try {
        // The URL parser rewrites every spelling (dotted tail included) as hex groups.
        canonical = new URL(`http://[${ip}]`).hostname.slice(1, -1);
    } catch (_) {
        return null; // zone ids and junk
    }
    const [head, tail] = canonical.split('::');
    const left = head ? head.split(':') : [];
    const right = tail ? tail.split(':') : [];
    const fill = tail === undefined ? [] : Array(8 - left.length - right.length).fill('0');
    return [...left, ...fill, ...right].map((group) => parseInt(group, 16));
}

/** True only for public unicast IPv4 / IPv6 addresses. */
function isPublicAddress(ip) {
    const bare = String(ip).replace(/^\[|\]$/g, '');
    const family = net.isIP(bare);
    if (family === 4) return !NON_PUBLIC_V4.check(bare, 'ipv4');
    if (family !== 6) return false;

    const g = ipv6Groups(bare);
    if (!g) return false;
    // IPv4 carried inside IPv6 (::ffff:a.b.c.d, NAT64) is as public as the IPv4.
    const mapped = g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff;
    const nat64 = g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0);
    if (mapped || nat64) {
        return isPublicAddress(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
    }

    // Only global unicast (2000::/3), minus Teredo, documentation and 6to4.
    if ((g[0] & 0xe000) !== 0x2000) return false;
    if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return false;
    if (g[0] === 0x2002) return false;
    if (g[0] === 0x3fff && (g[1] & 0xf000) === 0) return false;
    return true;
}

/** True when an http(s) URL resolves only to public addresses. */
async function isPublicHttpUrl(rawUrl, lookup = dns.lookup) {
    let url;
    try {
        url = new URL(rawUrl);
    } catch (_) {
        return false;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host)) return isPublicAddress(host);
    try {
        const records = await lookup(host, { all: true });
        return records.length > 0 && records.every((r) => isPublicAddress(r.address));
    } catch (_) {
        return false;
    }
}

module.exports = { isPublicAddress, isPublicHttpUrl };
