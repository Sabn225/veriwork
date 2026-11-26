// The eighteen cases required by the product brief (section 19). Each one ends with assertReconciled(): the ledger, the audit chain,
// custody, the conservation of the talent budget and of the platform fee, and "no earned payout can disappear" must all still hold exactly.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReconciled, makeWorld, rejectsWith } from './world.js';
import { ACCT, ERR } from '../constants.js';

const sum = (list) => list.reduce((a, b) => a + b, 0);

// A funded, open project with five accepted participants and Round 1 running.
async function roundOneRunning(w, { talentBudget = 5_000_000, count = 5, overrides = {} } = {}) {
  const project = await w.draft({ talentBudget, ...overrides });
  await w.fund(project.id);
  await w.open(project.id);
  const list = w.workers.slice(0, count);
  const parts = await w.applyAndAccept(project.id, list);
  await w.start(project.id);
  return { project, list, parts };
}

test('TEST 1: five valid Round 1 submissions split the 20% pool equally', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  assert.equal(await w.poolBalance(project.id, 1), 1_000_000);

  await w.playRound(project.id, 1, list);
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  assert.equal(out.allocated, true);

  const allocs = (await w.allocations(project.id)).filter((a) => a.round === 1);
  assert.deepEqual(allocs.map((a) => a.amount), [200_000, 200_000, 200_000, 200_000, 200_000]);
  assert.equal(sum(allocs.map((a) => a.amount)), 1_000_000);
  assert.equal(await w.poolBalance(project.id, 1), 0, 'the whole Round 1 pool was earned');
  assert.equal(await w.workerOwed(project.id), 1_000_000);
  // equal shares went to everybody who was valid, including the three who were not shortlisted
  assert.deepEqual(new Set(allocs.map((a) => a.workerId)), new Set(list.map((x) => x.id)));
  assert.ok(allocs.every((a) => a.kind === 'ROUND_PAYOUT' && a.validCount === 5 && a.poolAmount === 1_000_000));
  await assertReconciled(w);
});

test('TEST 2: only three valid Round 1 submissions are accepted — the pool is split three ways, and only after the dispute window when someone was rejected', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  const valid = new Set(list.slice(0, 3).map((x) => x.id));
  await w.playRound(project.id, 1, list, { validOf: (worker) => valid.has(worker.id) });

  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  // two submissions were rejected: they may dispute, so the valid set is not final yet and nothing is calculated early
  assert.equal(out.allocated, false);
  assert.ok(out.allocationDueAt);
  assert.equal((await w.allocations(project.id)).length, 0);
  assert.equal(await w.poolBalance(project.id, 1), 1_000_000, 'the pool is untouched while a dispute is still possible');

  await w.engine.runScheduled();
  assert.equal((await w.allocations(project.id)).length, 0, 'still inside the window');
  w.day(8);
  const run = await w.engine.runScheduled();
  assert.equal(run.allocated.length, 1);

  const allocs = await w.allocations(project.id);
  assert.deepEqual(allocs.map((a) => a.amount), [333_334, 333_333, 333_333], 'the one remaining unit goes to the earliest valid submission');
  assert.equal(sum(allocs.map((a) => a.amount)), 1_000_000);
  assert.deepEqual(new Set(allocs.map((a) => a.workerId)), valid);
  assert.equal(await w.poolBalance(project.id, 1), 0);
  assert.equal(await w.read(async (tx) => tx.count('allocations', (a) => a.workerId === list[3].id || a.workerId === list[4].id)), 0, 'rejected work earns nothing');
  await assertReconciled(w);
});

test('TEST 2b: three valid and two participants who never submitted — nobody can dispute, so the split is immediate', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  for (const worker of list.slice(0, 3)) await w.submit(worker, project.id, 1);
  await w.engine.rounds.close(w.employer, { projectId: project.id, round: 1 }).then(() => assert.fail('the round cannot close early while two participants may still submit'), (e) => assert.equal(e.code, ERR.ROUND_STILL_OPEN));
  w.day(6);
  await w.engine.rounds.close(w.employer, { projectId: project.id, round: 1 });
  for (const worker of list.slice(0, 3)) await w.evaluate((await w.submissionOf(project.id, worker, 1)).id);
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id] });
  assert.equal(out.allocated, true);
  assert.deepEqual((await w.allocations(project.id)).map((a) => a.amount), [333_334, 333_333, 333_333]);
  await assertReconciled(w);
});

test('TEST 3: two finalists complete Round 2 — the 20% pool is split between them and one is named the winner', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  await w.playRound(project.id, 2, list.slice(0, 2));
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[1].id });
  assert.equal(out.allocated, true);

  const r2 = (await w.allocations(project.id)).filter((a) => a.round === 2);
  assert.deepEqual(r2.map((a) => a.amount), [500_000, 500_000]);
  assert.equal(await w.poolBalance(project.id, 2), 0);
  const [winner, other] = [await w.participantOf(project.id, list[1]), await w.participantOf(project.id, list[0])];
  assert.equal(winner.status, 'WINNER');
  assert.equal(other.status, 'ELIMINATED', 'the finalist who was not chosen keeps what they earned but does not go on');
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'FINAL_DELIVERY');
  assert.equal((await w.round(project.id, 3)).status, 'OPEN');
  assert.deepEqual((await w.round(project.id, 3)).participantIds, [parts[1].id]);
  await assertReconciled(w);
});

test('TEST 4: only one finalist completes Round 2 — that finalist receives the whole Round 2 pool', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });

  await w.submit(list[0], project.id, 2);                      // the second finalist never delivers
  w.day(8);
  await w.engine.rounds.close(w.employer, { projectId: project.id, round: 2 });
  await w.evaluate((await w.submissionOf(project.id, list[0], 2)).id);
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  assert.equal(out.allocated, true);

  const r2 = (await w.allocations(project.id)).filter((a) => a.round === 2);
  assert.deepEqual(r2.map((a) => [a.workerId, a.amount]), [[list[0].id, 1_000_000]]);
  assert.equal(await w.poolBalance(project.id, 2), 0);
  const earned = await w.earned(project.id);
  assert.equal(earned[list[1].id][1], 200_000, 'the finalist who did not deliver keeps their Round 1 earnings');
  assert.equal(earned[list[1].id][2], undefined);
  await assertReconciled(w);
});

test('TEST 4b: one finalist delivers valid work and the other is rejected — the whole pool goes to the valid one, after the dispute window', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  await w.playRound(project.id, 2, list.slice(0, 2), { validOf: (worker) => worker.id === list[0].id });
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  assert.equal(out.allocated, false);
  w.day(8);
  await w.engine.runScheduled();
  assert.deepEqual((await w.allocations(project.id)).filter((a) => a.round === 2).map((a) => a.amount), [1_000_000]);
  await assertReconciled(w);
});

