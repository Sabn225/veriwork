// Explicit state machines. A status can only change along the edges listed here; anything else throws INVALID_TRANSITION.
// Edges that need more than "is this edge allowed" (a project becomes FUNDED only after verified funding) are enforced by the engine
// in the one function that is allowed to take them.
import { ERR } from './constants.js';
import { fail } from './errors.js';

const edges = (map) => Object.freeze(Object.fromEntries(Object.entries(map).map(([k, v]) => [k, Object.freeze(v)])));

export const PROJECT_TRANSITIONS = edges({
  DRAFT: ['PENDING_FUNDING', 'CANCELLED'],
  PENDING_FUNDING: ['FUNDED', 'DRAFT', 'CANCELLED'],
  FUNDED: ['OPEN', 'CANCELLED'],
  OPEN: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['ROUND_1_REVIEW', 'ROUND_2_REVIEW', 'UNDER_DISPUTE', 'CANCELLED'],
  ROUND_1_REVIEW: ['IN_PROGRESS', 'UNDER_DISPUTE', 'CANCELLED'],
  ROUND_2_REVIEW: ['FINAL_DELIVERY', 'UNDER_DISPUTE', 'CANCELLED'],
  FINAL_DELIVERY: ['COMPLETED', 'UNDER_DISPUTE', 'CANCELLED'],
  UNDER_DISPUTE: ['IN_PROGRESS', 'ROUND_1_REVIEW', 'ROUND_2_REVIEW', 'FINAL_DELIVERY', 'COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
});

export const ROUND_TRANSITIONS = edges({
  NOT_STARTED: ['OPEN', 'CANCELLED'],
  OPEN: ['SUBMISSION_CLOSED', 'DISPUTED', 'CANCELLED'],
  SUBMISSION_CLOSED: ['UNDER_REVIEW', 'OPEN', 'DISPUTED', 'CANCELLED'],      // OPEN again only for a revision or cure period
  UNDER_REVIEW: ['APPROVED', 'OPEN', 'DISPUTED', 'CANCELLED'],
  APPROVED: ['PAYOUT_PENDING', 'DISPUTED', 'CANCELLED'],
  PAYOUT_PENDING: ['PAYOUT_PROCESSING', 'PAID', 'DISPUTED', 'CANCELLED'],
  PAYOUT_PROCESSING: ['PAID', 'PAYOUT_PENDING', 'DISPUTED'],
  PAID: [],
  DISPUTED: ['OPEN', 'UNDER_REVIEW', 'APPROVED', 'PAYOUT_PENDING', 'CANCELLED'],
  CANCELLED: [],
});

// Funding payment of a project.
export const PAYMENT_TRANSITIONS = edges({
  CREATED: ['PENDING', 'FAILED'],
  PENDING: ['CONFIRMED', 'FAILED'],
  CONFIRMED: ['ALLOCATED'],
  ALLOCATED: ['REFUND_PENDING', 'DISPUTED'],
  REFUND_PENDING: ['REFUNDED', 'ALLOCATED'],
  REFUNDED: [],
  DISPUTED: ['ALLOCATED', 'REFUND_PENDING'],
  FAILED: [],
});

// One payout transaction (a single attempt to pay one allocation).
export const PAYOUT_TRANSITIONS = edges({
  PAYOUT_PENDING: ['PROCESSING', 'FAILED', 'DISPUTED'],
  PROCESSING: ['PAID', 'FAILED'],
  PAID: [],
  FAILED: [],                                   // a retry is a NEW transaction (attempt + 1), the failed one stays as evidence
  DISPUTED: ['PAYOUT_PENDING', 'FAILED'],
});

export const REFUND_TRANSITIONS = edges({
  REFUND_PENDING: ['REFUNDED', 'FAILED', 'DISPUTED'],
  FAILED: ['REFUND_PENDING'],
  DISPUTED: ['REFUND_PENDING', 'FAILED'],
  REFUNDED: [],
});

const MACHINES = { project: PROJECT_TRANSITIONS, round: ROUND_TRANSITIONS, payment: PAYMENT_TRANSITIONS, payout: PAYOUT_TRANSITIONS, refund: REFUND_TRANSITIONS };

export const canTransition = (machine, from, to) => Boolean(MACHINES[machine]?.[from]?.includes(to));

export function assertTransition(machine, from, to, context) {
  if (!canTransition(machine, from, to)) {
    fail(ERR.INVALID_TRANSITION, `${machine} cannot go from ${from} to ${to}`, { machine, from, to, ...context });
  }
}

export const isTerminal = (machine, status) => (MACHINES[machine]?.[status] || []).length === 0;
