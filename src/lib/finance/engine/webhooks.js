// Provider events: the only way (besides a two-person manual confirmation) money is ever booked as received or paid.
//
//   1. the provider adapter AUTHENTICATES the request (a provider with no secret configured refuses everything: fail closed)
//   2. the event is stored first, under a unique (provider, event id): a repeated delivery is recognised and changes nothing
//   3. the event is applied in its own transaction; anything that does not match what was agreed (wrong amount, unknown payment, a payment
//      that arrives after its window) becomes a reconciliation EXCEPTION and books nothing
import { ERR, PAYMENT_STATUS } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { applyPayoutResultInTx } from './payouts.js';
import { applyRefundResultInTx } from './refunds.js';
import { confirmFundingInTx, failPaymentInTx, raiseException } from './funding.js';
import { SYSTEM, nowIso, record, requireProvider } from './kit.js';
import { requireStaff } from './access.js';

const key = (...p) => p.join(':');
const REPROCESSABLE = ['RECEIVED', 'FAILED'];

export async function receiveProviderWebhook(ctx, { providerId, headers = {}, rawBody }) {
  const provider = requireProvider(ctx, providerId);
  const event = await provider.receiveWebhook({ headers, rawBody });           // throws SIGNATURE_INVALID / WEBHOOK_NOT_CONFIGURED
  if (!event?.eventId || !event.type) fail(ERR.INVALID_INPUT, 'The provider event has no id or type', {});

  const stored = await ctx.store.tx(async (tx) => {
    const seen = tx.byUnique('webhook_events', 'event', key(providerId, event.eventId));
    if (seen) return { row: seen, duplicate: !REPROCESSABLE.includes(seen.status) };
    const row = tx.insert('webhook_events', {
      id: ctx.ids.next('whe'), providerId, eventId: event.eventId, type: event.type, event, status: 'RECEIVED', result: null, attempts: 0, error: null,
      receivedAt: nowIso(ctx), processedAt: null,
    });
    return { row, duplicate: false };
  });
  if (stored.duplicate) return { status: 'DUPLICATE', eventId: event.eventId };

  try {
    const result = await ctx.store.tx(async (tx) => {
      const row = tx.require('webhook_events', stored.row.id);
      const out = applyEventInTx(ctx, tx, { providerId, event });
      tx.update('webhook_events', row.id, { status: out.status === 'EXCEPTION' ? 'EXCEPTION' : 'PROCESSED', result: out, attempts: (row.attempts || 0) + 1, processedAt: nowIso(ctx), error: null });
      return out;
    });
    return { ...result, eventId: event.eventId };
  } catch (e) {
    // Not a business outcome but a fault (the store failed, a bug): keep the event so the provider's retry processes it again.
    await ctx.store.tx(async (tx) => {
      const row = tx.require('webhook_events', stored.row.id);
      tx.update('webhook_events', row.id, { status: 'FAILED', attempts: (row.attempts || 0) + 1, error: String(e?.message || e).slice(0, 300) });
    });
    throw e;
  }
}

function exception(ctx, tx, type, { event, providerId, projectId = null, paymentId = null, expected = null, note }) {
  const exc = raiseException(ctx, tx, { type, projectId, paymentId, expected, received: event.amount ?? null, providerId, providerRef: event.providerRef || null, note });
  return { status: 'EXCEPTION', exceptionId: exc.id, type };
}

