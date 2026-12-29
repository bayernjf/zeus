import { describe, it, expect } from 'vitest';
import { SCHEDULED_PAGE_HTML } from '../src/http/scheduled-page.js';
import { BOARD_PAGE_HTML } from '../src/http/board-page.js';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';

/**
 * Reverse half of the capability <-> drivable-surface audit (#44 follow-up,
 * Active work 223). The Web gate in web-supervisor-i18n.test.ts only proves the
 * forward direction: every data-act the page renders is backed by a real route.
 * It cannot see a write route the HTTP surface exposes that no operator surface
 * can actually drive - the gap shape found in the connector batch (runtime and
 * HTTP both existed, neither TUI nor Web could reach them, while the docs sent
 * operators looking for them). This test collects every write route from
 * server.ts and requires each one to be either:
 *   1. a protocol face (MCP / A2A inbound, driven by remote peers),
 *   2. driven from a shipped operator surface (Web supervisor, TUI, scripts),
 *   3. explicitly registered as HTTP-only with a PRD reference.
 * A new write route that is none of these goes red here instead of silently
 * shipping as an undrivable capability.
 */

const SERVER = readFileSync('src/http/server.ts', 'utf8');
// Only the script half of the page can read or drive a route: every api() call
// site and every delegated action lives there. The markup half names routes in
// `class="hint"` copy ("GET /api/domains"), which the substring match counted
// as a reader - two M7 slice 4 defect injections proved it: renaming the real
// call sites left the gate green because the panel label still named the path.
// Prose is not a reader, exactly as a comment is not (comments were stripped
// for the same reason).
const WEB = readSupervisorHtml().replace(/^[\s\S]*?<script>/, '');
const TUI = readdirSync('src/tui')
  .filter(f => f.endsWith('.ts'))
  .map(f => readFileSync(join('src', 'tui', f), 'utf8'))
  .join('\n');
const BOARD_PAGE = BOARD_PAGE_HTML;
// The scheduled-prompt console is a second operator surface, not a board panel:
// it creates, pauses and fires recurring prompts, so its api() sites are the
// only thing that can drive those routes.
const SCHEDULED_PAGE = SCHEDULED_PAGE_HTML;
const SCRIPTS = readdirSync('scripts')
  .filter(f => f.endsWith('.mjs'))
  .map(f => readFileSync(join('scripts', f), 'utf8'))
  .join('\n');

const CORPORA: Array<[string, string]> = [
  ['web', WEB],
  ['tui', TUI],
  ['scripts', SCRIPTS],
  ['board', BOARD_PAGE],
  ['scheduled', SCHEDULED_PAGE],
];

/** Collapse a path's parameter segments and the call sites' interpolations to
 * one placeholder so `/api/x/${id}/y`, `'/api/x/' + id + '/y'` and the route
 * `/api/x/:id/y` all normalize to `/api/x/§/y`. A trailing `+ verb`/`+ kind`
 * (the skill and seatGrant call sites pick the last path segment from the
 * delegated action) collapses as well, producing the call site's shape. */
