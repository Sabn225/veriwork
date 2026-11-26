// The read models behind the screens: who may see what. A screen can only show what these functions return, so these tests are the
// guarantee that one person's submissions, money and identity never reach another person.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ERR } from '../constants.js';
import { assertReconciled, makeWorld, rejectsWith } from './world.js';

const keysDeep = (value, out = new Set()) => {
  if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) { out.add(k); keysDeep(v, out); }
  return out;
};

async function worldWithOpenProject() {
  const w = await makeWorld();
  const project = await w.draft();
  await w.fund(project.id);
  await w.open(project.id);
  return { w, project };
}

test('a worker sees the published deal, including that the worker is charged no fee, and not the employer\'s other data', async () => {
  const { w, project } = await worldWithOpenProject();
  const list = await w.engine.views.openProjects(w.workers[0]);
  assert.equal(list.length, 1);
  const item = list[0];
  assert.equal(item.id, project.id);
  assert.equal(item.deal.talentBudget, 5_000_000);
  assert.deepEqual(item.deal.pools, [1_000_000, 1_000_000, 3_000_000]);
  assert.equal(item.deal.workerFeeCharged, 0);
  assert.equal(item.mine, null);
  const keys = keysDeep(item);
  for (const secret of ['employerId', 'paymentId', 'snapshotId', 'platformFeeAmount', 'employerTotalPayable', 'evaluatorIds']) assert.equal(keys.has(secret), false, `${secret} must not be public`);
  await rejectsWith(w.engine.views.openProjects(null), ERR.FORBIDDEN);
});

test('after applying, the worker sees their own application on the list', async () => {
  const { w, project } = await worldWithOpenProject();
  const p = await w.engine.participation.apply(w.workers[0], { projectId: project.id, acceptTerms: true });
  const item = (await w.engine.views.openProjects(w.workers[0]))[0];
  assert.deepEqual(item.mine, { participantId: p.id, status: 'APPLIED' });
  assert.equal(item.applicants, 1);
  assert.equal((await w.engine.views.openProjects(w.workers[1]))[0].mine, null);
});

test('an employer lists only their own projects; staff list all; a worker cannot list employer projects', async () => {
  const w = await makeWorld();
  const mine = await w.draft({ title: 'Mine' });
  await w.draft({ title: 'Theirs' }, w.employer2);
  assert.deepEqual((await w.engine.views.employerProjects(w.employer)).map((r) => r.project.id), [mine.id]);
  assert.equal((await w.engine.views.employerProjects(w.employer2)).length, 1);
  assert.equal((await w.engine.views.employerProjects(w.admin)).length, 2);
  assert.equal((await w.engine.views.employerProjects(w.auditor, { employerId: w.employer.id })).length, 1);
  await rejectsWith(w.engine.views.employerProjects(w.workers[0]), ERR.FORBIDDEN);
  await rejectsWith(w.engine.views.employerProjects(w.founder), ERR.FORBIDDEN);
});

test('the employer list carries the payment state, and an unpaid payment is never reported as collected', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  const sub = await w.fund(project.id, { transfer: false });
  const row = (await w.engine.views.employerProjects(w.employer))[0];
  assert.equal(row.project.status, 'PENDING_FUNDING');
  assert.equal(row.payment.status, 'PENDING');
  assert.equal(row.payment.confirmedAmount, null);
  assert.equal(row.payment.amount, sub.payment.amount);
  assert.equal(row.payment.amount, 5_750_000);
  assert.equal(row.snapshot.employerTotalPayable, 5_750_000);
  await assertReconciled(w);
});

test('the workspace shows submissions and evaluations to the owner and staff, and to nobody else', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  const ws = await w.engine.views.workspace(w.employer, project.id);
  assert.equal(ws.participants.length, 5);
  assert.equal(ws.rounds.length, 3);
  assert.equal(ws.rounds[0].items.length, 5);
  assert.ok(ws.rounds[0].items.every((i) => i.submission && i.evaluation && i.evaluation.result === 'VALID'));
  assert.equal(ws.rounds[2].items.length, 1);
  assert.equal((await w.engine.views.workspace(w.admin, project.id)).project.id, project.id);
  assert.equal((await w.engine.views.workspace(w.auditor, project.id)).project.id, project.id);
  await rejectsWith(w.engine.views.workspace(five[0], project.id), ERR.FORBIDDEN);          // a participant gets workerProject, not the whole workspace
  await rejectsWith(w.engine.views.workspace(w.employer2, project.id), ERR.FORBIDDEN);
  await rejectsWith(w.engine.views.workspace(w.founder, project.id), ERR.FORBIDDEN);
  await rejectsWith(w.engine.views.workspace(null, project.id), ERR.FORBIDDEN);
});

