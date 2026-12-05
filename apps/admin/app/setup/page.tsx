import type { Metadata } from 'next';

import { SetupClient } from './setup-client';

export const metadata: Metadata = {
  title: 'Initial enrollment | Orvynd Admin',
  robots: { index: false, follow: false, nocache: true },
};

export default function SetupPage() {
  return (
    <main id="main-content" className="orvynd-admin-auth-shell" tabIndex={-1}>
      <a className="orvynd-admin-skip-link" href="#main-content">
        Skip to enrollment
      </a>
      <SetupClient />
    </main>
  );
}