function normalize(p: string): string {
  return p
    .replace(/\$\{[^}]*\}/g, '§')
    .replace(/['"`]\s*\+\s*[A-Za-z0-9_.$()[\]]+\s*\+\s*['"`]/g, '§')
    .replace(/['"`]\s*\+\s*[A-Za-z0-9_.$()[\]]+(?=\s*[,)])/g, '§')
    .replace(/:[a-zA-Z]+/g, '§');
}

const NORMALIZED = CORPORA.map(([name, text]) => [name, normalize(text)] as const);

/** True when `needle` occurs in `text` as a whole path, never as the prefix of
 *  a longer one. Without this, the read route `/api/memory/retractions` that
 *  the memory view legitimately shows would count as a operator of the write
 *  route `POST /api/memory/retract` (2026-10-14: it did, and the gate went red
 *  on a face that writes nothing). A trailing `?query` or string terminator is
 *  a boundary; a path character is not. */
function hasWholePath(text: string, needle: string, strictSlash = false): boolean {
  let from = 0;
  for (;;) {
    const at = text.indexOf(needle, from);
    if (at === -1) return false;
    const after = text[at + needle.length];
    // The dynamic-last-segment fallback matches a shape like `/api/skills/§`.
    // A deeper call site `/api/skills/§/versions` shares that prefix but is a
    // different route, so the fallback rejects a slash after the shape.
    const continuation = strictSlash ? /[a-zA-Z0-9_/-]/ : /[a-zA-Z0-9_-]/;
    if (after === undefined || !continuation.test(after)) return true;
    from = at + 1;
  }
}

/** The HTTP verb written on the supervisor call site that carries `needle`
 *  at offset `at` (`api('POST', '/api/...')` / `apiText('GET', ...)` /
 *  `principalApi('POST', '/api/...')`), or null
 *  when the call site is dynamic (delegated action, variable path). When a
 *  method is supplied, an explicit verb that differs from it is not an
 *  operator: the same path can be both read (GET) and written (POST, e.g.
 *  /api/v1/meetings) and a GET call must not count as a web POST operator. */
function webVerbAt(text: string, at: number): string | null {
  const prefix = text.slice(Math.max(0, at - 200), at);
  const m = /(?:api(?:Text)?|principalApi)\(\s*['"]([A-Z]+)['"]\s*,\s*['"`][^'"`]*$/.exec(prefix);
  return m ? m[1]! : null;
}

function drivenIn(path: string, method?: string): string[] {
  const needle = normalize(path);
  const direct = NORMALIZED.filter(([name, text]) => {
    if (!hasWholePath(text, needle)) return false;
    if (name === 'web' && method) {
      // Every web occurrence of the path must carry a matching verb (or be a
      // dynamic call site) for the web face to count as this route's operator.
      let from = 0;
      let counted = false;
      for (;;) {
        const at = text.indexOf(needle, from);
        if (at === -1) break;
        const after = text[at + needle.length];
        if (after === undefined || !/[a-zA-Z0-9_-]/.test(after)) {
          const verb = webVerbAt(text, at);
          if (verb === null || verb === method) counted = true;
        }
        from = at + 1;
      }
      return counted;
    }
    return true;
  }).map(([name]) => name);
  if (direct.length) return direct;
  // Dynamic last segment: the call site ends with a variable (`+ kind`, `+ verb`)
  // and the concrete verbs arrive through data-act delegation. Driven only when
  // the parameterized shape appears AND the route's last segment is a real
  // delegated action verb in the same corpus, never on the shape alone.
  const verb = path.split('/').pop()!;
  const shape = needle.replace(/\/[^/]+$/, '/§');
  // The verb reaches the call site through a delegated action literal such as
  // 'skill-install' / 'cm-waive' (the i18n gate pins those to real endpoints).
  const verbRx = new RegExp(`data-act="[^"]*${verb.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"]*"|['"\`][a-z]+-${verb.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
  return NORMALIZED.filter(([, text]) => {
    if (!hasWholePath(text, shape, true)) return false;
    return verbRx.test(text);
  }).map(([name]) => name);
}

interface Route {
  method: string;
  path: string;
  key: string;
}

const writeRoutes: Route[] = [...SERVER.matchAll(/app\.(post|delete|patch|put)\('([^']+)'/g)].map(m => ({
  method: m[1]!.toUpperCase(),
  path: m[2]!,
  key: `${m[1]!.toUpperCase()} ${m[2]}`,
}));

// Inbound protocol faces: driven by MCP clients and A2A remote agents, not by a
// human operator surface. They must never be under /api/.
const PROTOCOL_FACES = new Set(['POST /mcp', 'POST /.well-known/agent-card.json']);

// Inbound token-authenticated service faces: an external system calls them
// with its own credential, not an operator session. Unlike PROTOCOL_FACES they
// live under /api/ and are not mounted on the operator bearer token.
const INBOUND_SERVICE_FACES = new Set([
  'POST /api/v1/scheduled-webhooks/:promptId',
]);

// Deliberately HTTP-only operator actions: low-frequency, high-blast-radius or
// flow-internal endpoints whose documented operator face IS the bearer API.
// Every entry must cite the PRD line that settled the shape; an endpoint that
// later gains a TUI/Web/script operator must leave this table.
const HTTP_ONLY: Record<string, string> = {
  'POST /api/v1/meetings':
    'PRD F1 / design-meeting S4: the console opens meetings over the bearer API; the CLI `npm run meeting` is the offline operator face',
  'POST /api/v1/meetings/:id/utterances':
    'PRD F1 / design-meeting S4: speaking into a meeting is the same protocol call the CLI makes; console drives it over the bearer API',
  'POST /api/v1/meetings/:id/advance':
    'PRD F1 / design-meeting S4: round advancement is an operator action (the console button and the CLI `advance`)',
  'POST /api/v1/meetings/:id/proposals':
    'PRD F1 / design-meeting S4: the console convenes round 1 from operator-written drafts; a model-backed proposal source feeds the same route later',
  'POST /api/v1/meetings/:id/decision':
    'PRD F1 / design-meeting S4: the decision is the one action only a human can take; console posts it, CLI `decide` is the offline twin',
  'POST /api/diary/generate':
    'PRD E8.3: diary generation over the bearer API; the daily CLI path assembles the runtime in-process',
  'POST /api/dataDomains/:id/disconnect':
    'PRD v0.41: low-frequency dataDomain boundary change, deliberately HTTP operator API; CLI/MCP exposure deferred with item #18',
  'POST /api/dataDomains/:id/retarget-tenant':
    'PRD v0.41: enterprise tenant compare-and-swap, deliberately HTTP operator API; CLI/MCP exposure deferred with item #18',
  'POST /api/dataDomain/write-grants':
    'PRD E3.5 / v0.30: one-shot signed enterprise write-grant minting, an operations action over the bearer API',
  'POST /api/a2a/push-notifications':
    'PRD E4.11 / v0.86: peer callback receiver for push-delivered outbound tasks; the operator face is the peer A2A client sending the callback, not a local operator',
  'POST /api/v1/decisions/:id/approval':
    'Tier0 PRD §6.2 / T-M1-06: approval verdicts over the cross-system decision API; the calling system surfaces the human verdict, zeus only records it',
  'POST /api/v1/decisions':
    'Tier0 PRD §6.2 / T-M1-06: cross-system decision intake; the calling agent system opens the decision and zeus records it, no local operator face planned',
  'POST /api/v1/org/tasks/:id/dispatch':
    'Tier0 PRD §4.4 / design-org-model-phase3: operator dispatch of a queued org task over the bearer API; the board drives cards, not org tasks directly',
  'POST /api/v1/org/tasks/:id/resume':
    'Tier0 PRD §4.4 / design-org-model-phase3: operator resume after a decision settles; same bearer-only face as dispatch',
  'PUT /api/v1/policy':
    'Tier0 PRD §6.2 / T-M1-06: versioned policy administration over the bearer API; low-frequency high-blast-radius config action, no operator deck planned',
  'POST /api/v1/decision-webhooks':
    'Tier0 T-M8: register a decision-event push receiver (HMAC secret); the calling ops console is the consumer of the pushed events, zeus only records subscriptions, no operator deck planned',
  'DELETE /api/v1/decision-webhooks/:id':
    'Tier0 T-M8 / Active work 276: remove a decision-event push subscription; same bearer API face as the register route, no operator deck planned',
  'POST /api/v1/org/policy/thresholds':
    'Tier0 PRD §11 / T-M2-04: per-organization D0-D3 threshold configuration; low-frequency high-blast-radius config action',
  'POST /api/v1/org/experience/:id/promote':
    'Tier0 组织层五缺口方案 M4 / F4.2: the human review gate itself - promoting a rule-derived candidate into a catalog advisory is a deliberate human action; the bearer API is its only face in the self-use slice',
  'POST /api/v1/org/goals':
    'Tier0 组织层五缺口方案 M5 / F5.1: goal registration is an operator-defined intent record; the bearer API is its only entry in the self-use slice',
  'PATCH /api/v1/org/goals/:id':
    'Tier0 组织层五缺口方案 M5 / F5.1: goal status/period/project updates are deliberate operator edits; the bearer API is their only face',
  'DELETE /api/v1/org/goals/:id':
    'Tier0 组织层五缺口方案 M5 / F5.1: removing a goal registration is a deliberate operator action; archival remains available as a non-destructive status update',
  'POST /api/v1/org/tasks/:id/cancel':
    'Tier0 apollo→zeus 迁移方案 Phase 2 增量五（2026-12-05）: owner-initiated terminal governance of a running task; this batch wires the state machine and the bearer face, the supervisor org-task view is the planned operator deck',
  'POST /api/v1/memory/recall':
    'MemoryPort v1 §7 (ruling D-6): cross-agent consumer face behind ZEUS_MEMORY_SERVICE_TOKEN; the calling agent is the operator over the bearer API, namespace is its dataDomain',
  'POST /api/v1/memory/remember':
    'MemoryPort v1 §7 (ruling D-6): cross-agent consumer face behind ZEUS_MEMORY_SERVICE_TOKEN; the calling agent writes its own namespace over the bearer API',
  'POST /api/v1/memory/forget':
    'MemoryPort v1 §7 (ruling D-6): cross-agent erasure face behind ZEUS_MEMORY_SERVICE_TOKEN; requestedBy is pinned to memory-service, the calling agent is the operator',
  'POST /api/mcp':
    'G6 (design-observability §5): read-only runtime tool face over MCP JSON-RPC; the calling MCP client is the operator, memory.recall is token-namespace-bound and traces.query is operator-token only, no write tool exists on this face',
  'POST /auth/model-hub/logout':
    'Tier0 统一身份（docs/25-tier0-sso-runtime-2026-12-07）: the board page clears its own session cookie; there is no other operator to log out, so the page itself is the caller',
  'POST /api/v1/chat/conversations/:id/members':
    'CHAT-V2 M2 CHAT-TG-01 (PRD F1 / docs/22-collaboration-chat-v2-plan.md): task group member management is a principal-only API; the member management UI lands with CHAT-TG-06',
  'PATCH /api/v1/chat/conversations/:id/members/:employeeId':
    'CHAT-V2 M2 CHAT-TG-01 (PRD F1 / docs/22-collaboration-chat-v2-plan.md): task group member role/state/policy updates are a principal-only API; the member management UI lands with CHAT-TG-06',
  'POST /api/v1/chat/conversations/:id/agent-turns':
    'CHAT-V2 M2 CHAT-TG-03 (PRD F1 / docs/22-collaboration-chat-v2-plan.md): explicit manual agent-turn trigger for task groups is a principal-only API; the trigger UI lands with CHAT-TG-06',
};

// Apollo is migrated as an API-first self-use slice (Tier0 apollo→zeus 迁移方案
// §11.7, 2026-12-05). The supervisor/TUI deck for the control plane is a later
// operator-surface slice; until then the bearer API is its documented face.
const APOLLO_API_REASON =
  'Tier0 apollo→zeus 迁移方案 §11.7（2026-12-05）: API-first 自用切片；控制面写操作经 bearer API，supervisor/TUI 操作台为后续批次';
for (const key of [
  'POST /api/v1/apollo/tasks',
  'PATCH /api/v1/apollo/tasks/:id',
  'DELETE /api/v1/apollo/tasks/:id',
  'POST /api/v1/apollo/tasks/:id/cancel',
  'POST /api/v1/apollo/tasks/:id/provision',
  'POST /api/v1/apollo/tasks/:id/release',
  'POST /api/v1/apollo/tasks/:id/pipeline/execute',
  'POST /api/v1/apollo/tasks/:id/pipeline/dag',
  'POST /api/v1/apollo/tasks/:id/parallel/execute',
  'POST /api/v1/apollo/tasks/:id/final-lane',
  'POST /api/v1/apollo/tasks/:id/pipeline/retry',
  'POST /api/v1/apollo/tasks/:id/pipeline/rerun',
  'POST /api/v1/apollo/tasks/:id/coordinator/plan',
  'POST /api/v1/apollo/tasks/:id/coordinator/apply',
  'POST /api/v1/apollo/tasks/:id/pipeline/approve',
  'POST /api/v1/apollo/tasks/:id/pipeline/reject',
  'POST /api/v1/apollo/runs/:runId/accept',
  'POST /api/v1/apollo/runs/:runId/reject',
  'POST /api/v1/apollo/roles',
  'PUT /api/v1/apollo/roles/:id',
  'DELETE /api/v1/apollo/roles/:id',
  'POST /api/v1/apollo/roles/:id/test',
  'POST /api/v1/apollo/teams',
  'PUT /api/v1/apollo/teams/:id',
  'DELETE /api/v1/apollo/teams/:id',
  'POST /api/v1/apollo/profiles',
  'PUT /api/v1/apollo/profiles/:id',
  'DELETE /api/v1/apollo/profiles/:id',
  'POST /api/v1/apollo/role-templates/:templateId',
]) HTTP_ONLY[key] = APOLLO_API_REASON;

describe('operator surface coverage (every write route is drivable or explicitly API-only)', () => {
  it('collects the write set from real registration sites (positive control)', () => {
    expect(writeRoutes.length, 'the scan found no write routes - it is broken').toBeGreaterThanOrEqual(45);
    const methods = new Set(writeRoutes.map(r => r.method));
    expect(methods.has('DELETE')).toBe(true);
    // no duplicate registrations
    expect(new Set(writeRoutes.map(r => r.key)).size).toBe(writeRoutes.length);
  });

  it('drives known TUI and Web write routes (normalization positive control)', () => {
    expect(drivenIn('/api/executors/:name')).toContain('tui'); // d<n> revoke
    expect(drivenIn('/api/skills/:id/install')).toContain('web');
    expect(drivenIn('/api/escalations/:id/approve-resume')).toContain('web'); // dynamic + verb
    expect(drivenIn('/api/connectors/:id/connect')).toContain('tui'); // m<n>
    expect(drivenIn('/api/connectors/:id/connect')).toContain('web');
    // 6.21: both memory erasure writes are now driven from the memory view ...
    expect(drivenIn('/api/memory/retract')).toContain('web');
    expect(drivenIn('/api/memory/forget-subject')).toContain('web');
    // 6.20: POST /api/skills/team is now driven from the skills panel ...
    expect(drivenIn('/api/skills/team')).toContain('web');
    // ... but a static route under the same prefix whose last segment is not a
    // delegated action verb must not borrow it through the dynamic fallback.
    expect(drivenIn('/api/skills/teamx')).toEqual([]);
  });

  it('registers protocol faces outside /api and present in the route table', () => {
    for (const key of PROTOCOL_FACES) {
      const route = writeRoutes.find(r => r.key === key);
      expect(route, `${key} vanished from server.ts - update the protocol face table`).toBeTruthy();
      expect(route!.path.startsWith('/api/'), `${key} looks like an operator route, not a protocol face`).toBe(false);
    }
  });

  it('registers inbound service faces present in the route table', () => {
    for (const key of INBOUND_SERVICE_FACES) {
      expect(writeRoutes.some(route => route.key === key), `${key} vanished from server.ts`).toBe(true);
    }
  });

  it('keeps the HTTP-only table honest: every entry exists and is really undriven', () => {
    for (const key of Object.keys(HTTP_ONLY)) {
      const route = writeRoutes.find(r => r.key === key);
      expect(route, `${key} is registered HTTP-only but no longer exists - remove the stale entry`).toBeTruthy();
      const operators = drivenIn(route!.path, route!.method);
      expect(operators, `${key} now has a ${operators.join(',')} operator - move it out of the HTTP-only table`).toEqual([]);
    }
  });

  it('leaves no write route without a operator, a protocol face, or a documented API-only registration', () => {
    const missing: string[] = [];
    for (const route of writeRoutes) {
      if (PROTOCOL_FACES.has(route.key)) continue;
      if (INBOUND_SERVICE_FACES.has(route.key)) continue;
      if (Object.hasOwn(HTTP_ONLY, route.key)) continue;
      const operators = drivenIn(route.path, route.method);
      if (operators.length === 0) {
        missing.push(`${route.key} - add a Web/TUI/script operator or register it in HTTP_ONLY with a PRD reference`);
      }
    }
    expect(missing, `undrivable write routes:\n${missing.join('\n')}`).toEqual([]);
  });
});

/**
 * The read half of the same audit (M7 slice 1c, E6.5). The write half cannot see
 * a capability the runtime computes but nobody can read: `GET /api/cost` would
 * have shipped as an auditable-only fact with no face, which is exactly how the
 * cost gate stayed invisible after it was wired. A GET route must be either a
 * protocol/public face an external party consumes, read by a shipped surface
 * (supervisor, portal, TUI, scripts), or registered as API-only with a reason.
 */
const PORTAL = readFileSync(join('web', 'portal', 'index.html'), 'utf8');
/** Comment lines are prose, not readers: without this the gate would pass on a
 *  doc comment naming a path it never requests. */
function stripCommentLines(text: string): string {
  return text
    .split('\n')
    .filter(line => !/^\s*(\/\/|\*|\/\*|<!--)/.test(line))
    .join('\n');
}
const READ_CORPORA: Array<[string, string]> = [
  ...CORPORA.map(([name, text]) => [name, stripCommentLines(text)] as [string, string]),
  ['portal', stripCommentLines(PORTAL)],
];
const READ_NORMALIZED = READ_CORPORA.map(([name, text]) => [name, normalize(text)] as const);

function readIn(path: string): string[] {
  const needle = normalize(path);
  return READ_NORMALIZED.filter(([, text]) => hasWholePath(text, needle)).map(([name]) => name);
}

const readRoutes: Route[] = [...SERVER.matchAll(/app\.get\(\s*'([^']+)'/g)].map(m => ({
  method: 'GET',
  path: m[1]!,
  key: `GET ${m[1]}`,
}));

/** Faces a remote peer or an offline verifier consumes, not an operator deck. */
const READ_PROTOCOL_FACES = new Set([
  'GET /healthz',
  // design-observability §6: the Prometheus scraper face. Its reader is the
  // Tier0 OTel collector's prometheus receiver (observability repo,
  // otel/collector-config.yaml), a machine consumer like /healthz's prober -
  // not an operator deck. Gated by its own optional ZEUS_METRICS_TOKEN.
  'GET /metrics',
  'GET /api/roster/public',
  'GET /api/roster/keys',
  // The board page is its own surface: the operator opens it in a browser and
  // it calls the JSON face. Nothing fetches the HTML itself.
  'GET /board',
  // The scheduled console and the supervisor are page shells too: the first is
  // opened directly or embedded in the supervisor, the second is the console
  // itself. Nothing fetches either HTML from a script.
  'GET /scheduled',
  'GET /supervisor',
  // The console entry itself: serves the chat-default supervisor page
  // directly (no redirect); `/supervisor` remains a compatible alias.
  'GET /',
  'GET /api/audit/summary',
  'GET /.well-known/agent-card.json',
  'GET /mcp',
  // G6 (design-observability §5): public MCP server metadata for the runtime
  // tool face; deliberately carries no state about which backing stores are
  // mounted, so there is nothing for an operator deck to read either.
  'GET /api/mcp',
  // Decision API v1 (T-M1-06, design §4.2): machine-to-machine reads for
  // zeus-client (T-M1-07), commerce-os (M3) and loom; no operator deck.
  'GET /api/v1/decisions',
  'GET /api/v1/decisions/:id',
  'GET /api/v1/decisions/:id/replay',
  'GET /api/v1/policy',
  'GET /api/v1/decision-webhooks',
  // Org API v1 (T-M2, design §4.4): machine-to-machine reads for org-os and
  // commerce-os; no operator deck in the self-use slice.
  'GET /api/v1/org/organizations',
  'GET /api/v1/org/organizations/:id',
  'GET /api/v1/org/tasks',
  'GET /api/v1/org/tasks/:id',
  // F4.2 experience: machine reads for the ops console / calling org system;
  // the review gate is the bearer POST registered HTTP_ONLY above.
  'GET /api/v1/org/experience',
  'GET /api/v1/org/sops',
  // F5.1 goals: machine reads for the scheduler and ops console; writes are
  // the bearer-only operator faces registered HTTP_ONLY above.
  'GET /api/v1/org/goals',
  'GET /api/v1/org/goals/:id',
  // F5.3 template catalog: read-only discovery for the bearer API caller.
  'GET /api/v1/org/goal-templates',
  // Phase-2 roster reads: machine-to-machine reads for the org caller; the
  // supervisor org/team/employee view is a later operator-deck slice.
  'GET /api/v1/org/teams',
  'GET /api/v1/org/employees',
  // Memory API v1 (MemoryPort v1 §7, ruling D-6): machine-to-machine reads
  // for the cross-agent consumer face behind ZEUS_MEMORY_SERVICE_TOKEN; the
  // calling agent is the reader, namespace is its dataDomain. No operator deck.
  'GET /api/v1/memory/counts',
]);

/** Mounted per boot depending on configuration; reading them is a follow-up,
 *  each registered with why it is not on a face yet.
 *
 *  This table was 10 entries on 2026-10-13 and 6 on 2026-10-14, when supervisor
 *  v1.20 (M7 slice 4 first batch) put readers on the trace tree, the skill
 *  version history, the first-day briefing and the access probe. The remaining
 *  six (the memory face) were closed by v1.21 the same day, so the table is
 *  empty again: every bearer-mounted read route now has a reader on at least
 *  one shipped face, or is a protocol face.
 *
 *  An empty table is not permission to stop checking. The "leaves no read
 *  route without a reader" test below is the invariant; this table is only the
 *  honest escape hatch, and a reason string must cite where a gap is tracked
 *  so the table cannot be used to bury one. If a future batch adds a read
 *  route nobody can drive, it belongs here the day it ships, not later. */
const READ_API_ONLY: Record<string, string> = {
  // TracePort v1 §5 (D-5, W2-4): the cross-intent trace query face ships
  // API-only; the ops-console /app/traces BFF page (W2-5) is its reader.
  'GET /api/v1/traces': 'tracked: PRD F2 / D-5 (TracePort v1 section 5; ops-console reader lands with W2-5)',
  // The hub callback is a browser redirect target, not a read: the hub's
  // browser lands here with a code and leaves with a cookie.
  'GET /auth/model-hub/callback':
    'tracked: deferred #统一身份 - the model-hub authorize redirect lands here; the browser is the caller and the answer is a 302, never a body an operator reads',
  // CHAT-V2 M2 CHAT-TG-01: task group membership read API ships before the
  // task group UI (CHAT-TG-06); the read becomes web-driven when that lands.
  'GET /api/v1/chat/conversations/:id/members':
    'tracked: PRD F1 / CHAT-V2 M2 CHAT-TG-01 - task group membership read API; the task group UI lands with CHAT-TG-06',
};

// Apollo control-plane reads: the API is the operator face in the self-use
// slice; the supervisor deck is tracked as a later slice, not silently lost.
const APOLLO_READ_REASON =
  'tracked: PRD Tier0 apollo→zeus 迁移方案 §11.7（2026-12-05）: 控制面只读面先经 bearer API，supervisor/TUI 读数台为后续批次';
for (const key of [
  'GET /api/v1/apollo/metrics',
  'GET /api/v1/apollo/tasks',
  'GET /api/v1/apollo/tasks/:id',
  'GET /api/v1/apollo/tasks/:id/runs',
  'GET /api/v1/apollo/tasks/:id/handoffs',
  'GET /api/v1/apollo/tasks/:id/pipeline',
  'GET /api/v1/apollo/tasks/:id/coordinator',
  'GET /api/v1/apollo/tasks/:id/budget',
  'GET /api/v1/apollo/tasks/:id/export',
  'GET /api/v1/apollo/runs/:runId',
  'GET /api/v1/apollo/runs/:runId/events',
  'GET /api/v1/apollo/roles',
  'GET /api/v1/apollo/roles/:id',
  'GET /api/v1/apollo/roles/:id/resolve',
  'GET /api/v1/apollo/teams',
  'GET /api/v1/apollo/teams/:id',
  'GET /api/v1/apollo/teams/:id/tasks',
  'GET /api/v1/apollo/profiles',
  'GET /api/v1/apollo/profiles/:id',
  'GET /api/v1/apollo/role-templates',
]) READ_API_ONLY[key] = APOLLO_READ_REASON;

describe('operator surface coverage - read routes', () => {
  it('collects the read set from real registration sites (positive control)', () => {
    expect(readRoutes.length, 'the scan found no GET routes - it is broken').toBeGreaterThanOrEqual(30);
    expect(readRoutes.some(r => r.key === 'GET /api/cost'), 'GET /api/cost is not in the route table').toBe(true);
    expect(new Set(readRoutes.map(r => r.key)).size).toBe(readRoutes.length);
  });

  it('sees a route that is genuinely read (normalization positive control)', () => {
    expect(readIn('/api/cost')).toEqual(expect.arrayContaining(['tui', 'web']));
    expect(readIn('/api/roster/public')).toContain('portal');
    expect(readIn('/api/state')).toContain('tui');
    // M7 slice 4 first batch (2026-10-14, supervisor v1.20): the four read
    // routes that left READ_API_ONLY must be seen on a real face, or their
    // removal from the table would be the only thing keeping the gate green.
    expect(readIn('/api/intents/:id/trace'), 'trace tree lost its reader').toContain('web');
    expect(readIn('/api/skills/:id/versions'), 'skill versions lost their reader').toContain('web');
    expect(readIn('/api/domains/access'), 'access probe lost its reader').toContain('web');
    // M7 slice 4 second batch (2026-10-14, supervisor v1.21): the memory face.
    // The six endpoints that emptied READ_API_ONLY must stay read on a real
    // face - an empty table is not permission to stop checking.
    expect(readIn('/api/memory/events'), 'memory events lost their reader').toContain('web');
    expect(readIn('/api/memory/facts'), 'memory facts lost their reader').toContain('web');
    expect(readIn('/api/memory/replay'), 'memory replay lost its reader').toContain('web');
    expect(readIn('/api/memory/recall'), 'memory recall lost its reader').toContain('web');
    expect(readIn('/api/memory/retractions'), 'memory retractions lost their reader').toContain('web');
    expect(readIn('/api/memory/integrity'), 'memory integrity lost its reader').toContain('web');
    // 6.22: the three meeting read routes are now read on the supervisor
    // meetings view (list, detail, minutes download), so they left READ_API_ONLY.
    expect(readIn('/api/v1/meetings'), 'meeting list lost its reader').toContain('web');
    expect(readIn('/api/v1/meetings/:id'), 'meeting detail lost its reader').toContain('web');
    expect(readIn('/api/v1/meetings/:id/markdown'), 'meeting minutes lost its reader').toContain('web');
    // 6.23: the eval-runs query route now has a supervisor reader (evals view).
    expect(readIn('/api/v1/eval-runs'), 'eval runs lost their reader').toContain('web');
  });

  it('keeps the read-only tables honest: entries exist and are really unread', () => {
    for (const [key, reason] of Object.entries(READ_API_ONLY)) {
      const route = readRoutes.find(r => r.key === key);
      expect(route, `${key} is registered read-only but no longer exists - remove the stale entry`).toBeTruthy();
      expect(readIn(route!.path), `${key} now has a reader - move it out of the read-only table`).toEqual([]);
      // A registration without a tracked place to come back to is how a gap
      // becomes permanent.
      expect(reason, `${key} is registered with no tracking reference`).toMatch(/tracked: .*(Active work|deferred|PRD)/);
    }
    // The table is empty as of 2026-10-14 (v1.21). Pin the closure of the ten
    // routes it once held: re-registering one of them without a reader is
    // exactly the "bury the gap" failure the table exists to prevent, and the
    // loop above is vacuous while the table is empty.
    const CLOSED_2026_10_14 = [
      'GET /api/intents/:id/trace',
      'GET /api/memory/events',
      'GET /api/memory/facts',
      'GET /api/memory/replay',
      'GET /api/memory/recall',
      'GET /api/memory/retractions',
      'GET /api/memory/integrity',
      'GET /api/skills/:id/versions',
      'GET /api/domains/access',
    ];
    for (const key of CLOSED_2026_10_14) {
      expect(Object.hasOwn(READ_API_ONLY, key), `${key} is registered read-only again - if it truly lost its reader, fix the reader, do not bury the gap`).toBe(false);
    }
    for (const key of READ_PROTOCOL_FACES) {
      expect(readRoutes.find(r => r.key === key), `${key} vanished - update the read protocol face table`).toBeTruthy();
    }
  });

  it('caps the registered read gaps so a new one cannot be added without a decision', () => {
    // 2026-10-13 baseline: ten routes the runtime computes that no face reads.
    // 2026-10-14: four closed by supervisor v1.20 (M7 slice 4 first batch),
    // the memory six closed by v1.21 (second batch) - the table is empty.
    // Raising this number is the moment a new unread capability is being
    // shipped, and an entry without a tracked destination is a buried one.
    // 2026-12-07: +1 = GET /auth/model-hub/callback, the model-hub authorize
    // redirect target. It is not an unread capability - the caller is the
    // browser and the answer is a 302 - but the census counts every GET, so it
    // is registered with its reason rather than special-cased out of the scan.
    // 2026-12-18: -1 = GET /api/v1/chat/turns/:turnId/events, the streaming chat
    // turn SSE endpoint (T0-M10a a4), closed by the a5 chat shell: the browser
    // now subscribes to it, so it is a read surface rather than a gap.
    expect(Object.keys(READ_API_ONLY).length, 'read-gap table grew past the tracked baseline').toBeLessThanOrEqual(27);
  });

  it('leaves no read route without a reader, a protocol face, or a documented API-only registration', () => {
    const unread: string[] = [];
    for (const route of readRoutes) {
      if (READ_PROTOCOL_FACES.has(route.key)) continue;
      if (Object.hasOwn(READ_API_ONLY, route.key)) continue;
      if (readIn(route.path).length === 0) {
        unread.push(`${route.key} - read it on a surface or register it in READ_API_ONLY with a reason`);
      }
    }
    expect(unread, `unread read routes (the runtime computes them, no operator can see them):\n${unread.join('\n')}`).toEqual([]);
  });
});
