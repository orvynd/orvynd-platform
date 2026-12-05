import { describe, expect, it } from 'vitest';

import { resolveRobotsPolicy, seoSurfaces, toNextRobots, toXRobotsTag, type ResolveRobotsPolicyInput } from './seo.js';

const publicInput: ResolveRobotsPolicyInput = {
  surface: 'public',
  indexingAllowed: true,
  localePublished: true,
  translationPublished: true,
  moduleAvailable: true,
};

describe('robots policy', () => {
  it('indexes only a fully published public surface', () => {
    expect(resolveRobotsPolicy(publicInput)).toEqual({ index: true, follow: true });
    expect(toXRobotsTag(resolveRobotsPolicy(publicInput))).toBe('index, follow');
    expect(toNextRobots(resolveRobotsPolicy(publicInput))).toEqual({ index: true, follow: true });
  });

  it.each(['indexingAllowed', 'localePublished', 'translationPublished', 'moduleAvailable'] as const)(
    'fails closed when %s is false',
    (field) => {
      const policy = resolveRobotsPolicy({ ...publicInput, [field]: false });
      expect(policy).toEqual({ index: false, follow: false, nocache: true });
      expect(toXRobotsTag(policy)).toBe('noindex, nofollow, nocache');
    },
  );

  it('defines private, utility, not-found, search and download policies', () => {
    expect(seoSurfaces).toEqual(['public', 'not-found', 'private', 'utility', 'search', 'download']);
    for (const surface of ['not-found'] as const) {
      expect(resolveRobotsPolicy({ ...publicInput, surface })).toEqual({
        index: false,
        follow: false,
        nocache: true,
      });
    }
    for (const surface of ['private', 'utility'] as const) {
      expect(resolveRobotsPolicy({ ...publicInput, surface })).toEqual({
        index: false,
        follow: false,
        noarchive: true,
        nocache: true,
      });
    }
    expect(resolveRobotsPolicy({ ...publicInput, surface: 'search' })).toEqual({
      index: false,
      follow: true,
      noarchive: true,
    });
    expect(resolveRobotsPolicy({ ...publicInput, surface: 'download' })).toEqual({
      index: false,
      follow: false,
      noarchive: true,
    });
  });

  it('serializes a stable non-contradictory X-Robots-Tag', () => {
    const tag = toXRobotsTag({
      index: false,
      follow: false,
      noarchive: true,
      nosnippet: true,
      nocache: true,
    });
    expect(tag).toBe('noindex, nofollow, noarchive, nosnippet, nocache');
    expect(tag).not.toMatch(/(?:^|, )index,/);
    expect(toNextRobots({ index: false, follow: false, noarchive: true, nocache: true })).toEqual({
      index: false,
      follow: false,
      noarchive: true,
      nocache: true,
    });
  });
});
