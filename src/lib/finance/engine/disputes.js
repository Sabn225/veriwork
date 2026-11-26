// Disputes. Opening one freezes the money in question; resolving one needs a written decision and, whenever money moves, a second reviewer.
//
// A dispute record keeps what the brief asks for: the parties, the evidence, the submission versions, the evaluation criteria, the
// communication history, the decision and its financial consequences. Nothing in it is ever deleted.
import { ERR, PARTICIPANT_STATUS as PS, PROJECT_STATUS as PRJ, disputeHold, pool, workerPayable, ACCT } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { sum } from '../money.js';
import { hashRecord } from '../sha256.js';
import { canTransition } from '../stateMachine.js';
import { guarded, registerExecutor } from './approvals.js';
import { createPayoutRow } from './payouts.js';
import { C, D, getProject, getRound, notify, nowIso, nowMs, plusDays, record, transition } from './kit.js';
import { deny, isStaff, relationToProject } from './access.js';
import { acceptFinalInTx, allocateDecidedRoundInTx, currentSubmission, latestEvaluation, roundResults, setParticipant, submissionHistory } from './rounds.js';
import { issueRecordInTx } from './records.js';
import { createRefundInTx } from './refunds.js';
import { settleUnearnedInTx } from './settlement.js';

export const DISPUTE_TYPES = Object.freeze(['REJECTED_SUBMISSION', 'NO_REVIEW', 'FINAL_DELIVERY', 'CANCELLATION', 'OTHER']);
export const DECISIONS = Object.freeze(['DISMISS', 'REINSTATE', 'PAY_VALID_AND_CLOSE', 'REFUND_UNEARNED', 'SPLIT']);

const DISPUTABLE = ['OPEN', 'SUBMISSION_CLOSED', 'UNDER_REVIEW', 'APPROVED', 'PAYOUT_PENDING', 'PAYOUT_PROCESSING'];
const RESTORE = { OPEN: 'OPEN', SUBMISSION_CLOSED: 'UNDER_REVIEW', UNDER_REVIEW: 'UNDER_REVIEW', APPROVED: 'PAYOUT_PENDING', PAYOUT_PENDING: 'PAYOUT_PENDING', PAYOUT_PROCESSING: 'PAYOUT_PENDING' };

const evidenceItem = (ctx, actor, e) => {
  const item = {
    id: ctx.ids.next('evd'), by: actor.id, byRole: actor.role, at: nowIso(ctx), kind: e.kind === 'FILE' ? 'FILE' : 'TEXT',
    text: String(e.text || '').trim().slice(0, 2000), files: (e.files || []).slice(0, 10).map((f) => ({ name: String(f.name || '').slice(0, 200), sha256: String(f.sha256 || '').toLowerCase() })),
  };
  return { ...item, hash: hashRecord(item) };
};

