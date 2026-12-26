import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { SkillRegistry } from '../src/skills/registry.js';

/**
 * 6.20 operator-surface guard: team resolution (`POST /api/skills/team`) was
 * the last skills-panel operation that still pointed the operator at the API.
 * These checks pin the form markup, the request/result shape the script uses
 * (including explicit ambiguous/missing presentation — never a silent pick),
 * and zh/en resource parity for the new strings.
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

const TEAM_KEYS = [
  'team.title',
  'team.body',
  'team.skills',
  'team.skillsPh',
  'team.resolve',
  'team.needSkills',
  'team.failed',
  'team.summaryComplete',
  'team.summaryIncomplete',
  'team.none',
  'team.slotOk',
  'team.slotAmbiguous',
  'team.slotMissing',
  'team.col.skill',
  'team.col.providers',
  'team.col.status',
];

describe('supervisor skill team resolution (6.20)', () => {
  it('renders the team resolution form and result block in the skills panel', () => {
    for (const id of ['skillTeamForm', 'teamSkills', 'btnResolveTeam', 'teamResult']) {
      expect(HTML.includes(`id="${id}"`), id).toBe(true);
    }
    for (const key of ['team.title', 'team.body', 'team.skills', 'team.resolve']) {
      expect(HTML.includes(`data-i18n="${key}"`), key).toBe(true);
    }
    expect(HTML.includes('data-i18n-ph="team.skillsPh"'), 'team.skillsPh').toBe(true);
  });

  it('posts required skills and renders every slot status explicitly', () => {
    expect(HTML).toContain("api('POST', '/api/skills/team', { skills })");
    expect(HTML).toContain("t('team.needSkills')");
    expect(HTML).toContain('function renderTeamResult(r)');
    // Ambiguous / missing slots are surfaced with their own badge, never collapsed into ok.
    expect(HTML).toContain("t('team.slotMissing')");
    expect(HTML).toContain("t('team.slotAmbiguous', { n: (slot.providers || []).length })");
    expect(HTML).toContain("t('team.slotOk')");
    expect(HTML).toContain("t('team.summaryComplete', { n: slots.length })");
    expect(HTML).toContain("t('team.summaryIncomplete'");
    // Slot fields come from the API response through esc(), so a hostile provider name cannot inject markup.
    expect(HTML).toContain('${esc(slot.skillId)}');
    expect(HTML).toContain('${esc(providers)}');
    expect(HTML).toContain("$('btnResolveTeam').addEventListener('click', resolveSkillTeamFromForm)");
  });

  it('keeps both languages in parity and advertises team resolution in the panel hint', () => {
    for (const lang of ['zh-CN', 'en'] as const) {
      const table = RES[lang]!;
      for (const key of TEAM_KEYS) {
        expect(Object.hasOwn(table, key), `${lang}:${key}`).toBe(true);
      }
    }
    expect(RES['zh-CN']!['catalog.skillsHint']).toContain('组队解析');
    expect(RES['zh-CN']!['catalog.skillsHint']).not.toContain('组队走 API');
    expect(RES.en!['catalog.skillsHint']).toMatch(/resolve teams/i);
    expect(RES.en!['catalog.skillsHint']).toMatch(/install/i);
  });
});

describe('POST /api/skills/team returns the shape the supervisor renders (6.20)', () => {
  const TOKEN = 'operator-secret';
  const AUTH = { authorization: `Bearer ${TOKEN}` };
  const NOW = () => new Date('2026-12-26T00:00:00.000Z');
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('marks single-provider slots ok, multiple providers ambiguous and unknown skills missing', async () => {
    const skills = new SkillRegistry(NOW);
    app = await createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('zeus-rsk-test'),
      internalToken: TOKEN,
      skillRegistry: skills,
      now: NOW,
    });
    for (const spec of [
      { id: 'alpha', name: 'Alpha', version: '1.0.0', description: 'single provider', providedBy: ['exec-a'] },
      { id: 'beta', name: 'Beta', version: '1.0.0', description: 'two providers', providedBy: ['exec-b', 'exec-c'] },
    ]) {
      const res = await app.inject({ method: 'POST', url: '/api/skills', headers: AUTH, payload: spec });
      expect(res.statusCode).toBe(201);
    }
    const mixed = await app.inject({ method: 'POST', url: '/api/skills/team', headers: AUTH, payload: { skills: ['alpha', 'beta', 'gamma'] } });
    expect(mixed.statusCode).toBe(200);
    const mixedBody = (await mixed.json()) as {
      complete: boolean;
      slots: Array<{ skillId: string; providers: string[]; ambiguous: boolean; missing: boolean }>;
      missingSkills: string[];
      ambiguousSkills: string[];
    };
    expect(mixedBody.complete).toBe(false);
    expect(mixedBody.slots.map(s => s.skillId)).toEqual(['alpha', 'beta', 'gamma']);
    expect(mixedBody.slots[0]).toMatchObject({ providers: ['exec-a'], ambiguous: false, missing: false });
    expect(mixedBody.slots[1]).toMatchObject({ providers: ['exec-b', 'exec-c'], ambiguous: true, missing: false });
    expect(mixedBody.slots[2]).toMatchObject({ providers: [], ambiguous: false, missing: true });
    expect(mixedBody.missingSkills).toEqual(['gamma']);
    expect(mixedBody.ambiguousSkills).toEqual(['beta']);

    const complete = await app.inject({ method: 'POST', url: '/api/skills/team', headers: AUTH, payload: { skills: ['alpha'] } });
    expect(complete.statusCode).toBe(200);
    expect((await complete.json()) as unknown).toMatchObject({ complete: true, missingSkills: [], ambiguousSkills: [] });

    const empty = await app.inject({ method: 'POST', url: '/api/skills/team', headers: AUTH, payload: { skills: [] } });
    expect(empty.statusCode).toBe(400);
    const anon = await app.inject({ method: 'POST', url: '/api/skills/team', payload: { skills: ['alpha'] } });
    expect(anon.statusCode).toBe(401);
  });
});