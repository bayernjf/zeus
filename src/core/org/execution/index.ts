/**
 * Tier0 M7 (T-M7-01) hardened execution contract public surface.
 */
export { runTask } from './runner.js';
export { TemplateOrgTaskExecutor } from './template-executor.js';
export type { TemplateOrgTaskExecutorOptions } from './template-executor.js';
export { ChatOrgTaskExecutor, buildChatOrgTaskPrompt, parseChatOrgTaskPayload } from './chat-executor.js';
export type {
  ChatOrgTaskExecutorOptions,
  ChatOrgTaskEmployeeLookup,
  ChatOrgTaskEmployeeProfile,
  ChatOrgTaskPayload,
  ChatOrgTaskPromptInput,
} from './chat-executor.js';
export { RoutingOrgTaskExecutor, RoutingToolInvoker } from './router.js';
export type {
  RoutingOrgTaskExecutorOptions,
  RoutingToolInvokerOptions,
} from './router.js';
export {
  InMemoryActionStore,
  type ActionResultStore,
  type ToolInvoker,
  type DecisionPort,
  type ExecutorContext,
  type ExecutionTarget,
  type OrgTaskExecutorV2,
  type ExecutorCompletion,
  type ExecutionProgress,
  type StoredProgress,
  type ExecutorDecisionRequest,
  type EffectResult,
  type TaskSettlement,
  type RunTaskParams,
  type Timing,
} from './contract.js';
export {
  ExecutorError,
  ToolDeniedError,
  ExecutorTimeoutError,
  CheckpointSuspension,
  type ExecutorErrorKind,
  type TaskFailureKind,
} from './errors.js';
export {
  DEFAULT_RETRY_POLICY,
  DEFAULT_TASK_DEADLINE_MS,
  MAX_ORG_TASK_DEADLINE_MS,
  resolveOrgTaskDeadlineMs,
  DEFAULT_MAX_DECISION_HOPS,
  backoffDelayMs,
  canRetry,
  deadlineExceeded,
  remainingBudgetMs,
  validateRetryPolicy,
  type RetryPolicy,
} from './backoff.js';
export {
  isToolGranted,
  assertToolGranted,
  grantedSubset,
} from './tool-guard.js';
export {
  GradeDeniedError,
  assertGradeScope,
  coverageCeil,
} from './grade-guard.js';
export {
  CredentialError,
  UnconfiguredSecretBackend,
  EnvSecretBackend,
  FileSecretBackend,
  ChainedSecretBackend,
  createLocalSecretBackend,
  defaultEnvName,
  resolveGrantedCredential,
  type CredentialRef,
  type ResolvedCredential,
  type SecretBackend,
  type EnvSecretBackendOptions,
  type FileSecretBackendOptions,
  type LocalSecretBackendOptions,
  type SecretFile,
} from './credentials.js';
