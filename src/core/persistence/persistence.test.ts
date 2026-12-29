import { describe, it, expect, afterEach } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { chmodSync, writeFileSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { openSqlite } from './sqlite-db.js';
import { SqliteExperienceStore } from './sqlite-experience-store.js';
import {
  migrate,
  appliedMigrations,
  SCHEMA_SQL,
  MIGRATION_ID,
  MIGRATION_0002_ORG_TASK_EXECUTION,
  MIGRATION_0003_ORG_TASK_ACTIONS,
  MIGRATION_0004_POSITION_CREDENTIALS,
  MIGRATION_0005_DECISION_WEBHOOKS,
  MIGRATION_0006_ORG_FIELD_GAPS,
  MIGRATION_0007_ORG_EXPERIENCE,
  MIGRATION_0008_ORG_GOALS,
  MIGRATION_0009_ORG_GOAL_SCHEDULES,
  MIGRATION_0010_ORG_GOAL_TEMPLATES,
  MIGRATION_0011_APOLLO_RUN_EVIDENCE,
  MIGRATION_0012_POSITION_BUDGET,
  MIGRATION_0013_ORG_TASK_WORKSPACE,
  MIGRATION_0014_BOARD_TASKS,
  MIGRATION_0015_APOLLO_TASK_AUDIT,
  MIGRATION_0016_APOLLO_RUN_HANDOFFS,
  MIGRATION_0017_ORG_TASK_REVIEW_REQUIRED,
  MIGRATION_0018_BOARD_TASK_SEQUENCE,
  MIGRATION_0019_BOARD_TASK_REPO,
  MIGRATION_0020_ORG_EMPLOYEE_MODEL,
  MIGRATION_0021_ORG_CODE_UNIQUE,
  MIGRATION_0022_SKILL_REGISTRY,
  MIGRATION_0023_EMPLOYEE_CREDENTIALS,
  MIGRATION_0024_ORG_TASKS_ARCHIVE,
  MIGRATION_0025_SNAPSHOT_POSITION_RUNTIME,
  MIGRATION_0026_DROP_POSITION_SCHEMA,
  MIGRATION_0027_SCHEDULED_PROMPTS,
  MIGRATION_0028_SCHEDULED_PROMPT_RUNS,
  MIGRATION_0029_SCHEDULED_PROMPT_OUTPUT,
  MIGRATION_0030_SCHEDULED_PROMPT_FAILURE_KIND,
  MIGRATION_0031_CHAT,
  MIGRATION_0032_BOARD_TASK_COMMENTS,
  MIGRATION_0033_SCHEDULED_PROMPT_GROUP_TAGS_HOLIDAYS,
  MIGRATION_0034_CHAT_REQUESTED_RUNTIME,
  MIGRATION_0035_CHAT_TURNS,
  MIGRATION_0036_CHAT_WORKSPACE,
  MIGRATION_0037_BOARD_TASK_CLIENT_REF,
  MIGRATION_0038_CHAT_EVENTS_CONVERSATION_INDEX,
  MIGRATION_0039_SCHEDULED_PROMPT_TRIGGERS,
  MIGRATION_0040_SCHEDULED_RUN_LIFECYCLE,
  MIGRATION_0041_SCHEDULED_WEBHOOK_IDEMPOTENCY,
  MIGRATION_0042_SCHEDULED_EVENT_QUEUE,
  MIGRATION_0043_SCHEDULED_PROMPT_DAY_OF_MONTH,
  MIGRATION_0044_SCHEDULED_PROMPT_INTERVAL,
  MIGRATION_0045_SCHEDULED_PROMPT_CRON,
  MIGRATION_0046_CHAT_IDENTITY_HUMAN_DM,
  MIGRATION_0047_CHAT_TASK_GROUP,
  MIGRATION_0048_CHAT_REPLY_MENTIONS,
  MIGRATION_0049_CHAT_TURN_TRIGGER,
  MIGRATION_0050_CHAT_TURN_PROJECTION,
  MIGRATION_0051_CHAT_UPGRADE_REQUESTS,
  MIGRATION_0052_CHAT_UPGRADE_DECISION,
  MIGRATION_0053_CHAT_UPGRADE_EXECUTION,
} from './schema.js';
import { SqlitePolicyStore, SqliteDecisionStore } from './sqlite-decision-store.js';
import { SqliteOrgStore } from './sqlite-org-store.js';
import { SqliteActionStore } from './sqlite-action-store.js';
import type { DecisionRecord } from '../decision-service/types.js';
import type {
  Organization,
  OrgTask,
} from '../org/types.js';
import { DEFAULT_POLICY_V1 } from '../grading/default-policy.js';

const TS = '2026-10-23T00:00:00.000Z';

let tempDir: string | undefined;
async function freshFile(): Promise<string> {
  tempDir = await mkdtemp(join(tmpdir(), 'zeus-persist-'));
  return join(tempDir, 'zeus.db');
}

afterEach(async () => {
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
  tempDir = undefined;
});

function sampleRecord(): DecisionRecord {
  return {
    id: 'dec-1',
    intent: 'refund',
    domain: 'commerce',
    amount: { value: 1299, currency: 'CNY' },
    riskTags: ['refund', 'external'],
    impact: 'external',
    reversibility: 'hard',
    proposal: { sku: 'sku-1', qty: 1 },
    idempotencyKey: 'idem-1',
    grade: 'D2',
    mode: 'approve-sync',
    status: 'awaiting_approval',
    ruleId: 'rule-refund',
    gradeReason: 'refund over threshold',
    policyVersion: 1,
    slaHours: 24,
    createdAt: TS,
    updatedAt: TS,
    auditSeq: 3,
    timeoutAt: '2026-10-24T00:00:00.000Z',
    approvals: [
      { approver: 'owner', verdict: 'approve', comment: 'ok', at: '2026-10-23T01:00:00.000Z' },
    ],
  };
}

function sampleOrg(): Organization {
  return { format: 'zeus-organization', version: 1, id: 'org-1', name: '自营', scaleTier: 'single', createdAt: TS };
}
function sampleTask(): OrgTask {
  return {
    format: 'zeus-org-task', version: 1, id: 'task-1', organizationId: 'org-1',
    title: '上架商品', payload: { sku: 'sku-1' }, requiredSkill: 'listing',
    status: 'pending',
    transitions: [{ status: 'pending', at: TS }], createdAt: TS, updatedAt: TS,
  };
}

describe('zeus SQLite persistence (T-M6-01)', () => {
  it('migrates idempotently and records the migration', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toEqual([
      MIGRATION_ID,
      MIGRATION_0002_ORG_TASK_EXECUTION,
      MIGRATION_0003_ORG_TASK_ACTIONS,
      MIGRATION_0004_POSITION_CREDENTIALS,
      MIGRATION_0005_DECISION_WEBHOOKS,
      MIGRATION_0006_ORG_FIELD_GAPS,
      MIGRATION_0007_ORG_EXPERIENCE,
      MIGRATION_0008_ORG_GOALS,
      MIGRATION_0009_ORG_GOAL_SCHEDULES,
      MIGRATION_0010_ORG_GOAL_TEMPLATES,
      MIGRATION_0011_APOLLO_RUN_EVIDENCE,
      MIGRATION_0012_POSITION_BUDGET,
      MIGRATION_0013_ORG_TASK_WORKSPACE,
      MIGRATION_0014_BOARD_TASKS,
      MIGRATION_0015_APOLLO_TASK_AUDIT,
      MIGRATION_0016_APOLLO_RUN_HANDOFFS,
      MIGRATION_0017_ORG_TASK_REVIEW_REQUIRED,
      MIGRATION_0018_BOARD_TASK_SEQUENCE,
      MIGRATION_0019_BOARD_TASK_REPO,
      MIGRATION_0020_ORG_EMPLOYEE_MODEL,
      MIGRATION_0021_ORG_CODE_UNIQUE,
      MIGRATION_0022_SKILL_REGISTRY,
      MIGRATION_0023_EMPLOYEE_CREDENTIALS,
      MIGRATION_0024_ORG_TASKS_ARCHIVE,
      MIGRATION_0025_SNAPSHOT_POSITION_RUNTIME,
      MIGRATION_0026_DROP_POSITION_SCHEMA,
      MIGRATION_0027_SCHEDULED_PROMPTS,
      MIGRATION_0028_SCHEDULED_PROMPT_RUNS,
      MIGRATION_0029_SCHEDULED_PROMPT_OUTPUT,
      MIGRATION_0030_SCHEDULED_PROMPT_FAILURE_KIND,
      MIGRATION_0031_CHAT,
      MIGRATION_0032_BOARD_TASK_COMMENTS,
      MIGRATION_0033_SCHEDULED_PROMPT_GROUP_TAGS_HOLIDAYS,
      MIGRATION_0034_CHAT_REQUESTED_RUNTIME,
      MIGRATION_0035_CHAT_TURNS,
      MIGRATION_0036_CHAT_WORKSPACE,
      MIGRATION_0037_BOARD_TASK_CLIENT_REF,
      MIGRATION_0038_CHAT_EVENTS_CONVERSATION_INDEX,
  MIGRATION_0039_SCHEDULED_PROMPT_TRIGGERS,
  MIGRATION_0040_SCHEDULED_RUN_LIFECYCLE,
  MIGRATION_0041_SCHEDULED_WEBHOOK_IDEMPOTENCY,
  MIGRATION_0042_SCHEDULED_EVENT_QUEUE,
  MIGRATION_0043_SCHEDULED_PROMPT_DAY_OF_MONTH,
  MIGRATION_0044_SCHEDULED_PROMPT_INTERVAL,
  MIGRATION_0045_SCHEDULED_PROMPT_CRON,
  MIGRATION_0046_CHAT_IDENTITY_HUMAN_DM,
  MIGRATION_0047_CHAT_TASK_GROUP,
  MIGRATION_0048_CHAT_REPLY_MENTIONS,
  MIGRATION_0049_CHAT_TURN_TRIGGER,
  MIGRATION_0050_CHAT_TURN_PROJECTION,
  MIGRATION_0051_CHAT_UPGRADE_REQUESTS,
  MIGRATION_0052_CHAT_UPGRADE_DECISION,
      MIGRATION_0053_CHAT_UPGRADE_EXECUTION,
    ]);
    expect(migrate(db)).toBe(false);
    expect(appliedMigrations(db)).toEqual([
      MIGRATION_ID,
      MIGRATION_0002_ORG_TASK_EXECUTION,
      MIGRATION_0003_ORG_TASK_ACTIONS,
      MIGRATION_0004_POSITION_CREDENTIALS,
      MIGRATION_0005_DECISION_WEBHOOKS,
      MIGRATION_0006_ORG_FIELD_GAPS,
      MIGRATION_0007_ORG_EXPERIENCE,
      MIGRATION_0008_ORG_GOALS,
      MIGRATION_0009_ORG_GOAL_SCHEDULES,
      MIGRATION_0010_ORG_GOAL_TEMPLATES,
      MIGRATION_0011_APOLLO_RUN_EVIDENCE,
      MIGRATION_0012_POSITION_BUDGET,
      MIGRATION_0013_ORG_TASK_WORKSPACE,
      MIGRATION_0014_BOARD_TASKS,
      MIGRATION_0015_APOLLO_TASK_AUDIT,
      MIGRATION_0016_APOLLO_RUN_HANDOFFS,
      MIGRATION_0017_ORG_TASK_REVIEW_REQUIRED,
      MIGRATION_0018_BOARD_TASK_SEQUENCE,
      MIGRATION_0019_BOARD_TASK_REPO,
      MIGRATION_0020_ORG_EMPLOYEE_MODEL,
      MIGRATION_0021_ORG_CODE_UNIQUE,
      MIGRATION_0022_SKILL_REGISTRY,
      MIGRATION_0023_EMPLOYEE_CREDENTIALS,
      MIGRATION_0024_ORG_TASKS_ARCHIVE,
      MIGRATION_0025_SNAPSHOT_POSITION_RUNTIME,
      MIGRATION_0026_DROP_POSITION_SCHEMA,
      MIGRATION_0027_SCHEDULED_PROMPTS,
      MIGRATION_0028_SCHEDULED_PROMPT_RUNS,
      MIGRATION_0029_SCHEDULED_PROMPT_OUTPUT,
      MIGRATION_0030_SCHEDULED_PROMPT_FAILURE_KIND,
      MIGRATION_0031_CHAT,
      MIGRATION_0032_BOARD_TASK_COMMENTS,
      MIGRATION_0033_SCHEDULED_PROMPT_GROUP_TAGS_HOLIDAYS,
      MIGRATION_0034_CHAT_REQUESTED_RUNTIME,
      MIGRATION_0035_CHAT_TURNS,
      MIGRATION_0036_CHAT_WORKSPACE,
      MIGRATION_0037_BOARD_TASK_CLIENT_REF,
      MIGRATION_0038_CHAT_EVENTS_CONVERSATION_INDEX,
  MIGRATION_0039_SCHEDULED_PROMPT_TRIGGERS,
  MIGRATION_0040_SCHEDULED_RUN_LIFECYCLE,
  MIGRATION_0041_SCHEDULED_WEBHOOK_IDEMPOTENCY,
  MIGRATION_0042_SCHEDULED_EVENT_QUEUE,
  MIGRATION_0043_SCHEDULED_PROMPT_DAY_OF_MONTH,
  MIGRATION_0044_SCHEDULED_PROMPT_INTERVAL,
  MIGRATION_0045_SCHEDULED_PROMPT_CRON,
  MIGRATION_0046_CHAT_IDENTITY_HUMAN_DM,
  MIGRATION_0047_CHAT_TASK_GROUP,
  MIGRATION_0048_CHAT_REPLY_MENTIONS,
  MIGRATION_0049_CHAT_TURN_TRIGGER,
  MIGRATION_0050_CHAT_TURN_PROJECTION,
  MIGRATION_0051_CHAT_UPGRADE_REQUESTS,
  MIGRATION_0052_CHAT_UPGRADE_DECISION,
      MIGRATION_0053_CHAT_UPGRADE_EXECUTION,
    ]);
    db.close();
  });

  it('migrates a fresh database through the position drop (0024-0026)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0024_ORG_TASKS_ARCHIVE);
    expect(appliedMigrations(db)).toContain(MIGRATION_0025_SNAPSHOT_POSITION_RUNTIME);
    expect(appliedMigrations(db)).toContain(MIGRATION_0026_DROP_POSITION_SCHEMA);
    // The legacy position schema is gone from a fresh DB; the archive column and
    // employee dispatch survive.
    const positionsTable = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='positions'")
      .get();
    expect(positionsTable).toBeUndefined();
    const cols = db.prepare('PRAGMA table_info(org_tasks)').all() as { name: string }[];
    expect(cols.some((c) => c.name === 'position_id')).toBe(false);
    expect(cols.some((c) => c.name === 'archived')).toBe(true);
    expect(cols.some((c) => c.name === 'employee_id')).toBe(true);
    db.close();
  });

  it('backfills chat message status and drops orphan messages (0035)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    // A chat database at 0034: conversations + messages already exist, but the
    // four-tier tables and the turn/attempt/status columns do not.
    db.exec(`
      CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE conversations (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        organization_id TEXT,
        runtime_id TEXT,
        title TEXT,
        harness_session_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        runtime TEXT,
        duration_ms INTEGER,
        failure_kind TEXT,
        requested_runtime TEXT,
        created_at TEXT NOT NULL
      );
      INSERT INTO conversations (id, employee_id, runtime_id, title, created_at, updated_at)
        VALUES ('cv-legacy', 'emp-1', 'doubao', 'legacy', '${TS}', '${TS}');
      INSERT INTO messages (id, conversation_id, role, content, created_at)
        VALUES ('msg-legacy', 'cv-legacy', 'agent', 'old answer', '${TS}');
      INSERT INTO messages (id, conversation_id, role, content, created_at)
        VALUES ('msg-orphan', 'cv-missing', 'agent', 'dangling', '${TS}');
    `);
    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0035_CHAT_TURNS);

    const legacy = db
      .prepare("SELECT status, turn_id, attempt FROM messages WHERE id = 'msg-legacy'")
      .get() as { status: string | null; turn_id: string | null; attempt: number | null };
    expect(legacy.status).toBe('complete');
    expect(legacy.turn_id).toBeNull();
    expect(legacy.attempt).toBeNull();
    expect(db.prepare("SELECT id FROM messages WHERE id = 'msg-orphan'").get()).toBeUndefined();
    db.close();
  });

  it('upgrades legacy Agent DM rows through 0046 without inventing human senders', () => {
    const baseline = openSqlite(':memory:');
    migrate(baseline);
    const priorMigrations = appliedMigrations(baseline)
      .filter(id => id !== MIGRATION_0046_CHAT_IDENTITY_HUMAN_DM
        && id !== MIGRATION_0047_CHAT_TASK_GROUP
        && id !== MIGRATION_0048_CHAT_REPLY_MENTIONS
        && id !== MIGRATION_0049_CHAT_TURN_TRIGGER
        && id !== MIGRATION_0050_CHAT_TURN_PROJECTION
        && id !== MIGRATION_0051_CHAT_UPGRADE_REQUESTS
        && id !== MIGRATION_0052_CHAT_UPGRADE_DECISION
        && id !== MIGRATION_0053_CHAT_UPGRADE_EXECUTION);
    baseline.close();

    const db = openSqlite(':memory:');
    db.exec(SCHEMA_SQL);
    db.exec(`CREATE TABLE conversations (
      id TEXT PRIMARY KEY, employee_id TEXT NOT NULL, runtime_id TEXT,
      title TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE messages (
      id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, role TEXT NOT NULL,
      content TEXT NOT NULL, created_at TEXT NOT NULL
    );`);
    const record = db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)');
    for (const id of priorMigrations) record.run(id, TS);
    db.prepare(`INSERT INTO conversations (id, employee_id, runtime_id, title, created_at, updated_at)
      VALUES ('cv-legacy', 'emp-1', 'doubao', 'legacy', ?, ?)`).run(TS, TS);
    const insert = db.prepare(`INSERT INTO messages (id, conversation_id, role, content, created_at)
      VALUES (?, 'cv-legacy', ?, ?, ?)`);
    insert.run('msg-user', 'user', 'question', TS);
    insert.run('msg-agent', 'agent', 'answer', TS);

    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0046_CHAT_IDENTITY_HUMAN_DM);
    expect(appliedMigrations(db)).toContain(MIGRATION_0047_CHAT_TASK_GROUP);
    expect(appliedMigrations(db)).toContain(MIGRATION_0048_CHAT_REPLY_MENTIONS);
    expect(appliedMigrations(db)).toContain(MIGRATION_0049_CHAT_TURN_TRIGGER);
    expect(appliedMigrations(db)).toContain(MIGRATION_0050_CHAT_TURN_PROJECTION);
    expect(appliedMigrations(db)).toContain(MIGRATION_0051_CHAT_UPGRADE_REQUESTS);
    expect(appliedMigrations(db)).toContain(MIGRATION_0052_CHAT_UPGRADE_DECISION);
    expect(appliedMigrations(db)).toContain(MIGRATION_0053_CHAT_UPGRADE_EXECUTION);
    expect(db.prepare('SELECT kind FROM conversations WHERE id = ?').get('cv-legacy')).toMatchObject({ kind: 'agent_dm' });
    expect(db.prepare('SELECT id, seq, sender_kind, sender_employee_id FROM messages ORDER BY rowid').all()).toEqual([
      { id: 'msg-user', seq: 1, sender_kind: 'operator', sender_employee_id: null },
      { id: 'msg-agent', seq: 2, sender_kind: 'agent', sender_employee_id: 'emp-1' },
    ]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('chat_principals','chat_sessions','chat_principal_employees','chat_conversation_members','chat_message_deliveries','chat_conversation_links','chat_message_mentions')").all())
      .toHaveLength(7);
    db.close();
  });

  it('upgrades 0046 chat members through 0047 and enforces one primary task anchor', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    db.prepare(`INSERT INTO chat_principals (id, kind, username, password_hash, status, created_at)
      VALUES ('prn-1', 'local_owner', 'owner', 'hash', 'active', ?)`).run(TS);
    db.prepare(`INSERT INTO conversations (id, employee_id, kind, runtime_id, title, created_at, updated_at)
      VALUES ('cv-1', 'emp-1', 'human_dm', '', 'dm', ?, ?)`).run(TS, TS);
    db.exec(`DROP TABLE chat_conversation_members;
      CREATE TABLE chat_conversation_members (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        principal_id TEXT NOT NULL REFERENCES chat_principals(id),
        employee_id TEXT NOT NULL,
        role TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'active',
        last_read_seq INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, principal_id)
      );`);
    db.prepare(`INSERT INTO chat_conversation_members
      (conversation_id, principal_id, employee_id, role, state, last_read_seq, joined_at)
      VALUES ('cv-1', 'prn-1', 'human-a', 'owner', 'active', 1, ?)`).run(TS);
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0047_CHAT_TASK_GROUP);

    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0047_CHAT_TASK_GROUP);
    const columns = db.prepare('PRAGMA table_info(chat_conversation_members)').all() as { name: string; notnull: number }[];
    expect(columns.find(column => column.name === 'principal_id')?.notnull).toBe(0);
    expect(columns.some(column => column.name === 'policy')).toBe(true);
    expect(db.prepare(`SELECT principal_id, employee_id, role, state, policy, last_read_seq
      FROM chat_conversation_members WHERE conversation_id = 'cv-1'`).get()).toEqual({
      principal_id: 'prn-1', employee_id: 'human-a', role: 'owner', state: 'active', policy: null, last_read_seq: 1,
    });
    expect(() => db.prepare(`INSERT INTO chat_conversation_members
      (conversation_id, principal_id, employee_id, role, state, policy, last_read_seq, joined_at)
      VALUES ('cv-1', NULL, 'agent-1', 'agent', 'active', 'mention', 0, ?)`).run(TS)).not.toThrow();
    db.prepare(`INSERT INTO conversations (id, employee_id, kind, runtime_id, title, created_at, updated_at)
      VALUES ('cv-2', 'emp-2', 'human_dm', '', 'dm2', ?, ?)`).run(TS, TS);
    const insertLink = db.prepare(`INSERT INTO chat_conversation_links
      (conversation_id, kind, object_id, role, created_at) VALUES (?, 'board_card', 'b-1', 'primary', ?)`);
    insertLink.run('cv-1', TS);
    expect(() => insertLink.run('cv-2', TS)).toThrow(/UNIQUE/);
    db.close();
  });

  it('upgrades 0047 messages through 0048 and enforces mention uniqueness', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    db.exec('DROP TABLE chat_message_mentions');
    db.exec('ALTER TABLE messages DROP COLUMN reply_to_message_id');
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0048_CHAT_REPLY_MENTIONS);
    db.prepare(`INSERT INTO conversations (id, employee_id, kind, runtime_id, title, created_at, updated_at)
      VALUES ('cv-1', 'emp-1', 'task_group', '', '群', ?, ?)`).run(TS, TS);
    db.prepare(`INSERT INTO messages (id, conversation_id, role, seq, content, created_at)
      VALUES ('msg-1', 'cv-1', 'user', 1, 'legacy', ?)`).run(TS);

    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0048_CHAT_REPLY_MENTIONS);
    const columns = db.prepare('PRAGMA table_info(messages)').all() as { name: string }[];
    expect(columns.some(column => column.name === 'reply_to_message_id')).toBe(true);
    expect(db.prepare("SELECT content FROM messages WHERE id = 'msg-1'").get()).toEqual({ content: 'legacy' });
    const insertMention = db.prepare('INSERT INTO chat_message_mentions (message_id, employee_id) VALUES (?, ?)');
    expect(() => insertMention.run('msg-1', 'emp-1')).not.toThrow();
    expect(() => insertMention.run('msg-1', 'emp-1')).toThrow(/UNIQUE/);
    db.close();
  });

  it('upgrades chat turns through 0049 with trigger metadata columns', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    db.exec('ALTER TABLE chat_turns DROP COLUMN trigger_message_id');
    db.exec('ALTER TABLE chat_turns DROP COLUMN trigger_policy');
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0049_CHAT_TURN_TRIGGER);
    db.prepare(`INSERT INTO conversations (id, employee_id, kind, runtime_id, title, created_at, updated_at)
      VALUES ('cv-1', 'emp-1', 'task_group', '', '群', ?, ?)`).run(TS, TS);
    db.prepare(`INSERT INTO chat_turns (id, conversation_id, employee_id, status, attempt_count, cancel_requested, started_at)
      VALUES ('turn-1', 'cv-1', 'agent-1', 'completed', 1, 0, ?)`).run(TS);

    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0049_CHAT_TURN_TRIGGER);
    const columns = db.prepare('PRAGMA table_info(chat_turns)').all() as { name: string }[];
    expect(columns.filter(column => column.name === 'trigger_message_id' || column.name === 'trigger_policy')).toHaveLength(2);
    expect(db.prepare("SELECT trigger_message_id, trigger_policy FROM chat_turns WHERE id = 'turn-1'").get())
      .toEqual({ trigger_message_id: null, trigger_policy: null });
    db.close();
  });

  it('creates 0051 upgrade request ledger with per-conversation idempotency', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    db.exec('DROP TABLE chat_upgrade_requests');
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0051_CHAT_UPGRADE_REQUESTS);
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0052_CHAT_UPGRADE_DECISION);
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0053_CHAT_UPGRADE_EXECUTION);
    db.prepare(`INSERT INTO conversations (id, employee_id, kind, runtime_id, title, created_at, updated_at)
      VALUES ('cv-1', 'emp-1', 'task_group', '', '群', ?, ?)`).run(TS, TS);

    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0051_CHAT_UPGRADE_REQUESTS);
    expect(appliedMigrations(db)).toContain(MIGRATION_0052_CHAT_UPGRADE_DECISION);
    expect(appliedMigrations(db)).toContain(MIGRATION_0053_CHAT_UPGRADE_EXECUTION);
    expect((db.prepare('PRAGMA table_info(chat_upgrade_requests)').all() as { name: string }[])
      .some(column => column.name === 'decision_json')).toBe(true);
    expect((db.prepare('PRAGMA table_info(chat_upgrade_requests)').all() as { name: string }[])
      .some(column => column.name === 'execution_json')).toBe(true);
    const insert = db.prepare(`INSERT INTO chat_upgrade_requests
      (id, conversation_id, kind, actor_principal_id, idempotency_key, rationale,
       message_ids_json, source_snapshot_json, status, created_at, updated_at)
      VALUES (?, 'cv-1', 'meeting', 'prn-owner', ?, 'why', '["msg-1"]', '{"version":1}', 'requested', ?, ?)`);
    insert.run('upg-1', 'key-1', TS, TS);
    expect(() => insert.run('upg-2', 'key-1', TS, TS)).toThrow(/UNIQUE/);
    expect(db.prepare('SELECT id, kind, status FROM chat_upgrade_requests WHERE conversation_id = ?').get('cv-1'))
      .toEqual({ id: 'upg-1', kind: 'meeting', status: 'requested' });
    db.prepare('DELETE FROM conversations WHERE id = ?').run('cv-1');
    expect(db.prepare('SELECT count(*) AS n FROM chat_upgrade_requests').get()).toEqual({ n: 0 });
    db.close();
  });

  it('upgrades chat turns through 0050 with projection audit columns', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    db.exec('ALTER TABLE chat_turns DROP COLUMN projection_version');
    db.exec('ALTER TABLE chat_turns DROP COLUMN projection_json');
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0050_CHAT_TURN_PROJECTION);
    db.prepare(`INSERT INTO conversations (id, employee_id, kind, runtime_id, title, created_at, updated_at)
      VALUES ('cv-1', 'emp-1', 'task_group', '', '群', ?, ?)`).run(TS, TS);
    db.prepare(`INSERT INTO chat_turns (id, conversation_id, employee_id, status, attempt_count, cancel_requested, started_at)
      VALUES ('turn-1', 'cv-1', 'agent-1', 'completed', 1, 0, ?)`).run(TS);

    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0050_CHAT_TURN_PROJECTION);
    const columns = db.prepare('PRAGMA table_info(chat_turns)').all() as { name: string }[];
    expect(columns.filter(column => column.name === 'projection_version' || column.name === 'projection_json')).toHaveLength(2);
    expect(db.prepare("SELECT projection_version, projection_json FROM chat_turns WHERE id = 'turn-1'").get())
      .toEqual({ projection_version: null, projection_json: null });
    db.close();
  });

  it('upgrades a 0001 database in place with the execution columns (0002)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    // Build the legacy 0001 schema directly: org_tasks without execution columns.
    db.exec(`
      CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE organizations (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, scale_tier TEXT NOT NULL,
        parent_id TEXT, created_at TEXT NOT NULL);
      CREATE TABLE org_tasks (
        id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, title TEXT NOT NULL,
        payload_json TEXT NOT NULL, required_skill TEXT, position_id TEXT,
        assigned_agent_id TEXT, run_id TEXT, status TEXT NOT NULL, decision_id TEXT,
        result_json TEXT, error TEXT, unmatched_reason TEXT,
        transitions_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO schema_migrations (id, applied_at) VALUES ('${MIGRATION_ID}', '${TS}');
      INSERT INTO organizations (id, name, scale_tier, created_at)
        VALUES ('org-1', '自营', 'single', '${TS}');
      INSERT INTO org_tasks (
        id, organization_id, title, payload_json, status, transitions_json,
        created_at, updated_at)
      VALUES ('task-legacy', 'org-1', '老任务', '{}', 'pending',
        '[{"status":"pending","at":"${TS}"}]', '${TS}', '${TS}');
    `);
    // Migration 0002 is the only pending migration; it adds the columns.
    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0002_ORG_TASK_EXECUTION);
    const cols = (db.prepare('PRAGMA table_info(org_tasks)').all() as { name: string }[])
      .map((c) => c.name);
    for (const col of ['attempts', 'failed_kind', 'progress_json', 'next_attempt_at', 'deadline_at', 'idempotency_key', 'depends_on_json']) {
      expect(cols).toContain(col);
    }
    // The pre-existing row survives and reads with the new defaults.
    const store = new SqliteOrgStore(db);
    const legacy = store.getTask('task-legacy');
    expect(legacy?.status).toBe('pending');
    expect(legacy?.attempts).toBeUndefined();
    db.close();
  });

  it('upgrades a legacy database with the org field gaps (0006)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    // 0001-era schema plus 0002 columns, but no concurrency_limit / workspace /
    // outcome: exactly what the F1.1/F1.2/F4.1 code silently dropped before.
    db.exec(`
      CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE organizations (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, scale_tier TEXT NOT NULL,
        parent_id TEXT, created_at TEXT NOT NULL);
      CREATE TABLE org_tasks (
        id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, title TEXT NOT NULL,
        payload_json TEXT NOT NULL, required_skill TEXT, position_id TEXT,
        assigned_agent_id TEXT, run_id TEXT, status TEXT NOT NULL, decision_id TEXT,
        result_json TEXT, error TEXT, attempts INTEGER NOT NULL DEFAULT 0,
        failed_kind TEXT, progress_json TEXT, next_attempt_at TEXT, deadline_at TEXT,
        idempotency_key TEXT, unmatched_reason TEXT,
        transitions_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO schema_migrations (id, applied_at) VALUES
        ('${MIGRATION_ID}', '${TS}'),
        ('0002_org_task_execution', '${TS}'),
        ('0003_org_task_actions', '${TS}'),
        ('0004_position_credentials', '${TS}'),
        ('0005_decision_webhooks', '${TS}');
      INSERT INTO organizations (id, name, scale_tier, created_at)
        VALUES ('org-1', '自营', 'small', '${TS}');
    `);
    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0006_ORG_FIELD_GAPS);
    const orgCols = (db.prepare('PRAGMA table_info(organizations)').all() as { name: string }[])
      .map((c) => c.name);
    expect(orgCols).toContain('concurrency_limit');
    const taskCols = (db.prepare('PRAGMA table_info(org_tasks)').all() as { name: string }[])
      .map((c) => c.name);
    expect(taskCols).toContain('workspace_path');
    expect(taskCols).toContain('outcome_json');
    expect(new SqliteOrgStore(db).getOrganization('org-1')?.concurrencyLimit).toBeUndefined();
    db.close();
  });

  it('upgrades a legacy database with the roster tables and scope columns (0020)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    // 0019-era schema: legacy org/board tables without the roster columns.
    db.exec(`
      CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
      CREATE TABLE organizations (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, scale_tier TEXT NOT NULL,
        parent_id TEXT, concurrency_limit INTEGER, created_at TEXT NOT NULL);
      CREATE TABLE org_tasks (
        id TEXT PRIMARY KEY, organization_id TEXT NOT NULL, title TEXT NOT NULL,
        payload_json TEXT NOT NULL, required_skill TEXT, position_id TEXT,
        assigned_agent_id TEXT, run_id TEXT, status TEXT NOT NULL,
        transitions_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE board_tasks (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL,
        assignee_json TEXT, depends_on_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
      INSERT INTO organizations (id, name, scale_tier, created_at)
        VALUES ('org-1', '自营', 'single', '${TS}');
    `);
    // Mark every migration before 0020 applied so only the roster one runs.
    const before = [
      MIGRATION_ID,
      MIGRATION_0002_ORG_TASK_EXECUTION,
      MIGRATION_0003_ORG_TASK_ACTIONS,
      MIGRATION_0004_POSITION_CREDENTIALS,
      MIGRATION_0005_DECISION_WEBHOOKS,
      MIGRATION_0006_ORG_FIELD_GAPS,
      MIGRATION_0007_ORG_EXPERIENCE,
      MIGRATION_0008_ORG_GOALS,
      MIGRATION_0009_ORG_GOAL_SCHEDULES,
      MIGRATION_0010_ORG_GOAL_TEMPLATES,
      MIGRATION_0011_APOLLO_RUN_EVIDENCE,
      MIGRATION_0012_POSITION_BUDGET,
      MIGRATION_0013_ORG_TASK_WORKSPACE,
      MIGRATION_0014_BOARD_TASKS,
      MIGRATION_0015_APOLLO_TASK_AUDIT,
      MIGRATION_0016_APOLLO_RUN_HANDOFFS,
      MIGRATION_0017_ORG_TASK_REVIEW_REQUIRED,
      MIGRATION_0018_BOARD_TASK_SEQUENCE,
      MIGRATION_0019_BOARD_TASK_REPO,
    ];
    for (const id of before) {
      db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(id, TS);
    }
    expect(migrate(db)).toBe(true);
    expect(appliedMigrations(db)).toContain(MIGRATION_0020_ORG_EMPLOYEE_MODEL);

    const colsOf = (table: string) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    expect(colsOf('organizations')).toEqual(expect.arrayContaining(['code', 'employee_seq']));
    expect(colsOf('org_tasks')).toContain('employee_id');
    expect(colsOf('board_tasks')).toContain('organization_id');

    const tables = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((t) => t.name);
    expect(tables).toEqual(expect.arrayContaining(['teams', 'employees', 'employee_profiles']));

    // The pre-existing organization survives with the new default sequence.
    expect(new SqliteOrgStore(db).getOrganization('org-1')?.name).toBe('自营');

    expect(appliedMigrations(db)).toContain(MIGRATION_0021_ORG_CODE_UNIQUE);
    const insertOrg = (id: string, code: string) =>
      db
        .prepare('INSERT INTO organizations (id, name, scale_tier, code, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(id, id, 'single', code, TS);
    insertOrg('org-code-a', 'tst');
    expect(() => insertOrg('org-code-b', 'tst')).toThrow(/UNIQUE/);
    db.close();
  });

  it('re-records a partially applied 0009 without duplicating its columns (C-7)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    // A full migrate lands 0009's columns and records it.
    migrate(db);
    const colsOf = (table: string) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    expect(colsOf('org_goals')).toEqual(expect.arrayContaining(['schedule_json', 'task_template_json']));

    // Simulate a crash between `up` and `record`: the DDL is in place but the
    // migration row was never written. Before the fix a re-run would execute
    // the bare ALTER and throw "duplicate column name"; addColumnIfMissing
    // keeps 0009 idempotent so the re-run skips the landed columns and simply
    // re-records the migration.
    db.prepare('DELETE FROM schema_migrations WHERE id = ?').run(MIGRATION_0009_ORG_GOAL_SCHEDULES);
    expect(appliedMigrations(db)).not.toContain(MIGRATION_0009_ORG_GOAL_SCHEDULES);

    expect(() => migrate(db)).not.toThrow();
    expect(appliedMigrations(db)).toContain(MIGRATION_0009_ORG_GOAL_SCHEDULES);
    // The columns are still single copies — no duplicate was created.
    expect(colsOf('org_goals').filter((c) => c === 'schedule_json')).toHaveLength(1);
    db.close();
  });

  it('persists and reloads the org/task observability fields (0006)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    migrate(db);
    const store = new SqliteOrgStore(db);
    store.putOrganization({ ...sampleOrg(), concurrencyLimit: 5 });
    const task: OrgTask = {
      ...sampleTask(),
      id: 'task-obs',
      workspacePath: '/tmp/ws/org-1/task-obs',
      outcome: {
        status: 'failed',
        attempts: 2,
        failedKind: 'timeout',
        decisions: [{ id: 'dec-1', status: 'awaiting_approval' }],
        durationMs: 4200,
        settledAt: '2026-10-23T02:00:00.000Z',
      },
    };
    store.putTask(task);
    expect(store.getOrganization('org-1')?.concurrencyLimit).toBe(5);
    const reloaded = store.getTask('task-obs');
    expect(reloaded?.workspacePath).toBe('/tmp/ws/org-1/task-obs');
    expect(reloaded?.outcome).toEqual(task.outcome);
    db.close();
  });

  it('round-trips the workspace isolation request (0013)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteOrgStore(db);
    store.putOrganization(sampleOrg());
    const task: OrgTask = {
      ...sampleTask(),
      workspaceBaseRepo: '/tmp/base-repo',
      workspaceBaseRef: 'abc123',
      workspacePolicy: 'archive',
    };
    store.putTask(task);

    const reloaded = store.getTask(task.id);
    // Without these three the apollo arm fails closed at claim on a durable
    // deployment: the task asks for a worktree but the request is gone.
    expect(reloaded?.workspaceBaseRepo).toBe('/tmp/base-repo');
    expect(reloaded?.workspaceBaseRef).toBe('abc123');
    expect(reloaded?.workspacePolicy).toBe('archive');
    db.close();
  });

  it('persists employee_id through the claim update (survives reload)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    new SqliteOrgStore(db).putOrganization(sampleOrg());
    const store = new SqliteOrgStore(db);
    const created = sampleTask();
    store.putTask(created); // pending, no employee yet
    store.putTask({ ...created, employeeId: 'emp-1', assignedAgentId: 'agent-1', status: 'running' });

    const reloaded = store.getTask(created.id);
    expect(reloaded?.employeeId).toBe('emp-1');
    expect(reloaded?.assignedAgentId).toBe('agent-1');
    expect(reloaded?.status).toBe('running');
    db.close();
  });

  it('persists and reloads execution fields (attempts, failureKind, progress, idempotencyKey)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    migrate(db);
    new SqliteOrgStore(db).putOrganization(sampleOrg());
    const store = new SqliteOrgStore(db);
    const task: OrgTask = {
      ...sampleTask(),
      id: 'task-exec',
      attempts: 3,
      failedKind: 'retryable_exhausted',
      progress: [{ stage: 'refund-check', percent: 50, at: TS }],
      idempotencyKey: 'idem-task-1',
      nextAttemptAt: TS,
      deadlineAt: '2026-10-23T01:00:00.000Z',
    };
    store.putTask(task);
    const reloaded = store.getTask('task-exec');
    expect(reloaded?.attempts).toBe(3);
    expect(reloaded?.failedKind).toBe('retryable_exhausted');
    expect(reloaded?.progress).toEqual(task.progress);
    expect(reloaded?.idempotencyKey).toBe('idem-task-1');
    expect(reloaded?.nextAttemptAt).toBe(TS);
    expect(reloaded?.deadlineAt).toBe('2026-10-23T01:00:00.000Z');
    // Idempotent lookup by organization + key.
    expect(store.getTaskByIdempotencyKey('org-1', 'idem-task-1')?.id).toBe('task-exec');
    expect(store.getTaskByIdempotencyKey('org-1', 'missing')).toBeUndefined();
    // The unique index rejects a second task with the same org + key.
    expect(() =>
      store.putTask({ ...task, id: 'task-dup' }),
    ).toThrow();
    db.close();
  });

  it('updates task payload/title through putTask and deletes the row', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    migrate(db);
    const store = new SqliteOrgStore(db);
    store.putOrganization(sampleOrg());
    const task = sampleTask();
    store.putTask(task);

    store.putTask({
      ...task,
      title: 'Renamed task',
      payload: { workflow: 'apollo', projectStatus: 'in_review' },
    });
    const reloaded = store.getTask(task.id);
    expect(reloaded?.title).toBe('Renamed task');
    expect(reloaded?.payload).toEqual({ workflow: 'apollo', projectStatus: 'in_review' });

    expect(store.deleteTask(task.id)).toBe(true);
    expect(store.getTask(task.id)).toBeUndefined();
    expect(store.deleteTask(task.id)).toBe(false);
    db.close();
  });

  it('durable action store replays committed effects after a restart', async () => {
    const file = await freshFile();
    let db = openSqlite(file);
    migrate(db);
    new SqliteOrgStore(db).putOrganization(sampleOrg());
    new SqliteOrgStore(db).putTask(sampleTask());
    const before = new SqliteActionStore(db, 'task-1');
    expect(before.get('refund-1').ok).toBe(false);
    before.put('refund-1', { refunded: true, orderId: 'ord-1' });
    db.close();

    // Reopen as a new process and rebuild the per-task store from the table.
    db = openSqlite(file);
    migrate(db);
    const after = new SqliteActionStore(db, 'task-1');
    const hit = after.get('refund-1');
    expect(hit.ok).toBe(true);
    if (hit.ok) expect(hit.value).toEqual({ refunded: true, orderId: 'ord-1' });
    // Other tasks/keys are isolated.
    expect(new SqliteActionStore(db, 'task-other').get('refund-1').ok).toBe(false);
    db.close();
  });

  it('persists and reloads a decision record with approvals (idempotency lookup)', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    migrate(db);
    new SqlitePolicyStore(db).put(DEFAULT_POLICY_V1);
    const store = new SqliteDecisionStore(db);
    await store.put(sampleRecord());

    expect(await store.get('dec-1')).toEqual(sampleRecord());
    expect((await store.findByIdempotencyKey('idem-1'))?.id).toBe('dec-1');
    const list = await store.list({ domain: 'commerce', status: 'awaiting_approval' });
    expect(list).toHaveLength(1);
    expect(new SqlitePolicyStore(db).get(1).version).toBe(1);
    db.close();
  });

  it('seeds the baseline policy only when it is missing', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    migrate(db);
    const store = new SqlitePolicyStore(db);
    expect(store.ensure(DEFAULT_POLICY_V1)).toBe(true);
    expect(store.ensure(DEFAULT_POLICY_V1)).toBe(false);
    expect(store.versions()).toEqual([1]);
    db.close();
  });

  it('survives a process restart (close + reopen same file)', async () => {
    const file = await freshFile();

    let db: DatabaseSync = openSqlite(file);
    migrate(db);
    await new SqliteDecisionStore(db).put(sampleRecord());
    const org = new SqliteOrgStore(db);
    org.putOrganization(sampleOrg());
    org.putTask(sampleTask());
    db.close();

    db = openSqlite(file);
    expect(migrate(db)).toBe(false);
    const record = await new SqliteDecisionStore(db).get('dec-1');
    expect(record?.status).toBe('awaiting_approval');
    expect(record?.auditSeq).toBe(3);
    expect(record?.approvals).toHaveLength(1);
    const org2 = new SqliteOrgStore(db);
    expect(org2.getOrganization('org-1')?.name).toBe('自营');
    const task = org2.getTask('task-1');
    expect(task?.status).toBe('pending');
    expect(task?.transitions).toHaveLength(1);
    db.close();
  });

  it('fail-closed: policy get on empty store throws', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    migrate(db);
    expect(() => new SqlitePolicyStore(db).get()).toThrow();
    db.close();
  });

  it('fail-closed (T-M6-05): a corrupt db file is rejected and left intact', async () => {
    const file = await freshFile();
    writeFileSync(file, 'not-a-database-file'.repeat(30));
    expect(() => openSqlite(file)).toThrow();
    // The corrupt file must not be silently replaced by an empty database.
    expect(readFileSync(file, 'utf8').startsWith('not-a-database-file')).toBe(true);
  });

  // File-permission contract (P1-1): the DB holds plaintext local secrets
  // (decision_webhooks.secret), so openSqlite must leave the file and its
  // WAL/SHM sidecars at 0600 and create the parent directory 0700. chmod is
  // POSIX-only; the win32 no-op behavior is documented but not asserted.
  describe('file permissions', () => {
    const modeOf = (p: string): number => statSync(p).mode & 0o777;

    it.skipIf(process.platform === 'win32')('creates db + WAL/SHM 0600 and a fresh parent dir 0700', async () => {
      tempDir = await mkdtemp(join(tmpdir(), 'zeus-persist-'));
      const file = join(tempDir, 'nested', 'zeus.db');
      const db = openSqlite(file);
      try {
        expect(modeOf(file)).toBe(0o600);
        expect(modeOf(`${file}-wal`)).toBe(0o600);
        expect(modeOf(`${file}-shm`)).toBe(0o600);
        expect(modeOf(dirname(file))).toBe(0o700);
      } finally {
        db.close();
      }
    });

    it.skipIf(process.platform === 'win32')('tightens a pre-existing world-readable db (0644 → 0600) on open', async () => {
      const file = await freshFile();
      const db = openSqlite(file);
      db.exec('CREATE TABLE t (id TEXT)');
      db.close();
      // Simulate a database left loose by an older build or the operator.
      chmodSync(file, 0o644);
      expect(modeOf(file)).toBe(0o644);
      const reopened = openSqlite(file);
      try {
        expect(modeOf(file)).toBe(0o600);
        expect(modeOf(`${file}-wal`)).toBe(0o600);
        expect(modeOf(`${file}-shm`)).toBe(0o600);
      } finally {
        reopened.close();
      }
    });

    it('skips file-permission work for :memory:', () => {
      const db = openSqlite(':memory:');
      db.exec('CREATE TABLE t (id TEXT)');
      db.close();
    });
  });

  it('fail-closed (T-M6-05): a failed migration is not recorded as applied', async () => {
    const file = await freshFile();
    const db = openSqlite(file);
    // A view occupying the schema_migrations name makes CREATE TABLE fail.
    db.exec('CREATE VIEW schema_migrations AS SELECT 1 AS id;');
    expect(() => migrate(db)).toThrow();
    expect(appliedMigrations(db)).not.toContain(MIGRATION_ID);
    db.close();
  });
});


