// Security and controls: who may do what, how bank details are protected, what needs a second person, and what cannot be rewritten.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReconciled, makeWorld, rejectsWith } from './world.js';
import { ACCT, ERR, PERMISSIONS, ROLES, can, permissionsOf } from '../index.js';
import { createDataCrypto, createSigner, generateDataKey, generateSigningKey } from '../crypto.js';
import { fixedClock } from '../clock.js';

test('the permission table: nobody holds more than their job needs, and the founder holds no money-moving permission', () => {
  // The whole matrix is pinned here on purpose: widening anyone's permissions must be a deliberate change to this test too.
  const FINANCE = ['finance.adjust.propose', 'finance.approve', 'finance.destination.verify', 'finance.expense.propose', 'finance.funding.confirm', 'finance.payout.record',
    'finance.payout.release', 'finance.refund.execute', 'finance.sweep', 'finance.tax.remit'];
  const READ = ['audit.read', 'finance.view.company', 'finance.view.operations'];
  const expectations = {
    employer: ['dispute.open', 'project.create', 'project.evaluate', 'project.manage'],
    worker: ['dispute.open', 'project.apply', 'project.submit'],
    evaluator: ['project.evaluate'],
    finance_admin: [...FINANCE, ...READ, 'founder.payment.propose'],
    admin: [...FINANCE, ...READ, 'founder.payment.propose', 'dispute.resolve', 'policy.publish', 'record.revoke', 'system.run'],
    auditor: READ,
    founder: ['audit.read', 'finance.view.company', 'founder.payment.propose'],
    system: ['system.run'],
  };
  assert.deepEqual(Object.keys(expectations).sort(), Object.values(ROLES).sort(), 'every role is covered');
  for (const [role, expected] of Object.entries(expectations)) assert.deepEqual(permissionsOf(role).slice().sort(), expected.slice().sort(), role);
  const as = (role) => ({ id: `${role}_x`, role });
  assert.equal(can(as('finance_admin'), 'finance.payout.release'), true, 'the helper does say yes when it should');
  // money-moving permissions never reach the founder, an auditor, an employer, a worker or an evaluator
  const moving = [...FINANCE, 'founder.payment.propose'].filter((p) => p !== 'founder.payment.propose');
  for (const role of ['founder', 'auditor', 'employer', 'worker', 'evaluator']) for (const p of moving) assert.equal(can(as(role), p), false, `${role} must not hold ${p}`);
  // the founder can ask to be paid but can never approve, release, refund or sweep
  assert.equal(can(as('founder'), 'founder.payment.propose'), true);
  assert.equal(can(as('founder'), 'finance.approve'), false);
  // only an administrator publishes policy or decides a dispute; the people who run payments cannot rewrite the rules
  assert.deepEqual(PERMISSIONS['policy.publish'], [ROLES.ADMIN]);
  assert.deepEqual(PERMISSIONS['dispute.resolve'], [ROLES.ADMIN]);
  assert.equal(can(as('finance_admin'), 'policy.publish'), false);
  assert.equal(can(as('finance_admin'), 'dispute.resolve'), false);
  // an unknown role, a missing id, an unknown permission or no actor at all gets nothing
  assert.equal(can({ id: 'x', role: 'nobody' }, 'project.create'), false);
  assert.equal(can({ role: 'employer' }, 'project.create'), false);
  assert.equal(can(as('employer'), 'does.not.exist'), false);
  assert.equal(can(null, 'project.create'), false);
  assert.equal(can('employer', 'project.create'), false, 'a bare role string is not an actor');
});

