import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, sep } from 'node:path';
import { homedir } from 'node:os';
import { NON_INTERACTIVE_SWITCHES } from './non-interactive-switches.js';

export type AgentSource = 'built-in' | 'custom';

export type AgentCapability = 'workspace-write' | 'read-only' | 'version-detection' | 'non-interactive';

export type AgentDescriptor = {
  id: string;
  name: string;
  source: AgentSource;
  launchCommand: string;
  detected: boolean;
  version: string | null;
  detail: string;
  capabilities: AgentCapability[];
};

export type CustomAgentInput = {
  name: string;
  launchCommand: string;
};

// Built-in presets are inlined rather than read from a sidecar `.conf` file:
// a file beside the TypeScript source is not copied into `dist` by `tsc`, so the
// compiled server would 500 on every runtime lookup. Keeping the catalogue in the
// module makes `dist/http/serve.js` self-contained.
const BUILT_IN_AGENTS: { name: string; launchCommand: string }[] = [
  { name: 'Claude Code', launchCommand: 'claude' },
  { name: 'Codex', launchCommand: 'codex' },
  { name: 'Aider', launchCommand: 'aider' },
  { name: 'OpenCode', launchCommand: 'opencode' },
  { name: 'CodeBuddy', launchCommand: 'codebuddy' },
  { name: 'Hermes', launchCommand: 'hermes' },
  { name: 'OpenClaw', launchCommand: 'openclaw' },
  { name: 'Doubao', launchCommand: 'doubao' },
  { name: 'Auriga', launchCommand: 'auriga' },
  { name: 'Pi', launchCommand: 'pi' },
];

function loadBuiltInAgents() {
  return BUILT_IN_AGENTS.map((agent, index) => ({
    id: agent.launchCommand === 'claude' ? 'claude-code' : agent.launchCommand,
    ...agent,
    source: 'built-in' as const,
    order: index,
  }));
}

const BUILT_IN_CAPABILITIES: Record<string, AgentCapability[]> = {
  codex: ['workspace-write', 'version-detection', 'non-interactive'],
  'claude-code': ['workspace-write', 'version-detection', 'non-interactive'],
  aider: ['workspace-write', 'version-detection', 'non-interactive'],
  opencode: ['workspace-write', 'version-detection', 'non-interactive'],
  openclaw: ['workspace-write', 'version-detection', 'non-interactive'],
  codebuddy: ['workspace-write', 'version-detection', 'non-interactive'],
  hermes: ['workspace-write', 'version-detection', 'non-interactive'],
  doubao: ['version-detection', 'non-interactive'],
  auriga: ['workspace-write', 'version-detection', 'non-interactive'],
  pi: ['workspace-write', 'version-detection', 'non-interactive'],
};

type DetectionResult = { detected: boolean; version: string | null; detail: string };

// Discovery used to shell out to `which`, which is not a Windows command. On a stock Windows box
// every Agent therefore looked absent, and the only reason this repo ever saw a working lookup is
// that an unrelated MSYS `which` happened to be on PATH. Resolving through PATH and PATHEXT in
// process removes the external binary, the per-probe child process, and the timeout that produced
// the false negatives this file used to retry around.
// A CLI installed by `npm -g`, fnm, nvm or a vendor installer does not
// necessarily sit on the PATH of the daemon: launchd starts it with a minimal
// environment, so `~/.zshrc` never runs and the daemon's PATH is not the one a
// terminal shows. Discovery that only walks PATH therefore reports installed
// Agents as absent — Pi lives in `~/.local/bin` and was invisible for exactly
// this reason.
const STATIC_BIN_DIRS = ['/opt/homebrew/bin', '/usr/local/bin'];

/** Version-manager prefixes that hold one bin directory per installed runtime. */
const VERSIONED_BIN_ROOTS: { root: string[]; suffix: string[] }[] = [
  { root: ['Library', 'Application Support', 'fnm', 'node-versions'], suffix: ['installation', 'bin'] },
  { root: ['.local', 'share', 'fnm', 'node-versions'], suffix: ['installation', 'bin'] },
  { root: ['.nvm', 'versions', 'node'], suffix: ['bin'] },
  { root: ['.volta', 'tools', 'image', 'node'], suffix: ['bin'] },
];