export function openDisputeInTx(ctx, tx, { project, rnd, actor, type, reason, evidence = [], system = false }) {
  const now = nowMs(ctx);
  const participants = tx.list('participants', (p) => p.projectId === project.id);
  const isEmployer = project.employerId === actor.id;
  const mine = participants.find((p) => p.workerId === actor.id && p.status !== PS.DECLINED);
  if (!system && !isEmployer && !mine) fail(ERR.FORBIDDEN, 'Only the employer or a participant of this project can open a dispute', { projectId: project.id });
  if (tx.find('disputes', (d) => d.projectId === project.id && d.status === 'OPEN')) fail(ERR.DISPUTE_OPEN, 'A dispute is already open for this project', { projectId: project.id });
  if (!DISPUTABLE.includes(rnd.status)) fail(ERR.DISPUTE_WINDOW_CLOSED, `Round ${rnd.round} can no longer be disputed (${rnd.status})`, { status: rnd.status });
  if (!system && rnd.decidedAt && rnd.disputeWindowEndsAt && Date.parse(rnd.disputeWindowEndsAt) < now) fail(ERR.DISPUTE_WINDOW_CLOSED, 'The dispute window for this round has ended', { disputeWindowEndsAt: rnd.disputeWindowEndsAt });
  if (!system && mine && !isEmployer && !(rnd.participantIds || []).includes(mine.id) && type !== 'OTHER') fail(ERR.NOT_PARTICIPANT, 'You did not take part in this round', { round: rnd.round });

  const id = ctx.ids.next('dsp');
  // The unearned money of the disputed round is held: it can neither be paid out nor refunded until the decision.
  const held = ctx.ledger.balance(tx, pool(project.id, rnd.round));
  if (held > 0) {
    ctx.ledger.post(tx, {
      kind: 'DISPUTE_HOLD', actorId: actor.id, idempotencyKey: `hold:${id}`, memo: `Dispute hold, round ${rnd.round}`, refs: { projectId: project.id, round: rnd.round, disputeId: id },
      lines: [D(pool(project.id, rnd.round), held), C(disputeHold(project.id), held)],
    });
  }
  const frozen = tx.list('payouts', (p) => p.projectId === project.id && p.round === rnd.round && p.status === 'PAYOUT_PENDING');
  frozen.forEach((p) => transition(ctx, tx, 'payout', 'payouts', p, 'DISPUTED'));

  const priorProjectStatus = project.status;
  if (canTransition('project', project.status, PRJ.UNDER_DISPUTE)) transition(ctx, tx, 'project', 'projects', project, PRJ.UNDER_DISPUTE, { disputeFrom: priorProjectStatus });
  transition(ctx, tx, 'round', 'rounds', rnd, 'DISPUTED', { disputeFrom: rnd.status });

  const versions = (rnd.participantIds || []).flatMap((pid) => submissionHistory(tx, pid, rnd.round)).map((s) => ({ submissionId: s.id, participantId: s.participantId, workerId: s.workerId, version: s.version, status: s.status, contentHash: s.contentHash, submittedAt: s.submittedAt }));
  const evaluations = tx.list('evaluations', (e) => e.projectId === project.id && e.round === rnd.round).sort((a, b) => a.seq - b.seq)
    .map((e) => ({ id: e.id, submissionId: e.submissionId, evaluatorId: e.evaluatorId, basis: e.basis, result: e.result, criteria: e.criteria, at: e.at }));
  const dispute = tx.insert('disputes', {
    id, projectId: project.id, round: rnd.round, roundId: rnd.id, type, status: 'OPEN', openedBy: actor.id, openedByRole: actor.role, system,
    parties: { employerId: project.employerId, workerIds: (rnd.participantIds || []).map((pid) => tx.require('participants', pid).workerId) },
    reason: String(reason || '').trim().slice(0, 2000), evidence: evidence.map((e) => evidenceItem(ctx, actor, e)), messages: [],
    submissionVersions: versions, criteria: rnd.requirements, evaluations, priorProjectStatus, priorRoundStatus: rnd.status, hold: held, frozenPayouts: frozen.map((p) => p.id),
    decision: null, financial: null, createdAt: nowIso(ctx), resolvedAt: null, resolvedBy: null,
  });
  const others = [project.employerId, ...dispute.parties.workerIds].filter((u) => u !== actor.id);
  others.forEach((u) => notify(ctx, tx, { key: `dispute-open:${id}:${u}`, userId: u, kind: 'dispute_opened', projectId: project.id, data: { disputeId: id, round: rnd.round, type } }));
  record(ctx, tx, actor, 'dispute.open', 'dispute', id, { after: { projectId: project.id, round: rnd.round, type, held, frozenPayouts: frozen.length, system } });
  return dispute;
}

export async function openDispute(ctx, actor, { projectId, round, type = 'OTHER', reason, evidence = [] }) {
  assertCan(actor, 'dispute.open');
  if (!DISPUTE_TYPES.includes(type)) fail(ERR.INVALID_INPUT, 'Unknown dispute type', { type });
  if (String(reason || '').trim().length < 20) fail(ERR.INVALID_INPUT, 'Describe the dispute in at least 20 characters', { field: 'reason' });
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    return openDisputeInTx(ctx, tx, { project, rnd: getRound(tx, projectId, round), actor, type, reason, evidence });
  });
}

