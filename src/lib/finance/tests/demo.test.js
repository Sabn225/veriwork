// The demo world the screens start from. These tests are the guarantee that what a visitor sees is computed by the engine from a played history,
// that it reconciles to the last đồng, and that the controls of the demo (move the clock, confirm a transfer, fail a payout) cannot break the books.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDemoRuntime, advanceDays, buildDirectory, DEMO_PEOPLE, setPayoutBehaviour, simulateTransferReceived } from '../demo/runtime.js';
import { SEED_SPAN_DAYS, seedDemoWorld } from '../demo/scenario.js';
import { ERR, workerPayable } from '../constants.js';
import { rejectsWith } from './world.js';

async function demo() {
  const rt = await createDemoRuntime();
  const seed = await seedDemoWorld(rt);
  return { rt, S: seed.projects, e: rt.engine, P: rt.people };
}
const reconciled = async ({ e, P }, label = '') => {
  const inv = await e.analytics.checkInvariants(P.auditor);
  assert.equal(inv.ok, true, `${label} reconciliation failed: ${JSON.stringify(inv.failed)}`);
};
const byId = async ({ e, P }) => Object.fromEntries((await e.views.employerProjects(P.admin)).map((r) => [r.project.id, r]));

test('the demo world reconciles and every named project is in the state the screens describe', async () => {
  const d = await demo();
  await reconciled(d);
  const rows = await byId(d);
  const state = (name) => rows[d.S[name]].project.status;
  assert.equal(state('brief'), 'COMPLETED');
  assert.equal(state('history1'), 'COMPLETED');
  assert.equal(state('history2'), 'COMPLETED');
  assert.equal(state('history3'), 'CANCELLED');
  assert.equal(state('midway'), 'IN_PROGRESS');
  assert.equal(state('logo'), 'IN_PROGRESS');
  assert.equal(state('dispute'), 'UNDER_DISPUTE');
  assert.equal(state('open'), 'OPEN');
  assert.equal(state('pending'), 'PENDING_FUNDING');
  assert.equal(state('draft'), 'DRAFT');
  assert.equal(state('shortPaid'), 'PENDING_FUNDING');
  assert.equal(state('refundDue'), 'CANCELLED');
  assert.equal(rows[d.S.midway].activeRound.round, 2);
  assert.equal(rows[d.S.logo].activeRound.round, 2);
  assert.ok(Date.parse(rows[d.S.midway].activeRound.deadline) > d.rt.clock.now(), 'round 2 of the midway project is still open today');
  assert.ok(Date.parse(rows[d.S.open].project.deadlineAt) > d.rt.clock.now());
});

test('the product brief\'s example is computed by the engine, not typed in', async () => {
  const d = await demo();
  const snap = await d.rt.store.read(async (tx) => tx.list('snapshots', (s) => s.projectId === d.S.brief)[0]);
  assert.equal(snap.talentBudget, 5_000_000);
  assert.equal(snap.feeRateBps, 1500);
  assert.equal(snap.platformFeeAmount, 750_000);
  assert.equal(snap.employerTotalPayable, 5_750_000);
  assert.deepEqual(snap.pools, [1_000_000, 1_000_000, 3_000_000]);

  const allocations = await d.rt.store.read(async (tx) => tx.list('allocations', (a) => a.projectId === d.S.brief));
  const earned = (workerId, round) => allocations.filter((a) => a.workerId === workerId && (!round || a.round === round)).reduce((s, a) => s + a.amount, 0);
  assert.deepEqual([1, 2, 3].map((r) => earned('wrk_demo', r)), [200_000, 500_000, 3_000_000], 'the winner');
  assert.equal(earned('wrk_demo'), 3_700_000);
  assert.equal(earned('wrk_2'), 700_000, 'the finalist who was not selected');
  for (const w of ['wrk_3', 'wrk_4', 'wrk_5']) assert.equal(earned(w), 200_000, `${w} took part in round 1 only`);
  assert.deepEqual([1, 2, 3].map((r) => allocations.filter((a) => a.round === r).reduce((s, a) => s + a.amount, 0)), [1_000_000, 1_000_000, 3_000_000]);
  assert.equal(allocations.reduce((s, a) => s + a.amount, 0), 5_000_000, 'every đồng of the budget was earned by somebody');

  const revenue = await d.rt.store.read(async (tx) => tx.list('revenue_allocations', (r) => r.projectId === d.S.brief)[0]);
  assert.equal(revenue.gross, 750_000);
  assert.deepEqual(revenue.shares, { operations: 262_500, founder: 225_000, growth: 150_000, compliance: 112_500 });

  const view = await d.e.views.workerProject(d.P.worker, d.S.brief);
  assert.equal(view.me.status, 'WINNER');
  assert.deepEqual(view.rounds.map((r) => r.payout.status), ['PAID', 'PAID', 'PAID']);
  assert.equal(view.project.deal.workerFeeCharged, 0);
});

