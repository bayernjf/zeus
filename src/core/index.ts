/**
 * 决策内核 zeus-core 公共出口。
 *
 * 纯决策内核（不依赖 Fastify / TUI / 文件系统运行态 / 网络外壳），可独立导出、
 * 被其他仓嵌入；HTTP/TUI 等外壳装配留在 src/app。
 *
 * T-M1-01：分级基础类型（Grade/Impact/Reversibility）。
 * T-M1-02：fan-out 编排（aggregate/arbitrate/replay/dag 等）与 handshake 签名链
 *          从 src/orchestrator、src/registry/signing 迁入；旧路径保留兼容重导出。
 */

// --- 决策分级基础类型（T-M1-01） ---
export type { Grade, Impact, Reversibility } from './types.js';

// --- 决策分级策略（T-M1-03/04） ---
export { gradeDecision, modeForGrade, GRADE_MODES } from './grading/grade.js';
export type { GradeMode } from './grading/grade.js';
export { parsePolicy, validatePolicy, loadPolicyFromJson, MemoryPolicyStore } from './grading/policy-loader.js';
export type { PolicyStore } from './grading/policy-loader.js';
export { DEFAULT_POLICY_V1 } from './grading/default-policy.js';
export { DECISION_ERROR_CODES, DecisionError, ValidationError, PolicyNotFoundError } from './grading/errors.js';
export type { DecisionErrorCode } from './grading/errors.js';
export type {
  PolicyRule,
  RuleMatch,
  AmountRange,
  DecisionPolicy,
  DecisionRequest,
  Amount,
  GradeDecision,
} from './grading/policy.js';

// --- 决策审计链式签名（T-M1-05，ADR-04） ---
export {
  AUDIT_GENESIS,
  AUDIT_ENTRY_KEYS,
  AUDIT_PAYLOAD_KEYS,
  DECISION_AUDIT_KINDS,
} from './audit/types.js';
export type {
  DecisionAuditKind,
  DecisionAuditPayload,
  DecisionAuditInput,
  DecisionAuditEntry,
} from './audit/types.js';
export {
  DecisionAuditChain,
  DecisionAuditValidationError,
  auditEntryHash,
  auditSigningText,
  validateAuditEntry,
  validateAuditPayload,
  verifyDecisionAuditChain,
} from './audit/audit-chain.js';
export type {
  AuditSealingDoc,
  AuditVerification,
  DecisionAuditChainSigner,
  DecisionAuditChainVerifier,
  DecisionAuditAppender,
} from './audit/audit-chain.js';
export {
  DecisionAuditCodecError,
  encodeAuditLine,
  encodeAuditJsonl,
  decodeAuditLine,
  decodeAuditJsonl,
} from './audit/jsonl.js';

// --- 决策服务（T-M1-06：分级生命周期 / SLA / 幂等） ---
export {
  DecisionService,
  DecisionRecordNotFoundError,
  validateDecisionRequest,
  filterAuditByDecision,
  MemoryDecisionStore,
  PREVIEW_CHARS,
  classifyHalt,
  previewContent,
  validateHaltRaiseRequest,
  validateHaltResolution,
  verdictForAction,
  actionResumesRun,
  parseDecisionBatch,
  MAX_DECISIONS_PER_CALL,
  buildReviewQueue,
  describeReviewQueue,
  REVIEW_QUEUE_DEFAULT_LIMIT,
  REVIEW_QUEUE_MAX_LIMIT,
} from './decision-service/index.js';
export type {
  DecisionServiceDeps,
  DecisionRecordStore,
  DecisionStatus,
  DecisionMode,
  ApprovalVerdict,
  DecisionOutcome,
  DecisionApprovalRecord,
  DecisionResult,
  DecisionRecord,
  ApprovalRequest,
  DecisionListFilter,
  DecisionKind,
  HaltKind,
  HaltAction,
  HaltInfo,
  HaltRaiseRequest,
  HaltResolution,
  ReviewQueueRow,
  ReviewQueuePage,
  ReviewQueueOptions,
} from './decision-service/index.js';

