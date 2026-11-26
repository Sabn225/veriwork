// Funding: locking the price, creating the payment instruction, and — only after VERIFIED confirmation — booking the money.
//
// A project becomes FUNDED in exactly one place (confirmFundingInTx), and only from a payment that has just been confirmed with
// the exact amount that was quoted. A client-side "I paid" flag, a screenshot, or a provider event with the wrong amount cannot get there.
import { ACCT, ERR, PAYMENT_STATUS, PROJECT_STATUS, pool, unearnedFee } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { assertPayoutConfig, resolveFeeRule } from '../policy.js';
import { computeQuote } from '../quote.js';
import { DAY_MS } from '../clock.js';
import { guarded, registerExecutor } from './approvals.js';
import { C, D, getProject, nowIso, nowMs, policiesAt, positive, record, requireOwner, requireProvider, transition } from './kit.js';
import { deny, isStaff } from './access.js';
import { validateDraft } from './projects.js';

// What the employer must confirm before paying (step 5 of the wizard).
export const REQUIRED_CONFIRMATIONS = ['payoutPercentages', 'selectionConditions', 'submissionRequirements', 'ipTerms', 'cancellationPolicy', 'revisionPolicy', 'disputeProcess'];
export const PAYMENT_TTL_DAYS = 7;

