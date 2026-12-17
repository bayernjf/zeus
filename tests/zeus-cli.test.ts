import { describe, expect, it, vi } from 'vitest';
import {
  formatDuration,
  formatExportSummary,
  runZeusCli,
  USAGE,
} from '../src/cli.js';
import type { DoctorReport } from '../src/execution/apollo/agent-runtime/doctor.js';

const healthy: DoctorReport = {
  timestamp: '2026-12-05T00:00:00.000Z',
  overallStatus: 'healthy',
  checks: [],
  summary: { pass: 1, fail: 0, warning: 0, unknown: 0 },
};

const readyConnectors = {
  checkedAt: '2026-12-05T00:00:00.000Z',
  localOnly: true as const,
  readyForAccountDiscovery: true,
  connectors: [],
};

function capture() {
  const lines: string[] = [];
  const errors: string[] = [];
  return { lines, errors, stdout: (line: string) => lines.push(line), stderr: (line: string) => errors.push(line) };
}

describe('zeus CLI', () => {
  it('prints usage and stops on an unknown command', async () => {
    const out = capture();
    expect(await runZeusCli(['--help'], out)).toBe(0);
    expect(out.lines).toEqual([USAGE]);
    expect(await runZeusCli(['nope'], out)).toBe(1);
    expect(out.errors.at(-1)).toContain('unknown command: nope');
  });

  it('reports doctor readiness as the exit code', async () => {
    const healthyOut = capture();
    expect(await runZeusCli(['doctor'], {
      ...healthyOut,
      runDoctor: async () => healthy,
      runConnectorPreflight: async () => readyConnectors,
    })).toBe(0);
    const healthyPayload = JSON.parse(healthyOut.lines[0]!);
    expect(healthyPayload.ready).toBe(true);
    expect(healthyPayload.doctor.overallStatus).toBe('healthy');

    const brokenOut = capture();
    expect(await runZeusCli(['doctor'], {
      ...brokenOut,
      runDoctor: async () => ({ ...healthy, overallStatus: 'issues-found' }),
      runConnectorPreflight: async () => readyConnectors,
    })).toBe(1);
    expect(JSON.parse(brokenOut.lines[0]!).ready).toBe(false);
  });

  it('prints a doctor summary on --summary', async () => {
    const out = capture();
    expect(await runZeusCli(['doctor', '--summary'], {
      ...out,
      runDoctor: async () => healthy,
      runConnectorPreflight: async () => readyConnectors,
    })).toBe(0);
    expect(out.lines[0]).toContain('Agent-Dev Environment Doctor');
    expect(out.lines.join('\n')).toContain('"ready": true');
  });

  it('exports a task summary and writes --out', async () => {
    const out = capture();
    const written: Array<{ path: string; body: string }> = [];
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      task: { title: 'Migration', status: 'review' },
      totals: {
        runs: 2,
        acceptedCommits: 1,
        changedFiles: 3,
        durationMs: 359_960,
        inputTokens: null,
        outputTokens: 12,
        costUsd: 0.5,
      },
      audit: [{ id: 'a' }],
    }), { status: 200 }));
    const code = await runZeusCli(['export', 't-1', '--summary', '--out', '/tmp/export.txt'], {
      ...out,
      fetchImpl,
      writeFileImpl: async (path, body) => {
        written.push({ path: String(path), body: String(body) });
      },
      env: { ZEUS_BASE_URL: 'http://zeus.test/', ZEUS_INTERNAL_TOKEN: 'tok' },
    });
    expect(code).toBe(0);
    expect(fetchImpl).toHaveBeenCalledWith('http://zeus.test/api/v1/apollo/tasks/t-1/export', {
      headers: { authorization: 'Bearer tok' },
    });
    expect(written).toHaveLength(1);
    expect(written[0]!.body).toContain('Title: Migration');
    expect(written[0]!.body).toContain('Accepted commits: 1');
    expect(written[0]!.body).toContain('Duration: 6m 0.0s');
    expect(written[0]!.body).toContain('Input tokens: not reported');
  });

  it('keeps export errors on stderr', async () => {
    const out = capture();
    expect(await runZeusCli(['export', 't-1'], {
      ...out,
      fetchImpl: async () => new Response('not found', { status: 404 }),
      env: {},
    })).toBe(1);
    expect(out.errors).toEqual(['not found']);
  });

  it('dispatches mcp to the stdio bridge', async () => {
    const out = capture();
    const calls: Array<{ argv: string[]; env: NodeJS.ProcessEnv }> = [];
    expect(await runZeusCli(['mcp', '--base-url', 'http://zeus.test'], {
      ...out,
      runMcp: async (argv, env) => {
        calls.push({ argv, env });
        return 0;
      },
    })).toBe(0);
    expect(calls).toEqual([{ argv: ['--base-url', 'http://zeus.test'], env: expect.any(Object) }]);
  });

  it('dispatches board subcommands without an extra board token', async () => {
    const out = capture();
    const calls: Array<{ argv: string[]; env: NodeJS.ProcessEnv }> = [];
    const code = await runZeusCli(['board', 'task', 'list', '--json'], {
      ...out,
      runBoard: async (argv, env) => {
        calls.push({ argv: [...argv], env });
        return { code: 0, stdout: '[]\n', stderr: '' };
      },
    });
    expect(code).toBe(0);
    expect(calls).toEqual([
      { argv: ['task', 'list', '--json'], env: expect.any(Object) },
    ]);
    expect(out.lines).toEqual(['[]']);
  });

  it('forwards board CLI failure output and exit code', async () => {
    const out = capture();
    const code = await runZeusCli(['board', 'task', 'move'], {
      ...out,
      runBoard: async () => ({ code: 2, stdout: '', stderr: 'usage failure\n' }),
    });
    expect(code).toBe(2);
    expect(out.errors).toEqual(['usage failure']);
  });

  it('formats durations without rounding into 5m 60.0s', () => {
    expect(formatDuration(359_960)).toBe('6m 0.0s');
    expect(formatDuration(999)).toBe('999ms');
  });

  it('formats a minimal export document', () => {
    expect(formatExportSummary({})).toContain('Title: unknown');
    expect(formatExportSummary({})).toContain('Runs: 0');
  });
});
