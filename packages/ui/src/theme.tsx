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
  readonly labels?: ThemeToggleLabels;
}

export interface ThemeToggleLabels {
  readonly switchToLight: string;
  readonly switchToDark: string;
}

const defaultLabels: ThemeToggleLabels = {
  switchToLight: 'Switch to light theme',
  switchToDark: 'Switch to dark theme',
};

export function ThemeToggle({ className, labels = defaultLabels }: ThemeToggleProps) {
  const [theme, setTheme] = useState<ColorScheme>('dark');

  useEffect(() => {
    setTheme(resolveColorScheme(document.documentElement.getAttribute('data-theme')));
  }, []);

  const nextTheme: ColorScheme = theme === 'dark' ? 'light' : 'dark';
  const classes = ['orvynd-theme-toggle', className].filter(Boolean).join(' ');
  const label = nextTheme === 'light' ? labels.switchToLight : labels.switchToDark;

  function toggleTheme() {
    setTheme(nextTheme);
    document.documentElement.setAttribute('data-theme', nextTheme);
    writeThemePreference(window.localStorage, nextTheme);
  }

  return (
    <button
      type="button"
      className={classes}
      aria-label={label}
      aria-pressed={theme === 'light'}
      title={label}
      data-theme-current={theme}
      onClick={toggleTheme}
    >
      <svg
        aria-hidden="true"
        className="orvynd-theme-toggle__icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
      >
        {theme === 'dark' ? (
          <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z" />
        ) : (
          <>
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
          </>
        )}
      </svg>
      <span>{label}</span>
    </button>
  );
}
