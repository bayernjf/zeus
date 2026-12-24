import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Guards for the scheduled console's trigger model v2 controls.
 *
 * The console is one inline script: these assertions pin the contract the
 * server expects (which fields are posted, which labels are shown) so a page
 * edit cannot quietly drop the event trigger on the floor.
 */
const PAGE = readFileSync('src/http/scheduled-page.ts', 'utf8');

describe('scheduled console trigger controls', () => {
  it('offers both trigger kinds and a picker for the events', () => {
    expect(PAGE).toContain('id="e-trigger"');
    expect(PAGE).toContain('<option value="schedule"');
    expect(PAGE).toContain('<option value="event"');
    expect(PAGE).toContain('id="e-event-field"');
    expect(PAGE).toContain('id="e-event"');
  });

  it('hides the clock fields when the prompt waits for an event', () => {
    expect(PAGE).toContain("if (when) when.hidden = kind === 'event';");
    expect(PAGE).toContain("if (eventField) eventField.hidden = kind !== 'event';");
    // The clock fields live in one wrapper the toggle can hide as a whole.
    expect(PAGE).toContain('id="e-when"');
  });

  it('posts the trigger kind and the event name', () => {
    expect(PAGE).toContain('triggerKind: kind,');
    expect(PAGE).toContain("eventName: kind === 'event' ? document.getElementById('e-event').value : null,");
  });

  it('labels an event prompt in the list and in the run history', () => {
    expect(PAGE).toContain("if (p.triggerKind === 'event') return T('事件 · ', 'Event · ') + eventLabel(p.eventName);");
    expect(PAGE).toContain("run.trigger === 'event' ? T('事件', 'Event')");
  });

  it('takes the event catalog from the server instead of hard-coding names', () => {
    expect(PAGE).toContain('if (body && body.events) state.events = body.events;');
    expect(PAGE).toContain('state.events.forEach(function (event) {');
    // The page must not name an event on its own: the catalog is the contract.
    expect(PAGE).not.toContain("'board.task.review'");
  });
});

describe('scheduled console run lifecycle', () => {
  it('says "running" on the row while a fire is in flight', () => {
    expect(PAGE).toContain("if (p.runningSince) {");
    expect(PAGE).toContain("T('运行中 · ', 'Running · ')");
  });

  it('marks a running run in the history and keeps it out of the "no output" branch', () => {
    expect(PAGE).toContain("if (run.status === 'running') {");
    expect(PAGE).toContain("if (!run.output && !run.error && run.status !== 'running') {");
  });

  it('explains a running run in the result pane and blocks its export', () => {
    expect(PAGE).toContain("document.getElementById('r-export').disabled = run.status === 'running';");
    expect(PAGE).toContain('This run is still working');
  });
});

describe('scheduled console polls while a run works', () => {
  it('reloads the list while a prompt is running and stops when none is', () => {
    expect(PAGE).toContain('function syncRunningPoll()');
    expect(PAGE).toContain("state.prompts.some(function (p) { return !!p.runningSince; })");
    expect(PAGE).toContain('}, 3000);');
    expect(PAGE).toContain('clearTimeout(runningPoll);');
    expect(PAGE).toContain('syncRunningPoll();');
  });
});
