import type { Metadata } from 'next';

import { SecurityClient } from './security-client';

export const metadata: Metadata = {
  title: 'Security | Orvynd Admin',
  robots: { index: false, follow: false, nocache: true },
};

export default function SecurityPage() {
  return <SecurityClient />;
}
