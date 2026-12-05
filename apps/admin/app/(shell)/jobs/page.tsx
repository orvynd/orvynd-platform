import type { Metadata } from 'next';

import { JobsClient } from './jobs-client';

export const metadata: Metadata = {
  title: 'Jobs | Orvynd Admin',
  robots: { index: false, follow: false },
};

export default function JobsPage() {
  return <JobsClient />;
}
