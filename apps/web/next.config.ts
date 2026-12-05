import path from 'node:path';

import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../../'),
  distDir:
    process.env.ORVYND_I18N_PUBLICATION_FIXTURE === 'en-only'
      ? '.next-i18n-en-only'
      : process.env.ORVYND_SEO_INDEXING_FIXTURE === 'allow'
        ? '.next-seo-indexable'
        : '.next',
  experimental: {
    globalNotFound: true,
  },
};

export default nextConfig;
