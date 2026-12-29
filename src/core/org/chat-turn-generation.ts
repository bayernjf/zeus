/**
 * ACP session generation planning for chat turns (T0-M10d), split out of
 * `ChatTurnService`: decide how an attempt relates to a session generation —
 * reuse a planned generation (workspace switch), resume the open generation
 * (`session/load` / `session/resume`), adopt a legacy `harnessSessionId`, or
 * open a fresh generation (rebuilding recent context on a reopen). Every
 * helper here is a pure function over the chat store; the service supplies
 * `clearSessionGrants` so a grant never survives a generation switch.
 */
import { buildChatHistorySection } from './chat-turn-exec.js';
import {
  buildChatIdentityText,
  createChatProfileSnapshot,
  hashChatIdentity,
  parseProfileSnapshot,
  serializeProfileSnapshot,
  type ChatProfileSnapshot,
} from './chat-identity.js';
import type { ChatMessage, ChatStore, ChatTurn } from './chat-store.js';
import type { AcpSessionPlan, StartChatTurnInput } from './chat-turn-contracts.js';

export interface AcpGenerationPlanDeps {
  store: ChatStore;
  now: () => Date;
  clearSessionGrants: (conversationId: string) => void;
}

/** T0-M10d: snapshot the employee profile fields a generation keeps for its lifetime. */
export function makeTurnProfileSnapshot(input: StartChatTurnInput, runtime: string, at: Date): ChatProfileSnapshot {
  const employee = input.employee;
  return createChatProfileSnapshot({
    employeeId: employee?.id ?? input.conversation.employeeId,
    ...(employee?.name ? { employeeName: employee.name } : {}),
    ...(employee?.profile?.role ? { role: employee.profile.role } : {}),
    ...(input.systemPrompt ? { systemPrompt: input.systemPrompt } : {}),
    skills: employee?.profile?.skills ?? [],
    runtimeId: runtime,
    capturedAt: at.toISOString(),
  });
}

export function snapshotFields(snapshot: ChatProfileSnapshot): {
  profileSnapshotJson: string;
  systemPromptHash?: string;
} {
  const hash = hashChatIdentity(buildChatIdentityText(snapshot));
  return {
    profileSnapshotJson: serializeProfileSnapshot(snapshot),
    ...(hash !== undefined ? { systemPromptHash: hash } : {}),
  };
}

/** System note for a fresh generation that must rebuild context from `messages`. */
export function appendReopenSystemMessage(store: ChatStore, conversationId: string, reason: string, history: readonly ChatMessage[]): void {
  const section = buildChatHistorySection(history);
  const carried =
    section.messageCount > 0
      ? `已从本会话最近 ${section.messageCount} 条消息重建上下文${section.truncated ? '（较早部分超出预算，已截断）' : ''}`
      : '此前没有可携带的对话消息';
  store.appendMessage({
    conversationId,
    role: 'system',
    content: `已重新开启执行会话（${reason}）；${carried}。`,
  });
}

/**
 * T0-M10d: decide how the ACP attempt relates to a session generation —
 * reuse a planned generation (workspace switch), resume the open generation
 * (`session/load` / `session/resume`), adopt a legacy `harnessSessionId`,
 * or open a fresh generation (rebuilding recent context on a reopen).
 */