test('the demo worker\'s journeys: a winner, a finalist, someone eliminated after round 1, someone disputing a rejection', async () => {
  const d = await demo();
  const get = (name) => d.e.views.workerProject(d.P.worker, d.S[name]);
  const midway = await get('midway');
  assert.equal(midway.me.status, 'FINALIST');
  assert.deepEqual(midway.rounds.map((r) => r.allocation?.amount ?? null), [150_000, null, null]);
  assert.equal(midway.rounds[0].payout.status, 'PAID');
  assert.equal(midway.rounds[1].reached, true);
  assert.equal(midway.rounds[1].submission, null, 'round 2 is waiting for the demo worker\'s delivery');

  const logo = await get('logo');
  assert.equal(logo.me.status, 'ELIMINATED');
  assert.equal(logo.rounds[0].allocation.amount, 100_000, 'eliminated, and still paid for the valid delivery of round 1');
  assert.equal(logo.rounds[1].reached, false);

  const dispute = await get('dispute');
  assert.equal(dispute.me.status, 'ACCEPTED');
  assert.equal(dispute.rounds[0].submission.status, 'INVALID');
  assert.equal(dispute.rounds[0].allocation, null, 'nothing is calculated for a round that is under dispute');
  assert.equal(dispute.dispute.length, 1);
  assert.equal(dispute.dispute[0].status, 'OPEN');

  const open = await d.e.views.openProjects(d.P.worker);
  assert.deepEqual(open.map((p) => p.id), [d.S.open]);
  assert.equal(open[0].mine, null, 'the demo worker has not applied yet');
  assert.equal(open[0].applicants, 2);
});

test('the failed transfer belongs to a colleague, stays owed, and a retry pays it exactly once', async () => {
  const d = await demo();
  const rows = await d.rt.store.read(async (tx) => tx.list('payouts', (p) => p.projectId === d.S.logo && p.round === 1));
  const failed = rows.filter((p) => p.status === 'FAILED');
  assert.equal(failed.length, 1);
  assert.equal(failed[0].workerId, 'wrk_2', 'the first valid delivery is paid first: it is the one the simulated bank refused');
  assert.equal(failed[0].failureReason, 'SIMULATED_BANK_REJECTION');
  assert.equal(rows.filter((p) => p.status === 'PAID').length, 3);
  assert.equal(await d.rt.store.read(async (tx) => d.e.ctx.ledger.balance(tx, workerPayable(d.S.logo))), 100_000, 'it is still owed');
  const open = await d.e.exceptions.list(d.P.fin1, {});
  assert.ok(open.some((x) => x.type === 'PAYOUT_FAILED' && x.status === 'OPEN' && x.projectId === d.S.logo));

  await d.e.payouts.retry(d.P.fin1, { payoutId: failed[0].id });
  const again = await d.e.payouts.release(d.P.fin1, { projectId: d.S.logo, round: 1 });
  assert.equal(again.status, 'RELEASED');
  const after = await d.rt.store.read(async (tx) => tx.list('payouts', (p) => p.projectId === d.S.logo && p.round === 1));
  assert.equal(after.filter((p) => p.status === 'PAID').length, 4);
  assert.equal(await d.rt.store.read(async (tx) => d.e.ctx.ledger.balance(tx, workerPayable(d.S.logo))), 0);
  await reconciled(d, 'after the retry');
});

test('money that has not been confirmed by the bank is shown as awaiting payment, never as revenue or as custody', async () => {
  const d = await demo();
  const ov = await d.e.analytics.overview(d.P.founder, { period: 'month' });
  const pending = (await byId(d))[d.S.pending].payment;
  const short = (await byId(d))[d.S.shortPaid].payment;
  assert.equal(pending.status, 'PENDING');
  assert.equal(short.status, 'PENDING');
  assert.equal(short.confirmedAmount, null, 'a short transfer confirms nothing');
  assert.deepEqual(ov.headline.awaitingPayment, { count: 2, amount: pending.amount + short.amount });
  // collected fees are exactly the fees of the six projects that started round 1 (15% of 3,000,000, 1,500,000, 5,000,000, 3,000,000, 2,000,000 and 1,800,000)
  assert.equal(ov.headline.collectedPlatformFees, 450_000 + 225_000 + 750_000 + 450_000 + 300_000 + 270_000);
  assert.equal(ov.headline.workerPayoutObligations, 100_000, 'only the failed transfer is owed and unpaid');
  const exceptions = await d.e.exceptions.list(d.P.fin1, {});
  assert.ok(exceptions.some((x) => x.type === 'FUNDING_AMOUNT_MISMATCH' && x.projectId === d.S.shortPaid && x.status === 'OPEN'));
});

