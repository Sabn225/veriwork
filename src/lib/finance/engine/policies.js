// Publishing and reading versioned policies. Policies are append-only: a new version never edits an old one,
// and a funded project keeps the snapshot it was funded under (see funding.js), so a policy change can never reach back into a live project.
import { ERR } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan, can } from '../rbac.js';
import {
  DEFAULT_ALLOCATION_POLICY, DEFAULT_FEE_RULE, DEFAULT_PAYOUT_POLICY, DEFAULT_SETTINGS, POLICY_LIMITS,
  assertAllocationConfig, assertFeeRule, assertPayoutConfig, resolveFeeRule, validateAllocationConfig, validatePayoutConfig,
} from '../policy.js';
import { isMoney } from '../money.js';
import { requireSignedIn, requireStaff } from './access.js';
import { nowIso, nowMs, policiesAt, record } from './kit.js';

const EPOCH = '1970-01-01T00:00:00.000Z';
const nextVersion = (rows) => rows.reduce((m, r) => Math.max(m, r.version), 0) + 1;

// Version 1 of every policy is the commercial configuration from the product brief. Safe to call repeatedly.
export async function seedDefaults(ctx) {
  await ctx.store.tx(async (tx) => {
    if (!tx.count('fee_policies')) {
      tx.insert('fee_policies', { id: ctx.ids.next('fee'), version: 1, ...DEFAULT_FEE_RULE, effectiveFrom: EPOCH, effectiveTo: null, createdBy: 'system', createdAt: nowIso(ctx) });
    }
    if (!tx.count('payout_policies')) {
      tx.insert('payout_policies', { id: ctx.ids.next('pol'), version: 1, ...DEFAULT_PAYOUT_POLICY, roundBps: [...DEFAULT_PAYOUT_POLICY.roundBps], effectiveFrom: EPOCH, createdBy: 'system', createdAt: nowIso(ctx) });
    }
    if (!tx.count('allocation_policies')) {
      tx.insert('allocation_policies', { id: ctx.ids.next('alp'), version: 1, ...DEFAULT_ALLOCATION_POLICY, bps: { ...DEFAULT_ALLOCATION_POLICY.bps }, effectiveFrom: EPOCH, createdBy: 'system', createdAt: nowIso(ctx) });
    }
    if (!tx.count('settings')) {
      tx.insert('settings', { id: ctx.ids.next('set'), version: 1, ...DEFAULT_SETTINGS, effectiveFrom: EPOCH, createdBy: 'system', createdAt: nowIso(ctx) });
    }
  });
}

// Policies cannot be dated in the past: that would let a change look as if it had always applied.
function effectiveDate(ctx, input) {
  const at = input?.effectiveFrom ? Date.parse(input.effectiveFrom) : nowMs(ctx);
  if (Number.isNaN(at)) fail(ERR.INVALID_INPUT, 'Enter a valid effective date', { field: 'effectiveFrom' });
  if (at < nowMs(ctx) - 60_000) fail(ERR.POLICY_INVALID, 'A policy cannot take effect in the past', { field: 'effectiveFrom' });
  return new Date(at).toISOString();
}

export async function publishFeePolicy(ctx, actor, input) {
  assertCan(actor, 'policy.publish');
  return ctx.store.tx(async (tx) => {
    const rule = { kind: input.kind, rateBps: input.rateBps, minFee: input.minFee ?? 0, category: input.category, employerId: input.employerId, label: input.label || '', effectiveFrom: effectiveDate(ctx, input), effectiveTo: input.effectiveTo || null };
    assertFeeRule(rule);
    const row = tx.insert('fee_policies', { id: ctx.ids.next('fee'), version: nextVersion(tx.list('fee_policies')), ...rule, createdBy: actor.id, createdAt: nowIso(ctx), note: input.note || '' });
    record(ctx, tx, actor, 'policy.fee.publish', 'fee_policy', row.id, { after: row, reason: input.note || null });
    return row;
  });
}

export async function publishPayoutPolicy(ctx, actor, input) {
  assertCan(actor, 'policy.publish');
  return ctx.store.tx(async (tx) => {
    const current = policiesAt(tx, nowMs(ctx)).payout;
    const next = { ...current, ...input };
    delete next.id; delete next.version; delete next.createdAt; delete next.createdBy; delete next.effectiveFrom;
    // the defaults a new project starts from must themselves satisfy the policy they belong to
    const check = validatePayoutConfig({ roundBps: next.roundBps, maxParticipants: next.maxParticipants, maxFinalists: next.maxFinalists, maxWinners: next.maxWinners }, next);
    if (!check.ok) fail(check.errors[0].code, check.errors[0].message, { errors: check.errors });
    if (!Number.isInteger(next.minValidSubmissions) || next.minValidSubmissions < 1) fail(ERR.POLICY_INVALID, 'At least one valid submission is required', {});
    if (next.maxParticipants > POLICY_LIMITS.maxParticipantsCeiling || next.maxFinalists > POLICY_LIMITS.maxFinalistsCeiling) {
      fail(ERR.PAYOUT_LIMITS, `A project has at most ${POLICY_LIMITS.maxParticipantsCeiling} participants and ${POLICY_LIMITS.maxFinalistsCeiling} finalists`, { maxParticipants: POLICY_LIMITS.maxParticipantsCeiling, maxFinalists: POLICY_LIMITS.maxFinalistsCeiling });
    }
    const row = tx.insert('payout_policies', { id: ctx.ids.next('pol'), version: nextVersion(tx.list('payout_policies')), ...next, effectiveFrom: effectiveDate(ctx, input), createdBy: actor.id, createdAt: nowIso(ctx) });
    record(ctx, tx, actor, 'policy.payout.publish', 'payout_policy', row.id, { before: current, after: row, reason: input.note || null });
    return row;
  });
}

