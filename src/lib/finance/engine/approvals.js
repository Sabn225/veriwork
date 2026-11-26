// Maker-checker. A sensitive action is first REQUESTED by one person (an approval record holding exactly what will happen) and only
// EXECUTED when a different authorised person approves it. The approver executes the stored request, not a new one, so the request
// cannot be swapped after the first person has asked for it.
import { APPROVAL_STATUS, ERR } from '../constants.js';
import { fail } from '../errors.js';
import { assertCan, assertDifferentActors } from '../rbac.js';
import { DAY_MS } from '../clock.js';
import { requireStaff } from './access.js';
import { SYSTEM, notify, nowIso, nowMs, record } from './kit.js';

const EXECUTORS = new Map();

// executor(ctx, tx, { maker, checker, payload, approval }) => { result?, after? }
// `after` (optional) runs once the transaction has committed: for provider calls, which must never run inside a database transaction.
export function registerExecutor(kind, executor) {
  EXECUTORS.set(kind, executor);
}

export const APPROVAL_TTL_DAYS = 7;

export function requestApproval(ctx, tx, actor, { kind, payload, summary, amount = 0 }) {
  if (!EXECUTORS.has(kind)) fail(ERR.INVALID_INPUT, `Unknown approval type ${kind}`, { kind });
  const approval = tx.insert('approvals', {
    id: ctx.ids.next('apr'), kind, payload, summary, amount, makerId: actor.id, makerRole: actor.role,
    status: APPROVAL_STATUS.PENDING, createdAt: nowIso(ctx), expiresAt: new Date(nowMs(ctx) + APPROVAL_TTL_DAYS * DAY_MS).toISOString(),
    decidedBy: null, decidedAt: null, decisionReason: null, result: null,
  });
  record(ctx, tx, actor, 'approval.request', 'approval', approval.id, { after: { kind, summary, amount }, meta: { payload } });
  return approval;
}

// Asks for a second reviewer when `required`, otherwise runs `direct()` straight away.
export function guarded(ctx, tx, actor, { required, kind, payload, summary, amount }, direct) {
  if (!required) return direct();
  const approval = requestApproval(ctx, tx, actor, { kind, payload, summary, amount });
  return { status: 'APPROVAL_REQUIRED', approvalId: approval.id };
}

// A request nobody decided within its window is closed, so it can neither linger in the queue nor be approved long after the facts changed.
function expireApproval(ctx, tx, approval) {
  tx.update('approvals', approval.id, { status: APPROVAL_STATUS.EXPIRED, decidedAt: nowIso(ctx) });
  record(ctx, tx, SYSTEM, 'approval.expire', 'approval', approval.id, { before: { status: 'PENDING' }, after: { status: 'EXPIRED' }, meta: { kind: approval.kind, maker: approval.makerId } });
  notify(ctx, tx, { key: `approval-expired:${approval.id}`, userId: approval.makerId, kind: 'approval_expired', data: { approvalId: approval.id, kind: approval.kind, summary: approval.summary } });
}

export function expireStaleApprovals(ctx, tx) {
  const now = nowMs(ctx);
  const stale = tx.list('approvals', (a) => a.status === APPROVAL_STATUS.PENDING && Date.parse(a.expiresAt) <= now);
  stale.forEach((a) => expireApproval(ctx, tx, a));
  return stale.map((a) => a.id);
}

export async function decideApproval(ctx, actor, { approvalId, decision, reason = '' }) {
  assertCan(actor, 'finance.approve');
  if (decision !== 'APPROVE' && decision !== 'REJECT') fail(ERR.INVALID_INPUT, 'Decide APPROVE or REJECT', { decision });
  if (decision === 'REJECT' && String(reason || '').trim().length < 5) fail(ERR.INVALID_INPUT, 'Say why you are refusing this request (at least 5 characters)', { field: 'reason' });
  let after = null;
  const out = await ctx.store.tx(async (tx) => {
    const approval = tx.require('approvals', approvalId);
    if (approval.status !== APPROVAL_STATUS.PENDING) fail(ERR.APPROVAL_CLOSED, `This request was already ${approval.status.toLowerCase()}`, { approvalId, status: approval.status });
    assertDifferentActors(approval.makerId, actor.id);
    if (Date.parse(approval.expiresAt) <= nowMs(ctx)) {
      expireApproval(ctx, tx, approval);
      return { status: APPROVAL_STATUS.EXPIRED };
    }
    if (decision === 'REJECT') {
      tx.update('approvals', approvalId, { status: APPROVAL_STATUS.REJECTED, decidedBy: actor.id, decidedAt: nowIso(ctx), decisionReason: reason });
      record(ctx, tx, actor, 'approval.reject', 'approval', approvalId, { before: { status: 'PENDING' }, after: { status: 'REJECTED' }, reason, meta: { maker: approval.makerId } });
      return { status: APPROVAL_STATUS.REJECTED };
    }
    const executor = EXECUTORS.get(approval.kind);
    const run = await executor(ctx, tx, { maker: { id: approval.makerId, role: approval.makerRole }, checker: actor, payload: approval.payload, approval });
    tx.update('approvals', approvalId, { status: APPROVAL_STATUS.APPROVED, decidedBy: actor.id, decidedAt: nowIso(ctx), decisionReason: reason, result: run?.result ?? null });
    record(ctx, tx, actor, 'approval.approve', 'approval', approvalId, { before: { status: 'PENDING' }, after: { status: 'APPROVED' }, reason, meta: { maker: approval.makerId, kind: approval.kind } });
    after = run?.after || null;
    return { status: APPROVAL_STATUS.APPROVED, result: run?.result ?? null };
  });
  if (after) await after();
  return out;
}

export const listApprovals = (ctx, actor, filter = {}) => {
  requireStaff(actor, 'approval requests');
  return ctx.store.read(async (tx) => tx
    .list('approvals', (a) => (!filter.status || a.status === filter.status) && (!filter.kind || a.kind === filter.kind))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)));
};
