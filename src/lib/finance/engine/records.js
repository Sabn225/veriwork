// Digital Experience Card records: one verifiable record per accepted stage.
//
//   content integrity   SHA-256 of the canonical record payload
//   authenticity        an ECDSA P-256 signature over that hash, made server-side with a key that never leaves the signer (crypto.js)
//   verification        a public identifier (printed as a QR code) that looks the record up, re-checks hash and signature, and reports revocation
//
// What a record says is limited to what happened: "completed Round 1 and met the requirements". Only the winner of an accepted final
// delivery receives a PROJECT_COMPLETION record, so nobody holds a full-project certificate for having finished Round 1.
import { ERR, RECORD_STATUS } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { hashRecord } from '../sha256.js';
import { deny, isStaff, requireProjectRelation, requireSignedIn } from './access.js';
import { nowIso, record } from './kit.js';

export const RECORD_KINDS = ['ROUND_COMPLETION', 'FINAL_SELECTION', 'PROJECT_COMPLETION'];

export function issueRecordInTx(ctx, tx, { kind, project, participant, round, submission, evaluation, advanced = false }) {
  if (!RECORD_KINDS.includes(kind)) fail(ERR.INVALID_INPUT, `Unknown record type ${kind}`, { kind });
  if (kind === 'PROJECT_COMPLETION') {
    const finalAlloc = tx.find('allocations', (a) => a.projectId === project.id && a.round === 3 && a.participantId === participant.id && a.kind === 'ROUND_PAYOUT');
    if (participant.status !== 'WINNER' || !finalAlloc) fail(ERR.COMPLETION_NOT_EARNED, 'A project-completion record is only issued for an accepted final delivery', { participantId: participant.id, status: participant.status });
  }
  const dup = tx.find('records', (r) => r.projectId === project.id && r.workerId === participant.workerId && r.kind === kind && (kind === 'PROJECT_COMPLETION' || r.round === round));
  if (dup) return dup;
  const criteria = evaluation?.criteria || [];
  const payload = {
    v: 1, kind, workerId: participant.workerId, projectId: project.id, employerId: project.employerId, category: project.category, skills: project.skills, round,
    deliverables: (submission?.files || []).map((f) => ({ name: f.name, sha256: f.sha256 })),
    evaluation: {
      result: !evaluation ? 'NOT_APPLICABLE' : evaluation.basis === 'DEEMED_ACCEPTANCE' ? 'DEEMED_ACCEPTED' : 'MEETS_REQUIREMENTS',
      basis: evaluation?.basis || null, criteriaMet: criteria.filter((c) => c.met).length, criteriaTotal: criteria.length,
    },
    advancedToNextRound: Boolean(advanced), completedAt: nowIso(ctx),
  };
  const verificationId = ctx.ids.verification();
  return tx.insert('records', {
    id: ctx.ids.next('rec'), verificationId, kind, workerId: participant.workerId, projectId: project.id, employerId: project.employerId, round,
    payload: { ...payload, verificationId }, contentHash: hashRecord({ ...payload, verificationId }),
    status: RECORD_STATUS.PENDING_SIGNATURE, signature: null, keyId: null, signedAt: null, createdAt: nowIso(ctx), revokedAt: null, revokedReason: null, revokedBy: null,
  });
}

// Signs every record still waiting for a signature. Signing is asynchronous (WebCrypto) so it runs outside the finance transactions.
export async function signPendingRecords(ctx) {
  if (!ctx.signer) return { signed: 0, pending: await ctx.store.read(async (tx) => tx.count('records', (r) => r.status === RECORD_STATUS.PENDING_SIGNATURE)) };
  const pending = await ctx.store.read(async (tx) => tx.list('records', (r) => r.status === RECORD_STATUS.PENDING_SIGNATURE));
  let signed = 0;
  for (const r of pending) {
    const signature = await ctx.signer.sign(r.contentHash);
    await ctx.store.tx(async (tx) => {
      const cur = tx.require('records', r.id);
      if (cur.status !== RECORD_STATUS.PENDING_SIGNATURE) return;
      tx.update('records', r.id, { status: RECORD_STATUS.ISSUED, signature, keyId: ctx.signer.keyId, signedAt: nowIso(ctx) });
      signed += 1;
    });
  }
  return { signed, pending: 0 };
}

export async function revokeRecord(ctx, actor, { recordId, reason }) {
  assertCan(actor, 'record.revoke');
  if (String(reason || '').trim().length < 10) fail(ERR.INVALID_INPUT, 'Give the reason for revoking this record', { field: 'reason' });
  return ctx.store.tx(async (tx) => {
    const rec = tx.require('records', recordId);
    if (rec.status === RECORD_STATUS.REVOKED) return rec;
    const next = tx.update('records', recordId, { status: RECORD_STATUS.REVOKED, revokedAt: nowIso(ctx), revokedReason: reason.trim(), revokedBy: actor.id });
    record(ctx, tx, actor, 'record.revoke', 'record', recordId, { before: { status: rec.status }, after: { status: 'REVOKED' }, reason });
    return next;
  });
}

// Admin re-issue entry point. It enforces the same rule as the automatic path — you only hold what you earned — by requiring the
// accepted work the record would describe: a round record needs an accepted submission in that round, a final selection needs the
// worker to be the project's winner, and a completion record needs the accepted final delivery (checked in issueRecordInTx).
const latestEvaluationOf = (tx, submissionId) => tx.list('evaluations', (e) => e.submissionId === submissionId).sort((a, b) => b.seq - a.seq)[0];
const acceptedSubmission = (tx, participantId, round) => tx
  .list('submissions', (s) => s.participantId === participantId && s.round === round && s.status === 'VALID')
  .sort((a, b) => b.version - a.version)[0];

