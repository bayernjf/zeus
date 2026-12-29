/**
 * Durable schema for zeus (T-M6-01; T-M7-01 execution columns).
 * Domain tables: decision_policy, decision_records, decision_approvals,
 * organizations, departments, positions, org_tasks.
 *
 * Migration model: SCHEMA_SQL is the current baseline (every statement is
 * CREATE ... IF NOT EXISTS, so a fresh database is created fully up to date).
 * INCREMENTAL_MIGRATIONS upgrade older databases: each migration is recorded
 * in schema_migrations only after its `up` succeeds, so a failed migration is
 * not marked applied (fail-closed) and re-runs on the next start.
 */
import type { DatabaseSync } from 'node:sqlite';
import { withSavepoint } from './sqlite-db.js';

export const MIGRATION_ID = '0001_init_decision_org';
export const MIGRATION_0002_ORG_TASK_EXECUTION = '0002_org_task_execution';
export const MIGRATION_0003_ORG_TASK_ACTIONS = '0003_org_task_actions';
export const MIGRATION_0004_POSITION_CREDENTIALS = '0004_position_credentials';
export const MIGRATION_0005_DECISION_WEBHOOKS = '0005_decision_webhooks';
export const MIGRATION_0006_ORG_FIELD_GAPS = '0006_org_field_gaps';
export const MIGRATION_0007_ORG_EXPERIENCE = '0007_org_experience';
export const MIGRATION_0008_ORG_GOALS = '0008_org_goals';
export const MIGRATION_0009_ORG_GOAL_SCHEDULES = '0009_org_goal_schedules';
export const MIGRATION_0010_ORG_GOAL_TEMPLATES = '0010_org_goal_templates';
export const MIGRATION_0011_APOLLO_RUN_EVIDENCE = '0011_apollo_run_evidence';
export const MIGRATION_0012_POSITION_BUDGET = '0012_position_budget';
export const MIGRATION_0013_ORG_TASK_WORKSPACE = '0013_org_task_workspace';
export const MIGRATION_0014_BOARD_TASKS = '0014_board_tasks';
export const MIGRATION_0015_APOLLO_TASK_AUDIT = '0015_apollo_task_audit';
export const MIGRATION_0016_APOLLO_RUN_HANDOFFS = '0016_apollo_run_handoffs';
export const MIGRATION_0017_ORG_TASK_REVIEW_REQUIRED = '0017_org_task_review_required';
export const MIGRATION_0018_BOARD_TASK_SEQUENCE = '0018_board_task_sequence';
export const MIGRATION_0019_BOARD_TASK_REPO = '0019_board_task_repo';
export const MIGRATION_0020_ORG_EMPLOYEE_MODEL = '0020_org_employee_model';
export const MIGRATION_0021_ORG_CODE_UNIQUE = '0021_org_code_unique';
export const MIGRATION_0022_SKILL_REGISTRY = '0022_skill_registry';
export const MIGRATION_0023_EMPLOYEE_CREDENTIALS = '0023_employee_credentials';
export const MIGRATION_0024_ORG_TASKS_ARCHIVE = '0024_org_tasks_archive';
export const MIGRATION_0025_SNAPSHOT_POSITION_RUNTIME = '0025_snapshot_position_runtime';
export const MIGRATION_0026_DROP_POSITION_SCHEMA = '0026_drop_position_schema';
export const MIGRATION_0027_SCHEDULED_PROMPTS = '0027_scheduled_prompts';
export const MIGRATION_0028_SCHEDULED_PROMPT_RUNS = '0028_scheduled_prompt_runs';
export const MIGRATION_0029_SCHEDULED_PROMPT_OUTPUT = '0029_scheduled_prompt_output';
export const MIGRATION_0030_SCHEDULED_PROMPT_FAILURE_KIND = '0030_scheduled_prompt_failure_kind';
export const MIGRATION_0031_CHAT = '0031_chat';
export const MIGRATION_0032_BOARD_TASK_COMMENTS = '0032_board_task_comments';
export const MIGRATION_0033_SCHEDULED_PROMPT_GROUP_TAGS_HOLIDAYS = '0033_scheduled_prompt_group_tags_holidays';
export const MIGRATION_0034_CHAT_REQUESTED_RUNTIME = '0034_chat_requested_runtime';
export const MIGRATION_0035_CHAT_TURNS = '0035_chat_turns';
export const MIGRATION_0036_CHAT_WORKSPACE = '0036_chat_workspace';
export const MIGRATION_0037_BOARD_TASK_CLIENT_REF = '0037_board_task_client_ref';
export const MIGRATION_0038_CHAT_EVENTS_CONVERSATION_INDEX = '0038_chat_events_conversation_index';
export const MIGRATION_0039_SCHEDULED_PROMPT_TRIGGERS = '0039_scheduled_prompt_triggers';
export const MIGRATION_0040_SCHEDULED_RUN_LIFECYCLE = '0040_scheduled_run_lifecycle';
export const MIGRATION_0041_SCHEDULED_WEBHOOK_IDEMPOTENCY = '0041_scheduled_webhook_idempotency';
export const MIGRATION_0042_SCHEDULED_EVENT_QUEUE = '0042_scheduled_event_queue';
export const MIGRATION_0043_SCHEDULED_PROMPT_DAY_OF_MONTH = '0043_scheduled_prompt_day_of_month';
export const MIGRATION_0044_SCHEDULED_PROMPT_INTERVAL = '0044_scheduled_prompt_interval';
export const MIGRATION_0045_SCHEDULED_PROMPT_CRON = '0045_scheduled_prompt_cron';
export const MIGRATION_0046_CHAT_IDENTITY_HUMAN_DM = '0046_chat_identity_human_dm';
export const MIGRATION_0047_CHAT_TASK_GROUP = '0047_chat_task_group';
export const MIGRATION_0048_CHAT_REPLY_MENTIONS = '0048_chat_reply_mentions';
export const MIGRATION_0049_CHAT_TURN_TRIGGER = '0049_chat_turn_trigger';
export const MIGRATION_0050_CHAT_TURN_PROJECTION = '0050_chat_turn_projection';
export const MIGRATION_0051_CHAT_UPGRADE_REQUESTS = '0051_chat_upgrade_requests';
export const MIGRATION_0052_CHAT_UPGRADE_DECISION = '0052_chat_upgrade_decision';
export const MIGRATION_0053_CHAT_UPGRADE_EXECUTION = '0053_chat_upgrade_execution';

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decision_policy (
  version INTEGER PRIMARY KEY,
  default_grade TEXT NOT NULL,
  rules_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decision_records (
  id TEXT PRIMARY KEY,
  intent TEXT NOT NULL,
  domain TEXT NOT NULL,
  amount_json TEXT,
  risk_tags_json TEXT,
  impact TEXT NOT NULL,
  reversibility TEXT NOT NULL,
  proposal_json TEXT,
  idempotency_key TEXT,
  grade TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  rule_id TEXT NOT NULL,
  grade_reason TEXT NOT NULL,
  policy_version INTEGER NOT NULL,
  sla_hours INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  audit_seq INTEGER NOT NULL,
  decided_at TEXT,
  timeout_at TEXT,
  result_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_decision_records_domain ON decision_records(domain);
CREATE INDEX IF NOT EXISTS idx_decision_records_status ON decision_records(status);
CREATE INDEX IF NOT EXISTS idx_decision_records_idempotency ON decision_records(idempotency_key);

CREATE TABLE IF NOT EXISTS decision_approvals (
  seq INTEGER NOT NULL,
  decision_id TEXT NOT NULL,
  approver TEXT NOT NULL,
  verdict TEXT NOT NULL,
  comment TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (decision_id, seq),
  FOREIGN KEY (decision_id) REFERENCES decision_records(id)
);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  scale_tier TEXT NOT NULL,
  parent_id TEXT,
  concurrency_limit INTEGER,
  code TEXT,
  employee_seq INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_org_name ON teams(organization_id, name_norm);

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  team_id TEXT,
  staff_id TEXT NOT NULL,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  type TEXT NOT NULL,
  authority_json TEXT NOT NULL DEFAULT '{}',
  report_to TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id),
  FOREIGN KEY (team_id) REFERENCES teams(id),
  FOREIGN KEY (report_to) REFERENCES employees(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_org_staff ON employees(organization_id, staff_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_org_name ON employees(organization_id, name_norm);

CREATE TABLE IF NOT EXISTS employee_profiles (
  employee_id TEXT PRIMARY KEY,
  role TEXT,
  skills_json TEXT NOT NULL DEFAULT '[]',
  runtime_id TEXT,
  system_prompt TEXT,
  model TEXT,
  temperature REAL,
  max_tokens INTEGER,
  allowed_tools_json TEXT,
  blocked_tools_json TEXT,
  credential_refs_json TEXT,
  budget_json TEXT,
  concurrency INTEGER NOT NULL DEFAULT 2,
  contact_json TEXT,
  bio TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (employee_id) REFERENCES employees(id)
);

CREATE TABLE IF NOT EXISTS skill_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '0.1.0',
  tags_json TEXT NOT NULL DEFAULT '[]',
  source_dir TEXT NOT NULL,
  content_sha TEXT NOT NULL,
  instructions TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  discovered_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled_prompts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  assignee TEXT NOT NULL,
  repo TEXT,
  hour_local INTEGER NOT NULL,
  minute_local INTEGER NOT NULL,
  timezone TEXT NOT NULL,
  weekdays_json TEXT,
  day_of_month INTEGER,
  interval_minutes INTEGER,
  cron_expression TEXT,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_fired_key TEXT,
  last_fired_at TEXT,
  last_card_id TEXT,
  last_error TEXT,
  runtime TEXT,
  group_name TEXT,
  tags_json TEXT,
  skip_holidays INTEGER NOT NULL DEFAULT 0,
  trigger_kind TEXT NOT NULL DEFAULT 'schedule',
  event_name TEXT,
  running_since TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_scheduled_prompts_enabled
  ON scheduled_prompts(enabled, hour_local, minute_local);

CREATE TABLE IF NOT EXISTS scheduled_prompt_runs (
  id TEXT PRIMARY KEY,
  prompt_id TEXT NOT NULL,
  fired_at TEXT NOT NULL,
  window_key TEXT,
  card_id TEXT,
  error TEXT,
  failure_kind TEXT,
  output TEXT,
  runtime TEXT,
  duration_ms INTEGER,
  trigger TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'done'
);

CREATE INDEX IF NOT EXISTS idx_scheduled_prompt_runs_prompt
  ON scheduled_prompt_runs(prompt_id, fired_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_prompt_runs_webhook_key
  ON scheduled_prompt_runs(prompt_id, window_key)
  WHERE trigger = 'webhook' AND window_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS scheduled_event_deliveries (
  id TEXT PRIMARY KEY,
  prompt_id TEXT NOT NULL REFERENCES scheduled_prompts(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  event_name TEXT NOT NULL,
  event_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  not_before TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  enqueued_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  settled_at TEXT,
  last_error TEXT,
  UNIQUE (prompt_id, event_key)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_event_deliveries_due
  ON scheduled_event_deliveries(status, not_before, enqueued_at);

CREATE INDEX IF NOT EXISTS idx_scheduled_event_deliveries_prompt
  ON scheduled_event_deliveries(prompt_id, status);

CREATE TABLE IF NOT EXISTS org_tasks (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  required_skill TEXT,
  employee_id TEXT,
  assigned_agent_id TEXT,
  run_id TEXT,
  status TEXT NOT NULL,
  decision_id TEXT,
  result_json TEXT,
  error TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  failed_kind TEXT,
  progress_json TEXT,
  next_attempt_at TEXT,
  deadline_at TEXT,
  idempotency_key TEXT,
  unmatched_reason TEXT,
  workspace_path TEXT,
  workspace_base_repo TEXT,
  workspace_base_ref TEXT,
  workspace_policy TEXT,
  review_required INTEGER,
  outcome_json TEXT,
  transitions_json TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (organization_id) REFERENCES organizations(id)
);

CREATE TABLE IF NOT EXISTS org_task_actions (
  task_id TEXT NOT NULL,
  action_key TEXT NOT NULL,
  result_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (task_id, action_key),
  FOREIGN KEY (task_id) REFERENCES org_tasks(id)
);

CREATE TABLE IF NOT EXISTS board_tasks (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  title TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL,
  assignee_json TEXT,
  origin_json TEXT,
  acceptance TEXT,
  repo TEXT,
  evidence TEXT,
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  execution_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_board_tasks_status ON board_tasks(status);

CREATE TABLE IF NOT EXISTS board_task_sequence (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  value INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS apollo_audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  seq INTEGER NOT NULL,
  task_id TEXT NOT NULL DEFAULT '',
  team_id TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT 'operator',
  type TEXT NOT NULL,
  data_json TEXT NOT NULL DEFAULT '{}',
  at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_apollo_audit_events_task_seq
  ON apollo_audit_events(task_id, seq);
CREATE INDEX IF NOT EXISTS idx_apollo_audit_events_team_seq
  ON apollo_audit_events(team_id, seq);

CREATE TABLE IF NOT EXISTS decision_webhooks (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  -- HMAC signing key, stored like the rest of the local secrets: plaintext on
  -- the operator's own disk (the DB file and its WAL/SHM sidecars are
  -- tightened to 0600 on every open), never shipped back
  -- over HTTP and never logged. At-rest encryption would need a key-management
  -- story this local-first deployment does not have yet.
  secret TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  -- Rows seeded from ZEUS_DECISION_WEBHOOK_URL/_SECRET are re-upserted on every
  -- boot that still declares them; rows an operator created over the API are
  -- never touched by boot.
  seeded_from_env INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

interface Migration {
  id: string;
  up: (db: DatabaseSync) => void;
}

function columnExists(db: DatabaseSync, table: string, column: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.some((c) => c.name === column);
}

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, ddl: string): void {
  if (!columnExists(db, table, column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

/**
 * Incremental migrations applied after the baseline. Each runs at most once;
 * every statement is idempotent so re-running on a partially upgraded database
 * is safe.
 */
const INCREMENTAL_MIGRATIONS: Migration[] = [
  {
    id: MIGRATION_0002_ORG_TASK_EXECUTION,
    up: (db) => {
      addColumnIfMissing(db, 'org_tasks', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'org_tasks', 'failed_kind', 'TEXT');
      addColumnIfMissing(db, 'org_tasks', 'progress_json', 'TEXT');
      addColumnIfMissing(db, 'org_tasks', 'next_attempt_at', 'TEXT');
      addColumnIfMissing(db, 'org_tasks', 'deadline_at', 'TEXT');
      addColumnIfMissing(db, 'org_tasks', 'idempotency_key', 'TEXT');
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_org_tasks_idempotency
        ON org_tasks(organization_id, idempotency_key);`);
    },
  },
  {
    id: MIGRATION_0003_ORG_TASK_ACTIONS,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS org_task_actions (
        task_id TEXT NOT NULL,
        action_key TEXT NOT NULL,
        result_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (task_id, action_key),
        FOREIGN KEY (task_id) REFERENCES org_tasks(id)
      );`);
    },
  },
  {
    id: MIGRATION_0004_POSITION_CREDENTIALS,
    up: (db) => {
      // P3-07b: fresh DBs no longer create `positions`; skip the legacy column.
      const hasPositions = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='positions'")
        .get();
      if (!hasPositions) return;
      addColumnIfMissing(
        db,
        'positions',
        'credential_refs_json',
        `TEXT NOT NULL DEFAULT '[]'`,
      );
    },
  },
  {
    id: MIGRATION_0005_DECISION_WEBHOOKS,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS decision_webhooks (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        secret TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        seeded_from_env INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`);
    },
  },
  {
    // F1.1/F1.2/F4.1 additions that were missing from the durable store: an
    // org's concurrencyLimit and a task's per-task workspace + outcome. Without
    // these columns SQLite silently dropped them and every worker fell back to
    // the default limit of 2.
    id: MIGRATION_0006_ORG_FIELD_GAPS,
    up: (db) => {
      addColumnIfMissing(db, 'organizations', 'concurrency_limit', 'INTEGER');
      addColumnIfMissing(db, 'org_tasks', 'workspace_path', 'TEXT');
      addColumnIfMissing(db, 'org_tasks', 'outcome_json', 'TEXT');
    },
  },
  {
    // F4.2: rule-derived SOP experience candidates. Inert until a human
    // promotes one; the unique key keeps a replayed settlement from
    // duplicating candidates for the same rule.
    id: MIGRATION_0007_ORG_EXPERIENCE,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS sop_experience_candidates (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        skill_id TEXT,
        rule_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        detail TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        promoted_at TEXT,
        UNIQUE (task_id, rule_id)
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_sop_candidates_org
        ON sop_experience_candidates(organization_id, status);`);
    },
  },
  {
    // F5.1: goal registration. Deliberately flat: id/org/title/period/status
    // plus an optional project binding — no OKR hierarchy.
    id: MIGRATION_0008_ORG_GOALS,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS org_goals (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        title TEXT NOT NULL,
        period TEXT NOT NULL,
        status TEXT NOT NULL,
        project_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_org_goals_org
        ON org_goals(organization_id, status);`);
    },
  },
  {
    // F5.2: attach the UTC trigger and a one-task template to a goal.
    id: MIGRATION_0009_ORG_GOAL_SCHEDULES,
    up: (db) => {
      // C-7: bare ALTER TABLE ADD COLUMN is not re-runnable — a second run after
      // one column landed throws on the duplicate. Guard each column so a
      // partially applied migration is safely idempotent, like 0010.
      addColumnIfMissing(db, 'org_goals', 'schedule_json', 'TEXT');
      addColumnIfMissing(db, 'org_goals', 'task_template_json', 'TEXT');
    },
  },
  {
    // F5.3: a goal may reference a built-in template, and a task may declare
    // dependencies on earlier tasks. `addColumnIfMissing` keeps a retried
    // migration idempotent if one ALTER succeeded before another failed.
    id: MIGRATION_0010_ORG_GOAL_TEMPLATES,
    up: (db) => {
      addColumnIfMissing(db, 'org_goals', 'template_ref', 'TEXT');
      addColumnIfMissing(db, 'org_tasks', 'depends_on_json', 'TEXT');
    },
  },
  {
    // Apollo execution arm: durable run evidence and the usage/cost figures a
    // budget is checked against. Deliberately no foreign key to org_tasks: the
    // evidence is an append-only record of what a runtime did and must outlive
    // the task row it was produced for.
    id: MIGRATION_0011_APOLLO_RUN_EVIDENCE,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS apollo_runs (
        id TEXT PRIMARY KEY NOT NULL,
        org_task_id TEXT NOT NULL,
        runtime_id TEXT NOT NULL DEFAULT '',
        role_id TEXT,
        status TEXT NOT NULL,
        command TEXT NOT NULL DEFAULT '',
        runtime_version TEXT,
        input_tokens INTEGER,
        output_tokens INTEGER,
        cost_usd REAL,
        artifacts_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_apollo_runs_org_task
        ON apollo_runs(org_task_id, created_at);`);
      db.exec(`CREATE TABLE IF NOT EXISTS apollo_run_events (
        id TEXT PRIMARY KEY NOT NULL,
        run_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        at TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES apollo_runs(id)
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_apollo_run_events_run_seq
        ON apollo_run_events(run_id, seq);`);
    },
  },
  {
    // Role ↔ Position mapping: apollo's per-role `CostBudget` becomes a position
    // column so the apollo arm's budget resolver has a durable source. NULL
    // means no budget configured — nothing is refused.
    id: MIGRATION_0012_POSITION_BUDGET,
    up: (db) => {
      // P3-07b: fresh DBs no longer create `positions`; skip the legacy column.
      const hasPositions = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='positions'")
        .get();
      if (hasPositions) addColumnIfMissing(db, 'positions', 'budget_json', 'TEXT');
    },
  },
  {
    // F1.2 workspace isolation was written to the task contract and the HTTP
    // input but never persisted, so a durable (SQLite) deployment dropped it at
    // create time and every apollo run failed closed on the missing worktree.
    id: MIGRATION_0013_ORG_TASK_WORKSPACE,
    up: (db) => {
      addColumnIfMissing(db, 'org_tasks', 'workspace_base_repo', 'TEXT');
      addColumnIfMissing(db, 'org_tasks', 'workspace_base_ref', 'TEXT');
      addColumnIfMissing(db, 'org_tasks', 'workspace_policy', 'TEXT');
    },
  },
  {
    // apollo's project board returns as zeus's own delivery face: cards keep
    // their six delivery states, and each card links to the org task that ran
    // it. The table carries no FK to org_tasks — the card must outlive a run.
    id: MIGRATION_0014_BOARD_TASKS,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS board_tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT,
        status TEXT NOT NULL,
        assignee_json TEXT,
        origin_json TEXT,
        acceptance TEXT,
        repo TEXT,
        evidence TEXT,
        depends_on_json TEXT NOT NULL DEFAULT '[]',
        execution_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      db.exec('CREATE INDEX IF NOT EXISTS idx_board_tasks_status ON board_tasks(status)');
    },
  },
  {
    // apollo kernel audit log: append-only, store-wide sequence. Kept separate
    // from zeus's signed decision audit chain because it records control-plane
    // lifecycle (task/run/role/team/budget), not policy approvals.
    id: MIGRATION_0015_APOLLO_TASK_AUDIT,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS apollo_audit_events (
        id TEXT PRIMARY KEY NOT NULL,
        seq INTEGER NOT NULL,
        task_id TEXT NOT NULL DEFAULT '',
        team_id TEXT NOT NULL DEFAULT '',
        actor TEXT NOT NULL DEFAULT 'operator',
        type TEXT NOT NULL,
        data_json TEXT NOT NULL DEFAULT '{}',
        at TEXT NOT NULL
      )`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_apollo_audit_events_task_seq
        ON apollo_audit_events(task_id, seq)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_apollo_audit_events_team_seq
        ON apollo_audit_events(team_id, seq)`);
    },
  },
  {
    // T0-M3: `reviewRequired` was in the task contract and the HTTP input but
    // never persisted, so durable mode dropped it at create time and a board run
    // asking for a human gate settled straight to `done`. The column carries the
    // intent; the settlement branch already honours it in memory.
    id: MIGRATION_0017_ORG_TASK_REVIEW_REQUIRED,
    up: (db) => {
      addColumnIfMissing(db, 'org_tasks', 'review_required', 'INTEGER');
    },
  },
  {
    // Apollo pipeline handoff receipts: what one step delivered to the next.
    // No FK to apollo_runs or org_tasks; a receipt is evidence and must outlive
    // the rows it describes. The pipeline producer lands with B03.
    id: MIGRATION_0016_APOLLO_RUN_HANDOFFS,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS apollo_run_handoffs (
        id TEXT PRIMARY KEY NOT NULL,
        task_id TEXT NOT NULL,
        team_id TEXT,
        from_step_id TEXT NOT NULL,
        to_step_id TEXT NOT NULL,
        from_run_id TEXT NOT NULL,
        to_run_id TEXT NOT NULL,
        from_role_id TEXT,
        to_role_id TEXT,
        from_commit_sha TEXT NOT NULL,
        artifacts_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL
      )`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_apollo_run_handoffs_task
        ON apollo_run_handoffs(task_id, created_at)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_apollo_run_handoffs_to_run
        ON apollo_run_handoffs(to_run_id)`);
    },
  },
  {
    // Card ids are references used by idempotency keys and human evidence. They
    // must never be reused after deletion; keep a durable monotonic counter.
    id: MIGRATION_0018_BOARD_TASK_SEQUENCE,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS board_task_sequence (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        value INTEGER NOT NULL
      )`);
      db.exec(`INSERT OR IGNORE INTO board_task_sequence (id, value)
        SELECT 1, COALESCE(MAX(CAST(substr(id, 3) AS INTEGER)), 0)
        FROM board_tasks
        WHERE id GLOB 'b-[0-9]*'`);
    },
  },
  {
    // A card can name the repo it should run in; the run dialog and the run
    // API both fall back to it, so it has to survive a restart.
    id: MIGRATION_0019_BOARD_TASK_REPO,
    up: (db) => {
      addColumnIfMissing(db, 'board_tasks', 'repo', 'TEXT');
    },
  },
  {
    // org → team → employee model (design-org-model.md §3). The roster tables
    // are new; the column adds carry the org/employee scope onto legacy tables.
    // Idempotent: a fresh DB already has everything from SCHEMA_SQL, so each
    // statement no-ops there.
    id: MIGRATION_0020_ORG_EMPLOYEE_MODEL,
    up: (db) => {
      addColumnIfMissing(db, 'organizations', 'code', 'TEXT');
      addColumnIfMissing(db, 'organizations', 'employee_seq', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'org_tasks', 'employee_id', 'TEXT');
      addColumnIfMissing(db, 'board_tasks', 'organization_id', 'TEXT');
      db.exec(`CREATE TABLE IF NOT EXISTS teams (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        name TEXT NOT NULL,
        name_norm TEXT NOT NULL,
        description TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (organization_id) REFERENCES organizations(id)
      );`);
      db.exec(`CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        team_id TEXT,
        staff_id TEXT NOT NULL,
        name TEXT NOT NULL,
        name_norm TEXT NOT NULL,
        type TEXT NOT NULL,
        authority_json TEXT NOT NULL DEFAULT '{}',
        report_to TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (organization_id) REFERENCES organizations(id),
        FOREIGN KEY (team_id) REFERENCES teams(id),
        FOREIGN KEY (report_to) REFERENCES employees(id)
      );`);
      db.exec(`CREATE TABLE IF NOT EXISTS employee_profiles (
        employee_id TEXT PRIMARY KEY,
        role TEXT,
        skills_json TEXT NOT NULL DEFAULT '[]',
        runtime_id TEXT,
        system_prompt TEXT,
        model TEXT,
        temperature REAL,
        max_tokens INTEGER,
        allowed_tools_json TEXT,
        blocked_tools_json TEXT,
        budget_json TEXT,
        concurrency INTEGER NOT NULL DEFAULT 2,
        contact_json TEXT,
        bio TEXT,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (employee_id) REFERENCES employees(id)
      );`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_org_name ON teams(organization_id, name_norm);`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_org_staff ON employees(organization_id, staff_id);`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_org_name ON employees(organization_id, name_norm);`);
    },
  },
  {
    // Org codes prefix staffIds, so a duplicate code would let two orgs mint
    // the same staffId. Enforce the service-level rule at the database too.
    id: MIGRATION_0021_ORG_CODE_UNIQUE,
    up: (db) => {
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_organizations_code
        ON organizations(code) WHERE code IS NOT NULL;`);
    },
  },
  {
    // Employee skill catalogue (design-org-model-phase3 §3): a discovered,
    // validated SKILL.md mirrors its spec here so employee_profiles.skills_json
    // can reference a stable skill id and execution resolves the id to its
    // Instructions. Idempotent: a fresh DB already has it from SCHEMA_SQL.
    id: MIGRATION_0022_SKILL_REGISTRY,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS skill_registry (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        version TEXT NOT NULL DEFAULT '0.1.0',
        tags_json TEXT NOT NULL DEFAULT '[]',
        source_dir TEXT NOT NULL,
        content_sha TEXT NOT NULL,
        instructions TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        discovered_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`);
    },
  },
  {
    // Employee credential surface (design-org-model-phase3 P3-07 precondition):
    // an agent profile may carry credential refs so the employee path is
    // equivalent to the legacy position path. Additive column only.
    id: MIGRATION_0023_EMPLOYEE_CREDENTIALS,
    up: (db) => {
      addColumnIfMissing(db, 'employee_profiles', 'credential_refs_json', 'TEXT');
    },
  },
  {
    // P3-05: archive legacy `positionId` tasks read-only ahead of the P3-07
    // drop. The column is additive and the mark is idempotent (re-running it
    // only re-marks rows that already hold a legacy position reference, never
    // an employee task). Archived rows stay openable by id but are filtered
    // out of the active list and refused by resume/cancel.
    id: MIGRATION_0024_ORG_TASKS_ARCHIVE,
    up: (db) => {
      addColumnIfMissing(db, 'org_tasks', 'archived', 'INTEGER NOT NULL DEFAULT 0');
      // `position_id` is dropped by 0026 and absent from a fresh SCHEMA_SQL, so
      // only archive when the legacy column still exists.
      const cols = db.prepare('PRAGMA table_info(org_tasks)').all() as { name: string }[];
      if (cols.some((c) => c.name === 'position_id')) {
        db.prepare('UPDATE org_tasks SET archived = 1 WHERE position_id IS NOT NULL').run();
      }
    },
  },
  {
    // P3-07b 前置①：before the `positions` table is dropped, snapshot each
    // archived task's legacy position runtime (agent_id) into its payload so the
    // archive keeps tracing which runtime the card used to run on. Idempotent:
    // json_set overwrites the same key with the same value on a re-run. Only
    // archived rows with a still-resolvable position are touched.
    id: MIGRATION_0025_SNAPSHOT_POSITION_RUNTIME,
    up: (db) => {
      // A fresh DB no longer carries `positions` or `position_id` (dropped in
      // 0026 / absent from SCHEMA_SQL); there is nothing to snapshot, so skip.
      const hasPositions = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='positions'")
        .get();
      if (!hasPositions) return;
      const cols = db.prepare('PRAGMA table_info(org_tasks)').all() as { name: string }[];
      if (!cols.some((c) => c.name === 'position_id')) return;
      db.prepare(`
        UPDATE org_tasks
        SET payload_json = json_set(
          payload_json,
          '$.legacyPositionRuntime',
          (SELECT p.agent_id FROM positions p WHERE p.id = org_tasks.position_id)
        )
        WHERE archived = 1
          AND position_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM positions p WHERE p.id = org_tasks.position_id AND p.agent_id IS NOT NULL
          )
      `).run();
    },
  },
  {
    // P3-07b: drop the legacy position/department schema now that dispatch runs
    // on employees and 0025 snapshotted the archive's runtime. `position_id` is
    // absent from a fresh SCHEMA_SQL, so guard the column drop on presence.
    id: MIGRATION_0026_DROP_POSITION_SCHEMA,
    up: (db) => {
      db.exec('DROP TABLE IF EXISTS positions;');
      db.exec('DROP TABLE IF EXISTS departments;');
      const cols = db.prepare('PRAGMA table_info(org_tasks)').all() as { name: string }[];
      if (cols.some((c) => c.name === 'position_id')) {
        db.exec('ALTER TABLE org_tasks DROP COLUMN position_id;');
      }
    },
  },
  {
    // Operator-defined recurring prompts: a saved instruction plus a local-time
    // trigger. Each due window creates a board card and runs it through the
    // same dispatch path as a hand-made card, so the output is reviewable.
    id: MIGRATION_0027_SCHEDULED_PROMPTS,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS scheduled_prompts (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL,
        name TEXT NOT NULL,
        prompt TEXT NOT NULL,
        assignee TEXT NOT NULL,
        repo TEXT,
        hour_local INTEGER NOT NULL,
        minute_local INTEGER NOT NULL,
        timezone TEXT NOT NULL,
        weekdays_json TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        last_fired_key TEXT,
        last_fired_at TEXT,
        last_card_id TEXT,
        last_error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_scheduled_prompts_enabled
        ON scheduled_prompts(enabled, hour_local, minute_local);`);
    },
  },
  {
    // One row per fire, scheduled or manual. The card id is the result; the row
    // is what gives a prompt a history instead of just a "last run" pointer.
    id: MIGRATION_0028_SCHEDULED_PROMPT_RUNS,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS scheduled_prompt_runs (
        id TEXT PRIMARY KEY,
        prompt_id TEXT NOT NULL,
        fired_at TEXT NOT NULL,
        window_key TEXT,
        card_id TEXT,
        error TEXT,
        trigger TEXT NOT NULL
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_scheduled_prompt_runs_prompt
        ON scheduled_prompt_runs(prompt_id, fired_at DESC);`);
    },
  },
  {
    id: MIGRATION_0029_SCHEDULED_PROMPT_OUTPUT,
    up: (db) => {
      // Scheduled runs now produce their own text instead of a board card, so
      // the prompt names the runtime that answers it and each run keeps the
      // answer plus how long the runtime took.
      addColumnIfMissing(db, 'scheduled_prompts', 'runtime', 'TEXT');
      addColumnIfMissing(db, 'scheduled_prompt_runs', 'output', 'TEXT');
      addColumnIfMissing(db, 'scheduled_prompt_runs', 'runtime', 'TEXT');
      addColumnIfMissing(db, 'scheduled_prompt_runs', 'duration_ms', 'INTEGER');
    },
  },
  {
    id: MIGRATION_0030_SCHEDULED_PROMPT_FAILURE_KIND,
    up: (db) => {
      // A failed run used to keep one string, so "throttled, wait an hour" and
      // "CLI logged out, log in once" were indistinguishable. The kind is the
      // part the reader acts on; the message stays as the evidence.
      addColumnIfMissing(db, 'scheduled_prompt_runs', 'failure_kind', 'TEXT');
    },
  },
  {
    id: MIGRATION_0031_CHAT,
    up: (db) => {
      // T0-M9a: the office's direct-message face. One row per conversation
      // window (employee + runtime), one row per turn message. `runtime` and
      // `duration_ms` mirror the scheduled-prompt run columns so the reader can
      // tell which harness answered (and after a fallback, which one really did).
      db.exec(`CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        employee_id TEXT NOT NULL,
        organization_id TEXT,
        runtime_id TEXT,
        title TEXT,
        harness_session_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_conversations_employee
        ON conversations(employee_id, updated_at DESC);`);
      db.exec(`CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        runtime TEXT,
        duration_ms INTEGER,
        failure_kind TEXT,
        created_at TEXT NOT NULL
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_messages_conversation
        ON messages(conversation_id, created_at);`);
    },
  },
  {
    id: MIGRATION_0032_BOARD_TASK_COMMENTS,
    up: (db) => {
      // T0-M9e: a board card's own thread. Humans and agent employees write
      // into the same table; `author_kind` records which, nothing more.
      db.exec(`CREATE TABLE IF NOT EXISTS board_task_comments (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        author_kind TEXT NOT NULL,
        author_id TEXT NOT NULL,
        author_name TEXT NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_board_task_comments_task
        ON board_task_comments(task_id, created_at);`);
    },
  },
  {
    id: MIGRATION_0033_SCHEDULED_PROMPT_GROUP_TAGS_HOLIDAYS,
    up: (db) => {
      // P4-05 ③⑤: group + tags make a long list findable, and skip_holidays
      // opts a prompt into the China statutory calendar (holidays skipped,
      // makeup workdays counted).
      addColumnIfMissing(db, 'scheduled_prompts', 'group_name', 'TEXT');
      addColumnIfMissing(db, 'scheduled_prompts', 'tags_json', 'TEXT');
      addColumnIfMissing(db, 'scheduled_prompts', 'skip_holidays', 'INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    id: MIGRATION_0034_CHAT_REQUESTED_RUNTIME,
    up: (db) => {
      // Chat fallback may answer on a different harness than the conversation's
      // selected runtime. Keep both sides so a waiting-state report can be
      // reconciled with the persisted agent message after throttling.
      addColumnIfMissing(db, 'messages', 'requested_runtime', 'TEXT');
    },
  },
  {
    id: MIGRATION_0035_CHAT_TURNS,
    up: (db) => {
      // T0-M10a a2: the four-tier chat model (session generation → turn →
      // attempt → event) plus the snapshot fields that let a resumed session
      // keep the profile it started with. `messages` gains turn_id/attempt/
      // status so a rendered row ties back to its turn and attempt.
      //
      // FKs carry the natural parent links but deliberately skip the two
      // nullable cross-references (chat_turns.current_attempt_id and
      // chat_turn_attempts.agent_message_id) to avoid a cycle; the service
      // layer owns those.
      db.exec(`CREATE TABLE IF NOT EXISTS chat_turns (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id),
        employee_id TEXT NOT NULL,
        requested_runtime TEXT,
        runtime TEXT,
        status TEXT NOT NULL,
        attempt_count INTEGER NOT NULL DEFAULT 0,
        current_attempt_id TEXT,
        client_request_id TEXT,
        started_at TEXT,
        ended_at TEXT,
        duration_ms INTEGER,
        failure_kind TEXT,
        cancel_requested INTEGER NOT NULL DEFAULT 0,
        skill_ids_json TEXT
      );`);
      db.exec(`CREATE TABLE IF NOT EXISTS chat_session_generations (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id),
        runtime TEXT,
        cwd TEXT,
        acp_session_id TEXT,
        kind TEXT NOT NULL,
        closed_reason TEXT,
        profile_snapshot_json TEXT,
        system_prompt_hash TEXT,
        created_at TEXT NOT NULL,
        closed_at TEXT
      );`);
      db.exec(`CREATE TABLE IF NOT EXISTS chat_turn_attempts (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL REFERENCES chat_turns(id),
        attempt INTEGER NOT NULL,
        agent_message_id TEXT,
        runtime TEXT,
        requested_runtime TEXT,
        cwd TEXT,
        generation_id TEXT REFERENCES chat_session_generations(id),
        acp_session_id TEXT,
        close_reason TEXT,
        started_at TEXT,
        ended_at TEXT,
        duration_ms INTEGER,
        failure_kind TEXT
      );`);
      db.exec(`CREATE TABLE IF NOT EXISTS chat_events (
        id TEXT PRIMARY KEY,
        turn_id TEXT REFERENCES chat_turns(id),
        attempt_id TEXT REFERENCES chat_turn_attempts(id),
        conversation_id TEXT NOT NULL REFERENCES conversations(id),
        kind TEXT NOT NULL,
        status TEXT,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        answered_at TEXT
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_turns_conversation
        ON chat_turns(conversation_id, started_at);`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_turns_client_request
        ON chat_turns(conversation_id, client_request_id)
        WHERE client_request_id IS NOT NULL;`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_turn_attempts_turn
        ON chat_turn_attempts(turn_id, attempt);`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_session_generations_conversation
        ON chat_session_generations(conversation_id, created_at);`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_events_turn
        ON chat_events(turn_id, created_at);`);
      addColumnIfMissing(db, 'messages', 'turn_id', 'TEXT REFERENCES chat_turns(id)');
      addColumnIfMissing(db, 'messages', 'attempt', 'INTEGER');
      addColumnIfMissing(db, 'messages', 'status', 'TEXT');
      db.exec(`CREATE INDEX IF NOT EXISTS idx_messages_turn ON messages(turn_id);`);
      // Historical rows predate the turn model: drop any left orphaned by a
      // pre-0035 conversation delete, then mark the survivors complete with
      // turn_id/attempt left empty.
      db.prepare(`DELETE FROM messages WHERE conversation_id NOT IN (SELECT id FROM conversations)`).run();
      db.prepare(`UPDATE messages SET status = 'complete' WHERE status IS NULL`).run();
    },
  },
  {
    id: MIGRATION_0036_CHAT_WORKSPACE,
    up: (db) => {
      // T0-M10c: workspace binding + permission mode per conversation. Defaults
      // keep every existing conversation on the private temp workspace and the
      // ask-before-running permission mode (design §2.5.2.4).
      addColumnIfMissing(db, 'conversations', 'workspace_kind', "TEXT NOT NULL DEFAULT 'private'");
      addColumnIfMissing(db, 'conversations', 'workspace_dir', 'TEXT');
      addColumnIfMissing(db, 'conversations', 'workspace_label', 'TEXT');
      addColumnIfMissing(db, 'conversations', 'permission_mode', "TEXT NOT NULL DEFAULT 'ask'");
    },
  },
  {
    // MCP board second batch: clientRef is an optional caller-supplied
    // idempotency key for card creation, unique per organization. Legacy cards
    // keep NULL; SQLite treats NULL as distinct in the partial unique index.
    id: MIGRATION_0037_BOARD_TASK_CLIENT_REF,
    up: (db) => {
      addColumnIfMissing(db, 'board_tasks', 'client_ref', 'TEXT');
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_board_tasks_client_ref
        ON board_tasks(COALESCE(organization_id, ''), client_ref)
        WHERE client_ref IS NOT NULL;`);
    },
  },
  {
    // Chat event retention trims the oldest rows per conversation on append;
    // this index keeps the count and the trim from scanning the whole table.
    id: MIGRATION_0038_CHAT_EVENTS_CONVERSATION_INDEX,
    up: (db) => {
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_events_conversation
        ON chat_events(conversation_id, created_at);`);
    },
  },
  {
    // Trigger model v2: a prompt is woken either by the wall clock
    // (`trigger_kind='schedule'`, the v1 behaviour) or by a domain event
    // (`trigger_kind='event'` + `event_name`). Existing rows stay 'schedule',
    // so nothing changes for them and no backfill is needed.
    id: MIGRATION_0039_SCHEDULED_PROMPT_TRIGGERS,
    up: (db) => {
      addColumnIfMissing(db, 'scheduled_prompts', 'trigger_kind', "TEXT NOT NULL DEFAULT 'schedule'");
      addColumnIfMissing(db, 'scheduled_prompts', 'event_name', 'TEXT');
    },
  },
  {
    // Run lifecycle: a run row is written when the fire starts, so the
    // operator can see that something is happening instead of staring at an
    // empty history until the runtime answers. `status` is 'running' while
    // the runtime works and 'done'/'failed' after it settles; old rows are
    // finished runs, so they default to 'done'. `running_since` marks the
    // prompt whose fire is in flight, so the list can say "running" too.
    id: MIGRATION_0040_SCHEDULED_RUN_LIFECYCLE,
    up: (db) => {
      addColumnIfMissing(db, 'scheduled_prompt_runs', 'status', "TEXT NOT NULL DEFAULT 'done'");
      addColumnIfMissing(db, 'scheduled_prompts', 'running_since', 'TEXT');
    },
  },
  {
    // Inbound webhook idempotency: one prompt may keep at most one run for a
    // given Idempotency-Key. The partial unique index is the concurrency backstop
    // behind the application-level lookup; non-webhook runs are untouched.
    id: MIGRATION_0041_SCHEDULED_WEBHOOK_IDEMPOTENCY,
    up: (db) => {
      db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_prompt_runs_webhook_key
         ON scheduled_prompt_runs(prompt_id, window_key)
         WHERE trigger = 'webhook' AND window_key IS NOT NULL`,
      );
    },
  },
  {
    // 6.3 / P4-36: durable event delivery queue. Cross-restart dedupe comes from
    // UNIQUE(prompt_id, event_key) (run window_key is only unique for webhooks).
    id: MIGRATION_0042_SCHEDULED_EVENT_QUEUE,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS scheduled_event_deliveries (
        id TEXT PRIMARY KEY,
        prompt_id TEXT NOT NULL REFERENCES scheduled_prompts(id) ON DELETE CASCADE,
        event_key TEXT NOT NULL,
        event_name TEXT NOT NULL,
        event_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        not_before TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        enqueued_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        settled_at TEXT,
        last_error TEXT,
        UNIQUE (prompt_id, event_key)
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_scheduled_event_deliveries_due
        ON scheduled_event_deliveries(status, not_before, enqueued_at);`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_scheduled_event_deliveries_prompt
        ON scheduled_event_deliveries(prompt_id, status);`);
    },
  },
  {
    // 6.7 / P4-40: monthly schedules — day of month 1..31. NULL keeps the
    // existing daily / weekday rule.
    id: MIGRATION_0043_SCHEDULED_PROMPT_DAY_OF_MONTH,
    up: (db) => {
      addColumnIfMissing(db, 'scheduled_prompts', 'day_of_month', 'INTEGER');
    },
  },
  {
    // 6.8 / P4-41: interval schedules — every N minutes on the local grid.
    // NULL keeps the wall-clock / monthly rules.
    id: MIGRATION_0044_SCHEDULED_PROMPT_INTERVAL,
    up: (db) => {
      addColumnIfMissing(db, 'scheduled_prompts', 'interval_minutes', 'INTEGER');
    },
  },
  {
    // 6.9 / P4-42: 5-field cron expression evaluated on the local wall clock.
    id: MIGRATION_0045_SCHEDULED_PROMPT_CRON,
    up: (db) => {
      addColumnIfMissing(db, 'scheduled_prompts', 'cron_expression', 'TEXT');
    },
  },
  {
    // Chat V2 M1: local principals, server-side sessions, human employee
    // bindings, conversation membership and Human DM delivery/read state.
    // Existing conversations/messages remain Agent DM and keep their role.
    id: MIGRATION_0046_CHAT_IDENTITY_HUMAN_DM,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS chat_principals (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_single_local_owner
        ON chat_principals(kind) WHERE kind = 'local_owner';`);
      db.exec(`CREATE TABLE IF NOT EXISTS chat_sessions (
        id_hash TEXT PRIMARY KEY,
        principal_id TEXT NOT NULL REFERENCES chat_principals(id),
        csrf_hash TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT,
        created_at TEXT NOT NULL
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_sessions_principal
        ON chat_sessions(principal_id, expires_at);`);
      db.exec(`CREATE TABLE IF NOT EXISTS chat_principal_employees (
        principal_id TEXT NOT NULL REFERENCES chat_principals(id),
        employee_id TEXT NOT NULL,
        organization_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        revoked_at TEXT,
        PRIMARY KEY (principal_id, employee_id)
      );`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_employee_active_binding
        ON chat_principal_employees(employee_id) WHERE revoked_at IS NULL;`);
      db.exec(`CREATE TABLE IF NOT EXISTS chat_conversation_members (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        principal_id TEXT NOT NULL REFERENCES chat_principals(id),
        employee_id TEXT NOT NULL,
        role TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'active',
        last_read_seq INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, principal_id)
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_members_principal
        ON chat_conversation_members(principal_id, state);`);
      db.exec(`CREATE TABLE IF NOT EXISTS chat_message_deliveries (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        principal_id TEXT NOT NULL REFERENCES chat_principals(id),
        delivered_at TEXT NOT NULL,
        read_at TEXT,
        PRIMARY KEY (message_id, principal_id)
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_deliveries_inbox
        ON chat_message_deliveries(principal_id, read_at, delivered_at);`);
      addColumnIfMissing(db, 'conversations', 'kind', "TEXT NOT NULL DEFAULT 'agent_dm'");
      addColumnIfMissing(db, 'conversations', 'created_by_principal_id', 'TEXT REFERENCES chat_principals(id)');
      addColumnIfMissing(db, 'messages', 'seq', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'messages', 'sender_kind', 'TEXT');
      addColumnIfMissing(db, 'messages', 'sender_principal_id', 'TEXT REFERENCES chat_principals(id)');
      addColumnIfMissing(db, 'messages', 'sender_employee_id', 'TEXT');
      addColumnIfMissing(db, 'messages', 'client_message_id', 'TEXT');
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client_id
        ON messages(conversation_id, client_message_id) WHERE client_message_id IS NOT NULL;`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_messages_conversation_seq
        ON messages(conversation_id, seq);`);
      db.prepare(`UPDATE messages SET seq = (
        SELECT COUNT(*) FROM messages earlier
        WHERE earlier.conversation_id = messages.conversation_id
          AND (earlier.created_at < messages.created_at
            OR (earlier.created_at = messages.created_at AND earlier.rowid <= messages.rowid))
      ) WHERE seq = 0`).run();
      db.prepare(`UPDATE messages SET sender_kind = CASE role
        WHEN 'user' THEN 'operator' WHEN 'agent' THEN 'agent' ELSE 'system' END
        WHERE sender_kind IS NULL`).run();
      db.prepare(`UPDATE messages SET sender_employee_id = (
        SELECT employee_id FROM conversations c WHERE c.id = messages.conversation_id
      ) WHERE role = 'agent' AND sender_employee_id IS NULL`).run();
    },
  },
  {
    // Chat V2 M2: task groups add agent participants, participation policies,
    // and a single primary Board/OrgTask anchor per group.
    id: MIGRATION_0047_CHAT_TASK_GROUP,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS chat_conversation_links (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        object_id TEXT NOT NULL,
        role TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, kind, object_id, role)
      );`);
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_primary_task_anchor
        ON chat_conversation_links(kind, object_id) WHERE role = 'primary';`);
      db.exec(`CREATE TABLE IF NOT EXISTS chat_conversation_members_0047 (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        principal_id TEXT REFERENCES chat_principals(id),
        employee_id TEXT NOT NULL,
        role TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'active',
        policy TEXT,
        last_read_seq INTEGER NOT NULL DEFAULT 0,
        joined_at TEXT NOT NULL,
        PRIMARY KEY (conversation_id, employee_id)
      );`);
      db.exec(`INSERT INTO chat_conversation_members_0047
        (conversation_id, principal_id, employee_id, role, state, policy, last_read_seq, joined_at)
        SELECT conversation_id, principal_id, employee_id, role, state, NULL, last_read_seq, joined_at
        FROM chat_conversation_members`);
      db.exec('DROP TABLE chat_conversation_members');
      db.exec('ALTER TABLE chat_conversation_members_0047 RENAME TO chat_conversation_members');
      db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_member_principal
        ON chat_conversation_members(conversation_id, principal_id) WHERE principal_id IS NOT NULL`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_members_principal
        ON chat_conversation_members(principal_id, state)`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_members_employee
        ON chat_conversation_members(conversation_id, employee_id, state)`);
    },
  },
  {
    // Chat V2 M2 CHAT-TG-02: reply pointers and deterministic mention targets.
    id: MIGRATION_0048_CHAT_REPLY_MENTIONS,
    up: (db) => {
      addColumnIfMissing(db, 'messages', 'reply_to_message_id', 'TEXT');
      db.exec(`CREATE TABLE IF NOT EXISTS chat_message_mentions (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        employee_id TEXT NOT NULL,
        principal_id TEXT,
        delivered_at TEXT,
        read_at TEXT,
        PRIMARY KEY (message_id, employee_id)
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_message_mentions_employee
        ON chat_message_mentions(employee_id, message_id);`);
    },
  },
  {
    // Chat V2 M2 CHAT-TG-03: record which message and policy triggered a turn.
    id: MIGRATION_0049_CHAT_TURN_TRIGGER,
    up: (db) => {
      const hasTurns = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_turns'").get());
      if (!hasTurns) return;
      addColumnIfMissing(db, 'chat_turns', 'trigger_message_id', 'TEXT');
      addColumnIfMissing(db, 'chat_turns', 'trigger_policy', 'TEXT');
    },
  },
  {
    // Chat V2 M2 CHAT-TG-05: persist context projection version + audit manifest per turn.
    id: MIGRATION_0050_CHAT_TURN_PROJECTION,
    up: (db) => {
      const hasTurns = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'chat_turns'").get());
      if (!hasTurns) return;
      addColumnIfMissing(db, 'chat_turns', 'projection_version', 'TEXT');
      addColumnIfMissing(db, 'chat_turns', 'projection_json', 'TEXT');
    },
  },
  {
    // Chat V2 M3 CHAT-UP-01: durable structured upgrade requests with source snapshots and idempotency.
    id: MIGRATION_0051_CHAT_UPGRADE_REQUESTS,
    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS chat_upgrade_requests (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        actor_principal_id TEXT NOT NULL,
        idempotency_key TEXT NOT NULL,
        rationale TEXT NOT NULL,
        message_ids_json TEXT NOT NULL,
        source_snapshot_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'requested',
        target_object_id TEXT,
        error_code TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(conversation_id, idempotency_key)
      );`);
      db.exec(`CREATE INDEX IF NOT EXISTS idx_chat_upgrades_conversation
        ON chat_upgrade_requests(conversation_id, created_at);`);
    },
  },
  {
    // Chat V2 M3 CHAT-UP-03: durable explicit chosen/rejected payload for decision upgrades.
    id: MIGRATION_0052_CHAT_UPGRADE_DECISION,
    up: (db) => {
      addColumnIfMissing(db, 'chat_upgrade_requests', 'decision_json', 'TEXT');
    },
  },
  {
    // Chat V2 M3 CHAT-UP-04: durable confirmation form for execution upgrades.
    id: MIGRATION_0053_CHAT_UPGRADE_EXECUTION,
    up: (db) => {
      addColumnIfMissing(db, 'chat_upgrade_requests', 'execution_json', 'TEXT');
    },
  },
];

function isRecorded(db: DatabaseSync, id: string): boolean {
  const row = db.prepare('SELECT id FROM schema_migrations WHERE id = ?').get(id) as
    | { id?: string }
    | undefined;
  return row?.id !== undefined;
}

function record(db: DatabaseSync, id: string, now: () => string): void {
  db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(id, now());
}

/**
 * Apply the schema and any pending incremental migrations. Returns true when
 * at least one migration was newly applied on this run. A migration is recorded
 * only after its `up` succeeds, so a failure leaves it unrecorded (fail-closed).
 */
export function migrate(db: DatabaseSync, now: () => string = () => new Date().toISOString()): boolean {
  db.exec(SCHEMA_SQL);
  let applied = false;
  if (!isRecorded(db, MIGRATION_ID)) {
    record(db, MIGRATION_ID, now);
    applied = true;
  }
  for (const migration of INCREMENTAL_MIGRATIONS) {
    if (isRecorded(db, migration.id)) continue;
    // C-7: run the migration body and its record inside one savepoint so a
    // failure anywhere in `up` leaves neither the partial DDL nor the record —
    // a retry sees a clean slate. SAVEPOINT, not a bare BEGIN, so this nests
    // under the migration script's existing BEGIN IMMEDIATE.
    withSavepoint(db, migration.id, () => {
      migration.up(db);
      record(db, migration.id, now);
    });
    applied = true;
  }
  return applied;
}

export function appliedMigrations(db: DatabaseSync): string[] {
  const rows = db.prepare('SELECT id FROM schema_migrations ORDER BY id').all() as {
    id: string;
  }[];
  return rows.map((r) => r.id);
}
