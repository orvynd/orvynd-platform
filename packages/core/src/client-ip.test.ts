import { describe, expect, it } from 'vitest';

import { CANONICAL_CLIENT_IP_HEADER, parseCanonicalClientIp, resolveCanonicalClientIp } from './client-ip.js';

describe('canonical client IP contract', () => {
  it('accepts exactly one valid IPv4 or IPv6 literal', () => {
    expect(parseCanonicalClientIp('203.0.113.42')).toBe('203.0.113.42');
    expect(parseCanonicalClientIp(' 2001:DB8::42 ')).toBe('2001:db8::42');
    for (const value of ['::1', '::', '1::', '2001:db8:0:0:0:0:0:1', '::ffff:192.0.2.1']) {
      expect(parseCanonicalClientIp(value), value).not.toBeNull();
    }
  });

  it('rejects empty, malformed, list, host, port and zone-index values', () => {
    for (const value of [
      '',
      'not-an-ip',
      '203.0.113.42, 198.51.100.1',
      'example.com',
      '203.0.113.42:443',
      '[2001:db8::42]',
      'fe80::1%eth0',
      '999.1.1.1',
      '01.2.3.4',
      '1:2:3:4:5:6:7',
      '1::2::3',
      ':::',
      '::ffff:999.1.1.1',
    ]) {
      expect(parseCanonicalClientIp(value), value).toBeNull();
    }
    expect(parseCanonicalClientIp(null)).toBeNull();
    expect(parseCanonicalClientIp(undefined)).toBeNull();
  });

  it('reads only the private canonical header and ignores spoofable forwarding headers', () => {
    const values = new Map<string, string>([
      [CANONICAL_CLIENT_IP_HEADER, '203.0.113.42'],
      ['cf-connecting-ip', '198.51.100.9'],
      ['x-forwarded-for', '198.51.100.8'],
      ['x-real-ip', '198.51.100.7'],
    ]);
    expect(resolveCanonicalClientIp({ get: (name) => values.get(name) ?? null })).toBe('203.0.113.42');
    values.delete(CANONICAL_CLIENT_IP_HEADER);
    expect(resolveCanonicalClientIp({ get: (name) => values.get(name) ?? null })).toBeNull();
  });
});
