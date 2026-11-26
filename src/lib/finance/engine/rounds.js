// The competition itself: submitting work, evaluating it against the criteria published before the project started, deciding a round,
// opening the next one, and accepting (or failing) the final delivery.
//
// Rules this file enforces (they come from the product brief and are covered by tests):
//   • a submission is valid ONLY if every published completion criterion is met; an unmet criterion needs a written, objective reason
//   • payment depends on validity, NOT on being shortlisted: every valid submission of a round shares that round's pool equally
//   • eliminated participants keep what they earned; nobody is paid for a round they did not complete
//   • when a round has rejected submissions the amounts are calculated only after a dispute window, so a successful dispute can never
//     change a payout that has already been calculated
import { ERR, PARTICIPANT_STATUS as PS, PROJECT_STATUS as PRJ } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { DAY_MS } from '../clock.js';
import { hashRecord, sha256Hex } from '../sha256.js';
import { allocateRound } from './payouts.js';
import { issueRecordInTx } from './records.js';
import { settleUnearnedInTx } from './settlement.js';
import { SYSTEM, getProject, getRound, isEvaluator, notify, nowIso, nowMs, plusDays, record, requireOwner, transition } from './kit.js';

const HEX64 = /^[a-f0-9]{64}$/;
const MAX_FILE_BYTES = 500 * 1024 * 1024;

// ---------- reading the state of a round ----------
export const currentSubmission = (tx, participantId, round) => tx
  .list('submissions', (s) => s.participantId === participantId && s.round === round && s.status !== 'SUPERSEDED')
  .sort((a, b) => b.version - a.version)[0];

export const latestEvaluation = (tx, submissionId) => tx.list('evaluations', (e) => e.submissionId === submissionId).sort((a, b) => b.seq - a.seq)[0];

export const submissionHistory = (tx, participantId, round) => tx
  .list('submissions', (s) => s.participantId === participantId && s.round === round).sort((a, b) => a.version - b.version);

// Sorts every participant of the round into: valid / rejected / still being reviewed / never submitted.
export function roundResults(ctx, tx, rnd) {
  const now = nowMs(ctx);
  const out = { entries: [], rejected: [], pending: [], missing: [], expired: [] };
  for (const pid of rnd.participantIds || []) {
    const participant = tx.require('participants', pid);
    const submission = currentSubmission(tx, pid, rnd.round);
    if (!submission) { out.missing.push({ participant }); continue; }
    const evaluation = latestEvaluation(tx, submission.id);
    const item = { participant, submission, evaluation };
    if (submission.status === 'VALID') out.entries.push(item);
    else if (submission.status === 'INVALID') out.rejected.push(item);
    else if (submission.status === 'REVISION_REQUESTED' && Date.parse(submission.revisionDueAt) <= now) out.expired.push(item);
    else out.pending.push(item);
  }
  // Payout order: the earliest valid submission first (it receives the remainder units when a pool does not divide evenly).
  out.entries.sort((a, b) => a.submission.submittedAt.localeCompare(b.submission.submittedAt) || a.participant.id.localeCompare(b.participant.id));
  return out;
}

// A revision that was requested and never delivered counts as rejected, for the reasons already written down by the evaluator.
function expireRevisionsInTx(ctx, tx, rnd) {
  const { expired } = roundResults(ctx, tx, rnd);
  for (const e of expired) {
    tx.insert('evaluations', {
      id: ctx.ids.next('evl'), seq: tx.nextSeq('evaluation'), projectId: rnd.projectId, round: rnd.round, submissionId: e.submission.id, participantId: e.participant.id,
      workerId: e.participant.workerId, evaluatorId: 'system', basis: 'REVISION_EXPIRED', criteria: e.evaluation?.criteria || [], result: 'INVALID',
      summary: 'The requested revision was not delivered before the end of the cure period.', submissionHash: e.submission.contentHash, at: nowIso(ctx),
    });
    tx.update('submissions', e.submission.id, { status: 'INVALID', evaluatedAt: nowIso(ctx) });
  }
  return expired.length;
}