function childDirs(parent: string): string[] {
  try {
    return readdirSync(parent, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => entry.name);
  } catch {
    // Absent or unreadable: the version manager simply is not installed.
    return [];
  }
}

/**
 * Directories to search after PATH, in order. Covers what the mainstream
 * Agent managers scan: the user-local bin, per-version node installs, and the
 * vendor-specific bins those CLIs write to.
 */
export function fallbackBinDirs(): string[] {
  const home = homedir();
  const dirs = [
    join(home, '.local', 'bin'),
    join(home, '.grok', 'bin'),
    join(home, '.bun', 'bin'),
    join(home, '.npm-global', 'bin'),
    join(home, '.cargo', 'bin'),
  ];
  for (const { root, suffix } of VERSIONED_BIN_ROOTS) {
    const parent = join(home, ...root);
    for (const version of childDirs(parent)) dirs.push(join(parent, version, ...suffix));
  }
  dirs.push(...STATIC_BIN_DIRS);
  return dirs;
}

export function resolveExecutablePath(command: string): string | null {
  const executable = command.trim().split(/\s+/)[0];
  if (!executable) return null;
  // An explicit path is already the answer; PATHEXT must not rewrite `./bin/tool`.
  if (executable.includes('/') || executable.includes('\\') || isAbsolute(executable)) {
    return existsSync(executable) ? executable : null;
  }
  const fromPath = (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean);
  // PATH first: an explicitly exported PATH is a statement of intent and must
  // keep winning over whatever happens to sit in the install directories.
  const directories = [...fromPath, ...fallbackBinDirs()];
  // cmd.exe tries the PATHEXT entries in order and only then a name with no extension. Order
  // matters here: an npm install leaves both `claude` (a POSIX sh script) and `claude.cmd` beside
  // each other, and handing the extensionless one to a shell hangs instead of running.
  const extensions = process.platform === 'win32'
    ? [...(process.env.PATHEXT ?? '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean), '']
    : [''];
  for (const directory of directories) {
    for (const extension of extensions) {
      const candidate = join(directory, `${executable}${extension}`);
      if (existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// On Windows these CLIs are npm `.cmd` shims, and Node refuses to spawn them without a shell since
// CVE-2024-27980 - the failure is an instant ENOENT, which is what made five of six locally
// installed Agents report "version probe failed". The probes below spawn the RESOLVED executable
// (see resolveProbeExecutable) with fixed literal flag arguments, so the shell never interprets the
// configured launchCommand string. Execution paths that pass a prompt are deliberately NOT given a
// shell.
const probeSpawnOptions = process.platform === 'win32' ? { shell: true } : {};

/**
 * The executable a probe may spawn (2026-11-02 review P2-3). The probes run
 * with `shell: true` on Windows because npm `.cmd` shims refuse to spawn
 * without it (CVE-2024-27980); spawning the raw `launchCommand` string let
 * cmd.exe interpret `&`, `|`, `%VAR%` and friends from a user-supplied
 * catalog entry. Resolving first and spawning the resolved absolute path
 * confines the shell to a filesystem-controlled target; the flag arguments
 * below are fixed literals. A resolved path containing cmd.exe metacharacters
 * is adversarial, never a real shim, and is rejected outright.
 */
export function resolveProbeExecutable(command: string, platform: NodeJS.Platform = process.platform): string | null {
  const executable = resolveExecutablePath(command);
  if (!executable) return null;
  if (platform === 'win32' && /[&|<>%^"]/.test(executable)) return null;
  return executable;
}

/** Result of one probe process; `status` is null when it never ran to completion. */
export type ProbeResult = { stdout: string; stderr: string; status: number | null; error?: Error | undefined };

/**
 * Async spawn signature, injectable so tests can observe the probe target.
 * Probes used to call `spawnSync`, which blocked the daemon's event loop for
 * up to 5 s per built-in Agent (review 2026-11-02 P2-4).
 */
export type ProbeSpawn = (
  command: string,
  args: string[],
  options: { encoding: 'utf8'; timeout: number; shell?: boolean },
) => Promise<ProbeResult>;

/** Production probe: execFile with a hard timeout, never blocking the event loop. */
export const runProbe: ProbeSpawn = (command, args, options) =>
  new Promise(resolve => {
    execFile(
      command,
      args,
      { encoding: 'utf8', timeout: options.timeout, shell: options.shell, maxBuffer: 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          stdout: typeof stdout === 'string' ? stdout : '',
          stderr: typeof stderr === 'string' ? stderr : '',
          // A timed-out or unspawnable child never produced a usable status.
          status: error ? null : 0,
          error: error ?? undefined,
        });
      },
    );
  });

// Measured on Windows with a shell: codex 4.2s, opencode 3.2s, the rest under 0.6s. The previous
// 500 ms budget (2 s for codex) was below the real cost of every Node-based CLI on every platform.
const VERSION_PROBE_TIMEOUT_MS = 5_000;
const HELP_PROBE_TIMEOUT_MS = 5_000;

async function detect(command: string, spawn: ProbeSpawn = runProbe): Promise<DetectionResult> {
  const cached = detectionCache.get(command);
  if (cached) return cached;
  const executable = resolveProbeExecutable(command);
  if (!executable) {
    const result = { detected: false, version: null, detail: 'Command not found on PATH or in the known install directories.' };
    detectionCache.set(command, result);
    return result;
  }
  const result = await spawn(executable, ['--version'], {
    encoding: 'utf8',
    timeout: VERSION_PROBE_TIMEOUT_MS,
    ...probeSpawnOptions,
  });
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
  // A probe that never answered must not produce an answer. Two real Agents on this machine fail
  // this way: one refuses to start under the ambient Node and prints its version requirement as the
  // first line, another dies in a bundled stack trace. Taking the first line unconditionally put
  // those sentences in the field Studio labels as the version, so the panel stated a version number
  // the probe never obtained while its own detail line said the probe failed.
  const probeAnswered = !result.error && result.status === 0;
  // Naming the directory matters: "on PATH" and "in ~/.local/bin" are different answers to
  // "why can the daemon see this CLI when my terminal's PATH disagrees", and the panel is the
  // only place that distinction is visible.
  const where = describeLocation(executable);
  const detected = {
    // Resolvability is discovery; a failing version probe must not hide an installed Agent.
    detected: true,
    // Windows CLIs end their first line with CRLF; splitting on \n alone left a stray \r in the
    // version Studio displays.
    version: probeAnswered && output ? output.split(/\r?\n/)[0]! : null,
    detail: probeAnswered
      ? `Detected ${where}.`
      : `Command found ${where}; version probe failed.`,
  };
  detectionCache.set(command, detected);
  return detected;
}

const detectionCache = new Map<string, DetectionResult>();

/** How the probe reached a binary, phrased for the detail line. */
function describeLocation(executable: string): string {
  const pathDirs = (process.env.PATH ?? process.env.Path ?? '').split(delimiter).filter(Boolean);
  if (pathDirs.some(directory => executable.startsWith(directory + sep))) return 'on local PATH';
  return `in ${dirname(executable)}`;
}
const helpCache = new Map<string, string>();

/** Version evidence for one installed Runtime command. Reuses the same cache as discovery. */
export async function probeAgentVersion(command: string): Promise<string | null> {
  return (await detect(command)).version;
}

// `subcommand` selects the help level to read, so a CLI whose flags live one level down is asked
// about the level it actually documents them at.
//
// A page only counts as an answer when the command ran and succeeded. Under `shell: true` on
// Windows, an unresolvable command still produces text - cmd.exe's "is not recognized as an
// internal or external command" - and treating that as a help page let the probe report a CLI that
// never started as having documented the opposite of what we expected.
async function probeHelp(command: string, subcommand?: string, spawn: ProbeSpawn = runProbe): Promise<string> {
  const cacheKey = subcommand ? `${command} ${subcommand}` : command;
  const cached = helpCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const executable = resolveProbeExecutable(command);
  if (!executable) {
    helpCache.set(cacheKey, '');
    return '';
  }
  const level = subcommand ? [subcommand] : [];
  for (const flag of ['--help', '-h']) {
    const result = await spawn(executable, [...level, flag], { encoding: 'utf8', timeout: HELP_PROBE_TIMEOUT_MS, ...probeSpawnOptions });
    if (result.error || result.status !== 0) continue;
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim();
    if (output.length > 0) {
      helpCache.set(cacheKey, output);
      return output;
    }
  }
  helpCache.set(cacheKey, '');
  return '';
}

export type CapabilityProbe = {
  agentId: string;
  // Evidence, not a verdict: this is "the help output documents, as its own entry, every switch our
  // Adapter passes to run this Agent non-interactively". It is not a non-interactive run - that is
  // what the Adapter's `verified` status records - and `false` does not mean "unsupported": it means
  // either the help text does not list the switch or the help text never answered. Studio renders
  // those apart from a confirmation; a caller must not flatten them.
  nonInteractive: boolean;
  nonInteractiveFlags: string[];
  helpAvailable: boolean;
};

// A help page is a list of switch tokens, so a switch counts only when it stands alone: `--json`
// is documented, while `--json-lines` documents a different switch and `--permission-mode` is not
// Claude Code's `-p`. Substring matching let both of those read as confirmations, which is the
// failure mode where a probe is worse than no probe - it reports health that was never asked about.
function documentsSwitch(helpOutput: string, spelling: string): boolean {
  const escaped = spelling.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[\\s,=])${escaped}(?=$|[\\s,=])`, 'm').test(helpOutput);
}

// `readHelp` is injectable so the reasoning below can be tested against fixtures instead of against
// whichever CLIs happen to be installed on the machine running the suite.
export async function probeAgentCapabilities(
  agentId: string,
  launchCommand: string,
  readHelp: (command: string, subcommand?: string) => Promise<string> = probeHelp,
): Promise<CapabilityProbe> {
  const expectation = NON_INTERACTIVE_SWITCHES[agentId] ?? { switches: [] };
  const helpOutput = await readHelp(launchCommand, expectation.subcommand);
  const confirmed = expectation.switches.length > 0
    && expectation.switches.every(spellings => spellings.some(spelling => documentsSwitch(helpOutput, spelling)));
  return {
    agentId,
    nonInteractive: confirmed,
    nonInteractiveFlags: expectation.switches.flat(),
    helpAvailable: helpOutput.length > 0,
  };
}

export async function discoverAgentRuntimes(custom: CustomAgentInput[] = [], spawn: ProbeSpawn = runProbe): Promise<AgentDescriptor[]> {
  const builtIns: AgentDescriptor[] = [];
  for (const agent of loadBuiltInAgents()) {
    const result = await detect(agent.launchCommand, spawn);
    if (!result.detected) continue;
    builtIns.push({
      ...agent,
      ...result,
      capabilities: BUILT_IN_CAPABILITIES[agent.id] ?? ['version-detection'],
      detail: result.detail,
    });
  }
  const customAgents: AgentDescriptor[] = [];
  for (const [index, agent] of custom.entries()) {
    const result = await detect(agent.launchCommand, spawn);
    customAgents.push({
      id: `custom-${index + 1}`,
      ...agent,
      source: 'custom',
      ...result,
      capabilities: ['version-detection'],
      detail: result.detail,
    });
  }
  return [...builtIns, ...customAgents];
}

/**
 * Every runtime candidate, detected or not. `discoverAgentRuntimes` drops the
 * built-ins that were not found on PATH; a management UI wants the opposite —
 * the full built-in catalogue so it can badge an entry "built-in / installed"
 * versus "not installed". Detection is still real: each entry carries its own
 * `detected` / `version` / `detail` from a PATH probe, and an undetected entry
 * has `detected: false` rather than being absent.
 */
export async function listAgentRuntimes(custom: CustomAgentInput[] = [], spawn: ProbeSpawn = runProbe): Promise<AgentDescriptor[]> {
  const builtIns: AgentDescriptor[] = [];
  for (const agent of loadBuiltInAgents()) {
    const result = await detect(agent.launchCommand, spawn);
    builtIns.push({
      ...agent,
      ...result,
      capabilities: BUILT_IN_CAPABILITIES[agent.id] ?? ['version-detection'],
      detail: result.detail,
    });
  }
  const customAgents: AgentDescriptor[] = [];
  for (const [index, agent] of custom.entries()) {
    const result = await detect(agent.launchCommand, spawn);
    customAgents.push({
      id: `custom-${index + 1}`,
      ...agent,
      source: 'custom',
      ...result,
      capabilities: ['version-detection'],
      detail: result.detail,
    });
  }
  return [...builtIns, ...customAgents];
}
