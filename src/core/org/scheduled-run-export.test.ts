import { describe, expect, it } from 'vitest';
import { contentDisposition, exportRunFilename, exportRunMarkdown } from './scheduled-run-export.js';
import type { ScheduledPrompt } from './scheduled-prompts.js';
import type { ScheduledPromptRun } from '../persistence/sqlite-scheduled-prompt-store.js';

const prompt: ScheduledPrompt = {
  id: 'sp-1',
  organizationId: 'org:tier0-daily',
  name: '每日职场英语单词',
  prompt: '列出十个单词和例句',
  assignee: '',
  triggerKind: 'schedule',
  hourLocal: 20,
  minuteLocal: 0,
  timezone: 'Asia/Shanghai',
  enabled: true,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
};

function run(patch: Partial<ScheduledPromptRun> = {}): ScheduledPromptRun {
  return {
    id: 'spr-1',
    promptId: 'sp-1',
    firedAt: '2026-12-15T12:00:00.000Z', // 20:00 Asia/Shanghai
    output: '| 单词 | 例句 |\n| --- | --- |\n| latency | p99 latency |',
    runtime: 'doubao',
    durationMs: 12_400,
    trigger: 'schedule',
    status: 'done',
    ...patch,
  };
}

describe('exportRunFilename', () => {
  it('keeps the prompt name and stamps the local clock', () => {
    expect(exportRunFilename(prompt, run())).toBe('每日职场英语单词-20261215-2000.md');
  });

  it('replaces path separators instead of writing into a directory', () => {
    const named = { ...prompt, name: '日报/周报: 2026\\Q4' };
    expect(exportRunFilename(named, run())).toBe('日报-周报- 2026-Q4-20261215-2000.md');
  });

  it('falls back to the id when the name is blank, and to run when the date is junk', () => {
    expect(exportRunFilename({ ...prompt, name: '' }, run())).toBe('sp-1-20261215-2000.md');
    expect(exportRunFilename(prompt, run({ firedAt: 'not-a-date' }))).toBe('每日职场英语单词-run.md');
  });

  it('honours an explicit zone override', () => {
    expect(exportRunFilename(prompt, run(), { timeZone: 'UTC' })).toBe('每日职场英语单词-20261215-1200.md');
  });
});

describe('exportRunMarkdown', () => {
  it('keeps the answer byte for byte and puts the metadata above the rule', () => {
    const md = exportRunMarkdown(prompt, run(), { now: new Date('2026-12-15T12:05:00.000Z') });
    expect(md).toContain('# 每日职场英语单词');
    expect(md).toContain('- 触发：定时');
    expect(md).toContain('- 运行时间：2026-12-15 20:00:00（Asia/Shanghai）');
    expect(md).toContain('- 运行时：doubao · 12 秒');
    expect(md).toContain('- 状态：成功');
    expect(md).toContain('| latency | p99 latency |');
    expect(md).toContain('导出时间：2026-12-15 20:05:00');
  });

  it('marks a manual run and a failure without leaving the body blank', () => {
    const md = exportRunMarkdown(prompt, run({ trigger: 'manual', error: '被限流（429/quota）', output: undefined }), {
      now: new Date('2026-12-15T12:05:00.000Z'),
    });
    expect(md).toContain('- 触发：手动');
    expect(md).toContain('- 状态：失败：被限流（429/quota）');
    expect(md).toContain('_这次没有产出文本。_');
  });

  it('says so when a successful run produced only whitespace', () => {
    const md = exportRunMarkdown(prompt, run({ output: '   \n' }));
    expect(md).toContain('- 状态：成功（没有产出文本）');
    expect(md).toContain('_这次没有产出文本。_');
  });
});

describe('contentDisposition', () => {
  it('carries a Chinese name in filename* and an ASCII-safe fallback', () => {
    const header = contentDisposition('每日职场英语单词-20261215-2000.md');
    expect(header).toContain('filename="________-20261215-2000.md"');
    expect(header).toContain(`filename*=UTF-8''${encodeURIComponent('每日职场英语单词-20261215-2000.md')}`);
  });
});