test('TEST 5: the winner receives every earned earlier payout plus the final 60% — and is actually paid', async () => {
  const w = await makeWorld();
  const { project, five, parts } = await w.briefExample();
  const earned = await w.earned(project.id);
  assert.deepEqual(earned[five[0].id], { 1: 200_000, 2: 500_000, 3: 3_000_000 });
  assert.equal(sum(Object.values(earned[five[0].id])), 3_700_000);
  assert.deepEqual(earned[five[1].id], { 1: 200_000, 2: 500_000 });
  assert.equal(sum(Object.values(earned[five[1].id])), 700_000);
  for (const other of five.slice(2)) assert.deepEqual(earned[other.id], { 1: 200_000 });
  assert.equal(sum(Object.values(earned).flatMap((e) => Object.values(e))), 5_000_000, 'the whole talent budget was earned by somebody');

  await w.readyToPay(five);
  for (const round of [1, 2, 3]) await w.release(project.id, round);
  const mine = await w.engine.analytics.worker(w.admin, five[0].id);
  assert.deepEqual([mine.totals.earned, mine.totals.paid, mine.totals.pending], [3_700_000, 3_700_000, 0]);
  assert.equal(mine.items[0].feeCharged, 0, 'workers never pay a fee');
  assert.equal(await w.workerOwed(project.id), 0);
  assert.equal(parts.length, 5);
  await assertReconciled(w);
});

test('TEST 5b: the final 60% is not released merely because someone was named the winner', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  await w.playRound(project.id, 2, list.slice(0, 2));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  assert.equal(await w.poolBalance(project.id, 3), 3_000_000, 'Round 3 money stays in the pool');
  assert.equal((await w.allocations(project.id)).filter((a) => a.round === 3).length, 0);
  await w.readyToPay(list);
  await rejectsWith(w.release(project.id, 3), ERR.INVALID_TRANSITION);
  // a winner who never delivers earns nothing from Round 3
  w.day(30);
  await w.engine.runScheduled();
  assert.equal((await w.allocations(project.id)).filter((a) => a.round === 3).length, 0);
  await assertReconciled(w);
});

test('TEST 6: a worker eliminated in Round 1 keeps — and is paid — their earned Round 1 payout', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  const eliminated = list[4];
  assert.equal((await w.participantOf(project.id, eliminated)).status, 'ELIMINATED');
  await rejectsWith(w.submit(eliminated, project.id, 2), ERR.NOT_ELIGIBLE);

  await w.readyToPay([eliminated]);
  const out = await w.release(project.id, 1);
  assert.equal(out.results.filter((r) => r.status === 'PAID').length, 1, 'only the worker with a verified destination is paid now');
  const mine = await w.engine.analytics.worker(w.admin, eliminated.id);
  assert.deepEqual([mine.totals.earned, mine.totals.paid], [200_000, 200_000]);

  // the project later collapses: what was earned is still theirs
  await w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'The company changed its plans' });
  const after = await w.engine.analytics.worker(w.admin, eliminated.id);
  assert.deepEqual([after.totals.earned, after.totals.paid], [200_000, 200_000]);
  await assertReconciled(w);
});

test('TEST 7: the employer cancels after Round 1 — earned payouts stand, unearned pools go back, the earned fee stays', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  assert.equal(await w.custody(), 5_750_000);

  const out = await w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'The business priorities changed' });
  assert.equal(out.status, 'CANCELLED');
  assert.equal(out.caseCode, 'C');
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'CANCELLED');

  // Round 1 earnings are untouched; the Round 3 pool is already on its way back; Round 2 waits for the end of the dispute window
  assert.deepEqual((await w.allocations(project.id)).map((a) => a.amount), [200_000, 200_000, 200_000, 200_000, 200_000]);
  const [first] = await w.engine.refunds.list(w.admin, { projectId: project.id });
  assert.equal(first.amount, 3_000_000);
  assert.equal(first.status, 'REFUND_PENDING');
  assert.equal(await w.poolBalance(project.id, 3), 0);
  assert.equal(await w.poolBalance(project.id, 2), 1_000_000, 'nobody has been told the Round 2 result yet, so its pool is still held');
  assert.equal(await w.unearned(project.id), 0, 'the fee was earned when Round 1 started');
  assert.equal(await w.balance(ACCT.REV_FEE), 750_000, 'and it is not refunded after Round 1 started');

  w.day(8);
  const run = await w.engine.runScheduled();
  assert.equal(run.settled.length, 1);
  const refunds = await w.engine.refunds.list(w.admin, { projectId: project.id });
  assert.deepEqual(refunds.map((r) => r.amount).sort(), [1_000_000, 3_000_000]);
  assert.equal(await w.poolBalance(project.id, 2), 0);
  assert.equal(await w.refundOwed(project.id), 4_000_000);
  // every VND of the 5,750,000 is accounted for: workers 1,000,000 + refunds 4,000,000 + earned fee 750,000
  assert.equal(await w.custody(), 1_000_000 + 4_000_000 + 750_000);

  for (const r of refunds) assert.equal((await w.engine.refunds.execute(w.fin1, { refundId: r.id })).status, 'REFUNDED');
  await w.readyToPay(list);
  await w.release(project.id, 1);
  assert.equal(await w.custody(), 750_000);
  await w.sweep(project.id);
  assert.equal(await w.custody(), 0);
  await assertReconciled(w);
});

test('TEST 7b: cancelling during Round 1 review — unevaluated work must be reviewed first, then valid work is paid and the later pools return', async () => {
  const w = await makeWorld();
  const { project, list } = await roundOneRunning(w, { count: 3 });
  const subs = [];
  for (const worker of list) subs.push(await w.submit(worker, project.id, 1));
  await w.engine.rounds.close(w.employer, { projectId: project.id, round: 1 });
  await w.evaluate(subs[0].id);
  await w.evaluate(subs[1].id);

  const first = await w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'We are stopping this project' });
  assert.equal(first.status, 'REVIEW_REQUIRED');
  assert.deepEqual(first.pending.map((p) => p.submissionId), [subs[2].id]);
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'ROUND_1_REVIEW', 'nothing was refunded while work is unreviewed');
  assert.equal(await w.refundOwed(project.id), 0);

  await w.evaluate(subs[2].id);
  const done = await w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'We are stopping this project' });
  assert.equal(done.status, 'CANCELLED');
  assert.equal(done.caseCode, 'B');
  assert.deepEqual((await w.allocations(project.id)).map((a) => a.amount), [333_334, 333_333, 333_333]);
  assert.equal(await w.refundOwed(project.id), 4_000_000, 'Rounds 2 and 3 were never earned');
  await assertReconciled(w);
});

