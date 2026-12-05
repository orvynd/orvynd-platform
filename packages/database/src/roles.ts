export const DATABASE_ROLES = {
  migration: 'orvynd_migration',
  public: 'api_public',
  admin: 'api_admin',
  worker: 'worker',
  backup: 'orvynd_backup',
} as const;

export const RUNTIME_DATABASE_ROLES = [DATABASE_ROLES.public, DATABASE_ROLES.admin, DATABASE_ROLES.worker] as const;

export const DATABASE_NAME = 'orvynd' as const;
export const MIGRATION_LOCK_ID = '7272900410' as const;

export const REDIS_RUNTIME_KEY_PATTERNS = {
  api_public: ['orvynd:public:*', 'orvynd:download:*'],
  api_admin: ['orvynd:queue:*', 'orvynd:jobs:*', 'orvynd:cache:*', 'orvynd:public:modules:*'],
  worker: ['orvynd:queue:*', 'orvynd:jobs:*', 'orvynd:cache:*', 'orvynd:download:*', 'orvynd:public:modules:state:v1'],
} as const;
