// The life of a project beyond the headline cases: applications, revisions, rejections, disputes, cancellations and failed deliveries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReconciled, makeWorld, rejectsWith } from './world.js';
import { ACCT, ERR } from '../constants.js';

const sum = (list) => list.reduce((a, b) => a + b, 0);
const REASON = 'The submission meets every published criterion; the rejection was a mistake.';

async function running(w, { count = 5, overrides = {}, talentBudget = 5_000_000 } = {}) {
  const project = await w.draft({ talentBudget, ...overrides });
  await w.fund(project.id);
  await w.open(project.id);
  const list = w.workers.slice(0, count);
  const parts = await w.applyAndAccept(project.id, list);
  await w.start(project.id);
  return { project, list, parts };
}

test('applying is free, limited, honest — and only the first five accepted people compete', async () => {
  const w = await makeWorld();
  const project = await w.draft({ applicationCapacity: 6 });
  await rejectsWith(w.engine.participation.apply(w.workers[0], { projectId: project.id, acceptTerms: true }), ERR.ROUND_NOT_OPEN);   // not open yet
  await w.fund(project.id);
  await w.open(project.id);
  const entries = await w.read(async (tx) => tx.count('ledger_entries'));

  await rejectsWith(w.engine.participation.apply(w.workers[0], { projectId: project.id, acceptTerms: false }), ERR.TERMS_NOT_ACCEPTED);
  const applied = [];
  for (const worker of w.workers.slice(0, 6)) applied.push(await w.engine.participation.apply(worker, { projectId: project.id, acceptTerms: true }));
  assert.equal(await w.read(async (tx) => tx.count('ledger_entries')), entries, 'a worker is never charged to apply: no ledger entry exists for an application');
  assert.match(applied[0].termsHash, /^[0-9a-f]{64}$/, 'the terms the worker agreed to are fingerprinted');
  await rejectsWith(w.engine.participation.apply(w.workers[0], { projectId: project.id, acceptTerms: true }), ERR.ALREADY_APPLIED);
  await rejectsWith(w.engine.participation.apply(w.workers[6], { projectId: project.id, acceptTerms: true }), ERR.FULL_CAPACITY);
  await rejectsWith(w.engine.participation.apply({ ...w.workers[6], level: 'beginner', id: w.employer.id, role: 'worker' }, { projectId: project.id, acceptTerms: true }), ERR.FORBIDDEN);

  for (const p of applied.slice(0, 5)) await w.engine.participation.accept(w.employer, { participantId: p.id });
  await rejectsWith(w.engine.participation.accept(w.employer, { participantId: applied[5].id }), ERR.FULL_CAPACITY);
  await rejectsWith(w.engine.participation.accept(w.employer2, { participantId: applied[5].id }), ERR.FORBIDDEN);
  await w.start(project.id);
  const sixth = await w.participantOf(project.id, w.workers[5]);
  assert.equal(sixth.status, 'DECLINED');
  assert.equal(sixth.statusReason, 'NOT_SELECTED_FOR_ROUND_1');
  await rejectsWith(w.engine.rounds.submit(w.workers[5], { projectId: project.id, round: 1, files: w.files('x') }), ERR.NOT_ELIGIBLE);
  await rejectsWith(w.engine.participation.accept(w.employer, { participantId: applied[5].id }), ERR.ROUND_NOT_OPEN);
  await assertReconciled(w);
});

test('a worker below the required level cannot apply', async () => {
  const w = await makeWorld();
  const project = await w.draft({ eligibility: { requiredLevel: 'intermediate' } });
  await w.fund(project.id);
  await w.open(project.id);
  await rejectsWith(w.engine.participation.apply(w.workers[0], { projectId: project.id, acceptTerms: true }), ERR.NOT_ELIGIBLE);
  const ok = await w.engine.participation.apply({ ...w.workers[1], level: 'intermediate' }, { projectId: project.id, acceptTerms: true });
  assert.equal(ok.status, 'APPLIED');
});

