// Allocations and payouts.
//
//   allocation   what a worker EARNED in a round (immutable amount, created when the employer approves the round)
//   payout       one ATTEMPT to pay an allocation. A failed attempt stays on record and a retry is a new attempt, so an
//                allocation can never disappear because a transfer failed, and can never be paid twice.
//
// Money path:  talent pool --(approval)--> worker payable --(provider-confirmed transfer)--> out of custody.
import { ACCT, ERR, pool, workerPayable } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { splitEqual, sum } from '../money.js';
import { HOUR_MS } from '../clock.js';
import { guarded, registerExecutor } from './approvals.js';
import { raiseException } from './funding.js';
import { C, D, getProject, getRound, notify, nowIso, nowMs, policiesAt, record, requireProvider, transition } from './kit.js';
import { deny, isStaff } from './access.js';
import { grantFinalLicense } from './rights.js';

// ---------- creating allocations ----------
// entries: [{ participant, submission, evaluation }] in payout order (earliest valid submission first: it receives the 1-VND remainder units).
export function allocateRound(ctx, tx, { project, roundNo, entries, actor, kind = 'ROUND_PAYOUT' }) {
  const rnd = getRound(tx, project.id, roundNo);
  const held = ctx.ledger.balance(tx, pool(project.id, roundNo));
  if (held < rnd.poolAmount) fail(ERR.PAYOUT_EXCEEDS_POOL, 'The round pool no longer holds the agreed amount', { held, poolAmount: rnd.poolAmount });
  const amounts = splitEqual(rnd.poolAmount, entries.length);
  const base = Math.floor(rnd.poolAmount / entries.length);
  const out = entries.map((e, i) => {
    const alloc = tx.insert('allocations', {
      id: ctx.ids.next('alc'), projectId: project.id, round: roundNo, participantId: e.participant.id, workerId: e.participant.workerId,
      submissionId: e.submission.id, evaluationId: e.evaluation.id, amount: amounts[i], currency: project.currency, kind,
      poolAmount: rnd.poolAmount, validCount: entries.length, rank: i + 1, remainderUnit: amounts[i] - base, status: 'ALLOCATED', payoutId: null, createdAt: nowIso(ctx),
    });
    ctx.ledger.post(tx, {
      kind: 'PAYOUT_APPROVED', actorId: actor?.id || 'system', idempotencyKey: `alloc:${alloc.id}`, memo: `Round ${roundNo} earnings`,
      refs: { projectId: project.id, round: roundNo, allocationId: alloc.id, workerId: alloc.workerId, participantId: alloc.participantId },
      lines: [D(pool(project.id, roundNo), alloc.amount), C(workerPayable(project.id), alloc.amount)],
    });
    const payout = createPayoutRow(ctx, tx, alloc, 1);
    return tx.update('allocations', alloc.id, { payoutId: payout.id });
  });
  let current = getRound(tx, project.id, roundNo);
  current = transition(ctx, tx, 'round', 'rounds', current, 'APPROVED', { validCount: entries.length, allocatedAmount: sum(amounts), approvedAt: nowIso(ctx) });
  transition(ctx, tx, 'round', 'rounds', current, 'PAYOUT_PENDING');
  record(ctx, tx, actor, 'round.allocated', 'round', current.id, { after: { round: roundNo, validCount: entries.length, poolAmount: rnd.poolAmount, amounts } });
  return out;
}

export function createPayoutRow(ctx, tx, alloc, attempt) {
  return tx.insert('payouts', {
    id: ctx.ids.next('pyo'), allocationId: alloc.id, projectId: alloc.projectId, round: alloc.round, workerId: alloc.workerId,
    amount: alloc.amount, currency: alloc.currency, status: 'PAYOUT_PENDING', attempt, idempotencyKey: `payout:${alloc.id}:${attempt}`,
    providerId: null, providerRef: null, failureReason: null, failedAt: null, paidAt: null, processingAt: null, bankReference: null,
    needsReconciliation: false, releasedBy: null, note: null, manualInstruction: null, destinationId: null, createdAt: nowIso(ctx),
  });
}