const setParticipant = (ctx, tx, p, status, reason) => {
  const next = tx.update('participants', p.id, { status, statusReason: reason, statusAt: nowIso(ctx) });
  record(ctx, tx, SYSTEM, 'participant.status', 'participant', p.id, { before: { status: p.status }, after: { status, reason } });
  return next;
};
export { setParticipant };

// ---------- opening a round ----------
export function openRoundInTx(ctx, tx, project, n, participantIds) {
  const rnd = getRound(tx, project.id, n);
  const next = transition(ctx, tx, 'round', 'rounds', rnd, 'OPEN', {
    opensAt: nowIso(ctx), deadline: new Date(nowMs(ctx) + rnd.days * DAY_MS).toISOString(), participantIds: [...participantIds],
  });
  for (const pid of participantIds) {
    const p = tx.require('participants', pid);
    notify(ctx, tx, { key: `round-open:${rnd.id}:${p.workerId}`, userId: p.workerId, kind: 'round_open', projectId: project.id, data: { round: n, deadline: next.deadline } });
  }
  record(ctx, tx, SYSTEM, 'round.open', 'round', rnd.id, { after: { round: n, deadline: next.deadline, participants: participantIds.length } });
  return next;
}

// ---------- submitting work ----------
function normaliseFiles(files) {
  if (!Array.isArray(files) || files.length < 1 || files.length > 20) fail(ERR.FILES_INVALID, 'Attach between 1 and 20 files.', { field: 'files' });
  return files.map((f) => {
    const name = String(f?.name || '').trim();
    if (!name || name.length > 200 || /[\\/]/.test(name)) fail(ERR.FILES_INVALID, 'Each file needs a plain name (no folders).', { field: 'files' });
    if (!Number.isSafeInteger(f.size) || f.size < 0 || f.size > MAX_FILE_BYTES) fail(ERR.FILES_INVALID, 'A file is larger than 500 MB or its size is unknown.', { field: 'files', name });
    let sha = typeof f.sha256 === 'string' ? f.sha256.toLowerCase() : null;
    if (!sha && typeof f.content === 'string') sha = sha256Hex(f.content);
    if (!sha || !HEX64.test(sha)) fail(ERR.FILES_INVALID, 'Each file needs its SHA-256 fingerprint.', { field: 'files', name });
    return { name, size: f.size, sha256: sha };
  });
}

const ENTRY_STATUS = { 1: PS.ACCEPTED, 2: PS.FINALIST, 3: PS.WINNER };

export async function submitWork(ctx, actor, { projectId, round, files, notes = '' }) {
  assertCan(actor, 'project.submit');
  const cleanFiles = normaliseFiles(files);
  const cleanNotes = String(notes || '').trim().slice(0, 2000);
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    const participant = tx.find('participants', (p) => p.projectId === projectId && p.workerId === actor.id);
    if (!participant) fail(ERR.NOT_PARTICIPANT, 'You are not a participant of this project', { projectId });
    const rnd = getRound(tx, projectId, round);
    if (participant.status !== ENTRY_STATUS[round] || !(rnd.participantIds || []).includes(participant.id)) {
      fail(ERR.NOT_ELIGIBLE, `You are not taking part in round ${round}`, { status: participant.status, round });
    }
    const now = nowMs(ctx);
    const cur = currentSubmission(tx, participant.id, round);
    const openWindow = rnd.status === 'OPEN' && now <= Date.parse(rnd.deadline);
    const cureWindow = rnd.status === 'UNDER_REVIEW' && cur?.status === 'REVISION_REQUESTED' && now <= Date.parse(cur.revisionDueAt);
    if (!openWindow && !cureWindow) {
      fail(rnd.status === 'OPEN' ? ERR.DEADLINE_PASSED : ERR.ROUND_NOT_OPEN, rnd.status === 'OPEN' ? 'The deadline for this round has passed' : 'This round is not accepting submissions', { round, status: rnd.status });
    }
    if (cur && !['SUBMITTED', 'REVISION_REQUESTED'].includes(cur.status)) fail(ERR.ROUND_NOT_OPEN, 'This submission was already reviewed', { status: cur.status });

    const version = (cur?.version || 0) + 1;
    const sub = tx.insert('submissions', {
      id: ctx.ids.next('sub'), projectId, round, participantId: participant.id, workerId: actor.id, version, previousId: cur?.id || null, status: 'SUBMITTED',
      files: cleanFiles, notes: cleanNotes, submittedAt: nowIso(ctx), revisionDueAt: null, evaluatedAt: null, supersededBy: null,
      contentHash: hashRecord({ projectId, round, participantId: participant.id, version, files: cleanFiles, notes: cleanNotes }),
    });
    if (cur) tx.update('submissions', cur.id, { status: 'SUPERSEDED', supersededBy: sub.id });
    // The final delivery is one person's work: the round goes under review as soon as it arrives.
    if (round === 3 && rnd.status === 'OPEN') {
      const closed = transition(ctx, tx, 'round', 'rounds', rnd, 'SUBMISSION_CLOSED', { closedAt: nowIso(ctx) });
      transition(ctx, tx, 'round', 'rounds', closed, 'UNDER_REVIEW', { reviewDeadline: plusDays(ctx, tx.require('snapshots', project.snapshotId).terms.reviewDays) });
    }
    notify(ctx, tx, { key: `submitted:${sub.id}`, userId: project.employerId, kind: 'submission_received', projectId, data: { round, version } });
    record(ctx, tx, actor, 'submission.create', 'submission', sub.id, { after: { round, version, contentHash: sub.contentHash, files: cleanFiles.map((f) => f.sha256) } });
    return sub;
  });
}

