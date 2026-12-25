/**
 * Apollo control plane — pipeline/DAG executor (P4-34).
 *
 * Owns the pipeline/DAG/team/parallel execution method group that lived inside
 * `TaskLifecycleService` (`task-lifecycle.ts`). The executor keeps its own
 * `TaskLifecycleDeps` and reaches back into the owning service through the
 * narrow `TaskLifecycleHost` surface (task projection, run storage and run
 * accept/reject). Bodies are verbatim from the service; only
 * `this.<host method>` calls are rewritten to `this.host.<...>`. The
 * `recordAudit` / `nextRunSeq` private helpers are duplicated here because the
 * service keeps its own copies for the run accept/reject/handoff paths.
 */
import { existsSync } from 'node:fs';
import type { OrgTask } from '../../../core/org/types.js';
import type { KernelAuditEvent, KernelAuditEventType } from './audit-store.js';
import { commitWorktree, mergeWorktreeCommits, pinRunCommit, readGitHead, resetWorktree } from './worktree-git.js';
import { orderTeamRoles } from '../agent-runtime/teams.js';
import { expandPipelineTemplate, type PipelineTemplateSnapshot } from './pipeline-template.js';
import type {
  ApolloDagConflict,
  ApolloCoordinatorStepSummary,
  ApolloCoordinatorSummary,
  ApolloParallelConflict,
  ApolloParallelLaneResult,
  ApolloParallelTeamResult,
  ApolloPipelineStep,
  ApolloPipelineStepInput,
  ApolloPipelineStepResult,
  ApolloTaskPipeline,
  ApolloTaskRecord,
  ApolloTeamPipelinePlan,
  TaskLifecycleDeps,
} from './task-lifecycle-model.js';
import type { ApolloRunRecord } from '../store/run-evidence.js';
import { asRecord, capturePipelineOutput, parsePayload, stringOrNull, toTaskRecord } from './task-lifecycle-model.js';

/** Task projection the executor reads back through the host. */
export type TaskView = ApolloTaskRecord;

/** Narrow public `TaskLifecycleService` surface the executor delegates back to. */
export interface TaskLifecycleHost {
  getTask(id: string): TaskView | null;
  provisionTask(id: string): TaskView;
  listRuns(taskId: string): ApolloRunRecord[];
  acceptRun(runId: string, files?: readonly string[]): { run: ApolloRunRecord; task: TaskView };
  rejectRun(runId: string, options?: { resetTo?: string; note?: string }): { run: ApolloRunRecord; task: TaskView };
  normalizePipeline(input: { steps: ApolloPipelineStepInput[]; executionMode?: 'serial' | 'dag'; maxConcurrency?: number } | undefined): Promise<ApolloTaskPipeline | null>;
}

export class TaskLifecycleExecutor {
  constructor(
    private readonly deps: TaskLifecycleDeps,
    private readonly host: TaskLifecycleHost,
  ) {}

