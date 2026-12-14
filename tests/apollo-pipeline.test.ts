/**
 * Apollo serial pipeline migration. Each step is a real org claim → fake
 * executor → review → commit cycle on one git worktree; the final step settles
 * the task. The executor is faked only at the process boundary: it writes a
 * file and records real run evidence, so the service's step/commit/continue
 * logic is what is under test.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryOrgStore, OrgService } from '../src/core/org/index.js';
import type { OrgTaskExecutorV2 } from '../src/core/org/execution/contract.js';
import type { Employee } from '../src/core/org/roster.js';

const APOLLO_EMPLOYEE_ID = 'emp-apollo-1';
function apolloEmployee(organizationId: string): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id: APOLLO_EMPLOYEE_ID, organizationId,
    staffId: 'apl001', name: 'Apollo', nameNorm: 'apollo', type: 'agent', status: 'active',
    profile: { runtimeId: 'codex', allowedTools: ['apollo:run-codex'] },
    createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
  }];
}
import { GitWorktreeManager } from '../src/core/org/workspace/git-worktree.js';
import { migrate, openSqlite } from '../src/core/persistence/index.js';
import { SqliteApolloRunStore } from '../src/execution/apollo/store/run-evidence.js';
import { SqliteApolloHandoffStore } from '../src/execution/apollo/store/handoff-store.js';
import { SqliteKernelAuditStore } from '../src/execution/apollo/control-plane/audit-store.js';
import { RoleStore } from '../src/execution/apollo/store/roles-store.js';
import { TeamStore } from '../src/execution/apollo/store/teams-store.js';
import { TaskLifecycleService } from '../src/execution/apollo/control-plane/task-lifecycle.js';
import { captureGitEvidence } from '../src/execution/apollo/control-plane/worktree-git.js';

const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    const dir = dirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function makeRepo(): string {
  const repo = tempDir('zeus-pipeline-repo-');
  git(repo, ['init']);
  git(repo, ['config', 'user.name', 'test']);
  git(repo, ['config', 'user.email', 'test@example.com']);
  writeFileSync(join(repo, 'README.md'), 'base\n');
  git(repo, ['add', 'README.md']);
  git(repo, ['commit', '-m', 'base']);
  return repo;
}

function fakeExecutor(runs: SqliteApolloRunStore, failSteps?: Set<string>): OrgTaskExecutorV2 {
  return {
    async run(ctx) {
      const payload = ctx.task.payload as {
        runtimeId: string;
        instruction: string;
        pipelineStepId?: string;
        roleId?: string | null;
      };
      const stepId = payload.pipelineStepId ?? 'single';
      if (failSteps?.has(stepId)) throw new Error(`fake failure on ${stepId}`);
      const runId = stepId === 'single'
        ? `${ctx.task.id}:${payload.runtimeId}`
        : `${ctx.task.id}:${stepId}:${payload.runtimeId}`;
      const workspacePath = ctx.task.workspacePath!;
      writeFileSync(join(workspacePath, `${stepId}.txt`), `${stepId}\n`);
      const at = '2026-12-05T00:00:00.000Z';
      runs.recordRun({
        id: runId,
        orgTaskId: ctx.task.id,
        runtimeId: payload.runtimeId,
        roleId: payload.roleId ?? null,
        status: 'review',
        command: 'fake executor',
        runtimeVersion: 'test',
        usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
        artifacts: {
          output: payload.instruction,
          outputTruncated: false,
          exitCode: 0,
          signal: null,
          timedOut: false,
          cancelled: false,
          startedAt: at,
          completedAt: at,
          durationMs: 0,
          git: captureGitEvidence(workspacePath),
        },
        createdAt: at,
        updatedAt: at,
      });
      return { outcome: 'complete', result: { runId } };
    },
  };
}

async function setup(options: { failSteps?: Set<string> } = {}): Promise<{
  service: TaskLifecycleService;
  org: OrgService;
  organizationId: string;
  runs: SqliteApolloRunStore;
  handoffs: SqliteApolloHandoffStore;
  repo: string;
  teamId: string;
}> {
  const repo = makeRepo();
  const db = openSqlite(join(tempDir('zeus-pipeline-db-'), 'zeus.sqlite'));
  migrate(db);
  let currentOrgId = '';
  let seq = 0;
  const org = new OrgService({
    store: new MemoryOrgStore(),
    workspaces: new GitWorktreeManager({ root: tempDir('zeus-pipeline-worktrees-'), allowedRepos: [repo] }),
    clock: () => '2026-12-05T00:00:00.000Z',
    newId: prefix => `${prefix}-${++seq}`,
    roster: {
      getEmployee: id => apolloEmployee(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => apolloEmployee(orgId),
    },
  });
  const organization = org.createOrganization({ name: 'Pipeline', scaleTier: 'single' });
  currentOrgId = organization.id;
  const runs = new SqliteApolloRunStore(db);
  const handoffs = new SqliteApolloHandoffStore(db);
  const controlDir = tempDir('zeus-pipeline-control-');
  const roles = new RoleStore(controlDir);
  const teams = new TeamStore(controlDir, id => roles.getRole(id));
  const service = new TaskLifecycleService({
    org,
    runs,
    handoffs,
    roles,
    teams,
    audit: new SqliteKernelAuditStore(db),
    executor: fakeExecutor(runs, options.failSteps),
  });
  const setupResult = { service, org, organizationId: organization.id, runs, handoffs, repo, teamId: '' };
  await roles.createRole({ name: 'Planner', baseAgentId: 'codex' });
  await roles.createRole({ name: 'Builder', baseAgentId: 'codex' });
  const team = await teams.createTeam({
    name: 'Delivery Team',
    roleIds: ['planner', 'builder'],
    ownerRoleId: 'builder',
    handoffs: [{ fromRoleId: 'planner', toRoleId: 'builder' }],
  });
  setupResult.teamId = team.id;
  return setupResult;
}

async function createPipeline(
  setupResult: Awaited<ReturnType<typeof setup>>,
  steps: Array<{ id: string; name: string; prompt?: string; requiresApproval?: boolean; dependsOn?: string[] }>,
  options: { executionMode?: 'serial' | 'dag' } = {},
): Promise<string> {
  const task = await setupResult.service.createTask({
    organizationId: setupResult.organizationId,
    employeeId: APOLLO_EMPLOYEE_ID,
    title: 'Pipeline task',
    runtimeId: 'codex',
    instruction: 'root instruction',
    baseRepo: setupResult.repo,
    baseRef: 'HEAD',
    pipeline: {
      steps: steps.map(step => ({ ...step, agentId: 'codex' })),
      ...(options.executionMode ? { executionMode: options.executionMode } : {}),
    },
  });
  return task.id;
}

describe('apollo serial pipeline', () => {
  it('runs two steps on one worktree, expands previous output and settles the task', async () => {
    const setupResult = await setup();
    const taskId = await createPipeline(setupResult, [
      { id: 'one', name: 'One', prompt: 'first {not-a-template}' },
      { id: 'two', name: 'Two', prompt: 'previous is {{previous.output}}' },
    ]);

    const pipeline = await setupResult.service.executeTaskPipeline(taskId);

    expect(pipeline.status).toBe('completed');
    expect(pipeline.executionMode).toBe('serial');
    expect(pipeline.results.map(result => result.status)).toEqual(['completed', 'completed']);
    expect(pipeline.results.every(result => result.commitSha)).toBe(true);
    expect(setupResult.service.getTask(taskId)?.status).toBe('done');

    const runs = setupResult.runs.listRuns(taskId);
    expect(runs.map(run => run.status)).toEqual(['done', 'done']);
    expect(runs[1]?.artifacts.output).toContain('Pipeline step 1/2: One');
    expect(runs[1]?.artifacts.output).toContain('previous is Pipeline step 1/2: One');
    expect(runs[1]?.artifacts.git?.baseCommit).toBe(runs[0]?.artifacts.git?.commitSha);
    const handoffs = setupResult.handoffs.listHandoffs(taskId);
    expect(handoffs).toHaveLength(1);
    expect(handoffs[0]).toMatchObject({ fromStepId: 'one', toStepId: 'two' });
    expect(handoffs[0]?.fromCommitSha).toBe(runs[0]?.artifacts.git?.commitSha);
  });

  it('parks a step at approval, then continues the same task on approval', async () => {
    const setupResult = await setup();
    const taskId = await createPipeline(setupResult, [
      { id: 'one', name: 'One', requiresApproval: true },
      { id: 'two', name: 'Two' },
    ]);

    const awaiting = await setupResult.service.executeTaskPipeline(taskId);
    expect(awaiting.status).toBe('awaiting_approval');
    expect(awaiting.results[0]?.status).toBe('awaiting_approval');
    expect(setupResult.service.getTask(taskId)?.status).toBe('review');
    expect(setupResult.runs.listRuns(taskId)[0]?.status).toBe('review');

    const completed = await setupResult.service.approvePipelineStep(taskId);
    expect(completed.status).toBe('completed');
    expect(completed.results.map(result => result.status)).toEqual(['completed', 'completed']);
    expect(setupResult.service.getTask(taskId)?.status).toBe('done');
    expect(setupResult.runs.listRuns(taskId).map(run => run.status)).toEqual(['done', 'done']);
  });

  it('runs a diamond DAG with dependency merge commits and leaves the task in review', async () => {
    const setupResult = await setup();
    const taskId = await createPipeline(setupResult, [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B', dependsOn: ['a'] },
      { id: 'c', name: 'C', dependsOn: ['a'] },
      { id: 'd', name: 'D', dependsOn: ['b', 'c'] },
    ], { executionMode: 'dag' });

    const pipeline = await setupResult.service.executeTaskPipelineDag(taskId);

    expect(pipeline.status).toBe('completed');
    expect(pipeline.executionMode).toBe('dag');
    expect(pipeline.maxConcurrency).toBe(1);
    expect(pipeline.results.map(result => result.status)).toEqual([
      'completed', 'completed', 'completed', 'completed',
    ]);
    const task = setupResult.service.getTask(taskId);
    expect(task?.status).toBe('review');
    expect(task?.workspacePath).toBeTruthy();
    expect(setupResult.runs.listRuns(taskId).map(run => run.status)).toEqual([
      'done', 'done', 'done', 'done',
    ]);

    const byId = new Map(pipeline.results.map(result => [result.stepId, result]));
    const b = byId.get('b')!;
    const c = byId.get('c')!;
    const d = byId.get('d')!;
    expect(b.commitSha).toBeTruthy();
    expect(c.commitSha).toBeTruthy();
    expect(b.commitSha).not.toBe(c.commitSha);
    expect(d.mergeCommitSha).toBeTruthy();
    const dRun = setupResult.runs.listRuns(taskId).find(run => run.id.startsWith(`${taskId}:d:`));
    expect(dRun?.artifacts.git?.baseCommit).toBe(d.mergeCommitSha);
    expect(setupResult.handoffs.listHandoffs(taskId)).toHaveLength(4);
  });

  it('runs a diamond DAG through bounded parallel child lanes and merges dependency commits', async () => {
    const setupResult = await setup();
    const taskId = await createPipeline(setupResult, [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B', dependsOn: ['a'] },
      { id: 'c', name: 'C', dependsOn: ['a'] },
      { id: 'd', name: 'D', dependsOn: ['b', 'c'] },
    ], { executionMode: 'dag' });

    const pipeline = await setupResult.service.executeTaskPipelineDag(taskId, { maxConcurrency: 2 });

    expect(pipeline.status).toBe('completed');
    expect(pipeline.maxConcurrency).toBe(2);
    expect(pipeline.results.map(result => result.status)).toEqual([
      'completed', 'completed', 'completed', 'completed',
    ]);
    expect(setupResult.service.getTask(taskId)?.status).toBe('review');
    const byId = new Map(pipeline.results.map(result => [result.stepId, result]));
    expect(byId.get('b')?.runId).not.toBe(byId.get('c')?.runId);
    expect(byId.get('d')?.mergeCommitSha).toBeTruthy();

    const lanes = setupResult.org.listTasks(setupResult.organizationId)
      .filter(task => (task.payload as Record<string, unknown>).dagOf === taskId);
    expect(lanes).toHaveLength(4);
    expect(lanes.every(lane => lane.status === 'done')).toBe(true);
    expect(lanes.every(lane => lane.workspacePath)).toBe(true);
    expect(setupResult.runs.listRuns(taskId)).toHaveLength(0);
    for (const lane of lanes) {
      expect(setupResult.runs.listRuns(lane.id).map(run => run.status)).toEqual(['done']);
    }
    const dLane = lanes.find(lane => (lane.payload as Record<string, unknown>).dagStepId === 'd')!;
    const dRun = setupResult.runs.listRuns(dLane.id)[0]!;
    expect(dRun.artifacts.git?.baseCommit).toBe(byId.get('d')?.mergeCommitSha);
    expect(setupResult.handoffs.listHandoffs(taskId)).toHaveLength(4);
  });

  it('pauses a parallel DAG at an approval step and resumes it on approval', async () => {
    const setupResult = await setup();
    const taskId = await createPipeline(setupResult, [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B', dependsOn: ['a'] },
      { id: 'c', name: 'C', dependsOn: ['a'] },
      { id: 'd', name: 'D', dependsOn: ['b', 'c'], requiresApproval: true },
    ], { executionMode: 'dag' });

    const awaiting = await setupResult.service.executeTaskPipelineDag(taskId, { maxConcurrency: 2 });
    expect(awaiting.status).toBe('awaiting_approval');
    expect(awaiting.results.map(result => result.status)).toEqual([
      'completed', 'completed', 'completed', 'awaiting_approval',
    ]);
    expect(setupResult.service.getTask(taskId)?.status).toBe('review');
    const parentRuns = setupResult.runs.listRuns(taskId);
    expect(parentRuns.map(run => run.status)).toEqual(['review']);

    const completed = await setupResult.service.approvePipelineStep(taskId);
    expect(completed.status).toBe('completed');
    expect(completed.results.map(result => result.status)).toEqual([
      'completed', 'completed', 'completed', 'completed',
    ]);
    expect(setupResult.service.getTask(taskId)?.status).toBe('review');
    expect(setupResult.runs.listRuns(taskId).map(run => run.status)).toEqual(['done']);
  });

  it('runs a bounded parallel team fan-out with per-role lanes and file conflicts', async () => {
    const setupResult = await setup();
    const task = await setupResult.service.createTask({
      organizationId: setupResult.organizationId,
      title: 'Parallel task',
      runtimeId: 'codex',
      instruction: 'parallel root',
      baseRepo: setupResult.repo,
      baseRef: 'HEAD',
      employeeId: APOLLO_EMPLOYEE_ID,
      teamId: setupResult.teamId,
    });

    const result = await setupResult.service.executeParallelTeam(task.id, { maxConcurrency: 2 });

    expect(result.maxConcurrency).toBe(2);
    expect(result.lanes).toHaveLength(2);
    expect(result.lanes.every(lane => lane.status === 'review')).toBe(true);
    expect(result.lanes.every(lane => lane.runId && lane.worktreePath)).toBe(true);
    expect(result.conflicts).toEqual([{ file: 'single.txt', roleIds: ['planner', 'builder'] }]);
    expect(result.taskStatus).toBe('review');
    for (const lane of result.lanes) {
      expect(setupResult.runs.listRuns(lane.laneTaskId!)).toHaveLength(1);
    }
  });

  it('selects an accepted parallel lane as the final deliverable', async () => {
    const setupResult = await setup();
    const task = await setupResult.service.createTask({
      organizationId: setupResult.organizationId,
      title: 'Final lane task',
      runtimeId: 'codex',
      instruction: 'parallel root',
      baseRepo: setupResult.repo,
      baseRef: 'HEAD',
      employeeId: APOLLO_EMPLOYEE_ID,
      teamId: setupResult.teamId,
    });

    const result = await setupResult.service.executeParallelTeam(task.id, { maxConcurrency: 2 });
    const lane = result.lanes[0]!;
    expect(lane.runId).toBeTruthy();

    const accepted = setupResult.service.acceptRun(lane.runId!);
    expect(accepted.run.status).toBe('done');
    const selected = setupResult.service.selectFinalLane(task.id, lane.runId!);

    expect(selected.finalRunId).toBe(lane.runId);
    expect(selected.finalCommitSha).toBe(accepted.run.artifacts.git?.commitSha);
    expect(selected.finalLaneTaskId).toBe(lane.laneTaskId);
    expect(selected.finalRoleId).toBe(lane.roleId);
    expect(selected.status).toBe('review');

    expect(() => setupResult.service.selectFinalLane(task.id, 'missing-run')).toThrow('run not found');
  });

  it('retries a failed serial pipeline from the first failed step and preserves the committed prefix', async () => {
    const failSteps = new Set(['b']);
    const setupResult = await setup({ failSteps });
    const taskId = await createPipeline(setupResult, [
      { id: 'a', name: 'A' },
      { id: 'b', name: 'B' },
    ]);

    const failed = await setupResult.service.executeTaskPipeline(taskId);
    failSteps.delete('b');
    expect(failed.status).toBe('failed');
    expect(failed.results.map(result => result.status)).toEqual(['completed', 'failed']);
    expect(setupResult.service.getTask(taskId)?.status).toBe('failed');

    const retried = await setupResult.service.retryTaskPipeline(taskId);
    expect(retried.status).toBe('completed');
    expect(retried.results.map(result => result.status)).toEqual(['completed', 'completed']);
    expect(retried.results[0]?.commitSha).toBe(failed.results[0]?.commitSha);
    expect(setupResult.service.getTask(taskId)?.status).toBe('done');
  });

  it('plans a team pipeline, applies it as the human gate and summarizes the owner outcome', async () => {
    const setupResult = await setup();
    const task = await setupResult.service.createTask({
      organizationId: setupResult.organizationId,
      title: 'Coordinated task',
      runtimeId: 'codex',
      instruction: 'coordinator root',
      baseRepo: setupResult.repo,
      baseRef: 'HEAD',
      employeeId: APOLLO_EMPLOYEE_ID,
      teamId: setupResult.teamId,
    });

    const plan = await setupResult.service.planTeamPipeline(task.id);
    expect(plan?.order).toEqual(['planner', 'builder']);
    expect(plan?.ownerRoleId).toBe('builder');
    expect(plan?.steps.at(-1)?.ownsDeliverable).toBe(true);
    expect(plan?.warnings).toEqual([]);

    const applied = await setupResult.service.applyTeamPipeline(task.id);
    expect(applied?.steps.map(step => step.id)).toEqual(['planner', 'builder']);
    expect(applied?.status).toBe('idle');

    const executed = await setupResult.service.executeTaskPipeline(task.id);
    expect(executed.status).toBe('completed');
    const summary = setupResult.service.coordinatorSummary(task.id);
    expect(summary?.completed).toBe(2);
    expect(summary?.handoffs).toBe(1);
    expect(summary?.owner).toEqual({ stepId: 'builder', status: 'completed', changedFiles: 1 });
    expect(summary?.warnings).toEqual([]);
  });

  it('reruns a completed serial pipeline from step 0 and keeps the previous snapshot', async () => {
    const setupResult = await setup();
    const taskId = await createPipeline(setupResult, [{ id: 'a', name: 'A' }]);

    const first = await setupResult.service.executeTaskPipeline(taskId);
    expect(first.status).toBe('completed');
    const rerun = await setupResult.service.rerunTaskPipeline(taskId);

    expect(rerun.status).toBe('completed');
    expect(rerun.results).toHaveLength(1);
    expect(rerun.previousRun?.results).toHaveLength(1);
    expect(rerun.previousRun?.status).toBe('completed');
    expect(setupResult.service.getTask(taskId)?.status).toBe('done');
  });

  it('rejects the awaiting step and fails the task', async () => {
    const setupResult = await setup();
    const taskId = await createPipeline(setupResult, [
      { id: 'one', name: 'One', requiresApproval: true },
      { id: 'two', name: 'Two' },
    ]);

    await setupResult.service.executeTaskPipeline(taskId);
    const failed = await setupResult.service.rejectPipelineStep(taskId);

    expect(failed.status).toBe('failed');
    expect(failed.results.every(result => result.status === 'failed')).toBe(true);
    expect(setupResult.service.getTask(taskId)?.status).toBe('failed');
    expect(setupResult.service.getTask(taskId)?.workspacePath).toBeNull();
  });
});