test('TEST 8: the employer fails to approve Round 3 — nothing is released and nothing is lost; the money waits for an administrator', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  await w.playRound(project.id, 2, list.slice(0, 2));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  const delivery = await w.submit(list[0], project.id, 3);

  w.day(5);
  const reminder = await w.engine.runScheduled();
  assert.equal(reminder.reminders, 1, 'the employer is reminded before the deadline');
  assert.equal(reminder.escalated.length, 0);
  w.day(3);
  const run = await w.engine.runScheduled();
  assert.equal(run.escalated.length, 1);
  assert.equal(run.deemedAccepted.length, 0, 'silence is not acceptance unless that was agreed before funding');

  const [dispute] = await w.engine.disputes.list(w.admin, { projectId: project.id, status: 'OPEN' });
  assert.equal(dispute.type, 'NO_REVIEW');
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'UNDER_DISPUTE');
  assert.equal((await w.allocations(project.id)).filter((a) => a.round === 3).length, 0, 'the 60% is not released');
  assert.equal(await w.poolBalance(project.id, 3), 0);
  assert.equal(await w.balance(`liability:dispute_hold:${project.id}`), 3_000_000, 'it is held, not paid, not refunded, and not Wellchance revenue');
  assert.equal(await w.balance(ACCT.REV_FEE), 750_000);
  await assertReconciled(w, 'while held');

  // an administrator decides with a second approver; the worker's submission is recorded as accepted by that decision
  const proposed = await w.engine.disputes.resolve(w.admin, { disputeId: dispute.id, decision: 'PAY_VALID_AND_CLOSE', reason: 'The delivery meets every published criterion and the employer did not respond.', submissionIds: [delivery.id] });
  assert.equal(proposed.status, 'APPROVAL_REQUIRED');
  await rejectsWith(w.engine.approvals.decide(w.admin, { approvalId: proposed.approvalId, decision: 'APPROVE' }), ERR.SAME_ACTOR);
  await w.engine.approvals.decide(w.admin2, { approvalId: proposed.approvalId, decision: 'APPROVE' });
  assert.deepEqual((await w.allocations(project.id)).filter((a) => a.round === 3).map((a) => a.amount), [3_000_000]);
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'COMPLETED');
  await assertReconciled(w, 'after the decision');
});

test('TEST 8b: silence counts as acceptance of the final delivery ONLY when it was agreed before funding and policy allows it', async () => {
  const agreed = await makeWorld();
  await agreed.engine.policies.publishSettings(agreed.admin, { allowDeemedAcceptance: true, note: 'Legal review completed for the demo' });
  const a = await roundOneRunning(agreed, { overrides: { terms: { ip: 'ASSIGNMENT_AFTER_FULL_PAYMENT', deemedAcceptance: true } } });
  await agreed.playRound(a.project.id, 1, a.list);
  await agreed.engine.rounds.finalize(agreed.employer, { projectId: a.project.id, round: 1, advance: [a.parts[0].id, a.parts[1].id] });
  await agreed.playRound(a.project.id, 2, a.list.slice(0, 2));
  await agreed.engine.rounds.finalize(agreed.employer, { projectId: a.project.id, round: 2, winnerId: a.parts[0].id });
  await agreed.submit(a.list[0], a.project.id, 3);
  agreed.day(8);
  const run = await agreed.engine.runScheduled();
  assert.equal(run.deemedAccepted.length, 1);
  assert.deepEqual((await agreed.allocations(a.project.id)).filter((x) => x.round === 3).map((x) => x.amount), [3_000_000]);
  const evaluation = await agreed.read(async (tx) => tx.list('evaluations', (e) => e.round === 3)[0]);
  assert.equal(evaluation.basis, 'DEEMED_ACCEPTANCE');
  await assertReconciled(agreed, 'agreed');

  // requested by the employer but not enabled by policy: the snapshot does not carry it, so silence escalates instead
  const refused = await makeWorld();
  const b = await roundOneRunning(refused, { overrides: { terms: { ip: 'ASSIGNMENT_AFTER_FULL_PAYMENT', deemedAcceptance: true } } });
  const projectRow = await refused.engine.projects.get(refused.admin, b.project.id);   // (a read inside a read would wait for itself)
  const snap = await refused.read(async (tx) => tx.require('snapshots', projectRow.snapshotId));
  assert.equal(snap.terms.deemedAcceptance, false);
  await refused.playRound(b.project.id, 1, b.list);
  await refused.engine.rounds.finalize(refused.employer, { projectId: b.project.id, round: 1, advance: [b.parts[0].id, b.parts[1].id] });
  await refused.playRound(b.project.id, 2, b.list.slice(0, 2));
  await refused.engine.rounds.finalize(refused.employer, { projectId: b.project.id, round: 2, winnerId: b.parts[0].id });
  await refused.submit(b.list[0], b.project.id, 3);
  refused.day(8);
  const silent = await refused.engine.runScheduled();
  assert.equal(silent.deemedAccepted.length, 0);
  assert.equal(silent.escalated.length, 1);
  assert.equal((await refused.allocations(b.project.id)).filter((x) => x.round === 3).length, 0);
  await assertReconciled(refused, 'refused');
});

test('TEST 9: a duplicated payment webhook is received — the money is booked exactly once', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  const sub = await w.engine.funding.submit(w.employer, { projectId: project.id, providerId: 'simulated', confirmations: (await import('./world.js')).confirmations });
  const hook = w.provider.sim.transferReceived({ reference: sub.payment.reference, amount: sub.payment.amount });
  const first = await w.engine.receiveWebhook({ providerId: 'simulated', ...hook });
  const again = await w.engine.receiveWebhook({ providerId: 'simulated', ...hook });
  assert.equal(first.status, 'FUNDED');
  assert.equal(again.status, 'DUPLICATE');
  assert.equal(await w.custody(), 5_750_000, 'booked once');
  assert.equal(await w.read(async (tx) => tx.count('ledger_entries', (e) => e.kind === 'FUNDING_CONFIRMED')), 1);

  // the customer really did pay twice: a NEW event for an already-confirmed payment books nothing and raises an exception
  const second = w.provider.sim.transferReceived({ reference: sub.payment.reference, amount: sub.payment.amount });
  const dup = await w.engine.receiveWebhook({ providerId: 'simulated', ...second });
  assert.equal(dup.status, 'EXCEPTION');
  assert.equal(dup.type, 'DUPLICATE_PAYMENT_RECEIVED');
  assert.equal(await w.custody(), 5_750_000);
  assert.equal((await w.pending(project.id)).length, 1);

  // an event nobody signed, a tampered body and a stale replay are all refused before anything is looked at
  const forged = w.provider.sim.unsigned({ eventId: 'evt_forged', type: 'PAYMENT_CONFIRMED', reference: sub.payment.reference, amount: 1 });
  await rejectsWith(w.engine.receiveWebhook({ providerId: 'simulated', ...forged }), ERR.SIGNATURE_INVALID);
  await rejectsWith(w.engine.receiveWebhook({ providerId: 'simulated', headers: hook.headers, rawBody: hook.rawBody.replace('5750000', '1') }), ERR.SIGNATURE_INVALID);
  w.hours(1);
  await rejectsWith(w.engine.receiveWebhook({ providerId: 'simulated', ...hook }), ERR.SIGNATURE_INVALID);
  assert.equal(await w.custody(), 5_750_000);
  await assertReconciled(w);
});

