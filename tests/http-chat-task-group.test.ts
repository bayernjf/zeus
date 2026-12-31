import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createHttpServer } from '../src/http/server.js';
import { ExecutorRegistry } from '../src/registry/registry.js';
import { Ed25519MemorySigner } from '../src/registry/signing.js';
import { MemoryChatStore, type ChatTaskAnchor } from '../src/core/org/chat-store.js';
import { MemoryChatIdentityStore } from '../src/core/org/chat-identity-store.js';
import { SqliteChatStore } from '../src/core/persistence/sqlite-chat-store.js';
import { SqliteChatIdentityStore } from '../src/core/org/chat-identity-store.js';
import { openSqlite, migrate } from '../src/core/persistence/index.js';
import type { DatabaseSync } from 'node:sqlite';
import type { ChatDeps } from '../src/http/chat-v1.js';
import { ChatQueueFullError, type ChatTurnService } from '../src/core/org/chat-turn-service.js';
import { ChatLatencyRecorder } from '../src/core/org/chat-metrics.js';
import { ChatTurnEventHub } from '../src/core/org/chat-stream.js';
import type { Employee, EmployeeStatus } from '../src/core/org/roster.js';
import { MeetingStore } from '../src/meeting/store.js';
import { DecisionService } from '../src/core/decision-service/service.js';
import { MemoryDecisionStore } from '../src/core/decision-service/store.js';
import { MemoryPolicyStore } from '../src/core/grading/policy-loader.js';
import { DEFAULT_POLICY_V1 } from '../src/core/grading/default-policy.js';
import { DecisionAuditChain } from '../src/core/audit/audit-chain.js';
import { MemoryStore } from '../src/memory/memory-store.js';
import { MemoryOrgStore, OrgService } from '../src/core/org/index.js';
import { GitWorktreeManager } from '../src/core/org/workspace/git-worktree.js';
import { execFileSync } from 'node:child_process';

import { realpathSync } from 'node:fs';

const TOKEN = 'operator-secret';
const AUTH = { authorization: `Bearer ${TOKEN}` };
const NOW = new Date('2026-12-29T08:00:00.000Z');

function employee(
  id: string,
  type: 'agent' | 'human',
  organizationId = 'org-1',
  status: EmployeeStatus = 'active',
  names: { name?: string; staffId?: string } = {},
): Employee {
  const name = names.name ?? id;
  return {
    format: 'zeus-employee', version: 1, id, organizationId, staffId: names.staffId ?? id,
    name, nameNorm: name.toLocaleLowerCase(), type, status,
    profile: type === 'agent' ? { runtimeId: 'doubao', skills: [] } : { role: '同事', skills: [] },
    createdAt: NOW.toISOString(), updatedAt: NOW.toISOString(),
  };
}

function cookieHeader(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const values = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return values.map(value => value.split(';')[0]).join('; ');
}