// Keeps the round's payout status honest: PAID only when every allocation of the round is confirmed paid.
export function refreshRoundPayoutStatus(ctx, tx, projectId, roundNo) {
  const rnd = getRound(tx, projectId, roundNo);
  if (rnd.status !== 'PAYOUT_PENDING' && rnd.status !== 'PAYOUT_PROCESSING') return rnd;
  const allocs = tx.list('allocations', (a) => a.projectId === projectId && a.round === roundNo && a.status !== 'SUPERSEDED');
  if (!allocs.length) return rnd;
  const payouts = tx.list('payouts', (p) => p.projectId === projectId && p.round === roundNo);
  let to = 'PAYOUT_PENDING';
  if (allocs.every((a) => a.status === 'PAID')) to = 'PAID';
  else if (payouts.some((p) => p.status === 'PROCESSING')) to = 'PAYOUT_PROCESSING';
  if (to === rnd.status) return rnd;
  return transition(ctx, tx, 'round', 'rounds', rnd, to, to === 'PAID' ? { paidAt: nowIso(ctx) } : {});
}

// ---------- payout destinations ----------
export const BANKS = Object.freeze([
  // Listed so the form has something to choose from. NAPAS bank identification numbers: confirm against the current NAPAS list before production.
  { code: 'VCB', bin: '970436', name: 'Vietcombank' }, { code: 'BIDV', bin: '970418', name: 'BIDV' }, { code: 'CTG', bin: '970415', name: 'VietinBank' },
  { code: 'AGR', bin: '970405', name: 'Agribank' }, { code: 'TCB', bin: '970407', name: 'Techcombank' }, { code: 'MB', bin: '970422', name: 'MB Bank' },
  { code: 'ACB', bin: '970416', name: 'ACB' }, { code: 'VPB', bin: '970432', name: 'VPBank' }, { code: 'TPB', bin: '970423', name: 'TPBank' },
  { code: 'STB', bin: '970403', name: 'Sacombank' },
]);

// "Nguyễn Văn A" and "NGUYEN VAN A" are the same name; word order does not matter ("A Nguyen Van" is how some banks print it).
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
export function namesMatch(a, b) {
  const tokens = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean).sort().join(' ');
  return tokens(a) !== '' && tokens(a) === tokens(b);
}

const publicDestination = (d) => (d ? {
  id: d.id, workerId: d.workerId, bankCode: d.bankCode, accountName: d.accountName, last4: d.last4, status: d.status, active: d.active,
  createdAt: d.createdAt, eligibleAt: d.eligibleAt, verifiedAt: d.verifiedAt, verifiedBy: d.verifiedBy, nameMatches: d.nameMatches,
} : null);

export const activeDestination = (tx, workerId) => tx.find('destinations', (d) => d.workerId === workerId && d.active);

