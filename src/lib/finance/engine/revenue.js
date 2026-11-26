// The Revenue Allocation Engine and the founder compensation reserve.
//
// Only money the company has actually earned and collected is ever allocated:
//
//   platform fee earned (net of fee refunds) + processing-fee recovery
//   − payment-provider fees actually incurred
//   − the share set aside for the company's own taxes (policy, 0 until accounting sets it)
//   = distributable revenue  →  split into four budgets by the allocation policy in force at the time of the sweep
//
// The four budgets are earmarks of the company's OWN cash (asset:operating:*). They are filled by sweeping earned revenue out of custody,
// never from a project pool: a founder payment can only come out of the founder budget, and that budget only grows through this allocation.
import { ACCT, ALLOCATION_KEYS, ERR, PROJECT_STATUS as PRJ, SIDE } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan } from '../rbac.js';
import { monthKey } from '../clock.js';
import { applyBps, isMoney, splitByBps } from '../money.js';
import { guarded, registerExecutor } from './approvals.js';
import { C, D, getProject, nowIso, nowMs, policiesAt, positive, record } from './kit.js';

// Pure: the split. Exposed so the admin screen can preview the effect of a policy change with exactly the code that will run.
export function computeDistribution({ gross, providerFees, policy }) {
  const net = Math.max(0, gross - providerFees);
  const taxSetAside = applyBps(net, policy.taxSetAsideBps || 0);
  const distributable = net - taxSetAside;
  const order = ALLOCATION_KEYS;
  const list = splitByBps(distributable, order.map((k) => policy.bps[k]), order.indexOf('compliance'));
  const shares = Object.fromEntries(order.map((k, i) => [k, list[i]]));
  return { gross, providerFees, net, taxSetAside, distributable, shares, shortfall: Math.max(0, providerFees - gross) };
}

const sumFor = (ctx, tx, { account, side, kind, projectId }) => ctx.ledger.sumLines(tx, { account, side, predicate: (e) => e.kind === kind && e.refs?.projectId === projectId });

// What this project has actually earned and what it cost to collect it.
export function projectRevenueFigures(ctx, tx, projectId) {
  const feeEarned = sumFor(ctx, tx, { account: ACCT.REV_FEE, side: SIDE.CREDIT, kind: 'FEE_EARNED', projectId });
  const feeReversed = sumFor(ctx, tx, { account: ACCT.REV_FEE, side: SIDE.DEBIT, kind: 'REFUND_APPROVED', projectId });
  const recovery = sumFor(ctx, tx, { account: ACCT.REV_PROCESSING, side: SIDE.CREDIT, kind: 'FUNDING_CONFIRMED', projectId });
  const providerFees = sumFor(ctx, tx, { account: ACCT.EXP_PROCESSING, side: SIDE.DEBIT, kind: 'PROVIDER_FEE_RECORDED', projectId });
  return { feeEarned, feeReversed, feeNet: feeEarned - feeReversed, recovery, providerFees, gross: feeEarned - feeReversed + recovery };
}

export function sweepBlockers(ctx, tx, project) {
  const blockers = [];
  if (![PRJ.COMPLETED, PRJ.CANCELLED].includes(project.status)) blockers.push('PROJECT_NOT_FINISHED');
  if (tx.find('disputes', (d) => d.projectId === project.id && d.status === 'OPEN')) blockers.push('DISPUTE_OPEN');
  if (tx.find('refunds', (r) => r.projectId === project.id && r.status !== 'REFUNDED')) blockers.push('REFUND_NOT_SETTLED');
  if (tx.find('allocations', (a) => a.projectId === project.id && a.status !== 'PAID')) blockers.push('PAYOUT_NOT_SETTLED');
  if (tx.find('rounds', (r) => r.projectId === project.id && ['OPEN', 'SUBMISSION_CLOSED', 'UNDER_REVIEW', 'APPROVED', 'PAYOUT_PENDING', 'PAYOUT_PROCESSING', 'DISPUTED'].includes(r.status))) blockers.push('ROUND_NOT_SETTLED');
  if (tx.find('exceptions', (e) => e.projectId === project.id && e.status === 'OPEN')) blockers.push('OPEN_EXCEPTION');
  return blockers;
}

