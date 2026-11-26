// Opening a funded project, applying, accepting participants and starting Round 1.
//
// Applying costs the worker nothing: no application fee, no deposit, no ledger entry. The platform fee is paid by the employer, on top
// of the talent budget, and is recognised as earned only when Round 1 actually starts.
import { ACCT, ERR, PARTICIPANT_STATUS as PS, PROJECT_STATUS as PRJ, unearnedFee } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { hashRecord } from '../sha256.js';
import { C, D, getProject, notify, nowIso, positive, record, requireOwner, transition } from './kit.js';
import { requireProjectRelation } from './access.js';
import { DIFFICULTY } from './projects.js';
import { openRoundInTx, setParticipant } from './rounds.js';

export async function openProject(ctx, actor, { projectId }) {
  assertCan(actor, 'project.manage');
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    requireOwner(actor, project);
    if (project.status !== PRJ.FUNDED) fail(ERR.FUNDING_NOT_VERIFIED, 'A project can open for applications only after its funding is confirmed', { status: project.status });
    const next = transition(ctx, tx, 'project', 'projects', project, PRJ.OPEN, { openedAt: nowIso(ctx) });
    record(ctx, tx, actor, 'project.open', 'project', projectId, {});
    return next;
  });
}

// The terms a worker agrees to before taking part. Hashed, so the agreement can be proven later.
export function termsOf(snap) {
  return {
    ip: snap.terms.ip, roundBps: snap.roundBps, pools: snap.pools, currency: snap.currency, maxParticipants: snap.maxParticipants, maxFinalists: snap.maxFinalists,
    maxRevisions: snap.terms.maxRevisions, finalistReplacement: snap.terms.finalistReplacement, deemedAcceptance: snap.terms.deemedAcceptance,
    reviewDays: snap.terms.reviewDays, cureDays: snap.terms.cureDays, disputeWindowDays: snap.terms.disputeWindowDays, roundDays: snap.terms.roundDays,
  };
}

export async function applyToProject(ctx, actor, { projectId, acceptTerms, level = null, note = '' }) {
  assertCan(actor, 'project.apply');
  if (acceptTerms !== true) fail(ERR.TERMS_NOT_ACCEPTED, 'Read and accept the project terms before applying', { field: 'acceptTerms' });
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    if (project.status !== PRJ.OPEN) fail(ERR.ROUND_NOT_OPEN, 'This project is not accepting applications', { status: project.status });
    if (tx.find('participants', (p) => p.projectId === projectId && p.workerId === actor.id)) fail(ERR.ALREADY_APPLIED, 'You already applied to this project', { projectId });
    if (project.employerId === actor.id) fail(ERR.FORBIDDEN, 'You cannot apply to your own project', {});
    const applied = tx.count('participants', (p) => p.projectId === projectId && p.status !== PS.WITHDRAWN);
    if (applied >= project.applicationCapacity) fail(ERR.FULL_CAPACITY, 'This project is no longer accepting applications', { capacity: project.applicationCapacity });
    const required = project.eligibility?.requiredLevel;
    const mine = level || actor.level || null;
    if (required && mine && DIFFICULTY.indexOf(mine) < DIFFICULTY.indexOf(required)) fail(ERR.NOT_ELIGIBLE, 'Your level is below the level this project requires', { required, level: mine });
    const snap = tx.require('snapshots', project.snapshotId);
    const participant = tx.insert('participants', {
      id: ctx.ids.next('prt'), projectId, workerId: actor.id, workerName: actor.name || '', status: PS.APPLIED, level: mine, note: String(note || '').trim().slice(0, 500),
      appliedAt: nowIso(ctx), acceptedAt: null, termsAcceptedAt: nowIso(ctx), termsHash: hashRecord(termsOf(snap)), revisionsUsed: {}, statusReason: null, statusAt: nowIso(ctx),
    });
    notify(ctx, tx, { key: `applied:${participant.id}`, userId: project.employerId, kind: 'application_received', projectId, data: { participantId: participant.id } });
    record(ctx, tx, actor, 'participant.apply', 'participant', participant.id, { after: { projectId, termsHash: participant.termsHash } });
    return participant;
  });
}

