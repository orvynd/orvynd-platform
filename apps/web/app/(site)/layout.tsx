import type { ReactNode } from 'react';

import { SiteFrame } from '../site-shell';

export default function PublicSiteLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <SiteFrame>{children}</SiteFrame>;
}