export async function publishAllocationPolicy(ctx, actor, input) {
  assertCan(actor, 'policy.publish');
  return ctx.store.tx(async (tx) => {
    const current = policiesAt(tx, nowMs(ctx)).allocation;
    const value = assertAllocationConfig({ bps: input.bps ?? current.bps, taxSetAsideBps: input.taxSetAsideBps ?? current.taxSetAsideBps, founderMonthlyTarget: input.founderMonthlyTarget ?? current.founderMonthlyTarget });
    const row = tx.insert('allocation_policies', { id: ctx.ids.next('alp'), version: nextVersion(tx.list('allocation_policies')), ...value, effectiveFrom: effectiveDate(ctx, input), createdBy: actor.id, createdAt: nowIso(ctx) });
    record(ctx, tx, actor, 'policy.allocation.publish', 'allocation_policy', row.id, { before: current, after: row, reason: input.note || null });
    return row;
  });
}

const SETTING_NUMBERS = ['taxBps', 'minTalentBudget', 'round1Days', 'round2Days', 'round3Days', 'reviewDays', 'cureDays', 'disputeWindowDays', 'maxRevisions', 'refundSecondApprovalMin', 'releaseSecondApprovalMin', 'destinationCoolingHours'];

export async function publishSettings(ctx, actor, input) {
  assertCan(actor, 'policy.publish');
  return ctx.store.tx(async (tx) => {
    const current = policiesAt(tx, nowMs(ctx)).settings;
    const next = { ...current, ...input };
    for (const k of SETTING_NUMBERS) {
      if (!isMoney(next[k])) fail(ERR.POLICY_INVALID, `${k} must be a whole, non-negative number`, { field: k });
    }
    if (next.taxBps > 5000) fail(ERR.POLICY_INVALID, 'Tax above 50% is refused as a data-entry error', { field: 'taxBps' });
    ['id', 'version', 'createdAt', 'createdBy', 'effectiveFrom'].forEach((k) => delete next[k]);
    next.allowDeemedAcceptance = Boolean(next.allowDeemedAcceptance);
    const row = tx.insert('settings', { id: ctx.ids.next('set'), version: nextVersion(tx.list('settings')), ...next, effectiveFrom: effectiveDate(ctx, input), createdBy: actor.id, createdAt: nowIso(ctx) });
    record(ctx, tx, actor, 'policy.settings.publish', 'settings', row.id, { before: current, after: row, reason: input.note || null });
    return row;
  });
}

// What the wizard needs to price and validate without a round trip per keystroke. Anyone signed in gets the fee that applies to THEM
// and the settings that are part of the deal; the full rule table, the internal revenue split and the approval thresholds are for
// management (finance.view.company) only.
const PUBLIC_SETTINGS = ['version', 'taxBps', 'minTalentBudget', 'round1Days', 'round2Days', 'round3Days', 'reviewDays', 'cureDays', 'disputeWindowDays', 'maxRevisions', 'allowDeemedAcceptance', 'destinationCoolingHours'];
export const getPricingContext = (ctx, actor) => {
  requireSignedIn(actor);
  return ctx.store.read(async (tx) => {
    const at = nowMs(ctx);
    const p = policiesAt(tx, at);
    const management = can(actor, 'finance.view.company');
    const rule = resolveFeeRule(p.feeRules, { category: null, employerId: actor.role === 'employer' ? actor.id : null, at });
    return {
      at: new Date(at).toISOString(),
      feeRule: { id: rule.id, version: rule.version, kind: rule.kind, rateBps: rule.rateBps, minFee: rule.minFee, label: rule.label || '' },
      payoutPolicy: p.payout,
      settings: management ? p.settings : Object.fromEntries(PUBLIC_SETTINGS.map((k) => [k, p.settings[k]])),
      providers: ctx.providers ? ctx.providers.list() : [],
      ...(management ? { feeRules: p.feeRules, allocationPolicy: p.allocation } : {}),
    };
  });
};

export const resolveFee = (ctx, actor, { category, employerId }) => {
  if (!(actor?.id && actor.id === employerId)) requireStaff(actor, 'the fee rules', 'finance.view.company');
  return ctx.store.read(async (tx) => resolveFeeRule(tx.list('fee_policies'), { category, employerId, at: nowMs(ctx) }));
};

export const listPolicies = (ctx, actor) => {
  requireStaff(actor, 'the policies', 'finance.view.company');
  return listPoliciesUnchecked(ctx);
};

const listPoliciesUnchecked = (ctx) => ctx.store.read(async (tx) => ({
  fee: tx.list('fee_policies').sort((a, b) => b.version - a.version),
  payout: tx.list('payout_policies').sort((a, b) => b.version - a.version),
  allocation: tx.list('allocation_policies').sort((a, b) => b.version - a.version),
  settings: tx.list('settings').sort((a, b) => b.version - a.version),
}));

export { validatePayoutConfig, validateAllocationConfig, assertPayoutConfig };
