import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { CardFetchError, ExecutorConflictError, ExecutorRegistry, ExecutorRevokedError } from '../registry/registry.js';
import { projectInternalRoster, projectPublicRoster } from '../registry/roster.js';
import { publishRootKey, sealSnapshot, type RosterSigner, type SignedRosterSnapshot } from '../registry/signing.js';
import type { Orchestrator } from '../core/orchestrator/orchestrator.js';
import type { AggregationRule, FanOutRequest, FanOutResult } from '../core/orchestrator/types.js';
import { DagValidationError, topologicalLayers, type DagSpec, type DagNode } from '../core/orchestrator/dag.js';
import type { DagRunner } from '../core/orchestrator/dag-runner.js';
import type { OversightDesk } from '../oversight/oversight.js';
import type { EscalationKind, EscalationStatus } from '../oversight/types.js';
import type { ConcurrencyMetrics } from '../core/orchestrator/metrics.js';
import { ProgressHub } from '../core/orchestrator/progress.js';
import { settledCounts, streamViewFromProgress } from '../core/orchestrator/progress-view.js';
import { ReplayError, renderReplay, replayDecision, type DecisionReplay } from '../core/orchestrator/replay.js';
import { buildTraceTree, type DecisionTraceBuffer } from '../observability/trace.js';
import type { JsonlTraceExporter } from '../observability/exporter.js';
import { MAX_QUERY_LIMIT, queryTraceTrees } from '../observability/trace-query.js';
import type { JsonlEvalRunsStore } from '../evals/runs-store.js';
import { MAX_EVAL_RUN_QUERY_LIMIT, queryEvalRuns } from '../evals/runs-store.js';
import type { MetricsHistory } from '../observability/metrics-history.js';
import { PROMETHEUS_CONTENT_TYPE, renderPrometheusMetrics } from '../observability/prometheus.js';
import type { SkillRegistry } from '../skills/registry.js';
import type { MentorshipLedger } from '../skills/mentor.js';
import type { CompetencyCheck, MentorshipStatus } from '../skills/mentor.js';
import type { SkillStatus } from '../skills/types.js';
import { skillSpecInputFrom } from '../skills/spec-input.js';
import { SkillValidationError } from '../skills/validate-spec.js';
import { ConnectorError, type ConnectorRegistry } from '../mcp/connectors.js';
import type { ConnectorRecord, ConnectorStatus } from '../mcp/types.js';
import type { DecisionBackend, DecisionBackendKind } from '../decision/types.js';
import type { HubTestPort } from '../decision/hub-backend.js';
import { recognizeIntent } from '../intent/recognize.js';
import { readAuditLog } from '../dispatch/audit.js';
import { authorizeServiceCredential, verifyServiceCredential } from './service-identity.js';
import { AUDIT_DECISIONS, type AuditDecision, type AuditEntry } from '../dispatch/dispatcher.js';
import type { DecisionService } from '../core/index.js';
import type { ApolloRunStore, OrgService, OrgTaskExecutor, RosterService, TaskLifecycleService, TaskWorker } from '../core/index.js';
import {
  addWebhookRoute,
  approvalRoute,
  createDecisionRoute,
  deleteWebhookRoute,
  getDecisionRoute,
  getPolicyRoute,
  listDecisionsRoute,
  listWebhooksRoute,
  putPolicyRoute,
  replayRoute,
} from './decision-v1.js';
import {
  advanceRoute as advanceMeetingRoute,
  conveneRoute as conveneMeetingRoute,
  decideRoute as decideMeetingRoute,
  getMeetingRoute,
  listMeetingsRoute,
  markdownRoute as markdownMeetingRoute,
  openMeetingRoute,
  sayRoute as sayMeetingRoute,
} from './meetings-v1.js';
import type { MeetingStore } from '../meeting/store.js';
import type { DecisionWebhookStore } from '../core/decision-service/webhook.js';
import {
  applyThresholdsRoute,
  cancelTaskRoute,
  createEmployeeRoute,
  createOrganizationRoute,
  createTaskRoute,
  createTeamRoute,
  dispatchTaskRoute,
  getOrganizationRoute,
  getTaskRoute,
  createGoalRoute,
  deleteGoalRoute,
  getGoalRoute,
  listEmployeesRoute,
  listExperienceRoute,
  listGoalsRoute,
  listOrganizationsRoute,
  listSopsRoute,
  listTasksRoute,
  listTeamsRoute,
  listGoalTemplatesRoute,
  promoteExperienceRoute,
  resumeTaskRoute,
  updateEmployeeRoute,
  updateGoalRoute,
  updateTeamRoute,
} from './org-v1.js';
import {
  acceptBoardReviewRoute,
  createBoardTaskRoute,
  deleteBoardTaskRoute,
  getBoardArtifactRoute,
  getBoardTaskRoute,
  listBoardArtifactsRoute,
  listBoardParticipantsRoute,
  listBoardTaskCommentsRoute,
  createBoardTaskCommentRoute,
  listBoardTasksRoute,
  moveBoardTaskRoute,
  patchBoardTaskRoute,
  rejectBoardReviewRoute,
  runBoardTaskRoute,
  syncBoardTaskRoute,
} from './board-v1.js';
import type { BoardCommentRouteDeps } from './board-v1.js';
import {
  createScheduledPromptRoute,
  deleteScheduledPromptRoute,
  getScheduledPromptRoute,
  exportScheduledPromptRunRoute,
  listScheduledPromptRunsRoute,
  listScheduledPromptsRoute,
  parseScheduledPromptTextRoute,
  patchScheduledPromptRoute,
  receiveScheduledWebhookRoute,
  runScheduledPromptRoute,
} from './scheduled-prompts-v1.js';
import type { ScheduledPromptDeps } from './scheduled-prompts-v1.js';
import {
  answerChatPermissionRoute,
  cancelChatTurnRoute,
  createChatConversationRoute,
  deleteChatConversationRoute,
  getChatConversationRoute,
  listChatConversationsRoute,
  listChatEmployeesRoute,
  listChatSkillsRoute,
  listChatMessagesRoute,
  patchChatConversationRoute,
  postChatMessageRoute,
  retryChatTurnRoute,
  switchChatWorkspaceRoute,
} from './chat-v1.js';
import type { ChatDeps } from './chat-v1.js';
import { streamChatTurnEvents } from '../core/org/chat-stream.js';
import { isTerminalTurnStatus } from '../core/org/chat-turn-lifecycle.js';
import {
  apolloMetricsRoute,
  apolloTaskBudgetRoute,
  cancelApolloTaskRoute,
  createApolloTaskRoute,
  deleteApolloTaskRoute,
  provisionApolloTaskRoute,
  releaseApolloTaskRoute,
  updateApolloTaskRoute,
  exportApolloTaskRoute,
  getApolloTaskRoute,
  getApolloPipelineRoute,
  executeApolloPipelineRoute,
  executeApolloPipelineDagRoute,
  executeApolloParallelRoute,
  selectApolloFinalLaneRoute,
  retryApolloPipelineRoute,
  rerunApolloPipelineRoute,
  getApolloCoordinatorRoute,
  planApolloCoordinatorRoute,
  applyApolloCoordinatorRoute,
  approveApolloPipelineRoute,
  rejectApolloPipelineRoute,
  listApolloHandoffsRoute,
  listApolloRunEventsRoute,
  listApolloRunsRoute,
  listApolloTasksRoute,
} from './apollo-v1.js';
import * as apolloControl from './apollo-control-v1.js';
import type { ApolloControlPlaneStores } from './apollo-control-v1.js';
import { BOARD_PAGE_HTML } from './board-page.js';
import { SCHEDULED_PAGE_HTML } from './scheduled-page.js';
import { readFileSync } from 'node:fs';
import { ZEUS_FAVICON_LINK } from './page-icon.js';
import { HubAuth, HUB_SESSION_COOKIE, HUB_STATE_COOKIE, HUB_STATE_TTL_SECONDS, HubAuthError } from './hub-auth.js';
import type { BoardService } from '../board/service.js';
import type { RuntimeStats } from '../state/stats.js';
import type { IntentArchiveLookup, RetentionMode } from '../state/archive.js';
import type { MemoryStore } from '../memory/memory-store.js';
import type { OperatorWriteGrant, DataDomainActor, DataDomainStore } from '../dataDomain/types.js';
import { DataDomainError, DataDomainNotConnectedError, UnauthorizedDataDomainWriteError, UnsupportedQueryError } from '../dataDomain/types.js';
import { createDataDomainMcpHandler, JSONRPC_VERSION, type DataDomainMcpActor } from '../dataDomain/mcp.js';
import { createRuntimeToolsMcpHandler, RUNTIME_MCP_PROTOCOL_VERSION, type RuntimeMcpActor } from '../mcp/runtime-tools.js';
import { SUPPORTED_HANDSHAKE_VERSIONS, type AgentCard, type Task, type TaskState } from '../a2a/types.js';
import { handshakeOathProblem } from '../registry/registry.js';
import { isReadOnlyTagged, trustTierOf } from '../trust/tier.js';
import { buildRosterAnchor } from '../trust/rosterAnchor.js';
import {
  decideDataDomainAccess,
  DomainGrantError,
  type DomainGrantRegistry,
} from '../dataDomain/authorization.js';
import { DataDomainSourceError, resolveDataDomainSource, type DataDomainAuditEntry, type DataDomainSource } from '../dataDomain/source.js';
import {
  OperatorGrantError,
  issueOperatorWriteGrant,
  type OperatorGrantAuditEntry,
  type OperatorGrantLedger,
} from '../dataDomain/grant.js';
import {
  ExecutionDelegationError,
  issueExecutionDelegation,
  type ExecutionDelegationAuditEntry,
} from '../delegation/execution-delegation.js';
import {
  DelegationContractError,
  issueDelegationContract,
  type DelegationContractAuditEntry,
  type DelegationContractRegistry,
} from '../delegation/delegation-contract.js';
import { WatchError, type WatchRegistry, type WatchTickReport } from '../watch/watch.js';
import { formatTenant, normalizeTenant } from '../dataDomain/tenant.js';
import { DomainError, type DomainErrorKind } from '../util/domain-error.js';
import { buildDiariesFromState } from '../diary/from-memory.js';
import { exportDiary, persistDiary } from '../diary/persist.js';
import { DiaryError, DiaryUnsupportedError } from '../diary/types.js';
import { reconcileMemoryStates } from '../memory/reconcile.js';
import { factId } from '../memory/consolidate.js';
import { sha256Hex } from '../util/crypto.js';
import type { MemoryEvent, MemoryState } from '../memory/types.js';

/**
 * HTTP service face (docs/design-http-transport.md): a thin Fastify adapter.
 * The ONLY directory allowed to import fastify; handlers do
 * parameter/auth/serialization only — zero business logic, all state lives in
 * the runtime. No DataDomain **content** routes: item bodies are reachable only over
 * the MCP stdio face (design-dataDomain §6.1). What HTTP does carry is DataDomain
 * governance — `/api/dataDomains/:id/disconnect`, `/api/dataDomains/:id/retarget-tenant`,
 * `/api/dataDomain/write-grants` and the mount view `/api/domains` (no bodies, no
 * absolute roots).
 *
 * H1 (public, no auth): /healthz, /api/roster/public, /api/roster/keys.
 * H2 (internal, bearer): /api/roster plus the operator API — fan out intents,
 * read decisions, cancel, list/settle escalations, read metrics. The whole
 * internal group (and the H2 routes) is mounted only when an internal token is
 * configured, so a misconfigured process never exposes a write face.
 */

export const DEFAULT_SEAL_MAX_AGE_SECONDS = 3600;
export const DEFAULT_ATTESTATION_TTL_SECONDS = 24 * 60 * 60;
/**
 * How long a freshly attached live SSE stream waits for the intent's first
 * event when its backlog is still empty ("connect SSE, then POST fan-out" is
 * a supported sequence). Past the grace the intent is treated as unknown: the
 * client gets `event: error` and the stream closes, so an unknown id can no
 * longer park a socket forever. The process entry may override the value.
 */
export const DEFAULT_SSE_ATTACH_GRACE_MS = 30_000;
const ESCALATION_STATUSES: EscalationStatus[] = ['pending', 'approved', 'rejected'];
const ESCALATION_KINDS: EscalationKind[] = ['task-input', 'intent-conflict', 'memory-dispute', 'delegation-limit'];
const AGGREGATION_KINDS = new Set(['unanimous', 'majority', 'weighted']);
/** E4.11: the terminal states a push callback may land. */
const VALID_TASK_STATES = new Set<TaskState>(['submitted', 'working', 'input-required', 'completed', 'failed', 'canceled']);
const SKILL_STATUSES: SkillStatus[] = ['active', 'deprecated', 'uninstalled'];
const MENTORSHIP_STATUSES: MentorshipStatus[] = ['teaching', 'certified', 'failed', 'dismissed'];
const CONNECTOR_STATUSES: ConnectorStatus[] = ['declared', 'connected', 'revoked'];
export type HttpDeps = {
  registry: ExecutorRegistry;
  signer: RosterSigner;
  /**
   * Optional browser-origin allow-list for CORS headers. Off by default so the
   * API surface is unchanged for CLI/curl/TUI consumers; the Web supervisor
   * (deferred #34, 方案 A) opts in with ZEUS_CORS_ORIGINS. Headers are emitted
   * only for an exact Origin match — no wildcard reflection, no credentials.
   */
  corsOrigins?: string[];
  /**
   * Whether the sealing key survives a restart, as decided by the loader that
   * produced it (`loadRskSigner`). Reported on the public key document and in
   * /api/state; omitted when the embedding process assembled the signer itself,
   * because then this face genuinely does not know.
   */
  rosterKey?: { keyId: string; source: 'configured' | 'ephemeral' };
  /** Bearer token for the whole internal/operator face. When unset, H2 routes and GET /api/roster are not mounted. */
  internalToken?: string;
  /**
   * Operator sign-in through model-hub. When provided, the process mounts
   * `/auth/model-hub/{login,callback,logout}` and `/api/auth/me`, and the
   * operator face additionally accepts the sealed session cookie those routes
   * issue. The bearer token above keeps working unchanged — machines cannot
   * follow a browser redirect.
   */
  hubAuth?: HubAuth;
  /** Symmetric HS256 key for verifying service-identity JWTs minted by
   * model-hub. When set, H2 routes additionally accept a service credential
   * scoped to that route. */
  serviceIdentityVerifyKey?: string;
  /**
   * Local scoped bearer for chat/MCP board tools. It satisfies only
   * `zeus:board:read` and `zeus:board:write`; destructive/human-gated routes
   * require `zeus:board:admin` (or the operator credential). Never pass the
   * operator token into an agent process.
   */
  boardAgentToken?: string;
  now?: () => Date;
  version?: string;
  sealMaxAgeSeconds?: number;
  attestationTtlSeconds?: number;
  /** H2: intent fan-out / read / cancel. */
  orchestrator?: Orchestrator;
  /** H2 / S3: DAG wave orchestration; runs a multi-stage dependency intent. */
  dagRunner?: DagRunner;
  /** H2: escalation queue and approve/reject/resolve. */
  oversight?: OversightDesk;
  /** H2: concurrency metrics snapshot. */
  metrics?: ConcurrencyMetrics;
  /** S6 V3: metrics history writer (local JSONL); read back for trends. */
  metricsHistory?: MetricsHistory;
  /**
   * Bearer token for the scraper face (GET /metrics). Unset = open, so a local
   * collector can scrape without a secret in its config; set it whenever the
   * port is reachable beyond the trusted network. Independent of internalToken:
   * a scraper must not hold the operator credential.
   */
  metricsToken?: string;
  /** H3: per-intent progress events for the SSE stream. */
  progressHub?: ProgressHub;
  /**
   * Per-process cap on concurrently attached LIVE SSE streams. Finished-intent
   * replays never occupy a slot (they write one event and close). Unset =
   * unbounded; past the cap the route answers 503 `sse_unavailable`.
   */
  sseMaxStreams?: number;
  /**
   * Attach grace for live streams whose intent has no backlog yet: with no
   * live event before it expires the stream closes with `event: error`.
   * Defaults to DEFAULT_SSE_ATTACH_GRACE_MS; tests inject short values.
   */
  sseAttachGraceMs?: number;
  /**
   * Server-side detail sink for transport failures whose HTTP body must stay
   * generic (local absolute paths never cross the HTTP boundary). Defaults to
   * no-op; the process entry wires the structured logger here.
   */
  log?: (event: string, msg?: string, fields?: Record<string, unknown>) => void;
  /** H2 (E2.2/E2.3): skill catalogue, lifecycle and team resolution. */
  skillRegistry?: SkillRegistry;
  /** H2 (E2.5): mentor-seatGranted skill transfer ledger. */
  mentorshipLedger?: MentorshipLedger;
  /** H2 (E7): MCP connector declarations, connect and revoke. */
  connectorRegistry?: ConnectorRegistry;
  /** H2: the decision layer this process resolved at boot. */
  decisionStatus?: DecisionStatus;
  /** L3/L4 hub test surface (ping / per-model connection test). */
  hubTest?: HubTestPort;
  /** H2 (E2.6): pluggable backend for operator intent recognition (opt-in). */
  decisionBackend?: DecisionBackend;
  /** Decision API v1 (T-M1-06, design §4.2): graded business decisions with
   *  approvals, SLA timeouts and idempotency. Absent, the /api/v1 face is not
   *  mounted. */
  decisionService?: DecisionService;
  /** Local meeting store; when absent the Meeting API v1 is not mounted. */
  meetingsStore?: MeetingStore;
  /** Decision webhook subscription registry (push lifecycle events). Mounts
   *  GET/POST /api/v1/decision-webhooks only when provided alongside
   *  decisionService. */
  decisionWebhookStore?: DecisionWebhookStore;
  /** Tier0 M2 org v1 service and assembled task executor. */
  orgService?: OrgService;
  orgExecutor?: OrgTaskExecutor;
  /** T-M7-01: when provided, task dispatch/resume claim synchronously and run
   *  on this worker (202 + poll) instead of executing inside the HTTP call. */
  orgTaskWorker?: TaskWorker;
  /** Phase-2 roster write surface (teams + employees). Mounts the
   *  `/api/v1/org/teams` and `/api/v1/org/employees` routes. */
  rosterService?: RosterService;
  /** apollo delivery board (six columns) over the org task arm. Mounts
   *  `/board` and `/api/v1/board/*` only when provided. */
  boardService?: BoardService;
  /** T0-M9e: per-card comment thread (mounted with the board API). */
  boardComments?: BoardCommentRouteDeps;
  /**
   * Operator-defined scheduled prompts. The HTTP face only manages the saved
   * instruction; firing is injected by the process so the same dispatcher the
   * board uses is reused.
   */
  scheduledPrompts?: ScheduledPromptDeps;
  /** T0-M9a: office chat windows (employee × runtime). Mounts `/api/v1/chat/*`. */
  chat?: ChatDeps;
  /** apollo run store, read by board sync to surface the run output tail in
   *  card evidence. Optional; absent, evidence keeps its pre-output shape. */
  apolloRunsStore?: ApolloRunStore;
  /** apollo control-plane API (task projection/audit/export/budget) over the
   *  org task model. Mounts `/api/v1/apollo/*` only when provided. */
  apolloTaskLifecycle?: TaskLifecycleService;
  /** apollo Roles / Teams / Profiles stores. Mounts the control CRUD API. */
  apolloControlPlane?: ApolloControlPlaneStores;
  /** H2 (E4.7): JSONL dispatch + governance audit log to expose read-only. */
  auditFile?: string;
  /**
   * TracePort v1 §2: DecisionTrace registry for model-span assembly in the
   * intent trace tree. Absent = the tree has no model spans.
   */
  decisionTraceBuffer?: DecisionTraceBuffer;
  /**
   * TracePort v1 §5 (D-5): the JSONL trace exporter. Present, the cross-intent
   * query face GET /api/v1/traces is mounted over its in-memory index; absent,
   * no query face (default build stays exporter-less).
   */
  traceExporter?: JsonlTraceExporter;
  /**
   * design-evals W4-2 (FR5-2): the JSONL eval-runs store. Present, the run
   * query face GET /api/v1/eval-runs is mounted over its in-memory index;
   * absent, no eval face (the store is written by the offline runner; the
   * serve process only reads).
   */
  evalRunsStore?: JsonlEvalRunsStore;
  /** H2: live inventory of what the runtime holds and whether it persists. */
  runtimeStats?: () => RuntimeStats;
  /** H2: memory source — the memory face (recall/facts/retract) and diary read/generate. */
  memoryStore?: MemoryStore;
  /** MemoryPort v1 §7: namespace-bound consumer tokens; unset = face not mounted. */
  memoryServiceTokens?: Record<string, string>;
  /** MemoryPort v1 §7: audit spine for service-call lines (content hashes only). */
  memoryServiceAudit?: (decision: 'memory-service-call', detail: string) => void;
  /**
   * Durability hook for compliance mutations: retract / forget-subject await
   * a runtime snapshot flush before answering, so a crash cannot resurrect a
   * retracted fact in the window before the next periodic save.
   */
  persistState?: () => Promise<void>;
  /** H2 (E8.3): dataDomain target for diary persistence. */
  dataDomainStore?: DataDomainStore;
  /**
   * E3.4: MCP streamable HTTP exposure (design-dataDomain §6.5). When set, mounts
   * GET /mcp (public server metadata, no dataDomain data) and POST /mcp (bearer
   * protected JSON-RPC fed into the same transport-agnostic dataDomain handler).
   * dataDomainIds = the host pre-connected whitelist; actorHeader = optional header
   * name carrying the session-scoped actor (default `x-zeus-data-domain-actor`).
   */
  dataDomainMcp?: { dataDomainIds: string[]; actorHeader?: string };
  /**
   * G6 (design-observability §5): read-only runtime tool face over MCP
   * (memory.recall / traces.query). Mounted at /api/mcp when an internal token
   * exists and at least one backing store (memoryStore / traceExporter) is
   * wired; authn accepts the operator bearer token or a memory service token,
   * authz is per tool (memory.recall is namespace-bound, traces.query is
   * operator-only). Unmounted backing stores fail closed by name.
   */
  runtimeToolsMcp?: boolean;
  /**
   * Inbound A2A face (design-inbound-a2a, deferred #19): when set, mounts
   * GET /.well-known/agent-card.json (public Zeus agent card, no secrets) and
   * POST on the same path (bearer protected JSON-RPC tasks/send that lands on
   * the H2 intent surface). Absent, the inbound face is not mounted at all.
   */
  agentCard?: AgentCard;
  /** Audit sink for inbound A2A accept/refuse decisions (inbound-task-*). */
  inboundAudit?: (entry: AuditEntry) => void;
  /** E6.4: cross-domain grant registry (the /api/domains face and dataDomainSource). */
  domainGrants?: DomainGrantRegistry;
  /** E3.5 / deferred #14: consumed operator-write grant nonces (the replay ledger). */
  operatorGrantLedger?: OperatorGrantLedger;
  /** How this process authorizes enterprise writes; reported so an operator
   *  never has to guess whether a grant was checked or merely shaped. */
  operatorGrantAuthority?: 'signed' | 'shape-only';
  /** E3.5 / deferred #14: audit sink for issued write grants (spine-mapped by boot). */
  operatorGrantAudit?: (entry: OperatorGrantAuditEntry) => void;
  /** deferred #33: audit sink for issued execution delegations (spine-mapped by boot). */
  executionDelegationAudit?: (entry: ExecutionDelegationAuditEntry) => void;
  /** Self-host loop step 5: bounded delegation contracts an unattended watch
   *  derives one-time execute tickets from. */
  delegationContracts?: DelegationContractRegistry;
  /** Step 5: watch registry, so approving a delegation-limit row can rebind the
   *  watch to a freshly issued contract. */
  watches?: WatchRegistry;
  /** Operator face for the trigger primitive: one caller-driven evaluation pass
   *  over every registered watch. The runtime holds no timers - the rhythm stays
   *  with whoever calls this (cron / systemd / an operator's curl). */
  runWatchTick?: () => Promise<WatchTickReport>;
  /** Step 5: audit sink for contract issuance/revocation (spine-mapped by boot). */
  delegationContractAudit?: (entry: DelegationContractAuditEntry) => void;
  /** E6.4: audit sink for domain crossings, fed by the runtime's audit spine. */
  dataDomainAudit?: (entry: DataDomainAuditEntry) => void;
  /** deferred #42: out-window intents readable through the archive, so replay
   *  and approve-resume keep working after a settled intent left the state
   *  file. Optional; absent, replay 404s as before. */
  intentArchive?: IntentArchiveLookup;
  /** deferred #42: retention mode, surfaced on replay misses when 'evict'
   *  (a miss cannot distinguish "never existed" from "evicted"). */
  retention?: RetentionMode;
};

export type StartOptions = {
  host?: string;
  port?: number;
};

/**
 * How the process resolved its decision layer at boot. Reported as
 * configuration, not measurement: it says which backend the runtime will ask and
 * which gates apply, which until now was only visible as one stderr line.
 */
export type DecisionStatus = {
  configured: boolean;
  kind?: DecisionBackendKind;
  model?: string;
  /** S2 arbitration activates with a backend; no separate enable switch. */
  arbitration: { enabled: boolean };
  judge: { enabled: boolean; threshold?: number; allowUncalibrated?: boolean };
};

/** P3-1: an inbound caller's own name is untrusted unless the registry (or the
 *  signed roster) anchors it. For shape-trust (tier-1) callers the name is
 *  recorded with this prefix so a spoofed identity can never be mistaken for
 *  an account in the audit chain or in the fan-out params (memory). The peer
 *  controls both the content and the length, so it is flattened and bounded
 *  before it lands in an audit row. */
function untrustedCallerName(raw: unknown, limit = 64): string {
  const text = typeof raw === 'string' ? raw : '';
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const bounded = flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
  return `unverified:${bounded === '' ? 'unknown' : bounded}`;
}

