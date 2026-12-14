#!/usr/bin/env node
/**
 * T-M7-05: repeatable, deterministic, replayable org-level e2e closed loop.
 *
 * ⚠️ LEGACY / DEPRECATED (design-org-model-phase3 §二.0, 2026-12-14): this suite
 * exercises the legacy **position → agent-world direct** path (it spawns a real
 * agent-world with WORKER=fake and drives `agent-world:run-graph`). Employees are
 * executed through the **apollo** executor (`apollo:run-<runtime>`), a different
 * execution mechanism — so this must NOT be rewritten onto employees (that would
 * swap the system under test and produce pseudo-coverage). It retires together
 * with the position routes in P3-07. Employee-path E2E needs a separate suite.
 *
 * Boots TWO real processes (no stubs, no in-memory fake HTTP):
 *   1. a real agent-world pnpm-monorepo server (WORKER=fake replaces ONLY model
 *      calls; the graph engine, gates, human halts, events and artifacts really
 *      run), with a freshly bootstrapped first account;
 *   2. a real zeus HTTP server (SQLite + taskExecutor=agent-world + sqlite
 *      action store + an Ed25519-signed JSONL decision audit chain).
 *
 * It then drives the full chain for three job families over zeus's bearer API:
 *   - content   (tpl-xiaohongshu,   D0 autonomous, no human)
 *   - listing   (tpl-review-publish, D3 human halt → ops-lead approve → resume)
 *   - after-sales(tpl-customer-service, D2 human halt → approve → resume → webhook)
 * plus fail-closed positions:
 *   - a no-tools position            → SOP_INCOMPATIBLE at claim (zero channel calls)
 *   - an unknown workflow           → SOP_MISSING at claim (zero channel calls)
 *   - a D2-scoped position on listing→ parks at the D3 checkpoint, cannot
 *     self-authorize a D3 publish; only an external D3 approval unlocks it.
 *
 * Finally it verifies the Ed25519 audit chain (positive + tamper negative
 * control), asserts task idempotency (no second graph run on replay), and
 * writes a structured evidence bundle under outputs/tm7-e2e-repeat/.
 *
 * Every spawned process and port is freed on exit (success or failure).
 *
 * Run (Node 24, because agent-world requires it):
 *   eval "$(fnm env)" && fnm use 24.20.0 && npm run e2e:m7
 */

import process from 'node:process';

console.error(
  [
    'e2e:m7 is retired (P3-07, design-org-model-phase3 §二.0 / §六.7).',
    '',
    'This suite drove the legacy position -> agent-world direct path through',
    'POST /api/v1/org/departments, /positions and /positions/:id/assign-agent.',
    'Those routes were deleted and the position schema was dropped (migrations',
    '0025/0026), so the suite cannot run by construction.',
    '',
    'It was NOT migrated on purpose: employees execute through the apollo',
    'executor (apollo:run-<runtime>), a different mechanism, so rewriting it',
    'would swap the system under test. The employee-path E2E needs its own',
    'suite. The last working version is in git history before P3-07.',
  ].join('\n'),
);
process.exit(2);
