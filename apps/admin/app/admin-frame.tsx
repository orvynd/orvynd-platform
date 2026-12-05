import type { ReactNode } from 'react';

import { ThemeToggle } from '@orvynd/ui';

import { AuthenticatedSecurityLink } from './authenticated-security-link';

const navigation = [
  { href: '/', label: 'Overview' },
  { href: '/system', label: 'System status' },
] as const;

function NavigationLinks({ mobile = false }: Readonly<{ mobile?: boolean }>) {
  return (
    <>
      {navigation.map((item) => (
        <a key={item.href} className="orvynd-admin-nav__link" href={item.href}>
          {item.label}
        </a>
      ))}
      <AuthenticatedSecurityLink />
      {mobile ? null : <span className="orvynd-admin-nav__note">Private control plane</span>}
    </>
  );
}

export function AdminFrame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="orvynd-admin-shell">
      <a className="orvynd-admin-skip-link" href="#main-content">
        Skip to main content
      </a>
      <header className="orvynd-admin-header">
        <div className="orvynd-admin-header__inner">
          <a className="orvynd-admin-brand" href="/">
            <span className="orvynd-admin-brand__mark" aria-hidden="true">
              O
            </span>
            <span>Orvynd</span>
            <span className="orvynd-admin-brand__scope">Admin</span>
          </a>

          <nav className="orvynd-admin-nav" aria-label="Admin navigation">
            <NavigationLinks />
          </nav>

          <div className="orvynd-admin-header__actions">
            <span className="orvynd-admin-privacy">
              <span className="orvynd-admin-privacy__dot" aria-hidden="true" />
              Tailscale-only
            </span>
            <ThemeToggle />
          </div>

          <details className="orvynd-admin-mobile-nav">
            <summary className="orvynd-admin-mobile-nav__summary">Menu</summary>
            <nav className="orvynd-admin-mobile-nav__panel" aria-label="Mobile admin navigation">
              <NavigationLinks mobile />
              <div className="orvynd-admin-mobile-nav__theme">
                <span>Color theme</span>
                <ThemeToggle />
              </div>
            </nav>
          </details>
        </div>
      </header>

      <div className="orvynd-admin-content">{children}</div>

      <footer className="orvynd-admin-footer">
        <div>
          <strong>Orvynd private administration</strong>
          <p>No public admin route. Privileged operations stay behind the private network boundary.</p>
        </div>
        <nav aria-label="Admin footer navigation">
          <a href="/">Overview</a>
          <a href="/system">System status</a>
        </nav>
      </footer>
    </div>
  );
}
