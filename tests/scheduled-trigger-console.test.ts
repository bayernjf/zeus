import { SCHEDULED_PAGE_HTML } from '../src/http/scheduled-page.js';
import { describe, expect, it } from 'vitest';

/**
 * Guards for the scheduled console's trigger model v2 controls.
 *
 * The console is one inline script: these assertions pin the contract the
 * server expects (which fields are posted, which labels are shown) so a page
 * edit cannot quietly drop the event trigger on the floor.
 */
const PAGE = SCHEDULED_PAGE_HTML;

describe('scheduled console trigger controls', () => {
  it('offers all three trigger kinds and a picker for the events', () => {
    expect(PAGE).toContain('id="e-trigger"');
    expect(PAGE).toContain('<option value="schedule"');
    expect(PAGE).toContain('<option value="event"');
    expect(PAGE).toContain('<option value="webhook"');
    expect(PAGE).toContain('id="e-event-field"');
    expect(PAGE).toContain('id="e-event"');
    expect(PAGE).toContain('id="e-webhook-field"');
    expect(PAGE).toContain('id="e-webhook-url"');
  });

  it('hides the clock fields unless the prompt runs on a schedule', () => {
    expect(PAGE).toContain("if (when) when.hidden = kind !== 'schedule';");
    expect(PAGE).toContain("if (eventField) eventField.hidden = kind !== 'event';");
    expect(PAGE).toContain("if (webhookField) webhookField.hidden = kind !== 'webhook';");
    // The clock fields live in one wrapper the toggle can hide as a whole.
    expect(PAGE).toContain('id="e-when"');
  });

  it('shows the fixed webhook URL only after the prompt exists', () => {
    expect(PAGE).toContain("location.origin + '/api/v1/scheduled-webhooks/' + encodeURIComponent(prompt.id)");
    expect(PAGE).toContain("T('保存后生成', 'Generated after saving')");
    expect(PAGE).toContain('X-Zeus-Scheduled-Webhook-Token');
    expect(PAGE).toContain('Idempotency-Key');
  });

  it('posts the trigger kind and the event name', () => {
    expect(PAGE).toContain('triggerKind: kind,');
    expect(PAGE).toContain("eventName: kind === 'event' ? document.getElementById('e-event').value : null,");
    expect(PAGE).toContain("triggerValue === 'webhook'");
  });

  it('labels an event or webhook prompt in the list and in the run history', () => {
    expect(PAGE).toContain("if (p.triggerKind === 'event') return T('事件 · ', 'Event · ') + eventLabel(p.eventName);");
    expect(PAGE).toContain("if (p.triggerKind === 'webhook') return T('Webhook', 'Webhook');");
    expect(PAGE).toContain("run.trigger === 'event' ? T('事件', 'Event')");
    expect(PAGE).toContain("run.trigger === 'webhook' ? T('Webhook', 'Webhook')");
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
    expect(PAGE).toContain("state.prompts.some(function (p) { return !!p.runningSince || Number(p.pendingDeliveries || 0) > 0; })");
    expect(PAGE).toContain('}, 3000);');
    expect(PAGE).toContain('clearTimeout(runningPoll);');
    expect(PAGE).toContain('syncRunningPoll();');
  });
});

describe('scheduled console event delivery queue (6.4)', () => {
  it('renders the delivery snapshot riding the run history response', () => {
    expect(PAGE).toContain('function renderDeliveries(host, deliveries, timezone, pending)');
    expect(PAGE).toContain("var deliveries = /** @type {ScheduledDelivery[]} */ ((body && body.deliveries) || []);");
    expect(PAGE).toContain('renderDeliveries(host, deliveries, prompt.timezone, Number((body && body.pendingDeliveries) || 0));');
    expect(PAGE).toContain("tag.className = 'tag d-' + delivery.status;");
    // The page renders the server view as-is (label + summary), not a second shape.
    expect(PAGE).toContain("eventLabel(delivery.eventName) + (delivery.summary ? ' · ' + delivery.summary : '')");
  });

  it('labels every delivery status', () => {
    for (const status of ['queued', 'running', 'done', 'failed', 'dropped', 'cancelled']) {
      expect(PAGE).toContain(`if (status === '${status}') return T(`);
    }
  });

  it('shows the throttle instant for queued rows and the error for dropped ones', () => {
    expect(PAGE).toContain("if (delivery.status === 'queued' && delivery.notBefore) {");
    expect(PAGE).toContain('delivery.lastError');
    expect(PAGE).toContain("T('事件投递', 'Event deliveries')");
    expect(PAGE).toContain("T('已丢弃', 'Dropped')");
  });
});