// --- handshake 签名链 v1（纯函数，Ed25519 + JCS 子集，仅依赖 node:crypto） ---
export {
  canonicalJson,
  canonicalDigest,
  digestCard,
  createAttestation,
  sealSnapshot,
  verifySignedSnapshot,
  attestationMatchesCard,
  publishRootKey,
  Ed25519MemorySigner,
  Ed25519Verifier,
} from './signing.js';
export type {
  RosterSigner,
  RosterVerifier,
  PublishedRootKey,
  Attestation,
  Seal,
  SignedRosterSnapshot,
  AttestationSource,
  SealOptions,
  VerifyResult,
} from './signing.js';

// --- E1 fan-out 决策内核（并行派发 / 合并 / 聚合 / 冲突 / 仲裁 / 回放） ---
export { Orchestrator, UnknownIntentError, IntentRequestConflictError } from './orchestrator/orchestrator.js';
export type { OrchestratorOptions, PushReceiveResult, OrchestratorSnapshot } from './orchestrator/orchestrator.js';
export { PlanFlow, PLANNER_TAG, extractPlanDraft } from './orchestrator/plan-flow.js';
export type { PlanFlowOptions, PlanFlowRequest, PlanFlowResult } from './orchestrator/plan-flow.js';
export { Semaphore, QueueFullError, type SlotRelease } from './orchestrator/semaphore.js';
export { mergeBranches } from './orchestrator/merge.js';
export { aggregate, extractPositions, extractStance } from './orchestrator/aggregate.js';
export { detectConflicts } from './orchestrator/conflict.js';
export { applyConflictResolution, recomputeResult, statusFromBranches } from './orchestrator/resolution.js';
export {
  replayDecision,
  replayDecisions,
  replaySnapshot,
  renderReplay,
  ReplayError,
} from './orchestrator/replay.js';
export type {
  DecisionReplay,
  ReplayStep,
  ReplayStepKind,
  ReplayParticipant,
} from './orchestrator/replay.js';
export { arbitrateConflict } from './orchestrator/arbitration.js';
export type { ArbitrateConflictInput } from './orchestrator/arbitration.js';
export { judgeDecision } from './orchestrator/judge.js';
export type { JudgeDecisionInput } from './orchestrator/judge.js';
export { ConcurrencyMetrics, percentile } from './orchestrator/metrics.js';
export type {
  MetricsSnapshot,
  ExecutorMetric,
  LatencyStats,
  BranchMetricEvent,
  BranchOutcomeKind,
  MetricsOptions,
} from './orchestrator/metrics.js';
export {
  validateDag,
  topologicalOrder,
  topologicalLayers,
  criticalPath,
  dependenciesSatisfied,
  DagValidationError,
} from './orchestrator/dag.js';
export type { DagNode, DagSpec, DagNodeState, DagState } from './orchestrator/dag.js';
export { DagRunner, DagIdInUseError } from './orchestrator/dag-runner.js';
export type { DagResult, DagNodeResult, DagRunnerOptions, ChainRecoveryOptions, ChainRecoveryAudit, DagNodeEvent } from './orchestrator/dag-runner.js';
export { interpolate, interpolateDeep, lookupPath, parsePath } from './orchestrator/interpolate.js';
export type { InterpolationScope } from './orchestrator/interpolate.js';
export { runReworkDags, firstArtifactData } from './orchestrator/rework-driver.js';
export { nextRunAfter } from './orchestrator/cron.js';
export {
  TriggerService,
  TriggerError,
  secretEqual,
  validateTriggerConfig,
  parseCsv,
  WEBHOOK_TIMESTAMP_WINDOW_MS,
  TRIGGER_TYPES,
} from './orchestrator/triggers.js';
export type {
  TriggerConfig,
  TriggerType,
  TriggerEventSource,
  TriggerBatch,
  TriggerDagDocument,
  TriggerDagStore,
  StartRunFn,
  TriggerServiceDeps,
} from './orchestrator/triggers.js';
export { enclosingClause, hitsWithContext, detectedTerms } from './orchestrator/prohibited.js';
export type { ProhibitedHit } from './orchestrator/prohibited.js';
export { ruleGate, collectUpstreamTerms } from './orchestrator/rule-gate.js';
export type { RuleGateOptions, RuleGateResult, RuleGateRule, RuleGateLocale } from './orchestrator/rule-gate.js';
export type { ReworkDriverOptions, ReworkDriverOutcome } from './orchestrator/rework-driver.js';
export {
  compileRework,
  reworkSubgraph,
  planReworkStep,
  runReworkLoop,
  ReworkCompileError,
  DEFAULT_REWORK_MAX_ATTEMPTS,
  DEFAULT_EXHAUSTED_POLICY,
} from './orchestrator/rework.js';
export type {
  ReworkEdge,
  ReworkOverlay,
  ReworkExhaustedPolicy,
  ReworkCompileIssue,
  ReworkCompileIssueCode,
  ReworkCompileResult,
  ReworkAudit,
  ReworkLoopOutcome,
  ReworkLoopOptions,
  ReworkObservation,
  ReworkStep,
} from './orchestrator/rework.js';
export { buildFailureInfo, buildDiagnosisPrompt, diagnoseRun } from './orchestrator/diagnose.js';
export type {
  FailureInfo,
  NodeFailure,
  DiagnosticEvent,
  DiagnosticNode,
  TextGenPort,
} from './orchestrator/diagnose.js';
export { selectCandidates, recoverChain, planRecovery, buildChainPlan } from './orchestrator/discovery.js';
export type { DispatchCandidate, DispatchMode, SelectionContext, ChainFailure, RecoveryAction, ChainStep, ChainPlan, RecoveryInstruction } from './orchestrator/discovery.js';
export type {
  FanOutRequest,
  FanOutResult,
  FanOutStatus,
  BranchOutcome,
  SourcedEvent,
  Position,
  AggregationRule,
  AggregatedDecision,
  Conflict,
  DispatchPort,
  TargetLookup,
  CancelBranchResult,
  OperatorResolution,
  BackendArbitration,
  JudgeReview,
} from './orchestrator/types.js';

