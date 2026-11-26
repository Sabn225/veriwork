// What the founder and the management team see. The point of these tests is not the arithmetic of a chart but its honesty:
// money that was asked for, authorised or merely held for a project is never revenue and never company cash.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReconciled, confirmations, makeWorld, rejectsWith } from './world.js';
import { ERR } from '../index.js';

const FEE = 750_000;
const overview = (w, opts = { period: 'month' }, by = w.founder) => w.engine.analytics.overview(by, opts);

// Draft → funded → opened → five accepted → Round 1 started: the platform fee of this project is now earned.
async function startedProject(w, talentBudget = 5_000_000) {
  const project = await w.draft({ talentBudget });
  await w.fund(project.id);
  await w.open(project.id);
  const five = w.workers.slice(0, 5);
  const parts = await w.applyAndAccept(project.id, five);
  await w.start(project.id);
  return { project, five, parts };
}

test('money that was asked for, or is merely held for a project, is never revenue and never company cash', async () => {
  const w = await makeWorld();
  const project = await w.draft();

  // 1. the employer asked to pay: a payment is waiting for the bank, nothing has arrived
  const sub = await w.engine.funding.submit(w.employer, { projectId: project.id, providerId: 'simulated', confirmations });
  let v = await overview(w);
  assert.deepEqual(v.headline.awaitingPayment, { count: 1, amount: 5_750_000 }, 'shown, but separately');
  assert.equal(v.headline.collectedPlatformFees, 0);
  assert.equal(v.headline.netPlatformRevenue, 0);
  assert.equal(v.headline.availableCompanyCash, 0);
  assert.equal(v.headline.fundsCommittedToProjects, 0);
  assert.equal(v.headline.totalProjectVolume, 0, 'an unfunded project is not volume');
  assert.equal(v.custody.custody, 0);

  // 2. the provider confirmed the transfer: the money is held, none of it is the company's yet
  await w.engine.receiveWebhook({ providerId: 'simulated', ...w.provider.sim.transferReceived({ reference: sub.payment.reference, amount: sub.payment.amount }) });
  v = await overview(w);
  assert.deepEqual(v.headline.awaitingPayment, { count: 0, amount: 0 });
  assert.equal(v.custody.custody, 5_750_000);
  assert.equal(v.custody.workerPools, 5_000_000);
  assert.equal(v.custody.unearnedFees, FEE);
  assert.equal(v.headline.collectedPlatformFees, 0, 'the fee is paid, but it is not earned until Round 1 starts');
  assert.equal(v.headline.netPlatformRevenue, 0);
  assert.equal(v.headline.availableCompanyCash, 0, 'escrow-style money held for the project is not available company cash');
  assert.equal(v.headline.fundsCommittedToProjects, 5_750_000);
  assert.equal(v.headline.talentFundsNotYetEarned, 5_000_000);
  assert.equal(v.headline.totalProjectVolume, 5_000_000);
  assert.equal(v.forecast.isForecast, true);
  assert.equal(v.forecast.scheduledFees, FEE, 'fees already paid but not yet earned are scheduled, not collected');

  // 3. Round 1 starts: the fee is earned — and still sits in custody until the project closes
  await w.open(project.id);
  const five = w.workers.slice(0, 5);
  const parts = await w.applyAndAccept(project.id, five);
  await w.start(project.id);
  v = await overview(w);
  assert.equal(v.headline.collectedPlatformFees, FEE);
  assert.equal(v.headline.netPlatformRevenue, FEE);
  assert.equal(v.custody.unearnedFees, 0);
  assert.equal(v.custody.earnedRevenueNotYetMoved, FEE);
  assert.equal(v.headline.availableCompanyCash, 0, 'earned is not the same as available: the project has not closed');
  assert.equal(v.headline.fundsCommittedToProjects, 5_000_000);

  // 4. the competition runs and every worker amount is earned
  await w.playRound(project.id, 1, five);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  await w.playRound(project.id, 2, five.slice(0, 2));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  await w.playRound(project.id, 3, five.slice(0, 1));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 3 });
  v = await overview(w);
  assert.equal(v.headline.workerPayoutObligations, 5_000_000, 'earned and still owed to the workers');
  assert.equal(v.headline.talentFundsNotYetEarned, 0);
  assert.equal(v.headline.availableCompanyCash, 0);

  // 5. the workers are paid: only the earned fee remains in custody
  await w.payAll(project.id, five);
  v = await overview(w);
  assert.equal(v.headline.workerPayoutObligations, 0);
  assert.equal(v.custody.custody, FEE);
  assert.equal(v.headline.availableCompanyCash, 0);
  assert.equal(v.headline.fundsCommittedToProjects + v.custody.earnedRevenueNotYetMoved, v.custody.custody, 'custody is exactly: money owed to others + revenue not yet moved');

  // 6. the project is settled and its revenue is allocated: now, and only now, it is company money
  await w.sweep(project.id);
  v = await overview(w);
  assert.equal(v.custody.custody, 0);
  assert.equal(v.headline.availableCompanyCash, FEE);
  assert.deepEqual(v.headline.reserves, { infrastructure: 262_500, founder: 225_000, marketing: 150_000, compliance: 112_500, tax: 0, unallocated: 0 });
  assert.equal(v.headline.fundsCommittedToProjects, 0);
  assert.equal(v.headline.companyProfitLoss, FEE);
  assert.equal(v.headline.averageRevenuePerCompletedProject, FEE);
  assert.equal(v.headline.cancellationRateBps, 0);
  assert.equal(v.founder.available, 225_000);
  assert.equal(v.founder.accruedTotal, 225_000);
  assert.equal(v.founder.paidTotal, 0);
  assert.equal(v.founder.monthlyTarget, 0, 'no target is invented: it stays 0 until management sets one');
  await assertReconciled(w);
});