const partyOf = (dispute, actor) => actor.role === 'admin' || actor.id === dispute.parties.employerId || dispute.parties.workerIds.includes(actor.id);

export async function addDisputeEvidence(ctx, actor, { disputeId, text = '', files = [] }) {
  return ctx.store.tx(async (tx) => {
    const d = tx.require('disputes', disputeId);
    if (d.status !== 'OPEN') fail(ERR.DISPUTE_NOT_OPEN, 'This dispute is closed', { disputeId });
    if (!partyOf(d, actor)) fail(ERR.FORBIDDEN, 'Only the parties and the reviewing administrator can add evidence', { disputeId });
    const item = evidenceItem(ctx, actor, { kind: files.length ? 'FILE' : 'TEXT', text, files });
    const next = tx.update('disputes', disputeId, { evidence: [...d.evidence, item] });
    record(ctx, tx, actor, 'dispute.evidence', 'dispute', disputeId, { after: { evidenceId: item.id, hash: item.hash } });
    return next;
  });
}

export async function addDisputeMessage(ctx, actor, { disputeId, text }) {
  if (String(text || '').trim().length < 2) fail(ERR.INVALID_INPUT, 'Write a message', { field: 'text' });
  return ctx.store.tx(async (tx) => {
    const d = tx.require('disputes', disputeId);
    if (d.status !== 'OPEN') fail(ERR.DISPUTE_NOT_OPEN, 'This dispute is closed', { disputeId });
    if (!partyOf(d, actor)) fail(ERR.FORBIDDEN, 'Only the parties and the reviewing administrator can write here', { disputeId });
    const msg = { id: ctx.ids.next('msg'), by: actor.id, byRole: actor.role, at: nowIso(ctx), text: String(text).trim().slice(0, 2000) };
    const next = tx.update('disputes', disputeId, { messages: [...d.messages, msg] });
    record(ctx, tx, actor, 'dispute.message', 'dispute', disputeId, { after: { messageId: msg.id } });
    return next;
  });
}

// ---------- resolving ----------
export async function resolveDispute(ctx, actor, { disputeId, decision, reason, submissionIds = [], awards = [], feeRefund = 0 }) {
  assertCan(actor, 'dispute.resolve');
  if (!DECISIONS.includes(decision)) fail(ERR.INVALID_INPUT, 'Unknown decision', { decision });
  if (String(reason || '').trim().length < 20) fail(ERR.INVALID_INPUT, 'Write the reasons for the decision (at least 20 characters)', { field: 'reason' });
  const payload = { disputeId, decision, reason: String(reason).trim(), submissionIds, awards, feeRefund };
  return ctx.store.tx(async (tx) => {
    const d = tx.require('disputes', disputeId);
    if (d.status !== 'OPEN') fail(ERR.DISPUTE_NOT_OPEN, 'This dispute is already resolved', { disputeId });
    if (d.parties.employerId === actor.id || d.parties.workerIds.includes(actor.id)) fail(ERR.SAME_ACTOR, 'A party to the dispute cannot decide it', { disputeId });
    return guarded(ctx, tx, actor, {
      required: decision !== 'DISMISS', kind: 'DISPUTE_RESOLUTION', amount: 0, payload,
      summary: `Dispute ${disputeId}: ${decision}${feeRefund ? ` + fee refund ${feeRefund}` : ''}`,
    }, () => executeResolution(ctx, tx, { actor, payload }));
  });
}

registerExecutor('DISPUTE_RESOLUTION', async (ctx, tx, { maker, checker, payload }) => ({
  result: executeResolution(ctx, tx, { actor: checker, maker, payload }),
}));

