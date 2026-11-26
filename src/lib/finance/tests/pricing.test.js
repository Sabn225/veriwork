// Pricing and policy: the employer's price, the fee rules, the payout-split limits and the money primitives they rest on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReconciled, makeWorld, rejectsWith } from './world.js';
import { ERR } from '../constants.js';
import { DEFAULT_PAYOUT_POLICY, assertFeeRule, resolveFeeRule, validateFeeRule, validatePayoutConfig } from '../policy.js';
import { buildBriefExample, computeQuote, poolsFromBudget } from '../quote.js';
import { applyBps, assertMoney, mulDivFloor, parsePercentToBps, parseWholeAmount, splitByBps, splitEqual, sum } from '../money.js';

const DAY = 86_400_000;
const rule = (o) => ({ id: o.kind + (o.version || 1), version: 1, rateBps: 1500, minFee: 0, effectiveFrom: '2026-01-01T00:00:00.000Z', effectiveTo: null, ...o });

test('the brief’s worked example comes out exactly: 5,000,000 → fee 750,000 → total 5,750,000, winner 3,700,000', () => {
  const ex = buildBriefExample();
  assert.equal(ex.quote.platformFeeAmount, 750_000);
  assert.equal(ex.quote.employerTotalPayable, 5_750_000);
  assert.deepEqual(ex.quote.pools, [1_000_000, 1_000_000, 3_000_000]);
  assert.deepEqual(ex.rows.map((r) => [r.round1, r.round2, r.round3, r.total]), [
    [200_000, 500_000, 3_000_000, 3_700_000],
    [200_000, 500_000, 0, 700_000],
    [200_000, 0, 0, 200_000], [200_000, 0, 0, 200_000], [200_000, 0, 0, 200_000],
  ]);
  assert.deepEqual(ex.totals, { round1: 1_000_000, round2: 1_000_000, round3: 3_000_000, total: 5_000_000 });
});

test('the platform fee is charged on top of the talent budget — never taken out of it', () => {
  for (const talentBudget of [100_000, 100_001, 250_000, 1_234_567, 5_000_000, 98_765_432]) {
    const q = computeQuote({ talentBudget, fee: { rateBps: 1500, minFee: 0 } });
    assert.equal(q.talentBudget, talentBudget, 'the declared budget is untouched');
    assert.equal(sum(q.pools), talentBudget, 'the pools add up to the whole budget');
    assert.equal(q.employerTotalPayable, talentBudget + q.platformFeeAmount, 'the employer pays budget + fee');
  }
});

test('tax and the processing charge are shown separately and added exactly once', () => {
  const q = computeQuote({ talentBudget: 5_000_000, fee: { rateBps: 1500, minFee: 0 }, taxBps: 1000, processing: { fixed: 1_000, bps: 100 } });
  assert.equal(q.platformFeeAmount, 750_000);
  assert.equal(q.taxAmount, 75_000, 'tax is charged on the service fee only');
  assert.equal(q.processingFee, 1_000 + applyBps(5_825_000, 100));
  assert.equal(q.employerTotalPayable, 5_000_000 + 750_000 + 75_000 + q.processingFee);
  assert.deepEqual(q.pools, [1_000_000, 1_000_000, 3_000_000], 'neither tax nor processing reduces the workers’ money');
});

test('a minimum fee applies to small budgets and is reported as applied', () => {
  const q = computeQuote({ talentBudget: 100_000, fee: { rateBps: 1500, minFee: 30_000 } });
  assert.equal(q.platformFeeAmount, 30_000);
  assert.equal(q.minimumFeeApplied, true);
  assert.equal(computeQuote({ talentBudget: 1_000_000, fee: { rateBps: 1500, minFee: 30_000 } }).minimumFeeApplied, false);
});

test('fees round half up and never to zero by accident', () => {
  assert.equal(applyBps(100_010, 1500), 15_002);   // 15,001.5
  assert.equal(applyBps(100_003, 1500), 15_000);   // 15,000.45
  assert.equal(applyBps(100_007, 1500), 15_001);   // 15,001.05
  assert.equal(applyBps(1, 1500), 0);
  assert.equal(computeQuote({ talentBudget: 0, fee: { rateBps: 1500, minFee: 30_000 } }).platformFeeAmount, 0, 'no fee on a zero budget');
});

