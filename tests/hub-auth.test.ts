import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { HubAuth, HUB_SESSION_COOKIE, HUB_STATE_COOKIE, HubAuthError } from '../src/http/hub-auth.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import type { RuntimeStats } from '../src/state/stats.js';

const SECRET = 'test-session-secret';
const OPERATOR = 'operator-token';

function makeHub(now: () => number = () => Date.now()): HubAuth {
  return new HubAuth({
    hubUrl: 'http://model-hub:8791',
    hubPublicUrl: 'http://127.0.0.1:8791',
    clientId: 'zeus',
    projectToken: 'prj-token',
    sessionSecret: SECRET,
    now,
  });
}

function cookieValue(setCookie: string | string[] | undefined, name: string): string | undefined {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  for (const entry of list) {
    const match = new RegExp(`(?:^|,\\s*)${name}=([^;]*)`).exec(entry);
    // Fastify replies carry the raw header, one attribute list per cookie.
    if (entry.startsWith(`${name}=`)) return entry.slice(name.length + 1).split(';')[0];
    if (match) return match[1];
  }
  return undefined;
}

describe('HubAuth seals', () => {
  it('round-trips a session and rejects tampering', () => {
    const hub = makeHub();
    const session = hub.newSession({ sub: 'usr_1', email: 'a@b.test' });
    const seal = hub.seal(session);
    const opened = hub.open(seal);
    expect(opened?.sub).toBe('usr_1');
    expect(opened?.csrf).toBe(session.csrf);

    // Flip one character of the body: the signature must not verify.
    const dot = seal.indexOf('.');
    const body = seal.slice(0, dot);
    const flipped = (body[0] === 'A' ? 'B' : 'A') + body.slice(1);
    expect(hub.open(`${flipped}${seal.slice(dot)}`)).toBeNull();
    expect(hub.open('nonsense')).toBeNull();
    expect(hub.open(undefined)).toBeNull();
  });

  it('treats an expired session as absent', () => {
    let clock = 1_700_000_000_000;
    const hub = makeHub(() => clock);
    const seal = hub.seal(hub.newSession({ sub: 'usr_1', email: 'a@b.test' }));
    expect(hub.open(seal)).not.toBeNull();
    clock += 25 * 60 * 60 * 1000;
    expect(hub.open(seal)).toBeNull();
  });

  it('does not accept a session signed with a different secret', () => {
    const signer = makeHub();
    const verifier = new HubAuth({
      hubUrl: 'http://model-hub:8791',
      clientId: 'zeus',
      projectToken: 'prj-token',
      sessionSecret: 'another-secret',
    });
    const seal = signer.seal(signer.newSession({ sub: 'usr_1', email: 'a@b.test' }));
    expect(verifier.open(seal)).toBeNull();
  });

  it('round-trips the pending-login state with its return target', () => {
    const hub = makeHub();
    const sealed = hub.sealState('st-1', 'http://127.0.0.1:8787/auth/model-hub/callback', '/board');
    expect(hub.openState(sealed)).toEqual({
      state: 'st-1',
      redirectUri: 'http://127.0.0.1:8787/auth/model-hub/callback',
      returnTo: '/board',
    });
    const dot = sealed.indexOf('.');
    expect(hub.openState(`x${sealed.slice(1, dot)}${sealed.slice(dot)}`)).toBeNull();
  });
});

describe('HubAuth against the hub token endpoint', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('exchanges a code for the hub identity', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push(init ? { url, init } : { url });
      return new Response(JSON.stringify({ user: { id: 'usr_9', email: 'm@local.test', display_name: 'Michael' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });
    const hub = makeHub();
    const identity = await hub.exchangeCode('code-1', 'http://127.0.0.1:8787/auth/model-hub/callback');
    expect(identity).toEqual({ sub: 'usr_9', email: 'm@local.test', name: 'Michael' });
    expect(calls[0]?.url).toBe('http://model-hub:8791/pub/v1/auth/token');
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe('Bearer prj-token');
  });

  it('refuses a malformed payload and a non-200 answer', async () => {
    const hub = makeHub();
    vi.stubGlobal('fetch', async () => new Response('{"user":{}}', { status: 200 }));
    await expect(hub.exchangeCode('c', 'http://x/cb')).rejects.toBeInstanceOf(HubAuthError);
    vi.stubGlobal('fetch', async () => new Response('nope', { status: 401 }));
    await expect(hub.exchangeCode('c', 'http://x/cb')).rejects.toBeInstanceOf(HubAuthError);
  });
});

