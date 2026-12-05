import { readFile } from 'node:fs/promises';

import { describe, expect, it } from 'vitest';

import {
  COLOR_SCHEMES,
  SEMANTIC_COLOR_NAMES,
  UI_PACKAGE,
  contrastRatio,
  designTokens,
  isColorScheme,
  relativeLuminance,
  resolveColorScheme,
  themeColors,
  tokenCssVariables,
} from './index.js';

const stylesheet = await readFile(new URL('../styles.css', import.meta.url), 'utf8');

describe('design tokens', () => {
  it('exposes one stable UI package identifier', () => {
    expect(UI_PACKAGE).toBe('@orvynd/ui');
  });

  it('keeps both themes complete and in sync with CSS custom properties', () => {
    const dark = Object.keys(themeColors.dark).sort();
    const light = Object.keys(themeColors.light).sort();
    expect(dark).toEqual([...SEMANTIC_COLOR_NAMES].sort());
    expect(light).toEqual(dark);

    for (const theme of COLOR_SCHEMES) {
      for (const name of SEMANTIC_COLOR_NAMES) {
        const variable = tokenCssVariables.color[name];
        const pattern = new RegExp(`${variable}:\\s*(#[0-9a-f]{6})`, 'i');
        const matches = [...stylesheet.matchAll(new RegExp(pattern, 'gi'))];
        expect(
          matches.some((match) => match[1]?.toLowerCase() === themeColors[theme][name]),
          `${theme} ${name}`,
        ).toBe(true);
      }
    }
  });

  it('exposes all required token groups', () => {
    expect(Object.keys(designTokens.typography).sort()).toEqual(
      ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight'].sort(),
    );
    expect(Object.keys(designTokens).sort()).toEqual(
      ['motion', 'radius', 'shadow', 'spacing', 'typography', 'zIndex'].sort(),
    );
    expect(Object.keys(tokenCssVariables.motion)).toEqual(['durationFast', 'durationNormal', 'easingStandard']);
  });

  it('validates persisted color schemes strictly and defaults to dark', () => {
    expect(isColorScheme('dark')).toBe(true);
    expect(isColorScheme('light')).toBe(true);
    expect(isColorScheme('sepia')).toBe(false);
    expect(isColorScheme(null)).toBe(false);
    expect(resolveColorScheme('light')).toBe('light');
    expect(resolveColorScheme('dark')).toBe('dark');
    expect(resolveColorScheme('sepia')).toBe('dark');
    expect(resolveColorScheme(undefined)).toBe('dark');
  });
});

describe('WCAG contrast tokens', () => {
  it('calculates known luminance and contrast reference values', () => {
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 6);
    expect(relativeLuminance('#000000')).toBeCloseTo(0, 6);
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 6);
    expect(() => relativeLuminance('#fff')).toThrow('six-digit hexadecimal');
  });

  it.each(COLOR_SCHEMES)('keeps normal and muted text at AA contrast in %s theme', (theme) => {
    const colors = themeColors[theme];
    for (const background of ['canvas', 'surface', 'surface-raised'] as const) {
      expect(contrastRatio(colors.text, colors[background])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors['text-muted'], colors[background])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(COLOR_SCHEMES)('keeps controls, errors and focus indicators distinguishable in %s theme', (theme) => {
    const colors = themeColors[theme];
    expect(contrastRatio(colors['on-accent'], colors.accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(colors['on-danger'], colors.danger)).toBeGreaterThanOrEqual(4.5);
    for (const background of ['canvas', 'surface', 'surface-raised'] as const) {
      expect(contrastRatio(colors.danger, colors[background])).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(colors.border, colors[background])).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(colors.focus, colors[background])).toBeGreaterThanOrEqual(3);
    }
  });
});
