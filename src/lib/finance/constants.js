// Vocabulary of the finance engine: currencies, statuses, roles, permissions, chart of accounts and error codes.
// Nothing in here touches the DOM, React or Next.js, so the whole engine runs unchanged in Node (tests, API routes) and in the browser (demo).

export const BPS = 10000;                       // 100% expressed in basis points (1 bp = 0.01%)
export const MAX_AMOUNT = 1_000_000_000_000;    // one trillion minor units: a single amount above this is treated as a data-entry error
export const DEFAULT_CURRENCY = 'VND';

// Money is always an integer count of minor units. VND has no minor unit (exponent 0), so 5,000,000 VND is the integer 5000000.
export const CURRENCIES = Object.freeze({
  VND: Object.freeze({ code: 'VND', exponent: 0, numeric: '704' }),
  USD: Object.freeze({ code: 'USD', exponent: 2, numeric: '840' }),
});

// ---------- Statuses (names are the ones in the product brief) ----------
export const PROJECT_STATUS = Object.freeze({
  DRAFT: 'DRAFT', PENDING_FUNDING: 'PENDING_FUNDING', FUNDED: 'FUNDED', OPEN: 'OPEN', IN_PROGRESS: 'IN_PROGRESS',
  ROUND_1_REVIEW: 'ROUND_1_REVIEW', ROUND_2_REVIEW: 'ROUND_2_REVIEW', FINAL_DELIVERY: 'FINAL_DELIVERY',
  UNDER_DISPUTE: 'UNDER_DISPUTE', COMPLETED: 'COMPLETED', CANCELLED: 'CANCELLED',
});

export const ROUND_STATUS = Object.freeze({
  NOT_STARTED: 'NOT_STARTED', OPEN: 'OPEN', SUBMISSION_CLOSED: 'SUBMISSION_CLOSED', UNDER_REVIEW: 'UNDER_REVIEW', APPROVED: 'APPROVED',
  PAYOUT_PENDING: 'PAYOUT_PENDING', PAYOUT_PROCESSING: 'PAYOUT_PROCESSING', PAID: 'PAID', DISPUTED: 'DISPUTED', CANCELLED: 'CANCELLED',
});

export const PAYMENT_STATUS = Object.freeze({
  CREATED: 'CREATED', PENDING: 'PENDING', CONFIRMED: 'CONFIRMED', ALLOCATED: 'ALLOCATED', PAYOUT_PENDING: 'PAYOUT_PENDING',
  PROCESSING: 'PROCESSING', PAID: 'PAID', FAILED: 'FAILED', REFUND_PENDING: 'REFUND_PENDING', REFUNDED: 'REFUNDED', DISPUTED: 'DISPUTED',
});

export const PARTICIPANT_STATUS = Object.freeze({
  APPLIED: 'APPLIED', ACCEPTED: 'ACCEPTED', DECLINED: 'DECLINED', WITHDRAWN: 'WITHDRAWN',
  FINALIST: 'FINALIST', ELIMINATED: 'ELIMINATED', WINNER: 'WINNER', FAILED_DELIVERY: 'FAILED_DELIVERY',
});

export const SUBMISSION_STATUS = Object.freeze({
  SUBMITTED: 'SUBMITTED', VALID: 'VALID', INVALID: 'INVALID', REVISION_REQUESTED: 'REVISION_REQUESTED', SUPERSEDED: 'SUPERSEDED',
});

export const DISPUTE_STATUS = Object.freeze({ OPEN: 'OPEN', RESOLVED: 'RESOLVED' });
export const APPROVAL_STATUS = Object.freeze({ PENDING: 'PENDING', APPROVED: 'APPROVED', REJECTED: 'REJECTED', EXPIRED: 'EXPIRED' });
export const RECORD_STATUS = Object.freeze({ PENDING_SIGNATURE: 'PENDING_SIGNATURE', ISSUED: 'ISSUED', REVOKED: 'REVOKED' });
export const DESTINATION_STATUS = Object.freeze({ UNVERIFIED: 'UNVERIFIED', VERIFIED: 'VERIFIED', REJECTED: 'REJECTED' });

// ---------- Roles and permissions ----------
export const ROLES = Object.freeze({
  EMPLOYER: 'employer', WORKER: 'worker', EVALUATOR: 'evaluator', FINANCE_ADMIN: 'finance_admin',
  ADMIN: 'admin', FOUNDER: 'founder', AUDITOR: 'auditor', SYSTEM: 'system',
});

