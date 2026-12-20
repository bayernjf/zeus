/**
 * C-3: `withSavepoint` is the multi-statement atomicity guard shared by the
 * roster and decision stores. It must roll a failed write unit back as a whole,
 * stay re-entrant (nested calls, and calls inside the migration's own
 * `BEGIN IMMEDIATE`), and open an implicit transaction when called on its own.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openSqlite, withSavepoint } from './sqlite-db.js';
import { migrate } from './schema.js';

let db: DatabaseSync | undefined;
let tempDir: string | undefined;

async function freshFile(): Promise<string> {
  tempDir = await mkdtemp(join(tmpdir(), 'zeus-savp-'));
  const file = join(tempDir, 'zeus.db');
  db = openSqlite(file);
  migrate(db);
  db.exec(`CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
           INSERT INTO kv (k, v) VALUES ('kept', 'before');`);
  return file;
}

afterEach(async () => {
  db?.close();
  db = undefined;
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = undefined;
});

const read = (k: string): string | undefined =>
  (db?.prepare('SELECT v FROM kv WHERE k = ?').get(k) as { v: string } | undefined)?.v;

describe('withSavepoint', () => {
  it('commits every write in the unit when it succeeds', async () => {
    await freshFile();
    withSavepoint(db!, 'unit', () => {
      db!.prepare('INSERT INTO kv VALUES (?, ?)').run('a', '1');
      db!.prepare('INSERT INTO kv VALUES (?, ?)').run('b', '2');
    });
    expect(read('a')).toBe('1');
    expect(read('b')).toBe('2');
  });

  it('rolls the whole unit back when a later write fails', async () => {
    await freshFile();
    expect(() =>
      withSavepoint(db!, 'unit', () => {
        db!.prepare('INSERT INTO kv VALUES (?, ?)').run('a', '1');
        // Second write of the same unit violates the primary key → the first
        // write must be discarded with it, not left half-applied.
        db!.prepare('INSERT INTO kv VALUES (?, ?)').run('a', 'duplicate');
      }),
    ).toThrow();
    expect(read('a')).toBeUndefined();
    // The pre-existing row was untouched — the savepoint only scopes the unit.
    expect(read('kept')).toBe('before');
  });

  it('re-enters cleanly and only rolls back its own savepoint on failure', async () => {
    await freshFile();
    withSavepoint(db!, 'outer', () => {
      db!.prepare('INSERT INTO kv VALUES (?, ?)').run('o', 'outer');
      expect(() =>
        withSavepoint(db!, 'inner', () => {
          db!.prepare('INSERT INTO kv VALUES (?, ?)').run('i', 'inner');
          db!.prepare('INSERT INTO kv VALUES (?, ?)').run('i', 'dup');
        }),
      ).toThrow();
      // The inner unit rolled back, but the outer is still open and intact.
      expect(read('i')).toBeUndefined();
      db!.prepare('INSERT INTO kv VALUES (?, ?)').run('o2', 'outer2');
    });
    // Both surviving outer writes committed together.
    expect(read('o')).toBe('outer');
    expect(read('o2')).toBe('outer2');
  });

  it('nests inside a held BEGIN IMMEDIATE (the migration path)', async () => {
    await freshFile();
    db!.exec('BEGIN IMMEDIATE');
    expect(() =>
      withSavepoint(db!, 'nested', () => {
        db!.prepare('INSERT INTO kv VALUES (?, ?)').run('n', 'one');
        db!.prepare('INSERT INTO kv VALUES (?, ?)').run('n', 'dup');
      }),
    ).toThrow();
    expect(read('n')).toBeUndefined();
    // The outer transaction is still usable after the savepoint rolled back.
    withSavepoint(db!, 'nested2', () => {
      db!.prepare('INSERT INTO kv VALUES (?, ?)').run('n2', 'two');
    });
    db!.exec('COMMIT');
    expect(read('n2')).toBe('two');
  });
});