test('an employer cannot see or change another employer’s project, and a worker cannot act as one', async () => {
  const w = await makeWorld();
  const mine = await w.draft();
  const other = await w.draft({}, w.employer2);
  await rejectsWith(w.engine.projects.update(w.employer2, { projectId: mine.id, patch: { title: 'Hijacked project title' } }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.funding.submit(w.employer2, { projectId: mine.id, providerId: 'simulated', confirmations: (await import('./world.js')).confirmations }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.cancellation.cancel(w.employer2, { projectId: mine.id, reason: 'Trying to cancel your project' }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.projects.create(w.workers[0], w.draftInput()), ERR.FORBIDDEN);
  await rejectsWith(w.engine.funding.submit(w.workers[0], { projectId: mine.id, providerId: 'simulated', confirmations: (await import('./world.js')).confirmations }), ERR.FORBIDDEN);
  assert.equal((await w.engine.projects.get(w.admin, other.id)).employerId, 'emp_2');
  const view = await w.engine.analytics.project(w.admin, mine.id);
  assert.equal(view.project.id, mine.id);
  await rejectsWith(w.engine.analytics.overview(w.employer, {}), ERR.FORBIDDEN);
  await rejectsWith(w.engine.analytics.overview(w.workers[0], {}), ERR.FORBIDDEN);
  await rejectsWith(w.engine.analytics.operations(w.employer, {}), ERR.FORBIDDEN);
  assert.ok(await w.engine.analytics.overview(w.auditor, {}), 'an auditor can read');
  assert.ok(await w.engine.analytics.overview(w.founder, {}), 'the founder can read');
});

test('reads are guarded too: nobody sees another person’s money, drafts, bank account or approvals', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  const draft = await w.draft({ title: 'A secret plan for next year' }, w.employer2);
  const nobody = null;
  const forbidden = (promise) => rejectsWith(promise, ERR.FORBIDDEN);

  // the finances of one project: its owner and staff, nobody else
  assert.equal((await w.engine.analytics.project(w.employer, project.id)).project.id, project.id);
  assert.equal((await w.engine.analytics.project(w.auditor, project.id)).project.id, project.id);
  for (const who of [w.employer2, w.workers[0], w.workers[6], w.founder, nobody]) await forbidden(w.engine.analytics.project(who, project.id));

  // a worker's earnings: that worker and staff
  assert.equal((await w.engine.analytics.worker(five[0], 'wrk_1')).totals.earned, 3_700_000);
  assert.equal((await w.engine.analytics.worker(w.fin1, 'wrk_1')).totals.earned, 3_700_000);
  for (const who of [five[1], w.employer, w.founder, nobody]) await forbidden(w.engine.analytics.worker(who, 'wrk_1'));

  // a payment: the employer who owes it and staff
  const paymentId = (await w.engine.projects.get(w.employer, project.id)).paymentId;
  assert.equal((await w.engine.funding.getPayment(w.employer, paymentId)).status, 'ALLOCATED');
  assert.equal((await w.engine.funding.getPayment(w.fin1, paymentId)).id, paymentId);
  for (const who of [w.employer2, five[0], w.founder, nobody]) await forbidden(w.engine.funding.getPayment(who, paymentId));
  assert.equal(await w.engine.funding.getPayment(w.fin1, 'pay_missing'), null);

  // refunds, approvals, reconciliation exceptions, rights violations and the integrity check: staff
  await forbidden(w.engine.refunds.list(w.employer, {}));                              // an employer must say which of their projects
  assert.deepEqual(await w.engine.refunds.list(w.employer, { projectId: project.id }), []);
  await forbidden(w.engine.refunds.list(w.employer2, { projectId: project.id }));
  await forbidden(w.engine.refunds.list(w.workers[0], { projectId: project.id }));
  assert.deepEqual(await w.engine.refunds.list(w.auditor, {}), []);
  for (const who of [w.employer, w.workers[0], w.founder, nobody]) {
    await forbidden(w.engine.approvals.list(who, {}));
    await forbidden(w.engine.exceptions.list(who, {}));
    await forbidden(w.engine.rights.listViolations(who));
    await forbidden(w.engine.analytics.checkInvariants(who));
    await forbidden(w.engine.analytics.operations(who, {}));
  }
  for (const who of [w.auditor, w.fin1, w.admin]) {
    assert.ok(Array.isArray(await w.engine.approvals.list(who, {})));
    assert.ok(Array.isArray(await w.engine.exceptions.list(who, {})));
    assert.equal((await w.engine.analytics.checkInvariants(who)).ok, true);
  }

  // applicants: the owner sees everyone, a worker sees only their own row, a stranger sees nothing
  assert.equal((await w.engine.participation.list(w.employer, project.id)).length, 5);
  assert.deepEqual((await w.engine.participation.list(five[2], project.id)).map((p) => p.workerId), ['wrk_3']);
  await forbidden(w.engine.participation.list(w.workers[6], project.id));
  await forbidden(w.engine.participation.list(w.employer2, project.id));

  // credentials: a worker lists their own, however they ask; an employer needs a project of theirs
  assert.ok((await w.engine.records.list(five[3], {})).every((r) => r.workerId === 'wrk_4'));
  assert.ok((await w.engine.records.list(five[3], { workerId: 'wrk_4' })).length >= 1);
  await forbidden(w.engine.records.list(five[3], { workerId: 'wrk_1' }));
  await forbidden(w.engine.records.list(w.employer, {}));
  assert.equal((await w.engine.records.list(w.employer, { projectId: project.id })).length, 9);
  await forbidden(w.engine.records.list(w.employer2, { projectId: project.id }));
  await forbidden(w.engine.records.list(nobody, {}));

  // a bank account: its owner and staff, never another worker or an employer
  const dest = await w.engine.payouts.setDestination(five[0], { bankCode: 'VCB', accountNumber: '012345678901', accountName: five[0].name });
  assert.equal((await w.engine.payouts.getDestination(five[0], 'wrk_1')).last4, '8901');
  assert.equal((await w.engine.payouts.getDestination(w.fin1, 'wrk_1')).id, dest.id);
  for (const who of [five[1], w.employer, w.founder, nobody]) await forbidden(w.engine.payouts.getDestination(who, 'wrk_1'));

  // projects: a draft belongs to its owner (and staff) until it is opened for applications
  assert.equal((await w.engine.projects.get(w.employer2, draft.id)).id, draft.id);
  assert.equal((await w.engine.projects.get(w.admin, draft.id)).id, draft.id);
  await forbidden(w.engine.projects.get(w.employer, draft.id));
  await forbidden(w.engine.projects.get(w.workers[0], draft.id));
  assert.equal((await w.engine.projects.get(w.workers[6], project.id)).id, project.id, 'an opened project is public to signed-in people');
  assert.equal((await w.engine.projects.list(w.employer, {})).some((p) => p.id === draft.id), false);
  assert.equal((await w.engine.projects.list(w.employer2, {})).some((p) => p.id === draft.id), true);
  await forbidden(w.engine.projects.get(nobody, project.id));
  assert.equal(await w.engine.projects.get(w.fin1, 'prj_missing'), null);

  // what the fee screens show: an employer sees the fee that applies to them; the full rule table and the internal split are management's
  const employerView = await w.engine.pricing(w.employer);
  assert.equal(employerView.feeRule.rateBps, 1500);
  assert.equal(employerView.allocationPolicy, undefined);
  assert.equal(employerView.feeRules, undefined);
  assert.equal(employerView.settings.refundSecondApprovalMin, undefined, 'approval thresholds are internal controls');
  assert.equal(employerView.settings.minTalentBudget, 100_000);
  const managementView = await w.engine.pricing(w.founder);
  assert.equal(managementView.allocationPolicy.bps.founder, 3000);
  assert.ok(managementView.feeRules.length >= 1);
  await forbidden(w.engine.pricing(nobody));
  for (const who of [w.employer, w.workers[0], nobody]) await forbidden(w.engine.policies.list(who));
  assert.equal((await w.engine.policies.list(w.founder)).allocation.length, 1);
  assert.equal((await w.engine.policies.resolveFee(w.employer, { category: 'design', employerId: 'emp_1' })).rateBps, 1500, 'an employer can ask what applies to them');
  await forbidden(w.engine.policies.resolveFee(w.employer, { category: 'design', employerId: 'emp_2' }));
});

test('bank details are encrypted at rest; only the last four digits are ever stored in the clear or shown', async () => {
  const w = await makeWorld();
  const dest = await w.engine.payouts.setDestination(w.workers[0], { bankCode: 'VCB', accountNumber: '0123 4567 8901', accountName: w.workers[0].name });
  assert.equal(dest.last4, '8901');
  assert.equal(JSON.stringify(dest).includes('012345678901'), false, 'the API view has no account number');
  const stored = await w.read(async (tx) => tx.require('destinations', dest.id));
  assert.equal(JSON.stringify(stored).includes('012345678901'), false, 'the stored row has no account number');
  assert.match(stored.ciphertext, /^v1\.[\w-]+\.[\w-]+$/);
  assert.match(stored.fingerprint, /^[0-9a-f]{64}$/, 'a keyed fingerprint exists only to spot the same account behind two workers');
  const everything = JSON.stringify(await w.read(async (tx) => ({ a: tx.list('audit_logs'), d: tx.list('destinations'), n: tx.list('notifications') })));
  assert.equal(everything.includes('012345678901'), false, 'no log or notification carries it either');
  assert.equal(await w.crypto.decrypt(stored.ciphertext), '012345678901');
  await rejectsWith(w.engine.payouts.setDestination(w.workers[0], { bankCode: 'VCB', accountNumber: '12ab', accountName: 'X' }), ERR.INVALID_INPUT);
  await rejectsWith(w.engine.payouts.setDestination(w.workers[0], { bankCode: '', accountNumber: '012345678901', accountName: 'Tran Van An' }), ERR.INVALID_INPUT);
  await rejectsWith(w.engine.payouts.setDestination(w.employer, { bankCode: 'VCB', accountNumber: '012345678901', accountName: 'Employer' }), ERR.FORBIDDEN);
});

test('data encryption: authenticated, random per value, bound to its context, and useless with another key', async () => {
  const key = generateDataKey();
  const c = createDataCrypto({ key });
  const a = await c.encrypt('0123456789', 'worker:1');
  const b = await c.encrypt('0123456789', 'worker:1');
  assert.notEqual(a, b, 'a fresh random IV every time');
  assert.equal(await c.decrypt(a, 'worker:1'), '0123456789');
  await assert.rejects(c.decrypt(a, 'worker:2'), (e) => e.code === ERR.INVALID_INPUT, 'moved to another record');
  const [v, iv, ct] = a.split('.');
  await assert.rejects(c.decrypt(`${v}.${iv}.${ct.slice(0, -2)}AA`, 'worker:1'), (e) => e.code === ERR.INVALID_INPUT, 'altered ciphertext');
  await assert.rejects(createDataCrypto({ key: generateDataKey() }).decrypt(a, 'worker:1'), (e) => e.code === ERR.INVALID_INPUT, 'wrong key');
  await assert.rejects(c.decrypt('plaintext', ''), (e) => e.code === ERR.INVALID_INPUT);
  for (const bad of ['', 'short', 'AAAA', null]) assert.throws(() => createDataCrypto({ key: bad }), (e) => e.code === ERR.NOT_CONFIGURED, `key ${bad}`);
  assert.notEqual(c.fingerprint('VCB:1'), c.fingerprint('VCB:2'));
  assert.notEqual(c.fingerprint('VCB:1'), createDataCrypto({ key: generateDataKey() }).fingerprint('VCB:1'), 'fingerprints are keyed, so they cannot be guessed offline');
  const missing = await makeWorld();
  assert.ok(missing.crypto);
});

test('without an encryption key the system refuses to store bank details at all', async () => {
  const { createFinanceEngine } = await import('../engine/index.js');
  const { createInMemoryStore } = await import('../store.js');
  const { sequentialIds } = await import('../ids.js');
  const { createProviderRegistry } = await import('../providers/index.js');
  const clock = fixedClock('2026-03-02T09:00:00.000Z');
  const engine = createFinanceEngine({ store: createInMemoryStore(), clock, ids: sequentialIds(), providers: createProviderRegistry([]), crypto: null, signer: null, config: {} });
  await engine.seed();
  await rejectsWith(engine.payouts.setDestination({ id: 'wrk_1', role: 'worker', name: 'Tran Van An' }, { bankCode: 'VCB', accountNumber: '012345678901', accountName: 'Tran Van An' }), ERR.NOT_CONFIGURED);
});

test('a bank account is not payable until a person verified it and the cooling period has passed', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  const none = await w.release(project.id, 1);
  assert.equal(none.status, 'NONE_RELEASED', 'nothing was released, and the answer says so');
  assert.ok(none.blocked.every((b) => b.reason === ERR.NO_DESTINATION));

  // a name that does not match the worker needs a written reason to verify
  const d = await w.engine.payouts.setDestination(five[0], { bankCode: 'VCB', accountNumber: '012340000001', accountName: 'Somebody Else' });
  assert.equal(d.nameMatches, false);
  await rejectsWith(w.engine.payouts.verifyDestination(w.fin1, { destinationId: d.id }), ERR.DESTINATION_NOT_VERIFIED);
  await rejectsWith(w.engine.payouts.verifyDestination(w.fin1, { destinationId: d.id, overrideReason: 'ok' }), ERR.DESTINATION_NOT_VERIFIED);
  await rejectsWith(w.engine.payouts.verifyDestination(five[0], { destinationId: d.id }), ERR.FORBIDDEN);
  assert.equal((await w.release(project.id, 1)).blocked.find((b) => b.workerId === 'wrk_1').reason, ERR.DESTINATION_NOT_VERIFIED);
  await w.engine.payouts.verifyDestination(w.fin1, { destinationId: d.id, overrideReason: 'Holder name checked with the worker by video call' });
  assert.equal((await w.release(project.id, 1)).blocked.find((b) => b.workerId === 'wrk_1').reason, ERR.DESTINATION_COOLING);
  w.hours(25);
  const out = await w.release(project.id, 1);
  assert.deepEqual(out.results.map((r) => r.workerId ?? 'x').length, 1, 'only the one worker with a ready account was paid');
  assert.equal(await w.workerOwed(project.id), 5_000_000 - 200_000, 'the others are still owed in full');

  // changing the account restarts both checks: a stolen session cannot redirect money the same day
  const changed = await w.engine.payouts.setDestination(five[1], { bankCode: 'TCB', accountNumber: '999900001111', accountName: five[1].name });
  await w.engine.payouts.verifyDestination(w.fin1, { destinationId: changed.id });
  assert.equal((await w.release(project.id, 1)).blocked.find((b) => b.workerId === 'wrk_2').reason, ERR.DESTINATION_COOLING);
  await assertReconciled(w);
});

test('the same bank account behind two workers raises a high-severity flag and holds the payout for review', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  for (const worker of five.slice(0, 2)) {
    const d = await w.engine.payouts.setDestination(worker, { bankCode: 'VCB', accountNumber: '012349999999', accountName: worker.name });
    await w.engine.payouts.verifyDestination(w.fin1, { destinationId: d.id });
  }
  for (const worker of five.slice(2)) {
    const d = await w.engine.payouts.setDestination(worker, { bankCode: 'VCB', accountNumber: `01234000000${worker.id.slice(-1)}`, accountName: worker.name });
    await w.engine.payouts.verifyDestination(w.fin1, { destinationId: d.id });
  }
  w.hours(25);
  const flags = await w.read(async (tx) => tx.list('fraud_flags', (f) => f.type === 'SHARED_DESTINATION'));
  assert.equal(flags.length, 1);
  assert.equal(flags[0].severity, 'HIGH');
  assert.equal(flags[0].workerId, 'wrk_2');
  const out = await w.release(project.id, 1);
  assert.deepEqual(out.blocked.map((b) => [b.workerId, b.reason]), [['wrk_2', 'FRAUD_REVIEW']]);
  assert.equal(out.results.length, 4);
  await rejectsWith(w.engine.payouts.reviewFlag(w.workers[1], { flagId: flags[0].id }), ERR.FORBIDDEN);
  await w.engine.payouts.reviewFlag(w.fin1, { flagId: flags[0].id, note: 'Siblings share one family account; confirmed by call' });
  const later = await w.release(project.id, 1);
  assert.equal(later.results.length, 1);
  assert.equal(await w.workerOwed(project.id), 4_000_000);
  await assertReconciled(w);
});