const R = ROLES;
// permission -> roles that hold it. Ownership ("this is MY project") is checked separately inside the engine.
export const PERMISSIONS = Object.freeze({
  'project.create': [R.EMPLOYER],
  'project.manage': [R.EMPLOYER],                       // fund, open, accept, close, finalize, cancel (own projects)
  'project.evaluate': [R.EMPLOYER, R.EVALUATOR],
  'project.apply': [R.WORKER],
  'project.submit': [R.WORKER],
  'dispute.open': [R.EMPLOYER, R.WORKER],
  'dispute.resolve': [R.ADMIN],
  'policy.publish': [R.ADMIN],
  'finance.payout.release': [R.FINANCE_ADMIN, R.ADMIN],
  'finance.payout.record': [R.FINANCE_ADMIN, R.ADMIN],
  'finance.funding.confirm': [R.FINANCE_ADMIN, R.ADMIN],
  'finance.refund.execute': [R.FINANCE_ADMIN, R.ADMIN],
  'finance.approve': [R.FINANCE_ADMIN, R.ADMIN],        // act as the second reviewer
  'finance.adjust.propose': [R.FINANCE_ADMIN, R.ADMIN],
  'finance.expense.propose': [R.FINANCE_ADMIN, R.ADMIN],
  'finance.sweep': [R.FINANCE_ADMIN, R.ADMIN],
  'finance.tax.remit': [R.FINANCE_ADMIN, R.ADMIN],
  'finance.destination.verify': [R.FINANCE_ADMIN, R.ADMIN],
  'founder.payment.propose': [R.FOUNDER, R.FINANCE_ADMIN, R.ADMIN],
  'finance.view.operations': [R.FINANCE_ADMIN, R.ADMIN, R.AUDITOR],
  'finance.view.company': [R.FOUNDER, R.FINANCE_ADMIN, R.ADMIN, R.AUDITOR],
  'audit.read': [R.FINANCE_ADMIN, R.ADMIN, R.AUDITOR, R.FOUNDER],
  'record.revoke': [R.ADMIN],
  'system.run': [R.SYSTEM, R.ADMIN],
});

// ---------- Ledger ----------
export const SIDE = Object.freeze({ DEBIT: 'DEBIT', CREDIT: 'CREDIT' });

// Fixed accounts. Per-project accounts are built with the helpers below so that every account name is produced in exactly one place.
export const ACCT = Object.freeze({
  CUSTODY: 'asset:custody',                           // money held for projects (a designated client-money account in production; simulated or manual here)
  OP_UNALLOCATED: 'asset:operating:unallocated',      // company money that has not been earmarked yet
  OP_OPERATIONS: 'asset:operating:operations',
  OP_FOUNDER: 'asset:operating:founder',
  OP_GROWTH: 'asset:operating:growth',
  OP_COMPLIANCE: 'asset:operating:compliance',
  OP_TAX: 'asset:operating:tax',                      // set-aside for the company's own taxes
  TAX_PAYABLE: 'liability:tax_payable',               // tax collected from employers, owed to the tax authority
  PROVIDER_FEES_PAYABLE: 'liability:provider_fees_payable',
  REV_FEE: 'revenue:platform_fee',
  REV_PROCESSING: 'revenue:processing_recovery',
  EXP_PROCESSING: 'expense:processing_fees',
  EXP_OPERATIONS: 'expense:operations',
  EXP_GROWTH: 'expense:growth',
  EXP_COMPLIANCE: 'expense:compliance',
  EXP_FOUNDER: 'expense:founder_compensation',
  EXP_TAX: 'expense:income_tax',
  EXP_ADJUSTMENT: 'expense:adjustments',
});
export const pool = (projectId, round) => `liability:talent_pool:${projectId}:${round}`;
export const workerPayable = (projectId) => `liability:worker_payable:${projectId}`;
export const unearnedFee = (projectId) => `liability:unearned_fee:${projectId}`;
export const refundPayable = (projectId) => `liability:refund_payable:${projectId}`;
export const disputeHold = (projectId) => `liability:dispute_hold:${projectId}`;

// The four internal budgets of the Revenue Allocation Engine and the cash earmark each one lives in.
export const ALLOCATION_KEYS = Object.freeze(['operations', 'founder', 'growth', 'compliance']);
export const ALLOCATION_ACCOUNT = Object.freeze({
  operations: ACCT.OP_OPERATIONS, founder: ACCT.OP_FOUNDER, growth: ACCT.OP_GROWTH, compliance: ACCT.OP_COMPLIANCE,
});
export const ALLOCATION_EXPENSE = Object.freeze({
  operations: ACCT.EXP_OPERATIONS, founder: ACCT.EXP_FOUNDER, growth: ACCT.EXP_GROWTH, compliance: ACCT.EXP_COMPLIANCE,
});

