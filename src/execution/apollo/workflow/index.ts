/**
 * Apollo execution module — workflow surface.
 *
 * The kernel workflow models only the Task/Run lifecycle. apollo's 15-state
 * delivery machine belongs to the webapp-delivery product face and is not part
 * of this module.
 */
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
} from './task-run.js';