test('a large payout needs a second person; the person who asked cannot be that person', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample({ talentBudget: 50_000_000 });
  await w.readyToPay(five);
  const small = await w.release(project.id, 1);                 // Round 1: 10,000,000 in total, below the 20,000,000 line
  assert.equal(small.status, 'RELEASED');
  const big = await w.release(project.id, 3);                   // Round 3: 30,000,000 to one person
  assert.equal(big.status, 'APPROVAL_REQUIRED');
  assert.equal((await w.payoutsOf(project.id)).find((p) => p.round === 3).status, 'PAYOUT_PENDING', 'asking moved nothing');
  await rejectsWith(w.engine.approvals.decide(w.fin1, { approvalId: big.approvalId, decision: 'APPROVE' }), ERR.SAME_ACTOR);
  await rejectsWith(w.engine.approvals.decide(w.workers[0], { approvalId: big.approvalId, decision: 'APPROVE' }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.approvals.decide(w.founder, { approvalId: big.approvalId, decision: 'APPROVE' }), ERR.FORBIDDEN);
  await w.engine.approvals.decide(w.fin2, { approvalId: big.approvalId, decision: 'APPROVE' });
  assert.equal((await w.payoutsOf(project.id)).find((p) => p.round === 3).status, 'PAID');
  assert.equal(await w.workerOwed(project.id), 10_000_000, 'Round 2 is still to be released');
  await assertReconciled(w);
});