export async function submitForFunding(ctx, actor, { projectId, providerId, confirmations = {} }) {
  assertCan(actor, 'project.manage');
  const provider = requireProvider(ctx, providerId);

  // Phase 1 (transaction): validate, lock the price in an immutable snapshot, create the payment record.
  const locked = await ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    requireOwner(actor, project);
    if (project.status !== PROJECT_STATUS.DRAFT) fail(ERR.INVALID_TRANSITION, 'Only a draft can be sent for funding', { status: project.status });
    const missing = REQUIRED_CONFIRMATIONS.filter((k) => !confirmations[k]);
    if (missing.length) fail(ERR.TERMS_NOT_ACCEPTED, 'Confirm every part of the agreement before paying', { missing });

    const at = nowMs(ctx);
    const pol = policiesAt(tx, at);
    const check = validateDraft(project, { settings: pol.settings, payoutPolicy: pol.payout, step: 5, now: at });
    if (!check.ok) fail(check.errors[0].code, check.errors[0].message, { errors: check.errors });
    const payoutCfg = assertPayoutConfig(project.payoutConfig, pol.payout);
    const rule = resolveFeeRule(pol.feeRules, { category: project.category, employerId: project.employerId, at });
    const quote = computeQuote({
      talentBudget: project.talentBudget, currency: project.currency, fee: { rateBps: rule.rateBps, minFee: rule.minFee },
      taxBps: pol.settings.taxBps, processing: provider.capabilities.feeSchedule, roundBps: payoutCfg.roundBps,
    });
    const s = pol.settings;
    const snapshot = tx.insert('snapshots', {
      id: ctx.ids.next('snp'), projectId, status: 'QUOTED', currency: project.currency, talentBudget: quote.talentBudget,
      feeRateBps: quote.feeRateBps, platformFeeAmount: quote.platformFeeAmount, minimumFeeApplied: quote.minimumFeeApplied,
      taxBps: quote.taxBps, taxAmount: quote.taxAmount, processingFee: quote.processingFee, employerTotalPayable: quote.employerTotalPayable,
      pools: quote.pools, roundBps: quote.roundBps, maxParticipants: payoutCfg.maxParticipants, maxFinalists: payoutCfg.maxFinalists, maxWinners: payoutCfg.maxWinners,
      minValidSubmissions: pol.payout.minValidSubmissions,
      feeRule: { id: rule.id, version: rule.version, kind: rule.kind, rateBps: rule.rateBps, minFee: rule.minFee, label: rule.label || '' },
      policyVersions: { fee: rule.version, payout: pol.payout.version, settings: s.version },
      terms: {
        ip: project.terms.ip, maxRevisions: project.terms.maxRevisions, finalistReplacement: project.terms.finalistReplacement,
        deemedAcceptance: project.terms.deemedAcceptance && s.allowDeemedAcceptance,
        reviewDays: s.reviewDays, cureDays: s.cureDays, disputeWindowDays: s.disputeWindowDays,
        roundDays: [s.round1Days, s.round2Days, s.round3Days], confirmations,
      },
      providerId, createdAt: nowIso(ctx), fundedAt: null, voidedAt: null,
    });
    const payment = tx.insert('payments', {
      id: ctx.ids.next('pay'), projectId, snapshotId: snapshot.id, employerId: project.employerId, amount: quote.employerTotalPayable, currency: project.currency,
      status: PAYMENT_STATUS.CREATED, providerId, providerRef: null, reference: ctx.ids.reference(), instructions: null,
      expiresAt: new Date(at + PAYMENT_TTL_DAYS * DAY_MS).toISOString(), confirmedAt: null, confirmedAmount: null, providerFee: 0, bankReference: null, source: null,
      allocatedAt: null, failureReason: null, createdAt: nowIso(ctx),
    });
    transition(ctx, tx, 'project', 'projects', project, PROJECT_STATUS.PENDING_FUNDING, { snapshotId: snapshot.id, paymentId: payment.id, providerId, termsConfirmedAt: nowIso(ctx) });
    record(ctx, tx, actor, 'project.submit_for_funding', 'project', projectId, {
      after: { snapshotId: snapshot.id, paymentId: payment.id, employerTotalPayable: quote.employerTotalPayable, feeVersion: rule.version, feeRateBps: rule.rateBps },
    });
    return { payment, snapshot };
  });

  // Phase 2 (no transaction held open): ask the provider for payment instructions. The payment id is the idempotency key.
  let intent;
  try {
    intent = await provider.createPaymentIntent({
      paymentId: locked.payment.id, reference: locked.payment.reference, amount: locked.payment.amount, currency: locked.payment.currency,
      description: `Wellchance project funding ${locked.payment.reference}`, expiresAt: locked.payment.expiresAt, idempotencyKey: `intent:${locked.payment.id}`,
    });
  } catch (e) {
    await ctx.store.tx(async (tx) => {
      const project = getProject(tx, projectId);
      const pay = tx.require('payments', locked.payment.id);
      transition(ctx, tx, 'payment', 'payments', pay, PAYMENT_STATUS.FAILED, { failureReason: 'PROVIDER_ERROR' });
      tx.update('snapshots', locked.snapshot.id, { status: 'VOID', voidedAt: nowIso(ctx) });
      transition(ctx, tx, 'project', 'projects', project, PROJECT_STATUS.DRAFT, { snapshotId: null, paymentId: null, providerId: null });
      record(ctx, tx, actor, 'payment.intent_failed', 'payment', pay.id, { reason: String(e?.message || e).slice(0, 200) });
    });
    throw e;
  }

  // Phase 3 (transaction): store what the provider returned.
  return ctx.store.tx(async (tx) => {
    const pay = tx.require('payments', locked.payment.id);
    const next = transition(ctx, tx, 'payment', 'payments', pay, PAYMENT_STATUS.PENDING, { providerRef: intent.providerRef, instructions: intent.instructions, expiresAt: intent.expiresAt || pay.expiresAt });
    tx.insert('provider_txns', {
      id: ctx.ids.next('ptx'), providerId, kind: 'PAYMENT', ownerId: pay.id, providerRef: intent.providerRef, amount: pay.amount, currency: pay.currency, fee: 0,
      status: 'PENDING', rawStatus: intent.status || 'PENDING', idempotencyKey: `intent:${pay.id}`, createdAt: nowIso(ctx), confirmedAt: null, reconciledAt: null, bankReference: null,
    });
    record(ctx, tx, actor, 'payment.intent_created', 'payment', pay.id, { after: { providerId, providerRef: intent.providerRef, amount: pay.amount, reference: pay.reference } });
    return { payment: next, snapshot: tx.get('snapshots', locked.snapshot.id), instructions: intent.instructions };
  });
}

// Raises a reconciliation exception: something arrived that does not match what was agreed. Nothing is booked.
export function raiseException(ctx, tx, { type, projectId = null, paymentId = null, expected = null, received = null, providerId = null, providerRef = null, note = '' }) {
  return tx.insert('exceptions', {
    id: ctx.ids.next('exc'), type, projectId, paymentId, expected, received, providerId, providerRef, note, status: 'OPEN', at: nowIso(ctx), resolvedAt: null, resolution: null, resolvedBy: null,
  });
}