test('fee rules: an employer agreement beats a promotion, which beats a category fee, which beats the standard fee', () => {
  const rules = [
    rule({ kind: 'DEFAULT', version: 1, rateBps: 1500, effectiveFrom: '1970-01-01T00:00:00.000Z' }),
    rule({ kind: 'CATEGORY', version: 2, category: 'design', rateBps: 1200 }),
    rule({ kind: 'PROMO', version: 3, rateBps: 1000, effectiveTo: '2026-06-01T00:00:00.000Z' }),
    rule({ kind: 'EMPLOYER', version: 4, employerId: 'emp_vip', rateBps: 800 }),
  ];
  const at = Date.parse('2026-03-01T00:00:00.000Z');
  assert.equal(resolveFeeRule(rules, { category: 'writing', employerId: 'emp_1', at }).rateBps, 1000, 'the promotion is running');
  assert.equal(resolveFeeRule(rules, { category: 'design', employerId: 'emp_1', at }).rateBps, 1000, 'a promotion beats a category fee while it runs');
  assert.equal(resolveFeeRule(rules, { category: 'design', employerId: 'emp_vip', at }).rateBps, 800);
  const later = Date.parse('2026-07-01T00:00:00.000Z');
  assert.equal(resolveFeeRule(rules, { category: 'design', employerId: 'emp_1', at: later }).rateBps, 1200, 'the promotion has ended');
  assert.equal(resolveFeeRule(rules, { category: 'writing', employerId: 'emp_1', at: later }).rateBps, 1500);
  assert.equal(resolveFeeRule(rules, { category: 'writing', employerId: 'emp_1', at: Date.parse('2025-06-01T00:00:00.000Z') }).rateBps, 1500, 'a rule not yet in effect is ignored');
});

test('fee rule validation: bounds, promotions need an end date, nothing is accepted by accident', () => {
  const good = rule({ kind: 'DEFAULT', rateBps: 1500 });
  assert.equal(validateFeeRule(good).ok, true);
  assert.equal(validateFeeRule(rule({ kind: 'DEFAULT', rateBps: 400 })).ok, false, 'a standing fee below 5% is refused');
  assert.equal(validateFeeRule(rule({ kind: 'DEFAULT', rateBps: 3500 })).ok, false, 'a fee above 30% is refused');
  assert.equal(validateFeeRule(rule({ kind: 'DEFAULT', rateBps: 1500.5 })).ok, false);
  assert.equal(validateFeeRule(rule({ kind: 'PROMO', rateBps: 0 })).errors[0].field, 'effectiveTo', 'a promotion without an end date is refused');
  assert.equal(validateFeeRule(rule({ kind: 'PROMO', rateBps: 0, effectiveTo: '2026-02-01T00:00:00.000Z' })).ok, true, 'a time-boxed free promotion is allowed');
  assert.equal(validateFeeRule(rule({ kind: 'CATEGORY', rateBps: 1200 })).ok, false);
  assert.equal(validateFeeRule(rule({ kind: 'EMPLOYER', rateBps: 1200 })).ok, false);
  assert.equal(validateFeeRule(rule({ kind: 'DEFAULT', minFee: -1 })).ok, false);
  assert.equal(validateFeeRule(rule({ kind: 'MAGIC' })).ok, false);
  assert.throws(() => assertFeeRule(rule({ kind: 'DEFAULT', rateBps: 100 })), (e) => e.code === ERR.FEE_RATE_INVALID);
});

test('payout split rules: 100% in total, Round 3 at least 30%, every earlier round at least 5%', () => {
  const ok = (roundBps) => validatePayoutConfig({ roundBps, maxParticipants: 5, maxFinalists: 2, maxWinners: 1 });
  assert.equal(ok([2000, 2000, 6000]).ok, true);
  assert.equal(ok([2500, 2500, 5000]).ok, true);
  assert.equal(ok([3500, 3500, 3000]).ok, true, 'exactly 30% in Round 3 is allowed');
  assert.equal(ok([4000, 3500, 2500]).errors[0].code, ERR.PAYOUT_ROUND3_MIN);
  assert.equal(ok([2000, 2000, 5000]).errors[0].code, ERR.PAYOUT_PERCENT_SUM);
  assert.equal(ok([2000, 2000, 6100]).errors[0].code, ERR.PAYOUT_PERCENT_SUM);
  assert.ok(ok([300, 1700, 8000]).errors.some((e) => e.code === ERR.PAYOUT_ROUND_MIN));
  assert.equal(ok([2000, 2000]).ok, false);
  assert.equal(ok([2000.5, 1999.5, 6000]).ok, false, 'percentages are whole basis points');
  assert.equal(ok([-100, 4100, 6000]).ok, false);
});

