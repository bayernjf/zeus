import { describe, expect, it } from 'vitest';
import {
  IDENTITY_CONTEXT_CLOSE,
  IDENTITY_CONTEXT_OPEN,
  buildChatIdentityText,
  buildIdentityContextBlock,
  createChatProfileSnapshot,
  hashChatIdentity,
  parseProfileSnapshot,
  serializeProfileSnapshot,
} from './chat-identity.js';

describe('chat identity snapshot (T0-M10d)', () => {
  it('captures role, systemPrompt and skills and round-trips through JSON', () => {
    const snapshot = createChatProfileSnapshot({
      employeeId: 'emp-1',
      employeeName: '小豆',
      role: '文档助手',
      systemPrompt: '  你是小豆。  ',
      skills: ['docs', ' ', 'review'],
      runtimeId: 'doubao',
      capturedAt: '2026-12-18T08:00:00.000Z',
    });
    expect(snapshot).toEqual({
      employeeId: 'emp-1',
      employeeName: '小豆',
      role: '文档助手',
      systemPrompt: '你是小豆。',
      skills: ['docs', 'review'],
      runtimeId: 'doubao',
      capturedAt: '2026-12-18T08:00:00.000Z',
    });
    const parsed = parseProfileSnapshot(serializeProfileSnapshot(snapshot));
    expect(parsed).toEqual(snapshot);
    expect(parseProfileSnapshot('not-json')).toBeUndefined();
    expect(parseProfileSnapshot(undefined)).toBeUndefined();
  });

  it('builds the identity text with systemPrompt, role and the skill catalogue', () => {
    const snapshot = createChatProfileSnapshot({
      employeeId: 'emp-1',
      role: '文档助手',
      systemPrompt: '你是小豆。',
      skills: ['docs', 'review'],
      capturedAt: '2026-12-18T08:00:00.000Z',
    });
    const text = buildChatIdentityText(snapshot);
    expect(text).toBe('你是小豆。\n角色：文档助手\n可用技能：docs、review');
    expect(buildIdentityContextBlock(text)).toBe(
      `${IDENTITY_CONTEXT_OPEN}\n${text}\n${IDENTITY_CONTEXT_CLOSE}`,
    );
  });

  it('fails closed: an empty skill whitelist is stated, an empty profile has no identity text', () => {
    const noSkills = createChatProfileSnapshot({
      employeeId: 'emp-1',
      role: '文档助手',
      skills: [],
      capturedAt: '2026-12-18T08:00:00.000Z',
    });
    expect(buildChatIdentityText(noSkills)).toBe('角色：文档助手\n可用技能：无');

    const empty = createChatProfileSnapshot({ employeeId: 'emp-1', skills: [], capturedAt: '2026-12-18T08:00:00.000Z' });
    expect(buildChatIdentityText(empty)).toBe('');
    expect(hashChatIdentity('')).toBeUndefined();
  });

  it('hashes the identity text deterministically', () => {
    const first = hashChatIdentity('你是小豆。\n角色：文档助手');
    const second = hashChatIdentity('你是小豆。\n角色：文档助手');
    const other = hashChatIdentity('你是小豆。\n角色：别的');
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toBe(first);
    expect(other).not.toBe(first);
  });
});