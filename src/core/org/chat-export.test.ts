import { describe, expect, it } from 'vitest';
import { exportChatFilename, exportChatMarkdown } from './chat-export.js';
import type { ChatMessage, Conversation } from './chat-store.js';

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'cv_1',
    employeeId: 'emp-1',
    runtimeId: 'doubao',
    title: '部署窗口/复盘',
    createdAt: '2026-12-26T08:00:00.000Z',
    updatedAt: '2026-12-26T08:05:00.000Z',
    ...overrides,
  };
}

function message(overrides: Partial<ChatMessage> & { id: string; role: ChatMessage['role']; content: string }): ChatMessage {
  return {
    conversationId: 'cv_1',
    createdAt: '2026-12-26T08:00:05.000Z',
    ...overrides,
  };
}

describe('chat export markdown (6.18)', () => {
  it('writes a header, chronological message sections with role-specific meta and keeps bodies untouched', () => {
    const md = exportChatMarkdown(conversation({ workspaceKind: 'repo', workspaceDir: '/tmp/repo' }), [
      message({ id: 'm1', role: 'user', content: '部署窗口定在周三晚上' }),
      message({
        id: 'm2',
        role: 'agent',
        content: '收到\n\n```sh\nnpm run deploy\n```',
        runtime: 'doubao',
        requestedRuntime: 'codebuddy',
        durationMs: 3200,
        status: 'complete',
        createdAt: '2026-12-26T08:00:08.000Z',
      }),
      message({ id: 'm3', role: 'system', content: '限流了', failureKind: 'rate_limit', createdAt: '2026-12-26T08:00:10.000Z' }),
    ], { employeeName: '小豆', timeZone: 'Asia/Shanghai', now: new Date('2026-12-26T08:10:00.000Z') });

    expect(md).toContain('# 部署窗口/复盘');
    expect(md).toContain('- 会话：cv_1');
    expect(md).toContain('- 员工：小豆（emp-1）');
    expect(md).toContain('- 运行时：doubao');
    expect(md).toContain('- 工作区：仓库 /tmp/repo');
    expect(md).toContain('- 消息数：3');
    expect(md).toContain('- 创建时间：2026-12-26 16:00:00（Asia/Shanghai）');
    expect(md).toContain('## 用户 · 2026-12-26 16:00:05');
    expect(md).toContain('## 助手（小豆） · 2026-12-26 16:00:08');
    expect(md).toContain('> 运行时 doubao（回退：请求 codebuddy） · 耗时 3 秒');
    expect(md).toContain('```sh\nnpm run deploy\n```');
    expect(md).toContain('## 系统 · 2026-12-26 16:00:10');
    expect(md).toContain('> 失败类型 rate_limit（限流）');
    expect(md).toContain('导出时间：2026-12-26 16:10:00');
    expect(md.indexOf('部署窗口定在周三晚上')).toBeLessThan(md.indexOf('npm run deploy'));
  });

  it('exports an empty conversation and falls back to an empty-body placeholder', () => {
    const empty = exportChatMarkdown(conversation({ title: '' }), [], {
      timeZone: 'Asia/Shanghai',
      now: new Date('2026-12-26T08:10:00.000Z'),
    });
    expect(empty).toContain('# 对话');
    expect(empty).toContain('- 工作区：私有临时目录');
    expect(empty).toContain('_这个会话还没有消息。_');

    const blank = exportChatMarkdown(conversation(), [message({ id: 'm1', role: 'user', content: '   \n' })], {
      timeZone: 'Asia/Shanghai',
    });
    expect(blank).toContain('_（空消息）_');
  });

  it('builds a filesystem-safe filename with a chronological stamp', () => {
    expect(exportChatFilename(conversation(), { timeZone: 'Asia/Shanghai' })).toBe('部署窗口-复盘-20261226-1600.md');
    expect(exportChatFilename(conversation({ title: '部署/复盘: v2' }), { timeZone: 'UTC' })).toBe('部署-复盘- v2-20261226-0800.md');
    expect(exportChatFilename(conversation({ title: '' }), { employeeName: '小豆', timeZone: 'Asia/Shanghai' })).toBe('小豆-20261226-1600.md');
    expect(exportChatFilename(conversation({ createdAt: 'not-a-date' }), { timeZone: 'UTC' })).toBe('部署窗口-复盘-chat.md');
  });
});