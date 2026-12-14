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
  EmployeeExecutionProfile,
  EmployeeProfileLookup,
} from './executor.js';
export { APOLLO_RUN_OUTPUT_LIMIT, APOLLO_RUN_COMMAND_LIMIT } from './executor.js';
export { requiredGradeForRun } from './authority.js';
export type { ApolloRunAuthority } from './authority.js';
export { SqliteApolloRunStore, evaluateBudget } from './store/run-evidence.js';
export { SqliteApolloHandoffStore } from './store/handoff-store.js';
export type { ApolloHandoffStore, ApolloRunHandoff } from './store/handoff-store.js';
export { SqliteKernelAuditStore } from './control-plane/audit-store.js';
export type {
  AppendKernelAuditInput,
  KernelAuditActor,
  KernelAuditEvent,
  KernelAuditEventType,
  ListKernelAuditFilter,
} from './control-plane/audit-store.js';
export { TaskLifecycleService } from './control-plane/task-lifecycle.js';
export type {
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
} from './control-plane/task-lifecycle.js';
export { RoleStore } from './store/roles-store.js';
export type { CreateRoleInput, UpdateRoleInput, RoleStoreChange } from './store/roles-store.js';
export { TeamStore } from './store/teams-store.js';
export type { CreateTeamInput, UpdateTeamInput, TeamRoleLookup, TeamStoreChange } from './store/teams-store.js';
export { ProfileStore } from './store/profiles-store.js';
export type { CreateProfileInput, UpdateProfileInput, ProfileValidationResult } from './store/profiles-store.js';
export {
  roleTemplates,
  getRoleTemplate,
  isAgentExecutable,
  resolveRoleRuntime,
} from './agent-runtime/index.js';
export type { RoleTemplate, RoleRuntimeResolution } from './agent-runtime/index.js';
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
