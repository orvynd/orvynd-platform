import { describe, expect, it } from 'vitest';

import {
  MessageFormatError,
  MissingMessageError,
  buildLocaleAlternates,
  createLocalePublication,
  createTranslator,
  createTranslatorForCatalogs,
  isLocale,
  localizePath,
  messageCatalogs,
  negotiateLocale,
  resolvePublishedLocale,
  resolveRequestLocale,
  stripLocalePrefix,
  validateMessageCatalogs,
  type MessageCatalogs,
} from './index.js';

function cloneCatalogs(): MessageCatalogs {
  return JSON.parse(JSON.stringify(messageCatalogs)) as MessageCatalogs;
}

describe('Git-based ICU message catalogs', () => {
  it('accepts EN/TR catalogs without missing, extra, empty or invalid ICU messages', () => {
    expect(validateMessageCatalogs()).toEqual([]);
    expect(createTranslator('en').t('home.title')).toBe('Build better. Play with confidence.');
    expect(createTranslator('tr').t('home.title')).toBe('Daha iyi kur. Güvenle oyna.');
  });

  it('formats plurals, placeholders and locale-specific message syntax', () => {
    const en = createTranslator('en');
    const tr = createTranslator('tr');
    expect(en.t('home.exampleCount', { count: 0 })).toBe('No example releases');
    expect(en.t('home.exampleCount', { count: 1 })).toBe('1 example release');
    expect(en.t('home.exampleCount', { count: 2 })).toBe('2 example releases');
    expect(tr.t('home.exampleCount', { count: 1 })).toBe('1 örnek sürüm');
    expect(en.t('footer.copyright', { year: 2026 })).toBe('© 2026 Orvynd. Built for the community.');
  });

  it('falls back to the reference locale and reports missing requested messages', () => {
    const custom = cloneCatalogs();
    delete (custom.tr.navigation as { projects?: string }).projects;
    const missing: string[] = [];
    const translator = createTranslatorForCatalogs(custom, 'tr', {
      fallbackLocale: 'en',
      onMissing: (info) => missing.push(`${info.requestedLocale}:${info.fallbackLocale}:${info.key}`),
    });

    expect(translator.has('navigation.projects')).toBe(false);
    expect(translator.t('navigation.projects')).toBe('Projects');
    expect(missing).toEqual(['tr:en:navigation.projects']);
  });

  it('uses an explicit missing marker and strict errors for unknown keys', () => {
    expect(createTranslator('en').t('missing.example')).toBe('⟦missing:missing.example⟧');
    expect(() => createTranslator('en', { strict: true }).t('missing.example')).toThrow(MissingMessageError);
    expect(() => createTranslator('tr', { strict: true }).t('navigation.projects')).not.toThrow();
  });

  it('fails fast in strict mode for a translation missing from the requested locale', () => {
    const custom = cloneCatalogs();
    delete (custom.tr.navigation as { projects?: string }).projects;
    const translator = createTranslatorForCatalogs(custom, 'tr', {
      fallbackLocale: 'en',
      strict: true,
    });
    expect(() => translator.t('navigation.projects')).toThrow(MissingMessageError);
  });

  it('rejects invalid ICU and wrong value types with typed errors', () => {
    const custom = cloneCatalogs();
    custom.tr.home.exampleCount = '{count, plural,';
    const issues = validateMessageCatalogs('en', custom);
    expect(issues.some((issue) => issue.locale === 'tr' && issue.code === 'invalid-icu')).toBe(true);
    expect(() =>
      createTranslator('en').t('home.exampleCount', { count: Symbol('invalid') as unknown as string }),
    ).toThrow(MessageFormatError);
  });

  it('reports catalog keys that diverge from the reference locale', () => {
    const custom = cloneCatalogs();
    delete (custom.tr.home as { title?: string }).title;
    (custom.tr as unknown as Record<string, unknown>).extra = 'extra';
    const issues = validateMessageCatalogs('en', custom);
    expect(issues).toContainEqual(expect.objectContaining({ locale: 'tr', key: 'home.title', code: 'missing-key' }));
    expect(issues).toContainEqual(expect.objectContaining({ locale: 'tr', key: 'extra', code: 'extra-key' }));
  });
});

