import { describe, expect, it } from 'vitest';

import { isRuntimeBoundary, ORVYND_PLATFORM, runtimeBoundaries } from './index.js';

describe('runtime boundaries', () => {
  it('keeps the platform identifier stable', () => {
    expect(ORVYND_PLATFORM).toBe('orvynd-platform');
  });

  it('accepts only declared runtime boundaries', () => {
    expect(runtimeBoundaries).toEqual(['public', 'admin', 'worker']);
    expect(isRuntimeBoundary('public')).toBe(true);
    expect(isRuntimeBoundary('admin')).toBe(true);
    expect(isRuntimeBoundary('worker')).toBe(true);
    expect(isRuntimeBoundary('root')).toBe(false);
    expect(isRuntimeBoundary('')).toBe(false);
  });
});
