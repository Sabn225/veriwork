// Everything that happens because time passed. Run it on a schedule (a cron job or a queue worker); every step is idempotent, so running it
// twice, or two instances at once, does the work once.
//
//   • a payment nobody paid within its window is closed, and so is a second-person approval nobody decided within 7 days
//   • a round whose deadline passed stops accepting work (Round 3 first gets one cure period)
//   • an employer who has not reviewed in time gets reminders, then the round is escalated to a dispute (brief case E);
//     for the FINAL delivery only, and only when it was agreed before funding, silence counts as acceptance
//   • a decided round whose dispute window has ended is paid out (equal split) or, if nobody qualified, refunded
import { PROJECT_STATUS as PRJ } from '../constants.js';
import { DAY_MS } from '../clock.js';
import { expireStaleApprovals } from './approvals.js';
import { openDisputeInTx } from './disputes.js';
import { expireStalePayments } from './funding.js';
import { SYSTEM, getProject, getRound, notify, nowIso, nowMs, record } from './kit.js';
import { signPendingRecords } from './records.js';
import { allocateDecidedRoundInTx, closeRoundInTx, currentSubmission, finalizeRoundInTx, roundResults } from './rounds.js';
import { settleUnearnedInTx } from './settlement.js';

export const REMINDER_DAYS_BEFORE = 2;

