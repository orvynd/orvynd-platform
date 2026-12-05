import type { Metadata } from 'next';

import { buildLocaleAlternates, localizePath, type Locale } from '@orvynd/i18n';

import { webLocalePublication } from './locale-publication';

export const siteOrigin = 'https://orvynd.com';
export const metadataBase = new URL(siteOrigin);

export function localeAlternates(locale: Locale, pathname: string): Metadata['alternates'] {
  const alternates = buildLocaleAlternates({
    pathname,
    publishedLocales: webLocalePublication.publishedLocales,
    origin: siteOrigin,
    defaultLocale: webLocalePublication.defaultLocale,
  });
  return {
    canonical: localizePath(locale, pathname),
    languages: Object.fromEntries(alternates.map((alternate) => [alternate.hreflang, alternate.href])),
  };
}