describe('scheduled console delivery cancel controls (6.5)', () => {
  it('renders a cancel button on queued rows and a bulk cancel in the header', () => {
    expect(PAGE).toContain("cancel.setAttribute('data-cancel-delivery', delivery.id);");
    expect(PAGE).toContain("if (delivery.status === 'queued') {");
    expect(PAGE).toContain("cancelAll.setAttribute('data-cancel-all', '1');");
    expect(PAGE).toContain("T('取消全部排队', 'Cancel all queued')");
    expect(PAGE).toContain("T('取消', 'Cancel')");
    expect(PAGE).toContain("if (status === 'cancelled') return T('已取消', 'Cancelled');");
  });

  it('posts to the two cancel routes and reloads the drawer from run history', () => {
    expect(PAGE).toContain("function cancelDelivery(promptId, deliveryId)");
    expect(PAGE).toContain(
      "api('/api/v1/scheduled-prompts/' + encodeURIComponent(promptId) + '/deliveries/' + encodeURIComponent(deliveryId) + '/cancel', { method: 'POST', body: {} })",
    );
    expect(PAGE).toContain("function cancelQueuedDeliveries(promptId)");
    expect(PAGE).toContain(
      "api('/api/v1/scheduled-prompts/' + encodeURIComponent(promptId) + '/deliveries/cancel', { method: 'POST', body: {} })",
    );
    // The drawer refresh path is shared with openHistory instead of a second fetch shape.
    expect(PAGE).toContain('function loadHistory(id)');
    expect(PAGE).toContain('loadHistory(id);');
    expect(PAGE).toContain('return loadHistory(promptId);');
    expect(PAGE).toContain("var cancelAll = eventTarget.getAttribute('data-cancel-all');");
    expect(PAGE).toContain("var cancelId = eventTarget.getAttribute('data-cancel-delivery');");
  });
});

describe('scheduled console list pending-deliveries badge (6.6)', () => {
  it('shows a pending badge on a row whose deliveries are still queued or running', () => {
    expect(PAGE).toContain("((p.pendingDeliveries || 0) > 0 ? '<span class=\"badge pending\"");
    expect(PAGE).toContain("T('待投递 ', 'Pending ') + p.pendingDeliveries");
    expect(PAGE).toContain('.badge.pending {');
  });
});

describe('scheduled console monthly schedule controls (6.7)', () => {
  it('offers a monthly mode with a day-of-month picker next to the weekday chips', () => {
    expect(PAGE).toContain('id="e-monthly"');
    expect(PAGE).toContain('data-en="Monthly"');
    expect(PAGE).toContain('id="e-dom-field"');
    expect(PAGE).toContain('id="e-dom"');
    expect(PAGE).toContain('<option value="31">31</option>');
    expect(PAGE).toContain('#e-dom-field[hidden]');
  });

  it('labels a monthly row and keeps the picker in step with the mode', () => {
    expect(PAGE).toContain("if (p.dayOfMonth) {");
    expect(PAGE).toContain("base = T('每月 ', 'Monthly ') + p.dayOfMonth + T(' 号 ', ' ') + hh + ':' + mm;");
    expect(PAGE).toContain('domField.hidden = !state.monthly;');
    expect(PAGE).toContain("document.getElementById('e-monthly').addEventListener('click', function () {");
    expect(PAGE).toContain('state.monthly = true; state.daily = false; state.interval = false; state.cron = false; state.days = []; syncDayButtons();');
  });

  it('posts dayOfMonth only in monthly mode and never together with weekdays', () => {
    expect(PAGE).toContain('dayOfMonth: state.monthly ? domValue : null,');
    expect(PAGE).toContain('weekdays: state.daily || state.monthly || state.interval || state.cron ? [] : state.days.slice(),');
    expect(PAGE).toContain("if (kind === 'schedule' && !state.daily && !state.monthly && !state.interval && !state.cron && !body.weekdays.length)");
  });

  it('fills the monthly controls from the one-sentence parser', () => {
    expect(PAGE).toContain('state.monthly = !state.interval && !!parsed.dayOfMonth;');
    expect(PAGE).toContain("document.getElementById('e-dom').value = String(parsed.dayOfMonth);");
    expect(PAGE).toContain("T('每月 ', 'Monthly ') + parsed.dayOfMonth + T(' 号', '')");
  });
});