test('the founder\'s compensation budget: accrued from three finished projects, one payment made by two people, one waiting', async () => {
  const d = await demo();
  const ov = await d.e.analytics.overview(d.P.founder, { period: 'month' });
  const accrued = 135_000 + 67_500 + 225_000;               // 30% of the fees of the three swept projects (450,000 + 225,000 + 750,000)
  assert.equal(ov.founder.accruedTotal, accrued);
  assert.equal(ov.founder.paidTotal, 150_000);
  assert.equal(ov.founder.available, accrued - 150_000);
  assert.equal(ov.headline.reserves.founder, accrued - 150_000);
  const approvals = await d.e.approvals.list(d.P.fin1, {});
  const pending = approvals.filter((a) => a.status === 'PENDING');
  assert.deepEqual(pending.map((a) => a.kind).sort(), ['BUDGET_TRANSFER', 'FOUNDER_PAYMENT']);
  assert.equal(approvals.filter((a) => a.status === 'APPROVED' && a.kind === 'FOUNDER_PAYMENT').length, 1);
  // nobody approves their own request
  const own = pending.find((a) => a.makerId === d.P.fin1.id);
  await rejectsWith(d.e.approvals.decide(d.P.fin1, { approvalId: own.id, decision: 'APPROVE' }), ERR.SAME_ACTOR);
  await d.e.approvals.decide(d.P.fin2, { approvalId: own.id, decision: 'APPROVE', reason: 'Checked against the monthly target.' });
  await reconciled(d, 'after the second administrator approved');
});

test('the dispute is visible to its parties in the right amount, and a worker never sees another worker\'s delivery or identity', async () => {
  const d = await demo();
  const { disputeId } = d.S;
  const own = await d.e.views.dispute(d.P.worker, disputeId);
  assert.equal(own.scope, 'PARTICIPANT');
  assert.equal(own.status, 'OPEN');
  assert.equal(own.openedByMe, true);
  assert.equal(own.submissionVersions.length, 1);
  assert.equal(own.evaluations.length, 1);
  assert.equal(own.evaluations[0].result, 'INVALID');
  assert.equal(own.messages.length, 1);
  assert.equal(own.messages[0].byRole, 'employer');
  assert.equal(own.messages[0].byMe, false);
  const text = JSON.stringify(own);
  for (const other of ['wrk_3', 'wrk_4', 'emp_demo']) assert.equal(text.includes(other), false, `${other} must not appear in a worker's view of the dispute`);

  const employer = await d.e.views.dispute(d.P.employer, disputeId);
  assert.equal(employer.scope, 'FULL');
  assert.equal(employer.submissionVersions.length, 3);
  const staff = await d.e.views.dispute(d.P.admin, disputeId);
  assert.equal(staff.scope, 'FULL');
  assert.equal(staff.hold, 360_000);

  // a worker of the same project who is not in this dispute's round, and a stranger, get nothing
  await rejectsWith(d.e.views.dispute(DEMO_PEOPLE.workers[6], disputeId), ERR.FORBIDDEN);
  await rejectsWith(d.e.views.dispute(DEMO_PEOPLE.employer2, disputeId), ERR.FORBIDDEN);
  assert.equal(await d.e.views.dispute(d.P.admin, 'dsp_missing'), null);
});

test('moving the clock expires an unpaid bank transfer, returns the project to a draft, and the books still reconcile', async () => {
  const d = await demo();
  const before = (await byId(d))[d.S.pending];
  assert.equal(before.project.status, 'PENDING_FUNDING');
  await advanceDays(d.rt, 8);
  const after = (await byId(d))[d.S.pending];
  assert.equal(after.project.status, 'DRAFT', 'an unpaid quote that passed its window returns to a draft; no money moved');
  assert.equal(after.payment, null);
  await reconciled(d, 'after eight days');
});

