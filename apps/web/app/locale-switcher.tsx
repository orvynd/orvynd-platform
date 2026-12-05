'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

import { localeDisplayNames, localizePath, stripLocalePrefix, type Locale } from '@orvynd/i18n/routing';

export function LocaleSwitcher({
  currentLocale,
  publishedLocales,
  label,
  switchLabels,
  className,
}: {
  readonly currentLocale: Locale;
  readonly publishedLocales: readonly Locale[];
  readonly label: string;
  readonly switchLabels: Readonly<Record<string, string>>;
  readonly className?: string;
}) {
  const currentPathname = stripLocalePrefix(usePathname()).pathname;
  const [locationSuffix, setLocationSuffix] = useState('');

  useEffect(() => {
    const syncLocationSuffix = () => {
      setLocationSuffix(`${window.location.search}${window.location.hash}`);
    };
    syncLocationSuffix();
    window.addEventListener('hashchange', syncLocationSuffix);
    window.addEventListener('popstate', syncLocationSuffix);
    return () => {
      window.removeEventListener('hashchange', syncLocationSuffix);
      window.removeEventListener('popstate', syncLocationSuffix);
    };
  }, [currentPathname]);

  return (
    <nav className={['orvynd-locale-switcher', className].filter(Boolean).join(' ')} aria-label={label}>
      {publishedLocales.map((locale) => {
        const visibleLabel = locale.toUpperCase();
        const switchLabel = switchLabels[locale] ?? localeDisplayNames[locale];
        return (
          <a
            key={locale}
            className="orvynd-locale-switcher__link"
            href={`${localizePath(locale, currentPathname)}${locationSuffix}`}
            hrefLang={locale}
            lang={locale}
            aria-current={locale === currentLocale ? 'page' : undefined}
            aria-label={`${visibleLabel} — ${switchLabel}`}
            title={switchLabel}
            onClick={() => {
              const secure = window.location.protocol === 'https:' ? '; Secure' : '';
              document.cookie = `orvynd-locale=${locale}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
            }}
          >
            {visibleLabel}
          </a>
        );
      })}
    </nav>
  );
}