function releaseHold(ctx, tx, dispute, actor) {
  if (dispute.hold > 0) {
    ctx.ledger.post(tx, {
      kind: 'DISPUTE_RELEASE', actorId: actor.id, idempotencyKey: `release:${dispute.id}`, memo: 'Dispute decided: hold released', refs: { projectId: dispute.projectId, round: dispute.round, disputeId: dispute.id },
      lines: [D(disputeHold(dispute.projectId), dispute.hold), C(pool(dispute.projectId, dispute.round), dispute.hold)],
    });
  }
}

function restoreStates(ctx, tx, dispute) {
  const rnd = getRound(tx, dispute.projectId, dispute.round);
  const back = RESTORE[dispute.priorRoundStatus] || 'UNDER_REVIEW';
  const restored = rnd.status === 'DISPUTED' ? transition(ctx, tx, 'round', 'rounds', rnd, back, { disputeFrom: null }) : rnd;
  tx.list('payouts', (p) => p.projectId === dispute.projectId && p.round === dispute.round && p.status === 'DISPUTED').forEach((p) => transition(ctx, tx, 'payout', 'payouts', p, 'PAYOUT_PENDING'));
  const project = tx.require('projects', dispute.projectId);
  if (project.status === PRJ.UNDER_DISPUTE) transition(ctx, tx, 'project', 'projects', project, dispute.priorProjectStatus, { disputeFrom: null });
  return restored;
}

// The administrator's own evaluation: recorded like any other evaluation, with its basis and reasons, never by editing the employer's.
function adminEvaluation(ctx, tx, { dispute, submission, participant, result, reason, actor }) {
  const rnd = getRound(tx, dispute.projectId, dispute.round);
  const prev = latestEvaluation(tx, submission.id);
  const criteria = result === 'VALID'
    ? rnd.requirements.map((r) => ({ id: r.id, text: r.text, met: true, note: 'Confirmed by dispute resolution' }))
    : (prev?.criteria?.length ? prev.criteria : rnd.requirements.map((r) => ({ id: r.id, text: r.text, met: false, note: 'Not met, as decided in the dispute resolution' })));
  const evaluation = tx.insert('evaluations', {
    id: ctx.ids.next('evl'), seq: tx.nextSeq('evaluation'), projectId: dispute.projectId, round: dispute.round, submissionId: submission.id, participantId: participant.id, workerId: participant.workerId,
    evaluatorId: actor.id, basis: 'DISPUTE_OVERRIDE', criteria, result, summary: reason.slice(0, 1000), submissionHash: submission.contentHash, at: nowIso(ctx), disputeId: dispute.id,
  });
  tx.update('submissions', submission.id, { status: result, evaluatedAt: nowIso(ctx) });
  return evaluation;
}

