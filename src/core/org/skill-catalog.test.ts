import { describe, expect, it } from 'vitest';
import { parseSkillDoc, scanSkillDirectory, syncSkillCatalog } from './skill-catalog.js';
import type { SkillSourceSpec } from './skill-catalog.js';

const DOC = (frontmatter: string, body = 'Instructions body.') => `---\n${frontmatter}\n---\n${body}\n`;

describe('parseSkillDoc', () => {
  it('parses a full SKILL.md into a spec', () => {
    const spec = parseSkillDoc(
      DOC('name: code-review\ndescription: 审查代码\ntags: [code, review]'),
      '/skills/code-review',
    );
    expect('error' in spec).toBe(false);
    if ('error' in spec) return;
    expect(spec.id).toBe('code-review');
    expect(spec.name).toBe('code-review');
    expect(spec.description).toBe('审查代码');
    expect(spec.tags).toEqual(['code', 'review']);
    expect(spec.version).toBe('0.1.0');
    expect(spec.instructions).toBe('Instructions body.');
    expect(spec.sourceDir).toBe('/skills/code-review');
    expect(spec.status).toBe('active');
    expect(spec.contentSha).toMatch(/^[0-9a-f]{64}$/);
  });

  it('defaults version and accepts comma/space tag forms', () => {
    const spec = parseSkillDoc(DOC('name: a\ndescription: d\ntags: x, y z'), '/s/a');
    expect('error' in spec).toBe(false);
    if ('error' in spec) return;
    expect(spec.version).toBe('0.1.0');
    expect(spec.tags).toEqual(['x', 'y', 'z']);
  });

  it('reads an explicit version', () => {
    const spec = parseSkillDoc(DOC('name: a\ndescription: d\nversion: 1.2.3'), '/s/a');
    expect('error' in spec).toBe(false);
    if ('error' in spec) return;
    expect(spec.version).toBe('1.2.3');
  });

  it('rejects a document with no leading frontmatter', () => {
    const parsed = parseSkillDoc('just a body, no ---', '/s/a');
    expect(parsed).toHaveProperty('error');
  });

  it('rejects an unclosed frontmatter block', () => {
    const parsed = parseSkillDoc('---\nname: a\n(no closing marker)', '/s/a');
    expect('error' in parsed).toBe(true);
  });

  it('rejects a missing name', () => {
    const parsed = parseSkillDoc(DOC('description: d'), '/s/a');
    expect(parsed).toEqual({ error: 'SKILL.md frontmatter is missing a non-empty `name`' });
  });

  it('rejects a missing description', () => {
    const parsed = parseSkillDoc(DOC('name: a'), '/s/a');
    expect(parsed).toEqual({ error: 'SKILL.md frontmatter is missing a non-empty `description`' });
  });

  it('rejects an empty Instructions body', () => {
    const parsed = parseSkillDoc('---\nname: a\ndescription: d\n---\n   \n', '/s/a');
    expect(parsed).toEqual({ error: 'SKILL.md has an empty Instructions body' });
  });

  it('reads an explicit deprecated status', () => {
    const spec = parseSkillDoc(DOC('name: a\ndescription: d\nstatus: deprecated'), '/s/a');
    expect('error' in spec).toBe(false);
    if ('error' in spec) return;
    expect(spec.status).toBe('deprecated');
  });

  it('rejects an invalid status', () => {
    const parsed = parseSkillDoc(DOC('name: a\ndescription: d\nstatus: archived'), '/s/a');
    expect(parsed).toEqual({ error: 'SKILL.md has invalid status "archived" (expected active or deprecated)' });
  });
});