test('submissions are checked: files, size, fingerprints, deadlines and who may submit', async () => {
  const w = await makeWorld();
  const { project, list } = await running(w, { count: 3 });
  const send = (worker, files, round = 1) => w.engine.rounds.submit(worker, { projectId: project.id, round, files, notes: 'n' });
  await rejectsWith(send(list[0], []), ERR.FILES_INVALID);
  await rejectsWith(send(list[0], [{ name: '../escape.zip', size: 10, content: 'x' }]), ERR.FILES_INVALID);
  await rejectsWith(send(list[0], [{ name: 'a.zip', size: -1, content: 'x' }]), ERR.FILES_INVALID);
  await rejectsWith(send(list[0], [{ name: 'a.zip', size: 600 * 1024 * 1024, content: 'x' }]), ERR.FILES_INVALID);
  await rejectsWith(send(list[0], [{ name: 'a.zip', size: 10, sha256: 'not-a-hash' }]), ERR.FILES_INVALID);
  await rejectsWith(send(w.workers[4], w.files('outsider')), ERR.NOT_PARTICIPANT);
  await rejectsWith(send(list[0], w.files('early'), 2), ERR.NOT_ELIGIBLE);
  const ok = await send(list[0], w.files('good'));
  assert.match(ok.contentHash, /^[0-9a-f]{64}$/);
  assert.match(ok.files[0].sha256, /^[0-9a-f]{64}$/, 'every file is fingerprinted');
  w.day(6);   // Round 1 lasts five days
  await rejectsWith(send(list[1], w.files('late')), ERR.DEADLINE_PASSED);
  await assertReconciled(w);
});

test('a revision request gives one more chance: version 2 replaces version 1, and a second request is refused', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await running(w, { count: 3 });
  const subs = [];
  for (const worker of list) subs.push(await w.submit(worker, project.id, 1));
  await w.engine.rounds.close(w.employer, { projectId: project.id, round: 1 });
  await w.evaluate(subs[0].id);
  const asked = await w.evaluate(subs[1].id, { valid: false, revision: true, note: 'The footer section of the wireframe is missing' });
  assert.equal(asked.result, 'REVISION');
  await w.evaluate(subs[2].id);
  assert.equal((await w.submissionOf(project.id, list[1], 1)).status, 'REVISION_REQUESTED');
  await rejectsWith(w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id] }), ERR.PENDING_REVIEWS);

  const v2 = await w.engine.rounds.submit(list[1], { projectId: project.id, round: 1, files: w.files('wrk2-v2'), notes: 'Footer added' });
  assert.equal(v2.version, 2);
  assert.notEqual(v2.contentHash, subs[1].contentHash);
  assert.equal(v2.previousId, subs[1].id);
  const history = await w.read(async (tx) => tx.list('submissions', (s) => s.participantId === subs[1].participantId).sort((a, b) => a.version - b.version).map((s) => [s.version, s.status]));
  assert.deepEqual(history, [[1, 'SUPERSEDED'], [2, 'SUBMITTED']], 'version 1 is kept, marked as replaced');
  await rejectsWith(w.engine.rounds.submit(list[1], { projectId: project.id, round: 1, files: w.files('wrk2-v3') }), ERR.ROUND_NOT_OPEN);   // already resubmitted and awaiting review
  await rejectsWith(w.evaluate(v2.id, { valid: false, revision: true }), ERR.REVISION_LIMIT);
  await w.evaluate(v2.id);   // the revision fixed it
  const done = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id] });
  assert.equal(done.allocated, true);
  assert.deepEqual((await w.allocations(project.id)).map((a) => a.amount), [333_334, 333_333, 333_333]);
  await assertReconciled(w);
});

test('a revision that is never delivered counts as rejected, with the reasons already written down', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await running(w, { count: 3 });
  const subs = [];
  for (const worker of list) subs.push(await w.submit(worker, project.id, 1));
  await w.engine.rounds.close(w.employer, { projectId: project.id, round: 1 });
  await w.evaluate(subs[0].id);
  await w.evaluate(subs[1].id, { valid: false, revision: true, note: 'The footer section of the wireframe is missing' });
  await w.evaluate(subs[2].id);
  w.day(4);                                            // the cure period (3 days) has passed
  await rejectsWith(w.engine.rounds.submit(list[1], { projectId: project.id, round: 1, files: w.files('too-late') }), ERR.ROUND_NOT_OPEN);
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id] });
  assert.equal(out.allocated, false, 'someone was rejected, so the split waits for the dispute window');
  const evaluations = await w.read(async (tx) => tx.list('evaluations', (e) => e.basis === 'REVISION_EXPIRED'));
  assert.equal(evaluations.length, 1);
  assert.equal(evaluations[0].criteria[0].met, false);
  assert.match(evaluations[0].criteria[0].note, /footer/);
  w.day(8);
  await w.engine.runScheduled();
  assert.deepEqual((await w.allocations(project.id)).map((a) => a.amount), [500_000, 500_000]);
  await assertReconciled(w);
});

