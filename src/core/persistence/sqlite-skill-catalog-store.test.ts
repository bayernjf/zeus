import { describe, expect, it } from 'vitest';
import { openSqlite, migrate } from './index.js';
import { SqliteSkillCatalogStore } from './sqlite-skill-catalog-store.js';
import type { SkillSourceSpec } from '../org/skill-catalog.js';

function spec(overrides: Partial<SkillSourceSpec> = {}): SkillSourceSpec {
  return {
    id: 'code-review',
    name: 'code-review',
    description: '审查代码',
    version: '0.1.0',
    tags: ['code', 'review'],
    sourceDir: '/skills/code-review',
    contentSha: 'abc123',
    instructions: 'Review the diff for correctness and risk.',
    status: 'active',
    ...overrides,
  };
}

describe('SqliteSkillCatalogStore', () => {
  it('creates skill_registry through migration 0022', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='skill_registry'")
      .get() as { name: string } | undefined;
    expect(row?.name).toBe('skill_registry');
    const migration = db
      .prepare("SELECT id FROM schema_migrations WHERE id='0022_skill_registry'")
      .get() as { id: string } | undefined;
    expect(migration?.id).toBe('0022_skill_registry');
  });

  it('round-trips a discovered spec', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteSkillCatalogStore(db);
    store.upsert(spec(), '2026-12-14T00:00:00.000Z');

    const got = store.get('code-review');
    expect(got).toBeDefined();
    expect(got!.description).toBe('审查代码');
    expect(got!.tags).toEqual(['code', 'review']);
    expect(got!.instructions).toContain('Review the diff');
    expect(got!.status).toBe('active');
  });

  it('overwrites an existing id on re-discovery (change detection)', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteSkillCatalogStore(db);
    store.upsert(spec(), '2026-12-14T00:00:00.000Z');
    store.upsert(spec({ description: '更新后的说明', contentSha: 'newsha' }), '2026-12-14T01:00:00.000Z');

    const got = store.get('code-review');
    expect(got!.description).toBe('更新后的说明');
    expect(got!.contentSha).toBe('newsha');
    expect(store.list()).toHaveLength(1);
  });

  it('returns undefined for an unknown id and lists by name', () => {
    const db = openSqlite(':memory:');
    migrate(db);
    const store = new SqliteSkillCatalogStore(db);
    store.upsert(spec(), '2026-12-14T00:00:00.000Z');
    store.upsert(spec({ id: 'aaa', name: 'aaa', description: 'first' }), '2026-12-14T00:00:00.000Z');

    expect(store.get('nope')).toBeUndefined();
    expect(store.list().map(s => s.id)).toEqual(['aaa', 'code-review']);
  });
});