// ---------- closing submissions ----------
export function closeRoundInTx(ctx, tx, { project, rnd, actor, early = false }) {
  if (rnd.status !== 'OPEN') fail(ERR.ROUND_NOT_OPEN, `Round ${rnd.round} is ${rnd.status}`, { status: rnd.status });
  const snap = tx.require('snapshots', project.snapshotId);
  const now = nowMs(ctx);
  const subs = (rnd.participantIds || []).map((pid) => currentSubmission(tx, pid, rnd.round)).filter(Boolean);
  if (early && now < Date.parse(rnd.deadline)) {
    const waiting = (rnd.participantIds || []).filter((pid) => tx.require('participants', pid).status === ENTRY_STATUS[rnd.round] && !currentSubmission(tx, pid, rnd.round));
    if (waiting.length) fail(ERR.ROUND_STILL_OPEN, 'Wait for the deadline, or until every participant has submitted', { waiting });
  }
  if (rnd.round === 3 && !subs.length) {
    if (!rnd.cureUsed) {
      // One grace period (the "cure period") before a missed final delivery counts as a failure.
      const deadline = plusDays(ctx, snap.terms.cureDays);
      tx.update('rounds', rnd.id, { cureUsed: true, deadline });
      (rnd.participantIds || []).forEach((pid) => {
        const p = tx.require('participants', pid);
        notify(ctx, tx, { key: `cure:${rnd.id}:${p.workerId}`, userId: p.workerId, kind: 'cure_period', projectId: project.id, data: { deadline } });
        notify(ctx, tx, { key: `cure-employer:${rnd.id}`, userId: project.employerId, kind: 'cure_period', projectId: project.id, data: { deadline } });
      });
      record(ctx, tx, actor, 'round.cure_period', 'round', rnd.id, { after: { deadline } });
      return { status: 'CURE_PERIOD', deadline };
    }
    return failFinalDeliveryInTx(ctx, tx, { project, rnd, actor, reason: 'NO_FINAL_DELIVERY' });
  }
  const closed = transition(ctx, tx, 'round', 'rounds', rnd, 'SUBMISSION_CLOSED', { closedAt: nowIso(ctx) });
  transition(ctx, tx, 'round', 'rounds', closed, 'UNDER_REVIEW', { reviewDeadline: plusDays(ctx, snap.terms.reviewDays) });
  const cur = tx.require('projects', project.id);
  if (rnd.round === 1 && cur.status === PRJ.IN_PROGRESS) transition(ctx, tx, 'project', 'projects', cur, PRJ.ROUND_1_REVIEW);
  if (rnd.round === 2 && cur.status === PRJ.IN_PROGRESS) transition(ctx, tx, 'project', 'projects', cur, PRJ.ROUND_2_REVIEW);
  notify(ctx, tx, { key: `review-needed:${rnd.id}`, userId: project.employerId, kind: 'review_needed', projectId: project.id, data: { round: rnd.round, reviewDeadline: plusDays(ctx, snap.terms.reviewDays) } });
  record(ctx, tx, actor, 'round.close', 'round', rnd.id, { after: { round: rnd.round, submissions: subs.length, early } });
  return { status: 'UNDER_REVIEW' };
}

