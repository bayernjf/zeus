/**
 * T0-M2 audit gate tests: the themis profile runs inside the worktree, its
 * report lands in `.themis/<profile>/`, a pass is recorded on the done task,
 * and a required failure blocks the run while the worktree is still archived.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAuditGate, type AuditGate } from './audit-gate.js';
import { GitWorktreeManager } from './workspace/git-worktree.js';
import { OrgService, type OrgTaskExecutor } from './index.js';
import type { Employee } from './roster.js';

const OPS_EMPLOYEE_ID = 'emp-ops-1';
function opsEmployee(organizationId: string): Employee[] {
  return [{
    format: 'zeus-employee', version: 1, id: OPS_EMPLOYEE_ID, organizationId,
    staffId: 'ops001', name: 'Ops', nameNorm: 'ops', type: 'agent', status: 'active',
    profile: { runtimeId: 'agent-1' },
    createdAt: '2026-12-05T00:00:00.000Z', updatedAt: '2026-12-05T00:00:00.000Z',
  }];
}

const created: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  created.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeRepo(): string {
  const dir = tempDir('zeus-gate-repo-');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: dir, stdio: 'pipe' });
  git('init', '-q');
  writeFileSync(join(dir, 'README.md'), 'base\n');
  git('add', '.');
  git('commit', '-qm', 'init');
  return dir;
}

function setupService(workspaces: GitWorktreeManager, auditGate: AuditGate) {
  let currentOrgId = '';
  let seq = 0;
  const service = new OrgService({
    workspaces,
    auditGate,
    clock: () => new Date().toISOString(),
    newId: prefix => `${prefix}-${++seq}`,
    roster: {
      getEmployee: id => opsEmployee(currentOrgId).find(e => e.id === id),
      listEmployees: orgId => opsEmployee(orgId),
    },
  });
  const org = service.createOrganization({ name: '门', scaleTier: 'small' });
  currentOrgId = org.id;
  return { service, org };
}

const completeExecutor: OrgTaskExecutor = { run: async () => ({ outcome: 'complete' }) };

describe('createAuditGate (T0-M2)', () => {
  it('records a passing report written inside the worktree', async () => {
    const repo = makeRepo();
    const script = join(tempDir('zeus-gate-cli-'), 'fake-themis.mjs');
    writeFileSync(
      script,
      [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "mkdirSync('.themis/fast', { recursive: true });",
        "writeFileSync('.themis/fast/report.json', JSON.stringify({ summary: { total: 1, passed: 1, failed: 0, requiredFailures: 0, optionalFailures: 0 } }));",
        'process.exitCode = 0;',
      ].join('\n'),
    );

    const gate = createAuditGate({ cli: script, config: 'audit.config.json', profile: 'fast' });
    const result = await gate(repo);

    expect(result.status).toBe('passed');
    expect(result.exitCode).toBe(0);
    expect(result.reportPath).toBe(join('.themis', 'fast', 'report.json'));
    expect(result.summary).toMatchObject({ total: 1, passed: 1, requiredFailures: 0 });
  });

  it('retains report files outside the worktree for card download', async () => {
    const repo = makeRepo();
    const script = join(tempDir('zeus-gate-cli-'), 'fake-themis.mjs');
    writeFileSync(
      script,
      [
        "import { mkdirSync, writeFileSync } from 'node:fs';",
        "mkdirSync('.themis/fast', { recursive: true });",
        "writeFileSync('.themis/fast/report.json', '{\"summary\":{\"total\":1,\"passed\":1,\"failed\":0,\"requiredFailures\":0,\"optionalFailures\":0}}');",
        "writeFileSync('.themis/fast/report.md', '# report');",
        'process.exitCode = 0;',
      ].join('\n'),
    );
    const artifactsRoot = tempDir('zeus-gate-artifacts-');

    const gate = createAuditGate({ cli: script, config: 'audit.config.json', profile: 'fast', artifactsRoot });
    const result = await gate(repo, undefined, 'task-42');

    expect(result.reports?.map(r => r.name).sort()).toEqual(['report.json', 'report.md']);
    for (const report of result.reports ?? []) {
      expect(existsSync(report.path)).toBe(true);
      expect(report.path.startsWith(artifactsRoot)).toBe(true);
    }
  });

  it('reports a non-zero exit as failed and keeps the output tail', async () => {
    const repo = makeRepo();
    const script = join(tempDir('zeus-gate-cli-'), 'fake-themis.mjs');
    writeFileSync(script, "console.error('typecheck: 2 errors'); process.exitCode = 1;\n");

    const gate = createAuditGate({ cli: script, config: 'audit.config.json', profile: 'fast' });
    const result = await gate(repo);

    expect(result.status).toBe('failed');
    expect(result.exitCode).toBe(1);
    expect(result.outputTail).toContain('typecheck: 2 errors');
  });

  it('SIGKILLs the whole process group on timeout so helper processes do not orphan (A-5)', async () => {
    const repo = makeRepo();
    const dir = tempDir('zeus-gate-timeout-');
    const pidFile = join(dir, 'grandchild.pid');
    const grandchildJs = join(dir, 'grandchild.mjs');
    const script = join(dir, 'fake-themis.mjs');
    // A helper that only exits when signalled; a direct-child SIGKILL (the old
    // behaviour) would leave it orphaned and running.
    writeFileSync(grandchildJs, 'setInterval(() => {}, 1000);\n');
    writeFileSync(
      script,
      [
        "import { spawn } from 'node:child_process';",
        "import { writeFileSync } from 'node:fs';",
        `const g = spawn(process.execPath, [${JSON.stringify(grandchildJs)}], { stdio: 'ignore' });`,
        `writeFileSync(${JSON.stringify(pidFile)}, String(g.pid));`,
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    );

    const gate = createAuditGate({ cli: script, config: 'audit.config.json', profile: 'fast', timeoutMs: 500 });
    const result = await gate(repo);

    expect(result.exitCode).toBeNull();
    expect(result.error).toContain('timed out after 500ms');

    const gpid = Number(readFileSync(pidFile, 'utf8'));
    expect(gpid).toBeGreaterThan(0);
    // The gate killed the whole group, not just the CLI: the helper must be gone.
    let alive = true;
    for (let i = 0; i < 20; i++) {
      try {
        process.kill(gpid, 0);
      } catch {
        alive = false;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    expect(alive).toBe(false);
  });
});

describe('OrgService audit gate wiring (T0-M2)', () => {
  it('settles done with the gate record attached when the gate passes', async () => {
    const repo = makeRepo();
    const manager = new GitWorktreeManager({ root: tempDir('zeus-gate-root-'), allowedRepos: [repo] });
    const gate = async () => ({
      profile: 'fast',
      status: 'passed' as const,
      exitCode: 0,
      durationMs: 12,
      reportPath: join('.themis', 'fast', 'report.json'),
    });
    const { service, org } = setupService(manager, gate);

    const task = service.createTask({
      organizationId: org.id,
      title: '过门',
      payload: {},
      employeeId: OPS_EMPLOYEE_ID,
      workspace: { baseRepo: repo, policy: 'archive' },
    });
    const result = await service.dispatch(task.id, completeExecutor);

    expect(result.task.status).toBe('done');
    const gateRecord = (result.task.result as { auditGate?: { status?: string } } | undefined)?.auditGate;
    expect(gateRecord?.status).toBe('passed');
    const artifact = (result.task.result as { workspaceArtifact?: string } | undefined)?.workspaceArtifact;
    expect(artifact).toBeDefined();
    expect(existsSync(artifact!)).toBe(true);
  });

  it('blocks a failing gate as business and still archives the worktree', async () => {
    const repo = makeRepo();
    const manager = new GitWorktreeManager({ root: tempDir('zeus-gate-root-'), allowedRepos: [repo] });
    const gate = async () => ({
      profile: 'fast',
      status: 'failed' as const,
      exitCode: 1,
      durationMs: 30,
      summary: { total: 1, passed: 0, failed: 1, requiredFailures: 1, optionalFailures: 0 },
    });
    const { service, org } = setupService(manager, gate);

    const task = service.createTask({
      organizationId: org.id,
      title: '被门挡住',
      payload: {},
      employeeId: OPS_EMPLOYEE_ID,
      workspace: { baseRepo: repo, policy: 'archive' },
    });
    const result = await service.dispatch(task.id, completeExecutor);

    expect(result.task.status).toBe('failed');
    expect(result.task.failedKind).toBe('business');
    expect(result.task.error).toMatch(/audit gate failed \(fast\): 1\/1 check\(s\) failed, 1 required/);
    const artifact = (result.task.result as { workspaceArtifact?: string } | undefined)?.workspaceArtifact;
    expect(artifact).toBeDefined();
    expect(existsSync(artifact!)).toBe(true);
  });

  it('leaves the settlement path untouched when no gate is configured', async () => {
    const repo = makeRepo();
    const manager = new GitWorktreeManager({ root: tempDir('zeus-gate-root-'), allowedRepos: [repo] });
    let currentOrgId = '';
    let seq = 0;
    const service = new OrgService({
      workspaces: manager,
      clock: () => new Date().toISOString(),
      newId: prefix => `${prefix}-${++seq}`,
      roster: {
        getEmployee: id => opsEmployee(currentOrgId).find(e => e.id === id),
        listEmployees: orgId => opsEmployee(orgId),
      },
    });
    const org = service.createOrganization({ name: '无门', scaleTier: 'small' });
    currentOrgId = org.id;

    const task = service.createTask({
      organizationId: org.id,
      title: '无门直过',
      payload: {},
      employeeId: OPS_EMPLOYEE_ID,
      workspace: { baseRepo: repo, policy: 'discard' },
    });
    const result = await service.dispatch(task.id, completeExecutor);

    expect(result.task.status).toBe('done');
    const gateRecord = (result.task.result as { auditGate?: unknown } | undefined)?.auditGate;
    expect(gateRecord).toBeUndefined();
  });

  it('does not overwrite a cancel that lands during the audit gate (A-7)', async () => {
    const repo = makeRepo();
    const manager = new GitWorktreeManager({ root: tempDir('zeus-gate-root-'), allowedRepos: [repo] });
    let cancelDuringGate: () => void = () => {};
    // The gate is the one real await after the runner has settled. Cancelling
    // inside it is the A-7 race: before the fix the settlement continued from
    // the stale running row and overwrote the cancelled row back to done.
    const gate = async () => {
      cancelDuringGate();
      return { profile: 'fast', status: 'passed' as const, exitCode: 0, durationMs: 5 };
    };
    const { service, org } = setupService(manager, gate);
    const task = service.createTask({
      organizationId: org.id,
      title: '门中取消',
      payload: {},
      employeeId: OPS_EMPLOYEE_ID,
      workspace: { baseRepo: repo, policy: 'archive' },
    });
    cancelDuringGate = () => service.cancel(task.id, 'owner cancelled mid-gate');

    const result = await service.dispatch(task.id, completeExecutor);

    expect(result.task.status).toBe('cancelled');
    expect(service.getTask(task.id).status).toBe('cancelled');
  });
});
