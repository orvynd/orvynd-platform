import { describe, expect, it } from 'vitest';

import { THEME_STORAGE_KEY, readThemePreference, writeThemePreference } from './theme.js';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem(key: string) {
      return values.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
}

describe('theme preference storage', () => {
  it('reads only strict supported values', () => {
    expect(readThemePreference(memoryStorage({ [THEME_STORAGE_KEY]: 'light' }))).toBe('light');
    expect(readThemePreference(memoryStorage({ [THEME_STORAGE_KEY]: 'dark' }))).toBe('dark');
    expect(readThemePreference(memoryStorage({ [THEME_STORAGE_KEY]: 'system' }))).toBe('dark');
    expect(readThemePreference(memoryStorage())).toBe('dark');
  });

  it('writes the non-sensitive theme key and tolerates denied storage', () => {
    const storage = memoryStorage();
    writeThemePreference(storage, 'light');
    expect(storage.values.get(THEME_STORAGE_KEY)).toBe('light');
    expect(() =>
      writeThemePreference(
        {
          setItem() {
            throw new Error('storage denied');
          },
        },
        'dark',
      ),
    ).not.toThrow();
    expect(() =>
      readThemePreference({
        getItem() {
          throw new Error('storage denied');
        },
      }),
    ).not.toThrow();
  });
});