test('the same history can be read by week, month, quarter and year, and every view adds up to the same totals', async () => {
  const w = await makeWorld();                                        // starts Monday 2026-03-02
  await startedProject(w, 5_000_000);                                 // fee 750,000 on 2026-03-02
  w.day(40);                                                          // 2026-04-11
  await startedProject(w, 2_000_000);                                 // fee 300,000
  w.day(100);                                                         // 2026-07-20 (a Monday)
  await startedProject(w, 10_000_000);                                // fee 1,500,000

  const month = await overview(w, { period: 'month' });
  assert.equal(month.buckets.length, 12);
  const byKey = (v) => Object.fromEntries(v.buckets.map((b) => [b.key, b]));
  assert.equal(byKey(month)['2026-03'].feeEarned, 750_000);
  assert.equal(byKey(month)['2026-04'].feeEarned, 300_000);
  assert.equal(byKey(month)['2026-05'].feeEarned, 0);
  assert.equal(byKey(month)['2026-07'].feeEarned, 1_500_000);
  assert.equal(byKey(month)['2026-07'].projectsFunded, 1);
  assert.equal(month.headline.collectedPlatformFees, 2_550_000);
  assert.equal(month.headline.totalProjectVolume, 17_000_000);

  const quarter = await overview(w, { period: 'quarter' });
  assert.deepEqual(['2026-Q1', '2026-Q2', '2026-Q3'].map((k) => byKey(quarter)[k].feeEarned), [750_000, 300_000, 1_500_000]);
  assert.equal(quarter.headline.collectedPlatformFees, 2_550_000);

  const year = await overview(w, { period: 'year' });
  assert.equal(byKey(year)['2026'].feeEarned, 2_550_000);
  assert.equal(year.headline.collectedPlatformFees, 2_550_000);

  // twelve weeks back from the current Monday reaches 4 May: only the newest project falls inside
  const week = await overview(w, { period: 'week' });
  assert.equal(week.buckets.length, 12);
  assert.equal(week.buckets[0].key, '2026-05-04');
  assert.equal(week.buckets[11].key, '2026-07-20');
  assert.equal(week.headline.collectedPlatformFees, 1_500_000);
  assert.equal(week.headline.totalProjectVolume, 10_000_000);

  // every view is the sum of its buckets
  for (const v of [month, quarter, year, week]) {
    assert.equal(v.headline.collectedPlatformFees, v.buckets.reduce((s, b) => s + b.feeEarned - b.feeReversed, 0));
    assert.equal(v.headline.netPlatformRevenue, v.buckets.reduce((s, b) => s + b.netRevenue, 0));
  }

  // "as of" an earlier date: the report for the end of April does not know about July
  const april = await overview(w, { period: 'month', at: Date.parse('2026-04-30T12:00:00.000Z') });
  assert.equal(april.headline.collectedPlatformFees, 1_050_000);
  assert.equal(byKey(april)['2026-04'].feeEarned, 300_000);

  await rejectsWith(overview(w, { period: 'decade' }), ERR.INVALID_INPUT);
  await assertReconciled(w);
});

