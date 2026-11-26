// The finance engine's public face. One call builds an engine around a store, a clock, an id source, payment providers and (optionally)
// the encryption and signing keys; everything the product does with money goes through the namespaces below.
//
// Every command takes (actor, input). An actor is { id, role } as authenticated by the caller: the engine checks the role's permissions and
// that the actor owns what they act on, but it does not authenticate anybody — in production the caller derives the actor from a verified session.
import { createAudit } from '../audit.js';
import { systemClock } from '../clock.js';
import { ERR } from '../constants.js';
import { fail } from '../errors.js';
import { createLedger } from '../ledger.js';
import { assertPayoutConfig, resolveFeeRule } from '../policy.js';
import { computeQuote } from '../quote.js';
import { createRateLimiter } from '../rateLimit.js';
import { cleanInput } from '../text.js';
import { randomIds } from '../ids.js';
import { createInMemoryStore } from '../store.js';
import * as analytics from './analytics.js';
import * as approvals from './approvals.js';
import * as cancellation from './cancellation.js';
import * as deadlines from './deadlines.js';
import * as disputes from './disputes.js';
import * as funding from './funding.js';
import * as participation from './participation.js';
import * as payouts from './payouts.js';
import * as policies from './policies.js';
import * as projects from './projects.js';
import * as records from './records.js';
import * as refunds from './refunds.js';
import * as revenue from './revenue.js';
import * as rights from './rights.js';
import * as rounds from './rounds.js';
import * as views from './views.js';
import * as webhooks from './webhooks.js';
import { nowMs, policiesAt } from './kit.js';

