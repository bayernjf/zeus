/**
 * Operator sign-in through model-hub (the Tier-0 identity hub).
 *
 * Until this module the only way a human opened /board was to paste the
 * operator bearer token into the page, which put the same static secret every
 * automation uses into a browser's localStorage. The hub already is the IdP for
 * every other Tier-0 product, so the operator face accepts a hub session too.
 *
 * Two credential families now share the operator face, deliberately:
 *
 *   - the bearer token stays. Services, CI and the CLI authenticate with it,
 *     and no browser redirect can replace a credential a cron job carries.
 *   - a sealed cookie carries a *human*. It authorizes the same reads, and for
 *     writes it additionally demands the CSRF half of the seal, because a
 *     cookie rides along on every cross-site request while a bearer header
 *     never does.
 *
 * The cookie is stateless: payload + HMAC under a process secret. There is no
 * session table, so "log out everywhere" is "rotate the secret and restart",
 * the same trade the hub's own session cookie makes.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { guardedFetch } from '../util/outbound-dns.js';

/** What the hub tells us about the person behind a code. */
export interface HubIdentity {
  /** hub user id (`usr_…`); stable across email changes. */
  sub: string;
  email: string;
  name?: string;
}

export interface HubAuthConfig {
  /**
   * Server-side hub base (`http://model-hub:8791` inside a compose network).
   * The token exchange is a server-to-server call and must use this one.
   */
  hubUrl: string;
  /**
   * Browser-side hub base (`http://127.0.0.1:8791`). The authorize step is a
   * browser navigation, so a container service name would not resolve. Falls
   * back to hubUrl, which is correct when the process runs on the host.
   */
  hubPublicUrl?: string;
  /** The product slug in the hub's project registry, used as the OAuth client_id. */
  clientId: string;
  /** The project token the hub issued for that slug, used as the client secret. */
  projectToken: string;
  /** HMAC key for the session cookie. Rotating it signs everyone out. */
  sessionSecret: string;
  /** Cookie lifetime in seconds. Defaults to one day. */
  sessionTtlSeconds?: number;
  /** Overridable for tests; defaults to Date.now. */
  now?: () => number;
}

export interface HubSession {
  sub: string;
  email: string;
  name?: string;
  /** Unix seconds. */
  exp: number;
  /**
   * Per-session CSRF token. Echoed by the page in `x-zeus-csrf` on writes.
   * Bound into the seal, so a forged cookie cannot invent a matching pair.
   */
  csrf: string;
}

export const HUB_SESSION_COOKIE = 'zeus_hub_session';
/** How long a pending login may sit between /login and /callback. */
export const HUB_STATE_TTL_SECONDS = 600;

export class HubAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HubAuthError';
  }
}

function base64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url');
}

function hmac(key: string, value: string): Buffer {
  return createHmac('sha256', key).update(value, 'utf8').digest();
}

/** Constant-time string compare over fixed-length digests; never length-oracles. */
function safeEqual(a: string, b: string): boolean {
  const ha = hmac('zeus-compare', a);
  const hb = hmac('zeus-compare', b);
  return timingSafeEqual(ha, hb);
}

export class HubAuth {
  private readonly hubBase: string;
  private readonly publicBase: string;
  private readonly ttlSeconds: number;
  private readonly now: () => number;

  constructor(private readonly config: HubAuthConfig) {
    this.hubBase = config.hubUrl.replace(/\/+$/, '');
    this.publicBase = (config.hubPublicUrl ?? config.hubUrl).replace(/\/+$/, '');
    this.ttlSeconds = config.sessionTtlSeconds ?? 24 * 60 * 60;
    this.now = config.now ?? Date.now;
  }

  get clientId(): string {
    return this.config.clientId;
  }

  /**
   * The browser's first hop. `state` is opaque to the hub and comes back on the
   * callback; this process binds it to a short-lived cookie of its own, so a
   * callback that did not start here is rejected before any code is exchanged.
   */
  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(`${this.publicBase}/auth/authorize`);
    url.searchParams.set('client_id', this.config.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('state', state);
    return url.toString();
  }