export async function closeRound(ctx, actor, { projectId, round }) {
  assertCan(actor, 'project.manage');
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    requireOwner(actor, project);
    return closeRoundInTx(ctx, tx, { project, rnd: getRound(tx, projectId, round), actor, early: true });
  });
}

// ---------- evaluating ----------
// `criteria` must answer EVERY published criterion of the round (by id) and nothing else. An unmet criterion needs a written reason.
export async function evaluateSubmission(ctx, actor, { submissionId, criteria, requestRevision = false, summary = '' }) {
  assertCan(actor, 'project.evaluate');
  return ctx.store.tx(async (tx) => {
    const sub = tx.require('submissions', submissionId);
    const project = getProject(tx, sub.projectId);
    if (!isEvaluator(actor, project)) fail(ERR.FORBIDDEN, 'You are not an evaluator of this project', { projectId: project.id });
    const rnd = getRound(tx, project.id, sub.round);
    if (rnd.status !== 'UNDER_REVIEW' || rnd.decidedAt) fail(ERR.INVALID_TRANSITION, 'This round is not under review', { status: rnd.status });
    if (sub.status !== 'SUBMITTED') fail(ERR.INVALID_TRANSITION, 'This submission was already evaluated or replaced', { status: sub.status });
    const snap = tx.require('snapshots', project.snapshotId);
    const participant = tx.require('participants', sub.participantId);

    const given = new Map((Array.isArray(criteria) ? criteria : []).map((c) => [c?.id, c]));
    if (given.size !== rnd.requirements.length || rnd.requirements.some((r) => !given.has(r.id))) {
      fail(ERR.INVALID_INPUT, 'Answer every published completion criterion, and only those', { field: 'criteria' });
    }
    const rows = rnd.requirements.map((r) => {
      const c = given.get(r.id);
      const met = c.met === true;
      const note = String(c.note || '').trim();
      if (!met && note.length < 10) fail(ERR.OBJECTIVE_REASON_REQUIRED, `Explain why "${r.text}" was not met (at least 10 characters)`, { criterionId: r.id });
      return { id: r.id, text: r.text, met, note };
    });
    let result = rows.every((r) => r.met) ? 'VALID' : 'INVALID';
    const used = participant.revisionsUsed?.[sub.round] || 0;
    if (result === 'INVALID' && requestRevision) {
      if (used >= snap.terms.maxRevisions) fail(ERR.REVISION_LIMIT, 'No revisions are left for this participant', { used, max: snap.terms.maxRevisions });
      result = 'REVISION';
    }
    const evaluation = tx.insert('evaluations', {
      id: ctx.ids.next('evl'), seq: tx.nextSeq('evaluation'), projectId: project.id, round: sub.round, submissionId, participantId: participant.id, workerId: participant.workerId,
      evaluatorId: actor.id, basis: 'EVALUATOR', criteria: rows, result, summary: String(summary || '').trim().slice(0, 1000), submissionHash: sub.contentHash, at: nowIso(ctx),
    });
    if (result === 'REVISION') {
      const due = plusDays(ctx, snap.terms.cureDays);
      tx.update('submissions', sub.id, { status: 'REVISION_REQUESTED', evaluatedAt: nowIso(ctx), revisionDueAt: due });
      tx.update('participants', participant.id, { revisionsUsed: { ...(participant.revisionsUsed || {}), [sub.round]: used + 1 } });
    } else {
      tx.update('submissions', sub.id, { status: result, evaluatedAt: nowIso(ctx) });
    }
    notify(ctx, tx, { key: `evaluated:${evaluation.id}`, userId: participant.workerId, kind: result === 'VALID' ? 'submission_valid' : result === 'REVISION' ? 'revision_requested' : 'submission_rejected', projectId: project.id, data: { round: sub.round } });
    record(ctx, tx, actor, 'submission.evaluate', 'submission', sub.id, { after: { result, unmet: rows.filter((r) => !r.met).map((r) => r.id), evaluationId: evaluation.id } });
    return evaluation;
  });
}

