import path from 'node:path';

import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  async rewrites() {
    const adminApiOrigin = process.env.ORVYND_ADMIN_API_INTERNAL_ORIGIN;
    if (!adminApiOrigin) return [];
    return [
      {
        source: '/api/v1/:path*',
        destination: `${adminApiOrigin.replace(/\/$/, '')}/api/v1/:path*`,
      },
    ];
  },
};

export default nextConfig;
