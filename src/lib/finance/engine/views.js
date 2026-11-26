// Read models for the screens. Every function here checks who is asking (access.js), so a screen cannot show one person's submissions,
// money or bank details to somebody else, however it is built. Nothing here writes.
//
//   openProjects       published projects a worker can still apply to (public terms only)
//   employerProjects   an employer's own projects (or every project, for staff) with their price and payment state
//   projectWorkspace   one project as its owner, evaluator or staff see it: participants, submissions, evaluations, rounds
//   workerProject      one project as a participant sees it: own submissions, feedback and payouts; never another participant's work
//   disputeView        one dispute as one of its parties sees it (a worker sees their own delivery and feedback, never another worker's)
//   auditTrail / ledgerTrail   the append-only history, newest first
//   publicVerification         what the public page of a Digital Experience Card may show (no names, ids or file names)
import { PARTICIPANT_STATUS as PS, PROJECT_STATUS as PRJ } from '../constants.js';
import { assertCan } from '../rbac.js';
import { FULL_VIEW, deny, isStaff, relationToProject, requireProjectRelation, requireSignedIn, requireStaff } from './access.js';
import { listRounds } from './kit.js';
import { currentSubmission, latestEvaluation, submissionHistory } from './rounds.js';
import { verifyRecord } from './records.js';

const LIVE = (p) => ![PS.WITHDRAWN, PS.DECLINED].includes(p.status);

// What a prospective worker may know about a project before applying: the deal itself, not the employer's other data.
const publicTerms = (p, snap) => ({
  id: p.id, title: p.title, category: p.category, description: p.description, skills: p.skills, difficulty: p.difficulty, deliverables: p.deliverables,
  timeEstimate: p.timeEstimate, deadlineAt: p.deadlineAt, applicationCapacity: p.applicationCapacity, eligibility: p.eligibility, status: p.status, openedAt: p.openedAt,
  roundSpecs: p.roundSpecs,
  deal: snap ? {
    currency: snap.currency, talentBudget: snap.talentBudget, pools: snap.pools, roundBps: snap.roundBps, maxParticipants: snap.maxParticipants, maxFinalists: snap.maxFinalists,
    maxWinners: snap.maxWinners, terms: snap.terms,
    // the platform fee is paid by the employer on top of the budget: it never reduces what workers can earn
    workerFeeCharged: 0,
  } : null,
});

export const openProjects = (ctx, actor) => ctx.store.read(async (tx) => {
  requireSignedIn(actor);
  return tx.list('projects', (p) => p.status === PRJ.OPEN && p.openedAt && p.snapshotId)
    .sort((a, b) => (a.openedAt < b.openedAt ? 1 : -1))
    .map((p) => {
      const mine = actor.role === 'worker' ? tx.find('participants', (x) => x.projectId === p.id && x.workerId === actor.id) : null;
      return { ...publicTerms(p, tx.get('snapshots', p.snapshotId)), applicants: tx.count('participants', (x) => x.projectId === p.id && LIVE(x)), mine: mine ? { participantId: mine.id, status: mine.status } : null };
    });
});

