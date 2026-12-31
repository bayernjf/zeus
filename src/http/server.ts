
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { ExecutorRegistry } from '../registry/registry.js';

import { type RosterSigner } from '../registry/signing.js';
import type { Orchestrator } from '../core/orchestrator/orchestrator.js';

import type { DagRunner } from '../core/orchestrator/dag-runner.js';
import type { OversightDesk } from '../oversight/oversight.js';
import type { ConcurrencyMetrics } from '../core/orchestrator/metrics.js';
import { ProgressHub } from '../core/orchestrator/progress.js';
import { type DecisionTraceBuffer } from '../observability/trace.js';
import type { JsonlTraceExporter } from '../observability/exporter.js';

import type { JsonlEvalRunsStore } from '../evals/runs-store.js';

import type { MetricsHistory } from '../observability/metrics-history.js';

import type { SkillRegistry } from '../skills/registry.js';
import type { MentorshipLedger } from '../skills/mentor.js';
import { type ConnectorRegistry } from '../mcp/connectors.js';
import type { DecisionBackend, DecisionBackendKind } from '../decision/types.js';
import type { HubTestPort } from '../decision/hub-backend.js';

import { authorizeServiceCredential, verifyServiceCredential } from './service-identity.js';
import { type AuditEntry } from '../dispatch/dispatcher.js';
import type { DecisionService } from '../core/index.js';
import type { ApolloRunStore, OrgService, OrgTaskExecutor, RosterService, TaskLifecycleService, TaskWorker } from '../core/index.js';
import { addWebhookRoute, approvalRoute, createDecisionRoute, deleteWebhookRoute, getDecisionRoute, getPolicyRoute, listDecisionsRoute, listWebhooksRoute, putPolicyRoute, replayRoute } from './decision-v1.js';
import { advanceRoute as advanceMeetingRoute, conveneRoute as conveneMeetingRoute, decideRoute as decideMeetingRoute, getMeetingRoute, listMeetingsRoute, markdownRoute as markdownMeetingRoute, openMeetingRoute, sayRoute as sayMeetingRoute } from './meetings-v1.js';
import type { MeetingStore } from '../meeting/store.js';
import type { DecisionWebhookStore } from '../core/decision-service/webhook.js';
import type { SkillSourceSpec } from '../core/org/skill-catalog.js';
import { applyThresholdsRoute, acceptTaskReviewRoute, cancelTaskRoute, createEmployeeRoute, createOrganizationRoute, createTaskRoute, createTeamRoute, dispatchTaskRoute, getOrganizationRoute, getTaskRoute, createGoalRoute, deleteGoalRoute, getGoalRoute, listEmployeesRoute, listExperienceRoute, listGoalsRoute, listOrganizationsRoute, listSkillCatalogRoute, listSopsRoute, listTasksRoute, listTeamsRoute, listGoalTemplatesRoute, preflightTaskRoute, promoteExperienceRoute, rejectTaskReviewRoute, resumeTaskRoute, updateEmployeeRoute, updateGoalRoute, updateTaskRoute, updateTeamRoute } from './org-v1.js';
import { acceptBoardReviewRoute, createBoardTaskRoute, deleteBoardTaskRoute, getBoardArtifactRoute, getBoardTaskRoute, listBoardArtifactsRoute, listBoardParticipantsRoute, listBoardTaskCommentsRoute, createBoardTaskCommentRoute, listBoardTasksRoute, moveBoardTaskRoute, patchBoardTaskRoute, rejectBoardReviewRoute, runBoardTaskRoute, syncBoardTaskRoute } from './board-v1.js';
import type { BoardCommentRouteDeps } from './board-v1.js';
import { cancelQueuedScheduledEventDeliveriesRoute, cancelScheduledEventDeliveryRoute, createScheduledPromptRoute, deleteScheduledPromptRoute, getScheduledPromptRoute, exportScheduledPromptRunRoute, listScheduledPromptRunsRoute, listScheduledPromptsRoute, parseScheduledPromptTextRoute, patchScheduledPromptRoute, receiveScheduledWebhookRoute, runScheduledPromptRoute } from './scheduled-prompts-v1.js';
import type { ScheduledPromptDeps } from './scheduled-prompts-v1.js';
import { addChatTaskGroupMemberRoute, answerChatPermissionRoute, cancelChatExecutionUpgradeRoute, cancelChatTurnRoute, confirmChatExecutionUpgradeRoute, createChatAgentTurnRoute, createChatUpgradeRoute, createChatConversationRoute, deleteChatConversationRoute, exportChatConversationRoute, getChatConversationRoute, getChatMetricsRoute, listChatConversationsRoute, listChatEmployeesRoute, listChatSkillsRoute, listChatMessagesRoute, listChatTaskGroupMembersRoute, markChatReadRoute, patchChatConversationRoute, postChatMessageRoute, preflightChatExecutionRoute, retryChatTurnRoute, searchAllChatMessagesRoute, searchChatMessagesRoute, switchChatWorkspaceRoute, updateChatTaskGroupMemberRoute } from './chat-v1.js';
import type { ChatDeps } from './chat-v1.js';
import { chatCsrfValid, chatSessionFromRequest, createChatAuthRoutes } from './chat-auth-routes.js';

import { apolloMetricsRoute, apolloTaskBudgetRoute, cancelApolloTaskRoute, createApolloTaskRoute, deleteApolloTaskRoute, provisionApolloTaskRoute, releaseApolloTaskRoute, updateApolloTaskRoute, exportApolloTaskRoute, getApolloTaskRoute, getApolloPipelineRoute, executeApolloPipelineRoute, executeApolloPipelineDagRoute, executeApolloParallelRoute, selectApolloFinalLaneRoute, retryApolloPipelineRoute, rerunApolloPipelineRoute, getApolloCoordinatorRoute, planApolloCoordinatorRoute, applyApolloCoordinatorRoute, approveApolloPipelineRoute, rejectApolloPipelineRoute, listApolloHandoffsRoute, listApolloRunEventsRoute, listApolloRunsRoute, listApolloTasksRoute } from './apollo-v1.js';
import * as apolloControl from './apollo-control-v1.js';
import type { ApolloControlPlaneStores } from './apollo-control-v1.js';

