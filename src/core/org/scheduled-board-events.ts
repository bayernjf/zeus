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
  if (change.to === 'in_review') {
    return {
      name: BOARD_REVIEW_EVENT,
      // The transition instant makes every occurrence distinct: a card that is
      // rejected and run again enters review a second time, and that is a new
      // event rather than a redelivery of the old one.
      id: `${change.task.id}@${change.at}`,
      at: change.at,
      summary: `卡片 ${change.task.id}《${change.task.title}》进入待评审`,
      organizationId: change.task.organizationId,
      details: {
        卡片: change.task.id,
        标题: change.task.title,
        列: change.to,
      },
    };
  }
  if (change.to === 'done') {
    return {
      name: BOARD_DONE_EVENT,
      // Same rule as review: `done` is terminal but a personal card can be
      // reopened, so each entry into the column is its own occurrence.
      id: `${change.task.id}@${change.at}`,
      at: change.at,
      summary: `卡片 ${change.task.id}《${change.task.title}》已完成`,
      organizationId: change.task.organizationId,
      details: {
        卡片: change.task.id,
        标题: change.task.title,
        列: change.to,
      },
    };
  }
  return undefined;
}