describe('SqliteOrgStore goals (F5.1/F5.2)', () => {
  it('runs migrations 0008-0010 and round-trips a scheduled goal', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    expect(appliedMigrations(db)).toContain(MIGRATION_0008_ORG_GOALS);
    expect(appliedMigrations(db)).toContain(MIGRATION_0009_ORG_GOAL_SCHEDULES);
    expect(appliedMigrations(db)).toContain(MIGRATION_0010_ORG_GOAL_TEMPLATES);

    const store = new SqliteOrgStore(db);
    store.putOrganization(sampleOrg());
    const goal = {
      format: 'zeus-org-goal' as const,
      version: 1 as const,
      id: 'goal-1',
      organizationId: 'org-1',
      title: '每周复盘',
      period: 'weekly' as const,
      status: 'active' as const,
      projectId: 'prj_a',
      schedule: { hourUtc: 9, minuteUtc: 30, weekdayUtc: 1 },
      taskTemplate: { title: '采集周报数据', payload: { kind: 'weekly-report' }, requiredSkill: 'reporting' },
      createdAt: TS,
      updatedAt: TS,
    };
    store.putGoal(goal);
    expect(store.getGoal('goal-1')).toMatchObject({
      id: 'goal-1',
      title: '每周复盘',
      period: 'weekly',
      status: 'active',
      projectId: 'prj_a',
      schedule: { hourUtc: 9, minuteUtc: 30, weekdayUtc: 1 },
      taskTemplate: { title: '采集周报数据', payload: { kind: 'weekly-report' }, requiredSkill: 'reporting' },
    });

    // Upsert keeps createdAt, updates mutable fields, and a missing projectId
    // round-trips as cleared (SQL NULL, not the string "undefined").
    const { projectId: _cleared, ...goalWithoutProject } = goal;
    store.putGoal({
      ...goalWithoutProject,
      title: '每周复盘（改）',
      status: 'paused',
      updatedAt: '2026-11-17T01:00:00.000Z',
    });
    const reread = store.getGoal('goal-1')!;
    expect(reread.createdAt).toBe(TS);
    expect(reread).toMatchObject({ title: '每周复盘（改）', status: 'paused' });
    expect(reread.projectId).toBeUndefined();
    expect(store.listGoals('org-1')).toHaveLength(1);
    expect(store.listGoals('org-2')).toHaveLength(0);

    // Snapshot carries goals so a restored process keeps its registrations.
    const snapshot = store.exportSnapshot();
    expect(snapshot.goals).toHaveLength(1);
    const restored = new SqliteOrgStore(db);
    restored.importSnapshot({ ...snapshot, organizations: [], tasks: [] });
    expect(restored.getGoal('goal-1')?.title).toBe('每周复盘（改）');
    expect(restored.deleteGoal('goal-1')).toBe(true);
    expect(restored.getGoal('goal-1')).toBeUndefined();
    expect(restored.deleteGoal('goal-1')).toBe(false);
  });

  it('round-trips a templateRef goal and task dependencies (0010)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteOrgStore(db);
    store.putOrganization(sampleOrg());

    store.putGoal({
      format: 'zeus-org-goal',
      version: 1,
      id: 'goal-template',
      organizationId: 'org-1',
      title: '周报流水线',
      period: 'weekly',
      status: 'active',
      templateRef: 'weekly-report',
      createdAt: TS,
      updatedAt: TS,
    });
    expect(store.getGoal('goal-template')?.templateRef).toBe('weekly-report');

    const dependency: OrgTask = {
      format: 'zeus-org-task',
      version: 1,
      id: 'task-collect',
      organizationId: 'org-1',
      title: '采集',
      payload: {},
      status: 'done',
      transitions: [{ status: 'done', at: TS }],
      createdAt: TS,
      updatedAt: TS,
    };
    const dependent: OrgTask = {
      ...dependency,
      id: 'task-summarize',
      title: '汇总',
      status: 'pending',
      dependsOn: ['task-collect'],
      transitions: [{ status: 'pending', at: TS }],
    };
    store.putTask(dependency);
    store.putTask(dependent);
    expect(store.getTask('task-summarize')?.dependsOn).toEqual(['task-collect']);
    expect(store.listTasks('org-1')).toHaveLength(2);
    db.close();
  });
});

