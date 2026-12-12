import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type AgentAdapterStatus = 'verified' | 'candidate' | 'experimental' | 'unsupported';

export type RuntimeCapabilities = {
  /** The Adapter can run a task without a human sitting at the CLI. */
  nonInteractive: boolean;
  /** The Adapter emits output incrementally instead of only at exit. */
  streaming: boolean;
  /** The Adapter emits machine-readable output rather than only prose. */
  structuredOutput: boolean;
  /** The Adapter can continue a previous session by id. */
  sessionResume: boolean;
  /** How tool permissions map onto this Runtime. */
  toolPolicy: 'native' | 'wrapper' | 'unsupported';
  /** The Adapter is expected to confine writes to the task worktree. */
  worktreeSafe: boolean;
};

export type RuntimeCommandPolicy = {
  readOnly: boolean;
  allowedTools: string[];
  blockedTools: string[];
};

export type RuntimeAdapter = {
  id: string;
  status: Exclude<AgentAdapterStatus, 'unsupported'>;
  capabilities: RuntimeCapabilities;
  /**
   * Translate a prompt + policy into argv. MUST stay pure: no file writes, no
   * process spawn, no I/O of any kind. Planning runs before the authorization
   * checks resolve, so an adapter that writes here leaves side effects on
   * rejected runs. Adapters that cannot express the prompt as argv alone
   * declare a deterministic path in buildCommand and do the write in
   * `materialize`, which the executor calls inside the spawn action.
   */
  buildCommand: (prompt: string, workspacePath: string, policy?: RuntimeCommandPolicy) => string[];
  /**
   * Optional effect hook: create whatever `buildCommand` referenced (a prompt
   * file, a config file) inside the task worktree. Called by the executor
   * immediately before spawning, never during planning, so a rejected or
   * replayed run leaves nothing behind. Must be idempotent: the executor may
   * call it again on a resume, and the spawn action replays from its cache.
   */
  materialize?: (prompt: string, workspacePath: string, policy?: RuntimeCommandPolicy) => void;
};

/**
 * A registry, not a switch. The kernel asks for an Adapter by id; adding a Runtime is a
 * registration instead of another branch in the execution path. The default entries are the
 * adapters that already existed; their commands and verification statuses are unchanged.
 */
export class RuntimeRegistry {
  private readonly adapters = new Map<string, RuntimeAdapter>();

  register(adapter: RuntimeAdapter): void {
    if (!adapter.id.trim() || adapter.id.trim() !== adapter.id) {
      throw new Error('Runtime Adapter id must be a non-empty, trimmed string.');
    }
    if (this.adapters.has(adapter.id)) {
      throw new Error(`Runtime Adapter "${adapter.id}" is already registered.`);
    }
    this.adapters.set(adapter.id, adapter);
  }

  get(id: string): RuntimeAdapter | undefined {
    return this.adapters.get(id);
  }

  list(): RuntimeAdapter[] {
    return [...this.adapters.values()];
  }

  capabilities(id: string): RuntimeCapabilities | null {
    return this.adapters.get(id)?.capabilities ?? null;
  }

  status(id: string): AgentAdapterStatus {
    return this.adapters.get(id)?.status ?? 'unsupported';
  }
}

export const runtimeRegistry = new RuntimeRegistry();

/**
 * Deterministic prompt-file path for the opencode driver, inside the task
 * worktree. Deterministic on purpose: a resume replans the same argv, so a
 * random name would make the plan differ between attempts.
 */
function opencodePromptFile(workspacePath: string): string {
  return join(workspacePath, '.apollo', 'opencode-prompt.md');
}

runtimeRegistry.register({
  id: 'codex',
  status: 'verified',
  capabilities: {
    nonInteractive: true,
    streaming: true,
    structuredOutput: true,
    sessionResume: false,
    toolPolicy: 'native',
    worktreeSafe: true,
  },
  // Adapters with status 'verified' have passed a locally exercised execution contract.
  // Candidate adapters are present but not yet verified end-to-end.
  buildCommand: (prompt, cwd, policy) => ['codex', 'exec', '--json', '--ephemeral', '--sandbox', policy?.readOnly ? 'read-only' : 'workspace-write', '--cd', cwd, prompt],
});