test('an evaluator must say why a criterion was not met, and only the project’s own evaluator may decide', async () => {
  const w = await makeWorld();
  const { project, list } = await running(w, { count: 3 });
  const sub = await w.submit(list[0], project.id, 1);
  await w.submit(list[1], project.id, 1);
  await w.submit(list[2], project.id, 1);
  await w.engine.rounds.close(w.employer, { projectId: project.id, round: 1 });
  const rnd = await w.round(project.id, 1);
  await rejectsWith(w.engine.rounds.evaluate(w.employer, { submissionId: sub.id, criteria: rnd.requirements.map((r) => ({ id: r.id, met: false, note: 'no' })) }), ERR.OBJECTIVE_REASON_REQUIRED);
  await rejectsWith(w.engine.rounds.evaluate(w.employer, { submissionId: sub.id, criteria: [] }), ERR.INVALID_INPUT);
  await rejectsWith(w.engine.rounds.evaluate(w.employer2, { submissionId: sub.id, criteria: rnd.requirements.map((r) => ({ id: r.id, met: true })) }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.rounds.evaluate(list[0], { submissionId: sub.id, criteria: rnd.requirements.map((r) => ({ id: r.id, met: true })) }), ERR.FORBIDDEN);
  const evaluation = await w.evaluate(sub.id);
  assert.equal(evaluation.submissionHash, sub.contentHash, 'the verdict is tied to the exact version that was judged');
  await rejectsWith(w.evaluate(sub.id), ERR.INVALID_TRANSITION);
});

test('selection rules: at most two advance, only valid work can be chosen, and the choice is required', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await running(w);
  await w.playRound(project.id, 1, list, { validOf: (x) => x.id !== 'wrk_5' });
  await rejectsWith(w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [] }), ERR.SELECTION_REQUIRED);
  await rejectsWith(w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id, parts[2].id] }), ERR.TOO_MANY_ADVANCING);
  await rejectsWith(w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[4].id] }), ERR.NOT_ELIGIBLE);
  await rejectsWith(w.engine.rounds.finalize(w.employer2, { projectId: project.id, round: 1, advance: [parts[0].id] }), ERR.FORBIDDEN);
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id] });
  assert.deepEqual(out.selected, [parts[0].id]);
  const second = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id] }).catch((e) => e);
  assert.equal(second.code, ERR.INVALID_TRANSITION, 'a round is decided once');
  // one finalist: the whole Round 2 pool is theirs
  const r2 = await w.playRound(project.id, 2, [list[0]]);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  assert.equal((await w.allocations(project.id)).find((a) => a.round === 2).amount, 1_000_000);
  assert.equal(r2.evaluations.length, 1);
  await assertReconciled(w);
});

test('a participant who withdraws before submitting is simply not counted, and the pool is split among the rest', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await running(w);
  await w.engine.rounds.withdraw(list[4], { projectId: project.id });
  assert.equal((await w.participantOf(project.id, list[4])).status, 'WITHDRAWN');
  await w.playRound(project.id, 1, list.slice(0, 4));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  assert.deepEqual((await w.allocations(project.id)).map((a) => a.amount), [250_000, 250_000, 250_000, 250_000]);
  await rejectsWith(w.engine.rounds.withdraw(list[3], { projectId: project.id }), ERR.INVALID_TRANSITION);   // eliminated: nothing to withdraw from
  await w.engine.rounds.withdraw(list[1], { projectId: project.id });                                         // a finalist who has not started Round 2 may leave
  assert.equal((await w.participantOf(project.id, list[1])).status, 'WITHDRAWN');
  assert.equal((await w.allocations(project.id)).find((a) => a.workerId === 'wrk_2').amount, 250_000, 'earned Round 1 money is not lost by leaving');
  await assertReconciled(w);
});

