import IntlMessageFormat from 'intl-messageformat';

import { defaultLocale, isLocale, localeDisplayNames, locales, type Locale } from './locale.js';
import en from './messages/en.json' with { type: 'json' };
import tr from './messages/tr.json' with { type: 'json' };

export type MessageValue = string | number | boolean | Date;
export type MessageValues = Readonly<Record<string, MessageValue>>;

export type MessageCatalog = typeof en;
export type MessageCatalogs = Readonly<Record<Locale, MessageCatalog>>;

export interface MissingMessageInfo {
  readonly key: string;
  readonly requestedLocale: Locale;
  readonly fallbackLocale: Locale;
}

export interface Translator {
  readonly locale: Locale;
  t(key: string, values?: MessageValues): string;
  has(key: string): boolean;
}

export interface TranslatorOptions {
  readonly fallbackLocale?: Locale;
  readonly strict?: boolean;
  readonly onMissing?: (info: MissingMessageInfo) => void;
}

export interface CatalogIssue {
  readonly locale: string;
  readonly key: string;
  readonly code: 'empty' | 'invalid-icu' | 'missing-key' | 'extra-key';
  readonly message: string;
}

export class MissingMessageError extends Error {
  constructor(
    readonly key: string,
    readonly locale: Locale,
  ) {
    super(`Missing message "${key}" for locale "${locale}".`);
    this.name = 'MissingMessageError';
  }
}

export class MessageFormatError extends Error {
  constructor(
    readonly key: string,
    readonly locale: Locale,
    options?: ErrorOptions,
  ) {
    super(`Unable to format message "${key}" for locale "${locale}".`, options);
    this.name = 'MessageFormatError';
  }
}

const catalogs = { en, tr } as const satisfies MessageCatalogs;
const flattened = new Map<Locale, ReadonlyMap<string, string>>();

function flattenInto(target: Map<string, string>, value: unknown, prefix = ''): void {
  if (typeof value === 'string') {
    if (prefix) {
      target.set(prefix, value);
    }
    return;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (!/^[a-z][A-Za-z0-9]*$/.test(key)) {
      continue;
    }
    flattenInto(target, child, prefix ? `${prefix}.${key}` : key);
  }
}

function flattenCatalog(catalog: unknown): ReadonlyMap<string, string> {
  const messages = new Map<string, string>();
  flattenInto(messages, catalog);
  return messages;
}

function builtinCatalogFor(locale: Locale): ReadonlyMap<string, string> {
  const existing = flattened.get(locale);
  if (existing) {
    return existing;
  }
  const messages = flattenCatalog(catalogs[locale]);
  flattened.set(locale, messages);
  return messages;
}

function resolveMessage(
  messages: ReadonlyMap<string, string>,
  fallback: ReadonlyMap<string, string>,
  locale: Locale,
  fallbackLocale: Locale,
  key: string,
): { readonly message: string; readonly messageLocale: Locale } | null {
  const requested = messages.get(key);
  if (requested !== undefined) {
    return { message: requested, messageLocale: locale };
  }
  const fallbackMessage = fallback.get(key);
  if (fallbackMessage !== undefined) {
    return { message: fallbackMessage, messageLocale: fallbackLocale };
  }
  return null;
}

function translatorFor(
  resolveCatalog: (locale: Locale) => ReadonlyMap<string, string>,
  locale: Locale,
  options: TranslatorOptions,
): Translator {
  if (!isLocale(locale)) {
    throw new TypeError(`Unsupported locale: ${String(locale)}`);
  }
  const fallbackLocale = options.fallbackLocale ?? defaultLocale;
  const strict = options.strict ?? false;
  const messages = resolveCatalog(locale);
  const fallback = resolveCatalog(fallbackLocale);

  return {
    locale,
    has(key: string): boolean {
      return messages.has(key);
    },
    t(key: string, values: MessageValues = {}): string {
      const requestedMessage = messages.get(key);
      const resolved = resolveMessage(messages, fallback, locale, fallbackLocale, key);

      if (requestedMessage === undefined) {
        options.onMissing?.({ key, requestedLocale: locale, fallbackLocale });
        if (strict) {
          throw new MissingMessageError(key, locale);
        }
      }
      if (!resolved) {
        return `⟦missing:${key}⟧`;
      }
      try {
        return new IntlMessageFormat(resolved.message, resolved.messageLocale).format(values) as string;
      } catch (error) {
        throw new MessageFormatError(key, resolved.messageLocale, { cause: error });
      }
    },
  };
}

export function getMessages(locale: Locale): MessageCatalog {
  return catalogs[locale];
}

export function createTranslator(locale: Locale, options: TranslatorOptions = {}): Translator {
  return translatorFor(builtinCatalogFor, locale, options);
}

export function createTranslatorForCatalogs(
  customCatalogs: MessageCatalogs,
  locale: Locale,
  options: TranslatorOptions = {},
): Translator {
  const custom = new Map<Locale, ReadonlyMap<string, string>>();
  return translatorFor(
    (requestedLocale) => {
      const existing = custom.get(requestedLocale);
      if (existing) {
        return existing;
      }
      const messages = flattenCatalog(customCatalogs[requestedLocale]);
      custom.set(requestedLocale, messages);
      return messages;
    },
    locale,
    options,
  );
}

export function validateMessageCatalogs(
  referenceLocale: Locale = defaultLocale,
  candidateCatalogs: Readonly<Record<string, unknown>> = catalogs,
): readonly CatalogIssue[] {
  const issues: CatalogIssue[] = [];
  const reference = flattenCatalog(candidateCatalogs[referenceLocale]);
  for (const locale of locales) {
    const messages = flattenCatalog(candidateCatalogs[locale]);
    for (const [key, message] of messages) {
      if (message.trim().length === 0) {
        issues.push({ locale, key, code: 'empty', message: 'Message is empty.' });
        continue;
      }
      try {
        new IntlMessageFormat(message, locale);
      } catch (error) {
        issues.push({
          locale,
          key,
          code: 'invalid-icu',
          message: error instanceof Error ? error.message : 'Invalid ICU message.',
        });
      }
      if (!reference.has(key)) {
        issues.push({
          locale,
          key,
          code: 'extra-key',
          message: 'Key is absent from the reference catalog.',
        });
      }
    }
    if (locale !== referenceLocale) {
      for (const key of reference.keys()) {
        if (!messages.has(key)) {
          issues.push({ locale, key, code: 'missing-key', message: 'Reference key is missing.' });
        }
      }
    }
  }
  return issues;
}

export { catalogs as messageCatalogs, defaultLocale, isLocale, localeDisplayNames, locales };
export type { Locale };
