export const seoSurfaces = ['public', 'not-found', 'private', 'utility', 'search', 'download'] as const;

export type SeoSurface = (typeof seoSurfaces)[number];

export interface RobotsPolicy {
  readonly index: boolean;
  readonly follow: boolean;
  readonly noarchive?: true;
  readonly nocache?: true;
  readonly nosnippet?: true;
}

export interface ResolveRobotsPolicyInput {
  readonly surface: SeoSurface;
  readonly indexingAllowed: boolean;
  readonly localePublished: boolean;
  readonly translationPublished: boolean;
  readonly moduleAvailable?: boolean;
}

function nonIndexable(noarchive = false): RobotsPolicy {
  return {
    index: false,
    follow: false,
    ...(noarchive ? { noarchive: true } : {}),
    nocache: true,
  };
}

export function resolveRobotsPolicy(input: ResolveRobotsPolicyInput): RobotsPolicy {
  if (input.surface === 'private' || input.surface === 'utility') {
    return { index: false, follow: false, noarchive: true, nocache: true };
  }
  if (input.surface === 'not-found') {
    return nonIndexable();
  }
  if (input.surface === 'search') {
    return { index: false, follow: true, noarchive: true };
  }
  if (input.surface === 'download') {
    return { index: false, follow: false, noarchive: true };
  }
  if (
    !input.indexingAllowed ||
    !input.localePublished ||
    !input.translationPublished ||
    input.moduleAvailable === false
  ) {
    return nonIndexable();
  }
  return { index: true, follow: true };
}

export function toXRobotsTag(policy: RobotsPolicy): string {
  const directives: string[] = [policy.index ? 'index' : 'noindex', policy.follow ? 'follow' : 'nofollow'];
  if (policy.noarchive) directives.push('noarchive');
  if (policy.nosnippet) directives.push('nosnippet');
  if (policy.nocache) directives.push('nocache');
  return directives.join(', ');
}

export function toNextRobots(policy: RobotsPolicy): RobotsPolicy {
  return {
    index: policy.index,
    follow: policy.follow,
    ...(policy.noarchive ? { noarchive: true } : {}),
    ...(policy.nocache ? { nocache: true } : {}),
    ...(policy.nosnippet ? { nosnippet: true } : {}),
  };
}
