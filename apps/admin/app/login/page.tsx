import type { Metadata } from 'next';

import { LoginClient } from './login-client';

export const metadata: Metadata = {
  title: 'Sign in | Orvynd Admin',
  robots: { index: false, follow: false, nocache: true },
};

export default function LoginPage() {
  return (
    <main id="main-content" className="orvynd-admin-auth-shell" tabIndex={-1}>
      <a className="orvynd-admin-skip-link" href="#main-content">
        Skip to sign in
      </a>
      <LoginClient />
    </main>
  );
}