test('the forecast is an estimate from history, labelled as one, and never added to what was collected', async () => {
  const w = await makeWorld();
  const empty = await overview(w);
  assert.equal(empty.forecast.isForecast, true);
  assert.equal(empty.forecast.nextBucketFeeRevenue, null, 'no history, no forecast: it does not invent one');
  assert.equal(empty.forecast.basis.periodsUsed, 0);

  await startedProject(w, 5_000_000);
  w.day(35);
  await startedProject(w, 5_000_000);
  w.day(35);
  await startedProject(w, 5_000_000);
  w.day(35);
  const v = await overview(w);
  assert.ok(v.forecast.nextBucketFeeRevenue > 0);
  assert.equal(v.forecast.basis.feeRateBps, 1500, 'the forecast says which fee rate it assumed');
  assert.equal(v.headline.collectedPlatformFees, 2_250_000, 'collected fees are what was earned, whatever the forecast says');
  assert.equal(v.headline.netPlatformRevenue, 2_250_000);
  assert.ok(!('forecast' in v.headline), 'nothing forecast sits among the headline figures');
});

test('cancellations, completion rate and fees per project come from what happened, and a cancelled project earns nothing', async () => {
  const w = await makeWorld();
  // A: a completed project
  const { project: a, five } = await w.briefExample();
  await w.payAll(a.id, five);
  await w.sweep(a.id);
  // B: funded, then cancelled before Round 1 — the fee was never earned
  const b = await w.draft({ title: 'A project that never started' });
  await w.fund(b.id);
  await w.engine.cancellation.cancel(w.employer, { projectId: b.id, reason: 'The company changed its plans entirely' });
  // C: asked to fund, nobody paid yet
  const c = await w.draft({ title: 'A project waiting for payment' });
  await w.engine.funding.submit(w.employer, { projectId: c.id, providerId: 'simulated', confirmations });

  const v = await overview(w);
  assert.equal(v.headline.cancellationRateBps, 5000, 'one of the two funded projects was cancelled');
  assert.equal(v.kpis.marketplace.completionRateBps, 5000, 'one of the two finished projects completed');
  assert.equal(v.headline.collectedPlatformFees, FEE, 'only project A earned a fee');
  assert.equal(v.headline.averageRevenuePerCompletedProject, FEE);
  assert.deepEqual(v.headline.awaitingPayment, { count: 1, amount: 5_750_000 }, 'C is an unpaid invoice, not revenue');
  assert.equal(v.kpis.marketplace.projectsFunded, 2);
  assert.equal(v.kpis.financial.gmvTalentBudget, 10_000_000);
  assert.equal(v.custody.refundsPayable, 5_750_000, 'B’s money is owed back to its employer: neither revenue nor company cash');
  assert.equal(v.headline.fundsCommittedToProjects + v.custody.earnedRevenueNotYetMoved, v.custody.custody);
  assert.equal(v.headline.availableCompanyCash, FEE, 'only A’s allocated revenue is company cash');
  await assertReconciled(w);
});

test('a worker sees every amount they earned, what is paid, what is pending — and never a fee', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  const winner = await w.engine.analytics.worker(five[0], 'wrk_1');
  assert.deepEqual(winner.items[0].rounds.map((r) => [r.round, r.amount, r.state]), [[1, 200_000, 'EARNED_PAYOUT_PENDING'], [2, 500_000, 'EARNED_PAYOUT_PENDING'], [3, 3_000_000, 'EARNED_PAYOUT_PENDING']]);
  assert.deepEqual(winner.totals, { earned: 3_700_000, paid: 0, pending: 3_700_000 });
  const finalist = await w.engine.analytics.worker(five[1], 'wrk_2');
  assert.deepEqual(finalist.totals, { earned: 700_000, paid: 0, pending: 700_000 });
  assert.deepEqual(finalist.items[0].rounds.map((r) => [r.amount, r.state]), [[200_000, 'EARNED_PAYOUT_PENDING'], [500_000, 'EARNED_PAYOUT_PENDING'], [0, 'NOT_REACHED']]);
  const eliminated = await w.engine.analytics.worker(five[4], 'wrk_5');
  assert.deepEqual(eliminated.totals, { earned: 200_000, paid: 0, pending: 200_000 });
  assert.deepEqual(eliminated.items[0].rounds.map((r) => r.state), ['EARNED_PAYOUT_PENDING', 'NOT_REACHED', 'NOT_REACHED']);
  assert.equal(eliminated.items[0].rounds[1].poolAmount, 1_000_000, 'the later pools are shown to everyone, so nobody is promised what they cannot win');

  await w.payAll(project.id, five);
  const paid = await w.engine.analytics.worker(five[0], 'wrk_1');
  assert.deepEqual(paid.totals, { earned: 3_700_000, paid: 3_700_000, pending: 0 });
  assert.ok(paid.items[0].rounds.every((r) => r.state === 'PAID' && r.bankReference));
  assert.ok([winner, finalist, eliminated, paid].every((x) => x.items.every((i) => i.feeCharged === 0)), 'a worker is never charged a fee');
  const all = (await Promise.all(five.map((p) => w.engine.analytics.worker(p, p.id)))).flatMap((x) => x.items);
  assert.equal(all.reduce((s, i) => s + i.paid, 0), 5_000_000, 'together the workers received exactly the talent budget — the fee came from the employer, on top');
  await assertReconciled(w);
});

