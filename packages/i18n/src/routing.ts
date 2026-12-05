import { isLocale, locales, type Locale } from './locale.js';
import { resolvePublishedLocale, type LocalePublication } from './publication.js';

export interface LocalePath {
  readonly locale: Locale | null;
  readonly pathname: string;
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function assertSafePathname(pathname: string): void {
  if (
    !pathname.startsWith('/') ||
    pathname.startsWith('//') ||
    pathname.includes('\\') ||
    hasControlCharacter(pathname)
  ) {
    throw new TypeError('Locale paths must be absolute, same-origin pathnames.');
  }
}

function normalizePathname(pathname: string): string {
  assertSafePathname(pathname);
  if (pathname.includes('?') || pathname.includes('#')) {
    throw new TypeError('Locale alternates cannot contain query strings or fragments.');
  }
  if (pathname.length > 1) {
    let end = pathname.length;
    while (end > 1 && pathname.charCodeAt(end - 1) === 0x2f) {
      end -= 1;
    }
    return pathname.slice(0, end) || '/';
  }
  return pathname;
}

export function stripLocalePrefix(pathname: string): LocalePath {
  assertSafePathname(pathname);
  const [, first, ...rest] = pathname.split('/');
  if (!isLocale(first)) {
    return { locale: null, pathname };
  }
  return {
    locale: first,
    pathname: rest.length === 0 ? '/' : `/${rest.join('/')}`,
  };
}

export function localizePath(locale: Locale, pathname: string): string {
  const normalized = normalizePathname(pathname);
  return normalized === '/' ? `/${locale}` : `/${locale}${normalized}`;
}

type LanguageRange = {
  readonly tag: string;
  readonly quality: number;
  readonly order: number;
};

function parseAcceptLanguage(header: string): LanguageRange[] {
  const ranges: LanguageRange[] = [];
  const parts = header.split(',').slice(0, 64);
  for (const [order, part] of parts.entries()) {
    const [rawTag, ...parameters] = part.trim().split(';');
    if (!rawTag || rawTag === '*' || !/^[a-z]{1,8}(?:-[a-z0-9]{1,8})*$/i.test(rawTag)) {
      continue;
    }
    let quality = 1;
    for (const parameter of parameters) {
      const match = /^\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*$/i.exec(parameter);
      if (!match) {
        quality = 0;
        break;
      }
      quality = Number(match[1]);
    }
    if (quality > 0) {
      ranges.push({ tag: rawTag.toLowerCase(), quality, order });
    }
  }
  return ranges.sort((left, right) => right.quality - left.quality || left.order - right.order);
}

export function negotiateLocale(
  acceptLanguage: string | null | undefined,
  availableLocales: readonly Locale[] = locales,
): Locale | null {
  const available = locales.filter((locale) => availableLocales.includes(locale));
  if (!acceptLanguage) {
    return available[0] ?? null;
  }
  for (const range of parseAcceptLanguage(acceptLanguage)) {
    const exact = available.find((locale) => locale === range.tag);
    if (exact) {
      return exact;
    }
    const base = range.tag.split('-')[0];
    const regional = available.find((locale) => locale === base);
    if (regional) {
      return regional;
    }
  }
  return available[0] ?? null;
}

export function resolveRequestLocale(input: {
  readonly cookie?: string | null;
  readonly acceptLanguage?: string | null;
  readonly publication: LocalePublication;
}): Locale {
  const { publication } = input;
  if (input.cookie && isLocale(input.cookie)) {
    const cookieLocale = resolvePublishedLocale(input.cookie, publication);
    if (cookieLocale) {
      return cookieLocale;
    }
  }
  return negotiateLocale(input.acceptLanguage, publication.publishedLocales) ?? publication.defaultLocale;
}
