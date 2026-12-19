/**
 * SQLite connection wrapper for durable zeus state (T-M6-01). Uses the
 * built-in experimental node:sqlite module (Node 22+), loaded via
 * createRequire so the runtime — not the TS resolver — owns the `node:`
 * module. The PG operator is a later slice (same port contract).
 *
 * File hygiene: the database holds plaintext local secrets (e.g.
 * decision_webhooks.secret), so every open tightens the DB file and its
 * WAL/SHM sidecars to 0600 and creates the parent directory 0700 — the same
 * discipline as the runtime-state/backup/audit writers. Tightening runs on
 * every open, which also corrects databases created by older builds or
 * manually loosened by the operator. Pre-existing parent directories are
 * left untouched: the operator may share them deliberately.
 */
import { createRequire } from 'node:module';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

const nodeRequire = createRequire(import.meta.url);
const sqlite = nodeRequire('node:sqlite') as typeof import('node:sqlite');

const DB_FILE_MODE = 0o600;
const DB_DIR_MODE = 0o700;

/** Tighten the DB file and its WAL/SHM sidecars to owner-only. */
function tightenDbFilePerms(location: string): void {
  for (const suffix of ['', '-wal', '-shm']) {
    const path = `${location}${suffix}`;
    if (existsSync(path)) chmodSync(path, DB_FILE_MODE);
  }
}

/**
 * Multi-statement write guard (C-3): run `fn` inside a SAVEPOINT so a failure
 * partway through an atomic unit rolls the whole unit back.
 *
 * SAVEPOINT is chosen over a bare BEGIN/COMMIT because it is re-entrant: it
 * nests cleanly inside the `BEGIN IMMEDIATE` block the migration scripts already
 * hold (a nested BEGIN would throw) and also opens an implicit transaction when
 * called on its own. The savepoint label is uniqued per call so re-entrant
 * callers never clobber one another; on error we roll back to the label and
 * release it, leaving any outer transaction/savepoint untouched.
 */
let savepointSeq = 0;
export function withSavepoint<T>(db: DatabaseSync, name: string, fn: () => T): T {
  // A savepoint name must be a single identifier; `SAVEPOINT roster-employee`
  // would parse as subtraction, and a name starting with a digit (the
  // migration ids are `0002_...`) is not a valid identifier at all. Prefix
  // with a letter and strip anything but identifier characters.
  const safeName = `sp_${name.replace(/[^A-Za-z0-9_]/g, '_')}`;
  const label = `${safeName}_${++savepointSeq}`;
  db.exec(`SAVEPOINT ${label};`);
  try {
    const out = fn();
    db.exec(`RELEASE SAVEPOINT ${label};`);
    return out;
  } catch (error) {
    db.exec(`ROLLBACK TO SAVEPOINT ${label};`);
    db.exec(`RELEASE SAVEPOINT ${label};`);
    throw error;
  }
}

export function openSqlite(location: string): DatabaseSync {
  if (location !== ':memory:') {
    mkdirSync(dirname(location), { recursive: true, mode: DB_DIR_MODE });
  }
  const db = new sqlite.DatabaseSync(location);
  db.exec('PRAGMA journal_mode=WAL;');
  db.exec('PRAGMA foreign_keys=ON;');
  if (location !== ':memory:') {
    // Materialize the WAL/SHM sidecars now — they are otherwise created
    // lazily on the first write and would keep the process umask (0644 under
    // umask 022) for the rest of the session. BEGIN IMMEDIATE acquires the
    // write lock and creates both files; ROLLBACK leaves the schema untouched.
    db.exec('BEGIN IMMEDIATE; ROLLBACK;');
    tightenDbFilePerms(location);
  }
  return db;
}