export async function setPayoutDestination(ctx, actor, { bankCode, accountNumber, accountName }) {
  assertCan(actor, 'project.apply');
  if (!ctx.crypto) fail(ERR.NOT_CONFIGURED, 'FINANCE_DATA_KEY is not configured: bank details cannot be stored without encryption', {});
  const number = String(accountNumber || '').replace(/\s+/g, '');
  if (!/^\d{6,20}$/.test(number)) fail(ERR.INVALID_INPUT, 'Enter the account number using digits only (6 to 20).', { field: 'accountNumber' });
  if (!/^[A-Za-z0-9]{2,12}$/.test(String(bankCode || ''))) fail(ERR.INVALID_INPUT, 'Choose the bank.', { field: 'bankCode' });
  if (String(accountName || '').trim().length < 2) fail(ERR.INVALID_INPUT, 'Enter the account holder name exactly as the bank shows it.', { field: 'accountName' });
  const ciphertext = await ctx.crypto.encrypt(number);
  const fingerprint = ctx.crypto.fingerprint(`${bankCode}:${number}`);
  return ctx.store.tx(async (tx) => {
    const settings = policiesAt(tx, nowMs(ctx)).settings;
    const previous = activeDestination(tx, actor.id);
    if (previous) tx.update('destinations', previous.id, { active: false, supersededAt: nowIso(ctx) });
    const dest = tx.insert('destinations', {
      id: ctx.ids.next('dst'), workerId: actor.id, legalName: actor.name || '', bankCode, accountName: String(accountName).trim(), last4: number.slice(-4), ciphertext, fingerprint,
      status: 'UNVERIFIED', active: true, createdAt: nowIso(ctx), eligibleAt: new Date(nowMs(ctx) + settings.destinationCoolingHours * HOUR_MS).toISOString(),
      verifiedAt: null, verifiedBy: null, nameMatches: namesMatch(actor.name, accountName), supersededAt: null,
    });
    // fraud signals: the same account behind two workers, or a destination changed while money is waiting to be paid
    const shared = tx.list('destinations', (d) => d.fingerprint === fingerprint && d.workerId !== actor.id && d.active);
    if (shared.length) flag(ctx, tx, { type: 'SHARED_DESTINATION', severity: 'HIGH', workerId: actor.id, note: `Same bank account as ${shared.map((d) => d.workerId).join(', ')}` });
    if (previous && tx.count('payouts', (p) => p.workerId === actor.id && p.status === 'PAYOUT_PENDING')) {
      flag(ctx, tx, { type: 'DESTINATION_CHANGED_WITH_PENDING_PAYOUT', severity: 'MEDIUM', workerId: actor.id, note: 'Payout destination changed while a payout is waiting.' });
    }
    record(ctx, tx, actor, 'destination.set', 'destination', dest.id, { after: { bankCode, last4: dest.last4, status: dest.status, nameMatches: dest.nameMatches } });
    return publicDestination(dest);
  });
}

export async function verifyDestination(ctx, actor, { destinationId, overrideReason = '' }) {
  assertCan(actor, 'finance.destination.verify');
  return ctx.store.tx(async (tx) => {
    const dest = tx.require('destinations', destinationId);
    if (!dest.nameMatches && String(overrideReason).trim().length < 10) {
      fail(ERR.DESTINATION_NOT_VERIFIED, 'The account holder name does not match the worker name: give a reason to verify anyway', { destinationId });
    }
    const next = tx.update('destinations', dest.id, { status: 'VERIFIED', verifiedAt: nowIso(ctx), verifiedBy: actor.id });
    record(ctx, tx, actor, 'destination.verify', 'destination', dest.id, { before: { status: dest.status }, after: { status: 'VERIFIED' }, reason: overrideReason || null });
    return publicDestination(next);
  });
}

export const getDestination = (ctx, actor, workerId) => {
  if (!(actor?.id === workerId || isStaff(actor))) deny(actor, 'this payout destination');
  return ctx.store.read(async (tx) => publicDestination(activeDestination(tx, workerId)));
};

export function flag(ctx, tx, { type, severity, workerId = null, projectId = null, note }) {
  const dup = tx.find('fraud_flags', (f) => f.type === type && f.workerId === workerId && f.projectId === projectId && f.status === 'OPEN');
  if (dup) return dup;
  return tx.insert('fraud_flags', { id: ctx.ids.next('flg'), type, severity, workerId, projectId, note, status: 'OPEN', at: nowIso(ctx), reviewedBy: null, reviewedAt: null });
}

export async function reviewFlag(ctx, actor, { flagId, note = '' }) {
  assertCan(actor, 'finance.destination.verify');
  return ctx.store.tx(async (tx) => {
    const f = tx.require('fraud_flags', flagId);
    const next = tx.update('fraud_flags', flagId, { status: 'CLEARED', reviewedBy: actor.id, reviewedAt: nowIso(ctx) });
    record(ctx, tx, actor, 'fraud_flag.clear', 'fraud_flag', flagId, { before: { status: f.status }, after: { status: 'CLEARED' }, reason: note });
    return next;
  });
}

