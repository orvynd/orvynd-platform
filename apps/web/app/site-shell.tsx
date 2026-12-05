import type { ReactNode } from 'react';

import { ThemeToggle } from '@orvynd/ui';

const navigation = [
  { href: '/#projects', label: 'Projects' },
  { href: '/#documentation', label: 'Documentation' },
  { href: '/#changelog', label: 'Changelog' },
] as const;

function BrandMark() {
  return (
    <svg aria-hidden="true" className="orvynd-brand__mark" viewBox="0 0 32 32" fill="none" focusable="false">
      <rect x="1" y="1" width="30" height="30" rx="9" fill="currentColor" opacity="0.14" />
      <path
        d="M9 22.5v-13h7.1a6.4 6.4 0 0 1 0 12.8H9Z"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path d="m18.5 18.5 5.5 4" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

function NavigationLinks({ mobile = false }: { readonly mobile?: boolean }) {
  return (
    <ul className={mobile ? 'orvynd-mobile-nav__list' : 'orvynd-site-nav__list'}>
      {navigation.map((item) => (
        <li key={item.href}>
          <a className={mobile ? 'orvynd-mobile-nav__link' : 'orvynd-site-nav__link'} href={item.href}>
            {item.label}
          </a>
        </li>
      ))}
    </ul>
  );
}

export function SiteHeader() {
  return (
    <header className="orvynd-site-header">
      <div className="orvynd-site-header__inner">
        <a className="orvynd-brand" href="/" aria-label="Orvynd home">
          <BrandMark />
          <span>Orvynd</span>
        </a>

        <nav className="orvynd-site-nav" aria-label="Primary navigation">
          <NavigationLinks />
        </nav>

        <div className="orvynd-site-header__actions">
          <ThemeToggle />
          <details className="orvynd-mobile-nav">
            <summary className="orvynd-mobile-nav__summary">
              <svg
                aria-hidden="true"
                className="orvynd-mobile-nav__icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                focusable="false"
              >
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
              <span>Menu</span>
            </summary>
            <nav className="orvynd-mobile-nav__panel" aria-label="Mobile navigation">
              <NavigationLinks mobile />
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="orvynd-site-footer">
      <div className="orvynd-site-footer__inner">
        <div className="orvynd-site-footer__identity">
          <a className="orvynd-brand" href="/" aria-label="Orvynd home">
            <BrandMark />
            <span>Orvynd</span>
          </a>
          <p>Minecraft projects, releases and documentation in one focused place.</p>
        </div>
        <nav aria-label="Footer navigation">
          <NavigationLinks />
        </nav>
        <p className="orvynd-site-footer__meta">© 2026 Orvynd. Built for the community.</p>
      </div>
    </footer>
  );
}

export function SiteFrame({ children }: { readonly children: ReactNode }) {
  return (
    <div className="orvynd-site-frame">
      <a className="orvynd-skip-link" href="#main-content">
        Skip to main content
      </a>
      <SiteHeader />
      <div className="orvynd-site-frame__content">{children}</div>
      <SiteFooter />
    </div>
  );
}