describe('scheduled console interval schedule controls (6.8)', () => {
  it('offers an interval mode with a cadence picker and hides the clock in that mode', () => {
    expect(PAGE).toContain('id="e-interval"');
    expect(PAGE).toContain('id="e-interval-field"');
    expect(PAGE).toContain('id="e-interval-minutes"');
    expect(PAGE).toContain('id="e-time-field"');
    expect(PAGE).toContain('#e-interval-field[hidden]');
    expect(PAGE).toContain('timeField.hidden = state.interval || state.cron;');
  });

  it('labels an interval row in words and posts intervalMinutes instead of weekdays', () => {
    expect(PAGE).toContain('if (p.intervalMinutes) return intervalLabel(p.intervalMinutes);');
    expect(PAGE).toContain('intervalMinutes: state.interval ? intervalValue : null,');
    expect(PAGE).toContain("document.getElementById('e-interval').addEventListener('click', function () {");
    expect(PAGE).toContain('state.interval = true; state.daily = false; state.monthly = false; state.cron = false; state.days = []; syncDayButtons();');
  });

  it('fills the interval controls from the one-sentence parser', () => {
    expect(PAGE).toContain('state.interval = !!parsed.intervalMinutes;');
    expect(PAGE).toContain('ensureIntervalOption(intervalPick, parsed.intervalMinutes);');
    expect(PAGE).toContain('intervalLabel(parsed.intervalMinutes)');
  });
});

describe('scheduled console cron controls (6.9)', () => {
  it('offers a cron mode with a text input and hides the clock in that mode', () => {
    expect(PAGE).toContain('id="e-cron"');
    expect(PAGE).toContain('id="e-cron-field"');
    expect(PAGE).toContain('id="e-cron-expr"');
    expect(PAGE).toContain('#e-cron-field[hidden]');
    expect(PAGE).toContain('cronField.hidden = !state.cron;');
    expect(PAGE).toContain('placeholder="0 9 * * 1-5"');
  });

  it('labels a cron row and posts cronExpression instead of the day rules', () => {
    expect(PAGE).toContain("if (p.cronExpression) return 'Cron ' + p.cronExpression;");
    expect(PAGE).toContain('cronExpression: state.cron ? cronValue : null,');
    expect(PAGE).toContain("document.getElementById('e-cron').addEventListener('click', function () {");
    expect(PAGE).toContain('state.cron = true; state.daily = false; state.monthly = false; state.interval = false; state.days = []; syncDayButtons();');
    expect(PAGE).toContain("if (kind === 'schedule' && state.cron && !cronValue)");
  });
});

describe('scheduler boundary note (6.14)', () => {
  it('the /scheduled lede says the goal scheduler is a separate, API-only system', () => {
    expect(PAGE).toContain('goal scheduler');
    expect(PAGE).toContain('API-only, no console; org tasks that go through dispatch and review gates');
    expect(PAGE).toContain('两者互不相通');
    // The page must not name the goal route itself: operator-surface-coverage
    // reads any /api/v1/org/goals literal here as "the console drives it".
    expect(PAGE).not.toContain('/api/v1/org/goals');
  });
});
