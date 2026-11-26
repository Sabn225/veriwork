// The employer's price, and how the worker budget is split into round pools.
//
//   talent_budget        what the employer declares for the people doing the work (never reduced by any fee)
//   platform_fee_amount  talent_budget × fee rate (rounded half up; a minimum fee may apply), charged ON TOP of the budget
//   tax_amount           tax on the platform fee, per the accounting configuration (0 until configured)
//   processing_fee       the payment provider's published charge for collecting this payment
//   employer_total       talent_budget + platform_fee_amount + tax_amount + processing_fee
//
// Round pools: Round 1 and Round 2 are rounded down; Round 3 takes the remainder, so the pools always add up to the talent budget exactly.
import { BPS } from './constants.js';
import { fail } from './errors.js';
import { applyBps, applyBpsFloor, assertMoney, sum, splitEqual } from './money.js';
import { DEFAULT_PAYOUT_POLICY, DEFAULT_SETTINGS } from './policy.js';

export function poolsFromBudget(talentBudget, roundBps = DEFAULT_PAYOUT_POLICY.roundBps) {
  assertMoney(talentBudget, 'talentBudget');
  if (sum(roundBps) !== BPS) fail('PAYOUT_PERCENT_SUM', 'Round percentages must add up to 100%', { roundBps });
  const r1 = applyBpsFloor(talentBudget, roundBps[0]);
  const r2 = applyBpsFloor(talentBudget, roundBps[1]);
  return [r1, r2, talentBudget - r1 - r2];
}

// fee: { rateBps, minFee }   processing: { fixed, bps }   Returns the full price breakdown.
export function computeQuote({ talentBudget, currency = 'VND', fee, taxBps = DEFAULT_SETTINGS.taxBps, processing = { fixed: 0, bps: 0 }, roundBps = DEFAULT_PAYOUT_POLICY.roundBps }) {
  assertMoney(talentBudget, 'talentBudget');
  const byRate = applyBps(talentBudget, fee.rateBps);
  const minFee = fee.minFee || 0;
  const platformFeeAmount = talentBudget > 0 ? Math.max(byRate, minFee) : 0;
  const taxAmount = applyBps(platformFeeAmount, taxBps);
  const beforeProcessing = talentBudget + platformFeeAmount + taxAmount;
  const processingFee = (processing.fixed || 0) + applyBps(beforeProcessing, processing.bps || 0);
  const employerTotalPayable = beforeProcessing + processingFee;
  return {
    currency,
    talentBudget,
    feeRateBps: fee.rateBps,
    platformFeeAmount,
    minimumFeeApplied: platformFeeAmount > byRate,
    taxBps,
    taxAmount,
    processingFee,
    employerTotalPayable,
    roundBps: [...roundBps],
    pools: poolsFromBudget(talentBudget, roundBps),
  };
}

// The brief's worked example, produced by the same functions the engine uses (so the example in the product cannot drift from the code):
// 5,000,000 VND budget, 5 valid Round 1 submissions, 2 finalists, 1 winner.
export function buildBriefExample({ talentBudget = 5_000_000, fee = { rateBps: 1500, minFee: 0 }, validR1 = 5, validR2 = 2, roundBps } = {}) {
  const quote = computeQuote({ talentBudget, fee, roundBps });
  const [p1, p2, p3] = quote.pools;
  const r1 = splitEqual(p1, validR1);
  const r2 = splitEqual(p2, validR2);
  const rows = Array.from({ length: validR1 }, (_, i) => {
    const round1 = r1[i];
    const round2 = i < validR2 ? r2[i] : 0;
    const round3 = i === 0 ? p3 : 0;       // participant 1 is the winner
    return { participant: i + 1, round1, round2, round3, total: round1 + round2 + round3 };
  });
  return { quote, rows, totals: { round1: sum(rows.map((r) => r.round1)), round2: sum(rows.map((r) => r.round2)), round3: sum(rows.map((r) => r.round3)), total: sum(rows.map((r) => r.total)) } };
}
