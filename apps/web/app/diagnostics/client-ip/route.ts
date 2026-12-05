import { resolveCanonicalClientIp } from '@orvynd/core';

export const dynamic = 'force-dynamic';

const headers = {
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json; charset=utf-8',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
};

/**
 * Local/CI-only probe for the Caddy -> web trusted proxy contract.
 * Production does not enable ORVYND_CLIENT_IP_DIAGNOSTICS.
 */
export function GET(request: Request): Response {
  if (process.env.ORVYND_CLIENT_IP_DIAGNOSTICS !== '1') {
    return new Response('Not Found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  return Response.json(
    { clientIp: resolveCanonicalClientIp(request.headers) },
    {
      status: 200,
      headers,
    },
  );
}