test('participant limits: at most 5 participants, at most 2 finalists, exactly 1 winner', () => {
  const cfg = (o) => validatePayoutConfig({ roundBps: [2000, 2000, 6000], maxParticipants: 5, maxFinalists: 2, maxWinners: 1, ...o });
  assert.equal(cfg({}).ok, true);
  assert.equal(cfg({ maxParticipants: 6 }).errors[0].code, ERR.PAYOUT_LIMITS);
  assert.equal(cfg({ maxParticipants: 0 }).ok, false);
  assert.equal(cfg({ maxFinalists: 3 }).errors[0].code, ERR.PAYOUT_LIMITS);
  assert.equal(cfg({ maxParticipants: 1, maxFinalists: 2 }).ok, false, 'there cannot be more finalists than participants');
  assert.equal(cfg({ maxWinners: 2 }).errors[0].code, ERR.PAYOUT_LIMITS);
  assert.equal(cfg({ maxWinners: 0 }).ok, false);
  assert.equal(DEFAULT_PAYOUT_POLICY.maxParticipants, 5);
});

test('money is whole numbers only: no floating point can enter an amount', () => {
  for (const bad of [0.5, 0.1 + 0.2, -1, NaN, Infinity, '100', null, undefined, 1e13, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => assertMoney(bad), (e) => e.code === ERR.INVALID_AMOUNT, String(bad));
  }
  assert.equal(parseWholeAmount('5.000.000'), 5_000_000);
  assert.equal(parseWholeAmount('5,000,000'), 5_000_000);
  assert.equal(parseWholeAmount('5 000 000'), 5_000_000);
  for (const bad of ['', 'abc', '1.5', '12,50', '-5', '5e6']) assert.equal(parseWholeAmount(bad), null, `"${bad}" is not an amount`);
  assert.equal(parsePercentToBps('15'), 1500);
  assert.equal(parsePercentToBps('12.5'), 1250);
  assert.equal(parsePercentToBps('12.555'), null, 'a fraction of a basis point is refused, not rounded');
});

test('big numbers stay exact (no 2^53 surprises)', () => {
  assert.equal(mulDivFloor(999_999_999_999, 3333, 10_000), 333_299_999_999);
  assert.equal(applyBps(999_999_999_999, 1500), 150_000_000_000);   // 149,999,999,999.85 → half up
  const q = computeQuote({ talentBudget: 999_999_999_999, fee: { rateBps: 1500, minFee: 0 } });
  assert.equal(sum(q.pools), 999_999_999_999);
  assert.equal(q.employerTotalPayable, 999_999_999_999 + 150_000_000_000);
});