export async function issueRecord(ctx, actor, { projectId, workerId, kind, round = null }) {
  assertCan(actor, 'record.revoke');
  if (!RECORD_KINDS.includes(kind)) fail(ERR.INVALID_INPUT, `Unknown record type ${kind}`, { kind });
  return ctx.store.tx(async (tx) => {
    const project = tx.require('projects', projectId);
    const participant = tx.find('participants', (p) => p.projectId === projectId && p.workerId === workerId);
    if (!participant) fail(ERR.NOT_PARTICIPANT, 'This worker did not take part in the project', { projectId, workerId });
    let stage = round;
    let submission = null;
    if (kind === 'ROUND_COMPLETION') {
      if (![1, 2].includes(round)) fail(ERR.INVALID_INPUT, 'A round record is issued for Round 1 or Round 2; the final delivery earns the project-completion record', { field: 'round' });
      submission = acceptedSubmission(tx, participant.id, round);
      if (!submission) fail(ERR.COMPLETION_NOT_EARNED, 'This worker has no accepted submission in that round', { projectId, workerId, round });
    } else if (kind === 'FINAL_SELECTION') {
      if (project.winnerParticipantId !== participant.id) fail(ERR.COMPLETION_NOT_EARNED, 'This worker was not selected for the final delivery', { projectId, workerId });
      stage = 3;
      submission = acceptedSubmission(tx, participant.id, 2);
    } else {
      stage = 3;
      submission = acceptedSubmission(tx, participant.id, 3);
    }
    const rec = issueRecordInTx(ctx, tx, { kind, project, participant, round: stage, submission, evaluation: submission ? latestEvaluationOf(tx, submission.id) : null });
    record(ctx, tx, actor, 'record.issue', 'record', rec.id, { after: { kind, workerId, projectId } });
    return rec;
  });
}

const paymentStateFor = (tx, rec) => {
  if (rec.round == null && rec.kind !== 'PROJECT_COMPLETION') return null;
  const round = rec.kind === 'PROJECT_COMPLETION' ? 3 : rec.round;
  const payout = tx.list('payouts', (p) => p.projectId === rec.projectId && p.workerId === rec.workerId && p.round === round).sort((a, b) => b.attempt - a.attempt)[0];
  return payout ? payout.status : 'NOT_ALLOCATED';
};

// Public lookup: re-computes the hash, checks the signature, reports revocation and the live payment state of the stage.
export async function verifyRecord(ctx, { verificationId }) {
  const row = await ctx.store.read(async (tx) => {
    const r = tx.byUnique('records', 'verification', String(verificationId || '').trim().toUpperCase());
    return r ? { ...r, paymentState: paymentStateFor(tx, r) } : null;
  });
  if (!row) return { found: false, verdict: 'NOT_FOUND' };
  return describe(ctx, row);
}

async function describe(ctx, row) {
  const hashOk = hashRecord(row.payload) === row.contentHash;
  const signatureOk = row.signature && ctx.signer ? await ctx.signer.verify(row.contentHash, row.signature, row.keyId) : false;
  let verdict = 'VALID';
  if (row.status === RECORD_STATUS.REVOKED) verdict = 'REVOKED';
  else if (!hashOk || (row.signature && !signatureOk)) verdict = 'TAMPERED';
  else if (row.status !== RECORD_STATUS.ISSUED) verdict = 'UNSIGNED';
  return {
    found: true, verdict, status: row.status, kind: row.kind, round: row.round, verificationId: row.verificationId,
    payload: row.payload, contentHash: row.contentHash, hashOk, signatureOk, signature: row.signature, keyId: row.keyId, signedAt: row.signedAt,
    revokedAt: row.revokedAt, revokedReason: row.revokedReason, paymentState: row.paymentState ?? null,
  };
}

// Verifies a credential document someone hands over (the JSON of a card): the document is checked against the keys we trust,
// then against our records for revocation. A document that merely CLAIMS to be signed proves nothing.
export async function verifyDocument(ctx, doc) {
  if (!doc || typeof doc !== 'object' || !doc.payload || !doc.contentHash) return { found: false, verdict: 'MALFORMED' };
  const hashOk = hashRecord(doc.payload) === doc.contentHash;
  const signatureOk = doc.signature && ctx.signer ? await ctx.signer.verify(doc.contentHash, doc.signature, doc.keyId) : false;
  const stored = await ctx.store.read(async (tx) => tx.byUnique('records', 'verification', doc.payload.verificationId) || null);
  let verdict = 'VALID';
  if (!hashOk || !signatureOk) verdict = 'TAMPERED';
  else if (!stored) verdict = 'UNKNOWN_RECORD';
  else if (stored.status === RECORD_STATUS.REVOKED) verdict = 'REVOKED';
  else if (stored.contentHash !== doc.contentHash) verdict = 'TAMPERED';
  return { found: Boolean(stored), verdict, hashOk, signatureOk, revokedReason: stored?.revokedReason || null };
}

// Staff see every record; a worker their own; an employer the records of a project of theirs. (Anyone can verify a record they were given.)
export const listRecords = (ctx, actor, filter = {}) => ctx.store.read(async (tx) => {
  requireSignedIn(actor);
  if (!isStaff(actor)) {
    if (actor.role === 'worker') { if (filter.workerId && filter.workerId !== actor.id) deny(actor, 'these records'); }
    else if (!filter.projectId) deny(actor, 'these records');
    else requireProjectRelation(tx, actor, tx.require('projects', filter.projectId), ['owner', 'evaluator'], 'the records of this project');
  }
  const workerId = !isStaff(actor) && actor.role === 'worker' ? actor.id : filter.workerId;
  return tx.list('records', (r) => (!workerId || r.workerId === workerId) && (!filter.projectId || r.projectId === filter.projectId))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
});
