// Read models: what the screens show and what the integrity checks verify. Nothing here writes.
//
// Definitions that keep the numbers honest (they are repeated on the founder dashboard):
//   collected platform fee   fee that was PAID by an employer (confirmed with the provider) and EARNED because Round 1 started
//   company cash             the company's own earmarked money (asset:operating:*): never any money held in custody for projects
//   funds committed          money in custody that belongs to workers, employers (refunds, fees not yet earned) or the tax authority
//   awaiting payment         payments that were requested but not confirmed: shown separately, never counted as revenue
//   forecast                 an estimate from historical volume, always labelled as such and never added to collected revenue
import { ACCT, ERR, PROJECT_STATUS as PRJ, SIDE, pool, workerPayable } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { DAY_MS, monthKey } from '../clock.js';
import { mulDivRound, sum } from '../money.js';
import { hashRecord } from '../sha256.js';
import { nowMs, policiesAt } from './kit.js';
import { FULL_VIEW, deny, isStaff, requireProjectRelation, requireStaff, signedIn } from './access.js';
import { founderPosition, projectRevenueFigures } from './revenue.js';

// ---------- time buckets ----------
export const PERIODS = Object.freeze({ week: 12, month: 12, quarter: 8, year: 5 });

export function bucketStart(ms, period) {
  const d = new Date(ms);
  const y = d.getUTCFullYear(); const m = d.getUTCMonth();
  if (period === 'week') return Date.UTC(y, m, d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  if (period === 'month') return Date.UTC(y, m, 1);
  if (period === 'quarter') return Date.UTC(y, Math.floor(m / 3) * 3, 1);
  return Date.UTC(y, 0, 1);
}
const bucketNext = (start, period) => {
  const d = new Date(start);
  if (period === 'week') return start + 7 * DAY_MS;
  if (period === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  if (period === 'quarter') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1);
  return Date.UTC(d.getUTCFullYear() + 1, 0, 1);
};
const bucketLabel = (start, period) => {
  const iso = new Date(start).toISOString();
  if (period === 'month') return iso.slice(0, 7);
  if (period === 'quarter') return `${iso.slice(0, 4)}-Q${Math.floor(new Date(start).getUTCMonth() / 3) + 1}`;
  if (period === 'year') return iso.slice(0, 4);
  return iso.slice(0, 10);
};

function makeBuckets(at, period) {
  const count = PERIODS[period];
  const starts = [bucketStart(at, period)];
  while (starts.length < count) {
    const first = starts[0];
    // step back one bucket
    starts.unshift(bucketStart(first - 1, period));
  }
  return starts.map((start) => ({
    key: bucketLabel(start, period), start, end: bucketNext(start, period),
    feeEarned: 0, feeReversed: 0, processingRecovery: 0, providerFees: 0, employerPaid: 0, talentFunded: 0, payoutsPaid: 0, refundsPaid: 0, expenses: 0,
    founderAccrued: 0, founderPaid: 0, projectsFunded: 0, projectsCompleted: 0, projectsCancelled: 0,
  }));
}

const rate = (num, den) => (den > 0 ? mulDivRound(num, 10_000, den) : null);          // basis points; null when there is nothing to divide by
const avg = (total, n) => (n > 0 ? Math.floor(total / n) : null);                     // whole minor units, rounded down

// ---------- account helpers ----------
export function sumBalances(ctx, tx, prefix) {
  return tx.list('ledger_balances', (b) => b.id.startsWith(prefix)).reduce((s, b) => s + ctx.ledger.balance(tx, b.id), 0);
}

export function custodyBreakdown(ctx, tx) {
  const sweptOut = ctx.ledger.sumLines(tx, { account: ACCT.CUSTODY, side: SIDE.CREDIT, predicate: (e) => e.kind === 'FEE_SWEEP' });
  const revenueHeld = ctx.ledger.balance(tx, ACCT.REV_FEE) + ctx.ledger.balance(tx, ACCT.REV_PROCESSING) - sweptOut;
  const parts = {
    workerPools: sumBalances(ctx, tx, 'liability:talent_pool:'),
    workerPayable: sumBalances(ctx, tx, 'liability:worker_payable:'),
    unearnedFees: sumBalances(ctx, tx, 'liability:unearned_fee:'),
    refundsPayable: sumBalances(ctx, tx, 'liability:refund_payable:'),
    disputeHold: sumBalances(ctx, tx, 'liability:dispute_hold:'),
    taxPayable: ctx.ledger.balance(tx, ACCT.TAX_PAYABLE),
    earnedRevenueNotYetMoved: revenueHeld,
  };
  return { custody: ctx.ledger.balance(tx, ACCT.CUSTODY), ...parts, accountedFor: sum(Object.values(parts)) };
}

export function companyCash(ctx, tx) {
  const b = (a) => ctx.ledger.balance(tx, a);
  const earmarks = { operations: b(ACCT.OP_OPERATIONS), founder: b(ACCT.OP_FOUNDER), growth: b(ACCT.OP_GROWTH), compliance: b(ACCT.OP_COMPLIANCE), tax: b(ACCT.OP_TAX) };
  return { ...earmarks, unallocated: b(ACCT.OP_UNALLOCATED), total: sum(Object.values(earmarks)) + b(ACCT.OP_UNALLOCATED) };
}

// ---------- the founder / management overview ----------
export async function buildOverview(ctx, actor, { period = 'month', at = null } = {}) {
  assertCan(actor, 'finance.view.company');
  if (!PERIODS[period]) fail(ERR.INVALID_INPUT, 'Choose week, month, quarter or year', { period });
  return ctx.store.read(async (tx) => {
    const now = at ?? nowMs(ctx);
    const buckets = makeBuckets(now, period);
    const from = buckets[0].start; const to = buckets[buckets.length - 1].end;
    const where = (ms) => buckets.find((b) => ms >= b.start && ms < b.end);
    const inRange = (iso) => { const t = Date.parse(iso); return t >= from && t < to; };

    // ledger-driven series
    for (const e of tx.list('ledger_entries')) {
      const b = where(Date.parse(e.createdAt));
      if (!b) continue;
      const line = (account, side) => e.lines.filter((l) => l.account === account && l.side === side).reduce((s, l) => s + l.amount, 0);
      const lines = (pred, side) => e.lines.filter((l) => pred(l.account) && l.side === side).reduce((s, l) => s + l.amount, 0);
      if (e.kind === 'FEE_EARNED') b.feeEarned += line(ACCT.REV_FEE, SIDE.CREDIT);
      if (e.kind === 'REFUND_APPROVED') b.feeReversed += line(ACCT.REV_FEE, SIDE.DEBIT);
      if (e.kind === 'FUNDING_CONFIRMED') { b.employerPaid += line(ACCT.CUSTODY, SIDE.DEBIT); b.processingRecovery += line(ACCT.REV_PROCESSING, SIDE.CREDIT); }
      if (e.kind === 'PROVIDER_FEE_RECORDED') b.providerFees += line(ACCT.EXP_PROCESSING, SIDE.DEBIT);
      if (e.kind === 'PAYOUT_PAID') b.payoutsPaid += line(ACCT.CUSTODY, SIDE.CREDIT);
      if (e.kind === 'REFUND_PAID') b.refundsPaid += line(ACCT.CUSTODY, SIDE.CREDIT);
      if (e.kind === 'EXPENSE_BOOKED' || e.kind === 'FOUNDER_PAYMENT') b.expenses += lines((a) => a.startsWith('expense:'), SIDE.DEBIT);
      if (e.kind === 'FOUNDER_PAYMENT') b.founderPaid += line(ACCT.EXP_FOUNDER, SIDE.DEBIT);
    }
    for (const r of tx.list('founder_ledger', (x) => x.type === 'ACCRUAL')) { const b = where(Date.parse(r.at)); if (b) b.founderAccrued += r.amount; }
    const projects = tx.list('projects');
    const snaps = new Map(tx.list('snapshots').map((s) => [s.id, s]));
    for (const p of projects) {
      if (p.fundedAt) { const b = where(Date.parse(p.fundedAt)); if (b) { b.projectsFunded += 1; b.talentFunded += snaps.get(p.snapshotId)?.talentBudget || 0; } }
      if (p.completedAt) { const b = where(Date.parse(p.completedAt)); if (b) b.projectsCompleted += 1; }
      if (p.cancelledAt && p.fundedAt) { const b = where(Date.parse(p.cancelledAt)); if (b) b.projectsCancelled += 1; }
    }
    buckets.forEach((b) => { b.netRevenue = b.feeEarned - b.feeReversed + b.processingRecovery - b.providerFees; });

    // headline figures for the selected range
    const rangeSum = (k) => sum(buckets.map((b) => b[k]));
    const funded = projects.filter((p) => p.fundedAt && inRange(p.fundedAt));
    const completed = projects.filter((p) => p.completedAt && inRange(p.completedAt));
    const cancelledFunded = projects.filter((p) => p.cancelledAt && p.fundedAt && inRange(p.cancelledAt));
    const custody = custodyBreakdown(ctx, tx);
    const cash = companyCash(ctx, tx);
    const awaiting = tx.list('payments', (p) => ['CREATED', 'PENDING'].includes(p.status));
    const refundsDispute = tx.list('refunds', (r) => r.caseCode === 'DISPUTE' && inRange(r.createdAt));
    const expenseBalance = (a) => ctx.ledger.balance(tx, a);
    const totalExpenseBooked = [ACCT.EXP_PROCESSING, ACCT.EXP_OPERATIONS, ACCT.EXP_GROWTH, ACCT.EXP_COMPLIANCE, ACCT.EXP_FOUNDER, ACCT.EXP_TAX, ACCT.EXP_ADJUSTMENT].reduce((s, a) => s + expenseBalance(a), 0);
    const revenueBooked = ctx.ledger.balance(tx, ACCT.REV_FEE) + ctx.ledger.balance(tx, ACCT.REV_PROCESSING);
    const founder = founderPosition(ctx, tx, { month: monthKey(now) });

    const headline = {
      totalProjectVolume: rangeSum('talentFunded'),
      workerPayoutObligations: custody.workerPayable,
      talentFundsNotYetEarned: custody.workerPools + custody.disputeHold,
      collectedPlatformFees: rangeSum('feeEarned') - rangeSum('feeReversed'),
      netPlatformRevenue: rangeSum('netRevenue'),
      reserves: { infrastructure: cash.operations, founder: cash.founder, marketing: cash.growth, compliance: cash.compliance, tax: cash.tax, unallocated: cash.unallocated },
      totalExpenses: rangeSum('expenses') + rangeSum('providerFees'),
      companyProfitLoss: revenueBooked - totalExpenseBooked,                                   // all-time, accrual: revenue booked minus expenses booked
      averageRevenuePerCompletedProject: avg(completed.reduce((s, p) => s + (snaps.get(p.snapshotId)?.platformFeeAmount || 0), 0), completed.length),
      cancellationRateBps: rate(cancelledFunded.length, funded.length),
      disputeFeeRefunds: sum(refundsDispute.map((r) => r.components.feeReversal || 0)),
      awaitingPayment: { count: awaiting.length, amount: sum(awaiting.map((p) => p.amount)) },
      availableCompanyCash: cash.total,
      fundsCommittedToProjects: custody.workerPools + custody.workerPayable + custody.disputeHold + custody.refundsPayable + custody.unearnedFees + custody.taxPayable,
    };

    // marketplace / financial / product KPIs
    const startedProjects = projects.filter((p) => p.startedAt);
    const fundedAll = projects.filter((p) => p.fundedAt);
    const closed = fundedAll.filter((p) => [PRJ.COMPLETED, PRJ.CANCELLED].includes(p.status));
    const participants = tx.list('participants');
    const accepted = participants.filter((p) => p.acceptedAt);
    const rounds = tx.list('rounds');
    const r1 = rounds.filter((r) => r.round === 1 && r.decidedAt);
    const r1Entered = sum(r1.map((r) => (r.participantIds || []).length));
    const r1Valid = sum(r1.map((r) => r.validCount || 0));
    const finalists = participants.filter((p) => ['FINALIST', 'WINNER', 'FAILED_DELIVERY'].includes(p.status) || (p.statusReason === 'NOT_SELECTED') || (p.statusReason === 'SELECTED_FOR_FINAL')).length;
    const opened2 = rounds.filter((r) => r.round === 2 && r.opensAt).length;
    const opened3 = rounds.filter((r) => r.round === 3 && r.opensAt).length;
    const paidAllocs = tx.list('allocations', (a) => a.status === 'PAID');
    const paidWorkers = new Set(paidAllocs.map((a) => a.workerId));
    const employerCounts = new Map();
    fundedAll.forEach((p) => employerCounts.set(p.employerId, (employerCounts.get(p.employerId) || 0) + 1));
    const reviewTimes = rounds.filter((r) => r.decidedAt && r.closedAt).map((r) => Date.parse(r.decidedAt) - Date.parse(r.closedAt));
    const firstPaid = new Map();
    paidAllocs.forEach((a) => { const t = Date.parse(tx.get('payouts', a.payoutId)?.paidAt || a.createdAt); if (!firstPaid.has(a.workerId) || t < firstPaid.get(a.workerId)) firstPaid.set(a.workerId, t); });
    const kpis = {
      marketplace: {
        projectsPosted: projects.filter((p) => p.status !== PRJ.DRAFT).length, projectsFunded: fundedAll.length, completionRateBps: rate(fundedAll.filter((p) => p.status === PRJ.COMPLETED).length, closed.length),
        averageProjectBudget: avg(sum(fundedAll.map((p) => snaps.get(p.snapshotId)?.talentBudget || 0)), fundedAll.length),
        averageParticipants: startedProjects.length ? { numerator: accepted.length, denominator: startedProjects.length } : null,
        firstTimeWorkersEarning: [...firstPaid.values()].filter((t) => t >= from && t < to).length,
        repeatEmployerRateBps: rate([...employerCounts.values()].filter((n) => n > 1).length, employerCounts.size),
      },
      financial: {
        gmvTalentBudget: sum(fundedAll.map((p) => snaps.get(p.snapshotId)?.talentBudget || 0)), grossPlatformFeeRevenue: rangeSum('feeEarned'), netPlatformRevenue: rangeSum('netRevenue'),
        totalWorkerPayouts: rangeSum('payoutsPaid'), paymentProcessingCost: rangeSum('providerFees'), refunds: rangeSum('refundsPaid'),
        disputes: { open: tx.count('disputes', (d) => d.status === 'OPEN'), total: tx.count('disputes') }, operatingExpenses: rangeSum('expenses'),
        founderAccrued: rangeSum('founderAccrued'), founderPaid: rangeSum('founderPaid'), cashBalance: cash.total, operatingProfitLoss: headline.companyProfitLoss,
      },
      product: {
        round1CompletionRateBps: rate(r1Valid, r1Entered), round1To2ProgressionBps: rate(finalists, r1Valid), round2To3ConversionBps: rate(opened3, opened2),
        averagePayoutPerWorker: avg(sum(paidAllocs.map((a) => a.amount)), paidWorkers.size),
        successfulFinalDeliveryBps: rate(projects.filter((p) => p.status === PRJ.COMPLETED).length, opened3),
        averageReviewDays: reviewTimes.length ? { numerator: sum(reviewTimes), denominator: reviewTimes.length * DAY_MS } : null,
      },
    };

    // forecast: an estimate from historical volume, never added to collected revenue
    const pastFunded = buckets.slice(0, -1).map((b) => b.talentFunded);
    const recent = fundedAll.length ? pastFunded.slice(-3) : [];                  // no funded project yet means no history, so no forecast
    const policy = policiesAt(tx, now);
    const defaultRule = policy.feeRules.filter((r) => r.kind === 'DEFAULT').sort((a, b) => b.version - a.version)[0];
    const forecast = {
      isForecast: true,
      nextBucketFeeRevenue: recent.length && defaultRule ? mulDivRound(avg(sum(recent), recent.length) || 0, defaultRule.rateBps, 10_000) : null,
      basis: { periodsUsed: recent.length, averageTalentFunded: recent.length ? avg(sum(recent), recent.length) : null, feeRateBps: defaultRule?.rateBps ?? null },
      scheduledFees: custody.unearnedFees,                       // fee collected from employers but not yet earned (Round 1 has not started)
    };
    return { period, from: new Date(from).toISOString(), to: new Date(to).toISOString(), buckets, headline, custody, cash, founder: { ...founder, history: founder.history.slice(-50) }, kpis, forecast };
  });
}

// ---------- one project, for the employer, the workers and the administrators ----------
export async function projectFinanceView(ctx, actor, projectId) {
  return ctx.store.read(async (tx) => {
    const project = tx.require('projects', projectId);
    requireProjectRelation(tx, actor, project, FULL_VIEW, 'the finances of this project');
    const snapshot = project.snapshotId ? tx.get('snapshots', project.snapshotId) : null;
    const payment = project.paymentId ? tx.get('payments', project.paymentId) : null;
    const rounds = tx.list('rounds', (r) => r.projectId === projectId).sort((a, b) => a.round - b.round).map((r) => ({
      ...r,
      held: ctx.ledger.balance(tx, pool(projectId, r.round)),
      allocations: tx.list('allocations', (a) => a.projectId === projectId && a.round === r.round).map((a) => ({ ...a, payouts: tx.list('payouts', (p) => p.allocationId === a.id).sort((x, y) => x.attempt - y.attempt) })),
    }));
    const allocations = rounds.flatMap((r) => r.allocations);
    const refunds = tx.list('refunds', (r) => r.projectId === projectId);
    const paid = sum(allocations.filter((a) => a.status === 'PAID').map((a) => a.amount));
    const allocated = sum(allocations.map((a) => a.amount));
    return {
      project, snapshot, payment, rounds, refunds, participants: tx.list('participants', (p) => p.projectId === projectId),
      disputes: tx.list('disputes', (d) => d.projectId === projectId), licenses: tx.list('licenses', (l) => l.projectId === projectId),
      records: tx.list('records', (r) => r.projectId === projectId),
      totals: {
        talentBudget: snapshot?.talentBudget || 0, platformFee: snapshot?.platformFeeAmount || 0, tax: snapshot?.taxAmount || 0, processingFee: snapshot?.processingFee || 0, employerTotalPayable: snapshot?.employerTotalPayable || 0,
        allocated, paid, awaitingPayout: allocated - paid, unearnedHeld: sum(rounds.map((r) => r.held)) + ctx.ledger.balance(tx, `liability:dispute_hold:${projectId}`),
        refunded: sum(refunds.filter((r) => r.status === 'REFUNDED').map((r) => r.amount)), refundPending: sum(refunds.filter((r) => r.status !== 'REFUNDED').map((r) => r.amount)),
      },
      revenue: project.snapshotId ? projectRevenueFigures(ctx, tx, projectId) : null,
    };
  });
}

// ---------- a worker's own earnings: every amount, nothing hidden ----------
export async function workerEarnings(ctx, actor, workerId) {
  if (!signedIn(actor) || !(actor.id === workerId || isStaff(actor))) deny(actor, 'these earnings');
  return ctx.store.read(async (tx) => {
    const participations = tx.list('participants', (p) => p.workerId === workerId);
    const items = participations.map((p) => {
      const project = tx.get('projects', p.projectId);
      const snap = project?.snapshotId ? tx.get('snapshots', project.snapshotId) : null;
      const rounds = [1, 2, 3].map((n) => {
        const rnd = tx.find('rounds', (r) => r.projectId === p.projectId && r.round === n);
        const alloc = tx.find('allocations', (a) => a.projectId === p.projectId && a.round === n && a.workerId === workerId);
        const payout = alloc ? tx.list('payouts', (x) => x.allocationId === alloc.id).sort((a, b) => b.attempt - a.attempt)[0] : null;
        const sub = tx.list('submissions', (s) => s.participantId === p.id && s.round === n && s.status !== 'SUPERSEDED')[0];
        const reached = rnd && (rnd.participantIds || []).includes(p.id);
        let state = 'NOT_REACHED';
        if (alloc) state = payout?.status === 'PAID' ? 'PAID' : payout?.status === 'PROCESSING' ? 'PROCESSING' : payout?.status === 'FAILED' ? 'FAILED' : payout?.status === 'DISPUTED' ? 'DISPUTED' : 'EARNED_PAYOUT_PENDING';
        else if (reached && rnd.status === 'OPEN') state = sub ? 'SUBMITTED' : 'IN_PROGRESS';
        else if (reached && ['UNDER_REVIEW', 'SUBMISSION_CLOSED', 'DISPUTED'].includes(rnd.status)) state = sub?.status === 'VALID' ? 'VALID_AWAITING_CALCULATION' : sub ? 'UNDER_REVIEW' : 'NOT_SUBMITTED';
        else if (reached && rnd.status === 'CANCELLED') state = 'CANCELLED';
        return { round: n, poolAmount: rnd?.poolAmount ?? snap?.pools?.[n - 1] ?? 0, amount: alloc?.amount ?? 0, state, payoutId: payout?.id || null, bankReference: payout?.bankReference || null, submissionStatus: sub?.status || null };
      });
      return {
        participantId: p.id, projectId: p.projectId, title: project?.title, status: p.status, statusReason: p.statusReason, rounds,
        earned: sum(rounds.map((r) => r.amount)), paid: sum(rounds.filter((r) => r.state === 'PAID').map((r) => r.amount)),
        pending: sum(rounds.filter((r) => ['EARNED_PAYOUT_PENDING', 'PROCESSING', 'DISPUTED', 'FAILED'].includes(r.state)).map((r) => r.amount)),
        // a worker is never charged a fee: the platform fee is paid by the employer on top of the budget
        feeCharged: 0,
      };
    });
    return { items, totals: { earned: sum(items.map((i) => i.earned)), paid: sum(items.map((i) => i.paid)), pending: sum(items.map((i) => i.pending)) } };
  });
}

// ---------- the administrator's operations desk ----------
export async function adminOperations(ctx, actor) {
  assertCan(actor, 'finance.view.operations');
  return ctx.store.read(async (tx) => {
    const payouts = tx.list('payouts').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const refunds = tx.list('refunds').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const byStatus = (list, s) => list.filter((x) => x.status === s);
    return {
      payouts: { pending: byStatus(payouts, 'PAYOUT_PENDING'), processing: byStatus(payouts, 'PROCESSING'), paid: byStatus(payouts, 'PAID'), failed: byStatus(payouts, 'FAILED'), disputed: byStatus(payouts, 'DISPUTED') },
      refunds: { pending: byStatus(refunds, 'REFUND_PENDING'), refunded: byStatus(refunds, 'REFUNDED'), failed: byStatus(refunds, 'FAILED') },
      exceptions: tx.list('exceptions', (e) => e.status === 'OPEN'),
      disputes: tx.list('disputes', (d) => d.status === 'OPEN'),
      disputedAmount: sumBalances(ctx, tx, 'liability:dispute_hold:'),
      approvals: tx.list('approvals', (a) => a.status === 'PENDING'),
      providerTransactions: tx.list('provider_txns').sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 200),
      webhookEvents: tx.list('webhook_events').sort((a, b) => (a.receivedAt < b.receivedAt ? 1 : -1)).slice(0, 100),
      fraudFlags: tx.list('fraud_flags', (f) => f.status === 'OPEN'),
      awaitingPayment: tx.list('payments', (p) => ['CREATED', 'PENDING'].includes(p.status)),
      custody: custodyBreakdown(ctx, tx), cash: companyCash(ctx, tx),
    };
  });
}

