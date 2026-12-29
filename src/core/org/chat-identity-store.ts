import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { unknownText } from '../../util/unknown-text.js';

export type ChatPrincipalKind = 'local_owner' | 'local';
export type ChatPrincipalStatus = 'active' | 'disabled';
export type ChatMemberRole = 'owner' | 'participant' | 'agent';
export type ChatMemberState = 'active' | 'left';
export type ChatAgentPolicy = 'manual' | 'mention' | 'reply';

export interface ChatPrincipal {
  id: string;
  kind: ChatPrincipalKind;
  username: string;
  passwordHash: string;
  status: ChatPrincipalStatus;
  createdAt: string;
}

export interface ChatSession {
  idHash: string;
  principalId: string;
  csrfHash: string;
  expiresAt: string;
  revokedAt?: string;
  createdAt: string;
}

export interface ChatPrincipalEmployee {
  principalId: string;
  employeeId: string;
  organizationId: string;
  createdAt: string;
  revokedAt?: string;
}

export interface ChatConversationMember {
  conversationId: string;
  principalId?: string;
  employeeId: string;
  role: ChatMemberRole;
  state: ChatMemberState;
  policy?: ChatAgentPolicy;
  lastReadSeq: number;
  joinedAt: string;
}

export interface ChatMessageDelivery {
  messageId: string;
  principalId: string;
  deliveredAt: string;
  readAt?: string;
}

export interface CreateChatPrincipalInput {
  kind?: ChatPrincipalKind;
  username: string;
  passwordHash: string;
}

export interface CreateChatSessionInput {
  idHash: string;
  principalId: string;
  csrfHash: string;
  expiresAt: string;
}

export interface BindChatEmployeeInput {
  principalId: string;
  employeeId: string;
  organizationId: string;
}

export interface AddChatMemberInput {
  conversationId: string;
  principalId?: string;
  employeeId: string;
  role?: ChatMemberRole;
  policy?: ChatAgentPolicy;
}

export interface UpdateChatMemberInput {
  role?: ChatMemberRole;
  state?: ChatMemberState;
  policy?: ChatAgentPolicy;
}

export interface ChatIdentityStore {
  createPrincipal(input: CreateChatPrincipalInput): ChatPrincipal;
  getPrincipal(id: string): ChatPrincipal | undefined;
  getPrincipalByUsername(username: string): ChatPrincipal | undefined;
  listPrincipals(): ChatPrincipal[];
  countPrincipals(): number;
  createSession(input: CreateChatSessionInput): ChatSession;
  getSession(idHash: string): ChatSession | undefined;
  revokeSession(idHash: string, revokedAt?: string): boolean;
  bindEmployee(input: BindChatEmployeeInput): ChatPrincipalEmployee;
  unbindEmployee(principalId: string, employeeId: string, revokedAt?: string): boolean;
  listBindings(principalId?: string): ChatPrincipalEmployee[];
  getBindingForEmployee(employeeId: string): ChatPrincipalEmployee | undefined;
  addMember(input: AddChatMemberInput): ChatConversationMember;
  updateMember(conversationId: string, employeeId: string, patch: UpdateChatMemberInput): ChatConversationMember | undefined;
  listMembers(conversationId: string): ChatConversationMember[];
  getMember(conversationId: string, principalId: string): ChatConversationMember | undefined;
  getMemberByEmployee(conversationId: string, employeeId: string): ChatConversationMember | undefined;
  markRead(conversationId: string, principalId: string, seq: number, readAt?: string): ChatConversationMember | undefined;
  deliverMessage(messageId: string, principalId: string, deliveredAt?: string): ChatMessageDelivery;
  listDeliveries(principalId: string): ChatMessageDelivery[];
  unreadCount(conversationId: string, principalId: string): number;
  inboxUnreadCounts(principalId: string): Map<string, number>;
  deleteConversationData(conversationId: string): void;
}