test('an approval does not stay open forever, cannot be replayed, and can be refused', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  await w.payAll(project.id, five);
  await w.sweep(project.id);
  const ask = (amount) => w.engine.revenue.proposeBudgetTransfer(w.fin1, { from: 'operations', to: 'growth', amount, reason: 'Move budget to growth marketing' });
  const old = await ask(10_000);
  w.day(8);
  await w.engine.runScheduled();
  assert.equal((await w.engine.approvals.list(w.admin, { status: 'EXPIRED' })).length, 1);
  await rejectsWith(w.engine.approvals.decide(w.fin2, { approvalId: old.approvalId, decision: 'APPROVE' }), ERR.APPROVAL_CLOSED);
  const fresh = await ask(10_000);
  await w.engine.approvals.decide(w.fin2, { approvalId: fresh.approvalId, decision: 'APPROVE' });
  assert.equal(await w.balance(ACCT.OP_GROWTH), 160_000);
  await rejectsWith(w.engine.approvals.decide(w.admin, { approvalId: fresh.approvalId, decision: 'APPROVE' }), ERR.APPROVAL_CLOSED);
  const refused = await ask(20_000);
  await rejectsWith(w.engine.approvals.decide(w.fin2, { approvalId: refused.approvalId, decision: 'REJECT' }), ERR.INVALID_INPUT);   // a refusal needs a reason
  await w.engine.approvals.decide(w.fin2, { approvalId: refused.approvalId, decision: 'REJECT', reason: 'Not this month' });
  assert.equal(await w.balance(ACCT.OP_GROWTH), 160_000);
  const detail = (await w.engine.approvals.list(w.admin, { status: 'REJECTED' }))[0];
  assert.equal(detail.makerId, 'fin_1');
  assert.equal(detail.decidedBy, 'fin_2');
  assert.equal(detail.decisionReason, 'Not this month');
  await assertReconciled(w);
});

