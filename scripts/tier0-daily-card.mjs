#!/usr/bin/env node
/**
 * T0-M3 daily fixed card: create the bayjf doc-index card, dispatch it to the
 * configured employee, wait for the run to park in review, and leave the gate
 * report on the card. The executor is an employee resolved by baseAgentId, so
 * swapping runtimes is a one-variable change (TIER0_DAILY_RUNTIME, default
 * codebuddy) and does not touch the card shape.
 *
 * Approval is switched by TIER0_DAILY_ACCEPT: off by default (the card parks in
 * review for a human), on in the launchd wrapper so an unattended 09:00 run
 * closes its own loop. It exits 0 when the card reached in_review (or was
 * accepted), 2 when the run failed, 1 on a setup error. If the accept cannot
 * merge the worktree back into the base repo (dirty base, conflict) the card
 * stays in_review and the log records `merge-blocked` with the reason.
 *
 * Required env:
 *   ZEUS_BASE_URL   default http://127.0.0.1:8787
 *   ZEUS_INTERNAL_TOKEN
 * Optional:
 *   TIER0_DAILY_REPO   default /Users/jiangfeng/000mycodes/bayjf
 *   TIER0_DAILY_OUT    default <zeus>/data/daily
 *   TIER0_DAILY_TIMEOUT_MS default 900000 (15 min)
 *   TIER0_DAILY_ACCEPT default off; 1 accepts the card once it is in_review
 *   TIER0_DAILY_RUNTIME default doubao; which agent employee takes the card
 *   TIER0_DAILY_FALLBACK_RUNTIME default codebuddy; used from attempt 2 onwards,
 *     so a throttled primary does not burn all retries on the same 429
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = (process.env.ZEUS_BASE_URL || 'http://127.0.0.1:8787').replace(/\/$/, '');
const TOKEN = process.env.ZEUS_INTERNAL_TOKEN || '';
const REPO = process.env.TIER0_DAILY_REPO || '/Users/jiangfeng/000mycodes/bayjf';
const OUT = process.env.TIER0_DAILY_OUT || '/Users/jiangfeng/000mycodes/zeus/data/daily';
const TIMEOUT_MS = Number(process.env.TIER0_DAILY_TIMEOUT_MS || 900000);
const ORG = 'org:tier0-daily';
// T0-M8: an unattended 09:00 run should close its own loop. Default stays off so
// a manual run still parks in review for a human.
const ACCEPT = ['1', 'true', 'yes', 'on'].includes(String(process.env.TIER0_DAILY_ACCEPT || '').trim().toLowerCase());
// Which agent employee takes the daily card. doubao is the default: it carries
// its own account and is not subject to codebuddy's hourly quota (which returned
// 429 for two hours straight on 2026-12-15). codebuddy is the second choice.
const RUNTIME = (process.env.TIER0_DAILY_RUNTIME || 'doubao').trim();
// The 09:00 run is unattended: if the primary runtime is throttled, retrying the
// same account three times just records the same 429 three times. From the
// second attempt the card goes to this runtime instead (empty disables).
const FALLBACK_RUNTIME = (process.env.TIER0_DAILY_FALLBACK_RUNTIME ?? 'codebuddy').trim();

if (!TOKEN) {
  console.error('ZEUS_INTERNAL_TOKEN is required');
  process.exit(1);
}

const date = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
const title = `每日文档索引刷新（bayjf）· ${date}`;
mkdirSync(OUT, { recursive: true });
const evidencePath = join(OUT, `${date}.json`);
const out = { date, base: BASE, repo: REPO, at: new Date().toISOString(), steps: [] };
const log = (step, data = {}) => {
  out.steps.push({ step, at: new Date().toISOString(), ...data });
  console.log(`[${step}]`, JSON.stringify(data));
};
const save = () => writeFileSync(evidencePath, JSON.stringify(out, null, 2));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(path, { method = 'GET', body } = {}) {
  const payload = body ?? (method === 'GET' ? undefined : {});
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      ...(payload ? { 'content-type': 'application/json' } : {}),
    },
    ...(payload ? { body: JSON.stringify(payload) } : {}),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: res.status, body: parsed };
}

/**
 * Accept the card when the wrapper asked for it. Returns true only when the
 * accept call itself succeeded; a failed accept leaves the card in review for a
 * human and never turns the run into a failure.
 */