// The ONLY place a project becomes FUNDED. Runs inside the caller's transaction.
export function confirmFundingInTx(ctx, tx, { payment, confirmedAmount, providerFee = 0, bankReference = null, source, actor }) {
  if (payment.status !== PAYMENT_STATUS.PENDING) {
    fail(ERR.INVALID_TRANSITION, `A ${payment.status} payment cannot be confirmed`, { paymentId: payment.id, status: payment.status });
  }
  if (!Number.isSafeInteger(confirmedAmount) || confirmedAmount !== payment.amount) {
    const exc = raiseException(ctx, tx, { type: 'FUNDING_AMOUNT_MISMATCH', projectId: payment.projectId, paymentId: payment.id, expected: payment.amount, received: confirmedAmount, providerId: payment.providerId, providerRef: payment.providerRef, note: 'Received amount differs from the quoted total; no funds were booked.' });
    record(ctx, tx, actor, 'payment.amount_mismatch', 'payment', payment.id, { after: { expected: payment.amount, received: confirmedAmount, exceptionId: exc.id } });
    return { status: 'EXCEPTION', type: 'FUNDING_AMOUNT_MISMATCH', code: ERR.AMOUNT_MISMATCH, exceptionId: exc.id };
  }
  if (bankReference) {
    const reused = tx.find('payments', (p) => p.bankReference === bankReference && p.id !== payment.id);
    if (reused) {
      const exc = raiseException(ctx, tx, { type: 'BANK_REFERENCE_REUSED', projectId: payment.projectId, paymentId: payment.id, expected: null, received: confirmedAmount, providerId: payment.providerId, note: `The bank reference ${bankReference} already confirmed payment ${reused.id}.` });
      return { status: 'EXCEPTION', code: ERR.UNIQUE_VIOLATION, exceptionId: exc.id };
    }
  }

  const project = getProject(tx, payment.projectId);
  const snap = tx.require('snapshots', payment.snapshotId);
  const pid = project.id;
  const refs = { projectId: pid, paymentId: payment.id, employerId: project.employerId };

  // One balanced entry: the money received is split into what belongs to workers, what is the fee not yet earned, tax collected, and the non-refundable processing charge.
  ctx.ledger.post(tx, {
    kind: 'FUNDING_CONFIRMED', refs, actorId: actor?.id || 'system', idempotencyKey: `fund:${payment.id}`, memo: `Funding ${payment.reference}`,
    lines: positive([
      D(ACCT.CUSTODY, payment.amount),
      C(pool(pid, 1), snap.pools[0]), C(pool(pid, 2), snap.pools[1]), C(pool(pid, 3), snap.pools[2]),
      C(unearnedFee(pid), snap.platformFeeAmount), C(ACCT.TAX_PAYABLE, snap.taxAmount), C(ACCT.REV_PROCESSING, snap.processingFee),
    ]),
  });
  if (snap.processingFee > 0) {
    tx.insert('revenue_ledger', { id: ctx.ids.next('rev'), projectId: pid, type: 'PROCESSING_RECOVERY', amount: snap.processingFee, at: nowIso(ctx), paymentId: payment.id });
  }
  if (providerFee > 0) {
    ctx.ledger.post(tx, {
      kind: 'PROVIDER_FEE_RECORDED', refs, actorId: actor?.id || 'system', idempotencyKey: `pfee:${payment.id}`, memo: 'Provider fee on collection',
      lines: [D(ACCT.EXP_PROCESSING, providerFee), C(ACCT.PROVIDER_FEES_PAYABLE, providerFee)],
    });
  }

  const confirmed = transition(ctx, tx, 'payment', 'payments', payment, PAYMENT_STATUS.CONFIRMED, { confirmedAt: nowIso(ctx), confirmedAmount, providerFee, bankReference, source });
  transition(ctx, tx, 'payment', 'payments', confirmed, PAYMENT_STATUS.ALLOCATED, { allocatedAt: nowIso(ctx) });
  const ptx = tx.find('provider_txns', (t) => t.kind === 'PAYMENT' && t.ownerId === payment.id);
  if (ptx) tx.update('provider_txns', ptx.id, { status: 'CONFIRMED', fee: providerFee, confirmedAt: nowIso(ctx), bankReference });
  tx.update('snapshots', snap.id, { status: 'FUNDED', fundedAt: nowIso(ctx) });

  const funded = transition(ctx, tx, 'project', 'projects', project, PROJECT_STATUS.FUNDED, { fundedAt: nowIso(ctx) });
  [1, 2, 3].forEach((n) => {
    tx.insert('rounds', {
      id: ctx.ids.next('rnd'), projectId: pid, round: n, status: 'NOT_STARTED', poolAmount: snap.pools[n - 1], bps: snap.roundBps[n - 1],
      requirements: project.roundSpecs[n - 1].requirements, deliverables: project.roundSpecs[n - 1].deliverables, days: snap.terms.roundDays[n - 1],
      opensAt: null, deadline: null, reviewDeadline: null, cureUsed: false, revisionsRequested: 0, validCount: null, allocatedAmount: 0, approvedAt: null,
      rejectedAt: null, disputeWindowEndsAt: null, disputeFrom: null, createdAt: nowIso(ctx), updatedAt: nowIso(ctx),
    });
  });
  record(ctx, tx, actor, 'funding.confirmed', 'project', pid, { after: { paymentId: payment.id, amount: payment.amount, source, bankReference, snapshotId: snap.id } });
  return { status: 'FUNDED', project: funded };
}