export function planAcpGeneration(
  deps: AcpGenerationPlanDeps,
  input: StartChatTurnInput,
  turn: ChatTurn,
  runtime: string,
  cwd: string,
): AcpSessionPlan {
  const conversation = deps.store.getConversation(turn.conversationId) ?? input.conversation;
  const generations = deps.store.listSessionGenerations(turn.conversationId);
  const open = [...generations].reverse().find(generation => !generation.closedAt);
  const currentSnapshot = makeTurnProfileSnapshot(input, runtime, deps.now());

  // 1) Planned generation without a session yet (workspace switch or a
  //    previous attempt that died before session/new): open its session now.
  if (open && !open.acpSessionId) {
    const snapshot = parseProfileSnapshot(open.profileSnapshotJson) ?? currentSnapshot;
    if (!open.profileSnapshotJson) {
      deps.store.updateSessionGeneration(open.id, snapshotFields(snapshot));
    }
    if (conversation.harnessSessionId) {
      deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
    }
    return {
      generation: open,
      resume: false,
      fresh: true,
      rebuildContext: open.kind === 'reopen',
      profileSnapshot: snapshot,
    };
  }

  // 2) Open generation with a session: resumable only on the same runtime + cwd
  //    (and while the conversation still points at that session).
  if (open && open.acpSessionId) {
    if (open.runtime === runtime && open.cwd === cwd && conversation.harnessSessionId === open.acpSessionId) {
      const snapshot = parseProfileSnapshot(open.profileSnapshotJson) ?? currentSnapshot;
      if (!open.profileSnapshotJson) {
        deps.store.updateSessionGeneration(open.id, snapshotFields(snapshot));
      }
      return {
        generation: open,
        resume: true,
        fresh: false,
        rebuildContext: false,
        profileSnapshot: snapshot,
      };
    }
    const at = deps.now().toISOString();
    deps.store.closeSessionGeneration(open.id, open.cwd !== cwd ? 'cwd_switch' : 'runtime_switch', at);
    deps.clearSessionGrants(turn.conversationId);
    deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
  }

  // 3) Legacy row: a harnessSessionId with no generation recorded for it.
  const legacySessionId = conversation.harnessSessionId;
  const knownSession =
    legacySessionId !== undefined && generations.some(generation => generation.acpSessionId === legacySessionId);
  if (legacySessionId && !knownSession) {
    const generation = deps.store.createSessionGeneration({
      conversationId: turn.conversationId,
      runtime,
      cwd,
      acpSessionId: legacySessionId,
      kind: 'load',
      ...snapshotFields(currentSnapshot),
    });
    return {
      generation,
      resume: true,
      fresh: false,
      rebuildContext: false,
      profileSnapshot: currentSnapshot,
    };
  }

  // 4) No resumable session: fresh generation. Any earlier context means this
  //    is a reopen — rebuild recent history and say so in a system note.
  const hasPrior = generations.length > 0 || Boolean(legacySessionId);
  const reason = open ? '运行时或工作区已变更，原执行会话无法续接' : '原执行会话无法续接';
  const generation = deps.store.createSessionGeneration({
    conversationId: turn.conversationId,
    runtime,
    cwd,
    kind: hasPrior ? 'reopen' : 'new',
    ...snapshotFields(currentSnapshot),
  });
  if (hasPrior) {
    deps.clearSessionGrants(turn.conversationId);
    deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
    appendReopenSystemMessage(deps.store, turn.conversationId, reason, input.history);
    return {
      generation,
      resume: false,
      fresh: true,
      rebuildContext: true,
      profileSnapshot: currentSnapshot,
    };
  }
  return {
    generation,
    resume: false,
    fresh: true,
    rebuildContext: false,
    profileSnapshot: currentSnapshot,
  };
}

/**
 * CHAT-TG-05: task-group turns never resume a shared ACP session. Each attempt
 * opens a fresh session generation and receives only the deterministic
 * projection block, so one agent cannot see another agent's private session
 * state or raw conversation history through session/load.
 */
export function planTaskGroupGeneration(
  deps: AcpGenerationPlanDeps,
  input: StartChatTurnInput,
  turn: ChatTurn,
  runtime: string,
  cwd: string,
): AcpSessionPlan {
  const conversation = deps.store.getConversation(turn.conversationId) ?? input.conversation;
  const at = deps.now().toISOString();
  for (const generation of deps.store.listSessionGenerations(turn.conversationId)) {
    if (!generation.closedAt) {
      deps.store.closeSessionGeneration(generation.id, 'projection_boundary', at);
    }
  }
  deps.clearSessionGrants(turn.conversationId);
  if (conversation.harnessSessionId) {
    deps.store.updateConversation(turn.conversationId, { harnessSessionId: null });
  }
  const snapshot = makeTurnProfileSnapshot(input, runtime, deps.now());
  const generation = deps.store.createSessionGeneration({
    conversationId: turn.conversationId,
    runtime,
    cwd,
    kind: 'new',
    ...snapshotFields(snapshot),
  });
  return {
    generation,
    resume: false,
    fresh: true,
    rebuildContext: false,
    profileSnapshot: snapshot,
  };
}
