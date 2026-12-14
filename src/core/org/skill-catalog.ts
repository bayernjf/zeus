/**
 * Employee skill catalog (design-org-model-phase3 §3): discovers SKILL.md
 * documents from a local directory, validates their frontmatter, and yields
 * the spec records persisted into `skill_registry`.
 *
 * Distinct from the runtime `SkillRegistry` (src/skills/registry.ts), which
 * advertises executor capabilities registered from Agent Cards. This catalog
 * backs `employee_profiles.skills_json` skill ids: a profile stores only the
 * id, and execution resolves the id against this catalogue to inject the
 * skill's Instructions.
 *
 * SKILL.md layout (one directory per skill):
 *   <skillsDir>/<skill-name>/SKILL.md
 *     ---
 *     name: code-review          # required, directory-unique
 *     description: 一句话能力说明  # required
 *     version: 0.1.0             # optional, default 0.1.0
 *     tags: [code, review]       # optional
 *     ---
 *     Instructions…               # required body
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';

export type SkillStatus = 'active' | 'deprecated';

/** A discovered, validated skill spec — the shape persisted to `skill_registry`. */
export type SkillSourceSpec = {
  /** Stable skill id; equals the frontmatter `name` (directory-unique). */
  id: string;
  name: string;
  description: string;
  version: string;
  tags: string[];
  /** Directory the SKILL.md was discovered under. */
  sourceDir: string;
  /** SHA-256 of the raw document, for change detection. */
  contentSha: string;
  /** The Instructions body (everything after the frontmatter). */
  instructions: string;
  status: SkillStatus;
};

export type SkillCatalogScanResult = {
  skills: SkillSourceSpec[];
  /** Non-fatal per-skill parse/validation failures (bad frontmatter, empty body…). */
  errors: string[];
  /**
   * Set when the directory itself could not be read. A sync must keep the
   * registry's last state in that case rather than treating the empty result
   * as "every skill disappeared".
   */
  dirError?: string;
};

/**
 * Read side of the catalog used by the write (roster) and execution (org
 * service) paths. `status` decides whether a profile may reference the id.
 */
export interface SkillLookup {
  get(id: string): SkillSourceSpec | undefined;
}

/** Write side used by the startup scan to mirror SKILL.md into the registry. */
export interface SkillRegistryWriter {
  upsert(spec: SkillSourceSpec, now: string): void;
  /** Ids already persisted, so a sync can deprecate entries that left the directory. */
  listIds(): string[];
  /** Mark a previously-discovered skill as deprecated (its SKILL.md is gone). */
  markDeprecated(id: string, now: string): void;
}

export type SkillCatalogSyncResult = {
  /** Skills discovered and persisted. */
  discovered: number;
  /** Non-fatal document problems, reported but never fatal to boot. */
  errors: string[];
};

/**
 * Discover `<dir>/<name>/SKILL.md` documents and mirror them into the registry.
 * Boot calls this once; a missing/unreadable directory is reported as one
 * error rather than aborting the process (the registry keeps its last state).
 */
export function syncSkillCatalog(
  dir: string,
  registry: SkillRegistryWriter,
  now: string,
  scan: (dir: string) => SkillCatalogScanResult = scanSkillDirectory,
): SkillCatalogSyncResult {
  const result = scan(dir);
  const seen = new Set<string>();
  for (const spec of result.skills) {
    registry.upsert(spec, now);
    seen.add(spec.id);
  }
  // A directory-level failure means we could not see what is actually there;
  // keep the registry's last state instead of deprecating every entry.
  if (!result.dirError) {
    for (const id of registry.listIds()) {
      if (!seen.has(id)) registry.markDeprecated(id, now);
    }
  }
  return { discovered: result.skills.length, errors: result.errors };
}

const DEFAULT_VERSION = '0.1.0';

/** One parsed `key: value` line inside the frontmatter block. */
function parseFrontmatterLine(line: string): { key: string; value: string } | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  const sep = trimmed.indexOf(':');
  if (sep < 0) return null;
  const key = trimmed.slice(0, sep).trim();
  const value = trimmed.slice(sep + 1).trim();
  if (!key) return null;
  return { key, value };
}

