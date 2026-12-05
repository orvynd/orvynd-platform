import type { Metadata } from 'next';

import { SiteFrame } from './site-shell';
import { NotFoundContent } from './not-found-content';

export const metadata: Metadata = {
  title: 'Page not found | Orvynd',
  description: 'The requested Orvynd page could not be found.',
  robots: { index: false, follow: false, nocache: true },
};

export default function NotFound() {
  return (
    <SiteFrame>
      <NotFoundContent />
    </SiteFrame>
  );
}
