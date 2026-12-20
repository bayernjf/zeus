#!/usr/bin/env node
/**
 * Employee-path end-to-end suite (design-org-model-phase3 §六.7 / P3-07b).
 *
 * The legacy `e2e:m7` suite was retired because it tested the position →
 * agent-world *direct* path. Employees execute through the **apollo** arm
 * (`apollo:run-<runtime>` → worktree → CLI → gate → review), which is a
 * different mechanism. This suite covers that mechanism instead of pretending
 * the old one still exists.
 *
 * One real `dist/http/serve.js` process, one real SQLite database, one real git
 * worktree — and a fake `codebuddy` executable on PATH, so the spawned CLI is
 * deterministic (no model calls, no network) while everything zeus owns really
 * runs: roster validation, skill catalog scan, dispatch, worktree acquisition,
 * tool/grade guards, run evidence, review settlement and card sync.
 *
 * What it proves (each line is an assertion group):
 *   1. skill catalog: a SKILL.md directory is scanned at boot and its id is
 *      accepted on an employee profile; an unknown id is rejected (400).
 *   2. employee dispatch: a card assigned to `@agent:<staffId>` creates an org
 *      task that carries employeeId + the profile runtime, never a position.
 *   3. instruction assembly: the spawned argv contains the employee
 *      systemPrompt, then the SKILL.md Instructions, then the card instruction.
 *   4. worktree isolation: the CLI runs inside the task worktree and its commit
 *      is visible there; the base repo is untouched.
 *   5. review settlement: the run parks in `review`, the card projects to
 *      `in_review`, and the transition note names `employee <staffId> · <runtime>`.
 *   6. review accept loop: a dirty base checkout blocks acceptance with 409
 *      TASK_CONFLICT + `details.workspaceMerge`; the card/task stay in review
 *      across a real process restart and the worktree is kept; after cleaning
 *      the base, a retry accepts, merges the worktree commit into the base
 *      branch, and lands both task and card in `done`.
 *   7. fail-closed: `positionId` on createTask is 404 POSITION_NOT_FOUND and the
 *      removed position routes are 404 (not silently alive).
 *   8. deferred #48 accept semantics: an agent that leaves untracked work but
 *      makes no commit is refused with 409 TASK_CONFLICT and
 *      `workspaceMerge.status=no-commit`; a clean no-op run still settles as
 *      `up-to-date` and does not move the base branch. The committed case is
 *      the merge loop in group 6.
 *
 * Run: `npm run e2e:employee` (after `npm run build`; node 24 recommended).
 * Evidence stays in a temp dir; pass `--keep` to print and keep it.
 */
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import net from 'node:net';

const SCRIPT_DIR = fileURLToPath(new URL('.', import.meta.url));
const ZEUS_ROOT = resolve(SCRIPT_DIR, '..');
const SERVE_ENTRY = join(ZEUS_ROOT, 'dist', 'http', 'serve.js');
const KEEP = process.argv.includes('--keep');

const TOKEN = 'zeus-e2e-employee-token';
const RUNTIME_ID = 'codebuddy';
const SYSTEM_PROMPT = 'E2E-SYSTEM-PROMPT: you are the employee e2e runner.';
const SKILL_MARKER = 'E2E-SKILL-INSTRUCTIONS-MARKER';
const CARD_INSTRUCTION = 'E2E-CARD-INSTRUCTION: write the proof file and commit it.';

const log = (...args) => console.log('[e2e:employee]', ...args);
const sleep = (ms) => new Promise(resolveSleep => setTimeout(resolveSleep, ms));

