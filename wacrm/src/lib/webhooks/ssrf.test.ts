import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  isPrivateOrReservedIp,
  isDeliverableUrl,
  resolveMediaUrl,
} from './ssrf';

describe('isPrivateOrReservedIp', () => {
  it('flags loopback / private / link-local / CGNAT IPv4', () => {
    for (const ip of [
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.1.1',
      '169.254.169.254', // cloud metadata
      '100.64.0.1', // CGNAT
      '0.0.0.0',
    ]) {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    }
  });

  it('allows public IPv4', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '93.184.216.34']) {
      expect(isPrivateOrReservedIp(ip)).toBe(false);
    }
  });

  it('flags loopback / ULA / link-local IPv6 and IPv4-mapped privates', () => {
    for (const ip of ['::1', 'fe80::1', 'fc00::1', 'fd12::34', '::ffff:127.0.0.1']) {
      expect(isPrivateOrReservedIp(ip)).toBe(true);
    }
    expect(isPrivateOrReservedIp('2606:4700:4700::1111')).toBe(false);
  });

  // `new URL()` rewrites [::ffff:127.0.0.1] as [::ffff:7f00:1].
  it('flags private IPv4 however IPv6 spells it, and other reserved ranges', () => {
    for (const ip of [
      '::ffff:7f00:1',
      '::ffff:a9fe:a9fe',
      '64:ff9b::a9fe:a9fe',
      '2002:7f00:1::',
      '::7f00:1',
      'fec0::1',
      'ff02::1',
      '224.0.0.1',
      '198.18.0.1',
      '168.63.129.16',
      'fe80::1%eth0',
      'not-an-ip',
    ]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
    expect(isPrivateOrReservedIp('::ffff:808:808')).toBe(false);
    expect(isPrivateOrReservedIp('64:ff9b::808:808')).toBe(false);
  });
});

describe('resolveMediaUrl', () => {
  const storage = 'http://127.0.0.1:54321';

  afterEach(() => vi.unstubAllGlobals());

  function answer(...responses: Response[]) {
    const fetchSpy = vi.fn<typeof fetch>(async () => responses.shift()!);
    vi.stubGlobal('fetch', fetchSpy);
    return fetchSpy;
  }

  it('trusts our own storage, but nothing else on its host', async () => {
    const fetchSpy = answer();
    const own = `${storage}/storage/v1/object/public/chat-media/a.jpg`;
    expect(await resolveMediaUrl(own, storage)).toBe(own);
    expect(await resolveMediaUrl(`${storage}/rest/v1/contacts`, storage)).toBeNull();
    expect(
      await resolveMediaUrl(`${storage}/storage/v1/object/../../../rest/v1/x`, storage),
    ).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('follows redirects itself and refuses one that points inwards', async () => {
    answer(
      new Response(null, { status: 302, headers: { location: 'https://8.8.4.4/b.jpg' } }),
      new Response('img'),
    );
    expect(await resolveMediaUrl('https://8.8.8.8/a.jpg', storage)).toBe(
      'https://8.8.4.4/b.jpg',
    );

    answer(
      new Response(null, {
        status: 302,
        headers: { location: 'http://[::ffff:169.254.169.254]/latest' },
      }),
    );
    expect(await resolveMediaUrl('https://8.8.8.8/a.jpg', storage)).toBeNull();
  });
});

describe('isDeliverableUrl', () => {
  it('rejects literal private IPs and internal names without DNS', async () => {
    expect(await isDeliverableUrl('https://127.0.0.1/hook')).toBe(false);
    expect(await isDeliverableUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(await isDeliverableUrl('https://[::1]/hook')).toBe(false);
    expect(await isDeliverableUrl('https://localhost/hook')).toBe(false);
    expect(await isDeliverableUrl('https://foo.internal/hook')).toBe(false);
  });

  it('rejects a malformed URL', async () => {
    expect(await isDeliverableUrl('not a url')).toBe(false);
  });

  it('allows a literal public IP', async () => {
    expect(await isDeliverableUrl('https://8.8.8.8/hook')).toBe(true);
  });
});
