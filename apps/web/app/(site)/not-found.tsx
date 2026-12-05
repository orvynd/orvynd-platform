import type { Metadata } from 'next';

import { NotFoundContent } from '../not-found-content';

export const metadata: Metadata = {
  title: 'Page not found | Orvynd',
  description: 'The requested Orvynd page could not be found.',
  robots: { index: false, follow: false, nocache: true },
};

export default function SiteNotFound() {
  return <NotFoundContent />;
}
