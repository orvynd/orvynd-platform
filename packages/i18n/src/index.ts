export const I18N_PACKAGE = '@orvynd/i18n' as const;

export const locales = ['en', 'tr'] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = 'en';
