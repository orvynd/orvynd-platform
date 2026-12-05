import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  bigint,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

export const schemaMetadata = pgTable('schema_metadata', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
    actorType: text('actor_type').notNull(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    outcome: text('outcome').notNull(),
    correlationId: text('correlation_id'),
    metadata: jsonb('metadata')
      .notNull()
      .default(sql`'{}'::jsonb`),
  },
  (table) => [
    index('audit_logs_occurred_at_idx').on(table.occurredAt),
    index('audit_logs_occurred_id_idx').on(table.occurredAt, table.id),
    index('audit_logs_actor_idx').on(table.actorType, table.actorId),
    index('audit_logs_target_idx').on(table.targetType, table.targetId),
    index('audit_logs_correlation_idx').on(table.correlationId),
    check('audit_logs_actor_type_valid', sql`${table.actorType} ~ '^[a-z][a-z0-9_-]{1,31}$'`),
    check(
      'audit_logs_actor_id_bounded',
      sql`${table.actorId} IS NULL OR (char_length(${table.actorId}) BETWEEN 1 AND 128 AND ${table.actorId} !~ '[[:cntrl:]]')`,
    ),
    check('audit_logs_action_valid', sql`${table.action} ~ '^[a-z][a-z0-9_.-]{2,127}$'`),
    check(
      'audit_logs_target_type_valid',
      sql`${table.targetType} IS NULL OR ${table.targetType} ~ '^[a-z][a-z0-9_-]{1,63}$'`,
    ),
    check(
      'audit_logs_target_id_bounded',
      sql`${table.targetId} IS NULL OR (char_length(${table.targetId}) BETWEEN 1 AND 128 AND ${table.targetId} !~ '[[:cntrl:]]')`,
    ),
    check('audit_logs_outcome_valid', sql`${table.outcome} in ('success', 'failure', 'denied')`),
    check(
      'audit_logs_correlation_id_valid',
      sql`${table.correlationId} IS NULL OR ${table.correlationId} ~ '^[A-Za-z0-9._:-]{8,128}$'`,
    ),
    check(
      'audit_logs_metadata_object_bounded',
      sql`jsonb_typeof(${table.metadata}) = 'object' AND pg_column_size(${table.metadata}) <= 32768`,
    ),
  ],
);

export const adminUsers = pgTable(
  'admin_users',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    username: text('username').notNull().unique(),
    displayName: text('display_name').notNull(),
    status: text('status').notNull().default('active'),
    accountType: text('account_type').notNull().default('human'),
    failedLoginCount: integer('failed_login_count').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('admin_users_username_normalized', sql`${table.username} = lower(${table.username})`),
    check('admin_users_status_valid', sql`${table.status} in ('pending', 'active', 'disabled')`),
    check('admin_users_account_type_valid', sql`${table.accountType} in ('human', 'service')`),
    index('admin_users_status_idx').on(table.status),
  ],
);

export const adminWebauthnCredentials = pgTable(
  'admin_webauthn_credentials',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'cascade' }),
    credentialId: text('credential_id').notNull().unique(),
    publicKey: text('public_key').notNull(),
    counter: bigint('counter', { mode: 'number' }).notNull().default(0),
    transports: text('transports')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    deviceType: text('device_type').notNull(),
    backedUp: boolean('backed_up').notNull().default(false),
    name: text('name').notNull().default('Passkey'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (table) => [
    index('admin_webauthn_credentials_user_idx').on(table.userId),
    check('admin_webauthn_credentials_counter_nonnegative', sql`${table.counter} >= 0`),
  ],
);

export const adminTotpFactors = pgTable(
  'admin_totp_factors',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'cascade' }),
    state: text('state').notNull().default('pending'),
    secretCiphertext: text('secret_ciphertext').notNull(),
    secretIv: text('secret_iv').notNull(),
    secretTag: text('secret_tag').notNull(),
    keyVersion: integer('key_version').notNull().default(1),
    lastUsedCounter: integer('last_used_counter'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('admin_totp_factors_user_unique').on(table.userId),
    check('admin_totp_factors_state_valid', sql`${table.state} in ('pending', 'active', 'revoked')`),
    check('admin_totp_factors_key_version_positive', sql`${table.keyVersion} > 0`),
  ],
);

export const adminRecoveryCodes = pgTable(
  'admin_recovery_codes',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'cascade' }),
    batchId: uuid('batch_id').notNull(),
    codeHash: text('code_hash').notNull().unique(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('admin_recovery_codes_user_idx').on(table.userId, table.usedAt)],
);

