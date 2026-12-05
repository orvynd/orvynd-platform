import type { Client } from 'pg';

import { DATABASE_NAME, DATABASE_ROLES, RUNTIME_DATABASE_ROLES } from './roles.js';

export interface RuntimeRolePasswords {
  readonly migration: string;
  readonly apiPublic: string;
  readonly apiAdmin: string;
  readonly worker: string;
}

const rolePasswords = {
  migration: DATABASE_ROLES.migration,
  apiPublic: DATABASE_ROLES.public,
  apiAdmin: DATABASE_ROLES.admin,
  worker: DATABASE_ROLES.worker,
} as const;

function assertPassword(label: string, password: string): void {
  if (password.length < 32 || password.length > 256 || !/^[A-Za-z0-9_-]+$/.test(password)) {
    throw new Error(`${label} must be 32-256 URL-safe characters`);
  }
}

async function setLocalPassword(client: Client, password: string): Promise<void> {
  await client.query("SELECT set_config('orvynd.role_password', $1, true)", [password]);
}

async function ensureLoginRole(client: Client, role: string, password: string): Promise<void> {
  await setLocalPassword(client, password);
  await client.query(`
    DO $orvynd$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${role}') THEN
        EXECUTE format(
          'CREATE ROLE ${role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10 PASSWORD %L',
          current_setting('orvynd.role_password')
        );
      ELSE
        EXECUTE format(
          'ALTER ROLE ${role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10 PASSWORD %L',
          current_setting('orvynd.role_password')
        );
      END IF;
    END
    $orvynd$;
  `);
}

/**
 * One-time bootstrap operation. Runtime credentials are never accepted here;
 * the caller must provide the separate, high-privilege bootstrap DSN.
 */
export async function provisionRuntimeRoles(bootstrapClient: Client, passwords: RuntimeRolePasswords): Promise<void> {
  for (const [key, role] of Object.entries(rolePasswords)) {
    assertPassword(role, passwords[key as keyof RuntimeRolePasswords]);
  }

  await bootstrapClient.query('BEGIN');
  try {
    await bootstrapClient.query('SELECT pg_advisory_xact_lock(7272900411)');

    for (const [key, role] of Object.entries(rolePasswords)) {
      await ensureLoginRole(bootstrapClient, role, passwords[key as keyof RuntimeRolePasswords]);
      await bootstrapClient.query(
        `ALTER ROLE ${role} SET search_path TO ${
          role === DATABASE_ROLES.migration ? 'public, pg_catalog' : 'pg_catalog, public'
        }`,
      );
      const isMigration = role === DATABASE_ROLES.migration;
      await bootstrapClient.query(`ALTER ROLE ${role} SET idle_in_transaction_session_timeout TO '30s'`);
      await bootstrapClient.query(`ALTER ROLE ${role} SET lock_timeout TO '${isMigration ? '10s' : '5s'}'`);
      await bootstrapClient.query(`ALTER ROLE ${role} SET statement_timeout TO '${isMigration ? '15min' : '20s'}'`);
    }

    await bootstrapClient.query(`
      DO $orvynd$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${DATABASE_ROLES.backup}') THEN
          CREATE ROLE ${DATABASE_ROLES.backup}
            WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
        ELSE
          ALTER ROLE ${DATABASE_ROLES.backup}
            WITH NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
        END IF;
      END
      $orvynd$;
    `);

    await bootstrapClient.query(`REVOKE ALL ON DATABASE ${DATABASE_NAME} FROM PUBLIC`);
    for (const role of [DATABASE_ROLES.migration, ...RUNTIME_DATABASE_ROLES]) {
      await bootstrapClient.query(`GRANT CONNECT ON DATABASE ${DATABASE_NAME} TO ${role}`);
    }
    await bootstrapClient.query(`GRANT CREATE ON DATABASE ${DATABASE_NAME} TO ${DATABASE_ROLES.migration}`);

    await bootstrapClient.query('REVOKE ALL ON SCHEMA public FROM PUBLIC');
    await bootstrapClient.query(`ALTER SCHEMA public OWNER TO ${DATABASE_ROLES.migration}`);
    await bootstrapClient.query(`GRANT USAGE ON SCHEMA public TO ${RUNTIME_DATABASE_ROLES.join(', ')}`);
    await bootstrapClient.query(`GRANT USAGE, CREATE ON SCHEMA public TO ${DATABASE_ROLES.migration}`);

    await bootstrapClient.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${DATABASE_ROLES.migration} IN SCHEMA public
       REVOKE ALL ON TABLES FROM PUBLIC`,
    );
    await bootstrapClient.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${DATABASE_ROLES.migration} IN SCHEMA public
       REVOKE ALL ON SEQUENCES FROM PUBLIC`,
    );
    await bootstrapClient.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${DATABASE_ROLES.migration} IN SCHEMA public
       REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC`,
    );

    await bootstrapClient.query('COMMIT');
  } catch (error) {
    await bootstrapClient.query('ROLLBACK');
    throw error;
  }
}