let failures = 0;
function check(name, condition, detail = '') {
  if (condition) {
    log(`PASS ${name}`);
  } else {
    failures += 1;
    log(`FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolvePort(port));
    });
  });
}

function git(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'zeus-e2e',
      GIT_AUTHOR_EMAIL: 'e2e@local.test',
      GIT_COMMITTER_NAME: 'zeus-e2e',
      GIT_COMMITTER_EMAIL: 'e2e@local.test',
      GIT_CONFIG_NOSYSTEM: '1',
    },
  }).trim();
}

// ── fixture: base repo, skill directory, fake CLI ────────────────────────────

function makeRepo(root) {
  const repo = join(root, 'repo');
  mkdirSync(repo, { recursive: true });
  git(['init', '-q', '-b', 'main'], repo);
  writeFileSync(join(repo, 'README.md'), '# e2e base repo\n');
  git(['add', '-A'], repo);
  git(['commit', '-q', '-m', 'base'], repo);
  return repo;
}

function makeSkills(root) {
  const dir = join(root, 'skills', 'docs');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'SKILL.md'),
    [
      '---',
      'name: docs',
      'description: 写文档与证据文件的能力（e2e 夹具）',
      'version: 0.1.0',
      'tags: [docs]',
      '---',
      `# Docs skill`,
      '',
      `${SKILL_MARKER} — always write the proof file before committing.`,
      '',
    ].join('\n'),
  );
  return join(root, 'skills');
}

function makeFakeCli(root, runtimeId) {
  const binDir = join(root, 'bin');
  mkdirSync(binDir, { recursive: true });
  const bin = join(binDir, runtimeId);
  writeFileSync(
    bin,
    [
      '#!/bin/sh',
      '# deterministic stand-in for the real CLI: records argv, writes a file, commits.',
      '# E2E-NO-OP leaves the worktree untouched (a clean no-op); E2E-NO-COMMIT',
      '# writes a deliverable but never commits it (deferred #48).',
      'set -e',
      'case "$*" in',
      '  *E2E-NO-OP*) echo "fake CLI no-op"; exit 0 ;;',
      '  *E2E-NO-COMMIT*)',
      '    printf "uncommitted employee work\\n" > e2e-uncommitted-proof.txt',
      '    echo "fake CLI left the deliverable uncommitted"',
      '    exit 0',
      '    ;;',
      'esac',
      '{',
      '  echo "cwd=$(pwd)"',
      '  for arg in "$@"; do echo "arg=$arg"; done',
      '} > .zeus-e2e-argv.txt',
      'printf "employee e2e proof\\n" > e2e-employee-proof.txt',
      'git add -A >/dev/null 2>&1',
      'git -c user.name=zeus-e2e -c user.email=e2e@local.test -c commit.gpgsign=false commit -q -m "employee e2e run" >/dev/null',
      'echo "fake CLI completed"',
      '',
    ].join('\n'),
  );
  chmodSync(bin, 0o755);
  return binDir;
}

// ── server lifecycle ─────────────────────────────────────────────────────────

async function waitHealth(baseUrl, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  throw new Error(`server did not become healthy within ${timeoutMs}ms`);
}

function startServer({ env, logFile }) {
  const child = spawn(process.execPath, [SERVE_ENTRY], {
    cwd: ZEUS_ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let buffer = '';
  const capture = chunk => {
    buffer += String(chunk);
    if (buffer.length > 200_000) buffer = buffer.slice(-100_000);
  };
  child.stdout.on('data', capture);
  child.stderr.on('data', capture);
  child.on('exit', code => {
    writeFileSync(logFile, `${buffer}\n[exit ${code}]\n`);
  });
  return { child, getLog: () => buffer };
}

async function stopServer(server) {
  if (server.child.exitCode !== null) return;
  server.child.kill('SIGTERM');
  const deadline = Date.now() + 10_000;
  while (server.child.exitCode === null && Date.now() < deadline) await sleep(100);
  if (server.child.exitCode === null) server.child.kill('SIGKILL');
}

// ── HTTP helper ──────────────────────────────────────────────────────────────

function makeApi(baseUrl) {
  return async function api(path, { method = 'GET', body, expect } = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }
    if (expect !== undefined && res.status !== expect) {
      throw new Error(`${method} ${path} → ${res.status} (expected ${expect}): ${text.slice(0, 400)}`);
    }
    return { status: res.status, body: parsed };
  };
}

/** Poll the card's sync endpoint until the run leaves todo/in_progress. */
async function waitForCardReview(api, cardId, timeoutMs = 90_000) {
  let synced = null;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await api(`/api/v1/board/tasks/${cardId}/sync`, { method: 'POST' });
    synced = res.body?.task ?? res.body;
    const status = synced?.status;
    if (status && status !== 'in_progress' && status !== 'todo') break;
    await sleep(500);
  }
  return synced;
}