export async function sweepProjectRevenue(ctx, actor, { projectId }) {
  assertCan(actor, 'finance.sweep');
  return ctx.store.tx(async (tx) => {
    const project = getProject(tx, projectId);
    if (project.feeSweptAt) fail(ERR.FEE_ALREADY_SWEPT, 'This project’s revenue was already allocated', { projectId });
    const blockers = sweepBlockers(ctx, tx, project);
    if (blockers.length) fail(ERR.SWEEP_NOT_READY, 'The project still has open money matters: revenue is allocated only when everything is settled', { blockers });
    const fig = projectRevenueFigures(ctx, tx, projectId);
    if (fig.gross === 0 && fig.providerFees === 0) fail(ERR.SWEEP_NOT_READY, 'There is no revenue to allocate for this project', { blockers: ['NO_REVENUE'] });
    const policy = policiesAt(tx, nowMs(ctx)).allocation;
    const dist = computeDistribution({ gross: fig.gross, providerFees: fig.providerFees, policy });
    const refs = { projectId };
    const entries = [];
    if (fig.gross > 0) {
      entries.push(ctx.ledger.post(tx, { kind: 'FEE_SWEEP', actorId: actor.id, idempotencyKey: `sweep:${projectId}`, memo: 'Earned revenue moved out of custody', refs, lines: [D(ACCT.OP_UNALLOCATED, fig.gross), C(ACCT.CUSTODY, fig.gross)] }).entry);
    }
    const settled = Math.min(fig.providerFees, fig.gross);
    if (settled > 0) {
      entries.push(ctx.ledger.post(tx, { kind: 'PROVIDER_FEE_SETTLED', actorId: actor.id, idempotencyKey: `pfee-settle:${projectId}`, memo: 'Payment provider fees paid from earned revenue', refs, lines: [D(ACCT.PROVIDER_FEES_PAYABLE, settled), C(ACCT.OP_UNALLOCATED, settled)] }).entry);
    }
    if (dist.net > 0) {
      entries.push(ctx.ledger.post(tx, {
        kind: 'REVENUE_ALLOCATED', actorId: actor.id, idempotencyKey: `allocate:${projectId}`, memo: `Revenue allocation (policy v${policy.version})`, refs,
        lines: positive([
          D(ACCT.OP_TAX, dist.taxSetAside), D(ACCT.OP_OPERATIONS, dist.shares.operations), D(ACCT.OP_FOUNDER, dist.shares.founder),
          D(ACCT.OP_GROWTH, dist.shares.growth), D(ACCT.OP_COMPLIANCE, dist.shares.compliance), C(ACCT.OP_UNALLOCATED, dist.net),
        ]),
      }).entry);
    }
    const allocation = tx.insert('revenue_allocations', {
      id: ctx.ids.next('ral'), projectId, sweepId: 'sweep-1', currency: project.currency, ...dist, policyVersion: policy.version, bps: { ...policy.bps }, taxSetAsideBps: policy.taxSetAsideBps || 0,
      figures: fig, ledgerEntryIds: entries.map((e) => e.id), at: nowIso(ctx), by: actor.id, month: monthKey(nowMs(ctx)),
    });
    if (dist.shares.founder > 0) {
      tx.insert('founder_ledger', { id: ctx.ids.next('fnd'), seq: tx.nextSeq('founder'), type: 'ACCRUAL', amount: dist.shares.founder, month: monthKey(nowMs(ctx)), projectId, allocationId: allocation.id, at: nowIso(ctx), note: `Allocation from project ${projectId}`, by: actor.id });
    }
    tx.update('projects', projectId, { feeSweptAt: nowIso(ctx) });
    record(ctx, tx, actor, 'revenue.sweep', 'project', projectId, { after: { gross: dist.gross, providerFees: dist.providerFees, net: dist.net, taxSetAside: dist.taxSetAside, shares: dist.shares, policyVersion: policy.version } });
    return allocation;
  });
}

// ---------- founder compensation ----------
export const founderPosition = (ctx, tx, { month = monthKey(nowMs(ctx)) } = {}) => {
  const rows = tx.list('founder_ledger').sort((a, b) => a.seq - b.seq);
  const accrued = rows.filter((r) => r.type === 'ACCRUAL').reduce((s, r) => s + r.amount, 0);
  const paid = rows.filter((r) => r.type === 'PAYMENT').reduce((s, r) => s + r.amount, 0);
  const inMonth = rows.filter((r) => r.month === month);
  const policy = policiesAt(tx, nowMs(ctx)).allocation;
  return {
    month, accruedTotal: accrued, paidTotal: paid, available: ctx.ledger.balance(tx, ACCT.OP_FOUNDER),
    accruedThisMonth: inMonth.filter((r) => r.type === 'ACCRUAL').reduce((s, r) => s + r.amount, 0),
    paidThisMonth: inMonth.filter((r) => r.type === 'PAYMENT').reduce((s, r) => s + r.amount, 0),
    monthlyTarget: policy.founderMonthlyTarget || 0, history: rows,
  };
};