describe('locale routing and negotiation', () => {
  it('recognizes only supported locales', () => {
    expect(isLocale('en')).toBe(true);
    expect(isLocale('tr')).toBe(true);
    expect(isLocale('de')).toBe(false);
    expect(isLocale('')).toBe(false);
    expect(isLocale(null)).toBe(false);
  });

  it('strips and restores locale prefixes without accepting path confusion', () => {
    expect(stripLocalePrefix('/tr/projects')).toEqual({ locale: 'tr', pathname: '/projects' });
    expect(stripLocalePrefix('/en')).toEqual({ locale: 'en', pathname: '/' });
    expect(stripLocalePrefix('/projects')).toEqual({ locale: null, pathname: '/projects' });
    expect(localizePath('tr', '/')).toBe('/tr');
    expect(localizePath('en', '/projects/')).toBe('/en/projects');
    for (const unsafe of ['//evil.example', '/\\evil.example', '/bad\u0000path', 'relative']) {
      expect(() => localizePath('en', unsafe)).toThrow(TypeError);
    }
    expect(() =>
      buildLocaleAlternates({ pathname: '/x?y', publishedLocales: ['en'], origin: 'https://orvynd.com' }),
    ).toThrow(TypeError);
  });

  it('negotiates Accept-Language by quality, order and base language', () => {
    expect(negotiateLocale('tr-TR,tr;q=0.9,en;q=0.8')).toBe('tr');
    expect(negotiateLocale('de-DE,tr;q=0.8,en;q=0.9')).toBe('en');
    expect(negotiateLocale('tr;q=0,en;q=0.5')).toBe('en');
    expect(negotiateLocale('*')).toBe('en');
    expect(negotiateLocale('not a valid header')).toBe('en');
    expect(negotiateLocale('tr', ['en'])).toBe('en');
    expect(negotiateLocale(null, [])).toBe(null);
  });

  it('uses cookie, then Accept-Language, then the publication default', () => {
    const publication = createLocalePublication(['en', 'tr']);
    expect(resolveRequestLocale({ cookie: 'tr', acceptLanguage: 'en', publication })).toBe('tr');
    expect(resolveRequestLocale({ cookie: 'de', acceptLanguage: 'tr', publication })).toBe('tr');
    expect(resolveRequestLocale({ cookie: null, acceptLanguage: null, publication })).toBe('en');
  });
});

describe('publication-aware routes and alternates', () => {
  it('rejects unsupported locales and defaults outside the published set', () => {
    expect(() => createLocalePublication(['en', 'de'])).toThrow(TypeError);
    expect(() => createLocalePublication(['tr'], 'en')).toThrow(TypeError);
    expect(createLocalePublication(['tr', 'en', 'tr']).publishedLocales).toEqual(['en', 'tr']);
    expect(resolvePublishedLocale('tr', createLocalePublication(['en']))).toBe(null);
  });

  it('emits alternates only for published locales plus x-default', () => {
    const alternates = buildLocaleAlternates({
      pathname: '/',
      publishedLocales: ['en'],
      origin: 'https://orvynd.com',
      defaultLocale: 'en',
    });
    expect(alternates).toEqual([
      { hreflang: 'en', href: 'https://orvynd.com/en' },
      { hreflang: 'x-default', href: 'https://orvynd.com/en' },
    ]);
    expect(JSON.stringify(alternates)).not.toContain('/tr');
  });

  it('rejects credentialed or non-origin alternate bases', () => {
    for (const origin of [
      'https://user:pass@orvynd.com',
      'https://orvynd.com/base',
      'https://orvynd.com?x=1',
      'ftp://orvynd.com',
    ]) {
      expect(() => buildLocaleAlternates({ pathname: '/', publishedLocales: ['en'], origin })).toThrow(TypeError);
    }
  });
});
