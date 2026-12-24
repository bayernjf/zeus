import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RuntimeRegistry, runtimeRegistry, getAgentAdapterStatus, getRuntimeAdapter } from '../../../src/execution/apollo/agent-runtime/runtime-registry.js';
import { acpRuntimeIds, isAcpRuntime, resolveAcpRuntimeCommand } from '../../../src/core/org/acp-runtime.js';

describe('RuntimeRegistry', () => {
  it('registers the built-in adapters with a queryable capability matrix', () => {
    expect(runtimeRegistry.list().map(adapter => adapter.id)).toEqual([
      'codex',
      'claude-code',
      'aider',
      'opencode',
      'openclaw',
      'codebuddy',
      'hermes',
      'doubao',
      'auriga',
      'pi',
    ]);
    expect(getAgentAdapterStatus('codex')).toBe('verified');
    expect(getAgentAdapterStatus('claude-code')).toBe('candidate');
    expect(getAgentAdapterStatus('missing-agent')).toBe('unsupported');
    expect(getRuntimeAdapter('codex')?.capabilities).toMatchObject({
      nonInteractive: true,
      structuredOutput: true,
      toolPolicy: 'native',
      worktreeSafe: true,
    });
    expect(runtimeRegistry.capabilities('hermes')).toMatchObject({
      toolPolicy: 'unsupported',
    });
    // doubao and codebuddy are native now: the 2.40.2 / 2.191.0 builds execute tools
    // non-interactively inside the task worktree (see the probe notes in the registry).
    expect(runtimeRegistry.capabilities('doubao')).toMatchObject({
      nonInteractive: true,
      toolPolicy: 'native',
      worktreeSafe: true,
    });
    expect(getAgentAdapterStatus('doubao')).toBe('verified');
    expect(runtimeRegistry.capabilities('codebuddy')).toMatchObject({
      nonInteractive: true,
      toolPolicy: 'native',
      worktreeSafe: true,
    });
    expect(getRuntimeAdapter('codebuddy')?.buildCommand('do x', '/ws')).toEqual([
      'codebuddy', '-p', '--permission-mode', 'bypassPermissions', '--no-session-persistence', 'do x',
    ]);
    expect(getRuntimeAdapter('codebuddy')?.buildCommand('do x', '/ws', { readOnly: true, allowedTools: [], blockedTools: [] }))
      .toEqual(['codebuddy', '-p', '--permission-mode', 'plan', '--no-session-persistence', 'do x']);
    expect(getRuntimeAdapter('doubao')?.buildCommand('do x', '/ws')).toEqual([
      'doubao', '-p', 'do x', '-C', '/ws', '--permission-mode', 'always_allow',
    ]);
    expect(runtimeRegistry.capabilities('auriga')).toMatchObject({
      nonInteractive: true,
      toolPolicy: 'native',
      worktreeSafe: true,
    });
    expect(getAgentAdapterStatus('auriga')).toBe('verified');
    expect(getRuntimeAdapter('auriga')?.buildCommand('do x', '/ws')).toEqual(['auriga', '-p', '-C', '/ws', '--danger-level', '3', 'do x']);
    expect(getRuntimeAdapter('auriga')?.buildCommand('do x', '/ws', { readOnly: true, allowedTools: [], blockedTools: [] }))
      .toEqual(['auriga', '-p', '-C', '/ws', '--danger-level', '0', 'do x']);
  });

  it('keeps the acp capability bit in step with ACP_COMMANDS', () => {
    // capabilities.acp tells the chat shell to take the ACP streaming path; the
    // launch argv lives in acp-runtime.ts. A drift either claims streaming with
    // no command behind it or leaves a command unreachable from the chat shell.
    const flagged = runtimeRegistry
      .list()
      .filter(adapter => adapter.capabilities.acp === true)
      .map(adapter => adapter.id)
      .sort();
    const withCommand = acpRuntimeIds().filter(id => runtimeRegistry.get(id) !== undefined).sort();
    expect(flagged, 'registry acp bit vs ACP_COMMANDS').toEqual(withCommand);
    // A command for an unregistered runtime id is equally a drift.
    expect(acpRuntimeIds().filter(id => runtimeRegistry.get(id) === undefined)).toEqual([]);
    for (const id of flagged) {
      expect(isAcpRuntime(id), id).toBe(true);
      const command = resolveAcpRuntimeCommand(id);
      expect(command?.command.trim(), id).toBeTruthy();
      expect(command?.args.length, id).toBeGreaterThan(0);
    }
  });

  it('allows a new adapter to be registered without another kernel switch', () => {
    const registry = new RuntimeRegistry();
    registry.register({
      id: 'fixture-runtime',
      status: 'experimental',
      capabilities: {
        nonInteractive: true,
        streaming: false,
        structuredOutput: false,
        sessionResume: false,
        toolPolicy: 'unsupported',
        worktreeSafe: true,
      },
      buildCommand: prompt => ['fixture', prompt],
    });
    expect(registry.get('fixture-runtime')?.status).toBe('experimental');
    expect(registry.capabilities('fixture-runtime')?.nonInteractive).toBe(true);
  });

  it('refuses duplicate and malformed ids', () => {
    const registry = new RuntimeRegistry();
    registry.register({
      id: 'one',
      status: 'candidate',
      capabilities: {
        nonInteractive: true,
        streaming: false,
        structuredOutput: false,
        sessionResume: false,
        toolPolicy: 'unsupported',
        worktreeSafe: true,
      },
      buildCommand: prompt => [prompt],
    });
    expect(() => registry.register({
      id: 'one',
      status: 'candidate',
      capabilities: {
        nonInteractive: true,
        streaming: false,
        structuredOutput: false,
        sessionResume: false,
        toolPolicy: 'unsupported',
        worktreeSafe: true,
      },
      buildCommand: prompt => [prompt],
    })).toThrow('already registered');
    expect(() => registry.register({
      id: ' two ',
      status: 'candidate',
      capabilities: {
        nonInteractive: true,
        streaming: false,
        structuredOutput: false,
        sessionResume: false,
        toolPolicy: 'unsupported',
        worktreeSafe: true,
      },
      buildCommand: prompt => [prompt],
    })).toThrow('trimmed');
  });
});

