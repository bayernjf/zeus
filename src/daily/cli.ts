#!/usr/bin/env node
/**
 * `npm run daily "<one sentence>"` — the product entry.
 *
 * This file is assembly, not a new mechanism. The runtime already resolves an
 * instruction to a skill (`recognizeIntent`), fans it out to the execution agents
 * that advertise it (`orchestrator.fanOut`), escalates a split to the oversight
 * desk, and writes into the user's own directory (`FsDataDomainStore`). What was
 * missing is one command that walks a first-time user down that path and shows
 * them the outcome. Step 1 of docs/design-self-host-loop.md.
 *
 * Two boundaries are deliberate:
 *   - Nothing leaves the machine unless `--model` is passed. Without it
 *     recognition is the local ranker, and the fan-out only reaches agents the
 *     operator registered themselves.
 *   - The record is written into the dataDomain the intent operated on. An
 *     enterprise-dataDomain result never lands in a personal directory
 *     (product-portrait constraint 4), so `--dataDomain enterprise` needs a mounted
 *     enterprise root and authorizes its write with the local operator key.
 *
 * Exit codes: 0 the report was produced and stored (including a run that ended
 * in a split waiting for the operator) · 1 nothing dispatchable, no agent
 * delivered, or the write-back failed · 2 configuration/usage error (nothing was
 * dispatched).
 */
import { readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { TextPart } from '../a2a/types.js';
import type { DecisionBackend } from '../decision/types.js';
import {
  bootRuntime,
  concurrencyBootOptions,
  costBootOptions,
  RuntimeBootError,
  resolveAuditConfig,
  resolveConcurrencyConfig,
  resolveCostConfig,
  resolveDecisionConfig,
  resolveDataDomainConfig,
  resolveExecutorSeedsConfig,
  type RuntimeBoot,
  type RuntimeBootOptions,
} from '../state/boot.js';
import { parseRetentionMode } from '../state/archive.js';
import { recognizeIntent, rankCandidates, MODEL_OPTION_LIMIT, type SkillCatalogEntry } from '../intent/recognize.js';
import { loadRskSigner } from '../http/rsk.js';
import { issueOperatorWriteGrant } from '../dataDomain/grant.js';
import type { BranchOutcome, FanOutResult } from '../core/orchestrator/types.js';
import { DataDomainError, type DataDomainConnection } from '../dataDomain/types.js';
import { DuplicateSkillError, type SkillRegistry } from '../skills/registry.js';
import { skillSpecInputFrom } from '../skills/spec-input.js';
import { renderDailyReport, parsePreviousRecord, type DailyBranchView, type DailyReportModel } from './report.js';

const DEFAULT_STATE_FILE = './data/daily-state.json';
const DEFAULT_BRANCH_TIMEOUT_MS = 60_000;

const USAGE = `usage: npm run daily -- "<one sentence>" [options]

Takes one instruction, picks the skill for it from the capability catalogue of the
agents you have registered, fans the intent out to them, prints the decision with
its evidence, and writes that same page back into your mounted directory as
markdown so a later run can read it.

Options:
  --root DIR            directory to work in, mounted read-write (repeatable;
                        ZEUS_DATA_DOMAIN_ROOTS entries are mounted alongside, and the
                        roots saved by an earlier run are re-mounted by default)
  --agent CARD[|TOKEN]  register an execution agent before dispatch (repeatable;
                        merged with ZEUS_EXECUTOR_SEEDS)
  --spec FILE           register an explicit skill spec before dispatch (repeatable;
                        JSON object or array of them, same fields POST /api/skills
                        accepts). This is how an operator declares aliases — the
                        alternate names a non-English instruction is matched against
                        by the local rules — because an Agent Card carries none.
                        Nothing is dispatched when a spec is rejected.
  --skill ID            skip recognition and dispatch this skill instead
  --params JSON         skill parameters, merged over the default
                        {"prompt": "<your sentence>"}; an agent whose skill takes
                        named parameters needs those names
  --record PATH         dataDomain-relative path for the markdown record
                        (default zeus-daily/<timestamp>-<skill>.md)
  --dataDomain personal      'personal' (default) or 'enterprise': the data domain the
                        intent operates on. An enterprise run writes its record
                        into the enterprise dataDomain on a grant signed by the local
                        operator key; it never lands in a personal directory
  --timeout MS          per-branch timeout (default ${DEFAULT_BRANCH_TIMEOUT_MS})
  --model               let this run consult the configured decision backend for
                        recognition and for split arbitration. Without it nothing
                        leaves the machine
  --state FILE          runtime state file (default ${DEFAULT_STATE_FILE},
                        ZEUS_STATE_FILE overrides, 'none' keeps state in memory)
  --help                this page

Exit codes: 0 the report was produced and stored, including a run that ended in a
split waiting for you · 1 nothing dispatchable, no agent delivered, or the
write-back failed · 2 configuration or usage error, nothing was dispatched`;

/** Exported because the exit-code contract and the tests both key on the
 *  identity of the error, not on a message match. */
export class UsageError extends Error {}

type DailyArgs = {
  instruction: string;
  roots: string[];
  agents: string[];
  /** Explicit skill specs registered before dispatch (E2.7: the only way an
   *  operator can declare aliases on this path — a card carries none). */
  specs: string[];
  skill?: string;
  params: Record<string, unknown>;
  record?: string;
  dataDomain: 'personal' | 'enterprise';
  timeoutMs: number;
  model: boolean;
  /** undefined = operator said nothing; null = they passed `--state none`. */
  stateFile?: string | null;
  help: boolean;
};

type RunContext = {
  args: DailyArgs;
  env: NodeJS.ProcessEnv;
  err: string[];
  runtime: RuntimeBoot | null;
  report: DailyReportModel | null;
  dataDomain: DataDomainConnection | null;
};

const VALUE_FLAGS = new Set(['--root', '--agent', '--skill', '--params', '--record', '--dataDomain', '--timeout', '--state', '--spec']);

/**
 * Resolves where runtime state lives. `undefined` means the operator said nothing
 * and the default file applies; `null` means they said `none` and nothing is
 * loaded or saved. Collapsing the two (a `??` chain over `null`) makes
 * `--state none` write the repository's own default file, and the next run then
 * re-mounts a dataDomain root that the earlier run's temp directory no longer
 * provides — the run fails with `dataDomain root not accessible` for a path the
 * operator never asked for.
 */
export function resolveStateFile(explicit: string | null | undefined, fromEnv: string | undefined): string | null {
  if (explicit !== undefined) return explicit;
  if (fromEnv === undefined || fromEnv === '') return DEFAULT_STATE_FILE;
  return fromEnv === 'none' ? null : fromEnv;
}

/**
 * Registers the `--spec` files into the capability catalogue before dispatch.
 *
 * This is the product entry's only route to a declared `aliases` list: an A2A
 * Agent Card has no such field, so without it a non-English instruction stays
 * unresolvable by the local rules and the operator has to name the skill.
 *
 * Every rejection — unreadable file, malformed JSON, a spec the validator
 * refuses — is a `UsageError`, which the entry maps to exit 2: nothing was
 * dispatched. A spec already in the catalogue is skipped instead, because a run
 * that persisted its state will meet the same file again on the next invocation,
 * and failing there would make the flag unusable rather than idempotent.
 */
export function registerSkillSpecs(
  registry: SkillRegistry | undefined,
  files: string[],
  read: (path: string) => string = path => readFileSync(path, 'utf8'),
): string[] {
  if (files.length === 0) return [];
  if (!registry) throw new UsageError('--spec needs the skill catalogue, which this runtime does not mount');
  const registered: string[] = [];
  for (const file of files) {
    let raw: string;
    try {
      raw = read(file);
    } catch (error) {
      throw new UsageError(`--spec file is not readable: ${file} (${(error as Error).message})`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch (error) {
      throw new UsageError(`--spec ${file} is not valid JSON: ${(error as Error).message}`);
    }
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    for (const entry of entries) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new UsageError(`--spec ${file} must hold a skill spec object, or an array of them`);
      }
      try {
        const spec = registry.register(skillSpecInputFrom(entry as Record<string, unknown>));
        registered.push(`${spec.id}@${spec.version}`);
      } catch (error) {
        if (error instanceof DuplicateSkillError) continue;
        throw new UsageError(`--spec ${file} was rejected: ${(error as Error).message}`);
      }
    }
  }
  return registered;
}

function parseArgs(argv: string[]): DailyArgs {
  const args: DailyArgs = {
    instruction: '',
    roots: [],
    agents: [],
    specs: [],
    params: {},
    dataDomain: 'personal',
    timeoutMs: DEFAULT_BRANCH_TIMEOUT_MS,
    model: false,
    help: false,
  };
  const positional: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--help' || arg === '-h') {
      args.help = true;
      continue;
    }
    if (arg === '--model') {
      args.model = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const value = argv[i + 1];
      if (!VALUE_FLAGS.has(arg)) throw new UsageError(`unknown option: ${arg}`);
      if (value === undefined || value.startsWith('--')) throw new UsageError(`${arg} needs a value`);
      i += 1;
      switch (arg) {
        case '--root':
          args.roots.push(value);
          break;
        case '--agent':
          args.agents.push(value);
          break;
        case '--spec':
          args.specs.push(value);
          break;
        case '--skill':
          args.skill = value;
          break;
        case '--record':
          args.record = value;
          break;
        case '--dataDomain':
          if (value !== 'personal' && value !== 'enterprise') {
            throw new UsageError(`--dataDomain is 'personal' or 'enterprise', got '${value}'`);
          }
          args.dataDomain = value;
          break;
        case '--timeout':
          args.timeoutMs = Number(value);
          if (!Number.isFinite(args.timeoutMs) || args.timeoutMs <= 0) {
            throw new UsageError(`--timeout must be a positive number of ms, got '${value}'`);
          }
          break;
        case '--state':
          args.stateFile = value === 'none' ? null : value;
          break;
        case '--params':
          try {
            const parsed: unknown = JSON.parse(value);
            if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
            args.params = parsed as Record<string, unknown>;
          } catch (error) {
            throw new UsageError(`--params is not a JSON object: ${(error as Error).message}`);
          }
          break;
      }
      continue;
    }
    positional.push(arg);
  }

  if (args.help) return args;
  if (positional.length === 0) {
    throw new UsageError("an instruction is required: npm run daily -- \"summarize today's deployments\"");
  }
  if (positional.length > 1) {
    throw new UsageError(`expected one instruction, got ${positional.length} (wrap it in quotes: npm run daily -- "<sentence>")`);
  }
  args.instruction = positional[0]!;
  return args;
}

