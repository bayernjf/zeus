#!/usr/bin/env node
/**
 * zeus command line: the apollo/agent-ops operator entry point ported onto the
 * zeus kernel. Only commands with a real implementation are dispatched here;
 * `mcp` stays explicit until the C02 bridge lands. `board` is a thin forwarder
 * to the board CLI so the documented operator entrypoint works after build.
 */
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDoctor, formatDoctorSummary, type DoctorReport } from './execution/apollo/agent-runtime/doctor.js';
import { guardedFetch } from './util/outbound-dns.js';
import { runMcpServer } from './mcp-server.js';
import { runBoardCli, type BoardCliResult } from './board/cli.js';
import {
  runConnectorPreflight,
  type ConnectorPreflightReport,
} from './execution/apollo/policy/connectors.js';

export const USAGE = 'usage: zeus <doctor|serve|export|mcp|board> [options]\n\n  doctor [--summary]        environment + connector preflight (JSON by default)\n  serve                     start the built HTTP server\n  export <taskId> [--summary] [--out <file>]\n  mcp [--base-url <url>] [--profile <all|board>]  stdio MCP bridge (apollo tools or board-only profile)\n  board <command> [options]  Apollo board CLI (task/message/participants/ui)';

export type CliTotals = {
  runs?: number;
  acceptedRuns?: number;
  acceptedCommits?: number;
  changedFiles?: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  costUsd?: number | null;
  durationMs?: number;
};

export type CliDeps = {
  runDoctor?: () => Promise<DoctorReport>;
  runConnectorPreflight?: () => Promise<ConnectorPreflightReport>;
  runServe?: () => Promise<number>;
  runMcp?: (argv: string[], env: NodeJS.ProcessEnv) => Promise<number>;
  runBoard?: (argv: string[], env: NodeJS.ProcessEnv) => Promise<BoardCliResult>;
  fetchImpl?: typeof fetch;
  writeFileImpl?: typeof writeFile;
  stdout?: (message: string) => void;
  stderr?: (message: string) => void;
  env?: NodeJS.ProcessEnv;
};

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const rounded = Math.round(seconds * 10) / 10;
  const minutes = Math.floor(rounded / 60);
  return `${minutes}m ${(rounded - minutes * 60).toFixed(1)}s`;
}

export function formatExportSummary(doc: {
  task?: { title?: string; status?: string };
  totals?: CliTotals;
  audit?: unknown[];
}): string {
  const totals = doc.totals ?? {};
  const usage = (value: number | null | undefined): string =>
    value === null || value === undefined ? 'not reported' : String(value);
  return [
    `Title: ${doc.task?.title ?? 'unknown'}`,
    `Status: ${doc.task?.status ?? 'unknown'}`,
    `Runs: ${totals.runs ?? 0}`,
    `Accepted commits: ${totals.acceptedCommits ?? totals.acceptedRuns ?? 0}`,
    `Changed files: ${totals.changedFiles ?? 0}`,
    `Duration: ${formatDuration(totals.durationMs ?? 0)}`,
    `Cost (USD): ${usage(totals.costUsd)}`,
    `Input tokens: ${usage(totals.inputTokens)}`,
    `Output tokens: ${usage(totals.outputTokens)}`,
    `Audit events: ${doc.audit?.length ?? 0}`,
  ].join('\n');
}

/** Spawn the built HTTP server and forward its exit code; keeps one process owner. */
export async function runServe(): Promise<number> {
  const entry = join(dirname(fileURLToPath(import.meta.url)), 'http', 'serve.js');
  return await new Promise(resolve => {
    const child = spawn(process.execPath, [entry], { stdio: 'inherit', env: process.env });
    const forward = (signal: NodeJS.Signals) => child.kill(signal);
    process.once('SIGINT', forward);
    process.once('SIGTERM', forward);
    child.once('exit', (code, signal) => {
      process.removeListener('SIGINT', forward);
      process.removeListener('SIGTERM', forward);
      if (signal) {
        resolve(1);
        return;
      }
      resolve(code ?? 0);
    });
  });
}

async function runDoctorCommand(
  deps: Required<Pick<CliDeps, 'runDoctor' | 'runConnectorPreflight' | 'stdout'>>,
  argv: string[],
): Promise<number> {
  const [report, connectors] = await Promise.all([deps.runDoctor(), deps.runConnectorPreflight()]);
  const payload = {
    doctor: report,
    connectors,
    ready: report.overallStatus === 'healthy' && connectors.readyForAccountDiscovery,
  };
  if (argv.includes('--summary')) {
    deps.stdout(formatDoctorSummary(report));
    deps.stdout(JSON.stringify({ connectors, ready: payload.ready }, null, 2));
    return payload.ready ? 0 : 1;
  }
  deps.stdout(JSON.stringify(payload, null, 2));
  return payload.ready ? 0 : 1;
}

