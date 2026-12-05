import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';

import { MIGRATION_LOCK_ID } from './roles.js';

interface JournalEntry {
  readonly idx: number;
  readonly version: string;
  readonly when: number;
  readonly tag: string;
  readonly breakpoints: boolean;
}

interface Journal {
  readonly version: string;
  readonly dialect: string;
  readonly entries: readonly JournalEntry[];
}

function migrationSubset(migrationsFolder: string, count: number): string {
  const journalPath = path.join(migrationsFolder, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8')) as Journal;
  if (!Number.isInteger(count) || count < 1 || count > journal.entries.length) {
    throw new Error(`Migration count must be between 1 and ${journal.entries.length}`);
  }

  const temporary = mkdtempSync(path.join(tmpdir(), 'orvynd-migrations-'));
  mkdirSync(path.join(temporary, 'meta'), { recursive: true });
  const selected = journal.entries.slice(0, count);
  for (const entry of selected) {
    cpSync(path.join(migrationsFolder, `${entry.tag}.sql`), path.join(temporary, `${entry.tag}.sql`));
  }
  writeFileSync(
    path.join(temporary, 'meta', '_journal.json'),
    `${JSON.stringify({ ...journal, entries: selected }, null, 2)}\n`,
    'utf8',
  );
  return temporary;
}

export interface MigrationOptions {
  readonly connectionString: string;
  readonly migrationsFolder: string;
  /** Apply only the first N migrations; used to prove an upgrade from N to head. */
  readonly toMigrationCount?: number;
}

export async function runMigrations(options: MigrationOptions): Promise<void> {
  const folder =
    options.toMigrationCount === undefined
      ? options.migrationsFolder
      : migrationSubset(options.migrationsFolder, options.toMigrationCount);
  const client = new Client({ connectionString: options.connectionString });
  let locked = false;

  try {
    await client.connect();
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    locked = true;
    await migrate(drizzle(client), { migrationsFolder: folder });
  } finally {
    if (locked) {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK_ID]).catch(() => undefined);
    }
    await client.end().catch(() => undefined);
    if (folder !== options.migrationsFolder) {
      rmSync(folder, { recursive: true, force: true });
    }
  }
}
