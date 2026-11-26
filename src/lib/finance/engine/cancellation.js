// Employer cancellation, case by case (brief §13, cases A to C; D to G are in rounds.js and disputes.js).
//
//   A  before Round 1 starts   everything unearned goes back: pools + platform fee + tax. Provider charges that were already incurred are
//                              recorded as non-refundable, separately.
//   B  during Round 1          every valid completed submission is paid its equal share; the later pools go back.
//   C  during Round 2          Round 1 and Round 2 earnings stay; the Round 3 pool goes back.
//   -  after the final candidate was chosen: goes through a dispute (the finalist is working on 60% of the budget).
//
// The platform fee is earned when Round 1 starts and is not refunded afterwards (a default of this implementation: see CHANGES-PAYOUT.md).
import { ERR, PARTICIPANT_STATUS as PS, PROJECT_STATUS as PRJ, pool, unearnedFee } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { openDisputeInTx } from './disputes.js';
import { getProject, getRound, listRounds, notify, nowIso, record, requireOwner, transition } from './kit.js';
import { voidQuote } from './projects.js';
import { createRefundInTx } from './refunds.js';
import { issueRecordInTx } from './records.js';
import { closeRoundInTx, decideAllocation, roundResults, setParticipant } from './rounds.js';
import { closeProjectInTx, settleUnearnedInTx } from './settlement.js';

export async function cancelProject(ctx, actor, { projectId, reason }) {
  assertCan(actor, 'project.manage');
  const why = String(reason || '').trim();
  if (why.length < 10) fail(ERR.INVALID_INPUT, 'Tell us why you are cancelling (at least 10 characters)', { field: 'reason' });
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    requireOwner(actor, project);
    switch (project.status) {
      case PRJ.DRAFT: {
        transition(ctx, tx, 'project', 'projects', project, PRJ.CANCELLED, { cancelledAt: nowIso(ctx), cancelReason: why, cancelCase: 'A' });
        record(ctx, tx, actor, 'project.cancel', 'project', projectId, { after: { caseCode: 'A', refunded: 0 }, reason: why });
        return { status: 'CANCELLED', caseCode: 'A', refundId: null };
      }
      case PRJ.PENDING_FUNDING: {
        voidQuote(ctx, tx, project, 'CANCELLED_BEFORE_PAYMENT');
        transition(ctx, tx, 'project', 'projects', project, PRJ.CANCELLED, { cancelledAt: nowIso(ctx), cancelReason: why, cancelCase: 'A' });
        record(ctx, tx, actor, 'project.cancel', 'project', projectId, { after: { caseCode: 'A', refunded: 0, quoteVoided: true }, reason: why });
        return { status: 'CANCELLED', caseCode: 'A', refundId: null };
      }
      case PRJ.FUNDED:
      case PRJ.OPEN:
        return cancelBeforeStart(ctx, tx, { project, actor, reason: why });
      case PRJ.IN_PROGRESS:
      case PRJ.ROUND_1_REVIEW:
      case PRJ.ROUND_2_REVIEW:
        return cancelDuringRounds(ctx, tx, { project, actor, reason: why });
      case PRJ.FINAL_DELIVERY: {
        // The finalist is working on the biggest share of the budget: a unilateral cancellation is not available. It becomes a dispute that an administrator decides.
        const rnd = getRound(tx, projectId, 3);
        const dispute = openDisputeInTx(ctx, tx, { project, rnd, actor, type: 'CANCELLATION', reason: `The employer asks to cancel during final delivery: ${why}` });
        return { status: 'DISPUTE_OPENED', disputeId: dispute.id };
      }
      case PRJ.UNDER_DISPUTE:
        return fail(ERR.PROJECT_LOCKED, 'A dispute is open: it must be resolved before the project can be cancelled', { projectId });
      default:
        return fail(ERR.INVALID_TRANSITION, `A ${project.status} project cannot be cancelled`, { status: project.status });
    }
  });
}

// CASE A
function cancelBeforeStart(ctx, tx, { project, actor, reason }) {
  const snap = tx.require('snapshots', project.snapshotId);
  const payment = tx.require('payments', project.paymentId);
  const refund = createRefundInTx(ctx, tx, {
    project, kind: 'FULL_BEFORE_START', caseCode: 'A', reason, actor,
    components: { pools: [1, 2, 3].map((n) => ctx.ledger.balance(tx, pool(project.id, n))), fee: ctx.ledger.balance(tx, unearnedFee(project.id)), tax: snap.taxAmount },
    nonRefundable: { processingFee: snap.processingFee, providerFee: payment.providerFee },
  });
  listRounds(tx, project.id).forEach((r) => { if (r.status === 'NOT_STARTED') transition(ctx, tx, 'round', 'rounds', r, 'CANCELLED', { cancelledAt: nowIso(ctx) }); });
  tx.list('participants', (p) => p.projectId === project.id && [PS.APPLIED, PS.ACCEPTED].includes(p.status)).forEach((p) => {
    setParticipant(ctx, tx, p, PS.DECLINED, 'PROJECT_CANCELLED_BEFORE_START');
    notify(ctx, tx, { key: `cancelled:${project.id}:${p.workerId}`, userId: p.workerId, kind: 'project_cancelled', projectId: project.id, data: { caseCode: 'A' } });
  });
  closeProjectInTx(ctx, tx, project, { caseCode: 'A', reason, actor });
  record(ctx, tx, actor, 'project.cancel', 'project', project.id, { after: { caseCode: 'A', refundId: refund?.id || null, refunded: refund?.amount || 0, nonRefundable: { processingFee: snap.processingFee, providerFee: payment.providerFee } }, reason });
  return { status: 'CANCELLED', caseCode: 'A', refundId: refund?.id || null, refunded: refund?.amount || 0 };
}

