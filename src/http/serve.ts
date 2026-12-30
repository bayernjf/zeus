#!/usr/bin/env node
/**
 * Development process assembly for the Zeus HTTP face (H1).
 *
 *   ZEUS_PORT=8787 ZEUS_HOST=127.0.0.1 \
 *   ZEUS_INTERNAL_TOKEN=... \
 *   ZEUS_STATE_FILE=./data/runtime-state.json \
 *   ZEUS_RSK_KEY_ID=zeus-rsk-2026-09 ZEUS_RSK_KEY_FILE=./secrets/rsk-private.pem \
 *   node dist/http/serve.js
 *
 * Persistence (E5.3): when ZEUS_STATE_FILE is set the registry, oversight queue
 * and orchestrator idempotency tables are restored on boot and atomically saved
 * on graceful shutdown (SIGINT/SIGTERM). Without it the runtime stays in-memory.
 *
 * Production RSK: NODE_ENV=production refuses to boot without ZEUS_RSK_KEY or
 * ZEUS_RSK_KEY_FILE (generate a pair with `node scripts/gen-rsk-key.mjs`). The
 * public half is published on the public face at GET /api/roster/keys; key
 * storage and rotation remain a deployment-slice concern tracked by deferred #7
 * (runbook: design-handshake-signing §5.4). Without
 * a key in other environments an ephemeral in-memory key is generated (dev only
 * — restarts invalidate every signature, and with it the published key).
 */
import { createRequire } from 'node:module';
import { createHmac } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  bootRuntime,
  concurrencyBootOptions,
  costBootOptions,
  RuntimeBootError,
  resolveAuditConfig,
  resolveConcurrencyConfig,
  resolveCostConfig,
  resolveDecisionConfigWithHub,
  resolveDataDomainConfig,
  resolveExecutorSeedsConfig,
} from '../state/boot.js';
import { runtimeStats } from '../state/stats.js';
import { createDecisionTraceSink } from '../observability/decision-trace-sink.js';
import { createDecisionTraceBuffer } from '../observability/trace.js';
import { OtlpTraceExporter } from '../observability/exporter.js';
import { JsonlEvalRunsStore } from '../evals/runs-store.js';
import { parseRetentionMode } from '../state/archive.js';
import { loadRskSigner, RskConfigError } from './rsk.js';
import { DataDomainError } from '../dataDomain/types.js';
import { ChatLatencyRecorder } from '../core/org/chat-metrics.js';
import { startServer } from './server.js';
import { HubAuth } from './hub-auth.js';
import { createLogger, redactText } from '../util/logger.js';
import {
  DecisionAuditChain,
  DecisionService,
  MemoryDecisionStore,
  OrgService,
  TaskWorker,
  CronOrgScheduler,
  resolveOrgSchedulerIntervalMs,
  resolveOrgTaskDeadlineMs,
  AgentWorldClient,
  AgentWorldToolInvoker,
  AgentWorldOrgTaskExecutor,
  AgentDevClient,
  AgentDevToolInvoker,
  AgentDevOrgTaskExecutor,
  TemplateOrgTaskExecutor,
  RoutingOrgTaskExecutor,
  RoutingToolInvoker,
  ApolloOrgTaskExecutor,
  ApolloToolInvoker,
  ChatOrgTaskExecutor,
  SqliteApolloRunStore,
  SqliteApolloHandoffStore,
  SqliteKernelAuditStore,
  TaskLifecycleService,
  RoleStore,
  RosterService,
  TeamStore,
  ProfileStore,
  hostSpawn,
  ExecutorError,
  createLocalSecretBackend,
  type ApolloRunStore,
  type OrgTaskExecutor,
  type ToolInvoker,
} from '../core/index.js';
import { MemoryPolicyStore } from '../core/grading/policy-loader.js';
import { MeetingStore } from '../meeting/store.js';
import { DEFAULT_POLICY_V1 } from '../core/grading/default-policy.js';
import {
  openSqlite,
  migrate,
  SqlitePolicyStore,
  SqliteDecisionStore,
  SqliteOrgStore,
  SqliteExperienceStore,
  SqliteActionStore,
  SqliteDecisionWebhookStore,
  SqliteBoardStore,
  SqliteRosterStore,
  SqliteSkillCatalogStore,
  ENV_SEED_WEBHOOK_ID,
} from '../core/persistence/index.js';
import { BoardService } from '../board/service.js';
import type { BoardStatusChange } from '../board/service.js';
import { syncBoardTask } from '../board/exec.js';
import { MemoryBoardStore } from '../board/store.js';
import type { OrgStore } from '../core/org/store.js';
import { createAuditGate } from '../core/org/audit-gate.js';
import { syncSkillCatalog } from '../core/org/skill-catalog.js';
import { runtimeRegistry } from '../execution/apollo/agent-runtime/runtime-registry.js';
import type { EmployeeProfileLookup } from '../execution/apollo/executor.js';
import { GitWorktreeManager } from '../core/org/index.js';
import { allowedReposFromEnv, listWorkspaceRepos } from '../execution/apollo/repo-catalog.js';
import { JsonlDecisionAuditStore } from '../app/audit/jsonl-chain-store.js';
import { JsonlDecisionWebhookStore } from '../core/decision-service/webhook-jsonl.js';
import {
  DecisionWebhookDispatcher,
  MemoryDecisionWebhookStore,
  type DecisionWebhookStore,
} from '../core/decision-service/webhook.js';
import { SqliteScheduledPromptStore } from '../core/persistence/sqlite-scheduled-prompt-store.js';
import { MemoryScheduledPromptStore } from '../core/persistence/sqlite-scheduled-prompt-store.js';
import { ScheduledPromptRunner } from '../core/org/scheduled-prompt-runner.js';
import { ScheduledEventTrigger } from '../core/org/scheduled-event-trigger.js';
import { ScheduledFireGuard } from '../core/org/scheduled-fire-guard.js';
import { ScheduledWebhookTrigger } from '../core/org/scheduled-webhook-trigger.js';
import { ScheduledRunNotifier, type ScheduledRunSettledHook } from '../core/org/scheduled-run-notify.js';
import { boardStatusEvent } from '../core/org/scheduled-board-events.js';
import type { ScheduledTriggerContext } from '../core/org/scheduled-triggers.js';
import { createPromptExecutor } from '../core/org/scheduled-prompt-exec.js';
import type { ScheduledPrompt } from '../core/org/scheduled-prompts.js';
import type { ScheduledPromptDeps } from './scheduled-prompts-v1.js';
import { SqliteChatStore } from '../core/persistence/sqlite-chat-store.js';
import { SqliteBoardCommentStore } from '../core/persistence/sqlite-board-comment-store.js';
import { MemoryBoardCommentStore } from '../board/comment-store.js';
import { MemoryChatStore, type ChatTaskAnchor, type ChatTrimEvent } from '../core/org/chat-store.js';
import { MemoryChatIdentityStore, SqliteChatIdentityStore } from '../core/org/chat-identity-store.js';
import { createChatTurnExecutor } from '../core/org/chat-turn-exec.js';
import { resolveChatAllowedRuntimes } from '../core/org/chat-runtime-policy.js';
import { reconcileInterruptedTurns, TurnRegistry } from '../core/org/chat-turn-lifecycle.js';
import { ChatTurnEventHub } from '../core/org/chat-stream.js';
import { ChatTurnService } from '../core/org/chat-turn-service.js';
import type { ChatDeps } from './chat-v1.js';
import type { BoardCommentRouteDeps } from './board-v1.js';

const require = createRequire(import.meta.url);
const pkg = require('../../package.json') as { version: string };

// Structured operator log (feature-inventory 结构化日志). The audit trail keeps
// its own JSONL spine (dispatchAudit below); this logger is for boot lifecycle,
// refusal and transport failures. Level defaults to info until a level env is
// decided (deferred candidate, not in scope here).
const log = createLogger();

// The stderr audit mirror applies the same value-form redaction as the JSONL
// sink: entry.detail is free text that may carry error messages with embedded
// URL credentials or tokens. Structure is preserved; only detail is scrubbed.
function mirrorAuditEntry(entry: { detail?: string }): string {
  const safe = typeof entry.detail === 'string'
    ? { ...entry, detail: redactText(entry.detail) }
    : entry;
  return `[zeus-audit] ${JSON.stringify(safe)}\n`;
}

/** deferred #42: retention bounds are positive integers. A silent coercion to
 *  0 or NaN would disable the out-window condition entirely; abort boot like
 *  the concurrency caps do. */
function parseIntPositive(name: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new RuntimeBootError(`${name} must be a positive integer, got ${JSON.stringify(raw)}`);
  }
  return value;
}

/**
 * Phase-2: read the employee profile field the apollo executor honours. Only
 * the trimmed, non-empty values are returned so a blank prompt or runtime never
 * overwrites the payload.
 */
function employeeProfileLookup(store: SqliteRosterStore): EmployeeProfileLookup {
  return async (employeeId: string) => {
    const employee = store.getEmployee(employeeId);
    if (!employee) return null;
    const runtimeId = employee.profile?.runtimeId?.trim();
    const systemPrompt = employee.profile?.systemPrompt?.trim();
    return {
      staffId: employee.staffId,
      ...(runtimeId ? { runtimeId } : {}),
      ...(systemPrompt ? { systemPrompt } : {}),
    };
  };
}

/** MemoryPort v1 §7: parse "data-domain:token,dataDomain2:token2" into a lookup map. */
function parseMemoryServiceTokens(raw: string | undefined): Record<string, string> | null {
  const value = raw?.trim();
  if (!value) return null;
  const map: Record<string, string> = {};
  for (const pair of value.split(',')) {
    const index = pair.indexOf(':');
    if (index <= 0) continue;
    const namespace = pair.slice(0, index).trim();
    const token = pair.slice(index + 1).trim();
    if (namespace && token) map[namespace] = token;
  }
  return Object.keys(map).length > 0 ? map : null;
}

/**
 * G2 (design-observability §5): parse "Key:Value,Key2:Value2" header pairs for
 * the OTLP endpoint. A pair without a colon is skipped silently — a header
 * here is convenience auth for an operator-configured collector, and half a
 * header is not a secret leak risk (the operator wrote the whole line), but
 * dropping it namelessly would hide a typo, so a malformed pair logs at boot.
 */
function parseOtlpHeaders(raw: string | undefined, log: (msg: string) => void): Record<string, string> | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  const headers: Record<string, string> = {};
  for (const pair of value.split(',')) {
    const index = pair.indexOf(':');
    if (index <= 0) {
      log(`ZEUS_OTLP_HEADERS: ignoring entry without "Key:Value" shape: ${pair.trim()}`);
      continue;
    }
    const key = pair.slice(0, index).trim();
    const headerValue = pair.slice(index + 1).trim();
    if (key && headerValue) headers[key] = headerValue;
  }
  return Object.keys(headers).length > 0 ? headers : undefined;
}

