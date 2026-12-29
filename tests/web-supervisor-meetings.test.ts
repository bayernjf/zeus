/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call */
import vm from 'node:vm';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { MeetingStore } from '../src/meeting/store.js';

/**
 * 6.22 operator-surface: the supervisor meetings view now drives the full
 * meeting protocol over the existing bearer API: create, speak/propose,
 * advance round, converge and decide, plus list/detail/minutes download.
 * These routes are no longer HTTP_ONLY; `/proposals` (operator-drafted batch
 * convene) stays bearer-only because the console speaks through `/utterances`.
 */
const HTML = readSupervisorHtml();
const SCRIPT = HTML.slice(HTML.indexOf('// I18N-RES-END'));

function slice(start: string, end: string): string {
  const from = SCRIPT.indexOf(start);
  const to = SCRIPT.indexOf(end, from + start.length);
  if (from < 0 || to < 0) throw new Error(`missing slice: ${start} -> ${end}`);
  return SCRIPT.slice(from, to);
}

const esc = (value: unknown): string => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function sandboxForMeetingActions(): Record<string, any> {
  const sandbox: Record<string, any> = {
    esc,
    t: (key: string, params?: Record<string, unknown>) => `${key}:${JSON.stringify(params || {})}`,
  };
  vm.createContext(sandbox);
  vm.runInContext(`${slice('function meetingErrorText(', 'async function createMeetingFromForm()')} this.meetingErrorText = meetingErrorText; this.meetingClaims = meetingClaims; this.renderMeetingActionPanel = renderMeetingActionPanel;`, sandbox);
  return sandbox;
}

function loadRes(): Record<string, Record<string, string>> {
  const begin = HTML.indexOf('// I18N-RES-BEGIN');
  const end = HTML.indexOf('// I18N-RES-END');
  expect(begin).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(begin);
  const block = HTML.slice(begin, end);
  const match = block.match(/const RES = (\{[\s\S]*\});/);
  expect(match).toBeTruthy();
  const sandbox: { RES?: Record<string, Record<string, string>> } = {};
  vm.createContext(sandbox);
  vm.runInContext(`RES = ${match![1]!};`, sandbox);
  return sandbox.RES!;
}

const RES = loadRes();

const MEET_KEYS = [
  'nav.meetings',
  'meet.title',
  'meet.hint',
  'meet.colTopic',
  'meet.colStatus',
  'meet.colRound',
  'meet.colUtterances',
  'meet.colDecisions',
  'meet.colCreated',
  'meet.colActions',
  'meet.roundValue',
  'meet.empty',
  'meet.loadFailed',
  'meet.detailTitle',
  'meet.detailFailed',
  'meet.open',
  'meet.utterancesTitle',
  'meet.noUtterances',
  'meet.noDecisions',
  'meet.decisionsTitle',
  'meet.speaker',
  'meet.stance',
  'meet.round',
  'meet.content',
  'meet.rebuts',
  'meet.by',
  'meet.chosen',
  'meet.rejected',
  'meet.rationale',
  'meet.export',
  'meet.exportDone',
  'meet.exportFail',
  'meet.createTitle',
  'meet.topicLabel',
  'meet.topicPh',
  'meet.maxRoundsLabel',
  'meet.create',
  'meet.topicRequired',
  'meet.maxRoundsInvalid',
  'meet.createDone',
  'meet.actSpeak',
  'meet.actSpeaker',
  'meet.actSpeakerPh',
  'meet.actKind',
  'meet.kindHuman',
  'meet.kindAgent',
  'meet.actStance',
  'meet.stance.propose',
  'meet.stance.support',
  'meet.stance.challenge',
  'meet.stance.note',
  'meet.claimText',
  'meet.claimPh',
  'meet.evidenceKind',
  'meet.evidence.fact',
  'meet.evidence.observation',
  'meet.evidence.reference',
  'meet.evidence.counterexample',
  'meet.evidenceRef',
  'meet.evidenceRefPh',
  'meet.evidenceNote',
  'meet.rebutsLabel',
  'meet.rebutsPh',
  'meet.submitUtterance',
  'meet.speakDone',
  'meet.advance',
  'meet.advanceDisabled',
  'meet.advanceDone',
  'meet.commitDecision',
  'meet.decisionClaims',
  'meet.decisionClaimHint',
  'meet.decisionNone',
  'meet.decisionChosen',
  'meet.decisionRejected',
  'meet.byPh',
  'meet.rationalePh',
  'meet.needSpeaker',
  'meet.needClaim',
  'meet.needChallengeFields',
  'meet.needDecisionBy',
  'meet.needDecisionClaims',
  'meet.decisionDone',
  'meet.closedHint',
  'meet.err.invalidState',
  'meet.err.invalidRound',
  'meet.err.claimRequired',
  'meet.err.evidenceRequired',
  'meet.err.rebuttalRequired',
  'meet.err.unknownClaim',
  'meet.err.duplicateId',
  'meet.err.humanDecisionRequired',
  'meet.err.emptyDecision',
  'meet.err.notFound',
];

