import { defaultLocale, isLocale, locales, type Locale } from './locale.js';
import { localizePath } from './routing.js';

export interface LocalePublication {
  readonly publishedLocales: readonly Locale[];
  readonly defaultLocale: Locale;
}

export interface LocaleAlternate {
  readonly hreflang: Locale | 'x-default';
  readonly href: string;
}

export function createLocalePublication(
  values: readonly string[],
  fallbackLocale: Locale = defaultLocale,
): LocalePublication {
  const unknown = values.filter((value) => !isLocale(value));
  if (unknown.length > 0) {
    throw new TypeError(`Unsupported locale in publication: ${unknown.join(', ')}`);
  }
  const publishedLocales = locales.filter((locale) => values.includes(locale));
  if (!publishedLocales.includes(fallbackLocale)) {
    throw new TypeError('The default locale must be part of the published locale set.');
  }
  return { publishedLocales, defaultLocale: fallbackLocale };
}

export function resolvePublishedLocale(value: string, publication: LocalePublication): Locale | null {
  return isLocale(value) && publication.publishedLocales.includes(value) ? value : null;
}

export function getPublishedLocaleParams(publication: LocalePublication): Array<{ readonly locale: Locale }> {
  return publication.publishedLocales.map((locale) => ({ locale }));
}

export function buildLocaleAlternates(input: {
  readonly pathname: string;
  readonly publishedLocales: readonly Locale[];
  readonly origin: string;
  readonly defaultLocale?: Locale;
}): LocaleAlternate[] {
  const origin = new URL(input.origin);
  if (
    (origin.protocol !== 'https:' && origin.protocol !== 'http:') ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  ) {
    throw new TypeError('Locale alternates require a bare HTTP(S) origin.');
  }
  const selectedDefault = input.defaultLocale ?? defaultLocale;
  const published = locales.filter((locale) => input.publishedLocales.includes(locale) && isLocale(locale));
  const alternates: LocaleAlternate[] = published.map((locale) => ({
    hreflang: locale,
    href: new URL(localizePath(locale, input.pathname), origin).toString(),
  }));
  if (published.includes(selectedDefault)) {
    alternates.push({
      hreflang: 'x-default',
      href: new URL(localizePath(selectedDefault, input.pathname), origin).toString(),
    });
  }
  return alternates;
}