/** Seed order: explicit --agent first (the operator just typed it), then env. */
function collectSeeds(args: DailyArgs, env: NodeJS.ProcessEnv): NonNullable<RuntimeBootOptions['executorSeeds']> {
  const seeds: NonNullable<RuntimeBootOptions['executorSeeds']> = [];
  for (const entry of args.agents) {
    const separator = entry.indexOf('|');
    const cardUrl = (separator < 0 ? entry : entry.slice(0, separator)).trim();
    if (!cardUrl) throw new UsageError(`--agent has an empty card URL: '${entry}'`);
    const token = separator < 0 ? undefined : entry.slice(separator + 1).trim();
    if (separator >= 0 && !token) throw new UsageError(`--agent '${entry}' has nothing after '|'`);
    seeds.push(token ? { cardUrl, token } : { cardUrl });
  }
  for (const seed of resolveExecutorSeedsConfig(env)) {
    if (!seeds.some(existing => cardUrlOf(existing) === cardUrlOf(seed))) seeds.push(seed);
  }
  return seeds;
}

function cardUrlOf(seed: string | { cardUrl: string; token?: string }): string {
  return typeof seed === 'string' ? seed : seed.cardUrl;
}

/**
 * `--root` adds a personal mount; ZEUS_DATA_DOMAIN_ROOTS stays in force (it is what the
 * deployment already declared), and the enterprise entries keep working so
 * `--dataDomain enterprise` needs nothing beyond the env the operator set.
 */
function dataDomainRootsFor(args: DailyArgs, env: NodeJS.ProcessEnv): NonNullable<RuntimeBootOptions['dataDomainRoots']> {
  const configured = resolveDataDomainConfig(env).dataDomainRoots;
  const personal = configured.filter((entry): entry is string => typeof entry === 'string');
  const enterprise = configured.filter(entry => typeof entry !== 'string');
  return [...new Set([...args.roots, ...personal]), ...enterprise];
}