export function createFinanceEngine({ store = createInMemoryStore(), clock = systemClock(), ids = randomIds(), providers = null, crypto = null, signer = null, limiter, config = {} } = {}) {
  const rateLimiter = limiter === undefined ? createRateLimiter({ clock }) : limiter;
  const ctx = { store, clock, ids, ledger: createLedger({ clock, ids }), audit: createAudit({ clock, ids }), providers, crypto, signer, config };

  const throttle = (bucket, actor) => rateLimiter?.check(bucket, actor?.id || 'anonymous');
  // A credential can only be signed after the transaction that earned it has committed, so signing follows every command.
  const settle = async () => { if (signer?.canSign) await records.signPendingRecords(ctx); };

  const command = (fn, bucket = 'default') => async (actor, input = {}) => {
    throttle(bucket, actor);
    const out = await fn(ctx, actor, cleanInput(input));
    await settle();
    return out;
  };
  // Every call answers with a promise, including a refusal: a caller can always `await` it or `.catch` it.
  // Reads go through view(): the query itself checks who is asking (see access.js).
  const view = (fn) => async (actor, ...args) => fn(ctx, actor, ...args);

  async function previewQuote({ talentBudget, category = null, employerId = null, providerId = null, roundBps = null }) {
    return store.read(async (tx) => {
      const at = nowMs(ctx);
      const pol = policiesAt(tx, at);
      const rule = resolveFeeRule(pol.feeRules, { category, employerId, at });
      const provider = providerId ? providers?.get(providerId) : null;
      const cfg = assertPayoutConfig({ ...pol.payout, roundBps: roundBps || pol.payout.roundBps }, pol.payout);
      const quote = computeQuote({ talentBudget, currency: 'VND', fee: { rateBps: rule.rateBps, minFee: rule.minFee }, taxBps: pol.settings.taxBps, processing: provider?.capabilities.feeSchedule ?? { fixed: 0, bps: 0 }, roundBps: cfg.roundBps });
      return { quote, feeRule: { id: rule.id, version: rule.version, kind: rule.kind, rateBps: rule.rateBps, minFee: rule.minFee, label: rule.label || '' }, policyVersions: { fee: rule.version, payout: pol.payout.version, settings: pol.settings.version } };
    });
  }

  return {
    ctx, store, clock, ids, providers,
    seed: () => policies.seedDefaults(ctx),
    read: (fn) => store.read(fn),
    runScheduled: async () => { const out = await deadlines.runScheduled(ctx); await settle(); return out; },
    previewQuote,
    pricing: view(policies.getPricingContext),

    policies: {
      publishFee: command(policies.publishFeePolicy), publishPayout: command(policies.publishPayoutPolicy),
      publishAllocation: command(policies.publishAllocationPolicy), publishSettings: command(policies.publishSettings),
      list: view(policies.listPolicies), resolveFee: view(policies.resolveFee),
    },
    projects: {
      create: command(projects.createProject), update: command(projects.updateProject), changeBudget: command(projects.changeBudget),
      get: view(projects.getProjectById), list: view(projects.listProjects),
    },
    funding: {
      submit: command(funding.submitForFunding), proposeManual: command(funding.proposeManualFunding),
      getPayment: view(funding.getPayment), reconcile: command(webhooks.reconcilePayment),
    },
    participation: {
      open: command(participation.openProject), apply: command(participation.applyToProject, 'apply'), accept: command(participation.acceptParticipant),
      decline: command(participation.declineParticipant), startRound1: command(participation.startRound1), list: view(participation.listParticipants),
    },
    rounds: {
      submit: command(rounds.submitWork, 'submit'), close: command(rounds.closeRound), evaluate: command(rounds.evaluateSubmission),
      finalize: command(rounds.finalizeRound), resolveFailedDelivery: command(rounds.resolveFailedDelivery), withdraw: command(rounds.withdraw),
    },
    payouts: {
      setDestination: command(payouts.setPayoutDestination, 'destination'), verifyDestination: command(payouts.verifyDestination), getDestination: view(payouts.getDestination),
      release: command(payouts.releasePayouts), confirmManual: command(payouts.confirmManualPayout), retry: command(payouts.retryPayout),
      reconcile: command(payouts.reconcilePayout), reviewFlag: command(payouts.reviewFlag), revealDestination: command(payouts.revealPayoutDestination),
    },
    refunds: { execute: command(refunds.executeRefund), confirmManual: command(refunds.confirmManualRefund), retry: command(refunds.retryRefund), list: view(refunds.listRefunds) },
    disputes: {
      open: command(disputes.openDispute, 'dispute'), addEvidence: command(disputes.addDisputeEvidence), addMessage: command(disputes.addDisputeMessage),
      resolve: command(disputes.resolveDispute), get: view(disputes.getDispute), list: view(disputes.listDisputes),
    },
    cancellation: { cancel: command(cancellation.cancelProject) },
    revenue: {
      sweep: command(revenue.sweepProjectRevenue), proposeFounderPayment: command(revenue.proposeFounderPayment), proposeExpense: command(revenue.proposeExpense),
      proposeBudgetTransfer: command(revenue.proposeBudgetTransfer), proposeTaxRemittance: command(revenue.proposeTaxRemittance),
    },
    records: {
      issue: command(records.issueRecord), revoke: command(records.revokeRecord), list: view(records.listRecords), signPending: () => records.signPendingRecords(ctx),
      // Public verification: anyone can ask, so it is rate-limited by the caller's key (an IP address or a session id).
      verify: async (input, { callerKey = 'anonymous' } = {}) => { rateLimiter?.check('verify', callerKey); return records.verifyRecord(ctx, input); },
      verifyDocument: async (doc, { callerKey = 'anonymous' } = {}) => { rateLimiter?.check('verify', callerKey); return records.verifyDocument(ctx, doc); },
      // The reduced answer for a public page: what was certified and whether the card is genuine, never who holds it.
      verifyPublic: async (input, { callerKey = 'anonymous' } = {}) => { rateLimiter?.check('verify', callerKey); return views.publicVerification(ctx, input); },
    },
    rights: {
      recordCommercialUse: command(rights.recordCommercialUse), proposeManualLicense: command(rights.proposeManualLicense),
      listViolations: view(rights.listViolations), listLicenses: view(rights.listLicenses),
    },
    approvals: { list: view(approvals.listApprovals), decide: command(approvals.decideApproval) },
    exceptions: { list: view(webhooks.listExceptions), resolve: command(webhooks.resolveException) },
    // Read models for the screens; each one checks who is asking.
    views: {
      openProjects: view(views.openProjects), employerProjects: view(views.employerProjects), workspace: view(views.projectWorkspace),
      workerProject: view(views.workerProject), dispute: view(views.disputeView), audit: view(views.auditTrail), ledger: view(views.ledgerTrail),
    },
    analytics: {
      overview: command(analytics.buildOverview), project: view(analytics.projectFinanceView), worker: view(analytics.workerEarnings),
      operations: command(analytics.adminOperations), checkInvariants: view(analytics.checkInvariants),
    },
    // Provider notifications authenticate themselves by signature, not by a user session.
    receiveWebhook: async ({ providerId, headers = {}, rawBody }) => {
      if (typeof rawBody !== 'string') fail(ERR.INVALID_INPUT, 'The raw request body is required to check the signature', {});
      rateLimiter?.check('webhook', providerId || 'unknown');
      const out = await webhooks.receiveProviderWebhook(ctx, { providerId, headers, rawBody });
      await settle();
      return out;
    },
  };
}