// ---------- deciding a round ----------
function decideAllocation(ctx, tx, { project, rnd, results, actor, extra = {} }) {
  const snap = tx.require('snapshots', project.snapshotId);
  const windowEnds = plusDays(ctx, snap.terms.disputeWindowDays);
  const base = { decidedAt: nowIso(ctx), decidedBy: actor.id, validCount: results.entries.length, rejectedCount: results.rejected.length, ...extra };
  if (!results.entries.length) {
    // Nobody qualified: nothing is earned, and nothing becomes revenue. The pools go back to the employer once the dispute window has passed.
    tx.update('rounds', rnd.id, { ...base, noValid: true, disputeWindowEndsAt: windowEnds, settleDueAt: windowEnds, allocationDueAt: null });
    return { allocated: false, noValid: true, settleDueAt: windowEnds };
  }
  if (results.rejected.length) {
    // Someone was rejected and may dispute: the valid set is only final after the window, so the equal split is calculated then.
    tx.update('rounds', rnd.id, { ...base, noValid: false, disputeWindowEndsAt: windowEnds, allocationDueAt: windowEnds });
    return { allocated: false, allocationDueAt: windowEnds };
  }
  tx.update('rounds', rnd.id, { ...base, noValid: false, allocationDueAt: null });
  allocateRound(ctx, tx, { project, roundNo: rnd.round, entries: results.entries, actor });
  return { allocated: true };
}
export { decideAllocation };

// Runs when the dispute window of a decided round has passed (or when a dispute is resolved): calculates the equal split.
export function allocateDecidedRoundInTx(ctx, tx, { project, rnd, actor }) {
  const results = roundResults(ctx, tx, rnd);
  if (results.pending.length) fail(ERR.PENDING_REVIEWS, 'Some submissions are still being reviewed', { participantIds: results.pending.map((e) => e.participant.id) });
  if (!results.entries.length) fail(ERR.NOT_ELIGIBLE, 'No valid submission to pay', { round: rnd.round });
  const out = allocateRound(ctx, tx, { project, roundNo: rnd.round, entries: results.entries, actor });
  tx.update('rounds', rnd.id, { allocationDueAt: null, allocatedAt: nowIso(ctx) });
  return out;
}

export async function finalizeRound(ctx, actor, { projectId, round, advance = [], winnerId = null }) {
  assertCan(actor, 'project.manage');
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    requireOwner(actor, project);
    return finalizeRoundInTx(ctx, tx, { project, round, actor, advance, winnerId });
  });
}