test('TEST 9b: a payment of the wrong amount, or for a payment nobody asked for, is never booked', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  const sub = await w.engine.funding.submit(w.employer, { projectId: project.id, providerId: 'simulated', confirmations: (await import('./world.js')).confirmations });
  const short = await w.engine.receiveWebhook({ providerId: 'simulated', ...w.provider.sim.transferReceived({ reference: sub.payment.reference, amount: sub.payment.amount - 1 }) });
  assert.equal(short.status, 'EXCEPTION');
  assert.equal(short.type, 'FUNDING_AMOUNT_MISMATCH');
  assert.deepEqual((await w.pending(project.id)).map((e) => e.type), ['FUNDING_AMOUNT_MISMATCH']);
  assert.equal(await w.custody(), 0);
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'PENDING_FUNDING');
  const unknown = await w.engine.receiveWebhook({ providerId: 'simulated', ...w.provider.sim.transferReceived({ reference: 'VWNOBODY', amount: 123_000 }) });
  assert.equal(unknown.type, 'UNKNOWN_PAYMENT');
  assert.equal(await w.custody(), 0);
  await assertReconciled(w);
});

test('TEST 10: the payment provider reports a failed payout — the worker is still owed, nothing disappears, and a retry cannot pay twice', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  await w.readyToPay(five);

  w.provider.sim.failNextPayouts(1, 'ACCOUNT_CLOSED');
  const out = await w.release(project.id, 1);
  assert.deepEqual(out.results.map((r) => r.status), ['FAILED', 'PAID', 'PAID', 'PAID', 'PAID']);
  const failed = (await w.payoutsOf(project.id)).find((p) => p.status === 'FAILED');
  assert.equal(failed.amount, 200_000);
  const alloc = await w.read(async (tx) => tx.require('allocations', failed.allocationId));
  assert.equal(alloc.status, 'ALLOCATED', 'the earned amount did not go anywhere');
  assert.equal(await w.workerOwed(project.id), 5_000_000 - 800_000, 'still owed to the workers, failed payout included');
  assert.equal((await w.pending(project.id)).filter((e) => e.type === 'PAYOUT_FAILED').length, 1);
  assert.equal((await w.round(project.id, 1)).status, 'PAYOUT_PENDING', 'the round is not PAID while one payout is missing');
  await assertReconciled(w, 'after the failure');

  const retry = await w.engine.payouts.retry(w.fin1, { payoutId: failed.id });
  assert.equal(retry.attempt, 2);
  await rejectsWith(w.engine.payouts.retry(w.fin1, { payoutId: failed.id }), ERR.PAYOUT_ALREADY_ACTIVE);
  await w.release(project.id, 1);
  const payouts = (await w.payoutsOf(project.id)).filter((p) => p.round === 1);
  assert.equal(payouts.filter((p) => p.status === 'PAID').length, 5);
  assert.equal(sum(payouts.filter((p) => p.status === 'PAID').map((p) => p.amount)), 1_000_000, 'each earned amount paid exactly once');
  assert.equal((await w.round(project.id, 1)).status, 'PAID');
  await assertReconciled(w, 'after the retry');
});

test('TEST 10b: a payout the provider is still processing is reported FAILED by signed webhook; and a lost response is reconciled, never retried blindly', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  await w.readyToPay(five);

  w.provider.sim.setPayoutMode('PROCESSING');
  await w.release(project.id, 2);
  const [a, b] = (await w.payoutsOf(project.id)).filter((p) => p.round === 2);
  assert.deepEqual([a.status, b.status], ['PROCESSING', 'PROCESSING']);
  const failedHook = w.provider.sim.payoutNotification({ idempotencyKey: a.idempotencyKey, status: 'FAILED', reason: 'BANK_REJECTED' });
  assert.equal((await w.engine.receiveWebhook({ providerId: 'simulated', ...failedHook })).status, 'FAILED');
  assert.equal((await w.engine.receiveWebhook({ providerId: 'simulated', ...failedHook })).status, 'DUPLICATE');
  const paidHook = w.provider.sim.payoutNotification({ idempotencyKey: b.idempotencyKey, status: 'PAID', bankReference: 'BANKREF-0001' });
  assert.equal((await w.engine.receiveWebhook({ providerId: 'simulated', ...paidHook })).status, 'PAID');
  const states = (await w.payoutsOf(project.id)).filter((p) => p.round === 2).map((p) => p.status).sort();
  assert.deepEqual(states, ['FAILED', 'PAID']);
  assert.equal(await w.workerOwed(project.id), 5_000_000 - 500_000);

  // the provider paid but the answer was lost on the way: we do not know, so we must not pay again
  w.provider.sim.setPayoutMode('AUTO');
  w.provider.sim.loseNextPayoutResponse();
  await w.release(project.id, 3);
  const [r3] = (await w.payoutsOf(project.id)).filter((p) => p.round === 3);
  assert.equal(r3.status, 'PROCESSING');
  assert.equal(r3.needsReconciliation, true);
  const reconciled = await w.engine.payouts.reconcile(w.fin1, { payoutId: r3.id });
  assert.equal(reconciled.status, 'PAID');
  assert.equal((await w.payoutsOf(project.id)).filter((p) => p.round === 3 && p.status === 'PAID').length, 1);
  await assertReconciled(w);
});