// ---------- Error codes (the UI translates them as fin.err.<CODE>) ----------
export const ERR = Object.freeze({
  FORBIDDEN: 'FORBIDDEN', NOT_FOUND: 'NOT_FOUND', INVALID_INPUT: 'INVALID_INPUT', INVALID_AMOUNT: 'INVALID_AMOUNT', CURRENCY_MISMATCH: 'CURRENCY_MISMATCH',
  INVALID_TRANSITION: 'INVALID_TRANSITION', FUNDING_NOT_VERIFIED: 'FUNDING_NOT_VERIFIED', VERSION_CONFLICT: 'VERSION_CONFLICT',
  UNIQUE_VIOLATION: 'UNIQUE_VIOLATION', IMMUTABLE: 'IMMUTABLE', NEGATIVE_BALANCE: 'NEGATIVE_BALANCE', UNBALANCED_ENTRY: 'UNBALANCED_ENTRY',
  POSTING_NOT_ALLOWED: 'POSTING_NOT_ALLOWED', LEDGER_TAMPERED: 'LEDGER_TAMPERED',
  PAYOUT_PERCENT_SUM: 'PAYOUT_PERCENT_SUM', PAYOUT_ROUND3_MIN: 'PAYOUT_ROUND3_MIN', PAYOUT_ROUND_MIN: 'PAYOUT_ROUND_MIN', PAYOUT_LIMITS: 'PAYOUT_LIMITS',
  ALLOCATION_SUM_INVALID: 'ALLOCATION_SUM_INVALID', FEE_RATE_INVALID: 'FEE_RATE_INVALID', POLICY_INVALID: 'POLICY_INVALID',
  BUDGET_LOCKED: 'BUDGET_LOCKED', PROJECT_LOCKED: 'PROJECT_LOCKED', TERMS_NOT_ACCEPTED: 'TERMS_NOT_ACCEPTED',
  AMOUNT_MISMATCH: 'AMOUNT_MISMATCH', DUPLICATE_EVENT: 'DUPLICATE_EVENT', SIGNATURE_INVALID: 'SIGNATURE_INVALID', WEBHOOK_NOT_CONFIGURED: 'WEBHOOK_NOT_CONFIGURED',
  FULL_CAPACITY: 'FULL_CAPACITY', ALREADY_APPLIED: 'ALREADY_APPLIED', NOT_PARTICIPANT: 'NOT_PARTICIPANT', ROUND_NOT_OPEN: 'ROUND_NOT_OPEN', DEADLINE_PASSED: 'DEADLINE_PASSED',
  NOT_EVALUATED: 'NOT_EVALUATED', OBJECTIVE_REASON_REQUIRED: 'OBJECTIVE_REASON_REQUIRED', TOO_MANY_ADVANCING: 'TOO_MANY_ADVANCING', NOT_ELIGIBLE: 'NOT_ELIGIBLE',
  BELOW_MINIMUM_VALID: 'BELOW_MINIMUM_VALID', REVISION_LIMIT: 'REVISION_LIMIT',
  PAYOUT_ALREADY_ACTIVE: 'PAYOUT_ALREADY_ACTIVE', PAYOUT_EXCEEDS_POOL: 'PAYOUT_EXCEEDS_POOL', DESTINATION_NOT_VERIFIED: 'DESTINATION_NOT_VERIFIED',
  DESTINATION_COOLING: 'DESTINATION_COOLING', NO_DESTINATION: 'NO_DESTINATION', NEEDS_RECONCILIATION: 'NEEDS_RECONCILIATION',
  REFUND_ALREADY_EXISTS: 'REFUND_ALREADY_EXISTS', REFUND_EXCEEDS_BALANCE: 'REFUND_EXCEEDS_BALANCE',
  APPROVAL_REQUIRED: 'APPROVAL_REQUIRED', SAME_ACTOR: 'SAME_ACTOR', APPROVAL_CLOSED: 'APPROVAL_CLOSED', ADJUSTMENT_INVALID: 'ADJUSTMENT_INVALID',
  RIGHTS_VIOLATION: 'RIGHTS_VIOLATION', COMPLETION_NOT_EARNED: 'COMPLETION_NOT_EARNED', RECORD_REVOKED: 'RECORD_REVOKED',
  DISPUTE_OPEN: 'DISPUTE_OPEN', DISPUTE_WINDOW_CLOSED: 'DISPUTE_WINDOW_CLOSED', RATE_LIMITED: 'RATE_LIMITED', NOT_CONFIGURED: 'NOT_CONFIGURED',
  INVARIANT_FAILED: 'INVARIANT_FAILED', FOUNDER_LIMIT: 'FOUNDER_LIMIT', PENDING_REVIEWS: 'PENDING_REVIEWS', FEE_ALREADY_SWEPT: 'FEE_ALREADY_SWEPT',
  ROUND_STILL_OPEN: 'ROUND_STILL_OPEN', SELECTION_REQUIRED: 'SELECTION_REQUIRED', REPLACEMENT_NOT_ALLOWED: 'REPLACEMENT_NOT_ALLOWED',
  WINDOW_STILL_OPEN: 'WINDOW_STILL_OPEN', NO_PARTICIPANTS: 'NO_PARTICIPANTS', SWEEP_NOT_READY: 'SWEEP_NOT_READY', DISPUTE_NOT_OPEN: 'DISPUTE_NOT_OPEN',
  FILES_INVALID: 'FILES_INVALID', PAYMENT_NOT_VERIFIED: 'PAYMENT_NOT_VERIFIED',
});