export function finalizeRoundInTx(ctx, tx, { project, round, actor, advance = [], winnerId = null, deemed = false }) {
  const rnd = getRound(tx, project.id, round);
  if (rnd.status !== 'UNDER_REVIEW' || rnd.decidedAt) fail(ERR.INVALID_TRANSITION, `Round ${round} is not waiting for a decision`, { status: rnd.status, decided: Boolean(rnd.decidedAt) });
  expireRevisionsInTx(ctx, tx, rnd);
  const results = roundResults(ctx, tx, rnd);
  if (results.pending.length) fail(ERR.PENDING_REVIEWS, 'Evaluate every submission before deciding the round', { participantIds: results.pending.map((e) => e.participant.id) });
  if (round === 3) return decideFinalInTx(ctx, tx, { project, rnd, results, actor, deemed });

  const snap = tx.require('snapshots', project.snapshotId);
  if (results.entries.length > 0 && results.entries.length < snap.minValidSubmissions) {
    fail(ERR.BELOW_MINIMUM_VALID, `At least ${snap.minValidSubmissions} valid submissions are needed`, { valid: results.entries.length });
  }
  const validIds = new Set(results.entries.map((e) => e.participant.id));
  let chosen = [];
  if (results.entries.length) {
    chosen = round === 1 ? [...new Set(advance)] : [winnerId].filter(Boolean);
    if (!chosen.length) fail(ERR.SELECTION_REQUIRED, round === 1 ? 'Choose who advances to Round 2' : 'Choose the final candidate', { round });
    if (round === 1 && chosen.length > snap.maxFinalists) fail(ERR.TOO_MANY_ADVANCING, `At most ${snap.maxFinalists} participants can advance`, { max: snap.maxFinalists });
    for (const id of chosen) if (!validIds.has(id)) fail(ERR.NOT_ELIGIBLE, 'Only a participant with a valid submission can be selected', { participantId: id });
  }

  const decision = decideAllocation(ctx, tx, { project, rnd, results, actor });
  const entryIds = new Set((rnd.participantIds || []));
  const participants = [...entryIds].map((id) => tx.require('participants', id));

  if (!results.entries.length) {
    participants.filter((p) => [PS.ACCEPTED, PS.FINALIST].includes(p.status)).forEach((p) => setParticipant(ctx, tx, p, PS.ELIMINATED, 'NO_VALID_SUBMISSION'));
    results.rejected.forEach((e) => notify(ctx, tx, { key: `rejected:${rnd.id}:${e.participant.workerId}`, userId: e.participant.workerId, kind: 'round_no_valid', projectId: project.id, data: { round, disputeWindowEndsAt: decision.settleDueAt } }));
    notify(ctx, tx, { key: `no-valid:${rnd.id}`, userId: project.employerId, kind: 'round_no_valid', projectId: project.id, data: { round, settleDueAt: decision.settleDueAt } });
    record(ctx, tx, actor, 'round.no_valid', 'round', rnd.id, { after: { round, rejected: results.rejected.length, settleDueAt: decision.settleDueAt } });
    return { status: 'NO_VALID', settleDueAt: decision.settleDueAt };
  }

  // who advances / is selected
  for (const p of participants) {
    if (![PS.ACCEPTED, PS.FINALIST].includes(p.status)) continue;
    if (round === 1) setParticipant(ctx, tx, p, chosen.includes(p.id) ? PS.FINALIST : PS.ELIMINATED, chosen.includes(p.id) ? 'ADVANCED' : validIds.has(p.id) ? 'NOT_SHORTLISTED' : 'NO_VALID_SUBMISSION');
    else setParticipant(ctx, tx, p, chosen.includes(p.id) ? PS.WINNER : PS.ELIMINATED, chosen.includes(p.id) ? 'SELECTED_FOR_FINAL' : validIds.has(p.id) ? 'NOT_SELECTED' : 'NO_VALID_SUBMISSION');
  }
  // one verifiable record per completed (valid) stage
  for (const e of results.entries) {
    issueRecordInTx(ctx, tx, { kind: 'ROUND_COMPLETION', project, participant: e.participant, round, submission: e.submission, evaluation: e.evaluation, advanced: chosen.includes(e.participant.id) });
  }
  const proj = tx.require('projects', project.id);
  if (round === 1) {
    transition(ctx, tx, 'project', 'projects', proj, PRJ.IN_PROGRESS);
    openRoundInTx(ctx, tx, project, 2, chosen);
  } else {
    const winner = tx.require('participants', chosen[0]);
    const win = results.entries.find((e) => e.participant.id === chosen[0]);
    issueRecordInTx(ctx, tx, { kind: 'FINAL_SELECTION', project, participant: winner, round: 3, submission: win.submission, evaluation: win.evaluation });
    transition(ctx, tx, 'project', 'projects', proj, PRJ.FINAL_DELIVERY, { winnerParticipantId: chosen[0] });
    openRoundInTx(ctx, tx, project, 3, chosen);
  }
  record(ctx, tx, actor, 'round.finalize', 'round', rnd.id, { after: { round, valid: results.entries.length, rejected: results.rejected.length, selected: chosen, allocated: decision.allocated, allocationDueAt: decision.allocationDueAt || null } });
  return { status: 'DECIDED', allocated: decision.allocated, allocationDueAt: decision.allocationDueAt || null, selected: chosen };
}

