// @ts-check
/**
 * AM-05 real dataDomain fixture: facts extracted from the operator's own repo
 * (AGENTS.md conventions, PROJECT-TIER-CONVENTION.md, projectCatalog.ts and the
 * per-repo handoffs), NOT fabricated. Every fact below is traceable to a source
 * in the bayjf/000mycodes workspace; volatile snapshots (repo counts) are kept
 * out so the set stays durable.
 *
 * Categories follow MemoryPort: preference (documented operator choices),
 * fact (project/registry facts), decision (hard conventions), episodic
 * (session history recorded in handoffs).
 */

const f = (subject, predicate, object, category) => ({ subject, predicate, object, category });

export const CORPUS = [
  // Documented operator choices (preference)
  f('pref:package-manager', 'value', 'npm', 'preference'),
  f('pref:node', 'value', '22-lts', 'preference'),
  f('pref:container-runtime', 'value', 'orbstack', 'preference'),
  f('pref:language', 'value', 'typescript', 'preference'),

  // bayjf tech stack (fact) — AGENTS.md
  f('project:bayjf', 'frontend', 'astro', 'fact'),
  f('project:bayjf', 'api-framework', 'hono', 'fact'),
  f('project:bayjf', 'database', 'supabase-postgres', 'fact'),
  f('project:bayjf', 'hosting', 'cloudflare-pages', 'fact'),
  f('project:bayjf', 'ui-library', 'react', 'fact'),
  f('project:bayjf', 'styling', 'tailwind', 'fact'),
  f('project:bayjf', 'charts', 'recharts', 'fact'),
  f('project:bayjf', 'icons', 'lucide', 'fact'),
  f('project:bayjf', 'animation', 'motion', 'fact'),
  f('project:bayjf', 'analytics', 'ga4-and-clarity', 'fact'),
  f('project:bayjf', 'featured-project', 'zeus', 'fact'),

  // Tier registry (fact) — PROJECT-TIER-CONVENTION.md §4 + projectCatalog.ts
  f('registry', 'tier0-count', '12', 'fact'),
  f('registry', 'tier1-count', '2', 'fact'),
  f('registry', 'tier2-count', '5', 'fact'),
  f('registry', 'tier3-count', '2', 'fact'),
  f('registry', 'tier4-count', '10', 'fact'),
  f('registry', 'product-count', '31', 'fact'),

  // Per-project tier (fact)
  f('project:zeus', 'tier', 'tier0', 'fact'),
  f('project:atlas', 'tier', 'tier0', 'fact'),
  f('project:loom', 'tier', 'tier0', 'fact'),
  f('project:agent-world', 'tier', 'tier0', 'fact'),
  f('project:agent-ops', 'tier', 'tier0', 'fact'),
  f('project:commerce-os', 'tier', 'tier0', 'fact'),
  f('project:growth-os', 'tier', 'tier0', 'fact'),
  f('project:ops-console', 'tier', 'tier0', 'fact'),
  f('project:growth-agent', 'tier', 'tier0', 'fact'),
  f('project:model-hub', 'tier', 'tier0', 'fact'),
  f('project:observability', 'tier', 'tier0', 'fact'),
  f('project:code-audit', 'tier', 'tier0', 'fact'),
  f('project:job-agent', 'tier', 'tier1', 'fact'),
  f('project:work-learn', 'tier', 'tier1', 'fact'),
  f('project:pr-helper', 'tier', 'tier4', 'fact'),
  f('project:agent-dev', 'tier', 'tier4', 'fact'),

  // Per-project tech (fact) — handoffs
  f('project:growth-os', 'database', 'postgres', 'fact'),
  f('project:loom', 'backend', 'python', 'fact'),
  f('project:observability', 'stack', 'grafana-prometheus-tempo', 'fact'),
  f('project:code-audit', 'version', '0.3.0', 'fact'),

  // Hard conventions (decision) — AGENTS.md
  f('decision:package-manager', 'value', 'npm-only-no-pnpm-yarn-bun', 'decision'),
  f('decision:branch', 'value', 'dev-daily-main-pr-only', 'decision'),
  f('decision:secrets', 'value', 'never-in-vite', 'decision'),
  f('decision:service-role', 'value', 'never-in-client', 'decision'),
  f('decision:security', 'value', 'fail-closed', 'decision'),
  f('decision:contact-table', 'value', 'rls-enabled', 'decision'),
  f('decision:like-rate-limit', 'value', '30-per-15min', 'decision'),
  f('decision:language-route', 'value', 'en-top-level-zh-prefixed', 'decision'),
  f('decision:supabase-access', 'value', 'via-hono-only', 'decision'),
  f('decision:migrations', 'value', 'additive-only', 'decision'),
  f('decision:vendor', 'value', 'manual-chunks', 'decision'),

  // Session history (episodic) — handoffs
  f('session:2026-11-23', 'code-audit', 'promoted-to-tier0', 'episodic'),
  f('session:2026-11-21', 'deployment', 'migrated-vercel-to-cloudflare', 'episodic'),
  f('session:2026-11-29', 'am05', 'added-realistic-fixture', 'episodic'),
  f('session:2026-11-29', 'ca02', 'wired-commerce-ci-audit', 'episodic'),
  f('session:2026-11-29', 'lint', 're-pinned-1331', 'episodic'),
  f('session:2026-11-29', 'l05-l08', 'deduped-status', 'episodic'),
];

/**
 * Query set: each positive query targets one real fact by its distinctive
 * subject; a negative query (expectRecall false) should retrieve nothing. The
 * offline hashing embedder's hybrid>0 gate admits low-cosine noise, so negative
 * controls may report a small non-zero recall — that is an embedder limitation,
 * not a fixture error.
 */
export const QUERIES = [
  { id: 'pref/package-manager', type: 'preference', query: 'which package manager does the operator use', targetSubject: 'pref:package-manager', expectRecall: true },
  { id: 'pref/container-runtime', type: 'preference', query: 'which container runtime is used locally', targetSubject: 'pref:container-runtime', expectRecall: true },
  { id: 'project/bayjf-frontend', type: 'cross-session-fact', query: 'what frontend does project:bayjf use', targetSubject: 'project:bayjf', expectRecall: true },
  { id: 'project/bayjf-api', type: 'cross-session-fact', query: 'what api framework does project:bayjf use', targetSubject: 'project:bayjf', expectRecall: true },
  { id: 'project/bayjf-db', type: 'cross-session-fact', query: 'which database does project:bayjf use', targetSubject: 'project:bayjf', expectRecall: true },
  { id: 'registry/tier0', type: 'cross-session-fact', query: 'how many tier0 projects are there', targetSubject: 'registry', expectRecall: true },
  { id: 'project/growth-os-tier', type: 'cross-session-fact', query: 'what tier is project:growth-os', targetSubject: 'project:growth-os', expectRecall: true },
  { id: 'project/loom-backend', type: 'cross-session-fact', query: 'what backend does project:loom use', targetSubject: 'project:loom', expectRecall: true },
  { id: 'decision/security', type: 'cross-session-fact', query: 'how is security configured by default', targetSubject: 'decision:security', expectRecall: true },
  { id: 'decision/branch', type: 'cross-session-fact', query: 'what is the branch policy', targetSubject: 'decision:branch', expectRecall: true },
  { id: 'single-doc/01', type: 'single-doc-negative', query: 'summarize the document about invoicing', expectRecall: false },
  { id: 'single-doc/02', type: 'single-doc-negative', query: 'what is the weather forecast', expectRecall: false },
];
