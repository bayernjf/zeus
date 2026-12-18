import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PRIVATE_WORKSPACE_LABEL,
  buildChatChildEnv,
  canonicalizeForContainment,
  classifyWorkspacePath,
  ensurePrivateChatWorkspace,
  isForbiddenChildEnvKey,
  isPathInsideRoot,
  isSensitivePath,
  removePrivateChatWorkspace,
  resolveAllowedRepo,
  workspaceLabelFor,
} from './chat-workspace.js';

const tempDirs: string[] = [];

function tempDir(prefix = 'zeus-ws-'): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // best effort cleanup
    }
  }
});

describe('chat workspace: private directory', () => {
  it('creates a 0700 directory per conversation and rejects unsafe ids', () => {
    const root = tempDir();
    const dir = ensurePrivateChatWorkspace(root, 'cv_abc-123');
    expect(dir).toBe(join(root, 'cv_abc-123'));
    expect(existsSync(dir)).toBe(true);
    expect(statSync(dir).mode & 0o777).toBe(0o700);

    // Re-running tightens an existing directory back to 0700.
    chmodSync(dir, 0o755);
    ensurePrivateChatWorkspace(root, 'cv_abc-123');
    expect(statSync(dir).mode & 0o777).toBe(0o700);

    expect(() => ensurePrivateChatWorkspace(root, '../escape')).toThrow(/cannot name a workspace directory/);
    expect(() => ensurePrivateChatWorkspace(root, 'a/b')).toThrow(/cannot name a workspace directory/);
  });

  it('labels private and repo workspaces for the chat chip', () => {
    expect(workspaceLabelFor('private', '/anything')).toBe(PRIVATE_WORKSPACE_LABEL);
    expect(workspaceLabelFor('repo', '/Users/x/000mycodes/zeus')).toBe('zeus');
  });
});

describe('chat workspace: realpath containment', () => {
  it('classifies inside, outside and sensitive paths', () => {
    const workspace = tempDir();
    const other = tempDir('zeus-other-');
    const inside = join(workspace, 'notes.txt');
    writeFileSync(inside, 'hello', 'utf8');

    expect(isPathInsideRoot(workspace, inside)).toBe(true);
    expect(classifyWorkspacePath(workspace, inside)).toBe('inside');
    // A not-yet-existing file directly inside still resolves through its parent.
    expect(classifyWorkspacePath(workspace, join(workspace, 'new-file.md'))).toBe('inside');
    // Relative paths resolve against the workspace root.
    expect(classifyWorkspacePath(workspace, 'sub/draft.txt')).toBe('inside');

    expect(classifyWorkspacePath(workspace, '../outside.txt')).toBe('outside');
    expect(classifyWorkspacePath(workspace, join(other, 'secret.txt'))).toBe('outside');
    expect(classifyWorkspacePath(workspace, '')).toBe('invalid');
    expect(classifyWorkspacePath(workspace, 'bad\0path')).toBe('invalid');

    // Prefix lookalike (/a/bc vs /a/b) must not pass as inside.
    const sibling = `${workspace}-sibling`;
    mkdirSync(sibling, { recursive: true });
    tempDirs.push(sibling);
    expect(isPathInsideRoot(workspace, join(sibling, 'x'))).toBe(false);
  });

  it('rejects a symlink inside the workspace that points outside (e.g. ~/.ssh)', () => {
    const workspace = tempDir();
    const other = tempDir('zeus-other-');
    writeFileSync(join(other, 'credentials.txt'), 'secret', 'utf8');
    symlinkSync(other, join(workspace, 'escape-dir'));
    // Writing through the symlinked directory resolves to the external target.
    expect(classifyWorkspacePath(workspace, join(workspace, 'escape-dir', 'credentials.txt'))).toBe('outside');

    // A symlink pointing at the real ~/.ssh (whether or not it exists) is never
    // treated as inside the workspace.
    const sshDir = join(homedir(), '.ssh');
    if (existsSync(sshDir)) {
      symlinkSync(sshDir, join(workspace, 'ssh-link'));
      const verdict = classifyWorkspacePath(workspace, join(workspace, 'ssh-link', 'config'));
      expect(['outside', 'sensitive']).toContain(verdict);
    }
  });

  it('marks credential files and ~/.ssh paths as sensitive even inside a workspace', () => {
    const workspace = tempDir();
    writeFileSync(join(workspace, 'id_rsa'), 'key', 'utf8');
    writeFileSync(join(workspace, 'rsk-private.pem'), 'key', 'utf8');
    expect(classifyWorkspacePath(workspace, join(workspace, 'id_rsa'))).toBe('sensitive');
    expect(classifyWorkspacePath(workspace, join(workspace, 'rsk-private.pem'))).toBe('sensitive');
    expect(isSensitivePath(join(homedir(), '.ssh', 'id_ed25519'))).toBe(true);
    expect(isSensitivePath(join(homedir(), '.aws', 'credentials'))).toBe(true);
    expect(classifyWorkspacePath(workspace, join(homedir(), '.ssh', 'id_rsa'))).toBe('sensitive');
  });

  it('canonicalizes non-existent targets through their deepest existing ancestor', () => {
    const workspace = tempDir();
    const nested = canonicalizeForContainment(join(workspace, 'a', 'b', 'c.txt'));
    expect(nested).toBe(join(realpathSync(workspace), 'a', 'b', 'c.txt'));
  });
});

