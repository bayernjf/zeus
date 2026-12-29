/**
 * CHAT-TG-07: chat V2 observability snapshot.
 *
 * The metrics are a pure projection of the persisted chat store and identity
 * deliveries plus a bounded in-memory search-latency window. No new event log
 * or second accounting path is introduced: message/turn/delivery rows stay the
 * single source of truth, so a restart cannot make a counter disagree with
 * what an operator can read.
 */
import type { ChatStore } from './chat-store.js';
import type { ChatIdentityStore } from './chat-identity-store.js';

export interface ChatLatencySummary {
  count: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
}

/** Extra headroom for p95 so a single slow search is visible without caching the world. */
const SEARCH_WINDOW_MAX = 200;

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index]!;
}

export function summarizeChatLatency(samples: readonly number[]): ChatLatencySummary | null {
  const clean = samples.filter(value => Number.isFinite(value) && value >= 0).sort((a, b) => a - b);
  if (clean.length === 0) return null;
  const sum = clean.reduce((total, value) => total + value, 0);
  return {
    count: clean.length,
    avgMs: Math.round((sum / clean.length) * 100) / 100,
    p50Ms: percentile(clean, 50),
    p95Ms: percentile(clean, 95),
    maxMs: clean[clean.length - 1]!,
  };
}

/** Bounded in-memory latency window owned by one HTTP server instance. */
export class ChatLatencyRecorder {
  private readonly searchSamples: number[] = [];

  recordSearch(durationMs: number): void {
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    this.searchSamples.push(durationMs);
    if (this.searchSamples.length > SEARCH_WINDOW_MAX) this.searchSamples.shift();
  }

  searchSummary(): ChatLatencySummary | null {
    return summarizeChatLatency(this.searchSamples);
  }

  reset(): void {
    this.searchSamples.length = 0;
  }
}

export interface ChatMetricsSnapshot {
  generatedAt: string;
  humanMessages: {
    total: number;
    delivered: number;
    deliveryLatency: ChatLatencySummary | null;
  };
  inbox: {
    unreadTotal: number;
    principalsWithUnread: number;
  };
  queue: {
    running: number;
    queued: number;
    depth: number;
  };
  triggers: {
    manual: number;
    mention: number;
    reply: number;
    total: number;
  };
  turns: {
    total: number;
    completed: number;
    failed: number;
    cancelled: number;
    interrupted: number;
    failureRate: number | null;
  };
  search: ChatLatencySummary | null;
  /** M3 structured upgrades; pending/cancelled are excluded from the success-rate denominator. */
  upgrades: {
    enabled: boolean;
    total: number;
    completed: number;
    failed: number;
    cancelled: number;
    requested: number;
    successRate: number | null;
  };
}

export interface ChatMetricsInput {
  store: ChatStore;
  identity?: ChatIdentityStore | undefined;
  metrics?: ChatLatencyRecorder | undefined;
  now?: (() => Date) | undefined;
}

export function computeChatMetrics(input: ChatMetricsInput): ChatMetricsSnapshot {
  const { store, identity, metrics } = input;
  const conversations = store.listConversations();
  let humanTotal = 0;
  const turns = {
    total: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    interrupted: 0,
    running: 0,
    queued: 0,
  };
  const triggers = { manual: 0, mention: 0, reply: 0 };
  const upgrades = { total: 0, completed: 0, failed: 0, cancelled: 0, requested: 0 };
  const messageCreatedAt = new Map<string, string>();

  for (const conversation of conversations) {
    for (const message of store.listMessages(conversation.id)) {
      messageCreatedAt.set(message.id, message.createdAt);
      if (message.senderKind === 'human') humanTotal += 1;
    }
    for (const turn of store.listTurns(conversation.id)) {
      turns.total += 1;
      if (turn.status === 'completed') turns.completed += 1;
      else if (turn.status === 'failed') turns.failed += 1;
      else if (turn.status === 'cancelled') turns.cancelled += 1;
      else if (turn.status === 'interrupted') turns.interrupted += 1;
      else if (turn.status === 'running') turns.running += 1;
      else if (turn.status === 'queued') turns.queued += 1;
      if (turn.triggerPolicy === 'manual') triggers.manual += 1;
      else if (turn.triggerPolicy === 'mention') triggers.mention += 1;
      else if (turn.triggerPolicy === 'reply') triggers.reply += 1;
    }
    for (const upgrade of store.listConversationUpgrades(conversation.id)) {
      upgrades.total += 1;
      if (upgrade.status === 'completed') upgrades.completed += 1;
      else if (upgrade.status === 'failed') upgrades.failed += 1;
      else if (upgrade.status === 'cancelled') upgrades.cancelled += 1;
      else if (upgrade.status === 'requested') upgrades.requested += 1;
    }
  }

  let delivered = 0;
  let unreadTotal = 0;
  let principalsWithUnread = 0;
  const deliveryLatencies: number[] = [];
  if (identity) {
    for (const principal of identity.listPrincipals()) {
      let principalUnread = 0;
      for (const delivery of identity.listDeliveries(principal.id)) {
        delivered += 1;
        if (!delivery.readAt) principalUnread += 1;
        const createdAt = messageCreatedAt.get(delivery.messageId);
        if (!createdAt) continue;
        const sentAt = Date.parse(createdAt);
        const reachedAt = Date.parse(delivery.deliveredAt);
        if (Number.isFinite(sentAt) && Number.isFinite(reachedAt)) {
          deliveryLatencies.push(Math.max(0, reachedAt - sentAt));
        }
      }
      unreadTotal += principalUnread;
      if (principalUnread > 0) principalsWithUnread += 1;
    }
  }

  const terminal = turns.completed + turns.failed + turns.interrupted;
  const failureRate = terminal > 0 ? (turns.failed + turns.interrupted) / terminal : null;
  const upgradeTerminal = upgrades.completed + upgrades.failed;
  const upgradeSuccessRate = upgradeTerminal > 0 ? upgrades.completed / upgradeTerminal : null;

  return {
    generatedAt: (input.now?.() ?? new Date()).toISOString(),
    humanMessages: {
      total: humanTotal,
      delivered,
      deliveryLatency: summarizeChatLatency(deliveryLatencies),
    },
    inbox: { unreadTotal, principalsWithUnread },
    queue: { running: turns.running, queued: turns.queued, depth: turns.queued },
    triggers: { ...triggers, total: triggers.manual + triggers.mention + triggers.reply },
    turns: {
      total: turns.total,
      completed: turns.completed,
      failed: turns.failed,
      cancelled: turns.cancelled,
      interrupted: turns.interrupted,
      failureRate,
    },
    search: metrics?.searchSummary() ?? null,
    upgrades: {
      enabled: true,
      total: upgrades.total,
      completed: upgrades.completed,
      failed: upgrades.failed,
      cancelled: upgrades.cancelled,
      requested: upgrades.requested,
      successRate: upgradeSuccessRate,
    },
  };
}