test('when nobody delivers valid work, nothing is earned — the pools go back to the employer, never into revenue', async () => {
  const w = await makeWorld();
  const { project, list } = await running(w, { count: 3 });
  await w.playRound(project.id, 1, list, { validOf: () => false });
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1 });
  assert.equal(out.status, 'NO_VALID');
  assert.equal((await w.allocations(project.id)).length, 0);
  assert.equal(await w.poolBalance(project.id, 1), 1_000_000, 'still held: the workers may dispute until the window closes');
  assert.equal(await w.balance(ACCT.REV_FEE), 750_000, 'the fee was earned when Round 1 started; the pools are not revenue');
  w.day(8);
  await w.engine.runScheduled();
  const refunds = await w.engine.refunds.list(w.admin, { projectId: project.id });
  assert.equal(sum(refunds.map((r) => r.amount)), 5_000_000, 'every pool returns to the employer');
  assert.equal(await w.balance(ACCT.REV_FEE), 750_000);
  assert.equal(await w.refundOwed(project.id), 5_000_000);
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'CANCELLED');
  for (const r of refunds) {
    const started = await w.engine.refunds.execute(w.fin1, { refundId: r.id });
    if (started.status === 'APPROVAL_REQUIRED') await w.engine.approvals.decide(w.fin2, { approvalId: started.approvalId, decision: 'APPROVE' });
  }
  assert.equal(await w.custody(), 750_000);
  await w.sweep(project.id);
  assert.equal(await w.custody(), 0);
  await assertReconciled(w);
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('a dispute freezes the money, keeps every record, and an overturned rejection is paid without closing the project', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await running(w);
  const { subs } = await w.playRound(project.id, 1, list, { validOf: (x) => x.id !== 'wrk_5' });
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  assert.equal(await w.poolBalance(project.id, 1), 1_000_000, 'someone was rejected: the split waits');

  await rejectsWith(w.engine.disputes.open(list[4], { projectId: project.id, round: 1, type: 'REJECTED_SUBMISSION', reason: 'too short' }), ERR.INVALID_INPUT);
  await rejectsWith(w.engine.disputes.open(w.workers[6], { projectId: project.id, round: 1, type: 'REJECTED_SUBMISSION', reason: REASON }), ERR.FORBIDDEN);
  const dispute = await w.engine.disputes.open(list[4], { projectId: project.id, round: 1, type: 'REJECTED_SUBMISSION', reason: REASON, evidence: [{ text: 'See the delivered wireframe, page 2.' }] });
  assert.equal(await w.poolBalance(project.id, 1), 0);
  assert.equal(await w.balance(`liability:dispute_hold:${project.id}`), 1_000_000, 'frozen, not paid and not refunded');
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'UNDER_DISPUTE');
  await rejectsWith(w.engine.disputes.open(list[1], { projectId: project.id, round: 1, type: 'OTHER', reason: REASON }), ERR.DISPUTE_OPEN);
  w.day(8);                                                  // the dispute window ends while the dispute is open
  await w.engine.runScheduled();
  assert.equal((await w.allocations(project.id)).length, 0, 'nothing is paid out from a disputed round');
  await assertReconciled(w, 'while disputed');

  await w.engine.disputes.addEvidence(w.employer, { disputeId: dispute.id, text: 'The wireframe has no footer, which criterion 1 requires.' });
  await w.engine.disputes.addMessage(list[4], { disputeId: dispute.id, text: 'The footer is on page 3 of the file.' });
  await rejectsWith(w.engine.disputes.addMessage(w.workers[6], { disputeId: dispute.id, text: 'Hello' }), ERR.FORBIDDEN);
  const open = await w.engine.disputes.get(w.admin, dispute.id);
  assert.deepEqual(Object.keys(open).filter((k) => ['parties', 'evidence', 'messages', 'submissionVersions', 'criteria', 'evaluations'].includes(k)).sort(),
    ['criteria', 'evaluations', 'evidence', 'messages', 'parties', 'submissionVersions']);
  assert.equal(open.evidence.length, 2);
  assert.ok(open.evidence.every((e) => /^[0-9a-f]{64}$/.test(e.hash)), 'each piece of evidence is fingerprinted when it is added');
  assert.equal(open.submissionVersions.find((v) => v.submissionId === subs[4].id).status, 'INVALID');

  await rejectsWith(w.engine.disputes.resolve(w.employer, { disputeId: dispute.id, decision: 'DISMISS', reason: REASON }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.disputes.resolve(w.admin, { disputeId: dispute.id, decision: 'REINSTATE', reason: 'short' }), ERR.INVALID_INPUT);
  const proposed = await w.engine.disputes.resolve(w.admin, { disputeId: dispute.id, decision: 'REINSTATE', reason: 'The footer is present on page 3, so the first criterion is met.', submissionIds: [subs[4].id] });
  assert.equal(proposed.status, 'APPROVAL_REQUIRED', 'money will move: a second administrator must agree');
  assert.equal((await w.engine.disputes.get(w.admin, dispute.id)).status, 'OPEN');
  await rejectsWith(w.engine.approvals.decide(w.admin, { approvalId: proposed.approvalId, decision: 'APPROVE' }), ERR.SAME_ACTOR);
  await w.engine.approvals.decide(w.admin2, { approvalId: proposed.approvalId, decision: 'APPROVE' });

  const resolved = await w.engine.disputes.get(w.admin, dispute.id);
  assert.equal(resolved.status, 'RESOLVED');
  assert.equal(resolved.decision.decision, 'REINSTATE');
  assert.deepEqual(resolved.financial.awards, ['ROUND_ALLOCATED']);
  assert.deepEqual((await w.allocations(project.id)).map((a) => a.amount), [200_000, 200_000, 200_000, 200_000, 200_000], 'five valid submissions share the pool');
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'IN_PROGRESS', 'the project carries on into Round 2');
  assert.equal(await w.engine.refunds.list(w.admin, { projectId: project.id }).then((r) => r.length), 0, 'nothing was refunded');
  const evaluation = await w.read(async (tx) => tx.list('evaluations', (e) => e.basis === 'DISPUTE_OVERRIDE'));
  assert.equal(evaluation.length, 1, 'the administrator’s verdict is a new record; the employer’s original one is untouched');
  assert.equal(evaluation[0].workerId, 'wrk_5');
  await assertReconciled(w);
});