export function hashChatSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class MemoryChatIdentityStore implements ChatIdentityStore {
  private readonly principals = new Map<string, ChatPrincipal>();
  private readonly sessions = new Map<string, ChatSession>();
  private readonly bindings = new Map<string, ChatPrincipalEmployee>();
  private readonly members = new Map<string, ChatConversationMember>();
  private readonly deliveries = new Map<string, ChatMessageDelivery>();
  private readonly memberPrincipals = new Map<string, string>();

  constructor(
    private readonly now: () => Date = () => new Date(),
    private readonly messageLookup: (messageId: string) => { conversationId: string; seq: number } | undefined = () => undefined,
  ) {}

  createPrincipal(input: CreateChatPrincipalInput): ChatPrincipal {
    if (this.getPrincipalByUsername(input.username)) throw new Error('username already exists');
    const principal: ChatPrincipal = {
      id: `prn_${randomUUID()}`,
      kind: input.kind ?? 'local',
      username: input.username,
      passwordHash: input.passwordHash,
      status: 'active',
      createdAt: this.now().toISOString(),
    };
    this.principals.set(principal.id, principal);
    return principal;
  }

  getPrincipal(id: string): ChatPrincipal | undefined { return this.principals.get(id); }
  getPrincipalByUsername(username: string): ChatPrincipal | undefined {
    return [...this.principals.values()].find(principal => principal.username === username);
  }
  listPrincipals(): ChatPrincipal[] {
    return [...this.principals.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  countPrincipals(): number { return this.principals.size; }

  createSession(input: CreateChatSessionInput): ChatSession {
    const session: ChatSession = { ...input, createdAt: this.now().toISOString() };
    this.sessions.set(session.idHash, session);
    return session;
  }

  getSession(idHash: string): ChatSession | undefined { return this.sessions.get(idHash); }
  revokeSession(idHash: string, revokedAt = this.now().toISOString()): boolean {
    const session = this.sessions.get(idHash);
    if (!session) return false;
    this.sessions.set(idHash, { ...session, revokedAt });
    return true;
  }

  bindEmployee(input: BindChatEmployeeInput): ChatPrincipalEmployee {
    const active = this.getBindingForEmployee(input.employeeId);
    if (active && active.principalId !== input.principalId) throw new Error('employee already bound to an active principal');
    const key = this.bindingKey(input.principalId, input.employeeId);
    const existing = this.bindings.get(key);
    const binding: ChatPrincipalEmployee = {
      ...input,
      createdAt: existing?.createdAt ?? this.now().toISOString(),
    };
    this.bindings.set(key, binding);
    return binding;
  }

  unbindEmployee(principalId: string, employeeId: string, revokedAt = this.now().toISOString()): boolean {
    const key = this.bindingKey(principalId, employeeId);
    const existing = this.bindings.get(key);
    if (!existing || existing.revokedAt) return false;
    this.bindings.set(key, { ...existing, revokedAt });
    return true;
  }

  listBindings(principalId?: string): ChatPrincipalEmployee[] {
    return [...this.bindings.values()].filter(binding => principalId === undefined || binding.principalId === principalId);
  }
  getBindingForEmployee(employeeId: string): ChatPrincipalEmployee | undefined {
    return [...this.bindings.values()].find(binding => binding.employeeId === employeeId && !binding.revokedAt);
  }

  addMember(input: AddChatMemberInput): ChatConversationMember {
    const key = this.memberKey(input.conversationId, input.employeeId);
    const existing = this.members.get(key);
    const member: ChatConversationMember = {
      conversationId: input.conversationId,
      ...(input.principalId ? { principalId: input.principalId } : {}),
      employeeId: input.employeeId,
      role: input.role ?? 'participant',
      state: 'active',
      ...(input.policy ? { policy: input.policy } : {}),
      lastReadSeq: existing?.lastReadSeq ?? 0,
      joinedAt: existing?.joinedAt ?? this.now().toISOString(),
    };
    this.members.set(key, member);
    if (existing?.principalId && existing.principalId !== member.principalId) {
      this.memberPrincipals.delete(this.principalMemberKey(member.conversationId, existing.principalId));
    }
    if (member.principalId) this.memberPrincipals.set(this.principalMemberKey(member.conversationId, member.principalId), key);
    return member;
  }

  updateMember(conversationId: string, employeeId: string, patch: UpdateChatMemberInput): ChatConversationMember | undefined {
    const key = this.memberKey(conversationId, employeeId);
    const existing = this.members.get(key);
    if (!existing) return undefined;
    const next: ChatConversationMember = {
      ...existing,
      ...(patch.role !== undefined ? { role: patch.role } : {}),
      ...(patch.state !== undefined ? { state: patch.state } : {}),
      ...(patch.policy !== undefined ? { policy: patch.policy } : {}),
    };
    this.members.set(key, next);
    if (existing.principalId && !next.principalId) this.memberPrincipals.delete(this.principalMemberKey(conversationId, existing.principalId));
    if (next.principalId) this.memberPrincipals.set(this.principalMemberKey(conversationId, next.principalId), key);
    return next;
  }

  listMembers(conversationId: string): ChatConversationMember[] {
    return [...this.members.values()].filter(member => member.conversationId === conversationId);
  }
  getMember(conversationId: string, principalId: string): ChatConversationMember | undefined {
    const key = this.memberPrincipals.get(this.principalMemberKey(conversationId, principalId));
    return key ? this.members.get(key) : undefined;
  }
  getMemberByEmployee(conversationId: string, employeeId: string): ChatConversationMember | undefined {
    return this.members.get(this.memberKey(conversationId, employeeId));
  }
  markRead(conversationId: string, principalId: string, seq: number, readAt = this.now().toISOString()): ChatConversationMember | undefined {
    const existing = this.getMember(conversationId, principalId);
    if (!existing) return undefined;
    const member = { ...existing, lastReadSeq: Math.max(existing.lastReadSeq, seq) };
    this.members.set(this.memberKey(conversationId, existing.employeeId), member);
    for (const delivery of this.deliveries.values()) {
      if (delivery.principalId === principalId && !delivery.readAt) {
        const messageSeq = this.messageSeq(delivery.messageId);
        if (messageSeq > 0 && messageSeq <= member.lastReadSeq) {
          this.deliveries.set(`${delivery.messageId}:${delivery.principalId}`, { ...delivery, readAt });
        }
      }
    }
    return member;
  }

  deliverMessage(messageId: string, principalId: string, deliveredAt = this.now().toISOString()): ChatMessageDelivery {
    const key = `${messageId}:${principalId}`;
    const existing = this.deliveries.get(key);
    const delivery = existing ?? { messageId, principalId, deliveredAt };
    this.deliveries.set(key, delivery);
    return delivery;
  }
  listDeliveries(principalId: string): ChatMessageDelivery[] {
    return [...this.deliveries.values()].filter(delivery => delivery.principalId === principalId);
  }
  unreadCount(conversationId: string, principalId: string): number {
    const member = this.getMember(conversationId, principalId);
    if (!member) return 0;
    return [...this.deliveries.values()].filter(delivery =>
      delivery.principalId === principalId && !delivery.readAt && this.messageConversation(delivery.messageId) === conversationId,
    ).length;
  }
  inboxUnreadCounts(principalId: string): Map<string, number> {
    const counts = new Map<string, number>();
    for (const delivery of this.deliveries.values()) {
      if (delivery.principalId !== principalId || delivery.readAt) continue;
      const conversationId = this.messageConversation(delivery.messageId);
      if (conversationId) counts.set(conversationId, (counts.get(conversationId) ?? 0) + 1);
    }
    return counts;
  }
  deleteConversationData(conversationId: string): void {
    for (const [key, member] of this.members) {
      if (member.conversationId !== conversationId) continue;
      this.members.delete(key);
      if (member.principalId) this.memberPrincipals.delete(this.principalMemberKey(conversationId, member.principalId));
    }
    for (const [key, delivery] of this.deliveries) if (this.messageConversation(delivery.messageId) === conversationId) this.deliveries.delete(key);
  }

  private messageSeq(messageId: string): number { return this.messageLookup(messageId)?.seq ?? 0; }
  private messageConversation(messageId: string): string | undefined { return this.messageLookup(messageId)?.conversationId; }
  private bindingKey(principalId: string, employeeId: string): string { return `${principalId}:${employeeId}`; }
  private memberKey(conversationId: string, employeeId: string): string { return `${conversationId}:${employeeId}`; }
  private principalMemberKey(conversationId: string, principalId: string): string { return `${conversationId}:${principalId}`; }
}

type Row = Record<string, unknown>;
const text = (value: unknown): string | undefined => typeof value === 'string' && value !== '' ? value : undefined;

function rowToPrincipal(row: Row): ChatPrincipal {
  return {
    id: unknownText(row.id),
    kind: row.kind === 'local_owner' ? 'local_owner' : 'local',
    username: unknownText(row.username),
    passwordHash: unknownText(row.password_hash),
    status: row.status === 'disabled' ? 'disabled' : 'active',
    createdAt: unknownText(row.created_at),
  };
}

function rowToSession(row: Row): ChatSession {
  return {
    idHash: unknownText(row.id_hash),
    principalId: unknownText(row.principal_id),
    csrfHash: unknownText(row.csrf_hash),
    expiresAt: unknownText(row.expires_at),
    createdAt: unknownText(row.created_at),
    ...(text(row.revoked_at) ? { revokedAt: unknownText(row.revoked_at) } : {}),
  };
}

function rowToBinding(row: Row): ChatPrincipalEmployee {
  return {
    principalId: unknownText(row.principal_id),
    employeeId: unknownText(row.employee_id),
    organizationId: unknownText(row.organization_id),
    createdAt: unknownText(row.created_at),
    ...(text(row.revoked_at) ? { revokedAt: unknownText(row.revoked_at) } : {}),
  };
}

function rowToMember(row: Row): ChatConversationMember {
  return {
    conversationId: unknownText(row.conversation_id),
    ...(text(row.principal_id) ? { principalId: unknownText(row.principal_id) } : {}),
    employeeId: unknownText(row.employee_id),
    role: row.role === 'owner' || row.role === 'agent' ? row.role : 'participant',
    state: row.state === 'left' ? 'left' : 'active',
    ...(row.policy === 'manual' || row.policy === 'mention' || row.policy === 'reply' ? { policy: row.policy } : {}),
    lastReadSeq: Number(row.last_read_seq ?? 0),
    joinedAt: unknownText(row.joined_at),
  };
}

function rowToDelivery(row: Row): ChatMessageDelivery {
  return {
    messageId: unknownText(row.message_id),
    principalId: unknownText(row.principal_id),
    deliveredAt: unknownText(row.delivered_at),
    ...(text(row.read_at) ? { readAt: unknownText(row.read_at) } : {}),
  };
}

export class SqliteChatIdentityStore implements ChatIdentityStore {
  constructor(private readonly db: DatabaseSync, private readonly now: () => Date = () => new Date()) {}

  createPrincipal(input: CreateChatPrincipalInput): ChatPrincipal {
    const principal: ChatPrincipal = {
      id: `prn_${randomUUID()}`,
      kind: input.kind ?? 'local',
      username: input.username,
      passwordHash: input.passwordHash,
      status: 'active',
      createdAt: this.now().toISOString(),
    };
    this.db.prepare(`INSERT INTO chat_principals (id, kind, username, password_hash, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?)`).run(principal.id, principal.kind, principal.username, principal.passwordHash, principal.status, principal.createdAt);
    return principal;
  }
  getPrincipal(id: string): ChatPrincipal | undefined {
    const row = this.db.prepare('SELECT * FROM chat_principals WHERE id = ?').get(id) as Row | undefined;
    return row ? rowToPrincipal(row) : undefined;
  }
  getPrincipalByUsername(username: string): ChatPrincipal | undefined {
    const row = this.db.prepare('SELECT * FROM chat_principals WHERE username = ?').get(username) as Row | undefined;
    return row ? rowToPrincipal(row) : undefined;
  }
  listPrincipals(): ChatPrincipal[] {
    const rows = this.db.prepare('SELECT * FROM chat_principals ORDER BY created_at, rowid').all();
    return (rows as Row[]).map(rowToPrincipal);
  }
  countPrincipals(): number { return Number((this.db.prepare('SELECT COUNT(*) AS n FROM chat_principals').get() as { n: number }).n); }

  createSession(input: CreateChatSessionInput): ChatSession {
    const session: ChatSession = { ...input, createdAt: this.now().toISOString() };
    this.db.prepare(`INSERT INTO chat_sessions (id_hash, principal_id, csrf_hash, expires_at, revoked_at, created_at)
      VALUES (?, ?, ?, ?, NULL, ?)`).run(session.idHash, session.principalId, session.csrfHash, session.expiresAt, session.createdAt);
    return session;
  }
  getSession(idHash: string): ChatSession | undefined {
    const row = this.db.prepare('SELECT * FROM chat_sessions WHERE id_hash = ?').get(idHash) as Row | undefined;
    return row ? rowToSession(row) : undefined;
  }
  revokeSession(idHash: string, revokedAt = this.now().toISOString()): boolean {
    const result = this.db.prepare('UPDATE chat_sessions SET revoked_at = ? WHERE id_hash = ? AND revoked_at IS NULL').run(revokedAt, idHash);
    return Number(result.changes) === 1;
  }

  bindEmployee(input: BindChatEmployeeInput): ChatPrincipalEmployee {
    const active = this.getBindingForEmployee(input.employeeId);
    if (active && active.principalId !== input.principalId) throw new Error('employee already bound to an active principal');
    const at = this.now().toISOString();
    this.db.prepare(`INSERT INTO chat_principal_employees (principal_id, employee_id, organization_id, created_at, revoked_at)
      VALUES (?, ?, ?, ?, NULL)
      ON CONFLICT(principal_id, employee_id) DO UPDATE SET
        organization_id = excluded.organization_id, revoked_at = NULL`).run(
      input.principalId, input.employeeId, input.organizationId, at,
    );
    return this.getBindingForEmployee(input.employeeId)!;
  }
  unbindEmployee(principalId: string, employeeId: string, revokedAt = this.now().toISOString()): boolean {
    const result = this.db.prepare(`UPDATE chat_principal_employees SET revoked_at = ?
      WHERE principal_id = ? AND employee_id = ? AND revoked_at IS NULL`).run(revokedAt, principalId, employeeId);
    return Number(result.changes) === 1;
  }
  listBindings(principalId?: string): ChatPrincipalEmployee[] {
    const rows = principalId === undefined
      ? this.db.prepare('SELECT * FROM chat_principal_employees ORDER BY created_at, rowid').all()
      : this.db.prepare('SELECT * FROM chat_principal_employees WHERE principal_id = ? ORDER BY created_at, rowid').all(principalId);
    return (rows as Row[]).map(rowToBinding);
  }
  getBindingForEmployee(employeeId: string): ChatPrincipalEmployee | undefined {
    const row = this.db.prepare('SELECT * FROM chat_principal_employees WHERE employee_id = ? AND revoked_at IS NULL').get(employeeId) as Row | undefined;
    return row ? rowToBinding(row) : undefined;
  }

  addMember(input: AddChatMemberInput): ChatConversationMember {
    const at = this.now().toISOString();
    this.db.prepare(`INSERT INTO chat_conversation_members
      (conversation_id, principal_id, employee_id, role, state, policy, last_read_seq, joined_at)
      VALUES (?, ?, ?, ?, 'active', ?, 0, ?)
      ON CONFLICT(conversation_id, employee_id) DO UPDATE SET
        principal_id = excluded.principal_id, role = excluded.role, state = 'active', policy = excluded.policy`).run(
      input.conversationId, input.principalId ?? null, input.employeeId, input.role ?? 'participant', input.policy ?? null, at,
    );
    return this.getMemberByEmployee(input.conversationId, input.employeeId)!;
  }

  updateMember(conversationId: string, employeeId: string, patch: UpdateChatMemberInput): ChatConversationMember | undefined {
    const existing = this.getMemberByEmployee(conversationId, employeeId);
    if (!existing) return undefined;
    this.db.prepare(`UPDATE chat_conversation_members
      SET role = ?, state = ?, policy = ? WHERE conversation_id = ? AND employee_id = ?`).run(
      patch.role ?? existing.role,
      patch.state ?? existing.state,
      patch.policy ?? existing.policy ?? null,
      conversationId,
      employeeId,
    );
    return this.getMemberByEmployee(conversationId, employeeId);
  }
  listMembers(conversationId: string): ChatConversationMember[] {
    return (this.db.prepare('SELECT * FROM chat_conversation_members WHERE conversation_id = ? ORDER BY joined_at, rowid').all(conversationId) as Row[]).map(rowToMember);
  }
  getMember(conversationId: string, principalId: string): ChatConversationMember | undefined {
    const row = this.db.prepare('SELECT * FROM chat_conversation_members WHERE conversation_id = ? AND principal_id = ?').get(conversationId, principalId) as Row | undefined;
    return row ? rowToMember(row) : undefined;
  }
  getMemberByEmployee(conversationId: string, employeeId: string): ChatConversationMember | undefined {
    const row = this.db.prepare('SELECT * FROM chat_conversation_members WHERE conversation_id = ? AND employee_id = ?').get(conversationId, employeeId) as Row | undefined;
    return row ? rowToMember(row) : undefined;
  }
  markRead(conversationId: string, principalId: string, seq: number, readAt = this.now().toISOString()): ChatConversationMember | undefined {
    const existing = this.getMember(conversationId, principalId);
    if (!existing) return undefined;
    const next = Math.max(existing.lastReadSeq, seq);
    this.db.prepare('UPDATE chat_conversation_members SET last_read_seq = ? WHERE conversation_id = ? AND principal_id = ?').run(next, conversationId, principalId);
    this.db.prepare(`UPDATE chat_message_deliveries SET read_at = ?
      WHERE principal_id = ? AND read_at IS NULL AND message_id IN (
        SELECT id FROM messages WHERE conversation_id = ? AND seq <= ?
      )`).run(readAt, principalId, conversationId, next);
    return this.getMember(conversationId, principalId);
  }

  deliverMessage(messageId: string, principalId: string, deliveredAt = this.now().toISOString()): ChatMessageDelivery {
    this.db.prepare(`INSERT INTO chat_message_deliveries (message_id, principal_id, delivered_at, read_at)
      VALUES (?, ?, ?, NULL) ON CONFLICT(message_id, principal_id) DO NOTHING`).run(messageId, principalId, deliveredAt);
    const row = this.db.prepare('SELECT * FROM chat_message_deliveries WHERE message_id = ? AND principal_id = ?').get(messageId, principalId) as Row;
    return rowToDelivery(row);
  }
  listDeliveries(principalId: string): ChatMessageDelivery[] {
    return (this.db.prepare('SELECT * FROM chat_message_deliveries WHERE principal_id = ? ORDER BY delivered_at, rowid').all(principalId) as Row[]).map(rowToDelivery);
  }
  unreadCount(conversationId: string, principalId: string): number {
    return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM chat_message_deliveries d
      JOIN messages m ON m.id = d.message_id
      WHERE d.principal_id = ? AND d.read_at IS NULL AND m.conversation_id = ?`).get(principalId, conversationId) as { n: number }).n);
  }
  inboxUnreadCounts(principalId: string): Map<string, number> {
    const rows = this.db.prepare(`SELECT m.conversation_id AS conversation_id, COUNT(*) AS n
      FROM chat_message_deliveries d JOIN messages m ON m.id = d.message_id
      WHERE d.principal_id = ? AND d.read_at IS NULL GROUP BY m.conversation_id`).all(principalId) as Row[];
    return new Map(rows.map(row => [unknownText(row.conversation_id), Number(row.n)]));
  }
  deleteConversationData(conversationId: string): void {
    this.db.prepare(`DELETE FROM chat_message_deliveries WHERE message_id IN
      (SELECT id FROM messages WHERE conversation_id = ?)`).run(conversationId);
    this.db.prepare('DELETE FROM chat_conversation_members WHERE conversation_id = ?').run(conversationId);
  }
}