function applyEventInTx(ctx, tx, { providerId, event }) {
  switch (event.type) {
    case 'PAYMENT_CONFIRMED': {
      const payment = (event.providerRef && tx.byUnique('payments', 'provider_ref', key(providerId, event.providerRef))) || (event.reference && tx.byUnique('payments', 'reference', event.reference));
      if (!payment) return exception(ctx, tx, 'UNKNOWN_PAYMENT', { event, providerId, note: `A payment of ${event.amount} arrived with no matching Wellchance payment (reference ${event.reference || 'none'}).` });
      if (event.currency && event.currency !== payment.currency) return exception(ctx, tx, 'CURRENCY_MISMATCH', { event, providerId, projectId: payment.projectId, paymentId: payment.id, expected: payment.amount, note: 'The currency differs from the quote.' });
      if (payment.status === PAYMENT_STATUS.PENDING) {
        const out = confirmFundingInTx(ctx, tx, { payment, confirmedAmount: event.amount, providerFee: event.fee || 0, bankReference: event.bankReference || null, source: 'WEBHOOK', actor: SYSTEM });
        return out.status === 'EXCEPTION' ? { ...out } : { status: 'FUNDED', projectId: payment.projectId };
      }
      if (payment.status === PAYMENT_STATUS.FAILED) return exception(ctx, tx, 'LATE_PAYMENT', { event, providerId, projectId: payment.projectId, paymentId: payment.id, expected: payment.amount, note: 'Money arrived for a payment that had already expired or failed. Nothing was booked: refund it or reopen the project.' });
      return exception(ctx, tx, 'DUPLICATE_PAYMENT_RECEIVED', { event, providerId, projectId: payment.projectId, paymentId: payment.id, expected: payment.amount, note: 'This payment was already confirmed. The extra money must be returned to the payer.' });
    }
    case 'PAYMENT_FAILED': {
      const payment = (event.providerRef && tx.byUnique('payments', 'provider_ref', key(providerId, event.providerRef))) || (event.reference && tx.byUnique('payments', 'reference', event.reference));
      if (!payment) return exception(ctx, tx, 'UNKNOWN_PAYMENT', { event, providerId, note: 'A failure was reported for an unknown payment.' });
      if (payment.status === PAYMENT_STATUS.PENDING) { failPaymentInTx(ctx, tx, payment, event.reason || 'PROVIDER_FAILED'); return { status: 'FAILED', projectId: payment.projectId }; }
      return { status: 'IGNORED', note: `The payment is ${payment.status}` };
    }
    case 'PAYOUT_PAID':
    case 'PAYOUT_FAILED': {
      const payout = tx.find('payouts', (p) => (event.providerRef && p.providerRef === event.providerRef) || (event.idempotencyKey && p.idempotencyKey === event.idempotencyKey));
      if (!payout) return exception(ctx, tx, 'UNKNOWN_PAYOUT', { event, providerId, note: 'A payout event arrived for a payout Wellchance did not start.' });
      const paid = event.type === 'PAYOUT_PAID';
      if (paid && event.amount !== undefined && event.amount !== payout.amount) return exception(ctx, tx, 'PAYOUT_AMOUNT_MISMATCH', { event, providerId, projectId: payout.projectId, expected: payout.amount, note: `Payout ${payout.id}: the provider reports a different amount.` });
      if (payout.status === 'PROCESSING') {
        applyPayoutResultInTx(ctx, tx, { payout, status: paid ? 'PAID' : 'FAILED', bankReference: event.bankReference || null, providerFee: event.fee || 0, reason: event.reason || null, actor: SYSTEM });
        return { status: paid ? 'PAID' : 'FAILED', payoutId: payout.id };
      }
      if ((paid && payout.status === 'PAID') || (!paid && payout.status === 'FAILED')) return { status: 'IGNORED', note: 'Already applied' };
      return exception(ctx, tx, 'PAYOUT_STATE_CONFLICT', { event, providerId, projectId: payout.projectId, expected: payout.amount, note: `Payout ${payout.id} is ${payout.status} here but the provider says ${event.type}. Check the bank statement before doing anything.` });
    }
    case 'REFUND_PAID':
    case 'REFUND_FAILED': {
      const refund = tx.find('refunds', (r) => (event.providerRef && r.providerRef === event.providerRef) || (event.idempotencyKey && r.idempotencyKey === event.idempotencyKey));
      if (!refund) return exception(ctx, tx, 'UNKNOWN_REFUND', { event, providerId, note: 'A refund event arrived for a refund Wellchance did not start.' });
      const paid = event.type === 'REFUND_PAID';
      if (refund.status === 'REFUND_PENDING' && refund.executedBy) {
        applyRefundResultInTx(ctx, tx, { refund, status: paid ? 'REFUNDED' : 'FAILED', bankReference: event.bankReference || null, reason: event.reason || null, actor: SYSTEM });
        return { status: paid ? 'REFUNDED' : 'FAILED', refundId: refund.id };
      }
      if ((paid && refund.status === 'REFUNDED') || (!paid && refund.status === 'FAILED')) return { status: 'IGNORED', note: 'Already applied' };
      return exception(ctx, tx, 'REFUND_STATE_CONFLICT', { event, providerId, projectId: refund.projectId, expected: refund.amount, note: `Refund ${refund.id} is ${refund.status} here but the provider says ${event.type}.` });
    }
    default:
      return { status: 'IGNORED', note: `Event type ${event.type} is not used` };
  }
}

// The poll path: ask the provider whether a pending payment was paid. Never trusts anything the browser says.
export async function reconcilePayment(ctx, actor, { paymentId }) {
  assertCan(actor, 'finance.funding.confirm');
  const payment = await ctx.store.read(async (tx) => tx.require('payments', paymentId));
  if (payment.status !== PAYMENT_STATUS.PENDING) return { status: payment.status };
  const provider = requireProvider(ctx, payment.providerId);
  const found = await provider.verifyPayment({ providerRef: payment.providerRef, reference: payment.reference });
  return ctx.store.tx(async (tx) => {
    const cur = tx.require('payments', paymentId);
    if (cur.status !== PAYMENT_STATUS.PENDING) return { status: cur.status };
    if (found.status === 'PAID') {
      const out = confirmFundingInTx(ctx, tx, { payment: cur, confirmedAmount: found.amount, providerFee: found.fee || 0, bankReference: found.bankReference || null, source: 'RECONCILIATION', actor });
      return out.status === 'EXCEPTION' ? out : { status: 'FUNDED' };
    }
    if (found.status === 'FAILED') { failPaymentInTx(ctx, tx, cur, found.reason || 'PROVIDER_FAILED'); return { status: 'FAILED' }; }
    return { status: found.status === 'UNVERIFIED' ? 'UNVERIFIED' : 'PENDING' };
  });
}

export async function resolveException(ctx, actor, { exceptionId, resolution, note }) {
  assertCan(actor, 'finance.approve');
  if (String(note || '').trim().length < 10) fail(ERR.INVALID_INPUT, 'Say how it was resolved (at least 10 characters)', { field: 'note' });
  return ctx.store.tx(async (tx) => {
    const exc = tx.require('exceptions', exceptionId);
    if (exc.status !== 'OPEN') fail(ERR.APPROVAL_CLOSED, 'This exception is already resolved', { exceptionId });
    const next = tx.update('exceptions', exceptionId, { status: 'RESOLVED', resolvedAt: nowIso(ctx), resolution: `${resolution}: ${String(note).trim()}`, resolvedBy: actor.id });
    record(ctx, tx, actor, 'exception.resolve', 'exception', exceptionId, { before: { status: 'OPEN' }, after: { status: 'RESOLVED', resolution }, reason: note });
    return next;
  });
}

export const listExceptions = (ctx, actor, filter = {}) => {
  requireStaff(actor, 'reconciliation exceptions');
  return ctx.store.read(async (tx) => tx
    .list('exceptions', (e) => (!filter.status || e.status === filter.status) && (!filter.projectId || e.projectId === filter.projectId))
    .sort((a, b) => (a.at < b.at ? 1 : -1)));
};