async function main(): Promise<void> {
  // Scoped local credential for chat/MCP board tools; never the operator token.
  const boardAgentToken = process.env.ZEUS_BOARD_AGENT_TOKEN?.trim() || '';
  // T-C: build the decision backend (Jev preferred, LLM fallback) and the
  // opt-in E1.3 judge from process env. No keys => null => rules-only runtime,
  // identical to the pre-backend behaviour (deployment keys are operator-owned).
  // TracePort v1 §6 (W2-1): opt-in per-call decision ledger — JSONL, 0600,
  // redacted and truncated per D-4. Unset = no ledger, decision flow unchanged.
  // The env-fallback backend path (hub down) does not carry the ledger; the
  // hub is the only configured model source since W7-3.
  const decisionTraceSink = process.env.ZEUS_DECISION_TRACE_FILE
    ? createDecisionTraceSink(process.env.ZEUS_DECISION_TRACE_FILE)
    : null;
  // TracePort v1 §2: every model call's DecisionTrace lands in the trace-tree
  // assembly buffer (S6 projection input); when the JSONL ledger is configured
  // the same record feeds it. One hook, both consumers, decision path untouched.
  const decisionTraceBuffer = createDecisionTraceBuffer();
  const decision = await resolveDecisionConfigWithHub(process.env, {
    onTrace: trace => {
      decisionTraceBuffer.add(trace);
      decisionTraceSink?.onTrace(trace);
    },
    // TracePort v1 §6 (D-7): usage reports are fire-and-forget; surface their
    // failures to the operator log without ever touching the decision path.
    onUsageReportFailed: reason => {
      log.error('usage-report-failed', reason);
    },
  });
  const memoryServiceTokens = parseMemoryServiceTokens(process.env.ZEUS_MEMORY_SERVICE_TOKENS);
  // G2 (design-observability §5): OTLP/HTTP JSON trace export. Opt-in by
  // endpoint like the trace file is by path: unset ZEUS_OTLP_ENDPOINT = no
  // exporter is constructed and nothing dials out. Fail-soft lives in the
  // exporter itself; export failures surface on the audit-error channel.
  const otlpEndpoint = process.env.ZEUS_OTLP_ENDPOINT?.trim() || undefined;
  const otlpHeaders = parseOtlpHeaders(process.env.ZEUS_OTLP_HEADERS, message => log.warn('otlp-config', message));
  const otlpTraceExporter = otlpEndpoint
    ? new OtlpTraceExporter({
        endpoint: otlpEndpoint,
        ...(otlpHeaders ? { headers: otlpHeaders } : {}),
        log: (event, message) => log.error(event, message),
      })
    : undefined;
  // E1.5: an unusable cap value aborts the boot inside resolveConcurrencyConfig,
  // because a silently ignored cap would read as protection that is not there.
  const concurrency = resolveConcurrencyConfig(process.env);
  const cost = resolveCostConfig(process.env);
  const audit = resolveAuditConfig(process.env);
  // E3.6: enterprise mounts carry their tenant scope; a malformed one aborts the
  // boot here rather than mounting an org-visible dataDomain.
  const dataDomain = resolveDataDomainConfig(process.env);
  if (process.env.ZEUS_JUDGE_ENABLED && !decision.backend) {
    log.warn('judge-disabled', 'ZEUS_JUDGE_ENABLED is set but no decision backend is configured; judge stays off');
  }
  // E3.5 / deferred #14: the same Ed25519 key that seals the roster is this
  // process's operator key, so a write grant the runtime did not sign (or one a
  // executor authored) cannot authorize an enterprise write. Loaded before the
  // runtime because the runtime needs it as the trust anchor.
  const { signer, ephemeral } = await loadRskSigner();
  const runtime = await bootRuntime({
    operatorSigner: signer,
    onAuditError: message => {
      log.error('audit-persist-failed', message);
    },
    onStateSaveError: message => {
      log.error('state-save-failed', message);
    },
    ...(process.env.ZEUS_STATE_FILE ? { stateFile: process.env.ZEUS_STATE_FILE } : {}),
    // deferred #42: decision-record retention. Defaults to retain (today's
    // behaviour); archive|evict move out-window intents out of the state file
    // (design-intent-retention §4/§5). The two bounds are positive integers;
    // a silently coerced 0 or NaN would read as protection that is not there,
    // so they abort boot exactly like the concurrency caps.
    ...(process.env.ZEUS_INTENT_RETENTION
      ? { intentRetention: parseRetentionMode(process.env.ZEUS_INTENT_RETENTION) }
      : {}),
    ...(process.env.ZEUS_INTENT_RETENTION_MAX_ENTRIES
      ? { intentRetentionMaxEntries: parseIntPositive('ZEUS_INTENT_RETENTION_MAX_ENTRIES', process.env.ZEUS_INTENT_RETENTION_MAX_ENTRIES) }
      : {}),
    ...(process.env.ZEUS_INTENT_RETENTION_WINDOW_MS
      ? { intentRetentionWindowMs: parseIntPositive('ZEUS_INTENT_RETENTION_WINDOW_MS', process.env.ZEUS_INTENT_RETENTION_WINDOW_MS) }
      : {}),
    // A-01: the resolved config goes across whole; copying it by hand is how the
    // per-executor cap was validated at boot and then never reached the runtime.
    ...concurrencyBootOptions(concurrency),
    ...costBootOptions(cost),
    ...(process.env.ZEUS_EXECUTOR_SEEDS
      ? { executorSeeds: resolveExecutorSeedsConfig(process.env) }
      : {}),
    ...(dataDomain.dataDomainRoots.length ? { dataDomainRoots: dataDomain.dataDomainRoots } : {}),
    ...(process.env.ZEUS_AUDIT_FILE ? { auditFile: process.env.ZEUS_AUDIT_FILE } : {}),
    // E4.11 (design-a2a-push): Zeus's own push receiver address. Armed intents
    // carry it as pushNotificationConfig; the callback endpoint is mounted with
    // the same gate as the operator token (unset → not mounted).
    ...(process.env.ZEUS_A2A_PUSH_URL
      ? {
          pushReceiver: {
            url: process.env.ZEUS_A2A_PUSH_URL,
            ...(process.env.ZEUS_INTERNAL_TOKEN
              ? { token: process.env.ZEUS_INTERNAL_TOKEN }
              : {}),
          },
        }
      : {}),
    // S6 V3: the two observability files are opt-in by path. Booted without them
    // the process is exactly V1/V2 - live metrics window only, no trace export -
    // and `GET /api/metrics/history` is not mounted at all. Before this they were
    // reachable only from bootRuntime callers: the shipped entry never passed the
    // options, so the endpoint existed in the library and was dead in deployment.
    ...(process.env.ZEUS_TRACE_EXPORT_FILE ? { traceExportFile: process.env.ZEUS_TRACE_EXPORT_FILE } : {}),
    ...(process.env.ZEUS_METRICS_HISTORY_FILE ? { metricsHistoryFile: process.env.ZEUS_METRICS_HISTORY_FILE } : {}),
    // G2: OTLP export is opt-in by endpoint; the exporter (with its headers and
    // fail-soft log sink) is assembled above and handed to boot as an instance.
    ...(otlpTraceExporter ? { otlpTraceExporter } : {}),
    ...(audit.auditMaxBytes !== undefined ? { auditMaxBytes: audit.auditMaxBytes } : {}),
    ...(audit.auditKeep !== undefined ? { auditKeep: audit.auditKeep } : {}),
    dispatchAudit: entry => {
      process.stderr.write(mirrorAuditEntry(entry));
    },
    ...(decision.backend ? { decisionBackend: decision.backend } : {}),
    // TracePort v1 §2: the settled-trace exporter assembles model spans from
    // the same buffer the /trace endpoint reads.
    decisionTraceBuffer,
    judgeEnabled: decision.judgeEnabled,
    ...(decision.judgeThreshold !== undefined ? { judgeThreshold: decision.judgeThreshold } : {}),
    ...(decision.allowUncalibratedJudge !== undefined
      ? { allowUncalibratedJudge: decision.allowUncalibratedJudge }
      : {}),
  });
  if (decision.backend) {
    log.info('decision-backend', 'configured', {
      kind: decision.backendKind,
      model: decision.backend.model,
      arbitration: true,
      judge: decision.judgeEnabled,
    });
  } else {
    log.info('decision-backend', 'not configured (arbitration/judge off, rules-only)');
  }
  log.info('branch-concurrency', undefined, {
    maxConcurrentBranches: concurrency.maxConcurrentBranches ?? 'unbounded',
    branchQueueLimit: concurrency.branchQueueLimit ?? 'unbounded',
    maxConcurrentPerExecutor: concurrency.maxConcurrentPerExecutor ?? 'unbounded',
  });
  if (runtime.auditFile) {
    const ceiling = runtime.auditMaxBytes === Number.POSITIVE_INFINITY
      ? 'no ceiling'
      : `${Math.round((runtime.auditMaxBytes ?? 0) / 1048576)}MiB x ${runtime.auditKeep ?? 0} kept`;
    log.info('audit-log', undefined, { file: runtime.auditFile, ceiling });
  }
  // Both switches print their resolved value, "off" included: an operator who
  // cannot tell whether the history file was configured reads an unmounted
  // endpoint as a broken one rather than an unset option.
  log.info('observability-export', undefined, {
    traceExport: process.env.ZEUS_TRACE_EXPORT_FILE ?? 'off',
    metricsHistory: process.env.ZEUS_METRICS_HISTORY_FILE ?? 'off',
    otlpExport: otlpEndpoint ?? 'off',
    // The gate's state, never its value: an operator needs to know whether a
    // scraper must present a token, and the token itself must not reach a log.
    metricsScrape: process.env.ZEUS_METRICS_TOKEN ? 'token' : 'open',
  });
  // The exported tree is rebuilt from the audit spine, so a trace file without
  // an audit file stays empty forever (src/state/boot.ts guards on both). Say it
  // at boot rather than letting the operator discover it through an empty file.
  if (process.env.ZEUS_TRACE_EXPORT_FILE && !process.env.ZEUS_AUDIT_FILE) {
    log.warn('trace-export-needs-audit-file', 'ZEUS_TRACE_EXPORT_FILE is set but ZEUS_AUDIT_FILE is not; no trace will be exported');
  }

  // The operator's first question after "is it up" is "which dataDomains did it
  // mount, and under which ids" - the ids otherwise only appear on the
  // bearer face, which presupposes knowing the bearer face exists.
  for (const connection of runtime.dataDomainStore?.connections() ?? []) {
    const scope = connection.tenant
      ? [connection.tenant.org, connection.tenant.department, connection.tenant.member].filter(Boolean).join('/')
      : undefined;
    log.info('dataDomain-mounted', undefined, {
      dataDomainId: connection.dataDomainId,
      type: connection.type,
      ...(scope !== undefined ? { tenant: scope } : {}),
      writable: !connection.readOnly,
      root: connection.root,
    });
  }
  log.info(
    'enterprise-writes',
    runtime.operatorGrantAuthority === 'signed'
      ? `accepting only operator grants signed by "${runtime.operatorSigner?.keyId}"`
      : 'NO operator key configured - grants are checked for shape/dataDomain/expiry only, so anything that can call write() can author its own authorization'
  );
  if (runtime.stateFile) {
    if (runtime.restoredFromSnapshot) {
      const intents = runtime.snapshot?.orchestrator.intents.length ?? 0;
      log.info('runtime-state-restored', undefined, {
        file: runtime.stateFile,
        executors: runtime.registry.listAll().length,
        escalations: runtime.oversight.list().length,
        intents,
      });
    } else {
      log.info('runtime-state-file-missing', undefined, { file: runtime.stateFile });
    }
  }

  // Live SSE caps (M-04): a per-process limit on concurrently attached live
  // streams and the attach grace for "connect SSE, then POST fan-out". Both are
  // positive integers like the concurrency caps; a malformed value aborts boot
  // rather than silently disabling the bound.
  const sseMaxStreams =
    process.env.ZEUS_SSE_MAX_STREAMS !== undefined
      ? parseIntPositive('ZEUS_SSE_MAX_STREAMS', process.env.ZEUS_SSE_MAX_STREAMS)
      : undefined;
  const sseAttachGraceMs =
    process.env.ZEUS_SSE_ATTACH_GRACE_MS !== undefined
      ? parseIntPositive('ZEUS_SSE_ATTACH_GRACE_MS', process.env.ZEUS_SSE_ATTACH_GRACE_MS)
      : undefined;

  // Decision API v1 (T-M1-06): assemble the graded decision service. The
  // sealing key is the same Ed25519 RSK key (key rotation stays a deployment
  // concern). The JSONL trail is opt-in via ZEUS_DECISION_AUDIT_FILE; without
  // it the chain is in-memory and the process restart loses the trail.
  // Records are in-memory for M1 (SQLite/PG tables land with the deployment
  // slice). A trail that fails verification refuses to open (fail-closed).
  let decisionService: DecisionService | undefined;
  let decisionWebhookStore: DecisionWebhookStore | undefined;
  let orgService: OrgService | undefined;
  // Phase-2 roster write surface (teams + employees); durable mode only.
  let rosterService: RosterService | undefined;
  // Phase-3 employee skill catalog (`skill_registry` boot scan); durable mode
  // only. Declared here so startServer can mount the console picker read face.
  let skillCatalogStore: SqliteSkillCatalogStore | undefined;
  // T-M7-02: the assembled agent-world executor + async worker (undefined until
  // ZEUS_AGENT_WORLD_BASE_URL is configured; dispatch then stays 503-fail-closed).
  let orgExecutor: OrgTaskExecutor | undefined;
  let orgTaskWorker: TaskWorker | undefined;
  let orgScheduler: CronOrgScheduler | undefined;
  // apollo delivery board: durable SQLite cards when a DB is open, in-memory
  // otherwise. Mounted with the org face so a card always has a run arm.
  let boardService: BoardService | undefined;
  let boardComments: BoardCommentRouteDeps | undefined;
  /**
   * Late-bound board projection. The worker is built before the board service
   * exists (the board needs a roster, the worker does not), so the worker holds
   * this indirection instead of a hard dependency. Set once the board is up.
   */
  let projectSettledTask: ((orgTaskId: string) => void) | undefined;
  /**
   * Late-bound board status sink. The board service is assembled before the
   * scheduled prompts exist, so the board announces column changes through
   * this indirection and the scheduled side decides what an event means.
   */
  let onBoardStatusChange: ((change: BoardStatusChange) => void) | undefined;
  /** Scheduled prompts face, mounted only when an org and board were assembled. */
  let scheduledPrompts: ScheduledPromptDeps | undefined;
  /** Shared local Meeting store: the Meeting API and chat Meeting upgrades use one directory. */
  const meetingsStore = new MeetingStore(process.env.ZEUS_MEETING_DIR?.trim() || './data/meetings');
  /** T0-M9a: office chat windows, mounted when the org face exists. */
  let chat: ChatDeps | undefined;
  let scheduledPromptRunner: ScheduledPromptRunner | undefined;
  let scheduledEventTrigger: ScheduledEventTrigger | undefined;
  let apolloTaskLifecycle: TaskLifecycleService | undefined;
  let apolloControlPlane: { roles: RoleStore; teams: TeamStore; profiles: ProfileStore } | undefined;
  let apolloRunsStore: ApolloRunStore | undefined;
  // Service/durable-mode assembly. Decoupled from the operator credential
  // (M0 finding): ZEUS_DURABLE=1 opts in explicitly and ZEUS_DB_FILE keeps the
  // durable SQLite path. ZEUS_INTERNAL_TOKEN remains a compatibility fallback
  // until M4 removes the shared static token.
  const durableEnabled =
    process.env.ZEUS_DURABLE === '1' ||
    Boolean(process.env.ZEUS_DB_FILE) ||
    Boolean(process.env.ZEUS_INTERNAL_TOKEN);
  if (durableEnabled) {
    // Durable mode (T-M6-01) when ZEUS_DB_FILE is set: open SQLite, migrate
    // (idempotent), hydrate policy/records/org from disk. Without it, the
    // in-memory stores remain the single-process demo/test mode.
    const dbFile = process.env.ZEUS_DB_FILE;
    let durability: 'in-memory' | 'sqlite' = 'in-memory';
    let policyStore: import('../core/grading/policy-loader.js').PolicyStore;
    let recordStore: import('../core/decision-service/store.js').DecisionRecordStore;
    let orgStore: OrgStore | undefined;
    let rosterStore: SqliteRosterStore | undefined;
    let db: import('node:sqlite').DatabaseSync | undefined;
    if (dbFile) {
      db = openSqlite(dbFile);
      migrate(db);
      policyStore = new SqlitePolicyStore(db);
      // Seed the baseline policy only when it is absent. `migrate` returns true
      // for any newly applied migration, not just a first boot; keying the seed
      // off that would fail the next restart after every schema change.
      policyStore.ensure(DEFAULT_POLICY_V1);
      recordStore = new SqliteDecisionStore(db);
      orgStore = new SqliteOrgStore(db);
      rosterStore = new SqliteRosterStore(db);
      apolloRunsStore = new SqliteApolloRunStore(db);
      // Phase-3 §3: SKILL.md directories are scanned once at boot and mirrored
      // into `skill_registry`; profile writes and runs resolve ids against it.
      const skillCatalog = new SqliteSkillCatalogStore(db);
      const skillsDir = process.env.ZEUS_SKILLS_DIR?.trim() || 'data/skills';
      if (existsSync(skillsDir)) {
        const synced = syncSkillCatalog(skillsDir, skillCatalog, new Date().toISOString());
        log.info('skill-catalog', 'skills scanned', {
          dir: skillsDir,
          discovered: synced.discovered,
          errors: synced.errors.length,
        });
        for (const problem of synced.errors) log.warn('skill-catalog', problem);
      } else {
        log.info('skill-catalog', 'skills directory absent; the registry keeps its last state', { dir: skillsDir });
      }
      rosterService = new RosterService({ store: rosterStore, orgs: orgStore, skills: skillCatalog });
      skillCatalogStore = skillCatalog;
      // Subscriptions persist across restarts; the operator-managed registry
      // and routes are always mounted in durable mode (Active work 276).
      decisionWebhookStore = new SqliteDecisionWebhookStore(db);
      durability = 'sqlite';
      if (process.env.ZEUS_WEBHOOK_SUBSCRIPTIONS_FILE) {
        // SQLite owns the registry here; a second JSONL registry would fork the
        // subscription list. Say it instead of silently ignoring the knob.
        log.warn(
          'decision-webhook-subscriptions-file',
          'ZEUS_WEBHOOK_SUBSCRIPTIONS_FILE is set but ZEUS_DB_FILE owns the durable subscription registry; the JSONL file is ignored',
        );
      }
    } else {
      const memoryPolicy = new MemoryPolicyStore();
      memoryPolicy.put(DEFAULT_POLICY_V1);
      policyStore = memoryPolicy;
      recordStore = new MemoryDecisionStore();
      // Memory/demo mode: the registry is opt-in persistent through a JSONL
      // file (same restart guarantee the SQLite mode gets from 0005). Unset =
      // exactly the historical in-memory behavior; set = every add/delete is
      // written through and a boot reads the file back, so operator-created
      // subscriptions survive a restart.
      const subscriptionsFile = process.env.ZEUS_WEBHOOK_SUBSCRIPTIONS_FILE?.trim();
      if (subscriptionsFile) {
        const jsonlWebhookStore = new JsonlDecisionWebhookStore(subscriptionsFile);
        await jsonlWebhookStore.readBack();
        decisionWebhookStore = jsonlWebhookStore;
      }
    }

    const audit = process.env.ZEUS_DECISION_AUDIT_FILE
      ? await JsonlDecisionAuditStore.open(process.env.ZEUS_DECISION_AUDIT_FILE, signer, signer.verifier())
      : new DecisionAuditChain(signer);

    // Decision lifecycle push: the env pair seeds a built-in subscription.
    // URL without secret fails closed (no unsigned deliveries). The env seed row
    // is a deployment declaration: a complete pair re-applies it on every boot
    // (a runtime DELETE lasts only until the next boot — unset the env vars to
    // stop it permanently), and any missing this boot drops the persisted seed
    // row. Operator-created rows are never touched by boot.
    const webhookUrl = process.env.ZEUS_DECISION_WEBHOOK_URL?.trim();
    const webhookSecret = process.env.ZEUS_DECISION_WEBHOOK_SECRET?.trim();
    const decisionDeps: ConstructorParameters<typeof DecisionService>[0] = { policyStore, recordStore, audit };
    if (webhookUrl && webhookSecret) {
      if (!decisionWebhookStore) decisionWebhookStore = new MemoryDecisionWebhookStore();
      await decisionWebhookStore.add({ id: ENV_SEED_WEBHOOK_ID, url: webhookUrl, secret: webhookSecret, active: true });
    } else if (webhookUrl) {
      log.warn('decision-webhook', 'ZEUS_DECISION_WEBHOOK_URL set without ZEUS_DECISION_WEBHOOK_SECRET: push disabled');
      if (decisionWebhookStore) await decisionWebhookStore.remove(ENV_SEED_WEBHOOK_ID);
    } else if (decisionWebhookStore) {
      await decisionWebhookStore.remove(ENV_SEED_WEBHOOK_ID);
    }
    if (decisionWebhookStore) {
      decisionDeps.events = new DecisionWebhookDispatcher({ store: decisionWebhookStore });
    }
    decisionService = new DecisionService(decisionDeps);
    log.info('decision-service', 'assembled', {
      defaultPolicy: `v${DEFAULT_POLICY_V1.version}`,
      auditTrail: process.env.ZEUS_DECISION_AUDIT_FILE ?? 'in-memory',
      durability,
      webhooks: decisionWebhookStore ? (await decisionWebhookStore.list()).length : 0,
    });

    // Org API v1 (T-M2). Durable store is used when hydrated; otherwise the
    // in-memory store is the demo mode. Without an assembled adapter below,
    // dispatch returns 503 ORG_EXECUTOR_UNCONFIGURED rather than pretending to
    // execute.
    let orgTaskDeadlineMs: number | undefined;
    try {
      orgTaskDeadlineMs = resolveOrgTaskDeadlineMs(process.env.ZEUS_ORG_TASK_DEADLINE_MS);
    } catch (error) {
      throw new RuntimeBootError(error instanceof Error ? error.message : String(error));
    }
    const orgDeps: ConstructorParameters<typeof OrgService>[0] = {
      decisions: decisionService,
      ...(orgTaskDeadlineMs !== undefined ? { taskDeadlineMs: orgTaskDeadlineMs } : {}),
      // Approval-authority checks only run when roster + decisions + employee id
      // are all present. Report every skip path (roster or decisions absent,
      // legacy position task) instead of failing open in silence.
      onEscalationSkipped: reason => log.warn('org-service', reason),
      // Phase-2: employee-assigned tasks resolve their profile runtime here.
      ...(rosterService ? { roster: rosterService } : {}),
      // Phase-3: declared employee skills resolve to SKILL.md Instructions here.
      ...(skillCatalogStore ? { skills: skillCatalogStore } : {}),
      // T0-M4: board-card runs feed the same zeus_branches_* families the ops
      // dashboard already reads, so a card run is visible as a branch.
      ...(runtime.metrics ? { metrics: runtime.metrics } : {}),
      ...(orgStore ? { store: orgStore } : {}),
      // Durable per-task action results (0003) when on SQLite: a worker restart
      // replays already-committed channel effects instead of re-running them.
      ...(db
        ? { actionStoreFactory: (taskId: string) => new SqliteActionStore(db, taskId) }
        : {}),
      // F4.2 candidates survive restart on the same database; demo mode keeps
      // them in memory like the rest of the org store.
      ...(db ? { experience: new SqliteExperienceStore(db) } : {}),
    };

    // F1.2 workspace isolation. The apollo arm runs a CLI that writes, so it may
    // only run inside a worktree this manager acquired from an allow-listed base
    // repo. Without the configuration the manager is not assembled, and every
    // task that requests a worktree fails closed at claim instead of running in
    // place.
    const workspaceRoot = process.env.ZEUS_WORKSPACE_ROOT?.trim();
    // Parsed in one place: the board's repo picker reads the same list, and a
    // second parser would be a second answer to "is this repo allowed".
    const workspaceAllowedRepos = allowedReposFromEnv();
    if (workspaceRoot && workspaceAllowedRepos.length > 0) {
      try {
        mkdirSync(workspaceRoot, { recursive: true });
        // Archives are full checkouts (~60 MB each); keep a bounded window so
        // a daily card cannot grow data/workspaces without limit. 0 disables.
        const retainDays = Number(process.env.ZEUS_WORKSPACE_ARCHIVE_RETAIN_DAYS ?? '7');
        orgDeps.workspaces = new GitWorktreeManager({
          root: workspaceRoot,
          allowedRepos: workspaceAllowedRepos,
          archiveRetentionDays: Number.isFinite(retainDays) && retainDays >= 0 ? retainDays : 7,
        });
      } catch (error) {
        log.warn('org-service', 'workspace manager not assembled', {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    } else {
      log.warn('org-service', 'workspace manager not configured; tasks that request a worktree fail closed', {
        workspaceRoot: workspaceRoot ?? null,
        allowedRepos: workspaceAllowedRepos.length,
      });
    }

    // T0-M2 post-run code gate. Opt-in: with a CLI + config, every completed
    // run is audited by themis inside its worktree before the task may settle
    // as done; a failing gate settles the task as failed and archives the
    // worktree (report included). Without it the settlement path is unchanged.
    const auditGateCli = process.env.ZEUS_AUDIT_GATE_CLI?.trim();
    const auditGateConfig = process.env.ZEUS_AUDIT_GATE_CONFIG?.trim();
    if (auditGateCli && auditGateConfig) {
      const timeoutMs = Number(process.env.ZEUS_AUDIT_GATE_TIMEOUT_MS);
      orgDeps.auditGate = createAuditGate({
        cli: auditGateCli,
        config: auditGateConfig,
        profile: process.env.ZEUS_AUDIT_GATE_PROFILE?.trim() || 'fast',
        artifactsRoot: process.env.ZEUS_AUDIT_GATE_ARTIFACTS?.trim() || './data/audit-artifacts',
        ...(Number.isFinite(timeoutMs) && timeoutMs > 0 ? { timeoutMs } : {}),
      });
      log.info('org-service', 'audit gate assembled', {
        cli: auditGateCli,
        config: auditGateConfig,
        profile: process.env.ZEUS_AUDIT_GATE_PROFILE?.trim() || 'fast',
      });
    } else {
      log.warn('org-service', 'audit gate not configured; completed runs settle without a code gate');
    }

    // T-M7-02 / F1.3 / P0: execution arms are opt-in by base URL. A single
    // process can now assemble more than one arm; RoutingOrgTaskExecutor
    // chooses by task payload (templateRef / system=agent-dev / workflow).
    // ZEUS_ORG_TASK_EXECUTOR still pins a single external arm when set; the
    // default assembles every configured arm so template tasks and both
    // channel adapters coexist.
    const agentWorldBaseUrl = process.env.ZEUS_AGENT_WORLD_BASE_URL?.trim();
    const agentDevBaseUrl = process.env.ZEUS_AGENT_DEV_BASE_URL?.trim();
    const requestedExecutor = process.env.ZEUS_ORG_TASK_EXECUTOR?.trim();
    const useAgentWorld = requestedExecutor !== 'agent-dev' && Boolean(agentWorldBaseUrl);
    const useAgentDev = requestedExecutor !== 'agent-world' && Boolean(agentDevBaseUrl);

    // OrgService is assembled after the arms (it needs the routed invoker), so
    // the template executor and the apollo budget resolver both reach it through
    // this deferred reference.
    const orgRef: { current?: OrgService } = {};

    const armExecutors: {
      agentWorld?: OrgTaskExecutor;
      agentDev?: OrgTaskExecutor;
      apollo?: OrgTaskExecutor;
      chat?: OrgTaskExecutor;
    } = {};
    const armInvokers: {
      agentWorld?: ToolInvoker;
      agentDev?: ToolInvoker;
      apollo?: ToolInvoker;
    } = {};

    // Apollo is a LOCAL execution arm: no base URL, no remote daemon. It is
    // assembled by default; opt out with ZEUS_APOLLO_ARM=0. The host supplies
    // the only spawn adapter, so executor/invoker stay free of child_process.
    const useApollo = process.env.ZEUS_APOLLO_ARM?.trim() !== '0';
    if (useApollo) {
      // Durable run evidence needs the SQLite handle; in-memory mode keeps the
      // evidence in the task result only. The budget source is the matched
      // position's optional `budget` (Role ↔ Position mapping); a position
      // without one, or a task that has no position yet, means no budget and
      // the pre-check refuses nothing.
      armExecutors.apollo = new ApolloOrgTaskExecutor(hostSpawn, {
        ...(db ? { runs: new SqliteApolloRunStore(db) } : {}),
        ...(db ? { audit: new SqliteKernelAuditStore(db) } : {}),
        // Read through the late-bound control plane: the profile store is
        // assembled after the executor, and a run resolves lazily anyway.
        profiles: async (id) => (apolloControlPlane ? apolloControlPlane.profiles.getProfile(id) : null),
        // Phase-2 employees: the roster supplies the prompt prefix and pins the
        // runtime the payload must name; no roster means no prefix.
        ...(rosterStore ? { employeeProfile: employeeProfileLookup(rosterStore) } : {}),
        budget: ({ orgTaskId }) => {
          try {
            return orgRef.current?.positionBudgetForTask(orgTaskId) ?? null;
          } catch {
            return null;
          }
        },
      });
      armInvokers.apollo = new ApolloToolInvoker();
      if (!db) {
        log.warn('org-service', 'apollo run evidence is not durable without ZEUS_DB_FILE');
      }
    }

    // Chat-origin org tasks (task-group Execution upgrades) are not Apollo
    // worktree tasks, templates, or external workflows. They run on the
    // assigned employee's own runtime through the same one-shot chat spawn
    // path, in a private scratch directory. Always assembled: this is the
    // built-in execution closure for chat-origin tasks and needs no new env.
    const chatOrgRunsRoot =
      process.env.ZEUS_CHAT_RUNS_DIR?.trim()
      || join(dbFile ? dirname(dbFile) : process.cwd(), 'chat-runs');
    const chatOrgDefaultRuntime = process.env.ZEUS_CHAT_DEFAULT_RUNTIME?.trim() || 'doubao';
    const chatOrgFallbackRaw =
      process.env.ZEUS_CHAT_FALLBACK_RUNTIME === undefined
        ? chatOrgDefaultRuntime === 'doubao'
          ? 'codebuddy'
          : 'doubao'
        : process.env.ZEUS_CHAT_FALLBACK_RUNTIME.trim();
    const chatOrgAllowlist = resolveChatAllowedRuntimes(
      process.env.ZEUS_CHAT_ALLOWED_RUNTIMES,
      runtimeRegistry.list().map(adapter => adapter.id),
    );
    const chatOrgFallback =
      chatOrgFallbackRaw && chatOrgAllowlist.allowed.has(chatOrgFallbackRaw) ? chatOrgFallbackRaw : '';
    const chatOrgBoardBaseUrl = `http://127.0.0.1:${process.env.ZEUS_PORT?.trim() || '8787'}`;
    armExecutors.chat = new ChatOrgTaskExecutor({
      spawn: hostSpawn,
      resolveAdapter: id => runtimeRegistry.get(id),
      runsRoot: chatOrgRunsRoot,
      defaultRuntime: chatOrgDefaultRuntime,
      fallbackRuntime: chatOrgFallback,
      ...(rosterStore ? { employeeProfile: employeeProfileLookup(rosterStore) } : {}),
      env: () => ({ ZEUS_BOARD_URL: chatOrgBoardBaseUrl }),
    });

    if (useAgentWorld && agentWorldBaseUrl) {
      const secrets = createLocalSecretBackend();
      const client = new AgentWorldClient({ baseUrl: agentWorldBaseUrl });
      armExecutors.agentWorld = new AgentWorldOrgTaskExecutor();
      armInvokers.agentWorld = new AgentWorldToolInvoker({ client, secrets });
    }
    if (requestedExecutor === 'agent-dev' && !agentDevBaseUrl) {
      log.warn('org-service', 'ZEUS_ORG_TASK_EXECUTOR=agent-dev requires ZEUS_AGENT_DEV_BASE_URL; executor not assembled');
    }
    if (useAgentDev && agentDevBaseUrl) {
      const tokenPath = process.env.ZEUS_AGENT_DEV_TOKEN_PATH?.trim()
        ?? join(homedir(), '.agent-dev', 'daemon-token');
      let token = '';
      try {
        token = readFileSync(tokenPath, 'utf8').trim();
      } catch (error) {
        log.warn('org-service', 'agent-dev token file is unreadable; executor not assembled', {
          tokenPath,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      if (token) {
        const client = new AgentDevClient({ baseUrl: agentDevBaseUrl, token });
        armExecutors.agentDev = new AgentDevOrgTaskExecutor();
        armInvokers.agentDev = new AgentDevToolInvoker({ client });
      }
    }

    const hasExternalArm = Boolean(armExecutors.agentWorld || armExecutors.agentDev || armExecutors.apollo || armExecutors.chat);
    let templateExecutor: TemplateOrgTaskExecutor | undefined;
    const templateOrgRef = orgRef;
    if (hasExternalArm) {
      templateExecutor = new TemplateOrgTaskExecutor({
        listTasks: organizationId => {
          if (!templateOrgRef.current) {
            throw ExecutorError.business('template executor ran before OrgService was assembled');
          }
          return templateOrgRef.current.listTasks(organizationId);
        },
        getTask: taskId => {
          if (!templateOrgRef.current) {
            throw ExecutorError.business('template executor ran before OrgService was assembled');
          }
          return templateOrgRef.current.getTask(taskId);
        },
        ...(armExecutors.agentWorld ? { contentExecutor: armExecutors.agentWorld } : {}),
      });
    }

    const routedToolInvoker: ToolInvoker | undefined =
      armInvokers.agentWorld || armInvokers.agentDev || armInvokers.apollo
        ? new RoutingToolInvoker({ ...armInvokers })
        : undefined;
    if (routedToolInvoker) orgDeps.toolInvoker = routedToolInvoker;

    orgService = new OrgService(orgDeps);
    templateOrgRef.current = orgService;

    if (hasExternalArm && templateExecutor) {
      const executor = new RoutingOrgTaskExecutor({
        ...armExecutors,
        template: templateExecutor,
      });
      orgExecutor = executor;
      orgTaskWorker = new TaskWorker({
        org: orgService,
        executor,
        // A rejected runClaimed used to disappear without a trace (the task
        // stayed `running` forever). Surface it loudly; the task id is the
        // handle an operator needs.
        onError: (taskId, error) =>
          log.error('org-task-worker', 'runClaimed rejected', {
            taskId,
            error: error instanceof Error ? error.message : String(error),
            stack: error instanceof Error ? error.stack : undefined,
          }),
        // A finished run used to sit in in_progress until somebody opened the
        // board page (which syncs on load). Push the state instead: the card is
        // the only place the operator sees the outcome.
        onSettled: (orgTaskId) => projectSettledTask?.(orgTaskId),
      });
      orgTaskWorker.start();
      log.info('org-service', 'assembled', {
        durability,
        taskExecutor: 'routed',
        arms: [
          ...(armExecutors.agentWorld ? ['agent-world'] : []),
          ...(armExecutors.agentDev ? ['agent-dev'] : []),
          ...(armExecutors.apollo ? ['apollo'] : []),
          ...(armExecutors.chat ? ['chat'] : []),
          'template',
        ],
        agentWorldBaseUrl: agentWorldBaseUrl ?? null,
        agentDevBaseUrl: agentDevBaseUrl ?? null,
        actionStore: db ? 'sqlite' : 'memory',
      });
    } else {
      log.info('org-service', 'assembled', { durability, taskExecutor: 'not-assembled' });
    }

    // F5.2: scan registered daily/weekly goals on UTC windows. The cadence is
    // an operator setting: a test or a small deployment can scan faster, while
    // the default stays the one-minute production cadence. Bounds reject
    // mistyped values that would either hammer the scan (sub-second) or starve
    // goal delivery (over a day).
    let orgSchedulerIntervalMs: number;
    try {
      orgSchedulerIntervalMs = resolveOrgSchedulerIntervalMs(process.env.ZEUS_ORG_SCHEDULER_INTERVAL_MS);
    } catch (error) {
      throw new RuntimeBootError(error instanceof Error ? error.message : String(error));
    }
    const service = orgService;
    orgScheduler = new CronOrgScheduler({
      intervalMs: orgSchedulerIntervalMs,
      org: service,
      // P3-07b: goal tasks name no assignee; resolve the org's first active
      // agent employee (same roster the board dispatches through).
      resolveEmployee: (organizationId) =>
        rosterStore?.listEmployees(organizationId).find(e => e.type === 'agent' && e.status === 'active')?.id,
      ...(orgExecutor && orgTaskWorker
        ? {
            deliver: ({ taskId }: { taskId: string }) => {
              const claimed = service.claim(taskId);
              if (claimed.status === 'running') orgTaskWorker?.enqueue(taskId);
            },
          }
        : {}),
      onError: (goalId, error) =>
        log.error('org-scheduler', 'goal delivery failed', {
          goalId,
          error: error instanceof Error ? error.message : String(error),
          stack: error instanceof Error ? error.stack : undefined,
        }),
    });
    orgScheduler.start();
    log.info('org-scheduler', 'assembled', {
      intervalMs: orgSchedulerIntervalMs,
      timezone: 'UTC',
      execution: orgTaskWorker ? 'worker' : 'pending-only',
    });

    boardService = new BoardService({
      store: db ? new SqliteBoardStore(db) : new MemoryBoardStore(),
      // Every registered adapter is runnable: `unsupported` adapters never make
      // it into the registry. The ids here only turn a bare runtime assignee
      // into a targeted "create an employee" error.
      agents: () => runtimeRegistry.list().map((adapter) => adapter.id),
      // Roster employees are the assignable actors: human + agent(employee).
      // Org-scoped when the caller names an org, otherwise every org.
      employees: async (organizationId?: string) =>
        rosterStore
          ? organizationId
            ? rosterStore.listEmployees(organizationId)
            : rosterStore.listAllEmployees()
          : [],
      // A card that names no org still has to land somewhere visible; the first
      // organization is the same fallback scheduled prompts already use.
      defaultOrganizationId: () => orgService?.listOrganizations()[0]?.id,
      // Column changes are announced, not interpreted: the scheduled side owns
      // what a change means (trigger model v2).
      onStatusChange: change => onBoardStatusChange?.(change),
    });
    // Now that both halves exist, wire the push side: a settled org task walks
    // back to its card without waiting for anyone to open the board page.
    {
      const board = boardService;
      const org = orgService;
      projectSettledTask = (orgTaskId: string) => {
        const card = board.list().find((candidate) => candidate.execution?.orgTaskId === orgTaskId);
        if (!card) return;
        try {
          syncBoardTask(
            {
              board,
              org,
              ...(apolloRunsStore ? { runs: apolloRunsStore } : {}),
            },
            card.id,
          );
        } catch (error) {
          // A projection that throws must not read as a failed run.
          log.warn('board-service', 'projection failed', {
            card: card.id,
            orgTaskId,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      };
    }
    log.info('board-service', 'assembled', {
      store: db ? 'sqlite' : 'memory',
      page: '/board',
    });
    boardComments = {
      comments: db ? new SqliteBoardCommentStore(db) : new MemoryBoardCommentStore(),
      employees: () => (rosterStore ? rosterStore.listAllEmployees() : []),
    };

    // Operator-defined scheduled prompts. A fire answers the prompt directly:
    // the runtime is spawned in a scratch directory and its text is the product.
    // Nothing here touches the board, the org task queue or a git worktree — a
    // "list ten words every evening" job has no reviewer and no repository.
    if (orgService) {
      const runKeep = Number(process.env.ZEUS_PROMPT_RUN_KEEP);
      const keepRuns = Number.isInteger(runKeep) && runKeep > 0 ? runKeep : undefined;
      const scheduledStore = db
        ? new SqliteScheduledPromptStore(db, keepRuns !== undefined ? { keepRuns } : {})
        : new MemoryScheduledPromptStore(keepRuns !== undefined ? { keepRuns } : {});
      // Runs whose prompt was deleted before the cascade existed are unreachable
      // from every surface. One cheap sweep on boot, and the count is logged so a
      // regression (cascade removed) shows up as a non-zero number next restart.
      const orphans = scheduledStore.deleteOrphans();
      if (orphans > 0) log.info('scheduled-prompts', 'dropped orphan runs', { orphans });
      // A run left `running` by a dead process can never finish: its child is
      // gone. Say so instead of letting the console claim it is still working.
      const interrupted = scheduledStore.reconcileInterruptedRuns();
      if (interrupted > 0) log.warn('scheduled-prompts', 'reconciled interrupted runs', { count: interrupted });
      // 6.3 / P4-36: must run AFTER reconcileInterruptedRuns() so interrupted
      // run rows are already settled to failed and align without blind replay.
      const eventQueueRecovery = scheduledStore.reconcileEventDeliveries(new Date().toISOString());
      if (eventQueueRecovery.requeued > 0 || eventQueueRecovery.pruned > 0) {
        log.info('scheduled-prompts', 'reconciled event delivery queue', eventQueueRecovery);
      }
      const defaultOrganizationId =
        process.env.ZEUS_SCHEDULED_ORG?.trim() || orgService.listOrganizations()[0]?.id;
      if (defaultOrganizationId) {
        const scheduledRuntime = process.env.ZEUS_SCHEDULED_RUNTIME?.trim() || 'doubao';
        const promptExecutor = createPromptExecutor({
          spawn: hostSpawn,
          resolveAdapter: id => runtimeRegistry.get(id),
          runsRoot: process.env.ZEUS_PROMPT_RUNS_DIR?.trim()
            || join(dbFile ? dirname(dbFile) : process.cwd(), 'prompt-runs'),
          defaultRuntime: scheduledRuntime,
          // A throttled primary must not leave the 09:00 row dead: try the other
          // installed CLI once. The default is whichever of the two is not the
          // primary, so flipping ZEUS_SCHEDULED_RUNTIME keeps a working pair.
          // ZEUS_SCHEDULED_FALLBACK_RUNTIME='' disables the fallback.
          fallbackRuntime:
            process.env.ZEUS_SCHEDULED_FALLBACK_RUNTIME === undefined
              ? scheduledRuntime === 'doubao'
                ? 'codebuddy'
                : 'doubao'
              : process.env.ZEUS_SCHEDULED_FALLBACK_RUNTIME.trim(),
        });
        const fire = (prompt: ScheduledPrompt, context?: ScheduledTriggerContext) =>
          promptExecutor.run(prompt, context);
        // One fire per prompt at a time, shared by the clock, the events and
        // the manual button: the runtime CLI serializes concurrent calls
        // anyway, and a silent queue is worse than an explicit refusal.
        const fireGuard = new ScheduledFireGuard();
        // 6.10 / P4-43: when a run settles (done or failed), push one signed
        // `scheduled.run` event to the decision webhook subscriptions — same
        // registry, same signing headers; receivers tell the channels apart
        // by `type`. No subscriptions registered means notify() is a no-op.
        const runNotifier = decisionWebhookStore
          ? new ScheduledRunNotifier({
            store: decisionWebhookStore,
            // 6.13: a failed settle reads the newest runs back to decide
            // whether this failure is the one that reaches the streak threshold.
            listRuns: promptId => scheduledStore.listRuns(promptId),
          })
          : undefined;
        const onRunSettled: ScheduledRunSettledHook | undefined = runNotifier
          ? (prompt, run) => runNotifier.notify(prompt, run)
          : undefined;
        // Inbound webhooks need their own token; ZEUS_INTERNAL_TOKEN must not
        // double as a public webhook credential. A too-short token is refused
        // loudly and leaves the face unmounted (fail-closed).
        const webhookTokenRaw = process.env.ZEUS_SCHEDULED_WEBHOOK_TOKEN?.trim() || '';
        const webhookToken = webhookTokenRaw.length >= 24 ? webhookTokenRaw : undefined;
        if (webhookTokenRaw && !webhookToken) {
          log.warn(
            'scheduled-webhook',
            'ZEUS_SCHEDULED_WEBHOOK_TOKEN is shorter than 24 characters; inbound webhook face stays unmounted',
          );
        }
        const webhookTrigger = webhookToken
          ? new ScheduledWebhookTrigger({
            store: scheduledStore,
            fire,
            guard: fireGuard,
            onRunSettled,
            onError: (prompt, error) =>
              log.error('scheduled-webhook', 'fire failed', {
                id: prompt.id,
                name: prompt.name,
                error: error instanceof Error ? error.message : String(error),
              }),
          })
          : undefined;
        scheduledPrompts = {
          store: scheduledStore,
          fire,
          guard: fireGuard,
          defaultOrganizationId,
          runtimes: () => runtimeRegistry.list().map(adapter => adapter.id),
          onRunSettled,
          ...(webhookToken && webhookTrigger ? { webhookToken, webhookTrigger } : {}),
        };
        // Trigger model v2: event prompts. The dispatcher matches the event to
        // the prompts that answer it and runs them; it never decides what an
        // event means.
        const eventTrigger = new ScheduledEventTrigger({
          store: scheduledStore,
          fire,
          guard: fireGuard,
          onRunSettled,
          onError: (prompt, error) =>
            log.error('scheduled-event', 'fire failed', {
              id: prompt.id,
              name: prompt.name,
              error: error instanceof Error ? error.message : String(error),
            }),
        });
        scheduledEventTrigger = eventTrigger;
        eventTrigger.start();
        // The adapter decides what a column change means (a card entering
        // review, done, in_progress or blocked becomes an event); the
        // dispatcher enqueues and serially runs the prompts that answer it.
        onBoardStatusChange = change => {
          const event = boardStatusEvent(change);
          if (!event) return;
          // 6.4: a delivery dropped at the queue cap (or on a disabled prompt)
          // only existed as a row in SQLite; the operator could not see why the
          // event never ran. One warn line per drop makes it observable.
          void eventTrigger
            .handle(event)
            .then(result => {
              if (result.dropped.length > 0) {
                log.warn('scheduled-event', 'deliveries dropped', {
                  event: event.name,
                  card: change.task.id,
                  dropped: result.dropped.map(row => ({ promptId: row.id, eventKey: row.eventKey, reason: row.reason })),
                });
              }
            })
            .catch((error: unknown) => {
              log.warn('scheduled-event', 'dispatch failed', {
                event: event.name,
                card: change.task.id,
                error: error instanceof Error ? error.message : String(error),
              });
            });
        };
        scheduledPromptRunner = new ScheduledPromptRunner({
          store: scheduledStore,
          fire,
          guard: fireGuard,
          onRunSettled,
          onError: (prompt, error) =>
            log.error('scheduled-prompt', 'fire failed', {
              id: prompt.id,
              name: prompt.name,
              error: error instanceof Error ? error.message : String(error),
            }),
          onCalendarCoverageGap: message => log.warn('scheduled-prompt', message),
        });
        scheduledPromptRunner.start();
        log.info('scheduled-prompt', 'runner started', {
          prompts: scheduledStore.list().length,
          organization: defaultOrganizationId,
          store: db ? 'sqlite' : 'memory',
        });
      } else {
        log.warn('scheduled-prompt', 'no organization assembled; the face stays unmounted');
      }
    }

    // T0-M9a/M9b: office chat windows (employee × runtime). Durable when a DB
    // is open; employees come from the same roster the board dispatches
    // through, and the runtime list is the registry — never a hard-coded pair.
    if (orgService) {
      const chatRunsRoot =
        process.env.ZEUS_CHAT_RUNS_DIR?.trim()
        || join(dbFile ? dirname(dbFile) : process.cwd(), 'chat-runs');
      // T0-M10c: private conversation workspaces live beside the chat runs
      // (never in the system /tmp, which is cleaned across reboots).
      const chatWorkspacesRoot =
        process.env.ZEUS_CHAT_WORKSPACES_DIR?.trim()
        || join(dbFile ? dirname(dbFile) : process.cwd(), 'chat-workspaces');
      const chatPermissionTtlRaw = Number(process.env.ZEUS_CHAT_PERMISSION_TTL_MS);
      const chatPermissionTtlMs =
        Number.isFinite(chatPermissionTtlRaw) && chatPermissionTtlRaw > 0 ? chatPermissionTtlRaw : undefined;
      const chatDefaultRuntime = process.env.ZEUS_CHAT_DEFAULT_RUNTIME?.trim() || 'doubao';
      const chatFallbackRuntime =
        process.env.ZEUS_CHAT_FALLBACK_RUNTIME === undefined
          ? chatDefaultRuntime === 'doubao'
            ? 'codebuddy'
            : 'doubao'
          : process.env.ZEUS_CHAT_FALLBACK_RUNTIME.trim();
      // T0-M10a a6: the chat allow-list (three states, fail-closed). Resolved
      // once at boot against the registry; a bare `*` opens to every registered
      // runtime, an explicit empty string is a config error that allows nothing.
      const chatAllowlist = resolveChatAllowedRuntimes(
        process.env.ZEUS_CHAT_ALLOWED_RUNTIMES,
        runtimeRegistry.list().map(adapter => adapter.id),
      );
      if (chatAllowlist.misconfigured) {
        log.warn('chat', 'ZEUS_CHAT_ALLOWED_RUNTIMES is an empty string; failing closed — no runtime may run in chat');
      }
      // Fallback happens inside the one-shot executor, below every HTTP route, so
      // the route-level allow-list cannot see it. If the configured fallback is
      // not on the allow-list, treat it as unset: rate-limit means "fail", never
      // a silent hop to a runtime the operator did not allow (design §2.5.3 #4).
      const chatFallbackAllowed =
        chatFallbackRuntime && chatAllowlist.allowed.has(chatFallbackRuntime) ? chatFallbackRuntime : '';
      if (chatFallbackRuntime && !chatFallbackAllowed) {
        log.warn('chat', 'fallback runtime is not on the allow-list; fallback disabled', {
          fallbackRuntime: chatFallbackRuntime,
        });
      }
      const chatAcpRuntimes = runtimeRegistry
        .list()
        .filter(adapter => adapter.capabilities.acp === true)
        .map(adapter => adapter.id);
      const chatTimeoutRaw = Number(process.env.ZEUS_CHAT_TURN_TIMEOUT_MS);
      const chatTimeoutMs = Number.isFinite(chatTimeoutRaw) && chatTimeoutRaw > 0 ? chatTimeoutRaw : undefined;
      // T0-M10b b5: concurrency caps. Unset, 0 or unparseable keeps chat
      // unlimited (the default); a full cap refuses the turn with 409
      // CHAT_CONCURRENCY_LIMIT instead of queueing it.
      const readChatCap = (name: string, raw: string | undefined): number => {
        if (raw === undefined || raw.trim() === '') return 0;
        const parsed = Number(raw);
        if (!Number.isFinite(parsed) || parsed < 0) {
          log.warn('chat', `${name} is not a non-negative number; chat stays unlimited`, { value: raw });
          return 0;
        }
        return Math.floor(parsed);
      };
      const chatMaxRunningTurns = readChatCap('ZEUS_CHAT_MAX_RUNNING_TURNS', process.env.ZEUS_CHAT_MAX_RUNNING_TURNS);
      const chatMaxRunningTurnsPerEmployee = readChatCap(
        'ZEUS_CHAT_MAX_RUNNING_TURNS_PER_EMPLOYEE',
        process.env.ZEUS_CHAT_MAX_RUNNING_TURNS_PER_EMPLOYEE,
      );
      const boardBaseUrl = `http://127.0.0.1:${process.env.ZEUS_PORT?.trim() || '8787'}`;
      const mcpBin = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'bin', 'zeus.mjs');
      const boardMcpServers = (): unknown[] => {
        if (!boardAgentToken) return [];
        return [{
          type: 'stdio',
          name: 'zeus-board',
          command: process.execPath,
          args: [mcpBin, 'mcp', '--profile', 'board', '--base-url', boardBaseUrl],
          env: [{ name: 'ZEUS_MCP_TOKEN', value: boardAgentToken }],
        }];
      };
      if (!boardAgentToken) {
        log.warn('chat', 'ZEUS_BOARD_AGENT_TOKEN is unset; board MCP tools are not attached to ACP sessions');
      }
      const turnExecutor = createChatTurnExecutor({
        spawn: hostSpawn,
        resolveAdapter: id => runtimeRegistry.get(id),
        runsRoot: chatRunsRoot,
        defaultRuntime: chatDefaultRuntime,
        fallbackRuntime: chatFallbackAllowed,
        ...(chatTimeoutMs !== undefined ? { timeoutMs: chatTimeoutMs } : {}),
        env: () => ({ ZEUS_BOARD_URL: boardBaseUrl }),
      });
      // Chat retention: the newest N rows per conversation survive, older rows
      // are trimmed on write. Unset / non-positive keeps the store default.
      const chatEventKeepRaw = Number(process.env.ZEUS_CHAT_EVENT_KEEP);
      const chatEventKeep = Number.isInteger(chatEventKeepRaw) && chatEventKeepRaw > 0 ? chatEventKeepRaw : undefined;
      const chatMessageKeepRaw = Number(process.env.ZEUS_CHAT_MESSAGE_KEEP);
      const chatMessageKeep = Number.isInteger(chatMessageKeepRaw) && chatMessageKeepRaw > 0 ? chatMessageKeepRaw : undefined;
      // The caps are leak stoppers, not a capacity lever, so a trim that drops
      // rows is worth surfacing — but a chatty conversation trims on every
      // append once it is at cap, so throttle to one report per conversation
      // and kind per minute.
      const chatTrimReportedAt = new Map<string, number>();
      const chatRetention = {
        ...(chatEventKeep !== undefined ? { keepEvents: chatEventKeep } : {}),
        ...(chatMessageKeep !== undefined ? { keepMessages: chatMessageKeep } : {}),
        onTrim: (trim: ChatTrimEvent) => {
          const key = `${trim.conversationId}:${trim.kind}`;
          const nowMs = Date.now();
          const last = chatTrimReportedAt.get(key) ?? 0;
          if (nowMs - last < 60_000) return;
          chatTrimReportedAt.set(key, nowMs);
          log.info('chat-retention', `trimmed ${trim.dropped} ${trim.kind} rows (keep ${trim.keep})`, {
            conversationId: trim.conversationId,
            kind: trim.kind,
            dropped: trim.dropped,
            keep: trim.keep,
          });
        },
      };
      // One store instance shared by the HTTP routes and the turn service, so the
      // rows the turn service writes are the rows the routes read back.
      const chatStore = db
        ? new SqliteChatStore(db, undefined, chatRetention)
        : new MemoryChatStore(undefined, chatRetention);
      const chatIdentity = db
        ? new SqliteChatIdentityStore(db)
        : new MemoryChatIdentityStore(undefined, messageId => {
            const message = chatStore.getMessage(messageId);
            return message ? { conversationId: message.conversationId, seq: message.seq ?? 0 } : undefined;
          });
      const chatHub = new ChatTurnEventHub();
      const turnRegistry = new TurnRegistry();
      const resolveTaskAnchorForChat = (kind: ChatTaskAnchor['kind'], objectId: string): ChatTaskAnchor | undefined => {
        if (kind === 'board_card') {
          const card = boardService?.list().find(task => task.id === objectId);
          if (!card) return undefined;
          return {
            kind,
            objectId: card.id,
            title: card.title,
            status: card.status,
            organizationId: card.organizationId ?? '',
            ...(card.description ? { description: card.description } : {}),
            ...(card.acceptance ? { acceptance: card.acceptance } : {}),
            ...(card.repo ? { constraints: `repo: ${card.repo}` } : {}),
          };
        }
        const task = orgService?.listTasks().find(item => item.id === objectId);
        if (!task) return undefined;
        const payload = task.payload && typeof task.payload === 'object' && !Array.isArray(task.payload)
          ? task.payload as Record<string, unknown>
          : undefined;
        const pickText = (...keys: string[]): string | undefined => {
          for (const key of keys) {
            const value = payload?.[key];
            if (typeof value === 'string' && value.trim()) return value.trim();
          }
          return undefined;
        };
        const description = pickText('description', 'objective', 'summary', 'goal')
          ?? (typeof task.payload === 'string' && task.payload.trim() ? task.payload.trim() : undefined)
          ?? (task.payload !== undefined ? JSON.stringify(task.payload).slice(0, 1_000) : undefined);
        const constraints = pickText('constraints', 'acceptance', 'acceptanceCriteria');
        return {
          kind,
          objectId: task.id,
          title: task.title,
          status: task.status,
          organizationId: task.organizationId,
          ...(description ? { description } : {}),
          ...(constraints ? { constraints } : {}),
        };
      };
      const turnService = new ChatTurnService({
        store: chatStore,
        hub: chatHub,
        registry: turnRegistry,
        runsRoot: chatRunsRoot,
        workspacesRoot: chatWorkspacesRoot,
        workspaceAllowedRepos: () => allowedReposFromEnv(),
        ...(chatPermissionTtlMs !== undefined ? { permissionTtlMs: chatPermissionTtlMs } : {}),
        defaultRuntime: chatDefaultRuntime,
        fallbackRuntime: chatFallbackAllowed,
        oneShotExecutor: turnExecutor,
        mcpServers: boardMcpServers,
        ...(chatTimeoutMs !== undefined ? { timeoutMs: chatTimeoutMs } : {}),
        ...(chatMaxRunningTurns > 0 ? { maxRunningTurns: chatMaxRunningTurns } : {}),
        ...(chatMaxRunningTurnsPerEmployee > 0 ? { maxRunningTurnsPerEmployee: chatMaxRunningTurnsPerEmployee } : {}),
        resolveEmployee: (employeeId: string) => rosterStore?.listAllEmployees().find(employee => employee.id === employeeId),
        resolveSkills: (skillIds: readonly string[]) => skillIds.flatMap(skillId => {
          const spec = skillCatalogStore?.get(skillId);
          return spec && spec.status === 'active' ? [{ id: spec.id, instructions: spec.instructions }] : [];
        }),
        resolveProjectionContext: (conversation, employeeId) => {
          const link = chatStore.listConversationLinks(conversation.id)
            .find(item => item.role === 'primary' && (item.kind === 'board_card' || item.kind === 'org_task'));
          const anchor = link ? resolveTaskAnchorForChat(link.kind as ChatTaskAnchor['kind'], link.objectId) : undefined;
          const employees = rosterStore?.listAllEmployees() ?? [];
          const byId = new Map(employees.map(employee => [employee.id, employee]));
          const participants = chatIdentity.listMembers(conversation.id).flatMap(member => {
            const employee = byId.get(member.employeeId);
            if (!employee) return [];
            return [{
              employeeId: employee.id,
              name: employee.name,
              staffId: employee.staffId,
              type: employee.type,
              role: member.role,
              ...(member.policy ? { policy: member.policy } : {}),
              state: member.state,
            }];
          });
          const target = byId.get(employeeId);
          return {
            ...(anchor ? { anchor } : {}),
            participants,
            workspace: {
              kind: conversation.workspaceKind ?? 'private',
              ...(conversation.workspaceLabel ? { label: conversation.workspaceLabel } : {}),
              permissionMode: conversation.permissionMode ?? 'ask',
              allowedTools: target?.profile?.allowedTools ?? [],
              blockedTools: target?.profile?.blockedTools ?? [],
            },
          };
        },
        env: () => ({ ZEUS_BOARD_URL: boardBaseUrl }),
      });
      // M10c: repo binding status for a repo-mode conversation — branch/dirty
      // from the same describe the picker uses, plus a same-repo active-run
      // warning from the board (warn only, never blocks).
      const chatWorkspaceRepoStatus = async (repoPath: string) => {
        const [descriptor] = await listWorkspaceRepos([repoPath]);
        const activeRuns = boardService
          ? boardService.list().filter(task => task.status === 'in_progress' && task.repo === repoPath).length
          : 0;
        return {
          branch: descriptor?.branch ?? null,
          head: descriptor?.head ?? null,
          dirty: descriptor?.dirty ?? null,
          detail: descriptor?.detail ?? '',
          activeRuns,
        };
      };
      const chatMetrics = new ChatLatencyRecorder();
      chat = {
        store: chatStore,
        identity: chatIdentity,
        meetings: meetingsStore,
        ...(decisionService ? { decisions: decisionService } : {}),
        ...(runtime.memoryStore ? { memory: runtime.memoryStore } : {}),
        ...(orgService ? { org: orgService } : {}),
        metrics: chatMetrics,
        ...(runtime.auditSink ? { audit: runtime.auditSink } : {}),
        employees: () => (rosterStore ? rosterStore.listAllEmployees() : []),
        teams: () => (orgService?.listOrganizations() ?? []).flatMap(org => rosterStore?.listTeams(org.id) ?? []),
        runtimes: () => runtimeRegistry.list().map(adapter => adapter.id),
        allowedRuntimes: () => chatAllowlist.allowed,
        acpRuntimes: () => chatAcpRuntimes,
        defaultRuntime: chatDefaultRuntime,
        fallbackRuntime: chatFallbackAllowed,
        defaultOrganizationId: () => orgService?.listOrganizations()[0]?.id,
        workspacesRoot: chatWorkspacesRoot,
        runsRoot: chatRunsRoot,
        workspaceAllowedRepos: () => allowedReposFromEnv(),
        workspaceRepoStatus: chatWorkspaceRepoStatus,
        resolveTaskAnchor: resolveTaskAnchorForChat,
        turnService,
        hub: chatHub,
        ...(skillCatalogStore ? { skills: (id: string) => skillCatalogStore?.get(id) } : {}),
        ...(skillCatalogStore ? { listSkills: () => skillCatalogStore?.list() ?? [] } : {}),
      };
      // A turn left `running` by a previous process is unrecoverable — its child
      // is gone. Drain it to `interrupted` (with a system note) before the routes
      // mount so no client ever subscribes to a turn that can never finish.
      const interrupted = reconcileInterruptedTurns(chat.store);
      if (interrupted > 0) log.warn('chat', 'reconciled interrupted turns', { count: interrupted });
      const recoveredQueued = turnService.recoverQueuedTurns();
      if (recoveredQueued > 0) log.info('chat', 'recovered queued turns', { count: recoveredQueued });
      log.info('chat', 'assembled', {
        store: db ? 'sqlite' : 'memory',
        defaultRuntime: chatDefaultRuntime,
        fallbackRuntime: chatFallbackAllowed || 'off',
        allowedRuntimes: [...chatAllowlist.allowed],
        runsRoot: chatRunsRoot,
        maxRunningTurns: chatMaxRunningTurns,
        maxRunningTurnsPerEmployee: chatMaxRunningTurnsPerEmployee,
      });
    }

    // Apollo control plane: task projection/audit/export/budget over the same
    // org task model, plus the frozen Roles/Teams/Profiles CRUD (P3-06). The
    // live board and org flows use /api/v1/board/* and /api/v1/org/* and never
    // call this DAG face, so its code stays but it mounts only on request:
    // ZEUS_APOLLO_CONTROL=1. The two read helpers the pages do call
    // (/api/v1/apollo/repos, /api/v1/apollo/runtimes) are mounted from
    // server.ts without these stores. Roles/teams live beside the SQLite file
    // as user-level JSON stores; without a DB there is no durable run evidence,
    // so the API is not mounted in pure in-memory mode either way.
    const apolloControlEnabled = process.env.ZEUS_APOLLO_CONTROL?.trim() === '1';
    if (db && dbFile && orgService) {
      if (!apolloControlEnabled) {
        log.info('apollo-control-plane', 'dormant face not mounted', { optIn: 'ZEUS_APOLLO_CONTROL=1' });
      } else {
        const dataDirectory = dirname(dbFile);
        const roles = new RoleStore(dataDirectory);
        const teams = new TeamStore(dataDirectory, (id: string) => roles.getRole(id));
        const profiles = new ProfileStore(dataDirectory);
        apolloControlPlane = { roles, teams, profiles };
        apolloTaskLifecycle = new TaskLifecycleService({
          org: orgService,
          runs: new SqliteApolloRunStore(db),
          handoffs: new SqliteApolloHandoffStore(db),
          audit: new SqliteKernelAuditStore(db),
          roles,
          teams,
          profiles,
          ...(armExecutors.apollo ? { executor: armExecutors.apollo } : {}),
        });
        log.info('apollo-control-plane', 'assembled', {
          store: 'sqlite',
          audit: 'apollo_audit_events',
          tasks: 'org_tasks',
        });
      }
    }
  }

  // Operator sign-in through model-hub. Assembled only when the hub has issued
  // this product a project token AND the operator face exists at all: a session
  // authorizes the operator routes, so without ZEUS_INTERNAL_TOKEN it would
  // authorize nothing and the endpoints would be dead weight.
  //
  // The session key falls back to a derivation of the operator token rather
  // than a random per-boot value: a random one would sign every browser out on
  // each restart, which reads as a broken login. Deriving it means rotating the
  // operator token also signs people out - which is what rotating it is for.
  const hubProjectToken = process.env.MODEL_HUB_TOKEN?.trim();
  const hubAuth =
    hubProjectToken && process.env.ZEUS_INTERNAL_TOKEN
      ? new HubAuth({
          hubUrl: process.env.MODEL_HUB_URL?.trim() || 'http://127.0.0.1:8791',
          ...(process.env.MODEL_HUB_PUBLIC_URL?.trim()
            ? { hubPublicUrl: process.env.MODEL_HUB_PUBLIC_URL.trim() }
            : {}),
          clientId: process.env.MODEL_HUB_SSO_CLIENT_ID?.trim() || 'zeus',
          projectToken: hubProjectToken,
          sessionSecret:
            process.env.ZEUS_HUB_SESSION_SECRET?.trim() ||
            createHmac('sha256', process.env.ZEUS_INTERNAL_TOKEN)
              .update('zeus-hub-session')
              .digest('hex'),
        })
      : undefined;

  // The start primitive owns the bind defaults (loopback:8787, design-http-transport
  // §2.1); ZEUS_HOST / ZEUS_PORT only override them, so the process entry and the
  // published `zeus/http` API cannot drift into two different answers.
  const app = await startServer({
    registry: runtime.registry,
    signer,
    // One line on stderr at boot is not a record an operator can consult later, so
    // the fact the loader knows - whether this key survives a restart - is passed
    // down and reported by the two faces that answer "which key is this?".
    rosterKey: { keyId: signer.keyId, source: ephemeral ? 'ephemeral' : 'configured' },
    ...(process.env.ZEUS_INTERNAL_TOKEN !== undefined ? { internalToken: process.env.ZEUS_INTERNAL_TOKEN } : {}),
    ...(hubAuth ? { hubAuth } : {}),
    ...(process.env.SERVICE_IDENTITY_VERIFY_KEY
      ? { serviceIdentityVerifyKey: process.env.SERVICE_IDENTITY_VERIFY_KEY }
      : {}),
    ...(boardAgentToken ? { boardAgentToken } : {}),
    ...(process.env.ZEUS_CORS_ORIGINS
      ? { corsOrigins: process.env.ZEUS_CORS_ORIGINS.split(',').map(s => s.trim()).filter(s => s.length > 0) }
      : {}),
    version: pkg.version,
    orchestrator: runtime.orchestrator,
    dagRunner: runtime.dagRunner,
    oversight: runtime.oversight,
    metrics: runtime.metrics,
    ...(process.env.ZEUS_METRICS_TOKEN ? { metricsToken: process.env.ZEUS_METRICS_TOKEN } : {}),
    progressHub: runtime.progressHub,
    ...(runtime.decisionTraceBuffer ? { decisionTraceBuffer: runtime.decisionTraceBuffer } : {}),
    // TracePort v1 §5 (D-5): same instance serves the cross-intent query face.
    ...(runtime.traceExporter ? { traceExporter: runtime.traceExporter } : {}),
    // design-evals W4-2: the eval-runs store is written by the offline runner
    // (opt-in --runs-file); the serve process only mounts the read face over
    // the same file. Unset = the query endpoint is not mounted.
    ...(process.env.ZEUS_EVAL_RUNS_FILE
      ? { evalRunsStore: new JsonlEvalRunsStore(process.env.ZEUS_EVAL_RUNS_FILE) }
      : {}),
    ...(sseMaxStreams !== undefined ? { sseMaxStreams } : {}),
    ...(sseAttachGraceMs !== undefined ? { sseAttachGraceMs } : {}),
    // Transport faults whose HTTP/JSON-RPC body stays generic keep their raw
    // detail here; the logger's redaction sink is the only place it lands.
    log: (event, msg, fields) => {
      log.error(event, msg, fields);
    },
    // deferred #42: replay/approve-resume read the out-window archive when the
    // state table misses; the retention mode is surfaced on replay misses so an
    // eviction-mode 404 is not mistaken for "never existed".
    ...(runtime.intentArchive ? { intentArchive: runtime.intentArchive } : {}),
    retention: runtime.retention,
    ...(runtime.skillRegistry ? { skillRegistry: runtime.skillRegistry } : {}),
    ...(runtime.mentorshipLedger ? { mentorshipLedger: runtime.mentorshipLedger } : {}),
    ...(runtime.memoryStore ? { memoryStore: runtime.memoryStore } : {}),
    // Meeting API v1 (S4 write path). Local store, same directory the CLI uses;
    // the console decides through this face instead of writing JSON itself.
    meetingsStore,
    // MemoryPort v1 §7: cross-agent consumer face; unset env = face not mounted.
    // MemoryPort v1 §7: namespace-bound consumer tokens ("data-domain:token,..."
    // comma-separated); unset env = face not mounted at all (fail-closed).
    ...(memoryServiceTokens ? { memoryServiceTokens } : {}),
    memoryServiceAudit: (decision: 'memory-service-call', detail: string) =>
      runtime.auditSink?.({
        ts: new Date().toISOString(),
        executor: 'memory',
        decision,
        detail,
      }),
    // M-12: retract / forget-subject answer only once the erasure is durable.
    persistState: () => runtime.saveState(),
    ...(runtime.dataDomainStore ? { dataDomainStore: runtime.dataDomainStore } : {}),
    ...(runtime.dataDomainStore
      ? {
          dataDomainMcp: {
            dataDomainIds: (runtime.dataDomainStore.connections() ?? []).map(connection => connection.dataDomainId),
          },
        }
      : {}),
    // G6: the read-only runtime tool face (/api/mcp). The flag is constant —
    // the route self-gates on internalToken + a mounted backing store, so an
    // exporter-less, memory-less build still mounts nothing.
    runtimeToolsMcp: true,
    // Inbound A2A (design-inbound-a2a, deferred #19): publish Zeus' own agent
    // card when the runtime has a skill catalogue to advertise. The card URL is
    // the public-facing base (ZEUS_PUBLIC_URL when a reverse proxy fronts the
    // process, otherwise the bind defaults the start primitive owns).
    ...(runtime.skillRegistry
      ? {
          agentCard: {
            name: 'zeus',
            description: 'Zeus multi-agent runtime: aggregate intent fan-out and decision surface over pre-connected executors.',
            url: process.env.ZEUS_PUBLIC_URL ?? `http://${process.env.ZEUS_HOST ?? '127.0.0.1'}:${process.env.ZEUS_PORT ?? '8787'}`,
            version: pkg.version,
            capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
            defaultInputModes: ['application/json'],
            defaultOutputModes: ['application/json'],
            skills: runtime.skillRegistry.list().map(spec => ({
              id: spec.id,
              name: spec.name,
              description: spec.description ?? '',
              tags: spec.tags ?? [],
            })),
          },
          inboundAudit: entry => {
            process.stderr.write(mirrorAuditEntry(entry));
          },
        }
      : {}),
    // E6.4: the two data domains, their tenant scopes and the grants between them.
    ...(runtime.domainGrants ? { domainGrants: runtime.domainGrants } : {}),
    dataDomainAudit: runtime.dataDomainAudit,
    // E3.5 / deferred #14: enterprise write credentials (issue + replay ledger).
    ...(runtime.operatorGrantLedger ? { operatorGrantLedger: runtime.operatorGrantLedger } : {}),
    operatorGrantAuthority: runtime.operatorGrantAuthority,
    operatorGrantAudit: runtime.operatorGrantAudit,
    // deferred #33: issuing an execution delegation is audited separately from
    // the dispatch it authorizes - without this bridge the issuance endpoint
    // hands out tickets while the trail stays silent (inject tests cannot see
    // the process entry, deferred #25 discipline).
    executionDelegationAudit: runtime.executionDelegationAudit,
    // Self-host loop step 5: the operator-facing delegation-contract face.
    ...(runtime.delegationContracts ? { delegationContracts: runtime.delegationContracts } : {}),
    ...(runtime.watches ? { watches: runtime.watches } : {}),
    runWatchTick: runtime.runWatchTick,
    delegationContractAudit: runtime.delegationContractAudit,
    ...(runtime.connectorRegistry ? { connectorRegistry: runtime.connectorRegistry } : {}),
    ...(runtime.auditFile ? { auditFile: runtime.auditFile } : {}),
    ...(runtime.auditSink ? { chatAudit: runtime.auditSink } : {}),
    // The route is conditional on the port being present, so this is the line
    // that decides whether an operator can read the trend at all.
    ...(runtime.metricsHistory ? { metricsHistory: runtime.metricsHistory } : {}),
    runtimeStats: () => runtimeStats(runtime),
    // Same facts the boot log line prints, now readable over the bearer face.
    decisionStatus: {
      configured: decision.backend !== null,
      ...(decision.backendKind ? { kind: decision.backendKind } : {}),
      ...(decision.backend ? { model: decision.backend.model } : {}),
      arbitration: { enabled: decision.backend !== null },
      judge: {
        enabled: decision.judgeEnabled,
        ...(decision.judgeThreshold !== undefined ? { threshold: decision.judgeThreshold } : {}),
        ...(decision.allowUncalibratedJudge !== undefined
          ? { allowUncalibrated: decision.allowUncalibratedJudge }
          : {}),
      },
    },
    ...(decision.hubTest ? { hubTest: decision.hubTest } : {}),
    // E2.6: the same pluggable backend that drives arbitration also powers
    // operator intent recognition. Recognition is plan-only and the model is
    // only consulted when the caller explicitly opts in (useModel: true).
    ...(decision.backend ? { decisionBackend: decision.backend } : {}),
    // Decision API v1 (T-M1-06): present only when the service assembled above.
    ...(decisionService ? { decisionService } : {}),
    // Decision webhook registry (push events), mounted only when seeded above.
    ...(decisionWebhookStore ? { decisionWebhookStore } : {}),
    // Org API v1 (T-M2): present only when assembled above. T-M7-02 passes the
    // channel executor + async worker when the agent-world adapter is configured.
    ...(orgService ? { orgService } : {}),
    ...(orgExecutor ? { orgExecutor } : {}),
    ...(orgTaskWorker ? { orgTaskWorker } : {}),
    ...(rosterService ? { rosterService } : {}),
    ...(skillCatalogStore ? { skillCatalog: skillCatalogStore } : {}),
    ...(boardService ? { boardService } : {}),
    ...(boardComments ? { boardComments } : {}),
    ...(scheduledPrompts ? { scheduledPrompts } : {}),
    ...(chat ? { chat } : {}),
    ...(apolloRunsStore ? { apolloRunsStore } : {}),
    ...(apolloTaskLifecycle ? { apolloTaskLifecycle } : {}),
    ...(apolloControlPlane ? { apolloControlPlane } : {}),
  }, {
    ...(process.env.ZEUS_HOST ? { host: process.env.ZEUS_HOST } : {}),
    ...(process.env.ZEUS_PORT ? { port: Number(process.env.ZEUS_PORT) } : {}),
  });
  // Report the address the socket actually bound rather than the one requested:
  // with ZEUS_PORT=0 the two differ, and this line is where an operator learns
  // which port to point a client at.
  const bound = app.server.address();
  const boundLabel = typeof bound === 'object' && bound !== null ? `${bound.address}:${bound.port}` : String(bound);
  log.info('listening', undefined, {
    address: `http://${boundLabel}`,
    faces: `healthz, roster public${process.env.ZEUS_INTERNAL_TOKEN ? ', roster internal + H2 operator API' : ''}`,
  });

  let shuttingDown = false;
  const shutdown = async (signal: string, exitCode = 0): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info('shutdown-signal', undefined, { signal });
    try {
      await runtime.saveState();
      if (runtime.stateFile) log.info('runtime-state-saved', undefined, { file: runtime.stateFile });
    } catch (error) {
      log.error('runtime-state-save-failed', error instanceof Error ? error.message : String(error));
    }
    // M-10: release only after the final snapshot landed (or failed). A failed
    // atomic save leaves the prior file intact, so the lock may still be handed
    // to the next boot.
    try {
      await runtime.releaseLock();
    } catch (error) {
      log.error('runtime-state-unlock-failed', error instanceof Error ? error.message : String(error));
    }
    orgScheduler?.stop();
    scheduledEventTrigger?.stop();
    scheduledPromptRunner?.stop();
    await app.close();
    // Usage reports are fire-and-forget and the exit below is immediate: a
    // SIGTERM that arrives with a report still in flight would drop that row.
    // The drain is best-effort — a hub that cannot be reached must not hold
    // shutdown hostage.
    try {
      const { flushUsageReports } = await import('@bayjf/model-kit');
      await flushUsageReports();
    } catch {
      // Nothing to do: the process is already on its way out.
    }
    process.exit(exitCode);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  // A throw from outside a request handler (a hijacked SSE socket, a timer) has
  // nowhere to go: without this listener Node prints the stack and exits at
  // once, losing everything since the last save. Route it through the same
  // drain-and-save path, and keep the non-zero exit so the failure is visible.
  process.on('uncaughtException', error => {
    log.error('uncaught-exception', undefined, { stack: error.stack ?? String(error) });
    void shutdown('uncaughtException', 1);
  });
}

main().catch(error => {
  // A mistyped ZEUS_DATA_DOMAIN_ROOTS, an unusable tenant string or an unwritable
  // audit path are configuration facts, not bugs: emit the one line that names
  // what to change and leave the stack to everything else. The structured log
  // keeps the same semantics: named event, error class, message, exit 1.
  if (error instanceof RuntimeBootError || error instanceof DataDomainError || error instanceof RskConfigError) {
    log.error('boot-refused', error.message, { errorClass: error.constructor.name });
    process.exit(1);
  }
  log.error('boot-failed', error instanceof Error ? error.message : String(error), {
    stack: error instanceof Error ? error.stack : undefined,
  });
  process.exit(1);
});