describe('opencode adapter prompt file', () => {
  it('keeps buildCommand free of filesystem side effects', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'zeus-opencode-plan-'));

    const command = getRuntimeAdapter('opencode')?.buildCommand('write a file', workspace);

    // Planning runs before the authorization checks resolve, so any write here
    // would outlive a rejected run. The driver path and the prompt path are
    // computed, nothing is created.
    expect(command).toBeDefined();
    expect(readdirSync(workspace)).toEqual([]);
    expect(existsSync(join(workspace, '.apollo'))).toBe(false);
  });

  it('materializes the prompt inside the task worktree, not the OS temp dir', () => {
    const workspace = mkdtempSync(join(tmpdir(), 'zeus-opencode-run-'));
    const adapter = getRuntimeAdapter('opencode');
    const command = adapter?.buildCommand('write a file', workspace) ?? [];
    const promptArg = command.find(arg => arg.startsWith('--prompt='));
    const promptFile = promptArg?.slice('--prompt='.length) ?? '';

    expect(promptFile.startsWith(workspace)).toBe(true);
    expect(existsSync(promptFile)).toBe(false);

    adapter?.materialize?.('write a file', workspace);

    expect(readFileSync(promptFile, 'utf8')).toBe('write a file');
  });

  it('resolves a driver script that ships with the repository', () => {
    const command = getRuntimeAdapter('opencode')?.buildCommand('x', '/ws') ?? [];
    const driver = command[1] ?? '';

    // The argv must point at a script that exists in the checkout; the
    // migration left this path dangling, which made every opencode run fail
    // with ENOENT while the adapter still reported status 'verified'.
    expect(driver.endsWith('scripts/opencode2-driver.mjs')).toBe(true);
    expect(existsSync(driver)).toBe(true);
  });

  it('produces the same argv for the same prompt and workspace', () => {
    const adapter = getRuntimeAdapter('opencode');
    const first = adapter?.buildCommand('same prompt', '/ws');
    const second = adapter?.buildCommand('same prompt', '/ws');

    // A resume replans; a random prompt file name would change the argv between
    // attempts and break the deterministic plan.
    expect(second).toEqual(first);
  });
});
