// Business policies: defaults, validation and rule resolution. Pure functions (no store access) so the wizard can validate live
// and the engine can reuse exactly the same checks.
//
// Every default below is an INITIAL COMMERCIAL CONFIGURATION taken from the product brief, not a constant of the system:
// administrators publish new versions (append-only, with an effective date) and a funded project keeps the snapshot it was funded under.
import { ALLOCATION_KEYS, BPS, ERR } from './constants.js';
import { fail } from './errors.js';
import { isMoney, sum } from './money.js';

// Guard rails against fat-finger mistakes. They are not business rules: change them here if the business changes.
export const POLICY_LIMITS = Object.freeze({
  feeRateMinBps: 500,        // a standing platform fee below 5% is refused (the fee is never optional); time-boxed promotions may go lower
  feeRateMaxBps: 3000,       // 30%
  // The structure of the competition (brief §3): up to 5 participants, up to 2 finalists, exactly 1 winner. A policy may LOWER these;
  // raising them changes the product's contract with workers and employers, so it takes a code change and legal review, not a form.
  maxParticipantsCeiling: 5,
  maxFinalistsCeiling: 2,
  taxSetAsideMaxBps: 5000,
});

export const DEFAULT_PAYOUT_POLICY = Object.freeze({
  roundBps: Object.freeze([2000, 2000, 6000]),   // 20 / 20 / 60
  minRoundBps: 500,                              // every round carries at least 5%
  minRound3Bps: 3000,                            // brief: Round 3 must hold at least 30% under the default business policy
  maxParticipants: 5,
  maxFinalists: 2,
  maxWinners: 1,
  minValidSubmissions: 1,                        // fewer valid submissions than this and the round does not pay out normally
});

export const DEFAULT_ALLOCATION_POLICY = Object.freeze({
  bps: Object.freeze({ operations: 3500, founder: 3000, growth: 2000, compliance: 1500 }),
  taxSetAsideBps: 0,                             // share of distributable revenue earmarked for the company's own taxes (0 until accounting sets it)
  founderMonthlyTarget: 0,                       // 0 = not set; the founder dashboard then asks for a target instead of inventing one
});

export const DEFAULT_FEE_RULE = Object.freeze({ kind: 'DEFAULT', rateBps: 1500, minFee: 0, label: 'Standard service fee' });

// Operational settings that are not rates. Each funded project copies the ones that are part of its agreement.
export const DEFAULT_SETTINGS = Object.freeze({
  taxBps: 0,                      // tax charged to the employer on the service fee; 0 until the accounting configuration says otherwise
  minTalentBudget: 100_000,
  round1Days: 5, round2Days: 7, round3Days: 14,
  reviewDays: 7,                  // how long the employer has to review a round before escalation
  cureDays: 3,                    // grace period for the finalist to fix a failed final delivery
  disputeWindowDays: 7,
  maxRevisions: 1,
  allowDeemedAcceptance: false,   // may an employer agree that silence = acceptance of the final delivery? Needs legal review before it is switched on.
  refundSecondApprovalMin: 5_000_000,   // refunds at or above this need a second reviewer
  releaseSecondApprovalMin: 20_000_000, // payout batches at or above this need a second reviewer
  destinationCoolingHours: 24,    // a changed payout destination cannot receive money for this long
});

// ---------- validation ----------
const issue = (code, field, message, extra) => ({ code, field, message, ...extra });
const isBps = (n) => Number.isInteger(n) && n >= 0 && n <= BPS;