export const employerProjects = (ctx, actor, { employerId = null } = {}) => ctx.store.read(async (tx) => {
  requireSignedIn(actor);
  const staff = isStaff(actor);
  if (!staff && actor.role !== 'employer') deny(actor, 'the list of employer projects');
  const owner = staff ? employerId : actor.id;
  return tx.list('projects', (p) => !owner || p.employerId === owner)
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .map((p) => {
      const snap = p.snapshotId ? tx.get('snapshots', p.snapshotId) : null;
      const pay = p.paymentId ? tx.get('payments', p.paymentId) : null;
      const parts = tx.list('participants', (x) => x.projectId === p.id);
      const rounds = listRounds(tx, p.id);
      const open = rounds.find((r) => r.status === 'OPEN' || r.status === 'UNDER_REVIEW' || r.status === 'SUBMISSION_CLOSED');
      return {
        project: { id: p.id, title: p.title, category: p.category, status: p.status, talentBudget: p.talentBudget, currency: p.currency, createdAt: p.createdAt, fundedAt: p.fundedAt, deadlineAt: p.deadlineAt, openedAt: p.openedAt, startedAt: p.startedAt, completedAt: p.completedAt, cancelledAt: p.cancelledAt, cancelCase: p.cancelCase },
        snapshot: snap ? { id: snap.id, status: snap.status, talentBudget: snap.talentBudget, platformFeeAmount: snap.platformFeeAmount, feeRateBps: snap.feeRateBps, taxAmount: snap.taxAmount, processingFee: snap.processingFee, employerTotalPayable: snap.employerTotalPayable, pools: snap.pools, roundBps: snap.roundBps } : null,
        payment: pay ? { id: pay.id, status: pay.status, amount: pay.amount, providerId: pay.providerId, reference: pay.reference, expiresAt: pay.expiresAt, confirmedAt: pay.confirmedAt, confirmedAmount: pay.confirmedAmount } : null,
        counts: { applied: parts.filter((x) => x.status === PS.APPLIED).length, accepted: parts.filter((x) => [PS.ACCEPTED, PS.FINALIST, PS.WINNER, PS.ELIMINATED, PS.FAILED_DELIVERY].includes(x.status)).length, all: parts.length },
        activeRound: open ? { round: open.round, status: open.status, deadline: open.deadline || null, reviewDeadline: open.reviewDeadline || null } : null,
      };
    });
});

const slimSubmission = (s) => (s ? ({ id: s.id, round: s.round, version: s.version, status: s.status, files: s.files, notes: s.notes, submittedAt: s.submittedAt, revisionDueAt: s.revisionDueAt, contentHash: s.contentHash }) : null);
const slimEvaluation = (e, { forWorker = false } = {}) => (e ? ({
  id: e.id, submissionId: e.submissionId, result: e.result, basis: e.basis, criteria: e.criteria, summary: e.summary, at: e.at, ...(forWorker ? {} : { evaluatorId: e.evaluatorId }),
}) : null);

export const projectWorkspace = (ctx, actor, projectId) => ctx.store.read(async (tx) => {
  const project = tx.require('projects', projectId);
  requireProjectRelation(tx, actor, project, FULL_VIEW, 'this project workspace');
  const snapshot = project.snapshotId ? tx.get('snapshots', project.snapshotId) : null;
  const participants = tx.list('participants', (p) => p.projectId === projectId).sort((a, b) => (a.appliedAt < b.appliedAt ? -1 : 1));
  const rounds = listRounds(tx, projectId).map((rnd) => ({
    id: rnd.id, round: rnd.round, status: rnd.status, bps: rnd.bps, poolAmount: rnd.poolAmount, days: rnd.days, opensAt: rnd.opensAt || null, deadline: rnd.deadline || null,
    closedAt: rnd.closedAt || null, reviewDeadline: rnd.reviewDeadline || null, decidedAt: rnd.decidedAt || null, requirements: rnd.requirements || [], validCount: rnd.validCount ?? null,
    failedDelivery: Boolean(rnd.failedDelivery), disputeWindowEndsAt: rnd.disputeWindowEndsAt || null, settleDueAt: rnd.settleDueAt || null,
    items: (rnd.participantIds || []).map((pid) => {
      const part = tx.require('participants', pid);
      const sub = currentSubmission(tx, pid, rnd.round);
      return { participantId: pid, workerId: part.workerId, workerName: part.workerName, participantStatus: part.status, submission: slimSubmission(sub), evaluation: slimEvaluation(sub ? latestEvaluation(tx, sub.id) : null), versions: submissionHistory(tx, pid, rnd.round).length };
    }),
  }));
  // who is owed what, round by round, and how far each payout has got (never the worker's bank details)
  const allocations = tx.list('allocations', (a) => a.projectId === projectId && a.status !== 'SUPERSEDED').map((a) => {
    const payout = tx.list('payouts', (x) => x.allocationId === a.id).sort((x, y) => y.attempt - x.attempt)[0];
    const who = participants.find((p) => p.id === a.participantId);
    return { id: a.id, round: a.round, participantId: a.participantId, workerName: who ? who.workerName : '', amount: a.amount, status: a.status, kind: a.kind, rank: a.rank ?? null, payout: payout ? { status: payout.status, paidAt: payout.paidAt || null } : null };
  }).sort((a, b) => a.round - b.round || (a.rank ?? 99) - (b.rank ?? 99));
  return {
    project, snapshot, rounds, allocations,
    participants: participants.map((p) => ({ id: p.id, workerId: p.workerId, workerName: p.workerName, level: p.level, note: p.note, status: p.status, statusReason: p.statusReason, appliedAt: p.appliedAt, acceptedAt: p.acceptedAt })),
    disputes: tx.list('disputes', (d) => d.projectId === projectId),
  };
});