// CASES B and C
function cancelDuringRounds(ctx, tx, { project, actor, reason }) {
  const active = listRounds(tx, project.id).find((r) => r.round <= 2 && ['OPEN', 'UNDER_REVIEW'].includes(r.status) && !r.decidedAt);
  if (!active) fail(ERR.INVALID_TRANSITION, 'The current round was already decided: wait for its settlement', { status: project.status });
  const k = active.round;
  const caseCode = k === 1 ? 'B' : 'C';
  // Work that was handed in is paid if it is valid, so it must be reviewed before the project closes.
  let rnd = active;
  if (rnd.status === 'OPEN') {
    closeRoundInTx(ctx, tx, { project, rnd, actor, early: false });
    rnd = getRound(tx, project.id, k);
  }
  const results = roundResults(ctx, tx, rnd);
  const pending = results.pending;
  if (pending.length) {
    // Not an error: the round is closed and the employer is told what is left to review. Calling cancel again finishes the job.
    record(ctx, tx, actor, 'project.cancel_requested', 'project', project.id, { after: { caseCode, pending: pending.map((e) => e.submission.id) }, reason });
    return { status: 'REVIEW_REQUIRED', caseCode, pending: pending.map((e) => ({ participantId: e.participant.id, submissionId: e.submission.id })) };
  }
  // anything left in "revision requested" past its cure period counts as rejected (same rule as finalizing)
  const decision = decideAfterExpiry(ctx, tx, { project, rnd, actor });
  const { results: final } = decision;
  const entryIds = new Set(final.entries.map((e) => e.participant.id));
  for (const pid of rnd.participantIds || []) {
    const p = tx.require('participants', pid);
    if ([PS.ACCEPTED, PS.FINALIST].includes(p.status)) setParticipant(ctx, tx, p, PS.ELIMINATED, entryIds.has(pid) ? 'PROJECT_CANCELLED' : 'NO_VALID_SUBMISSION');
  }
  final.entries.forEach((e) => issueRecordInTx(ctx, tx, { kind: 'ROUND_COMPLETION', project, participant: e.participant, round: k, submission: e.submission, evaluation: e.evaluation, advanced: false }));
  // Later pools are definitely unearned: they go back now. This round's pool goes back only after the dispute window, and only if nobody qualified.
  const refund = settleUnearnedInTx(ctx, tx, { project, fromRound: k + 1, caseCode, reason, actor, keepRounds: [] });
  record(ctx, tx, actor, 'project.cancel', 'project', project.id, {
    after: { caseCode, round: k, valid: final.entries.length, rejected: final.rejected.length, refundId: refund?.id || null, allocated: decision.allocated, settleDueAt: decision.settleDueAt || null }, reason,
  });
  return { status: 'CANCELLED', caseCode, refundId: refund?.id || null, valid: final.entries.length, allocated: decision.allocated, allocationDueAt: decision.allocationDueAt || null, settleDueAt: decision.settleDueAt || null };
}

function decideAfterExpiry(ctx, tx, { project, rnd, actor }) {
  // `decideAllocation` needs the final results; expired revisions are turned into rejections first, exactly as finalizeRound does.
  const first = roundResults(ctx, tx, rnd);
  first.expired.forEach((e) => {
    tx.insert('evaluations', {
      id: ctx.ids.next('evl'), seq: tx.nextSeq('evaluation'), projectId: rnd.projectId, round: rnd.round, submissionId: e.submission.id, participantId: e.participant.id, workerId: e.participant.workerId,
      evaluatorId: 'system', basis: 'REVISION_EXPIRED', criteria: e.evaluation?.criteria || [], result: 'INVALID', summary: 'The requested revision was not delivered before the end of the cure period.',
      submissionHash: e.submission.contentHash, at: nowIso(ctx),
    });
    tx.update('submissions', e.submission.id, { status: 'INVALID', evaluatedAt: nowIso(ctx) });
  });
  const results = first.expired.length ? roundResults(ctx, tx, rnd) : first;
  const outcome = decideAllocation(ctx, tx, { project, rnd, results, actor });
  return { results, ...outcome };
}