// ---------- releasing payouts ----------
function blockReason(ctx, tx, payout) {
  const dest = activeDestination(tx, payout.workerId);
  if (!dest) return ERR.NO_DESTINATION;
  if (dest.status !== 'VERIFIED') return ERR.DESTINATION_NOT_VERIFIED;
  if (Date.parse(dest.eligibleAt) > nowMs(ctx)) return ERR.DESTINATION_COOLING;
  if (tx.find('fraud_flags', (f) => f.status === 'OPEN' && f.severity === 'HIGH' && f.workerId === payout.workerId)) return 'FRAUD_REVIEW';
  return null;
}

// Marks the releasable payouts as PROCESSING (inside the caller's transaction). Nothing leaves the building yet.
function beginRelease(ctx, tx, actor, { projectId, round }) {
  const project = getProject(tx, projectId);
  const rnd = getRound(tx, projectId, round);
  if (rnd.status !== 'PAYOUT_PENDING' && rnd.status !== 'PAYOUT_PROCESSING') fail(ERR.INVALID_TRANSITION, `Round ${round} has no payouts waiting`, { status: rnd.status });
  const pending = tx.list('payouts', (p) => p.projectId === projectId && p.round === round && p.status === 'PAYOUT_PENDING');
  const releasable = []; const blocked = [];
  for (const p of pending) {
    const why = blockReason(ctx, tx, p);
    if (why) blocked.push({ payoutId: p.id, workerId: p.workerId, reason: why }); else releasable.push(p);
  }
  const providerId = ctx.config?.payoutProviderId || project.providerId;
  // The destination that was verified at release is the one that is paid, even if the worker changes it a minute later.
  const started = releasable.map((p) => tx.update('payouts', p.id, { status: 'PROCESSING', processingAt: nowIso(ctx), releasedBy: actor.id, providerId, destinationId: activeDestination(tx, p.workerId).id }));
  if (started.length) refreshRoundPayoutStatus(ctx, tx, projectId, round);
  record(ctx, tx, actor, 'payout.release', 'round', rnd.id, { after: { round, released: started.map((p) => p.id), blocked } });
  return { payouts: started, blocked, providerId };
}

export async function releasePayouts(ctx, actor, { projectId, round }) {
  assertCan(actor, 'finance.payout.release');
  const begun = await ctx.store.tx(async (tx) => {
    const preview = tx.list('payouts', (p) => p.projectId === projectId && p.round === round && p.status === 'PAYOUT_PENDING' && !blockReason(ctx, tx, p));
    const total = sum(preview.map((p) => p.amount));
    const threshold = policiesAt(tx, nowMs(ctx)).settings.releaseSecondApprovalMin;
    return guarded(ctx, tx, actor, {
      required: preview.length > 0 && total >= threshold, kind: 'PAYOUT_RELEASE', amount: total, payload: { projectId, round },
      summary: `Release ${preview.length} payout(s) of round ${round}: ${total}`,
    }, () => beginRelease(ctx, tx, actor, { projectId, round }));
  });
  if (begun.status === 'APPROVAL_REQUIRED') return begun;
  const results = await executeRelease(ctx, actor, begun);
  return { status: results.length ? 'RELEASED' : 'NONE_RELEASED', blocked: begun.blocked, results };
}

registerExecutor('PAYOUT_RELEASE', async (ctx, tx, { maker, payload }) => {
  const begun = beginRelease(ctx, tx, maker, payload);
  return { result: { released: begun.payouts.length, blocked: begun.blocked }, after: () => executeRelease(ctx, maker, begun) };
});

