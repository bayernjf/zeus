import { describe, expect, it } from 'vitest';
import { DEFAULT_CHAT_ALLOWED_RUNTIMES, resolveChatAllowedRuntimes } from './chat-runtime-policy.js';

const REGISTERED = ['doubao', 'codebuddy', 'auriga', 'codex'];

describe('resolveChatAllowedRuntimes (T0-M10a a6)', () => {
  it('defaults to doubao,codebuddy when the env is unset', () => {
    const result = resolveChatAllowedRuntimes(undefined, REGISTERED);
    expect([...result.allowed].sort()).toEqual([...DEFAULT_CHAT_ALLOWED_RUNTIMES].sort());
    expect(result.misconfigured).toBe(false);
  });

  it('intersects the default with the registry', () => {
    // doubao is not registered here, so only codebuddy survives.
    const result = resolveChatAllowedRuntimes(undefined, ['codebuddy', 'auriga']);
    expect([...result.allowed]).toEqual(['codebuddy']);
    expect(result.misconfigured).toBe(false);
  });

  it('opens to the whole registry on an explicit *', () => {
    const result = resolveChatAllowedRuntimes('*', REGISTERED);
    expect([...result.allowed].sort()).toEqual([...REGISTERED].sort());
    expect(result.misconfigured).toBe(false);
  });

  it('parses a comma-separated explicit list, trimmed and deduped', () => {
    const result = resolveChatAllowedRuntimes(' doubao , auriga, doubao ', REGISTERED);
    expect([...result.allowed].sort()).toEqual(['auriga', 'doubao']);
    expect(result.misconfigured).toBe(false);
  });

  it('drops ids that are not in the registry', () => {
    const result = resolveChatAllowedRuntimes('doubao,not-a-runtime', REGISTERED);
    expect([...result.allowed]).toEqual(['doubao']);
    expect(result.misconfigured).toBe(false);
  });

  it('fails closed on an explicit empty string', () => {
    const result = resolveChatAllowedRuntimes('', REGISTERED);
    expect(result.allowed.size).toBe(0);
    expect(result.misconfigured).toBe(true);
  });

  it('fails closed on whitespace-only env', () => {
    const result = resolveChatAllowedRuntimes('   ', REGISTERED);
    expect(result.allowed.size).toBe(0);
    expect(result.misconfigured).toBe(true);
  });

  it('returns an empty allow-list when the registry is empty and the default is used', () => {
    const result = resolveChatAllowedRuntimes(undefined, []);
    expect(result.allowed.size).toBe(0);
    expect(result.misconfigured).toBe(false);
  });
});
