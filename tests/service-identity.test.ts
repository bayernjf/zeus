import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  authorizeServiceCredential,
  type ServiceIdentityClaims,
  verifyServiceCredential,
} from '../src/http/service-identity.js';

const SECRET = 'test-signing-key-that-is-long-enough-0123456789';

function b64url(input: Buffer): string {
  return input.toString('base64url');
}

function signHS256(secret: string, header: object, payload: object): string {
  const h = b64url(Buffer.from(JSON.stringify(header)));
  const p = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = createHmac('sha256', secret).update(`${h}.${p}`).digest();
  return `${h}.${p}.${b64url(sig)}`;
}

function token(overrides: Partial<ServiceIdentityClaims> = {}, secret = SECRET): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: ServiceIdentityClaims = {
    iss: 'model-hub',
    sub: 'commerce-os',
    aud: ['zeus'],
    scope: ['zeus:decision:write'],
    iat: now,
    exp: now + 900,
    jti: '8c9e1f2a-0000-4000-8000-000000000001',
    ...overrides,
  };
  return signHS256(secret, { alg: 'HS256', typ: 'JWT' }, payload);
}

describe('service identity verification', () => {
  it('verifies a valid HS256 credential', () => {
    const claims = verifyServiceCredential(SECRET, token());
    expect(claims).not.toBeNull();
    expect(claims?.sub).toBe('commerce-os');
    expect(claims?.aud).toEqual(['zeus']);
    expect(claims?.scope).toEqual(['zeus:decision:write']);
  });

  it('rejects a credential signed with a different key', () => {
    const forged = token({}, 'another-key-that-is-long-enough-0123456789');
    expect(verifyServiceCredential(SECRET, forged)).toBeNull();
  });

  it('rejects a tampered payload', () => {
    const valid = token();
    const parts = valid.split('.');
    const tamperedPayload = b64url(
      Buffer.from(
        JSON.stringify({
          iss: 'model-hub',
          sub: 'commerce-os',
          aud: ['zeus'],
          scope: ['zeus:decision:write'],
          iat: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 900,
          jti: 'tampered',
        }),
      ),
    );
    const forged = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
    expect(verifyServiceCredential(SECRET, forged)).toBeNull();
  });

  it('rejects a non-HS256 algorithm', () => {
    const now = Math.floor(Date.now() / 1000);
    const payload: ServiceIdentityClaims = {
      iss: 'model-hub',
      sub: 'commerce-os',
      aud: ['zeus'],
      scope: ['zeus:decision:write'],
      iat: now,
      exp: now + 900,
      jti: '8c9e1f2a-0000-4000-8000-000000000001',
    };
    const forged = signHS256(SECRET, { alg: 'HS512', typ: 'JWT' }, payload);
    expect(verifyServiceCredential(SECRET, forged)).toBeNull();
  });

  it('rejects a malformed token', () => {
    expect(verifyServiceCredential(SECRET, 'not-a-jwt')).toBeNull();
    expect(verifyServiceCredential(SECRET, 'a.b')).toBeNull();
  });
});

describe('service credential authorization', () => {
  const claims = (overrides: Partial<ServiceIdentityClaims> = {}): ServiceIdentityClaims => ({
    iss: 'model-hub',
    sub: 'commerce-os',
    aud: ['zeus'],
    scope: ['zeus:decision:write'],
    iat: 1000,
    exp: 1900,
    jti: '8c9e1f2a-0000-4000-8000-000000000001',
    ...overrides,
  });

  it('authorizes a matching audience, scope and fresh token', () => {
    expect(authorizeServiceCredential(claims(), 'zeus', 'zeus:decision:write', 1500)).toBe(true);
  });

  it('rejects a token not issued for this audience', () => {
    expect(authorizeServiceCredential(claims({ aud: ['growth-os'] }), 'zeus', 'zeus:decision:write', 1500)).toBe(false);
  });

  it('rejects an expired token', () => {
    expect(authorizeServiceCredential(claims(), 'zeus', 'zeus:decision:write', 1900)).toBe(false);
  });

  it('rejects a scope the credential does not carry', () => {
    expect(authorizeServiceCredential(claims(), 'zeus', 'zeus:decision:read', 1500)).toBe(false);
  });
});
