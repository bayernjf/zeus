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

/** Grace period between SIGTERM and the SIGKILL escalation on the process group. */
const SIGKILL_ESCALATION_MS = 2000;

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
    // `envMode: 'replace'` hands the child exactly the caller's environment —
    // the chat one-shot path builds a buildChatChildEnv allow-list and must not
    // inherit the host's ZEUS_*TOKEN*, DB paths or cloud credentials.
    let env: NodeJS.ProcessEnv;
    if (opts.envMode === 'replace') {
      env = { ...(opts.env ?? {}) };
    } else {
      env = { ...process.env, ...(opts.env ?? {}) };
      for (const key of ['MODEL_HUB_URL', 'MODEL_HUB_TOKEN', 'MODEL_HUB_BASE_URL', 'MODEL_HUB_API_KEY', 'MODEL_NAME']) {
        delete env[key];
      }
    }
    // Detached: the child leads its own process group so a timeout/cancel can
    // take any grandchildren (agent CLIs that spawn helpers) down with it. The
    // abort is handled explicitly rather than through spawn's `signal` option,
    // which emits an ABORT_ERR 'error' before our own abort listener sets the
    // flag and misclassifies the run as a spawn failure.
    const child = spawn(executable, args, {
      cwd: opts.cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env,
      detached: true,
    });
    let output = '';
    let settled = false;
    let killTimer: NodeJS.Timeout | undefined;

    const signalGroup = (sig: NodeJS.Signals): void => {
      if (child.pid === undefined) {
        try {
          child.kill(sig);
        } catch {
          // The child is already gone.
        }
        return;
      }
      try {
        process.kill(-child.pid, sig);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        // ESRCH: the group is already gone. EPERM: we lost permission to signal
        // it. Neither is fatal — fall back to the direct child.
        if (code !== 'ESRCH' && code !== 'EPERM') throw error;
        try {
          child.kill(sig);
        } catch {
          // The child is already gone.
        }
      }
    };

    const settle = (result: ApolloSpawnResult): void => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const onAbort = (): void => {
      // SIGTERM the group, then escalate to SIGKILL so grandchildren that
      // ignore SIGTERM are reaped too and cannot keep writing into the worktree.
      try {
        signalGroup('SIGTERM');
      } catch {
        // A dead or foreign group must not escape into the abort listener.
      }
      if (killTimer) clearTimeout(killTimer);
      killTimer = setTimeout(() => {
        killTimer = undefined;
        try {
          signalGroup('SIGKILL');
        } catch {
          // Never let a signalling failure escape a timer callback.
        }
      }, SIGKILL_ESCALATION_MS);
      killTimer.unref();
    };

    opts.signal.addEventListener('abort', onAbort);
    if (opts.signal.aborted) onAbort();

    child.stdout?.on('data', chunk => { output += String(chunk); });
    child.stderr?.on('data', chunk => { output += String(chunk); });
    child.on('close', (code, signal) => {
      // Keep the SIGKILL escalation when the abort caused this exit: the direct
      // child leaving on SIGTERM must not strand SIGTERM-ignoring grandchildren.
      if (!opts.signal.aborted && killTimer) clearTimeout(killTimer);
      settle({
        exitCode: code,
        ...(signal ? { signal } : {}),
        timedOut: opts.signal.aborted,
        output,
        startedAt,
        completedAt: new Date().toISOString(),
      });
    });
    child.on('error', error => {
      if (killTimer) clearTimeout(killTimer);
      settle({
        exitCode: null,
        output: `${output}\napollo spawn error: ${error.message}`,
        timedOut: opts.signal.aborted,
        startedAt,
        completedAt: new Date().toISOString(),
      });
    });
  });
