import type { ReactNode } from 'react';

import { createTranslator, localeDisplayNames, type Locale, type Translator } from '@orvynd/i18n';
import { ThemeToggle } from '@orvynd/ui';

import { LocaleSwitcher } from './locale-switcher';
import { webLocalePublication } from './locale-publication';
import { readPublicSurfaceAvailability, type PublicSurfaceAvailability } from './module-state';

const navigation = [
  { hash: 'projects', key: 'navigation.projects', surface: 'projects' },
  { hash: 'documentation', key: 'navigation.documentation', surface: 'docs' },
  { hash: 'changelog', key: 'navigation.changelog', surface: 'changelog' },
] as const;

function navigationSwitchLabels(locale: Locale): Readonly<Record<string, string>> {
  const t = createTranslator(locale);
  return Object.fromEntries(
    webLocalePublication.publishedLocales.map((publishedLocale) => [
      publishedLocale,
      t.t('language.switchTo', { language: localeDisplayNames[publishedLocale] }),
    ]),
  );
}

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

function NavigationLinks({
  locale,
  mobile = false,
  t,
  availability,
}: {
  readonly locale: Locale;
  readonly mobile?: boolean;
  readonly t: Translator;
  readonly availability: PublicSurfaceAvailability;
}) {
  return (
    <ul className={mobile ? 'orvynd-mobile-nav__list' : 'orvynd-site-nav__list'}>
      {navigation
        .filter((item) => availability[item.surface])
        .map((item) => (
          <li key={item.hash}>
            <a
              className={mobile ? 'orvynd-mobile-nav__link' : 'orvynd-site-nav__link'}
              href={`/${locale}#${item.hash}`}
            >
              {t.t(item.key)}
            </a>
          </li>
        ))}
    </ul>
  );
}

export function SiteHeader({
  locale,
  availability,
}: {
  readonly locale: Locale;
  readonly availability: PublicSurfaceAvailability;
}) {
  const t = createTranslator(locale);
  return (
    <header className="orvynd-site-header">
      <div className="orvynd-site-header__inner">
        <a className="orvynd-brand" href={`/${locale}`} aria-label={t.t('navigation.home')}>
          <BrandMark />
          <span>Orvynd</span>
        </a>

        <nav className="orvynd-site-nav" aria-label={t.t('navigation.primary')}>
          <NavigationLinks locale={locale} t={t} availability={availability} />
        </nav>

        <div className="orvynd-site-header__actions">
          <LocaleSwitcher
            className="orvynd-locale-switcher--header"
            currentLocale={locale}
            publishedLocales={webLocalePublication.publishedLocales}
            label={t.t('language.label')}
            switchLabels={navigationSwitchLabels(locale)}
          />
          <ThemeToggle
            labels={{
              switchToLight: t.t('theme.switchToLight'),
              switchToDark: t.t('theme.switchToDark'),
            }}
          />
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
              <span>{t.t('navigation.menu')}</span>
            </summary>
            <nav className="orvynd-mobile-nav__panel" aria-label={t.t('navigation.mobile')}>
              <NavigationLinks locale={locale} mobile t={t} availability={availability} />
              <LocaleSwitcher
                className="orvynd-locale-switcher--mobile"
                currentLocale={locale}
                publishedLocales={webLocalePublication.publishedLocales}
                label={t.t('language.label')}
                switchLabels={navigationSwitchLabels(locale)}
              />
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter({
  locale,
  availability,
}: {
  readonly locale: Locale;
  readonly availability: PublicSurfaceAvailability;
}) {
  const t = createTranslator(locale);
  return (
    <footer className="orvynd-site-footer">
      <div className="orvynd-site-footer__inner">
        <div className="orvynd-site-footer__identity">
          <a className="orvynd-brand" href={`/${locale}`} aria-label={t.t('navigation.home')}>
            <BrandMark />
            <span>Orvynd</span>
          </a>
          <p>{t.t('footer.description')}</p>
        </div>
        <nav aria-label={t.t('navigation.footer')}>
          <NavigationLinks locale={locale} t={t} availability={availability} />
        </nav>
        <p className="orvynd-site-footer__meta">{t.t('footer.copyright', { year: 2026 })}</p>
      </div>
    </footer>
  );
}

const failClosedAvailability: PublicSurfaceAvailability = {
  projects: false,
  docs: false,
  changelog: false,
};

type SiteFrameProps = {
  readonly children: ReactNode;
  readonly locale: Locale;
};

/**
 * Presentational frame used by the global 404, where no public API state is
 * available. It fails closed and never performs a runtime data read.
 */
export function SiteFrame({ children, locale }: SiteFrameProps) {
  return (
    <SiteFrameLayout locale={locale} availability={failClosedAvailability}>
      {children}
    </SiteFrameLayout>
  );
}

export async function PublicSiteFrame({ children, locale }: SiteFrameProps) {
  const availability = await readPublicSurfaceAvailability();
  return (
    <SiteFrameLayout locale={locale} availability={availability}>
      {children}
    </SiteFrameLayout>
  );
}

function SiteFrameLayout({
  children,
  locale,
  availability,
}: {
  readonly children: ReactNode;
  readonly locale: Locale;
  readonly availability: PublicSurfaceAvailability;
}) {
  const t = createTranslator(locale);
  return (
    <div className="orvynd-site-frame">
      <a className="orvynd-skip-link" href="#main-content">
        {t.t('skipLink')}
      </a>
      <SiteHeader locale={locale} availability={availability} />
      <div className="orvynd-site-frame__content">{children}</div>
      <SiteFooter locale={locale} availability={availability} />
    </div>
  );
}