export async function runScheduled(ctx) {
  const summary = { expiredPayments: [], expiredApprovals: [], closedRounds: [], curePeriods: [], failedDeliveries: [], reminders: 0, escalated: [], deemedAccepted: [], allocated: [], settled: [], signed: 0, errors: [] };
  const attempt = async (label, fn) => {
    try { return await ctx.store.tx(fn); } catch (e) { summary.errors.push({ label, code: e.code || 'ERROR', message: String(e.message || e).slice(0, 200) }); return null; }
  };

  summary.expiredPayments = (await attempt('payments', async (tx) => expireStalePayments(ctx, tx))) || [];
  summary.expiredApprovals = (await attempt('approvals', async (tx) => expireStaleApprovals(ctx, tx))) || [];

  const now = nowMs(ctx);
  const due = await ctx.store.read(async (tx) => {
    const rounds = tx.list('rounds');
    return {
      close: rounds.filter((r) => r.status === 'OPEN' && Date.parse(r.deadline) <= now).map((r) => r.id),
      review: rounds.filter((r) => r.status === 'UNDER_REVIEW' && !r.decidedAt && r.reviewDeadline).map((r) => r.id),
      allocate: rounds.filter((r) => r.status === 'UNDER_REVIEW' && r.decidedAt && r.allocationDueAt && Date.parse(r.allocationDueAt) <= now).map((r) => r.id),
      settle: rounds.filter((r) => r.status === 'UNDER_REVIEW' && r.decidedAt && r.noValid && r.settleDueAt && Date.parse(r.settleDueAt) <= now).map((r) => r.id),
    };
  });

  for (const id of due.close) {
    await attempt(`close:${id}`, async (tx) => {
      const rnd = tx.require('rounds', id);
      if (rnd.status !== 'OPEN') return;
      const project = getProject(tx, rnd.projectId);
      const out = closeRoundInTx(ctx, tx, { project, rnd, actor: SYSTEM, early: false });
      if (out.status === 'CURE_PERIOD') { summary.curePeriods.push(id); return; }
      if (out.status === 'FINAL_FAILED') { summary.failedDeliveries.push(id); return; }
      summary.closedRounds.push(id);
      // nobody handed anything in: there is nothing to review, so the round is decided (no valid submission) without waiting for the employer
      const results = roundResults(ctx, tx, getRound(tx, project.id, rnd.round));
      if (rnd.round < 3 && !results.entries.length && !results.rejected.length && !results.pending.length) {
        finalizeRoundInTx(ctx, tx, { project, round: rnd.round, actor: SYSTEM });
      }
    });
  }

  for (const id of due.review) {
    await attempt(`review:${id}`, async (tx) => {
      const rnd = tx.require('rounds', id);
      if (rnd.status !== 'UNDER_REVIEW' || rnd.decidedAt) return;
      const project = getProject(tx, rnd.projectId);
      const snap = tx.require('snapshots', project.snapshotId);
      const deadline = Date.parse(rnd.reviewDeadline);
      if (now < deadline) {
        if (now >= deadline - REMINDER_DAYS_BEFORE * DAY_MS) {
          const n = tx.count('notifications');
          notify(ctx, tx, { key: `reminder:${rnd.id}:${rnd.reviewExtensions || 0}`, userId: project.employerId, kind: 'review_reminder', projectId: project.id, data: { round: rnd.round, reviewDeadline: rnd.reviewDeadline } });
          if (tx.count('notifications') > n) summary.reminders += 1;
        }
        return;
      }
      if (rnd.round === 3) {
        const sub = currentSubmission(tx, rnd.participantIds[0], 3);
        if (sub?.status === 'REVISION_REQUESTED' && Date.parse(sub.revisionDueAt) > now) return;          // the finalist is still within the cure period
        if (sub && ['INVALID', 'REVISION_REQUESTED'].includes(sub.status)) {
          finalizeRoundInTx(ctx, tx, { project, round: 3, actor: SYSTEM });                                    // an explicit rejection stands: the delivery failed
          summary.failedDeliveries.push(id);
          return;
        }
        if (sub && snap.terms.deemedAcceptance) {
          // Agreed before funding AND enabled by policy: silence after the reminders counts as acceptance of the final delivery.
          if (sub.status === 'SUBMITTED') {
            const evaluation = tx.insert('evaluations', {
              id: ctx.ids.next('evl'), seq: tx.nextSeq('evaluation'), projectId: project.id, round: 3, submissionId: sub.id, participantId: sub.participantId, workerId: sub.workerId,
              evaluatorId: 'system', basis: 'DEEMED_ACCEPTANCE', criteria: [], result: 'VALID', summary: 'The employer did not review within the agreed period; acceptance is deemed as agreed in the project terms.',
              submissionHash: sub.contentHash, at: nowIso(ctx),
            });
            tx.update('submissions', sub.id, { status: 'VALID', evaluatedAt: nowIso(ctx) });
            record(ctx, tx, SYSTEM, 'final.deemed_acceptance', 'submission', sub.id, { after: { evaluationId: evaluation.id } });
          }
          finalizeRoundInTx(ctx, tx, { project, round: 3, actor: SYSTEM, deemed: true });
          summary.deemedAccepted.push(id);
          return;
        }
      }
      openDisputeInTx(ctx, tx, {
        project, rnd, actor: SYSTEM, type: 'NO_REVIEW', system: true,
        reason: `The employer did not complete the review of round ${rnd.round} before ${rnd.reviewDeadline}. Escalated automatically after the reminders.`,
      });
      summary.escalated.push(id);
    });
  }

  for (const id of due.allocate) {
    await attempt(`allocate:${id}`, async (tx) => {
      const rnd = tx.require('rounds', id);
      if (rnd.status !== 'UNDER_REVIEW' || !rnd.allocationDueAt) return;
      allocateDecidedRoundInTx(ctx, tx, { project: getProject(tx, rnd.projectId), rnd, actor: SYSTEM });
      summary.allocated.push(id);
    });
  }

  for (const id of due.settle) {
    await attempt(`settle:${id}`, async (tx) => {
      const rnd = tx.require('rounds', id);
      if (rnd.status !== 'UNDER_REVIEW' || !rnd.noValid) return;
      const project = getProject(tx, rnd.projectId);
      if (project.status === PRJ.CANCELLED && rnd.round === 3) return;
      const caseCode = rnd.round === 3 ? 'G' : rnd.rejectedCount > 0 ? 'D' : 'N';
      const reason = rnd.round === 3 ? 'No successful final delivery' : rnd.rejectedCount > 0 ? 'Every submission was rejected on the published criteria' : 'No valid submission was received';
      settleUnearnedInTx(ctx, tx, { project, fromRound: rnd.round, caseCode, reason, actor: SYSTEM });
      summary.settled.push(id);
    });
  }

  summary.signed = (await signPendingRecords(ctx)).signed;
  return summary;
}
