import { describe, expect, it } from 'vitest';
import { ScheduledFireGuard } from './scheduled-fire-guard.js';

describe('ScheduledFireGuard', () => {
  it('lets one fire take a prompt and refuses the second', () => {
    const guard = new ScheduledFireGuard();
    expect(guard.claim({ id: 'sp-1' })).toBe(true);
    expect(guard.claim({ id: 'sp-1' })).toBe(false);
    expect(guard.isBusy('sp-1')).toBe(true);
  });

  it('lets the prompt go again once the fire settled', () => {
    const guard = new ScheduledFireGuard();
    guard.claim({ id: 'sp-1' });
    guard.release('sp-1');
    expect(guard.isBusy('sp-1')).toBe(false);
    expect(guard.claim({ id: 'sp-1' })).toBe(true);
  });

  it('keeps prompts apart', () => {
    const guard = new ScheduledFireGuard();
    expect(guard.claim({ id: 'sp-1' })).toBe(true);
    expect(guard.claim({ id: 'sp-2' })).toBe(true);
  });

  it('refuses a prompt another process is running', () => {
    const guard = new ScheduledFireGuard();
    // The row says a fire started in another process: this one must not add
    // a second runtime to the same prompt.
    expect(guard.claim({ id: 'sp-1', runningSince: '2026-12-24T03:11:11.703Z' })).toBe(false);
    expect(guard.isBusy('sp-1')).toBe(false);
  });

  it('accepts a prompt whose fire already finished', () => {
    const guard = new ScheduledFireGuard();
    expect(guard.claim({ id: 'sp-1', runningSince: undefined })).toBe(true);
  });
});
