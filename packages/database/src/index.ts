export const DATABASE_PACKAGE = '@orvynd/database' as const;

export type DatabaseRuntimeRole = 'migration' | 'public' | 'admin' | 'worker';