import { HubAuth, HUB_SESSION_COOKIE } from './hub-auth.js';
import type { BoardService } from '../board/service.js';
import type { RuntimeStats } from '../state/stats.js';
import type { IntentArchiveLookup, RetentionMode } from '../state/archive.js';
import type { MemoryStore } from '../memory/memory-store.js';
import type { DataDomainStore } from '../dataDomain/types.js';

import { type AgentCard } from '../a2a/types.js';

import { type DomainGrantRegistry } from '../dataDomain/authorization.js';
import { type DataDomainAuditEntry } from '../dataDomain/source.js';
import { type OperatorGrantAuditEntry, type OperatorGrantLedger } from '../dataDomain/grant.js';
import { type ExecutionDelegationAuditEntry } from '../delegation/execution-delegation.js';
import { type DelegationContractAuditEntry, type DelegationContractRegistry } from '../delegation/delegation-contract.js';
import { type WatchRegistry, type WatchTickReport } from '../watch/watch.js';

import { constantTimeEqual, isSafeMethod, mapRuntimeError, readCookie } from './route-support.js';

import * as memoryRoutes from './memory-routes.js';
import * as diaryRoutes from './diary-routes.js';
import * as skillsRoutes from './skills-routes.js';
import * as intentsRoutes from './intents-routes.js';
import * as escalationsRoutes from './escalations-routes.js';
import * as connectorsRoutes from './connectors-routes.js';
import * as dataDomainRoutes from './data-domain-routes.js';
import * as delegationRoutes from './delegation-routes.js';
import * as watchesRoutes from './watches-routes.js';
import { createRosterRoutes } from './roster-routes.js';
import { createInboundA2aRoutes } from './inbound-a2a-routes.js';
import { createExecutorRoutes } from './executor-routes.js';
import { createDataDomainMcpRoutes, createRuntimeMcpRoutes } from './mcp-routes.js';
import { createTraceRoutes, createEvalRunRoutes, createAuditRoutes, createMetricsRoutes } from './observability-routes.js';
import { createPageRoutes } from './page-routes.js';
import { createAuthRoutes } from './auth-routes.js';
import { createEventStreamRoutes } from './event-stream-routes.js';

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
/** E4.11: the terminal states a push callback may land. */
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
  /**
   * Phase-3 employee skill catalog (`skill_registry`): the `skills_json` ids
   * the roster validator accepts. Read face for the supervisor picker.
   */
  skillCatalog?: { list(): SkillSourceSpec[] };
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
  /** Audit sink for local chat identity and Human DM events. */
  chatAudit?: (entry: AuditEntry) => void;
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
  if (deps.corsOrigins && deps.corsOrigins.length > 0) {
    app.addHook('onRequest', async (req, reply) => {
      const origin = req.headers.origin;
      if (typeof origin !== 'string' || !deps.corsOrigins!.includes(origin)) return;
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header('Vary', 'Origin');
      if (req.method === 'OPTIONS') {
        reply
          .header('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS')
          // Every request header the server actually reads must be preflight-approved,
          // or browser cross-origin callers carrying them fail at the preflight.
          .header('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Zeus-Caller-Card, X-Zeus-Data-Domain-Actor, X-Zeus-Csrf')
          .code(204)
          .send();
      }
    });
  }
  const now = deps.now ?? (() => new Date());
  const chatDeps = deps.chat ? { ...deps.chat, now } : undefined;
  const maxAge = deps.sealMaxAgeSeconds ?? DEFAULT_SEAL_MAX_AGE_SECONDS;
  const attestationTtl = deps.attestationTtlSeconds ?? DEFAULT_ATTESTATION_TTL_SECONDS;
  // Route handler factories (structural debt 6.2 fourth slice): each binds the
  // closures its handlers need once; route registrations below stay in place.
  const rosterRoutes = createRosterRoutes(deps, { now, maxAge, attestationTtl });
  const inboundA2aRoutes = createInboundA2aRoutes(deps, { now, maxAge, attestationTtl });
  const executorRoutes = createExecutorRoutes(deps);
  const auditRoutes = createAuditRoutes(deps, { log, now, maxAge });
  const eventStreamRoutes = createEventStreamRoutes(
    { ...deps, ...(chatDeps ? { chat: chatDeps } : {}) },
    { attachGraceMs: deps.sseAttachGraceMs ?? DEFAULT_SSE_ATTACH_GRACE_MS },
  );
  const pageRoutes = createPageRoutes(deps);

  // Liveness: version + time only, never executor/DataDomain information.
  app.get('/healthz', async () => ({
    status: 'ok',
    ...(deps.version ? { version: deps.version } : {}),
    ts: now().toISOString(),
  }));
  // 这个进程对外的门。HTTP 面一直是 API 优先——页面是后来的附属品，早年还得
  // 靠 `python -m http.server` 另起一个静态站才有界面（audit-2026-09 §B-35：
  // 「Web 监督台的启动路径在运行手册里不存在」），所以 `/` 从来没有人定义过，
  // 落到了 Fastify 的 404 JSON。现在面板由内核托管，根路径就直接返回监督台
  // 主页面（默认 chat 视图，不重定向）；`/supervisor` 保留为兼容别名。
  // 页面缺失时保持原来的 404 —— 不带 web/ 的部署仍然是一个纯 API 进程。
  app.get('/', pageRoutes.root);

  // Scraper face (design-observability §6): the same snapshot /api/metrics
  // answers as JSON, in Prometheus text format. Deliberately outside the
  // internalToken block - a runtime booted without an operator token still
  // reports its own health - and behind its own optional token, so a scraper
  // never has to hold the operator credential.
  if (deps.metrics) {
    const metricsToken = deps.metricsToken;
    const metricsRoutes = createMetricsRoutes(deps, { metricsToken, log });
    app.get('/metrics', metricsRoutes.prometheus);
  }

  // Public immutable signed snapshot (handshake-signing §4); revoked executors and
  // internal endpoints/probe details are already removed at the projector.
  app.get('/api/roster/public', rosterRoutes.getPublicRoster);

  // Root public key (design-handshake-signing §5.1): the material a verifier needs
  // to check the seals above. Unauthenticated like the roster it signs — a key
  // that required a token could not be used by a third party reading the roster.
  app.get('/api/roster/keys', rosterRoutes.getRosterKeys);

  // ---- Internal / operator face (H2): mounted only with a bearer token ----
  // Public audit summary: aggregate counts only. The internal /api/audit face
  // returns raw entries (executor, runId, detail); this projection strips every
  // per-event field and answers the only question a third party can ask without
  // a token - "how much governance activity happened, of which kinds, over what
  // window". Counts alone cannot name a executor, a run, or a dataDomain.
  app.get('/api/audit/summary', auditRoutes.auditSummary);

  // Inbound scheduled-prompt webhooks (P4-27) are mounted only when their own
  // token is configured. They sit before the internal-token gate because the
  // caller is an external system holding X-Zeus-Scheduled-Webhook-Token, not
  // the operator bearer; without the token the path is simply not registered.
  if (deps.scheduledPrompts?.webhookToken && deps.scheduledPrompts.webhookTrigger) {
    const webhookDeps = deps.scheduledPrompts;
    app.post('/api/v1/scheduled-webhooks/:promptId', (request: FastifyRequest, reply: FastifyReply) =>
      receiveScheduledWebhookRoute(webhookDeps, request, reply));
  }

  const chatAuthDeps = chatDeps?.identity
    ? {
        identity: chatDeps.identity,
        employees: chatDeps.employees,
        now: () => now().getTime(),
        audit: deps.chatAudit,
      }
    : undefined;
  if (chatAuthDeps) {
    const chatAuth = createChatAuthRoutes(chatAuthDeps);
    app.post('/api/v1/chat/auth/bootstrap', chatAuth.bootstrap);
    app.post('/api/v1/chat/auth/login', chatAuth.login);
    app.post('/api/v1/chat/auth/logout', chatAuth.logout);
    app.get('/api/v1/chat/auth/me', chatAuth.me);
    app.get('/api/v1/chat/principals', chatAuth.principals);
    app.post('/api/v1/chat/principals', chatAuth.createPrincipal);
    app.get('/api/v1/chat/principal-employees', chatAuth.bindings);
    app.post('/api/v1/chat/principal-employees', chatAuth.bind);
    app.delete('/api/v1/chat/principal-employees/:employeeId', chatAuth.unbind);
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

    const chatPrincipalGate = (request: FastifyRequest): 'ok' | 'csrf' | null => {
      if (!chatAuthDeps) return null;
      const session = chatSessionFromRequest(chatAuthDeps, request);
      if (!session) return null;
      if (isSafeMethod(request.method)) return 'ok';
      return chatCsrfValid(chatAuthDeps, request, session) ? 'ok' : 'csrf';
    };

    const requireChatPrincipal = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
      const session = chatPrincipalGate(request);
      if (session === 'ok') return;
      if (!session) {
        await reply.code(401).send({ error: 'unauthorized', code: 'CHAT_AUTH_REQUIRED' });
        return;
      }
      await reply.code(403).send({ error: 'csrf_required', code: 'CHAT_CSRF_REQUIRED' });
    };

    // Accept the operator bearer token or a service-identity credential that
    // carries `requiredScope` for this audience (serviceId `zeus`). Used by H2
    // routes a service may call; routes that only the operator may call keep
    // `requireBearer`.
    const requireServiceScope =
      (requiredScope: string, allowChatPrincipal = false) =>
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
        if (allowChatPrincipal) {
          const chatSession = chatPrincipalGate(request);
          if (chatSession === 'ok') return;
          if (chatSession === 'csrf') {
            await reply.code(403).send({ error: 'csrf_required', code: 'CHAT_CSRF_REQUIRED' });
            return;
          }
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
      const dataDomainMcpRoutes = createDataDomainMcpRoutes(deps, { mcp, dataDomainStore, actorHeader });
      // Public server metadata for client discovery; deliberately carries no
      // dataDomain data (dataDomainIds would leak mount state to unauthenticated callers).
      app.get('/mcp', dataDomainMcpRoutes.discovery);
      app.post('/mcp', { preHandler: requireBearer }, dataDomainMcpRoutes.rpc);
    }

    // G6 (design-observability §5): read-only runtime tool face over MCP —
    // memory.recall (namespace-bound) and traces.query (operator-only), both
    // mapped onto the same transport-agnostic handler. Mounted only when an
    // internal token exists (auth material) and something backs the tools;
    // otherwise a 404, exactly like every other conditional observability face.
    if (deps.runtimeToolsMcp && deps.internalToken && (deps.memoryStore || deps.traceExporter)) {
      const operatorToken = deps.internalToken;
      const memoryServiceTokens = deps.memoryServiceTokens;
      const runtimeMcpRoutes = createRuntimeMcpRoutes(deps, { operatorToken, memoryServiceTokens });
      // Public server metadata for client discovery; carries no state about
      // which backing stores are mounted (mount state would leak to
      // unauthenticated callers — same rule as the dataDomain face's GET /mcp).
      app.get('/api/mcp', runtimeMcpRoutes.discovery);
      app.post('/api/mcp', runtimeMcpRoutes.rpc);
    }

    // Inbound A2A face (design-inbound-a2a v0.1, deferred #19): Zeus publishes
    // its own agent card and accepts tasks/send from upstream agents. GET is the
    // card (public, same shape the outbound client fetches from a executor); POST
    // on the same path is JSON-RPC landing on the H2 intent surface. Caller
    // identity: an optional x-zeus-caller-card header is shape-checked against
    // the same handshake oath gate the registry runs at registration; absent a
    // card, the bearer token alone stands as the operator's own call.
    if (deps.agentCard) {
      app.get('/.well-known/agent-card.json', inboundA2aRoutes.getAgentCard);
      app.post('/.well-known/agent-card.json', { preHandler: requireBearer }, inboundA2aRoutes.postAgentCard);
    }

    // Internal governance roster: sealed like the public view (design-handshake-signing
    // §4 "internal/public each sealed"), but it keeps revoked rows — those carry
    // permanent (non-expiring) revocation attestations — plus internal endpoints
    // and probe details. Bearer-protected and never cached by intermediaries.
    app.get('/api/roster', { preHandler: requireServiceScope('zeus:roster:read') }, rosterRoutes.getInternalRoster);

    // G1: onboard a executor at runtime — fetch its agent card, validate handshake
    // and register it. A card without handshake / with an unsupported version is
    // rejected by the registry; an unreachable card is a bad-gateway, not a
    // malformed request.
    app.post('/api/executors', { preHandler: requireBearer }, executorRoutes.registerExecutor);

    // G1: revoke a executor. Revocation takes effect for dispatch immediately;
    // an unknown / already-revoked name is 404.
    app.delete('/api/executors/:name', { preHandler: requireBearer }, executorRoutes.revokeExecutor);

    // A-02: the one explicit way back. A revocation is sticky against
    // re-registration; restoring the executor is a separate, audited act. Unknown
    // names and already-active executors are 404 (nothing to restore).
    app.post('/api/executors/:name/reinstate', { preHandler: requireBearer }, executorRoutes.reinstateExecutor);

    if (deps.orchestrator) {
      // E4.11 (design-a2a-push): bearer-protected callback receiver for A2A
      // push notifications. An execution agent POSTs the final Task snapshot
      // back; the orchestrator lands it idempotently (first settlement wins)
      // into the intent result / audit spine / E6.1 queue. This block only
      // exists when the internal token is set, so an unconfigured key leaves
      // the endpoint unmounted (same convention as the rest of the operator face).
      app.post('/api/a2a/push-notifications', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.receivePushNotification(deps, request, reply));
      // H2: fan one intent out to the executors providing a skill.
      app.post('/api/intents', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.createIntent(deps, request, reply));

      // H2: read a stored intent decision.
      app.get('/api/intents/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.getIntent(deps, request, reply));

      // H2: cancel every non-terminal branch of an intent.
      app.post('/api/intents/:id/cancel', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.cancelIntent(deps, request, reply));

      // S3: read back a run DAG by id — its wave layering and critical path,
      // plus each node's last state. The node intents themselves are reachable
      // through GET /api/intents/:id (their ids are `${dagId}::${node}`).
      app.get('/api/intents/:id/dag', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.getIntentDag(deps, request, reply));

      // H3: server-sent events for one intent's real-time progress. An intent
      // that has already finished is replayed as one event and closed; an
      // unknown intent 404s. The raw socket is hijacked from Fastify.
      app.get('/api/intents/:id/events', { preHandler: requireBearer }, eventStreamRoutes.intentEvents);

      // S15 V3 (design-streaming §3.3): polling-shaped thinking-state snapshot
      // for operator faces without an SSE client (the terminal deck). Each
      // active intent (fan-out running, or parked needs-operator) carries the
      // StreamView projected from retained progress events plus N/M settled
      // counts. Previews are projections only and never enter a decision path.
      app.get('/api/active-intents', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.listActiveIntents(deps, request, reply));

      // E6.5: the cost gate's account — per-intent window spend, the configured
      // limits and the refusals since boot. Aggregates only: no branch payload,
      // credential or endpoint reaches this face. An unconfigured gate says so
      // rather than reporting an empty account as if it were a spent one.
      app.get('/api/cost', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.readCost(deps, request, reply));

      // E1.6: offline replay of one stored decision — participants, dispatch
      // input, stances, aggregation, arbitration/judge and the operator's
      // settlement, rebuilt read-only from the persisted records. Nothing is
      // re-dispatched and no conclusion is re-derived. ?format=text renders the
      // human-readable timeline instead of JSON.
      app.get('/api/intents/:id/replay', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.replayIntent(deps, request, reply));

      // S6 V2 (design-observability §5): one intent's machine-readable span
      // tree, rebuilt read-only from the audit spine + retained progress
      // events. Same bearer gate as replay; nothing is re-dispatched and no
      // conclusion is re-derived (trace is a projection, design §2). A
      // retention-evicted intent returns 404 — the tree facts are gone with
      // the buffer, and guessing an empty tree would mislead.
      app.get('/api/intents/:id/trace', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.getIntentTrace(deps, request, reply));
    }

    // TracePort v1 §5 (D-5): cross-intent trace query over the JSONL export's
    // in-memory index (single-operator scale). Bearer-gated like every other
    // observability face; payloads are redacted and bounded per D-4 in the
    // query layer before anything leaves the process.
    if (deps.traceExporter) {
      const traceExporter = deps.traceExporter;
      const traceRoutes = createTraceRoutes(deps, { traceExporter });
      app.get('/api/v1/traces', { preHandler: requireServiceScope('zeus:trace:read') }, traceRoutes.listTraceTrees);
    }

    // design-evals W4-2 (FR5-2): eval run query over the JSONL store's
    // in-memory index. Bearer-gated like every other observability face; the
    // store is written by the offline runner (opt-in --runs-file) and only
    // read here, so the serve process never produces eval data. Records are
    // runner-produced facts (scored checks, metrics) — no user content — and
    // carry the legacy reports/ JSON fields (ranAt/cases/report) unchanged.
    if (deps.evalRunsStore) {
      const evalRunsStore = deps.evalRunsStore;
      const evalRunRoutes = createEvalRunRoutes(deps, { evalRunsStore });
      app.get('/api/v1/eval-runs', { preHandler: requireBearer }, evalRunRoutes.listEvalRuns);
    }

    if (deps.oversight) {
      // H2: list the escalation queue (optionally narrowed by status and/or kind).
      app.get('/api/escalations', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => escalationsRoutes.listEscalations(deps, request, reply));

      // H2: read one escalation (a caller polling a known id should not have to
      // refetch the whole queue).
      app.get('/api/escalations/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => escalationsRoutes.getEscalation(deps, request, reply));

      // H2: approve a task-input escalation (records the decision; re-dispatch is the caller's job).
      app.post('/api/escalations/:id/approve', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => escalationsRoutes.approveEscalation(deps, request, reply));

      // H2: reject a task-input escalation (cancels the executor-side task).
      app.post('/api/escalations/:id/reject', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => escalationsRoutes.rejectEscalation(deps, request, reply));

      // H2 (E6.3): one-click approve-and-resume — resume a task-input branch
      // with human-supplied parameters, then mark the escalation approved.
      // M-02: resume must succeed before the approval is recorded, otherwise a
      // failed resume leaves the escalation permanently approved with no retry.
      // Execute-mode intents require a fresh execution delegation; the one
      // carried by the original fan-out was consumed at first dispatch.
      app.post('/api/escalations/:id/approve-resume', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => escalationsRoutes.approveResumeEscalation(deps, request, reply));

      // Self-host loop step 5: approving a delegation-limit row means issuing a
      // fresh bounded contract (the human widening authority), then rebinding
      // the named watch so its next tick derives from it. This never re-dispatches
      // the refused fire — the next evaluation decides whether the condition still
      // holds, which is the trigger contract from §3.2.
      if (deps.delegationContracts && deps.watches) {
        app.post('/api/escalations/:id/approve-contract', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => escalationsRoutes.approveContractEscalation(deps, request, reply));
      }

      // H2 (E6.2): settle an intent-conflict by accepting a stance; writes the
      // operator's decision back into the aggregated result.
      if (deps.orchestrator) {
        app.post('/api/escalations/:id/resolve', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => escalationsRoutes.resolveEscalation(deps, request, reply));
      }
    }

    if (deps.metrics) {
      app.get('/api/metrics', { preHandler: requireBearer }, async () => deps.metrics!.snapshot());
      // S6 V3: persisted metrics snapshots, oldest first — the trend answer
      // across restarts that the live window cannot give. Same bearer gate;
      // 404 with the not-configured reason when no history was wired.
      if (deps.metricsHistory) {
        const metricsHistoryRoutes = createMetricsRoutes(deps, { metricsToken: deps.metricsToken, log });
        app.get('/api/metrics/history', { preHandler: requireBearer }, metricsHistoryRoutes.history);
      }
    }

    if (deps.memoryStore) {
      // Memory face (design-memory-consolidation): the operator reads one dataDomain's
      // events, facts and hybrid recall, exercises the right to be forgotten and
      // checks the fact source's integrity. There is no fact write route — facts
      // change only through consolidation, so this face is read + retract.
      app.get('/api/memory/events', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.listEvents(deps, request, reply));

      app.get('/api/memory/facts', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.listFacts(deps, request, reply));

      // Offline replay of one run: its events plus every fact whose provenance
      // cites one of them. Read-only, and still bound to a single dataDomain.
      app.get('/api/memory/replay', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.replay(deps, request, reply));

      // Hybrid BM25 + vector recall over the dataDomain's live facts. The index is a
      // derived artifact, rebuilt from the fact source on demand.
      app.get('/api/memory/recall', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.recall(deps, request, reply));

      // Right to be forgotten: facts become retracted, leave the recall index
      // immediately and gain a tombstone. Unknown / already-retracted facts are
      // a no-op, so a repeated request is safe.
      app.post('/api/memory/retract', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.retract(deps, request, reply));

      app.post('/api/memory/forget-subject', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.forgetSubject(deps, request, reply));

      app.get('/api/memory/retractions', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.listRetractions(deps, request, reply));

      // Cross-section invariants over the current fact source; a non-empty
      // violation list means the derived recall index must not be trusted.
      app.get('/api/memory/integrity', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.checkIntegrity(deps, request, reply));

      // Drift reconciliation has two halves, and only one of them was reachable:
      // `integrity` runs verifyMemoryState on the live store, while
      // reconcileMemoryStates diffs two snapshots. Both sides of that diff come
      // from here - a snapshot taken now, or one restored from a backup - so an
      // operator can answer "what changed in the fact source since then".
      app.get('/api/memory/snapshot', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.snapshot(deps, request, reply));

      app.post('/api/memory/reconcile', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.reconcile(deps, request, reply));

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

        app.post('/api/v1/memory/recall', { preHandler: requireMemoryServiceToken }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.serviceRecall(deps, request, reply));

        app.post('/api/v1/memory/remember', { preHandler: requireMemoryServiceToken }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.serviceRemember(deps, request, reply));

        app.post('/api/v1/memory/forget', { preHandler: requireMemoryServiceToken }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.serviceForget(deps, request, reply));

        app.get('/api/v1/memory/counts', { preHandler: requireMemoryServiceToken }, (request: FastifyRequest, reply: FastifyReply) => memoryRoutes.serviceCounts(deps, request, reply));
      }

      // E8.3: read diary entries (optionally one dataDomain/date), built on demand.
      app.get('/api/diary', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => diaryRoutes.readDiary(deps, request, reply));

      // The structured export the design promises: the same stable JSON the
      // persist path serialises, handed over directly, writing to no dataDomain.
      app.get('/api/diary/export', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => diaryRoutes.exportDiaryEntries(deps, request, reply));

      // E8.3: build diaries and persist them through DataDomain.write.
      app.post('/api/diary/generate', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => diaryRoutes.generateDiary(deps, request, reply));
    }

    if (deps.skillRegistry) {
      // E2.6: recognize an operator instruction as a plan-only intent.
      // Recognition never authorizes execution; the execution-delegation gate
      // is the only path to execute. The instruction stays on the machine
      // unless the caller explicitly opts into the external backend
      // (useModel: true); the backend is the same pluggable DecisionBackend
      // that powers arbitration (design-decision-backend).
      app.post('/api/intents/recognize', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => intentsRoutes.recognizeIntentRoute(deps, request, reply));

      // E2.2: the skill catalogue. Active versions by default, filterable by
      // domain / tag / status (an explicit status reaches deprecated and
      // uninstalled specs, which stay auditable).
      app.get('/api/skills', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.listSkills(deps, request, reply));

      app.get('/api/skills/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.getSkill(deps, request, reply));

      app.get('/api/skills/:id/versions', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.listSkillVersions(deps, request, reply));

      // E2.1: register an explicit spec. The body is copied field by field so an
      // arbitrary payload cannot smuggle unknown keys into the persisted
      // catalogue; shape problems are reported by the validator, not guessed here.
      app.post('/api/skills', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.registerSkill(deps, request, reply));

      // E2.3: install / uninstall / deprecate one registered version. Every
      // action takes effect for team resolution immediately — no cached grant.
      app.post('/api/skills/:id/install', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.installSkill(deps, request, reply));

      app.post('/api/skills/:id/uninstall', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.uninstallSkill(deps, request, reply));

      app.post('/api/skills/:id/deprecate', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.deprecateSkill(deps, request, reply));

      // E2.3: hardening can only narrow. The registry refuses a claim that is not
      // already granted, so an over-broad request is a 400, not a silent grant.
      app.post('/api/skills/:id/harden', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.hardenSkill(deps, request, reply));

      // E2.4: map required skills onto providers. An ambiguous slot is reported
      // for the operator to choose; it is never resolved by picking at random.
      app.post('/api/skills/team', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.resolveSkillTeam(deps, request, reply));
    }

    if (deps.mentorshipLedger) {
      // E2.5: the auditable teaching path. Certification — not attendance — is
      // what registers a learner as a provider.
      app.get('/api/mentorships', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.listMentorships(deps, request, reply));

      app.post('/api/mentorships', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.grantMentorship(deps, request, reply));

      app.post('/api/mentorships/:id/lessons', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.teachMentorship(deps, request, reply));

      app.post('/api/mentorships/:id/assess', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.assessMentorship(deps, request, reply));

      app.post('/api/mentorships/:id/dismiss', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => skillsRoutes.dismissMentorship(deps, request, reply));
    }

    if (deps.connectorRegistry) {
      // E7: the connector face. Declarations are the minimum-privilege boundary,
      // so the operator can see what was declared, attempt the handshake and revoke
      // — but never read back the token a connector presents upstream.
      app.get('/api/connectors', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => connectorsRoutes.listConnectors(deps, request, reply));

      app.get('/api/connectors/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => connectorsRoutes.getConnector(deps, request, reply));

      // Declare takes the token in — that is the one place it is written, and the
      // response never echoes it.
      app.post('/api/connectors', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => connectorsRoutes.declareConnector(deps, request, reply));

      // Connect runs the MCP handshake. A connector that cannot be reached or
      // negotiated with is a bad gateway — the upstream failed, not the request.
      app.post('/api/connectors/:id/connect', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => connectorsRoutes.connectConnector(deps, request, reply));

      app.delete('/api/connectors/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => connectorsRoutes.revokeConnector(deps, request, reply));

      // Active work 47 §E-4: invoke a discovered tool. The registry already
      // bounds the call to the handshake capability list (narrowed by the
      // declaration's minimum-privilege boundary), so a tool the server never
      // advertised cannot be reached. An upstream failure is a bad gateway —
      // the connected system failed, not the request.
      app.post('/api/connectors/:id/tools/:name/call', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => connectorsRoutes.callConnectorTool(deps, request, reply));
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
      app.get('/api/audit', { preHandler: requireBearer }, auditRoutes.auditTrail);
    }

    if (deps.dataDomainStore && deps.domainGrants) {
      // E6.4: the data domains as the operator sees them — what is mounted and at
      // which tenant level, what is authorized across the personal/enterprise
      // edge, and whether one specific crossing would be allowed right now.

      app.get('/api/domains', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => dataDomainRoutes.listDomains(deps, request, reply));

      // Dry run: answer "would this be allowed" without touching dataDomain content,
      // so an operator can check a boundary before a task trips over it.
      app.get('/api/domains/access', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => dataDomainRoutes.probeDomainAccess(deps, request, reply));

      app.post('/api/domains/grants', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => dataDomainRoutes.issueDomainGrant(deps, request, reply));

      app.delete('/api/domains/grants/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => dataDomainRoutes.revokeDomainGrant(deps, request, reply));

      // deferred #17: explicit dataDomain boundary mutations. Before these, re-scoping
      // a tenant or tearing down a dataDomain had no executable path short of editing
      // runtime.json. disconnect removes a mount; retargetTenant re-scopes an
      // enterprise dataDomain's tenant with a compare-swap guard against stale "from".
      app.post('/api/dataDomains/:id/disconnect', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => dataDomainRoutes.disconnectDataDomain(deps, request, reply));

      app.post('/api/dataDomains/:id/retarget-tenant', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => dataDomainRoutes.retargetDataDomainTenant(deps, request, reply));
    }

    if (deps.dataDomainStore && deps.operatorGrantLedger) {
      // E3.5 / deferred #14: mint a single-use write credential for ONE enterprise
      // dataDomain. The runtime signs it and owns the nonce ledger, so a caller can
      // neither author its own authorization nor replay one it already spent -
      // which is what the shape-only check before this endpoint allowed.
      app.post('/api/dataDomain/write-grants', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => dataDomainRoutes.issueWriteGrant(deps, request, reply));
    }

    // deferred #33: issue a one-time, bounded execution delegation. The dispatch
    // gate that consumes it is wired when the peer credential-proxy interface is
    // ready; issuing, auditing and persisting spent nonces do not depend on it.
    // The signer is a required dependency of this face, so the route is always
    // mounted once the internal token is; its mounting condition is the token.
    app.post('/api/execution-delegations', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => dataDomainRoutes.createExecutionDelegation(deps, request, reply));

    // Self-host loop step 5: issue a bounded, signed delegation contract that a
    // watch derives one-time execute tickets from later, with nobody present.
    // The signer is a required dependency of this face and the route is bearer
    // protected, so only the operator can widen unattended authority.
    if (deps.delegationContracts) {
      app.post('/api/delegation-contracts', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => delegationRoutes.createDelegationContract(deps, request, reply));

      app.get('/api/delegation-contracts', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => delegationRoutes.listDelegationContracts(deps, request, reply));

      app.get('/api/delegation-contracts/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => delegationRoutes.getDelegationContract(deps, request, reply));

      app.delete('/api/delegation-contracts/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => delegationRoutes.revokeDelegationContract(deps, request, reply));
    }

    // Self-host loop, operator face for the trigger primitive: watches are
    // registered, listed and revoked over the bearer face, and the tick is a
    // caller-driven POST - the runtime holds no timers, so the cadence stays
    // with the operator's scheduler (design-self-host-loop §3.2).
    if (deps.watches) {
      app.post('/api/watches', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => watchesRoutes.registerWatch(deps, request, reply));

      app.get('/api/watches', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => watchesRoutes.listWatches(deps, request, reply));

      app.get('/api/watches/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => watchesRoutes.getWatch(deps, request, reply));

      app.delete('/api/watches/:id', { preHandler: requireBearer }, (request: FastifyRequest, reply: FastifyReply) => watchesRoutes.revokeWatch(deps, request, reply));
    }

    // The operator's scheduler calls this - cron curling it every interval is
    // the intended production rhythm, exactly like backup's external scheduler.
    // The route stays mounted whenever the registry exists and answers 503 when
    // the trigger was not assembled, so "routed" and "assembled" are
    // distinguishable from outside (the same probe the DAG face uses).
    if (deps.watches) {
      app.post('/api/watch-tick', { preHandler: requireServiceScope('zeus:watch:write') }, (request: FastifyRequest, reply: FastifyReply) => watchesRoutes.runWatchTick(deps, request, reply));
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
      app.get('/api/v1/org/tasks/:id/preflight', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        preflightTaskRoute(orgV1, request, reply));
      app.post('/api/v1/org/tasks/:id/preflight', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        preflightTaskRoute(orgV1, request, reply));
      app.patch('/api/v1/org/tasks/:id', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        updateTaskRoute(orgV1, request, reply));
      app.post('/api/v1/org/tasks/:id/dispatch', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        dispatchTaskRoute(orgV1, orgExecutor, request, reply, orgTaskWorker));
      app.post('/api/v1/org/tasks/:id/resume', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        resumeTaskRoute(orgV1, orgExecutor, request, reply, orgTaskWorker));
      app.post('/api/v1/org/tasks/:id/cancel', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        cancelTaskRoute(orgV1, request, reply));
      app.post('/api/v1/org/tasks/:id/review/accept', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        acceptTaskReviewRoute(orgV1, request, reply));
      app.post('/api/v1/org/tasks/:id/review/reject', { preHandler: requireServiceScope('zeus:org:write') }, (request: FastifyRequest, reply: FastifyReply) =>
        rejectTaskReviewRoute(orgV1, request, reply));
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

    // Phase-3 employee skill catalog: ids the profile validator accepts, so
    // the org console offers a picker instead of free-text skill ids.
    if (deps.skillCatalog) {
      const skillCatalog = deps.skillCatalog;
      app.get('/api/v1/org/skill-catalog', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listSkillCatalogRoute(skillCatalog, request, reply));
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
      // The Web supervisor: zeus's own console (monitor / oversight / org /
      // runtimes / catalog / memory / roster / audit / grants). It used to ship
      // as a loose file that only opened through `python -m http.server 5173
      // --directory web`, so the product had no address of its own and every
      // API call needed a CORS whitelist. Served from here it shares the
      // origin with the API — no whitelist, no second process.
      app.get('/supervisor', pageRoutes.supervisor);
      // The supervisor draws every colour from this file. Under the old setup
      // (`python -m http.server --directory web`) the page sat at
      // `/supervisor/index.html` and its `../zeus-tokens.css` resolved; served
      // from here the page is `/supervisor`, so the same relative link lands on
      // `/zeus-tokens.css` — which 404s. Missing it does not degrade gracefully:
      // every `var(--…)` becomes invalid and the console renders as unstyled
      // black-on-white, which reads as "the dark theme is gone".
      app.get('/zeus-tokens.css', pageRoutes.tokensCss);
      app.get('/board', pageRoutes.board);
      // The scheduled-prompt console: same credentials as the board, different
      // job — this is where a recurring prompt is authored, paused and fired.
      app.get('/scheduled', pageRoutes.scheduled);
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
        app.post('/api/v1/scheduled-prompts/:id/deliveries/cancel', { preHandler: requireServiceScope('zeus:scheduled:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          cancelQueuedScheduledEventDeliveriesRoute(scheduledDeps, request, reply));
        app.post('/api/v1/scheduled-prompts/:id/deliveries/:deliveryId/cancel', { preHandler: requireServiceScope('zeus:scheduled:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          cancelScheduledEventDeliveryRoute(scheduledDeps, request, reply));
        app.post('/api/v1/scheduled-prompts/parse', { preHandler: requireServiceScope('zeus:scheduled:write') }, (request: FastifyRequest, reply: FastifyReply) =>
          parseScheduledPromptTextRoute(scheduledDeps, request, reply));
      }
    }

    // T0-M9a: office chat windows (employee × runtime). Same bearer face and
    // scopes as the board; mounted when the chat store is assembled.
    if (chatDeps) {
      const chat = chatDeps;
      app.get('/api/v1/chat/employees', { preHandler: requireServiceScope('zeus:chat:read', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatEmployeesRoute(chat, request, reply));
      app.get('/api/v1/chat/skills', { preHandler: requireServiceScope('zeus:chat:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatSkillsRoute(chat, request, reply));
      // CHAT-TG-07: operator observability snapshot for chat V2 (no message bodies).
      app.get('/api/v1/chat/metrics', { preHandler: requireServiceScope('zeus:chat:read') }, (request: FastifyRequest, reply: FastifyReply) =>
        getChatMetricsRoute(chat, request, reply));
      app.post('/api/v1/chat/conversations', { preHandler: requireServiceScope('zeus:chat:write', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        createChatConversationRoute(chat, request, reply));
      app.get('/api/v1/chat/conversations', { preHandler: requireServiceScope('zeus:chat:read', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatConversationsRoute(chat, request, reply));
      app.get('/api/v1/chat/messages/search', { preHandler: requireServiceScope('zeus:chat:read', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        searchAllChatMessagesRoute(chat, request, reply));
      app.get('/api/v1/chat/conversations/:id', { preHandler: requireServiceScope('zeus:chat:read', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        getChatConversationRoute(chat, request, reply));
      app.get('/api/v1/chat/conversations/:id/messages', { preHandler: requireServiceScope('zeus:chat:read', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatMessagesRoute(chat, request, reply));
      // 6.17: in-conversation substring search (snippets only, newest-first).
      app.get('/api/v1/chat/conversations/:id/messages/search', { preHandler: requireServiceScope('zeus:chat:read', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        searchChatMessagesRoute(chat, request, reply));
      // 6.18: one conversation as a downloadable markdown file (full history).
      app.get('/api/v1/chat/conversations/:id/export', { preHandler: requireServiceScope('zeus:chat:read', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        exportChatConversationRoute(chat, request, reply));
      app.patch('/api/v1/chat/conversations/:id', { preHandler: requireServiceScope('zeus:chat:write', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        patchChatConversationRoute(chat, request, reply));
      // T0-M10a a5: delete an idle conversation (409 while a turn runs; the
      // private workspace is removed, a repo-bound directory is never touched).
      app.delete('/api/v1/chat/conversations/:id', { preHandler: requireServiceScope('zeus:chat:write', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        deleteChatConversationRoute(chat, request, reply));
      app.post('/api/v1/chat/conversations/:id/messages', { preHandler: requireServiceScope('zeus:chat:write', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        postChatMessageRoute(chat, request, reply));
      app.get('/api/v1/chat/conversations/:id/members', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        listChatTaskGroupMembersRoute(chat, request, reply));
      app.post('/api/v1/chat/conversations/:id/members', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        addChatTaskGroupMemberRoute(chat, request, reply));
      app.patch('/api/v1/chat/conversations/:id/members/:employeeId', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        updateChatTaskGroupMemberRoute(chat, request, reply));
      // CHAT-UP-04: side-effect-free Execution form preflight before creating an upgrade or task.
      app.post('/api/v1/chat/conversations/:id/execution-preflight', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        preflightChatExecutionRoute(chat, request, reply));
      // CHAT-UP-01: explicit structured upgrade request with source snapshot and idempotency.
      app.post('/api/v1/chat/conversations/:id/upgrades', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        createChatUpgradeRoute(chat, request, reply));
      // CHAT-UP-04: explicit owner confirmation creates an Org Task; owner cancel stays local.
      app.post('/api/v1/chat/conversations/:id/upgrades/:upgradeId/confirm', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        confirmChatExecutionUpgradeRoute(chat, request, reply));
      app.post('/api/v1/chat/conversations/:id/upgrades/:upgradeId/cancel', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        cancelChatExecutionUpgradeRoute(chat, request, reply));
      // CHAT-TG-03: explicit manual agent turn trigger, decoupled from sending a message.
      app.post('/api/v1/chat/conversations/:id/agent-turns', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        createChatAgentTurnRoute(chat, request, reply));
      app.post('/api/v1/chat/conversations/:id/read', { preHandler: requireChatPrincipal }, (request: FastifyRequest, reply: FastifyReply) =>
        markChatReadRoute(chat, request, reply));
      // T0-M10c: switch a conversation's workspace (idle only; repos from
      // ZEUS_WORKSPACE_ALLOWED_REPOS; new session generation + cleared grants).
      app.post('/api/v1/chat/conversations/:id/workspace', { preHandler: requireServiceScope('zeus:chat:write', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        switchChatWorkspaceRoute(chat, request, reply));
      // M10a a5 / M10c: answer a pending permission card on a running turn
      // (first answer wins; scope='session' records a session grant).
      app.post('/api/v1/chat/turns/:turnId/permissions/:permissionId/answer', { preHandler: requireServiceScope('zeus:chat:write', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        answerChatPermissionRoute(chat, request, reply));
      // M10b b1: stop a running turn (cancel_requested → pending permissions
      // cancelled → session/cancel → process-group kill after a grace period).
      app.post('/api/v1/chat/turns/:turnId/cancel', { preHandler: requireServiceScope('zeus:chat:write', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        cancelChatTurnRoute(chat, request, reply));
      // M10b b2: run a settled turn again (failed/cancelled/interrupted). The
      // turn keeps its question; the new attempt answers on a fresh agent row.
      app.post('/api/v1/chat/turns/:turnId/retry', { preHandler: requireServiceScope('zeus:chat:write', true) }, (request: FastifyRequest, reply: FastifyReply) =>
        retryChatTurnRoute(chat, request, reply));
      // M10a a4: SSE for one turn. A terminal turn is replayed inline (snapshot +
      // done/error) and never occupies a live-stream slot; a running turn holds
      // the socket open and counts against `liveSseStreams`. The raw socket is
      // hijacked so the CORS headers are re-applied by hand, matching the intent
      // events endpoint above.
      app.get('/api/v1/chat/turns/:turnId/events', { preHandler: requireServiceScope('zeus:chat:read', true) }, eventStreamRoutes.chatTurnEvents);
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

    // Apollo read helpers the live pages call unconditionally (board repo
    // picker, supervisor runtime list). They never touch the control-plane
    // stores, so they stay mounted while the dormant CRUD/DAG surface below is
    // switched off (serve wires it only with ZEUS_APOLLO_CONTROL=1).
    app.get('/api/v1/apollo/runtimes', { preHandler: requireServiceScope('zeus:org:read') }, (request: FastifyRequest, reply: FastifyReply) =>
      apolloControl.listApolloRuntimesRoute(request, reply));

    app.get('/api/v1/apollo/repos', { preHandler: requireServiceScope('zeus:board:read') }, (request: FastifyRequest, reply: FastifyReply) =>
      apolloControl.listApolloReposRoute(request, reply));

    // Apollo Roles / Teams / Profiles CRUD (P3-06: frozen, dormant by default in
    // serve). These are the HTTP consumers of the stores migrated from apollo's
    // storage-core; the stores stay authoritative when the face is mounted.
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
      const authRoutes = createAuthRoutes(deps, { hub });

      app.get('/auth/model-hub/login', authRoutes.login);

      app.get('/auth/model-hub/callback', authRoutes.callback);

      app.post('/auth/model-hub/logout', authRoutes.logout);

      // What the board page asks before it renders: who am I, and what do I
      // echo on writes. A bearer caller gets the identity too but no CSRF half,
      // because its credential is not a cookie.
      app.get('/api/auth/me', authRoutes.me);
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
export async function startServer(deps: HttpDeps, options: StartOptions = {}): Promise<FastifyInstance> {
  const app = await createHttpServer(deps);
  await app.listen({ host: options.host ?? DEFAULT_HTTP_HOST, port: options.port ?? DEFAULT_HTTP_PORT });
  return app;
}

// Public surface moved to route-support.ts / sse.ts (structural debt 6.2):
// re-exported here so existing importers of http/server.js stay unchanged.
export {
  classifyCatalogueError,
  classifyConnectorError,
  classifyRuntimeError,
  constantTimeEqual,
  isSafeMethod,
  mapCatalogueError,
  mapDataDomainQueryError,
  mapDiaryError,
  mapInboundFanOutState,
  mapRuntimeError,
  readCookie,
} from './route-support.js';
export {
  streamIntentProgress,
  type EventStreamSocket,
  type StreamIntentProgressOptions,
} from './sse.js';
