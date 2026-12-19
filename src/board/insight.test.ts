import { describe, expect, it } from 'vitest';
import type { OrgTask } from '../core/org/types.js';
import type { ApolloRunRecord } from '../execution/apollo/store/run-evidence.js';
import type { BoardTask } from './model.js';
import {
  boardDiagnosticsForTask,
  detectBoardSource,
  diagnoseBoardFailure,
  looksLikeNudgeDescription,
  parseNudgeCapture,
} from './insight.js';

function makeTask(overrides: Partial<BoardTask> = {}): BoardTask {
  return {
    format: 'zeus-board-task',
    version: 1,
    id: 'b-test',
    title: 'test card',
    status: 'todo',
    createdAt: '2026-12-18T02:00:00.000Z',
    updatedAt: '2026-12-18T02:00:00.000Z',
    ...overrides,
  };
}

function makeOrgTask(overrides: Partial<OrgTask> = {}): OrgTask {
  return {
    format: 'zeus-org-task',
    version: 1,
    id: 'org-1',
    organizationId: 'org-1',
    title: 'test',
    payload: {},
    status: 'failed',
    transitions: [],
    createdAt: '2026-12-18T02:00:00.000Z',
    updatedAt: '2026-12-18T02:05:00.000Z',
    ...overrides,
  };
}

function makeRun(artifacts: Partial<ApolloRunRecord['artifacts']> = {}): ApolloRunRecord {
  return {
    id: 'run-1',
    orgTaskId: 'org-1',
    runtimeId: 'codex',
    roleId: null,
    status: 'failed',
    command: 'codex exec',
    runtimeVersion: '1.0.0',
    usage: { inputTokens: null, outputTokens: null, costUsd: null },
    artifacts: {
      output: '',
      outputTruncated: false,
      exitCode: 1,
      signal: null,
      timedOut: false,
      cancelled: false,
      startedAt: '2026-12-18T02:00:10.000Z',
      completedAt: '2026-12-18T02:01:10.000Z',
      durationMs: 60000,
      ...artifacts,
    },
    createdAt: '2026-12-18T02:00:10.000Z',
    updatedAt: '2026-12-18T02:01:10.000Z',
  };
}

const ZH_NUDGE = `## 定位
- 页面：https://app.example.com/orders
- 元素：\`button.submit\`（button）
- 文本：提交订单
- 视口：1440x900

## 证据
- 截图（只读，按此绝对路径直接打开看图，不要 cd 进去）：\`/tmp/nudge/shot-1.png\`

## 仓库
- 仓库：zeus

## 约束
- 只修改 zeus 当前隔离 worktree
`;

const EN_NUDGE = `## Where
- Page: https://app.example.com/orders
- Element: \`button.submit\` (button)
- Text: Submit order
- Viewport: 1440x900
- Repo: zeus

## Evidence
- Screenshot (read-only — open this absolute path directly, do not cd into it): \`/tmp/nudge/shot-2.png\`

## Scope
- Change only the current isolated zeus worktree
`;

describe('nudge recognition & parsing', () => {
  it('recognises nudge from explicit origin id/name', () => {
    const task = makeTask({ origin: { type: 'agent', id: 'agent-nudge', name: 'Nudge' } });
    expect(detectBoardSource(task)).toEqual({ kind: 'nudge', label: 'nudge', originType: 'agent' });
  });

  it('falls back to the structured description when origin is absent (zh)', () => {
    const task = makeTask({ description: ZH_NUDGE });
    expect(looksLikeNudgeDescription(task.description)).toBe(true);
    expect(detectBoardSource(task)).toEqual({ kind: 'nudge', label: 'nudge', implicit: true });
    expect(parseNudgeCapture(task.description)).toEqual({
      pageUrl: 'https://app.example.com/orders',
      element: 'button.submit',
      text: '提交订单',
      viewport: '1440x900',
      repo: 'zeus',
      screenshot: '/tmp/nudge/shot-1.png',
    });
  });

  it('parses the English capture layout as well', () => {
    const task = makeTask({ description: EN_NUDGE });
    expect(detectBoardSource(task).kind).toBe('nudge');
    const nudge = parseNudgeCapture(task.description);
    expect(nudge?.pageUrl).toBe('https://app.example.com/orders');
    expect(nudge?.element).toBe('button.submit');
    expect(nudge?.text).toBe('Submit order');
    expect(nudge?.repo).toBe('zeus');
    expect(nudge?.screenshot).toBe('/tmp/nudge/shot-2.png');
  });

  it('keeps ordinary cards non-nudge', () => {
    const task = makeTask({ description: '普通需求：修复登录页按钮' });
    expect(detectBoardSource(task)).toEqual({ kind: 'none', label: '' });
    expect(parseNudgeCapture(task.description)).toBeUndefined();
    const origin = makeTask({ origin: { type: 'human', id: 'u-1', name: 'Michael' }, description: ZH_NUDGE });
    expect(detectBoardSource(origin)).toEqual({ kind: 'origin', label: 'Michael', originType: 'human' });
  });
});