function executeResolution(ctx, tx, { actor, maker = null, payload }) {
  const dispute = tx.require('disputes', payload.disputeId);
  if (dispute.status !== 'OPEN') fail(ERR.DISPUTE_NOT_OPEN, 'This dispute is already resolved', { disputeId: dispute.id });
  const project = getProject(tx, dispute.projectId);
  releaseHold(ctx, tx, dispute, actor);
  let rnd = restoreStates(ctx, tx, dispute);
  const k = dispute.round;
  const financial = { decision: payload.decision, refunds: [], awards: [], feeRefund: 0 };

  if (payload.decision === 'DISMISS') {
    // Nothing changes except that a silent employer gets a fresh review period instead of being escalated again at once.
    if (rnd.status === 'UNDER_REVIEW' && !rnd.decidedAt) {
      const snap = tx.require('snapshots', project.snapshotId);
      tx.update('rounds', rnd.id, { reviewDeadline: plusDays(ctx, snap.terms.reviewDays), reviewExtensions: (rnd.reviewExtensions || 0) + 1 });
    }
  } else {
    if (rnd.status === 'OPEN') fail(ERR.ROUND_NOT_OPEN, 'Close the round before deciding it', { round: k });
    if (rnd.status !== 'UNDER_REVIEW') fail(ERR.ADJUSTMENT_INVALID, 'This round is already allocated: its payouts can only be left as they are (DISMISS)', { status: rnd.status });
    const subIds = new Set(payload.submissionIds || []);
    // Every current submission of the round gets a final status from this decision: listed = valid, anything else not yet valid = not valid.
    for (const pid of rnd.participantIds || []) {
      const sub = currentSubmission(tx, pid, k);
      if (!sub) continue;
      const participant = tx.require('participants', pid);
      if (['PAY_VALID_AND_CLOSE', 'REINSTATE'].includes(payload.decision) && subIds.has(sub.id) && sub.status !== 'VALID') adminEvaluation(ctx, tx, { dispute, submission: sub, participant, result: 'VALID', reason: payload.reason, actor });
      else if (['SUBMITTED', 'REVISION_REQUESTED'].includes(sub.status) && !['SPLIT', 'REINSTATE'].includes(payload.decision)) adminEvaluation(ctx, tx, { dispute, submission: sub, participant, result: 'INVALID', reason: payload.reason, actor });
    }
    for (const id of subIds) if (!tx.get('submissions', id) || tx.get('submissions', id).round !== k || tx.get('submissions', id).projectId !== project.id) fail(ERR.INVALID_INPUT, 'A listed submission does not belong to the disputed round', { submissionId: id });
    rnd = getRound(tx, project.id, k);
    const results = roundResults(ctx, tx, rnd);

    if (payload.decision === 'REINSTATE') {
      // The rejection is overturned and the project carries on. Reinstated work counts as valid in this round's equal split; nobody else is touched.
      if (k === 3) fail(ERR.ADJUSTMENT_INVALID, 'A rejected final delivery is overturned with PAY_VALID_AND_CLOSE', {});
      if (rnd.noValid) fail(ERR.ADJUSTMENT_INVALID, 'Nobody was valid in this round: use PAY_VALID_AND_CLOSE to pay the reinstated work and close the project', {});
      const reinstated = results.entries.filter((e) => subIds.has(e.submission.id));
      if (!reinstated.length) fail(ERR.ADJUSTMENT_INVALID, 'List the rejected submissions to reinstate', {});
      reinstated.forEach((e) => issueRecordInTx(ctx, tx, { kind: 'ROUND_COMPLETION', project, participant: e.participant, round: k, submission: e.submission, evaluation: latestEvaluation(tx, e.submission.id), advanced: false }));
      financial.reinstated = reinstated.map((e) => e.submission.id);
      // The split happens when the dispute window of the round ends, with the final set of valid work; if that moment has already passed, now.
      if (rnd.decidedAt && rnd.allocationDueAt && Date.parse(rnd.allocationDueAt) <= nowMs(ctx)) {
        allocateDecidedRoundInTx(ctx, tx, { project, rnd, actor });
        financial.awards.push('ROUND_ALLOCATED');
      }
    } else if (payload.decision === 'PAY_VALID_AND_CLOSE') {
      if (!results.entries.length) fail(ERR.ADJUSTMENT_INVALID, 'No valid submission was listed: use REFUND_UNEARNED instead', {});
      tx.update('rounds', rnd.id, { decidedAt: rnd.decidedAt || nowIso(ctx), decidedBy: actor.id, validCount: results.entries.length, rejectedCount: results.rejected.length, noValid: false, allocationDueAt: null });
      if (k === 3) {
        // a failed delivery that the decision overturns: the selected finalist is the winner again
        results.entries.forEach((e) => { if (e.participant.status === PS.FAILED_DELIVERY) setParticipant(ctx, tx, e.participant, PS.WINNER, 'DISPUTE_DECISION'); });
        tx.update('rounds', rnd.id, { failedDelivery: false, settleDueAt: null });
        acceptFinalInTx(ctx, tx, { project, rnd: getRound(tx, project.id, 3), results, actor });
        financial.awards.push('FINAL_ACCEPTED');
      } else {
        allocateDecidedRoundInTx(ctx, tx, { project, rnd: getRound(tx, project.id, k), actor });
        results.entries.forEach((e) => {
          issueRecordInTx(ctx, tx, { kind: 'ROUND_COMPLETION', project, participant: e.participant, round: k, submission: e.submission, evaluation: latestEvaluation(tx, e.submission.id), advanced: false });
          if ([PS.ACCEPTED, PS.FINALIST].includes(e.participant.status)) setParticipant(ctx, tx, e.participant, PS.ELIMINATED, 'DISPUTE_DECISION');
        });
        const refund = settleUnearnedInTx(ctx, tx, { project, fromRound: k + 1, caseCode: 'DISPUTE', kind: 'DISPUTE_UNEARNED', reason: payload.reason, actor, feeReversal: 0 });
        if (refund) financial.refunds.push(refund.id);
      }
    } else if (payload.decision === 'REFUND_UNEARNED') {
      if (results.entries.length) fail(ERR.ADJUSTMENT_INVALID, 'Valid submissions exist: they must be paid. Use PAY_VALID_AND_CLOSE', { valid: results.entries.length });
      const refund = settleUnearnedInTx(ctx, tx, { project, fromRound: k, caseCode: 'DISPUTE', kind: 'DISPUTE_UNEARNED', reason: payload.reason, actor });
      if (refund) financial.refunds.push(refund.id);
    } else if (payload.decision === 'SPLIT') {
      const awards = payload.awards || [];
      const held = ctx.ledger.balance(tx, pool(project.id, k));
      const total = sum(awards.map((a) => a.amount));
      if (!awards.length || awards.some((a) => !Number.isSafeInteger(a.amount) || a.amount <= 0)) fail(ERR.ADJUSTMENT_INVALID, 'Each award needs a positive whole amount', {});
      if (total > held) fail(ERR.PAYOUT_EXCEEDS_POOL, 'The awards exceed what the round holds', { total, held });
      for (const a of awards) {
        const participant = tx.require('participants', a.participantId);
        if (participant.projectId !== project.id || !(rnd.participantIds || []).includes(participant.id)) fail(ERR.NOT_ELIGIBLE, 'Awards can only go to participants of the disputed round', { participantId: a.participantId });
        const sub = currentSubmission(tx, participant.id, k);
        const alloc = tx.insert('allocations', {
          id: ctx.ids.next('alc'), projectId: project.id, round: k, participantId: participant.id, workerId: participant.workerId, submissionId: sub?.id || null, evaluationId: null,
          amount: a.amount, currency: project.currency, kind: 'DISPUTE_AWARD', poolAmount: held, validCount: awards.length, rank: 0, remainderUnit: 0, status: 'ALLOCATED', payoutId: null,
          createdAt: nowIso(ctx), disputeId: dispute.id,
        });
        ctx.ledger.post(tx, {
          kind: 'PAYOUT_APPROVED', actorId: actor.id, idempotencyKey: `alloc:${alloc.id}`, memo: `Dispute award, round ${k}`,
          refs: { projectId: project.id, round: k, allocationId: alloc.id, workerId: alloc.workerId, participantId: participant.id, disputeId: dispute.id },
          lines: [D(pool(project.id, k), alloc.amount), C(workerPayable(project.id), alloc.amount)],
        });
        const payout = createPayoutRow(ctx, tx, alloc, 1);
        tx.update('allocations', alloc.id, { payoutId: payout.id });
        financial.awards.push({ participantId: participant.id, amount: alloc.amount });
      }
      const cur = getRound(tx, project.id, k);
      if (cur.status === 'UNDER_REVIEW') {
        const approved = transition(ctx, tx, 'round', 'rounds', cur, 'APPROVED', { decidedAt: nowIso(ctx), decidedBy: actor.id, allocatedAmount: total, approvedAt: nowIso(ctx), noValid: false });
        transition(ctx, tx, 'round', 'rounds', approved, 'PAYOUT_PENDING');
      }
      const refund = settleUnearnedInTx(ctx, tx, { project, fromRound: k, caseCode: 'DISPUTE', kind: 'DISPUTE_UNEARNED', reason: payload.reason, actor, keepRounds: [k] });
      // the rest of this round's pool (whatever was not awarded) goes back too
      const rest = ctx.ledger.balance(tx, pool(project.id, k));
      if (rest > 0) {
        const r2 = createRefundInTx(ctx, tx, { project, kind: 'DISPUTE_UNEARNED', caseCode: 'DISPUTE', reason: payload.reason, components: { pools: [1, 2, 3].map((n) => (n === k ? rest : 0)) }, actor, key: `refund:${project.id}:dispute:${dispute.id}:rest` });
        if (r2) financial.refunds.push(r2.id);
      }
      if (refund) financial.refunds.push(refund.id);
    }

    // an optional, explicitly approved refund of part of the platform fee (it reverses revenue; it never touches the talent pools)
    if (payload.feeRefund > 0) {
      const earned = ctx.ledger.balance(tx, ACCT.REV_FEE);
      const projectFee = tx.require('snapshots', project.snapshotId).platformFeeAmount;
      if (payload.feeRefund > projectFee || payload.feeRefund > earned) fail(ERR.ADJUSTMENT_INVALID, 'The fee refund cannot exceed the fee charged for this project', { feeRefund: payload.feeRefund, projectFee });
      const r = createRefundInTx(ctx, tx, { project, kind: 'DISPUTE_FEE', caseCode: 'DISPUTE', reason: payload.reason, components: { feeReversal: payload.feeRefund }, actor, key: `refund:${project.id}:dispute:${dispute.id}:fee` });
      if (r) { financial.refunds.push(r.id); financial.feeRefund = payload.feeRefund; }
    }
  }

  tx.update('disputes', dispute.id, {
    status: 'RESOLVED', decision: { decision: payload.decision, reason: payload.reason, submissionIds: payload.submissionIds || [], decidedBy: actor.id, proposedBy: maker?.id || actor.id, at: nowIso(ctx) },
    financial, resolvedAt: nowIso(ctx), resolvedBy: actor.id,
  });
  [dispute.parties.employerId, ...dispute.parties.workerIds].forEach((u) => notify(ctx, tx, { key: `dispute-resolved:${dispute.id}:${u}`, userId: u, kind: 'dispute_resolved', projectId: project.id, data: { disputeId: dispute.id, decision: payload.decision } }));
  record(ctx, tx, actor, 'dispute.resolve', 'dispute', dispute.id, { before: { status: 'OPEN' }, after: { status: 'RESOLVED', financial }, reason: payload.reason, meta: { proposedBy: maker?.id || null } });
  return { status: 'RESOLVED', financial };
}

// A dispute is visible to the people it concerns (the employer, the workers of that round) and to staff; nobody else.
const canSeeDispute = (tx, actor, d) => {
  const rel = relationToProject(tx, actor, tx.get('projects', d.projectId));
  return rel === 'staff' || rel === 'owner' || rel === 'evaluator' || (rel === 'participant' && d.parties.workerIds.includes(actor.id));
};
export const getDispute = (ctx, actor, disputeId) => ctx.store.read(async (tx) => {
  const d = tx.get('disputes', disputeId) || null;
  if (d && !canSeeDispute(tx, actor, d)) deny(actor, 'this dispute');
  return d;
});
export const listDisputes = (ctx, actor, filter = {}) => ctx.store.read(async (tx) => {
  if (!isStaff(actor) && !filter.projectId) deny(actor, 'disputes');
  return tx.list('disputes', (d) => (!filter.projectId || d.projectId === filter.projectId) && (!filter.status || d.status === filter.status))
    .filter((d) => canSeeDispute(tx, actor, d))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
});
