import { cache } from 'react';

export const publicSurfaces = ['projects', 'docs', 'changelog'] as const;
export type PublicSurface = (typeof publicSurfaces)[number];
export type PublicSurfaceAvailability = Readonly<Record<PublicSurface, boolean>>;

const unavailable: PublicSurfaceAvailability = { projects: false, docs: false, changelog: false };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAvailability(payload: unknown): PublicSurfaceAvailability | null {
  if (!isRecord(payload) || !Array.isArray(payload.modules)) return null;
  const entries = new Map<string, boolean>();
  for (const value of payload.modules) {
    if (!isRecord(value) || typeof value.id !== 'string' || typeof value.available !== 'boolean') {
      return null;
    }
    if (entries.has(value.id)) return null;
    entries.set(value.id, value.available);
  }
  return {
    projects: entries.get('projects') === true,
    docs: entries.get('docs') === true,
    changelog: entries.get('changelog') === true,
  };
}

function internalOrigin(): URL | null {
  const value = process.env.ORVYND_PUBLIC_API_INTERNAL_ORIGIN;
  if (!value) return null;
  try {
    const origin = new URL(value);
    if (origin.protocol !== 'http:' && origin.protocol !== 'https:') return null;
    if (origin.username || origin.password) return null;
    return origin;
  } catch {
    return null;
  }
}

/**
 * Server-only, fail-closed read model. The public web runtime never receives
 * database or Redis access; it consumes only the safe public API projection.
 */
export const readPublicSurfaceAvailability = cache(async (): Promise<PublicSurfaceAvailability> => {
  const origin = internalOrigin();
  if (!origin) return unavailable;
  try {
    const response = await fetch(new URL('/api/v1/modules/state', origin), {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) return unavailable;
    return parseAvailability(await response.json()) ?? unavailable;
  } catch {
    return unavailable;
  }
});
