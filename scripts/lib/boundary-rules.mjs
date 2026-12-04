const allShared = [
  '@orvynd/core',
  '@orvynd/contracts',
  '@orvynd/database',
  '@orvynd/ui',
  '@orvynd/config',
  '@orvynd/content',
  '@orvynd/i18n',
];

export const workspaceRules = {
  '@orvynd/web': {
    allowedInternal: [
      '@orvynd/core',
      '@orvynd/contracts',
      '@orvynd/ui',
      '@orvynd/config',
      '@orvynd/content',
      '@orvynd/i18n',
    ],
    forbiddenExternal: [
      '@nestjs/common',
      '@nestjs/core',
      '@nestjs/platform-express',
      'bullmq',
      'drizzle-orm',
      'ioredis',
      'pg',
      'express',
      'fastify',
    ],
  },
  '@orvynd/admin': {
    allowedInternal: [
      '@orvynd/core',
      '@orvynd/contracts',
      '@orvynd/ui',
      '@orvynd/config',
      '@orvynd/content',
      '@orvynd/i18n',
    ],
    forbiddenExternal: [
      '@nestjs/common',
      '@nestjs/core',
      '@nestjs/platform-express',
      'bullmq',
      'drizzle-orm',
      'ioredis',
      'pg',
      'express',
      'fastify',
    ],
  },
  '@orvynd/api': {
    allowedInternal: [
      '@orvynd/core',
      '@orvynd/contracts',
      '@orvynd/database',
      '@orvynd/config',
      '@orvynd/content',
      '@orvynd/i18n',
    ],
    forbiddenExternal: ['next', 'react', 'react-dom', 'express', 'fastify'],
  },
  '@orvynd/worker': {
    allowedInternal: [
      '@orvynd/core',
      '@orvynd/contracts',
      '@orvynd/database',
      '@orvynd/config',
      '@orvynd/content',
      '@orvynd/i18n',
    ],
    forbiddenExternal: ['next', 'react', 'react-dom', '@nestjs/platform-express', 'express', 'fastify'],
  },
  '@orvynd/core': {
    allowedInternal: [],
    forbiddenExternal: [
      'next',
      'react',
      'react-dom',
      '@nestjs/common',
      '@nestjs/core',
      'drizzle-orm',
      'bullmq',
      'ioredis',
      'pg',
    ],
  },
  '@orvynd/database': {
    allowedInternal: ['@orvynd/core', '@orvynd/config'],
    forbiddenExternal: ['next', 'react', 'react-dom', 'bullmq'],
  },
  '@orvynd/contracts': {
    allowedInternal: ['@orvynd/core'],
    forbiddenExternal: ['next', 'react', 'react-dom', 'drizzle-orm', 'bullmq', 'ioredis', 'pg'],
  },
  '@orvynd/ui': {
    allowedInternal: ['@orvynd/core'],
    forbiddenExternal: [
      'next',
      '@nestjs/common',
      '@nestjs/core',
      'drizzle-orm',
      'bullmq',
      'ioredis',
      'pg',
      'express',
      'fastify',
    ],
  },
  '@orvynd/config': {
    allowedInternal: [],
    forbiddenExternal: ['next', 'react', 'react-dom', '@nestjs/common', '@nestjs/core', 'drizzle-orm', 'bullmq'],
  },
  '@orvynd/content': {
    allowedInternal: ['@orvynd/core', '@orvynd/contracts'],
    forbiddenExternal: ['next', 'react', 'react-dom', 'drizzle-orm', 'bullmq', 'ioredis', 'pg'],
  },
  '@orvynd/i18n': {
    allowedInternal: ['@orvynd/core'],
    forbiddenExternal: ['next', 'react', 'react-dom', 'drizzle-orm', 'bullmq', 'ioredis', 'pg'],
  },
};

export const requiredWorkspaces = ['@orvynd/web', '@orvynd/admin', '@orvynd/api', '@orvynd/worker', ...allShared];

export function isInternalDependencyAllowed(packageName, dependencyName) {
  const rule = workspaceRules[packageName];
  return Boolean(rule && rule.allowedInternal.includes(dependencyName));
}

export function isExternalDependencyForbidden(packageName, dependencyName) {
  const rule = workspaceRules[packageName];
  if (!rule) {
    return false;
  }

  const normalized = dependencyName.startsWith('node:')
    ? dependencyName
    : dependencyName
        .split('/')
        .slice(0, dependencyName.startsWith('@') ? 2 : 1)
        .join('/');
  return rule.forbiddenExternal.includes(normalized);
}

export function isEntryImportAllowed(entry, moduleSpecifier) {
  const normalized = moduleSpecifier.replaceAll('\\', '/').toLowerCase();

  if (entry === 'public') {
    return !/(^|\/)admin([./-]|$)/.test(normalized);
  }

  if (entry === 'admin') {
    return !/(^|\/)public([./-]|$)/.test(normalized);
  }

  return true;
}