// Phase 2 + 3 for each payout: call the provider outside any transaction, then record what it said.
async function executeRelease(ctx, actor, { payouts, providerId }) {
  const results = [];
  for (const p of payouts) {
    const provider = requireProvider(ctx, providerId);
    let response;
    try {
      const destination = await ctx.store.read(async (tx) => {
        const d = tx.get('destinations', p.destinationId);
        return d ? { id: d.id, bankCode: d.bankCode, accountName: d.accountName, last4: d.last4, ciphertext: d.ciphertext } : null;
      });
      const plain = destination ? { ...destination, accountNumber: await ctx.crypto.decrypt(destination.ciphertext) } : null;
      if (plain) delete plain.ciphertext;
      response = await provider.initiatePayout({ payoutId: p.id, amount: p.amount, currency: p.currency, reference: `VWPAY${p.id.slice(-6)}`, destination: plain, idempotencyKey: p.idempotencyKey });
    } catch (e) {
      // The outcome is unknown (the provider may or may not have acted): never retry blindly, hold for reconciliation.
      await ctx.store.tx(async (tx) => {
        tx.update('payouts', p.id, { needsReconciliation: true, note: `Provider call failed: ${String(e?.message || e).slice(0, 160)}` });
        raiseException(ctx, tx, { type: 'PAYOUT_PROVIDER_ERROR', projectId: p.projectId, expected: p.amount, providerId, note: `Payout ${p.id}: result unknown, verify with the provider before retrying.` });
      });
      results.push({ payoutId: p.id, status: 'UNKNOWN' });
      continue;
    }
    await ctx.store.tx(async (tx) => {
      const current = tx.require('payouts', p.id);
      if (response.status === 'FAILED') {
        applyPayoutResultInTx(ctx, tx, { payout: current, status: 'FAILED', reason: response.reason || 'PROVIDER_REJECTED', actor });
        return;
      }
      tx.update('payouts', p.id, { providerRef: response.providerRef || null, manualInstruction: response.instruction || null });
      tx.insert('provider_txns', {
        id: ctx.ids.next('ptx'), providerId, kind: 'PAYOUT', ownerId: p.id, providerRef: response.providerRef || null, amount: p.amount, currency: p.currency, fee: 0,
        status: response.status === 'MANUAL_REQUIRED' ? 'MANUAL_REQUIRED' : 'PROCESSING', rawStatus: response.status, idempotencyKey: p.idempotencyKey, createdAt: nowIso(ctx), confirmedAt: null, reconciledAt: null, bankReference: null,
      });
      if (response.status === 'PAID') applyPayoutResultInTx(ctx, tx, { payout: tx.require('payouts', p.id), status: 'PAID', bankReference: response.bankReference || null, actor });
    });
    results.push({ payoutId: p.id, status: response.status });
  }
  return results;
}