// ---------- integrity: every one of these must hold after every operation ----------
export async function checkInvariants(ctx, actor) {
  requireStaff(actor, 'the reconciliation');
  return ctx.store.read(async (tx) => {
    const checks = [];
    const add = (name, ok, detail = {}) => checks.push({ name, ok, ...detail });

    const chain = ctx.ledger.verify(tx);
    add('LEDGER_CHAIN_AND_BALANCES', chain.ok, { entries: chain.entries, problems: chain.problems.slice(0, 5) });
    const audit = ctx.audit.verify(tx);
    add('AUDIT_CHAIN', audit.ok, { entries: audit.entries, problems: (audit.problems || []).slice(0, 5) });

    const c = custodyBreakdown(ctx, tx);
    add('CUSTODY_EQUALS_WHAT_IS_OWED', c.custody === c.accountedFor, { custody: c.custody, accountedFor: c.accountedFor });

    for (const p of tx.list('projects', (x) => x.snapshotId && x.fundedAt)) {
      const snap = tx.require('snapshots', p.snapshotId);
      const heldPools = sum([1, 2, 3].map((n) => ctx.ledger.balance(tx, pool(p.id, n)))) + ctx.ledger.balance(tx, `liability:dispute_hold:${p.id}`);
      const allocated = sum(tx.list('allocations', (a) => a.projectId === p.id).map((a) => a.amount));
      const refunded = sum(tx.list('refunds', (r) => r.projectId === p.id).map((r) => sum(r.components.pools)));
      add(`TALENT_BUDGET_CONSERVED:${p.id}`, snap.talentBudget === heldPools + allocated + refunded, { talentBudget: snap.talentBudget, heldPools, allocated, refunded });

      const feeLeft = ctx.ledger.balance(tx, `liability:unearned_fee:${p.id}`);
      const feeEarned = ctx.ledger.sumLines(tx, { account: ACCT.REV_FEE, side: SIDE.CREDIT, predicate: (e) => e.kind === 'FEE_EARNED' && e.refs?.projectId === p.id });
      const feeRefundedUnearned = sum(tx.list('refunds', (r) => r.projectId === p.id).map((r) => r.components.fee || 0));
      add(`FEE_CONSERVED:${p.id}`, snap.platformFeeAmount === feeLeft + feeEarned + feeRefundedUnearned, { platformFee: snap.platformFeeAmount, feeLeft, feeEarned, feeRefundedUnearned });

      for (const rnd of tx.list('rounds', (r) => r.projectId === p.id)) {
        const allocs = tx.list('allocations', (a) => a.projectId === p.id && a.round === rnd.round && a.kind === 'ROUND_PAYOUT');
        const total = sum(allocs.map((a) => a.amount));
        add(`ROUND_ALLOCATION_WITHIN_POOL:${rnd.id}`, total <= rnd.poolAmount && (!allocs.length || total === rnd.poolAmount), { total, poolAmount: rnd.poolAmount });
      }
    }
    for (const pay of tx.list('payouts', (x) => x.status === 'PAID')) {
      const alloc = tx.get('allocations', pay.allocationId);
      add(`PAID_PAYOUT_MATCHES_ALLOCATION:${pay.id}`, Boolean(alloc) && alloc.amount === pay.amount && alloc.status === 'PAID', { payout: pay.amount, allocation: alloc?.amount });
    }
    // No earned amount can vanish: every allocation keeps at least one payout attempt on record, and what workers are still owed equals what the ledger says is payable.
    const live = tx.list('allocations', (a) => a.status !== 'SUPERSEDED');
    const orphan = live.filter((a) => !tx.find('payouts', (p) => p.allocationId === a.id));
    add('EVERY_ALLOCATION_HAS_A_PAYOUT_TRAIL', orphan.length === 0, { orphans: orphan.map((a) => a.id).slice(0, 5) });
    const stillOwed = sum(live.filter((a) => a.status !== 'PAID').map((a) => a.amount));
    const payable = sum(tx.list('projects').map((p) => ctx.ledger.balance(tx, workerPayable(p.id))));
    add('WORKER_PAYABLE_EQUALS_UNPAID_ALLOCATIONS', stillOwed === payable, { stillOwed, payable });
    for (const a of tx.list('revenue_allocations')) {
      add(`REVENUE_SPLIT_EXACT:${a.id}`, sum(Object.values(a.shares)) + a.taxSetAside === a.net, { net: a.net, shares: a.shares, taxSetAside: a.taxSetAside });
    }
    const fnd = tx.list('founder_ledger');
    const accrued = sum(fnd.filter((r) => r.type === 'ACCRUAL').map((r) => r.amount));
    const paid = sum(fnd.filter((r) => r.type === 'PAYMENT').map((r) => r.amount));
    const movedOut = ctx.ledger.sumLines(tx, { account: ACCT.OP_FOUNDER, side: SIDE.CREDIT, predicate: (e) => e.kind === 'RESERVE_TRANSFER' });
    add('FOUNDER_RESERVE_RECONCILES', ctx.ledger.balance(tx, ACCT.OP_FOUNDER) === accrued - paid - movedOut, { accrued, paid, movedOut, balance: ctx.ledger.balance(tx, ACCT.OP_FOUNDER) });
    // A credential whose content no longer matches its hash has been edited. (The signature itself is checked whenever someone verifies a card.)
    const edited = tx.list('records').filter((r) => hashRecord(r.payload) !== r.contentHash);
    add('RECORD_HASHES_MATCH', edited.length === 0, { records: edited.map((r) => r.id).slice(0, 5) });
    // A forged card can carry a recomputed hash but not our signature: check every signature against the keys we trust.
    const signedRecords = tx.list('records', (r) => r.signature);
    const forged = [];
    if (ctx.signer) for (const r of signedRecords) { if (!(await ctx.signer.verify(r.contentHash, r.signature, r.keyId))) forged.push(r.id); }
    add('RECORD_SIGNATURES_VALID', forged.length === 0, { checked: ctx.signer ? signedRecords.length : 0, skipped: ctx.signer ? undefined : 'no verification key is configured', records: forged.slice(0, 5) });
    return { ok: checks.every((x) => x.ok), checks, failed: checks.filter((x) => !x.ok) };
  });
}
