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
});