// ---------- the final delivery ----------
function decideFinalInTx(ctx, tx, { project, rnd, results, actor, deemed }) {
  const winner = results.entries[0] || results.rejected[0];
  if (!winner) fail(ERR.NOT_EVALUATED, 'The final delivery has not been submitted', { round: 3 });
  if (results.entries.length) return acceptFinalInTx(ctx, tx, { project, rnd, results, actor, deemed });
  return failFinalDeliveryInTx(ctx, tx, { project, rnd, actor, reason: 'FINAL_DELIVERY_REJECTED' });
}

export function acceptFinalInTx(ctx, tx, { project, rnd, results, actor, deemed = false }) {
  tx.update('rounds', rnd.id, { decidedAt: nowIso(ctx), decidedBy: actor.id, validCount: 1, rejectedCount: 0, noValid: false, accepted: true, deemed, allocationDueAt: null });
  const [alloc] = allocateRound(ctx, tx, { project, roundNo: 3, entries: results.entries, actor });
  const winner = tx.require('participants', results.entries[0].participant.id);
  const proj = tx.require('projects', project.id);
  transition(ctx, tx, 'project', 'projects', proj, PRJ.COMPLETED, { completedAt: nowIso(ctx) });
  issueRecordInTx(ctx, tx, { kind: 'PROJECT_COMPLETION', project, participant: winner, round: 3, submission: results.entries[0].submission, evaluation: results.entries[0].evaluation });
  notify(ctx, tx, { key: `final-accepted:${rnd.id}:${winner.workerId}`, userId: winner.workerId, kind: 'final_accepted', projectId: project.id, data: { amount: alloc.amount } });
  record(ctx, tx, actor, deemed ? 'final.deemed_accepted' : 'final.accepted', 'round', rnd.id, { after: { allocationId: alloc.id, amount: alloc.amount, deemed } });
  return { status: 'COMPLETED', allocationId: alloc.id, amount: alloc.amount, deemed };
}

export function failFinalDeliveryInTx(ctx, tx, { project, rnd, actor, reason }) {
  const snap = tx.require('snapshots', project.snapshotId);
  let cur = getRound(tx, project.id, 3);
  if (cur.status === 'OPEN') cur = transition(ctx, tx, 'round', 'rounds', cur, 'SUBMISSION_CLOSED', { closedAt: nowIso(ctx) });
  if (cur.status === 'SUBMISSION_CLOSED') cur = transition(ctx, tx, 'round', 'rounds', cur, 'UNDER_REVIEW', { reviewDeadline: plusDays(ctx, snap.terms.reviewDays) });
  const windowEnds = plusDays(ctx, snap.terms.disputeWindowDays);
  const settleDueAt = new Date(Date.parse(windowEnds) + snap.terms.reviewDays * DAY_MS).toISOString();
  tx.update('rounds', cur.id, { decidedAt: nowIso(ctx), decidedBy: actor.id, validCount: 0, noValid: true, failedDelivery: true, failureReason: reason, disputeWindowEndsAt: windowEnds, settleDueAt, allocationDueAt: null });
  for (const pid of cur.participantIds || []) {
    const p = tx.require('participants', pid);
    if (p.status === PS.WINNER) setParticipant(ctx, tx, p, PS.FAILED_DELIVERY, reason);
    notify(ctx, tx, { key: `final-failed:${cur.id}:${p.workerId}`, userId: p.workerId, kind: 'final_failed', projectId: project.id, data: { reason, disputeWindowEndsAt: windowEnds } });
  }
  notify(ctx, tx, { key: `final-failed-employer:${cur.id}`, userId: project.employerId, kind: 'final_failed', projectId: project.id, data: { reason, canReplace: Boolean(snap.terms.finalistReplacement), settleDueAt } });
  record(ctx, tx, actor, 'final.failed', 'round', cur.id, { after: { reason, disputeWindowEndsAt: windowEnds, settleDueAt } });
  return { status: 'FINAL_FAILED', disputeWindowEndsAt: windowEnds, settleDueAt };
}

