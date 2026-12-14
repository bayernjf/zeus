import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { openSqlite, migrate, SqliteOrgStore } from '../src/core/persistence/index.js';

const script = fileURLToPath(new URL('../scripts/migrate-org-phase2.mjs', import.meta.url));
const repoRoot = fileURLToPath(new URL('..', import.meta.url));

let tempDir: string | undefined;

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = undefined;
});

interface MigrationReport {
  upgradedOrgs: string[];
  teamsCreated: number;
  employeesCreated: number;
  bayCreated: boolean;
  bayOwnerCreated: boolean;
  boardCardsBackfilled?: number;
}

/** Seed a pre-phase-2 database: one uncoded org and a card (P3-07b: no dept/positions). */
function seedLegacyDb(file: string): void {
  const db = openSqlite(file);
  try {
    migrate(db);
    const orgs = new SqliteOrgStore(db);
    const at = '2026-01-01T00:00:00.000Z';
    orgs.putOrganization({
      format: 'zeus-organization',
      version: 1,
      id: 'org:legacy',
      name: 'tst',
      scaleTier: 'small',
      createdAt: at,
    });
    db.prepare(
      `INSERT INTO board_tasks (id, title, status, depends_on_json, created_at, updated_at)
       VALUES ('card:legacy', 'legacy', 'todo', '[]', ?, ?)`
    ).run(at, at);
  } finally {
    db.close();
  }
}

function runScript(file: string): MigrationReport {
  const stdout = execFileSync(process.execPath, [script], {
    cwd: repoRoot,
    env: { ...process.env, ZEUS_DB_FILE: file },
    encoding: 'utf8',
  });
  return JSON.parse(stdout) as MigrationReport;
}

describe('migrate-org-phase2 script', () => {
  it('migrates a legacy database and no-ops on a second run', async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'zeus-migrate-phase2-'));
    const file = join(tempDir, 'zeus.sqlite');
    seedLegacyDb(file);

    const first = runScript(file);
    expect(first.upgradedOrgs).toEqual(['org:legacy']);
    expect(first.teamsCreated).toBe(0);
    expect(first.employeesCreated).toBe(0);
    expect(first.bayCreated).toBe(true);
    expect(first.bayOwnerCreated).toBe(true);
    expect(first.boardCardsBackfilled).toBe(1);

    const second = runScript(file);
    expect(second.upgradedOrgs).toEqual([]);
    expect(second.teamsCreated).toBe(0);
    expect(second.employeesCreated).toBe(0);
    expect(second.bayCreated).toBe(false);
    expect(second.bayOwnerCreated).toBe(false);
    expect(second.boardCardsBackfilled).toBe(0);

    const db = openSqlite(file);
    try {
      // P3-07b: the migration only codes the org + seeds bay's owner; no teams
      // or agent employees are derived from the removed position schema.
      expect(db.prepare('SELECT COUNT(*) AS n FROM employees').get()).toEqual({ n: 1 });
      expect(db.prepare('SELECT COUNT(*) AS n FROM teams').get()).toEqual({ n: 0 });
      expect(
        db.prepare(`SELECT organization_id FROM board_tasks WHERE id = 'card:legacy'`).get()
      ).toEqual({ organization_id: 'org:legacy' });
    } finally {
      db.close();
    }
  });
});
