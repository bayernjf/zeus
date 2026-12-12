/**
 * Apollo host spawn: zeus's own model credentials must not reach the agent
 * runtime. Auriga resolves MODEL_HUB_* from the environment before
 * ~/.auriga/model.json, so a leaked decision-backend hub made runs pick the
 * wrong project/model (ark plan → 400 InvalidSubscription).
 */
import { describe, expect, it } from 'vitest';
import { hostSpawn } from './host-spawn.js';

describe('hostSpawn environment', () => {
  it('strips zeus model-hub credentials from the child environment', async () => {
    const keys = ['MODEL_HUB_URL', 'MODEL_HUB_TOKEN', 'MODEL_HUB_BASE_URL', 'MODEL_HUB_API_KEY', 'MODEL_NAME'] as const;
    const saved = keys.map(key => [key, process.env[key]] as const);
    process.env.MODEL_HUB_URL = 'http://127.0.0.1:9';
    process.env.MODEL_HUB_TOKEN = 'secret';
    process.env.MODEL_NAME = 'ark-code-latest';
    try {
      const result = await hostSpawn(
        [process.execPath, '-e', 'console.log(JSON.stringify(Object.fromEntries(["MODEL_HUB_URL","MODEL_HUB_TOKEN","MODEL_NAME"].map(k=>[k, process.env[k]??null]))))'],
        { cwd: process.cwd(), signal: new AbortController().signal, timeoutMs: 30_000 },
      );
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(result.output.trim())).toEqual({ MODEL_HUB_URL: null, MODEL_HUB_TOKEN: null, MODEL_NAME: null });
    } finally {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