// After a failed final delivery the employer either replaces the finalist (only if that was agreed BEFORE funding) or settles with a refund.
export async function resolveFailedDelivery(ctx, actor, { projectId, action, participantId = null }) {
  assertCan(actor, 'project.manage');
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    requireOwner(actor, project);
    const rnd = getRound(tx, projectId, 3);
    if (!rnd.failedDelivery || rnd.status !== 'UNDER_REVIEW') fail(ERR.INVALID_TRANSITION, 'There is no failed final delivery to resolve', { status: rnd.status });
    if (Date.parse(rnd.disputeWindowEndsAt) > nowMs(ctx)) fail(ERR.WINDOW_STILL_OPEN, 'The worker can still dispute until the review window ends', { disputeWindowEndsAt: rnd.disputeWindowEndsAt });
    const snap = tx.require('snapshots', project.snapshotId);
    if (action === 'REFUND') {
      const refund = settleUnearnedInTx(ctx, tx, { project, fromRound: 3, caseCode: 'G', reason: 'No successful final delivery', actor });
      return { status: 'SETTLED', refundId: refund?.id || null };
    }
    if (action !== 'REPLACE') fail(ERR.INVALID_INPUT, 'Choose REPLACE or REFUND', { action });
    if (!snap.terms.finalistReplacement) fail(ERR.REPLACEMENT_NOT_ALLOWED, 'Replacing the finalist was not agreed before the project was funded', {});
    const r2 = getRound(tx, projectId, 2);
    const runnerUps = roundResults(ctx, tx, r2).entries.filter((e) => e.participant.status === PS.ELIMINATED && e.participant.statusReason === 'NOT_SELECTED');
    const pick = runnerUps.find((e) => e.participant.id === participantId);
    if (!pick) fail(ERR.NOT_ELIGIBLE, 'Choose a finalist whose Round 2 submission was valid', { eligible: runnerUps.map((e) => e.participant.id) });
    setParticipant(ctx, tx, pick.participant, PS.WINNER, 'REPLACEMENT');
    issueRecordInTx(ctx, tx, { kind: 'FINAL_SELECTION', project, participant: pick.participant, round: 3, submission: pick.submission, evaluation: pick.evaluation });
    const replacements = (rnd.replacements || 0) + 1;
    transition(ctx, tx, 'round', 'rounds', rnd, 'OPEN', {
      participantIds: [pick.participant.id], deadline: new Date(nowMs(ctx) + rnd.days * DAY_MS).toISOString(), cureUsed: false, decidedAt: null, noValid: false, failedDelivery: false,
      disputeWindowEndsAt: null, settleDueAt: null, replacements, reviewDeadline: null,
    });
    tx.update('projects', project.id, { winnerParticipantId: pick.participant.id });
    notify(ctx, tx, { key: `replacement:${rnd.id}:${replacements}`, userId: pick.participant.workerId, kind: 'selected_for_final', projectId, data: { replacement: true } });
    record(ctx, tx, actor, 'final.replacement', 'round', rnd.id, { after: { participantId: pick.participant.id, replacements }, reason: 'Finalist replacement agreed in advance' });
    return { status: 'REPLACED', participantId: pick.participant.id };
  });
}

// Worker-facing helpers -------------------------------------------------------------------------
export const withdraw = async (ctx, actor, { projectId }) => {
  assertCan(actor, 'project.apply');
  return ctx.store.tx(async (tx) => {
    const p = tx.find('participants', (x) => x.projectId === projectId && x.workerId === actor.id);
    if (!p) fail(ERR.NOT_PARTICIPANT, 'You did not apply to this project', { projectId });
    if (![PS.APPLIED, PS.ACCEPTED, PS.FINALIST].includes(p.status)) fail(ERR.INVALID_TRANSITION, `A ${p.status} participant cannot withdraw`, { status: p.status });
    const open = tx.list('rounds', (r) => r.projectId === projectId && (r.participantIds || []).includes(p.id) && ['OPEN', 'UNDER_REVIEW'].includes(r.status) && !r.decidedAt);
    for (const r of open) {
      if (currentSubmission(tx, p.id, r.round)) fail(ERR.NOT_ELIGIBLE, 'You already submitted work for the current round: it will be reviewed and paid if valid', { round: r.round });
    }
    const next = setParticipant(ctx, tx, p, PS.WITHDRAWN, 'WITHDRAWN_BY_WORKER');
    record(ctx, tx, actor, 'participant.withdraw', 'participant', p.id, {});
    return next;
  });
};
