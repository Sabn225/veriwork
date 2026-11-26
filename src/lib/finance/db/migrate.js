// Applies the SQL files in ./migrations in order, each one in its own transaction, and remembers a checksum of every file that was applied.
//
// Works with any client that has `query(text, params?)` (node-postgres Client or Pool client) and, for multi-statement files, either
// `exec(text)` (PGlite) or a simple-protocol `query(text)` (node-postgres). It never edits a migration that was already applied: if the
// file on disk no longer matches the checksum that was stored, it stops. To change the schema, add a new numbered file.
//
//   import { applyMigrations } from './migrate.js';
//   await applyMigrations(client);              // client = a connected pg Client, or PGlite
//
// With psql the same files can be applied directly:  psql -v ON_ERROR_STOP=1 -1 -f migrations/0001_finance_schema.sql  (then 0002, 0003, 0004)
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

export function listMigrations(dir = MIGRATIONS_DIR) {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = readFileSync(path.join(dir, file), 'utf8');
      return { file, version: file.slice(0, 4), name: file.slice(5, -4), sql, checksum: createHash('sha256').update(sql).digest('hex') };
    });
}

const script = (client, sql) => (typeof client.exec === 'function' ? client.exec(sql) : client.query(sql));

export async function applyMigrations(client, { dir = MIGRATIONS_DIR, through = null } = {}) {
  await script(client, `create schema if not exists finance;
    create table if not exists finance.schema_migrations (version text primary key, name text not null, checksum text not null, applied_at timestamptz not null default now());`);
  const { rows } = await client.query('select version, checksum from finance.schema_migrations');
  const done = new Map(rows.map((r) => [r.version, r.checksum]));
  const applied = [];
  for (const m of listMigrations(dir)) {
    if (through && m.version > through) break;
    if (done.has(m.version)) {
      if (done.get(m.version) !== m.checksum) throw new Error(`Migration ${m.file} was changed after it was applied. Never edit an applied migration: add a new one.`);
      continue;
    }
    try {
      await script(client, `begin;\n${m.sql}\ninsert into finance.schema_migrations (version, name, checksum) values ('${m.version}', '${m.name}', '${m.checksum}');\ncommit;`);
    } catch (e) {
      try { await script(client, 'rollback'); } catch { /* the connection may already be clean */ }
      throw new Error(`Migration ${m.file} failed and was rolled back: ${e.message}`);
    }
    applied.push(m.file);
  }
  return applied;
}

// Rolls ONE migration back with its down script (migrations/down/NNNN_name.down.sql), in one transaction. The scripts refuse to run unless
// `confirm` is true, and 0001 refuses whenever the ledger or the audit trail holds an entry, whatever `confirm` says. Roll back newest first.
// This is for undoing a deployment that never went live. It is not how financial history is retired.
export async function revertMigration(client, version, { confirm = false, dir = MIGRATIONS_DIR } = {}) {
  const file = readdirSync(path.join(dir, 'down')).find((f) => f.startsWith(`${version}_`) && f.endsWith('.down.sql'));
  if (!file) throw new Error(`There is no down script for migration ${version}.`);
  const sql = readFileSync(path.join(dir, 'down', file), 'utf8');
  try {
    await script(client, `begin;\n${confirm ? "set local finance.allow_down = 'yes';\n" : ''}${sql}\ncommit;`);
  } catch (e) {
    try { await script(client, 'rollback'); } catch { /* the connection may already be clean */ }
    throw new Error(`Down script ${file} failed and was rolled back: ${e.message}`);
  }
  return file;
}