async function runExportCommand(
  deps: Required<Pick<CliDeps, 'fetchImpl' | 'writeFileImpl' | 'stdout' | 'stderr' | 'env'>>,
  argv: string[],
): Promise<number> {
  const taskId = argv[0];
  if (!taskId || taskId.startsWith('--')) {
    deps.stderr('Usage: zeus export <taskId> [--summary] [--out <file>]');
    return 1;
  }
  const baseUrl = deps.env.ZEUS_BASE_URL ?? `http://127.0.0.1:${deps.env.ZEUS_PORT ?? '8787'}`;
  const token = deps.env.ZEUS_INTERNAL_TOKEN ?? '';
  const response = await deps.fetchImpl(`${baseUrl.replace(/\/$/, '')}/api/v1/apollo/tasks/${encodeURIComponent(taskId)}/export`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  const body = await response.text();
  if (!response.ok) {
    deps.stderr(body);
    return 1;
  }
  const output = argv.includes('--summary') ? formatExportSummary(JSON.parse(body) as Parameters<typeof formatExportSummary>[0]) : body;
  const outIndex = argv.indexOf('--out');
  const outPath = outIndex >= 0 ? argv[outIndex + 1] : undefined;
  if (outPath) {
    await deps.writeFileImpl(outPath, output.endsWith('\n') ? output : `${output}\n`, 'utf8');
    deps.stdout(JSON.stringify({ written: outPath, bytes: Buffer.byteLength(output, 'utf8') }, null, 2));
    return 0;
  }
  deps.stdout(output);
  return 0;
}

async function runMcpCommand(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  let baseUrl: string | undefined;
  let profile: 'all' | 'board' | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--base-url') {
      baseUrl = argv[index + 1];
      if (!baseUrl) {
        console.error('Usage: zeus mcp [--base-url <url>] [--profile <all|board>]');
        return 1;
      }
      index += 1;
      continue;
    }
    if (arg === '--profile') {
      const value = argv[index + 1];
      if (value !== 'all' && value !== 'board') {
        console.error('Usage: zeus mcp [--base-url <url>] [--profile <all|board>]');
        return 1;
      }
      profile = value;
      index += 1;
      continue;
    }
    console.error(`unknown option: ${String(arg)}\nUsage: zeus mcp [--base-url <url>] [--profile <all|board>]`);
    return 1;
  }
  await runMcpServer({
    input: process.stdin,
    output: process.stdout,
    ...(profile ? { profile } : {}),
    env: baseUrl ? { ...env, ZEUS_MCP_BASE_URL: baseUrl } : env,
  });
  return 0;
}

async function runBoardCommand(
  deps: Required<Pick<CliDeps, 'runBoard' | 'stdout' | 'stderr'>>,
  argv: string[],
  env: NodeJS.ProcessEnv,
): Promise<number> {
  const result = await deps.runBoard(argv, env);
  if (result.stdout) deps.stdout(result.stdout.trimEnd());
  if (result.stderr) deps.stderr(result.stderr.trimEnd());
  return result.code;
}

export async function runZeusCli(argv: string[], overrides: CliDeps = {}): Promise<number> {
  const deps = {
    runDoctor: overrides.runDoctor ?? runDoctor,
    runConnectorPreflight: overrides.runConnectorPreflight ?? runConnectorPreflight,
    runServe: overrides.runServe ?? runServe,
    runMcp: overrides.runMcp ?? runMcpCommand,
    runBoard: overrides.runBoard ?? ((argv, env) => runBoardCli(argv, { env })),
    fetchImpl: overrides.fetchImpl ?? guardedFetch,
    writeFileImpl: overrides.writeFileImpl ?? writeFile,
    stdout: overrides.stdout ?? ((message: string) => console.log(message)),
    stderr: overrides.stderr ?? ((message: string) => console.error(message)),
    env: overrides.env ?? process.env,
  };
  const [command, ...rest] = argv;
  if (!command || command === '--help' || command === '-h') {
    deps.stdout(USAGE);
    return command ? 0 : 1;
  }
  if (command === 'doctor') return runDoctorCommand(deps, rest);
  if (command === 'serve') return deps.runServe();
  if (command === 'export') return runExportCommand(deps, rest);
  if (command === 'mcp') return deps.runMcp(rest, deps.env);
  if (command === 'board') return runBoardCommand(deps, rest, deps.env);
  deps.stderr(`unknown command: ${command}\n${USAGE}`);
  return 1;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  void runZeusCli(process.argv.slice(2)).then(code => {
    process.exitCode = code;
  });
}