const TOKEN = 'operator-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };
const dirs: string[] = [];

async function dir(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'zeus-supervisor-meetings-'));
  dirs.push(path);
  return path;
}

async function server(path: string): Promise<FastifyInstance> {
  return createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    meetingsStore: new MeetingStore(path),
  });
}

afterEach(async () => {
  while (dirs.length > 0) {
    const path = dirs.pop();
    if (path) await rm(path, { recursive: true, force: true });
  }
});

describe('supervisor meetings view (6.22)', () => {
  it('renders the meetings view shell, navigation entry and create form', () => {
    for (const id of ['view-meetings', 'btnMeetingsRefresh', 'meetCount', 'meetingsBody', 'meetingDetailPanel', 'meetingDetailHint', 'meetingDetailBody', 'meetingCreatePanel', 'meetingCreateTopic', 'meetingCreateMaxRounds', 'btnMeetingCreate', 'meetingCreateError']) {
      expect(HTML.includes(`id="${id}"`), id).toBe(true);
    }
    expect(HTML.includes('data-view="meetings" href="#/meetings"'), 'nav entry').toBe(true);
    for (const key of ['nav.meetings', 'meet.title', 'meet.hint', 'meet.detailTitle', 'meet.createTitle', 'meet.topicLabel', 'meet.maxRoundsLabel', 'meet.create']) {
      expect(HTML.includes(`data-i18n="${key}"`), key).toBe(true);
    }
    expect(HTML.includes('<section id="view-meetings" hidden>'), 'hidden section').toBe(true);
  });

  it('wires meeting read and write call sites and escapes rendered fields', () => {
    expect(HTML.includes("meetings: 1"), 'VIEWS membership').toBe(true);
    expect(HTML.includes("['meetings', 'nav.meetings']"), 'command palette entry').toBe(true);
    expect(HTML.includes("api('GET', '/api/v1/meetings')"), 'list call');
    expect(HTML.includes("api('GET', '/api/v1/meetings/' + encodeURIComponent(id))"), 'detail call');
    expect(HTML.includes("'/api/v1/meetings/' + encodeURIComponent(id) + '/markdown'"), 'minutes call');
    expect(HTML.includes('{ withHeaders: true }'), 'minutes headers');
    expect(HTML.includes("$('meetingsBody').addEventListener('click'"), 'delegated row open');
    expect(HTML.includes("data-meeting-open=\"${esc(m.id)}\""), 'row button attr');
    expect(HTML.includes("$('btnMeetingsRefresh').addEventListener('click', loadMeetings)"), 'refresh binding');
    expect(HTML.includes("$('btnMeetingCreate').addEventListener('click', createMeetingFromForm)"), 'create binding');
    expect(HTML.includes("else if (view === 'meetings') await loadMeetings();"), 'view refresh branch');
    expect(HTML.includes("api('POST', '/api/v1/meetings', { topic, maxRounds })"), 'create call');
    expect(HTML.includes("'/api/v1/meetings/' + encodeURIComponent(currentMeetingId) + '/utterances'"), 'utterance call');
    expect(HTML.includes("'/api/v1/meetings/' + encodeURIComponent(currentMeetingId) + '/advance'"), 'advance call');
    expect(HTML.includes("'/api/v1/meetings/' + encodeURIComponent(currentMeetingId) + '/decision'"), 'decision call');
    for (const fragment of ['esc(m.topic)', 'esc(u.speakerId)', 'esc(c.text)', 'esc(d.rationale || \'—\')', 'esc(d.by)']) {
      expect(HTML.includes(fragment), fragment).toBe(true);
    }
    const meetBlock = HTML.slice(HTML.indexOf('6.22 会议视图'), HTML.indexOf('6.23 评测运行只读视图'));
    expect(meetBlock.length, 'meetings block found').toBeGreaterThan(500);
    expect(meetBlock).toContain('renderMeetingActionPanel(m)');
    expect(meetBlock).toContain('data-meeting-submit="utterance"');
    expect(meetBlock).toContain('data-meeting-advance');
    expect(meetBlock).toContain('data-meeting-submit="decision"');
    expect(meetBlock).not.toContain('/proposals');
  });

  it('has every meetings key in both zh-CN and en tables with matching placeholders', () => {
    const zh = RES['zh-CN']!;
    const en = RES.en!;
    expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
    for (const key of MEET_KEYS) {
      expect(Object.hasOwn(zh, key), `zh ${key}`).toBe(true);
      expect(Object.hasOwn(en, key), `en ${key}`).toBe(true);
      expect(zh[key]!.length, `zh ${key} empty`).toBeGreaterThan(0);
      expect(en[key]!.length, `en ${key} empty`).toBeGreaterThan(0);
      const placeholders = (v: string) => [...v.matchAll(/\{([a-zA-Z]+)\}/g)].map(m => m[1]).sort();
      expect(placeholders(en[key]!), `en ${key} placeholders`).toEqual(placeholders(zh[key]!));
    }
  });

  it('renders protocol-aware write controls for every non-terminal meeting state', () => {
    const sandbox = sandboxForMeetingActions();
    const open = sandbox.renderMeetingActionPanel({ id: 'm1', status: 'open', round: 1, maxRounds: 2, utterances: [], decisions: [] });
    expect(open).toContain('data-meeting-action="speak"');
    expect(open).toContain('data-meeting-field="speakerId"');
    expect(open).toContain('data-meeting-field="claim"');
    expect(open).toContain('data-meeting-field="evidenceRef"');
    expect(open).toContain('value="propose"');
    expect(open).toContain('value="support"');
    expect(open).toContain('value="note"');
    expect(open).not.toContain('value="challenge"');
    expect(open).not.toContain('data-meeting-field="rebuts"');
    expect(open).toContain('data-meeting-advance disabled');
    expect(open).toContain('meet.advanceDisabled');

    const round2 = sandbox.renderMeetingActionPanel({
      id: 'm1', status: 'challenging', round: 2, maxRounds: 2, decisions: [],
      utterances: [
        { id: 'u-1', speakerId: 'agent-a', round: 1, stance: 'propose', claims: [{ id: 'c1', text: '先做只读' }] },
        { id: 'u-2', speakerId: 'agent-b', round: 2, stance: 'challenge', claims: [{ id: 'c2', text: '需要证据' }], rebuts: ['c1'] },
      ],
    });
    expect(round2).toContain('value="challenge"');
    expect(round2).toContain('data-meeting-field="rebuts"');
    expect(round2).toContain('data-meeting-advance>');
    expect(round2).not.toContain('data-meeting-advance disabled');

    const converging = sandbox.renderMeetingActionPanel({
      id: 'm1', status: 'converging', round: 2, maxRounds: 2, decisions: [],
      utterances: [
        { id: 'u-1', speakerId: 'agent-a', round: 1, stance: 'propose', claims: [{ id: 'c1', text: '灰度发布 <b>x</b>' }] },
        { id: 'u-2', speakerId: 'agent-b', round: 2, stance: 'challenge', claims: [{ id: 'c2', text: '全量回滚成本高' }] },
      ],
    });
    expect(converging).toContain('data-meeting-action="decide"');
    expect(converging).toContain('data-meeting-decision-claim="c1"');
    expect(converging).toContain('data-meeting-decision-claim="c2"');
    expect(converging).toContain('value="chosen"');
    expect(converging).toContain('value="rejected"');
    expect(converging).toContain('灰度发布 &lt;b&gt;x&lt;/b&gt;');
    expect(converging).not.toContain('data-meeting-submit="utterance"');

    const decided = sandbox.renderMeetingActionPanel({ id: 'm1', status: 'decided', round: 2, maxRounds: 2, utterances: [], decisions: [] });
    expect(decided).toContain('meet.closedHint');
    expect(decided).not.toContain('data-meeting-submit');
    expect(decided).not.toContain('data-meeting-advance');

    expect(sandbox.meetingErrorText({ code: 'invalid-state', message: 'nope' })).toContain('meet.err.invalidState');
    expect(sandbox.meetingErrorText({ code: 'empty-decision', message: 'nope' })).toContain('meet.err.emptyDecision');
    expect(sandbox.meetingErrorText(new Error('boom'))).toBe('boom');
  });

  it('serves list, detail and minutes shapes the view reads from a real HTTP server', async () => {
    const app = await server(await dir());
    const at = '2026-12-26T00:00:00.000Z';
    const opened = await app.inject({
      method: 'POST', url: '/api/v1/meetings', headers: AUTH,
      payload: { id: 'm-ui', topic: '监督台会议视图', maxRounds: 2, now: at },
    });
    expect(opened.statusCode).toBe(201);
    const said = await app.inject({
      method: 'POST', url: '/api/v1/meetings/m-ui/utterances', headers: AUTH,
      payload: {
        speakerId: 'agent-a', stance: 'propose', now: at,
        claims: [{ id: 'c1', text: '先做只读面', evidence: [{ kind: 'reference', ref: 'docs/design-meeting.md', note: 'S4' }] }],
      },
    });
    expect(said.statusCode).toBe(201);

    const list = await app.inject({ method: 'GET', url: '/api/v1/meetings', headers: AUTH });
    expect(list.statusCode).toBe(200);
    const rows = list.json<{ meetings: Array<Record<string, unknown>> }>().meetings;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 'm-ui', topic: '监督台会议视图', status: 'proposing', round: 1, maxRounds: 2, utterances: 1, decisions: 0, createdAt: at });

    const detail = await app.inject({ method: 'GET', url: '/api/v1/meetings/m-ui', headers: AUTH });
    expect(detail.statusCode).toBe(200);
    const one = detail.json<{ utterances: Array<{ speakerId: string; stance: string; claims: Array<{ id: string; text: string; evidence: Array<{ kind: string; ref: string; note: string }> }> }> }>();
    expect(one.utterances[0]!.speakerId).toBe('agent-a');
    expect(one.utterances[0]!.claims[0]!.text).toBe('先做只读面');
    expect(one.utterances[0]!.claims[0]!.evidence[0]).toMatchObject({ kind: 'reference', ref: 'docs/design-meeting.md' });

    const minutes = await app.inject({ method: 'GET', url: '/api/v1/meetings/m-ui/markdown', headers: AUTH });
    expect(minutes.statusCode).toBe(200);
    expect(minutes.headers['content-type']).toContain('text/markdown');
    expect(minutes.headers['content-disposition']).toContain('m-ui.md');
    expect(minutes.body).toContain('监督台会议视图');

    const missing = await app.inject({ method: 'GET', url: '/api/v1/meetings/nope', headers: AUTH });
    expect(missing.statusCode).toBe(404);
    const anon = await app.inject({ method: 'GET', url: '/api/v1/meetings' });
    expect(anon.statusCode).toBe(401);
  });
});