// ── main ─────────────────────────────────────────────────────────────────────

async function main() {
  if (!existsSync(SERVE_ENTRY)) {
    throw new Error(`missing ${SERVE_ENTRY}; run \`npm run build\` first`);
  }

  const root = mkdtempSync(join(tmpdir(), 'zeus-e2e-employee-'));
  const repo = makeRepo(root);
  const skillsDir = makeSkills(root);
  const binDir = makeFakeCli(root, RUNTIME_ID);
  const dbFile = join(root, 'zeus.sqlite');
  const workspaceRoot = join(root, 'workspaces');
  const logFile = join(root, 'serve.log');
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  log(`fixture root ${root}`);

  const env = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ''}`,
    ZEUS_HOST: '127.0.0.1',
    ZEUS_PORT: String(port),
    ZEUS_INTERNAL_TOKEN: TOKEN,
    ZEUS_DB_FILE: dbFile,
    ZEUS_SKILLS_DIR: skillsDir,
    ZEUS_WORKSPACE_ROOT: workspaceRoot,
    ZEUS_WORKSPACE_ALLOWED_REPOS: repo,
    // One hour: the scheduler must not inject goal tasks during the run.
    ZEUS_ORG_SCHEDULER_INTERVAL_MS: '3600000',
  };
  delete env.NODE_ENV; // production would refuse to boot without a real RSK
  delete env.ZEUS_AUDIT_GATE_CLI;
  delete env.ZEUS_AUDIT_GATE_CONFIG;
  delete env.ZEUS_APOLLO_ARM;

  let server = startServer({ env, logFile });
  try {
    await waitHealth(baseUrl);
    const api = makeApi(baseUrl);

    // 1 ── org → team
    const org = (await api('/api/v1/org/organizations', {
      method: 'POST',
      body: { name: 'E2E 验证组织', code: 'eze' },
      expect: 201,
    })).body;
    check('org created with code', org.code === 'eze', JSON.stringify(org));

    const team = (await api('/api/v1/org/teams', {
      method: 'POST',
      body: { organizationId: org.id, name: '验证组' },
      expect: 201,
    })).body;
    check('team created', Boolean(team.id));

    const owner = (await api('/api/v1/org/employees', {
      method: 'POST',
      body: {
        organizationId: org.id,
        teamId: team.id,
        name: '验证负责人',
        type: 'human',
        authority: { org: 'owner' },
      },
      expect: 201,
    })).body;
    check('human owner created', owner.authority?.org === 'owner', JSON.stringify(owner.authority));

    // 2 ── skill catalog guards
    const ghost = await api('/api/v1/org/employees', {
      method: 'POST',
      body: {
        organizationId: org.id,
        teamId: team.id,
        name: '幽灵技能员工',
        type: 'agent',
        profile: { runtimeId: RUNTIME_ID, skills: ['ghost-skill'] },
      },
    });
    check(
      'unknown skill id rejected',
      ghost.status === 400 && ghost.body?.code === 'VALIDATION_FAILED',
      `${ghost.status} ${JSON.stringify(ghost.body)}`,
    );

    // 3 ── employee
    const employee = (await api('/api/v1/org/employees', {
      method: 'POST',
      body: {
        organizationId: org.id,
        teamId: team.id,
        name: '执行专员',
        type: 'agent',
        profile: {
          role: 'executor',
          runtimeId: RUNTIME_ID,
          systemPrompt: SYSTEM_PROMPT,
          skills: ['docs'],
          concurrency: 1,
        },
      },
      expect: 201,
    })).body;
    check('employee staffId follows org code', /^eze\d+$/.test(employee.staffId ?? ''), employee.staffId);

    const roster = (await api(`/api/v1/org/employees?organizationId=${encodeURIComponent(org.id)}`, {
      expect: 200,
    })).body;
    const listed = (Array.isArray(roster) ? roster : roster.employees ?? []).find(e => e.id === employee.id);
    check(
      'employee profile round-trips skills',
      JSON.stringify(listed?.profile?.skills) === JSON.stringify(['docs']),
      JSON.stringify(listed?.profile),
    );

    // 4 ── card + run
    const card = (await api('/api/v1/board/tasks', {
      method: 'POST',
      body: {
        title: 'E2E employee run',
        description: 'exercise the employee execution path end to end',
        repo,
        organizationId: org.id,
        assignee: `@agent:${employee.staffId}`,
      },
      expect: 201,
    })).body;
    check('card assigned to employee', card.assignee?.type === 'agent' && card.assignee?.id === employee.staffId);

    await api(`/api/v1/board/tasks/${card.id}/run`, {
      method: 'POST',
      body: { instruction: CARD_INSTRUCTION, review: true },
      expect: 202,
    });

    // 5 ── wait for settlement
    const synced = await waitForCardReview(api, card.id);
    check('card reaches in_review', synced?.status === 'in_review', `status=${synced?.status}`);
    check('card links a run', Boolean(synced?.execution?.orgTaskId), JSON.stringify(synced?.execution));

    const orgTaskId = synced?.execution?.orgTaskId;
    const orgTask = (await api(`/api/v1/org/tasks/${orgTaskId}`, { expect: 200 })).body;
    check('org task parked in review', orgTask.status === 'review', orgTask.status);
    check('org task carries employeeId', Boolean(orgTask.employeeId), String(orgTask.employeeId));
    check('org task carries expected employee', orgTask.employeeId === employee.id, `${orgTask.employeeId} vs ${employee.id}`);
    check('org task runtime is the profile runtime', orgTask.assignedAgentId === RUNTIME_ID, orgTask.assignedAgentId);
    const note = (orgTask.transitions ?? []).map(t => t.note ?? '').join(' | ');
    check(
      'transition note names employee + runtime',
      note.includes(`employee ${employee.staffId}`) && note.includes(RUNTIME_ID),
      note,
    );

    // 6 ── instruction assembly + worktree isolation
    const workspacePath = orgTask.workspacePath;
    check(
      'task has an isolated worktree',
      typeof workspacePath === 'string' && realpathSync(workspacePath).startsWith(realpathSync(workspaceRoot)),
      String(workspacePath),
    );
    const argvFile = join(workspacePath ?? '/nonexistent', '.zeus-e2e-argv.txt');
    const argvDump = existsSync(argvFile) ? readFileSync(argvFile, 'utf8') : '';
    check('fake CLI ran inside the task worktree', argvDump.includes(`cwd=${workspacePath}`), argvDump.slice(0, 200));
    check('argv carries the employee systemPrompt', argvDump.includes(SYSTEM_PROMPT));
    check('argv carries the SKILL.md instructions', argvDump.includes(SKILL_MARKER));
    check('argv carries the card instruction', argvDump.includes(CARD_INSTRUCTION));
    check(
      'systemPrompt precedes skill instructions',
      argvDump.indexOf(SYSTEM_PROMPT) < argvDump.indexOf(SKILL_MARKER),
    );
    check(
      'skill instructions precede the card instruction',
      argvDump.indexOf(SKILL_MARKER) < argvDump.indexOf(CARD_INSTRUCTION),
    );

    const proof = join(workspacePath ?? '/nonexistent', 'e2e-employee-proof.txt');
    check('CLI wrote the proof file in the worktree', existsSync(proof));
    if (workspacePath && existsSync(workspacePath)) {
      const status = git(['status', '--porcelain'], workspacePath);
      check('worktree is clean after the run', status === '', status.slice(0, 200));
      const head = git(['log', '-1', '--pretty=%s'], workspacePath);
      check('run commit landed on the worktree', head === 'employee e2e run', head);
    }
    const baseHead = git(['log', '-1', '--pretty=%s'], repo);
    check('base repo untouched', baseHead === 'base', baseHead);

    // 8 ── review accept closed loop + merge-blocked persistence
    // A dirty tracked change in the base checkout must block acceptance; the
    // card and task stay in review across a real process restart, and a clean
    // retry merges the worktree commit back into the base branch.
    writeFileSync(join(repo, 'README.md'), '# e2e base repo\nlocal uncommitted change\n');
    const dirtyAccept = await api(`/api/v1/board/tasks/${card.id}/review/accept`, {
      method: 'POST',
      body: { reviewer: owner.staffId },
    });
    check(
      'dirty base blocks accept with 409 TASK_CONFLICT',
      dirtyAccept.status === 409 && dirtyAccept.body?.code === 'TASK_CONFLICT',
      `${dirtyAccept.status} ${JSON.stringify(dirtyAccept.body)}`,
    );
    check(
      'blocked accept reports workspaceMerge=dirty',
      dirtyAccept.body?.details?.workspaceMerge?.status === 'dirty',
      JSON.stringify(dirtyAccept.body?.details),
    );
    const blockedCard = (await api(`/api/v1/board/tasks/${card.id}`, { expect: 200 })).body;
    check('blocked accept keeps card in_review', blockedCard.status === 'in_review', blockedCard.status);
    const blockedTask = (await api(`/api/v1/org/tasks/${orgTaskId}`, { expect: 200 })).body;
    check('blocked accept keeps org task in review', blockedTask.status === 'review', blockedTask.status);
    check(
      'blocked accept keeps the worktree',
      typeof workspacePath === 'string' && existsSync(workspacePath),
      String(workspacePath),
    );

    await stopServer(server);
    server = startServer({ env, logFile });
    await waitHealth(baseUrl);
    const persistedCard = (await api(`/api/v1/board/tasks/${card.id}`, { expect: 200 })).body;
    check('blocked card stays in_review after restart', persistedCard.status === 'in_review', persistedCard.status);
    check(
      'blocked card keeps its execution link after restart',
      persistedCard.execution?.orgTaskId === orgTaskId,
      JSON.stringify(persistedCard.execution),
    );
    const persistedTask = (await api(`/api/v1/org/tasks/${orgTaskId}`, { expect: 200 })).body;
    check('blocked org task stays in review after restart', persistedTask.status === 'review', persistedTask.status);

    writeFileSync(join(repo, 'README.md'), '# e2e base repo\n');
    const accepted = await api(`/api/v1/board/tasks/${card.id}/review/accept`, {
      method: 'POST',
      body: { reviewer: owner.staffId },
    });
    check('clean retry accepts the review', accepted.status === 200, `${accepted.status} ${JSON.stringify(accepted.body)}`);
    const acceptedCard = accepted.body?.task ?? accepted.body;
    check('card reaches done after accept', acceptedCard?.status === 'done', acceptedCard?.status);
    const acceptedTask = (await api(`/api/v1/org/tasks/${orgTaskId}`, { expect: 200 })).body;
    check('org task reaches done after accept', acceptedTask.status === 'done', acceptedTask.status);
    check(
      'org task records workspaceMerge=merged',
      acceptedTask.result?.workspaceMerge?.status === 'merged',
      JSON.stringify(acceptedTask.result?.workspaceMerge),
    );
    check('merged run file is present on the base branch', existsSync(join(repo, 'e2e-employee-proof.txt')));
    const mergedBaseHead = git(['log', '-1', '--pretty=%s'], repo);
    check('base branch head moved to a merge commit', mergedBaseHead.startsWith('Merge '), mergedBaseHead);

    // 8 ── deferred #48: no-commit / clean no-op accept semantics
    // The committed case just settled above. Now exercise the two cases the
    // HEAD==base test alone cannot tell apart: untracked deliverables without
    // a commit must block accept; a clean no-op may settle up-to-date.
    const uncommittedCard = (await api('/api/v1/board/tasks', {
      method: 'POST',
      body: {
        title: 'E2E no-commit run',
        description: 'leave a deliverable uncommitted so accept must block',
        repo,
        organizationId: org.id,
        assignee: `@agent:${employee.staffId}`,
      },
      expect: 201,
    })).body;
    await api(`/api/v1/board/tasks/${uncommittedCard.id}/run`, {
      method: 'POST',
      body: { instruction: 'E2E-NO-COMMIT: write the deliverable but do not commit it.', review: true },
      expect: 202,
    });
    const uncommittedSynced = await waitForCardReview(api, uncommittedCard.id);
    check(
      'no-commit run reaches in_review',
      uncommittedSynced?.status === 'in_review',
      `status=${uncommittedSynced?.status}`,
    );
    const uncommittedTaskId = uncommittedSynced?.execution?.orgTaskId;
    const uncommittedTask = (await api(`/api/v1/org/tasks/${uncommittedTaskId}`, { expect: 200 })).body;
    const uncommittedWorkspace = uncommittedTask.workspacePath;
    check(
      'no-commit run leaves the deliverable untracked in its worktree',
      typeof uncommittedWorkspace === 'string'
        && existsSync(join(uncommittedWorkspace, 'e2e-uncommitted-proof.txt')),
      String(uncommittedWorkspace),
    );
    check(
      'no-commit worktree HEAD still equals the base ref',
      typeof uncommittedWorkspace === 'string'
        && git(['rev-parse', 'HEAD'], uncommittedWorkspace) === git(['rev-parse', 'HEAD'], repo),
    );
    const blockedNoCommit = await api(`/api/v1/board/tasks/${uncommittedCard.id}/review/accept`, {
      method: 'POST',
      body: { reviewer: owner.staffId },
    });
    check(
      'no-commit blocks accept with 409 TASK_CONFLICT',
      blockedNoCommit.status === 409 && blockedNoCommit.body?.code === 'TASK_CONFLICT',
      `${blockedNoCommit.status} ${JSON.stringify(blockedNoCommit.body)}`,
    );
    check(
      'blocked no-commit reports workspaceMerge=no-commit',
      blockedNoCommit.body?.details?.workspaceMerge?.status === 'no-commit',
      JSON.stringify(blockedNoCommit.body?.details),
    );
    check(
      'blocked no-commit explains the untracked-only case',
      String(blockedNoCommit.body?.message ?? '').includes(
        'workspace merge blocked (no-commit: worktree has untracked files but no commit beyond the base ref)',
      ),
      String(blockedNoCommit.body?.message ?? ''),
    );
    const blockedNoCommitCard = (await api(`/api/v1/board/tasks/${uncommittedCard.id}`, { expect: 200 })).body;
    check(
      'blocked no-commit keeps the card in_review',
      blockedNoCommitCard.status === 'in_review',
      blockedNoCommitCard.status,
    );
    const blockedNoCommitTask = (await api(`/api/v1/org/tasks/${uncommittedTaskId}`, { expect: 200 })).body;
    check(
      'blocked no-commit keeps the org task in review',
      blockedNoCommitTask.status === 'review',
      blockedNoCommitTask.status,
    );
    check(
      'blocked no-commit keeps the worktree',
      typeof uncommittedWorkspace === 'string' && existsSync(uncommittedWorkspace),
      String(uncommittedWorkspace),
    );
    check('blocked no-commit never reached the base branch', !existsSync(join(repo, 'e2e-uncommitted-proof.txt')));

    const noopCard = (await api('/api/v1/board/tasks', {
      method: 'POST',
      body: {
        title: 'E2E clean no-op run',
        description: 'produce nothing so the worktree equals the base ref',
        repo,
        organizationId: org.id,
        assignee: `@agent:${employee.staffId}`,
      },
      expect: 201,
    })).body;
    await api(`/api/v1/board/tasks/${noopCard.id}/run`, {
      method: 'POST',
      body: { instruction: 'E2E-NO-OP: do nothing and exit cleanly.', review: true },
      expect: 202,
    });
    const noopSynced = await waitForCardReview(api, noopCard.id);
    check('clean no-op run reaches in_review', noopSynced?.status === 'in_review', `status=${noopSynced?.status}`);
    const noopTaskId = noopSynced?.execution?.orgTaskId;
    const noopTask = (await api(`/api/v1/org/tasks/${noopTaskId}`, { expect: 200 })).body;
    check(
      'clean no-op worktree is clean',
      typeof noopTask.workspacePath === 'string' && git(['status', '--porcelain'], noopTask.workspacePath) === '',
      String(noopTask.workspacePath),
    );
    const baseHeadBeforeNoop = git(['rev-parse', 'HEAD'], repo);
    const noopAccepted = await api(`/api/v1/board/tasks/${noopCard.id}/review/accept`, {
      method: 'POST',
      body: { reviewer: owner.staffId },
    });
    check(
      'clean no-op accept succeeds',
      noopAccepted.status === 200,
      `${noopAccepted.status} ${JSON.stringify(noopAccepted.body)}`,
    );
    const noopAcceptedCard = noopAccepted.body?.task ?? noopAccepted.body;
    check('clean no-op card reaches done', noopAcceptedCard?.status === 'done', noopAcceptedCard?.status);
    const noopAcceptedTask = (await api(`/api/v1/org/tasks/${noopTaskId}`, { expect: 200 })).body;
    check(
      'clean no-op records workspaceMerge=up-to-date',
      noopAcceptedTask.result?.workspaceMerge?.status === 'up-to-date',
      JSON.stringify(noopAcceptedTask.result?.workspaceMerge),
    );
    check(
      'clean no-op leaves the base branch where it was',
      git(['rev-parse', 'HEAD'], repo) === baseHeadBeforeNoop,
    );

    // 7 ── fail-closed
    const legacy = await api('/api/v1/org/tasks', {
      method: 'POST',
      body: { organizationId: org.id, title: 'legacy position task', payload: { x: 1 }, positionId: 'pos:nope' },
    });
    check(
      'positionId on createTask is fail-closed',
      legacy.status === 404 && legacy.body?.code === 'POSITION_NOT_FOUND',
      `${legacy.status} ${JSON.stringify(legacy.body)}`,
    );
    const removed = await api('/api/v1/org/positions', {
      method: 'POST',
      body: { organizationId: org.id, name: 'x' },
    });
    check('position create route is gone', removed.status === 404, String(removed.status));

    log(`evidence: ${root}`);
  } finally {
    await stopServer(server);
    if (!KEEP) {
      // Keep the log readable one last time before the dir disappears.
      const logBody = server.getLog();
      if (failures > 0) log(`server log tail:\n${logBody.slice(-3000)}`);
      rmSync(root, { recursive: true, force: true });
    } else {
      log(`kept fixture at ${root} (serve log: ${logFile})`);
    }
  }

  if (failures > 0) {
    log(`${failures} assertion(s) failed`);
    process.exitCode = 1;
  } else {
    log('all assertions passed');
    process.exitCode = 0;
  }
}

main().catch(error => {
  log(`ERROR ${error instanceof Error ? error.message : String(error)}`);
  if (error instanceof Error && error.stack) console.error(error.stack);
  process.exitCode = 1;
});