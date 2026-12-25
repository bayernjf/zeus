/**
 * The trigger model for scheduled prompts (v2).
 *
 * A scheduled prompt is "a sentence + a runtime". v1 only knew one trigger: the
 * local wall clock. v2 adds a domain event, and the inbound webhook face adds a
 * third: an external caller with a token and an Idempotency-Key.
 *
 * The event names live in a closed registry on purpose: an event name reaches
 * the database and the HTTP contract, so renaming one later rewrites history.
 * Adding an event means adding a registry entry (and a test), never a
 * free-form string.
 *
 * Design: docs/design-scheduled-triggers.md
 */

/** What wakes a prompt up. */
export const SCHEDULED_TRIGGER_KINDS = ['schedule', 'event', 'webhook'] as const;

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
  'board.task.started': {
    name: 'board.task.started',
    label: '卡片开始执行',
    description: '看板上的卡片进入「进行中」列时触发一次（6.3 / P4-36）。',
  },
  'board.task.blocked': {
    name: 'board.task.blocked',
    label: '卡片进入阻塞',
    description: '看板上的卡片进入「阻塞」列时触发一次，含组织任务执行失败映射为阻塞（6.3 / P4-36）。',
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

/** `schedule` (default), `event` or `webhook`; anything else is a validation error. */
export function normalizeTriggerKind(value: unknown): ScheduledTriggerKind {
  if (value === undefined || value === null || value === '') return 'schedule';
  if (value === 'schedule' || value === 'event' || value === 'webhook') return value;
  throw new Error('triggerKind must be "schedule", "event" or "webhook"');
}

/**
 * Event name for an event trigger.
 *
 * A schedule or webhook prompt must not carry one (its trigger is the time or
 * the request; an event name would sit in the row unread and mislead whoever
 * reads it later), and an event prompt must carry a name from the registry.
 */
export function normalizeEventName(
  value: unknown,
  kind: ScheduledTriggerKind,
): string | undefined {
  if (kind !== 'event') {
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


/** Maximum idempotency key length accepted from the X-Idempotency-Key header. */
export const SCHEDULED_WEBHOOK_KEY_MAX_CHARS = 200;
export const SCHEDULED_WEBHOOK_SUMMARY_MAX_CHARS = 500;
export const SCHEDULED_WEBHOOK_DETAILS_MAX_KEYS = 20;
export const SCHEDULED_WEBHOOK_DETAIL_KEY_MAX_CHARS = 64;
export const SCHEDULED_WEBHOOK_DETAIL_VALUE_MAX_CHARS = 500;

/** Optional body accepted by the inbound webhook face. */
export interface ScheduledWebhookPayload {
  summary?: string | undefined;
  details?: Record<string, string> | undefined;
}

/** One inbound webhook occurrence; `trigger` distinguishes it from ScheduledEvent. */
export interface ScheduledWebhookContext {
  trigger: 'webhook';
  key: string;
  /** ISO instant of the occurrence. */
  at: string;
  summary?: string | undefined;
  details?: Record<string, string> | undefined;
}

export type ScheduledTriggerContext = ScheduledEvent | ScheduledWebhookContext;

export function isScheduledWebhookContext(
  context: ScheduledTriggerContext,
): context is ScheduledWebhookContext {
  return 'trigger' in context && context.trigger === 'webhook';
}

/** Dedupe key for one webhook occurrence inside a prompt's run history. */
export function webhookWindowKey(key: string): string {
  return `webhook:${key}`;
}

/**
 * Idempotency-Key is mandatory and opaque: the caller owns it, case matters,
 * and the server never invents one. It must be 1..200 printable ASCII chars.
 */
export function normalizeWebhookIdempotencyKey(value: unknown): string {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') throw new Error('Idempotency-Key is required');
  const key = raw.trim();
  if (!key) throw new Error('Idempotency-Key is required');
  if (key.length > SCHEDULED_WEBHOOK_KEY_MAX_CHARS) {
    throw new Error(`Idempotency-Key must be at most ${SCHEDULED_WEBHOOK_KEY_MAX_CHARS} characters`);
  }
  if (!/^[\x21-\x7E]+$/.test(key)) {
    throw new Error('Idempotency-Key must contain only printable ASCII characters');
  }
  return key;
}

/**
 * Optional webhook payload. Unknown fields and nesting are refused rather than
 * silently dropped: the caller must not believe it can override prompt/runtime/
 * assignee/org/repo through this body.
 */
export function normalizeWebhookPayload(value: unknown): ScheduledWebhookPayload {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('request body must be a JSON object');
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== 'summary' && key !== 'details') throw new Error(`unknown field: ${key}`);
  }

  let summary: string | undefined;
  if (record.summary !== undefined && record.summary !== null) {
    if (typeof record.summary !== 'string') throw new Error('summary must be a string');
    const text = record.summary.trim();
    if (/[\r\n]/.test(text)) throw new Error('summary must be a single line');
    if (text.length > SCHEDULED_WEBHOOK_SUMMARY_MAX_CHARS) {
      throw new Error(`summary must be at most ${SCHEDULED_WEBHOOK_SUMMARY_MAX_CHARS} characters`);
    }
    if (text) summary = text;
  }

  let details: Record<string, string> | undefined;
  if (record.details !== undefined && record.details !== null) {
    if (typeof record.details !== 'object' || Array.isArray(record.details)) {
      throw new Error('details must be a flat object of strings');
    }
    const entries = Object.entries(record.details as Record<string, unknown>);
    if (entries.length > SCHEDULED_WEBHOOK_DETAILS_MAX_KEYS) {
      throw new Error(`details must have at most ${SCHEDULED_WEBHOOK_DETAILS_MAX_KEYS} keys`);
    }
    const normalized: Record<string, string> = {};
    for (const [key, item] of entries) {
      if (!key || key.length > SCHEDULED_WEBHOOK_DETAIL_KEY_MAX_CHARS || !/^[\x21-\x7E]+$/.test(key)) {
        throw new Error('details keys must be 1..64 printable ASCII characters');
      }
      if (typeof item !== 'string') throw new Error('details values must be strings');
      const text = item.trim();
      if (/[\r\n]/.test(text)) throw new Error('details values must be single lines');
      if (text.length > SCHEDULED_WEBHOOK_DETAIL_VALUE_MAX_CHARS) {
        throw new Error(`details values must be at most ${SCHEDULED_WEBHOOK_DETAIL_VALUE_MAX_CHARS} characters`);
      }
      if (text) normalized[key] = text;
    }
    if (Object.keys(normalized).length > 0) details = normalized;
  }

  return {
    ...(summary !== undefined ? { summary } : {}),
    ...(details !== undefined ? { details } : {}),
  };
}

/**
 * Instruction handed to the runtime for a webhook occurrence. Kept separate
 * from composeEventInstruction so the closed event wording never leaks into
 * the webhook face (they are distinct trigger kinds).
 */
export function composeWebhookInstruction(prompt: string, context: ScheduledWebhookContext): string {
  const lines: string[] = [];
  const body = String(prompt ?? '').trim();
  if (body) lines.push(body);
  lines.push('');
  lines.push('---');
  lines.push('触发 / trigger: webhook');
  lines.push(`请求 / request: ${context.key}`);
  if (context.summary) lines.push(`摘要 / summary: ${context.summary}`);
  for (const [key, value] of Object.entries(context.details ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    lines.push(`${key}: ${value}`);
  }
  return lines.join('\n');
}