// ── Org (Tier0 M2; M7 hardened executor) ─────────────────────────────────
export {
  OrgService,
  MemoryOrgStore,
  ORG_ERROR_CODES,
  OrgServiceError,
  TaskWorker,
  CronOrgScheduler,
  resolveOrgSchedulerIntervalMs,
  goalOccurrence,
  goalRunKey,
  GOAL_TEMPLATES,
  expandGoalSteps,
  goalTemplateById,
  listGoalTemplates,
  validateGoalTemplate,
} from './org/index.js';
export { RosterService, MemoryRosterStore, migrateOrgModelPhase2 } from './org/index.js';
// T-M7-02 agent-world adapter (first real ToolInvoker/executor).
export {
  AgentWorldClient,
  AgentWorldToolInvoker,
  AgentWorldOrgTaskExecutor,
  AGENT_WORLD_TOOLS,
  AGENT_WORLD_LOGIN_REF,
  createLocalSecretBackend,
} from './org/index.js';
// F1.3 agent-dev adapter (second real ToolInvoker/executor).
export {
  AgentDevClient,
  AgentDevToolInvoker,
  AgentDevOrgTaskExecutor,
  AGENT_DEV_TOOLS,
} from './org/index.js';
// P0 built-in goal-template executor + payload-routed composite arms.
export {
  TemplateOrgTaskExecutor,
  ChatOrgTaskExecutor,
  RoutingOrgTaskExecutor,
  RoutingToolInvoker,
  ExecutorError,
  MAX_ORG_TASK_DEADLINE_MS,
  resolveOrgTaskDeadlineMs,
} from './org/index.js';
export type {
  OrgServiceDeps,
  OrgTaskExecutor,
  OrgTaskExecutorV2,
  ExecutorContext,
  ToolInvoker,
  TaskSettlement,
  DispatchResult,
  OrgSnapshot,
  Json,
  ScaleTier,
  Organization,
  OrgTask,
  OrgTaskStatus,
  OrgTaskFailureKind,
  OrgTaskProgress,
  OrgTaskTransition,
  CreateOrganizationInput,
  CreateOrgTaskInput,
  PendingOrgTaskPatch,
  OrgTaskPreflightCheck,
  OrgTaskPreflightResult,
  OrgGoal,
  OrgGoalPeriod,
  OrgGoalStatus,
  OrgGoalSchedule,
  OrgGoalTaskTemplate,
  OrgGoalTemplate,
  OrgGoalTemplateStep,
  CreateOrgGoalInput,
  UpdateOrgGoalInput,
  TaskWorkerDeps,
  TemplateOrgTaskExecutorOptions,
  ChatOrgTaskExecutorOptions,
  ChatOrgTaskEmployeeLookup,
  ChatOrgTaskEmployeeProfile,
  ChatOrgTaskPayload,
  ChatOrgTaskPromptInput,
  RoutingOrgTaskExecutorOptions,
  RoutingToolInvokerOptions,
  RosterServiceDeps,
  RosterStore,
  Phase2MigrationDeps,
  Phase2MigrationResult,
  Team,
  Employee,
  EmployeeProfile,
  EmployeeType,
  EmployeeAuthority,
  EmployeeStatus,
  OrgAuthority,
  TeamAuthority,
  CreateEmployeeInput,
  UpdateEmployeeInput,
} from './org/index.js';