export const workerProject = (ctx, actor, projectId) => ctx.store.read(async (tx) => {
  requireSignedIn(actor);
  const project = tx.require('projects', projectId);
  const me = tx.find('participants', (p) => p.projectId === projectId && p.workerId === actor.id);
  if (!me && !isStaff(actor)) deny(actor, 'this project as a participant');
  const snapshot = project.snapshotId ? tx.get('snapshots', project.snapshotId) : null;
  const rounds = listRounds(tx, projectId).map((rnd) => {
    const reached = me ? (rnd.participantIds || []).includes(me.id) : false;
    const sub = me ? currentSubmission(tx, me.id, rnd.round) : null;
    const alloc = me ? tx.find('allocations', (a) => a.projectId === projectId && a.round === rnd.round && a.participantId === me.id && a.status !== 'SUPERSEDED') : null;
    const payout = alloc ? tx.list('payouts', (x) => x.allocationId === alloc.id).sort((a, b) => b.attempt - a.attempt)[0] : null;
    return {
      round: rnd.round, status: rnd.status, poolAmount: rnd.poolAmount, bps: rnd.bps, opensAt: rnd.opensAt || null, deadline: rnd.deadline || null, reviewDeadline: rnd.reviewDeadline || null,
      requirements: rnd.requirements || [], participantCount: (rnd.participantIds || []).length, reached,
      submission: slimSubmission(sub), evaluation: slimEvaluation(sub ? latestEvaluation(tx, sub.id) : null, { forWorker: true }), versions: me ? submissionHistory(tx, me.id, rnd.round).map(slimSubmission) : [],
      allocation: alloc ? { id: alloc.id, amount: alloc.amount, status: alloc.status, kind: alloc.kind, rank: alloc.rank ?? null } : null,
      payout: payout ? { id: payout.id, status: payout.status, amount: payout.amount, attempt: payout.attempt, bankReference: payout.bankReference || null, paidAt: payout.paidAt || null, failureReason: payout.failureReason || null } : null,
    };
  });
  return { project: publicTerms(project, snapshot), me: me ? { id: me.id, status: me.status, statusReason: me.statusReason, appliedAt: me.appliedAt, acceptedAt: me.acceptedAt, termsAcceptedAt: me.termsAcceptedAt, termsHash: me.termsHash } : null, rounds, dispute: tx.list('disputes', (d) => d.projectId === projectId && (isStaff(actor) || (d.parties?.workerIds || []).includes(actor.id) || d.openedBy === actor.id)).map((d) => ({ id: d.id, status: d.status, type: d.type, round: d.round, decision: d.decision || null })) };
});

