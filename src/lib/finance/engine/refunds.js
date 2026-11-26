// Refunds. Money that was never earned goes back to the employer, never into Wellchance revenue.
//
// A refund is created at the moment the entitlement is decided (a cancellation case, a dispute decision): the unearned amounts are moved
// OUT of the talent pools and into "refund payable" in the same entry, so they can neither be paid to a worker nor refunded twice.
// Executing the refund (the actual transfer back) is a separate, controlled step.
import { ACCT, ERR, PAYMENT_STATUS, pool, refundPayable, unearnedFee } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { sum } from '../money.js';
import { guarded, registerExecutor } from './approvals.js';
import { raiseException } from './funding.js';
import { C, D, notify, nowIso, nowMs, policiesAt, positive, record, requireProvider, transition } from './kit.js';
import { deny, isStaff, requireProjectRelation } from './access.js';

// components: { pools: [r1, r2, r3], fee, tax, feeReversal }  — every amount a whole, non-negative number.
export function createRefundInTx(ctx, tx, { project, kind, caseCode, reason, components, actor, nonRefundable = {}, key = null }) {
  const pools = components.pools || [0, 0, 0];
  const fee = components.fee || 0;
  const tax = components.tax || 0;
  const feeReversal = components.feeReversal || 0;
  const total = sum(pools) + fee + tax + feeReversal;
  if (total === 0) return null;
  const idem = key || `refund:${project.id}:${kind}`;
  const existing = tx.byUnique('refunds', 'idempotency', idem);
  if (existing) fail(ERR.REFUND_ALREADY_EXISTS, 'This refund has already been created', { refundId: existing.id });

  const refs = { projectId: project.id, employerId: project.employerId };
  const entry = ctx.ledger.post(tx, {
    kind: 'REFUND_APPROVED', actorId: actor?.id || 'system', idempotencyKey: `${idem}:entry`, memo: `Refund (${kind})`, refs,
    lines: positive([
      D(pool(project.id, 1), pools[0]), D(pool(project.id, 2), pools[1]), D(pool(project.id, 3), pools[2]),
      D(unearnedFee(project.id), fee), D(ACCT.TAX_PAYABLE, tax), D(ACCT.REV_FEE, feeReversal),
      C(refundPayable(project.id), total),
    ]),
  });
  const refund = tx.insert('refunds', {
    id: ctx.ids.next('rfd'), projectId: project.id, paymentId: project.paymentId, employerId: project.employerId, kind, caseCode, reason, amount: total,
    components: { pools: [...pools], fee, tax, feeReversal }, nonRefundable, status: 'REFUND_PENDING', idempotencyKey: idem, ledgerEntryId: entry.entry.id,
    createdAt: nowIso(ctx), requestedBy: actor?.id || 'system', providerRef: null, bankReference: null, executedBy: null, paidAt: null, failureReason: null, needsReconciliation: false,
  });
  if (kind === 'FULL_BEFORE_START' && project.paymentId) {
    const pay = tx.require('payments', project.paymentId);
    if (pay.status === PAYMENT_STATUS.ALLOCATED) transition(ctx, tx, 'payment', 'payments', pay, PAYMENT_STATUS.REFUND_PENDING);
  }
  if (feeReversal > 0) {
    // revenue the platform had earned is given back: the ledger and the revenue book both show the reversal
    tx.insert('revenue_ledger', { id: ctx.ids.next('rev'), projectId: project.id, type: 'FEE_REVERSAL', amount: -feeReversal, at: nowIso(ctx), refundId: refund.id });
  }
  notify(ctx, tx, { key: `refund:${refund.id}:created`, userId: project.employerId, kind: 'refund_pending', projectId: project.id, data: { amount: total, caseCode } });
  record(ctx, tx, actor, 'refund.create', 'refund', refund.id, { after: { projectId: project.id, kind, caseCode, amount: total, components: refund.components, nonRefundable }, reason });
  return refund;
}

// Whatever is still sitting unearned in the pools of a project, by round.
export function unearnedPools(ctx, tx, project) {
  return [1, 2, 3].map((n) => ctx.ledger.balance(tx, pool(project.id, n)));
}

function needsSecondReviewer(refund, settings) {
  return refund.amount >= settings.refundSecondApprovalMin || refund.kind.startsWith('DISPUTE');
}