// Apollo execution module (local runtime arm). The RuntimeRegistry stays
// internal; consumers reach it only through the ToolInvoker / executor
// boundary so tool-guard and grade-guard remain the single auth path.
export {
  ApolloToolInvoker,
  ApolloOrgTaskExecutor,
  hostSpawn,
  APOLLO_TOOL_PREFIX,
  APOLLO_PLAN_TOOL,
  APOLLO_PROBE_TOOL,
  apolloRunTool,
  runtimeIdFromTool,
  planApolloRun,
  isApolloTool,
  SqliteApolloRunStore,
  SqliteApolloHandoffStore,
  evaluateBudget,
  SqliteKernelAuditStore,
  TaskLifecycleService,
  RoleStore,
  TeamStore,
  ProfileStore,
  roleTemplates,
  getRoleTemplate,
  isAgentExecutable,
  resolveRoleRuntime,
} from '../execution/apollo/index.js';
export type {
  ApolloTaskPayload,
  ApolloSpawn,
  ApolloSpawnResult,
  ApolloBudgetResolver,
  ApolloExecutorOptions,
  ApolloRunStore,
  ApolloRunRecord,
  ApolloRunEventRecord,
  ApolloRunEventType,
  ApolloRunArtifacts,
  ApolloRunUsage,
  ApolloBudgetSpend,
  ApolloBudgetStatus,
  AppendKernelAuditInput,
  KernelAuditActor,
  KernelAuditEvent,
  KernelAuditEventType,
  ListKernelAuditFilter,
  ApolloRunEvidenceStore,
  ApolloTaskBudgetStatus,
  ApolloKernelMetrics,
  ApolloTaskEvidenceExport,
  ApolloTaskPriority,
  ApolloProjectStatus,
  ApolloPipelineStepInput,
  ApolloPipelineStep,
  ApolloPipelineStepResult,
  ApolloPipelineStatus,
  ApolloPipelineSnapshot,
  ApolloTaskPipeline,
  ApolloTemplateIssue,
  ApolloTaskRecord,
  CreateApolloTaskInput,
  UpdateApolloTaskInput,
  TaskLifecycleDeps,
  CreateProfileInput,
  UpdateProfileInput,
  ProfileValidationResult,
  CreateRoleInput,
  UpdateRoleInput,
  CreateTeamInput,
  UpdateTeamInput,
  RoleTemplate,
  RoleRuntimeResolution,
} from '../execution/apollo/index.js';