export const adminSessions = pgTable(
  'admin_sessions',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    csrfTokenHash: text('csrf_token_hash'),
    state: text('state').notNull(),
    rotatedFrom: uuid('rotated_from'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    idleExpiresAt: timestamp('idle_expires_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revokeReason: text('revoke_reason'),
  },
  (table) => [
    index('admin_sessions_user_idx').on(table.userId, table.state),
    index('admin_sessions_expiry_idx').on(table.expiresAt),
    check('admin_sessions_state_valid', sql`${table.state} in ('pending_mfa', 'active', 'revoked')`),
  ],
);

export const modules = pgTable(
  'modules',
  {
    id: text('id').primaryKey(),
    state: text('state').notNull(),
    dependencies: text('dependencies')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    scheduleAt: timestamp('schedule_at', { withTimezone: true }),
    scheduleState: text('schedule_state'),
    scheduleBefore: text('schedule_before'),
    revision: integer('revision').notNull().default(0),
    updatedBy: uuid('updated_by').references(() => adminUsers.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('modules_state_idx').on(table.state),
    index('modules_schedule_idx').on(table.state, table.scheduleAt),
    check('modules_id_valid', sql`${table.id} ~ '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$' AND char_length(${table.id}) <= 64`),
    check('modules_state_valid', sql`${table.state} in ('enabled', 'disabled', 'maintenance', 'scheduled')`),
    check(
      'modules_schedule_shape',
      sql`(
        ${table.state} = 'scheduled'
        AND ${table.scheduleAt} IS NOT NULL
        AND ${table.scheduleState} in ('enabled', 'disabled', 'maintenance')
        AND (${table.scheduleBefore} IS NULL OR ${table.scheduleBefore} in ('enabled', 'disabled', 'maintenance'))
      ) OR (
        ${table.state} <> 'scheduled'
        AND ${table.scheduleAt} IS NULL
        AND ${table.scheduleState} IS NULL
        AND ${table.scheduleBefore} IS NULL
      )`,
    ),
    check('modules_revision_bounded', sql`${table.revision} >= 0 AND ${table.revision} <= 2147483647`),
  ],
);

export const roles = pgTable(
  'roles',
  {
    id: text('id').primaryKey(),
    label: text('label').notNull(),
    optional: boolean('optional').notNull().default(false),
    launchEnabled: boolean('launch_enabled').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check('roles_id_valid', sql`${table.id} ~ '^[a-z][a-z0-9_]{1,31}$'`),
    check('roles_launch_optional_consistent', sql`NOT (${table.optional} AND ${table.launchEnabled})`),
  ],
);

export const permissions = pgTable(
  'permissions',
  {
    id: text('id').primaryKey(),
    description: text('description').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('permissions_id_valid', sql`${table.id} ~ '^[a-z][a-z0-9:_-]{1,63}$'`)],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionId: text('permission_id')
      .notNull()
      .references(() => permissions.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permissionId] })],
);

export const adminRoleAssignments = pgTable(
  'admin_role_assignments',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'cascade' }),
    roleId: text('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'restrict' }),
    scopeType: text('scope_type').notNull().default('global'),
    scopeId: text('scope_id').notNull().default(''),
    createdBy: uuid('created_by').references(() => adminUsers.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('admin_role_assignments_unique').on(table.userId, table.roleId, table.scopeType, table.scopeId),
    index('admin_role_assignments_user_idx').on(table.userId),
    check('admin_role_assignments_scope_type_valid', sql`${table.scopeType} ~ '^[a-z][a-z0-9_-]{0,31}$'`),
    check(
      'admin_role_assignments_scope_shape',
      sql`((${table.scopeType} = 'global' AND ${table.scopeId} = '') OR (${table.scopeType} <> 'global' AND ${table.scopeId} <> ''))`,
    ),
  ],
);

export const adminInvitations = pgTable(
  'admin_invitations',
  {
    id: uuid('id')
      .primaryKey()
      .default(sql`gen_random_uuid()`),
    userId: uuid('user_id')
      .notNull()
      .references(() => adminUsers.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    createdBy: uuid('created_by').references(() => adminUsers.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('admin_invitations_user_idx').on(table.userId, table.usedAt),
    index('admin_invitations_expiry_idx').on(table.expiresAt),
  ],
);