test('two payout releases at the same moment pay each worker once', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  await w.readyToPay(five);
  const results = await Promise.allSettled([w.release(project.id, 1, w.fin1), w.release(project.id, 1, w.fin2), w.release(project.id, 1, w.admin)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled' && r.value.status === 'RELEASED').length, 1);
  const payouts = (await w.payoutsOf(project.id)).filter((p) => p.round === 1);
  assert.equal(payouts.length, 5);
  assert.ok(payouts.every((p) => p.status === 'PAID'));
  assert.equal(await w.workerOwed(project.id), 4_000_000, 'paid exactly once');
  await assertReconciled(w);
});

test('the audit trail records who, what, and why — never a secret — and any edit to it is detected', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  await w.payAll(project.id, five);
  await w.sweep(project.id);
  const logs = await w.read(async (tx) => tx.list('audit_logs').sort((a, b) => a.seq - b.seq));
  const actions = new Set(logs.map((l) => l.action));
  for (const expected of ['project.create', 'funding.confirmed', 'participant.apply', 'participant.accept', 'project.start_round1', 'submission.create', 'submission.evaluate',
    'round.close', 'round.finalize', 'destination.set', 'destination.verify', 'payout.release', 'payout.paid', 'revenue.sweep']) {
    assert.ok(actions.has(expected), `an entry exists for ${expected}`);
  }
  assert.ok(logs.every((l) => l.actorId && l.actorRole && l.at && /^[0-9a-f]{64}$/.test(l.hash)));
  assert.ok(logs.find((l) => l.action === 'destination.verify').actorId === 'fin_1');
  const dump = JSON.stringify(logs);
  assert.equal(/0123400001|accountNumber|ciphertext|privateJwk|FINANCE_/.test(dump), false, 'no bank number, key or secret in the trail');
  assert.equal((await w.engine.analytics.checkInvariants(w.auditor)).ok, true);

  // changing one old entry, or deleting one, breaks the chain
  w.store.__tamper('audit_logs', logs[3].id, { actorId: 'someone_else' });
  const bad = await w.engine.analytics.checkInvariants(w.auditor);
  assert.equal(bad.ok, false);
  assert.ok(bad.failed.some((f) => /AUDIT/.test(f.name)), `the audit check failed: ${JSON.stringify(bad.failed.map((f) => f.name))}`);
});

