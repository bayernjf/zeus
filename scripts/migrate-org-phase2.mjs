#!/usr/bin/env node
/**
 * Phase-2 2.6 org-model data migration (design-org-model-phase2.md §4.1).
 *
 *   - upgrades every uncoded org to `code=tst`, migrating its departments to
 *     teams and its positions (grouped by runtime) to agent employees;
 *   - creates the `bay` org + one human `owner`;
 *   - backfills legacy board cards to the `tst` org.
 *
 * Idempotent: re-running finds the orgs already coded and no-ops. Historical
 * `org_tasks` are never touched (`position_id` stays read-only). The data
 * rewrite runs in one transaction, so a crash cannot leave `code=tst` written
 * without its teams/employees.
 *
 * Build first (`npm run build`), then:
 *   ZEUS_DB_FILE=/path/to/zeus.sqlite node scripts/migrate-org-phase2.mjs
 */
import { openSqlite, migrate, SqliteOrgStore, SqliteRosterStore } from '../dist/core/persistence/index.js';
import { RosterService } from '../dist/core/org/roster-service.js';
import { migrateOrgModelPhase2 } from '../dist/core/org/migrate-phase2.js';

const dbFile = process.env.ZEUS_DB_FILE?.trim();
if (!dbFile) {
  console.error('ZEUS_DB_FILE is required');
  process.exit(2);
}

const db = openSqlite(dbFile);
try {
  migrate(db);
  const orgs = new SqliteOrgStore(db);
  const rosterStore = new SqliteRosterStore(db);
  const roster = new RosterService({ store: rosterStore, orgs });

  // One transaction for the data rewrite: a crash halfway through must not
  // leave an org coded `tst` without its teams/employees (a re-run would skip
  // it). Schema changes above are idempotent DDL and stay outside.
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = migrateOrgModelPhase2({ orgs, roster });

    const tst = orgs.listOrganizations().find((org) => org.code === 'tst');
    if (tst) {
      const backfill = db
        .prepare('UPDATE board_tasks SET organization_id = ? WHERE organization_id IS NULL')
        .run(tst.id);
      result.boardCardsBackfilled = Number(backfill.changes ?? 0);
    }

    db.exec('COMMIT');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
} finally {
  db.close();
}