// Final outcome of a payout attempt, from a provider event or a manual bank confirmation. Runs inside the caller's transaction.
export function applyPayoutResultInTx(ctx, tx, { payout, status, bankReference = null, providerFee = 0, reason = null, actor }) {
  if (status === 'PAID') {
    transition(ctx, tx, 'payout', 'payouts', payout, 'PAID', { paidAt: nowIso(ctx), bankReference, needsReconciliation: false });
    ctx.ledger.post(tx, {
      kind: 'PAYOUT_PAID', actorId: actor?.id || 'system', idempotencyKey: `paid:${payout.id}`, memo: `Round ${payout.round} payout confirmed`,
      refs: { projectId: payout.projectId, round: payout.round, allocationId: payout.allocationId, payoutId: payout.id, workerId: payout.workerId, bankReference },
      lines: [D(workerPayable(payout.projectId), payout.amount), C(ACCT.CUSTODY, payout.amount)],
    });
    if (providerFee > 0) {
      ctx.ledger.post(tx, {
        kind: 'PROVIDER_FEE_RECORDED', actorId: actor?.id || 'system', idempotencyKey: `pfee:${payout.id}`, refs: { projectId: payout.projectId, payoutId: payout.id },
        lines: [D(ACCT.EXP_PROCESSING, providerFee), C(ACCT.PROVIDER_FEES_PAYABLE, providerFee)],
      });
    }
    tx.update('allocations', payout.allocationId, { status: 'PAID' });
    const ptx = tx.find('provider_txns', (t) => t.kind === 'PAYOUT' && t.ownerId === payout.id);
    if (ptx) tx.update('provider_txns', ptx.id, { status: 'CONFIRMED', confirmedAt: nowIso(ctx), bankReference, fee: providerFee });
    const rnd = refreshRoundPayoutStatus(ctx, tx, payout.projectId, payout.round);
    const alloc = tx.require('allocations', payout.allocationId);
    if (alloc.kind === 'ROUND_PAYOUT' && payout.round === 3) grantFinalLicense(ctx, tx, { projectId: payout.projectId, allocation: alloc });
    notify(ctx, tx, { key: `payout:${payout.id}:paid`, userId: payout.workerId, kind: 'payout_paid', projectId: payout.projectId, data: { round: payout.round, amount: payout.amount } });
    record(ctx, tx, actor, 'payout.paid', 'payout', payout.id, { after: { amount: payout.amount, bankReference, roundStatus: rnd.status } });
    return { status: 'PAID' };
  }
  // FAILED: the earned amount stays owed (worker payable is untouched); only this attempt is closed.
  transition(ctx, tx, 'payout', 'payouts', payout, 'FAILED', { failedAt: nowIso(ctx), failureReason: reason || 'FAILED', needsReconciliation: false });
  const ptx = tx.find('provider_txns', (t) => t.kind === 'PAYOUT' && t.ownerId === payout.id);
  if (ptx) tx.update('provider_txns', ptx.id, { status: 'FAILED' });
  refreshRoundPayoutStatus(ctx, tx, payout.projectId, payout.round);
  raiseException(ctx, tx, { type: 'PAYOUT_FAILED', projectId: payout.projectId, expected: payout.amount, providerId: payout.providerId, providerRef: payout.providerRef, note: `Payout ${payout.id} failed: ${reason || 'unknown'}. The worker is still owed this amount.` });
  notify(ctx, tx, { key: `payout:${payout.id}:failed`, userId: payout.workerId, kind: 'payout_failed', projectId: payout.projectId, data: { round: payout.round, amount: payout.amount } });
  record(ctx, tx, actor, 'payout.failed', 'payout', payout.id, { after: { amount: payout.amount, reason } });
  return { status: 'FAILED' };
}

// Manual settlement: the bank transfer was made by hand, and a DIFFERENT finance admin confirms it from the bank statement.
export async function confirmManualPayout(ctx, actor, { payoutId, bankReference, outcome = 'PAID', reason = '' }) {
  assertCan(actor, 'finance.payout.record');
  return ctx.store.tx(async (tx) => {
    const payout = tx.require('payouts', payoutId);
    if (payout.status !== 'PROCESSING') fail(ERR.INVALID_TRANSITION, `A ${payout.status} payout cannot be confirmed`, { status: payout.status });
    if (payout.releasedBy === actor.id) fail(ERR.SAME_ACTOR, 'The person who released a payout cannot also confirm it', { payoutId });
    if (outcome === 'PAID') {
      if (!bankReference || String(bankReference).trim().length < 4) fail(ERR.INVALID_INPUT, 'Enter the bank transaction reference from the statement', { field: 'bankReference' });
      const reused = tx.find('payouts', (p) => p.bankReference === String(bankReference).trim() && p.id !== payout.id);
      if (reused) fail(ERR.UNIQUE_VIOLATION, 'That bank reference is already attached to another payout', { bankReference });
      return applyPayoutResultInTx(ctx, tx, { payout, status: 'PAID', bankReference: String(bankReference).trim(), actor });
    }
    return applyPayoutResultInTx(ctx, tx, { payout, status: 'FAILED', reason: reason || 'MANUAL_TRANSFER_FAILED', actor });
  });
}