// Starts the transfer back. Large or discretionary refunds wait for a second reviewer.
export async function executeRefund(ctx, actor, { refundId }) {
  assertCan(actor, 'finance.refund.execute');
  const begun = await ctx.store.tx(async (tx) => {
    const refund = tx.require('refunds', refundId);
    if (refund.status !== 'REFUND_PENDING') fail(ERR.INVALID_TRANSITION, `A ${refund.status} refund cannot be executed`, { status: refund.status });
    if (refund.executedBy) fail(ERR.PAYOUT_ALREADY_ACTIVE, 'This refund is already being executed', { refundId });
    const settings = policiesAt(tx, nowMs(ctx)).settings;
    return guarded(ctx, tx, actor, {
      required: needsSecondReviewer(refund, settings), kind: 'REFUND_EXECUTE', amount: refund.amount, payload: { refundId },
      summary: `Execute refund ${refund.id}: ${refund.amount} ${refund.kind}`,
    }, () => beginRefund(ctx, tx, actor, refund));
  });
  if (begun.status === 'APPROVAL_REQUIRED') return begun;
  return finishRefund(ctx, actor, begun);
}

function beginRefund(ctx, tx, actor, refund) {
  const next = tx.update('refunds', refund.id, { executedBy: actor.id });
  const payment = refund.paymentId ? tx.get('payments', refund.paymentId) : null;
  record(ctx, tx, actor, 'refund.execute', 'refund', refund.id, { after: { amount: refund.amount } });
  return { refund: next, providerId: payment?.providerId || ctx.config?.payoutProviderId, providerRef: payment?.providerRef || null };
}

registerExecutor('REFUND_EXECUTE', async (ctx, tx, { maker, payload }) => {
  const refund = tx.require('refunds', payload.refundId);
  if (refund.status !== 'REFUND_PENDING' || refund.executedBy) fail(ERR.APPROVAL_CLOSED, 'This refund is no longer waiting', { refundId: refund.id });
  const begun = beginRefund(ctx, tx, maker, refund);
  return { result: { refundId: refund.id }, after: () => finishRefund(ctx, maker, begun) };
});

async function finishRefund(ctx, actor, { refund, providerId, providerRef }) {
  const provider = requireProvider(ctx, providerId);
  let response;
  try {
    response = await provider.initiateRefund({ refundId: refund.id, amount: refund.amount, currency: 'VND', paymentProviderRef: providerRef, reference: `VWRF${refund.id.slice(-6)}`, idempotencyKey: `refund:${refund.id}` });
  } catch (e) {
    await ctx.store.tx(async (tx) => {
      tx.update('refunds', refund.id, { needsReconciliation: true });
      raiseException(ctx, tx, { type: 'REFUND_PROVIDER_ERROR', projectId: refund.projectId, expected: refund.amount, providerId, note: `Refund ${refund.id}: result unknown, verify with the provider before retrying.` });
    });
    return { status: 'UNKNOWN' };
  }
  return ctx.store.tx(async (tx) => {
    const cur = tx.require('refunds', refund.id);
    if (response.status === 'FAILED') return applyRefundResultInTx(ctx, tx, { refund: cur, status: 'FAILED', reason: response.reason || 'PROVIDER_REJECTED', actor });
    tx.update('refunds', refund.id, { providerRef: response.providerRef || null });
    tx.insert('provider_txns', {
      id: ctx.ids.next('ptx'), providerId, kind: 'REFUND', ownerId: refund.id, providerRef: response.providerRef || null, amount: refund.amount, currency: 'VND', fee: 0,
      status: response.status === 'MANUAL_REQUIRED' ? 'MANUAL_REQUIRED' : 'PROCESSING', rawStatus: response.status, idempotencyKey: `refund:${refund.id}`, createdAt: nowIso(ctx), confirmedAt: null, reconciledAt: null, bankReference: null,
    });
    if (response.status === 'REFUNDED') return applyRefundResultInTx(ctx, tx, { refund: tx.require('refunds', refund.id), status: 'REFUNDED', bankReference: response.bankReference || null, actor });
    return { status: response.status };
  });
}