test('a participant sees their own work, feedback and payouts for every round, and never another participant\'s submission', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  await w.payAll(project.id, five);
  const winner = await w.engine.views.workerProject(five[0], project.id);
  assert.equal(winner.me.status, 'WINNER');
  assert.deepEqual(winner.rounds.map((r) => r.allocation?.amount), [200_000, 500_000, 3_000_000]);
  assert.deepEqual(winner.rounds.map((r) => r.payout?.status), ['PAID', 'PAID', 'PAID']);
  assert.ok(winner.rounds.every((r) => r.submission && r.evaluation));
  assert.equal(winner.project.deal.workerFeeCharged, 0);

  const eliminated = await w.engine.views.workerProject(five[4], project.id);
  assert.equal(eliminated.me.status, 'ELIMINATED');
  assert.deepEqual(eliminated.rounds.map((r) => r.allocation?.amount ?? 0), [200_000, 0, 0], 'a participant who was not selected keeps what they earned in round 1');
  assert.equal(eliminated.rounds[1].reached, false);
  assert.equal(eliminated.rounds[2].submission, null);
  // nothing in the answer identifies or exposes another worker's files
  const own = new Set(eliminated.rounds[0].versions.map((v) => v.id));
  assert.equal(own.size, 1);
  const text = JSON.stringify(eliminated);
  for (const other of [five[0], five[1], five[2], five[3]]) assert.equal(text.includes(other.id), false, `${other.id} must not appear in another worker's view`);
  assert.equal(text.includes(`${five[0].id}-r1`), false);

  await rejectsWith(w.engine.views.workerProject(w.workers[6], project.id), ERR.FORBIDDEN);       // not a participant
  await rejectsWith(w.engine.views.workerProject(w.employer2, project.id), ERR.FORBIDDEN);
  assert.equal((await w.engine.views.workerProject(w.admin, project.id)).me, null, 'staff can open the page without being a participant');
});

test('the audit trail is for audit.read roles only, newest first, and it reports whether its own chain is intact', async () => {
  const w = await makeWorld();
  await w.briefExample();
  const trail = await w.engine.views.audit(w.auditor, { limit: 20 });
  assert.equal(trail.entries.length, 20);
  assert.ok(trail.total > 20);
  assert.ok(trail.entries[0].seq > trail.entries[1].seq);
  assert.equal(trail.verify.ok, true);
  assert.equal((await w.engine.views.audit(w.founder, { entity: 'project', limit: 5 })).entries.every((e) => e.entity === 'project'), true);
  for (const who of [w.employer, w.workers[0], w.employer2, null]) await rejectsWith(w.engine.views.audit(who), ERR.FORBIDDEN);
  assert.equal((await w.engine.views.audit(w.auditor, { limit: 100000 })).entries.length <= 500, true, 'the page size is capped');
});

test('the ledger view is for the company side only', async () => {
  const w = await makeWorld();
  const { project } = await w.briefExample();
  const led = await w.engine.views.ledger(w.fin1, { limit: 10 });
  assert.equal(led.entries.length, 10);
  assert.equal(led.verify.ok, true);
  assert.ok((await w.engine.views.ledger(w.founder, { projectId: project.id })).entries.every((e) => e.refs?.projectId === project.id));
  await rejectsWith(w.engine.views.ledger(w.employer), ERR.FORBIDDEN);
  await rejectsWith(w.engine.views.ledger(w.workers[0]), ERR.FORBIDDEN);
});

test('the public verification of a card says what was certified and nothing about who holds it', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  const recs = await w.engine.records.list(w.admin, { projectId: project.id });
  const completion = recs.find((r) => r.kind === 'PROJECT_COMPLETION');
  assert.ok(completion, 'the winner of an accepted final delivery receives a project-completion record');
  const full = await w.engine.records.verifyPublic({ verificationId: completion.verificationId }, { callerKey: 'test' });
  assert.equal(full.verdict, 'VALID');
  assert.equal(full.scope, 'WHOLE_PROJECT');
  assert.equal(full.hashOk, true);
  assert.equal(full.signatureOk, true);
  assert.match(full.contentHash, /^[0-9a-f]{64}$/);
  const keys = keysDeep(full);
  for (const secret of ['workerId', 'employerId', 'projectId', 'deliverables', 'paymentState', 'payload', 'signature', 'revokedReason', 'name']) assert.equal(keys.has(secret), false, `${secret} must not be public`);
  assert.equal(JSON.stringify(full).includes(five[0].id), false);

  // someone who only finished round 1 holds a round-1 record, never a full-project certificate
  const r1Only = recs.filter((r) => r.workerId === five[4].id);
  assert.deepEqual(r1Only.map((r) => r.kind), ['ROUND_COMPLETION']);
  const partial = await w.engine.records.verifyPublic({ verificationId: r1Only[0].verificationId });
  assert.equal(partial.scope, 'ONE_ROUND');
  assert.equal(partial.round, 1);
  assert.equal(recs.some((r) => r.workerId === five[4].id && r.kind === 'PROJECT_COMPLETION'), false);

  assert.deepEqual(await w.engine.records.verifyPublic({ verificationId: 'WC-0000-9999' }), { found: false, verdict: 'NOT_FOUND' });
});

test('a revoked card is reported as revoked, with the date but without the reason', async () => {
  const w = await makeWorld();
  const { project } = await w.briefExample();
  const rec = (await w.engine.records.list(w.admin, { projectId: project.id }))[0];
  await w.engine.records.revoke(w.admin, { recordId: rec.id, reason: 'Issued to the wrong person in a private matter' });
  const out = await w.engine.records.verifyPublic({ verificationId: rec.verificationId });
  assert.equal(out.verdict, 'REVOKED');
  assert.ok(out.revokedAt);
  assert.equal(JSON.stringify(out).includes('private matter'), false);
});
