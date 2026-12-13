/**
 * Host-side process spawn for the apollo execution module.
 *
 * This is the ONLY place in the apollo arm that touches node:child_process.
 * It is injected into ApolloOrgTaskExecutor by the host (serve.ts), never
 * imported by the executor/invoker. Keeping it here makes the boundary
 * auditable: grep for node:child_process under execution/apollo/ stays clean.
 */
import { spawn } from 'node:child_process';
import { resolveExecutablePath } from './agent-runtime/catalog.js';
import type { ApolloSpawn, ApolloSpawnResult } from './executor.js';

export const hostSpawn: ApolloSpawn = (command, opts) =>
  new Promise<ApolloSpawnResult>(resolve => {
    const startedAt = new Date().toISOString();
    const [binary, ...args] = command;
    if (!binary) {
      resolve({ exitCode: null, output: 'apollo: empty command', timedOut: false, startedAt, completedAt: startedAt });
      return;
    }
    // Discovery already accepts the install directories a daemon's PATH misses
    // (`~/.local/bin`, per-version node bins). Spawning the bare name would make
    // every one of those Agents fail with ENOENT right after being listed, so
    // the same resolver decides what actually runs. An unresolvable name is
    // passed through untouched: some commands are shell builtins or intentionally
    // resolved later, and the spawn error is the honest report for those.
    const executable = resolveExecutablePath(binary) ?? binary;
    // stdin is '/dev/null', not an open pipe: the agent CLIs treat a piped
    // stdin as "instructions follow" and block on EOF forever, which is how a
    // codex run hung for minutes with no output and no exit. They also must
    // never inherit a TTY, so all three descriptors are explicit.
    // Zeus's own model credentials (MODEL_HUB_*) must not reach the agent
    // runtime: auriga resolves env hub before ~/.auriga/model.json, so leaking
    // the decision-backend hub made it pick the wrong project/model (ark plan,
    // invalid subscription) instead of the configured agent model.
    // A Profile may supply environment (a CLI reads its own config from env).
    // Merge before the strip below so hub credentials can never be smuggled in
    // through a Profile.
    const env = { ...process.env, ...(opts.env ?? {}) };
    for (const key of ['MODEL_HUB_URL', 'MODEL_HUB_TOKEN', 'MODEL_HUB_BASE_URL', 'MODEL_HUB_API_KEY', 'MODEL_NAME']) {
      delete env[key];
    }
    const child = spawn(executable, args, {
      cwd: opts.cwd,
      signal: opts.signal,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
    });
    let output = '';
    let timedOut = false;
    child.stdout?.on('data', chunk => { output += String(chunk); });
    child.stderr?.on('data', chunk => { output += String(chunk); });
    // Wall-clock budget comes from ctx.remainingMs; the runner aborts via the
    // signal, so no second timer is needed here.
    opts.signal.addEventListener('abort', () => { timedOut = true; });
    child.on('close', (code, signal) => {
      resolve({
        exitCode: code,
        ...(signal ? { signal } : {}),
        timedOut,
        output,
        startedAt,
        completedAt: new Date().toISOString(),
      });
    });
    child.on('error', error => {
      resolve({
        exitCode: null,
        output: `${output}\napollo spawn error: ${error.message}`,
        timedOut,
        startedAt,
        completedAt: new Date().toISOString(),
      });
    });
  });