test('TEST 11: a refund is initiated after project cancellation — full refund before Round 1, second approval, exact ledger', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  await w.fund(project.id);
  await w.open(project.id);
  assert.equal(await w.custody(), 5_750_000);

  const out = await w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'We found another supplier' });
  assert.equal(out.caseCode, 'A');
  const [refund] = await w.engine.refunds.list(w.admin, { projectId: project.id });
  assert.equal(refund.amount, 5_750_000, 'the pools and the fee that was never earned');
  assert.deepEqual(refund.components, { pools: [1_000_000, 1_000_000, 3_000_000], fee: 750_000, tax: 0, feeReversal: 0 });
  assert.equal(await w.refundOwed(project.id), 5_750_000);
  assert.equal(await w.balance(ACCT.REV_FEE), 0, 'no revenue was ever recognised');

  // large refund: one admin starts it, a different one approves
  const started = await w.engine.refunds.execute(w.fin1, { refundId: refund.id });
  assert.equal(started.status, 'APPROVAL_REQUIRED');
  assert.equal((await w.engine.refunds.list(w.admin, { projectId: project.id }))[0].status, 'REFUND_PENDING');
  await rejectsWith(w.engine.approvals.decide(w.fin1, { approvalId: started.approvalId, decision: 'APPROVE' }), ERR.SAME_ACTOR);
  await w.engine.approvals.decide(w.fin2, { approvalId: started.approvalId, decision: 'APPROVE' });

  const after = (await w.engine.refunds.list(w.admin, { projectId: project.id }))[0];
  assert.equal(after.status, 'REFUNDED');
  assert.ok(after.bankReference);
  assert.equal(await w.custody(), 0);
  assert.equal(await w.refundOwed(project.id), 0);
  assert.equal((await w.engine.funding.getPayment(w.admin, refund.paymentId)).status, 'REFUNDED');
  await assertReconciled(w);
});

test('TEST 11b: a refund that fails at the provider stays owed and can be retried; the provider fee already incurred is not refunded', async () => {
  const w = await makeWorld({ providerFee: { fixed: 0, bps: 100 } });
  const project = await w.draft();
  const funded = await w.fund(project.id);
  assert.equal(funded.snapshot.processingFee, 57_500, '1% of 5,750,000, shown to the employer before paying');
  assert.equal(funded.snapshot.employerTotalPayable, 5_807_500);
  await w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'We found another supplier' });
  const [refund] = await w.engine.refunds.list(w.admin, { projectId: project.id });
  assert.equal(refund.amount, 5_750_000, 'pools + fee; the processing charge is not refundable');
  assert.equal(refund.nonRefundable.processingFee, 57_500);
  assert.equal(await w.custody(), 5_807_500 - 0);
  await w.engine.refunds.execute(w.fin1, { refundId: refund.id }).then((r) => w.engine.approvals.decide(w.fin2, { approvalId: r.approvalId, decision: 'APPROVE' }));
  assert.equal((await w.engine.refunds.list(w.admin, { projectId: project.id }))[0].status, 'REFUNDED');
  assert.equal(await w.custody(), 57_500, 'only the processing recovery remains, matching the provider fee payable');
  await assertReconciled(w);
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Revenue allocation, founder separation, policy validation, budget lock, concurrent adjustments, rounding, submission protection
// ---------------------------------------------------------------------------------------------------------------------------------
const SHARES_OF_750K = { operations: 262_500, founder: 225_000, growth: 150_000, compliance: 112_500 };

test('TEST 12: the platform fee is split 35/30/20/15 — 750,000 becomes 262,500 / 225,000 / 150,000 / 112,500', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  // nothing is allocated while worker money is still owed, and revenue is never allocated twice
  const early = await rejectsWith(w.sweep(project.id), ERR.SWEEP_NOT_READY);
  assert.ok(early.details.blockers.includes('PAYOUT_NOT_SETTLED'));
  await w.payAll(project.id, five);

  const allocation = await w.sweep(project.id);
  assert.deepEqual({ gross: allocation.gross, providerFees: allocation.providerFees, net: allocation.net, taxSetAside: allocation.taxSetAside, distributable: allocation.distributable },
    { gross: 750_000, providerFees: 0, net: 750_000, taxSetAside: 0, distributable: 750_000 });
  assert.deepEqual(allocation.shares, SHARES_OF_750K);
  assert.equal(sum(Object.values(allocation.shares)), 750_000, 'every unit of revenue lands in exactly one budget');
  assert.equal(await w.balance(ACCT.OP_OPERATIONS), 262_500);
  assert.equal(await w.balance(ACCT.OP_FOUNDER), 225_000);
  assert.equal(await w.balance(ACCT.OP_GROWTH), 150_000);
  assert.equal(await w.balance(ACCT.OP_COMPLIANCE), 112_500);
  assert.equal(await w.balance(ACCT.OP_UNALLOCATED), 0);
  assert.equal(await w.custody(), 0, 'no project money is left over and none moved to the company');
  await rejectsWith(w.sweep(project.id), ERR.FEE_ALREADY_SWEPT);
  await assertReconciled(w);
});

test('TEST 12b: provider fees are paid out of revenue first — only what is really left is divided', async () => {
  const w = await makeWorld({ providerFee: { fixed: 0, bps: 100 } });
  const { project, five } = await w.briefExample({ fundFee: 50_000 });          // quoted 57,500 (1%), the provider actually charged 50,000
  await w.payAll(project.id, five);
  const a = await w.sweep(project.id);
  assert.equal(a.gross, 750_000 + 57_500, 'the fee plus what the employer paid to cover processing');
  assert.equal(a.providerFees, 50_000);
  assert.equal(a.net, 757_500);
  assert.deepEqual(a.shares, { operations: 265_125, founder: 227_250, growth: 151_500, compliance: 113_625 });
  assert.equal(await w.custody(), 0);
  assert.equal(await w.balance(ACCT.PROVIDER_FEES_PAYABLE), 0, 'the provider is paid');
  await assertReconciled(w);
});

test('TEST 12c: a new allocation policy and a tax set-aside apply to later projects only — earlier allocations never change', async () => {
  const w = await makeWorld();
  const a = await w.briefExample();
  await w.payAll(a.project.id, a.five);
  const first = await w.sweep(a.project.id);
  assert.equal(first.policyVersion, 1);

  const v2 = await w.engine.policies.publishAllocation(w.admin, { bps: { operations: 4000, founder: 2500, growth: 2000, compliance: 1500 }, taxSetAsideBps: 1000, note: 'Accounting advised a 10% set-aside' });
  assert.equal(v2.version, 2);
  const b = await w.briefExample();
  await w.payAll(b.project.id, b.five);
  const second = await w.sweep(b.project.id);
  assert.equal(second.policyVersion, 2);
  assert.equal(second.taxSetAside, 75_000);
  assert.deepEqual(second.shares, { operations: 270_000, founder: 168_750, growth: 135_000, compliance: 101_250 });
  assert.equal(await w.balance(ACCT.OP_TAX), 75_000);

  const kept = await w.read(async (tx) => tx.require('revenue_allocations', first.id));
  assert.deepEqual(kept.shares, SHARES_OF_750K, 'the first project keeps the allocation it was swept under');
  assert.equal(kept.policyVersion, 1);
  await assertReconciled(w);
});

