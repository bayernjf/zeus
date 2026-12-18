/**
 * T0-M10d: employee identity snapshot for one ACP session generation.
 *
 * A generation captures the employee's `systemPrompt` / `role` / `skills`
 * whitelist when it opens (new session, workspace switch, reopen or fallback).
 * Later turns — and a restart that resumes the generation — read the snapshot
 * instead of the live profile, so editing the profile mid-conversation only
 * affects the next conversation/generation (design §2.5.2.5).
 */
import { createHash } from 'node:crypto';

export interface ChatProfileSnapshot {
  employeeId: string;
  employeeName?: string | undefined;
  role?: string | undefined;
  systemPrompt?: string | undefined;
  /** Declared `profile.skills`; an empty list means "no skills" (fail-closed). */
  skills: string[];
  runtimeId?: string | undefined;
  capturedAt: string;
}

export interface ChatProfileSnapshotInput {
  employeeId: string;
  employeeName?: string | undefined;
  role?: string | undefined;
  systemPrompt?: string | undefined;
  skills?: readonly string[] | undefined;
  runtimeId?: string | undefined;
  capturedAt: string;
}

export function createChatProfileSnapshot(input: ChatProfileSnapshotInput): ChatProfileSnapshot {
  const systemPrompt = input.systemPrompt?.trim();
  const role = input.role?.trim();
  const skills = [...(input.skills ?? [])].map(id => id.trim()).filter(id => id !== '');
  return {
    employeeId: input.employeeId,
    ...(input.employeeName ? { employeeName: input.employeeName } : {}),
    ...(role ? { role } : {}),
    ...(systemPrompt ? { systemPrompt } : {}),
    skills,
    ...(input.runtimeId ? { runtimeId: input.runtimeId } : {}),
    capturedAt: input.capturedAt,
  };
}

export function serializeProfileSnapshot(snapshot: ChatProfileSnapshot): string {
  return JSON.stringify(snapshot);
}

/** Parse a stored snapshot; malformed/absent rows read as `undefined`. */
export function parseProfileSnapshot(json: string | undefined): ChatProfileSnapshot | undefined {
  if (!json) return undefined;
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || typeof raw.employeeId !== 'string') return undefined;
    const skills = Array.isArray(raw.skills)
      ? raw.skills.filter((value): value is string => typeof value === 'string')
      : [];
    return {
      employeeId: raw.employeeId,
      ...(typeof raw.employeeName === 'string' && raw.employeeName ? { employeeName: raw.employeeName } : {}),
      ...(typeof raw.role === 'string' && raw.role ? { role: raw.role } : {}),
      ...(typeof raw.systemPrompt === 'string' && raw.systemPrompt ? { systemPrompt: raw.systemPrompt } : {}),
      skills,
      ...(typeof raw.runtimeId === 'string' && raw.runtimeId ? { runtimeId: raw.runtimeId } : {}),
      capturedAt: typeof raw.capturedAt === 'string' ? raw.capturedAt : '',
    };
  } catch {
    return undefined;
  }
}

/**
 * The identity text handed to the runtime: the employee's systemPrompt, its
 * role and the skill catalogue. Empty when the profile has none of them.
 */
export function buildChatIdentityText(snapshot: ChatProfileSnapshot): string {
  const lines: string[] = [];
  const systemPrompt = snapshot.systemPrompt?.trim();
  if (systemPrompt) lines.push(systemPrompt);
  const role = snapshot.role?.trim();
  if (role) lines.push(`角色：${role}`);
  const skills = snapshot.skills.filter(id => id.trim() !== '');
  if (systemPrompt || role || skills.length > 0) {
    lines.push(skills.length > 0 ? `可用技能：${skills.join('、')}` : '可用技能：无');
  }
  return lines.join('\n');
}

/** Stable sha256 of the identity text (audit column `system_prompt_hash`). */
export function hashChatIdentity(text: string): string | undefined {
  if (!text) return undefined;
  return createHash('sha256').update(text).digest('hex');
}

/** Delimited context block used on the degraded (non-protocol) injection path. */
export const IDENTITY_CONTEXT_OPEN = '[员工身份上下文]';
export const IDENTITY_CONTEXT_CLOSE = '[员工身份上下文结束]';

export function buildIdentityContextBlock(text: string): string {
  return `${IDENTITY_CONTEXT_OPEN}\n${text}\n${IDENTITY_CONTEXT_CLOSE}`;
}