describe('chat workspace: allowed repo list', () => {
  it('accepts only existing directories from the allow-list, canonicalized', () => {
    const repo = tempDir('zeus-repo-');
    const symlink = `${repo}-link`;
    symlinkSync(repo, symlink);
    tempDirs.push(symlink);
    const allowed = [symlink];

    expect(resolveAllowedRepo(repo, allowed)).toBe(repo);
    expect(resolveAllowedRepo(symlink, allowed)).toBe(repo);
    expect(resolveAllowedRepo(tempDir('zeus-other-'), allowed)).toBeUndefined();

    const file = join(repo, 'not-a-dir.txt');
    writeFileSync(file, 'x', 'utf8');
    expect(resolveAllowedRepo(file, [file])).toBeUndefined();
    expect(resolveAllowedRepo(join(repo, 'missing'), [join(repo, 'missing')])).toBeUndefined();
  });
});

describe('chat workspace: child env allow-list', () => {
  it('keeps base + registered runtime keys and drops tokens, DB paths and cloud creds', () => {
    const env = buildChatChildEnv({
      runtimeId: 'codebuddy',
      source: {
        HOME: '/Users/someone',
        PATH: '/usr/bin:/bin',
        LANG: 'zh_CN.UTF-8',
        CODEBUDDY_HOME: '/Users/someone/.codebuddy',
        DOUBAO_HOME: '/Users/someone/.doubao',
        ZEUS_INTERNAL_TOKEN: 'internal-secret',
        ZEUS_BOARD_TOKEN: 'board-secret',
        ZEUS_DB_FILE: '/data/zeus.sqlite',
        ZEUS_DECISION_AUDIT_FILE: '/data/audit.jsonl',
        ZEUS_ADMIN_PASSWORD: 'pw',
        AWS_ACCESS_KEY_ID: 'AKIA...',
        OPENAI_API_KEY: 'sk-...',
        ARK_API_KEY: 'ark-key',
        MODEL_HUB_TOKEN: 'hub-token',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role',
        RANDOM_UNRELATED: 'nope',
      },
      extraEnv: {
        ZEUS_BOARD_URL: 'http://127.0.0.1:8787',
        ZEUS_BOARD_TOKEN: 'board-secret',
      },
    });
    expect(env.HOME).toBe('/Users/someone');
    expect(env.PATH).toBe('/usr/bin:/bin');
    expect(env.CODEBUDDY_HOME).toBe('/Users/someone/.codebuddy');
    expect(env.ZEUS_BOARD_URL).toBe('http://127.0.0.1:8787');
    expect(env.DOUBAO_HOME).toBeUndefined();
    expect(env.RANDOM_UNRELATED).toBeUndefined();
    for (const key of Object.keys(env)) {
      expect(isForbiddenChildEnvKey(key), key).toBe(false);
      expect(key).not.toMatch(/^ZEUS_.*TOKEN/i);
    }
    expect(env.ZEUS_BOARD_TOKEN).toBeUndefined();
    expect(env.ZEUS_INTERNAL_TOKEN).toBeUndefined();
    expect(env.ZEUS_DB_FILE).toBeUndefined();
    expect(env.AWS_ACCESS_KEY_ID).toBeUndefined();
    expect(env.ARK_API_KEY).toBeUndefined();
  });

  it('does not inherit anything for a runtime with no registered keys', () => {
    const env = buildChatChildEnv({
      runtimeId: 'unknown-runtime',
      source: { HOME: '/h', PATH: '/bin', CODEBUDDY_HOME: '/c', OPENAI_API_KEY: 'sk' },
    });
    expect(Object.keys(env).sort()).toEqual(['HOME', 'PATH']);
  });

  it('allows an explicitly resolved credential env name unless it is a token', () => {
    // Build the names dynamically: the env census scans src for literal ZEUS_*
    // variable reads and would mistake test fixtures for production reads.
    const loginName = ['ZEUS', 'SECRET', 'SERVICE_LOGIN'].join('_');
    const tokenName = ['ZEUS', 'SECRET', 'API_TOKEN'].join('_');
    const env = buildChatChildEnv({
      runtimeId: 'doubao',
      source: { [loginName]: 'secret-value', [tokenName]: 'tok' },
      credentialEnvNames: [loginName, tokenName],
    });
    expect(env[loginName]).toBe('secret-value');
    expect(env[tokenName]).toBeUndefined();
  });
});

describe('removePrivateChatWorkspace (T0-M10a a5)', () => {
  it('removes only the conversation child directory under the workspaces root', () => {
    const root = tempDir();
    const dir = ensurePrivateChatWorkspace(root, 'cv_test');
    writeFileSync(join(dir, 'note.txt'), 'hello');
    expect(existsSync(dir)).toBe(true);

    expect(removePrivateChatWorkspace(root, 'cv_test')).toBe(true);
    expect(existsSync(dir)).toBe(false);
    expect(existsSync(root)).toBe(true);
  });

  it('refuses ids that are not a single safe path segment', () => {
    const root = tempDir();
    const sibling = join(root, 'outside');
    mkdirSync(sibling);
    expect(removePrivateChatWorkspace(root, '../outside')).toBe(false);
    expect(removePrivateChatWorkspace(root, 'a/b')).toBe(false);
    expect(removePrivateChatWorkspace(root, '..')).toBe(false);
    expect(removePrivateChatWorkspace(root, '')).toBe(false);
    expect(existsSync(sibling)).toBe(true);
    expect(existsSync(root)).toBe(true);
  });

  it('treats an already-absent directory as clean', () => {
    const root = tempDir();
    expect(removePrivateChatWorkspace(root, 'cv_missing')).toBe(true);
  });
});