// Settling money that nobody earned.
//
// When a competition ends before every round has produced a winner (the employer cancels, nobody qualifies, the final delivery fails, a dispute
// is decided against the work), whatever is still sitting unearned in the talent pools goes BACK TO THE EMPLOYER as a refund.
// It never becomes Wellchance revenue and is never handed to a different participant without a contractual basis.
import { pool, PROJECT_STATUS } from '../constants.js';
import { canTransition } from '../stateMachine.js';
import { createRefundInTx } from './refunds.js';
import { getRound, nowIso, record, transition } from './kit.js';

const CANCELLABLE_ROUND = ['NOT_STARTED', 'OPEN', 'SUBMISSION_CLOSED', 'UNDER_REVIEW', 'DISPUTED'];

// Refunds the unearned pools of rounds fromRound..3 and closes the rounds that never produced a payout.
// `keepRounds`: rounds that must stay as they are (a round that still has an allocation waiting for the dispute window).
export function settleUnearnedInTx(ctx, tx, { project, fromRound, caseCode, reason, actor, kind = null, feeReversal = 0, keepRounds = [] }) {
  const pools = [1, 2, 3].map((n) => (n >= fromRound && !keepRounds.includes(n) ? ctx.ledger.balance(tx, pool(project.id, n)) : 0));
  const refund = createRefundInTx(ctx, tx, {
    project, kind: kind || `UNEARNED_${caseCode}`, caseCode, reason, components: { pools, feeReversal }, actor, key: `refund:${project.id}:settle:${fromRound}:${caseCode}`,
  });
  for (let n = fromRound; n <= 3; n += 1) {
    if (keepRounds.includes(n)) continue;
    const rnd = getRound(tx, project.id, n);
    if (CANCELLABLE_ROUND.includes(rnd.status) && canTransition('round', rnd.status, 'CANCELLED')) {
      transition(ctx, tx, 'round', 'rounds', rnd, 'CANCELLED', { cancelledAt: nowIso(ctx), allocationDueAt: null, settleDueAt: null });
    }
  }
  closeProjectInTx(ctx, tx, project, { caseCode, reason, actor });
  return refund;
}

export function closeProjectInTx(ctx, tx, project, { caseCode, reason, actor }) {
  const cur = tx.require('projects', project.id);
  if (cur.status === PROJECT_STATUS.CANCELLED || cur.status === PROJECT_STATUS.COMPLETED) return cur;
  // Anything still waiting to advance is closed: the competition is over.
  tx.list('participants', (p) => p.projectId === project.id && ['APPLIED', 'ACCEPTED', 'FINALIST'].includes(p.status)).forEach((p) => {
    tx.update('participants', p.id, { status: p.status === 'APPLIED' ? 'DECLINED' : 'ELIMINATED', statusReason: `PROJECT_${caseCode}`, statusAt: nowIso(ctx) });
  });
  const next = transition(ctx, tx, 'project', 'projects', cur, PROJECT_STATUS.CANCELLED, { cancelledAt: nowIso(ctx), cancelReason: reason, cancelCase: caseCode });
  record(ctx, tx, actor, 'project.closed', 'project', project.id, { before: { status: cur.status }, after: { status: 'CANCELLED', caseCode }, reason });
  return next;
}