test('a dismissed dispute changes nothing: the equal split happens as it would have', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await running(w);
  await w.playRound(project.id, 1, list, { validOf: (x) => x.id !== 'wrk_5' });
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  const dispute = await w.engine.disputes.open(list[4], { projectId: project.id, round: 1, type: 'REJECTED_SUBMISSION', reason: REASON });
  const out = await w.engine.disputes.resolve(w.admin, { disputeId: dispute.id, decision: 'DISMISS', reason: 'The footer required by criterion 1 is not in the delivered file.' });
  assert.equal(out.status, 'RESOLVED', 'a dismissal moves no money, so one administrator is enough');
  assert.equal(await w.poolBalance(project.id, 1), 1_000_000);
  w.day(8);
  await w.engine.runScheduled();
  assert.deepEqual((await w.allocations(project.id)).map((a) => a.amount), [250_000, 250_000, 250_000, 250_000]);
  // the window has closed: a late dispute is refused
  await rejectsWith(w.engine.disputes.open(list[4], { projectId: project.id, round: 1, type: 'REJECTED_SUBMISSION', reason: REASON }), ERR.DISPUTE_WINDOW_CLOSED);
  await assertReconciled(w);
});

test('a split decision pays exactly what the administrator awards and returns the rest — never more than the pool holds', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await running(w, { count: 3 });
  await w.playRound(project.id, 1, list, { validOf: (x) => x.id === 'wrk_1' });
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id] });
  const dispute = await w.engine.disputes.open(list[1], { projectId: project.id, round: 1, type: 'REJECTED_SUBMISSION', reason: REASON });
  const bad = await w.engine.disputes.resolve(w.admin, { disputeId: dispute.id, decision: 'SPLIT', reason: 'Partial work delivered by both parties, so the pool is shared.', awards: [{ participantId: parts[0].id, amount: 900_000 }, { participantId: parts[1].id, amount: 200_000 }] });
  await rejectsWith(w.engine.approvals.decide(w.admin2, { approvalId: bad.approvalId, decision: 'APPROVE' }), ERR.PAYOUT_EXCEEDS_POOL);
  assert.equal(await w.balance(`liability:dispute_hold:${project.id}`), 1_000_000, 'the failed approval changed nothing');
  await w.engine.approvals.decide(w.admin2, { approvalId: bad.approvalId, decision: 'REJECT', reason: 'The awards exceed the pool' });
  const ok = await w.engine.disputes.resolve(w.admin, { disputeId: dispute.id, decision: 'SPLIT', reason: 'Partial work delivered by both parties, so the pool is shared.', awards: [{ participantId: parts[0].id, amount: 600_000 }, { participantId: parts[1].id, amount: 300_000 }] });
  await w.engine.approvals.decide(w.admin2, { approvalId: ok.approvalId, decision: 'APPROVE' });
  assert.deepEqual((await w.allocations(project.id)).map((a) => [a.workerId, a.amount, a.kind]), [['wrk_1', 600_000, 'DISPUTE_AWARD'], ['wrk_2', 300_000, 'DISPUTE_AWARD']]);
  assert.equal(await w.refundOwed(project.id), 100_000 + 1_000_000 + 3_000_000, 'the unawarded part of the pool and the later pools are refunded, not kept');
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'CANCELLED', 'a split settles the round and closes the project');
  await assertReconciled(w);
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('cancelling a draft or an unpaid quote costs nothing and moves no money', async () => {
  const w = await makeWorld();
  const draft = await w.draft();
  assert.equal((await w.engine.cancellation.cancel(w.employer, { projectId: draft.id, reason: 'Changed my mind about this' })).caseCode, 'A');
  assert.equal((await w.engine.projects.get(w.admin, draft.id)).status, 'CANCELLED');
  const quoted = await w.draft();
  const sub = await w.engine.funding.submit(w.employer, { projectId: quoted.id, providerId: 'simulated', confirmations: (await import('./world.js')).confirmations });
  await w.engine.cancellation.cancel(w.employer, { projectId: quoted.id, reason: 'Changed my mind about this' });
  assert.equal((await w.engine.funding.getPayment(w.admin, sub.payment.id)).status, 'FAILED');
  assert.equal(await w.custody(), 0);
  await rejectsWith(w.engine.cancellation.cancel(w.employer, { projectId: quoted.id, reason: 'Changed my mind again' }), ERR.INVALID_TRANSITION);
  await rejectsWith(w.engine.cancellation.cancel(w.employer, { projectId: (await w.draft()).id, reason: 'short' }), ERR.INVALID_INPUT);
  await rejectsWith(w.engine.cancellation.cancel(w.employer2, { projectId: (await w.draft()).id, reason: 'This is not my project' }), ERR.FORBIDDEN);
  await assertReconciled(w);
});