test('equal splits and basis-point splits never lose a unit', () => {
  for (let total = 0; total <= 60; total += 1) {
    for (let n = 1; n <= 5; n += 1) {
      const parts = splitEqual(total, n);
      assert.equal(sum(parts), total, `${total}/${n}`);
      assert.ok(Math.max(...parts) - Math.min(...parts) <= 1);
      assert.deepEqual(parts, [...parts].sort((a, b) => b - a), 'the extra units go to the earliest recipients');
    }
  }
  for (const total of [0, 1, 7, 99, 101, 757_500, 999_999_999_999]) {
    const shares = splitByBps(total, [3500, 3000, 2000, 1500], 3);
    assert.equal(sum(shares), total, `bps split of ${total}`);
    assert.ok(shares.every((s) => Number.isInteger(s) && s >= 0));
  }
  assert.deepEqual(splitByBps(101, [3500, 3000, 2000, 1500], 3), [35, 30, 20, 16]);
  assert.deepEqual(poolsFromBudget(5_000_003), [1_000_000, 1_000_000, 3_000_003]);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Policies in the engine
// ---------------------------------------------------------------------------------------------------------------------------------
test('policy versions are append-only, dated and never apply to a project that was already funded', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  const funded = await w.fund(project.id);
  assert.equal(funded.snapshot.feeRateBps, 1500);
  const fee2 = await w.engine.policies.publishFee(w.admin, { kind: 'DEFAULT', rateBps: 1800, label: 'Standard service fee', note: 'Review' });
  assert.equal(fee2.version, 2);
  const fee3 = await w.engine.policies.publishFee(w.admin, { kind: 'CATEGORY', category: 'design', rateBps: 1000, label: 'Design promotion' });
  assert.equal(fee3.version, 3);
  assert.equal((await w.engine.policies.resolveFee(w.admin, { category: 'design', employerId: 'emp_9' })).rateBps, 1000);
  assert.equal((await w.engine.policies.resolveFee(w.admin, { category: 'writing', employerId: 'emp_9' })).rateBps, 1800);
  assert.equal((await w.engine.projects.get(w.admin, project.id)).snapshotId, funded.snapshot.id);
  const snap = await w.read(async (tx) => tx.require('snapshots', funded.snapshot.id));
  assert.equal(snap.feeRateBps, 1500, 'the funded project keeps the price it was funded under');

  // a future-dated policy is not in force yet; a past-dated one is refused
  const future = new Date(w.clock.now() + 3 * DAY).toISOString();
  await w.engine.policies.publishFee(w.admin, { kind: 'DEFAULT', rateBps: 2500, label: 'Standard service fee', effectiveFrom: future });
  assert.equal((await w.engine.policies.resolveFee(w.admin, { category: 'writing', employerId: 'emp_9' })).rateBps, 1800);
  w.day(4);
  assert.equal((await w.engine.policies.resolveFee(w.admin, { category: 'writing', employerId: 'emp_9' })).rateBps, 2500);
  await rejectsWith(w.engine.policies.publishFee(w.admin, { kind: 'DEFAULT', rateBps: 1500, effectiveFrom: '2020-01-01T00:00:00.000Z' }), ERR.POLICY_INVALID);
  await rejectsWith(w.engine.policies.publishFee(w.admin, { kind: 'DEFAULT', rateBps: 100 }), ERR.FEE_RATE_INVALID);
  await rejectsWith(w.engine.policies.publishFee(w.fin1, { kind: 'DEFAULT', rateBps: 1500 }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.policies.publishFee(w.employer, { kind: 'DEFAULT', rateBps: 100 }), ERR.FORBIDDEN);

  const list = await w.engine.policies.list(w.admin);
  assert.deepEqual(list.fee.map((f) => f.version), [4, 3, 2, 1]);
  await assertReconciled(w);
});

test('a new payout policy applies to new projects only, and can never break the 30% rule', async () => {
  const w = await makeWorld();
  const first = await w.draft();
  await rejectsWith(w.engine.policies.publishPayout(w.admin, { roundBps: [4000, 3500, 2500] }), ERR.PAYOUT_ROUND3_MIN);
  await rejectsWith(w.engine.policies.publishPayout(w.admin, { roundBps: [2000, 2000, 5000] }), ERR.PAYOUT_PERCENT_SUM);
  await rejectsWith(w.engine.policies.publishPayout(w.admin, { maxParticipants: 9 }), ERR.PAYOUT_LIMITS);
  assert.equal((await w.engine.policies.list(w.admin)).payout.length, 1);
  const v2 = await w.engine.policies.publishPayout(w.admin, { roundBps: [2500, 2500, 5000], note: 'More weight on the early rounds' });
  assert.deepEqual(v2.roundBps, [2500, 2500, 5000]);
  // the new default is the starting point for a project that does not choose its own split
  const second = await w.engine.projects.create(w.employer, { ...w.draftInput(), payoutConfig: undefined });
  assert.deepEqual(second.payoutConfig.roundBps, [2500, 2500, 5000]);
  assert.deepEqual(first.payoutConfig.roundBps, [2000, 2000, 6000], 'an existing draft keeps its split');
  const funded = await w.fund(second.id);
  assert.deepEqual(funded.snapshot.pools, [1_250_000, 1_250_000, 2_500_000]);
  // an employer may choose their own split inside the policy limits, but not outside
  await rejectsWith(w.engine.projects.create(w.employer, w.draftInput({ payoutConfig: { roundBps: [4500, 3000, 2500], maxParticipants: 5, maxFinalists: 2, maxWinners: 1 } })), ERR.PAYOUT_ROUND3_MIN);
  await rejectsWith(w.engine.projects.create(w.employer, w.draftInput({ payoutConfig: { roundBps: [2000, 2000, 6000], maxParticipants: 6, maxFinalists: 2, maxWinners: 1 } })), ERR.PAYOUT_LIMITS);
  await rejectsWith(w.engine.projects.create(w.employer, w.draftInput({ talentBudget: 99_999 })), ERR.INVALID_AMOUNT);
  await rejectsWith(w.engine.projects.create(w.employer, w.draftInput({ talentBudget: 100_000.5 })), ERR.INVALID_AMOUNT);
  await assertReconciled(w);
});

test('the price shown before payment is the price charged, to the unit', async () => {
  const w = await makeWorld({ providerFee: { fixed: 1_000, bps: 100 } });
  await w.engine.policies.publishSettings(w.admin, { taxBps: 1000, note: 'Accounting configuration' });
  const draft = await w.draft();
  const preview = (await w.engine.previewQuote({ talentBudget: draft.talentBudget, category: draft.category, employerId: w.employer.id, providerId: 'simulated' })).quote;
  const sub = await w.engine.funding.submit(w.employer, { projectId: draft.id, providerId: 'simulated', confirmations: (await import('./world.js')).confirmations });
  assert.equal(sub.payment.amount, preview.employerTotalPayable);
  assert.equal(sub.snapshot.platformFeeAmount, preview.platformFeeAmount);
  assert.equal(sub.snapshot.taxAmount, preview.taxAmount);
  assert.equal(sub.snapshot.processingFee, preview.processingFee);
  assert.equal(preview.taxAmount, 75_000);
  assert.equal(sub.snapshot.employerTotalPayable, 5_000_000 + 750_000 + 75_000 + preview.processingFee);
});