// Returns { ok, errors, value }. `errors` lists everything wrong at once, which is what a form needs.
export function validatePayoutConfig(cfg, policy = DEFAULT_PAYOUT_POLICY) {
  const errors = [];
  const roundBps = cfg?.roundBps;
  if (!Array.isArray(roundBps) || roundBps.length !== 3 || !roundBps.every(isBps)) {
    errors.push(issue(ERR.INVALID_INPUT, 'roundBps', 'Enter a percentage for each of the three rounds.'));
  } else {
    const total = sum(roundBps);
    if (total !== BPS) errors.push(issue(ERR.PAYOUT_PERCENT_SUM, 'roundBps', 'The three rounds must add up to 100%.', { total }));
    [0, 1].forEach((i) => {
      if (roundBps[i] < policy.minRoundBps) errors.push(issue(ERR.PAYOUT_ROUND_MIN, `round${i + 1}`, `Round ${i + 1} must carry at least ${policy.minRoundBps / 100}%.`, { round: i + 1 }));
    });
    if (roundBps[2] < policy.minRound3Bps) errors.push(issue(ERR.PAYOUT_ROUND3_MIN, 'round3', `Round 3 must carry at least ${policy.minRound3Bps / 100}%.`, { round: 3 }));
  }
  const { maxParticipants, maxFinalists, maxWinners } = cfg || {};
  if (!Number.isInteger(maxParticipants) || maxParticipants < 1 || maxParticipants > policy.maxParticipants) {
    errors.push(issue(ERR.PAYOUT_LIMITS, 'maxParticipants', `Participants must be between 1 and ${policy.maxParticipants}.`, { max: policy.maxParticipants }));
  }
  const finalistCeiling = Math.min(policy.maxFinalists, Number.isInteger(maxParticipants) ? maxParticipants : policy.maxFinalists);
  if (!Number.isInteger(maxFinalists) || maxFinalists < 1 || maxFinalists > finalistCeiling) {
    errors.push(issue(ERR.PAYOUT_LIMITS, 'maxFinalists', `Finalists must be between 1 and ${finalistCeiling}.`, { max: finalistCeiling }));
  }
  if (maxWinners !== 1 || maxWinners > policy.maxWinners) {
    errors.push(issue(ERR.PAYOUT_LIMITS, 'maxWinners', 'There is exactly one winner.', { max: policy.maxWinners }));
  }
  return { ok: errors.length === 0, errors, value: errors.length ? null : { roundBps: [...roundBps], maxParticipants, maxFinalists, maxWinners } };
}

export function assertPayoutConfig(cfg, policy) {
  const r = validatePayoutConfig(cfg, policy);
  if (!r.ok) fail(r.errors[0].code, r.errors[0].message, { errors: r.errors });
  return r.value;
}

export function validateAllocationConfig(cfg) {
  const errors = [];
  const bps = cfg?.bps;
  if (!bps || ALLOCATION_KEYS.some((k) => !isBps(bps[k])) || Object.keys(bps).length !== ALLOCATION_KEYS.length) {
    errors.push(issue(ERR.INVALID_INPUT, 'bps', 'Enter a percentage for each of the four budgets.'));
  } else {
    const total = sum(ALLOCATION_KEYS.map((k) => bps[k]));
    if (total !== BPS) errors.push(issue(ERR.ALLOCATION_SUM_INVALID, 'bps', 'The four budgets must add up to 100%.', { total }));
  }
  const tax = cfg?.taxSetAsideBps ?? 0;
  if (!Number.isInteger(tax) || tax < 0 || tax > POLICY_LIMITS.taxSetAsideMaxBps) errors.push(issue(ERR.INVALID_INPUT, 'taxSetAsideBps', 'The tax set-aside must be between 0% and 50%.'));
  const target = cfg?.founderMonthlyTarget ?? 0;
  if (!isMoney(target)) errors.push(issue(ERR.INVALID_AMOUNT, 'founderMonthlyTarget', 'The monthly target must be a whole amount.'));
  const warnings = [];
  if (!errors.length) {
    if (bps.founder > 5000) warnings.push('FOUNDER_ABOVE_HALF');
    if (bps.compliance < 500) warnings.push('COMPLIANCE_BELOW_FIVE');
  }
  return { ok: errors.length === 0, errors, warnings, value: errors.length ? null : { bps: { ...bps }, taxSetAsideBps: tax, founderMonthlyTarget: target } };
}

export function assertAllocationConfig(cfg) {
  const r = validateAllocationConfig(cfg);
  if (!r.ok) fail(r.errors[0].code, r.errors[0].message, { errors: r.errors });
  return r.value;
}