let app: FastifyInstance | undefined;
let db: DatabaseSync | undefined;
const tempDirs: string[] = [];
afterEach(async () => {
  await app?.close();
  app = undefined;
  db?.close();
  db = undefined;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function harness(
  storeKind: 'memory' | 'sqlite' = 'memory',
  opts: { workspaceAllowedRepos?: string[]; workspaces?: GitWorktreeManager } = {},
) {
  const store = storeKind === 'sqlite'
    ? (() => {
        db = openSqlite(':memory:');
        migrate(db);
        return new SqliteChatStore(db, () => NOW);
      })()
    : new MemoryChatStore(() => NOW);
  const identity = storeKind === 'sqlite'
    ? new SqliteChatIdentityStore(db!, () => NOW)
    : new MemoryChatIdentityStore(() => NOW, messageId => {
        const message = store.getMessage(messageId);
        return message ? { conversationId: message.conversationId, seq: message.seq ?? 0 } : undefined;
      });
  const employees = [
    employee('human-a', 'human'),
    employee('human-b', 'human'),
    employee('human-unbound', 'human'),
    employee('human-disabled', 'human', 'org-1', 'disabled'),
    employee('agent-1', 'agent'),
    employee('agent-2', 'agent'),
    employee('agent-dup-a', 'agent', 'org-1', 'active', { name: '重名助手', staffId: 'dup-staff-a' }),
    employee('agent-dup-b', 'agent', 'org-1', 'active', { name: '重名助手', staffId: 'dup-staff-b' }),
    employee('agent-disabled', 'agent', 'org-1', 'disabled'),
    employee('agent-org2', 'agent', 'org-2'),
    employee('human-org2', 'human', 'org-2'),
  ];
  const anchors = new Map<string, ChatTaskAnchor>([
    ['board_card:b-001', { kind: 'board_card', objectId: 'b-001', title: '实现 M2', status: 'in_progress', organizationId: 'org-1' }],
    ['board_card:b-org2', { kind: 'board_card', objectId: 'b-org2', title: '外组织卡', status: 'todo', organizationId: 'org-2' }],
    ['org_task:task-1', { kind: 'org_task', objectId: 'task-1', title: '组织任务', status: 'running', organizationId: 'org-1' }],
  ]);
  let fakeTurnSeq = 0;
  const startTurn = vi.fn((input: Parameters<ChatTurnService['startTurn']>[0]) => {
    const fakeTurn = {
      id: `turn_fake_${++fakeTurnSeq}`,
      conversationId: input.conversation.id,
      employeeId: input.employee?.id ?? input.conversation.employeeId,
      status: 'running' as const,
      attemptCount: 0,
      cancelRequested: false,
      ...(input.triggerMessageId ? { triggerMessageId: input.triggerMessageId } : {}),
      ...(input.triggerPolicy ? { triggerPolicy: input.triggerPolicy } : {}),
    };
    const triggerMessage = input.triggerMessageId ? store.getMessage(input.triggerMessageId) : undefined;
    return {
      turn: fakeTurn,
      userMessage: triggerMessage ?? {
        id: 'msg_fake_user', conversationId: input.conversation.id, role: 'user' as const,
        content: input.userText, createdAt: NOW.toISOString(),
      },
    };
  });
  const hasRunningTurn = vi.fn(() => false);
  const cancelTurn = vi.fn(() => ({ ok: false as const, reason: 'not_running' as const }));
  const retryTurn = vi.fn(() => ({ ok: false as const, reason: 'not_retryable' as const }));
  const answerPermission = vi.fn(() => false);
  const switchWorkspace = vi.fn(() => ({ ok: false as const, reason: 'not_found' as const }));
  const audit = vi.fn();
  const hub = new ChatTurnEventHub();
  const metrics = new ChatLatencyRecorder();
  const meetingDir = mkdtempSync(join(tmpdir(), 'zeus-chat-upgrade-meeting-'));
  tempDirs.push(meetingDir);
  const meetings = new MeetingStore(meetingDir);
  const policyStore = new MemoryPolicyStore();
  policyStore.put(DEFAULT_POLICY_V1);
  const decisionStore = new MemoryDecisionStore();
  const decisions = new DecisionService({
    policyStore,
    recordStore: decisionStore,
    audit: new DecisionAuditChain(new Ed25519MemorySigner('zeus-chat-decision-test')),
    clock: () => NOW.toISOString(),
  });
  const memory = new MemoryStore(() => {}, () => NOW);
  let orgSeq = 0;
  const org = new OrgService({
    store: new MemoryOrgStore(),
    roster: {
      getEmployee: id => employees.find(item => item.id === id),
      listEmployees: organizationId => employees.filter(item => item.organizationId === organizationId),
    },
    clock: () => NOW.toISOString(),
    newId: prefix => `${prefix}-${++orgSeq}`,
    ...(opts.workspaces ? { workspaces: opts.workspaces } : {}),
  });
  org.createOrganization({ id: 'org-1', name: '测试组织' });
  const chat: ChatDeps = {
    store,
    identity,
    audit,
    hub,
    metrics,
    meetings,
    decisions,
    memory,
    org,
    ...(opts.workspaceAllowedRepos ? { workspaceAllowedRepos: () => opts.workspaceAllowedRepos! } : {}),
    employees: () => employees,
    runtimes: () => ['doubao'],
    resolveTaskAnchor: (kind, objectId) => anchors.get(`${kind}:${objectId}`),
    turnService: { startTurn, hasRunningTurn, cancelTurn, retryTurn, answerPermission, switchWorkspace } as unknown as ChatTurnService,
  };
  app = await createHttpServer({
    registry: new ExecutorRegistry(), signer: new Ed25519MemorySigner('zeus-rsk-test'),
    internalToken: TOKEN, chat, meetingsStore: meetings, decisionService: decisions, orgService: org, now: () => NOW,
  });
  const bootstrap = await app.inject({
    method: 'POST', url: '/api/v1/chat/auth/bootstrap',
    payload: { username: 'owner', password: 'password123' },
  });
  expect(bootstrap.statusCode).toBe(201);
  const owner = (bootstrap.json() as { principal: { id: string }; csrf: string }).principal;
  const ownerCookie = cookieHeader(bootstrap);
  const ownerCsrf = (bootstrap.json() as { csrf: string }).csrf;
  const bindOwner = await app.inject({
    method: 'POST', url: '/api/v1/chat/principal-employees',
    headers: { cookie: ownerCookie, 'x-zeus-csrf': ownerCsrf },
    payload: { employeeId: 'human-a' },
  });
  expect(bindOwner.statusCode).toBe(201);
  const createdSecond = await app.inject({
    method: 'POST', url: '/api/v1/chat/principals',
    headers: { cookie: ownerCookie, 'x-zeus-csrf': ownerCsrf },
    payload: { username: 'second', password: 'password123' },
  });
  expect(createdSecond.statusCode).toBe(201);
  const second = (createdSecond.json() as { principal: { id: string } }).principal;
  const boundSecond = await app.inject({
    method: 'POST', url: '/api/v1/chat/principal-employees',
    headers: { cookie: ownerCookie, 'x-zeus-csrf': ownerCsrf },
    payload: { employeeId: 'human-b', principalId: second.id },
  });
  expect(boundSecond.statusCode).toBe(201);
  const login = await app.inject({
    method: 'POST', url: '/api/v1/chat/auth/login',
    payload: { username: 'second', password: 'password123' },
  });
  expect(login.statusCode).toBe(200);
  return {
    instance: app, store, identity, startTurn, hasRunningTurn, cancelTurn, retryTurn, answerPermission, switchWorkspace, audit, hub, metrics, meetings,
    decisions, decisionStore, memory, org,
    ownerCookie, ownerCsrf, ownerId: owner.id,
    secondCookie: cookieHeader(login),
    secondCsrf: (login.json() as { csrf: string }).csrf,
    secondId: second.id,
  };
}

type H = Awaited<ReturnType<typeof harness>>;

async function createGroup(h: H, payload: Record<string, unknown>, headers: Record<string, string> = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf }) {
  return h.instance.inject({
    method: 'POST', url: '/api/v1/chat/conversations', headers, payload,
  });
}

function groupPayload(extra: Record<string, unknown> = {}) {
  return {
    kind: 'task_group',
    organizationId: 'org-1',
    anchor: { kind: 'board_card', objectId: 'b-001' },
    participantEmployeeIds: ['human-b', 'agent-1'],
    title: 'M2 任务群',
    ...extra,
  };
}

describe.each(['memory', 'sqlite'] as const)('Chat V2 M2 task group API (%s)', (storeKind) => {
  it('creates a task group with owner, human and agent members and returns anchor on read/list', async () => {
    const h = await harness(storeKind);
    const res = await createGroup(h, groupPayload({ agentPolicies: { 'agent-1': 'manual' } }));
    expect(res.statusCode).toBe(201);
    const conversation = (res.json() as { conversation: Record<string, unknown> }).conversation;
    expect(conversation).toMatchObject({
      kind: 'task_group', runtimeId: '', organizationId: 'org-1',
      createdByPrincipalId: h.ownerId, title: 'M2 任务群',
    });
    expect(conversation.anchor).toMatchObject({ kind: 'board_card', objectId: 'b-001', title: '实现 M2', organizationId: 'org-1' });
    expect(conversation.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ employeeId: 'human-a', role: 'owner', principalId: h.ownerId, state: 'active' }),
      expect.objectContaining({ employeeId: 'human-b', role: 'participant', principalId: h.secondId, state: 'active' }),
      expect.objectContaining({ employeeId: 'agent-1', role: 'agent', policy: 'manual', state: 'active' }),
    ]));
    expect((conversation.members as Array<{ employeeId: string }>)).toHaveLength(3);

    const id = String(conversation.id);
    const fetched = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: { cookie: h.ownerCookie },
    });
    expect(fetched.statusCode).toBe(200);
    const fetchedConversation = (fetched.json() as { conversation: Record<string, unknown> }).conversation;
    expect(fetchedConversation.anchor).toMatchObject({ kind: 'board_card', objectId: 'b-001' });
    expect(fetchedConversation.members).toHaveLength(3);

    const listed = await h.instance.inject({
      method: 'GET', url: '/api/v1/chat/conversations', headers: { cookie: h.secondCookie },
    });
    expect(listed.statusCode).toBe(200);
    const row = (listed.json() as { conversations: Array<Record<string, unknown>> }).conversations.find(item => item.id === id);
    expect(row).toMatchObject({ kind: 'task_group' });
    expect(row?.anchor).toMatchObject({ kind: 'board_card', objectId: 'b-001' });
    expect(row?.members).toHaveLength(3);
  });

  it('supports Org Task anchors and creates owner plus default-policy agent groups', async () => {
    const h = await harness(storeKind);
    const res = await createGroup(h, {
      kind: 'task_group', organizationId: 'org-1',
      anchor: { kind: 'org_task', objectId: 'task-1' },
      participantEmployeeIds: ['agent-2'],
      title: 'Org 任务群',
    });
    expect(res.statusCode).toBe(201);
    const conversation = (res.json() as { conversation: { anchor: Record<string, unknown>; members: Array<Record<string, unknown>> } }).conversation;
    expect(conversation.anchor).toMatchObject({ kind: 'org_task', objectId: 'task-1', title: '组织任务' });
    expect(conversation.members).toEqual(expect.arrayContaining([
      expect.objectContaining({ employeeId: 'agent-2', role: 'agent', policy: 'mention' }),
    ]));
  });

  it('rejects missing, unknown, cross-org and already occupied anchors', async () => {
    const h = await harness(storeKind);
    const missing = await createGroup(h, { kind: 'task_group', organizationId: 'org-1', anchor: {}, participantEmployeeIds: [] });
    expect(missing.statusCode).toBe(400);
    expect((missing.json() as { code: string }).code).toBe('CHAT_TASK_ANCHOR_INVALID');

    const noAnchor = await createGroup(h, { kind: 'task_group', organizationId: 'org-1', participantEmployeeIds: [] });
    expect(noAnchor.statusCode).toBe(400);

    const unknown = await createGroup(h, groupPayload({ anchor: { kind: 'board_card', objectId: 'missing' } }));
    expect(unknown.statusCode).toBe(404);
    expect((unknown.json() as { code: string }).code).toBe('CHAT_TASK_ANCHOR_NOT_FOUND');

    const crossOrg = await createGroup(h, groupPayload({ anchor: { kind: 'board_card', objectId: 'b-org2' } }));
    expect(crossOrg.statusCode).toBe(409);
    expect((crossOrg.json() as { code: string }).code).toBe('CHAT_TASK_ANCHOR_ORG_MISMATCH');

    const first = await createGroup(h, groupPayload());
    expect(first.statusCode).toBe(201);
    const second = await createGroup(h, groupPayload({ title: '第二个群' }));
    expect(second.statusCode).toBe(409);
    expect((second.json() as { code: string }).code).toBe('CHAT_TASK_ANCHOR_OCCUPIED');
  });

  it('rejects inactive, unbound, cross-org and invalid-policy participants', async () => {
    const h = await harness(storeKind);
    const disabledAgent = await createGroup(h, groupPayload({ participantEmployeeIds: ['agent-disabled'] }));
    expect(disabledAgent.statusCode).toBe(409);
    expect((disabledAgent.json() as { code: string }).code).toBe('CHAT_MEMBER_INACTIVE');

    const disabledHuman = await createGroup(h, groupPayload({ participantEmployeeIds: ['human-disabled'] }));
    expect(disabledHuman.statusCode).toBe(409);

    const unbound = await createGroup(h, groupPayload({ participantEmployeeIds: ['human-unbound'] }));
    expect(unbound.statusCode).toBe(409);
    expect((unbound.json() as { code: string }).code).toBe('CHAT_TARGET_NOT_BOUND');

    const crossOrg = await createGroup(h, groupPayload({ participantEmployeeIds: ['agent-org2'] }));
    expect(crossOrg.statusCode).toBe(400);
    expect((crossOrg.json() as { code: string }).code).toBe('CHAT_MEMBER_INVALID');

    const badPolicy = await createGroup(h, groupPayload({ participantEmployeeIds: ['agent-1'], agentPolicies: { 'agent-1': 'auto' } }));
    expect(badPolicy.statusCode).toBe(400);
  });

  it('keeps task groups closed to the operator bearer token', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload());
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const operatorCreate = await createGroup(h, groupPayload({ anchor: { kind: 'board_card', objectId: 'b-001' } }), AUTH);
    expect(operatorCreate.statusCode).toBe(401);

    const operatorRead = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: AUTH,
    });
    expect(operatorRead.statusCode).toBe(404);
    const operatorMembers = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}/members`, headers: AUTH,
    });
    expect(operatorMembers.statusCode).toBe(401);
    const operatorWrite = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`, headers: AUTH,
      payload: { content: 'operator cannot send' },
    });
    expect(operatorWrite.statusCode).toBe(404);
  });

  it('lets only the owner manage members, policies and last-human/owner invariants', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload());
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const list = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}/members`, headers: { cookie: h.secondCookie },
    });
    expect(list.statusCode).toBe(200);
    expect((list.json() as { members: unknown[] }).members).toHaveLength(3);

    const nonOwnerAdd = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/members`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { employeeId: 'agent-2' },
    });
    expect(nonOwnerAdd.statusCode).toBe(403);
    expect((nonOwnerAdd.json() as { code: string }).code).toBe('CHAT_TASK_GROUP_OWNER_ONLY');

    const nonOwnerPatch = await h.instance.inject({
      method: 'PATCH', url: `/api/v1/chat/conversations/${id}/members/agent-1`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { policy: 'reply' },
    });
    expect(nonOwnerPatch.statusCode).toBe(403);

    const added = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/members`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'agent-2' },
    });
    expect(added.statusCode).toBe(201);
    expect((added.json() as { member: Record<string, unknown> }).member).toMatchObject({ employeeId: 'agent-2', role: 'agent', policy: 'mention' });

    const duplicate = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/members`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'agent-2' },
    });
    expect(duplicate.statusCode).toBe(409);
    expect((duplicate.json() as { code: string }).code).toBe('CHAT_MEMBER_EXISTS');

    const policy = await h.instance.inject({
      method: 'PATCH', url: `/api/v1/chat/conversations/${id}/members/agent-2`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { policy: 'reply' },
    });
    expect(policy.statusCode).toBe(200);
    expect((policy.json() as { member: Record<string, unknown> }).member.policy).toBe('reply');

    const badPolicy = await h.instance.inject({
      method: 'PATCH', url: `/api/v1/chat/conversations/${id}/members/agent-2`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { policy: 'auto' },
    });
    expect(badPolicy.statusCode).toBe(400);

    const leave = await h.instance.inject({
      method: 'PATCH', url: `/api/v1/chat/conversations/${id}/members/human-b`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { state: 'left' },
    });
    expect(leave.statusCode).toBe(200);
    expect((leave.json() as { member: Record<string, unknown> }).member.state).toBe('left');
    const leftRead = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: { cookie: h.secondCookie },
    });
    expect(leftRead.statusCode).toBe(404);
    const afterLeave = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'member left' },
    });
    expect(afterLeave.statusCode).toBe(201);
    expect(h.identity.listDeliveries(h.secondId)).toEqual([]);

    const solo = await createGroup(h, {
      kind: 'task_group', organizationId: 'org-1',
      anchor: { kind: 'board_card', objectId: 'b-001' }, participantEmployeeIds: ['agent-1'],
    });
    // The first group already owns b-001; create another anchor by using the Org Task.
    const soloTask = solo.statusCode === 201 ? solo : await createGroup(h, {
      kind: 'task_group', organizationId: 'org-1',
      anchor: { kind: 'org_task', objectId: 'task-1' }, participantEmployeeIds: ['agent-1'],
    });
    expect(soloTask.statusCode).toBe(201);
    const soloId = String((soloTask.json() as { conversation: { id: string } }).conversation.id);
    const lastHuman = await h.instance.inject({
      method: 'PATCH', url: `/api/v1/chat/conversations/${soloId}/members/human-a`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { state: 'left' },
    });
    expect(lastHuman.statusCode).toBe(409);
    expect((lastHuman.json() as { code: string }).code).toBe('CHAT_LAST_HUMAN_REQUIRED');
    const lastOwner = await h.instance.inject({
      method: 'PATCH', url: `/api/v1/chat/conversations/${soloId}/members/human-a`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { role: 'participant' },
    });
    expect(lastOwner.statusCode).toBe(409);
    expect((lastOwner.json() as { code: string }).code).toBe('CHAT_LAST_OWNER_REQUIRED');
  });

  it('stores human messages, delivers only to humans, marks read, and never invokes runtime', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ agentPolicies: { 'agent-1': 'manual' } }));
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '请 @agent-1 看一下', clientMessageId: 'tg-msg-1' },
    });
    expect(sent.statusCode).toBe(201);
    const message = (sent.json() as { message: Record<string, unknown> }).message;
    expect(message).toMatchObject({ senderKind: 'human', senderPrincipalId: h.ownerId, senderEmployeeId: 'human-a', content: '请 @agent-1 看一下' });
    expect(h.startTurn).not.toHaveBeenCalled();
    expect(h.hasRunningTurn).not.toHaveBeenCalled();
    expect(h.store.listTurns(id)).toEqual([]);
    expect(h.identity.listDeliveries(h.ownerId)).toEqual([]);
    expect(h.identity.listDeliveries(h.secondId).map(delivery => delivery.messageId)).toEqual([message.id]);

    const duplicated = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '重复发送', clientMessageId: 'tg-msg-1' },
    });
    expect(duplicated.statusCode).toBe(200);
    expect(duplicated.json()).toMatchObject({ duplicate: true, message: { id: message.id } });
    expect(h.store.listMessages(id)).toHaveLength(1);

    const beforeRead = await h.instance.inject({
      method: 'GET', url: '/api/v1/chat/conversations', headers: { cookie: h.secondCookie },
    });
    expect(beforeRead.statusCode).toBe(200);
    const row = (beforeRead.json() as { conversations: Array<{ id: string; unreadCount: number }> }).conversations.find(item => item.id === id);
    expect(row?.unreadCount).toBe(1);

    const read = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/read`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: {},
    });
    expect(read.statusCode).toBe(200);
    expect((read.json() as { unreadCount: number }).unreadCount).toBe(0);

    const replied = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { content: '收到' },
    });
    expect(replied.statusCode).toBe(201);
    expect(h.identity.listDeliveries(h.ownerId)).toHaveLength(1);
    expect(h.startTurn).not.toHaveBeenCalled();
    expect(h.store.listTurns(id)).toEqual([]);
  });

  it('parses replyTo and mentions deterministically and rejects invalid targets', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({
      participantEmployeeIds: ['human-b', 'agent-1', 'agent-dup-a', 'agent-dup-b'],
      agentPolicies: { 'agent-1': 'manual', 'agent-dup-a': 'manual', 'agent-dup-b': 'manual' },
    }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const root = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '根消息' },
    });
    expect(root.statusCode).toBe(201);
    const rootId = String((root.json() as { message: { id: string } }).message.id);

    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: {
        content: '@agent-1，@human-a! 邮箱 foo@bar.com 重复 @agent-1 以及 @dup-staff-a',
        replyToMessageId: rootId,
      },
    });
    expect(sent.statusCode).toBe(201);
    const message = (sent.json() as { message: Record<string, unknown> }).message;
    expect(message).toMatchObject({
      replyToMessageId: rootId,
      mentionEmployeeIds: ['agent-1', 'human-a', 'agent-dup-a'],
    });
    expect(h.startTurn).not.toHaveBeenCalled();

    const detail = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: { cookie: h.ownerCookie },
    });
    expect(detail.statusCode).toBe(200);
    const stored = (detail.json() as { messages: Array<Record<string, unknown>> }).messages.find(item => item.id === message.id);
    expect(stored).toMatchObject({
      replyToMessageId: rootId,
      mentionEmployeeIds: ['agent-1', 'human-a', 'agent-dup-a'],
    });
    const search = h.store.searchMessages(id, { query: '邮箱', limit: 10 });
    expect(search.hits[0]).toMatchObject({ mentionEmployeeIds: ['agent-1', 'human-a', 'agent-dup-a'] });

    const second = await createGroup(h, {
      kind: 'task_group', organizationId: 'org-1',
      anchor: { kind: 'org_task', objectId: 'task-1' }, participantEmployeeIds: ['agent-1'],
    });
    expect(second.statusCode).toBe(201);
    const secondId = String((second.json() as { conversation: { id: string } }).conversation.id);
    const secondMessage = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${secondId}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '另一个群的消息' },
    });
    expect(secondMessage.statusCode).toBe(201);
    const secondMessageId = String((secondMessage.json() as { message: { id: string } }).message.id);

    const invalid: Array<{ payload: Record<string, unknown>; status: number; code: string }> = [
      { payload: { content: 'x', replyToMessageId: 'msg_missing' }, status: 400, code: 'CHAT_REPLY_TARGET_NOT_FOUND' },
      { payload: { content: 'x', replyToMessageId: secondMessageId }, status: 400, code: 'CHAT_REPLY_TARGET_NOT_FOUND' },
      { payload: { content: '@nobody 看一下' }, status: 400, code: 'CHAT_MENTION_UNKNOWN' },
      { payload: { content: '@重名助手 看一下' }, status: 400, code: 'CHAT_MENTION_AMBIGUOUS' },
      { payload: { content: '@agent-org2 看一下' }, status: 400, code: 'CHAT_MENTION_CROSS_ORG' },
      { payload: { content: '@agent-2 看一下' }, status: 400, code: 'CHAT_MENTION_TARGET_INVALID' },
    ];
    const countBefore = h.store.listMessages(id).length;
    for (const item of invalid) {
      const res = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
        headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
        payload: item.payload,
      });
      expect(res.statusCode, item.code).toBe(item.status);
      expect((res.json() as { code: string }).code, item.code).toBe(item.code);
    }
    expect(h.store.listMessages(id)).toHaveLength(countBefore);
  });

  it('enforces manual/mention/reply policies and exposes explicit agent turns', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({
      participantEmployeeIds: ['human-b', 'agent-1', 'agent-2', 'agent-dup-a'],
      agentPolicies: { 'agent-1': 'mention', 'agent-2': 'reply', 'agent-dup-a': 'manual' },
    }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const mentionRes = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '@agent-1 请回答' },
    });
    expect(mentionRes.statusCode).toBe(201);
    const mentionBody = mentionRes.json() as { message: { id: string }; triggeredTurns?: Array<{ employeeId: string }> };
    expect(mentionBody.triggeredTurns?.map(turn => turn.employeeId)).toEqual(['agent-1']);
    expect(h.startTurn).toHaveBeenCalledTimes(1);
    const mentionCall = h.startTurn.mock.calls[0]![0];
    expect(mentionCall).toMatchObject({
      employee: { id: 'agent-1' },
      appendUserMessage: false,
      triggerMessageId: mentionBody.message.id,
      triggerPolicy: 'mention',
      userText: '@agent-1 请回答',
    });
    expect(mentionCall.history.map(message => message.id)).not.toContain(mentionBody.message.id);

    const manualMention = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '@dup-staff-a 请回答' },
    });
    expect(manualMention.statusCode).toBe(201);
    expect((manualMention.json() as { triggeredTurns?: unknown[] }).triggeredTurns).toBeUndefined();
    expect(h.startTurn).toHaveBeenCalledTimes(1);

    const agentMessage = h.store.appendMessage({
      conversationId: id, role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-2',
      content: 'agent-2 的答复',
    });
    const replyRes = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '追问 1', replyToMessageId: agentMessage.id },
    });
    expect(replyRes.statusCode).toBe(201);
    const replyBody = replyRes.json() as { message: { id: string }; triggeredTurns?: Array<{ employeeId: string }> };
    expect(replyBody.triggeredTurns?.map(turn => turn.employeeId)).toEqual(['agent-2']);
    expect(h.startTurn).toHaveBeenCalledTimes(2);
    expect(h.startTurn.mock.calls[1]![0]).toMatchObject({
      employee: { id: 'agent-2' },
      appendUserMessage: false,
      triggerMessageId: replyBody.message.id,
      triggerPolicy: 'reply',
    });

    const followRes = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '在该 agent 回复链中继续提问', replyToMessageId: replyBody.message.id },
    });
    expect(followRes.statusCode).toBe(201);
    const followBody = followRes.json() as { message: { id: string }; triggeredTurns?: Array<{ employeeId: string }> };
    expect(followBody.triggeredTurns?.map(turn => turn.employeeId)).toEqual(['agent-2']);
    expect(h.startTurn).toHaveBeenCalledTimes(3);

    const badSource = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/agent-turns`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'agent-2', triggerMessageId: agentMessage.id },
    });
    expect(badSource.statusCode).toBe(400);
    expect((badSource.json() as { code: string }).code).toBe('CHAT_AGENT_TRIGGER_SOURCE_INVALID');

    const manualRes = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/agent-turns`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'agent-dup-a', clientRequestId: 'manual-1' },
    });
    expect(manualRes.statusCode).toBe(202);
    const manualBody = manualRes.json() as { turn: { employeeId: string }; triggerMessage: { id: string } };
    expect(manualBody.turn.employeeId).toBe('agent-dup-a');
    expect(manualBody.triggerMessage.id).toBe(followBody.message.id);
    expect(h.startTurn).toHaveBeenCalledTimes(4);
    expect(h.startTurn.mock.calls[3]![0]).toMatchObject({
      employee: { id: 'agent-dup-a' },
      appendUserMessage: false,
      triggerMessageId: followBody.message.id,
      triggerPolicy: 'manual',
      clientRequestId: 'manual-1',
    });

    const humanTarget = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/agent-turns`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'human-a' },
    });
    expect(humanTarget.statusCode).toBe(400);
    expect((humanTarget.json() as { code: string }).code).toBe('CHAT_MEMBER_INVALID');

    const nonOwnerManual = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/agent-turns`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { employeeId: 'agent-dup-a' },
    });
    expect(nonOwnerManual.statusCode).toBe(202);
    expect(h.startTurn).toHaveBeenCalledTimes(5);

    const operatorManual = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/agent-turns`, headers: AUTH,
      payload: { employeeId: 'agent-dup-a' },
    });
    expect(operatorManual.statusCode).toBe(401);

    const toManual = await h.instance.inject({
      method: 'PATCH', url: `/api/v1/chat/conversations/${id}/members/agent-1`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { policy: 'manual' },
    });
    expect(toManual.statusCode).toBe(200);
    const afterManual = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '@agent-1 现在不要回答' },
    });
    expect(afterManual.statusCode).toBe(201);
    expect((afterManual.json() as { triggeredTurns?: unknown[] }).triggeredTurns).toBeUndefined();
    expect(h.startTurn).toHaveBeenCalledTimes(5);

    const toMention = await h.instance.inject({
      method: 'PATCH', url: `/api/v1/chat/conversations/${id}/members/agent-1`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { policy: 'mention' },
    });
    expect(toMention.statusCode).toBe(200);
    const afterMention = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '@agent-1 现在回答' },
    });
    expect(afterMention.statusCode).toBe(201);
    expect((afterMention.json() as { triggeredTurns?: Array<{ employeeId: string }> }).triggeredTurns?.map(turn => turn.employeeId))
      .toEqual(['agent-1']);
    expect(h.startTurn).toHaveBeenCalledTimes(6);
  });

  it('keeps the human message and reports AGENT_QUEUE_FULL, and maps manual trigger overflow', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({
      participantEmployeeIds: ['human-b', 'agent-1'],
      agentPolicies: { 'agent-1': 'mention' },
    }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    h.startTurn.mockImplementationOnce(() => { throw new ChatQueueFullError(id, 'agent-1', 5); });
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '@agent-1 队列满了吗' },
    });
    expect(sent.statusCode).toBe(201);
    const sentBody = sent.json() as {
      message: { id: string; content: string };
      triggeredTurns?: unknown[];
      triggerErrors?: Array<{ employeeId: string; code: string }>;
    };
    expect(sentBody.message.content).toBe('@agent-1 队列满了吗');
    expect(sentBody.triggeredTurns).toBeUndefined();
    expect(sentBody.triggerErrors).toEqual([{ employeeId: 'agent-1', code: 'AGENT_QUEUE_FULL' }]);
    expect(h.store.getMessage(sentBody.message.id)?.content).toBe('@agent-1 队列满了吗');

    h.startTurn.mockImplementationOnce(() => { throw new ChatQueueFullError(id, 'agent-1', 5); });
    const manual = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/agent-turns`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { employeeId: 'agent-1' },
    });
    expect(manual.statusCode).toBe(409);
    expect((manual.json() as { code: string }).code).toBe('AGENT_QUEUE_FULL');
  });

  it('exposes staffId/organizationId on chat employees and running/queued activeTurns on task-group reads', async () => {
    const h = await harness(storeKind);
    const directory = await h.instance.inject({
      method: 'GET', url: '/api/v1/chat/employees', headers: { cookie: h.ownerCookie },
    });
    expect(directory.statusCode).toBe(200);
    const employees = (directory.json() as { employees: Array<Record<string, unknown>> }).employees;
    expect(employees.find(item => item.id === 'human-a')).toMatchObject({
      type: 'human', staffId: 'human-a', organizationId: 'org-1',
    });
    expect(employees.find(item => item.id === 'agent-dup-b')).toMatchObject({
      type: 'agent', staffId: 'dup-staff-b', organizationId: 'org-1',
    });

    const created = await createGroup(h, groupPayload());
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const running = h.store.createTurn({ conversationId: id, employeeId: 'agent-1', status: 'running', triggerPolicy: 'mention' });
    const queued = h.store.createTurn({ conversationId: id, employeeId: 'agent-2', status: 'queued', triggerPolicy: 'manual' });
    h.store.createTurn({ conversationId: id, employeeId: 'agent-1', status: 'completed' });

    const fetched = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}?limit=50`, headers: { cookie: h.ownerCookie },
    });
    expect(fetched.statusCode).toBe(200);
    const body = fetched.json() as { activeTurns?: Array<Record<string, unknown>> };
    expect(body.activeTurns).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: running.id, employeeId: 'agent-1', status: 'running', triggerPolicy: 'mention', attemptCount: 0 }),
      expect.objectContaining({ id: queued.id, employeeId: 'agent-2', status: 'queued', triggerPolicy: 'manual' }),
    ]));
    expect(body.activeTurns).toHaveLength(2);
  });
});
async function createOutsider(h: H, username = 'outsider', employeeId = 'human-unbound') {
  const created = await h.instance.inject({
    method: 'POST', url: '/api/v1/chat/principals',
    headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
    payload: { username, password: 'password123' },
  });
  expect(created.statusCode).toBe(201);
  const principal = (created.json() as { principal: { id: string } }).principal;
  const bound = await h.instance.inject({
    method: 'POST', url: '/api/v1/chat/principal-employees',
    headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
    payload: { employeeId, principalId: principal.id },
  });
  expect(bound.statusCode).toBe(201);
  const login = await h.instance.inject({
    method: 'POST', url: '/api/v1/chat/auth/login',
    payload: { username, password: 'password123' },
  });
  expect(login.statusCode).toBe(200);
  return {
    id: principal.id,
    cookie: cookieHeader(login),
    csrf: (login.json() as { csrf: string }).csrf,
  };
}