/**
 * Prefer the directory the operator just named. A restored snapshot re-mounts its
 * roots before these, so "first writable match" alone would keep writing the
 * record into last week's directory.
 */
function pickDataDomain(
  connections: DataDomainConnection[],
  dataDomain: 'personal' | 'enterprise',
  requested: string[],
): DataDomainConnection | undefined {
  const candidates = connections.filter(connection => connection.type === dataDomain && !connection.readOnly);
  if (candidates.length === 0) return undefined;
  for (const root of requested) {
    const match = candidates.find(connection => connection.root === safeRealpath(root) || connection.root === resolve(root));
    if (match) return match;
  }
  return candidates[0];
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

function branchView(branch: BranchOutcome): DailyBranchView {
  const artifacts = branch.task?.artifacts ?? [];
  const report = artifacts.map(artifact => artifact['x-zeus-report']).find(value => value !== undefined);
  const parts = artifacts.flatMap(artifact => artifact.parts);
  const text = parts
    .filter((part): part is TextPart => part.kind === 'text')
    .map(part => part.text)
    .join('\n')
    .trim();
  const data = parts.find(part => part.kind === 'data');
  return {
    executor: branch.executor,
    ok: branch.ok,
    ...(branch.outcome !== undefined ? { outcome: branch.outcome } : {}),
    ...(branch.state !== undefined ? { state: branch.state } : {}),
    ...(report ? { summary: report.summary, evidence: report.evidence } : { evidence: [] }),
    ...(text ? { text } : data && data.kind === 'data' ? { text: JSON.stringify(data.data) } : {}),
    ...(branch.reason !== undefined ? { reason: branch.reason } : {}),
  };
}

function fillFromFanOut(model: DailyReportModel, result: FanOutResult): void {
  model.intentId = result.intentId;
  model.runId = result.runId;
  model.status = result.status;
  model.decision = { rule: result.decision.rule, conclusion: result.decision.conclusion, reason: result.decision.reason };
  model.positions = result.positions.map(position => ({
    executor: position.executor,
    stance: position.stance,
    ...(position.rationale !== undefined ? { rationale: position.rationale } : {}),
  }));
  model.branches = result.branches.map(branchView);
  if (result.refused) model.refused = { reason: result.refused.reason, detail: result.refused.detail };
}

/**
 * Projects a registered skill onto the catalogue shape recognition reads. The
 * aliases ride along only when the registrant declared them — recognition never
 * invents a synonym (E2.7).
 */
export function skillCatalogEntry(spec: {
  id: string;
  name: string;
  description?: string;
  aliases?: string[];
}): SkillCatalogEntry {
  return {
    id: spec.id,
    name: spec.name,
    description: spec.description ?? '',
    ...(spec.aliases !== undefined ? { aliases: spec.aliases } : {}),
  };
}

export function recordItemId(at: string, skill: string, intentId?: string): string {
  const stamp = at.replace(/:/g, '-').replace(/\.\d{3}Z$/, 'Z');
  const base = `zeus-daily/${stamp}-${skill.replace(/[^A-Za-z0-9._-]/g, '-')}`;
  // The stamp is only second-resolution, so two runs in the same second would
  // write the same path and the later one would erase the earlier page. The
  // intent id is the one fact that differs between two dispatches.
  const suffix = intentId?.replace(/^intent-/, '').replace(/[^A-Za-z0-9]/g, '').slice(0, 8);
  return suffix ? `${base}-${suffix}.md` : `${base}.md`;
}

/**
 * Reads the most recent stored daily page for the same skill in the mounted
 * dataDomain, so this run's page can carry a "previous" line. The query is anchored
 * on the two facts every daily page contains — the `zeus-daily/` prefix (Record
 * path line) and the skill id (Intent line) — so the connect-time search
 * snapshot finds them without a full listing. This is a read-only look back:
 * the result never enters the dispatch load, the params, or the protocol, and
 * a dataDomain whose store cannot answer the query simply has no previous line.
 */
async function findPreviousRecord(
  ctx: RunContext,
  skill: string,
): Promise<DailyReportModel['previous'] | undefined> {
  const store = ctx.runtime?.dataDomainStore;
  const dataDomain = ctx.dataDomain;
  if (!store || !dataDomain) return undefined;
  try {
    const hits = await store.search(dataDomain.dataDomainId, { text: `zeus-daily ${skill}`, limit: 20 });
    const hit = hits.find(candidate => candidate.itemId.startsWith('zeus-daily/'));
    if (!hit) return undefined;
    const item = await store.read(dataDomain.dataDomainId, hit.itemId);
    return parsePreviousRecord(item.content, hit.itemId);
  } catch {
    // Reading history is an enhancement, not a guarantee: a store that cannot
    // answer (no search support, an unreadable item) must not fail the run.
    return undefined;
  }
}

/** Returns true when the record did not reach the dataDomain. */
async function writeRecord(ctx: RunContext): Promise<boolean> {
  const model = ctx.report!;
  const runtime = ctx.runtime!;
  const dataDomain = ctx.dataDomain!;
  const store = runtime.dataDomainStore;
  if (!store) {
    model.writeError = 'this runtime was booted without a dataDomain store';
    return true;
  }
  const itemId = ctx.args.record ?? recordItemId(model.at, model.skill ?? 'unresolved', model.intentId);
  // Named before rendering so the page carries its own path (see report.ts).
  model.itemId = itemId;
  const markdown = renderDailyReport(model);
  if (!store.write) {
    model.writeError = 'the mounted dataDomain store does not support writes in this build';
    return true;
  }
  try {
    if (dataDomain.type === 'enterprise') {
      const signer = runtime.operatorSigner;
      if (!signer) {
        model.writeError =
          'an enterprise record needs a operator grant and this process has no operator key (set ZEUS_RSK_KEY or ZEUS_RSK_KEY_FILE)';
        return true;
      }
      const grant = await issueOperatorWriteGrant(
        { dataDomainId: dataDomain.dataDomainId, grantedBy: 'operator:daily-cli', reason: `npm run daily: ${model.skill ?? 'unresolved'}` },
        { signer },
      );
      const written = await store.write(dataDomain.dataDomainId, { itemId, data: markdown }, grant);
      model.record = { itemId: written.itemId, bytes: Buffer.byteLength(markdown, 'utf8') };
      return false;
    }
    const written = await store.write(dataDomain.dataDomainId, { itemId, data: markdown });
    model.record = { itemId: written.itemId, bytes: Buffer.byteLength(markdown, 'utf8') };
    return false;
  } catch (error) {
    model.writeError = (error as Error).message;
    ctx.err.push(`record not stored: ${(error as Error).message}`);
    return true;
  }
}

/** The dispatching path. Returns the exit code; fills ctx.report as it goes. */
async function runOnce(ctx: RunContext): Promise<number> {
  const { args, env } = ctx;
  // One backend instance serves both consumers: recognition chooses the intent
  // with it, the orchestrator arbitrates a split with the same one.
  let backend: DecisionBackend | null = null;
  const stateFile = resolveStateFile(args.stateFile, env.ZEUS_STATE_FILE);
  const roots = dataDomainRootsFor(args, env);
  const runtimeOptions: RuntimeBootOptions = {
    ...(stateFile ? { stateFile } : {}),
    ...(roots.length > 0 ? { dataDomainRoots: roots } : {}),
    ...(env.ZEUS_AUDIT_FILE ? { auditFile: env.ZEUS_AUDIT_FILE } : {}),
    ...concurrencyBootOptions(resolveConcurrencyConfig(env)),
    ...costBootOptions(resolveCostConfig(env)),
    ...(env.ZEUS_INTENT_RETENTION ? { intentRetention: parseRetentionMode(env.ZEUS_INTENT_RETENTION) } : {}),
  };
  const seeds = collectSeeds(args, env);
  if (seeds.length > 0) runtimeOptions.executorSeeds = seeds;
  const audit = resolveAuditConfig(env);
  if (audit.auditMaxBytes !== undefined) runtimeOptions.auditMaxBytes = audit.auditMaxBytes;
  if (audit.auditKeep !== undefined) runtimeOptions.auditKeep = audit.auditKeep;
  if (args.model) {
    const decision = resolveDecisionConfig(env);
    backend = decision.backend ?? null;
    if (backend) {
      runtimeOptions.decisionBackend = backend;
      runtimeOptions.judgeEnabled = decision.judgeEnabled;
    }
  }
  // The operator key is only needed to authorize an enterprise write, and loading it
  // touches the deployment's key material. A personal run loads none of it.
  if (args.dataDomain === 'enterprise') {
    const { signer } = await loadRskSigner({ env });
    runtimeOptions.operatorSigner = signer;
  }

  ctx.runtime = await bootRuntime(runtimeOptions);
  // Registered before the dataDomain is picked and before anything dispatches: a
  // rejected spec is a configuration fact, not a failed run.
  registerSkillSpecs(ctx.runtime.skillRegistry, args.specs);

  const connections = ctx.runtime.dataDomainStore?.connections() ?? [];
  const dataDomain = pickDataDomain(connections, args.dataDomain, args.roots);
  if (!dataDomain) {
    ctx.err.push(
      args.dataDomain === 'enterprise'
        ? 'no writable enterprise dataDomain to work in: mount one with ZEUS_DATA_DOMAIN_ENTERPRISE="<dir>::<tenant>"'
        : 'no writable directory to work in: pass --root DIR (the folder your notes live in), or set ZEUS_DATA_DOMAIN_ROOTS',
    );
    return 2;
  }
  ctx.dataDomain = dataDomain;

  const catalog: SkillCatalogEntry[] = (ctx.runtime.skillRegistry?.list() ?? []).map(skillCatalogEntry);
  const model: DailyReportModel = {
    at: new Date().toISOString(),
    instruction: args.instruction,
    skill: null,
    chosenBy: 'rules',
    candidates: [],
    params: {},
    dataDomain: { dataDomainId: dataDomain.dataDomainId, root: dataDomain.root, type: dataDomain.type, readOnly: dataDomain.readOnly },
    agents: ctx.runtime.registry.listAll().filter(entry => entry.status === 'active').map(entry => entry.card.name),
    positions: [],
    branches: [],
    escalations: [],
  };
  ctx.report = model;

  if (!args.skill && catalog.length === 0) {
    model.writeError = 'nothing was dispatched, so nothing was stored';
    ctx.err.push(
      'no execution agent is registered, so there is no capability catalogue to choose from.',
      'Register one with --agent <agent-card-url> (or ZEUS_EXECUTOR_SEEDS) and run again.',
    );
    return 2;
  }

  if (args.model && !backend) {
    model.note =
      '`--model` was passed but no decision backend is configured (ZEUS_DECISION_* or ZEUS_LLM_*), so this intent was chosen by the local rules only';
  }

  if (args.skill) {
    model.skill = args.skill;
    model.chosenBy = 'flag';
  } else {
    const recognition = await recognizeIntent({
      text: args.instruction,
      catalog,
      dataDomain: args.dataDomain,
      ...(args.model && backend ? { useModel: true, backend } : {}),
    });
    model.candidates = rankCandidates(catalog, args.instruction, 5).map(candidate => ({
      skill: candidate.skill,
      score: candidate.score,
    }));
    if (!recognition.ok) {
      model.failed = { reason: recognition.reason, ...(recognition.detail ? { detail: recognition.detail } : {}) };
      model.writeError = 'no intent was resolved, so nothing was stored';
      ctx.err.push(
        `no intent: ${recognition.reason}${recognition.detail ? ` — ${recognition.detail}` : ''}`,
        recognition.reason === 'no-candidates'
          ? `the catalogue is: ${catalog.map(entry => entry.id).join(', ') || '(empty)'}. A CJK instruction does not match an English-language` +
            ' catalogue by these rules: say the skill id in the instruction, or pass --skill.'
          : `ranked candidates: ${model.candidates.map(candidate => `${candidate.skill}(${candidate.score})`).join(', ') || '(none)'} — disambiguate with --skill.`,
      );
      return 1;
    }
    model.skill = recognition.intent.skill;
    model.confidence = recognition.confidence;
    if (recognition.backend) {
      model.chosenBy = 'model';
      model.backend = { kind: recognition.backend.kind, model: recognition.backend.model };
      if (model.candidates.length === 0) {
        model.note =
          `the local ranker found no lexical match for this wording, so the model chose among ` +
          `${Math.min(MODEL_OPTION_LIMIT, catalog.length)} of ${catalog.length} catalogue ids`;
      }
    }
  }

  model.params = { prompt: args.instruction, ...args.params };
  // Look back before dispatch: the previous page for this skill is context for
  // the operator reading this one, and it must be collected while the run is
  // still read-only (it is never part of the outbound load).
  if (model.skill !== null) {
    const previous = await findPreviousRecord(ctx, model.skill);
    if (previous) model.previous = previous;
  }
  const result = await ctx.runtime.orchestrator.fanOut({
    skill: model.skill,
    params: model.params,
    dataDomain: args.dataDomain,
    dataDomainId: dataDomain.dataDomainId,
    mode: 'plan',
    branchTimeoutMs: args.timeoutMs,
  });
  fillFromFanOut(model, result);
  model.escalations = ctx.runtime.oversight
    .list('pending')
    .filter(item => item.intentId === result.intentId)
    .map(item => ({ id: item.id, kind: item.kind, reason: item.reason, options: item.options }));

  // A branch delivered only when the agent itself did not report a failed task:
  // `ok` is the dispatch round trip, and an agent can answer a healthy dispatch
  // with state 'failed'. Reading `ok` alone would call that a success.
  const delivered = result.branches.filter(branch => branch.ok && branch.state !== 'failed');
  if (result.refused) {
    ctx.err.push(`dispatch refused before any request was sent: ${result.refused.reason} — ${result.refused.detail}`);
  } else if (result.branches.length === 0) {
    ctx.err.push(`no registered agent advertises skill '${model.skill}' (agents: ${model.agents.join(', ') || 'none'})`);
  } else if (delivered.length === 0) {
    ctx.err.push(
      `no agent delivered: ${result.branches
        .map(branch => `${branch.executor}=${branch.state ? `agent state ${branch.state}` : (branch.reason ?? branch.outcome ?? 'failed')}`)
        .join(', ')}`,
    );
  }

  const writeFailed = await writeRecord(ctx);
  return writeFailed ? 1 : delivered.length > 0 ? 0 : 1;
}

export async function runDailyCli(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ code: number; stdout: string; stderr: string }> {
  let args: DailyArgs;
  try {
    args = parseArgs(argv);
  } catch (error) {
    return { code: 2, stdout: '', stderr: `${(error as Error).message}\n\n${USAGE}\n` };
  }
  if (args.help) return { code: 0, stdout: `${USAGE}\n`, stderr: '' };

  const ctx: RunContext = { args, env, err: [], runtime: null, report: null, dataDomain: null };
  let code: number;
  try {
    code = await runOnce(ctx);
  } catch (error) {
    // An unmountable root and an unfetchable card are both boot-time configuration
    // facts: nothing was dispatched, so they are exit 2, not a failed run.
    code =
      error instanceof RuntimeBootError || error instanceof UsageError || error instanceof DataDomainError ? 2 : 1;
    ctx.err.push(`error: ${(error as Error).message}`);
  }

  // A one-shot entry still owns a state file, and the reason it owns one is that
  // this run's intent — and any split it left on the desk — must outlive the
  // process. Saving happens before rendering so a failed save is in the report.
  if (ctx.runtime?.stateFile) {
    try {
      await ctx.runtime.saveState();
    } catch (error) {
      ctx.err.push(`state was not saved: ${(error as Error).message}`);
      if (code === 0) code = 1;
    }
  }
  // M-10: drop the cross-process lock last. A leftover lock is reclaimed by the
  // next boot once this process' pid is gone, but a clean release is the normal
  // path and its failure is reported.
  if (ctx.runtime) {
    try {
      await ctx.runtime.releaseLock();
    } catch (error) {
      ctx.err.push(`state lock was not released: ${(error as Error).message}`);
      if (code === 0) code = 1;
    }
  }

  const storedLine =
    ctx.report?.record && ctx.dataDomain
      ? `\nstored: ${join(ctx.dataDomain.root, ctx.report.record.itemId)} (${ctx.report.record.bytes} bytes)\n`
      : '';
  const stdout = ctx.report ? `${renderDailyReport(ctx.report)}${storedLine}` : '';
  return { code, stdout, stderr: ctx.err.length > 0 ? `${ctx.err.join('\n')}\n` : '' };
}

async function main(): Promise<void> {
  const result = await runDailyCli(process.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.code);
}

// Only run as a process when invoked directly (not under vitest / imports).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main();
}
