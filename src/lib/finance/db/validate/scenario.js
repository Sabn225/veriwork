// A scenario that touches every collection of the engine (funding, three rounds, refunds, disputes, a licence, a rights violation,
// fraud flags, approvals that are granted, refused and expired, a failed payout, a reconciliation exception). db/validate replays
// every write it makes against PostgreSQL.
import { makeWorld, confirmations } from '../../tests/world.js';
const REASON = 'The rejection reason is not one of the published criteria and I delivered every file.';
export async function buildKitchenSink({ store } = {}) {
  const w = await makeWorld({ store });
  // 1. the brief example, paid out, swept, with a founder payment
  const a = await w.briefExample();
  await w.payAll(a.project.id, a.five);
  await w.sweep(a.project.id);
  const ask = await w.engine.revenue.proposeFounderPayment(w.founder, { amount: 100_000, note: 'Monthly founder pay' });
  await w.engine.approvals.decide(w.fin1, { approvalId: ask.approvalId, decision: 'APPROVE' });
  // an approval that is refused, one that expires
  const t1 = await w.engine.revenue.proposeBudgetTransfer(w.fin1, { from: 'operations', to: 'growth', amount: 10_000, reason: 'Move budget to growth marketing' });
  await w.engine.approvals.decide(w.fin2, { approvalId: t1.approvalId, decision: 'REJECT', reason: 'Not this month' });
  // 2. cancelled before it started, refunded
  const b = await w.draft({ title: 'A project that never started' });
  await w.fund(b.id);
  await w.engine.cancellation.cancel(w.employer, { projectId: b.id, reason: 'The company changed its plans entirely' });
  const [refund] = await w.engine.refunds.list(w.admin, { projectId: b.id });
  await w.engine.refunds.execute(w.fin1, { refundId: refund.id });
  // 3. a funding transfer of the wrong amount -> reconciliation exception
  const c = await w.draft({ title: 'A project with a short transfer' });
  const sub = await w.engine.funding.submit(w.employer, { projectId: c.id, providerId: 'simulated', confirmations });
  await w.engine.receiveWebhook({ providerId: 'simulated', ...w.provider.sim.transferReceived({ reference: sub.payment.reference, amount: sub.payment.amount - 1 }) });
  // 4. a project with a rejection, a dispute and an unlicensed-use violation
  const d = await w.draft({ title: 'A project with a dispute' });
  await w.fund(d.id);
  await w.open(d.id);
  const list = w.workers.slice(0, 5);
  const parts = await w.applyAndAccept(d.id, list);
  await w.start(d.id);
  const { subs } = await w.playRound(d.id, 1, list, { validOf: (x) => x.id !== 'wrk_5' });
  await w.engine.rounds.finalize(w.employer, { projectId: d.id, round: 1, advance: [parts[0].id, parts[1].id] });
  await w.engine.rights.recordCommercialUse(w.employer, { submissionId: subs[4].id, purpose: 'Use on the live website' }).catch(() => {});
  const dispute = await w.engine.disputes.open(list[4], { projectId: d.id, round: 1, type: 'REJECTED_SUBMISSION', reason: REASON, evidence: [{ text: 'See the delivered wireframe, page 2.' }] });
  await w.engine.disputes.addMessage(w.employer, { disputeId: dispute.id, text: 'The footer is missing on every page.' });
  const res = await w.engine.disputes.resolve(w.admin, { disputeId: dispute.id, decision: 'DISMISS', reason: 'The criteria require a footer and the delivered file has none.' });
  // 5. a shared bank account (fraud flag) and a failed payout
  await w.engine.payouts.setDestination(w.workers[5], { bankCode: 'VCB', accountNumber: '099900000001', accountName: w.workers[5].name });
  await w.engine.payouts.setDestination(w.workers[6], { bankCode: 'VCB', accountNumber: '099900000001', accountName: w.workers[6].name });
  w.provider.sim.failNextPayouts(1);
  w.day(8);
  await w.engine.runScheduled();
  return { w, ids: { a: a.project.id, b: b.id, c: c.id, d: d.id }, res };
}