test('TEST 13: the founder is paid from the founder budget only — never from project money, and never by transfer', async () => {
  const w = await makeWorld();
  // 5,750,000 of employer money is in custody; the founder budget is empty, so there is nothing the founder could withdraw
  const open = await w.draft();
  await w.fund(open.id);
  assert.equal(await w.custody(), 5_750_000);
  assert.equal(await w.balance(ACCT.OP_FOUNDER), 0);
  await rejectsWith(w.engine.revenue.proposeFounderPayment(w.founder, { amount: 1, note: 'advance' }), ERR.FOUNDER_LIMIT);

  // revenue becomes available only by finishing a project and sweeping its earned fee
  const done = await w.briefExample();
  await w.payAll(done.project.id, done.five);
  await w.sweep(done.project.id);
  assert.equal(await w.balance(ACCT.OP_FOUNDER), 225_000);
  await rejectsWith(w.engine.revenue.proposeFounderPayment(w.founder, { amount: 225_001, note: 'too much' }), ERR.FOUNDER_LIMIT);

  const custodyBefore = await w.custody();
  const asked = await w.engine.revenue.proposeFounderPayment(w.founder, { amount: 200_000, note: 'March compensation' });
  assert.equal(asked.status, 'APPROVAL_REQUIRED');
  assert.equal(await w.balance(ACCT.OP_FOUNDER), 225_000, 'asking moves nothing');
  await rejectsWith(w.engine.approvals.decide(w.founder, { approvalId: asked.approvalId, decision: 'APPROVE' }), ERR.FORBIDDEN);
  await w.engine.approvals.decide(w.fin1, { approvalId: asked.approvalId, decision: 'APPROVE' });
  assert.equal(await w.balance(ACCT.OP_FOUNDER), 25_000);
  assert.equal(await w.custody(), custodyBefore, 'the payment did not touch project money');
  const position = (await w.engine.analytics.overview(w.founder, {})).founder;
  assert.deepEqual([position.accruedTotal, position.paidTotal, position.available], [225_000, 200_000, 25_000]);

  // the founder budget cannot be topped up by transfer, and the founder has no way to move worker or employer money
  await rejectsWith(w.engine.revenue.proposeBudgetTransfer(w.fin1, { from: 'operations', to: 'founder', amount: 10_000, reason: 'Top up the founder budget' }), ERR.ADJUSTMENT_INVALID);
  await rejectsWith(w.engine.revenue.proposeBudgetTransfer(w.fin1, { from: 'unallocated', to: 'founder', amount: 10_000, reason: 'Top up the founder budget' }), ERR.ADJUSTMENT_INVALID);
  await rejectsWith(w.engine.payouts.setDestination(w.founder, { bankCode: 'VCB', accountNumber: '0123456789', accountName: 'Founder' }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.payouts.release(w.founder, { projectId: open.id, round: 1 }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.refunds.execute(w.founder, { refundId: 'none' }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.revenue.sweep(w.founder, { projectId: open.id }), ERR.FORBIDDEN);
  assert.equal(await w.custody(), custodyBefore);
  await assertReconciled(w);
});

test('TEST 14: allocation percentages must add up to exactly 100% — otherwise nothing is saved', async () => {
  const w = await makeWorld();
  const count = async () => (await w.engine.policies.list(w.admin)).allocation.length;
  assert.equal(await count(), 1);
  const base = { operations: 3500, founder: 3000, growth: 2000, compliance: 1500 };
  await rejectsWith(w.engine.policies.publishAllocation(w.admin, { bps: { ...base, compliance: 1000 } }), ERR.ALLOCATION_SUM_INVALID);   // 95%
  await rejectsWith(w.engine.policies.publishAllocation(w.admin, { bps: { ...base, compliance: 2000 } }), ERR.ALLOCATION_SUM_INVALID);   // 105%
  await rejectsWith(w.engine.policies.publishAllocation(w.admin, { bps: { operations: 3500, founder: 3000, growth: 2000 } }), ERR.INVALID_INPUT);   // a budget missing
  await rejectsWith(w.engine.policies.publishAllocation(w.admin, { bps: { operations: -500, founder: 4000, growth: 3500, compliance: 3000 } }), ERR.INVALID_INPUT);
  await rejectsWith(w.engine.policies.publishAllocation(w.admin, { bps: { operations: 3500.5, founder: 2999.5, growth: 2000, compliance: 1500 } }), ERR.INVALID_INPUT);
  await rejectsWith(w.engine.policies.publishAllocation(w.admin, { bps: base, taxSetAsideBps: 6000 }), ERR.INVALID_INPUT);
  assert.equal(await count(), 1, 'nothing was saved');
  assert.equal((await w.engine.policies.list(w.admin)).allocation[0].bps.founder, 3000);

  // only an administrator can publish, and a policy cannot be dated in the past
  await rejectsWith(w.engine.policies.publishAllocation(w.fin1, { bps: base }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.policies.publishAllocation(w.admin, { bps: base, effectiveFrom: '2020-01-01T00:00:00.000Z' }), ERR.POLICY_INVALID);
  assert.equal(await count(), 1);

  const ok = await w.engine.policies.publishAllocation(w.admin, { bps: { operations: 3000, founder: 3000, growth: 2500, compliance: 1500 }, note: 'More growth budget' });
  assert.equal(ok.version, 2);
  assert.equal(await count(), 2);
  assert.equal((await w.engine.policies.list(w.admin)).allocation[1].bps.operations, 3500, 'version 1 is kept as it was');
  await assertReconciled(w);
});

test('TEST 15: once a project is funded, its talent budget and payout split are locked — a different amount means a new project', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  // before payment the budget is an ordinary edit, and every edit produces a fresh quote
  const raised = await w.engine.projects.changeBudget(w.employer, { projectId: project.id, talentBudget: 6_000_000 });
  assert.equal(raised.talentBudget, 6_000_000);
  const quoted = await w.engine.funding.submit(w.employer, { projectId: project.id, providerId: 'simulated', confirmations: (await import('./world.js')).confirmations });
  assert.equal(quoted.payment.amount, 6_900_000);
  const back = await w.engine.projects.changeBudget(w.employer, { projectId: project.id, talentBudget: 5_000_000 });
  assert.equal(back.status, 'DRAFT', 'editing a quoted project cancels the quote');
  assert.equal((await w.engine.funding.getPayment(w.admin, quoted.payment.id)).status, 'FAILED');
  // money that arrives for the cancelled quote is not booked
  const late = await w.engine.receiveWebhook({ providerId: 'simulated', ...w.provider.sim.transferReceived({ reference: quoted.payment.reference, amount: quoted.payment.amount }) });
  assert.equal(late.type, 'LATE_PAYMENT');
  assert.equal(await w.custody(), 0);

  const funded = await w.fund(project.id);
  assert.equal(funded.project.status, 'FUNDED');
  assert.equal(funded.snapshot.employerTotalPayable, 5_750_000);
  await rejectsWith(w.engine.projects.changeBudget(w.employer, { projectId: project.id, talentBudget: 7_000_000 }), ERR.BUDGET_LOCKED);
  await rejectsWith(w.engine.projects.update(w.employer, { projectId: project.id, patch: { payoutConfig: { roundBps: [3000, 3000, 4000] } } }), ERR.BUDGET_LOCKED);
  await rejectsWith(w.engine.projects.update(w.employer, { projectId: project.id, patch: { title: 'Another title' } }), ERR.PROJECT_LOCKED);
  await rejectsWith(w.engine.projects.changeBudget(w.employer2, { projectId: project.id, talentBudget: 1_000_000 }), ERR.FORBIDDEN);
  // nobody can edit the frozen price either: the store refuses to change a stored snapshot
  await rejectsWith(w.store.tx(async (tx) => tx.update('snapshots', funded.snapshot.id, { talentBudget: 1 })), ERR.IMMUTABLE);

  // a later fee change does not reach back into the funded project
  await w.engine.policies.publishFee(w.admin, { kind: 'DEFAULT', rateBps: 2000, label: 'New standard rate', note: 'Pricing review' });
  const next = await w.draft();
  const nextQuote = await w.engine.previewQuote({ talentBudget: next.talentBudget });
  assert.equal(nextQuote.quote.platformFeeAmount, 1_000_000, 'new projects are quoted at 20%');
  const unchanged = await w.read(async (tx) => tx.require('snapshots', funded.snapshot.id));
  assert.equal(unchanged.platformFeeAmount, 750_000);
  assert.equal(unchanged.feeRateBps, 1500);
  assert.equal(await w.custody(), 5_750_000);
  await assertReconciled(w);
});

test('TEST 16: two administrators change the same budget at the same moment — one succeeds, no balance goes negative, nothing is changed silently', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  await w.payAll(project.id, five);
  const swept = await w.sweep(project.id);
  assert.equal(await w.balance(ACCT.OP_OPERATIONS), 262_500);

  const propose = (by, to, amount, reason) => w.engine.revenue.proposeBudgetTransfer(by, { from: 'operations', to, amount, reason });
  const one = await propose(w.fin1, 'growth', 200_000, 'Move unused operating budget to growth');
  const two = await propose(w.fin2, 'compliance', 200_000, 'Top up the compliance reserve');
  assert.equal(one.status, 'APPROVAL_REQUIRED');
  assert.equal(await w.balance(ACCT.OP_OPERATIONS), 262_500, 'a request moves nothing');
  await rejectsWith(w.engine.approvals.decide(w.fin1, { approvalId: one.approvalId, decision: 'APPROVE' }), ERR.SAME_ACTOR);

  // each request was fine on its own; together they need 400,000 from a budget holding 262,500
  const results = await Promise.allSettled([
    w.engine.approvals.decide(w.admin, { approvalId: one.approvalId, decision: 'APPROVE' }),
    w.engine.approvals.decide(w.admin2, { approvalId: two.approvalId, decision: 'APPROVE' }),
  ]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  const lost = results.find((r) => r.status === 'rejected').reason;
  assert.equal(lost.code, ERR.NEGATIVE_BALANCE);
  assert.equal(await w.balance(ACCT.OP_OPERATIONS), 62_500, 'exactly one transfer was applied and the budget is not overdrawn');
  const pending = await w.engine.approvals.list(w.admin, { status: 'PENDING' });
  assert.equal(pending.length, 1, 'the one that could not run is still waiting, not half-applied');
  await w.engine.approvals.decide(w.admin, { approvalId: pending[0].id, decision: 'REJECT', reason: 'The budget no longer holds that much' });
  assert.equal((await w.engine.approvals.list(w.admin, { status: 'REJECTED' })).length, 1);

  // the same request approved twice at once runs once
  const three = await propose(w.fin1, 'growth', 50_000, 'Small correction to the growth budget');
  const both = await Promise.allSettled([
    w.engine.approvals.decide(w.admin, { approvalId: three.approvalId, decision: 'APPROVE' }),
    w.engine.approvals.decide(w.admin2, { approvalId: three.approvalId, decision: 'APPROVE' }),
  ]);
  assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(both.find((r) => r.status === 'rejected').reason.code, ERR.APPROVAL_CLOSED);
  assert.equal(await w.balance(ACCT.OP_OPERATIONS), 12_500);

  // history is not rewritable: the sweep result, a worker allocation and the ledger are all fixed once written
  await rejectsWith(w.store.tx(async (tx) => tx.update('revenue_allocations', swept.id, { shares: { operations: 1, founder: 1, growth: 1, compliance: 1 } })), ERR.IMMUTABLE);
  const [alloc] = await w.allocations(project.id);
  await rejectsWith(w.store.tx(async (tx) => tx.update('allocations', alloc.id, { amount: alloc.amount + 1 })), ERR.IMMUTABLE);
  await assertReconciled(w);
  // and a change made behind the engine's back is detected
  w.store.__tamper('allocations', alloc.id, { amount: alloc.amount + 1 });
  const bad = await w.engine.analytics.checkInvariants(w.auditor);
  assert.equal(bad.ok, false);
});

test('TEST 17: rounding never makes a payout disappear — pools and splits always add up to the exact budget', async () => {
  // a budget that does not divide evenly: the last pool takes the odd unit
  const w = await makeWorld();
  const { project, five, done } = await w.briefExample({ talentBudget: 5_000_001 });
  assert.equal(done.status ?? 'COMPLETED', 'COMPLETED');
  const snap = await w.read(async (tx) => tx.require('snapshots', (tx.require('projects', project.id)).snapshotId));
  assert.deepEqual(snap.pools, [1_000_000, 1_000_000, 3_000_001]);
  assert.equal(snap.platformFeeAmount, 750_000, '15% of 5,000,001 is 750,000.15, rounded half up');
  assert.equal(snap.employerTotalPayable, 5_750_001);
  const earned = await w.earned(project.id);
  assert.equal(sum(Object.values(earned).flatMap((r) => Object.values(r))), 5_000_001, 'every unit of the budget was earned by somebody');
  assert.equal(earned.wrk_1[3], 3_000_001);
  await w.payAll(project.id, five);
  await w.sweep(project.id);
  assert.equal(await w.custody(), 0);
  await assertReconciled(w);

  // three valid submissions in a pool that does not divide by three, and a fee that lands exactly on .5
  const odd = await makeWorld();
  const o = await odd.briefExample({ talentBudget: 100_010 });
  const oSnap = await odd.read(async (tx) => tx.require('snapshots', (tx.require('projects', o.project.id)).snapshotId));
  assert.deepEqual(oSnap.pools, [20_002, 20_002, 60_006]);
  assert.equal(oSnap.platformFeeAmount, 15_002, '15,001.5 rounds half up to 15,002');
  const r1 = (await odd.allocations(o.project.id)).filter((a) => a.round === 1).map((a) => a.amount);
  assert.equal(sum(r1), 20_002);
  assert.ok(Math.max(...r1) - Math.min(...r1) <= 1, 'equal shares differ by at most one unit');
  await odd.payAll(o.project.id, o.five);
  const split = await odd.sweep(o.project.id);
  assert.equal(sum(Object.values(split.shares)), 15_002);
  assert.deepEqual(split.shares, { operations: 5_250, founder: 4_500, growth: 3_000, compliance: 2_252 }, 'the leftover units go to the compliance reserve, not into thin air');
  await assertReconciled(odd);

  // the pure functions, over many budgets and participant counts
  const quote = async (talentBudget) => (await w.engine.previewQuote({ talentBudget })).quote;
  for (const b of [100_000, 100_001, 100_002, 123_457, 999_999, 1_234_567, 5_000_003, 98_765_432]) {
    const q = await quote(b);
    assert.equal(sum(q.pools), b, `pools of ${b}`);
    assert.equal(q.employerTotalPayable, b + q.platformFeeAmount + q.processingFee + q.taxAmount, `total of ${b}`);
    assert.ok(Number.isInteger(q.platformFeeAmount) && q.platformFeeAmount >= 0);
  }
});

test('TEST 18: a rejected or non-winning submission can never be used commercially — only the paid final deliverable can', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await roundOneRunning(w);
  const { subs } = await w.playRound(project.id, 1, list, { validOf: (worker) => worker.id !== 'wrk_5' });   // wrk_5's work is rejected
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  const rejected = subs[4];
  const eliminated = subs[2];                                    // valid, paid, but not shortlisted: its owner keeps the rights
  for (const s of [rejected, eliminated]) {
    const err = await rejectsWith(w.engine.rights.recordCommercialUse(w.employer, { submissionId: s.id, purpose: 'Use on the live website' }), ERR.RIGHTS_VIOLATION);
    assert.equal(err.details.submissionId, s.id);
  }
  const violations = await w.engine.rights.listViolations(w.admin);
  assert.deepEqual(violations.map((v) => v.submissionId).sort(), [rejected.id, eliminated.id].sort());
  const flags = await w.read(async (tx) => tx.list('fraud_flags', (f) => f.type === 'UNLICENSED_COMMERCIAL_USE'));
  assert.equal(flags.length, 2);
  assert.ok(flags.every((f) => f.severity === 'HIGH' && f.status === 'OPEN' && f.employerId === 'emp_1'));
  assert.ok(flags.every((f) => f.workerId === null), 'the flag is about the employer; it never holds a worker’s payout');
  assert.equal((await w.engine.rights.listLicenses(w.admin, { projectId: project.id })).length, 0);

  // Round 2 work and the winner's own earlier work are review-only too
  const r2 = await w.playRound(project.id, 2, list.slice(0, 2));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  await rejectsWith(w.engine.rights.recordCommercialUse(w.employer, { submissionId: r2.subs[1].id }), ERR.RIGHTS_VIOLATION);
  await rejectsWith(w.engine.rights.recordCommercialUse(w.employer, { submissionId: r2.subs[0].id }), ERR.RIGHTS_VIOLATION);

  // the final deliverable: accepted is not enough — the winner must have been paid
  const delivery = await w.submit(list[0], project.id, 3);
  await w.evaluate(delivery.id);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 3 });
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'COMPLETED');
  await rejectsWith(w.engine.rights.recordCommercialUse(w.employer, { submissionId: delivery.id }), ERR.RIGHTS_VIOLATION);
  await w.readyToPay(list);
  await w.release(project.id, 3);
  const used = await w.engine.rights.recordCommercialUse(w.employer, { submissionId: delivery.id, purpose: 'Launch of the coffee shop site' });
  assert.equal(used.allowed, true);
  assert.equal(used.license.basis, 'FINAL_DELIVERY_PAID');
  assert.equal(used.license.model, 'ASSIGNMENT_AFTER_FULL_PAYMENT');
  await rejectsWith(w.engine.rights.recordCommercialUse(w.employer2, { submissionId: delivery.id }), ERR.FORBIDDEN);

  // buying a runner-up's design is a separate agreement: the worker's consent, references, and a second administrator
  await rejectsWith(w.engine.rights.proposeManualLicense(w.admin, { submissionId: r2.subs[1].id, model: 'LICENSE', workerConsent: false, agreementRef: 'AGR-1001', compensationRef: 'PAY-2001' }), ERR.RIGHTS_VIOLATION);
  await rejectsWith(w.engine.rights.proposeManualLicense(w.admin, { submissionId: r2.subs[1].id, model: 'LICENSE', workerConsent: true, agreementRef: '', compensationRef: 'PAY-2001' }), ERR.INVALID_INPUT);
  const proposed = await w.engine.rights.proposeManualLicense(w.admin, { submissionId: r2.subs[1].id, model: 'LICENSE', workerConsent: true, agreementRef: 'AGR-1001', compensationRef: 'PAY-2001' });
  await rejectsWith(w.engine.rights.recordCommercialUse(w.employer, { submissionId: r2.subs[1].id }), ERR.RIGHTS_VIOLATION);
  await rejectsWith(w.engine.approvals.decide(w.admin, { approvalId: proposed.approvalId, decision: 'APPROVE' }), ERR.SAME_ACTOR);
  await w.engine.approvals.decide(w.admin2, { approvalId: proposed.approvalId, decision: 'APPROVE' });
  const licensed = await w.engine.rights.recordCommercialUse(w.employer, { submissionId: r2.subs[1].id, purpose: 'Bought the runner-up design' });
  assert.equal(licensed.license.basis, 'EXPLICIT_AGREEMENT');
  assert.equal((await w.engine.rights.listViolations(w.admin)).length, 6, 'every refused attempt stays on record: two in Round 1, two in Round 2, the unpaid delivery and the unlicensed runner-up');
  await assertReconciled(w);
});