// A dispute as one of its parties sees it. The employer and staff see the whole record. A worker sees the published criteria, their own delivery and
// feedback, the evidence and messages (who wrote each one is shown as a role), and what was decided about their own money: never another
// worker's delivery, feedback, identity or payout.
export const disputeView = (ctx, actor, disputeId) => ctx.store.read(async (tx) => {
  requireSignedIn(actor);
  const d = tx.get('disputes', disputeId) || null;
  if (!d) return null;
  const project = tx.require('projects', d.projectId);
  const relation = relationToProject(tx, actor, project);
  const full = FULL_VIEW.includes(relation);
  const mine = !full && relation === 'participant' && d.parties.workerIds.includes(actor.id)
    ? tx.find('participants', (p) => p.projectId === d.projectId && p.workerId === actor.id) : null;
  if (!full && !mine) deny(actor, 'this dispute');
  const byMe = (id) => id === actor.id;
  const evidence = d.evidence.map((x) => ({ id: x.id, byRole: x.byRole, byMe: byMe(x.by), at: x.at, kind: x.kind, text: x.text, files: x.files, hash: x.hash, ...(full ? { by: x.by } : {}) }));
  const messages = d.messages.map((m) => ({ id: m.id, byRole: m.byRole, byMe: byMe(m.by), at: m.at, text: m.text, ...(full ? { by: m.by } : {}) }));
  const base = {
    id: d.id, projectId: d.projectId, project: { id: project.id, title: project.title, status: project.status }, round: d.round, type: d.type, status: d.status, system: d.system,
    reason: d.reason, openedByRole: d.openedByRole, openedByMe: byMe(d.openedBy), createdAt: d.createdAt, resolvedAt: d.resolvedAt, criteria: d.criteria, hold: d.hold, evidence, messages,
  };
  if (full) {
    return { ...base, scope: 'FULL', openedBy: d.openedBy, parties: d.parties, submissionVersions: d.submissionVersions, evaluations: d.evaluations, decision: d.decision, financial: d.financial, frozenPayouts: d.frozenPayouts };
  }
  const myVersions = d.submissionVersions.filter((v) => v.participantId === mine.id).map((v) => ({ submissionId: v.submissionId, version: v.version, status: v.status, contentHash: v.contentHash, submittedAt: v.submittedAt }));
  const myIds = new Set(myVersions.map((v) => v.submissionId));
  const myEvaluations = d.evaluations.filter((v) => myIds.has(v.submissionId)).map((v) => ({ id: v.id, submissionId: v.submissionId, basis: v.basis, result: v.result, criteria: v.criteria, at: v.at }));
  const award = (d.financial?.awards || []).filter((a) => a && typeof a === 'object' && a.participantId === mine.id).reduce((s, a) => s + a.amount, 0);
  return {
    ...base, scope: 'PARTICIPANT', participantId: mine.id, submissionVersions: myVersions, evaluations: myEvaluations,
    decision: d.decision ? { decision: d.decision.decision, reason: d.decision.reason, at: d.decision.at, reinstated: (d.decision.submissionIds || []).some((id) => myIds.has(id)), awardedToMe: award } : null,
  };
});

export const auditTrail = (ctx, actor, { limit = 100, entity = null, entityId = null } = {}) => {
  assertCan(actor, 'audit.read');
  const max = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 100, 500));
  return ctx.store.read(async (tx) => {
    const rows = tx.list('audit_logs', (a) => (!entity || a.entity === entity) && (!entityId || a.entityId === entityId)).sort((a, b) => b.seq - a.seq);
    return { total: rows.length, entries: rows.slice(0, max), verify: ctx.audit.verify(tx) };
  });
};

export const ledgerTrail = (ctx, actor, { limit = 100, projectId = null } = {}) => {
  requireStaff(actor, 'the ledger', 'finance.view.company');
  const max = Math.max(1, Math.min(Number.isSafeInteger(limit) ? limit : 100, 500));
  return ctx.store.read(async (tx) => {
    const rows = tx.list('ledger_entries', (e) => !projectId || e.refs?.projectId === projectId).sort((a, b) => b.seq - a.seq);
    return { total: rows.length, entries: rows.slice(0, max), verify: ctx.ledger.verify(tx) };
  });
};

// The public page of a Digital Experience Card. It can say WHAT was certified and whether the card is genuine, and nothing about WHO:
// no worker or employer id, no name, no file names, no payment state. The holder shares the card on purpose; strangers learn nothing else.
export async function publicVerification(ctx, { verificationId }) {
  const r = await verifyRecord(ctx, { verificationId });
  if (!r.found) return { found: false, verdict: 'NOT_FOUND' };
  const p = r.payload;
  return {
    found: true, verdict: r.verdict, verificationId: r.verificationId, kind: r.kind, round: r.round,
    scope: r.kind === 'PROJECT_COMPLETION' ? 'WHOLE_PROJECT' : r.kind === 'FINAL_SELECTION' ? 'SELECTED_FOR_FINAL' : 'ONE_ROUND',
    category: p.category, skills: p.skills, result: p.evaluation.result, criteriaMet: p.evaluation.criteriaMet, criteriaTotal: p.evaluation.criteriaTotal,
    advancedToNextRound: p.advancedToNextRound, completedAt: p.completedAt, contentHash: r.contentHash, hashOk: r.hashOk, signatureOk: r.signatureOk, keyId: r.keyId, signedAt: r.signedAt, revokedAt: r.revokedAt,
  };
}