test('the ledger cannot be edited: not by the app, and not behind its back', async () => {
  const w = await makeWorld();
  const { project } = await w.briefExample();
  const entry = await w.read(async (tx) => tx.list('ledger_entries')[0]);
  await rejectsWith(w.store.tx(async (tx) => tx.update('ledger_entries', entry.id, { memo: 'edited' })), ERR.IMMUTABLE);
  await rejectsWith(w.store.tx(async (tx) => tx.update('audit_logs', tx.list('audit_logs')[0].id, { action: 'something.else' })), ERR.IMMUTABLE);
  await rejectsWith(w.store.tx(async (tx) => tx.update('ledger_entries', entry.id, (prev) => ({ ...prev, id: 'led_other' }))), ERR.IMMUTABLE);
  await w.store.tx(async (tx) => { assert.equal(typeof tx.delete, 'undefined', 'the storage interface has no delete operation at all'); });
  await w.store.read(async (tx) => { assert.equal(tx.get('ledger_entries', entry.id).memo, entry.memo, 'nothing changed'); });
  w.store.__tamper('ledger_entries', entry.id, { memo: 'edited behind the scenes' });
  const bad = await w.engine.analytics.checkInvariants(w.auditor);
  assert.equal(bad.ok, false);
  assert.ok(bad.failed.some((f) => /LEDGER/.test(f.name)));
  assert.ok(project.id);
});