runtimeRegistry.register({
  id: 'claude-code',
  status: 'candidate',
  capabilities: {
    nonInteractive: true,
    streaming: false,
    structuredOutput: true,
    sessionResume: false,
    toolPolicy: 'native',
    worktreeSafe: true,
  },
  // Claude Code has no `--cwd` flag; the working directory is set by the spawn cwd option.
  // `--dangerously-skip-permissions` avoids interactive approval prompts in the isolated task workspace.
  // `--output-format json` gives structured output parseable by the same runner as Codex.
  buildCommand: (prompt, _cwd, policy) => {
    const allowedTools = policy?.allowedTools.length ? policy.allowedTools.join(',') : 'Read,Write,Edit,Bash';
    return ['claude', '-p', prompt, '--allowedTools', allowedTools, '--dangerously-skip-permissions', '--output-format', 'json'];
  },
});

runtimeRegistry.register({
  id: 'aider',
  status: 'candidate',
  capabilities: {
    nonInteractive: true,
    streaming: false,
    structuredOutput: false,
    sessionResume: false,
    toolPolicy: 'unsupported',
    worktreeSafe: true,
  },
  // Aider has no `--cwd` flag; the working directory is set by the spawn cwd option.
  // `--message` sends a single prompt, `--yes-always` auto-accepts all prompts.
  buildCommand: (prompt, _cwd) => ['aider', '--message', prompt, '--yes-always'],
});

runtimeRegistry.register({
  id: 'opencode',
  status: 'verified',
  capabilities: {
    nonInteractive: true,
    streaming: false,
    structuredOutput: false,
    sessionResume: false,
    toolPolicy: 'unsupported',
    worktreeSafe: true,
  },
  // OpenCode 2.0 (`lildax`) dropped the v1 `-p --print` interface, so tasks run through the
  // session-based driver script. The default model is the free `nemotron-3-ultra-free` from the
  // built-in `opencode` provider: it is the strongest free model verified working on the Zen
  // gateway (1M context / 128K output), avoiding the exhausted paid/plan quota that blocks Codex
  // and the deprecated/rate-limited free models (`hy3-free`, `big-pickle`, `ling-3.0-flash-free`).
  // Execution contract exercised locally: the driver wrote a file, ran `ls`, and exited 0.
  // The prompt is passed through a file rather than argv because an org task instruction has
  // no length cap and argv strings are bounded by the platform. buildCommand only computes the
  // deterministic path; materialize writes it inside the task worktree right before the spawn,
  // so planning stays side-effect free and a rejected run leaves nothing behind. The file
  // lives under `.apollo/` in the worktree — the same directory the driver's debug journal
  // uses — so it is removed with the worktree instead of leaking into the OS temp directory.
  buildCommand: (_prompt, cwd) => {
    const promptFile = opencodePromptFile(cwd);
    const driver = fileURLToPath(new URL('../../../../scripts/opencode2-driver.mjs', import.meta.url));
    return ['node', driver, cwd, 'nemotron-3-ultra-free', 'opencode', `--prompt=${promptFile}`];
  },
  materialize: (prompt, cwd) => {
    const promptFile = opencodePromptFile(cwd);
    mkdirSync(dirname(promptFile), { recursive: true });
    writeFileSync(promptFile, prompt);
  },
});

runtimeRegistry.register({
  id: 'openclaw',
  status: 'candidate',
  capabilities: {
    nonInteractive: true,
    streaming: false,
    structuredOutput: true,
    sessionResume: false,
    toolPolicy: 'unsupported',
    worktreeSafe: true,
  },
  // OpenClaw runs an embedded agent turn via `agent --local --agent main --message`. No `--cwd` flag;
  // the working directory is set by the spawn cwd option. `--json` gives structured output.
  buildCommand: (prompt, _cwd) => ['openclaw', 'agent', '--local', '--agent', 'main', '--message', prompt, '--json'],
});

