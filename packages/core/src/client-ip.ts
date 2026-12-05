/**
 * Caddy writes this header from its own trusted-client-IP resolution. Public
 * applications must never read forwarding headers supplied by a browser.
 */
export const CANONICAL_CLIENT_IP_HEADER = 'x-orvynd-client-ip' as const;

export type HeaderLookup = {
  get(name: string): string | null;
};

function isIpv4(candidate: string): boolean {
  const parts = candidate.split('.');
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith('0')) return false;
    return Number(part) <= 255;
  });
}

function ipv6GroupCount(section: string, isFinalSection: boolean): number | null {
  if (!section) return 0;
  const tokens = section.split(':');
  let groups = 0;
  for (const [index, token] of tokens.entries()) {
    if (!token) return null;
    if (token.includes('.')) {
      if (!isFinalSection || index !== tokens.length - 1 || !isIpv4(token)) return null;
      groups += 2;
      continue;
    }
    if (!/^[a-f0-9]{1,4}$/i.test(token)) return null;
    groups += 1;
  }
  return groups;
}

function isIpv6(candidate: string): boolean {
  if (!candidate || candidate.includes('%')) return false;
  const compressedParts = candidate.split('::');
  if (compressedParts.length > 2) return false;

  if (compressedParts.length === 1) {
    return ipv6GroupCount(candidate, true) === 8;
  }

  const [left = '', right = ''] = compressedParts;
  const leftGroups = ipv6GroupCount(left, right === '');
  const rightGroups = ipv6GroupCount(right, true);
  if (leftGroups === null || rightGroups === null) return false;
  return leftGroups + rightGroups < 8;
}

/**
 * Accepts exactly one literal IPv4/IPv6 address. Lists, host names, ports,
 * zone identifiers and malformed values are rejected.
 */
export function parseCanonicalClientIp(value: string | null | undefined): string | null {
  const candidate = value?.trim();
  if (!candidate || candidate.includes(',')) return null;
  return isIpv4(candidate) || isIpv6(candidate) ? candidate.toLowerCase() : null;
}

/** Resolves only the canonical header written by the private reverse proxy. */
export function resolveCanonicalClientIp(headers: HeaderLookup): string | null {
  return parseCanonicalClientIp(headers.get(CANONICAL_CLIENT_IP_HEADER));
}
