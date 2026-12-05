'use client';

import { useEffect, useState } from 'react';

import { resolveColorScheme, type ColorScheme } from './tokens.js';

export const THEME_STORAGE_KEY = 'orvynd-color-scheme';

export function readThemePreference(storage: Pick<Storage, 'getItem'>): ColorScheme {
  try {
    return resolveColorScheme(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

export function writeThemePreference(storage: Pick<Storage, 'setItem'>, theme: ColorScheme): void {
  try {
    storage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // A denied storage area must not break the visible theme control.
  }
}

export interface ThemeToggleProps {
  readonly className?: string;
}

export function ThemeToggle({ className }: ThemeToggleProps) {
  const [theme, setTheme] = useState<ColorScheme>('dark');

  useEffect(() => {
    setTheme(resolveColorScheme(document.documentElement.getAttribute('data-theme')));
  }, []);

  const nextTheme: ColorScheme = theme === 'dark' ? 'light' : 'dark';
  const classes = ['orvynd-theme-toggle', className].filter(Boolean).join(' ');

  function toggleTheme() {
    setTheme(nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
    writeThemePreference(window.localStorage, nextTheme);
  }

  return (
    <button
      type="button"
      className={classes}
      aria-label={`Switch to ${nextTheme} theme`}
      aria-pressed={theme === 'light'}
      title={`Switch to ${nextTheme} theme`}
      data-theme-current={theme}
      onClick={toggleTheme}
    >
      <span aria-hidden="true">{theme === 'dark' ? '☾' : '☀'}</span>
      <span>{theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}</span>
    </button>
  );
}