export async function acceptParticipant(ctx, actor, { participantId }) {
  assertCan(actor, 'project.manage');
  return ctx.store.tx(async (tx) => {
    const p = tx.require('participants', participantId);
    const project = getProject(tx, p.projectId);
    requireOwner(actor, project);
    if (project.status !== PRJ.OPEN) fail(ERR.ROUND_NOT_OPEN, 'Participants can only be chosen before Round 1 starts', { status: project.status });
    if (p.status !== PS.APPLIED) fail(ERR.INVALID_TRANSITION, `A ${p.status} application cannot be accepted`, { status: p.status });
    const snap = tx.require('snapshots', project.snapshotId);
    const accepted = tx.count('participants', (x) => x.projectId === project.id && x.status === PS.ACCEPTED);
    if (accepted >= snap.maxParticipants) fail(ERR.FULL_CAPACITY, `A project takes at most ${snap.maxParticipants} participants`, { max: snap.maxParticipants });
    const next = tx.update('participants', p.id, { status: PS.ACCEPTED, acceptedAt: nowIso(ctx), statusAt: nowIso(ctx), statusReason: null });
    notify(ctx, tx, { key: `accepted:${p.id}`, userId: p.workerId, kind: 'application_accepted', projectId: project.id, data: {} });
    record(ctx, tx, actor, 'participant.accept', 'participant', p.id, { before: { status: p.status }, after: { status: PS.ACCEPTED } });
    return next;
  });
}

export async function declineParticipant(ctx, actor, { participantId, reason = '' }) {
  assertCan(actor, 'project.manage');
  return ctx.store.tx(async (tx) => {
    const p = tx.require('participants', participantId);
    const project = getProject(tx, p.projectId);
    requireOwner(actor, project);
    if (![PS.APPLIED, PS.ACCEPTED].includes(p.status) || project.status !== PRJ.OPEN) fail(ERR.INVALID_TRANSITION, 'This application can no longer be declined', { status: p.status });
    const next = setParticipant(ctx, tx, p, PS.DECLINED, String(reason || 'DECLINED_BY_EMPLOYER').slice(0, 200));
    notify(ctx, tx, { key: `declined:${p.id}`, userId: p.workerId, kind: 'application_declined', projectId: project.id, data: {} });
    return next;
  });
}

// Round 1 starts. This is the moment the platform fee becomes revenue the platform has earned (it was collected, and held as
// "unearned fee", when the employer funded the project).
export async function startRound1(ctx, actor, { projectId }) {
  assertCan(actor, 'project.manage');
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    requireOwner(actor, project);
    if (project.status !== PRJ.OPEN) fail(ERR.INVALID_TRANSITION, 'Round 1 can start only once the project is open for applications', { status: project.status });
    const accepted = tx.list('participants', (p) => p.projectId === projectId && p.status === PS.ACCEPTED);
    if (!accepted.length) fail(ERR.NO_PARTICIPANTS, 'Accept at least one participant before starting Round 1', {});
    tx.list('participants', (p) => p.projectId === projectId && p.status === PS.APPLIED).forEach((p) => {
      setParticipant(ctx, tx, p, PS.DECLINED, 'NOT_SELECTED_FOR_ROUND_1');
      notify(ctx, tx, { key: `declined:${p.id}`, userId: p.workerId, kind: 'application_declined', projectId, data: {} });
    });
    const snap = tx.require('snapshots', project.snapshotId);
    const started = transition(ctx, tx, 'project', 'projects', project, PRJ.IN_PROGRESS, { startedAt: nowIso(ctx), feeEarnedAt: nowIso(ctx) });
    if (snap.platformFeeAmount > 0) {
      ctx.ledger.post(tx, {
        kind: 'FEE_EARNED', actorId: actor.id, idempotencyKey: `fee-earned:${projectId}`, memo: 'Round 1 started: platform fee earned', refs: { projectId, employerId: project.employerId },
        lines: positive([D(unearnedFee(projectId), snap.platformFeeAmount), C(ACCT.REV_FEE, snap.platformFeeAmount)]),
      });
      tx.insert('revenue_ledger', { id: ctx.ids.next('rev'), projectId, type: 'PLATFORM_FEE', amount: snap.platformFeeAmount, at: nowIso(ctx), snapshotId: snap.id, feeRateBps: snap.feeRateBps });
    }
    openRoundInTx(ctx, tx, project, 1, accepted.map((p) => p.id));
    record(ctx, tx, actor, 'project.start_round1', 'project', projectId, { after: { participants: accepted.length, feeEarned: snap.platformFeeAmount } });
    return started;
  });
}

// The employer, an assigned evaluator and staff see every applicant; a worker sees only their own row.
export const listParticipants = (ctx, actor, projectId) => ctx.store.read(async (tx) => {
  const rel = requireProjectRelation(tx, actor, tx.require('projects', projectId), ['staff', 'owner', 'evaluator', 'participant'], 'the participants of this project');
  return tx.list('participants', (p) => p.projectId === projectId && (rel !== 'participant' || p.workerId === actor.id)).sort((a, b) => (a.appliedAt < b.appliedAt ? -1 : 1));
});