async function maybeAccept(card, why) {
  if (!ACCEPT || !card?.id || card.status !== 'in_review') return false;
  const accepted = await api(`/api/v1/board/tasks/${card.id}/review/accept`, { method: 'POST', body: {} });
  const ok = accepted.status >= 200 && accepted.status < 300;
  // Accept refuses to settle when the worktree commit cannot be merged into
  // the base branch (dirty checkout / conflict). That is not a failed run: the
  // card stays in_review for a human, but it must be visible in the log.
  const mergeBlocked = !ok && accepted.body?.details?.workspaceMerge;
  log(ok ? 'accepted' : mergeBlocked ? 'merge-blocked' : 'accept-failed', {
    card: card.id,
    why,
    status: accepted.status,
    ...(ok ? {} : { body: accepted.body }),
  });
  return ok;
}

async function main() {
  let up = false;
  for (let i = 0; i < 20; i++) {
    try {
      const r = await api('/healthz');
      if (r.status === 200) { up = true; break; }
    } catch { /* retry */ }
    await sleep(1000);
  }
  if (!up) { log('boot', { ok: false }); save(); process.exit(1); }
  log('boot', { ok: true });

  // Phase 2 moved board dispatch onto employee + profile.runtime, so the card
  // run no longer resolves a department/position. The org is still ensured so a
  // fresh demo DB has somewhere to put the card's org task. The board also only
  // names employees (not bare runtimes), so resolve the auriga employee by
  // baseAgentId — a fresh DB or a roster change fails here with a clear message
  // instead of a confusing 400 at card creation.
  await api('/api/v1/org/organizations', { method: 'POST', body: { id: ORG, name: 'Tier 0 每日卡', scaleTier: 'single' } });
  const roster = await api(`/api/v1/board/participants?organizationId=${encodeURIComponent(ORG)}`);
  const participants = Array.isArray(roster.body?.participants) ? roster.body.participants : [];
  const findByRuntime = (runtime) => participants.find((p) => p.type === 'agent' && p.baseAgentId === runtime);
  const seenRuntimes = participants.filter((p) => p.type === 'agent').map((p) => p.baseAgentId).join(', ') || 'none';
  const executor = findByRuntime(RUNTIME);
  if (!executor?.id) {
    log('setup', { organization: ORG, error: `no agent employee with runtime ${RUNTIME} in roster (have: ${seenRuntimes})`, wanted: RUNTIME });
    save();
    process.exit(1);
  }
  /** Which employee takes this attempt: primary first, fallback from attempt 2. */
  const pickAssignee = (attempt) => {
    if (attempt > 1 && FALLBACK_RUNTIME && FALLBACK_RUNTIME !== RUNTIME) {
      const backup = findByRuntime(FALLBACK_RUNTIME);
      if (backup?.id) return { ref: `agent:${backup.id}`, runtime: backup.baseAgentId };
    }
    return { ref: `agent:${executor.id}`, runtime: executor.baseAgentId };
  };
  log('setup', { organization: ORG, assignee: `agent:${executor.id}`, runtime: executor.baseAgentId, fallback: FALLBACK_RUNTIME || null, have: seenRuntimes });

  // One card per day. A same-day rerun reuses an open/reviewed card; a blocked
  // card is never re-run in place (its run stays bound to the failed org task),
  // so each retry gets its own card and the failure history stays visible.
  // Model access (Agnes free tier over the proxy) fails intermittently, so a
  // failed attempt is retried with a fresh card after TIER0_DAILY_RETRY_GAP_MS.
  const attempts = Number(process.env.TIER0_DAILY_ATTEMPTS || 3);
  const gapMs = Number(process.env.TIER0_DAILY_RETRY_GAP_MS || 180000);
  let lastCard = null;
  let lastOrgStatus = null;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const assignee = pickAssignee(attempt);
    const listed = await api('/api/v1/board/tasks');
    const tasks = Array.isArray(listed.body) ? listed.body : (listed.body?.tasks ?? []);
    const sameDay = tasks.filter((task) => task.title === title || task.title.startsWith(`${title}（重试`));
    const reusable = sameDay.find((task) => task.status !== 'blocked') ?? null;
    let card = reusable;
    if (!reusable) {
      const retry = sameDay.length;
      const cardTitle = retry > 0 ? `${title}（重试 ${retry}·${assignee.runtime}）` : title;
      const created = await api('/api/v1/board/tasks', {
        method: 'POST',
        body: {
          title: cardTitle,
          description: `Run \`npm run doc:index\` to regenerate docs/000MYCODES_DOC_INDEX.md, then \`npm run check:doc-index\`. Append a line "- ${date} doc-index: refreshed" (index changed) or "- ${date} doc-index: no-change" to docs/tier0/daily-log.md, creating the file with a "# Tier 0 每日跑穿记录" heading if it is missing. Commit everything with message "docs(daily): ${date}". Do not touch any other file.`,
          acceptance: 'check:doc-index passes, the daily-log line for the date exists, and the change is committed',
          assignee: assignee.ref,
          status: 'todo',
        },
      });
      if (created.status !== 201) {
        log('card-create', { status: created.status, body: created.body });
        save();
        process.exit(1);
      }
      card = created.body;
    }
    log('card', { id: card.id, reused: Boolean(reusable), status: card.status, attempt, assignee: assignee.ref, runtime: assignee.runtime });
    if (card.status === 'in_review' || card.status === 'done') {
      log('already', { status: card.status });
      // A previous run may have parked in review with no one watching (T0-M8).
      const accepted = await maybeAccept(card, 'already');
      log('already-done', { status: card.status, accepted });
      save();
      process.exit(0);
    }

    const started = await api(`/api/v1/board/tasks/${card.id}/run`, {
      method: 'POST',
      body: { repo: REPO, baseRef: 'HEAD', review: true },
    });
    log('run', {
      status: started.status,
      cardStatus: started.body?.status,
      orgTaskId: started.body?.execution?.orgTaskId ?? null,
      attempt,
    });
    if (started.status !== 202) {
      save();
      process.exit(1);
    }
    const orgTaskId = started.body?.execution?.orgTaskId ?? null;

    const deadline = Date.now() + TIMEOUT_MS;
    let orgStatus = null;
    while (Date.now() < deadline) {
      await sleep(5000);
      const task = orgTaskId ? await api(`/api/v1/org/tasks/${orgTaskId}`) : null;
      orgStatus = task?.body?.status ?? null;
      if (['review', 'done', 'failed', 'awaiting_decision', 'cancelled'].includes(orgStatus)) break;
    }
    const synced = await api(`/api/v1/board/tasks/${card.id}/sync`, { method: 'POST' });
    card = synced.body?.task ?? card;
    log('settled', { cardStatus: card?.status, orgStatus, evidence: card?.evidence ?? null, attempt });

    if (card?.status === 'in_review') {
      const artifacts = await api(`/api/v1/board/tasks/${card.id}/artifacts`);
      const names = (artifacts.body?.artifacts ?? []).map((artifact) => artifact.name);
      log('artifacts', { status: artifacts.status, names });
      const accepted = await maybeAccept(card, 'run');
      log('next', { action: accepted ? 'accepted automatically' : 'human review in /board', card: card.id });
      save();
      process.exit(0);
    }
    lastCard = card?.id ?? null;
    lastOrgStatus = orgStatus;
    if (attempt < attempts) {
      log('retry', { inMs: gapMs, attempt, card: card?.id ?? null, orgStatus });
      await sleep(gapMs);
    }
  }

  log('failed', { cardStatus: lastCard, orgStatus: lastOrgStatus, attempts });
  save();
  process.exit(2);
}

// Proves the accept request shape, auth header and error handling without
// touching a real card: a missing id must come back 404, not throw.
if (process.argv.includes('--selftest-accept')) {
  const probe = await api('/api/v1/board/tasks/__selftest__/review/accept', { method: 'POST', body: {} });
  console.log('[selftest-accept]', JSON.stringify({ status: probe.status, body: probe.body }));
  process.exit(probe.status === 404 ? 0 : 1);
}

main().catch((error) => {
  log('exception', { message: error instanceof Error ? error.message : String(error) });
  save();
  process.exit(1);
});