runtimeRegistry.register({
  id: 'codebuddy',
  status: 'verified',
  capabilities: {
    nonInteractive: true,
    streaming: false,
    structuredOutput: false,
    sessionResume: false,
    toolPolicy: 'unsupported',
    worktreeSafe: true,
  },
  // CodeBuddy runs non-interactively via `-p`, with permissions bypassed because it executes inside
  // an already-isolated task workspace. `--no-session-persistence` keeps each run stateless.
  // Execution contract exercised locally: `codebuddy -p ... "READY"` returned the response and
  // exited 0, and the child is captured through the same stdout/stderr runner as Codex.
  buildCommand: (prompt, _cwd) => ['codebuddy', '-p', '--permission-mode', 'bypassPermissions', '--no-session-persistence', prompt],
});

runtimeRegistry.register({
  id: 'hermes',
  status: 'verified',
  capabilities: {
    nonInteractive: true,
    streaming: false,
    structuredOutput: false,
    sessionResume: false,
    toolPolicy: 'unsupported',
    worktreeSafe: true,
  },
  // Hermes one-shot mode: `-z PROMPT` prints only the final response to stdout.
  // `--in DIR` sets the working directory, `--yolo` bypasses dangerous command approvals.
  // Execution contract exercised locally: `hermes -z "Create hello.txt" --in /tmp --yolo`
  // created the file with correct content and exited 0.
  buildCommand: (prompt, cwd) => ['hermes', '-z', prompt, '--in', cwd, '--yolo'],
});

runtimeRegistry.register({
  id: 'doubao',
  status: 'candidate',
  capabilities: {
    nonInteractive: true,
    streaming: false,
    structuredOutput: false,
    sessionResume: false,
    toolPolicy: 'unsupported',
    worktreeSafe: true,
  },
  // Doubao CLI runs one-shot via `-p`, with `-C` setting the task workspace. A real
  // terminal and a pseudo-TTY both verified the non-interactive reply (`doubao -p "..."`
  // prints a session JSON line plus the answer and exits 0), but the `-p` mode only
  // answers in prose: two workspace-write probes (even with `--permission-mode always_allow`
  // and `--dangerously-bypass-approvals-and-sandbox`) never created sum.js/test.mjs on
  // disk. So this adapter does not execute tools non-interactively and stays `candidate`
  // with `toolPolicy: 'unsupported'` rather than `verified`.
  buildCommand: (prompt, cwd) => ['doubao', '-p', prompt, '-C', cwd],
});

runtimeRegistry.register({
  id: 'auriga',
  status: 'verified',
  capabilities: {
    nonInteractive: true,
    streaming: false,
    structuredOutput: false,
    sessionResume: false,
    toolPolicy: 'native',
    worktreeSafe: true,
  },
  // Auriga runs one-shot via `-p`, with `-C` selecting the task workspace. The `-C` flag was added
  // specifically for this integration and flows cwd -> SessionConfig -> ToolContext -> run_shell
  // spawn cwd. toolPolicy is `native` because run_shell / write_file / read_file are first-class
  // tools (unlike doubao's prose-only `-p` mode). Execution contract exercised locally with a real
  // model (`doubao-seed-evolving` via model-hub Ark Platform payg): `auriga -p -C <dir> "create
  // hello.txt with exactly hi, then ls"` wrote a 2-byte hello.txt, ran `ls`, finished in 3 turns,
  // and exited 0. The danger level must be explicit: Auriga's CLI default is D1, which allows
  // read/write tools but refuses `run_shell` (D3), so a task that needs npm/git burns its whole
  // turn budget on permission errors. Read-only maps to D0; everything else gets D3 inside the
  // isolated worktree — the same trade the claude adapter makes with --dangerously-skip-permissions.
  buildCommand: (prompt, cwd, policy) => {
    const args = ['auriga', '-p', '-C', cwd, '--danger-level', policy?.readOnly ? '0' : '3'];
    args.push(prompt);
    return args;
  },
});

export function getRuntimeAdapter(id: string): RuntimeAdapter | undefined {
  return runtimeRegistry.get(id);
}

export function getAgentAdapterStatus(id: string): AgentAdapterStatus {
  return runtimeRegistry.status(id);
}
