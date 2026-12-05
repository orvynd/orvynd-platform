export const ORVYND_PLATFORM = 'orvynd-platform' as const;

export const runtimeBoundaries = ['public', 'admin', 'worker'] as const;

export type RuntimeBoundary = (typeof runtimeBoundaries)[number];

export function isRuntimeBoundary(value: string): value is RuntimeBoundary {
  return runtimeBoundaries.some((boundary) => boundary === value);
}

export {
  CANONICAL_CLIENT_IP_HEADER,
  parseCanonicalClientIp,
  resolveCanonicalClientIp,
  type HeaderLookup,
} from './client-ip.js';

export {
  resolveRobotsPolicy,
  seoSurfaces,
  toNextRobots,
  toXRobotsTag,
  type ResolveRobotsPolicyInput,
  type RobotsPolicy,
  type SeoSurface,
} from './seo.js';
