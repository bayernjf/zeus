import vm from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { SkillRegistry } from '../src/skills/registry.js';

/**
 * 6.19 operator-surface guard: the skills panel used to say explicit spec
 * registration went through the API, so the operator had no write face for
 * `POST /api/skills` beyond curl. These checks pin the form markup, the
 * request shape the script builds, and the zh/en resource parity that the
 * i18n gate requires for every new string.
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

const FORM_KEYS = [
  'skill.registerTitle',
  'skill.registerBody',
  'skill.register',
  'skill.id',
  'skill.idPh',
  'skill.name',
  'skill.version',
  'skill.versionPh',
  'skill.domain',
  'skill.domainPh',
  'skill.description',
  'skill.tags',
  'skill.aliases',
  'skill.permissions',
  'skill.dependencies',
  'skill.inputs',
  'skill.outputs',
  'skill.registerRequired',
  'skill.registerBadJson',
  'skill.registered',
  'skill.registerFailed',
];

describe('supervisor explicit skill registration (6.19)', () => {
  it('renders the explicit-spec registration form in the skills panel', () => {
    for (const id of ['skillRegisterForm', 'skId', 'skName', 'skVersion', 'skDomain', 'skDesc', 'skTags', 'skAliases', 'skPerms', 'skDeps', 'skInputs', 'skOutputs', 'btnRegisterSkill']) {
      expect(HTML.includes(`id="${id}"`), id).toBe(true);
    }
    for (const key of ['skill.registerTitle', 'skill.registerBody', 'skill.register', 'skill.id', 'skill.name', 'skill.version', 'skill.domain', 'skill.description', 'skill.tags', 'skill.aliases', 'skill.permissions', 'skill.dependencies', 'skill.inputs', 'skill.outputs']) {
      expect(HTML.includes(`data-i18n="${key}"`), key).toBe(true);
    }
  });

  it('builds the same explicit skill spec shape that POST /api/skills accepts', () => {
    expect(HTML).toContain("api('POST', '/api/skills', body)");
    expect(HTML).toContain('if (!id || !name || !version || !description)');
    expect(HTML).toContain('raw.split(/[,\\n]/)');
    expect(HTML).toContain("t('skill.registerBadJson', { field })");
    expect(HTML).toContain('Array.isArray(parsed)');
    expect(HTML).toContain("$('btnRegisterSkill').addEventListener('click', registerSkillFromForm)");
    // the catalog reloads so the newly registered row shows up immediately
    expect(HTML).toContain('await loadCatalog();');
  });

  it('keeps both languages in parity and advertises registration in the panel hint', () => {
    for (const lang of ['zh-CN', 'en'] as const) {
      const table = RES[lang]!;
      for (const key of FORM_KEYS) {
        expect(Object.hasOwn(table, key), `${lang}:${key}`).toBe(true);
      }
      if (lang === 'en') expect(table['catalog.skillsHint']).toMatch(/register/i);
    }
    expect(RES['zh-CN']!['catalog.skillsHint']).toContain('注册');
    expect(RES['zh-CN']!['catalog.skillsHint']).not.toContain('显式规格注册与组队走 API');
  });
});

describe('POST /api/skills accepts the supervisor form payload (6.19)', () => {
  const TOKEN = 'operator-secret';
  const AUTH = { authorization: `Bearer ${TOKEN}` };
  const NOW = () => new Date('2026-12-26T00:00:00.000Z');
  let app: FastifyInstance | undefined;
  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it('registers the full shape built by the form, then rejects a duplicate and a bad version', async () => {
    const skills = new SkillRegistry(NOW);
    app = await createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('zeus-rsk-test'),
      internalToken: TOKEN,
      skillRegistry: skills,
      now: NOW,
    });
    // Same optional fields registerSkillFromForm attaches when filled in.
    const payload = {
      id: 'release-check',
      name: 'Release check',
      version: '1.2.3',
      description: 'pre-release verification checklist',
      domain: 'release',
      tags: ['release', 'check'],
      aliases: ['发布检查'],
      permissions: ['data-domain:read', 'execute'],
      dependencies: [],
      inputs: { type: 'object', properties: { ref: { type: 'string' } } },
      outputs: { type: 'object' },
    };
    const created = await app.inject({ method: 'POST', url: '/api/skills', headers: AUTH, payload });
    expect(created.statusCode).toBe(201);
    expect(await created.json()).toMatchObject({
      id: 'release-check',
      version: '1.2.3',
      domain: 'release',
      tags: ['release', 'check'],
      aliases: ['发布检查'],
      permissions: ['data-domain:read', 'execute'],
      inputs: payload.inputs,
      status: 'active',
    });
    const listed = await app.inject({ method: 'GET', url: '/api/skills', headers: AUTH });
    const listBody = (await listed.json()) as { skills: Array<{ id: string }> };
    expect(listBody.skills.map(s => s.id)).toContain('release-check');
    const dup = await app.inject({ method: 'POST', url: '/api/skills', headers: AUTH, payload });
    expect(dup.statusCode).toBe(409);
    const badVersion = await app.inject({ method: 'POST', url: '/api/skills', headers: AUTH, payload: { ...payload, version: '1.2' } });
    expect(badVersion.statusCode).toBe(400);
  });
});