  /**
   * Server-to-server code exchange. The hub authenticates the caller by the
   * project token, which is why this side needs no client secret dance and no
   * PKCE: the process itself is the confidential client.
   */
  async exchangeCode(code: string, redirectUri: string): Promise<HubIdentity> {
    let response: Response;
    try {
      response = await guardedFetch(`${this.hubBase}/pub/v1/auth/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.config.projectToken}`,
          'user-agent': 'zeus',
        },
        body: JSON.stringify({ code, redirect_uri: redirectUri }),
      });
    } catch (error) {
      throw new HubAuthError(`hub token request failed: ${(error as Error).message}`);
    }
    if (!response.ok) {
      throw new HubAuthError(`hub token endpoint returned ${response.status}`);
    }
    const payload = (await response.json().catch(() => null)) as
      | { user?: { id?: unknown; email?: unknown; display_name?: unknown } }
      | null;
    const user = payload?.user;
    if (
      !user ||
      typeof user.id !== 'string' ||
      user.id === '' ||
      typeof user.email !== 'string' ||
      user.email === ''
    ) {
      throw new HubAuthError('malformed user payload from model-hub');
    }
    return {
      sub: user.id,
      email: user.email,
      ...(typeof user.display_name === 'string' && user.display_name !== ''
        ? { name: user.display_name }
        : {}),
    };
  }

  /** Fresh session for an identity the hub just vouched for. */
  newSession(identity: HubIdentity): HubSession {
    return {
      ...identity,
      exp: Math.floor(this.now() / 1000) + this.ttlSeconds,
      csrf: randomBytes(18).toString('base64url'),
    };
  }

  /** `payload.signature`, both base64url; the payload is readable by design. */
  seal(session: HubSession): string {
    const body = base64url(JSON.stringify(session));
    return `${body}.${base64url(hmac(this.config.sessionSecret, body))}`;
  }

  /** Returns null for anything tampered with, malformed or expired. */
  open(token: string | undefined): HubSession | null {
    if (!token) return null;
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const body = token.slice(0, dot);
    const presented = token.slice(dot + 1);
    const expected = base64url(hmac(this.config.sessionSecret, body));
    if (!safeEqual(presented, expected)) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    const candidate = parsed as Partial<HubSession>;
    if (
      typeof candidate.sub !== 'string' ||
      typeof candidate.email !== 'string' ||
      typeof candidate.exp !== 'number' ||
      typeof candidate.csrf !== 'string'
    ) {
      return null;
    }
    if (candidate.exp * 1000 <= this.now()) return null;
    return {
      sub: candidate.sub,
      email: candidate.email,
      ...(typeof candidate.name === 'string' ? { name: candidate.name } : {}),
      exp: candidate.exp,
      csrf: candidate.csrf,
    };
  }

  /**
   * Same-shape seal for the pending-login state cookie. `returnTo` rides here
   * rather than on the callback URL: a redirect target taken from a query
   * parameter is an open redirect unless every caller remembers to validate it,
   * and the sealed cookie is only readable by this process.
   */
  sealState(state: string, redirectUri: string, returnTo: string): string {
    const exp = Math.floor(this.now() / 1000) + HUB_STATE_TTL_SECONDS;
    const body = base64url(JSON.stringify({ state, redirectUri, returnTo, exp }));
    return `${body}.${base64url(hmac(this.config.sessionSecret, `state:${body}`))}`;
  }

  openState(token: string | undefined): { state: string; redirectUri: string; returnTo: string } | null {
    if (!token) return null;
    const dot = token.indexOf('.');
    if (dot <= 0) return null;
    const body = token.slice(0, dot);
    const presented = token.slice(dot + 1);
    const expected = base64url(hmac(this.config.sessionSecret, `state:${body}`));
    if (!safeEqual(presented, expected)) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    const candidate = parsed as {
      state?: unknown;
      redirectUri?: unknown;
      returnTo?: unknown;
      exp?: unknown;
    };
    if (
      typeof candidate.state !== 'string' ||
      typeof candidate.redirectUri !== 'string' ||
      typeof candidate.returnTo !== 'string' ||
      typeof candidate.exp !== 'number' ||
      candidate.exp * 1000 <= this.now()
    ) {
      return null;
    }
    return { state: candidate.state, redirectUri: candidate.redirectUri, returnTo: candidate.returnTo };
  }
}

export const HUB_STATE_COOKIE = 'zeus_hub_state';
