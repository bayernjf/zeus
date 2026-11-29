// @ts-check
/**
 * AM-05 realistic synthetic fixture: a >=50-fact diverse dataDomain plus the
 * query set the memory-benefit runner (eval-memory.mjs) runs against it.
 *
 * The facts are realistic in SHAPE — real project/topic names, plausible
 * attributes, and all four MemoryPort categories (preference / fact / decision
 * / episodic) — but they are a benchmark fixture, NOT operator ground truth.
 * Values here must never be read as production facts or real metrics.
 */

const f = (subject, predicate, object, category) => ({ subject, predicate, object, category });

export const CORPUS = [
  // Preferences (importance 0.8)
  f('pref:editor', 'value', 'vim', 'preference'),
  f('pref:language', 'value', 'typescript', 'preference'),
  f('pref:commit-style', 'value', 'conventional-commits', 'preference'),
  f('pref:package-manager', 'value', 'npm', 'preference'),
  f('pref:node-version', 'value', '22', 'preference'),
  f('pref:persistence', 'value', 'sqlite-fts5', 'preference'),
  f('pref:security', 'value', 'fail-closed', 'preference'),
  f('pref:merge-style', 'value', 'pr-only', 'preference'),
  f('pref:docs', 'value', 'markdown', 'preference'),
  f('pref:local-runtime', 'value', 'orbstack', 'preference'),
  f('pref:rebase', 'value', 'pull-rebase-before-push', 'preference'),

  // Project facts (importance 0.5)
  f('project:zeus', 'branch', 'dev', 'fact'),
  f('project:zeus', 'test-runner', 'vitest', 'fact'),
  f('project:zeus', 'memory-backend', 'sqlite-fts5', 'fact'),
  f('project:loom', 'branch', 'dev', 'fact'),
  f('project:loom', 'backend', 'python', 'fact'),
  f('project:atlas', 'branch', 'dev', 'fact'),
  f('project:commerce-os', 'branch', 'dev', 'fact'),
  f('project:commerce-os', 'api', 'hono', 'fact'),
  f('project:commerce-os', 'database', 'supabase-postgres', 'fact'),
  f('project:growth-os', 'database', 'postgres', 'fact'),
  f('project:growth-os', 'mail', 'smtp', 'fact'),
  f('project:agent-ops', 'branch', 'dev', 'fact'),
  f('project:model-hub', 'branch', 'dev', 'fact'),
  f('project:model-hub', 'database', 'sqlite', 'fact'),
  f('project:bayjf', 'frontend', 'astro', 'fact'),
  f('project:bayjf', 'branch', 'dev', 'fact'),
  f('project:bayjf', 'hosting', 'cloudflare-pages', 'fact'),
  f('project:ops-console', 'frontend', 'astro', 'fact'),
  f('project:code-audit', 'runner', 'node', 'fact'),
  f('project:growth-agent', 'branch', 'dev', 'fact'),
  f('project:observability', 'stack', 'grafana-prometheus', 'fact'),
  f('project:job-agent', 'branch', 'dev', 'fact'),
  f('project:work-learn', 'backend', 'node', 'fact'),
  f('project:pr-helper', 'branch', 'dev', 'fact'),

  // Architecture decisions (importance 0.9)
  f('decision:auth', 'value', 'constant-time-compare', 'decision'),
  f('decision:contact-rls', 'value', 'enabled', 'decision'),
  f('decision:api-access', 'value', 'fail-closed', 'decision'),
  f('decision:main-branch', 'value', 'pr-only', 'decision'),
  f('decision:secrets', 'value', 'never-in-vite', 'decision'),
  f('decision:service-role', 'value', 'never-in-client', 'decision'),
  f('decision:tier-focus', 'value', 'tier0-only', 'decision'),
  f('decision:model-hub', 'value', 'no-end-user-byok', 'decision'),
  f('decision:multi-repo', 'value', 'atomic-commits', 'decision'),
  f('decision:deploy', 'value', 'cloudflare-pages', 'decision'),
  f('decision:embedding', 'value', 'local-hashing-offline', 'decision'),
  f('decision:quota-rls', 'value', 'fail-closed', 'decision'),

  // Episodic sessions (importance 0.3)
  f('session:2026-11-28', 'reviewed', 'tier0-status', 'episodic'),
  f('session:2026-11-28', 'fixed', 'code-audit-ci', 'episodic'),
  f('session:2026-11-28', 'cleaned', 'lint-warnings', 'episodic'),
  f('session:2026-11-29', 'created', 'am05-fixture', 'episodic'),
  f('session:2026-11-29', 'deduped', 'l05-l08', 'episodic'),
  f('session:2026-11-29', 'regenerated', 'status-views', 'episodic'),
  f('session:2026-11-29', 'pushed', 'zeus-dev', 'episodic'),
  f('session:2026-11-25', 'reviewed', 'tier1-status', 'episodic'),
  f('session:2026-11-21', 'migrated', 'vercel-to-cloudflare', 'episodic'),
];

/**
 * Query set: each positive query targets one fact by its distinctive subject;
 * a negative query (expectRecall false) should retrieve nothing. `query` embeds
 * the target's distinctive tokens so the offline hashing embedder (token
 * overlap) reliably retrieves it.
 */
export const QUERIES = [
  { id: 'pref/editor', type: 'preference', query: 'which editor does the operator use', targetSubject: 'pref:editor', expectRecall: true },
  { id: 'pref/language', type: 'preference', query: 'which language does the operator prefer', targetSubject: 'pref:language', expectRecall: true },
  { id: 'pref/package-manager', type: 'preference', query: 'which package manager does the operator use', targetSubject: 'pref:package-manager', expectRecall: true },
  { id: 'project/zeus-branch', type: 'cross-session-fact', query: 'what branch is project:zeus on', targetSubject: 'project:zeus', expectRecall: true },
  { id: 'project/bayjf-frontend', type: 'cross-session-fact', query: 'what frontend does project:bayjf use', targetSubject: 'project:bayjf', expectRecall: true },
  { id: 'project/commerce-db', type: 'cross-session-fact', query: 'which database does project:commerce-os use', targetSubject: 'project:commerce-os', expectRecall: true },
  { id: 'project/loom-backend', type: 'cross-session-fact', query: 'what backend does project:loom use', targetSubject: 'project:loom', expectRecall: true },
  { id: 'project/observability-stack', type: 'cross-session-fact', query: 'what observability stack is used', targetSubject: 'project:observability', expectRecall: true },
  { id: 'decision/api-access', type: 'cross-session-fact', query: 'how is api access configured', targetSubject: 'decision:api-access', expectRecall: true },
  { id: 'decision/main-branch', type: 'cross-session-fact', query: 'how are changes merged to main', targetSubject: 'decision:main-branch', expectRecall: true },
  { id: 'session/created-today', type: 'cross-session-fact', query: 'what was created in session 2026-11-29', targetSubject: 'session:2026-11-29', expectRecall: true },
  { id: 'single-doc/01', type: 'single-doc-negative', query: 'summarize the document about invoicing', expectRecall: false },
  { id: 'single-doc/02', type: 'single-doc-negative', query: 'summarize the document about onboarding', expectRecall: false },
  { id: 'single-doc/03', type: 'single-doc-negative', query: 'what is the weather forecast', expectRecall: false },
];