test('the operations desk lists payouts, refunds, exceptions, approvals and disputed money for staff, and for nobody else', async () => {
  const w = await makeWorld({ providerFee: { fixed: 0, bps: 0 } });
  const { project, five } = await w.briefExample();
  const before = await w.engine.analytics.operations(w.fin1, {});
  assert.equal(before.payouts.pending.length, 8, 'five Round 1 payouts, two Round 2 payouts and the final one');
  const pendingTotal = before.payouts.pending.reduce((s, p) => s + p.amount, 0);
  assert.equal(pendingTotal, 5_000_000);
  assert.equal(before.payouts.paid.length, 0);
  assert.equal(before.disputedAmount, 0);
  assert.equal(before.custody.custody, 5_750_000);
  assert.equal(before.cash.total, 0);

  await w.payAll(project.id, five);
  const after = await w.engine.analytics.operations(w.auditor, {});
  assert.equal(after.payouts.pending.length, 0);
  assert.equal(after.payouts.paid.reduce((s, p) => s + p.amount, 0), 5_000_000);
  assert.ok(after.payouts.paid.every((p) => p.bankReference || p.providerRef), 'each paid payout carries the provider’s transaction reference');
  assert.equal(after.providerTransactions.filter((t) => t.kind === 'PAYOUT').length, 8, 'the provider transaction of every payout is on the desk');
  assert.equal(after.providerTransactions.filter((t) => t.kind === 'PAYMENT').length, 1);
  for (const who of [w.employer, w.workers[0], w.founder]) await rejectsWith(w.engine.analytics.operations(who, {}), ERR.FORBIDDEN);
});

test('reconciliation notices an edit to any kind of financial record', async () => {
  const cases = [
    ['an allocation amount', async (w, ids) => w.store.__tamper('allocations', ids.allocationId, { amount: 200_001 }), /ROUND_ALLOCATION|WORKER_PAYABLE|PAID_PAYOUT/],
    ['a price snapshot', async (w, ids) => w.store.__tamper('snapshots', ids.snapshotId, { talentBudget: 5_000_001 }), /TALENT_BUDGET_CONSERVED|FEE_CONSERVED/],
    ['a revenue split', async (w, ids) => w.store.__tamper('revenue_allocations', ids.revenueId, { net: 750_001 }), /REVENUE_SPLIT_EXACT/],
    ['a founder ledger line', async (w, ids) => w.store.__tamper('founder_ledger', ids.founderId, { amount: 999_999 }), /FOUNDER_RESERVE_RECONCILES/],
    ['a ledger entry', async (w, ids) => w.store.__tamper('ledger_entries', ids.ledgerId, { memo: 'edited' }), /LEDGER/],
  ];
  for (const [label, tamper, expected] of cases) {
    const w = await makeWorld();
    const { project, five } = await w.briefExample();
    await w.payAll(project.id, five);
    await w.sweep(project.id);
    assert.equal((await w.engine.analytics.checkInvariants(w.auditor)).ok, true, `${label}: sound before`);
    const ids = await w.read(async (tx) => ({
      allocationId: tx.list('allocations')[0].id, snapshotId: tx.list('snapshots')[0].id, revenueId: tx.list('revenue_allocations')[0].id,
      founderId: tx.list('founder_ledger')[0].id, ledgerId: tx.list('ledger_entries')[3].id,
    }));
    await tamper(w, ids);
    const inv = await w.engine.analytics.checkInvariants(w.auditor);
    assert.equal(inv.ok, false, `${label}: the edit must be noticed`);
    assert.ok(inv.failed.some((f) => expected.test(f.name)), `${label}: noticed by ${expected} — got ${inv.failed.map((f) => f.name).join(', ')}`);
  }
});
