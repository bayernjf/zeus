import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * The acceptance criterion for the apollo arm is "no second execution path". A grep in review is not
 * a guarantee: a new module can import `node:child_process` any day and nothing fails. This test pins
 * the boundary to an explicit allow-list, so widening it is a visible, reviewable edit instead of a
 * silent one.
 *
 * `host-spawn.ts` is the only place allowed to start an agent run. The others run
 * read-only probes — `--version`, `--help`, account discovery — or git metadata
 * for the review gate, and cannot carry an instruction or a worktree run.
 */
const ALLOWED: Record<string, string> = {
  'host-spawn.ts': 'the single execution boundary: starts the runtime for a dispatched run',
  'agent-runtime/index.ts': 'spawnSync(`codex --version`) for the local runtime probe',
  'agent-runtime/catalog.ts': 'execFile/spawn probes for `--version` and `--help` discovery',
  'agent-runtime/doctor.ts': 'execFile probes behind the doctor report',
  'policy/connectors.ts': 'read-only account discovery / connector preflight commands',
  'control-plane/worktree-git.ts': 'git metadata only: diff/commit/reset for the human review gate, never a runtime command',
  'repo-catalog.ts': 'git metadata only: branch/head/dirty for the repo picker, never a runtime command',
};

const ROOT = fileURLToPath(new URL('../src/execution/apollo', import.meta.url));

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(entry => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return walk(path);
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
  });
}

describe('apollo child-process boundary', () => {
  it('confines node:child_process to the execution boundary and the documented probes', () => {
    const importers = walk(ROOT)
      .filter(path => /from 'node:child_process'/.test(readFileSync(path, 'utf8')))
      .map(path => path.slice(ROOT.length + 1).split('\\').join('/'))
      .sort();

    expect(importers).toEqual(Object.keys(ALLOWED).sort());
  });

  it('does not reintroduce a second code runner', () => {
    // apollo shipped its own `executeCodexPlan` / `runCodexProcess`. zeus runs tasks through
    // `executor.ts` + the injected spawn, so the migrated copy of that runner was dropped. Bringing
    // it back would mean two processes could answer the same run.
    const secondRunner = walk(ROOT).filter(path => /export (async function executeCodexPlan|const runCodexProcess)/.test(readFileSync(path, 'utf8')));
    expect(secondRunner).toEqual([]);
  });
});