describe('diagnoseBoardFailure', () => {
  it('explains an audit gate failure with counts', () => {
    const task = makeTask({ status: 'blocked', evidence: 'error: audit gate failed (zeus): 2/5 check(s) failed, 1 required' });
    const orgTask = makeOrgTask({
      status: 'failed',
      failedKind: 'business',
      error: 'audit gate failed (zeus): 2/5 check(s) failed, 1 required',
      result: {
        auditGate: {
          profile: 'zeus',
          status: 'failed',
          exitCode: 1,
          summary: { total: 5, passed: 3, failed: 2, requiredFailures: 1 },
        },
      },
    });
    const gate = {
      profile: 'zeus',
      status: 'failed',
      passed: 3,
      total: 5,
      failed: 2,
      requiredFailures: 1,
    };
    const failure = diagnoseBoardFailure({ task, orgTask, gate });
    expect(failure?.kind).toBe('gate');
    expect(failure?.title).toBe('门禁未通过');
    expect(failure?.detail).toContain('2 项失败');
    expect(failure?.detail).toContain('1 项必选');
    expect(failure?.hint).toContain('重新派发');
  });

  it('points at a missing audit.config.json', () => {
    const task = makeTask({ status: 'blocked' });
    const orgTask = makeOrgTask({
      status: 'failed',
      failedKind: 'business',
      error: 'audit gate failed (zeus): exit 2',
      result: {
        auditGate: {
          profile: 'zeus',
          status: 'failed',
          exitCode: 2,
          error: 'audit gate exited 2',
          outputTail: 'Error: audit.config.json not found in /repo/root',
        },
      },
    });
    const gate = { profile: 'zeus', status: 'failed', exitCode: 2 };
    const failure = diagnoseBoardFailure({ task, orgTask, gate });
    expect(failure?.kind).toBe('config');
    expect(failure?.title).toBe('缺少 audit.config.json');
    expect(failure?.detail).toContain('audit.config.json not found');
    expect(failure?.hint).toContain('audit.config.json');
    expect(failure?.raw).toContain('not found');
  });

  it('keeps a gate config failure ahead of timeout prose in agent output', () => {
    const task = makeTask({ status: 'blocked', evidence: 'error: audit gate failed (fast): exit 2' });
    const orgTask = makeOrgTask({
      status: 'failed',
      failedKind: 'business',
      error: 'audit gate failed (fast): exit 2',
      result: {
        auditGate: {
          profile: 'fast',
          status: 'failed',
          exitCode: 2,
          outputTail: "config error: cannot read config /repo/audit.config.json: ENOENT: no such file or directory",
        },
      },
    });
    const run = makeRun({ output: 'fixed #setTimeout anchor drift; timeout handling untouched' });
    const failure = diagnoseBoardFailure({ task, orgTask, run, gate: { profile: 'fast', status: 'failed', exitCode: 2 } });
    expect(failure?.kind).toBe('config');
    expect(failure?.title).toBe('缺少 audit.config.json');
    expect(failure?.raw).toContain('ENOENT');
  });

  it('classifies run timeouts before generic exit codes', () => {
    const task = makeTask({ status: 'blocked' });
    const orgTask = makeOrgTask({
      status: 'failed',
      failedKind: 'timeout',
      error: 'apollo runtime codex timed out after 300000ms',
    });
    const run = makeRun({ timedOut: true, exitCode: null, output: 'working...\ntimed out after 300000ms' });
    const failure = diagnoseBoardFailure({ task, orgTask, run });
    expect(failure?.kind).toBe('timeout');
    expect(failure?.title).toBe('运行超时');
    expect(failure?.raw).toContain('timed out');
  });

  it('surfaces the CLI exit code from the runtime error', () => {
    const task = makeTask({ status: 'blocked' });
    const orgTask = makeOrgTask({
      status: 'failed',
      failedKind: 'business',
      error: 'apollo runtime codex exited with code 2',
    });
    const run = makeRun({ exitCode: 2, output: 'boom: missing dependency' });
    const failure = diagnoseBoardFailure({ task, orgTask, run });
    expect(failure?.kind).toBe('exit');
    expect(failure?.exitCode).toBe(2);
    expect(failure?.title).toContain('退出码 2');
    expect(failure?.detail).toContain('exited with code 2');
    expect(failure?.raw).toContain('missing dependency');
  });

  it('recognises a dispatch failure from card evidence', () => {
    const task = makeTask({ status: 'blocked', evidence: 'dispatch failed: no employee matches position' });
    const failure = diagnoseBoardFailure({ task });
    expect(failure?.kind).toBe('dispatch');
    expect(failure?.title).toBe('派发失败');
    expect(failure?.detail).toBe('no employee matches position');
  });

  it('handles a cancelled org task', () => {
    const task = makeTask({ status: 'blocked' });
    const orgTask = makeOrgTask({ status: 'cancelled', error: 'cancelled by operator' });
    const failure = diagnoseBoardFailure({ task, orgTask });
    expect(failure?.kind).toBe('cancelled');
    expect(failure?.title).toBe('运行已取消');
  });

  it('returns undefined for healthy cards', () => {
    const task = makeTask({ status: 'in_review' });
    const orgTask = makeOrgTask({ status: 'review' });
    expect(diagnoseBoardFailure({ task, orgTask })).toBeUndefined();
  });
});

