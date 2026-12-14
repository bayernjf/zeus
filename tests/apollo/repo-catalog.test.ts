/**
 * The repo picker's single source of truth is `ZEUS_WORKSPACE_ALLOWED_REPOS`.
 * What matters is that the catalogue never invents a repo the worktree manager
 * would refuse, and never hides one that is configured but broken.
 */
import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { allowedReposFromEnv, listWorkspaceRepos } from '../../src/execution/apollo/repo-catalog.js';

describe('repo catalogue', () => {
  it('parses the allow-list the way the worktree manager does', () => {
    expect(allowedReposFromEnv({ ZEUS_WORKSPACE_ALLOWED_REPOS: ' /a , ,/b,' } as NodeJS.ProcessEnv)).toEqual(['/a', '/b']);
    expect(allowedReposFromEnv({} as NodeJS.ProcessEnv)).toEqual([]);
  });

  it('reports a configured path that does not exist instead of dropping it', async () => {
    const repos = await listWorkspaceRepos(['/nonexistent/zeus-repo-fixture']);
    expect(repos).toHaveLength(1);
    expect(repos[0]).toMatchObject({ exists: false, branch: null, head: null, detail: 'Path does not exist.' });
  });

  it('reads branch, head and the dirty flag from a real repo', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zeus-repo-catalogue-'));
    try {
      const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
      git('init', '-q', '-b', 'main', '.');
      git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.com', 'commit', '-q', '--allow-empty', '-m', 'base');
      const [clean] = await listWorkspaceRepos([root]);
      expect(clean).toMatchObject({ exists: true, branch: 'main', dirty: false });

      await writeFile(join(root, 'scratch.txt'), 'x\n', 'utf8');
      const [dirty] = await listWorkspaceRepos([root]);
      expect(dirty?.dirty).toBe(true);
      expect(dirty?.detail).toContain('uncommitted');

      // A directory that is not a repo must be distinguishable from a missing
      // one. It has to sit outside the repo above: git resolves upward, so a
      // subdirectory of a checkout still answers rev-parse.
      const plain = await mkdtemp(join(tmpdir(), 'zeus-not-a-repo-'));
      try {
        const [notRepo] = await listWorkspaceRepos([plain]);
        expect(notRepo).toMatchObject({ exists: true, head: null });
      } finally {
        await rm(plain, { recursive: true, force: true });
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