export async function createHttpServer(deps: HttpDeps): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  const log = deps.log ?? (() => {});
  // Last-chance error handler: Fastify's default echoes an untyped throw's
  // message (paths, operator text, tokens) in a 500 body. Routes map the errors
  // they expect through mapRuntimeError & friends; anything that slips through
  // must still land on the same fixed 500 rather than leak its message. Fastify's
  // own 4xx errors (JSON parse, validation) keep their default rendering.
  app.setErrorHandler((error, _request, reply) => {
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (typeof statusCode === 'number' && statusCode < 500) {
      return reply.send(error);
    }
    return mapRuntimeError(reply, error);
  });
  // Counts live SSE attachments only: a finished intent is replayed inline and
  // never occupies a slot, so a capped process still serves stored replays.
  let liveSseStreams = 0;
  if (deps.corsOrigins && deps.corsOrigins.length > 0) {
    app.addHook('onRequest', async (req, reply) => {
      const origin = req.headers.origin;
      if (typeof origin !== 'string' || !deps.corsOrigins!.includes(origin)) return;
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        reply
          .header('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS')
          // Every request header the server actually reads must be preflight-approved,
          // or browser cross-origin callers carrying them fail at the preflight.
          .header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Zeus-Caller-Card, X-Zeus-Data-Domain-Actor')
          .code(204)
          .send();
      }
    });
  }
  const now = deps.now ?? (() => new Date());
  const maxAge = deps.sealMaxAgeSeconds ?? DEFAULT_SEAL_MAX_AGE_SECONDS;
  const attestationTtl = deps.attestationTtlSeconds ?? DEFAULT_ATTESTATION_TTL_SECONDS;

  // Liveness: version + time only, never executor/DataDomain information.
  app.get('/healthz', async () => ({
    status: 'ok',
    ...(deps.version ? { version: deps.version } : {}),
    ts: now().toISOString(),
  }));
  // 这个进程对外的门。HTTP 面一直是 API 优先——页面是后来的附属品，早年还得
  // 靠 `python -m http.server` 另起一个静态站才有界面（audit-2026-09 §B-35：
  // 「Web 监督台的启动路径在运行手册里不存在」），所以 `/` 从来没有人定义过，
  // 落到了 Fastify 的 404 JSON。现在面板由内核托管，门就该指过去：打开地址看
  // 到的应该是 zeus，而不是一段 "Route GET:/ not found"。
  // 页面缺失时保持原来的 404 —— 不带 web/ 的部署仍然是一个纯 API 进程。
  app.get('/', async (_request: FastifyRequest, reply: FastifyReply) => {
    if (supervisorPageHtml() === undefined) {
      return reply
        .code(404)
        .send({ message: 'Route GET:/ not found', error: 'Not Found', statusCode: 404 });
    }
    return reply.redirect('/supervisor', 302);
  });

  // Scraper face (design-observability §6): the same snapshot /api/metrics
  // answers as JSON, in Prometheus text format. Deliberately outside the
  // internalToken block - a runtime booted without an operator token still
  // reports its own health - and behind its own optional token, so a scraper
  // never has to hold the operator credential.
  if (deps.metrics) {
    const metricsToken = deps.metricsToken;
    app.get('/metrics', async (request, reply) => {
      if (metricsToken) {
        const header = request.headers.authorization ?? '';
        const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (!presented || !constantTimeEqual(presented, metricsToken)) {
          return reply
            .code(401)
            .header('WWW-Authenticate', presented ? 'Bearer error="invalid_token"' : 'Bearer')
            .send({ error: 'unauthorized' });
        }
      }
      const body = renderPrometheusMetrics(deps.metrics!.snapshot(), {
        ...(deps.version ? { version: deps.version } : {}),
      });
      return reply.type(PROMETHEUS_CONTENT_TYPE).send(body);
    });
  }

  // Public immutable signed snapshot (handshake-signing §4); revoked executors and
  // internal endpoints/probe details are already removed at the projector.
  app.get('/api/roster/public', async (_request, reply) => {
    const at = now();
    const all = deps.registry.listAll();
    const snapshot = projectPublicRoster(all, () => at);
    const sources = all
      .filter(entry => !entry.revoked)
      .map(entry => ({ name: entry.card.name, card: entry.card, cardUrl: entry.cardUrl }));
    const signed: SignedRosterSnapshot = await sealSnapshot(snapshot, deps.signer, {
      now: at,
      maxAgeSeconds: maxAge,
      sources,
      attestationTtlSeconds: attestationTtl,
    });
    reply.header('Cache-Control', `public, max-age=${maxAge}`);
    reply.type('application/json; charset=utf-8');
    return signed;
  });

  // Root public key (design-handshake-signing §5.1): the material a verifier needs
  // to check the seals above. Unauthenticated like the roster it signs — a key
  // that required a token could not be used by a third party reading the roster.
  app.get('/api/roster/keys', async (_request, reply) => {
    const publicKey = deps.signer.publicKey;
    if (!publicKey) {
      // Loud, never empty: a verifier that saw `keys: []` could read "no keys to
      // pin" as "nothing to check" and carry on trusting the roster. The status
      // is a server error, not 501: this route IS implemented, the process just
      // cannot produce its key material. 501 would tell a client "this feature is
      // not supported here", leaving it unable to tell a broken deployment from a
      // version that never had the endpoint.
      await reply.code(500).type('application/json; charset=utf-8').send({
        error: 'key-material-unavailable',
        detail: 'this process signs with a backend that does not export its public half; publish the root key through the deployment record instead',
      });
      return;
    }
    let key;
    try {
      key = publishRootKey(deps.signer.keyId, publicKey);
    } catch (error) {
      // Same reasoning as the branch above: the route exists and was asked a
      // well-formed question; the server cannot answer it.
      await reply.code(500).type('application/json; charset=utf-8').send({
        error: 'key-material-unavailable',
        detail: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    reply.header('Cache-Control', `public, max-age=${maxAge}`);
    reply.type('application/json; charset=utf-8');
    return {
      issuer: 'zeus',
      keys: [key],
      // A dev process falls back to a fresh in-memory key each boot and warns once
      // on stderr; without this field a caller cannot tell that key from a custody
      // one, and a pin made from it is void the next restart.
      ...(deps.rosterKey ? { keySource: deps.rosterKey.source, survivesRestart: deps.rosterKey.source === 'configured' } : {}),
      trust: 'Served by the same process that produced the seals: this tells a verifier which keyId signed a roster, it does not establish that the key belongs to Zeus. Pin jwkThumbprint out of band (TOFU). A seal.keyId absent from keys[] must be rejected; a keyId present with a different thumbprint is either a rotation or an attack - check which before proceeding.',
    };
  });

  // ---- Internal / operator face (H2): mounted only with a bearer token ----
  // Public audit summary: aggregate counts only. The internal /api/audit face
  // returns raw entries (executor, runId, detail); this projection strips every
  // per-event field and answers the only question a third party can ask without
  // a token - "how much governance activity happened, of which kinds, over what
  // window". Counts alone cannot name a executor, a run, or a dataDomain.
  app.get('/api/audit/summary', async (_request, reply) => {
    const generatedAt = now().toISOString();
    let entries: AuditEntry[] = [];
    if (deps.auditFile) {
      try {
        entries = readAuditLog(deps.auditFile, { limit: 1000 });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
          // The body stays generic: corruption messages and raw fs errors
          // (EACCES, ...) carry the dataDomain-local absolute audit path, which goes
          // to the server log instead of crossing the HTTP boundary.
          log('audit-trail-unreadable', e instanceof Error ? e.message : String(e), { file: deps.auditFile });
          return error(reply, 500, 'audit_unreadable', 'audit trail is not readable');
        }
      }
    }
    const byDecision: Record<string, number> = {};
    let earliest: string | null = null;
    let latest: string | null = null;
    for (const entry of entries) {
      byDecision[entry.decision] = (byDecision[entry.decision] ?? 0) + 1;
      if (earliest === null || entry.ts < earliest) earliest = entry.ts;
      if (latest === null || entry.ts > latest) latest = entry.ts;
    }
    reply.header('Cache-Control', `public, max-age=${maxAge}`);
    reply.type('application/json; charset=utf-8');
    return {
      issuer: 'zeus',
      generatedAt,
      window: { events: entries.length, ...(earliest !== null ? { earliest } : {}), ...(latest !== null ? { latest } : {}) },
      byDecision,
    };
  });

  // Inbound scheduled-prompt webhooks (P4-27) are mounted only when their own
  // token is configured. They sit before the internal-token gate because the
  // caller is an external system holding X-Zeus-Scheduled-Webhook-Token, not
  // the operator bearer; without the token the path is simply not registered.
  if (deps.scheduledPrompts?.webhookToken && deps.scheduledPrompts.webhookTrigger) {
    const webhookDeps = deps.scheduledPrompts;
    app.post('/api/v1/scheduled-webhooks/:promptId', (request: FastifyRequest, reply: FastifyReply) =>
      receiveScheduledWebhookRoute(webhookDeps, request, reply));
  }

  if (deps.internalToken) {
    const expected = deps.internalToken;
    const boardAgentToken = deps.boardAgentToken?.trim() || '';
    const BOARD_AGENT_SCOPES = new Set(['zeus:board:read', 'zeus:board:write']);
    const forbiddenScope = async (reply: FastifyReply, requiredScope: string): Promise<void> => {
      await reply
        .code(403)
        .header('WWW-Authenticate', 'Bearer error="insufficient_scope"')
        .send({ error: 'forbidden', code: 'INSUFFICIENT_SCOPE', requiredScope });
    };
    /**
     * The hub session cookie, evaluated before any bearer checks.
     *
     * Returns 'ok' when the request may proceed, 'csrf' when the cookie is
     * valid but a write arrived without the seal's CSRF half, and null when
     * there is no session at all (the caller then falls through to bearer).
     * A human behind the hub holds the operator's own authority, so this is
     * not a scope: every operator route accepts it.
     */
    const hubSessionGate = (request: FastifyRequest): 'ok' | 'csrf' | null => {
      if (!deps.hubAuth) return null;
      const session = deps.hubAuth.open(readCookie(request, HUB_SESSION_COOKIE));
      if (!session) return null;
      if (isSafeMethod(request.method)) return 'ok';
      const csrf = request.headers['x-zeus-csrf'];
      const presentedCsrf = Array.isArray(csrf) ? csrf[0] : csrf;
      return typeof presentedCsrf === 'string' && constantTimeEqual(presentedCsrf, session.csrf)
        ? 'ok'
        : 'csrf';
    };
    const bearerFrom = (request: FastifyRequest): string => {
      const header = request.headers.authorization ?? '';
      return header.startsWith('Bearer ') ? header.slice(7) : '';
    };
    /**
     * Explicit bearer credentials win over the session cookie. Machine clients
     * (nudge, CLI) sometimes share a browser profile that also carries a valid
     * hub cookie; the cookie must not turn their write into a CSRF refusal.
     * CSRF still applies whenever the cookie is the only credential present.
     */
    const requireBearer = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const presented = bearerFrom(request);
      if (presented) {
        if (constantTimeEqual(presented, expected)) return;
        await reply
          .code(401)
          .header('WWW-Authenticate', 'Bearer error="invalid_token"')
          .send({ error: 'unauthorized' });
        return;
      }
      const session = hubSessionGate(request);
      if (session === 'ok') return;
      if (session === 'csrf') {
        await reply
          .code(403)
          .send({ error: 'csrf_required', detail: 'write requests need the x-zeus-csrf header' });
        return;
      }
      // RFC 6750 §3: a 401 from a bearer-protected resource carries a
      // WWW-Authenticate challenge. With no credentials to reject there is no
      // error code - the challenge alone tells the client to send a token.
      await reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized' });
    };

    // Accept the operator bearer token or a service-identity credential that
    // carries `requiredScope` for this audience (serviceId `zeus`). Used by H2
    // routes a service may call; routes that only the operator may call keep
    // `requireBearer`.
    const requireServiceScope =
      (requiredScope: string) =>
      async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
        // A human behind the hub session cookie holds the operator's own
        // authority, so the cookie satisfies every scope rather than one
        // minted scope. Reads need nothing more; writes must echo the seal's
        // CSRF half, which a cross-site form cannot read out of the cookie.
        // Explicit bearer credentials are checked first so a machine caller
        // carrying a browser cookie is not blocked by the CSRF gate.
        const presented = bearerFrom(request);
        if (presented) {
          if (constantTimeEqual(presented, expected)) return;
          if (boardAgentToken && constantTimeEqual(presented, boardAgentToken)) {
            if (BOARD_AGENT_SCOPES.has(requiredScope)) return;
            await forbiddenScope(reply, requiredScope);
            return;
          }
          if (deps.serviceIdentityVerifyKey) {
            const claims = verifyServiceCredential(deps.serviceIdentityVerifyKey, presented);
            const active =
              claims !== null &&
              claims.aud.includes('zeus') &&
              Math.floor(Date.now() / 1000) < claims.exp;
            if (active) {
              if (authorizeServiceCredential(claims, 'zeus', requiredScope, Math.floor(Date.now() / 1000))) {
                return;
              }
              // The credential is authentic and active but lacks this scope:
              // 403 is a permission fact, not a bad token.
              await forbiddenScope(reply, requiredScope);
              return;
            }
          }
          await reply
            .code(401)
            .header('WWW-Authenticate', 'Bearer error="invalid_token"')
            .send({ error: 'unauthorized' });
          return;
        }
        const session = hubSessionGate(request);
        if (session === 'ok') return;
        if (session === 'csrf') {
          await reply
            .code(403)
            .send({ error: 'csrf_required', detail: 'write requests need the x-zeus-csrf header' });
          return;
        }
        await reply
          .code(401)
          .header('WWW-Authenticate', 'Bearer')
          .send({ error: 'unauthorized' });
      };

    // E3.4: MCP streamable HTTP exposure (design-dataDomain §6.5, deferred #18 ruling).
    // One JSON-RPC endpoint fed into the same transport-agnostic handler as the
    // stdio scaffold; the host pre-connected dataDomainIds are the whitelist, and the
    // optional actor header (default x-zeus-data-domain-actor) narrows it per session.
    if (deps.dataDomainMcp && deps.dataDomainStore) {
      const mcp = deps.dataDomainMcp;
      const dataDomainStore = deps.dataDomainStore;
      const actorHeader = (mcp.actorHeader ?? 'x-zeus-data-domain-actor').toLowerCase();
      // Public server metadata for client discovery; deliberately carries no
      // dataDomain data (dataDomainIds would leak mount state to unauthenticated callers).
      app.get('/mcp', async () => ({
        jsonrpc: JSONRPC_VERSION,
        protocolVersion: '2025-06-18',
        capabilities: { resources: {}, tools: {} },
        serverInfo: { name: 'zeus-dataDomain', version: deps.version ?? '0.1.0' },
      }));
      app.post('/mcp', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const raw = request.body;
        let message: unknown;
        if (typeof raw === 'string') {
          try {
            message = JSON.parse(raw);
          } catch {
            return error(reply, 400, 'invalid_json', 'request body must be a JSON-RPC object');
          }
        } else {
          message = raw;
        }
        // Session-scoped actor: the host names the caller via a header; a client
        // can only narrow the host whitelist, never widen it.
        const actorHeaderValue = request.headers[actorHeader];
        const actor: DataDomainMcpActor | undefined =
          typeof actorHeaderValue === 'string' && actorHeaderValue.trim() !== ''
            ? { name: actorHeaderValue.trim() }
            : undefined;
        const handle = createDataDomainMcpHandler({
          store: dataDomainStore,
          dataDomainIds: mcp.dataDomainIds,
          ...(actor ? { actor } : {}),
          ...(deps.log ? { log: deps.log } : {}),
        });
        const response = await handle(message);
        reply.type('application/json; charset=utf-8');
        return response ?? {};
      });
    }

    // G6 (design-observability §5): read-only runtime tool face over MCP —
    // memory.recall (namespace-bound) and traces.query (operator-only), both
    // mapped onto the same transport-agnostic handler. Mounted only when an
    // internal token exists (auth material) and something backs the tools;
    // otherwise a 404, exactly like every other conditional observability face.
    if (deps.runtimeToolsMcp && deps.internalToken && (deps.memoryStore || deps.traceExporter)) {
      const operatorToken = deps.internalToken;
      const memoryServiceTokens = deps.memoryServiceTokens;
      // Public server metadata for client discovery; carries no state about
      // which backing stores are mounted (mount state would leak to
      // unauthenticated callers — same rule as the dataDomain face's GET /mcp).
      app.get('/api/mcp', async () => ({
        jsonrpc: JSONRPC_VERSION,
        protocolVersion: RUNTIME_MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'zeus-runtime', version: deps.version ?? '0.1.0' },
      }));
      app.post('/api/mcp', async (request: FastifyRequest, reply: FastifyReply) => {
        // Authn: operator bearer token or a memory service token, both compared
        // constant-time; anything else is a 401 challenge. Authz is per tool
        // inside the handler (actor kind), not per route: one endpoint serves
        // both identities, and the tools say which identity they accept.
        const header = request.headers.authorization ?? '';
        const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
        let actor: RuntimeMcpActor | undefined;
        if (presented && constantTimeEqual(presented, operatorToken)) {
          actor = { kind: 'operator' };
        } else if (presented && memoryServiceTokens) {
          for (const [namespace, token] of Object.entries(memoryServiceTokens)) {
            if (constantTimeEqual(presented, token)) {
              actor = { kind: 'memory-consumer', namespace };
              break;
            }
          }
        }
        if (actor === undefined) {
          await reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized' });
          return;
        }
        const raw = request.body;
        let message: unknown;
        if (typeof raw === 'string') {
          try {
            message = JSON.parse(raw);
          } catch {
            return error(reply, 400, 'invalid_json', 'request body must be a JSON-RPC object');
          }
        } else {
          message = raw;
        }
        const handle = createRuntimeToolsMcpHandler({
          actor,
          ...(deps.memoryStore ? { memoryStore: deps.memoryStore } : {}),
          ...(deps.traceExporter ? { traceExporter: deps.traceExporter } : {}),
          ...(deps.memoryServiceAudit ? { memoryServiceAudit: deps.memoryServiceAudit } : {}),
          ...(deps.log ? { log: deps.log } : {}),
        });
        const response = await handle(message);
        reply.type('application/json; charset=utf-8');
        return response ?? {};
      });
    }

    // Inbound A2A face (design-inbound-a2a v0.1, deferred #19): Zeus publishes
    // its own agent card and accepts tasks/send from upstream agents. GET is the
    // card (public, same shape the outbound client fetches from a executor); POST
    // on the same path is JSON-RPC landing on the H2 intent surface. Caller
    // identity: an optional x-zeus-caller-card header is shape-checked against
    // the same handshake oath gate the registry runs at registration; absent a
    // card, the bearer token alone stands as the operator's own call.
    if (deps.agentCard) {
      app.get('/.well-known/agent-card.json', async (_request, reply) => {
        reply.header('Cache-Control', 'public, max-age=300');
        reply.type('application/json; charset=utf-8');
        return deps.agentCard;
      });
      app.post('/.well-known/agent-card.json', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        const audit = deps.inboundAudit;
        const at = now().toISOString();
        if (body.jsonrpc !== '2.0' || body.method !== 'tasks/send') {
          return error(reply, 400, 'invalid_request', 'expected JSON-RPC 2.0 method tasks/send');
        }
        const params = (body.params ?? {}) as Record<string, unknown>;

        // Caller identity gate: a declared caller card must carry a handshake oath
        // that would survive the registration gate; anything else is refused
        // (fail-closed) and audited on both faces — the task face (inbound-task-*)
        // and the trust face (external-agent-*, PRD E9.4). No card header =
        // bearer-authenticated operator calling itself, which the token already
        // stands for.
        let callerName = 'operator';
        let callerTier: 'tier-1' | 'tier-2' | 'tier-3' | undefined;
        const callerCard = request.headers['x-zeus-caller-card'];
        if (typeof callerCard === 'string' && callerCard.trim() !== '') {
          let card: AgentCard;
          try {
            card = JSON.parse(callerCard) as AgentCard;
          } catch {
            return error(reply, 400, 'invalid_request', 'x-zeus-caller-card must be valid JSON');
          }
          const handshake = card['x-zeus-handshake'];
          if (!handshake || handshake.swornTo !== 'zeus' || !(SUPPORTED_HANDSHAKE_VERSIONS as readonly string[]).includes(handshake.version)) {
            audit?.({ ts: at, executor: card.name ?? 'unknown', decision: 'external-agent-refused', tier: 'tier-0', detail: 'caller card carries no valid zeus handshake' });
            audit?.({ ts: at, executor: card.name ?? 'unknown', decision: 'inbound-task-refused', detail: 'caller card carries no valid zeus handshake' });
            return error(reply, 403, 'caller_refused', 'caller card has no valid zeus handshake');
          }
          const oathProblem = handshakeOathProblem(handshake);
          if (oathProblem) {
            audit?.({ ts: at, executor: card.name ?? 'unknown', decision: 'external-agent-refused', tier: 'tier-0', detail: `caller handshake shape: ${oathProblem}` });
            audit?.({ ts: at, executor: card.name ?? 'unknown', decision: 'inbound-task-refused', detail: `caller handshake shape: ${oathProblem}` });
            return error(reply, 403, 'caller_refused', `invalid caller handshake: ${oathProblem}`);
          }
          // design-external-trust (PRD E9.4): the shape survived, so the caller
          // is admitted on a tier — tier-3 when the signed roster anchors the
          // exact card it presents (V3), tier-2 when it merely names a
          // registered active agent, tier-1 (shape-trust) otherwise. The anchor
          // is re-sealed and re-verified per request (§4: no session caching);
          // a signer without exportable key material fails closed to tier-2.
          callerName = card.name;
          const rosterAnchor = await buildRosterAnchor({
            registry: deps.registry,
            signer: deps.signer,
            now,
            maxAgeSeconds: maxAge,
            attestationTtlSeconds: attestationTtl,
          });
          callerTier = trustTierOf(card, name =>
            deps.registry?.listAll().some(entry => entry.card.name === name && entry.status === 'active') ?? false,
            rosterAnchor,
          ).tier;
          // P3-1: only a roster-anchored tier (tier-2 names a registered active
          // agent, tier-3 content-matches the signed attestation) lets the
          // reported name stand as an identity. Shape-trust (tier-1) callers
          // keep dispatch, but their name is marked untrusted everywhere it is
          // recorded — the audit chain below and the fan-out params (memory).
          if (callerTier === 'tier-1') {
            callerName = untrustedCallerName(card.name);
          }
          audit?.({
            ts: at,
            executor: callerName,
            decision: 'external-agent-admitted',
            tier: callerTier,
            detail: callerTier === 'tier-1'
              ? 'caller card admitted on shape trust; name not roster-anchored (recorded as untrusted)'
              : 'caller card admitted on trust tier',
          });
        }

        // Task mapping: skills[0] selects the runtime skill; message and the
        // caller's taskId ride along in params so the H2 intent carries the
        // caller's own correlation id; dataDomain defaults to personal (§2.3).
        const skills = params.skills;
        if (!Array.isArray(skills) || skills.length === 0 || typeof skills[0] !== 'string') {
          audit?.({ ts: at, executor: callerName, decision: 'inbound-task-refused', detail: 'params.skills must be a non-empty array of skill ids' });
          return error(reply, 400, 'invalid_request', 'params.skills must be a non-empty array of skill ids');
        }
        const skill = skills[0];
        // design-external-trust V2 (PRD E9.4, capability face): tier-1
        // (shape-trust) callers may only dispatch skills tagged read-only —
        // the whitelist in its formal form (V1 fell back to plan-mode-only
        // because the tag semantics did not exist). A missing registry,
        // an unregistered skill or a non-read-only skill fails closed with
        // no outbound dispatch; tier-2/3 keep the current rules.
        if (callerTier === 'tier-1') {
          if (!deps.skillRegistry) {
            audit?.({ ts: at, executor: callerName, decision: 'inbound-task-refused', tier: 'tier-1', detail: 'skill registry unavailable; tier-1 dispatch fails closed' });
            return error(reply, 403, 'skill_unavailable', 'tier-1 dispatch requires a skill registry');
          }
          const spec = deps.skillRegistry.get(skill);
          if (!spec) {
            audit?.({ ts: at, executor: callerName, decision: 'inbound-task-refused', tier: 'tier-1', detail: `skill ${skill} not registered; tier-1 may only dispatch read-only skills` });
            return error(reply, 403, 'skill_unavailable', `tier-1 may only dispatch read-only skills (${skill} not registered)`);
          }
          if (!isReadOnlyTagged(spec)) {
            audit?.({ ts: at, executor: callerName, decision: 'inbound-task-refused', tier: 'tier-1', detail: `skill ${skill} is not read-only; tier-1 capability face narrowed` });
            return error(reply, 403, 'skill_unavailable', `tier-1 may only dispatch read-only skills (${skill} is not tagged read-only)`);
          }
        }
        const dataDomain: 'personal' | 'enterprise' = params.dataDomain === 'enterprise' ? 'enterprise' : 'personal';
        const taskId = typeof params.taskId === 'string' ? params.taskId : undefined;
        const message = typeof params.message === 'string' ? params.message : '';
        const metadata =
          params.metadata && typeof params.metadata === 'object' && !Array.isArray(params.metadata)
            ? (params.metadata as Record<string, unknown>)
            : undefined;
        const fanOutRequest: FanOutRequest = {
          // The caller's taskId doubles as the idempotency key: re-sending the
          // same task replays the stored result instead of re-dispatching.
          ...(taskId ? { intentId: taskId } : {}),
          // design-external-trust (PRD E9.4): tier-1 (shape-trust) callers are
          // pinned to plan mode — read-only analysis, execute unreachable. The
          // tier's data face (dataPolicy 'none') and credential face (no
          // injection) hold by construction on this face: the inbound route has
          // no dataDomainHits channel and no credential passthrough, so a tier-1
          // task can never carry dataDomain content or an outbound bearer.
          ...(callerTier === 'tier-1' ? { mode: 'plan' as const } : {}),
          skill,
          dataDomain,
          params: {
            ...(message ? { message } : {}),
            ...(taskId ? { a2aTaskId: taskId } : {}),
            ...(metadata ? { a2aMetadata: metadata } : {}),
            a2aCaller: callerName,
          },
        };
        let result;
        try {
          result = await deps.orchestrator!.fanOut(fanOutRequest);
        } catch (thrown) {
          if (thrown instanceof DomainError) return mapRuntimeError(reply, thrown);
          throw thrown;
        }
        // S6 V2: an inbound caller may carry its own trace context (W3C
        // header, or the A2A task metadata field). It is recorded verbatim on
        // the acceptance audit row and surfaces as an external-link in the
        // intent trace tree — observation metadata, never validated, never an
        // authorization input (design-observability §3).
        const inboundTraceparent =
          typeof request.headers['traceparent'] === 'string' && request.headers['traceparent'].trim() !== ''
            ? request.headers['traceparent']
            : typeof metadata?.traceparent === 'string'
              ? metadata.traceparent
              : undefined;
        audit?.({
          ts: at,
          executor: callerName,
          decision: 'inbound-task-accepted',
          runId: result.runId,
          skill,
          dataDomain,
          ...(taskId ? { taskId } : {}),
          state: mapInboundFanOutState(result.status),
          detail: inboundTraceparent === undefined ? 'inbound A2A tasks/send accepted' : `traceparent=${inboundTraceparent}`,
        });
        reply.code(200);
        return {
          kind: 'task',
          id: result.intentId,
          contextId: result.runId,
          status: { state: mapInboundFanOutState(result.status), timestamp: result.createdAt },
          artifacts: [],
        };
      });
    }

    // Internal governance roster: sealed like the public view (design-handshake-signing
    // §4 "internal/public each sealed"), but it keeps revoked rows — those carry
    // permanent (non-expiring) revocation attestations — plus internal endpoints
    // and probe details. Bearer-protected and never cached by intermediaries.
    app.get('/api/roster', { preHandler: requireServiceScope('zeus:roster:read') }, async (_request, reply) => {
      const at = now();
      const all = deps.registry.listAll();
      const snapshot = projectInternalRoster(all, () => at);
      const sources = all.map(entry => ({
        name: entry.card.name,
        card: entry.card,
        cardUrl: entry.cardUrl,
        ...(entry.revoked ? { status: 'revoked' as const } : {}),
      }));
      const signed: SignedRosterSnapshot = await sealSnapshot(snapshot, deps.signer, {
        now: at,
        maxAgeSeconds: maxAge,
        sources,
        attestationTtlSeconds: attestationTtl,
      });
      reply.header('Cache-Control', 'no-store');
      reply.type('application/json; charset=utf-8');
      return signed;
    });

    // G1: onboard a executor at runtime — fetch its agent card, validate handshake
    // and register it. A card without handshake / with an unsupported version is
    // rejected by the registry; an unreachable card is a bad-gateway, not a
    // malformed request.
    app.post('/api/executors', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
      const body = (request.body ?? {}) as { cardUrl?: unknown; taskUrl?: unknown; token?: unknown };
      // A-03: replacing an already-active same-name executor re-points dispatch
      // and swaps its bearer; that overwrite must be asked for explicitly.
      const force = (request.query as { force?: unknown } | undefined)?.force === 'true';
      if (typeof body.cardUrl !== 'string' || body.cardUrl.trim() === '') {
        return error(reply, 400, 'invalid_request', 'body.cardUrl is required');
      }
      if (body.taskUrl !== undefined && typeof body.taskUrl !== 'string') {
        return error(reply, 400, 'invalid_request', 'body.taskUrl must be a string');
      }
      // A credentialed agent onboards over this route too, not only through
      // ZEUS_EXECUTOR_SEEDS: without a token here the dispatcher would call the
      // peer with no Authorization at all and the branch would fail in a way
      // that reads like the peer's fault. An empty string is refused rather
      // than silently meaning "no credential".
      if (body.token !== undefined && (typeof body.token !== 'string' || body.token.trim() === '')) {
        return error(reply, 400, 'invalid_request', 'body.token must be a non-empty string');
      }
      try {
        const entry = await deps.registry.register(body.cardUrl, {
          ...(typeof body.taskUrl === 'string' ? { taskUrl: body.taskUrl } : {}),
          ...(body.token !== undefined ? { token: body.token } : {}),
          ...(force ? { force: true } : {}),
        });
        // The registry already hands back an entry without the stored credential,
        // so this route (and every other) echoes a token-free view by construction.
        return reply.code(201).send(entry);
      } catch (e) {
        const detail = e instanceof Error ? e.message : String(e);
        // Classified by error identity, not by message shape: a transport failure
        // is the peer's fault (502) — including a 200 whose body is not JSON,
        // which is the peer failing to serve a card — while a card that was
        // fetched and parsed but refused on content (bad handshake, unsupported
        // version, a body that is not a card) is something the caller or the
        // executor can actually fix (400).
        if (e instanceof CardFetchError) return error(reply, 502, 'bad_gateway', detail);
        // A-02: a revoked name cannot be brought back by re-registering, so this
        // is a state conflict (409), not a malformed request (400). A-03: an
        // active duplicate is refused the same way until `?force=true` asks
        // for the replacement.
        if (e instanceof ExecutorRevokedError || e instanceof ExecutorConflictError) return error(reply, 409, 'conflict', detail);
        return error(reply, 400, 'invalid_request', detail);
      }
    });

    // G1: revoke a executor. Revocation takes effect for dispatch immediately;
    // an unknown / already-revoked name is 404.
    app.delete('/api/executors/:name', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
      const { name } = request.params as { name: string };
      if (!deps.registry.revoke(name)) return error(reply, 404, 'not_found', `unknown executor: ${name}`);
      return { name, revoked: true };
    });

    // A-02: the one explicit way back. A revocation is sticky against
    // re-registration; restoring the executor is a separate, audited act. Unknown
    // names and already-active executors are 404 (nothing to restore).
    app.post('/api/executors/:name/reinstate', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
      const { name } = request.params as { name: string };
      if (!deps.registry.reinstate(name)) {
        return error(reply, 404, 'not_found', `no revoked executor named '${name}'`);
      }
      return { name, revoked: false };
    });

    if (deps.orchestrator) {
      // E4.11 (design-a2a-push): bearer-protected callback receiver for A2A
      // push notifications. An execution agent POSTs the final Task snapshot
      // back; the orchestrator lands it idempotently (first settlement wins)
      // into the intent result / audit spine / E6.1 queue. This block only
      // exists when the internal token is set, so an unconfigured key leaves
      // the endpoint unmounted (same convention as the rest of the operator face).
      app.post('/api/a2a/push-notifications', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const raw = request.body;
        const candidate = raw as { id?: unknown; status?: { state?: unknown } };
        if (
          candidate === null || typeof candidate !== 'object' ||
          typeof candidate.id !== 'string' || candidate.id.length === 0 ||
          candidate.status === null || typeof candidate.status !== 'object' ||
          typeof candidate.status.state !== 'string' ||
          !VALID_TASK_STATES.has(candidate.status.state as TaskState)
        ) {
          return error(reply, 400, 'invalid_push', 'body must be an A2A task with a non-empty id and a known status.state');
        }
        const result = await deps.orchestrator!.receivePushNotification(candidate as unknown as Task);
        if (!result.ok) {
          return error(reply, 404, 'unknown_task', 'no push-armed branch is waiting for this task id');
        }
        reply.code(200);
        return { ok: true, idempotent: result.idempotent, state: result.state, at: result.at };
      });
      // H2: fan one intent out to the executors providing a skill.
      app.post('/api/intents', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as Partial<FanOutRequest>;
        // S3: a multi-stage dependency intent. Runs as one DAG (wave by wave)
        // instead of a single fan-out. Mutually exclusive with body.skill.
        const dagInput = (request.body as { dag?: unknown } | undefined)?.dag;
        if (dagInput !== undefined) {
          if (body.skill !== undefined) {
            return error(reply, 400, 'invalid_request', 'body.dag and body.skill are mutually exclusive');
          }
          if (body.dataDomain !== 'personal' && body.dataDomain !== 'enterprise') {
            return error(reply, 400, 'invalid_request', 'body.dataDomain must be "personal" or "enterprise"');
          }
          const parsedDag = parseDagSpec(dagInput);
          if (typeof parsedDag === 'string') return error(reply, 400, 'invalid_request', parsedDag);
          if (!deps.dagRunner) {
            return error(reply, 503, 'unavailable', 'the DAG runner is not assembled in this process');
          }
          const spec: DagSpec = { ...parsedDag, dataDomain: body.dataDomain };
          try {
            const result = await deps.dagRunner.run(spec);
            reply.code(200);
            // Include the wave plan so the operator sees layering at submission.
            return { ...result, layers: topologicalLayers(spec.nodes) };
          } catch (thrown) {
            if (thrown instanceof DagValidationError) return error(reply, 400, 'invalid_dag', thrown.message);
            if (thrown instanceof DomainError) return mapRuntimeError(reply, thrown);
            throw thrown;
          }
        }
        if (typeof body.skill !== 'string' || body.skill.trim() === '') {
          return error(reply, 400, 'invalid_request', 'body.skill is required');
        }
        if (body.dataDomain !== 'personal' && body.dataDomain !== 'enterprise') {
          return error(reply, 400, 'invalid_request', 'body.dataDomain must be "personal" or "enterprise"');
        }
        if (body.executors !== undefined && !(Array.isArray(body.executors) && body.executors.every(v => typeof v === 'string'))) {
          return error(reply, 400, 'invalid_request', 'body.executors must be an array of executor names');
        }
        // Caller-asserted dataDomain content must at least be shaped like a list; the
        // per-item fields are the operator's to assert (they are the data
        // sovereign), and the dispatch gate decides by origin whether they may
        // go out at all.
        if (body.dataDomainHits !== undefined && !Array.isArray(body.dataDomainHits)) {
          return error(reply, 400, 'invalid_request', 'body.dataDomainHits must be an array of dataDomain hits');
        }
        if (body.aggregation !== undefined && !validAggregation(body.aggregation)) {
          return error(reply, 400, 'invalid_request', 'body.aggregation must be { kind: "unanimous" | "majority" | "weighted" }');
        }
        if (body.branchTimeoutMs !== undefined && (typeof body.branchTimeoutMs !== 'number' || body.branchTimeoutMs <= 0)) {
          return error(reply, 400, 'invalid_request', 'body.branchTimeoutMs must be a positive number');
        }
        // deferred #33: execute mode needs a mode value we understand; the
        // delegation itself is shape-checked inside the runtime gate (fail-closed,
        // consumed once) rather than re-implemented here.
        if (body.mode !== undefined && body.mode !== 'plan' && body.mode !== 'execute') {
          return error(reply, 400, 'invalid_request', 'body.mode must be "plan" or "execute"');
        }
        if (body.executionDelegation !== undefined && (typeof body.executionDelegation !== 'object' || body.executionDelegation === null || Array.isArray(body.executionDelegation))) {
          return error(reply, 400, 'invalid_request', 'body.executionDelegation must be an execution delegation object');
        }
        const params = body.params && typeof body.params === 'object' && !Array.isArray(body.params) ? body.params : {};
        // E6.4: runtime-resolved dataDomain content. Preferred over pasted dataDomainHits,
        // because then the runtime knows which dataDomain the content came from and can
        // gate the crossing, instead of trusting a caller's provenance claim.
        const sourceSpec = (request.body as { dataDomainSource?: unknown } | undefined)?.dataDomainSource;
        let resolved: Awaited<ReturnType<typeof resolveDataDomainSource>> | undefined;
        if (sourceSpec !== undefined) {
          if (!deps.dataDomainStore) {
            return error(reply, 400, 'invalid_request', 'dataDomainSource requires the dataDomain store to be assembled');
          }
          if (body.dataDomainHits) {
            return error(reply, 400, 'invalid_request', 'send either dataDomainSource or dataDomainHits, not both');
          }
          const parsed = parseDataDomainSource(sourceSpec);
          if (typeof parsed === 'string') return error(reply, 400, 'invalid_request', parsed);
          try {
            resolved = await resolveDataDomainSource({
              store: deps.dataDomainStore,
              actor: parsed.onBehalfOf ?? { kind: 'operator', id: 'operator' },
              source: parsed,
              declaredDataDomain: body.dataDomain,
              ...(deps.domainGrants ? { grants: deps.domainGrants.list() } : {}),
              ...(deps.dataDomainAudit ? { audit: deps.dataDomainAudit } : {}),
            });
          } catch (thrown) {
            if (thrown instanceof DataDomainSourceError) {
              return error(reply, 403, 'dataDomain_source_refused', thrown.message);
            }
            return mapDataDomainQueryError(reply, thrown);
          }
        }
        const fanOutRequest: FanOutRequest = {
          skill: body.skill,
          dataDomain: body.dataDomain,
          params,
          ...(typeof body.intentId === 'string' ? { intentId: body.intentId } : {}),
          ...(body.executors ? { executors: body.executors } : {}),
          ...(body.aggregation ? { aggregation: body.aggregation } : {}),
          ...(typeof body.branchTimeoutMs === 'number' ? { branchTimeoutMs: body.branchTimeoutMs } : {}),
          ...(body.dataDomainHits ? { dataDomainHits: body.dataDomainHits, dataDomainHitsOrigin: 'caller-asserted' as const } : {}),
          ...(body.runId ? { runId: body.runId } : {}),
          ...(typeof body.dataDomainId === 'string' ? { dataDomainId: body.dataDomainId } : {}),
          ...(body.mode === 'execute' ? { mode: 'execute' as const } : {}),
          ...(body.executionDelegation ? { executionDelegation: body.executionDelegation } : {}),
          ...(resolved
            ? {
                dataDomainId: resolved.dataDomainId,
                dataDomainHits: resolved.hits,
                dataDomainHitsOrigin: 'runtime-resolved' as const,
              }
            : {}),
        };
        let result;
        try {
          result = await deps.orchestrator!.fanOut(fanOutRequest);
        } catch (thrown) {
          // A domain error is the caller's problem, not ours: an idempotency key
          // reused with different fields is a conflict (409), never a 500.
          // Anything else keeps propagating so a real bug still surfaces as one.
          if (thrown instanceof DomainError) return mapRuntimeError(reply, thrown);
          throw thrown;
        }
        reply.code(200);
        return result;
      });

      // H2: read a stored intent decision.
      app.get('/api/intents/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const result = deps.orchestrator!.getIntent(id);
        if (!result) return error(reply, 404, 'not_found', `unknown intent: ${id}`);
        return result;
      });

      // H2: cancel every non-terminal branch of an intent.
      app.post('/api/intents/:id/cancel', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {        const { id } = request.params as { id: string };
        try {
          return await deps.orchestrator!.cancelIntent(id);
        } catch (e) {
          return mapRuntimeError(reply, e);
        }
      });

      // S3: read back a run DAG by id — its wave layering and critical path,
      // plus each node's last state. The node intents themselves are reachable
      // through GET /api/intents/:id (their ids are `${dagId}::${node}`).
      app.get('/api/intents/:id/dag', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        if (!deps.dagRunner) return error(reply, 503, 'unavailable', 'the DAG runner is not assembled in this process');
        const dag = deps.dagRunner.getDag(id);
        if (!dag) return error(reply, 404, 'not_found', `unknown dag: ${id}`);
        return {
          dagId: dag.result.dagId,
          state: dag.result.state,
          criticalPath: dag.result.criticalPath,
          layers: topologicalLayers(dag.spec.nodes),
          nodes: dag.result.nodes.map(node => ({
            nodeId: node.nodeId,
            state: node.state,
            ...(node.skippedReason ? { skippedReason: node.skippedReason } : {}),
          })),
        };
      });

      // H3: server-sent events for one intent's real-time progress. An intent
      // that has already finished is replayed as one event and closed; an
      // unknown intent 404s. The raw socket is hijacked from Fastify.
      app.get('/api/intents/:id/events', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const stored = deps.orchestrator!.getIntent(id);
        if (!stored && !deps.progressHub) {
          return error(reply, 404, 'not_found', `unknown intent: ${id}`);
        }
        // M-04: bound live attachments before hijacking (a 503 still goes
        // through Fastify). Only live streams count; the stored replay below
        // closes in this tick and must stay available on a saturated process.
        if (!stored && deps.sseMaxStreams !== undefined && liveSseStreams >= deps.sseMaxStreams) {
          return error(reply, 503, 'sse_unavailable', 'live event stream capacity is exhausted');
        }

        const raw = reply.raw;
        reply.hijack();
        // The socket is taken over from Fastify here, so the global onRequest
        // CORS hook can no longer attach its headers to this reply: re-apply the
        // whitelist check against the raw response. Without this, a browser-held
        // EventSource/fetch stream is blocked by the CORS policy (no ACAO).
        const origin = request.headers.origin;
        const corsHeaders: Record<string, string> = {};
        if (typeof origin === 'string' && deps.corsOrigins && deps.corsOrigins.includes(origin)) {
          corsHeaders['Access-Control-Allow-Origin'] = origin;
          corsHeaders['Vary'] = 'Origin';
        }
        raw.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          ...corsHeaders,
        });
        raw.flushHeaders();

        if (stored) {
          raw.write('event: intent\n');
          raw.write(`data: ${JSON.stringify(stored)}\n\n`);
          raw.end();
          return;
        }

        liveSseStreams += 1;
        streamIntentProgress(raw, deps.progressHub!, id, {
          attachGraceMs: deps.sseAttachGraceMs ?? DEFAULT_SSE_ATTACH_GRACE_MS,
          onTeardown: () => {
            liveSseStreams -= 1;
          },
        });
      });

      // S15 V3 (design-streaming §3.3): polling-shaped thinking-state snapshot
      // for operator faces without an SSE client (the terminal deck). Each
      // active intent (fan-out running, or parked needs-operator) carries the
      // StreamView projected from retained progress events plus N/M settled
      // counts. Previews are projections only and never enter a decision path.
      app.get('/api/active-intents', { preHandler: requireBearer }, async () => {
        const intents = deps.orchestrator!.activeIntents().map(entry => {
          const events = deps.progressHub ? deps.progressHub.eventsOf(entry.intentId) : [];
          const view = streamViewFromProgress(events);
          const { settled, total } = settledCounts(view);
          return { ...entry, settledCount: settled, totalCount: total, view };
        });
        return { intents };
      });

      // E6.5: the cost gate's account — per-intent window spend, the configured
      // limits and the refusals since boot. Aggregates only: no branch payload,
      // credential or endpoint reaches this face. An unconfigured gate says so
      // rather than reporting an empty account as if it were a spent one.
      app.get('/api/cost', { preHandler: requireBearer }, async () => deps.orchestrator!.costReadout());

      // E1.6: offline replay of one stored decision — participants, dispatch
      // input, stances, aggregation, arbitration/judge and the operator's
      // settlement, rebuilt read-only from the persisted records. Nothing is
      // re-dispatched and no conclusion is re-derived. ?format=text renders the
      // human-readable timeline instead of JSON.
      app.get('/api/intents/:id/replay', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const { format } = request.query as { format?: unknown };
        if (format !== undefined && format !== 'json' && format !== 'text') {
          return error(reply, 400, 'invalid_request', 'query.format must be json | text');
        }
        const stored = deps.orchestrator!.getIntent(id);
        let replay: DecisionReplay;
        if (stored) {
          try {
            replay = replayDecision(stored, deps.orchestrator!.getRequest(id));
          } catch (e) {
            // An unreplayable record is a corrupt stored decision, not a bad
            // request: fail loud instead of serving a partial timeline.
            if (e instanceof ReplayError) return error(reply, 500, 'replay_failed', e.message);
            throw e;
          }
        } else {
          // deferred #42: a settled intent may live in the out-window archive.
          const archived = await deps.intentArchive?.find(id);
          if (archived) {
            try {
              replay = replayDecision(archived.result, archived.request);
            } catch (e) {
              // An archived record that cannot rebuild a timeline is an honest
              // 501, not a half timeline (design §4.3).
              if (e instanceof ReplayError) return error(reply, 501, 'replay_failed', e.message);
              throw e;
            }
          } else {
            // Eviction mode deletes out-window records instead of archiving
            // them; a miss then cannot tell "never existed" from "evicted", so
            // the mode is surfaced rather than silently guessed (design §4.5).
            return error(reply, 404, 'not_found', `unknown intent: ${id}`, deps.retention === 'evict' ? { archived: false, evicted: true } : undefined);
          }
        }
        if (format === 'text') {
          reply.type('text/plain; charset=utf-8');
          return renderReplay(replay);
        }
        return replay;
      });

      // S6 V2 (design-observability §5): one intent's machine-readable span
      // tree, rebuilt read-only from the audit spine + retained progress
      // events. Same bearer gate as replay; nothing is re-dispatched and no
      // conclusion is re-derived (trace is a projection, design §2). A
      // retention-evicted intent returns 404 — the tree facts are gone with
      // the buffer, and guessing an empty tree would mislead.
      app.get('/api/intents/:id/trace', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const progress = deps.progressHub ? deps.progressHub.eventsOf(id) : [];
        if (progress.length === 0 || !deps.auditFile) {
          return error(reply, 404, 'not_found', `unknown intent or retention-evicted: ${id}`);
        }
        const runIds = new Set<string>();
        for (const e of progress) {
          if ('runId' in e && e.runId !== undefined) runIds.add(e.runId);
        }
        let audit: AuditEntry[];
        try {
          audit = readAuditLog(deps.auditFile);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
            audit = [];
          } else {
            log('audit-trail-unreadable', e instanceof Error ? e.message : String(e), { file: deps.auditFile });
            return error(reply, 500, 'audit_unreadable', 'audit trail is not readable');
          }
        }
        const scoped = audit.filter(a => a.runId !== undefined && runIds.has(a.runId));
        // TracePort v1 §2: model spans from the intent's DecisionTrace records
        // and decision-step spans from the settled decision layer's facts.
        const result = deps.orchestrator?.getIntent(id);
        const conclusion = result?.decision.conclusion;
        return buildTraceTree({
          audit: scoped,
          progress,
          ...(deps.decisionTraceBuffer ? { traces: deps.decisionTraceBuffer.forRuns(runIds) } : {}),
          ...(result
            ? {
                steps: {
                  ...(result.backendArbitration ? { arbitration: result.backendArbitration } : {}),
                  ...(result.judgeReview ? { judge: result.judgeReview } : {}),
                  ...(conclusion !== null && conclusion !== undefined ? { conclusion } : {}),
                },
              }
            : {}),
        });
      });
    }

    // TracePort v1 §5 (D-5): cross-intent trace query over the JSONL export's
    // in-memory index (single-operator scale). Bearer-gated like every other
    // observability face; payloads are redacted and bounded per D-4 in the
    // query layer before anything leaves the process.
    if (deps.traceExporter) {
      const traceExporter = deps.traceExporter;
      app.get('/api/v1/traces', { preHandler: requireServiceScope('zeus:trace:read') }, async (request: FastifyRequest, reply: FastifyReply) => {
        const q = request.query as Record<string, string | undefined>;
        const param = (name: string): string | undefined => {
          const v = q[name];
          return v === undefined || v === '' ? undefined : v;
        };
        const from = param('from');
        const to = param('to');
        if (from !== undefined && Number.isNaN(Date.parse(from))) {
          return error(reply, 400, 'invalid_request', 'from must be an ISO timestamp');
        }
        if (to !== undefined && Number.isNaN(Date.parse(to))) {
          return error(reply, 400, 'invalid_request', 'to must be an ISO timestamp');
        }
        const microsOk = (v: string | undefined): boolean => {
          if (v === undefined) return true;
          const n = Number(v);
          return Number.isInteger(n) && n >= 0;
        };
        const minCostRaw = param('min_cost_micros');
        const maxCostRaw = param('max_cost_micros');
        if (!microsOk(minCostRaw)) return error(reply, 400, 'invalid_request', 'min_cost_micros must be a non-negative integer');
        if (!microsOk(maxCostRaw)) return error(reply, 400, 'invalid_request', 'max_cost_micros must be a non-negative integer');
        const limitRaw = param('limit');
        if (limitRaw !== undefined) {
          const n = Number(limitRaw);
          if (!Number.isInteger(n) || n < 1) return error(reply, 400, 'invalid_request', 'limit must be a positive integer');
        }
        const agent = param('agent');
        const traceId = param('trace_id');
        const trees = await traceExporter.readBack();
        return queryTraceTrees(trees, {
          ...(agent !== undefined ? { agent } : {}),
          ...(from !== undefined ? { from } : {}),
          ...(to !== undefined ? { to } : {}),
          ...(minCostRaw !== undefined ? { minCostMicros: Number(minCostRaw) } : {}),
          ...(maxCostRaw !== undefined ? { maxCostMicros: Number(maxCostRaw) } : {}),
          ...(traceId !== undefined ? { traceId } : {}),
          ...(limitRaw !== undefined ? { limit: Math.min(Number(limitRaw), MAX_QUERY_LIMIT) } : {}),
        });
      });
    }

    // design-evals W4-2 (FR5-2): eval run query over the JSONL store's
    // in-memory index. Bearer-gated like every other observability face; the
    // store is written by the offline runner (opt-in --runs-file) and only
    // read here, so the serve process never produces eval data. Records are
    // runner-produced facts (scored checks, metrics) — no user content — and
    // carry the legacy reports/ JSON fields (ranAt/cases/report) unchanged.
    if (deps.evalRunsStore) {
      const evalRunsStore = deps.evalRunsStore;
      app.get('/api/v1/eval-runs', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const q = request.query as Record<string, string | undefined>;
        const param = (name: string): string | undefined => {
          const v = q[name];
          return v === undefined || v === '' ? undefined : v;
        };
        const from = param('from');
        const to = param('to');
        if (from !== undefined && Number.isNaN(Date.parse(from))) {
          return error(reply, 400, 'invalid_request', 'from must be an ISO timestamp');
        }
        if (to !== undefined && Number.isNaN(Date.parse(to))) {
          return error(reply, 400, 'invalid_request', 'to must be an ISO timestamp');
        }
        const limitRaw = param('limit');
        if (limitRaw !== undefined) {
          const n = Number(limitRaw);
          if (!Number.isInteger(n) || n < 1) return error(reply, 400, 'invalid_request', 'limit must be a positive integer');
        }
        const suite = param('suite');
        const model = param('model');
        const runId = param('run_id');
        const runs = await evalRunsStore.readBack();
        return queryEvalRuns(runs, {
          ...(suite !== undefined ? { suite } : {}),
          ...(model !== undefined ? { model } : {}),
          ...(runId !== undefined ? { runId } : {}),
          ...(from !== undefined ? { from } : {}),
          ...(to !== undefined ? { to } : {}),
          ...(limitRaw !== undefined ? { limit: Math.min(Number(limitRaw), MAX_EVAL_RUN_QUERY_LIMIT) } : {}),
        });
      });
    }

    if (deps.oversight) {
      // H2: list the escalation queue (optionally narrowed by status and/or kind).
      app.get('/api/escalations', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { status, kind } = request.query as { status?: string; kind?: string };
        if (status !== undefined && !ESCALATION_STATUSES.includes(status as EscalationStatus)) {
          return error(reply, 400, 'invalid_request', `status must be one of ${ESCALATION_STATUSES.join(', ')}`);
        }
        if (kind !== undefined && !ESCALATION_KINDS.includes(kind as EscalationKind)) {
          return error(reply, 400, 'invalid_request', `kind must be one of ${ESCALATION_KINDS.join(', ')}`);
        }
        return {
          escalations: deps.oversight!.list(
            status as EscalationStatus | undefined,
            kind as EscalationKind | undefined,
          ),
        };
      });

      // H2: read one escalation (a caller polling a known id should not have to
      // refetch the whole queue).
      app.get('/api/escalations/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const escalation = deps.oversight!.get(id);
        if (!escalation) return error(reply, 404, 'not_found', `unknown escalation: ${id}`);
        return escalation;
      });

      // H2: approve a task-input escalation (records the decision; re-dispatch is the caller's job).
      app.post('/api/escalations/:id/approve', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const note = optionalNote(request.body);
        try {
          return deps.oversight!.approve(id, note);
        } catch (e) {
          return mapRuntimeError(reply, e);
        }
      });

      // H2: reject a task-input escalation (cancels the executor-side task).
      app.post('/api/escalations/:id/reject', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const note = optionalNote(request.body);
        try {
          return await deps.oversight!.reject(id, note);
        } catch (e) {
          return mapRuntimeError(reply, e);
        }
      });

      // H2 (E6.3): one-click approve-and-resume — resume a task-input branch
      // with human-supplied parameters, then mark the escalation approved.
      // M-02: resume must succeed before the approval is recorded, otherwise a
      // failed resume leaves the escalation permanently approved with no retry.
      // Execute-mode intents require a fresh execution delegation; the one
      // carried by the original fan-out was consumed at first dispatch.
      app.post('/api/escalations/:id/approve-resume', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const body = (request.body ?? {}) as { params?: unknown; note?: unknown; executionDelegation?: unknown };
        if (!body.params || typeof body.params !== 'object' || Array.isArray(body.params)) {
          return error(reply, 400, 'invalid_request', 'body.params object is required');
        }
        if (body.executionDelegation !== undefined && (typeof body.executionDelegation !== 'object' || body.executionDelegation === null || Array.isArray(body.executionDelegation))) {
          return error(reply, 400, 'invalid_request', 'body.executionDelegation must be an execution delegation object');
        }
        const escalation = deps.oversight!.get(id);
        if (!escalation) return error(reply, 404, 'not_found', `unknown escalation: ${id}`);
        if (escalation.kind !== 'task-input') {
          return error(reply, 400, 'invalid_request', `escalation ${id} is ${escalation.kind}; only task-input can resume`);
        }
        const intentId = await deps.orchestrator!.findIntentForBranchRun(escalation.runId, escalation.executor);
        if (!intentId) return error(reply, 409, 'conflict', `no stored intent branch matches escalation ${id}`);
        const note = typeof body.note === 'string' ? body.note : undefined;
        try {
          const intent = await deps.orchestrator!.resumeBranch(
            intentId,
            escalation.executor,
            body.params as Record<string, unknown>,
            body.executionDelegation as FanOutRequest['executionDelegation'],
          );
          const approved = deps.oversight!.approve(id, note);
          return { escalation: approved, intent };
        } catch (e) {
          return mapRuntimeError(reply, e);
        }
      });

      // Self-host loop step 5: approving a delegation-limit row means issuing a
      // fresh bounded contract (the human widening authority), then rebinding
      // the named watch so its next tick derives from it. This never re-dispatches
      // the refused fire — the next evaluation decides whether the condition still
      // holds, which is the trigger contract from §3.2.
      if (deps.delegationContracts && deps.watches) {
        app.post('/api/escalations/:id/approve-contract', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
          const { id } = request.params as { id: string };
          const body = (request.body ?? {}) as { grantedBy?: unknown; limits?: unknown; reason?: unknown; executor?: unknown };
          const escalation = deps.oversight!.get(id);
          if (!escalation) return error(reply, 404, 'not_found', `unknown escalation: ${id}`);
          if (escalation.kind !== 'delegation-limit') {
            return error(reply, 400, 'invalid_request', `escalation ${id} is ${escalation.kind}; only delegation-limit can approve a contract`);
          }
          if (!escalation.watchId) {
            return error(reply, 409, 'conflict', `escalation ${id} names no watch to rebind`);
          }
          const watch = deps.watches!.get(escalation.watchId);
          if (!watch) return error(reply, 409, 'conflict', `watch no longer registered: ${escalation.watchId}`);
          if (!isNonEmptyString(body.grantedBy)) return error(reply, 400, 'invalid_request', 'body.grantedBy is required');
          const limits = body.limits as Record<string, unknown> | undefined;
          if (!limits || typeof limits !== 'object') {
            return error(reply, 400, 'invalid_request', 'body.limits { maxChildTickets, maxConcurrent, windowEndsAt } is required');
          }
          if (!Number.isInteger(limits.maxChildTickets) || (limits.maxChildTickets as number) <= 0) {
            return error(reply, 400, 'invalid_request', 'body.limits.maxChildTickets must be a positive integer');
          }
          if (!Number.isInteger(limits.maxConcurrent) || (limits.maxConcurrent as number) <= 0) {
            return error(reply, 400, 'invalid_request', 'body.limits.maxConcurrent must be a positive integer');
          }
          if ((limits.maxConcurrent as number) > (limits.maxChildTickets as number)) {
            return error(reply, 400, 'invalid_request', 'body.limits.maxConcurrent cannot exceed maxChildTickets');
          }
          if (!isNonEmptyString(limits.windowEndsAt) || Number.isNaN(Date.parse(limits.windowEndsAt))) {
            return error(reply, 400, 'invalid_request', 'body.limits.windowEndsAt must be a parseable future date');
          }
          if (body.executor !== undefined && !isNonEmptyString(body.executor)) {
            return error(reply, 400, 'invalid_request', 'body.executor must be a non-empty string');
          }
          try {
            const contract = await issueDelegationContract(
              {
                grantedBy: body.grantedBy,
                skill: escalation.skill,
                // An execute contract must cover the execute gate's capability;
                // the caller cannot widen past what this escalation needs.
                capabilities: ['execute'],
                ...(isNonEmptyString(body.executor) ? { executor: body.executor } : {}),
                limits: {
                  maxChildTickets: limits.maxChildTickets as number,
                  maxConcurrent: limits.maxConcurrent as number,
                  windowEndsAt: limits.windowEndsAt,
                },
              },
              { signer: deps.signer, ...(deps.now ? { now: deps.now } : {}) },
            );
            deps.delegationContracts!.add(contract);
            deps.watches!.bindDelegation(watch.id, contract.id);
            deps.delegationContractAudit?.({
              at: contract.issuedAt,
              decision: 'delegation-contract-issued',
              contractId: contract.id,
              grantedBy: contract.grantedBy,
              skill: contract.skill,
              ...(contract.executor ? { executor: contract.executor } : {}),
              capabilities: contract.capabilities,
              keyId: contract.keyId,
              windowEndsAt: contract.limits.windowEndsAt,
              maxChildTickets: contract.limits.maxChildTickets,
              maxConcurrent: contract.limits.maxConcurrent,
              reason: `approved from escalation ${id} (watch ${watch.id}${escalation.limitReason ? `, was ${escalation.limitReason}` : ''})`,
            });
            const approved = deps.oversight!.approve(
              id,
              isNonEmptyString(body.reason)
                ? (body.reason)
                : `new contract ${contract.id} bound to watch ${watch.id}`,
            );
            reply.code(201);
            return { escalation: approved, contract, watch: deps.watches!.get(watch.id) };
          } catch (thrown) {
            if (thrown instanceof DelegationContractError) return error(reply, 400, 'invalid_request', thrown.message);
            return mapRuntimeError(reply, thrown);
          }
        });
      }

      // H2 (E6.2): settle an intent-conflict by accepting a stance; writes the
      // operator's decision back into the aggregated result.
      if (deps.orchestrator) {
        app.post('/api/escalations/:id/resolve', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
          const { id } = request.params as { id: string };
          const body = (request.body ?? {}) as { stance?: unknown; note?: unknown };
          if (typeof body.stance !== 'string' || body.stance.trim() === '') {
            return error(reply, 400, 'invalid_request', 'body.stance is required');
          }
          const escalation = deps.oversight!.get(id);
          if (!escalation) return error(reply, 404, 'not_found', `unknown escalation: ${id}`);
          if (escalation.kind !== 'intent-conflict') {
            return error(reply, 400, 'invalid_request', `escalation ${id} is ${escalation.kind}; use approve/reject`);
          }
          if (!escalation.intentId) return error(reply, 409, 'conflict', `escalation ${id} is not linked to an intent`);
          const note = typeof body.note === 'string' ? body.note : undefined;
          try {
            const decided = deps.oversight!.decideConflict(id, body.stance, note);
            const intent = deps.orchestrator!.resolveIntent(escalation.intentId, {
              escalationId: id,
              stance: body.stance,
              ...(note ? { note } : {}),
            });
            return { escalation: decided, intent };
          } catch (e) {
            return mapRuntimeError(reply, e);
          }
        });
      }
    }

    if (deps.metrics) {
      app.get('/api/metrics', { preHandler: requireBearer }, async () => deps.metrics!.snapshot());
      // S6 V3: persisted metrics snapshots, oldest first — the trend answer
      // across restarts that the live window cannot give. Same bearer gate;
      // 404 with the not-configured reason when no history was wired.
      if (deps.metricsHistory) {
        app.get('/api/metrics/history', { preHandler: requireBearer }, async (_request: FastifyRequest, reply: FastifyReply) => {
          try {
            return await deps.metricsHistory!.read();
          } catch (e) {
            // Raw fs/parse errors (EISDIR, a torn index line, ...) may carry the
            // local history path; answer generically and keep the detail server-side.
            log('metrics-history-unreadable', e instanceof Error ? e.message : String(e));
            return error(reply, 500, 'metrics_history_unreadable', 'metrics history is not readable');
          }
        });
      }
    }

    if (deps.memoryStore) {
      // Memory face (design-memory-consolidation): the operator reads one dataDomain's
      // events, facts and hybrid recall, exercises the right to be forgotten and
      // checks the fact source's integrity. There is no fact write route — facts
      // change only through consolidation, so this face is read + retract.
      app.get('/api/memory/events', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as { dataDomainId?: unknown; runId?: unknown };
        if (!isNonEmptyString(query.dataDomainId)) {
          return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
        }
        if (query.runId !== undefined && !isNonEmptyString(query.runId)) {
          return error(reply, 400, 'invalid_request', 'query.runId must be a string');
        }
        return { events: deps.memoryStore!.read(query.dataDomainId, query.dataDomainId, query.runId) };
      });

      app.get('/api/memory/facts', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as { dataDomainId?: unknown };
        if (!isNonEmptyString(query.dataDomainId)) {
          return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
        }
        return { facts: deps.memoryStore!.facts(query.dataDomainId, query.dataDomainId) };
      });

      // Offline replay of one run: its events plus every fact whose provenance
      // cites one of them. Read-only, and still bound to a single dataDomain.
      app.get('/api/memory/replay', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as { dataDomainId?: unknown; runId?: unknown };
        if (!isNonEmptyString(query.dataDomainId)) {
          return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
        }
        if (!isNonEmptyString(query.runId)) {
          return error(reply, 400, 'invalid_request', 'query.runId is required');
        }
        return deps.memoryStore!.replay(query.dataDomainId, query.runId);
      });

      // Hybrid BM25 + vector recall over the dataDomain's live facts. The index is a
      // derived artifact, rebuilt from the fact source on demand.
      app.get('/api/memory/recall', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as { dataDomainId?: unknown; q?: unknown; limit?: unknown; alpha?: unknown };
        if (!isNonEmptyString(query.dataDomainId)) {
          return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
        }
        if (!isNonEmptyString(query.q)) {
          return error(reply, 400, 'invalid_request', 'query.q is required');
        }
        const limit = query.limit === undefined ? undefined : parsePositiveInt(query.limit);
        if (query.limit !== undefined && limit === undefined) {
          return error(reply, 400, 'invalid_request', 'query.limit must be a positive integer');
        }
        const alpha = query.alpha === undefined ? undefined : parseUnitInterval(query.alpha);
        if (query.alpha !== undefined && alpha === undefined) {
          return error(reply, 400, 'invalid_request', 'query.alpha must be a number in [0,1]');
        }
        const hits = await deps.memoryStore!.searchRecall(query.dataDomainId, query.dataDomainId, query.q, {
          ...(limit !== undefined ? { limit } : {}),
          ...(alpha !== undefined ? { alpha } : {}),
        });
        return { hits };
      });

      // Right to be forgotten: facts become retracted, leave the recall index
      // immediately and gain a tombstone. Unknown / already-retracted facts are
      // a no-op, so a repeated request is safe.
      app.post('/api/memory/retract', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as {
          dataDomainId?: unknown; factIds?: unknown; reason?: unknown; requestedBy?: unknown;
        };
        if (!isNonEmptyString(body.dataDomainId)) {
          return error(reply, 400, 'invalid_request', 'body.dataDomainId is required');
        }
        if (!(Array.isArray(body.factIds) && body.factIds.length > 0 && body.factIds.every(isNonEmptyString))) {
          return error(reply, 400, 'invalid_request', 'body.factIds must be a non-empty array of fact ids');
        }
        const context = retractionContext(body.reason, body.requestedBy);
        if (!context) {
          return error(reply, 400, 'invalid_request', 'body.reason and body.requestedBy are required');
        }
        const retractions = deps.memoryStore!.retractFacts(body.dataDomainId, body.factIds, context);
        // A no-op retraction (unknown / already-retracted ids) changes no
        // state; a real erasure is flushed before the answer so it survives a
        // crash before the next periodic save.
        if (retractions.length > 0) {
          try {
            await deps.persistState?.();
          } catch (err) {
            return error(
              reply, 500, 'state_not_persisted',
              `retraction applied in memory but the state flush failed: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        return { retractions };
      });

      app.post('/api/memory/forget-subject', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as {
          dataDomainId?: unknown; subject?: unknown; reason?: unknown; requestedBy?: unknown;
        };
        if (!isNonEmptyString(body.dataDomainId)) {
          return error(reply, 400, 'invalid_request', 'body.dataDomainId is required');
        }
        if (!isNonEmptyString(body.subject)) {
          return error(reply, 400, 'invalid_request', 'body.subject is required');
        }
        const context = retractionContext(body.reason, body.requestedBy);
        if (!context) {
          return error(reply, 400, 'invalid_request', 'body.reason and body.requestedBy are required');
        }
        const retractions = deps.memoryStore!.forgetSubject(body.dataDomainId, body.subject, context);
        if (retractions.length > 0) {
          try {
            await deps.persistState?.();
          } catch (err) {
            return error(
              reply, 500, 'state_not_persisted',
              `retraction applied in memory but the state flush failed: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
        return { retractions };
      });

      app.get('/api/memory/retractions', { preHandler: requireBearer }, async () => ({
        retractions: deps.memoryStore!.listRetractions(),
      }));

      // Cross-section invariants over the current fact source; a non-empty
      // violation list means the derived recall index must not be trusted.
      app.get('/api/memory/integrity', { preHandler: requireBearer }, async () => {
        const violations = deps.memoryStore!.verifyIntegrity();
        return { ok: violations.length === 0, violations };
      });

      // Drift reconciliation has two halves, and only one of them was reachable:
      // `integrity` runs verifyMemoryState on the live store, while
      // reconcileMemoryStates diffs two snapshots. Both sides of that diff come
      // from here - a snapshot taken now, or one restored from a backup - so an
      // operator can answer "what changed in the fact source since then".
      app.get('/api/memory/snapshot', { preHandler: requireBearer }, async () => ({
        capturedAt: now().toISOString(),
        state: deps.memoryStore!.exportState(),
      }));

      app.post('/api/memory/reconcile', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as { previous?: unknown; current?: unknown };
        const previousProblem = memoryStateProblem(body.previous, 'body.previous');
        if (previousProblem) return error(reply, 400, 'invalid_request', previousProblem);
        if (body.current !== undefined) {
          const problem = memoryStateProblem(body.current, 'body.current');
          if (problem) return error(reply, 400, 'invalid_request', problem);
        }
        // Read-only on both sides: this never imports a state into the running
        // runtime, so a stale snapshot cannot overwrite live facts.
        return reconcileMemoryStates(
          body.previous as MemoryState,
          (body.current ?? deps.memoryStore!.exportState()) as MemoryState
        );
      });

      // MemoryPort v1 §7 (ruling D-6): cross-agent consumer face. Mounted
      // only when ZEUS_MEMORY_SERVICE_TOKENS (namespace:token pairs) is
      // configured (fail-closed). Each token binds to exactly one namespace:
      // the bound namespace overrides any caller-claimed one, so a consumer
      // cannot read, write, or erase another dataDomain's memory. Every call is
      // audited by the injected memoryServiceAudit line (content hashes only).
      if (deps.memoryServiceTokens) {
        const tokenToNamespace = deps.memoryServiceTokens;
        const requireMemoryServiceToken = async (
          request: FastifyRequest,
          reply: FastifyReply,
        ): Promise<void> => {
          const header = request.headers.authorization ?? '';
          const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
          let bound: string | undefined;
          if (presented) {
            for (const [namespace, token] of Object.entries(tokenToNamespace)) {
              if (constantTimeEqual(presented, token)) {
                bound = namespace;
                break;
              }
            }
          }
          if (!bound) {
            await reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized' });
            return;
          }
          (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace = bound;
        };

        const MEMORY_KINDS = ['preference', 'fact', 'decision', 'episodic'] as const;

        app.post('/api/v1/memory/recall', { preHandler: requireMemoryServiceToken }, async (request: FastifyRequest, reply: FastifyReply) => {
          const namespace = (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace;
          const body = (request.body ?? {}) as { namespace?: unknown; query?: unknown; k?: unknown; kinds?: unknown };
          if (body.namespace !== undefined && body.namespace !== namespace) {
            return error(reply, 403, 'forbidden', 'body.namespace does not match the token-bound namespace');
          }
          if (!isNonEmptyString(body.query)) {
            return error(reply, 400, 'invalid_request', 'body.query is required');
          }
          const k = body.k === undefined ? undefined : parsePositiveInt(body.k);
          if (body.k !== undefined && k === undefined) {
            return error(reply, 400, 'invalid_request', 'body.k must be a positive integer');
          }
          if (body.kinds !== undefined && !(Array.isArray(body.kinds) && body.kinds.every(isNonEmptyString))) {
            return error(reply, 400, 'invalid_request', 'body.kinds must be an array of strings');
          }
          const hits = await deps.memoryStore!.searchRecall(namespace, namespace, body.query, {
            ...(k !== undefined ? { limit: k } : {}),
          });
          const filtered = Array.isArray(body.kinds)
            ? hits.filter(hit => (body.kinds as string[]).includes(hit.fact.kind ?? 'fact'))
            : hits;
          deps.memoryServiceAudit?.(
            'memory-service-call',
            `namespace=${namespace} action=recall queryHash=${sha256Hex(body.query).slice(0, 16)} hits=${filtered.length}`,
          );
          return {
            hits: filtered.map(hit => ({
              factId: hit.fact.factId,
              kind: hit.fact.kind ?? 'fact',
              subject: hit.fact.subject,
              predicate: hit.fact.predicate,
              object: hit.fact.object,
              confidence: hit.fact.confidence,
              score: Number(hit.score.toFixed(4)),
              provenance: hit.fact.provenance,
            })),
          };
        });

        app.post('/api/v1/memory/remember', { preHandler: requireMemoryServiceToken }, async (request: FastifyRequest, reply: FastifyReply) => {
          const namespace = (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace;
          const body = (request.body ?? {}) as Record<string, unknown>;
          if (body.namespace !== undefined && body.namespace !== namespace) {
            return error(reply, 403, 'forbidden', 'body.namespace does not match the token-bound namespace');
          }
          const kind = body.kind === undefined ? 'fact' : body.kind;
          if (typeof kind !== 'string' || !(MEMORY_KINDS as readonly string[]).includes(kind)) {
            return error(reply, 400, 'invalid_request', 'body.kind must be preference|fact|decision|episodic');
          }
          const importance = body.importance === undefined ? undefined : parseUnitInterval(body.importance);
          if (body.importance !== undefined && importance === undefined) {
            return error(reply, 400, 'invalid_request', 'body.importance must be a number in [0,1]');
          }
          // Contract §7 shape: { kind, content, importance? } lands as a
          // single SPO claim rooted at the namespace; the SPO triple form is
          // the structured alternative. provenance flows into the event refs.
          let subject: string;
          let predicate: string;
          let object: unknown;
          if (body.content !== undefined) {
            if (!isNonEmptyString(body.content)) {
              return error(reply, 400, 'invalid_request', 'body.content must be a non-empty string');
            }
            subject = namespace;
            predicate = 'note';
            object = body.content;
          } else {
            if (!isNonEmptyString(body.subject) || !isNonEmptyString(body.predicate)) {
              return error(reply, 400, 'invalid_request', 'body.content, or body.subject and body.predicate, is required');
            }
            if (body.object === undefined) {
              return error(reply, 400, 'invalid_request', 'body.object is required with body.subject/body.predicate');
            }
            subject = body.subject;
            predicate = body.predicate;
            object = body.object;
          }
          if (JSON.stringify(object ?? null).length > 65_536) {
            return error(reply, 400, 'invalid_request', 'body.object exceeds the 64KB limit');
          }
          if (body.provenance !== undefined && !(Array.isArray(body.provenance) && body.provenance.every(isNonEmptyString))) {
            return error(reply, 400, 'invalid_request', 'body.provenance must be an array of strings');
          }
          const event: MemoryEvent = {
            eventId: `mem-svc-${crypto.randomUUID()}`,
            dataDomainId: namespace,
            runId: 'memory-service',
            source: { agentId: namespace },
            kind: 'claim',
            content: {
              subject,
              predicate,
              object,
              ...(kind !== 'fact' ? { category: kind as (typeof MEMORY_KINDS)[number] } : {}),
              ...(importance !== undefined ? { importance } : {}),
            },
            refs: Array.isArray(body.provenance) ? [...(body.provenance)] : [],
            confidence: 0.9,
            occurredAt: new Date().toISOString(),
          };
          deps.memoryStore!.append(event);
          await deps.memoryStore!.consolidateDataDomain(namespace);
          deps.memoryServiceAudit?.(
            'memory-service-call',
            `namespace=${namespace} action=remember factId=${factId(namespace, subject, predicate, object)}`,
          );
          return {
            factId: factId(namespace, subject, predicate, object),
            status: 'remembered',
          };
        });

        app.post('/api/v1/memory/forget', { preHandler: requireMemoryServiceToken }, async (request: FastifyRequest, reply: FastifyReply) => {
          const namespace = (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace;
          const body = (request.body ?? {}) as Record<string, unknown>;
          if (body.namespace !== undefined && body.namespace !== namespace) {
            return error(reply, 403, 'forbidden', 'body.namespace does not match the token-bound namespace');
          }
          if (!isNonEmptyString(body.reason)) {
            return error(reply, 400, 'invalid_request', 'body.reason is required');
          }
          const context = { reason: body.reason, requestedBy: namespace };
          let records;
          if (Array.isArray(body.factIds) && body.factIds.length > 0 && body.factIds.every(isNonEmptyString)) {
            records = deps.memoryStore!.retractFacts(namespace, body.factIds, context);
          } else if (isNonEmptyString(body.subject)) {
            records = deps.memoryStore!.forgetSubject(namespace, body.subject, context);
          } else {
            return error(reply, 400, 'invalid_request', 'body.factIds (non-empty array) or body.subject is required');
          }
          // M-12 parity with the internal face: a real erasure is flushed
          // before the answer, so a crash cannot resurrect the memory.
          if (records.length > 0) {
            try {
              await deps.persistState?.();
            } catch (err) {
              return error(
                reply,
                500,
                'state_not_persisted',
                `retraction applied but persistence failed: ${err instanceof Error ? err.message : 'unknown error'}`,
              );
            }
          }
          deps.memoryServiceAudit?.(
            'memory-service-call',
            `namespace=${namespace} action=forget retracted=${records.length}`,
          );
          return { retracted: records.length, records };
        });

        app.get('/api/v1/memory/counts', { preHandler: requireMemoryServiceToken }, async (request: FastifyRequest) => {
          const namespace = (request as FastifyRequest & { memoryNamespace: string }).memoryNamespace;
          const facts = deps.memoryStore!.facts(namespace, namespace)
            .filter(fact => fact.status !== 'retracted');
          const byKind: Record<string, number> = {};
          for (const fact of facts) {
            const kind = fact.kind ?? 'fact';
            byKind[kind] = (byKind[kind] ?? 0) + 1;
          }
          deps.memoryServiceAudit?.(
            'memory-service-call',
            `namespace=${namespace} action=counts facts=${facts.length}`,
          );
          return { namespace, facts: facts.length, byKind };
        });
      }

      // E8.3: read diary entries (optionally one dataDomain/date), built on demand.
      app.get('/api/diary', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const parsed = parseDiarySelection(request.query as Record<string, unknown>);
        if ('reject' in parsed) return error(reply, 400, 'invalid_request', parsed.reject);
        try {
          const entries = buildDiariesFromState(deps.memoryStore!.exportState(), parsed.options);
          if (parsed.options.date !== undefined && entries.length === 0) {
            return error(reply, 404, 'not_found', `no diary for ${parsed.options.date}`);
          }
          return { entries };
        } catch (e) {
          return mapDiaryError(reply, e);
        }
      });

      // The structured export the design promises: the same stable JSON the
      // persist path serialises, handed over directly, writing to no dataDomain.
      app.get('/api/diary/export', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const parsed = parseDiarySelection(request.query as Record<string, unknown>);
        if ('reject' in parsed) return error(reply, 400, 'invalid_request', parsed.reject);
        try {
          const entries = buildDiariesFromState(deps.memoryStore!.exportState(), parsed.options);
          if (parsed.options.date !== undefined && entries.length === 0) {
            return error(reply, 404, 'not_found', `no diary for ${parsed.options.date}`);
          }
          return reply.type('application/json').send(exportDiary(entries));
        } catch (e) {
          return mapDiaryError(reply, e);
        }
      });

      // E8.3: build diaries and persist them through DataDomain.write.
      app.post('/api/diary/generate', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as {
          dataDomainId?: unknown; date?: unknown; timeZone?: unknown; dir?: unknown; grant?: unknown;
        };
        if (body.dataDomainId !== undefined && typeof body.dataDomainId !== 'string') {
          return error(reply, 400, 'invalid_request', 'body.dataDomainId must be a string');
        }
        if (body.date !== undefined && !isValidDate(body.date)) {
          return error(reply, 400, 'invalid_request', 'body.date must be YYYY-MM-DD');
        }
        if (body.timeZone !== undefined && typeof body.timeZone !== 'string') {
          return error(reply, 400, 'invalid_request', 'body.timeZone must be a string');
        }
        if (body.dir !== undefined && typeof body.dir !== 'string') {
          return error(reply, 400, 'invalid_request', 'body.dir must be a string');
        }
        if (!deps.dataDomainStore || typeof deps.dataDomainStore.write !== 'function') {
          return error(reply, 409, 'conflict', 'no writable dataDomain connected; cannot persist diary');
        }
        if (body.grant !== undefined && (typeof body.grant !== 'object' || body.grant === null)) {
          return error(reply, 400, 'invalid_request', 'body.grant must be a operator write grant object');
        }
        const grant = body.grant as OperatorWriteGrant | undefined;
        try {
          const entries = buildDiariesFromState(deps.memoryStore!.exportState(), {
            ...(typeof body.dataDomainId === 'string' ? { dataDomainId: body.dataDomainId } : {}),
            ...(isValidDate(body.date) ? { date: body.date } : {}),
            ...(typeof body.timeZone === 'string' ? { timeZone: body.timeZone } : {}),
          });
          if (entries.length === 0) {
            return error(reply, 400, 'invalid_request', 'no memory events to build a diary from');
          }
          const generated: Array<{ dataDomainId: string; date: string; itemId: string }> = [];
          for (const entry of entries) {
            const { itemId } = await persistDiary(deps.dataDomainStore, entry, {
              ...(typeof body.dir === 'string' ? { dir: body.dir } : {}),
              // An enterprise dataDomain only accepts a diary write carrying a operator
              // grant (POST /api/dataDomain/write-grants); the store is what refuses or
              // accepts it, so nothing here second-guesses the credential.
              ...(grant !== undefined ? { grant } : {}),
            });
            generated.push({ dataDomainId: entry.dataDomainId, date: entry.date, itemId });
          }
          return reply.code(201).send({ generated });
        } catch (e) {
          return mapDiaryError(reply, e);
        }
      });
    }

    if (deps.skillRegistry) {
      // E2.6: recognize an operator instruction as a plan-only intent.
      // Recognition never authorizes execution; the execution-delegation gate
      // is the only path to execute. The instruction stays on the machine
      // unless the caller explicitly opts into the external backend
      // (useModel: true); the backend is the same pluggable DecisionBackend
      // that powers arbitration (design-decision-backend).
      app.post('/api/intents/recognize', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as { text?: unknown; dataDomain?: unknown; useModel?: unknown };
        if (typeof body.text !== 'string' || body.text.trim() === '') {
          return error(reply, 400, 'invalid_request', 'body.text must be a non-empty string');
        }
        if (body.dataDomain !== undefined && body.dataDomain !== 'personal' && body.dataDomain !== 'enterprise') {
          return error(reply, 400, 'invalid_request', 'body.dataDomain must be "personal" or "enterprise"');
        }
        if (body.useModel !== undefined && typeof body.useModel !== 'boolean') {
          return error(reply, 400, 'invalid_request', 'body.useModel must be a boolean');
        }
        const catalog = deps.skillRegistry!.list().map(spec => ({
          id: spec.id,
          name: spec.name,
          description: spec.description ?? '',
          ...(spec.aliases !== undefined ? { aliases: spec.aliases } : {}),
        }));
        const result = await recognizeIntent({
          text: body.text,
          ...(deps.decisionBackend ? { backend: deps.decisionBackend } : {}),
          catalog,
          dataDomain: body.dataDomain === undefined ? 'personal' : body.dataDomain,
          useModel: body.useModel === true,
        });
        reply.code(result.ok ? 200 : 422);
        return result;
      });

      // E2.2: the skill catalogue. Active versions by default, filterable by
      // domain / tag / status (an explicit status reaches deprecated and
      // uninstalled specs, which stay auditable).
      app.get('/api/skills', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as { domain?: unknown; tag?: unknown; status?: unknown };
        if (query.status !== undefined && !SKILL_STATUSES.includes(query.status as SkillStatus)) {
          return error(reply, 400, 'invalid_request', `query.status must be one of ${SKILL_STATUSES.join(', ')}`);
        }
        if (query.domain !== undefined && !isNonEmptyString(query.domain)) {
          return error(reply, 400, 'invalid_request', 'query.domain must be a string');
        }
        if (query.tag !== undefined && !isNonEmptyString(query.tag)) {
          return error(reply, 400, 'invalid_request', 'query.tag must be a string');
        }
        return {
          skills: deps.skillRegistry!.list({
            ...(isNonEmptyString(query.domain) ? { domain: query.domain } : {}),
            ...(isNonEmptyString(query.tag) ? { tag: query.tag } : {}),
            ...(query.status !== undefined ? { status: query.status as SkillStatus } : {}),
          }),
        };
      });

      app.get('/api/skills/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const version = optionalVersion(request.query);
        if (version === null) return error(reply, 400, 'invalid_request', 'query.version must be a string');
        const spec = deps.skillRegistry!.get(id, version);
        if (!spec) return error(reply, 404, 'not_found', `unknown skill: ${id}${version ? `@${version}` : ''}`);
        return spec;
      });

      app.get('/api/skills/:id/versions', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const versions = deps.skillRegistry!.versions(id);
        if (versions.length === 0) return error(reply, 404, 'not_found', `unknown skill: ${id}`);
        return { versions };
      });

      // E2.1: register an explicit spec. The body is copied field by field so an
      // arbitrary payload cannot smuggle unknown keys into the persisted
      // catalogue; shape problems are reported by the validator, not guessed here.
      app.post('/api/skills', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        if (!isNonEmptyString(body.id)) {
          return error(reply, 400, 'invalid_request', 'body.id is required');
        }
        // E2.7: `aliases` is inside the shared whitelist, so an arbitrary payload
        // key still cannot reach the persisted directory from either face.
        const input = skillSpecInputFrom(body);
        try {
          return reply.code(201).send(deps.skillRegistry!.register(input));
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });

      // E2.3: install / uninstall / deprecate one registered version. Every
      // action takes effect for team resolution immediately — no cached grant.
      app.post('/api/skills/:id/install', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const version = optionalVersion(request.body);
        if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
        try {
          return deps.skillRegistry!.install(id, version);
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });

      app.post('/api/skills/:id/uninstall', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const version = optionalVersion(request.body);
        if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
        try {
          return deps.skillRegistry!.uninstall(id, version);
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });

      app.post('/api/skills/:id/deprecate', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const version = optionalVersion(request.body);
        if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
        try {
          return deps.skillRegistry!.deprecate(id, version);
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });

      // E2.3: hardening can only narrow. The registry refuses a claim that is not
      // already granted, so an over-broad request is a 400, not a silent grant.
      app.post('/api/skills/:id/harden', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const body = (request.body ?? {}) as { version?: unknown; permissions?: unknown; constraints?: unknown };
        const version = optionalVersion(body);
        if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
        if (body.permissions !== undefined && !(Array.isArray(body.permissions) && body.permissions.every(c => typeof c === 'string'))) {
          return error(reply, 400, 'invalid_request', 'body.permissions must be an array of permission claims');
        }
        if (body.constraints !== undefined && !isPlainObject(body.constraints)) {
          return error(reply, 400, 'invalid_request', 'body.constraints must be an object');
        }
        try {
          return deps.skillRegistry!.harden(id, {
            ...(body.permissions ? { permissions: body.permissions } : {}),
            ...(body.constraints ? { constraints: body.constraints } : {}),
          }, version);
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });

      // E2.4: map required skills onto providers. An ambiguous slot is reported
      // for the operator to choose; it is never resolved by picking at random.
      app.post('/api/skills/team', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as { skills?: unknown };
        if (!(Array.isArray(body.skills) && body.skills.length > 0 && body.skills.every(isNonEmptyString))) {
          return error(reply, 400, 'invalid_request', 'body.skills must be a non-empty array of skill ids');
        }
        return deps.skillRegistry!.resolveTeam(body.skills);
      });
    }

    if (deps.mentorshipLedger) {
      // E2.5: the auditable teaching path. Certification — not attendance — is
      // what registers a learner as a provider.
      app.get('/api/mentorships', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as { status?: unknown; skillId?: unknown };
        if (query.status !== undefined && !MENTORSHIP_STATUSES.includes(query.status as MentorshipStatus)) {
          return error(reply, 400, 'invalid_request', `query.status must be one of ${MENTORSHIP_STATUSES.join(', ')}`);
        }
        if (query.skillId !== undefined && !isNonEmptyString(query.skillId)) {
          return error(reply, 400, 'invalid_request', 'query.skillId must be a string');
        }
        return {
          mentorships: deps.mentorshipLedger!.list({
            ...(query.status !== undefined ? { status: query.status as MentorshipStatus } : {}),
            ...(isNonEmptyString(query.skillId) ? { skillId: query.skillId } : {}),
          }),
        };
      });

      app.post('/api/mentorships', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as {
          skillId?: unknown; mentorId?: unknown; learnerId?: unknown; version?: unknown; dataDomainId?: unknown;
        };
        if (!isNonEmptyString(body.skillId)) return error(reply, 400, 'invalid_request', 'body.skillId is required');
        if (!isNonEmptyString(body.mentorId)) return error(reply, 400, 'invalid_request', 'body.mentorId is required');
        if (!isNonEmptyString(body.learnerId)) return error(reply, 400, 'invalid_request', 'body.learnerId is required');
        const version = optionalVersion(body);
        if (version === null) return error(reply, 400, 'invalid_request', 'body.version must be a string');
        if (body.dataDomainId !== undefined && !isNonEmptyString(body.dataDomainId)) {
          return error(reply, 400, 'invalid_request', 'body.dataDomainId must be a string');
        }
        try {
          const record = deps.mentorshipLedger!.seatGrant({
            skillId: body.skillId,
            mentorId: body.mentorId,
            learnerId: body.learnerId,
            ...(version ? { version } : {}),
            ...(isNonEmptyString(body.dataDomainId) ? { dataDomainId: body.dataDomainId } : {}),
          });
          return reply.code(201).send(record);
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });

      app.post('/api/mentorships/:id/lessons', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const body = (request.body ?? {}) as { lessons?: unknown };
        if (!isLessonList(body.lessons)) {
          return error(reply, 400, 'invalid_request', 'body.lessons must be a non-empty array of { topic, ref? }');
        }
        try {
          return deps.mentorshipLedger!.teach(id, body.lessons as Array<{ topic: string; ref?: string }>);
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });

      app.post('/api/mentorships/:id/assess', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const body = (request.body ?? {}) as { checks?: unknown; threshold?: unknown };
        if (!isCheckList(body.checks)) {
          return error(reply, 400, 'invalid_request', 'body.checks must be a non-empty array of { criterion, passed, score }');
        }
        if (body.threshold !== undefined) {
          const threshold = parseUnitInterval(body.threshold);
          if (threshold === undefined || threshold === 0) {
            return error(reply, 400, 'invalid_request', 'body.threshold must be a number in (0,1]');
          }
        }
        try {
          return deps.mentorshipLedger!.assess(id, body.checks as CompetencyCheck[], {
            ...(body.threshold !== undefined ? { threshold: Number(body.threshold) } : {}),
          });
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });

      app.post('/api/mentorships/:id/dismiss', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const body = (request.body ?? {}) as { reason?: unknown };
        if (!isNonEmptyString(body.reason)) {
          return error(reply, 400, 'invalid_request', 'body.reason is required');
        }
        try {
          return deps.mentorshipLedger!.dismiss(id, body.reason);
        } catch (e) {
          return mapCatalogueError(reply, e);
        }
      });
    }

    if (deps.connectorRegistry) {
      // E7: the connector face. Declarations are the minimum-privilege boundary,
      // so the operator can see what was declared, attempt the handshake and revoke
      // — but never read back the token a connector presents upstream.
      app.get('/api/connectors', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as { status?: unknown };
        if (query.status !== undefined && !CONNECTOR_STATUSES.includes(query.status as ConnectorStatus)) {
          return error(reply, 400, 'invalid_request', `query.status must be one of ${CONNECTOR_STATUSES.join(', ')}`);
        }
        return {
          connectors: deps.connectorRegistry!
            .list(query.status as ConnectorStatus | undefined)
            .map(redactConnector),
        };
      });

      app.get('/api/connectors/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const record = deps.connectorRegistry!.get(id);
        if (!record) return error(reply, 404, 'not_found', `unknown connector: ${id}`);
        return redactConnector(record);
      });

      // Declare takes the token in — that is the one place it is written, and the
      // response never echoes it.
      app.post('/api/connectors', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as {
          id?: unknown; name?: unknown; endpoint?: unknown; permissions?: unknown; token?: unknown;
          command?: unknown; args?: unknown; env?: unknown;
          envAllowList?: unknown; maxWallSeconds?: unknown;
        };
        if (!isNonEmptyString(body.id)) {
          return error(reply, 400, 'invalid_request', 'body.id is required');
        }
        if (!isNonEmptyString(body.name)) {
          return error(reply, 400, 'invalid_request', 'body.name is required');
        }
        if (!(Array.isArray(body.permissions) && body.permissions.every(c => typeof c === 'string'))) {
          return error(reply, 400, 'invalid_request', 'body.permissions must be an array of permission claims');
        }
        if (body.token !== undefined && !isNonEmptyString(body.token)) {
          return error(reply, 400, 'invalid_request', 'body.token must be a string');
        }
        const hasEndpoint = isNonEmptyString(body.endpoint);
        const hasCommand = isNonEmptyString(body.command);
        if (!hasEndpoint && !hasCommand) {
          return error(reply, 400, 'invalid_request', 'one of body.endpoint (http) or body.command (stdio) is required');
        }
        if (hasEndpoint && hasCommand) {
          return error(reply, 400, 'invalid_request', 'body.endpoint and body.command are mutually exclusive');
        }
        if (body.args !== undefined && !(Array.isArray(body.args) && body.args.every(a => typeof a === 'string'))) {
          return error(reply, 400, 'invalid_request', 'body.args must be an array of strings');
        }
        if (body.env !== undefined && !(typeof body.env === 'object' && body.env !== null
          && Object.entries(body.env).every(([k, v]) => typeof k === 'string' && typeof v === 'string'))) {
          return error(reply, 400, 'invalid_request', 'body.env must be an object of string values');
        }
        if (body.envAllowList !== undefined
          && !(Array.isArray(body.envAllowList)
            && body.envAllowList.every(v => typeof v === 'string' && v.trim().length > 0))) {
          return error(reply, 400, 'invalid_request', 'body.envAllowList must be an array of non-empty strings');
        }
        if (body.maxWallSeconds !== undefined
          && !(typeof body.maxWallSeconds === 'number'
            && Number.isFinite(body.maxWallSeconds) && body.maxWallSeconds > 0)) {
          return error(reply, 400, 'invalid_request', 'body.maxWallSeconds must be a finite positive number');
        }
        try {
          const record = deps.connectorRegistry!.declare({
            id: body.id,
            name: body.name,
            ...(hasEndpoint ? { endpoint: body.endpoint as string } : {}),
            ...(hasCommand
              ? {
                  command: body.command as string,
                  ...(Array.isArray(body.args) ? { args: body.args } : {}),
                  ...(body.env ? { env: body.env as Record<string, string> } : {}),
                  ...(Array.isArray(body.envAllowList) ? { envAllowList: body.envAllowList as string[] } : {}),
                  ...(typeof body.maxWallSeconds === 'number' ? { maxWallSeconds: body.maxWallSeconds } : {}),
                }
              : {}),
            permissions: body.permissions,
            ...(isNonEmptyString(body.token) ? { token: body.token } : {}),
          });
          return reply.code(201).send(redactConnector(record));
        } catch (e) {
          return mapConnectorError(reply, e, 400);
        }
      });

      // Connect runs the MCP handshake. A connector that cannot be reached or
      // negotiated with is a bad gateway — the upstream failed, not the request.
      app.post('/api/connectors/:id/connect', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        try {
          const record = await deps.connectorRegistry!.connect(id);
          return redactConnector(record);
        } catch (e) {
          return mapConnectorError(reply, e, 502);
        }
      });

      app.delete('/api/connectors/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        try {
          return redactConnector(deps.connectorRegistry!.revoke(id));
        } catch (e) {
          return mapConnectorError(reply, e, 400);
        }
      });

      // Active work 47 §E-4: invoke a discovered tool. The registry already
      // bounds the call to the handshake capability list (narrowed by the
      // declaration's minimum-privilege boundary), so a tool the server never
      // advertised cannot be reached. An upstream failure is a bad gateway —
      // the connected system failed, not the request.
      app.post('/api/connectors/:id/tools/:name/call', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id, name } = request.params as { id: string; name: string };
        const body = (request.body ?? {}) as { arguments?: unknown };
        if (body.arguments !== undefined && (typeof body.arguments !== 'object' || body.arguments === null || Array.isArray(body.arguments))) {
          return error(reply, 400, 'invalid_request', 'body.arguments must be an object');
        }
        try {
          const result = await deps.connectorRegistry!.callTool(id, name, body.arguments as Record<string, unknown> | undefined);
          return { result };
        } catch (e) {
          if (e instanceof ConnectorError) return mapConnectorError(reply, e, 400);
          return mapConnectorError(reply, e, 502);
        }
      });
    }

    if (deps.decisionStatus) {
      app.get('/api/decision', { preHandler: requireBearer }, async () => deps.decisionStatus);
    }

    if (deps.hubTest) {
      const hubTest = deps.hubTest;
      // L3: hub reachability and current revision.
      app.get('/api/decision/ping', { preHandler: requireBearer }, async () => hubTest.pingHub());
      // L4: per-model end-to-end probe (alias); ?deep=true allows a paid call.
      app.post('/api/decision/test', { preHandler: requireBearer }, async (req, reply) => {
        const body = (req.body ?? {}) as { alias?: unknown; deep?: unknown };
        if (typeof body.alias !== 'string' || body.alias.length === 0) {
          return reply.code(400).send({ error: 'alias_required' });
        }
        const deep = body.deep === true || body.deep === 'true';
        try {
          return await hubTest.testConnection(body.alias, { deep });
        } catch {
          return reply.code(502).send({ error: 'test_failed' });
        }
      });
    }

    if (deps.runtimeStats) {
      // "Will a restart lose anything, and what is in there?" - answered with
      // counts and paths, never with the snapshot payload.
      app.get('/api/state', { preHandler: requireBearer }, async () => ({
        ...deps.runtimeStats!(),
        ...(deps.rosterKey ? { rosterKey: deps.rosterKey } : {}),
      }));
    }

    if (deps.auditFile) {
      // E4.7: read the dispatch + governance audit trail back from the JSONL the
      // process appends to. Oldest first, newest kept when a limit trims.
      app.get('/api/audit', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as {
          runId?: unknown; executor?: unknown; decision?: unknown; limit?: unknown;
        };
        if (query.decision !== undefined && !AUDIT_DECISIONS.includes(query.decision as AuditDecision)) {
          return error(reply, 400, 'invalid_request', `query.decision must be one of ${AUDIT_DECISIONS.join(', ')}`);
        }
        if (query.runId !== undefined && !isNonEmptyString(query.runId)) {
          return error(reply, 400, 'invalid_request', 'query.runId must be a string');
        }
        if (query.executor !== undefined && !isNonEmptyString(query.executor)) {
          return error(reply, 400, 'invalid_request', 'query.executor must be a string');
        }
        const limit = query.limit === undefined ? undefined : parsePositiveInt(query.limit);
        if (query.limit !== undefined && limit === undefined) {
          return error(reply, 400, 'invalid_request', 'query.limit must be a positive integer');
        }
        try {
          const entries = readAuditLog(deps.auditFile!, {
            ...(isNonEmptyString(query.runId) ? { runId: query.runId } : {}),
            ...(isNonEmptyString(query.executor) ? { executor: query.executor } : {}),
            ...(query.decision !== undefined ? { decision: query.decision as AuditDecision } : {}),
            ...(limit !== undefined ? { limit } : {}),
          });
          return { file: deps.auditFile, entries };
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { file: deps.auditFile, entries: [] };
          log('audit-trail-unreadable', e instanceof Error ? e.message : String(e), { file: deps.auditFile ?? null });
          return error(reply, 500, 'audit_unreadable', 'audit trail is not readable');
        }
      });
    }

    if (deps.dataDomainStore && deps.domainGrants) {
      // E6.4: the data domains as the operator sees them — what is mounted and at
      // which tenant level, what is authorized across the personal/enterprise
      // edge, and whether one specific crossing would be allowed right now.
      const dataDomainScopeOf = (dataDomainId: string) =>
        deps.dataDomainStore!.connections().find(entry => entry.dataDomainId === dataDomainId);

      app.get('/api/domains', { preHandler: requireBearer }, async () => {
        const dataDomains = [];
        for (const connection of deps.dataDomainStore!.connections()) {
          const manifest = await deps.dataDomainStore!.manifest(connection.dataDomainId);
          dataDomains.push({
            dataDomainId: connection.dataDomainId,
            type: connection.type,
            ...(connection.tenant ? { tenant: connection.tenant } : {}),
            readOnly: connection.readOnly,
            itemCount: manifest.itemCount,
            contentDigest: manifest.contentDigest,
          });
        }
        return { dataDomains, grants: deps.domainGrants!.list() };
      });

      // Dry run: answer "would this be allowed" without touching dataDomain content,
      // so an operator can check a boundary before a task trips over it.
      app.get('/api/domains/access', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as { dataDomainId?: unknown; subject?: unknown; kind?: unknown; tenant?: unknown; access?: unknown };
        if (!isNonEmptyString(query.dataDomainId)) return error(reply, 400, 'invalid_request', 'query.dataDomainId is required');
        if (!isNonEmptyString(query.subject)) return error(reply, 400, 'invalid_request', 'query.subject is required');
        if (query.kind !== 'executor' && query.kind !== 'agent' && query.kind !== 'operator') {
          return error(reply, 400, 'invalid_request', 'query.kind must be operator | executor | agent');
        }
        if (query.access !== undefined && query.access !== 'read' && query.access !== 'write') {
          return error(reply, 400, 'invalid_request', 'query.access must be read | write');
        }
        const dataDomain = dataDomainScopeOf(query.dataDomainId);
        if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${query.dataDomainId}`);
        let actor: DataDomainActor;
        try {
          actor = buildActor(query.kind, query.subject, query.tenant);
        } catch (e) {
          return error(reply, 400, 'invalid_request', (e as Error).message);
        }
        return decideDataDomainAccess({
          actor,
          dataDomain,
          access: (query.access ?? 'read'),
          grants: deps.domainGrants!.list(),
        });
      });

      app.post('/api/domains/grants', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        for (const field of ['subject', 'dataDomainId', 'grantedBy'] as const) {
          if (!isNonEmptyString(body[field])) {
            return error(reply, 400, 'invalid_request', `body.${field} is required`);
          }
        }
        if (body.access !== 'read' && body.access !== 'write') {
          return error(reply, 400, 'invalid_request', 'body.access must be "read" or "write"');
        }
        if (body.expiresAt !== undefined && (typeof body.expiresAt !== 'string' || Number.isNaN(Date.parse(body.expiresAt)))) {
          return error(reply, 400, 'invalid_request', 'body.expiresAt must be an ISO date string');
        }
        const dataDomain = dataDomainScopeOf(body.dataDomainId as string);
        if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${String(body.dataDomainId)}`);
        // A grant only ever opens personal -> enterprise. Asking for one against
        // a personal dataDomain has no meaning: the other direction is never grantable.
        if (dataDomain.type !== 'enterprise') {
          return error(reply, 400, 'invalid_request', `grants authorize enterprise dataDomains, not '${dataDomain.type}' dataDomains`);
        }
        try {
          const grant = deps.domainGrants!.issue({
            subject: body.subject as string,
            dataDomainId: body.dataDomainId as string,
            access: body.access,
            grantedBy: body.grantedBy as string,
            ...(isNonEmptyString(body.reason) ? { reason: body.reason } : {}),
            ...(typeof body.expiresAt === 'string' ? { expiresAt: body.expiresAt } : {}),
            ...(isNonEmptyString(body.grantId) ? { grantId: body.grantId } : {}),
            ...(isNonEmptyString(body.nonce) ? { nonce: body.nonce } : {}),
          });
          reply.code(201);
          return grant;
        } catch (thrown) {
          return mapGrantError(reply, thrown);
        }
      });

      app.delete('/api/domains/grants/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        try {
          return deps.domainGrants!.revoke(id);
        } catch (thrown) {
          return mapGrantError(reply, thrown);
        }
      });

      // deferred #17: explicit dataDomain boundary mutations. Before these, re-scoping
      // a tenant or tearing down a dataDomain had no executable path short of editing
      // runtime.json. disconnect removes a mount; retargetTenant re-scopes an
      // enterprise dataDomain's tenant with a compare-swap guard against stale "from".
      app.post('/api/dataDomains/:id/disconnect', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const dataDomain = dataDomainScopeOf(id);
        if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${id}`);
        await deps.dataDomainStore!.disconnect(id);
        deps.dataDomainAudit?.({
          ts: new Date().toISOString(),
          executor: 'operator',
          decision: 'dataDomain-disconnected',
          dataDomain: dataDomain.type,
          detail: `disconnected dataDomain ${id} (${dataDomain.type}${dataDomain.tenant ? ` tenant=${formatTenant(dataDomain.tenant)}` : ''})`,
        });
        return { dataDomainId: id, disconnected: true };
      });

      app.post('/api/dataDomains/:id/retarget-tenant', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const body = (request.body ?? {}) as Record<string, unknown>;
        if (!isNonEmptyString(body.from)) return error(reply, 400, 'invalid_request', 'body.from is required');
        if (!isNonEmptyString(body.to)) return error(reply, 400, 'invalid_request', 'body.to is required');
        const dataDomain = dataDomainScopeOf(id);
        if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${id}`);
        if (dataDomain.type !== 'enterprise') {
          return error(reply, 400, 'invalid_request', `only enterprise dataDomains carry a tenant scope, not '${dataDomain.type}'`);
        }
        try {
          await deps.dataDomainStore!.retargetTenant(id, body.from, body.to);
        } catch (thrown) {
          if (thrown instanceof DataDomainError) return error(reply, 409, 'conflict', thrown.message);
          throw thrown;
        }
        const updated = dataDomainScopeOf(id);
        deps.dataDomainAudit?.({
          ts: new Date().toISOString(),
          executor: 'operator',
          decision: 'dataDomain-tenant-retargeted',
          dataDomain: dataDomain.type,
          detail: `retargeted ${id} tenant ${body.from} -> ${body.to}`,
        });
        return { dataDomainId: id, ...(updated?.tenant ? { tenant: updated.tenant } : {}) };
      });
    }

    if (deps.dataDomainStore && deps.operatorGrantLedger) {
      // E3.5 / deferred #14: mint a single-use write credential for ONE enterprise
      // dataDomain. The runtime signs it and owns the nonce ledger, so a caller can
      // neither author its own authorization nor replay one it already spent -
      // which is what the shape-only check before this endpoint allowed.
      app.post('/api/dataDomain/write-grants', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        if (!isNonEmptyString(body.dataDomainId)) return error(reply, 400, 'invalid_request', 'body.dataDomainId is required');
        if (!isNonEmptyString(body.grantedBy)) return error(reply, 400, 'invalid_request', 'body.grantedBy is required');
        if (body.reason !== undefined && !isNonEmptyString(body.reason)) {
          return error(reply, 400, 'invalid_request', 'body.reason must be a string');
        }
        if (body.ttlSeconds !== undefined && (typeof body.ttlSeconds !== 'number' || !Number.isFinite(body.ttlSeconds) || body.ttlSeconds <= 0)) {
          return error(reply, 400, 'invalid_request', 'body.ttlSeconds must be a positive number of seconds');
        }
        const dataDomain = deps.dataDomainStore!.connections().find(entry => entry.dataDomainId === body.dataDomainId);
        if (!dataDomain) return error(reply, 404, 'not_found', `dataDomain not connected: ${String(body.dataDomainId)}`);
        // Personal dataDomains are writable by their owner without a credential; asking
        // for one means the caller pointed at the wrong dataDomain.
        if (dataDomain.type !== 'enterprise') {
          return error(reply, 400, 'invalid_request', `write grants authorize enterprise dataDomains, not '${dataDomain.type}' dataDomains`);
        }
        if (dataDomain.readOnly) {
          return error(reply, 409, 'conflict', `dataDomain is connected read-only; no grant can authorize a write into it: ${dataDomain.dataDomainId}`);
        }
        try {
          const grant = await issueOperatorWriteGrant(
            {
              dataDomainId: dataDomain.dataDomainId,
              grantedBy: body.grantedBy,
              ...(isNonEmptyString(body.reason) ? { reason: body.reason } : {}),
              ...(typeof body.ttlSeconds === 'number' ? { ttlMs: body.ttlSeconds * 1000 } : {}),
            },
            { signer: deps.signer, ...(deps.now ? { now: deps.now } : {}) },
          );
          deps.operatorGrantAudit?.({
            at: grant.grantedAt,
            decision: 'operator-grant-issued',
            dataDomainId: grant.dataDomainId,
            grantedBy: grant.grantedBy,
            keyId: grant.keyId,
            expiresAt: grant.expiresAt,
            ...(grant.reason ? { reason: grant.reason } : {}),
          });
          reply.code(201);
          return { grant, authority: deps.operatorGrantAuthority ?? 'signed', spentNonces: deps.operatorGrantLedger!.size };
        } catch (thrown) {
          if (thrown instanceof OperatorGrantError) return error(reply, 400, 'invalid_request', thrown.message);
          throw thrown;
        }
      });
    }

    // deferred #33: issue a one-time, bounded execution delegation. The dispatch
    // gate that consumes it is wired when the peer credential-proxy interface is
    // ready; issuing, auditing and persisting spent nonces do not depend on it.
    // The signer is a required dependency of this face, so the route is always
    // mounted once the internal token is; its mounting condition is the token.
    app.post('/api/execution-delegations', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
      const body = (request.body ?? {}) as Record<string, unknown>;
      if (!isNonEmptyString(body.grantedBy)) return error(reply, 400, 'invalid_request', 'body.grantedBy is required');
      if (!isNonEmptyString(body.skill)) return error(reply, 400, 'invalid_request', 'body.skill is required');
      if (!Array.isArray(body.capabilities) || body.capabilities.some(c => !isNonEmptyString(c))) {
        return error(reply, 400, 'invalid_request', 'body.capabilities must be a non-empty array of strings');
      }
      if (body.executor !== undefined && !isNonEmptyString(body.executor)) {
        return error(reply, 400, 'invalid_request', 'body.executor must be a non-empty string');
      }
      if (body.reason !== undefined && !isNonEmptyString(body.reason)) {
        return error(reply, 400, 'invalid_request', 'body.reason must be a string');
      }
      if (body.ttlSeconds !== undefined && (typeof body.ttlSeconds !== 'number' || !Number.isFinite(body.ttlSeconds) || body.ttlSeconds <= 0)) {
        return error(reply, 400, 'invalid_request', 'body.ttlSeconds must be a positive number of seconds');
      }
      try {
        const delegation = await issueExecutionDelegation(
          {
            grantedBy: body.grantedBy,
            skill: body.skill,
            capabilities: body.capabilities as string[],
            ...(isNonEmptyString(body.executor) ? { executor: body.executor } : {}),
            ...(isNonEmptyString(body.reason) ? { reason: body.reason } : {}),
            ...(typeof body.ttlSeconds === 'number' ? { ttlMs: body.ttlSeconds * 1000 } : {}),
          },
          { signer: deps.signer, ...(deps.now ? { now: deps.now } : {}) },
        );
        deps.executionDelegationAudit?.({
          at: delegation.issuedAt,
          decision: 'execution-delegation-issued',
          grantedBy: delegation.grantedBy,
          skill: delegation.skill,
          ...(delegation.executor ? { executor: delegation.executor } : {}),
          capabilities: delegation.capabilities,
          keyId: delegation.keyId,
          nonce: delegation.nonce,
          expiresAt: delegation.expiresAt,
          ...(delegation.reason ? { reason: delegation.reason } : {}),
        });
        reply.code(201);
        return { delegation };
      } catch (thrown) {
        if (thrown instanceof ExecutionDelegationError) return error(reply, 400, 'invalid_request', thrown.message);
        throw thrown;
      }
    });

    // Self-host loop step 5: issue a bounded, signed delegation contract that a
    // watch derives one-time execute tickets from later, with nobody present.
    // The signer is a required dependency of this face and the route is bearer
    // protected, so only the operator can widen unattended authority.
    if (deps.delegationContracts) {
      app.post('/api/delegation-contracts', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        if (!isNonEmptyString(body.grantedBy)) return error(reply, 400, 'invalid_request', 'body.grantedBy is required');
        if (!isNonEmptyString(body.skill)) return error(reply, 400, 'invalid_request', 'body.skill is required');
        if (!Array.isArray(body.capabilities) || body.capabilities.length === 0 || body.capabilities.some(c => !isNonEmptyString(c))) {
          return error(reply, 400, 'invalid_request', 'body.capabilities must be a non-empty array of strings');
        }
        if (body.executor !== undefined && !isNonEmptyString(body.executor)) {
          return error(reply, 400, 'invalid_request', 'body.executor must be a non-empty string');
        }
        if (body.reason !== undefined && !isNonEmptyString(body.reason)) {
          return error(reply, 400, 'invalid_request', 'body.reason must be a string');
        }
        const limits = body.limits as Record<string, unknown> | undefined;
        if (!limits || typeof limits !== 'object') {
          return error(reply, 400, 'invalid_request', 'body.limits { maxChildTickets, maxConcurrent, windowEndsAt } is required');
        }
        if (!Number.isInteger(limits.maxChildTickets) || (limits.maxChildTickets as number) <= 0) {
          return error(reply, 400, 'invalid_request', 'body.limits.maxChildTickets must be a positive integer');
        }
        if (!Number.isInteger(limits.maxConcurrent) || (limits.maxConcurrent as number) <= 0) {
          return error(reply, 400, 'invalid_request', 'body.limits.maxConcurrent must be a positive integer');
        }
        if ((limits.maxConcurrent as number) > (limits.maxChildTickets as number)) {
          return error(reply, 400, 'invalid_request', 'body.limits.maxConcurrent cannot exceed maxChildTickets');
        }
        if (!isNonEmptyString(limits.windowEndsAt) || Number.isNaN(Date.parse(limits.windowEndsAt))) {
          return error(reply, 400, 'invalid_request', 'body.limits.windowEndsAt must be a parseable future date');
        }
        try {
          const contract = await issueDelegationContract(
            {
              grantedBy: body.grantedBy,
              skill: body.skill,
              capabilities: body.capabilities as string[],
              ...(isNonEmptyString(body.executor) ? { executor: body.executor } : {}),
              limits: {
                maxChildTickets: limits.maxChildTickets as number,
                maxConcurrent: limits.maxConcurrent as number,
                windowEndsAt: limits.windowEndsAt,
              },
            },
            { signer: deps.signer, ...(deps.now ? { now: deps.now } : {}) },
          );
          deps.delegationContracts!.add(contract);
          deps.delegationContractAudit?.({
            at: contract.issuedAt,
            decision: 'delegation-contract-issued',
            contractId: contract.id,
            grantedBy: contract.grantedBy,
            skill: contract.skill,
            ...(contract.executor ? { executor: contract.executor } : {}),
            capabilities: contract.capabilities,
            keyId: contract.keyId,
            windowEndsAt: contract.limits.windowEndsAt,
            maxChildTickets: contract.limits.maxChildTickets,
            maxConcurrent: contract.limits.maxConcurrent,
            ...(isNonEmptyString(body.reason) ? { reason: body.reason } : {}),
          });
          reply.code(201);
          return { contract };
        } catch (thrown) {
          if (thrown instanceof DelegationContractError) return error(reply, 400, 'invalid_request', thrown.message);
          throw thrown;
        }
      });

      app.get('/api/delegation-contracts', { preHandler: requireBearer }, async () => {
        return { contracts: deps.delegationContracts!.list() };
      });

      app.get('/api/delegation-contracts/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const contract = deps.delegationContracts!.get(id);
        if (!contract) return error(reply, 404, 'not_found', `unknown delegation contract: ${id}`);
        return { contract };
      });

      app.delete('/api/delegation-contracts/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const existing = deps.delegationContracts!.get(id);
        if (!existing) return error(reply, 404, 'not_found', `unknown delegation contract: ${id}`);
        const at = (deps.now ?? (() => new Date()))();
        if (!deps.delegationContracts!.revoke(id, at)) {
          return error(reply, 409, 'conflict', `delegation contract already revoked: ${id}`);
        }
        deps.delegationContractAudit?.({
          at: at.toISOString(),
          decision: 'delegation-contract-revoked',
          contractId: existing.id,
          grantedBy: existing.grantedBy,
          skill: existing.skill,
          ...(existing.executor ? { executor: existing.executor } : {}),
          capabilities: existing.capabilities,
          keyId: existing.keyId,
          windowEndsAt: existing.limits.windowEndsAt,
          maxChildTickets: existing.limits.maxChildTickets,
          maxConcurrent: existing.limits.maxConcurrent,
        });
        return { contract: deps.delegationContracts!.get(id) };
      });
    }

    // Self-host loop, operator face for the trigger primitive: watches are
    // registered, listed and revoked over the bearer face, and the tick is a
    // caller-driven POST - the runtime holds no timers, so the cadence stays
    // with the operator's scheduler (design-self-host-loop §3.2).
    if (deps.watches) {
      app.post('/api/watches', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        const predicate = body.predicate as Record<string, unknown> | undefined;
        const intent = body.intent as Record<string, unknown> | undefined;
        const budget = body.budget as Record<string, unknown> | undefined;
        if (!predicate || typeof predicate !== 'object') {
          return error(reply, 400, 'invalid_request', 'body.predicate { source, op, field, value? } is required');
        }
        if (!intent || typeof intent !== 'object') {
          return error(reply, 400, 'invalid_request', 'body.intent { skill, subject, mode, maxFanOut } is required');
        }
        if (!budget || typeof budget !== 'object') {
          return error(reply, 400, 'invalid_request', 'body.budget { fires, executes } is required');
        }
        const dataDomain = body.dataDomain;
        if (dataDomain !== 'personal' && dataDomain !== 'enterprise') {
          return error(reply, 400, 'invalid_request', "body.dataDomain must be 'personal' or 'enterprise'");
        }
        const mode = intent.mode;
        if (mode !== 'plan' && mode !== 'execute') {
          return error(reply, 400, 'invalid_request', "body.intent.mode must be 'plan' or 'execute'");
        }
        if (!isNonEmptyString(intent.skill)) {
          return error(reply, 400, 'invalid_request', 'body.intent.skill is required');
        }
        if (!isNonEmptyString(intent.subject)) {
          return error(reply, 400, 'invalid_request', 'body.intent.subject is required');
        }
        const maxFanOut = intent.maxFanOut;
        if (!Number.isInteger(maxFanOut) || (maxFanOut as number) < 1) {
          return error(reply, 400, 'invalid_request', 'body.intent.maxFanOut must be a positive integer');
        }
        if (!Number.isInteger(body.intervalSeconds) || (body.intervalSeconds as number) <= 0) {
          return error(reply, 400, 'invalid_request', 'body.intervalSeconds must be a positive integer');
        }
        if (!Number.isInteger(budget.fires) || (budget.fires as number) <= 0) {
          return error(reply, 400, 'invalid_request', 'body.budget.fires must be a positive integer');
        }
        if (!Number.isInteger(budget.executes) || (budget.executes as number) < 0) {
          return error(reply, 400, 'invalid_request', 'body.budget.executes must be a non-negative integer');
        }
        const p = predicate;
        const i = intent;
        try {
          const watch = deps.watches!.register({
            owner: isNonEmptyString(body.owner) ? (body.owner) : 'operator',
            dataDomain,
            ...(isNonEmptyString(body.dataDomainId) ? { dataDomainId: body.dataDomainId } : {}),
            ...(body.connector !== undefined ? { connector: body.connector as { id: string; tool: string; args?: Record<string, unknown> } } : {}),
            predicate: {
              source: p.source as never,
              op: p.op as never,
              field: typeof p.field === 'string' ? p.field : '',
              ...(p.value !== undefined ? { value: p.value as string | number } : {}),
            },
            intent: {
              skill: i.skill as string,
              subject: i.subject as string,
              mode,
              maxFanOut: maxFanOut as number,
            },
            intervalSeconds: body.intervalSeconds as number,
            startsAt: isNonEmptyString(body.startsAt) ? (body.startsAt) : (deps.now ?? (() => new Date()))().toISOString(),
            expiresAt: isNonEmptyString(body.expiresAt)
              ? (body.expiresAt)
              : new Date((deps.now ?? (() => new Date()))().getTime() + 7 * 24 * 3600_000).toISOString(),
            budget: {
              fires: budget.fires as number,
              executes: budget.executes as number,
            },
            ...(isNonEmptyString(body.delegationId) ? { delegationId: body.delegationId } : {}),
          });
          reply.code(201);
          return { watch };
        } catch (thrown) {
          if (thrown instanceof WatchError) return error(reply, 400, 'invalid_request', thrown.message);
          throw thrown;
        }
      });

      app.get('/api/watches', { preHandler: requireBearer }, async () => {
        return { watches: deps.watches!.list() };
      });

      app.get('/api/watches/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const watch = deps.watches!.get(id);
        if (!watch) return error(reply, 404, 'not_found', `unknown watch: ${id}`);
        return { watch };
      });

      app.delete('/api/watches/:id', { preHandler: requireBearer }, async (request: FastifyRequest, reply: FastifyReply) => {
        const { id } = request.params as { id: string };
        const existing = deps.watches!.get(id);
        if (!existing) return error(reply, 404, 'not_found', `unknown watch: ${id}`);
        // disable() and revoke() both settle enabled=false; a second revoke on a
        // settled row is a conflict, not a fresh lifecycle act.
        if (!existing.enabled) {
          return error(reply, 409, 'conflict', `watch already settled: ${id}`);
        }
        return { watch: deps.watches!.revoke(id) };
      });
    }

    // The operator's scheduler calls this - cron curling it every interval is
    // the intended production rhythm, exactly like backup's external scheduler.
    // The route stays mounted whenever the registry exists and answers 503 when
    // the trigger was not assembled, so "routed" and "assembled" are
    // distinguishable from outside (the same probe the DAG face uses).
    if (deps.watches) {
      app.post('/api/watch-tick', { preHandler: requireServiceScope('zeus:watch:write') }, async (_request: FastifyRequest, reply: FastifyReply) => {
        if (!deps.runWatchTick) {
          return error(reply, 503, 'not_assembled', 'watch tick is not assembled in this process');
        }
        return { report: await deps.runWatchTick() };
      });
    }

    // Decision API v1 (Tier0 T-M1-06, design §4.2): graded business decisions,
    // approval lifecycle, SLA timeouts, idempotency and versioned policy.
    // Mounted only when the service was assembled at boot.
    if (deps.decisionService) {
      const decisionV1 = deps.decisionService;
      app.post('/api/v1/decisions', { preHandler: requireServiceScope('zeus:decision:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        createDecisionRoute(decisionV1, request, reply));
      app.get('/api/v1/decisions', { preHandler: requireServiceScope('zeus:decision:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listDecisionsRoute(decisionV1, request, reply));
      app.get('/api/v1/decisions/:id', { preHandler: requireServiceScope('zeus:decision:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getDecisionRoute(decisionV1, request, reply));
      app.post('/api/v1/decisions/:id/approval', { preHandler: requireServiceScope('zeus:decision:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        approvalRoute(decisionV1, request, reply));
      app.get('/api/v1/decisions/:id/replay', { preHandler: requireServiceScope('zeus:decision:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        replayRoute(decisionV1, request, reply));
      app.get('/api/v1/policy', { preHandler: requireServiceScope('zeus:decision:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getPolicyRoute(decisionV1, request, reply));
      app.put('/api/v1/policy', { preHandler: requireServiceScope('zeus:decision:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        putPolicyRoute(decisionV1, request, reply));

      // Decision webhook subscriptions: push lifecycle events instead of polling
      // listPending. Mounted only when a registry was assembled at boot.
      if (deps.decisionWebhookStore) {
        const webhookStore = deps.decisionWebhookStore;
        app.get('/api/v1/decision-webhooks', { preHandler: requireServiceScope('zeus:decision:read') }, (request: FastifyRequest, reply: FastifyReply) =>
          listWebhooksRoute(webhookStore, request, reply));
        app.post('/api/v1/decision-webhooks', { preHandler: requireServiceScope('zeus:decision:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          addWebhookRoute(webhookStore, request, reply));
        app.delete('/api/v1/decision-webhooks/:id', { preHandler: requireServiceScope('zeus:decision:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          deleteWebhookRoute(webhookStore, request, reply));
      }
    }

    // Meeting API v1 (S4 write path): the console opens a meeting, speaks into
    // it, advances rounds, and records the operator's decision. Rules stay in
    // src/meeting/protocol.ts; mounted only when a store was assembled.
    if (deps.meetingsStore) {
      const meetings = deps.meetingsStore;
      app.get('/api/v1/meetings', { preHandler: requireServiceScope('zeus:meetings:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listMeetingsRoute(meetings, request, reply));
      app.post('/api/v1/meetings', { preHandler: requireServiceScope('zeus:meetings:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        openMeetingRoute(meetings, request, reply));
      app.get('/api/v1/meetings/:id', { preHandler: requireServiceScope('zeus:meetings:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getMeetingRoute(meetings, request, reply));
      app.post('/api/v1/meetings/:id/utterances', { preHandler: requireServiceScope('zeus:meetings:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        sayMeetingRoute(meetings, request, reply));
      app.post('/api/v1/meetings/:id/advance', { preHandler: requireServiceScope('zeus:meetings:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        advanceMeetingRoute(meetings, request, reply));
      app.post('/api/v1/meetings/:id/decision', { preHandler: requireServiceScope('zeus:meetings:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        decideMeetingRoute(meetings, request, reply));
      app.get('/api/v1/meetings/:id/markdown', { preHandler: requireServiceScope('zeus:meetings:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        markdownMeetingRoute(meetings, request, reply));
      app.post('/api/v1/meetings/:id/proposals', { preHandler: requireServiceScope('zeus:meetings:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        conveneMeetingRoute(meetings, request, reply));
    }

    // Org API v1 (Tier0 M2, design §4.4): organizations, employee-backed task
    // dispatch and threshold config. The legacy department/position surface was
    // retired in P3-07: dispatch is by employee only (design-org-model-phase3 §二).
    if (deps.orgService) {
      const orgV1 = deps.orgService;
      const orgExecutor = deps.orgExecutor;
      const orgTaskWorker = deps.orgTaskWorker;
      app.post('/api/v1/org/organizations', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        createOrganizationRoute(orgV1, request, reply));
      app.get('/api/v1/org/organizations', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listOrganizationsRoute(orgV1, request, reply));
      app.get('/api/v1/org/organizations/:id', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getOrganizationRoute(orgV1, request, reply));
      app.post('/api/v1/org/tasks', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        createTaskRoute(orgV1, request, reply));
      app.get('/api/v1/org/tasks', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listTasksRoute(orgV1, request, reply));
      app.get('/api/v1/org/tasks/:id', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getTaskRoute(orgV1, request, reply));
      app.post('/api/v1/org/tasks/:id/dispatch', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        dispatchTaskRoute(orgV1, orgExecutor, request, reply, orgTaskWorker));
      app.post('/api/v1/org/tasks/:id/resume', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        resumeTaskRoute(orgV1, orgExecutor, request, reply, orgTaskWorker));
      app.post('/api/v1/org/tasks/:id/cancel', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        cancelTaskRoute(orgV1, request, reply));
      app.post('/api/v1/org/policy/thresholds', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        applyThresholdsRoute(orgV1, request, reply));
      // F4.2: rule-derived candidates, the human review gate, and the catalog
      // read view where promoted candidates surface as advisories.
      app.get('/api/v1/org/experience', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listExperienceRoute(orgV1, request, reply));
      app.post('/api/v1/org/experience/:id/promote', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        promoteExperienceRoute(orgV1, request, reply));
      app.get('/api/v1/org/sops', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listSopsRoute(orgV1, request, reply));
      // F5.1 goals: flat intent records (no OKR hierarchy). PATCH is the
      // update path; DELETE is a hard delete, while archival remains a status.
      app.get('/api/v1/org/goal-templates', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listGoalTemplatesRoute(orgV1, request, reply));
      app.post('/api/v1/org/goals', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        createGoalRoute(orgV1, request, reply));
      app.get('/api/v1/org/goals', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listGoalsRoute(orgV1, request, reply));
      app.get('/api/v1/org/goals/:id', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getGoalRoute(orgV1, request, reply));
      app.patch('/api/v1/org/goals/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        updateGoalRoute(orgV1, request, reply));
      app.delete('/api/v1/org/goals/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        deleteGoalRoute(orgV1, request, reply));
    }

    // Roster write surface (phase-2 §5): org-scoped teams + employees.
    if (deps.rosterService) {
      const roster = deps.rosterService;
      app.post('/api/v1/org/teams', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        createTeamRoute(roster, request, reply));
      app.get('/api/v1/org/teams', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listTeamsRoute(roster, request, reply));
      app.patch('/api/v1/org/teams/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        updateTeamRoute(roster, request, reply));
      app.post('/api/v1/org/employees', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        createEmployeeRoute(roster, request, reply));
      app.get('/api/v1/org/employees', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listEmployeesRoute(roster, request, reply));
      app.patch('/api/v1/org/employees/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        updateEmployeeRoute(roster, request, reply));
    }

    // Delivery board (apollo's product face, rebased on zeus storage and the
    // org task arm). The page is a static single file; the API is JSON.
    if (deps.boardService && deps.orgService) {
      const board = deps.boardService;
      const boardDeps = {
        board,
        org: deps.orgService,
        ...(deps.orgExecutor ? { executor: deps.orgExecutor } : {}),
        ...(deps.orgTaskWorker ? { worker: deps.orgTaskWorker } : {}),
        ...(deps.apolloRunsStore ? { runs: deps.apolloRunsStore } : {}),
      };
      // With hub auth configured the page boots in session mode: it asks
      // /api/auth/me first and never prompts for the operator token. The flag
      // is injected rather than baked into BOARD_PAGE_HTML so a build without
      // hub auth keeps the token-paste behaviour it documents.
      const boardAuthScript = deps.hubAuth
        ? '<script>window.__ZEUS_HUB_AUTH__=true;</script>'
        : '';
      // Inject the org list so the pages can scope every call without holding
      // an org-read credential. Read per request so an org created after boot
      // appears on the next page load. Oldest first: a fresh browser lands on
      // the primary org instead of an empty helper org.
      const orgListScript = (): string => {
        const orgs =
          typeof deps.orgService!.listOrganizations === 'function'
            ? deps.orgService!.listOrganizations()
                .slice()
                .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
                .map((org) => ({
                  id: org.id,
                  name: org.name,
                  ...(org.code ? { code: org.code } : {}),
                }))
            : [];
        // `<` is escaped so an org name can never close the script tag.
        return `<script>window.__ZEUS_BOARD_ORGS__=${JSON.stringify(orgs).replace(
          /</g,
          '\\u003c',
        )};</script>`;
      };
      // The Web supervisor: zeus's own console (monitor / oversight / org /
      // runtimes / catalog / memory / roster / audit / grants). It used to ship
      // as a loose file that only opened through `python -m http.server 5173
      // --directory web`, so the product had no address of its own and every
      // API call needed a CORS whitelist. Served from here it shares the
      // origin with the API — no whitelist, no second process.
      app.get('/supervisor', async (_request: FastifyRequest, reply: FastifyReply) => {
        const html = supervisorPageHtml();
        if (html === undefined) {
          return reply
            .code(404)
            .send({ message: 'web/supervisor/index.html not found', error: 'Not Found', statusCode: 404 });
        }
        // Served from the same origin as the API it drives, so the page needs
        // no hand-typed address and no CORS whitelist. The operator token is
        // injected the same way the board page's org list is: the process
        // already holds it, and asking the operator to paste it into a second
        // page is what kept this console half-connected.
        const connScript = deps.internalToken
          ? `<script>window.__ZEUS_SUPERVISOR_CONN__=${JSON.stringify({
              token: deps.internalToken,
            }).replace(/</g, '\\u003c')};</script>`
          : '';
        return reply
          .type('text/html; charset=utf-8')
          .send(html.replace('</head>', `${ZEUS_FAVICON_LINK}${connScript}</head>`));
      });
      // The supervisor draws every colour from this file. Under the old setup
      // (`python -m http.server --directory web`) the page sat at
      // `/supervisor/index.html` and its `../zeus-tokens.css` resolved; served
      // from here the page is `/supervisor`, so the same relative link lands on
      // `/zeus-tokens.css` — which 404s. Missing it does not degrade gracefully:
      // every `var(--…)` becomes invalid and the console renders as unstyled
      // black-on-white, which reads as "the dark theme is gone".
      app.get('/zeus-tokens.css', async (_request: FastifyRequest, reply: FastifyReply) => {
        const css = readWebAsset('zeus-tokens.css');
        if (css === undefined) {
          return reply
            .code(404)
            .send({ message: 'web/zeus-tokens.css not found', error: 'Not Found', statusCode: 404 });
        }
        return reply.type('text/css; charset=utf-8').send(css);
      });
      app.get('/board', async (request: FastifyRequest, reply: FastifyReply) => {
        // Embedded in the supervisor's #/board view (`?embed=1`): hand the
        // frame the host's operator token instead of starting a hub sign-in,
        // which inside the iframe would replace the board with a login form.
        const embedded = (request.query as Record<string, unknown>).embed === '1';
        const embeddedToken =
          embedded && deps.internalToken
            ? `<script>window.__ZEUS_PAGE_TOKEN__=${JSON.stringify(deps.internalToken).replace(
                /</g,
                '\\u003c',
              )};</script>`
            : '';
        const authScript = embedded && deps.internalToken ? embeddedToken : boardAuthScript;
        const html = BOARD_PAGE_HTML.replace('</head>', `${authScript}${orgListScript()}</head>`);
        return reply.type('text/html; charset=utf-8').send(html);
      });
      // The scheduled-prompt console: same credentials as the board, different
      // job — this is where a recurring prompt is authored, paused and fired.
      app.get('/scheduled', async (request: FastifyRequest, reply: FastifyReply) => {
        // Embedded in the supervisor's own content area (`?embed=1`). There the
        // host already holds the operator token, so this hands the same token
        // down instead of booting the hub sign-in: a sign-in redirect inside an
        // iframe replaces the panel with a login form, which reads as "the
        // console is gone" rather than "you are signed out".
        const embedded = (request.query as Record<string, unknown>).embed === '1';
        const embeddedToken =
          embedded && deps.internalToken
            ? `<script>window.__ZEUS_PAGE_TOKEN__=${JSON.stringify(deps.internalToken).replace(
                /</g,
                '\\u003c',
              )};</script>`
            : '';
        const authScript = embedded && deps.internalToken ? embeddedToken : boardAuthScript;
        const html = SCHEDULED_PAGE_HTML.replace('</head>', `${authScript}${orgListScript()}</head>`);
        return reply.type('text/html; charset=utf-8').send(html);
      });
      // A scoped write credential may create cards in backlog/todo and move
      // cards along normal work edges. Human-gated outcomes (review settle and
      // moving in_review -> done) require admin/operator authority so an agent
      // cannot bypass the review gate by choosing a different route.
      const requireBoardTaskCreate = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
        const raw = (request.body as { status?: unknown } | undefined)?.status;
        const elevated = typeof raw === 'string' && raw !== '' && raw !== 'backlog' && raw !== 'todo';
        await requireServiceScope(elevated ? 'zeus:board:admin' : 'zeus:board:write')(request, reply);
      };
      const requireBoardTaskMove = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
        const raw = (request.body as { status?: unknown } | undefined)?.status;
        await requireServiceScope(raw === 'done' ? 'zeus:board:admin' : 'zeus:board:write')(request, reply);
      };
      app.get('/api/v1/board/participants', { preHandler: requireServiceScope('zeus:board:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listBoardParticipantsRoute(board, request, reply));
      app.get('/api/v1/board/tasks', { preHandler: requireServiceScope('zeus:board:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listBoardTasksRoute(board, request, reply));
      app.post('/api/v1/board/tasks', { preHandler: requireBoardTaskCreate }, (request: FastifyRequest, reply: FastifyReply) =>
        createBoardTaskRoute(board, request, reply));
      app.get('/api/v1/board/tasks/:id', { preHandler: requireServiceScope('zeus:board:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getBoardTaskRoute(board, request, reply, boardDeps));
      app.patch('/api/v1/board/tasks/:id', { preHandler: requireServiceScope('zeus:board:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        patchBoardTaskRoute(board, request, reply));
      app.delete('/api/v1/board/tasks/:id', { preHandler: requireServiceScope('zeus:board:admin') }, (request: FastifyRequest, reply: FastifyReply) =>
        deleteBoardTaskRoute(board, request, reply));
      app.post('/api/v1/board/tasks/:id/move', { preHandler: requireBoardTaskMove }, (request: FastifyRequest, reply: FastifyReply) =>
        moveBoardTaskRoute(board, request, reply));
      app.post('/api/v1/board/tasks/:id/run', { preHandler: requireServiceScope('zeus:board:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        runBoardTaskRoute(boardDeps, request, reply));
      app.post('/api/v1/board/tasks/:id/sync', { preHandler: requireServiceScope('zeus:board:admin') }, (request: FastifyRequest, reply: FastifyReply) =>
        syncBoardTaskRoute(boardDeps, request, reply));
      // Gate reports retained by the audit gate: list them on the card, then
      // download one by name (report.json / report.md / report.sarif).
      app.get('/api/v1/board/tasks/:id/artifacts', { preHandler: requireServiceScope('zeus:board:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listBoardArtifactsRoute(boardDeps, request, reply));
      app.get('/api/v1/board/tasks/:id/artifacts/:name', { preHandler: requireServiceScope('zeus:board:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getBoardArtifactRoute(boardDeps, request, reply));
      app.post('/api/v1/board/tasks/:id/review/accept', { preHandler: requireServiceScope('zeus:board:admin') }, (request: FastifyRequest, reply: FastifyReply) =>
        acceptBoardReviewRoute(boardDeps, request, reply));
      app.post('/api/v1/board/tasks/:id/review/reject', { preHandler: requireServiceScope('zeus:board:admin') }, (request: FastifyRequest, reply: FastifyReply) =>
        rejectBoardReviewRoute(boardDeps, request, reply));
      // T0-M9e: the card's own thread — humans and agent employees comment alike.
      if (deps.boardComments) {
        const commentDeps = deps.boardComments;
        app.get('/api/v1/board/tasks/:id/comments', { preHandler: requireServiceScope('zeus:board:read') }, (request: FastifyRequest, reply: FastifyReply) =>
          listBoardTaskCommentsRoute(board, commentDeps, request, reply));
        app.post('/api/v1/board/tasks/:id/comments', { preHandler: requireServiceScope('zeus:board:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          createBoardTaskCommentRoute(board, commentDeps, request, reply));
      }

      // Scheduled prompts: a saved instruction plus a local-time trigger. A fire
      // goes through the same create + dispatch path as a hand-made card, so the
      // answer lands on the board and still needs a human accept.
      if (deps.scheduledPrompts) {
        const scheduledDeps = deps.scheduledPrompts;
        app.get('/api/v1/scheduled-prompts', { preHandler: requireServiceScope('zeus:scheduled:read') }, (request: FastifyRequest, reply: FastifyReply) =>
          listScheduledPromptsRoute(scheduledDeps, request, reply));
        app.post('/api/v1/scheduled-prompts', { preHandler: requireServiceScope('zeus:scheduled:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          createScheduledPromptRoute(scheduledDeps, request, reply));
        app.get('/api/v1/scheduled-prompts/:id', { preHandler: requireServiceScope('zeus:scheduled:read') }, (request: FastifyRequest, reply: FastifyReply) =>
          getScheduledPromptRoute(scheduledDeps, request, reply));
        app.patch('/api/v1/scheduled-prompts/:id', { preHandler: requireServiceScope('zeus:scheduled:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          patchScheduledPromptRoute(scheduledDeps, request, reply));
        app.delete('/api/v1/scheduled-prompts/:id', { preHandler: requireServiceScope('zeus:scheduled:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          deleteScheduledPromptRoute(scheduledDeps, request, reply));
        app.post('/api/v1/scheduled-prompts/:id/run', { preHandler: requireServiceScope('zeus:scheduled:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          runScheduledPromptRoute(scheduledDeps, request, reply));
        app.get('/api/v1/scheduled-prompts/:id/runs', { preHandler: requireServiceScope('zeus:scheduled:read') }, (request: FastifyRequest, reply: FastifyReply) =>
          listScheduledPromptRunsRoute(scheduledDeps, request, reply));
        app.get('/api/v1/scheduled-prompts/:id/runs/:runId/export', { preHandler: requireServiceScope('zeus:scheduled:read') }, (request: FastifyRequest, reply: FastifyReply) =>
          exportScheduledPromptRunRoute(scheduledDeps, request, reply));
        app.post('/api/v1/scheduled-prompts/parse', { preHandler: requireServiceScope('zeus:scheduled:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          parseScheduledPromptTextRoute(scheduledDeps, request, reply));
      }
    }

    // T0-M9a: office chat windows (employee × runtime). Same bearer face and
    // scopes as the board; mounted when the chat store is assembled.
    if (deps.chat) {
      const chat = deps.chat;
      app.get('/api/v1/chat/employees', { preHandler: requireServiceScope('zeus:chat:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatEmployeesRoute(chat, request, reply));
      app.get('/api/v1/chat/skills', { preHandler: requireServiceScope('zeus:chat:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatSkillsRoute(chat, request, reply));
      app.post('/api/v1/chat/conversations', { preHandler: requireServiceScope('zeus:chat:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        createChatConversationRoute(chat, request, reply));
      app.get('/api/v1/chat/conversations', { preHandler: requireServiceScope('zeus:chat:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatConversationsRoute(chat, request, reply));
      app.get('/api/v1/chat/conversations/:id', { preHandler: requireServiceScope('zeus:chat:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getChatConversationRoute(chat, request, reply));
      app.get('/api/v1/chat/conversations/:id/messages', { preHandler: requireServiceScope('zeus:chat:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatMessagesRoute(chat, request, reply));
      app.patch('/api/v1/chat/conversations/:id', { preHandler: requireServiceScope('zeus:chat:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        patchChatConversationRoute(chat, request, reply));
      // T0-M10a a5: delete an idle conversation (409 while a turn runs; the
      // private workspace is removed, a repo-bound directory is never touched).
      app.delete('/api/v1/chat/conversations/:id', { preHandler: requireServiceScope('zeus:chat:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        deleteChatConversationRoute(chat, request, reply));
      app.post('/api/v1/chat/conversations/:id/messages', { preHandler: requireServiceScope('zeus:chat:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        postChatMessageRoute(chat, request, reply));
      // T0-M10c: switch a conversation's workspace (idle only; repos from
      // ZEUS_WORKSPACE_ALLOWED_REPOS; new session generation + cleared grants).
      app.post('/api/v1/chat/conversations/:id/workspace', { preHandler: requireServiceScope('zeus:chat:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        switchChatWorkspaceRoute(chat, request, reply));
      // M10a a5 / M10c: answer a pending permission card on a running turn
      // (first answer wins; scope='session' records a session grant).
      app.post('/api/v1/chat/turns/:turnId/permissions/:permissionId/answer', { preHandler: requireServiceScope('zeus:chat:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        answerChatPermissionRoute(chat, request, reply));
      // M10b b1: stop a running turn (cancel_requested → pending permissions
      // cancelled → session/cancel → process-group kill after a grace period).
      app.post('/api/v1/chat/turns/:turnId/cancel', { preHandler: requireServiceScope('zeus:chat:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        cancelChatTurnRoute(chat, request, reply));
      // M10b b2: run a settled turn again (failed/cancelled/interrupted). The
      // turn keeps its question; the new attempt answers on a fresh agent row.
      app.post('/api/v1/chat/turns/:turnId/retry', { preHandler: requireServiceScope('zeus:chat:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        retryChatTurnRoute(chat, request, reply));
      // M10a a4: SSE for one turn. A terminal turn is replayed inline (snapshot +
      // done/error) and never occupies a live-stream slot; a running turn holds
      // the socket open and counts against `liveSseStreams`. The raw socket is
      // hijacked so the CORS headers are re-applied by hand, matching the intent
      // events endpoint above.
      app.get('/api/v1/chat/turns/:turnId/events', { preHandler: requireServiceScope('zeus:chat:read') }, (request: FastifyRequest, reply: FastifyReply) => {
        const { turnId } = request.params as { turnId: string };
        const turn = chat.store.getTurn(turnId);
        if (!turn) return error(reply, 404, 'not_found', `unknown turn: ${turnId}`);
        if (!chat.hub) return error(reply, 503, 'unavailable', 'chat event hub is not assembled');

        const terminal = isTerminalTurnStatus(turn.status);
        if (!terminal && deps.sseMaxStreams !== undefined && liveSseStreams >= deps.sseMaxStreams) {
          return error(reply, 503, 'sse_unavailable', 'live event stream capacity is exhausted');
        }

        const raw = reply.raw;
        reply.hijack();
        const origin = request.headers.origin;
        const corsHeaders: Record<string, string> = {};
        if (typeof origin === 'string' && deps.corsOrigins && deps.corsOrigins.includes(origin)) {
          corsHeaders['Access-Control-Allow-Origin'] = origin;
          corsHeaders['Vary'] = 'Origin';
        }
        raw.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          ...corsHeaders,
        });
        raw.flushHeaders();

        if (terminal) {
          streamChatTurnEvents(raw, { turnId, store: chat.store, hub: chat.hub });
        } else {
          liveSseStreams += 1;
          streamChatTurnEvents(raw, {
            turnId,
            store: chat.store,
            hub: chat.hub,
            onTeardown: () => {
              liveSseStreams -= 1;
            },
          });
        }
      });
    }

    // Apollo control plane: task/run lifecycle, kernel audit, budget status and
    // one-task evidence export. Mounted only in durable mode; it reuses the org
    // service as the task source of truth and apollo_runs as run evidence.
    if (deps.apolloTaskLifecycle) {
      const apollo = deps.apolloTaskLifecycle;
      app.get('/api/v1/apollo/metrics', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloMetricsRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        createApolloTaskRoute(apollo, request, reply));
      app.get('/api/v1/apollo/tasks', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listApolloTasksRoute(apollo, request, reply));
      app.patch('/api/v1/apollo/tasks/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        updateApolloTaskRoute(apollo, request, reply));
      app.delete('/api/v1/apollo/tasks/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        deleteApolloTaskRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/provision', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        provisionApolloTaskRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/release', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        releaseApolloTaskRoute(apollo, request, reply));
      app.get('/api/v1/apollo/tasks/:id', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getApolloTaskRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/cancel', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        cancelApolloTaskRoute(apollo, request, reply));
      app.get('/api/v1/apollo/tasks/:id/runs', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listApolloRunsRoute(apollo, request, reply));
      app.get('/api/v1/apollo/tasks/:id/handoffs', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listApolloHandoffsRoute(apollo, request, reply));
      app.get('/api/v1/apollo/tasks/:id/pipeline', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getApolloPipelineRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/pipeline/execute', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        executeApolloPipelineRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/pipeline/dag', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        executeApolloPipelineDagRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/parallel/execute', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        executeApolloParallelRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/final-lane', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        selectApolloFinalLaneRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/pipeline/retry', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        retryApolloPipelineRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/pipeline/rerun', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        rerunApolloPipelineRoute(apollo, request, reply));
      app.get('/api/v1/apollo/tasks/:id/coordinator', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getApolloCoordinatorRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/coordinator/plan', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        planApolloCoordinatorRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/coordinator/apply', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        applyApolloCoordinatorRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/pipeline/approve', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        approveApolloPipelineRoute(apollo, request, reply));
      app.post('/api/v1/apollo/tasks/:id/pipeline/reject', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        rejectApolloPipelineRoute(apollo, request, reply));
      app.get('/api/v1/apollo/tasks/:id/budget', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloTaskBudgetRoute(apollo, request, reply));
      app.get('/api/v1/apollo/tasks/:id/export', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        exportApolloTaskRoute(apollo, request, reply));
      app.get('/api/v1/apollo/runs/:runId', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.getApolloRunRoute(apollo, request, reply));
      app.get('/api/v1/apollo/runs/:runId/events', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listApolloRunEventsRoute(apollo, request, reply));
      app.post('/api/v1/apollo/runs/:runId/accept', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.acceptApolloRunRoute(apollo, request, reply));
      app.post('/api/v1/apollo/runs/:runId/reject', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.rejectApolloRunRoute(apollo, request, reply));
    }

    // Apollo Roles / Teams / Profiles CRUD. These are the HTTP consumers of the
    // stores migrated from apollo's storage-core; the stores stay authoritative.
    if (deps.apolloControlPlane) {
      const stores = deps.apolloControlPlane;
      app.get('/api/v1/apollo/roles', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.listApolloRolesRoute(stores, request, reply));
      app.get('/api/v1/apollo/roles/:id', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.getApolloRoleRoute(stores, request, reply));
      app.post('/api/v1/apollo/roles', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.createApolloRoleRoute(stores, request, reply));
      app.put('/api/v1/apollo/roles/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.updateApolloRoleRoute(stores, request, reply));
      app.delete('/api/v1/apollo/roles/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.deleteApolloRoleRoute(stores, request, reply));
      app.get('/api/v1/apollo/roles/:id/resolve', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.resolveApolloRoleRoute(stores, request, reply));
      app.post('/api/v1/apollo/roles/:id/test', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.testApolloRoleRoute(stores, request, reply));

      app.get('/api/v1/apollo/teams', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.listApolloTeamsRoute(stores, request, reply));
      app.get('/api/v1/apollo/teams/:id', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.getApolloTeamRoute(stores, request, reply));
      app.post('/api/v1/apollo/teams', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.createApolloTeamRoute(stores, request, reply));
      app.put('/api/v1/apollo/teams/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.updateApolloTeamRoute(stores, request, reply));
      app.delete('/api/v1/apollo/teams/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.deleteApolloTeamRoute(stores, request, reply));
      if (deps.apolloTaskLifecycle) {
        const tasks = deps.apolloTaskLifecycle;
        app.get('/api/v1/apollo/teams/:id/tasks', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
          apolloControl.listApolloTeamTasksRoute(stores, tasks, request, reply));
      }

      app.get('/api/v1/apollo/runtimes', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.listApolloRuntimesRoute(stores, request, reply));

      app.get('/api/v1/apollo/repos', { preHandler: requireServiceScope('zeus:board:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.listApolloReposRoute(stores, request, reply));

      app.get('/api/v1/apollo/profiles', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.listApolloProfilesRoute(stores, request, reply));
      app.get('/api/v1/apollo/profiles/:id', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.getApolloProfileRoute(stores, request, reply));
      app.post('/api/v1/apollo/profiles', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.createApolloProfileRoute(stores, request, reply));
      app.put('/api/v1/apollo/profiles/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.updateApolloProfileRoute(stores, request, reply));
      app.delete('/api/v1/apollo/profiles/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.deleteApolloProfileRoute(stores, request, reply));

      app.get('/api/v1/apollo/role-templates', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.listApolloRoleTemplatesRoute(stores, request, reply));
      app.post('/api/v1/apollo/role-templates/:templateId', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        apolloControl.instantiateApolloRoleTemplateRoute(stores, request, reply));
    }

    // Operator sign-in through model-hub. Mounted inside this block because a
    // hub session is an alternate credential for the operator routes above: on
    // a build without an operator face there is nothing for it to authorize.
    if (deps.hubAuth) {
      const hub = deps.hubAuth;
      // The browser's own origin, never a configured one: the redirect_uri the
      // hub will validate is the address the person actually typed, and a
      // proxy that rewrites Host is what tells us that.
      const originOf = (request: FastifyRequest): string => {
        const first = (value: string | string[] | undefined): string | undefined => {
          const raw = Array.isArray(value) ? value[0] : value;
          return raw?.split(',')[0]?.trim() || undefined;
        };
        const proto = first(request.headers['x-forwarded-proto']) ?? request.protocol;
        const host = first(request.headers['x-forwarded-host']) ?? request.headers.host;
        return `${proto}://${host}`;
      };
      const callbackUrl = (request: FastifyRequest): string => `${originOf(request)}/auth/model-hub/callback`;

      app.get('/auth/model-hub/login', async (request: FastifyRequest, reply: FastifyReply) => {
        const state = randomBytes(18).toString('base64url');
        const redirectUri = callbackUrl(request);
        const query = request.query as Record<string, unknown>;
        // Only a same-origin absolute path is a legal return target. Anything
        // else (protocol-relative "//evil", an absolute URL, a backslash
        // variant) would turn the callback into an open redirect.
        const asked = typeof query.return_to === 'string' ? query.return_to : '';
        const returnTo = asked.startsWith('/') && !asked.startsWith('//') && !asked.includes('\\') ? asked : '/board';
        reply.header(
          'set-cookie',
          `${HUB_STATE_COOKIE}=${hub.sealState(state, redirectUri, returnTo)}; Path=/auth/model-hub; HttpOnly; SameSite=Lax; Max-Age=${HUB_STATE_TTL_SECONDS}`,
        );
        return reply.redirect(hub.authorizeUrl(state, redirectUri));
      });

      app.get('/auth/model-hub/callback', async (request: FastifyRequest, reply: FastifyReply) => {
        const query = request.query as Record<string, unknown>;
        const pending = hub.openState(readCookie(request, HUB_STATE_COOKIE));
        const state = typeof query.state === 'string' ? query.state : '';
        // The state check is what makes the callback belong to a login this
        // process started; without it a stranger could feed us their own code.
        if (!pending || !constantTimeEqual(state, pending.state)) {
          return reply.code(400).send({ error: 'invalid_state', detail: 'login state missing, expired or not ours' });
        }
        const code = typeof query.code === 'string' ? query.code : '';
        if (!code) {
          return reply.code(400).send({ error: 'missing_code', detail: 'the hub returned no authorization code' });
        }
        let session: ReturnType<HubAuth['newSession']>;
        try {
          session = hub.newSession(await hub.exchangeCode(code, pending.redirectUri));
        } catch (thrown) {
          const detail = thrown instanceof HubAuthError ? thrown.message : String(thrown);
          reply.log.error({ err: thrown }, 'model-hub code exchange failed');
          return reply.code(502).send({ error: 'hub_exchange_failed', detail });
        }
        reply.header('set-cookie', [
          `${HUB_SESSION_COOKIE}=${hub.seal(session)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, session.exp - Math.floor(Date.now() / 1000))}`,
          // The pending login is spent either way; leaving it would let a
          // replayed callback re-exchange a code the hub has already burned.
          `${HUB_STATE_COOKIE}=; Path=/auth/model-hub; HttpOnly; SameSite=Lax; Max-Age=0`,
        ]);
        return reply.redirect(pending.returnTo);
      });

      app.post('/auth/model-hub/logout', async (_request: FastifyRequest, reply: FastifyReply) => {
        reply.header('set-cookie', `${HUB_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
        return reply.code(204).send();
      });

      // What the board page asks before it renders: who am I, and what do I
      // echo on writes. A bearer caller gets the identity too but no CSRF half,
      // because its credential is not a cookie.
      app.get('/api/auth/me', async (request: FastifyRequest, reply: FastifyReply) => {
        const session = hub.open(readCookie(request, HUB_SESSION_COOKIE));
        if (session) {
          return reply.send({
            user: { id: session.sub, email: session.email, ...(session.name ? { name: session.name } : {}) },
            csrf: session.csrf,
            expiresAt: new Date(session.exp * 1000).toISOString(),
            kind: 'session',
          });
        }
        const header = request.headers.authorization ?? '';
        const presented = header.startsWith('Bearer ') ? header.slice(7) : '';
        if (presented && constantTimeEqual(presented, deps.internalToken as string)) {
          return reply.send({ user: null, kind: 'operator-token' });
        }
        return reply.code(401).header('WWW-Authenticate', 'Bearer').send({ error: 'unauthorized' });
      });
    }
  }

  return app;
}

/** Personal-edition bind defaults (design-http-transport §2.1): loopback only.
 *  They live here, next to the start primitive, and the process entry imports
 *  them - while both sides kept their own copy, the published default and the
 *  documented one were free to disagree. */
export const DEFAULT_HTTP_HOST = '127.0.0.1';
export const DEFAULT_HTTP_PORT = 8787;

/** Start the long-lived process: create the service face, then listen. This is
 *  the single start primitive - the process entry calls it instead of repeating
 *  createHttpServer + listen with a second set of defaults. Callers that want an
 *  ephemeral port (tests, probes) pass `port: 0` and read the bound port back
 *  from `app.server.address()`. Enterprise sits behind a gateway
 *  (design-http-transport §2.1). */
let supervisorHtmlCache: string | undefined;
/** The supervisor page as shipped in `web/`. Read once: it is a build-time
 *  artefact of this repo, not something the process writes. */
function supervisorPageHtml(): string | undefined {
  if (supervisorHtmlCache !== undefined) return supervisorHtmlCache;
  try {
    // `dist/http/server.js` and `src/http/server.ts` both sit one level under
    // the package root, so `../../web` resolves identically in build and test.
    supervisorHtmlCache = readFileSync(
      new URL('../../web/supervisor/index.html', import.meta.url),
      'utf8',
    );
  } catch {
    return undefined;
  }
  return supervisorHtmlCache;
}
const webAssetCache = new Map<string, string>();
/** A static file under `web/`, cached after the first read. Undefined when the
 *  file is missing, so the caller can answer 404 instead of a 500. */
function readWebAsset(relativePath: string): string | undefined {
  const hit = webAssetCache.get(relativePath);
  if (hit !== undefined) return hit;
  try {
    const text = readFileSync(new URL(`../../web/${relativePath}`, import.meta.url), 'utf8');
    webAssetCache.set(relativePath, text);
    return text;
  } catch {
    return undefined;
  }
}
export async function startServer(deps: HttpDeps, options: StartOptions = {}): Promise<FastifyInstance> {
  const app = await createHttpServer(deps);
  await app.listen({ host: options.host ?? DEFAULT_HTTP_HOST, port: options.port ?? DEFAULT_HTTP_PORT });
  return app;
}

function validAggregation(rule: unknown): rule is AggregationRule {
  if (typeof rule !== 'object' || rule === null) return false;
  const kind = (rule as { kind?: unknown }).kind;
  return typeof kind === 'string' && AGGREGATION_KINDS.has(kind);
}

/** Parse and structurally validate a caller-supplied DAG spec (the `body.dag`
 *  field). Graph validity (acyclicity, dependency existence) is left to
 *  validateDag; this only checks field shapes. Returns a DagSpec or an error
 *  string describing the first problem found. */
/** Validate the diary selection query once, so the read and export routes
 *  cannot drift into accepting different things. */
function parseDiarySelection(query: Record<string, unknown>): { reject: string } | { options: { dataDomainId?: string; date?: string; timeZone?: string } } {
  const options: { dataDomainId?: string; date?: string; timeZone?: string } = {};
  if (query.dataDomainId !== undefined) {
    if (typeof query.dataDomainId !== 'string') return { reject: 'query.dataDomainId must be a string' };
    options.dataDomainId = query.dataDomainId;
  }
  if (query.date !== undefined) {
    if (!isValidDate(query.date)) return { reject: 'query.date must be YYYY-MM-DD' };
    options.date = query.date;
  }
  if (query.timeZone !== undefined) {
    if (typeof query.timeZone !== 'string') return { reject: 'query.timeZone must be a string' };
    options.timeZone = query.timeZone;
  }
  return { options };
}

/** Structural check for a caller-supplied memory snapshot. A rejected diff is a
 *  data question, so the message names the field and index that broke shape -
 *  "invalid body" would send the operator looking in the wrong place. */
function memoryStateProblem(raw: unknown, field: string): string | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return `${field} must be a memory state object`;
  const state = raw as Record<string, unknown>;
  if (!Array.isArray(state.events)) return `${field}.events must be an array`;
  if (!Array.isArray(state.facts)) return `${field}.facts must be an array of [subject, facts] pairs`;
  for (const [index, pair] of state.facts.entries()) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string' || !Array.isArray(pair[1])) {
      return `${field}.facts[${index}] must be a [subject, FactRecord[]] pair`;
    }
  }
  for (const list of ['corrections', 'retractions'] as const) {
    if (state[list] !== undefined && !Array.isArray(state[list])) return `${field}.${list} must be an array`;
  }
  return null;
}

function parseDagSpec(input: unknown): Omit<DagSpec, 'dataDomain'> | string {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return 'body.dag must be an object';
  }
  const obj = input as Record<string, unknown>;
  const nodes = obj.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) return 'body.dag.nodes must be a non-empty array';
  const parsedNodes: DagNode[] = [];
  for (const raw of nodes) {
    if (typeof raw !== 'object' || raw === null) return 'each dag node must be an object';
    const node = raw as Record<string, unknown>;
    if (typeof node.id !== 'string' || node.id.trim() === '') return 'each dag node must have a non-empty id';
    if (typeof node.skill !== 'string' || node.skill.trim() === '') return `dag node ${node.id} must have a non-empty skill`;
    const dependsOn = node.dependsOn;
    if (dependsOn !== undefined && (!Array.isArray(dependsOn) || !dependsOn.every(d => typeof d === 'string'))) {
      return `dag node ${node.id} dependsOn must be an array of strings`;
    }
    const executors = node.executors;
    if (executors !== undefined && (!Array.isArray(executors) || !executors.every(v => typeof v === 'string'))) {
      return `dag node ${node.id} executors must be an array of strings`;
    }
    if (node.params !== undefined && (typeof node.params !== 'object' || node.params === null || Array.isArray(node.params))) {
      return `dag node ${node.id} params must be an object`;
    }
    if (node.aggregation !== undefined && !validAggregation(node.aggregation)) {
      return `dag node ${node.id} aggregation must be unanimous | majority | weighted`;
    }
    parsedNodes.push({
      id: node.id,
      skill: node.skill,
      ...(dependsOn ? { dependsOn: dependsOn } : {}),
      ...(executors ? { executors: executors } : {}),
      ...(node.params ? { params: node.params as Record<string, unknown> } : {}),
      ...(node.aggregation ? { aggregation: node.aggregation } : {}),
    });
  }
  const branchTimeoutMs = obj.branchTimeoutMs;
  if (branchTimeoutMs !== undefined && (typeof branchTimeoutMs !== 'number' || branchTimeoutMs <= 0)) {
    return 'body.dag.branchTimeoutMs must be a positive number';
  }
  return {
    nodes: parsedNodes,
    ...(typeof branchTimeoutMs === 'number' ? { branchTimeoutMs } : {}),
  };
}

function optionalNote(body: unknown): string | undefined {
  const note = (body as { note?: unknown } | null | undefined)?.note;
  return typeof note === 'string' ? note : undefined;
}

function error(reply: FastifyReply, status: number, code: string, detail: string, extra?: Record<string, unknown>): FastifyReply {
  return reply.code(status).send({ error: code, detail, ...extra });
}

/** A domain failure names what went wrong; the transport decides what that is
 *  worth. A refused precondition gate is a conflict. The seatGrant path keeps
 *  its own richer response shape, so `gate` only needs a
 *  sane default here. */
function statusForKind(kind: DomainErrorKind): { status: number; code: string } {
  if (kind === 'not-found') return { status: 404, code: 'not_found' };
  if (kind === 'conflict' || kind === 'gate') return { status: 409, code: 'conflict' };
  return { status: 400, code: 'invalid_request' };
}

function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown);
}

/** Classify an orchestrator / oversight failure. Read from the error type,
 *  never from its message: rewriting "unknown intent" as "no such intent" must
 *  not silently turn a 404 into a 400. */
/** Inbound A2A (design-inbound-a2a §2.3): FanOutStatus → standard A2A TaskState.
 *  'partial' completes from the caller's perspective (some executors answered);
 *  'needs-operator' becomes input-required (a human must settle the conflict). */
export function mapInboundFanOutState(status: FanOutResult['status']): TaskState {
  switch (status) {
    case 'completed':
    case 'partial':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'canceled':
      return 'canceled';
    case 'needs-operator':
      return 'input-required';
  }
}

export function classifyRuntimeError(thrown: unknown): { status: number; code: string } {
  return thrown instanceof DomainError ? statusForKind(thrown.kind) : INTERNAL_ERROR_CLASSIFICATION;
}

// An untyped throw is a server bug: classifying it as 400 would tell the
// client to change a request that cannot succeed, and echoing its message
// leaks internals (operator text, file paths). Surface a fixed 500 instead;
// the original error is logged server-side by the mappers below. The body
// follows the batch-wide unified error contract: a minimal RFC 9457
// ProblemDetails object, while DomainError bodies keep their
// `{ error, detail }` envelope unchanged.
const INTERNAL_ERROR_CLASSIFICATION = { status: 500, code: 'internal_error' } as const;
const INTERNAL_ERROR_DETAIL = 'internal error';

/** Send the fixed unhandled-failure body (RFC 9457 ProblemDetails). `about:blank`
 *  means the status code carries the meaning; the path-only `instance` never
 *  echoes query parameters. */
function problemDetails(reply: FastifyReply, detail: string): FastifyReply {
  return reply.code(500).send({
    type: 'about:blank',
    title: 'Internal Server Error',
    status: 500,
    detail,
    instance: reply.request.url.split('?')[0],
  });
}

export function mapRuntimeError(reply: FastifyReply, thrown: unknown): FastifyReply {
  const { status, code } = classifyRuntimeError(thrown);
  if (thrown instanceof DomainError) return error(reply, status, code, messageOf(thrown));
  reply.log.error({ err: thrown }, 'unhandled runtime error');
  return problemDetails(reply, INTERNAL_ERROR_DETAIL);
}

/** Validate a YYYY-MM-DD date string. */
function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** Parse a positive integer query/body value; undefined when not one. */
function parsePositiveInt(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** Parse a number in [0,1]; undefined when out of range or not finite. */
function parseUnitInterval(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 1 ? n : undefined;
}

/** A retraction/forget request must say why and on whose behalf. */
function retractionContext(
  reason: unknown,
  requestedBy: unknown,
): { reason: string; requestedBy: string } | null {
  if (!isNonEmptyString(reason) || !isNonEmptyString(requestedBy)) return null;
  return { reason, requestedBy };
}

/** Optional explicit spec version from a body or query; null when present but
 *  not a usable string (absent means "latest", which the registry resolves). */
function optionalVersion(source: unknown): string | undefined | null {
  const version = (source as { version?: unknown } | null | undefined)?.version;
  if (version === undefined) return undefined;
  return isNonEmptyString(version) ? version : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isLessonList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(lesson =>
    isPlainObject(lesson) &&
    isNonEmptyString(lesson.topic) &&
    (lesson.ref === undefined || isNonEmptyString(lesson.ref)));
}

function isCheckList(value: unknown): boolean {
  return Array.isArray(value) && value.length > 0 && value.every(check =>
    isPlainObject(check) &&
    isNonEmptyString(check.criterion) &&
    typeof check.passed === 'boolean' &&
    typeof check.score === 'number');
}

/** Map ConnectorRegistry / MCP client throws to HTTP status: unknown id → 404,
 *  duplicate declaration or a revoked connector → 409, out-of-vocabulary
 *  permission claims → 400, anything else → `unreachable` (502 when a handshake
 *  against a real endpoint failed, 400 elsewhere). */
/**
 * E6.4: parse body.dataDomainSource. A returned string is the rejection reason
 * (400) rather than a thrown error, so one function owns the shape rules.
 */
function parseDataDomainSource(
  raw: unknown,
): (DataDomainSource & { onBehalfOf?: DataDomainActor }) | string {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return 'body.dataDomainSource must be an object with a dataDomainId';
  }
  const source = raw as Record<string, unknown>;
  if (!isNonEmptyString(source.dataDomainId)) return 'body.dataDomainSource.dataDomainId is required';
  for (const field of ['text', 'since'] as const) {
    if (source[field] !== undefined && typeof source[field] !== 'string') {
      return `body.dataDomainSource.${field} must be a string`;
    }
  }
  const limit = source.limit === undefined ? undefined : parsePositiveInt(source.limit);
  if (source.limit !== undefined && limit === undefined) {
    return 'body.dataDomainSource.limit must be a positive integer';
  }
  const parsed: DataDomainSource & { onBehalfOf?: DataDomainActor } = {
    dataDomainId: source.dataDomainId,
    ...(isNonEmptyString(source.text) ? { text: source.text } : {}),
    ...(isNonEmptyString(source.since) ? { since: source.since } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
  if (source.onBehalfOf !== undefined) {
    const raw2 = source.onBehalfOf as Record<string, unknown>;
    if (typeof raw2 !== 'object' || raw2 === null) return 'body.dataDomainSource.onBehalfOf must be an object';
    // Deliberately narrower than the access probe: a caller may ask on behalf of
    // a executor or agent, never as a second 'operator' — that identity is exactly
    // the one the domain gate does not apply to.
    if (raw2.kind !== 'executor' && raw2.kind !== 'agent') {
      return 'body.dataDomainSource.onBehalfOf.kind must be "executor" or "agent"';
    }
    if (!isNonEmptyString(raw2.id)) return 'body.dataDomainSource.onBehalfOf.id is required';
    try {
      parsed.onBehalfOf = buildActor(raw2.kind, raw2.id, raw2.tenant);
    } catch (e) {
      return (e as Error).message;
    }
  }
  return parsed;
}

function buildActor(kind: string, id: string, tenant: unknown): DataDomainActor {
  if (kind !== 'operator' && kind !== 'executor' && kind !== 'agent') {
    throw new DataDomainError(`actor kind must be operator | executor | agent, got ${String(kind)}`);
  }
  if (tenant === undefined) return { kind, id };
  if (typeof tenant !== 'string') throw new DataDomainError('actor tenant must be "org[/department[/member]]"');
  const normalized = normalizeTenant(tenant);
  return normalized === undefined ? { kind, id } : { kind, id, tenant: normalized };
}

function mapGrantError(reply: FastifyReply, thrown: unknown): FastifyReply {
  if (thrown instanceof DomainGrantError) {
    const message = thrown.message;
    if (message.startsWith('unknown grant')) return error(reply, 404, 'not_found', message);
    if (message.includes('already exists') || message.includes('already used')) {
      return error(reply, 409, 'conflict', message);
    }
    return error(reply, 400, 'invalid_request', message);
  }
  return mapDataDomainQueryError(reply, thrown);
}

/** A seatGrant failure keeps its reason machine-readable: which gate refused is
 *  the answer the operator needs, not an implementation detail of one. */
export function mapDataDomainQueryError(reply: FastifyReply, thrown: unknown): FastifyReply {
  if (thrown instanceof UnsupportedQueryError) return error(reply, 400, 'invalid_request', thrown.message);
  if (thrown instanceof DataDomainNotConnectedError) return error(reply, 404, 'not_found', thrown.message);
  if (thrown instanceof DataDomainSourceError) {
    return error(reply, 403, 'dataDomain_source_refused', thrown.message);
  }
  // An untyped throw is a server bug: rethrowing used to land in Fastify's
  // default 500 body, which echoes err.message. Send the fixed RFC 9457
  // ProblemDetails body instead; the original error is logged server-side.
  reply.log.error({ err: thrown }, 'unhandled dataDomain query error');
  return problemDetails(reply, INTERNAL_ERROR_DETAIL);
}

/** Classify a connector-registry failure. A `SkillValidationError` is a bad
 *  declaration (400); a typed domain failure carries its own kind; anything else
 *  is the transport outcome the caller passed in — a failed handshake against a
 *  real endpoint is 502, a local misuse 400. */
export function classifyConnectorError(
  thrown: unknown,
  unreachable: 400 | 502,
): { status: number; code: string } {
  if (thrown instanceof SkillValidationError) return { status: 400, code: 'invalid_request' };
  if (thrown instanceof DomainError) return statusForKind(thrown.kind);
  return { status: unreachable, code: unreachable === 502 ? 'bad_gateway' : 'invalid_request' };
}

function mapConnectorError(reply: FastifyReply, thrown: unknown, unreachable: 400 | 502): FastifyReply {
  const { status, code } = classifyConnectorError(thrown, unreachable);
  return error(reply, status, code, messageOf(thrown));
}

/** A connector record carries the bearer token it presents upstream. The operator
 *  face reports that a token exists, never the token. */
function redactConnector(
  record: ConnectorRecord,
): Omit<ConnectorRecord, 'token' | 'env'> & { hasToken: boolean; envKeys?: string[] } {
  const { token, env, ...rest } = record;
  return {
    ...rest,
    hasToken: token !== undefined,
    // stdio env may carry credentials; expose key names only, never values.
    ...(env ? { envKeys: Object.keys(env) } : {}),
  };
}

/** Classify a skill-catalogue / mentorship failure: unknown id → 404, a
 *  duplicate or a closed/locked state → 409, an invalid spec or malformed
 *  competency check → 400. The kind rides on the error type. */
export function classifyCatalogueError(thrown: unknown): { status: number; code: string } {
  if (thrown instanceof SkillValidationError) return { status: 400, code: 'invalid_request' };
  return thrown instanceof DomainError ? statusForKind(thrown.kind) : INTERNAL_ERROR_CLASSIFICATION;
}

export function mapCatalogueError(reply: FastifyReply, thrown: unknown): FastifyReply {
  const { status, code } = classifyCatalogueError(thrown);
  if (thrown instanceof DomainError || thrown instanceof SkillValidationError) {
    return error(reply, status, code, messageOf(thrown));
  }
  reply.log.error({ err: thrown }, 'unhandled catalogue error');
  return problemDetails(reply, INTERNAL_ERROR_DETAIL);
}

/** Map DiaryError to HTTP status: unauthorized writes → 403, unsupported/no
 *  writable dataDomain → 409, typed diary/dataDomain failures (boundary, malformed) →
 *  400. An untyped throw is a server bug: it gets the fixed RFC 9457
 *  ProblemDetails 500 — never classified by its message text, never echoed —
 *  and the original error is logged server-side. */
export function mapDiaryError(reply: FastifyReply, thrown: unknown): FastifyReply {
  if (thrown instanceof UnauthorizedDataDomainWriteError) {
    // A well-formed request that lacked authorization is a 403, not a 400: the
    // caller needs to know to go mint a grant, not to fix their JSON.
    return error(reply, 403, 'forbidden', thrown.message);
  }
  if (thrown instanceof DiaryUnsupportedError || thrown instanceof DataDomainNotConnectedError) {
    return error(reply, 409, 'conflict', thrown.message);
  }
  if (thrown instanceof DiaryError || thrown instanceof DataDomainError) {
    return error(reply, 400, 'invalid_request', thrown.message);
  }
  reply.log.error({ err: thrown }, 'unhandled diary error');
  return problemDetails(reply, INTERNAL_ERROR_DETAIL);
}

/**
 * Read one cookie without pulling in @fastify/cookie: the operator face needs
 * exactly one name, and a parser dependency for that would be a new runtime
 * surface on the auth path. The first occurrence wins, per RFC 6265 §5.4.
 */
export function readCookie(
  request: { headers: Record<string, string | string[] | undefined> },
  name: string,
): string | undefined {
  const raw = request.headers.cookie;
  const header = Array.isArray(raw) ? raw.join('; ') : raw;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    // A quoted cookie value is legal; the quotes are not part of it.
    return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value;
  }
  return undefined;
}

/**
 * Safe methods are replayable and only read, so a cookie alone authorizes them
 * (SameSite=Lax already keeps them off cross-site subresource requests). A
 * write additionally needs the CSRF half of the seal: a cookie rides along on
 * any request the browser is tricked into making, a bearer header never does.
 */
export function isSafeMethod(method: string): boolean {
  const upper = method.toUpperCase();
  return upper === 'GET' || upper === 'HEAD' || upper === 'OPTIONS';
}

/**
 * Constant-time comparison for bearer tokens.
 *
 * Both sides are reduced to a fixed-length SHA-256 digest before comparing, so
 * the comparison never short-circuits on a length mismatch. Returning early
 * when the lengths differ (the obvious `Buffer.from(...).length !== ...` shape)
 * is a length oracle: the response time tells an attacker how long the expected
 * token is, which is exactly the half of the secret a length-safe compare is
 * supposed to hide. `compare` is injectable so a test can assert the digest
 * path is taken regardless of input lengths.
 */
export function constantTimeEqual(
  presented: string,
  expected: string,
  compare: (a: Buffer, b: Buffer) => boolean = timingSafeEqual
): boolean {
  const a = createHash('sha256').update(presented, 'utf8').digest();
  const b = createHash('sha256').update(expected, 'utf8').digest();
  return compare(a, b);
}

/** The subset of a hijacked response socket the live SSE stream touches. */
export interface EventStreamSocket {
  readonly writableEnded: boolean;
  readonly destroyed: boolean;
  write(chunk: string): boolean;
  end(): void;
  destroy(): void;
  on(event: 'close' | 'error', listener: (error?: Error) => void): unknown;
}

/** Options for {@link streamIntentProgress}. */
export interface StreamIntentProgressOptions {
  /**
   * Attach grace in milliseconds: when the intent has no backlog at attach
   * time, the stream waits this long for the first live event. With no event
   * before expiry it sends `event: error` ({ reason: 'intent_unknown' }) and
   * closes, so an unknown intent can no longer hold the socket open forever.
   */
  attachGraceMs?: number;
  /**
   * Invoked exactly once when the stream tears down (terminal event, grace
   * expiry or peer reset). Lets the caller release the live-stream slot.
   */
  onTeardown?: () => void;
}

/**
 * Wire a hijacked response to one intent's progress stream.
 *
 * Once `reply.hijack()` runs the socket is outside Fastify's error handling, so
 * two hazards are handled here rather than by the framework: (1) a peer reset
 * emits 'error', and an 'error' with no listener rethrows as an uncaught
 * exception that takes the whole process down; (2) a write after the peer is
 * gone (`writableEnded`/`destroyed`) throws. Teardown is idempotent so a normal
 * finish and a later 'close' do not double-unsubscribe.
 */
export function streamIntentProgress(
  raw: EventStreamSocket,
  hub: ProgressHub,
  id: string,
  options: StreamIntentProgressOptions = {},
): void {
  let closed = false;
  const write = (chunk: string): void => {
    if (closed || raw.writableEnded || raw.destroyed) return;
    raw.write(chunk);
  };
  const send = (event: string, data: unknown): void => {
    write(`event: ${event}\n`);
    write(`data: ${JSON.stringify(data)}\n\n`);
  };
  // Created before the replay so `stop` can always clear it: a backlog that
  // already holds the terminal event ends the stream in this same tick.
  // unref(): a keepalive timer must never keep the process (or the test run)
  // alive on its own after every stream and handle are gone.
  const keepalive = setInterval(() => write(': ping\n\n'), 15_000);
  keepalive.unref();
  // Attach-grace timer, armed only when the backlog is empty. Cleared by the
  // first live event or any teardown; unref'd for the same reason as keepalive.
  let grace: NodeJS.Timeout | undefined;
  const clearGrace = (): void => {
    if (grace !== undefined) {
      clearTimeout(grace);
      grace = undefined;
    }
  };
  const stop = (end: boolean): void => {
    if (closed) return;
    closed = true;
    clearInterval(keepalive);
    clearGrace();
    unsubscribe();
    if (end) raw.end();
    else raw.destroy();
    options.onTeardown?.();
  };
  // Capture and subscribe in the same tick so no event can slip between them, then
  // replay what this intent already published. Without the backlog a client that
  // attaches mid-run starts from a false "nothing yet": branches that settled
  // before it arrived would be invisible until the terminal event (S15 V3).
  const backlog = hub.eventsOf(id);
  const unsubscribe = hub.subscribe(id, event => {
    clearGrace();
    send(event.type, event);
    if (event.type === 'intent-finished') stop(true);
  });
  for (const event of backlog) {
    if (closed) return;
    send(event.type, event);
    if (event.type === 'intent-finished') {
      stop(true);
      return;
    }
  }
  // A non-empty backlog already proves the intent exists (its fan-out published
  // before this socket attached), so only an empty backlog needs the grace:
  // until the first live event arrives it is indistinguishable from an unknown
  // id, which previously parked the socket open indefinitely.
  if (backlog.length === 0 && options.attachGraceMs !== undefined) {
    grace = setTimeout(() => {
      if (closed) return;
      send('error', { reason: 'intent_unknown' });
      stop(true);
    }, options.attachGraceMs);
    grace.unref();
  }
  raw.on('close', () => stop(false));
  raw.on('error', () => stop(false));
}
