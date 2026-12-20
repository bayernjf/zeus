/**
 * SQLite-backed skill registry store (design-org-model-phase3 §3). Mirrors the
 * discovered, validated SKILL.md specs into the `skill_registry` table so
 * `employee_profiles.skills_json` can reference a stable skill id and execution
 * resolves the id to its Instructions.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { SkillSourceSpec, SkillStatus } from '../org/skill-catalog.js';

type Row = Record<string, unknown>;

const parseTags = (v: unknown): string[] => {
  if (typeof v !== 'string' || v === '') return [];
  try {
    const parsed: unknown = JSON.parse(v);
    return Array.isArray(parsed) ? parsed.filter((t): t is string => typeof t === 'string') : [];
  } catch {
    return [];
  }
};

function rowToSpec(row: Row): SkillSourceSpec {
  const status = row.status === 'deprecated' ? 'deprecated' : 'active';
  return {
    id: String(row.id),
    name: String(row.name),
    description: String(row.description),
    version: String(row.version),
    tags: parseTags(row.tags_json),
    sourceDir: String(row.source_dir),
    contentSha: String(row.content_sha),
    instructions: String(row.instructions),
    status: status as SkillStatus,
  };
}

export class SqliteSkillCatalogStore {
  constructor(private readonly db: DatabaseSync) {}

  /** Insert or replace one discovered skill spec. */
  upsert(spec: SkillSourceSpec, now: string): void {
    this.db
      .prepare(
        `INSERT INTO skill_registry (
          id, name, description, version, tags_json, source_dir,
          content_sha, instructions, status, discovered_at, updated_at
        ) VALUES (
          @id, @name, @description, @version, @tags_json, @source_dir,
          @content_sha, @instructions, @status, @discovered_at, @updated_at
        )
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          description = excluded.description,
          version = excluded.version,
          tags_json = excluded.tags_json,
          source_dir = excluded.source_dir,
          content_sha = excluded.content_sha,
          instructions = excluded.instructions,
          status = excluded.status,
          updated_at = excluded.updated_at`,
      )
      .run({
        id: spec.id,
        name: spec.name,
        description: spec.description,
        version: spec.version,
        tags_json: JSON.stringify(spec.tags),
        source_dir: spec.sourceDir,
        content_sha: spec.contentSha,
        instructions: spec.instructions,
        status: spec.status,
        discovered_at: now,
        updated_at: now,
      });
  }

  get(id: string): SkillSourceSpec | undefined {
    const row = this.db.prepare('SELECT * FROM skill_registry WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToSpec(row) : undefined;
  }

  list(): SkillSourceSpec[] {
    const rows = this.db.prepare('SELECT * FROM skill_registry ORDER BY name').all() as Row[];
    return rows.map(rowToSpec);
  }

  listIds(): string[] {
    const rows = this.db.prepare('SELECT id FROM skill_registry').all() as Row[];
    return rows.map(row => String(row.id));
  }

  markDeprecated(id: string, now: string): void {
    this.db
      .prepare("UPDATE skill_registry SET status = 'deprecated', updated_at = ? WHERE id = ?")
      .run(now, id);
  }
}