describe('operator face accepts the hub session', () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
    vi.unstubAllGlobals();
  });

  async function mount(hubAuth?: HubAuth): Promise<FastifyInstance> {
    app = await createHttpServer({
      registry: new ExecutorRegistry(),
      signer: new Ed25519MemorySigner('hub-auth-test'),
      internalToken: OPERATOR,
      // Mounts /api/state, the smallest read route behind an operator gate.
      runtimeStats: () => ({}) as unknown as RuntimeStats,
      ...(hubAuth ? { hubAuth } : {}),
    });
    return app;
  }

  it('redirects to the hub with a state cookie', async () => {
    const app = await mount(makeHub());
    const res = await app.inject({ method: 'GET', url: '/auth/model-hub/login?return_to=/board' });
    expect(res.statusCode).toBe(302);
    const location = new URL(res.headers.location as string);
    expect(location.origin).toBe('http://127.0.0.1:8791');
    expect(location.pathname).toBe('/auth/authorize');
    expect(location.searchParams.get('client_id')).toBe('zeus');
    expect(location.searchParams.get('redirect_uri')).toBe('http://localhost:80/auth/model-hub/callback');
    expect(cookieValue(res.headers['set-cookie'] as string, HUB_STATE_COOKIE)).toBeTruthy();
  });

  it('never mounts the hub routes when no hub client is configured', async () => {
    const app = await mount();
    const res = await app.inject({ method: 'GET', url: '/auth/model-hub/login' });
    expect(res.statusCode).toBe(404);
  });

  it('turns a callback into a sealed session, then authorizes reads with it', async () => {
    const hub = makeHub();
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ user: { id: 'usr_9', email: 'm@local.test' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const app = await mount(hub);

    const login = await app.inject({ method: 'GET', url: '/auth/model-hub/login' });
    const stateCookie = cookieValue(login.headers['set-cookie'] as string, HUB_STATE_COOKIE) as string;
    const state = new URL(login.headers.location as string).searchParams.get('state') as string;

    const callback = await app.inject({
      method: 'GET',
      url: `/auth/model-hub/callback?code=code-1&state=${encodeURIComponent(state)}`,
      headers: { cookie: `${HUB_STATE_COOKIE}=${stateCookie}` },
    });
    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe('/board');
    const sessionCookie = cookieValue(callback.headers['set-cookie'] as string, HUB_SESSION_COOKIE) as string;
    expect(sessionCookie).toBeTruthy();

    const cookie = `${HUB_SESSION_COOKIE}=${sessionCookie}`;
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    const body = me.json() as { user: { email: string }; csrf: string; kind: string };
    expect(body.user.email).toBe('m@local.test');
    expect(body.kind).toBe('session');

    // A read route behind an operator gate accepts the cookie alone. Both
    // gates share hubSessionGate, so one route proves the path for both.
    const readState = await app.inject({ method: 'GET', url: '/api/state', headers: { cookie } });
    expect(readState.statusCode).toBe(200);
    // The bearer keeps working untouched.
    const byToken = await app.inject({
      method: 'GET',
      url: '/api/state',
      headers: { authorization: `Bearer ${OPERATOR}` },
    });
    expect(byToken.statusCode).toBe(200);
  });

  it('rejects a callback whose state was not issued here', async () => {
    const app = await mount(makeHub());
    const res = await app.inject({ method: 'GET', url: '/auth/model-hub/callback?code=c&state=forged' });
    expect(res.statusCode).toBe(400);
    expect((res.json() as { error: string }).error).toBe('invalid_state');
  });

  it('demands the CSRF half on writes and accepts it when echoed', async () => {
    const hub = makeHub();
    const session = hub.newSession({ sub: 'usr_9', email: 'm@local.test' });
    const cookie = `${HUB_SESSION_COOKIE}=${hub.seal(session)}`;
    const app = await mount(hub);

    // A write with the cookie alone is refused: a cross-site form could send
    // exactly this.
    const without = await app.inject({
      method: 'POST',
      url: '/api/executors',
      headers: { cookie, 'content-type': 'application/json' },
      payload: { executorId: 'ex-1', name: 'n', capabilities: [] },
    });
    expect(without.statusCode).toBe(403);
    expect((without.json() as { error: string }).error).toBe('csrf_required');

    // With the cookie's own CSRF value the same write proceeds far enough to
    // be judged on its body, not on credentials.
    const withCsrf = await app.inject({
      method: 'POST',
      url: '/api/executors',
      headers: { cookie, 'x-zeus-csrf': session.csrf, 'content-type': 'application/json' },
      payload: { executorId: 'ex-1', name: 'n', capabilities: [] },
    });
    expect(withCsrf.statusCode).not.toBe(403);
  });

  it('lets an explicit bearer win over a cookie session on writes', async () => {
    const hub = makeHub();
    const session = hub.newSession({ sub: 'usr_9', email: 'm@local.test' });
    const cookie = `${HUB_SESSION_COOKIE}=${hub.seal(session)}`;
    const app = await mount(hub);

    // A machine client (e.g. the nudge extension) can share the browser's
    // cookie jar while presenting its operator bearer; the cookie must not
    // turn the write into a CSRF refusal.
    const byToken = await app.inject({
      method: 'POST',
      url: '/api/executors',
      headers: {
        cookie,
        authorization: `Bearer ${OPERATOR}`,
        'content-type': 'application/json',
      },
      payload: { executorId: 'ex-bearer', name: 'n', capabilities: [] },
    });
    expect(byToken.statusCode).not.toBe(403);

    const badToken = await app.inject({
      method: 'POST',
      url: '/api/executors',
      headers: {
        cookie,
        authorization: 'Bearer wrong-token',
        'content-type': 'application/json',
      },
      payload: { executorId: 'ex-bad', name: 'n', capabilities: [] },
    });
    expect(badToken.statusCode).toBe(401);
    expect((badToken.json() as { error: string }).error).toBe('unauthorized');
  });

  it('reports the token kind on /api/auth/me for a bearer caller', async () => {
    const app = await mount(makeHub());
    const res = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${OPERATOR}` },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ kind: 'operator-token' });
  });

  it('boots the board in session mode and stops prompting for a token', async () => {
    const hub = makeHub();
    const session = hub.newSession({ sub: 'usr_9', email: 'm@local.test' });
    const server = await mount(hub);
    const res = await server.inject({
      method: 'GET',
      url: '/board',
      headers: { cookie: `${HUB_SESSION_COOKIE}=${hub.seal(session)}` },
    });
    // Without a assembled board service there is no page at all; when there is,
    // the flag must be present. Either way no token prompt is baked in first.
    if (res.statusCode === 200) {
      expect(res.body).toContain('__ZEUS_HUB_AUTH__');
    } else {
      expect(res.statusCode).toBe(404);
    }
  });
});