test('cancelling during the final delivery is not unilateral: it becomes a dispute and everything stays held', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await running(w);
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  await w.playRound(project.id, 2, list.slice(0, 2));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  const out = await w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'We no longer want the final deliverable' });
  assert.equal(out.status, 'DISPUTE_OPENED');
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'UNDER_DISPUTE');
  assert.equal(await w.balance(`liability:dispute_hold:${project.id}`), 3_000_000);
  assert.equal(await w.refundOwed(project.id), 0, 'no refund happens until an administrator decides');
  await rejectsWith(w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'Cancelling again please' }), ERR.PROJECT_LOCKED);
  await assertReconciled(w);
});

// ---------------------------------------------------------------------------------------------------------------------------------
async function toFinalDelivery(w, overrides = {}) {
  const ctx = await running(w, { overrides });
  const { project, list, parts } = ctx;
  await w.playRound(project.id, 1, list);
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  await w.playRound(project.id, 2, list.slice(0, 2));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  return ctx;
}

test('a rejected final delivery: the winner may fix it once; then it fails, the 60% goes back, and earlier earnings stand', async () => {
  const w = await makeWorld();
  const { project, list } = await toFinalDelivery(w);
  const first = await w.submit(list[0], project.id, 3);
  const asked = await w.evaluate(first.id, { valid: false, revision: true, note: 'The handoff package has no source files' });
  assert.equal(asked.result, 'REVISION');
  await rejectsWith(w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 3 }), ERR.PENDING_REVIEWS);
  const second = await w.engine.rounds.submit(list[0], { projectId: project.id, round: 3, files: w.files('final-v2'), notes: 'Source files added' });
  assert.equal(second.version, 2);
  await w.evaluate(second.id, { valid: false, note: 'The source files are still missing from the package' });
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 3 });
  assert.equal(out.status, 'FINAL_FAILED');
  assert.equal((await w.allocations(project.id)).filter((a) => a.round === 3).length, 0, 'no final payout for a failed delivery');
  assert.equal(await w.poolBalance(project.id, 3), 3_000_000, 'held until the worker’s window closes');
  await rejectsWith(w.engine.rounds.resolveFailedDelivery(w.employer, { projectId: project.id, action: 'REFUND' }), ERR.WINDOW_STILL_OPEN);
  await rejectsWith(w.engine.rounds.resolveFailedDelivery(w.employer, { projectId: project.id, action: 'REPLACE', participantId: 'x' }), ERR.WINDOW_STILL_OPEN);
  w.day(8);
  await rejectsWith(w.engine.rounds.resolveFailedDelivery(w.employer, { projectId: project.id, action: 'REPLACE', participantId: 'x' }), ERR.REPLACEMENT_NOT_ALLOWED);
  const settled = await w.engine.rounds.resolveFailedDelivery(w.employer, { projectId: project.id, action: 'REFUND' });
  assert.equal(settled.status, 'SETTLED');
  assert.equal(await w.refundOwed(project.id), 3_000_000);
  assert.equal(sum((await w.allocations(project.id)).map((a) => a.amount)), 2_000_000, 'Rounds 1 and 2 stay earned');
  assert.equal(await w.balance(ACCT.REV_FEE), 750_000);
  await assertReconciled(w);
});