describe('scanSkillDirectory', () => {
  function fakeFs(files: Record<string, string>, dirs: string[]) {
    const readdir = (dir: string) => (dir === '/skills' ? dirs : []);
    const readFile = (path: string) => files[path] ?? '';
    const exists = (path: string) => path in files;
    const isDir = (path: string) => dirs.some(d => path === `/skills/${d}`);
    return { readdir, readFile, exists, isDir };
  }

  it('discovers every valid skill', () => {
    const fs = fakeFs(
      {
        '/skills/a/SKILL.md': DOC('name: a\ndescription: A'),
        '/skills/b/SKILL.md': DOC('name: b\ndescription: B'),
      },
      ['a', 'b'],
    );
    const result = scanSkillDirectory('/skills', fs.readdir, fs.readFile, fs.exists, fs.isDir);
    expect(result.skills.map(s => s.id)).toEqual(['a', 'b']);
    expect(result.errors).toEqual([]);
  });

  it('rejects a duplicate name, keeping the first', () => {
    const fs = fakeFs(
      {
        '/skills/x/SKILL.md': DOC('name: dup\ndescription: first'),
        '/skills/y/SKILL.md': DOC('name: dup\ndescription: second'),
      },
      ['x', 'y'],
    );
    const result = scanSkillDirectory('/skills', fs.readdir, fs.readFile, fs.exists, fs.isDir);
    expect(result.skills).toHaveLength(1);
    expect(result.skills[0]!.sourceDir).toBe('/skills/x');
    expect(result.errors.some(e => e.includes('duplicate skill name "dup"'))).toBe(true);
  });

  it('reports a missing SKILL.md and an invalid doc without aborting', () => {
    const fs = fakeFs(
      {
        '/skills/ok/SKILL.md': DOC('name: ok\ndescription: fine'),
        '/skills/bad/SKILL.md': DOC('description: no name'),
      },
      ['ok', 'bad', 'empty'],
    );
    const result = scanSkillDirectory('/skills', fs.readdir, fs.readFile, fs.exists, fs.isDir);
    expect(result.skills.map(s => s.id)).toEqual(['ok']);
    expect(result.errors.some(e => e.includes('empty has no SKILL.md'))).toBe(true);
    expect(result.errors.some(e => e.includes('bad:') && e.includes('missing a non-empty `name`'))).toBe(true);
  });

  it('returns a single error for an unreadable directory', () => {
    const result = scanSkillDirectory(
      '/nope',
      () => {
        throw new Error('ENOENT');
      },
      () => '',
      () => false,
      () => false,
    );
    expect(result.skills).toEqual([]);
    expect(result.errors).toEqual(['skills directory not readable: /nope']);
  });
});

describe('syncSkillCatalog', () => {
  function registry(initialIds: string[] = []) {
    const upserted: Array<{ id: string; at: string }> = [];
    const deprecated: Array<{ id: string; at: string }> = [];
    const ids = new Set(initialIds);
    return {
      upserted,
      deprecated,
      upsert: (candidate: SkillSourceSpec, now: string) => {
        upserted.push({ id: candidate.id, at: now });
        ids.add(candidate.id);
      },
      listIds: () => [...ids],
      markDeprecated: (id: string, now: string) => deprecated.push({ id, at: now }),
    };
  }

  it('upserts every discovered spec and reports document errors without aborting', () => {
    const spec = parseSkillDoc(DOC('name: docs\ndescription: 文档'), '/skills/docs');
    if ('error' in spec) throw new Error(spec.error);
    const reg = registry();
    const result = syncSkillCatalog(
      '/skills',
      reg,
      '2026-12-14T00:00:00.000Z',
      () => ({ skills: [spec], errors: ['broken has no SKILL.md'] }),
    );
    expect(result).toEqual({ discovered: 1, errors: ['broken has no SKILL.md'] });
    expect(reg.upserted).toEqual([{ id: 'docs', at: '2026-12-14T00:00:00.000Z' }]);
    expect(reg.deprecated).toEqual([]);
  });

  it('is a no-op write when the directory yields nothing and the registry is empty', () => {
    const reg = registry();
    const result = syncSkillCatalog('/empty', reg, 'now', () => ({ skills: [], errors: [] }));
    expect(result).toEqual({ discovered: 0, errors: [] });
    expect(reg.upserted).toEqual([]);
    expect(reg.deprecated).toEqual([]);
  });

  it('deprecates a persisted skill whose SKILL.md left the directory', () => {
    const reg = registry(['gone']);
    const result = syncSkillCatalog(
      '/skills',
      reg,
      '2026-12-14T00:00:00.000Z',
      () => ({ skills: [], errors: [] }),
    );
    expect(result).toEqual({ discovered: 0, errors: [] });
    expect(reg.deprecated).toEqual([{ id: 'gone', at: '2026-12-14T00:00:00.000Z' }]);
  });

  it('keeps the registry state when the directory itself is unreadable', () => {
    const reg = registry(['docs']);
    const result = syncSkillCatalog(
      '/nope',
      reg,
      'now',
      () => ({ skills: [], errors: ['skills directory not readable: /nope'], dirError: 'skills directory not readable: /nope' }),
    );
    expect(result.discovered).toBe(0);
    expect(reg.upserted).toEqual([]);
    expect(reg.deprecated).toEqual([]);
  });
});
