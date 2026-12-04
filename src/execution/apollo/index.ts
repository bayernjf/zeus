/**
 * Apollo execution module — zeus's local execution arm.
 *
 * Public surface. The RuntimeRegistry stays internal on purpose: consumers
 * reach it only through the ToolInvoker / OrgTaskExecutorV2 boundary so
 * tool-guard and grade-guard remain the single authorization path.
 */
export {
  ApolloToolInvoker,
  APOLLO_TOOL_PREFIX,
  APOLLO_PLAN_TOOL,
  APOLLO_PROBE_TOOL,
  apolloRunTool,
  runtimeIdFromTool,
  planApolloRun,
} from './invoker.js';
export type { ApolloPlan } from './invoker.js';
export { ApolloOrgTaskExecutor, isApolloTool } from './executor.js';
export type {
  ApolloTaskPayload,
  ApolloSpawn,
  ApolloSpawnResult,
  ApolloBudgetResolver,
  ApolloExecutorOptions,
} from './executor.js';
export { APOLLO_RUN_OUTPUT_LIMIT, APOLLO_RUN_COMMAND_LIMIT } from './executor.js';
export { requiredGradeForRun } from './authority.js';
export type { ApolloRunAuthority } from './authority.js';
export { SqliteApolloRunStore, evaluateBudget } from './store/run-evidence.js';
export type {
  ApolloRunStore,
  ApolloRunRecord,
  ApolloRunEventRecord,
  ApolloRunEventType,
  ApolloRunArtifacts,
  ApolloRunUsage,
  ApolloBudgetSpend,
  ApolloBudgetStatus,
} from './store/run-evidence.js';
export {
  taskRunStates,
  taskRunTransitions,
  taskRunFinalStates,
  createTaskRunActor,
  restoreTaskRunActor,
  type TaskRunState,
  type TaskRunContext,
  type TaskRunEvent,
  type TaskRunEventType,
  type TaskRunSnapshot,
  type TaskRunActor,
} from './workflow/index.js';
export { hostSpawn } from './host-spawn.js';
export { RuntimeRegistry, runtimeRegistry, getAgentAdapterStatus, getRuntimeAdapter } from './agent-runtime/runtime-registry.js';
export type {
  RuntimeAdapter,
  RuntimeCapabilities,
  AgentAdapterStatus,
} from './agent-runtime/runtime-registry.js';
