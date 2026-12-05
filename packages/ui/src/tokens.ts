export const COLOR_SCHEMES = ['dark', 'light'] as const;

export type ColorScheme = (typeof COLOR_SCHEMES)[number];

export const SEMANTIC_COLOR_NAMES = [
  'canvas',
  'surface',
  'surface-raised',
  'text',
  'text-muted',
  'border',
  'accent',
  'on-accent',
  'danger',
  'on-danger',
  'focus',
] as const;

export type SemanticColorName = (typeof SEMANTIC_COLOR_NAMES)[number];

export const themeColors: Record<ColorScheme, Record<SemanticColorName, string>> = {
  dark: {
    canvas: '#0b1020',
    surface: '#121a2c',
    'surface-raised': '#182238',
    text: '#f5f7fb',
    'text-muted': '#b8c4d9',
    border: '#71819e',
    accent: '#9db8ff',
    'on-accent': '#0b1020',
    danger: '#ffb4ab',
    'on-danger': '#30110f',
    focus: '#ffd166',
  },
  light: {
    canvas: '#f5f7fb',
    surface: '#ffffff',
    'surface-raised': '#ffffff',
    text: '#152036',
    'text-muted': '#44506a',
    border: '#66758e',
    accent: '#174a9c',
    'on-accent': '#ffffff',
    danger: '#a3271b',
    'on-danger': '#ffffff',
    focus: '#8a5200',
  },
};

export const designTokens = {
  typography: {
    fontFamily: "'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    fontSize: { sm: '0.875rem', md: '1rem', lg: '1.25rem', xl: '2rem' },
    lineHeight: { body: '1.6', heading: '1.2' },
    fontWeight: { normal: '400', medium: '600', bold: '700' },
  },
  spacing: { xs: '0.25rem', sm: '0.5rem', md: '1rem', lg: '1.5rem', xl: '2rem' },
  radius: { sm: '0.375rem', md: '0.625rem', lg: '1rem', round: '999px' },
  shadow: {
    sm: '0 1px 2px rgb(0 0 0 / 0.22)',
    md: '0 12px 36px rgb(0 0 0 / 0.28)',
  },
  motion: {
    durationFast: '120ms',
    durationNormal: '180ms',
    easingStandard: 'cubic-bezier(0.2, 0, 0, 1)',
  },
  zIndex: { dropdown: '1000', dialog: '1200', toast: '1300' },
} as const;

export const tokenCssVariables = {
  color: {
    canvas: '--orvynd-color-canvas',
    surface: '--orvynd-color-surface',
    'surface-raised': '--orvynd-color-surface-raised',
    text: '--orvynd-color-text',
    'text-muted': '--orvynd-color-text-muted',
    border: '--orvynd-color-border',
    accent: '--orvynd-color-accent',
    'on-accent': '--orvynd-color-on-accent',
    danger: '--orvynd-color-danger',
    'on-danger': '--orvynd-color-on-danger',
    focus: '--orvynd-color-focus',
  },
  typography: {
    fontFamily: '--orvynd-font-family-base',
    fontSizeSm: '--orvynd-font-size-sm',
    fontSizeMd: '--orvynd-font-size-md',
    fontSizeLg: '--orvynd-font-size-lg',
    fontSizeXl: '--orvynd-font-size-xl',
    lineHeightBody: '--orvynd-line-height-body',
    lineHeightHeading: '--orvynd-line-height-heading',
    fontWeightNormal: '--orvynd-font-weight-normal',
    fontWeightMedium: '--orvynd-font-weight-medium',
    fontWeightBold: '--orvynd-font-weight-bold',
  },
  spacing: {
    xs: '--orvynd-space-xs',
    sm: '--orvynd-space-sm',
    md: '--orvynd-space-md',
    lg: '--orvynd-space-lg',
    xl: '--orvynd-space-xl',
  },
  radius: {
    sm: '--orvynd-radius-sm',
    md: '--orvynd-radius-md',
    lg: '--orvynd-radius-lg',
    round: '--orvynd-radius-round',
  },
  shadow: {
    sm: '--orvynd-shadow-sm',
    md: '--orvynd-shadow-md',
  },
  motion: {
    durationFast: '--orvynd-motion-fast',
    durationNormal: '--orvynd-motion-normal',
    easingStandard: '--orvynd-ease-standard',
  },
  zIndex: {
    dropdown: '--orvynd-z-dropdown',
    dialog: '--orvynd-z-dialog',
    toast: '--orvynd-z-toast',
  },
} as const;

export function isColorScheme(value: unknown): value is ColorScheme {
  return value === 'dark' || value === 'light';
}

export function resolveColorScheme(value: unknown): ColorScheme {
  return isColorScheme(value) ? value : 'dark';
}

export function relativeLuminance(hex: string): number {
  const normalized = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    throw new Error('Expected a six-digit hexadecimal color');
  }
  const channels = [0, 2, 4].map((offset) => Number.parseInt(normalized.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((channel) => {
    const value = channel ?? 0;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const [red = 0, green = 0, blue = 0] = linear;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

export function contrastRatio(foreground: string, background: string): number {
  const lighter = Math.max(relativeLuminance(foreground), relativeLuminance(background));
  const darker = Math.min(relativeLuminance(foreground), relativeLuminance(background));
  return (lighter + 0.05) / (darker + 0.05);
}
