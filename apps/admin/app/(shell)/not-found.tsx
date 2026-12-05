import type { Metadata } from 'next';

import { NotFoundContent } from '../not-found-content';

export const metadata: Metadata = {
  title: 'Page not found | Orvynd Admin',
  description: 'The requested private Orvynd admin page could not be found.',
  robots: { index: false, follow: false, nocache: true },
};

export default function ShellNotFound() {
  return <NotFoundContent />;
}