test('a failed final delivery may be replaced by the other finalist ONLY if that was agreed before funding', async () => {
  const w = await makeWorld();
  const { project, list, parts } = await toFinalDelivery(w, { terms: { ip: 'ASSIGNMENT_AFTER_FULL_PAYMENT', finalistReplacement: true } });
  const fail1 = await w.submit(list[0], project.id, 3);
  await w.evaluate(fail1.id, { valid: false, note: 'The delivered package does not open at all' });
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 3 });
  w.day(8);
  await rejectsWith(w.engine.rounds.resolveFailedDelivery(w.employer, { projectId: project.id, action: 'REPLACE', participantId: parts[3].id }), ERR.NOT_ELIGIBLE);   // not a finalist
  const replaced = await w.engine.rounds.resolveFailedDelivery(w.employer, { projectId: project.id, action: 'REPLACE', participantId: parts[1].id });
  assert.equal(replaced.status, 'REPLACED');
  assert.equal((await w.round(project.id, 3)).status, 'OPEN');
  assert.equal(await w.poolBalance(project.id, 3), 3_000_000, 'still the same pool: nothing was paid to the first winner');
  await rejectsWith(w.submit(list[0], project.id, 3), ERR.NOT_ELIGIBLE);   // the first winner is out
  const delivery = await w.submit(list[1], project.id, 3);
  await w.evaluate(delivery.id);
  const done = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 3 });
  assert.equal(done.status, 'COMPLETED');
  assert.deepEqual((await w.allocations(project.id)).filter((a) => a.round === 3).map((a) => [a.workerId, a.amount]), [['wrk_2', 3_000_000]]);
  await assertReconciled(w);
});

test('an administrator can overturn a wrongly failed final delivery, and the winner is paid', async () => {
  const w = await makeWorld();
  const { project, list } = await toFinalDelivery(w);
  const sub = await w.submit(list[0], project.id, 3);
  await w.evaluate(sub.id, { valid: false, note: 'I do not like the colours of the final design' });
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 3 });
  const dispute = await w.engine.disputes.open(list[0], { projectId: project.id, round: 3, type: 'FINAL_DELIVERY', reason: 'The rejection reason is a matter of taste, not one of the published criteria.' });
  const proposed = await w.engine.disputes.resolve(w.admin, { disputeId: dispute.id, decision: 'PAY_VALID_AND_CLOSE', reason: 'Every published criterion is met; taste is not a criterion.', submissionIds: [sub.id] });
  await w.engine.approvals.decide(w.admin2, { approvalId: proposed.approvalId, decision: 'APPROVE' });
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'COMPLETED');
  assert.deepEqual((await w.allocations(project.id)).filter((a) => a.round === 3).map((a) => a.amount), [3_000_000]);
  await assertReconciled(w);
});
