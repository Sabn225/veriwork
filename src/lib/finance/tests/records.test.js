// The Digital Experience Card: one verifiable record per accepted stage, signed, publicly checkable, revocable — and never a
// full-completion certificate for someone who finished Round 1 only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReconciled, makeWorld, rejectsWith } from './world.js';
import { ERR } from '../index.js';
import { createSigner, generateSigningKey } from '../crypto.js';
import { hashRecord } from '../sha256.js';

// { wrk_1: ['FINAL_SELECTION:3', ...] } — what each worker holds, in a stable order
const holdings = (records) => {
  const out = {};
  for (const r of records) (out[r.workerId] ||= []).push(`${r.kind}:${r.round}`);
  for (const k of Object.keys(out)) out[k].sort();
  return out;
};
const recordsOf = (w, projectId, workerId) => w.engine.records.list(w.admin, { projectId, workerId });

test('each accepted stage earns exactly one record, and only an accepted final delivery earns a completion record', async () => {
  const w = await makeWorld();
  const { project } = await w.briefExample();
  const all = await w.engine.records.list(w.admin, { projectId: project.id });
  assert.deepEqual(holdings(all), {
    wrk_1: ['FINAL_SELECTION:3', 'PROJECT_COMPLETION:3', 'ROUND_COMPLETION:1', 'ROUND_COMPLETION:2'],
    wrk_2: ['ROUND_COMPLETION:1', 'ROUND_COMPLETION:2'],
    wrk_3: ['ROUND_COMPLETION:1'], wrk_4: ['ROUND_COMPLETION:1'], wrk_5: ['ROUND_COMPLETION:1'],
  });
  assert.equal(all.filter((r) => r.kind === 'PROJECT_COMPLETION').length, 1, 'one completion record, and it is the winner’s');
  assert.ok(all.every((r) => r.status === 'ISSUED' && r.signature && r.keyId === 'vw-test-1'), 'each is signed as soon as its stage is accepted');
  assert.equal(new Set(all.map((r) => r.verificationId)).size, all.length, 'every record has its own identifier');
  assert.ok(all.every((r) => /^[0-9a-f]{64}$/.test(r.contentHash)), 'SHA-256 of the content');

  // Round 1 only: the card says what happened, no more
  const r1only = (await recordsOf(w, project.id, 'wrk_4'))[0];
  assert.equal(r1only.kind, 'ROUND_COMPLETION');
  assert.equal(r1only.payload.round, 1);
  assert.equal(r1only.payload.advancedToNextRound, false);
  assert.equal(r1only.payload.evaluation.result, 'MEETS_REQUIREMENTS');
  assert.equal(r1only.payload.evaluation.criteriaMet, r1only.payload.evaluation.criteriaTotal);
  const winnerR1 = (await recordsOf(w, project.id, 'wrk_1')).find((r) => r.kind === 'ROUND_COMPLETION' && r.round === 1);
  assert.equal(winnerR1.payload.advancedToNextRound, true);

  // the fields the product promises
  for (const key of ['workerId', 'projectId', 'employerId', 'category', 'skills', 'round', 'deliverables', 'evaluation', 'completedAt', 'verificationId']) {
    assert.ok(key in r1only.payload, `the record carries ${key}`);
  }
  const sub = await w.submissionOf(project.id, w.workers[3], 1);
  assert.deepEqual(r1only.payload.deliverables, sub.files.map((f) => ({ name: f.name, sha256: f.sha256 })), 'the accepted files, by name and SHA-256');

  // a completion record cannot be handed out by hand to someone who did not earn it
  await rejectsWith(w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_4', kind: 'PROJECT_COMPLETION' }), ERR.COMPLETION_NOT_EARNED);
  await rejectsWith(w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_2', kind: 'PROJECT_COMPLETION' }), ERR.COMPLETION_NOT_EARNED);
  await rejectsWith(w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_7', kind: 'ROUND_COMPLETION', round: 1 }), ERR.NOT_PARTICIPANT);
  await rejectsWith(w.engine.records.issue(w.fin1, { projectId: project.id, workerId: 'wrk_4', kind: 'ROUND_COMPLETION', round: 1 }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_4', kind: 'GOLD_STAR', round: 1 }), ERR.INVALID_INPUT);
  // asking for a record that already exists returns it; it never makes a second one
  const again = await w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_4', kind: 'ROUND_COMPLETION', round: 1 });
  assert.equal(again.id, r1only.id);
  assert.equal((await w.engine.records.list(w.admin, { projectId: project.id })).length, all.length);
  await assertReconciled(w);
});

test('rejected work earns no record, and a failed final delivery earns no completion record', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  await w.fund(project.id);
  await w.open(project.id);
  const list = w.workers.slice(0, 5);
  const parts = await w.applyAndAccept(project.id, list);
  await w.start(project.id);
  await w.playRound(project.id, 1, list, { validOf: (worker) => worker.id !== 'wrk_5' });
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
  assert.deepEqual(holdings(await w.engine.records.list(w.admin, { projectId: project.id })), {
    wrk_1: ['ROUND_COMPLETION:1'], wrk_2: ['ROUND_COMPLETION:1'], wrk_3: ['ROUND_COMPLETION:1'], wrk_4: ['ROUND_COMPLETION:1'],
  }, 'wrk_5 handed in work that did not meet the criteria: nothing is issued for it');
  // an administrator cannot issue it by hand either: the record has to rest on accepted work
  await rejectsWith(w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_5', kind: 'ROUND_COMPLETION', round: 1 }), ERR.COMPLETION_NOT_EARNED);
  await rejectsWith(w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_3', kind: 'ROUND_COMPLETION', round: 2 }), ERR.COMPLETION_NOT_EARNED);
  await rejectsWith(w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_3', kind: 'FINAL_SELECTION' }), ERR.COMPLETION_NOT_EARNED);
  await rejectsWith(w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_1', kind: 'ROUND_COMPLETION', round: 3 }), ERR.INVALID_INPUT);
  assert.equal((await w.engine.records.list(w.admin, { projectId: project.id })).length, 4, 'nothing was issued by those attempts');

  // the winner of a failed final delivery was selected, and the card says exactly that
  await w.playRound(project.id, 2, list.slice(0, 2));
  await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
  const final = await w.submit(list[0], project.id, 3);
  await w.evaluate(final.id, { valid: false, note: 'The delivered package does not open at all' });
  const out = await w.engine.rounds.finalize(w.employer, { projectId: project.id, round: 3 });
  assert.equal(out.status, 'FINAL_FAILED');
  const winnerHolds = holdings(await recordsOf(w, project.id, 'wrk_1'));
  assert.deepEqual(winnerHolds.wrk_1, ['FINAL_SELECTION:3', 'ROUND_COMPLETION:1', 'ROUND_COMPLETION:2']);
  assert.equal((await w.engine.records.list(w.admin, { projectId: project.id })).filter((r) => r.kind === 'PROJECT_COMPLETION').length, 0);
  await assertReconciled(w);
});

test('a record verifies publicly: hash, signature, who signed, and the live payment state of that stage', async () => {
  const w = await makeWorld();
  const { project, five } = await w.briefExample();
  const mine = (await recordsOf(w, project.id, 'wrk_4'))[0];
  const first = await w.engine.records.verify({ verificationId: mine.verificationId });
  assert.equal(first.found, true);
  assert.equal(first.verdict, 'VALID');
  assert.equal(first.hashOk, true);
  assert.equal(first.signatureOk, true);
  assert.equal(first.keyId, 'vw-test-1');
  assert.equal(first.paymentState, 'PAYOUT_PENDING', 'earned but not yet paid: the card says so rather than implying money arrived');
  assert.equal(first.payload.projectId, project.id);
  // read off a printed card or a QR code: case and stray spaces do not matter
  assert.equal((await w.engine.records.verify({ verificationId: `  ${mine.verificationId.toLowerCase()} ` })).verdict, 'VALID');
  await w.payAll(project.id, five);
  assert.equal((await w.engine.records.verify({ verificationId: mine.verificationId })).paymentState, 'PAID');
  assert.deepEqual(await w.engine.records.verify({ verificationId: 'WC-0000-9999' }), { found: false, verdict: 'NOT_FOUND' });
  assert.deepEqual(await w.engine.records.verify({ verificationId: '' }), { found: false, verdict: 'NOT_FOUND' });
  assert.deepEqual(await w.engine.records.verify({}), { found: false, verdict: 'NOT_FOUND' });
  await assertReconciled(w);
});

test('an edited record is caught: by the public check, by a recomputed hash, by a borrowed signature, and by the reconciliation', async () => {
  const w = await makeWorld();
  const { project } = await w.briefExample();
  const rec = (await recordsOf(w, project.id, 'wrk_4'))[0];
  const other = (await recordsOf(w, project.id, 'wrk_5'))[0];
  const inflated = { ...rec.payload, round: 3, kind: 'PROJECT_COMPLETION' };

  // 1. the stored content is edited
  w.store.__tamper('records', rec.id, { payload: inflated });
  const v1 = await w.engine.records.verify({ verificationId: rec.verificationId });
  assert.equal(v1.verdict, 'TAMPERED');
  assert.equal(v1.hashOk, false);
  const inv1 = await w.engine.analytics.checkInvariants(w.auditor);
  assert.equal(inv1.ok, false);
  assert.ok(inv1.failed.some((f) => f.name === 'RECORD_HASHES_MATCH'));

  // 2. the hash is recomputed too, but the signature was made over the old hash
  w.store.__tamper('records', rec.id, { payload: inflated, contentHash: hashRecord(inflated) });
  const v2 = await w.engine.records.verify({ verificationId: rec.verificationId });
  assert.equal(v2.verdict, 'TAMPERED');
  assert.equal(v2.hashOk, true);
  assert.equal(v2.signatureOk, false);
  const inv2 = await w.engine.analytics.checkInvariants(w.auditor);
  assert.ok(inv2.failed.some((f) => f.name === 'RECORD_SIGNATURES_VALID'), 'a recomputed hash alone passes the first check, so the signatures are checked too');

  // 3. a genuine signature taken from another record does not fit
  w.store.__tamper('records', rec.id, { payload: inflated, contentHash: hashRecord(inflated), signature: other.signature });
  const v3 = await w.engine.records.verify({ verificationId: rec.verificationId });
  assert.equal(v3.verdict, 'TAMPERED');
  assert.equal(v3.signatureOk, false);
  // the untouched record next to it is still fine
  assert.equal((await w.engine.records.verify({ verificationId: other.verificationId })).verdict, 'VALID');
});

test('a record can be revoked with a stated reason; the public check then says so, and nobody can quietly re-issue it', async () => {
  const w = await makeWorld();
  const { project } = await w.briefExample();
  const rec = (await recordsOf(w, project.id, 'wrk_3'))[0];
  const reason = 'Submitted work was found to be copied from another source';
  for (const who of [w.employer, w.workers[2], w.fin1, w.founder, w.auditor]) await rejectsWith(w.engine.records.revoke(who, { recordId: rec.id, reason }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.records.revoke(w.admin, { recordId: rec.id, reason: 'too short' }), ERR.INVALID_INPUT);
  assert.equal((await w.engine.records.verify({ verificationId: rec.verificationId })).verdict, 'VALID', 'nothing changed so far');

  const revoked = await w.engine.records.revoke(w.admin, { recordId: rec.id, reason });
  assert.equal(revoked.status, 'REVOKED');
  assert.equal(revoked.revokedBy, 'adm_1');
  const v = await w.engine.records.verify({ verificationId: rec.verificationId });
  assert.equal(v.verdict, 'REVOKED');
  assert.match(v.revokedReason, /copied/);
  assert.equal(v.hashOk, true, 'the content is intact: it is the status that changed');
  const twice = await w.engine.records.revoke(w.admin2, { recordId: rec.id, reason: 'A second administrator also confirms the copying' });
  assert.equal(twice.revokedBy, 'adm_1', 'revoking again changes nothing');
  const re = await w.engine.records.issue(w.admin, { projectId: project.id, workerId: 'wrk_3', kind: 'ROUND_COMPLETION', round: 1 });
  assert.equal(re.id, rec.id);
  assert.equal(re.status, 'REVOKED', 'asking for the card again does not bring it back');
  const trail = await w.read(async (tx) => tx.list('audit_logs', (l) => l.action === 'record.revoke'));
  assert.equal(trail.length, 1);
  assert.equal(trail[0].actorId, 'adm_1');
  assert.match(trail[0].reason, /copied/);
  await assertReconciled(w);
});

test('a card handed over as a document is checked against the keys we trust, so a claimed signature proves nothing', async () => {
  const w = await makeWorld();
  const { project } = await w.briefExample();
  const rec = (await recordsOf(w, project.id, 'wrk_1')).find((r) => r.kind === 'PROJECT_COMPLETION');
  const doc = { payload: rec.payload, contentHash: rec.contentHash, signature: rec.signature, keyId: rec.keyId };
  assert.equal((await w.engine.records.verifyDocument(doc)).verdict, 'VALID');

  assert.equal((await w.engine.records.verifyDocument({ ...doc, payload: { ...doc.payload, skills: ['everything'] } })).verdict, 'TAMPERED', 'content changed');
  const forgedPayload = { ...doc.payload, workerId: 'wrk_9' };
  const forgedHash = hashRecord(forgedPayload);
  const stranger = createSigner({ active: await generateSigningKey('vw-test-1') });          // claims our key id, holds a different key
  const lookalike = await w.engine.records.verifyDocument({ payload: forgedPayload, contentHash: forgedHash, signature: await stranger.sign(forgedHash), keyId: 'vw-test-1' });
  assert.deepEqual([lookalike.verdict, lookalike.hashOk, lookalike.signatureOk], ['TAMPERED', true, false], 'a perfect-looking card made with someone else’s key');
  const unknownKey = await w.engine.records.verifyDocument({ payload: forgedPayload, contentHash: forgedHash, signature: await stranger.sign(forgedHash), keyId: 'made-up-key' });
  assert.equal(unknownKey.verdict, 'TAMPERED');

  // signed by us, but for a card our records do not contain, or whose content differs from what we issued
  const ghostPayload = { ...doc.payload, verificationId: 'WC-0000-8888' };
  const ghostHash = hashRecord(ghostPayload);
  const ghost = await w.engine.records.verifyDocument({ payload: ghostPayload, contentHash: ghostHash, signature: await w.signer.sign(ghostHash), keyId: w.signer.keyId });
  assert.equal(ghost.verdict, 'UNKNOWN_RECORD');
  const changedPayload = { ...doc.payload, round: 2 };
  const changedHash = hashRecord(changedPayload);
  const changed = await w.engine.records.verifyDocument({ payload: changedPayload, contentHash: changedHash, signature: await w.signer.sign(changedHash), keyId: w.signer.keyId });
  assert.equal(changed.verdict, 'TAMPERED', 'even a correctly signed document must match what we issued');

  for (const junk of [null, undefined, 'a string', {}, { payload: {} }, { contentHash: 'x' }]) assert.equal((await w.engine.records.verifyDocument(junk)).verdict, 'MALFORMED');
  await w.engine.records.revoke(w.admin, { recordId: rec.id, reason: 'Winner was found to have used a stolen identity' });
  assert.equal((await w.engine.records.verifyDocument(doc)).verdict, 'REVOKED', 'the document is intact, but the card was withdrawn');
});

test('without a signing key a record waits unsigned and verifies as UNSIGNED, never as VALID', async () => {
  const w = await makeWorld({ withSigner: false });
  const { project } = await w.briefExample();
  const all = await w.engine.records.list(w.admin, { projectId: project.id });
  assert.equal(all.length, 9);
  assert.ok(all.every((r) => r.status === 'PENDING_SIGNATURE' && r.signature === null));
  const v = await w.engine.records.verify({ verificationId: all[0].verificationId });
  assert.equal(v.verdict, 'UNSIGNED');
  assert.equal(v.signatureOk, false);
  assert.deepEqual(await w.engine.records.signPending(), { signed: 0, pending: 9 });
  const inv = await w.engine.analytics.checkInvariants(w.auditor);
  assert.equal(inv.ok, true);
  assert.equal(inv.checks.find((c) => c.name === 'RECORD_SIGNATURES_VALID').skipped, 'no verification key is configured', 'the reconciliation says it could not check signatures, instead of pretending');
});