  /**
   * Execute a serial pipeline on the task's own worktree. Each step is a real
   * org claim → run → review cycle: the executor writes evidence under a
   * step-scoped run id, the service commits the step (accept), and the same
   * task continues from the new HEAD. The final step settles the task.
   */
  async executeTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const task = this.host.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    if (!task.pipeline || task.pipeline.steps.length === 0) {
      throw new Error(`task ${taskId} has no pipeline configured`);
    }
    if (task.pipeline.status !== 'idle') {
      throw new Error(`task ${taskId} pipeline is ${task.pipeline.status}; only an idle pipeline can start`);
    }
    if (task.status !== 'pending') {
      throw new Error(`task ${taskId} is ${task.status}; a pipeline starts from pending only`);
    }
    if (!task.workspacePath) this.host.provisionTask(taskId);
    const startedAt = new Date().toISOString();
    const pipeline: ApolloTaskPipeline = {
      ...task.pipeline,
      results: [],
      status: 'running',
      executionMode: 'serial',
      maxConcurrency: 1,
      startedAt,
    };
    this.savePipeline(taskId, pipeline);
    return this.runSerialPipeline(taskId, 0);
  }


  /**
   * Retry a failed serial pipeline from its first failed step. Completed
   * prefix results are preserved, their commits are pinned, and the worktree is
   * reset to the last prefix commit (or the task base when the first step
   * failed). Only serial retry is migrated; DAG retry is still open.
   */
  async retryTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const task = this.host.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    const pipeline = task.pipeline;
    if (!pipeline || pipeline.steps.length === 0) throw new Error(`task ${taskId} has no pipeline configured`);
    if (task.status === 'cancelled') throw new Error(`task ${taskId} is cancelled and cannot retry its pipeline`);
    if (pipeline.executionMode === 'dag') throw new Error(`task ${taskId} DAG retry is not migrated yet; only serial retry is supported`);
    if (pipeline.status !== 'failed') {
      throw new Error(`task ${taskId} pipeline is ${pipeline.status} and cannot be retried; only a failed pipeline can be retried`);
    }
    const index = pipeline.steps.findIndex(step => (
      pipeline.results.find(result => result.stepId === step.id)?.status === 'failed'
    ));
    if (index < 0) throw new Error(`task ${taskId} pipeline cannot be retried because it has no failed step`);
    const prefix: ApolloPipelineStepResult[] = [];
    for (const step of pipeline.steps.slice(0, index)) {
      const result = pipeline.results.find(candidate => candidate.stepId === step.id);
      if (result?.status !== 'completed' || !result.commitSha) {
        throw new Error(`pipeline step ${step.id} has no committed result to preserve before retry`);
      }
      prefix.push(result);
    }
    const orgTask = this.deps.org.getTask(taskId);
    const repo = task.repo ?? orgTask.workspaceBaseRepo;
    if (!repo) throw new Error(`task ${taskId} has no base repo for retry`);
    for (const result of prefix) {
      pinRunCommit(repo, result.runId ?? result.stepId, result.commitSha!);
    }
    const baseCommit = prefix.at(-1)?.commitSha ?? pipeline.baseCommit ?? task.baseCommit ?? task.baseRef ?? 'HEAD';
    this.deps.org.retryTask(taskId);
    if (!task.workspacePath || !existsSync(task.workspacePath)) this.host.provisionTask(taskId);
    const live = this.host.getTask(taskId)!;
    if (!live.workspacePath) throw new Error(`task ${taskId} has no worktree after retry reopen`);
    resetWorktree(live.workspacePath, baseCommit);
    const { completedAt: _completedAt, ...pipelineRest } = pipeline;
    const retried: ApolloTaskPipeline = {
      ...pipelineRest,
      results: prefix,
      status: 'running',
      executionMode: 'serial',
      maxConcurrency: 1,
    };
    this.savePipeline(taskId, retried);
    this.recordAudit('pipeline.retried', this.deps.org.getTask(taskId)!, {
      stepId: pipeline.steps[index]?.id ?? null,
      preserved: prefix.length,
    });
    return this.runSerialPipeline(taskId, index);
  }


  /**
   * Rerun a completed pipeline from step 0. Previous step commits are pinned
   * before the worktree/base reset, and the old results are kept under
   * `previousRun` for audit. A serial pipeline reruns serially; a DAG reruns
   * as a DAG from a fresh base commit.
   */
  async rerunTaskPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const task = this.host.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    const pipeline = task.pipeline;
    if (!pipeline || pipeline.steps.length === 0) throw new Error(`task ${taskId} has no pipeline configured`);
    if (task.status === 'cancelled') throw new Error(`task ${taskId} is cancelled and cannot rerun its pipeline`);
    if (pipeline.status !== 'completed') {
      throw new Error(`task ${taskId} pipeline is ${pipeline.status} and cannot be rerun; only a completed pipeline can be rerun`);
    }
    const orgTask = this.deps.org.getTask(taskId);
    const repo = task.repo ?? orgTask.workspaceBaseRepo;
    if (!repo) throw new Error(`task ${taskId} has no base repo for rerun`);
    for (const result of pipeline.results) {
      if (result.commitSha) pinRunCommit(repo, result.runId ?? result.stepId, result.commitSha);
    }
    const base = pipeline.baseCommit ?? task.baseCommit ?? task.baseRef ?? 'HEAD';
    this.deps.org.reopenTask(taskId);
    if (!task.workspacePath || !existsSync(task.workspacePath)) this.host.provisionTask(taskId);
    const live = this.host.getTask(taskId)!;
    if (!live.workspacePath) throw new Error(`task ${taskId} has no worktree after rerun reopen`);
    resetWorktree(live.workspacePath, base);
    const rerunAt = new Date().toISOString();
    const { completedAt: _previousCompletedAt, ...pipelineRest } = pipeline;
    const restarted: ApolloTaskPipeline = {
      ...pipelineRest,
      results: [],
      status: 'running',
      startedAt: rerunAt,
      executionMode: pipeline.executionMode ?? 'serial',
      maxConcurrency: pipeline.maxConcurrency ?? 1,
      previousRun: {
        results: pipeline.results,
        status: pipeline.status,
        ...(pipeline.startedAt ? { startedAt: pipeline.startedAt } : {}),
        ...(pipeline.completedAt ? { completedAt: pipeline.completedAt } : {}),
        rerunAt,
      },
    };
    this.savePipeline(taskId, restarted);
    this.recordAudit('pipeline.rerun', this.deps.org.getTask(taskId)!, {
      steps: pipeline.steps.length,
      previousResults: pipeline.results.length,
    });
    if (restarted.executionMode === 'dag') {
      const head = readGitHead(live.workspacePath);
      if (!head) throw new Error(`task ${taskId} has no worktree HEAD to rerun the DAG from`);
      this.savePipeline(taskId, { ...restarted, baseCommit: head });
      return this.runDagPipeline(taskId);
    }
    return this.runSerialPipeline(taskId, 0);
  }


  /**
   * Execute the same pipeline as a dependency DAG. B04 scope: dependency order,
   * merge bases for joins and merge-commit evidence, but concurrency is fixed
   * at 1 until B05 parallel lanes lands. Each step gets its own reset/merge
   * cycle on the task worktree; commits stay reachable in the repo.
   */
  async executeTaskPipelineDag(
    taskId: string,
    options: { maxConcurrency?: number } = {},
  ): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const maxConcurrency = Math.min(Math.max(options.maxConcurrency ?? 1, 1), 8);
    const task = this.host.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    if (!task.pipeline || task.pipeline.steps.length === 0) {
      throw new Error(`task ${taskId} has no pipeline configured`);
    }
    if (task.pipeline.status !== 'idle') {
      throw new Error(`task ${taskId} pipeline is ${task.pipeline.status}; only an idle pipeline can start`);
    }
    if (task.status !== 'pending') {
      throw new Error(`task ${taskId} is ${task.status}; a pipeline starts from pending only`);
    }
    if (!task.workspacePath) this.host.provisionTask(taskId);
    const live = this.host.getTask(taskId)!;
    const baseCommit = live.workspacePath ? readGitHead(live.workspacePath) : null;
    if (!baseCommit) throw new Error(`task ${taskId} has no worktree HEAD to branch the DAG from`);
    const pipeline: ApolloTaskPipeline = {
      ...live.pipeline!,
      results: [],
      status: 'running',
      executionMode: 'dag',
      maxConcurrency,
      baseCommit,
      startedAt: new Date().toISOString(),
    };
    this.savePipeline(taskId, pipeline);
    return this.runDagPipeline(taskId);
  }


  /**
   * Approve the step parked at `awaiting_approval`: commit it, continue the
   * same task, and resume the remaining steps. The final step settles the task.
   */
  async approvePipelineStep(taskId: string): Promise<ApolloTaskPipeline> {
    const task = this.host.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    const pipeline = task.pipeline;
    if (!pipeline) throw new Error(`task ${taskId} has no pipeline configured`);
    if (pipeline.status !== 'awaiting_approval') {
      throw new Error(`task ${taskId} pipeline is ${pipeline.status}; nothing is awaiting approval`);
    }
    const awaiting = [...pipeline.results].reverse().find(result => result.status === 'awaiting_approval');
    if (!awaiting?.runId) throw new Error(`task ${taskId} has no step awaiting approval`);
    const index = pipeline.steps.findIndex(step => step.id === awaiting.stepId);
    if (index < 0) throw new Error(`pipeline step ${awaiting.stepId} was not found`);
    const step = pipeline.steps[index]!;
    const dag = pipeline.executionMode === 'dag';
    const final = !dag && index === pipeline.steps.length - 1;
    const accepted = this.acceptPipelineStep(taskId, awaiting.runId, final);
    const completed = this.withStepResult(pipeline, {
      stepId: step.id,
      status: 'completed',
      runId: awaiting.runId,
      commitSha: accepted.commitSha,
      changedFiles: accepted.changedFiles,
      ...(awaiting.output !== undefined ? { output: awaiting.output } : {}),
      ...(awaiting.outputTruncated ? { outputTruncated: true as const } : {}),
      ...(awaiting.startedAt ? { startedAt: awaiting.startedAt } : {}),
      completedAt: new Date().toISOString(),
    });
    const resumed: ApolloTaskPipeline = {
      ...completed,
      status: final ? 'completed' : 'running',
      ...(final ? { completedAt: new Date().toISOString() } : {}),
    };
    this.savePipeline(taskId, resumed);
    this.deps.audit.append({
      type: 'pipeline.step.approved',
      taskId,
      teamId: task.teamId,
      data: { stepId: step.id, runId: awaiting.runId, commitSha: accepted.commitSha },
    });
    if (final) return resumed;
    if (dag) return this.runDagPipeline(taskId);
    return this.runSerialPipeline(taskId, index + 1);
  }


  /** Reject the awaiting step, reset its worktree and fail the task/pipeline. */
  async rejectPipelineStep(taskId: string): Promise<ApolloTaskPipeline> {
    const task = this.host.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    const pipeline = task.pipeline;
    if (!pipeline) throw new Error(`task ${taskId} has no pipeline configured`);
    if (pipeline.status !== 'awaiting_approval') {
      throw new Error(`task ${taskId} pipeline is ${pipeline.status}; nothing is awaiting approval`);
    }
    const awaiting = [...pipeline.results].reverse().find(result => result.status === 'awaiting_approval');
    if (!awaiting?.runId) throw new Error(`task ${taskId} has no step awaiting approval`);
    this.host.rejectRun(awaiting.runId, { note: 'pipeline step rejected' });
    const failedAt = new Date().toISOString();
    const failed = this.withStepResult(pipeline, {
      stepId: awaiting.stepId,
      status: 'failed',
      runId: awaiting.runId,
      error: 'Rejected by operator.',
      ...(awaiting.startedAt ? { startedAt: awaiting.startedAt } : {}),
      completedAt: failedAt,
    });
    const results = failed.results.map(result => (
      result.status === 'completed' ? result : { ...result, status: 'failed' as const, error: `Pipeline stopped after step ${awaiting.stepId} was rejected.`, completedAt: failedAt }
    ));
    const stopped: ApolloTaskPipeline = { ...failed, results, status: 'failed', completedAt: failedAt };
    this.savePipeline(taskId, stopped);
    this.deps.org.failTask(taskId, `pipeline step ${awaiting.stepId} rejected`);
    this.deps.audit.append({
      type: 'pipeline.step.rejected',
      taskId,
      teamId: task.teamId,
      data: { stepId: awaiting.stepId, runId: awaiting.runId },
    });
    return stopped;
  }


  private async runSerialPipeline(taskId: string, startIndex: number): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    let task = this.host.getTask(taskId);
    if (!task?.pipeline) throw new Error(`task ${taskId} has no pipeline configured`);
    let pipeline = task.pipeline;
    for (let index = startIndex; index < pipeline.steps.length; index += 1) {
      if (task.status === 'cancelled') {
        pipeline = { ...pipeline, status: 'cancelled', completedAt: new Date().toISOString() };
        this.savePipeline(taskId, pipeline);
        return pipeline;
      }
      const step = pipeline.steps[index]!;
      const startedAt = new Date().toISOString();
      pipeline = this.withStepResult(pipeline, { stepId: step.id, status: 'running', startedAt });
      this.savePipeline(taskId, pipeline);
      let runId: string | undefined;
      try {
        const runtimeId = await this.resolveStepRuntime(step);
        const instruction = this.pipelineStepInstruction(pipeline, step, pipeline.steps[index - 1]?.id);
        this.deps.org.updateTaskPayload(taskId, {
          runtimeId,
          instruction,
          roleId: step.roleId ?? null,
          pipelineStepId: step.id,
        });
        const claimed = this.deps.org.claim(taskId);
        if (claimed.status !== 'running') {
          throw new Error(`pipeline step ${step.id} could not claim the task (status=${claimed.status})`);
        }
        await this.deps.org.runClaimed(taskId, this.deps.executor);
        task = this.host.getTask(taskId)!;
        if (task.status !== 'review') {
          throw new Error(`pipeline step ${step.id} ended ${task.status}, expected review`);
        }
        const run = this.findStepRun(taskId, step.id);
        if (!run) throw new Error(`pipeline step ${step.id} produced no run evidence`);
        runId = run.id;
        const captured = capturePipelineOutput(run.artifacts.output);
        if (index > 0 && this.deps.handoffs) {
          const previous = pipeline.results.find(result => result.stepId === pipeline.steps[index - 1]?.id);
          if (previous?.runId && previous.commitSha) {
            this.deps.handoffs.recordHandoff({
              taskId,
              teamId: task.teamId,
              fromStepId: previous.stepId,
              toStepId: step.id,
              fromRunId: previous.runId,
              toRunId: run.id,
              fromRoleId: pipeline.steps[index - 1]?.roleId ?? null,
              toRoleId: step.roleId ?? null,
              fromCommitSha: previous.commitSha,
              artifacts: captured.output ? [captured.output] : [],
            });
          }
        }
        if (step.requiresApproval) {
          pipeline = this.withStepResult(
            { ...pipeline, status: 'awaiting_approval' },
            {
              stepId: step.id,
              status: 'awaiting_approval',
              runId,
              ...captured,
              startedAt,
              completedAt: new Date().toISOString(),
            },
          );
          this.savePipeline(taskId, pipeline);
          return pipeline;
        }
        const final = index === pipeline.steps.length - 1;
        const accepted = this.acceptPipelineStep(taskId, run.id, final);
        pipeline = this.withStepResult(
          { ...pipeline, ...(final ? { status: 'completed' as const, completedAt: new Date().toISOString() } : {}) },
          {
            stepId: step.id,
            status: 'completed',
            runId,
            commitSha: accepted.commitSha,
            changedFiles: accepted.changedFiles,
            ...captured,
            startedAt,
            completedAt: new Date().toISOString(),
          },
        );
        this.savePipeline(taskId, pipeline);
        if (final) return pipeline;
        task = this.host.getTask(taskId)!;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        pipeline = this.withStepResult(
          { ...pipeline, status: 'failed', completedAt: new Date().toISOString() },
          {
            stepId: step.id,
            status: 'failed',
            ...(runId ? { runId } : {}),
            error: message,
            startedAt,
            completedAt: new Date().toISOString(),
          },
        );
        this.savePipeline(taskId, pipeline);
        if (task.status === 'review' || task.status === 'pending') {
          this.deps.org.failTask(taskId, `pipeline step ${step.id} failed: ${message}`);
        }
        return pipeline;
      }
    }
    pipeline = { ...pipeline, status: 'completed', completedAt: new Date().toISOString() };
    this.savePipeline(taskId, pipeline);
    return pipeline;
  }


  private async runDagPipeline(taskId: string): Promise<ApolloTaskPipeline> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    let task = this.host.getTask(taskId);
    if (!task?.pipeline) throw new Error(`task ${taskId} has no pipeline configured`);
    let pipeline = task.pipeline;
    if (!pipeline.baseCommit) throw new Error(`task ${taskId} DAG has no base commit`);
    const results = new Map<string, ApolloPipelineStepResult>();
    for (const result of pipeline.results) results.set(result.stepId, result);
    const pending = new Set(
      pipeline.steps
        .filter(step => results.get(step.id)?.status !== 'completed')
        .map(step => step.id),
    );

    while (pending.size > 0) {
      task = this.host.getTask(taskId)!;
      if (task.status === 'cancelled') {
        const at = new Date().toISOString();
        for (const step of pipeline.steps) {
          if (!pending.has(step.id)) continue;
          results.set(step.id, { stepId: step.id, status: 'cancelled', error: 'Task was cancelled.', completedAt: at });
          pending.delete(step.id);
        }
        pipeline = { ...pipeline, results: this.orderPipelineResults(pipeline, results), status: 'cancelled', completedAt: at };
        this.savePipeline(taskId, pipeline);
        return pipeline;
      }

      for (const step of pipeline.steps) {
        if (!pending.has(step.id)) continue;
        const blocked = this.pipelineDependencies(pipeline, step)
          .map(id => results.get(id))
          .find(result => result && result.status !== 'completed');
        if (blocked) {
          results.set(step.id, {
            stepId: step.id,
            status: 'skipped',
            error: `Dependency ${blocked.stepId} did not complete.`,
            completedAt: new Date().toISOString(),
          });
          pending.delete(step.id);
        }
      }
      if (pending.size === 0) break;

      const ready = pipeline.steps.filter(step => (
        pending.has(step.id) &&
        this.pipelineDependencies(pipeline, step).every(id => results.get(id)?.status === 'completed')
      ));
      if (ready.length === 0) {
        const at = new Date().toISOString();
        for (const step of pipeline.steps) {
          if (!pending.has(step.id)) continue;
          results.set(step.id, { stepId: step.id, status: 'skipped', error: 'Dependencies were not met.', completedAt: at });
          pending.delete(step.id);
        }
        break;
      }

      if ((pipeline.maxConcurrency ?? 1) > 1) {
        const batch = ready.filter(candidate => !candidate.requiresApproval).slice(0, pipeline.maxConcurrency ?? 1);
        if (batch.length > 0) {
          for (const laneStep of batch) pending.delete(laneStep.id);
          const outcomes = await Promise.all(
            batch.map(laneStep => this.runDagStepAsLane(taskId, laneStep, pipeline, results)),
          );
          for (const outcome of outcomes) results.set(outcome.result.stepId, outcome.result);
          const paused = outcomes.find(outcome => outcome.paused);
          const stopped = outcomes.find(outcome => outcome.result.status !== 'completed');
          pipeline = {
            ...pipeline,
            results: this.orderPipelineResults(pipeline, results),
            status: paused ? 'awaiting_approval' : stopped ? 'failed' : 'running',
            conflicts: this.pipelineConflicts(results),
          };
          this.savePipeline(taskId, pipeline);
          if (paused) return pipeline;
          if (stopped) {
            const at = new Date().toISOString();
            const cancelled = stopped.result.status === 'cancelled' || this.host.getTask(taskId)?.status === 'cancelled';
            for (const pendingStep of pipeline.steps) {
              if (!pending.has(pendingStep.id)) continue;
              results.set(pendingStep.id, {
                stepId: pendingStep.id,
                status: cancelled ? 'cancelled' : 'skipped',
                error: cancelled
                  ? 'Task was cancelled.'
                  : `Pipeline stopped after step ${stopped.result.stepId} failed.`,
                completedAt: at,
              });
              pending.delete(pendingStep.id);
            }
            const finishedBatch: ApolloTaskPipeline = {
              ...pipeline,
              results: this.orderPipelineResults(pipeline, results),
              status: cancelled ? 'cancelled' : 'failed',
              conflicts: this.pipelineConflicts(results),
              completedAt: at,
            };
            this.savePipeline(taskId, finishedBatch);
            if (!cancelled) {
              const latest = this.host.getTask(taskId)!;
              if (latest.status === 'pending' || latest.status === 'review') {
                this.deps.org.failTask(taskId, `DAG step ${stopped.result.stepId} failed: ${stopped.result.error ?? 'unknown error'}`);
              }
            }
            return finishedBatch;
          }
          pipeline = { ...pipeline, status: 'running' };
          this.savePipeline(taskId, pipeline);
          continue;
        }
      }

      const approval = ready.find(step => step.requiresApproval);
      const step = approval ?? ready[0]!;
      pending.delete(step.id);
      const outcome = await this.runDagStep(taskId, step, pipeline, results);
      results.set(step.id, outcome.result);
      pipeline = {
        ...pipeline,
        results: this.orderPipelineResults(pipeline, results),
        status: outcome.paused ? 'awaiting_approval' : 'running',
        conflicts: this.pipelineConflicts(results),
      };
      this.savePipeline(taskId, pipeline);
      if (outcome.paused) return pipeline;

      if (outcome.result.status !== 'completed') {
        const at = new Date().toISOString();
        for (const pendingStep of pipeline.steps) {
          if (!pending.has(pendingStep.id)) continue;
          results.set(pendingStep.id, {
            stepId: pendingStep.id,
            status: 'skipped',
            error: `Pipeline stopped after step ${step.id} failed.`,
            completedAt: at,
          });
          pending.delete(pendingStep.id);
        }
        const failed: ApolloTaskPipeline = {
          ...pipeline,
          results: this.orderPipelineResults(pipeline, results),
          status: 'failed',
          conflicts: this.pipelineConflicts(results),
          completedAt: at,
        };
        this.savePipeline(taskId, failed);
        const latest = this.host.getTask(taskId)!;
        if (latest.status === 'pending' || latest.status === 'review') {
          this.deps.org.failTask(taskId, `DAG step ${step.id} failed: ${outcome.result.error ?? 'unknown error'}`);
        }
        return failed;
      }
      pipeline = { ...pipeline, status: 'running' };
      this.savePipeline(taskId, pipeline);
    }

    const allCompleted = pipeline.steps.every(step => results.get(step.id)?.status === 'completed');
    const finished: ApolloTaskPipeline = {
      ...pipeline,
      results: this.orderPipelineResults(pipeline, results),
      status: allCompleted ? 'completed' : 'failed',
      conflicts: this.pipelineConflicts(results),
      completedAt: new Date().toISOString(),
    };
    this.savePipeline(taskId, finished);
    const latest = this.host.getTask(taskId)!;
    if (allCompleted) {
      if (latest.status === 'pending') this.deps.org.submitTaskReview(taskId, 'DAG pipeline completed');
    } else if (latest.status === 'pending' || latest.status === 'review') {
      this.deps.org.failTask(taskId, 'DAG pipeline has unfinished steps');
    }
    return finished;
  }


  private async runDagStep(
    taskId: string,
    step: ApolloPipelineStep,
    pipeline: ApolloTaskPipeline,
    results: Map<string, ApolloPipelineStepResult>,
  ): Promise<{ result: ApolloPipelineStepResult; paused: boolean }> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const startedAt = new Date().toISOString();
    const dependencies = this.pipelineDependencies(pipeline, step);
    const dependencyResults = dependencies
      .map(id => results.get(id))
      .filter((result): result is ApolloPipelineStepResult => Boolean(result));
    const dependencyCommits = dependencyResults.map(result => result.commitSha ?? null);
    if (dependencies.length > 0 && (dependencyCommits.length !== dependencies.length || dependencyCommits.some(commit => !commit))) {
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'skipped',
          error: 'A dependency produced no commit.',
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    }
    const branchFrom = dependencyCommits.length > 0
      ? dependencyCommits[dependencyCommits.length - 1]!
      : pipeline.baseCommit!;
    const task = this.host.getTask(taskId);
    if (!task?.workspacePath) throw new Error(`task ${taskId} has no worktree for DAG step ${step.id}`);
    let mergeCommitSha: string | undefined;
    try {
      resetWorktree(task.workspacePath, branchFrom);
      if (dependencyCommits.length > 1) {
        const before = readGitHead(task.workspacePath);
        const merged = mergeWorktreeCommits(task.workspacePath, dependencyCommits.slice(0, -1) as string[]);
        if (merged && merged !== before) mergeCommitSha = merged;
      }
      const runtimeId = await this.resolveStepRuntime(step);
      const instruction = this.pipelineStepInstruction(pipeline, step, dependencies[dependencies.length - 1]);
      this.deps.org.updateTaskPayload(taskId, {
        runtimeId,
        instruction,
        roleId: step.roleId ?? null,
        pipelineStepId: step.id,
      });
      const claimed = this.deps.org.claim(taskId);
      if (claimed.status !== 'running') {
        throw new Error(`DAG step ${step.id} could not claim the task (status=${claimed.status})`);
      }
      await this.deps.org.runClaimed(taskId, this.deps.executor);
      const live = this.host.getTask(taskId)!;
      if (live.status !== 'review') {
        throw new Error(`DAG step ${step.id} ended ${live.status}, expected review`);
      }
      const run = this.findStepRun(taskId, step.id);
      if (!run) throw new Error(`DAG step ${step.id} produced no run evidence`);
      const captured = capturePipelineOutput(run.artifacts.output);
      if (this.deps.handoffs) {
        for (const dependency of dependencyResults) {
          if (!dependency.runId || !dependency.commitSha) continue;
          const fromStep = pipeline.steps.find(candidate => candidate.id === dependency.stepId);
          this.deps.handoffs.recordHandoff({
            taskId,
            teamId: task.teamId,
            fromStepId: dependency.stepId,
            toStepId: step.id,
            fromRunId: dependency.runId,
            toRunId: run.id,
            fromRoleId: fromStep?.roleId ?? null,
            toRoleId: step.roleId ?? null,
            fromCommitSha: dependency.commitSha,
            artifacts: captured.output ? [captured.output] : [],
          });
        }
      }
      if (step.requiresApproval) {
        return {
          paused: true,
          result: {
            stepId: step.id,
            status: 'awaiting_approval',
            runId: run.id,
            ...(mergeCommitSha ? { mergeCommitSha } : {}),
            ...captured,
            startedAt,
            completedAt: new Date().toISOString(),
          },
        };
      }
      const accepted = this.acceptPipelineStep(taskId, run.id, false);
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'completed',
          runId: run.id,
          commitSha: accepted.commitSha,
          changedFiles: accepted.changedFiles,
          ...(mergeCommitSha ? { mergeCommitSha } : {}),
          ...captured,
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'failed',
          ...(mergeCommitSha ? { mergeCommitSha } : {}),
          error: error instanceof Error ? error.message : String(error),
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    }
  }


  /**
   * Run one DAG step in its own child task/worktree so sibling steps can
   * execute concurrently without sharing the parent's mutable worktree.
   * Dependencies are merged into the lane before the executor starts; the
   * accepted lane commit is what downstream steps consume.
   */
  private async runDagStepAsLane(
    taskId: string,
    step: ApolloPipelineStep,
    pipeline: ApolloTaskPipeline,
    results: Map<string, ApolloPipelineStepResult>,
  ): Promise<{ result: ApolloPipelineStepResult; paused: boolean }> {
    if (!this.deps.executor) throw new Error('apollo pipeline executor is not configured');
    const startedAt = new Date().toISOString();
    const dependencies = this.pipelineDependencies(pipeline, step);
    const dependencyResults = dependencies
      .map(id => results.get(id))
      .filter((result): result is ApolloPipelineStepResult => Boolean(result));
    const dependencyCommits = dependencyResults.map(result => result.commitSha ?? null);
    if (dependencies.length > 0 && (dependencyCommits.length !== dependencies.length || dependencyCommits.some(commit => !commit))) {
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'skipped',
          error: 'A dependency produced no commit.',
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    }
    const task = this.deps.org.getTask(taskId);
    const source = parsePayload(task.payload);
    const baseRepo = source.baseRepo ?? task.workspaceBaseRepo;
    if (!baseRepo) throw new Error(`task ${taskId} has no base repo for DAG lane ${step.id}`);
    const branchFrom = dependencyCommits.length > 0
      ? dependencyCommits[dependencyCommits.length - 1]!
      : pipeline.baseCommit!;
    let mergeCommitSha: string | undefined;
    let laneTaskId: string | null = null;
    try {
      const runtimeId = await this.resolveStepRuntime(step);
      const instruction = this.pipelineStepInstruction(pipeline, step, dependencies[dependencies.length - 1]);
      const laneTask = this.deps.org.createTask({
        organizationId: task.organizationId,
        title: `${task.title} · DAG ${step.name}`,
        ...(task.employeeId ? { employeeId: task.employeeId } : {}),
        payload: {
          ...(task.payload as Record<string, unknown>),
          system: 'apollo',
          runtimeId,
          instruction,
          roleId: step.roleId ?? null,
          pipelineStepId: step.id,
          dagOf: taskId,
          dagStepId: step.id,
        },
        workspace: { baseRepo, baseRef: branchFrom },
        reviewRequired: true,
        idempotencyKey: `dag:${taskId}:${pipeline.startedAt}:${step.id}`,
      });
      laneTaskId = laneTask.id;
      const claimed = this.deps.org.claim(laneTask.id);
      if (claimed.status !== 'running') {
        throw new Error(`DAG lane ${step.id} could not claim its task (status=${claimed.status})`);
      }
      if (!claimed.workspacePath) throw new Error(`DAG lane ${step.id} has no worktree`);
      if (dependencyCommits.length > 1) {
        const before = readGitHead(claimed.workspacePath);
        const merged = mergeWorktreeCommits(claimed.workspacePath, dependencyCommits.slice(0, -1) as string[]);
        if (merged && merged !== before) mergeCommitSha = merged;
      }
      await this.deps.org.runClaimed(laneTask.id, this.deps.executor);
      const laneStatus = this.deps.org.getTask(laneTask.id).status;
      if (laneStatus !== 'review') {
        throw new Error(`DAG lane ${step.id} ended ${laneStatus}, expected review`);
      }
      const laneRuns = this.deps.runs.listRuns(laneTask.id);
      const run = laneRuns[laneRuns.length - 1];
      if (!run) throw new Error(`DAG lane ${step.id} produced no run evidence`);
      const captured = capturePipelineOutput(run.artifacts.output);
      if (this.deps.handoffs) {
        for (const dependency of dependencyResults) {
          if (!dependency.runId || !dependency.commitSha) continue;
          const fromStep = pipeline.steps.find(candidate => candidate.id === dependency.stepId);
          this.deps.handoffs.recordHandoff({
            taskId,
            teamId: source.teamId ?? null,
            fromStepId: dependency.stepId,
            toStepId: step.id,
            fromRunId: dependency.runId,
            toRunId: run.id,
            fromRoleId: fromStep?.roleId ?? null,
            toRoleId: step.roleId ?? null,
            fromCommitSha: dependency.commitSha,
            artifacts: captured.output ? [captured.output] : [],
          });
        }
      }
      const accepted = this.host.acceptRun(run.id);
      const acceptedGit = accepted.run.artifacts.git;
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'completed',
          runId: run.id,
          ...(acceptedGit?.commitSha ? { commitSha: acceptedGit.commitSha } : {}),
          changedFiles: acceptedGit?.changedFiles ?? [],
          ...(mergeCommitSha ? { mergeCommitSha } : {}),
          ...captured,
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    } catch (error) {
      if (laneTaskId) {
        const laneRuns = this.deps.runs.listRuns(laneTaskId);
        const failedRun = laneRuns[laneRuns.length - 1];
        if (failedRun?.status === 'review') {
          try { this.host.rejectRun(failedRun.id, { note: `DAG lane ${step.id} failed` }); } catch { /* best effort */ }
        }
        const settled = this.deps.org.getTask(laneTaskId);
        if (settled.status === 'running' || settled.status === 'review') {
          try { this.deps.org.failTask(laneTaskId, `DAG lane ${step.id} failed`); } catch { /* best effort */ }
        }
      }
      return {
        paused: false,
        result: {
          stepId: step.id,
          status: 'failed',
          ...(mergeCommitSha ? { mergeCommitSha } : {}),
          error: error instanceof Error ? error.message : String(error),
          startedAt,
          completedAt: new Date().toISOString(),
        },
      };
    }
  }


  /**
   * Derive a serial pipeline from the task's Team: roster order, topological
   * over handoff edges, owner forced last and told to perform the final write.
   * This is a plan only; `applyTeamPipeline` is the human gate.
   */
  async planTeamPipeline(taskId: string): Promise<ApolloTeamPipelinePlan | null> {
    if (!this.deps.roles || !this.deps.teams) throw new Error('apollo roles/teams stores are not configured');
    const task = this.host.getTask(taskId);
    if (!task) return null;
    if (!task.teamId) throw new Error(`task ${taskId} is not assigned to a Team`);
    const team = await this.deps.teams.getTeam(task.teamId);
    if (!team) throw new Error(`team ${task.teamId} was not found`);
    if (!team.enabled) throw new Error(`team ${team.id} is disabled`);
    const warnings: string[] = [];
    const steps: ApolloPipelineStep[] = [];
    for (const roleId of orderTeamRoles(team.roleIds, team.handoffs)) {
      const role = await this.deps.roles.getRole(roleId);
      if (!role) {
        warnings.push(`Role ${roleId} was not found and was left out of the plan.`);
        continue;
      }
      if (!role.enabled) warnings.push(`Role ${roleId} is disabled.`);
      steps.push({
        id: roleId,
        name: role.name,
        roleId,
        ...(role.description ? { prompt: role.description } : {}),
      });
    }
    if (steps.length === 0) throw new Error(`team ${team.id} produced an empty plan`);
    let ownerRoleId: string | null = null;
    if (team.ownerRoleId) {
      const ownerStep = steps.find(step => step.roleId === team.ownerRoleId);
      if (!ownerStep) {
        warnings.push(`Owner role ${team.ownerRoleId} was not found on the Team's roster; the plan has no owner step.`);
      } else {
        ownerRoleId = team.ownerRoleId;
        ownerStep.ownsDeliverable = true;
        ownerStep.prompt = [
          ownerStep.prompt,
          'You own the final deliverable: perform the write the upstream steps only planned. Do not finish without the change on disk, and state exactly what you wrote.',
        ].filter(Boolean).join('\n\n');
        steps.splice(steps.indexOf(ownerStep), 1);
        steps.push(ownerStep);
      }
    } else {
      warnings.push('Team has no owner role; no step is responsible for the final write.');
    }
    return { taskId, teamId: team.id, ownerRoleId, order: steps.map(step => step.id), steps, warnings };
  }


  /** Write a team plan onto the task as its serial pipeline. Applying is the human gate. */
  async applyTeamPipeline(taskId: string): Promise<ApolloTaskPipeline | null> {
    const task = this.host.getTask(taskId);
    if (!task) return null;
    if (task.status !== 'pending') throw new Error(`task ${taskId} is ${task.status}; a team plan can only be applied to a pending task`);
    if (task.pipeline && task.pipeline.status !== 'idle') {
      throw new Error(`task ${taskId} pipeline is ${task.pipeline.status}; a team plan cannot replace it`);
    }
    const plan = await this.planTeamPipeline(taskId);
    if (!plan) return null;
    const normalized = await this.host.normalizePipeline({
      steps: plan.steps.map(step => ({
        id: step.id,
        name: step.name,
        roleId: step.roleId!,
        ...(step.prompt ? { prompt: step.prompt } : {}),
        ...(step.ownsDeliverable ? { ownsDeliverable: true } : {}),
      })),
      executionMode: 'serial',
    });
    if (!normalized) throw new Error(`team ${plan.teamId} produced no pipeline`);
    this.savePipeline(taskId, normalized);
    this.recordAudit('pipeline.planned', this.deps.org.getTask(taskId)!, {
      teamId: plan.teamId,
      steps: normalized.steps.length,
      order: plan.order,
      warnings: plan.warnings.length,
    });
    return this.host.getTask(taskId)?.pipeline ?? normalized;
  }


  /** Summarize what the pipeline actually did, without a model: per-step outcome and blockers. */
  coordinatorSummary(taskId: string): ApolloCoordinatorSummary | null {
    const task = this.host.getTask(taskId);
    if (!task) return null;
    const pipeline = task.pipeline;
    const runs = this.deps.runs.listRuns(taskId);
    const handoffs = this.deps.handoffs?.listHandoffs(taskId) ?? [];
    const steps: ApolloCoordinatorStepSummary[] = (pipeline?.steps ?? []).map(step => {
      const result = pipeline?.results.find(candidate => candidate.stepId === step.id);
      const run = result?.runId ? runs.find(candidate => candidate.id === result.runId) : undefined;
      return {
        stepId: step.id,
        name: step.name,
        roleId: step.roleId ?? null,
        status: result?.status ?? 'pending',
        commitSha: result?.commitSha ?? null,
        changedFiles: result?.changedFiles?.length ?? run?.artifacts.git?.changedFiles.length ?? 0,
      };
    });
    const blockers = steps
      .filter(step => step.status === 'failed' || step.status === 'awaiting_approval')
      .map(step => ({ stepId: step.stepId, status: step.status }));
    const ownerStep = pipeline?.steps.find(step => step.ownsDeliverable);
    const ownerSummaryStep = ownerStep ? steps.find(step => step.stepId === ownerStep.id) : undefined;
    const warnings: string[] = [];
    if (!ownerStep) {
      warnings.push('No step owns the final write; nothing verifies a landed deliverable.');
    } else if (!ownerSummaryStep || ownerSummaryStep.status === 'pending') {
      warnings.push(`Owner step ${ownerStep.id} has not run yet.`);
    } else if (ownerSummaryStep.status === 'completed' && ownerSummaryStep.changedFiles === 0) {
      warnings.push(`Owner step ${ownerStep.id} completed without changing any file; the final write may be missing.`);
    } else if (ownerSummaryStep.status !== 'completed') {
      warnings.push(`Owner step ${ownerStep.id} ended ${ownerSummaryStep.status}.`);
    }
    return {
      taskId,
      teamId: task.teamId,
      pipelineStatus: pipeline?.status ?? 'none',
      steps,
      completed: steps.filter(step => step.status === 'completed').length,
      failed: steps.filter(step => step.status === 'failed').length,
      awaiting: steps.filter(step => step.status === 'awaiting_approval').length,
      handoffs: handoffs.length,
      blockers,
      owner: {
        stepId: ownerStep?.id ?? null,
        status: ownerStep ? (ownerSummaryStep?.status ?? 'pending') : null,
        changedFiles: ownerSummaryStep?.changedFiles ?? null,
      },
      warnings,
    };
  }


  /**
   * Run every role of the task's team as an independent lane: each lane gets
   * its own org task/worktree/run, bounded waves of `maxConcurrency`, and no
   * automatic merge. File-level overlaps are reported, never resolved.
   *
   * The parent task stays the fact source for the fan-out request and parks in
   * `review` when at least one lane succeeds; lane evidence lives on the child
   * tasks, which is what makes each lane recoverable on its own.
   */
  async executeParallelTeam(
    taskId: string,
    options: { maxConcurrency?: number } = {},
  ): Promise<ApolloParallelTeamResult> {
    if (!this.deps.executor) throw new Error('apollo parallel executor is not configured');
    if (!this.deps.roles || !this.deps.teams) throw new Error('apollo roles/teams stores are not configured');
    const task = this.deps.org.getTask(taskId);
    if (task.status !== 'pending' && task.status !== 'review') {
      throw new Error(`task ${taskId} is ${task.status}; parallel execution starts from pending or review only`);
    }
    const source = parsePayload(task.payload);
    if (!source.teamId) throw new Error(`task ${taskId} is not assigned to a Team`);
    const team = await this.deps.teams.getTeam(source.teamId);
    if (!team) throw new Error(`team for task ${taskId} was not found`);
    if (!team.enabled) throw new Error(`team ${team.id} is disabled`);
    const maxConcurrency = Math.min(Math.max(options.maxConcurrency ?? 2, 1), 8);
    if (!task.workspacePath) this.deps.org.provisionTaskWorkspace(taskId);
    const baseRepo = source.baseRepo ?? task.workspaceBaseRepo;
    if (!baseRepo) throw new Error(`task ${taskId} has no base repo for parallel lanes`);
    const teamId = team.id;
    const lanes: ApolloParallelLaneResult[] = [];
    const roles = team.roleIds;
    const cancelled = () => this.deps.org.getTask(taskId).status === 'cancelled';

    const runLane = async (roleId: string): Promise<ApolloParallelLaneResult> => {
      const role = await this.deps!.roles!.getRole(roleId);
      if (!role || !role.enabled) {
        return {
          roleId,
          roleName: role?.name ?? roleId,
          laneTaskId: null,
          runId: null,
          worktreePath: null,
          status: 'failed',
          changedFiles: [],
          error: role ? `Role ${roleId} is disabled.` : `Role ${roleId} was not found.`,
        };
      }
      let runtimeId: string;
      try {
        runtimeId = await this.resolveStepRuntime({ id: role.id, name: role.name, roleId: role.id });
      } catch (error) {
        return {
          roleId,
          roleName: role.name,
          laneTaskId: null,
          runId: null,
          worktreePath: null,
          status: 'failed',
          changedFiles: [],
          error: error instanceof Error ? error.message : String(error),
        };
      }
      if (cancelled()) {
        return {
          roleId,
          roleName: role.name,
          laneTaskId: null,
          runId: null,
          worktreePath: null,
          status: 'cancelled',
          changedFiles: [],
          error: 'Task was cancelled.',
        };
      }
      const laneTask = this.deps.org.createTask({
        organizationId: task.organizationId,
        title: `${task.title} · lane ${role.name}`,
        ...(task.employeeId ? { employeeId: task.employeeId } : {}),
        payload: {
          ...(task.payload as Record<string, unknown>),
          system: 'apollo',
          runtimeId,
          instruction: source.instruction ?? `Parallel lane: ${role.name}`,
          roleId: role.id,
          teamId,
          parallelOf: taskId,
        },
        workspace: { baseRepo, baseRef: source.baseRef ?? 'HEAD' },
        reviewRequired: true,
        idempotencyKey: `parallel:${taskId}:${role.id}`,
      });
      try {
        const claimed = this.deps.org.claim(laneTask.id);
        if (claimed.status !== 'running') {
          return {
            roleId,
            roleName: role.name,
            laneTaskId: laneTask.id,
            runId: null,
            worktreePath: claimed.workspacePath ?? null,
            status: claimed.status,
            changedFiles: [],
            error: claimed.error ?? `lane task is ${claimed.status}`,
          };
        }
        const dispatched = await this.deps.org.runClaimed(laneTask.id, this.deps.executor!);
        const settled = this.deps.org.getTask(dispatched.task.id);
        const run = [...this.deps.runs.listRuns(settled.id)].reverse()[0];
        return {
          roleId,
          roleName: role.name,
          laneTaskId: settled.id,
          runId: run?.id ?? null,
          worktreePath: settled.workspacePath ?? null,
          status: settled.status,
          changedFiles: run?.artifacts.git?.changedFiles ?? [],
          error: settled.error ?? null,
        };
      } catch (error) {
        const settled = this.deps.org.getTask(laneTask.id);
        const run = [...this.deps.runs.listRuns(laneTask.id)].reverse()[0];
        return {
          roleId,
          roleName: role.name,
          laneTaskId: laneTask.id,
          runId: run?.id ?? null,
          worktreePath: settled.workspacePath ?? null,
          status: cancelled() ? 'cancelled' : 'failed',
          changedFiles: run?.artifacts.git?.changedFiles ?? [],
          error: error instanceof Error ? error.message : String(error),
        };
      }
    };

    for (let index = 0; index < roles.length; index += maxConcurrency) {
      if (cancelled()) {
        for (const roleId of roles.slice(index)) {
          lanes.push({
            roleId,
            roleName: roleId,
            laneTaskId: null,
            runId: null,
            worktreePath: null,
            status: 'cancelled',
            changedFiles: [],
            error: 'Task was cancelled.',
          });
        }
        break;
      }
      const wave = await Promise.all(roles.slice(index, index + maxConcurrency).map(runLane));
      lanes.push(...wave);
    }

    const fileOwners = new Map<string, Set<string>>();
    for (const lane of lanes) {
      if (lane.status !== 'review' && lane.status !== 'done') continue;
      for (const file of lane.changedFiles) {
        const owners = fileOwners.get(file) ?? new Set<string>();
        owners.add(lane.roleId);
        fileOwners.set(file, owners);
      }
    }
    const conflicts: ApolloParallelConflict[] = [...fileOwners.entries()]
      .filter(([, owners]) => owners.size > 1)
      .map(([file, owners]) => ({ file, roleIds: [...owners] }));

    const latest = this.deps.org.getTask(taskId);
    const succeeded = lanes.some(lane => lane.status === 'review' || lane.status === 'done');
    if (latest.status === 'pending') {
      if (succeeded) this.deps.org.submitTaskReview(taskId, 'parallel team lanes completed');
      else this.deps.org.failTask(taskId, 'parallel team lanes failed');
    }
    const taskStatus = this.deps.org.getTask(taskId).status;
    this.recordAudit('parallel.executed', this.deps.org.getTask(taskId), {
      teamId,
      maxConcurrency,
      lanes: lanes.length,
      succeeded: lanes.filter(lane => lane.status === 'review' || lane.status === 'done').length,
      failed: lanes.filter(lane => lane.status === 'failed').length,
      conflicts: conflicts.length,
    });
    return { taskId, teamId, maxConcurrency, lanes, conflicts, taskStatus };
  }


  /**
   * Select one accepted parallel lane as the task's final deliverable. This is
   * a pointer, not a merge: the lane commit stays in its own worktree/ref and
   * the parent task worktree is untouched. The lane must belong to this task,
   * be accepted with a commit, and the parent must already be in review or done.
   */
  selectFinalLane(taskId: string, runId: string): ApolloTaskRecord {
    const task = this.deps.org.getTask(taskId);
    if (!task) throw new Error(`task not found: ${taskId}`);
    if (task.status !== 'review' && task.status !== 'done') {
      throw new Error(`task ${taskId} is ${task.status}; final lane selection requires review or done`);
    }
    const run = this.deps.runs.getRun(runId);
    if (!run) throw new Error(`run not found: ${runId}`);
    if (run.status !== 'done') throw new Error(`run ${runId} cannot be selected as final from status ${run.status}`);
    const laneTask = this.deps.org.getTask(run.orgTaskId);
    if (!laneTask) throw new Error(`lane task not found: ${run.orgTaskId}`);
    const lanePayload = asRecord(laneTask.payload);
    if (stringOrNull(lanePayload.parallelOf) !== taskId) {
      throw new Error(`run ${runId} is not a lane of task ${taskId}`);
    }
    const commitSha = stringOrNull(run.artifacts.git?.commitSha);
    if (!commitSha) throw new Error(`run ${runId} has no accepted commit`);
    const updated = this.deps.org.updateTaskPayload(taskId, {
      finalRunId: run.id,
      finalCommitSha: commitSha,
      finalLaneTaskId: laneTask.id,
      finalRoleId: run.roleId,
    });
    this.recordAudit('task.final_lane.selected', updated, {
      runId: run.id,
      laneTaskId: laneTask.id,
      roleId: run.roleId,
      commitSha,
    });
    return toTaskRecord(updated);
  }


  private pipelineDependencies(pipeline: ApolloTaskPipeline, step: ApolloPipelineStep): string[] {
    if (step.dependsOn !== undefined) return step.dependsOn;
    const position = pipeline.steps.findIndex(candidate => candidate.id === step.id);
    return position > 0 ? [pipeline.steps[position - 1]!.id] : [];
  }


  private orderPipelineResults(
    pipeline: ApolloTaskPipeline,
    results: Map<string, ApolloPipelineStepResult>,
  ): ApolloPipelineStepResult[] {
    return pipeline.steps
      .map(step => results.get(step.id))
      .filter((result): result is ApolloPipelineStepResult => Boolean(result));
  }


  private pipelineConflicts(results: Map<string, ApolloPipelineStepResult>): ApolloDagConflict[] {
    const owners = new Map<string, Set<string>>();
    for (const result of results.values()) {
      if (result.status !== 'completed') continue;
      for (const file of result.changedFiles ?? []) {
        const set = owners.get(file) ?? new Set<string>();
        set.add(result.stepId);
        owners.set(file, set);
      }
    }
    return [...owners.entries()]
      .filter(([, steps]) => steps.size > 1)
      .map(([file, steps]) => ({ file, stepIds: [...steps] }));
  }


  private acceptPipelineStep(taskId: string, runId: string, final: boolean): { commitSha: string; changedFiles: string[] } {
    const run = this.deps.runs.getRun(runId);
    if (!run) throw new Error(`run not found: ${runId}`);
    if (run.status !== 'review') throw new Error(`run ${runId} cannot be accepted from status ${run.status}`);
    const task = this.deps.org.getTask(taskId);
    if (task.status !== 'review') throw new Error(`task ${taskId} is not in review (status=${task.status})`);
    if (!task.workspacePath) throw new Error(`task ${taskId} has no worktree to accept`);
    const commit = commitWorktree(task.workspacePath, `task: pipeline step ${run.id}`);
    if (task.workspaceBaseRepo) pinRunCommit(task.workspaceBaseRepo, run.id, commit.commitSha);
    const now = new Date().toISOString();
    const accepted: ApolloRunRecord = {
      ...run,
      status: 'done',
      updatedAt: now,
      artifacts: {
        ...run.artifacts,
        git: {
          ...(run.artifacts.git ?? { baseCommit: null, commitSha: null, diffStat: null, changedFiles: [], dirty: false }),
          commitSha: commit.commitSha,
          changedFiles: commit.changedFiles,
          dirty: false,
        },
      },
    };
    this.deps.runs.recordRun(accepted);
    this.deps.runs.appendEvent({
      id: `${run.id}:accepted`,
      runId: run.id,
      seq: this.nextRunSeq(run.id),
      type: 'accepted',
      data: JSON.stringify({ commitSha: commit.commitSha, pipeline: true }),
      at: now,
    });
    this.recordAudit('run.accepted', final ? task : task, {
      runId: run.id,
      commitSha: commit.commitSha,
      roleId: run.roleId,
      pipeline: true,
    });
    if (final) {
      this.deps.org.acceptTaskReview(taskId);
    } else {
      this.deps.org.continuePipelineTask(taskId);
    }
    return { commitSha: commit.commitSha, changedFiles: commit.changedFiles };
  }


  private async resolveStepRuntime(step: ApolloPipelineStep): Promise<string> {
    if (step.agentId) return step.agentId;
    if (step.profileId) {
      const profile = this.deps.profiles ? await this.deps.profiles.getProfile(step.profileId) : null;
      if (!profile) throw new Error(`profile ${step.profileId} was not found`);
      return profile.baseAgentId;
    }
    if (step.roleId) {
      const role = this.deps.roles ? await this.deps.roles.getRole(step.roleId) : null;
      if (!role) throw new Error(`role ${step.roleId} was not found`);
      if (!role.enabled) throw new Error(`role ${step.roleId} is disabled`);
      if (role.profileId) {
        const profile = this.deps.profiles ? await this.deps.profiles.getProfile(role.profileId) : null;
        if (!profile) throw new Error(`role ${step.roleId} references missing profile ${role.profileId}`);
        return profile.baseAgentId;
      }
      if (role.baseAgentId) return role.baseAgentId;
    }
    throw new Error(`pipeline step ${step.id} has no resolvable runtime`);
  }


  private pipelineStepInstruction(pipeline: ApolloTaskPipeline, step: ApolloPipelineStep, previousId?: string): string {
    const snapshots = new Map<string, PipelineTemplateSnapshot>();
    for (const result of pipeline.results) {
      if (result.status === 'completed') {
        snapshots.set(result.stepId, {
          ...(result.output !== undefined ? { output: result.output } : {}),
          ...(result.outputTruncated ? { outputTruncated: true } : {}),
          ...(result.commitSha !== undefined ? { commitSha: result.commitSha } : {}),
        });
      }
    }
    const prompt = step.prompt
      ? expandPipelineTemplate(step.prompt, {
          ...(previousId && snapshots.has(previousId) ? { previous: snapshots.get(previousId)! } : {}),
          steps: snapshots,
        })
      : '';
    const position = pipeline.steps.findIndex(candidate => candidate.id === step.id);
    return `Pipeline step ${position + 1}/${pipeline.steps.length}: ${step.name}${prompt ? `\n\n${prompt}` : ''}`;
  }


  private findStepRun(taskId: string, stepId: string): ApolloRunRecord | null {
    return [...this.host.listRuns(taskId)].reverse().find(run => run.id.startsWith(`${taskId}:${stepId}:`)) ?? null;
  }


  private withStepResult(pipeline: ApolloTaskPipeline, result: ApolloPipelineStepResult): ApolloTaskPipeline {
    return {
      ...pipeline,
      results: [...pipeline.results.filter(existing => existing.stepId !== result.stepId), result],
    };
  }


  private savePipeline(taskId: string, pipeline: ApolloTaskPipeline): void {
    this.deps.org.updateTaskPayload(taskId, { pipeline });
  }


  private nextRunSeq(runId: string): number {
    const events = this.deps.runs.listEvents?.(runId) ?? [];
    return events.reduce((max, event) => Math.max(max, event.seq), 0) + 1;
  }

  private recordAudit(
    type: KernelAuditEventType,
    task: OrgTask,
    data: Record<string, unknown>,
  ): KernelAuditEvent {
    const payload = parsePayload(task.payload);
    return this.deps.audit.append({
      type,
      taskId: task.id,
      teamId: payload.teamId,
      data,
    });
  }
}
