import type { Metadata } from 'next';

import { toNextRobots, resolveRobotsPolicy } from '@orvynd/core';
import { buildLocaleAlternates, localizePath, type Locale } from '@orvynd/i18n';

import { webLocalePublication } from './locale-publication';

export const siteOrigin = 'https://orvynd.com';
export const metadataBase = new URL(siteOrigin);

export const siteIndexingAllowed = process.env.ORVYND_SITE_INDEXING === 'allow';

const openGraphLocales: Readonly<Record<Locale, string>> = {
  en: 'en_US',
  tr: 'tr_TR',
};

export function localeAlternates(
  locale: Locale,
  pathname: string,
  publishedLocales: readonly Locale[] = webLocalePublication.publishedLocales,
): Metadata['alternates'] {
  if (!publishedLocales.includes(locale)) {
    return {};
  }
  const alternates = buildLocaleAlternates({
    pathname,
    publishedLocales,
    origin: siteOrigin,
    defaultLocale: webLocalePublication.defaultLocale,
  });
  return {
    canonical: localizePath(locale, pathname),
    languages: Object.fromEntries(alternates.map((alternate) => [alternate.hreflang, alternate.href])),
  };
}

export function publicPageMetadata(input: {
  readonly locale: Locale;
  readonly pathname: string;
  readonly title: string;
  readonly description: string;
  readonly siteName: string;
  readonly translationPublished?: boolean;
  readonly moduleAvailable?: boolean;
  readonly publishedLocales?: readonly Locale[];
  readonly alternates?: Metadata['alternates'];
}): Metadata {
  const publishedLocales = input.publishedLocales ?? webLocalePublication.publishedLocales;
  const localePublished = publishedLocales.includes(input.locale);
  const policy = resolveRobotsPolicy({
    surface: 'public',
    indexingAllowed: siteIndexingAllowed,
    localePublished,
    translationPublished: input.translationPublished ?? true,
    ...(input.moduleAvailable === undefined ? {} : { moduleAvailable: input.moduleAvailable }),
  });
  const canonical = localePublished ? new URL(localizePath(input.locale, input.pathname), siteOrigin) : undefined;
  const alternateLocales = publishedLocales.filter((locale) => locale !== input.locale);
  return {
    title: input.title,
    description: input.description,
    alternates:
      input.alternates ?? (localePublished ? localeAlternates(input.locale, input.pathname, publishedLocales) : {}),
    robots: toNextRobots(policy),
    openGraph: {
      type: 'website',
      title: input.title,
      description: input.description,
      ...(canonical ? { url: canonical } : {}),
      siteName: input.siteName,
      locale: openGraphLocales[input.locale],
      alternateLocale: alternateLocales.map((locale) => openGraphLocales[locale]),
    },
    twitter: {
      card: 'summary',
      title: input.title,
      description: input.description,
    },
  };
}

export function nonIndexableMetadata(input: { readonly title: string; readonly description?: string }): Metadata {
  return {
    title: input.title,
    ...(input.description ? { description: input.description } : {}),
    robots: { index: false, follow: false, noarchive: true, nocache: true },
  };
}
