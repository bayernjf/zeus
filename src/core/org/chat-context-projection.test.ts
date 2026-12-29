import { describe, expect, it } from 'vitest';
import type { ChatMessage } from './chat-store.js';
import {
  buildTaskGroupContextProjection,
  CHAT_PROJECTION_MAX_CHARS,
  CHAT_PROJECTION_WINDOW_LIMIT,
  type ChatContextProjectionInput,
} from './chat-context-projection.js';

const NOW = '2026-12-29T10:00:00.000Z';

function msg(id: string, overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id,
    conversationId: 'conv-task',
    role: 'user',
    seq: 1,
    senderKind: 'human',
    senderEmployeeId: 'human-a',
    content: id,
    createdAt: NOW,
    ...overrides,
  };
}

function baseInput(overrides: Partial<ChatContextProjectionInput> = {}): ChatContextProjectionInput {
  return {
    conversation: { id: 'conv-task', kind: 'task_group' },
    targetEmployeeId: 'agent-1',
    triggerMessageId: 'm-trigger',
    anchor: {
      kind: 'board_card',
      objectId: 'b-001',
      title: '实现任务群上下文投影',
      status: 'in_progress',
      organizationId: 'org-1',
      description: '任务群只允许投影上下文',
      acceptance: '相同输入得到相同投影',
      constraints: '不得读取其他会话',
    },
    participants: [
      { employeeId: 'human-a', name: '张三', staffId: 'tst1', type: 'human', role: 'owner' },
      { employeeId: 'agent-1', name: 'Agent One', staffId: 'tst2', type: 'agent', role: 'agent', policy: 'mention' },
      { employeeId: 'agent-2', name: 'Agent Two', staffId: 'tst3', type: 'agent', role: 'agent', policy: 'manual' },
    ],
    workspace: {
      kind: 'private',
      label: '任务群临时工作区',
      permissionMode: 'ask',
      allowedTools: ['read_file'],
      blockedTools: ['shell'],
    },
    messages: [],
    ...overrides,
  };
}

function seqMessages(...messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message, index) => ({ ...message, seq: index + 1 }));
}