export async function proposeFounderPayment(ctx, actor, { amount, note = '' }) {
  assertCan(actor, 'founder.payment.propose');
  if (!isMoney(amount) || amount <= 0) fail(ERR.INVALID_AMOUNT, 'Enter the amount to pay', { field: 'amount' });
  return ctx.store.tx(async (tx) => {
    const available = ctx.ledger.balance(tx, ACCT.OP_FOUNDER);
    if (amount > available) fail(ERR.FOUNDER_LIMIT, 'The founder budget does not hold that much', { available, amount });
    return guarded(ctx, tx, actor, {
      required: true, kind: 'FOUNDER_PAYMENT', amount, payload: { amount, note: String(note).slice(0, 200) },
      summary: `Pay ${amount} from the founder compensation budget`,
    }, () => null);
  });
}

registerExecutor('FOUNDER_PAYMENT', async (ctx, tx, { maker, checker, payload }) => {
  const available = ctx.ledger.balance(tx, ACCT.OP_FOUNDER);
  if (payload.amount > available) fail(ERR.FOUNDER_LIMIT, 'The founder budget no longer holds that much', { available, amount: payload.amount });
  const posted = ctx.ledger.post(tx, {
    kind: 'FOUNDER_PAYMENT', actorId: checker.id, memo: 'Founder compensation paid from the founder budget', refs: { makerId: maker.id },
    lines: [D(ACCT.EXP_FOUNDER, payload.amount), C(ACCT.OP_FOUNDER, payload.amount)],
  });
  tx.insert('founder_ledger', { id: ctx.ids.next('fnd'), seq: tx.nextSeq('founder'), type: 'PAYMENT', amount: payload.amount, month: monthKey(nowMs(ctx)), ledgerEntryId: posted.entry.id, at: nowIso(ctx), note: payload.note, proposedBy: maker.id, approvedBy: checker.id });
  record(ctx, tx, checker, 'founder.payment', 'ledger', posted.entry.id, { after: { amount: payload.amount }, meta: { maker: maker.id } });
  return { result: { ledgerEntryId: posted.entry.id } };
});

// ---------- the other budgets ----------
const BUDGETS = { operations: ACCT.OP_OPERATIONS, growth: ACCT.OP_GROWTH, compliance: ACCT.OP_COMPLIANCE, tax: ACCT.OP_TAX };
const BUDGET_EXPENSE = { operations: ACCT.EXP_OPERATIONS, growth: ACCT.EXP_GROWTH, compliance: ACCT.EXP_COMPLIANCE, tax: ACCT.EXP_TAX };

export async function proposeExpense(ctx, actor, { budget, amount, memo }) {
  assertCan(actor, 'finance.expense.propose');
  if (!BUDGETS[budget]) fail(ERR.INVALID_INPUT, 'Choose operations, growth, compliance or tax', { budget });
  if (!isMoney(amount) || amount <= 0) fail(ERR.INVALID_AMOUNT, 'Enter the amount', { field: 'amount' });
  if (String(memo || '').trim().length < 5) fail(ERR.INVALID_INPUT, 'Say what the money was spent on', { field: 'memo' });
  return ctx.store.tx(async (tx) => {
    if (amount > ctx.ledger.balance(tx, BUDGETS[budget])) fail(ERR.FOUNDER_LIMIT, 'That budget does not hold that much', { amount });
    const threshold = policiesAt(tx, nowMs(ctx)).settings.refundSecondApprovalMin;
    return guarded(ctx, tx, actor, {
      required: amount >= threshold, kind: 'EXPENSE', amount, payload: { budget, amount, memo: String(memo).trim().slice(0, 200) }, summary: `Book ${amount} against the ${budget} budget: ${memo}`,
    }, () => bookExpense(ctx, tx, actor, { budget, amount, memo: String(memo).trim().slice(0, 200) }));
  });
}
function bookExpense(ctx, tx, actor, { budget, amount, memo }) {
  const posted = ctx.ledger.post(tx, { kind: 'EXPENSE_BOOKED', actorId: actor.id, memo, refs: { budget }, lines: [D(BUDGET_EXPENSE[budget], amount), C(BUDGETS[budget], amount)] });
  record(ctx, tx, actor, 'expense.book', 'ledger', posted.entry.id, { after: { budget, amount, memo } });
  return { status: 'BOOKED', ledgerEntryId: posted.entry.id };
}
registerExecutor('EXPENSE', async (ctx, tx, { checker, payload }) => ({ result: bookExpense(ctx, tx, checker, payload) }));

