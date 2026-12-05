export const locales = ['en', 'tr'] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = 'en';
export const localePreferenceCookie = 'orvynd-locale';

export const localeDisplayNames: Readonly<Record<Locale, string>> = {
  en: 'English',
  tr: 'Türkçe',
};

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (locales as readonly string[]).includes(value);
}