export async function retryPayout(ctx, actor, { payoutId }) {
  assertCan(actor, 'finance.payout.release');
  return ctx.store.tx(async (tx) => {
    const failed = tx.require('payouts', payoutId);
    if (failed.status !== 'FAILED') fail(ERR.INVALID_TRANSITION, 'Only a failed payout can be retried', { status: failed.status });
    if (failed.needsReconciliation) fail(ERR.NEEDS_RECONCILIATION, 'Verify what the provider did before retrying', { payoutId });
    const alloc = tx.require('allocations', failed.allocationId);
    const active = tx.find('payouts', (p) => p.allocationId === alloc.id && ['PAYOUT_PENDING', 'PROCESSING', 'PAID'].includes(p.status));
    if (active || alloc.status !== 'ALLOCATED') fail(ERR.PAYOUT_ALREADY_ACTIVE, 'This allocation already has an active or completed payout', { allocationId: alloc.id });
    const attempts = tx.list('payouts', (p) => p.allocationId === alloc.id).length;
    const next = createPayoutRow(ctx, tx, alloc, attempts + 1);
    tx.update('allocations', alloc.id, { payoutId: next.id });
    tx.list('exceptions', (e) => e.type === 'PAYOUT_FAILED' && e.status === 'OPEN' && e.note.includes(failed.id)).forEach((e) => tx.update('exceptions', e.id, { status: 'RESOLVED', resolvedAt: nowIso(ctx), resolution: 'RETRIED', resolvedBy: actor.id }));
    refreshRoundPayoutStatus(ctx, tx, alloc.projectId, alloc.round);
    record(ctx, tx, actor, 'payout.retry', 'payout', next.id, { before: { failedPayoutId: failed.id }, after: { attempt: next.attempt } });
    return next;
  });
}

// Asks the provider what really happened to a payout whose outcome is unknown, then applies the answer.
export async function reconcilePayout(ctx, actor, { payoutId }) {
  assertCan(actor, 'finance.payout.record');
  const payout = await ctx.store.read(async (tx) => tx.require('payouts', payoutId));
  const provider = requireProvider(ctx, payout.providerId || ctx.config?.payoutProviderId);
  const found = await provider.getTransactionStatus({ providerRef: payout.providerRef, idempotencyKey: payout.idempotencyKey, kind: 'PAYOUT' });
  return ctx.store.tx(async (tx) => {
    const current = tx.require('payouts', payoutId);
    if (found.status === 'NOT_FOUND') {
      tx.update('payouts', payoutId, { needsReconciliation: false, note: 'Provider has no record of this attempt: safe to retry.' });
      if (current.status === 'PROCESSING') applyPayoutResultInTx(ctx, tx, { payout: current, status: 'FAILED', reason: 'NOT_FOUND_AT_PROVIDER', actor });
      return { status: 'NOT_FOUND' };
    }
    if (found.status === 'PAID' && current.status === 'PROCESSING') return applyPayoutResultInTx(ctx, tx, { payout: current, status: 'PAID', bankReference: found.bankReference || null, actor });
    if (found.status === 'FAILED' && current.status === 'PROCESSING') return applyPayoutResultInTx(ctx, tx, { payout: current, status: 'FAILED', reason: found.reason || 'FAILED_AT_PROVIDER', actor });
    tx.update('payouts', payoutId, { needsReconciliation: false });
    return { status: found.status };
  });
}

// A finance admin making a MANUAL transfer needs the full account number. It is stored encrypted and shown only on request, only for a payout that is
// waiting for a manual transfer, and only for the destination that was verified when the payout was released. Every reveal is written to the audit log.
export async function revealPayoutDestination(ctx, actor, { payoutId }) {
  assertCan(actor, 'finance.payout.record');
  if (!ctx.crypto) fail(ERR.NOT_CONFIGURED, 'FINANCE_DATA_KEY is not configured', {});
  const found = await ctx.store.tx(async (tx) => {
    const payout = tx.require('payouts', payoutId);
    if (payout.status !== 'PROCESSING' || !payout.manualInstruction) fail(ERR.INVALID_TRANSITION, 'Only a payout that is waiting for a manual transfer can be opened', { status: payout.status });
    const dest = tx.require('destinations', payout.destinationId);
    record(ctx, tx, actor, 'payout.destination_revealed', 'payout', payout.id, { meta: { destinationId: dest.id, last4: dest.last4 } });
    return { payout, dest };
  });
  const accountNumber = await ctx.crypto.decrypt(found.dest.ciphertext);
  return { payoutId, bankCode: found.dest.bankCode, accountName: found.dest.accountName, accountNumber, amount: found.payout.amount, currency: found.payout.currency, content: found.payout.manualInstruction.content };
}