// Moving earmarked cash between budgets is an adjustment: it always needs a second reviewer, and it can never fill the founder budget.
export async function proposeBudgetTransfer(ctx, actor, { from, to, amount, reason }) {
  assertCan(actor, 'finance.adjust.propose');
  const sources = { ...BUDGETS, founder: ACCT.OP_FOUNDER, unallocated: ACCT.OP_UNALLOCATED };
  if (!sources[from] || !BUDGETS[to] || from === to) fail(ERR.ADJUSTMENT_INVALID, 'Choose two different budgets; the founder budget cannot receive a transfer', { from, to });
  if (!isMoney(amount) || amount <= 0) fail(ERR.INVALID_AMOUNT, 'Enter the amount', { field: 'amount' });
  if (String(reason || '').trim().length < 10) fail(ERR.INVALID_INPUT, 'Explain the adjustment (at least 10 characters)', { field: 'reason' });
  return ctx.store.tx(async (tx) => {
    if (amount > ctx.ledger.balance(tx, sources[from])) fail(ERR.ADJUSTMENT_INVALID, 'The source budget does not hold that much', { amount });
    return guarded(ctx, tx, actor, {
      required: true, kind: 'BUDGET_TRANSFER', amount, payload: { from, to, amount, reason: String(reason).trim() }, summary: `Move ${amount} from ${from} to ${to}: ${reason}`,
    }, () => null);
  });
}
registerExecutor('BUDGET_TRANSFER', async (ctx, tx, { maker, checker, payload }) => {
  const sources = { ...BUDGETS, founder: ACCT.OP_FOUNDER, unallocated: ACCT.OP_UNALLOCATED };
  const posted = ctx.ledger.post(tx, {
    kind: 'RESERVE_TRANSFER', actorId: checker.id, memo: payload.reason, refs: { makerId: maker.id, from: payload.from, to: payload.to },
    lines: [D(BUDGETS[payload.to], payload.amount), C(sources[payload.from], payload.amount)],
  });
  record(ctx, tx, checker, 'budget.transfer', 'ledger', posted.entry.id, { after: payload, meta: { maker: maker.id } });
  return { result: { ledgerEntryId: posted.entry.id } };
});

// Tax collected from employers is owed to the tax authority. It is remitted out of custody, with a second reviewer.
export async function proposeTaxRemittance(ctx, actor, { amount, reference }) {
  assertCan(actor, 'finance.tax.remit');
  if (!isMoney(amount) || amount <= 0) fail(ERR.INVALID_AMOUNT, 'Enter the amount', { field: 'amount' });
  if (String(reference || '').trim().length < 4) fail(ERR.INVALID_INPUT, 'Enter the payment reference of the tax authority', { field: 'reference' });
  return ctx.store.tx(async (tx) => {
    if (amount > ctx.ledger.balance(tx, ACCT.TAX_PAYABLE)) fail(ERR.ADJUSTMENT_INVALID, 'More than the tax currently owed', { amount });
    return guarded(ctx, tx, actor, { required: true, kind: 'TAX_REMITTANCE', amount, payload: { amount, reference: String(reference).trim() }, summary: `Remit ${amount} of collected tax (ref ${reference})` }, () => null);
  });
}
registerExecutor('TAX_REMITTANCE', async (ctx, tx, { maker, checker, payload }) => {
  const posted = ctx.ledger.post(tx, {
    kind: 'TAX_REMITTED', actorId: checker.id, memo: `Tax remitted ${payload.reference}`, refs: { makerId: maker.id, reference: payload.reference },
    lines: [D(ACCT.TAX_PAYABLE, payload.amount), C(ACCT.CUSTODY, payload.amount)],
  });
  record(ctx, tx, checker, 'tax.remit', 'ledger', posted.entry.id, { after: payload, meta: { maker: maker.id } });
  return { result: { ledgerEntryId: posted.entry.id } };
});