describe('SqliteExperienceStore (F4.2)', () => {
  it('round-trips a candidate and enforces the (task_id, rule_id) dedupe key', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteExperienceStore(db);
    const base = {
      format: 'zeus-experience-candidate' as const,
      version: 1 as const,
      organizationId: 'org-1',
      taskId: 'task-1',
      skillId: 'content-production',
      ruleId: 'failure.timeout',
      kind: 'failure-avoidance' as const,
      title: 't',
      detail: 'd',
      createdAt: '2026-11-17T00:00:00.000Z',
      status: 'pending' as const,
    };

    store.putCandidate({ ...base, id: 'exp-1' });
    const read = store.getCandidate('exp-1');
    expect(read).toMatchObject({ id: 'exp-1', skillId: 'content-production', status: 'pending' });
    expect(store.findCandidate('task-1', 'failure.timeout')?.id).toBe('exp-1');
    expect(store.listCandidates('org-1')).toHaveLength(1);

    // A second row with the same (task, rule) but a different id violates the
    // unique key — the durable half of "replayed settlement cannot duplicate".
    expect(() => store.putCandidate({ ...base, id: 'exp-2' })).toThrowError();

    store.putCandidate({ ...base, id: 'exp-1', status: 'promoted', promotedAt: '2026-11-17T01:00:00.000Z' });
    expect(store.getCandidate('exp-1')).toMatchObject({
      status: 'promoted',
      promotedAt: '2026-11-17T01:00:00.000Z',
    });
    db.close();
  });
});
