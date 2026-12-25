/**
 * Turns a board column change into a scheduled event.
 *
 * The board itself stays ignorant of scheduled prompts: it announces that a
 * card moved, and this adapter decides what that means for the trigger model.
 * Keeping the translation in one place is what lets a test pin "a card in
 * review wakes the review prompt" without a running server.
 *
 * Design: docs/design-scheduled-triggers.md
 */
import type { ScheduledEvent } from './scheduled-triggers.js';

/** The slice of a board status change this adapter needs. */
export interface BoardStatusChangeLike {
  task: {
    id: string;
    title: string;
    organizationId?: string | undefined;
  };
  from: string;
  to: string;
  at: string;
}

/** A card entering the review column. */
export const BOARD_REVIEW_EVENT = 'board.task.review';

/** A card entering the done column. */
export const BOARD_DONE_EVENT = 'board.task.done';

/** A card entering the in_progress column (6.3 / P4-36). */
export const BOARD_STARTED_EVENT = 'board.task.started';

/** A card entering the blocked column (6.3 / P4-36). */
export const BOARD_BLOCKED_EVENT = 'board.task.blocked';

/**
 * The event a board change produces, or undefined when the change means
 * nothing to the scheduler.
 *
 * A card without an organization produces nothing: an event with no
 * organization would wake every organization's prompts, and a legacy card
 * nobody can attribute is not worth that.
 */
export function boardStatusEvent(change: BoardStatusChangeLike): ScheduledEvent | undefined {
  if (!change.task.organizationId) return undefined;
  const mapping: Record<string, { name: string; summary: string } | undefined> = {
    in_review: { name: BOARD_REVIEW_EVENT, summary: `卡片 ${change.task.id}《${change.task.title}》进入待评审` },
    done: { name: BOARD_DONE_EVENT, summary: `卡片 ${change.task.id}《${change.task.title}》已完成` },
    in_progress: { name: BOARD_STARTED_EVENT, summary: `卡片 ${change.task.id}《${change.task.title}》进入进行中` },
    blocked: { name: BOARD_BLOCKED_EVENT, summary: `卡片 ${change.task.id}《${change.task.title}》进入阻塞` },
  };
  const target = mapping[change.to];
  if (!target) return undefined;
  return {
    name: target.name,
    // The transition instant makes every occurrence distinct: a card that
    // re-enters a column later is a new occurrence, not a redelivery.
    id: `${change.task.id}@${change.at}`,
    at: change.at,
    summary: target.summary,
    organizationId: change.task.organizationId,
    details: {
      卡片: change.task.id,
      标题: change.task.title,
      列: change.to,
    },
  };
}