function parseTags(value: string | undefined): string[] {
  if (!value) return [];
  const raw = value.trim();
  if (!raw || raw === '[]') return [];
  // Accept `[a, b]`, `a, b` or `a b`. Brackets are stripped, then split on
  // comma or whitespace, keeping only non-empty tokens.
  const body = raw.replace(/^\[/, '').replace(/\]$/, '');
  return body
    .split(/[,，\s]+/)
    .map(tag => tag.trim())
    .filter(tag => tag.length > 0);
}

/**
 * Parse one SKILL.md document. Returns an error string for a document that
 * cannot produce a valid spec, otherwise the spec.
 */
export function parseSkillDoc(raw: string, sourceDir: string): SkillSourceSpec | { error: string } {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  if (lines[0]?.trim() !== '---') {
    return { error: `SKILL.md has no leading --- frontmatter block (starts with ${JSON.stringify(lines[0] ?? '')})` };
  }
  let close = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]!.trim() === '---') {
      close = i;
      break;
    }
  }
  if (close < 0) {
    return { error: 'SKILL.md frontmatter is not closed (missing second ---)' };
  }

  const frontmatter = new Map<string, string>();
  for (let i = 1; i < close; i++) {
    const parsed = parseFrontmatterLine(lines[i]!);
    if (parsed) frontmatter.set(parsed.key, parsed.value);
  }

  const name = frontmatter.get('name')?.trim();
  if (!name) return { error: 'SKILL.md frontmatter is missing a non-empty `name`' };
  const description = frontmatter.get('description')?.trim();
  if (!description) return { error: 'SKILL.md frontmatter is missing a non-empty `description`' };

  const instructions = lines.slice(close + 1).join('\n').trim();
  if (!instructions) return { error: 'SKILL.md has an empty Instructions body' };

  const statusRaw = frontmatter.get('status')?.trim().toLowerCase();
  if (statusRaw && statusRaw !== 'active' && statusRaw !== 'deprecated') {
    return { error: `SKILL.md has invalid status "${statusRaw}" (expected active or deprecated)` };
  }

  const sha = createHash('sha256').update(raw).digest('hex');
  return {
    id: name,
    name,
    description,
    version: frontmatter.get('version')?.trim() || DEFAULT_VERSION,
    tags: parseTags(frontmatter.get('tags')),
    sourceDir,
    contentSha: sha,
    instructions,
    status: statusRaw === 'deprecated' ? 'deprecated' : 'active',
  };
}

/**
 * Scan a skills directory for `<name>/SKILL.md` documents. Each subdirectory
 * with a SKILL.md contributes one skill; missing/invalid documents are reported
 * in `errors` without aborting the scan. Duplicate `name`s are rejected and
 * reported, keeping only the first occurrence.
 */
export function scanSkillDirectory(
  dir: string,
  readdir: (dir: string) => string[] = defaultReaddir,
  readFile: (path: string) => string = defaultReadFile,
  exists: (path: string) => boolean = defaultExists,
  isDir: (path: string) => boolean = defaultIsDir,
): SkillCatalogScanResult {
  const skills: SkillSourceSpec[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  let entries: string[];
  try {
    entries = readdir(dir);
  } catch {
    const dirError = `skills directory not readable: ${dir}`;
    return { skills, errors: [dirError], dirError };
  }

  for (const entry of entries.sort()) {
    const full = `${dir}/${entry}`;
    if (!isDir(full)) continue;
    const skillMd = `${full}/SKILL.md`;
    if (!exists(skillMd)) {
      errors.push(`${entry} has no SKILL.md`);
      continue;
    }
    const raw = readFile(skillMd);
    const parsed = parseSkillDoc(raw, full);
    if ('error' in parsed) {
      errors.push(`${entry}: ${parsed.error}`);
      continue;
    }
    if (seen.has(parsed.name)) {
      errors.push(`duplicate skill name "${parsed.name}" (already seen under another directory)`);
      continue;
    }
    seen.add(parsed.name);
    skills.push(parsed);
  }
  return { skills, errors };
}

// Inject-able filesystem adapters keep the scanner testable without touching
// the real disk; production uses the node:fs defaults below.
function defaultReaddir(dir: string): string[] {
  return readdirSync(dir);
}
function defaultReadFile(path: string): string {
  return readFileSync(path, 'utf8');
}
function defaultExists(path: string): boolean {
  return existsSync(path);
}
function defaultIsDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}