describe('CHAT-TG-05 task-group context projection', () => {
  it('is deterministic and includes anchor, participants, reply chain, mentions, and the human window', () => {
    const mention = msg('m-mention', { content: '@agent-1 请保留证据：日志片段 A', mentionEmployeeIds: ['agent-1'] });
    const oldHuman = msg('m-old', { content: '很久以前的普通消息，不应进入窗口' });
    const self = msg('m-self', { role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-1', status: 'complete', content: 'agent-1 之前的回答' });
    const windowHuman = msg('m-window', { content: '普通窗口内消息' });
    const other = msg('m-other', { role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-2', status: 'complete', content: 'agent-2 已发布的结论' });
    const reply = msg('m-reply', { content: '人类回复 agent-2 的结论', replyToMessageId: 'm-other' });
    const trigger = msg('m-trigger', { content: '当前触发：请按回复继续', replyToMessageId: 'm-reply' });
    const input = baseInput({
      messages: seqMessages(mention, oldHuman, self, windowHuman, other, reply, trigger),
    });

    const projection = buildTaskGroupContextProjection(input);
    const second = buildTaskGroupContextProjection(input);

    expect(second).toEqual(projection);
    expect(projection.projectionVersion).toBe('chat-context-projection-v1');
    expect(projection.text).toContain('实现任务群上下文投影');
    expect(projection.text).toContain('相同输入得到相同投影');
    expect(projection.text).toContain('不得读取其他会话');
    expect(projection.text).toContain('Agent One');
    expect(projection.text).toContain('tst2');
    expect(projection.text).not.toContain('contact');
    expect(projection.text).not.toContain('m-old');
    expect(projection.text).not.toContain('m-self');
    expect(projection.text).toContain('m-mention');
    expect(projection.text).toContain('m-window');
    expect(projection.text).toContain('m-other');
    expect(projection.text).toContain('m-reply');
    expect(projection.text).toContain('m-trigger');

    expect(projection.manifest.includedMessageIds).toEqual([
      'm-mention', 'm-window', 'm-other', 'm-reply', 'm-trigger',
    ]);
    const byId = new Map(projection.manifest.included
      .filter((item): item is Extract<typeof item, { kind: 'message' }> => item.kind === 'message')
      .map(item => [item.messageId, item]));
    expect(byId.get('m-mention')?.source).toBe('mention');
    expect(byId.get('m-window')?.source).toBe('human_window');
    expect(byId.get('m-other')?.source).toBe('reply_chain');
    expect(byId.get('m-reply')?.source).toBe('reply_chain');
    expect(byId.get('m-trigger')?.source).toBe('trigger');
    expect(projection.manifest.included).toContainEqual({ kind: 'task_anchor', ref: 'task:board_card:b-001' });
    expect(projection.manifest.included).toContainEqual({ kind: 'participant', ref: 'employee:agent-1' });
    expect(projection.manifest.excluded).toContainEqual({ reason: 'pre_watermark', messageId: 'm-old' });
    expect(projection.manifest.excluded).toContainEqual({ reason: 'pre_watermark', messageId: 'm-self' });
    expect(projection.manifest.watermark.includedMessageCount).toBe(5);
    expect(projection.manifest.watermark.usedChars).toBeLessThanOrEqual(CHAT_PROJECTION_MAX_CHARS);
  });

  it('excludes Human DM, other conversations, system events and unpublished agent reasoning', () => {
    const human = msg('m-human', { content: '本会话唯一人类消息' });
    const dm = msg('m-dm', { conversationId: 'conv-dm', content: 'Human DM 私密内容' });
    const otherConv = msg('m-other-conv', { conversationId: 'conv-other', content: '其他会话内容' });
    const system = msg('m-system', { role: 'system', senderKind: 'system', content: '系统事件不应作为正文' });
    const streamingOther = msg('m-stream', {
      role: 'agent', senderKind: 'agent', senderEmployeeId: 'agent-2', status: 'streaming',
      content: '其他 agent 正在思考的推理内容',
    });
    const trigger = msg('m-trigger', { content: '触发问题' });
    const input = baseInput({
      messages: seqMessages(dm, otherConv, human, system, streamingOther, trigger),
    });

    const projection = buildTaskGroupContextProjection(input);
    expect(projection.manifest.includedMessageIds).toEqual(['m-human', 'm-trigger']);
    expect(projection.text).not.toContain('Human DM 私密内容');
    expect(projection.text).not.toContain('其他会话内容');
    expect(projection.text).not.toContain('系统事件不应作为正文');
    expect(projection.text).not.toContain('其他 agent 正在思考');
    expect(projection.manifest.excluded).toEqual(expect.arrayContaining([
      { reason: 'other_conversation', messageId: 'm-dm' },
      { reason: 'other_conversation', messageId: 'm-other-conv' },
      { reason: 'system_event', messageId: 'm-system' },
      { reason: 'agent_reasoning', messageId: 'm-stream' },
    ]));

    const dmProjection = buildTaskGroupContextProjection(baseInput({
      conversation: { id: 'conv-dm', kind: 'human_dm' },
      triggerMessageId: undefined,
      anchor: undefined,
      messages: [dm],
    }));
    expect(dmProjection.manifest.includedMessageIds).toEqual([]);
    expect(dmProjection.manifest.excluded).toContainEqual({
      reason: 'conversation_not_task_group', messageId: 'm-dm',
    });
    expect(dmProjection.text).not.toContain('Human DM 私密内容');
  });

  it('caps the human window at 30 and emits a source-range summary for older rows', () => {
    const humanMessages = Array.from({ length: 35 }, (_, index) =>
      msg(`m-${String(index).padStart(2, '0')}`, { content: `窗口消息 ${index}` }));
    const trigger = humanMessages[34]!;
    const projection = buildTaskGroupContextProjection(baseInput({
      triggerMessageId: trigger.id,
      messages: seqMessages(...humanMessages),
    }));

    expect(projection.manifest.watermark.maxWindowMessages).toBe(CHAT_PROJECTION_WINDOW_LIMIT);
    expect(projection.manifest.watermark.windowHumanCount).toBe(35);
    expect(projection.manifest.watermark.summaryCount).toBe(5);
    expect(projection.manifest.summary).toEqual({
      fromMessageId: 'm-00',
      toMessageId: 'm-04',
      count: 5,
    });
    expect(projection.manifest.includedMessageIds).toHaveLength(30);
    expect(projection.manifest.includedMessageIds).not.toContain('m-00');
    expect(projection.manifest.includedMessageIds).toContain('m-05');
    expect(projection.manifest.included).toContainEqual({
      kind: 'summary', ref: 'summary:m-00..m-04',
    });
    expect(projection.manifest.excluded).toContainEqual({ reason: 'window_overflow', messageId: 'm-00' });
    expect(projection.text).toContain('m-00..m-04');
    expect(projection.text).not.toContain('窗口消息 0');
  });

  it('trims lower-priority messages under a tight character budget and records the watermark', () => {
    const messages = Array.from({ length: 6 }, (_, index) =>
      msg(`m-${index}`, { content: `消息 ${index} ${'x'.repeat(600)}` }));
    const trigger = messages[5]!;
    const projection = buildTaskGroupContextProjection(baseInput({
      triggerMessageId: trigger.id,
      messages: seqMessages(...messages),
      maxChars: 700,
    }));

    expect(projection.manifest.watermark.maxChars).toBe(700);
    expect(projection.manifest.watermark.usedChars).toBeLessThanOrEqual(700);
    expect(projection.manifest.watermark.truncated).toBe(true);
    expect(projection.manifest.watermark.budgetExceeded).toBe(true);
    expect(projection.manifest.watermark.droppedMessages).toBeGreaterThan(0);
    expect(projection.manifest.excluded.some(entry => entry.reason === 'budget_exceeded')).toBe(true);
    expect(projection.manifest.includedMessageIds).toContain('m-5');
    expect(projection.text).not.toContain('m-0]');
  });

  it('redacts secret-like surfaces and keeps every included item traceable', () => {
    const secret = 'sk-abcdefghijklmnopqrstuvwxyz012345';
    const human = msg('m-secret', { content: `请处理 ${secret} 并参考 m-ref` });
    const trigger = msg('m-trigger', { content: '按上面的 key 处理', replyToMessageId: 'm-secret' });
    const projection = buildTaskGroupContextProjection(baseInput({
      messages: seqMessages(human, trigger),
    }));

    expect(projection.text).not.toContain(secret);
    expect(projection.text).toContain('[REDACTED_KEY]');
    expect(projection.manifest.sensitiveHits).toBeGreaterThan(0);
    expect(projection.manifest.includedMessageIds).toEqual(['m-secret', 'm-trigger']);
    const refs = projection.manifest.included.map(item => item.ref);
    expect(refs).toContain('m-secret');
    expect(refs).toContain('m-trigger');
    expect(refs).toContain('task:board_card:b-001');
    expect(refs).toContain('employee:human-a');
    expect(projection.manifest.watermark.includedMessageCount).toBe(2);
    expect(projection.manifest.watermark.tokens).toBeGreaterThan(0);
  });
});