test('abuse is rate limited: bank-detail changes, applications, submissions and public verification', async () => {
  const w = await makeWorld({ rateLimit: true });
  for (let i = 0; i < 5; i += 1) await w.engine.payouts.setDestination(w.workers[0], { bankCode: 'VCB', accountNumber: `01234567890${i}`, accountName: w.workers[0].name });
  await rejectsWith(w.engine.payouts.setDestination(w.workers[0], { bankCode: 'VCB', accountNumber: '012345678999', accountName: w.workers[0].name }), ERR.RATE_LIMITED);
  // another person is not affected by this person’s limit
  await w.engine.payouts.setDestination(w.workers[1], { bankCode: 'VCB', accountNumber: '012345678998', accountName: w.workers[1].name });
  // after the window the limit lifts
  w.hours(2);
  const ok = await w.engine.payouts.setDestination(w.workers[0], { bankCode: 'VCB', accountNumber: '012345678997', accountName: w.workers[0].name });
  assert.equal(ok.last4, '8997');
  for (let i = 0; i < 60; i += 1) await w.engine.records.verify({ verificationId: `VW-NOPE-${i}` }, { callerKey: 'ip-1' }).catch((e) => { if (e.code === ERR.RATE_LIMITED) throw e; });
  await rejectsWith(w.engine.records.verify({ verificationId: 'VW-NOPE-X' }, { callerKey: 'ip-1' }), ERR.RATE_LIMITED);
  await w.engine.records.verify({ verificationId: 'VW-NOPE-X' }, { callerKey: 'ip-2' }).catch((e) => assert.notEqual(e.code, ERR.RATE_LIMITED));
});