// ---------- manual settlement (bank statement reconciled by hand) ----------
// One person records what the bank statement shows; a DIFFERENT person approves. Only then does the project become funded.
export async function proposeManualFunding(ctx, actor, { paymentId, bankReference, receivedAmount, receivedAt }) {
  assertCan(actor, 'finance.funding.confirm');
  if (!bankReference || String(bankReference).trim().length < 4) fail(ERR.INVALID_INPUT, 'Enter the bank transaction reference from the statement', { field: 'bankReference' });
  return ctx.store.tx(async (tx) => {
    const payment = tx.require('payments', paymentId);
    if (payment.status !== PAYMENT_STATUS.PENDING) fail(ERR.INVALID_TRANSITION, `A ${payment.status} payment cannot be confirmed`, { status: payment.status });
    return guarded(ctx, tx, actor, {
      required: true, kind: 'MANUAL_FUNDING', amount: receivedAmount,
      payload: { paymentId, bankReference: String(bankReference).trim(), receivedAmount, receivedAt: receivedAt || nowIso(ctx) },
      summary: `Confirm funding ${payment.reference}: ${receivedAmount} ${payment.currency} received (bank ref ${bankReference})`,
    }, () => null);
  });
}

registerExecutor('MANUAL_FUNDING', async (ctx, tx, { maker, checker, payload }) => {
  const payment = tx.require('payments', payload.paymentId);
  const result = confirmFundingInTx(ctx, tx, { payment, confirmedAmount: payload.receivedAmount, bankReference: payload.bankReference, source: 'MANUAL', actor: checker });
  record(ctx, tx, checker, 'funding.manual_confirmed', 'payment', payment.id, { meta: { maker: maker.id, bankReference: payload.bankReference } });
  return { result };
});

// A payment that was never paid within its window is closed, and the project can be edited and re-sent.
export function expireStalePayments(ctx, tx) {
  const expired = [];
  for (const pay of tx.list('payments', (p) => (p.status === PAYMENT_STATUS.PENDING || p.status === PAYMENT_STATUS.CREATED) && Date.parse(p.expiresAt) <= nowMs(ctx))) {
    const project = tx.require('projects', pay.projectId);
    transition(ctx, tx, 'payment', 'payments', pay, PAYMENT_STATUS.FAILED, { failureReason: 'EXPIRED' });
    if (project.status === PROJECT_STATUS.PENDING_FUNDING) {
      tx.update('snapshots', pay.snapshotId, { status: 'VOID', voidedAt: nowIso(ctx) });
      transition(ctx, tx, 'project', 'projects', project, PROJECT_STATUS.DRAFT, { snapshotId: null, paymentId: null, providerId: null });
    }
    record(ctx, tx, { id: 'system', role: 'system' }, 'payment.expired', 'payment', pay.id, {});
    expired.push(pay.id);
  }
  return expired;
}

// A pending payment the provider reports as failed.
export function failPaymentInTx(ctx, tx, payment, reason) {
  const project = tx.require('projects', payment.projectId);
  transition(ctx, tx, 'payment', 'payments', payment, PAYMENT_STATUS.FAILED, { failureReason: reason });
  tx.update('snapshots', payment.snapshotId, { status: 'VOID', voidedAt: nowIso(ctx) });
  if (project.status === PROJECT_STATUS.PENDING_FUNDING) {
    transition(ctx, tx, 'project', 'projects', project, PROJECT_STATUS.DRAFT, { snapshotId: null, paymentId: null, providerId: null });
  }
  record(ctx, tx, { id: 'system', role: 'system' }, 'payment.failed', 'payment', payment.id, { reason });
}

export const getPayment = (ctx, actor, paymentId) => ctx.store.read(async (tx) => {
  const payment = tx.get('payments', paymentId) || null;
  if (payment && !(isStaff(actor) || (actor?.role === 'employer' && payment.employerId === actor.id))) deny(actor, 'this payment');
  return payment;
});
