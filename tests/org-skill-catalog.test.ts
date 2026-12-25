import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { readSupervisorHtml } from '../src/http/supervisor-page.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import type { SkillSourceSpec } from '../src/core/org/skill-catalog.js';

const TOKEN = 'operator-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };

const CATALOG: SkillSourceSpec[] = [
  {
    id: 'code-review',
    name: 'Code review',
    description: 'review a pull request',
    version: '0.1.0',
    tags: ['review'],
    sourceDir: 'data/skills/code-review',
    contentSha: 'sha-active',
    instructions: 'SECRET INSTRUCTIONS BODY',
    status: 'active',
  },
  {
    id: 'legacy-helper',
    name: 'Legacy helper',
    description: 'retired',
    version: '0.1.0',
    tags: [],
    sourceDir: 'data/skills/legacy-helper',
    contentSha: 'sha-old',
    instructions: 'OLD BODY',
    status: 'deprecated',
  },
];

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function server(withCatalog: boolean): Promise<FastifyInstance> {
  app = await createHttpServer({
    registry: new ExecutorRegistry(),
    signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN,
    ...(withCatalog ? { skillCatalog: { list: () => CATALOG } } : {}),
  });
  return app;
}

describe('GET /api/v1/org/skill-catalog (6.15)', () => {
  it('lists the employee skill catalog without SKILL.md instructions', async () => {
    const a = await server(true);
    const res = await a.inject({ method: 'GET', url: '/api/v1/org/skill-catalog', headers: AUTH });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { skills: Array<Record<string, unknown>> };
    expect(body.skills).toEqual([
      { id: 'code-review', name: 'Code review', description: 'review a pull request', version: '0.1.0', tags: ['review'], status: 'active' },
      { id: 'legacy-helper', name: 'Legacy helper', description: 'retired', version: '0.1.0', tags: [], status: 'deprecated' },
    ]);
    expect(res.body).not.toContain('SECRET INSTRUCTIONS BODY');
    expect(res.body).not.toContain('sourceDir');
  });

  it('requires a bearer token and is not mounted without a skill catalog', async () => {
    const a = await server(true);
    const noAuth = await a.inject({ method: 'GET', url: '/api/v1/org/skill-catalog' });
    expect(noAuth.statusCode).toBe(401);
    await a.close();
    app = undefined;

    const b = await server(false);
    const missing = await b.inject({ method: 'GET', url: '/api/v1/org/skill-catalog', headers: AUTH });
    expect(missing.statusCode).toBe(404);
  });
});

describe('supervisor employee form skill picker (6.15)', () => {
  it('offers catalog checkboxes instead of a free-text skills field', () => {
    const html = readSupervisorHtml();
    expect(html).toContain("api('GET', '/api/v1/org/skill-catalog')");
    expect(html).toContain("f.type === 'checks'");
    expect(html).toContain('.org-form-checks');
    expect(html).toContain('org.empSkillsHint');
    expect(html).toContain('org.empSkillsStale');
    expect(html).toContain('org.empSkillsDeprecated');
    expect(html).not.toContain('技能（逗号分隔）');
    expect(html).not.toContain('Skills (comma-separated)');
  });
});
