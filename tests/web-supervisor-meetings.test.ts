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
 * 6.22 operator-surface guard: the three meeting read routes
 * (GET /api/v1/meetings, GET /api/v1/meetings/:id and
 * GET /api/v1/meetings/:id/markdown) used to sit in READ_API_ONLY. The
 * supervisor meetings view now reads all three: list rows with counts, a
 * detail panel with utterances/claims/evidence/decisions, and a minutes .md
 * download. Writes (open / speak / advance / propose / decide) stay bearer
 * API or CLI only - the view mounts no POST call site.
 */
const HTML = readSupervisorHtml();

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

describe('supervisor meetings read-only view (6.22)', () => {
  it('renders the meetings view shell and its navigation entry', () => {
    for (const id of ['view-meetings', 'btnMeetingsRefresh', 'meetCount', 'meetingsBody', 'meetingDetailPanel', 'meetingDetailHint', 'meetingDetailBody']) {
      expect(HTML.includes(`id="${id}"`), id).toBe(true);
    }
    expect(HTML.includes('data-view="meetings" href="#/meetings"'), 'nav entry').toBe(true);
    for (const key of ['nav.meetings', 'meet.title', 'meet.hint', 'meet.detailTitle']) {
      expect(HTML.includes(`data-i18n="${key}"`), key).toBe(true);
    }
    expect(HTML.includes('<section id="view-meetings" hidden>'), 'hidden section').toBe(true);
  });

  it('wires the three read call sites, keeps the view read-only and escapes rendered fields', () => {
    expect(HTML.includes("meetings: 1"), 'VIEWS membership').toBe(true);
    expect(HTML.includes("['meetings', 'nav.meetings']"), 'command palette entry').toBe(true);
    expect(HTML.includes("api('GET', '/api/v1/meetings')"), 'list call');
    expect(HTML.includes("api('GET', '/api/v1/meetings/' + encodeURIComponent(id))"), 'detail call');
    expect(HTML.includes("'/api/v1/meetings/' + encodeURIComponent(id) + '/markdown'"), 'minutes call');
    expect(HTML.includes('{ withHeaders: true }'), 'minutes headers');
    expect(HTML.includes("$('meetingsBody').addEventListener('click'"), 'delegated row open');
    expect(HTML.includes("data-meeting-open=\"${esc(m.id)}\""), 'row button attr');
    expect(HTML.includes("$('btnMeetingsRefresh').addEventListener('click', loadMeetings)"), 'refresh binding');
    expect(HTML.includes("else if (view === 'meetings') await loadMeetings();"), 'view refresh branch');
    for (const fragment of ['esc(m.topic)', 'esc(u.speakerId)', 'esc(c.text)', 'esc(d.rationale || \'—\')', 'esc(d.by)']) {
      expect(HTML.includes(fragment), fragment).toBe(true);
    }
    // No write call site: the meeting write routes stay HTTP_ONLY / CLI only.
    const meetBlock = HTML.slice(HTML.indexOf('6.22 会议只读视图'), HTML.indexOf('// ===== 写操作 ====='));
    expect(meetBlock.length, 'meetings block found').toBeGreaterThan(500);
    expect(meetBlock).not.toMatch(/api(?:Text)?\(\s*'(?:POST|PUT|PATCH|DELETE)'/);
    expect(meetBlock).not.toContain('/utterances');
    expect(meetBlock).not.toContain('/proposals');
    expect(meetBlock).not.toContain('/advance');
    expect(meetBlock).not.toContain('/decision');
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

  it('serves list, detail and minutes shapes the view reads from a real HTTP server', async () => {
    const app = await server(await dir());
    const at = '2026-12-26T00:00:00.000Z';
    const opened = await app.inject({
      method: 'POST', url: '/api/v1/meetings', headers: AUTH,
      payload: { id: 'm-ui', topic: '监督台会议只读视图', maxRounds: 2, now: at },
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
    expect(rows[0]).toMatchObject({ id: 'm-ui', topic: '监督台会议只读视图', status: 'proposing', round: 1, maxRounds: 2, utterances: 1, decisions: 0, createdAt: at });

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
    expect(minutes.body).toContain('监督台会议只读视图');

    const missing = await app.inject({ method: 'GET', url: '/api/v1/meetings/nope', headers: AUTH });
    expect(missing.statusCode).toBe(404);
    const anon = await app.inject({ method: 'GET', url: '/api/v1/meetings' });
    expect(anon.statusCode).toBe(401);
  });
});
