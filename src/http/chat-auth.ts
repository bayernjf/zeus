import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyReply } from 'fastify';
import type { ChatPrincipal, ChatSession } from '../core/org/chat-identity-store.js';
import { hashChatSessionToken } from '../core/org/chat-identity-store.js';

export const CHAT_SESSION_COOKIE = 'zeus_chat_session';
export const CHAT_CSRF_COOKIE = 'zeus_chat_csrf';
export const CHAT_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const CHAT_CSRF_HEADER = 'x-zeus-csrf';

const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

export interface ChatPrincipalSession {
  principal: ChatPrincipal;
  session: ChatSession;
  csrf: string;
}

export function hashChatPassword(password: string): string {
  const salt = randomBytes(16);
  const derived = scryptSync(password, salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

export function verifyChatPassword(password: string, encoded: string): boolean {
  const [algorithm, n, r, p, salt, expected] = encoded.split('$');
  if (algorithm !== 'scrypt' || !n || !r || !p || !salt || !expected) return false;
  try {
    const derived = scryptSync(password, Buffer.from(salt, 'base64url'), KEY_LEN, {
      N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024,
    });
    const expectedBytes = Buffer.from(expected, 'base64url');
    return expectedBytes.length === derived.length && timingSafeEqual(derived, expectedBytes);
  } catch {
    return false;
  }
}

export function newChatSession(now = Date.now()): { token: string; csrf: string; idHash: string; csrfHash: string; expiresAt: string } {
  const token = randomBytes(32).toString('base64url');
  const csrf = randomBytes(24).toString('base64url');
  return {
    token,
    csrf,
    idHash: hashChatSessionToken(token),
    csrfHash: createHash('sha256').update(csrf).digest('hex'),
    expiresAt: new Date(now + CHAT_SESSION_TTL_SECONDS * 1000).toISOString(),
  };
}

export function setChatSessionCookie(reply: FastifyReply, token: string, expiresAt: string, now = Date.now()): void {
  const maxAge = Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000));
  reply.header('set-cookie', `${CHAT_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`);
}

export function setChatCsrfCookie(reply: FastifyReply, token: string, csrf: string, expiresAt: string, now = Date.now()): void {
  const maxAge = Math.max(0, Math.floor((Date.parse(expiresAt) - now) / 1000));
  reply.header('set-cookie', [
    `${CHAT_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`,
    `${CHAT_CSRF_COOKIE}=${csrf}; Path=/; SameSite=Strict; Max-Age=${maxAge}`,
  ]);
}

export function clearChatSessionCookie(reply: FastifyReply): void {
  reply.header('set-cookie', [
    `${CHAT_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`,
    `${CHAT_CSRF_COOKIE}=; Path=/; SameSite=Strict; Max-Age=0`,
  ]);
}

export function publicChatPrincipal(principal: ChatPrincipal) {
  return { id: principal.id, kind: principal.kind, username: principal.username, status: principal.status, createdAt: principal.createdAt };
}