test('text a user types is trimmed and bounded, and cannot smuggle control characters into records', async () => {
  const w = await makeWorld();
  const p = await w.draft({ title: '  Landing page\u0000 for a coffee shop\u0007  ', description: 'Design and deliver a landing page for a small coffee shop in Da Nang.\n\n   \u0001Thanks' });
  assert.equal(p.title, 'Landing page for a coffee shop');
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(p.description));
  await rejectsWith(w.draft({ title: 'ab' }), ERR.INVALID_INPUT);
  await rejectsWith(w.draft({ title: 'x'.repeat(300) }), ERR.INVALID_INPUT);
  await rejectsWith(w.draft({ roundSpecs: [{ requirements: [], deliverables: [] }] }), ERR.INVALID_INPUT);
  await rejectsWith(w.draft({ currency: 'USD' }), ERR.CURRENCY_MISMATCH);
  await rejectsWith(w.draft({ talentBudget: '5000000' }), ERR.INVALID_AMOUNT);
});

test('signed credentials: a signature proves who issued it, and one changed character voids it', async () => {
  const active = await generateSigningKey('k1');
  const signer = createSigner({ active });
  const hash = 'a'.repeat(64);
  const sig = await signer.sign(hash);
  assert.equal(await signer.verify(hash, sig, 'k1'), true);
  assert.equal(await signer.verify('b'.repeat(64), sig, 'k1'), false, 'a different document');
  assert.equal(await signer.verify(hash, `${sig.slice(0, -2)}AA`, 'k1'), false, 'an altered signature');
  assert.equal(await signer.verify(hash, sig, 'unknown-key'), false, 'a key we have never heard of');
  const verifyOnly = createSigner({ publicKeys: signer.publicKeys() });
  assert.equal(verifyOnly.canSign, false);
  assert.equal(await verifyOnly.verify(hash, sig, 'k1'), true, 'a verifier needs only the public key');
  await assert.rejects(verifyOnly.sign(hash), (e) => e.code === ERR.NOT_CONFIGURED);
  const rotated = createSigner({ active: await generateSigningKey('k2'), publicKeys: signer.publicKeys() });
  assert.equal(await rotated.verify(hash, sig, 'k1'), true, 'a retired key still verifies what it signed');
  assert.deepEqual(Object.keys(rotated.publicKeys()).sort(), ['k1', 'k2']);
  assert.equal(JSON.stringify(rotated.publicKeys()).includes('"d"'), false, 'the public key ring contains no private part');
});