export function applyRefundResultInTx(ctx, tx, { refund, status, bankReference = null, reason = null, actor }) {
  if (status === 'REFUNDED') {
    transition(ctx, tx, 'refund', 'refunds', refund, 'REFUNDED', { paidAt: nowIso(ctx), bankReference, needsReconciliation: false });
    ctx.ledger.post(tx, {
      kind: 'REFUND_PAID', actorId: actor?.id || 'system', idempotencyKey: `refund-paid:${refund.id}`, memo: 'Refund transferred', refs: { projectId: refund.projectId, employerId: refund.employerId, bankReference },
      lines: [D(refundPayable(refund.projectId), refund.amount), C(ACCT.CUSTODY, refund.amount)],
    });
    if (refund.kind === 'FULL_BEFORE_START' && refund.paymentId) {
      const pay = tx.require('payments', refund.paymentId);
      if (pay.status === PAYMENT_STATUS.REFUND_PENDING) transition(ctx, tx, 'payment', 'payments', pay, PAYMENT_STATUS.REFUNDED);
    }
    const ptx = tx.find('provider_txns', (t) => t.kind === 'REFUND' && t.ownerId === refund.id);
    if (ptx) tx.update('provider_txns', ptx.id, { status: 'CONFIRMED', confirmedAt: nowIso(ctx), bankReference });
    notify(ctx, tx, { key: `refund:${refund.id}:paid`, userId: refund.employerId, kind: 'refund_paid', projectId: refund.projectId, data: { amount: refund.amount } });
    record(ctx, tx, actor, 'refund.paid', 'refund', refund.id, { after: { amount: refund.amount, bankReference } });
    return { status: 'REFUNDED' };
  }
  transition(ctx, tx, 'refund', 'refunds', refund, 'FAILED', { failureReason: reason || 'FAILED', needsReconciliation: false });
  raiseException(ctx, tx, { type: 'REFUND_FAILED', projectId: refund.projectId, expected: refund.amount, note: `Refund ${refund.id} failed: ${reason || 'unknown'}. The employer is still owed this amount.` });
  record(ctx, tx, actor, 'refund.failed', 'refund', refund.id, { after: { reason } });
  return { status: 'FAILED' };
}

// Manual settlement: the transfer back was made by hand; a different finance admin confirms it from the bank statement.
export async function confirmManualRefund(ctx, actor, { refundId, bankReference, outcome = 'REFUNDED', reason = '' }) {
  assertCan(actor, 'finance.refund.execute');
  return ctx.store.tx(async (tx) => {
    const refund = tx.require('refunds', refundId);
    if (refund.status !== 'REFUND_PENDING' || !refund.executedBy) fail(ERR.INVALID_TRANSITION, 'This refund has not been started', { status: refund.status });
    if (refund.executedBy === actor.id) fail(ERR.SAME_ACTOR, 'The person who started a refund cannot also confirm it', { refundId });
    if (outcome === 'REFUNDED') {
      if (!bankReference || String(bankReference).trim().length < 4) fail(ERR.INVALID_INPUT, 'Enter the bank transaction reference from the statement', { field: 'bankReference' });
      return applyRefundResultInTx(ctx, tx, { refund, status: 'REFUNDED', bankReference: String(bankReference).trim(), actor });
    }
    return applyRefundResultInTx(ctx, tx, { refund, status: 'FAILED', reason: reason || 'MANUAL_TRANSFER_FAILED', actor });
  });
}

export async function retryRefund(ctx, actor, { refundId }) {
  assertCan(actor, 'finance.refund.execute');
  return ctx.store.tx(async (tx) => {
    const refund = tx.require('refunds', refundId);
    if (refund.status !== 'FAILED') fail(ERR.INVALID_TRANSITION, 'Only a failed refund can be retried', { status: refund.status });
    if (refund.needsReconciliation) fail(ERR.NEEDS_RECONCILIATION, 'Verify what the provider did before retrying', { refundId });
    const next = transition(ctx, tx, 'refund', 'refunds', refund, 'REFUND_PENDING', { executedBy: null, providerRef: null, failureReason: null });
    record(ctx, tx, actor, 'refund.retry', 'refund', refundId, {});
    return next;
  });
}

// Staff see every refund; an employer sees the refunds of a project of theirs (and must say which); nobody else sees any.
export const listRefunds = (ctx, actor, filter = {}) => ctx.store.read(async (tx) => {
  if (!isStaff(actor)) {
    if (!filter.projectId) deny(actor, 'refunds');
    requireProjectRelation(tx, actor, tx.require('projects', filter.projectId), ['owner'], 'the refunds of this project');
  }
  return tx.list('refunds', (r) => (!filter.projectId || r.projectId === filter.projectId) && (!filter.status || r.status === filter.status))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
});