describe.each(['memory', 'sqlite'] as const)('Chat V2 M2 security and observability (%s)', (storeKind) => {
  it('enforces object-level access on turn control, workspace and SSE', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const outsider = await createOutsider(h);
    const turn = h.store.createTurn({ conversationId: id, employeeId: 'agent-1', status: 'completed', triggerPolicy: 'manual' });

    const outsiderHeaders = { cookie: outsider.cookie, 'x-zeus-csrf': outsider.csrf };
    const outsiderRead = await h.instance.inject({ method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: { cookie: outsider.cookie } });
    expect(outsiderRead.statusCode).toBe(404);
    const outsiderSend = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`, headers: outsiderHeaders,
      payload: { content: 'outsider cannot speak' },
    });
    expect(outsiderSend.statusCode).toBe(404);

    for (const headers of [outsiderHeaders, AUTH]) {
      const cancel = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/turns/${turn.id}/cancel`, headers, payload: {},
      });
      expect(cancel.statusCode).toBe(404);
      expect((cancel.json() as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');
      const retry = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/turns/${turn.id}/retry`, headers, payload: {},
      });
      expect(retry.statusCode).toBe(404);
      expect((retry.json() as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');
      const answer = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/turns/${turn.id}/permissions/perm-1/answer`, headers,
        payload: { outcome: 'selected', scope: 'once' },
      });
      expect(answer.statusCode).toBe(404);
      expect((answer.json() as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');
      const workspace = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${id}/workspace`, headers, payload: { kind: 'private' },
      });
      expect(workspace.statusCode).toBe(404);
      expect((workspace.json() as { code: string }).code).toBe('CONVERSATION_NOT_FOUND');
      const events = await h.instance.inject({
        method: 'GET', url: `/api/v1/chat/turns/${turn.id}/events`, headers,
      });
      expect(events.statusCode).toBe(404);
    }
    expect(h.cancelTurn).not.toHaveBeenCalled();
    expect(h.retryTurn).not.toHaveBeenCalled();
    expect(h.answerPermission).not.toHaveBeenCalled();
    expect(h.switchWorkspace).not.toHaveBeenCalled();

    const ownerHeaders = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const participantHeaders = { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf };
    for (const headers of [ownerHeaders, participantHeaders]) {
      const cancel = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/turns/${turn.id}/cancel`, headers, payload: {},
      });
      expect(cancel.statusCode).toBe(409);
      expect((cancel.json() as { code: string }).code).toBe('CHAT_TURN_NOT_RUNNING');
      const retry = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/turns/${turn.id}/retry`, headers, payload: {},
      });
      expect(retry.statusCode).toBe(409);
      expect((retry.json() as { code: string }).code).toBe('CHAT_TURN_NOT_RETRYABLE');
      const answer = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/turns/${turn.id}/permissions/perm-1/answer`, headers,
        payload: { outcome: 'selected' },
      });
      expect(answer.statusCode).toBe(404);
      expect((answer.json() as { code: string }).code).toBe('PERMISSION_NOT_FOUND');
      const workspace = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${id}/workspace`, headers, payload: { kind: 'bogus' },
      });
      expect(workspace.statusCode).toBe(400);
      const events = await h.instance.inject({
        method: 'GET', url: `/api/v1/chat/turns/${turn.id}/events`, headers: { cookie: headers.cookie },
      });
      expect(events.statusCode, events.body).toBe(200);
      expect(events.headers['content-type']).toMatch(/text\/event-stream/);
      expect(events.body).toContain(turn.id);
    }
    expect(h.cancelTurn).toHaveBeenCalledTimes(2);
    expect(h.retryTurn).toHaveBeenCalledTimes(2);
    expect(h.answerPermission).toHaveBeenCalledTimes(2);
    expect(h.switchWorkspace).not.toHaveBeenCalled();

    const unknown = await h.instance.inject({
      method: 'POST', url: '/api/v1/chat/turns/turn_missing/cancel', headers: ownerHeaders, payload: {},
    });
    expect(unknown.statusCode).toBe(404);
    expect((unknown.json() as { code: string }).code).toBe('CHAT_TURN_NOT_FOUND');
  });

  it('derives the sender from the session and rejects non-members and automation tokens', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload());
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const participantSend = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { content: 'participant speaks' },
    });
    expect(participantSend.statusCode).toBe(201);
    expect((participantSend.json() as { message: Record<string, unknown> }).message).toMatchObject({
      senderKind: 'human', senderPrincipalId: h.secondId, senderEmployeeId: 'human-b',
    });

    const spoof = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: {
        content: 'spoofed sender fields are ignored', senderKind: 'agent',
        senderEmployeeId: 'agent-1', senderPrincipalId: h.secondId,
      },
    });
    expect(spoof.statusCode).toBe(201);
    expect((spoof.json() as { message: Record<string, unknown> }).message).toMatchObject({
      senderKind: 'human', senderPrincipalId: h.ownerId, senderEmployeeId: 'human-a',
    });

    const operatorSend = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`, headers: AUTH,
      payload: { content: 'automation token cannot send human messages' },
    });
    expect(operatorSend.statusCode).toBe(404);
  });

  it('heals a failed notification on duplicate clientMessageId retry without duplicates', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload());
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const deliverSpy = vi.spyOn(h.identity, 'deliverMessage');
    deliverSpy.mockImplementationOnce(() => { throw new Error('injected delivery outage'); });
    const first = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'delivery outage retry', clientMessageId: 'client-retry-1' },
    });
    expect(first.statusCode).toBe(500);
    const stored = h.store.listMessages(id).filter(message => message.senderKind === 'human');
    expect(stored).toHaveLength(1);
    expect(stored[0]?.clientMessageId).toBe('client-retry-1');
    expect(h.identity.listDeliveries(h.secondId)).toHaveLength(0);

    deliverSpy.mockRestore();
    const retry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'delivery outage retry', clientMessageId: 'client-retry-1' },
    });
    expect(retry.statusCode).toBe(200);
    expect((retry.json() as { duplicate?: boolean }).duplicate).toBe(true);
    expect(h.identity.listDeliveries(h.secondId)).toHaveLength(1);
    expect(h.store.listMessages(id).filter(message => message.senderKind === 'human')).toHaveLength(1);

    const again = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'delivery outage retry', clientMessageId: 'client-retry-1' },
    });
    expect(again.statusCode).toBe(200);
    expect(h.identity.listDeliveries(h.secondId)).toHaveLength(1);
  });

  it('keeps the human message and reports AGENT_TRIGGER_FAILED when a trigger crashes', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ agentPolicies: { 'agent-1': 'mention' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    h.startTurn.mockImplementationOnce(() => { throw new Error('runtime trigger exploded'); });

    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '@agent-1 请回答' },
    });
    expect(sent.statusCode).toBe(201);
    const body = sent.json() as {
      message: { id: string; content: string };
      triggeredTurns?: unknown[];
      triggerErrors?: Array<{ employeeId: string; code: string }>;
    };
    expect(body.message.content).toBe('@agent-1 请回答');
    expect(body.triggeredTurns).toBeUndefined();
    expect(body.triggerErrors).toEqual([{ employeeId: 'agent-1', code: 'AGENT_TRIGGER_FAILED' }]);
    expect(h.store.getMessage(body.message.id)?.content).toBe('@agent-1 请回答');
  });

  it('keeps audit details to JSON ids and never logs message bodies or credentials', async () => {
    const h = await harness(storeKind);
    const secretBody = '机密正文 password123 sk-live-secret-token';
    const created = await createGroup(h, groupPayload({ title: 'audit group' }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: secretBody },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = (sent.json() as { message: { id: string } }).message.id;

    const entries = h.audit.mock.calls.map(call => call[0] as { decision: string; detail: string });
    expect(entries.map(entry => entry.decision)).toEqual(expect.arrayContaining([
      'chat-task-group-created', 'chat-human-message-sent',
    ]));
    for (const entry of entries) {
      expect(() => { JSON.parse(entry.detail); }).not.toThrow();
      expect(entry.detail).not.toContain(secretBody);
      expect(entry.detail).not.toContain('password123');
      expect(entry.detail).not.toContain('sk-live-secret-token');
      expect(entry.detail).not.toContain(h.ownerCookie);
    }
    const sentAudit = entries.find(entry => entry.decision === 'chat-human-message-sent');
    expect(JSON.parse(sentAudit!.detail)).toMatchObject({ conversationId: id, messageId });
  });

  it('serves the operator chat metrics snapshot with delivery, inbox and search latency', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload());
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const initial = await h.instance.inject({ method: 'GET', url: '/api/v1/chat/metrics', headers: AUTH });
    expect(initial.statusCode).toBe(200);
    expect(initial.json()).toMatchObject({
      humanMessages: { total: 0, delivered: 0 },
      inbox: { unreadTotal: 0, principalsWithUnread: 0 },
      upgrades: { enabled: true, total: 0, completed: 0, failed: 0, cancelled: 0, requested: 0, successRate: null }, search: null,
    });
    const unauthenticated = await h.instance.inject({ method: 'GET', url: '/api/v1/chat/metrics' });
    expect(unauthenticated.statusCode).toBe(401);

    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: 'hello metrics keyword' },
    });
    expect(sent.statusCode).toBe(201);
    const searchIn = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}/messages/search?q=keyword`,
      headers: { cookie: h.ownerCookie },
    });
    expect(searchIn.statusCode).toBe(200);
    const searchAll = await h.instance.inject({
      method: 'GET', url: '/api/v1/chat/messages/search?q=keyword', headers: { cookie: h.ownerCookie },
    });
    expect(searchAll.statusCode).toBe(200);

    const after = await h.instance.inject({ method: 'GET', url: '/api/v1/chat/metrics', headers: AUTH });
    expect(after.statusCode).toBe(200);
    const snapshot = after.json() as {
      humanMessages: { total: number; delivered: number; deliveryLatency: { count: number } | null };
      inbox: { unreadTotal: number; principalsWithUnread: number };
      search: { count: number } | null;
      upgrades: { enabled: boolean; total: number; completed: number; failed: number; cancelled: number; requested: number; successRate: number | null };
    };
    expect(snapshot.humanMessages).toMatchObject({ total: 1, delivered: 1, deliveryLatency: { count: 1 } });
    expect(snapshot.inbox).toEqual({ unreadTotal: 1, principalsWithUnread: 1 });
    expect(snapshot.search).toMatchObject({ count: 2 });
    expect(snapshot.upgrades).toEqual({ enabled: true, total: 0, completed: 0, failed: 0, cancelled: 0, requested: 0, successRate: null });
  });
  it('creates structured upgrade requests idempotently with source snapshot and audit', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const first = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '第一段讨论', clientMessageId: 'upgrade-src-1' },
    });
    expect(first.statusCode).toBe(201);
    const firstId = String((first.json() as { message: { id: string } }).message.id);
    const second = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '第二段讨论', replyToMessageId: firstId, clientMessageId: 'upgrade-src-2' },
    });
    expect(second.statusCode).toBe(201);
    const secondId = String((second.json() as { message: { id: string } }).message.id);

    const upgradeHeaders = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf, 'idempotency-key': 'upgrade-key-1' };
    const createdUpgrade = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: upgradeHeaders,
      payload: { kind: 'meeting', messageIds: [secondId, firstId], rationale: '  需要结构化会议  ' },
    });
    expect(createdUpgrade.statusCode).toBe(201);
    const body = createdUpgrade.json() as {
      duplicate: boolean;
      upgrade: {
        id: string; conversationId: string; kind: string; actorPrincipalId: string; idempotencyKey: string;
        rationale: string; messageIds: string[]; status: string; targetObjectId?: string;
        sourceSnapshot: Record<string, unknown>;
      };
      meeting: Record<string, unknown>;
    };
    expect(body.duplicate).toBe(false);
    expect(body.upgrade).toMatchObject({
      conversationId: id, kind: 'meeting', actorPrincipalId: h.ownerId, idempotencyKey: 'upgrade-key-1',
      rationale: '需要结构化会议', messageIds: [firstId, secondId], status: 'completed',
    });
    expect(body.upgrade.id).toMatch(/^upg_/);
    expect(body.upgrade.targetObjectId).toMatch(/^mtg-/);
    expect(body.meeting).toMatchObject({
      id: body.upgrade.targetObjectId, topic: 'M2 任务群', status: 'proposing', round: 1, maxRounds: 2,
    });
    expect((body.meeting.utterances as unknown[])).toHaveLength(2);
    expect(body.upgrade.sourceSnapshot).toMatchObject({
      version: 1, conversationId: id, capturedAt: NOW.toISOString(),
      messageIds: [firstId, secondId], anchor: { kind: 'board_card', objectId: 'b-001' },
    });
    const snapMessages = body.upgrade.sourceSnapshot.messages as Array<Record<string, unknown>>;
    expect(snapMessages).toHaveLength(2);
    expect(snapMessages[0]).toMatchObject({
      id: firstId, seq: 1, role: 'user', senderKind: 'human', senderPrincipalId: h.ownerId,
      senderEmployeeId: 'human-a', content: '第一段讨论',
    });
    expect(snapMessages[1]).toMatchObject({
      id: secondId, seq: 2, role: 'user', senderKind: 'human', replyToMessageId: firstId, content: '第二段讨论',
    });

    const duplicate = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { kind: 'meeting', messageIds: [firstId, secondId], rationale: '需要结构化会议', idempotencyKey: 'upgrade-key-1' },
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toMatchObject({
      duplicate: true, upgrade: { id: body.upgrade.id, status: 'completed', targetObjectId: body.upgrade.targetObjectId },
      meeting: { id: body.upgrade.targetObjectId },
    });
    expect(h.store.listConversationUpgrades(id)).toHaveLength(1);

    const conflict = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: upgradeHeaders,
      payload: { kind: 'decision', messageIds: [firstId, secondId], rationale: '需要结构化会议', chosen: ['方案A'] },
    });
    expect(conflict.statusCode).toBe(409);
    expect((conflict.json() as { code: string }).code).toBe('CHAT_UPGRADE_IDEMPOTENCY_CONFLICT');
    expect(h.store.listConversationUpgrades(id)).toHaveLength(1);

    const decisionUpgrade = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: {
        kind: 'decision', chosen: ['采用会议结论'], rejected: ['继续讨论'],
        messageIds: [firstId], rationale: 'decision rationale', idempotencyKey: 'upgrade-key-decision',
      },
    });
    expect(decisionUpgrade.statusCode).toBe(201);
    expect(decisionUpgrade.json()).toMatchObject({
      duplicate: false, upgrade: { kind: 'decision', status: 'completed' },
    });
    const execution = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { kind: 'execution', messageIds: [firstId], rationale: 'execution rationale', idempotencyKey: 'upgrade-key-execution' },
    });
    expect(execution.statusCode).toBe(201);
    expect(execution.json()).toMatchObject({ duplicate: false, upgrade: { kind: 'execution', status: 'requested' } });
    expect(h.store.listConversationUpgrades(id)).toHaveLength(3);

    const auditEntries = h.audit.mock.calls.map(call => call[0] as { decision: string; detail: string });
    const upgradeAudit = auditEntries.find(entry => entry.decision === 'chat-upgrade-created');
    expect(upgradeAudit).toBeTruthy();
    expect(JSON.parse(upgradeAudit!.detail)).toMatchObject({
      actorPrincipalId: h.ownerId, conversationId: id, upgradeId: body.upgrade.id,
      upgradeKind: 'meeting', sourceMessageIds: [firstId, secondId],
    });
    expect(upgradeAudit!.detail).not.toContain('需要结构化会议');
    expect(upgradeAudit!.detail).not.toContain('第一段讨论');
  });

  it('rejects empty, cross-conversation, missing and unauthorized upgrade sources without records', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const secondGroup = await createGroup(h, {
      kind: 'task_group', organizationId: 'org-1',
      anchor: { kind: 'org_task', objectId: 'task-1' }, participantEmployeeIds: ['agent-1'],
    });
    expect(secondGroup.statusCode).toBe(201);
    const secondId = String((secondGroup.json() as { conversation: { id: string } }).conversation.id);

    const localMessage = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '本群消息' },
    });
    expect(localMessage.statusCode).toBe(201);
    const localMessageId = String((localMessage.json() as { message: { id: string } }).message.id);
    const foreignMessage = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${secondId}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '另一个群消息' },
    });
    expect(foreignMessage.statusCode).toBe(201);
    const foreignMessageId = String((foreignMessage.json() as { message: { id: string } }).message.id);

    const ownerHeaders = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const empty = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { kind: 'meeting', messageIds: [], rationale: '空来源', idempotencyKey: 'bad-empty' },
    });
    expect(empty.statusCode).toBe(400);
    expect((empty.json() as { code: string }).code).toBe('CHAT_UPGRADE_SOURCE_INVALID');

    const crossConversation = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { kind: 'meeting', messageIds: [localMessageId, foreignMessageId], rationale: '跨会话', idempotencyKey: 'bad-cross' },
    });
    expect(crossConversation.statusCode).toBe(400);
    expect((crossConversation.json() as { code: string }).code).toBe('CHAT_UPGRADE_SOURCE_INVALID');

    const missing = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { kind: 'meeting', messageIds: ['msg_missing'], rationale: '缺消息', idempotencyKey: 'bad-missing' },
    });
    expect(missing.statusCode).toBe(400);
    expect((missing.json() as { code: string }).code).toBe('CHAT_UPGRADE_SOURCE_INVALID');

    const badKind = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { kind: 'auto', messageIds: [localMessageId], rationale: 'kind', idempotencyKey: 'bad-kind' },
    });
    expect(badKind.statusCode).toBe(400);
    expect((badKind.json() as { code: string }).code).toBe('CHAT_UPGRADE_KIND_INVALID');

    const badRationale = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { kind: 'meeting', messageIds: [localMessageId], rationale: '  ', idempotencyKey: 'bad-rationale' },
    });
    expect(badRationale.statusCode).toBe(400);
    expect((badRationale.json() as { code: string }).code).toBe('CHAT_UPGRADE_RATIONALE_INVALID');

    const badKey = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { kind: 'meeting', messageIds: [localMessageId], rationale: 'no key' },
    });
    expect(badKey.statusCode).toBe(400);
    expect((badKey.json() as { code: string }).code).toBe('CHAT_UPGRADE_IDEMPOTENCY_INVALID');

    const nonOwner = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { kind: 'meeting', messageIds: [localMessageId], rationale: '参与者发起', idempotencyKey: 'bad-role' },
    });
    expect(nonOwner.statusCode).toBe(403);
    expect((nonOwner.json() as { code: string }).code).toBe('CHAT_TASK_GROUP_OWNER_ONLY');

    const operator = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: AUTH,
      payload: { kind: 'meeting', messageIds: [localMessageId], rationale: '自动化发起', idempotencyKey: 'bad-operator' },
    });
    expect(operator.statusCode).toBe(401);
    expect(h.store.listConversationUpgrades(id)).toEqual([]);
  });

  it('recovers from a transient upgrade persistence failure without a partial record', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload());
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '故障恢复来源' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);

    const spy = vi.spyOn(h.store, 'createConversationUpgrade');
    spy.mockImplementationOnce(() => { throw new Error('injected upgrade storage outage'); });
    const payload = { kind: 'meeting', messageIds: [messageId], rationale: '故障恢复', idempotencyKey: 'upgrade-retry-1' };
    const first = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf }, payload,
    });
    expect(first.statusCode).toBe(500);
    expect((first.json() as { code: string }).code).toBe('CHAT_UPGRADE_FAILED');
    expect(h.store.listConversationUpgrades(id)).toEqual([]);
    spy.mockRestore();

    const retry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf }, payload,
    });
    expect(retry.statusCode).toBe(201);
    const upgradeId = String((retry.json() as { upgrade: { id: string } }).upgrade.id);
    const duplicate = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf }, payload,
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toMatchObject({ duplicate: true, upgrade: { id: upgradeId } });
    expect(h.store.listConversationUpgrades(id)).toHaveLength(1);
  });

  it('upgrades selected chat messages into a Meeting with bidirectional source links and protocol guards', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '发布方案讨论群' }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);

    const human = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '我们需要决定发布方案' },
    });
    expect(human.statusCode).toBe(201);
    const humanId = String((human.json() as { message: { id: string } }).message.id);
    const agentMessage = h.store.appendMessage({
      conversationId: id, role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-1', content: '建议先灰度发布',
    });

    const upgrade = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: {
        kind: 'meeting', messageIds: [humanId, agentMessage.id], rationale: '形成会议纪要',
        idempotencyKey: 'meeting-upg-1',
      },
    });
    expect(upgrade.statusCode).toBe(201);
    const body = upgrade.json() as {
      upgrade: { id: string; status: string; targetObjectId: string; messageIds: string[] };
      meeting: {
        id: string; topic: string; status: string; round: number; maxRounds: number;
        utterances: Array<{ speakerId: string; kind: string; claims: Array<{ id: string; text: string; evidence: Array<{ kind: string; ref: string; note: string }> }> }>;
      };
    };
    expect(body.upgrade.status).toBe('completed');
    expect(body.upgrade.targetObjectId).toMatch(/^mtg-/);
    expect(body.meeting).toMatchObject({
      id: body.upgrade.targetObjectId, topic: '发布方案讨论群', status: 'proposing', round: 1, maxRounds: 2,
    });
    expect(body.meeting.utterances).toHaveLength(2);
    expect(body.meeting.utterances[0]).toMatchObject({ speakerId: 'human-a', kind: 'human' });
    expect(body.meeting.utterances[0]!.claims[0]!.text).toBe('我们需要决定发布方案');
    expect(body.meeting.utterances[0]!.claims[0]!.evidence[0]).toMatchObject({
      kind: 'reference', ref: `chat:${id}:message:${humanId}`,
    });
    expect(body.meeting.utterances[1]).toMatchObject({ speakerId: 'agent-1', kind: 'agent' });
    expect(body.meeting.utterances[1]!.claims[0]!.evidence[0]).toMatchObject({
      kind: 'reference', ref: `chat:${id}:message:${agentMessage.id}`,
    });

    const conversationDetail = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: { cookie: h.ownerCookie },
    });
    expect(conversationDetail.statusCode).toBe(200);
    const detail = conversationDetail.json() as {
      conversation: { links: Array<{ kind: string; objectId: string; role: string }> };
      upgrades: Array<{ id: string; status: string; targetObjectId?: string; messageIds: string[] }>;
    };
    expect(detail.conversation.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'board_card', objectId: 'b-001', role: 'primary' }),
      expect.objectContaining({ kind: 'meeting', objectId: body.meeting.id, role: 'context' }),
    ]));
    expect(detail.upgrades).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: body.upgrade.id, status: 'completed', targetObjectId: body.meeting.id,
        messageIds: [humanId, agentMessage.id],
      }),
    ]));

    const agentAttempt = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: AUTH,
      payload: {
        kind: 'meeting', messageIds: [humanId], rationale: 'agent token attempt', idempotencyKey: 'meeting-agent-1',
      },
    });
    expect(agentAttempt.statusCode).toBe(401);
    expect(h.store.listConversationUpgrades(id)).toHaveLength(1);
    expect(await h.meetings.list()).toHaveLength(1);

    const stored = await h.meetings.load(body.meeting.id);
    expect(stored.id).toBe(body.meeting.id);
    const meetingApi = await h.instance.inject({
      method: 'GET', url: `/api/v1/meetings/${body.meeting.id}`, headers: AUTH,
    });
    expect(meetingApi.statusCode).toBe(200);
    expect(meetingApi.json()).toMatchObject({ id: body.meeting.id, status: 'proposing', round: 1, maxRounds: 2 });

    const claimId = body.meeting.utterances[0]!.claims[0]!.id;
    const prematureDecision = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${body.meeting.id}/decision`, headers: AUTH,
      payload: { by: 'owner', chosenClaimIds: [claimId], rationale: '提前决策' },
    });
    expect(prematureDecision.statusCode).toBe(409);
    expect((prematureDecision.json() as { code: string }).code).toBe('invalid-state');

    const advanceOne = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${body.meeting.id}/advance`, headers: AUTH,
    });
    expect(advanceOne.statusCode).toBe(200);
    expect(advanceOne.json()).toMatchObject({ status: 'challenging', round: 2 });
    const challenge = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${body.meeting.id}/utterances`, headers: AUTH,
      payload: {
        speakerId: 'agent-1', kind: 'agent', stance: 'challenge', rebuts: [claimId],
        claims: [{
          text: '灰度发布需要回滚预案',
          evidence: [{ kind: 'observation', ref: `chat:${id}:message:${agentMessage.id}`, note: '风险补充' }],
        }],
      },
    });
    expect(challenge.statusCode).toBe(201);
    const advanceTwo = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${body.meeting.id}/advance`, headers: AUTH,
    });
    expect(advanceTwo.statusCode).toBe(200);
    expect(advanceTwo.json()).toMatchObject({ status: 'converging', round: 2 });
    const decided = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${body.meeting.id}/decision`, headers: AUTH,
      payload: { by: 'owner', chosenClaimIds: [claimId], rationale: '按讨论结论推进' },
    });
    expect(decided.statusCode).toBe(201);
    expect(decided.json()).toMatchObject({ status: 'decided' });
  });

  it('fails meeting materialization without polluting chat and retries with the same idempotency key', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '失败恢复群' }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '来源消息不能丢' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const payload = {
      kind: 'meeting', messageIds: [messageId], rationale: '会议创建失败演练', idempotencyKey: 'meeting-fail-1',
    };
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };

    const spy = vi.spyOn(h.meetings, 'save');
    spy.mockRejectedValueOnce(new Error('injected meeting disk full'));
    const failed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(failed.statusCode).toBe(500);
    expect((failed.json() as { code: string }).code).toBe('CHAT_UPGRADE_MEETING_FAILED');
    expect(h.store.listMessages(id)).toHaveLength(1);
    expect(h.store.listConversationLinks(id)).toEqual([
      expect.objectContaining({ kind: 'board_card', objectId: 'b-001', role: 'primary' }),
    ]);
    expect(await h.meetings.list()).toEqual([]);
    const failedUpgrades = h.store.listConversationUpgrades(id);
    expect(failedUpgrades).toHaveLength(1);
    expect(failedUpgrades[0]).toMatchObject({ status: 'failed', errorCode: 'CHAT_UPGRADE_MEETING_FAILED' });
    expect(failedUpgrades[0]?.targetObjectId).toBeUndefined();
    spy.mockRestore();

    const retry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(retry.statusCode).toBe(200);
    const retryBody = retry.json() as {
      duplicate: boolean; upgrade: { id: string; status: string; targetObjectId: string }; meeting: { id: string };
    };
    expect(retryBody).toMatchObject({
      duplicate: true,
      upgrade: { id: failedUpgrades[0]!.id, status: 'completed' },
      meeting: { id: retryBody.upgrade.targetObjectId },
    });
    expect(retryBody.meeting.id).toBe(retryBody.upgrade.targetObjectId);
    expect(h.store.listMessages(id)).toHaveLength(1);
    expect(h.store.listConversationLinks(id)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'meeting', objectId: retryBody.meeting.id, role: 'context' }),
    ]));
    expect(await h.meetings.list()).toHaveLength(1);

    const again = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({
      duplicate: true, upgrade: { id: retryBody.upgrade.id, targetObjectId: retryBody.meeting.id },
      meeting: { id: retryBody.meeting.id },
    });
    expect(await h.meetings.list()).toHaveLength(1);
  });

  it('writes an explicit task-group Decision into DecisionService and Memory with idempotent replay', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '选型决策群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const human = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '我们倾向方案A，先灰度' },
    });
    expect(human.statusCode).toBe(201);
    const humanId = String((human.json() as { message: { id: string } }).message.id);
    const agentMessage = h.store.appendMessage({
      conversationId: id, role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-1',
      content: '方案B全量上线风险更高',
    });
    const payload = {
      kind: 'decision',
      messageIds: [humanId, agentMessage.id],
      rationale: '风险更低，先灰度',
      chosen: ['方案A：先灰度'],
      rejected: ['方案B：全量'],
      idempotencyKey: 'decision-upg-1',
    };
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const response = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(response.statusCode).toBe(201);
    const body = response.json() as {
      duplicate: boolean;
      upgrade: {
        id: string; conversationId: string; kind: string; actorPrincipalId: string; rationale: string;
        messageIds: string[]; decision: { chosen: string[]; rejected: string[] }; status: string;
        targetObjectId: string; createdAt: string;
      };
      decision: {
        id: string; intent: string; domain: string; impact: string; reversibility: string;
        status: string; auditSeq?: number;
        proposal: Record<string, unknown>;
        result?: { outcome: string; approver: string; comment?: string };
      };
    };
    expect(body.duplicate).toBe(false);
    expect(body.upgrade).toMatchObject({
      conversationId: id, kind: 'decision', actorPrincipalId: h.ownerId, rationale: '风险更低，先灰度',
      messageIds: [humanId, agentMessage.id],
      decision: { chosen: ['方案A：先灰度'], rejected: ['方案B：全量'] },
      status: 'completed',
    });
    expect(body.upgrade.targetObjectId).toMatch(/^dec_/);
    expect(body.decision).toMatchObject({
      id: body.upgrade.targetObjectId, intent: 'chat-decision', domain: 'chat',
      impact: 'team', reversibility: 'reversible', status: 'decided',
      proposal: {
        version: 1, source: 'chat_task_group', conversationId: id, upgradeId: body.upgrade.id,
        title: '选型决策群', chosen: ['方案A：先灰度'], rejected: ['方案B：全量'],
        rationale: '风险更低，先灰度',
        actor: { principalId: h.ownerId, employeeId: 'human-a', username: 'owner' },
        sourceMessageIds: [humanId, agentMessage.id],
        decidedAt: body.upgrade.createdAt,
      },
      result: { outcome: 'approved', approver: 'human-a', comment: '风险更低，先灰度' },
    });
    expect(typeof body.decision.auditSeq).toBe('number');

    const stored = await h.decisions.get(body.decision.id);
    expect(stored).toMatchObject({ id: body.decision.id, status: 'decided', auditSeq: body.decision.auditSeq });
    expect(await h.decisionStore.findByIdempotencyKey(`chat-upgrade:${body.upgrade.id}`))
      .toMatchObject({ id: body.decision.id });

    const memoryState = h.memory.exportState();
    const decisionEvents = memoryState.events.filter(event => event.eventId.startsWith(`chat-decision:${id}:`));
    expect(decisionEvents).toHaveLength(1);
    expect(decisionEvents[0]).toMatchObject({
      kind: 'claim',
      confidence: 1,
      refs: [
        `chat:${id}`, `chat-upgrade:${body.upgrade.id}`, `decision:${body.decision.id}`,
        `chat-message:${humanId}`, `chat-message:${agentMessage.id}`,
      ],
    });
    const memoryFacts = memoryState.facts.flatMap(([, facts]) => facts).filter(fact => fact.predicate === 'chat-decision');
    expect(memoryFacts).toHaveLength(1);
    expect(memoryFacts[0]).toMatchObject({
      subject: '选型决策群', predicate: 'chat-decision', provenance: [decisionEvents[0]!.eventId],
    });
    expect(memoryFacts[0]!.object).toMatchObject({
      conversationId: id, upgradeId: body.upgrade.id, decisionId: body.decision.id,
      chosen: ['方案A：先灰度'], rejected: ['方案B：全量'], rationale: '风险更低，先灰度',
      decidedBy: 'human-a', sourceMessageIds: [humanId, agentMessage.id],
    });

    const detailResponse = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: { cookie: h.ownerCookie },
    });
    expect(detailResponse.statusCode).toBe(200);
    const detail = detailResponse.json() as {
      conversation: { links: Array<{ kind: string; objectId: string; role: string }> };
      upgrades: Array<{ id: string; status: string; targetObjectId?: string }>;
    };
    expect(detail.conversation.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'board_card', objectId: 'b-001', role: 'primary' }),
      expect.objectContaining({ kind: 'decision', objectId: body.decision.id, role: 'context' }),
    ]));
    expect(detail.upgrades).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: body.upgrade.id, status: 'completed', targetObjectId: body.decision.id }),
    ]));

    const duplicate = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(duplicate.statusCode).toBe(200);
    expect(duplicate.json()).toMatchObject({
      duplicate: true,
      upgrade: { id: body.upgrade.id, status: 'completed', targetObjectId: body.decision.id },
      decision: { id: body.decision.id, status: 'decided' },
    });
    expect(h.store.listConversationUpgrades(id)).toHaveLength(1);
    expect(h.decisionStore.list()).toHaveLength(1);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'decision')).toHaveLength(1);
    expect(h.memory.exportState().events.filter(event => event.eventId.startsWith(`chat-decision:${id}:`)))
      .toHaveLength(1);
    expect(h.memory.exportState().facts.flatMap(([, facts]) => facts)
      .filter(fact => fact.predicate === 'chat-decision')).toHaveLength(1);
    expect(h.store.listMessages(id).filter(message => message.content === '我们倾向方案A，先灰度')).toHaveLength(1);
  });

  it('rejects agent, non-owner, missing-rationale and invalid Decision upgrades without records', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '决策拒绝用例', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '需要老板拍板' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const ownerHeaders = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const base = {
      kind: 'decision', messageIds: [messageId], rationale: '拍板', chosen: ['方案A'], rejected: ['方案B'],
    };

    const operator = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: AUTH,
      payload: { ...base, idempotencyKey: 'decision-agent' },
    });
    expect(operator.statusCode).toBe(401);
    expect((operator.json() as { code: string }).code).toBe('CHAT_AUTH_REQUIRED');

    const nonOwner = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
      headers: { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf },
      payload: { ...base, idempotencyKey: 'decision-non-owner' },
    });
    expect(nonOwner.statusCode).toBe(403);
    expect((nonOwner.json() as { code: string }).code).toBe('CHAT_TASK_GROUP_OWNER_ONLY');

    const missingRationale = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { ...base, rationale: '   ', idempotencyKey: 'decision-no-rationale' },
    });
    expect(missingRationale.statusCode).toBe(400);
    expect((missingRationale.json() as { code: string }).code).toBe('CHAT_UPGRADE_RATIONALE_INVALID');

    const emptyChoices = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { ...base, chosen: [], rejected: [], idempotencyKey: 'decision-empty' },
    });
    expect(emptyChoices.statusCode).toBe(400);
    expect((emptyChoices.json() as { code: string }).code).toBe('CHAT_UPGRADE_DECISION_INVALID');

    const overlapping = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { ...base, chosen: ['方案A'], rejected: ['方案A'], idempotencyKey: 'decision-overlap' },
    });
    expect(overlapping.statusCode).toBe(400);
    expect((overlapping.json() as { code: string }).code).toBe('CHAT_UPGRADE_DECISION_INVALID');

    const noRationale = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders,
      payload: { ...base, rationale: undefined, idempotencyKey: 'decision-missing-rationale' },
    });
    expect(noRationale.statusCode).toBe(400);
    expect((noRationale.json() as { code: string }).code).toBe('CHAT_UPGRADE_RATIONALE_INVALID');

    expect(h.store.listConversationUpgrades(id)).toEqual([]);
    expect(h.decisionStore.list()).toEqual([]);
    expect(h.memory.exportState().events).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'decision')).toEqual([]);
  });

  it('makes Decision memory writeback failures visible without altering source messages and recovers', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '写回失败恢复群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '源消息不能被失败改写' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const payload = {
      kind: 'decision', messageIds: [messageId], rationale: '写回失败演练',
      chosen: ['方案A'], rejected: ['方案B'], idempotencyKey: 'decision-writeback-fail-1',
    };
    const beforeMessages = h.store.listMessages(id).map(message => [message.id, message.content, message.replyToMessageId]);

    const appendSpy = vi.spyOn(h.memory, 'append').mockImplementationOnce(() => {
      throw new Error('injected memory write outage');
    });
    const failed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(failed.statusCode).toBe(500);
    expect((failed.json() as { code: string }).code).toBe('CHAT_UPGRADE_DECISION_WRITEBACK_FAILED');
    appendSpy.mockRestore();

    expect(h.store.listMessages(id).map(message => [message.id, message.content, message.replyToMessageId]))
      .toEqual(beforeMessages);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'decision')).toEqual([]);
    expect(h.memory.exportState().events).toEqual([]);
    const failedUpgrades = h.store.listConversationUpgrades(id);
    expect(failedUpgrades).toHaveLength(1);
    expect(failedUpgrades[0]).toMatchObject({
      status: 'failed', errorCode: 'CHAT_UPGRADE_DECISION_WRITEBACK_FAILED',
    });
    expect(failedUpgrades[0]?.targetObjectId).toBeUndefined();
    const failedDecision = h.decisionStore.list()[0];
    expect(failedDecision).toMatchObject({
      status: 'decided', idempotencyKey: `chat-upgrade:${failedUpgrades[0]!.id}`,
    });

    const retry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(retry.statusCode).toBe(200);
    const retryBody = retry.json() as {
      duplicate: boolean; upgrade: { id: string; status: string; targetObjectId: string };
      decision: { id: string; status: string };
    };
    expect(retryBody).toMatchObject({
      duplicate: true,
      upgrade: { id: failedUpgrades[0]!.id, status: 'completed', targetObjectId: failedDecision!.id },
      decision: { id: failedDecision!.id, status: 'decided' },
    });
    expect(h.store.listMessages(id).map(message => [message.id, message.content, message.replyToMessageId]))
      .toEqual(beforeMessages);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'decision')).toEqual([
      expect.objectContaining({ kind: 'decision', objectId: failedDecision!.id, role: 'context' }),
    ]);
    expect(h.memory.exportState().events.filter(event => event.eventId.startsWith(`chat-decision:${id}:`)))
      .toHaveLength(1);
    expect(h.memory.exportState().facts.flatMap(([, facts]) => facts)
      .filter(fact => fact.predicate === 'chat-decision')).toHaveLength(1);

    const again = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({
      duplicate: true, upgrade: { status: 'completed', targetObjectId: failedDecision!.id },
      decision: { id: failedDecision!.id, status: 'decided' },
    });
    expect(h.store.listConversationUpgrades(id)).toHaveLength(1);
    expect(h.decisionStore.list()).toHaveLength(1);
    expect(h.memory.exportState().events.filter(event => event.eventId.startsWith(`chat-decision:${id}:`)))
      .toHaveLength(1);
  });

  it('marks Decision creation failure visible and recovers on retry without changing chat state', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '决策创建失败群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '创建失败也不能丢源消息' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const payload = {
      kind: 'decision', messageIds: [messageId], rationale: '创建失败演练',
      chosen: ['方案A'], rejected: [], idempotencyKey: 'decision-create-fail-1',
    };
    const beforeMessages = h.store.listMessages(id).map(message => [message.id, message.content]);

    const createSpy = vi.spyOn(h.decisions, 'createDecision').mockRejectedValueOnce(new Error('injected decision outage'));
    const failed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(failed.statusCode).toBe(500);
    expect((failed.json() as { code: string }).code).toBe('CHAT_UPGRADE_DECISION_FAILED');
    createSpy.mockRestore();

    expect(h.store.listMessages(id).map(message => [message.id, message.content])).toEqual(beforeMessages);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'decision')).toEqual([]);
    expect(h.decisionStore.list()).toEqual([]);
    expect(h.memory.exportState().events).toEqual([]);
    const failedUpgrades = h.store.listConversationUpgrades(id);
    expect(failedUpgrades).toHaveLength(1);
    expect(failedUpgrades[0]).toMatchObject({ status: 'failed', errorCode: 'CHAT_UPGRADE_DECISION_FAILED' });
    expect(failedUpgrades[0]?.targetObjectId).toBeUndefined();

    const retry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload,
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toMatchObject({
      duplicate: true, upgrade: { id: failedUpgrades[0]!.id, status: 'completed' },
      decision: { intent: 'chat-decision', status: 'decided' },
    });
    expect(h.store.listMessages(id).map(message => [message.id, message.content])).toEqual(beforeMessages);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'decision')).toHaveLength(1);
    expect(h.memory.exportState().events.filter(event => event.eventId.startsWith(`chat-decision:${id}:`)))
      .toHaveLength(1);
  });


  it('CHAT-UP-04 confirms an execution upgrade into one pending Org Task without auto-dispatch', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '执行升级群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '把登录页改版排上日程' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const beforeMessages = h.store.listMessages(id).map(message => [message.id, message.content, message.replyToMessageId]);

    const requested = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers,
      payload: { kind: 'execution', messageIds: [messageId], rationale: '需要排期', idempotencyKey: 'exec-confirm-1' },
    });
    expect(requested.statusCode).toBe(201);
    const upgrade = (requested.json() as { upgrade: { id: string; kind: string; status: string; targetObjectId?: string } }).upgrade;
    expect(upgrade).toMatchObject({ kind: 'execution', status: 'requested', idempotencyKey: 'exec-confirm-1' });
    expect(upgrade.targetObjectId).toBeUndefined();
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task' && link.role === 'context')).toEqual([]);

    const form = {
      title: '登录页改版', goal: '完成登录页改版', constraints: '不改后端接口',
      acceptance: '评审通过并可回滚', assigneeEmployeeId: 'agent-1',
    };
    const confirmed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgrade.id}/confirm`, headers, payload: form,
    });
    expect(confirmed.statusCode).toBe(201);
    const body = confirmed.json() as {
      duplicate: boolean; upgrade: { id: string; status: string; targetObjectId: string; execution: Record<string, unknown> };
      task: Record<string, unknown>;
    };
    expect(body.duplicate).toBe(false);
    expect(body.upgrade).toMatchObject({
      id: upgrade.id, status: 'completed', execution: form,
    });
    expect(body.upgrade.targetObjectId).toBeTruthy();
    const task = body.task;
    expect(task).toMatchObject({
      organizationId: 'org-1', employeeId: 'agent-1', title: '登录页改版', status: 'pending',
      idempotencyKey: `chat-upgrade:${upgrade.id}`,
    });
    expect(task.transitions).toEqual([
      expect.objectContaining({ status: 'pending' }),
    ]);
    expect(task.payload).toEqual({
      source: 'chat_task_group', conversationId: id, upgradeId: upgrade.id,
      conversationTitle: '执行升级群', goal: form.goal, constraints: form.constraints,
      acceptance: form.acceptance, assigneeEmployeeId: 'agent-1', rationale: '需要排期',
      actor: { principalId: h.ownerId, employeeId: 'human-a', username: 'owner' },
      sourceMessageIds: [messageId],
    });
    expect(h.org.listTasks()).toHaveLength(1);
    expect(h.org.getTask(String(task.id))).toMatchObject({ status: 'pending', employeeId: 'agent-1' });
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task')).toEqual([
      expect.objectContaining({ kind: 'org_task', objectId: task.id, role: 'context' }),
    ]);
    expect(h.store.getConversationUpgradeByKey(id, 'exec-confirm-1')).toMatchObject({
      status: 'completed', targetObjectId: task.id, execution: form,
    });
    expect(h.store.listMessages(id).map(message => [message.id, message.content, message.replyToMessageId]))
      .toEqual(beforeMessages);
    expect(h.store.getConversation(id)).toMatchObject({ kind: 'task_group', title: '执行升级群', organizationId: 'org-1' });

    const entries = h.audit.mock.calls.map(([entry]) => entry as { decision?: string; detail?: string });
    const confirmedAudit = entries.find(entry => entry.decision === 'chat-upgrade-execution-confirmed');
    expect(confirmedAudit).toBeDefined();
    expect(JSON.parse(confirmedAudit!.detail!)).toMatchObject({
      actorPrincipalId: h.ownerId, conversationId: id, upgradeId: upgrade.id,
      taskId: task.id, sourceMessageIds: [messageId],
    });

    const unauthenticated = await h.instance.inject({ method: 'GET', url: `/api/v1/org/tasks/${task.id}` });
    expect(unauthenticated.statusCode).toBe(401);
    const viaOrgApi = await h.instance.inject({ method: 'GET', url: `/api/v1/org/tasks/${task.id}`, headers: AUTH });
    expect(viaOrgApi.statusCode).toBe(200);
    expect(viaOrgApi.json()).toMatchObject({ id: task.id, status: 'pending' });
    const cancelled = await h.instance.inject({
      method: 'POST', url: `/api/v1/org/tasks/${task.id}/cancel`, headers: AUTH, payload: { note: 'owner cancelled' },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({ task: { id: task.id, status: 'cancelled' } });
    expect(h.store.getConversationUpgradeByKey(id, 'exec-confirm-1')).toMatchObject({
      status: 'completed', targetObjectId: task.id, execution: form,
    });
    expect(h.store.listMessages(id).map(message => [message.id, message.content, message.replyToMessageId]))
      .toEqual(beforeMessages);
  });

  it('CHAT-WORKSPACE confirms Execution with an allow-listed workspaceRepo and validates it fail-closed', async () => {
    const repo = mkdtempSync(join(tmpdir(), 'zeus-chat-ws-repo-'));
    const repo2 = mkdtempSync(join(tmpdir(), 'zeus-chat-ws-repo2-'));
    const wsRoot = mkdtempSync(join(tmpdir(), 'zeus-chat-ws-root-'));
    tempDirs.push(repo, repo2, wsRoot);
    for (const dir of [repo, repo2]) {
      execFileSync('git', ['init', '-q'], { cwd: dir });
      execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '--allow-empty', '-qm', 'init'], { cwd: dir });
    }
    const canonicalRepo = realpathSync(repo);
    const workspaces = new GitWorktreeManager({ root: wsRoot, allowedRepos: [repo, repo2] });

    // 1) No allow-list configured -> 503 fail-closed before any task exists.
    const noAllow = await harness(storeKind);
    const noAllowGroup = await createGroup(noAllow, groupPayload({ title: '白名单未配群' }));
    const noAllowId = String((noAllowGroup.json() as { conversation: { id: string } }).conversation.id);
    const h0Headers = { cookie: noAllow.ownerCookie, 'x-zeus-csrf': noAllow.ownerCsrf };
    const createUp = async (h: H, convId: string, key: string) => {
      const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
      const msg = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${convId}/messages`,
        headers, payload: { content: `改 README ${key}` },
      });
      expect(msg.statusCode).toBe(201);
      const messageId = String((msg.json() as { message: { id: string } }).message.id);
      const res = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${convId}/upgrades`,
        headers,
        payload: { kind: 'execution', messageIds: [messageId], rationale: '改文档', idempotencyKey: key },
      });
      expect(res.statusCode).toBe(201);
      return String((res.json() as { upgrade: { id: string } }).upgrade.id);
    };
    function h0HeadersFor(h: H) { return { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf }; }
    const up0 = await createUp(noAllow, noAllowId, 'ws-no-allow');
    const baseForm = {
      goal: '在 README 追加一行说明', constraints: '只改 README.md',
      acceptance: 'README.md 有新增行', assigneeEmployeeId: 'agent-1',
    };
    const deniedNoAllow = await noAllow.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${noAllowId}/upgrades/${up0}/confirm`,
      headers: h0Headers, payload: { ...baseForm, workspaceRepo: repo },
    });
    expect(deniedNoAllow.statusCode).toBe(503);
    expect((deniedNoAllow.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_WORKSPACE_UNAVAILABLE');
    expect(noAllow.org.listTasks()).toEqual([]);

    // 2) Allow-list configured, non-allow-listed path -> 400; no worktree manager -> 503.
    const noMgr = await harness(storeKind, { workspaceAllowedRepos: [repo] });
    const noMgrGroup = await createGroup(noMgr, groupPayload({ title: '无工作区管理器群' }));
    const noMgrId = String((noMgrGroup.json() as { conversation: { id: string } }).conversation.id);
    const upNoMgr = await createUp(noMgr, noMgrId, 'ws-no-mgr');
    const notAllowed = await noMgr.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${noMgrId}/upgrades/${upNoMgr}/confirm`,
      headers: h0HeadersFor(noMgr), payload: { ...baseForm, workspaceRepo: '/etc' },
    });
    expect(notAllowed.statusCode).toBe(400);
    expect((notAllowed.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_REPO_NOT_ALLOWED');
    const mgrMissing = await noMgr.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${noMgrId}/upgrades/${upNoMgr}/confirm`,
      headers: h0HeadersFor(noMgr), payload: { ...baseForm, workspaceRepo: repo },
    });
    expect(mgrMissing.statusCode).toBe(503);
    expect((mgrMissing.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_WORKSPACE_UNAVAILABLE');
    expect(noMgr.org.listTasks()).toEqual([]);

    // 3) Full binding: canonicalizes realpath, creates reviewRequired pending task, enforces idempotency.
    const h = await harness(storeKind, { workspaceAllowedRepos: [repo, repo2], workspaces });
    const created = await createGroup(h, groupPayload({ title: '绑定工作区群' }));
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const up = await createUp(h, id, 'ws-full-1');
    const headers = h0HeadersFor(h);
    const confirmed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${up}/confirm`,
      headers, payload: { ...baseForm, workspaceRepo: `${repo}/.` },
    });
    expect(confirmed.statusCode).toBe(201);
    const body = confirmed.json() as { task: Record<string, unknown> & { payload: Record<string, unknown> } };
    expect(body.task).toMatchObject({
      status: 'pending', employeeId: 'agent-1',
      workspaceBaseRepo: canonicalRepo, workspacePolicy: 'discard', reviewRequired: true,
    });
    expect(body.task.payload.workspaceRepo).toBe(canonicalRepo);
    expect(body.task.workspacePath).toBeUndefined();

    const dup = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${up}/confirm`,
      headers, payload: { ...baseForm, workspaceRepo: canonicalRepo },
    });
    expect(dup.statusCode).toBe(200);
    expect(dup.json()).toMatchObject({ duplicate: true, task: { id: body.task.id } });

    const conflict = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${up}/confirm`,
      headers, payload: { ...baseForm, workspaceRepo: repo2 },
    });
    expect(conflict.statusCode).toBe(409);
    expect((conflict.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_CONFLICT');

    // Direct org task API validates workspace.baseRepo shape fail-closed (400, not a silent bad row).
    const badDirect = await h.instance.inject({
      method: 'POST', url: '/api/v1/org/tasks', headers: AUTH,
      payload: { organizationId: 'org-1', title: 'bad', workspace: { baseRepo: '   ' } },
    });
    expect(badDirect.statusCode).toBe(400);
  });

  it('CHAT-UP-04 preflights Execution forms without creating rows and blocks invalid confirmations', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '执行预检群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers, payload: { content: '先预检再确认执行任务' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const requested = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers,
      payload: { kind: 'execution', messageIds: [messageId], rationale: '排期', idempotencyKey: 'exec-preflight-1' },
    });
    expect(requested.statusCode).toBe(201);
    const upgradeId = String((requested.json() as { upgrade: { id: string } }).upgrade.id);
    const baseForm = {
      title: '执行预检任务', goal: '完成预检', constraints: '不改数据',
      acceptance: '预检通过', assigneeEmployeeId: 'agent-1', deadlineMs: 300_000,
    };

    const preview = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/execution-preflight`, headers, payload: baseForm,
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({
      preflight: { taskId: 'draft', status: 'pending', ready: true, mode: 'chat', effective: { deadlineMs: 300_000 } },
      form: baseForm,
    });
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationUpgrades(id)).toEqual([
      expect.objectContaining({ id: upgradeId, status: 'requested' }),
    ]);

    const humanForm = { ...baseForm, assigneeEmployeeId: 'human-a' };
    const humanPreview = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/execution-preflight`, headers, payload: humanForm,
    });
    expect(humanPreview.statusCode).toBe(200);
    const humanBody = humanPreview.json() as { preflight: { ready: boolean; blockers: Array<{ code: string }> } };
    expect(humanBody.preflight.ready).toBe(false);
    expect(humanBody.preflight.blockers.map(item => item.code)).toContain('EMPLOYEE_HUMAN');
    expect(h.org.listTasks()).toEqual([]);

    const blockedConfirm = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`,
      headers, payload: humanForm,
    });
    expect(blockedConfirm.statusCode).toBe(400);
    expect(blockedConfirm.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { preflight: { ready: false, blockers: [expect.objectContaining({ code: 'EMPLOYEE_HUMAN' })] } },
    });
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task')).toEqual([]);
    expect(h.store.listConversationUpgrades(id)).toEqual([
      expect.objectContaining({ id: upgradeId, status: 'requested' }),
    ]);

    const invalid = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/execution-preflight`,
      headers, payload: { ...baseForm, constraints: '' },
    });
    expect(invalid.statusCode).toBe(400);
    expect((invalid.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_INVALID');

    const participantHeaders = { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf };
    const byParticipant = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/execution-preflight`,
      headers: participantHeaders, payload: baseForm,
    });
    expect(byParticipant.statusCode).toBe(403);
    expect((byParticipant.json() as { code: string }).code).toBe('CHAT_TASK_GROUP_OWNER_ONLY');
    const byAgentToken = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/execution-preflight`, headers: AUTH, payload: baseForm,
    });
    expect(byAgentToken.statusCode).toBe(401);

    const confirmed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`,
      headers, payload: baseForm,
    });
    expect(confirmed.statusCode).toBe(201);
    expect(confirmed.json()).toMatchObject({
      duplicate: false,
      upgrade: { id: upgradeId, status: 'completed' },
      task: { title: '执行预检任务', status: 'pending', employeeId: 'agent-1' },
    });
    expect(h.org.listTasks()).toHaveLength(1);
  });

  it('CHAT-P2-01 confirms Execution with per-task deadlineMs, stays idempotent, and rejects invalid deadlines with 400', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '截止时间表单群' }));
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const makeUpgrade = async (key: string) => {
      const msg = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
        headers, payload: { content: `限时任务 ${key}` },
      });
      const messageId = String((msg.json() as { message: { id: string } }).message.id);
      const res = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`,
        headers, payload: { kind: 'execution', messageIds: [messageId], rationale: '限时排期', idempotencyKey: key },
      });
      expect(res.statusCode).toBe(201);
      return String((res.json() as { upgrade: { id: string } }).upgrade.id);
    };
    const baseForm = { goal: '整理清单', constraints: '不改代码', acceptance: '输出 markdown', assigneeEmployeeId: 'agent-1' };
    const badUp = await makeUpgrade('dl-bad-1');
    for (const bad of [500, -10, 86_400_001, 'not-a-number']) {
      const badRes = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${badUp}/confirm`,
        headers, payload: { ...baseForm, deadlineMs: bad },
      });
      expect(badRes.statusCode).toBe(400);
      expect((badRes.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_INVALID');
    }
    expect(h.org.listTasks()).toEqual([]);

    const up = await makeUpgrade('dl-ok-1');
    const confirmed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${up}/confirm`,
      headers, payload: { ...baseForm, deadlineMs: 300_000 },
    });
    expect(confirmed.statusCode).toBe(201);
    const body = confirmed.json() as { task: { id: string; payload: Record<string, unknown> } };
    expect(body.task.payload.deadlineMs).toBe(300_000);

    const dup = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${up}/confirm`,
      headers, payload: { ...baseForm, deadlineMs: 300_000 },
    });
    expect(dup.statusCode).toBe(200);
    expect(dup.json()).toMatchObject({ duplicate: true, task: { id: body.task.id } });
    const conflict = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${up}/confirm`,
      headers, payload: { ...baseForm, deadlineMs: 600_000 },
    });
    expect(conflict.statusCode).toBe(409);

    const directBad = await h.instance.inject({
      method: 'POST', url: '/api/v1/org/tasks', headers: AUTH,
      payload: { organizationId: 'org-1', title: 'bad dl', employeeId: 'agent-1', deadlineMs: 10 },
    });
    expect(directBad.statusCode).toBe(400);
  });

  it('CHAT-UP-04 cancels a pending execution upgrade without creating a task and blocks later confirmation', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '取消执行群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '这个任务先别做' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const requested = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers,
      payload: { kind: 'execution', messageIds: [messageId], rationale: '待定', idempotencyKey: 'exec-cancel-1' },
    });
    expect(requested.statusCode).toBe(201);
    const upgradeId = (requested.json() as { upgrade: { id: string } }).upgrade.id;

    const cancelled = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/cancel`, headers,
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.json()).toMatchObject({
      duplicate: false, upgrade: { id: upgradeId, kind: 'execution', status: 'cancelled' },
    });
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task')).toEqual([]);
    expect(h.store.listConversationUpgrades(id)).toEqual([
      expect.objectContaining({ id: upgradeId, status: 'cancelled' }),
    ]);

    const again = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/cancel`, headers,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ duplicate: true, upgrade: { id: upgradeId, status: 'cancelled' } });

    const confirm = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers,
      payload: { goal: '目标', constraints: '约束', acceptance: '验收', assigneeEmployeeId: 'agent-1' },
    });
    expect(confirm.statusCode).toBe(409);
    expect((confirm.json() as { code: string }).code).toBe('CHAT_UPGRADE_NOT_CONFIRMABLE');
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task')).toEqual([]);
    expect(h.store.listConversationUpgrades(id)).toEqual([
      expect.objectContaining({ id: upgradeId, status: 'cancelled' }),
    ]);
  });

  it('CHAT-UP-04 duplicate confirmation returns the same single Org Task and rejects form changes', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '重复确认群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '重复提交只能有一个任务' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const requestPayload = {
      kind: 'execution', messageIds: [messageId], rationale: '排期', idempotencyKey: 'exec-dup-1',
    };
    const firstRequest = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload: requestPayload,
    });
    expect(firstRequest.statusCode).toBe(201);
    const upgradeId = (firstRequest.json() as { upgrade: { id: string } }).upgrade.id;
    const duplicateRequest = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload: requestPayload,
    });
    expect(duplicateRequest.statusCode).toBe(200);
    expect(duplicateRequest.json()).toMatchObject({
      duplicate: true, upgrade: { id: upgradeId, status: 'requested' },
    });
    expect(h.org.listTasks()).toEqual([]);

    const form = { goal: '目标', constraints: '约束', acceptance: '验收', assigneeEmployeeId: 'agent-1' };
    const firstConfirm = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers, payload: form,
    });
    expect(firstConfirm.statusCode).toBe(201);
    const taskId = String((firstConfirm.json() as { task: { id: string } }).task.id);
    const secondConfirm = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers, payload: form,
    });
    expect(secondConfirm.statusCode).toBe(200);
    expect(secondConfirm.json()).toMatchObject({
      duplicate: true, upgrade: { id: upgradeId, status: 'completed', targetObjectId: taskId },
      task: { id: taskId, status: 'pending' },
    });
    expect(h.org.listTasks()).toHaveLength(1);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task' && link.role === 'context'))
      .toEqual([expect.objectContaining({ objectId: taskId })]);

    const changed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers,
      payload: { ...form, goal: '偷偷改成另一个目标' },
    });
    expect(changed.statusCode).toBe(409);
    expect((changed.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_CONFLICT');
    expect(h.org.listTasks()).toHaveLength(1);
    expect(h.org.getTask(taskId)).toMatchObject({ status: 'pending' });

    const replayRequest = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload: requestPayload,
    });
    expect(replayRequest.statusCode).toBe(200);
    expect(replayRequest.json()).toMatchObject({
      duplicate: true, upgrade: { id: upgradeId, status: 'completed', targetObjectId: taskId },
      task: { id: taskId, status: 'pending' },
    });
    expect(h.org.listTasks()).toHaveLength(1);
  });

  it('CHAT-UP-04 rejects agent tokens, non-owners, invalid forms and non-execution upgrades', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '执行权限群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '确认表单必须由 owner 提交' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const requested = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers,
      payload: { kind: 'execution', messageIds: [messageId], rationale: '待确认', idempotencyKey: 'exec-auth-1' },
    });
    expect(requested.statusCode).toBe(201);
    const upgradeId = (requested.json() as { upgrade: { id: string } }).upgrade.id;
    const validForm = { goal: '目标', constraints: '约束', acceptance: '验收', assigneeEmployeeId: 'agent-1' };
    const beforeMessages = h.store.listMessages(id).map(message => [message.id, message.content]);

    const byAgentToken = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`,
      headers: AUTH, payload: validForm,
    });
    expect(byAgentToken.statusCode).toBe(401);
    expect((byAgentToken.json() as { code: string }).code).toBe('CHAT_AUTH_REQUIRED');
    const cancelByAgentToken = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/cancel`, headers: AUTH,
    });
    expect(cancelByAgentToken.statusCode).toBe(401);

    const participantHeaders = { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf };
    const byParticipant = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`,
      headers: participantHeaders, payload: validForm,
    });
    expect(byParticipant.statusCode).toBe(403);
    expect((byParticipant.json() as { code: string }).code).toBe('CHAT_TASK_GROUP_OWNER_ONLY');
    const cancelByParticipant = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/cancel`, headers: participantHeaders,
    });
    expect(cancelByParticipant.statusCode).toBe(403);

    const invalidBodies: Array<{ payload: Record<string, unknown>; code: string }> = [
      { payload: {}, code: 'CHAT_UPGRADE_EXECUTION_INVALID' },
      { payload: { ...validForm, goal: '  ' }, code: 'CHAT_UPGRADE_EXECUTION_INVALID' },
      { payload: { ...validForm, acceptance: undefined }, code: 'CHAT_UPGRADE_EXECUTION_INVALID' },
      { payload: { ...validForm, constraints: 'x'.repeat(2001) }, code: 'CHAT_UPGRADE_EXECUTION_INVALID' },
      { payload: { ...validForm, assigneeEmployeeId: 'agent-org2' }, code: 'CHAT_UPGRADE_EXECUTION_ASSIGNEE_INVALID' },
      { payload: { ...validForm, assigneeEmployeeId: 'agent-disabled' }, code: 'CHAT_UPGRADE_EXECUTION_ASSIGNEE_INACTIVE' },
    ];
    const statuses: Record<string, number> = {
      CHAT_UPGRADE_EXECUTION_INVALID: 400,
      CHAT_UPGRADE_EXECUTION_ASSIGNEE_INVALID: 400,
      CHAT_UPGRADE_EXECUTION_ASSIGNEE_INACTIVE: 409,
    };
    for (const item of invalidBodies) {
      const res = await h.instance.inject({
        method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`,
        headers, payload: item.payload,
      });
      expect(res.statusCode).toBe(statuses[item.code]);
      expect((res.json() as { code: string }).code).toBe(item.code);
    }
    expect(h.store.listConversationUpgrades(id)).toEqual([
      expect.objectContaining({ id: upgradeId, status: 'requested' }),
    ]);
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task')).toEqual([]);
    expect(h.store.listMessages(id).map(message => [message.id, message.content])).toEqual(beforeMessages);

    const meeting = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers,
      payload: { kind: 'meeting', messageIds: [messageId], rationale: '升级会议', idempotencyKey: 'meeting-not-exec' },
    });
    expect(meeting.statusCode).toBe(201);
    const meetingId = (meeting.json() as { upgrade: { id: string } }).upgrade.id;
    const confirmMeeting = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${meetingId}/confirm`, headers, payload: validForm,
    });
    expect(confirmMeeting.statusCode).toBe(409);
    expect((confirmMeeting.json() as { code: string }).code).toBe('CHAT_UPGRADE_NOT_EXECUTION');
    const missing = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/upg-missing/confirm`, headers, payload: validForm,
    });
    expect(missing.statusCode).toBe(404);
    expect((missing.json() as { code: string }).code).toBe('CHAT_UPGRADE_NOT_FOUND');
  });

  it('CHAT-UP-04 shows task creation failure, recovers on retry and reuses the task after link failure', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: '执行失败恢复群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`,
      headers: { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf },
      payload: { content: '任务创建失败也要能重试' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const form = { title: '失败恢复任务', goal: '目标', constraints: '约束', acceptance: '验收', assigneeEmployeeId: 'agent-1' };
    const beforeMessages = h.store.listMessages(id).map(message => [message.id, message.content]);

    const firstRequest = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers,
      payload: { kind: 'execution', messageIds: [messageId], rationale: '排期', idempotencyKey: 'exec-fail-1' },
    });
    expect(firstRequest.statusCode).toBe(201);
    const upgradeId = (firstRequest.json() as { upgrade: { id: string } }).upgrade.id;

    const createSpy = vi.spyOn(h.org, 'createTask').mockImplementationOnce(() => {
      throw new Error('injected org outage');
    });
    const failed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers, payload: form,
    });
    expect(failed.statusCode).toBe(500);
    expect((failed.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_FAILED');
    createSpy.mockRestore();
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task')).toEqual([]);
    expect(h.store.listConversationUpgrades(id)).toEqual([
      expect.objectContaining({
        id: upgradeId, status: 'failed', errorCode: 'CHAT_UPGRADE_EXECUTION_FAILED', execution: form,
      }),
    ]);
    expect(h.store.listMessages(id).map(message => [message.id, message.content])).toEqual(beforeMessages);
    const conflict = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers,
      payload: { ...form, constraints: '另一个约束' },
    });
    expect(conflict.statusCode).toBe(409);
    expect((conflict.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_CONFLICT');

    const retry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers, payload: form,
    });
    expect(retry.statusCode).toBe(201);
    const retryBody = retry.json() as {
      duplicate: boolean; upgrade: { status: string; targetObjectId: string; errorCode?: string };
      task: { id: string; status: string };
    };
    expect(retryBody).toMatchObject({
      duplicate: false,
      upgrade: { status: 'completed', targetObjectId: retryBody.task.id },
      task: { status: 'pending' },
    });
    expect(retryBody.upgrade.errorCode).toBeUndefined();
    expect(h.org.listTasks()).toHaveLength(1);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task' && link.role === 'context'))
      .toEqual([expect.objectContaining({ objectId: retryBody.task.id })]);

    const secondRequest = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers,
      payload: { kind: 'execution', messageIds: [messageId], rationale: '关联失败演练', idempotencyKey: 'exec-link-fail-1' },
    });
    expect(secondRequest.statusCode).toBe(201);
    const secondUpgradeId = (secondRequest.json() as { upgrade: { id: string } }).upgrade.id;
    const secondForm = { ...form, title: '关联失败任务', goal: '第二个目标' };
    const linkSpy = vi.spyOn(h.store, 'addConversationLink').mockImplementationOnce(() => {
      throw new Error('injected link outage');
    });
    const linkFailed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${secondUpgradeId}/confirm`,
      headers, payload: secondForm,
    });
    expect(linkFailed.statusCode).toBe(500);
    expect((linkFailed.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_FAILED');
    linkSpy.mockRestore();
    expect(h.store.getConversationUpgradeByKey(id, 'exec-link-fail-1')).toMatchObject({
      status: 'failed', errorCode: 'CHAT_UPGRADE_EXECUTION_FAILED', execution: secondForm,
    });
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task' && link.role === 'context'))
      .toHaveLength(1);
    expect(h.org.listTasks()).toHaveLength(2);

    const linkRetry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${secondUpgradeId}/confirm`,
      headers, payload: secondForm,
    });
    expect(linkRetry.statusCode).toBe(201);
    const linkRetryBody = linkRetry.json() as {
      upgrade: { status: string; targetObjectId: string }; task: { id: string; status: string };
    };
    expect(linkRetryBody).toMatchObject({
      upgrade: { status: 'completed', targetObjectId: linkRetryBody.task.id },
      task: { status: 'pending' },
    });
    expect(h.org.listTasks()).toHaveLength(2);
    expect(h.org.getTask(linkRetryBody.task.id)).toMatchObject({ title: '关联失败任务', status: 'pending' });
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task' && link.role === 'context'))
      .toHaveLength(2);
    expect(h.store.listConversationLinks(id).filter(link => link.objectId === linkRetryBody.task.id && link.role === 'context'))
      .toHaveLength(1);
    expect(h.store.listMessages(id).map(message => [message.id, message.content])).toEqual(beforeMessages);
  });

  it('CHAT-UP-05 closes discussion -> meeting -> decision -> execution -> result backlink with permissions and idempotency', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: 'M3 闭环任务群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const ownerHeaders = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const secondHeaders = { cookie: h.secondCookie, 'x-zeus-csrf': h.secondCsrf };

    const sendOne = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`, headers: ownerHeaders,
      payload: { content: '先讨论执行方案并开一次评审会' },
    });
    expect(sendOne.statusCode).toBe(201);
    const m1 = String((sendOne.json() as { message: { id: string } }).message.id);
    const sendTwo = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`, headers: secondHeaders,
      payload: { content: '建议把实现任务交给 agent-1' },
    });
    expect(sendTwo.statusCode).toBe(201);
    const m2 = String((sendTwo.json() as { message: { id: string } }).message.id);
    const m3 = h.store.appendMessage({
      conversationId: id, role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-1',
      content: '需要先确认验收标准与回滚预案',
    });
    const beforeMessages = h.store.listMessages(id).map(message => [message.id, message.content]);

    const nonOwnerMeeting = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: secondHeaders,
      payload: { kind: 'meeting', messageIds: [m1], rationale: '参与者发起', idempotencyKey: 'm3-non-owner-meeting' },
    });
    expect(nonOwnerMeeting.statusCode).toBe(403);
    expect((nonOwnerMeeting.json() as { code: string }).code).toBe('CHAT_TASK_GROUP_OWNER_ONLY');
    expect(h.store.listConversationUpgrades(id)).toHaveLength(0);

    const meetingPayload = {
      kind: 'meeting', messageIds: [m1, m2], rationale: '需要形成会议结论', idempotencyKey: 'm3-e2e-meeting',
    };
    const meetingRes = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders, payload: meetingPayload,
    });
    expect(meetingRes.statusCode).toBe(201);
    const meetingBody = meetingRes.json() as {
      duplicate: boolean;
      upgrade: { id: string; status: string; targetObjectId: string; messageIds: string[] };
      meeting: {
        id: string; status: string; round: number; maxRounds: number;
        utterances: Array<{ speakerId: string; kind: string; claims: Array<{ id: string; text: string; evidence: Array<{ kind: string; ref: string }> }> }>;
      };
    };
    expect(meetingBody.duplicate).toBe(false);
    expect(meetingBody.upgrade).toMatchObject({
      status: 'completed', messageIds: [m1, m2],
    });
    expect(meetingBody.upgrade.targetObjectId).toMatch(/^mtg-/);
    expect(meetingBody.meeting).toMatchObject({
      id: meetingBody.upgrade.targetObjectId, status: 'proposing', round: 1, maxRounds: 2,
    });
    expect(meetingBody.meeting.utterances.map(utterance => [utterance.speakerId, utterance.kind]))
      .toEqual([['human-a', 'human'], ['human-b', 'human']]);
    expect(meetingBody.meeting.utterances[0]!.claims[0]!.evidence[0]).toMatchObject({ ref: `chat:${id}:message:${m1}` });
    expect(meetingBody.meeting.utterances[1]!.claims[0]!.evidence[0]).toMatchObject({ ref: `chat:${id}:message:${m2}` });
    const meetingReplay = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders, payload: meetingPayload,
    });
    expect(meetingReplay.statusCode).toBe(200);
    expect(meetingReplay.json()).toMatchObject({
      duplicate: true, upgrade: { id: meetingBody.upgrade.id, status: 'completed', targetObjectId: meetingBody.meeting.id },
      meeting: { id: meetingBody.meeting.id },
    });
    expect(await h.meetings.list()).toHaveLength(1);

    const meetingId = meetingBody.meeting.id;
    const claimId = meetingBody.meeting.utterances[0]!.claims[0]!.id;
    const advanceOne = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${meetingId}/advance`, headers: AUTH,
    });
    expect(advanceOne.statusCode).toBe(200);
    expect(advanceOne.json()).toMatchObject({ status: 'challenging', round: 2 });
    const challenge = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${meetingId}/utterances`, headers: AUTH,
      payload: {
        speakerId: 'agent-1', kind: 'agent', stance: 'challenge', rebuts: [claimId],
        claims: [{
          text: '灰度发布需要回滚预案', evidence: [{ kind: 'observation', ref: `chat:${id}:message:${m3.id}`, note: '风险补充' }],
        }],
      },
    });
    expect(challenge.statusCode).toBe(201);
    const advanceTwo = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${meetingId}/advance`, headers: AUTH,
    });
    expect(advanceTwo.statusCode).toBe(200);
    expect(advanceTwo.json()).toMatchObject({ status: 'converging', round: 2 });
    const meetingDecision = await h.instance.inject({
      method: 'POST', url: `/api/v1/meetings/${meetingId}/decision`, headers: AUTH,
      payload: { by: 'owner', chosenClaimIds: [claimId], rationale: '按讨论结论推进' },
    });
    expect(meetingDecision.statusCode).toBe(201);
    expect(meetingDecision.json()).toMatchObject({ status: 'decided' });
    expect((await h.meetings.load(meetingId)).status).toBe('decided');

    const decisionPayload = {
      kind: 'decision', messageIds: [m1, m2, m3.id], rationale: '选择灰度并交给 agent-1',
      chosen: ['先灰度并补充回滚预案', '由 agent-1 负责实现'], rejected: ['直接全量上线'],
      idempotencyKey: 'm3-e2e-decision',
    };
    const decisionRes = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders, payload: decisionPayload,
    });
    expect(decisionRes.statusCode).toBe(201);
    const decisionBody = decisionRes.json() as {
      duplicate: boolean;
      upgrade: { id: string; status: string; targetObjectId: string; decision: { chosen: string[]; rejected: string[] } };
      decision: { id: string; intent: string; status: string; proposal: Record<string, unknown>; result: Record<string, unknown> };
    };
    expect(decisionBody.duplicate).toBe(false);
    expect(decisionBody.upgrade).toMatchObject({
      status: 'completed', decision: { chosen: decisionPayload.chosen, rejected: decisionPayload.rejected },
    });
    expect(decisionBody.decision).toMatchObject({
      id: decisionBody.upgrade.targetObjectId, intent: 'chat-decision', status: 'decided',
      proposal: {
        source: 'chat_task_group', conversationId: id, upgradeId: decisionBody.upgrade.id,
        chosen: decisionPayload.chosen, rejected: decisionPayload.rejected, rationale: decisionPayload.rationale,
        actor: { principalId: h.ownerId, employeeId: 'human-a', username: 'owner' },
        sourceMessageIds: [m1, m2, m3.id],
      },
      result: { outcome: 'approved', approver: 'human-a', comment: decisionPayload.rationale },
    });
    const decisionReplay = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders, payload: decisionPayload,
    });
    expect(decisionReplay.statusCode).toBe(200);
    expect(decisionReplay.json()).toMatchObject({
      duplicate: true, upgrade: { id: decisionBody.upgrade.id, status: 'completed' },
      decision: { id: decisionBody.decision.id },
    });
    expect(h.decisionStore.list()).toHaveLength(1);
    const decisionEvents = h.memory.exportState().events.filter(event => event.eventId.startsWith(`chat-decision:${id}:`));
    expect(decisionEvents).toHaveLength(1);
    expect(decisionEvents[0]).toMatchObject({
      kind: 'claim',
      refs: [
        `chat:${id}`, `chat-upgrade:${decisionBody.upgrade.id}`, `decision:${decisionBody.decision.id}`,
        `chat-message:${m1}`, `chat-message:${m2}`, `chat-message:${m3.id}`,
      ],
    });

    const execPayload = {
      kind: 'execution', messageIds: [m2, m3.id], rationale: '把会议和决策落成可执行任务',
      idempotencyKey: 'm3-e2e-exec',
    };
    const execRequested = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders, payload: execPayload,
    });
    expect(execRequested.statusCode).toBe(201);
    const execUpgrade = (execRequested.json() as { upgrade: { id: string; status: string; targetObjectId?: string } }).upgrade;
    expect(execUpgrade).toMatchObject({ kind: 'execution', status: 'requested' });
    expect(execUpgrade.targetObjectId).toBeUndefined();
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task')).toEqual([]);

    const form = {
      title: '落地灰度方案', goal: '完成灰度与回滚预案', constraints: '不改后端接口',
      acceptance: '评审通过且回滚演练成功', assigneeEmployeeId: 'agent-1',
    };
    const nonOwnerConfirm = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${execUpgrade.id}/confirm`,
      headers: secondHeaders, payload: form,
    });
    expect(nonOwnerConfirm.statusCode).toBe(403);
    expect(h.org.listTasks()).toEqual([]);
    const anonymousConfirm = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${execUpgrade.id}/confirm`, payload: form,
    });
    expect(anonymousConfirm.statusCode).toBe(401);
    expect((anonymousConfirm.json() as { code: string }).code).toBe('CHAT_AUTH_REQUIRED');
    const confirmRes = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${execUpgrade.id}/confirm`,
      headers: ownerHeaders, payload: form,
    });
    expect(confirmRes.statusCode).toBe(201);
    const confirmBody = confirmRes.json() as {
      duplicate: boolean;
      upgrade: { id: string; status: string; targetObjectId: string };
      task: { id: string; status: string; idempotencyKey: string; transitions: Array<{ status: string }>; payload: Record<string, unknown> };
    };
    expect(confirmBody.duplicate).toBe(false);
    expect(confirmBody.upgrade).toMatchObject({ id: execUpgrade.id, status: 'completed' });
    expect(confirmBody.upgrade.targetObjectId).toBe(confirmBody.task.id);
    expect(confirmBody.task).toMatchObject({
      status: 'pending', idempotencyKey: `chat-upgrade:${execUpgrade.id}`,
      transitions: [expect.objectContaining({ status: 'pending' })],
      payload: {
        source: 'chat_task_group', conversationId: id, upgradeId: execUpgrade.id,
        sourceMessageIds: [m2, m3.id], goal: form.goal, constraints: form.constraints,
        acceptance: form.acceptance, assigneeEmployeeId: 'agent-1', rationale: execPayload.rationale,
        actor: { principalId: h.ownerId, employeeId: 'human-a', username: 'owner' },
      },
    });
    expect(h.org.listTasks()).toHaveLength(1);
    const confirmReplay = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${execUpgrade.id}/confirm`,
      headers: ownerHeaders, payload: form,
    });
    expect(confirmReplay.statusCode).toBe(200);
    expect(confirmReplay.json()).toMatchObject({
      duplicate: true, upgrade: { id: execUpgrade.id, status: 'completed', targetObjectId: confirmBody.task.id },
      task: { id: confirmBody.task.id, status: 'pending' },
    });
    const execReplay = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers: ownerHeaders, payload: execPayload,
    });
    expect(execReplay.statusCode).toBe(200);
    expect(execReplay.json()).toMatchObject({
      duplicate: true, upgrade: { id: execUpgrade.id, status: 'completed', targetObjectId: confirmBody.task.id },
    });
    expect(h.org.listTasks()).toHaveLength(1);
    expect(h.store.getConversation(id)).toMatchObject({ kind: 'task_group', title: 'M3 闭环任务群', organizationId: 'org-1' });

    const detailRes = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: { cookie: h.ownerCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json() as {
      conversation: { links: Array<{ kind: string; objectId: string; role: string }> };
      upgrades: Array<{ id: string; kind: string; status: string; targetObjectId?: string; messageIds: string[] }>;
    };
    expect(detail.conversation.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'board_card', objectId: 'b-001', role: 'primary' }),
      expect.objectContaining({ kind: 'meeting', objectId: meetingId, role: 'context' }),
      expect.objectContaining({ kind: 'decision', objectId: decisionBody.decision.id, role: 'context' }),
      expect.objectContaining({ kind: 'org_task', objectId: confirmBody.task.id, role: 'context' }),
    ]));
    expect(detail.upgrades).toHaveLength(3);
    expect(detail.upgrades).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: meetingBody.upgrade.id, kind: 'meeting', status: 'completed', targetObjectId: meetingId, messageIds: [m1, m2] }),
      expect.objectContaining({ id: decisionBody.upgrade.id, kind: 'decision', status: 'completed', targetObjectId: decisionBody.decision.id, messageIds: [m1, m2, m3.id] }),
      expect.objectContaining({ id: execUpgrade.id, kind: 'execution', status: 'completed', targetObjectId: confirmBody.task.id, messageIds: [m2, m3.id] }),
    ]));
    expect(h.memory.exportState().facts.flatMap(([, facts]) => facts).filter(fact => fact.predicate === 'chat-decision')).toHaveLength(1);
    expect(h.store.listConversationUpgrades(id).map(upgrade => upgrade.status)).toEqual(['completed', 'completed', 'completed']);
    expect(h.store.listMessages(id).map(message => [message.id, message.content])).toEqual(beforeMessages);
    const taskApi = await h.instance.inject({
      method: 'GET', url: `/api/v1/org/tasks/${confirmBody.task.id}`, headers: AUTH,
    });
    expect(taskApi.statusCode).toBe(200);
    expect(taskApi.json()).toMatchObject({ id: confirmBody.task.id, status: 'pending', employeeId: 'agent-1' });
  });

  it('CHAT-UP-05 keeps a failed step from forging downstream success and recovers with the same idempotency key', async () => {
    const h = await harness(storeKind);
    const created = await createGroup(h, groupPayload({ title: 'M3 失败恢复群', agentPolicies: { 'agent-1': 'manual' } }));
    expect(created.statusCode).toBe(201);
    const id = String((created.json() as { conversation: { id: string } }).conversation.id);
    const headers = { cookie: h.ownerCookie, 'x-zeus-csrf': h.ownerCsrf };
    const sent = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/messages`, headers,
      payload: { content: '按这个方案推进，失败就重试，不要伪造结果' },
    });
    expect(sent.statusCode).toBe(201);
    const messageId = String((sent.json() as { message: { id: string } }).message.id);
    const beforeMessages = h.store.listMessages(id).map(message => [message.id, message.content]);

    const meetingPayload = { kind: 'meeting', messageIds: [messageId], rationale: '会议失败恢复', idempotencyKey: 'm3-fail-meeting' };
    const meetingSpy = vi.spyOn(h.meetings, 'save').mockRejectedValueOnce(new Error('injected meeting outage'));
    const meetingFailed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload: meetingPayload,
    });
    expect(meetingFailed.statusCode).toBe(500);
    expect((meetingFailed.json() as { code: string }).code).toBe('CHAT_UPGRADE_MEETING_FAILED');
    meetingSpy.mockRestore();
    const failedMeetingUpgrades = h.store.listConversationUpgrades(id);
    expect(failedMeetingUpgrades).toMatchObject([{ status: 'failed', errorCode: 'CHAT_UPGRADE_MEETING_FAILED' }]);
    expect(failedMeetingUpgrades[0]?.targetObjectId).toBeUndefined();
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'meeting')).toEqual([]);
    expect(h.decisionStore.list()).toEqual([]);
    expect(h.org.listTasks()).toEqual([]);
    const meetingRetry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload: meetingPayload,
    });
    expect(meetingRetry.statusCode).toBe(200);
    const meetingRetryBody = meetingRetry.json() as { upgrade: { id: string; status: string; targetObjectId: string }; meeting: { id: string } };
    expect(meetingRetryBody.upgrade).toMatchObject({ status: 'completed', targetObjectId: meetingRetryBody.meeting.id });
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'meeting')).toHaveLength(1);

    const decisionPayload = {
      kind: 'decision', messageIds: [messageId], rationale: '决策失败恢复',
      chosen: ['推进'], rejected: ['不推进'], idempotencyKey: 'm3-fail-decision',
    };
    const decisionSpy = vi.spyOn(h.decisions, 'createDecision').mockRejectedValueOnce(new Error('injected decision outage'));
    const decisionFailed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload: decisionPayload,
    });
    expect(decisionFailed.statusCode).toBe(500);
    expect((decisionFailed.json() as { code: string }).code).toBe('CHAT_UPGRADE_DECISION_FAILED');
    decisionSpy.mockRestore();
    expect(h.decisionStore.list()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'decision')).toEqual([]);
    expect(h.org.listTasks()).toEqual([]);
    const decisionRetry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload: decisionPayload,
    });
    expect(decisionRetry.statusCode).toBe(200);
    const decisionRetryBody = decisionRetry.json() as { upgrade: { status: string; targetObjectId: string }; decision: { id: string; status: string } };
    expect(decisionRetryBody).toMatchObject({
      upgrade: { status: 'completed', targetObjectId: decisionRetryBody.decision.id },
      decision: { status: 'decided' },
    });
    expect(h.decisionStore.list()).toHaveLength(1);

    const execPayload = { kind: 'execution', messageIds: [messageId], rationale: '执行失败恢复', idempotencyKey: 'm3-fail-exec' };
    const requested = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades`, headers, payload: execPayload,
    });
    expect(requested.statusCode).toBe(201);
    const upgradeId = (requested.json() as { upgrade: { id: string } }).upgrade.id;
    const form = {
      title: '失败恢复任务', goal: '完成失败恢复验证', constraints: '不自动派发',
      acceptance: '只创建 pending 任务', assigneeEmployeeId: 'agent-1',
    };
    const taskSpy = vi.spyOn(h.org, 'createTask').mockImplementationOnce(() => {
      throw new Error('injected org outage');
    });
    const confirmFailed = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers, payload: form,
    });
    expect(confirmFailed.statusCode).toBe(500);
    expect((confirmFailed.json() as { code: string }).code).toBe('CHAT_UPGRADE_EXECUTION_FAILED');
    taskSpy.mockRestore();
    expect(h.org.listTasks()).toEqual([]);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task')).toEqual([]);
    expect(h.store.listConversationUpgrades(id).find(upgrade => upgrade.id === upgradeId)).toMatchObject({
      status: 'failed', errorCode: 'CHAT_UPGRADE_EXECUTION_FAILED', execution: form,
    });
    expect(h.store.listMessages(id).map(message => [message.id, message.content])).toEqual(beforeMessages);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'meeting')).toHaveLength(1);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'decision')).toHaveLength(1);

    const confirmRetry = await h.instance.inject({
      method: 'POST', url: `/api/v1/chat/conversations/${id}/upgrades/${upgradeId}/confirm`, headers, payload: form,
    });
    expect(confirmRetry.statusCode).toBe(201);
    const retryBody = confirmRetry.json() as { upgrade: { status: string; targetObjectId: string }; task: { id: string; status: string } };
    expect(retryBody).toMatchObject({
      upgrade: { status: 'completed', targetObjectId: retryBody.task.id }, task: { status: 'pending' },
    });
    expect(h.org.listTasks()).toHaveLength(1);
    expect(h.store.listConversationLinks(id).filter(link => link.kind === 'org_task' && link.role === 'context'))
      .toEqual([expect.objectContaining({ objectId: retryBody.task.id })]);
    expect(h.store.listMessages(id).map(message => [message.id, message.content])).toEqual(beforeMessages);

    const detailRes = await h.instance.inject({
      method: 'GET', url: `/api/v1/chat/conversations/${id}`, headers: { cookie: h.ownerCookie },
    });
    expect(detailRes.statusCode).toBe(200);
    const detail = detailRes.json() as {
      conversation: { links: Array<{ kind: string; objectId: string; role: string }> };
      upgrades: Array<{ status: string; targetObjectId?: string }>;
    };
    expect(detail.conversation.links).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'meeting', objectId: meetingRetryBody.meeting.id, role: 'context' }),
      expect.objectContaining({ kind: 'decision', objectId: decisionRetryBody.decision.id, role: 'context' }),
      expect.objectContaining({ kind: 'org_task', objectId: retryBody.task.id, role: 'context' }),
    ]));
    expect(detail.upgrades).toHaveLength(3);
    expect(detail.upgrades.every(upgrade => upgrade.status === 'completed' && !!upgrade.targetObjectId)).toBe(true);
  });

});