describe('boardDiagnosticsForTask', () => {
  it('assembles source, gate, failure and run info without throwing on missing org task', () => {
    const task = makeTask({
      status: 'blocked',
      description: ZH_NUDGE,
      repo: '/repos/zeus',
      execution: { orgTaskId: 'org-1', repo: '/repos/zeus', baseRef: 'dev', runtimeId: 'codex' },
      assignee: { type: 'agent', id: 'agent-doubao', name: 'Doubao', baseAgentId: 'codex' },
    });
    const orgTask = makeOrgTask({
      status: 'failed',
      failedKind: 'business',
      error: 'audit gate failed (zeus): 1/3 check(s) failed, 1 required',
      workspacePath: '/tmp/worktrees/org-1',
      attempts: 1,
      outcome: {
        status: 'failed',
        attempts: 1,
        startedAt: '2026-12-18T02:00:10.000Z',
        settledAt: '2026-12-18T02:01:10.000Z',
        durationMs: 60000,
        decisions: [],
      },
      result: {
        auditGate: {
          profile: 'zeus',
          status: 'failed',
          exitCode: 1,
          summary: { total: 3, passed: 2, failed: 1, requiredFailures: 1 },
          outputTail: 'FAIL tests/a.test.ts',
        },
      },
    });
    const run = makeRun({ output: 'tail output\nFAIL tests/a.test.ts', outputTruncated: true });
    const diagnostics = boardDiagnosticsForTask(task, {
      org: { getTask: () => orgTask },
      runs: { listRuns: () => [run] },
    });
    expect(diagnostics.source.kind).toBe('nudge');
    expect(diagnostics.nudge?.pageUrl).toBe('https://app.example.com/orders');
    expect(diagnostics.gate).toMatchObject({ profile: 'zeus', status: 'failed', passed: 2, total: 3, failed: 1 });
    expect(diagnostics.failure?.kind).toBe('gate');
    expect(diagnostics.run).toMatchObject({
      orgTaskId: 'org-1',
      orgStatus: 'failed',
      runtimeId: 'codex',
      repo: '/repos/zeus',
      baseRef: 'dev',
      worktree: '/tmp/worktrees/org-1',
      attempts: 1,
    });
    expect(diagnostics.run?.outputTail).toContain('FAIL');
    expect(diagnostics.run?.outputTruncated).toBe(true);
  });

  it('emits a run summary even when the org service throws', () => {
    const task = makeTask({
      status: 'in_progress',
      execution: { orgTaskId: 'org-1', repo: '/repos/zeus', baseRef: 'dev', runtimeId: 'codex' },
      evidence: 'worktree /tmp/wt-1\nrun run-1',
    });
    const diagnostics = boardDiagnosticsForTask(task, {
      org: {
        getTask: () => {
          throw new Error('org task not found');
        },
      },
    });
    expect(diagnostics.run?.worktree).toBe('/tmp/wt-1');
    expect(diagnostics.run?.orgStatus).toBe('unknown');
    expect(diagnostics.failure).toBeUndefined();
  });
});