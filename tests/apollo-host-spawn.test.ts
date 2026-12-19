/**
 * hostSpawn contract: the spawned runtime never inherits a piped stdin.
 *
 * Codex/Claude/OpenCode all treat "stdin is a pipe" as "instructions follow" and
 * block on EOF. With the default `spawn` stdio the child waited forever, so a run
 * sat in `running` with no output and no exit until the wall-clock budget fired.
 * The child here is a plain node process that only finishes after stdin ends, so
 * a regression to a piped stdin shows up as the abort signal instead of EOF-OK.
 */
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostSpawn } from '../src/execution/apollo/host-spawn.js';

describe('apollo hostSpawn', () => {
  it('gives the child an EOF stdin instead of an open pipe', async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const result = await hostSpawn(
        [
          process.execPath,
          '-e',
          'let d="";process.stdin.on("data",c=>{d+=c});process.stdin.on("end",()=>{process.stdout.write("EOF-OK")})',
        ],
        { cwd: process.cwd(), signal: controller.signal, timeoutMs: 5000 },
      );
      expect(result.output).toContain('EOF-OK');
      expect(result.exitCode).toBe(0);
    } finally {
      clearTimeout(timer);
    }
  });

  it('reports a missing binary as a spawn error instead of throwing', async () => {
    const result = await hostSpawn(['zeus-definitely-not-a-binary'], {
      cwd: process.cwd(),
      signal: new AbortController().signal,
      timeoutMs: 5000,
    });
    expect(result.exitCode).toBeNull();
    expect(result.output).toContain('apollo spawn error');
  });

  it('reports a timeout on abort and reaps SIGTERM-ignoring grandchildren (A-5/B-8)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'apollo-a5-'));
    const pidFile = join(dir, 'grandchild.pid');
    const grandchildJs = join(dir, 'grandchild.js');
    const childJs = join(dir, 'child.js');
    // The grandchild ignores SIGTERM and keeps itself alive; a safety net
    // self-exits so a failed test can never leak it past this run.
    writeFileSync(
      grandchildJs,
      "process.on('SIGTERM', function () {}); setInterval(function () {}, 1000); setTimeout(function () { process.exit(0); }, 10000);",
    );
    // The direct child spawns the grandchild in its own process group, records
    // its pid, then exits on the default SIGTERM (so hostSpawn resolves promptly)
    // while the grandchild lingers in the group.
    writeFileSync(
      childJs,
      [
        "const { spawn } = require('node:child_process');",
        "const fs = require('node:fs');",
        "const g = spawn(process.execPath, [process.env.GRANDCHILD_JS], { stdio: 'ignore' });",
        "fs.writeFileSync(process.env.GRANDCHILD_PID_FILE, String(g.pid));",
        'setInterval(function () {}, 1000);',
      ].join('\n'),
    );
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 500);
    try {
      const result = await hostSpawn([process.execPath, childJs], {
        cwd: process.cwd(),
        signal: controller.signal,
        timeoutMs: 1000,
        env: { GRANDCHILD_JS: grandchildJs, GRANDCHILD_PID_FILE: pidFile },
      });
      // The abort must read as a timeout, not as a spawn failure (the old code
      // resolved early on spawn's ABORT_ERR 'error' with timedOut still false).
      expect(result.timedOut).toBe(true);
      expect(result.output).not.toContain('apollo spawn error');
      const gpid = Number(readFileSync(pidFile, 'utf8'));
      expect(gpid).toBeGreaterThan(0);
      // The direct child left on SIGTERM, but the grandchild lingers until the
      // SIGKILL escalation reaps the whole group.
      expect(() => process.kill(gpid, 0)).not.toThrow();
      await new Promise(resolve => setTimeout(resolve, 2500));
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
    } finally {
      clearTimeout(timer);
      rmSync(dir, { recursive: true, force: true });
    }
  }, 15000);
});
