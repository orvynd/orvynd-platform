import type { Metadata } from 'next';

import { AccessClient } from './access-client';

export const metadata: Metadata = {
  title: 'Access and roles | Orvynd Admin',
  robots: { index: false, follow: false },
};

export default function AccessPage() {
  return <AccessClient />;
}
