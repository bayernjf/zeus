/**
 * The trigger model for scheduled prompts (v2).
 *
 * A scheduled prompt is "a sentence + a runtime". v1 only knew one trigger: the
 * local wall clock. v2 adds a second one — a domain event — so a prompt can be
 * woken by "a card entered review" instead of only by "it is 20:00".
 *
 * The event names live in a closed registry on purpose: an event name reaches
 * the database and the HTTP contract, so renaming one later rewrites history.
 * Adding an event means adding a registry entry (and a test), never a
 * free-form string.
 *
 * Design: docs/design-scheduled-triggers.md
 */

/** What wakes a prompt up. */
export const SCHEDULED_TRIGGER_KINDS = ['schedule', 'event'] as const;

export type ScheduledTriggerKind = (typeof SCHEDULED_TRIGGER_KINDS)[number];

/**
 * The closed event catalog. Every entry needs a stable name, an operator
 * label and a sentence explaining when it fires.
 */
export const SCHEDULED_EVENTS = {
  'board.task.review': {
    name: 'board.task.review',
    label: '卡片进入待评审',
    description: '看板上的卡片进入「待评审」列时触发一次。',
  },
  'board.task.done': {
    name: 'board.task.done',
    label: '卡片完成',
    description: '看板上的卡片进入「完成」列时触发一次。',
  },
} as const;

export type ScheduledEventName = keyof typeof SCHEDULED_EVENTS;

export function isScheduledEventName(value: string): value is ScheduledEventName {
  return Object.prototype.hasOwnProperty.call(SCHEDULED_EVENTS, value);
}

/** Registry entry for an event name; undefined when the name is unknown. */
export function scheduledEventDefinition(name: string): (typeof SCHEDULED_EVENTS)[ScheduledEventName] | undefined {
  return isScheduledEventName(name) ? SCHEDULED_EVENTS[name] : undefined;
}

/**
 * One occurrence of a domain event.
 *
 * `id` must identify the *occurrence*, not the thing it happened to: the same
 * card entering review twice is two events, and the second one has to carry a
 * different id or the dedupe key would swallow it.
 */
export interface ScheduledEvent {
  name: string;
  id: string;
  /** ISO instant of the occurrence. */
  at: string;
  /** One-line human summary; it goes into the instruction context block. */
  summary: string;
  /** Organization the event happened in; prompts only answer their own org. */
  organizationId?: string | undefined;
  /** Structured fields the source knows about. */
  details?: Record<string, string> | undefined;
}

/** Dedupe key: the same occurrence delivered twice must carry the same key. */
export function eventKey(event: Pick<ScheduledEvent, 'name' | 'id'>): string {
  return `${event.name}:${event.id}`;
}

/** `schedule` (default) or `event`; anything else is a validation error. */
export function normalizeTriggerKind(value: unknown): ScheduledTriggerKind {
  if (value === undefined || value === null || value === '') return 'schedule';
  if (value === 'schedule' || value === 'event') return value;
  throw new Error('triggerKind must be "schedule" or "event"');
}

/**
 * Event name for an event trigger.
 *
 * A schedule prompt must not carry one (the time is the trigger; an event name
 * would sit in the row unread and mislead whoever reads it later), and an event
 * prompt must carry a name from the registry.
 */
export function normalizeEventName(
  value: unknown,
  kind: ScheduledTriggerKind,
): string | undefined {
  if (kind === 'schedule') {
    if (value === undefined || value === null || value === '') return undefined;
    throw new Error('eventName is only valid for event triggers');
  }
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw new Error('eventName is required for event triggers');
  if (!isScheduledEventName(name)) {
    throw new Error(`unknown scheduled event: ${name}`);
  }
  return name;
}

/**
 * Instruction handed to the runtime: the operator's sentence plus the event
 * that woke it up.
 *
 * Pure on purpose — the wiring between "an event arrived" and "the runtime saw
 * it" is a string, so a test can pin it without spawning a runtime.
 */
export function composeEventInstruction(prompt: string, event: ScheduledEvent): string {
  const lines: string[] = [];
  const body = String(prompt ?? '').trim();
  if (body) lines.push(body);
  lines.push('');
  lines.push('---');
  lines.push(`事件 / event: ${event.name}`);
  if (event.summary) lines.push(`摘要 / summary: ${event.summary}`);
  for (const [key, value] of Object.entries(event.details ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    lines.push(`${key}: ${value}`);
  }
  return lines.join('\n');
}