test('a bank transfer that arrives funds the project; the demo bank can be steered', async () => {
  const d = await demo();
  const fresh = await d.e.projects.create(d.P.employer, {
    title: 'Poster for a school event', category: 'design', description: 'Design an A3 poster for a school science fair, with the supplied logo.', skills: ['Photoshop'], difficulty: 'beginner',
    deliverables: ['Poster file'], timeEstimate: '4 hours', deadlineAt: new Date(d.rt.clock.now() + 60 * 86_400_000).toISOString(), applicationCapacity: 10, eligibility: { requiredLevel: 'beginner' },
    talentBudget: 500_000, currency: 'VND', roundSpecs: [0, 1, 2].map((i) => ({ requirements: [{ text: `Criterion for round ${i + 1}` }], deliverables: ['file'] })), terms: { ip: 'ASSIGNMENT_AFTER_FULL_PAYMENT' },
  });
  const sub = await d.e.funding.submit(d.P.employer, { projectId: fresh.id, providerId: 'simulated', confirmations: Object.fromEntries(['payoutPercentages', 'selectionConditions', 'submissionRequirements', 'ipTerms', 'cancellationPolicy', 'revisionPolicy', 'disputeProcess'].map((k) => [k, true])) });
  assert.equal(sub.payment.amount, 575_000, 'budget + 15% platform fee');
  assert.equal((await d.e.projects.get(d.P.employer, fresh.id)).status, 'PENDING_FUNDING');
  await simulateTransferReceived(d.rt, { reference: sub.payment.reference, amount: sub.payment.amount });
  assert.equal((await d.e.projects.get(d.P.employer, fresh.id)).status, 'FUNDED');
  setPayoutBehaviour(d.rt, 'PROCESSING');
  setPayoutBehaviour(d.rt, 'AUTO');
  await reconciled(d, 'after funding');
});

test('the manual bank-transfer route (VietQR) needs two administrators', async () => {
  const d = await demo();
  const payment = (await byId(d))[d.S.pending].payment;
  assert.equal(payment.providerId, 'vietqr');
  const queued = await d.e.funding.proposeManual(d.P.fin1, { paymentId: payment.id, bankReference: 'FT26330123456789', receivedAmount: payment.amount, receivedAt: new Date(d.rt.clock.now()).toISOString() });
  assert.equal(queued.status, 'APPROVAL_REQUIRED');
  assert.equal((await d.e.projects.get(d.P.admin, d.S.pending)).status, 'PENDING_FUNDING', 'one person cannot confirm money');
  await rejectsWith(d.e.approvals.decide(d.P.fin1, { approvalId: queued.approvalId, decision: 'APPROVE' }), ERR.SAME_ACTOR);
  await d.e.approvals.decide(d.P.fin2, { approvalId: queued.approvalId, decision: 'APPROVE', reason: 'Matches the statement line.' });
  assert.equal((await d.e.projects.get(d.P.admin, d.S.pending)).status, 'FUNDED');
  await reconciled(d, 'after manual confirmation');
});

test('seeding twice gives the same money (only the generated ids differ)', async () => {
  const a = await demo();
  const b = await demo();
  const figures = async (d) => { const ov = await d.e.analytics.overview(d.P.founder, { period: 'month' }); return { headline: ov.headline, founder: { ...ov.founder, history: undefined }, kpis: ov.kpis }; };
  assert.deepEqual(await figures(a), await figures(b));
});

test('the demo clock starts in the past, ends at the demo "today", and then runs in real time', async () => {
  const d = await demo();
  assert.equal(d.rt.seed.spanDays, SEED_SPAN_DAYS);
  const today = d.rt.seed.startedAt + SEED_SPAN_DAYS * 86_400_000;
  const t1 = d.rt.clock.now();
  assert.ok(t1 >= today && t1 < today + 5_000, 'the clock stands at the end of the story');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(d.rt.clock.now() > t1, 'and moves on by itself');
  assert.ok(Date.now() - d.rt.seed.startedAt > 70 * 86_400_000, 'the story starts about 75 days before the real date');
});

test('the name directory knows every demo person and nobody else', () => {
  const dir = buildDirectory();
  assert.equal(dir.wrk_demo.name, 'Nguyen Van A');
  assert.equal(dir.emp_demo.role, 'employer');
  assert.equal(dir.fin_1.role, 'finance_admin');
  assert.equal(Object.keys(dir).length, 14, 'two employers, seven workers, two finance administrators, an administrator, the founder and an auditor');
  assert.equal(dir.nobody, undefined);
});

// The demo code runs in the browser. It must not reach for anything only Node has.
test('the engine and the demo import nothing that only exists in Node', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) { if (!['tests', 'db', 'node_modules'].includes(name)) walk(full); } else if (name.endsWith('.js')) files.push(full);
    }
  };
  walk(root);
  assert.ok(files.length > 30, `found ${files.length} files`);
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    assert.equal(/from\s+['"]node:/.test(src), false, `${f} imports a Node-only module`);
    assert.equal(/(^|[^.\w])require\(\s*['"`]/.test(src), false, `${f} loads a CommonJS module`);
    assert.equal(/\bprocess\.(env|argv|exit)/.test(src), false, `${f} reads the Node process`);
  }
});