const FEE_KINDS = ['DEFAULT', 'CATEGORY', 'EMPLOYER', 'PROMO'];

export function validateFeeRule(rule) {
  const errors = [];
  if (!FEE_KINDS.includes(rule?.kind)) errors.push(issue(ERR.INVALID_INPUT, 'kind', 'Unknown fee rule type.'));
  const { rateBps, minFee = 0 } = rule || {};
  const promo = rule?.kind === 'PROMO';
  const floor = promo ? 0 : POLICY_LIMITS.feeRateMinBps;
  if (!Number.isInteger(rateBps) || rateBps < floor || rateBps > POLICY_LIMITS.feeRateMaxBps) {
    errors.push(issue(ERR.FEE_RATE_INVALID, 'rateBps', `The fee must be between ${floor / 100}% and ${POLICY_LIMITS.feeRateMaxBps / 100}%.`));
  }
  if (!isMoney(minFee)) errors.push(issue(ERR.INVALID_AMOUNT, 'minFee', 'The minimum fee must be a whole amount.'));
  if (rule?.kind === 'CATEGORY' && !rule.category) errors.push(issue(ERR.INVALID_INPUT, 'category', 'Choose the category this fee applies to.'));
  if (rule?.kind === 'EMPLOYER' && !rule.employerId) errors.push(issue(ERR.INVALID_INPUT, 'employerId', 'Choose the employer this fee applies to.'));
  const from = Date.parse(rule?.effectiveFrom);
  const to = rule?.effectiveTo ? Date.parse(rule.effectiveTo) : null;
  if (Number.isNaN(from)) errors.push(issue(ERR.INVALID_INPUT, 'effectiveFrom', 'Enter the date the fee takes effect.'));
  if (promo && !rule?.effectiveTo) errors.push(issue(ERR.INVALID_INPUT, 'effectiveTo', 'A promotional fee needs an end date.'));
  if (to !== null && (Number.isNaN(to) || to <= from)) errors.push(issue(ERR.INVALID_INPUT, 'effectiveTo', 'The end date must be after the start date.'));
  return { ok: errors.length === 0, errors };
}

export function assertFeeRule(rule) {
  const r = validateFeeRule(rule);
  if (!r.ok) fail(r.errors[0].code, r.errors[0].message, { errors: r.errors });
  return rule;
}

// ---------- resolution ----------
// Which fee applies to this employer/category at this moment? Most specific wins:
// an agreement with that employer > an active promotion > the category fee > the standard fee. Newest version breaks ties.
const PRIORITY = { EMPLOYER: 4, PROMO: 3, CATEGORY: 2, DEFAULT: 1 };

export function resolveFeeRule(rules, { category, employerId, at }) {
  const t = typeof at === 'number' ? at : Date.parse(at);
  const matches = rules.filter((r) => {
    if (Date.parse(r.effectiveFrom) > t) return false;
    if (r.effectiveTo && Date.parse(r.effectiveTo) <= t) return false;
    if (r.kind === 'EMPLOYER') return r.employerId === employerId;
    if (r.kind === 'CATEGORY') return r.category === category;
    if (r.kind === 'PROMO') return !r.category || r.category === category;   // a promotion may be limited to a category
    return r.kind === 'DEFAULT';
  });
  if (!matches.length) fail(ERR.POLICY_INVALID, 'No fee policy is in effect', { at: t });
  matches.sort((a, b) => PRIORITY[b.kind] - PRIORITY[a.kind] || b.version - a.version);
  return matches[0];
}

// Latest version of a versioned policy (payout or allocation) whose effective date has passed.
export function latestEffective(policies, at) {
  const t = typeof at === 'number' ? at : Date.parse(at);
  const live = policies.filter((p) => Date.parse(p.effectiveFrom) <= t);
  if (!live.length) fail(ERR.POLICY_INVALID, 'No policy is in effect', { at: t });
  return live.reduce((best, p) => (p.version > best.version ? p : best));
}
