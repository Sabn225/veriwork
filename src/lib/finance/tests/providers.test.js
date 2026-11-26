// Payment providers: signed notifications, fail-closed configuration, VietQR payloads and QR codes, and the manual-settlement flows
// that stand in for a bank integration this project does not have.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assertReconciled, confirmations, makeWorld, rejectsWith } from './world.js';
import { ERR } from '../constants.js';
import { fixedClock } from '../clock.js';
import { sequentialIds } from '../ids.js';
import { SIGNATURE_HEADER, assertProviderContract, parseEventBody, signWebhookBody, verifyWebhookSignature } from '../providers/contract.js';
import { createProviderRegistry, createSimulatedProvider, createVietQrProvider, providersFromEnv } from '../providers/index.js';
import { crc16ccitt, encodeVietQR, inspectVietQR, sanitizeTransferContent } from '../vietqrPayload.js';
import { encodeQr, qrCapacity, qrSvgPath } from '../qr.js';

const SECRET = '0123456789abcdef0123456789abcdef';
const T0 = 1_700_000_000;

test('webhook signatures: the right secret and a fresh timestamp pass; everything else is refused', () => {
  const body = JSON.stringify({ eventId: 'e1', type: 'PAYMENT_CONFIRMED', amount: 5_750_000 });
  const header = signWebhookBody(SECRET, body, T0);
  const ok = (over = {}) => verifyWebhookSignature({ secret: SECRET, headers: { [SIGNATURE_HEADER]: header }, rawBody: body, nowMs: T0 * 1000, ...over });
  assert.doesNotThrow(() => ok());
  assert.doesNotThrow(() => ok({ nowMs: T0 * 1000 + 299_000 }), 'inside the 5-minute tolerance');
  const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };
  assert.equal(code(() => ok({ rawBody: body.replace('5750000', '1') })), ERR.SIGNATURE_INVALID, 'a changed body');
  assert.equal(code(() => ok({ secret: 'a-completely-different-secret-value' })), ERR.SIGNATURE_INVALID, 'another secret');
  assert.equal(code(() => ok({ nowMs: T0 * 1000 + 301_000 })), ERR.SIGNATURE_INVALID, 'a replay after the tolerance');
  assert.equal(code(() => ok({ nowMs: T0 * 1000 - 301_000 })), ERR.SIGNATURE_INVALID, 'a timestamp from the future');
  assert.equal(code(() => ok({ headers: {} })), ERR.SIGNATURE_INVALID, 'no signature at all');
  assert.equal(code(() => ok({ headers: { [SIGNATURE_HEADER]: 'garbage' } })), ERR.SIGNATURE_INVALID);
  assert.equal(code(() => ok({ headers: { [SIGNATURE_HEADER]: header.replace(/v1=[0-9a-f]/, 'v1=0') } })), ERR.SIGNATURE_INVALID);
  assert.equal(code(() => ok({ headers: { [SIGNATURE_HEADER]: `t=${T0 + 1},v1=${header.split('v1=')[1]}` } })), ERR.SIGNATURE_INVALID, 'a re-dated old signature');
  assert.equal(code(() => ok({ headers: { 'X-VeriWork-Signature': header } })), null, 'header names are case-insensitive');
});

test('with no secret configured, notifications are refused rather than trusted', () => {
  const body = '{"eventId":"e1"}';
  const header = signWebhookBody(SECRET, body, T0);
  for (const secret of [null, undefined, '', 'short']) {
    assert.throws(() => verifyWebhookSignature({ secret, headers: { [SIGNATURE_HEADER]: header }, rawBody: body, nowMs: T0 * 1000 }), (e) => e.code === ERR.WEBHOOK_NOT_CONFIGURED, String(secret));
  }
  assert.throws(() => parseEventBody('not json'), (e) => e.code === ERR.INVALID_INPUT);
  assert.throws(() => parseEventBody('{"type":"PAYMENT_CONFIRMED"}'), (e) => e.code === ERR.INVALID_INPUT, 'an event without an id cannot be de-duplicated');
});

test('every provider must satisfy the same contract', () => {
  const clock = fixedClock('2026-03-02T09:00:00.000Z');
  const sim = createSimulatedProvider({ clock, ids: sequentialIds() });
  const vq = createVietQrProvider({ clock, bank: { bin: '970436', accountNumber: '0011004123456', accountName: 'CONG TY WELLCHANCE' } });
  for (const p of [sim, vq]) assert.doesNotThrow(() => assertProviderContract(p));
  const incomplete = { ...vq }; delete incomplete.initiatePayout;
  assert.throws(() => assertProviderContract(incomplete), /initiatePayout/);
  assert.throws(() => createProviderRegistry([sim, createSimulatedProvider({ clock, ids: sequentialIds() })]), /Duplicate/);
  assert.equal(sim.mode, 'SIMULATED');
  assert.equal(vq.mode, 'MANUAL');
  const reg = createProviderRegistry([sim, vq]);
  assert.deepEqual(reg.list().map((p) => [p.id, p.mode, p.automaticPayout]), [['simulated', 'SIMULATED', true], ['vietqr', 'MANUAL', false]]);
});

test('configuration from the environment never invents credentials, and production never silently simulates', async () => {
  const clock = fixedClock('2026-03-02T09:00:00.000Z');
  const ids = sequentialIds();
  const dev = providersFromEnv({}, { clock, ids });
  assert.equal(dev.simulationEnabled, true);
  assert.equal(dev.registry.get('vietqr').configured, false, 'no bank details were provided, so VietQR says so');
  const prod = providersFromEnv({ NODE_ENV: 'production' }, { clock, ids });
  assert.equal(prod.simulationEnabled, false, 'production starts without the simulation unless somebody turns it on');
  assert.equal(prod.registry.has('simulated'), false);
  const forced = providersFromEnv({ NODE_ENV: 'production', FINANCE_PROVIDER_MODE: 'simulation' }, { clock, ids });
  assert.equal(forced.simulationEnabled, true);
  const configured = providersFromEnv({ NODE_ENV: 'production', FINANCE_VIETQR_BANK_BIN: '970436', FINANCE_VIETQR_ACCOUNT_NUMBER: '0011004123456', FINANCE_VIETQR_ACCOUNT_NAME: 'CONG TY WELLCHANCE' }, { clock, ids });
  assert.equal(configured.registry.get('vietqr').configured, true);
  assert.equal(configured.registry.get('vietqr').capabilities.automaticConfirmation, false, 'without a notification secret, nothing confirms a payment automatically');

  await assert.rejects(prod.registry.get('vietqr').createPaymentIntent({ reference: 'VWX', amount: 1000, currency: 'VND' }), (e) => e.code === ERR.NOT_CONFIGURED);
  await assert.rejects(prod.registry.get('vietqr').receiveWebhook({ headers: {}, rawBody: '{}' }), (e) => e.code === ERR.WEBHOOK_NOT_CONFIGURED);
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('VietQR payloads: standard fields, a valid checksum, and content a bank will accept', () => {
  assert.equal(crc16ccitt('123456789').toString(16).toUpperCase(), '29B1', 'the standard CRC-16/CCITT-FALSE check value');
  const payload = encodeVietQR({ bin: '970436', accountNumber: '0011004123456', amount: 5_750_000, content: 'VW PRJ-000001' });
  const info = inspectVietQR(payload);
  assert.deepEqual({ ...info }, { crcValid: true, dynamic: true, guid: 'A000000727', bin: '970436', accountNumber: '0011004123456', service: 'QRIBFTTA', currency: '704', amount: 5_750_000, country: 'VN', content: 'VW PRJ 000001' });
  assert.ok(payload.startsWith('000201010212'), 'dynamic QR (one-time use) carries the amount');
  assert.match(payload, /6304[0-9A-F]{4}$/);
  const tampered = payload.replace('5750000', '1750000');
  assert.equal(inspectVietQR(tampered).crcValid, false, 'changing the amount breaks the checksum');
  assert.equal(inspectVietQR(encodeVietQR({ bin: '970436', accountNumber: '0011004123456' })).dynamic, false, 'no amount: a static code');

  assert.equal(sanitizeTransferContent('Dự án: Thiết kế web! #1 — rất dài rất dài rất dài'), 'Du an Thiet ke web 1 rat', 'accents and symbols removed, 25 characters at most');
  assert.ok(sanitizeTransferContent('a'.repeat(80)).length <= 25);
  assert.throws(() => encodeVietQR({ bin: '97043', accountNumber: '0011004123456', amount: 1000 }), (e) => e.code === ERR.INVALID_INPUT, 'a bank code has six digits');
  assert.throws(() => encodeVietQR({ bin: '970436', accountNumber: 'ABC', amount: 1000 }), (e) => e.code === ERR.INVALID_INPUT);
  assert.throws(() => encodeVietQR({ bin: '970436', accountNumber: '0011004123456', amount: 12.5 }), (e) => e.code === ERR.INVALID_AMOUNT);
  assert.throws(() => encodeVietQR({ bin: '970436', accountNumber: '0011004123456', amount: -5 }), (e) => e.code === ERR.INVALID_AMOUNT);
});

test('QR encoder: right size per version, finder patterns in the corners, deterministic, and it refuses what it cannot hold', () => {
  const qr = encodeQr('HELLO WORLD');
  assert.equal(qr.version, 1);
  assert.equal(qr.size, 21);
  assert.equal(qr.modules.length, 21);
  const finder = (y0, x0) => { for (let i = 0; i < 7; i += 1) for (let j = 0; j < 7; j += 1) {
    const edge = i === 0 || i === 6 || j === 0 || j === 6; const core = i >= 2 && i <= 4 && j >= 2 && j <= 4;
    if (qr.modules[y0 + i][x0 + j] !== (edge || core)) return false;
  } return true; };
  assert.ok(finder(0, 0) && finder(0, 14) && finder(14, 0), 'three finder patterns');
  assert.equal(qr.modules[13][8], true, 'the fixed dark module');
  assert.deepEqual(encodeQr('HELLO WORLD').modules, qr.modules, 'the same text always gives the same code');
  assert.notDeepEqual(encodeQr('HELLO WORLD!').modules, qr.modules);
  const long = encodeQr('x'.repeat(200), { level: 'L' });
  assert.equal(long.size, 17 + 4 * long.version);
  assert.ok(qrCapacity(long.version, 'L') >= 200 && qrCapacity(long.version - 1, 'L') < 200, 'the smallest version that fits was chosen');
  assert.equal(qrCapacity(1, 'L'), 17);
  assert.equal(qrCapacity(40, 'L'), 2953);
  assert.throws(() => encodeQr('x'.repeat(3000), { level: 'L' }), (e) => e.code === ERR.INVALID_INPUT);
  assert.throws(() => encodeQr('x', { level: 'Z' }), (e) => e.code === ERR.INVALID_INPUT);
  const svg = qrSvgPath(qr);
  assert.equal(svg.viewBox, '0 0 29 29');
  assert.match(svg.d, /^M4,4h7v1h-7z/, 'the top-left finder pattern starts the path');
  const real = encodeQr(encodeVietQR({ bin: '970436', accountNumber: '0011004123456', amount: 5_750_000, content: 'VW PRJ 000001' }), { level: 'M' });
  assert.ok(real.version <= 8, `a payment QR stays small enough to scan from a phone screen (version ${real.version}, ${real.size} modules)`);
});

// ---------------------------------------------------------------------------------------------------------------------------------
test('VietQR funding: a scan proves nothing — the project is funded only when two administrators confirm the bank statement', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  const sub = await w.engine.funding.submit(w.employer, { projectId: project.id, providerId: 'vietqr', confirmations });
  const ins = sub.payment.instructions;
  assert.equal(ins.method, 'VIETQR_BANK_TRANSFER');
  assert.equal(ins.simulated, false);
  assert.equal(ins.amount, 5_750_000);
  assert.equal(ins.confirmation, 'MANUAL_BANK_STATEMENT');
  assert.equal(inspectVietQR(ins.qrPayload).amount, 5_750_000);
  assert.equal(inspectVietQR(ins.qrPayload).crcValid, true);
  assert.equal(sub.payment.status, 'PENDING');

  // the employer's own claim, the browser, and polling the provider all leave the project exactly where it was
  assert.equal((await w.engine.funding.reconcile(w.fin1, { paymentId: sub.payment.id })).status, 'UNVERIFIED');
  await rejectsWith(w.engine.funding.reconcile(w.employer, { paymentId: sub.payment.id }), ERR.FORBIDDEN);
  await rejectsWith(w.engine.funding.proposeManual(w.employer, { paymentId: sub.payment.id, bankReference: 'FT26061000123', receivedAmount: 5_750_000 }), ERR.FORBIDDEN);
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'PENDING_FUNDING');
  assert.equal(await w.custody(), 0);
  // a notification nobody authenticated (the provider has no secret in this deployment) is refused outright
  await rejectsWith(w.engine.receiveWebhook({ providerId: 'vietqr', headers: {}, rawBody: '{"eventId":"x1"}' }), ERR.WEBHOOK_NOT_CONFIGURED);

  await rejectsWith(w.engine.funding.proposeManual(w.fin1, { paymentId: sub.payment.id, bankReference: 'x', receivedAmount: 5_750_000 }), ERR.INVALID_INPUT);
  const asked = await w.engine.funding.proposeManual(w.fin1, { paymentId: sub.payment.id, bankReference: 'FT26061000123', receivedAmount: 5_750_000 });
  assert.equal(asked.status, 'APPROVAL_REQUIRED');
  assert.equal(await w.custody(), 0, 'one person’s word moves no money');
  await rejectsWith(w.engine.approvals.decide(w.fin1, { approvalId: asked.approvalId, decision: 'APPROVE' }), ERR.SAME_ACTOR);
  await w.engine.approvals.decide(w.fin2, { approvalId: asked.approvalId, decision: 'APPROVE' });
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'FUNDED');
  assert.equal(await w.custody(), 5_750_000);
  assert.equal((await w.engine.funding.getPayment(w.admin, sub.payment.id)).bankReference, 'FT26061000123');
  await assertReconciled(w);
});

test('a manually confirmed amount that differs from the quote is never booked', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  const sub = await w.engine.funding.submit(w.employer, { projectId: project.id, providerId: 'vietqr', confirmations });
  const asked = await w.engine.funding.proposeManual(w.fin1, { paymentId: sub.payment.id, bankReference: 'FT26061000124', receivedAmount: 5_000_000 });
  const out = await w.engine.approvals.decide(w.fin2, { approvalId: asked.approvalId, decision: 'APPROVE' });
  assert.equal(out.result.status, 'EXCEPTION');
  assert.equal(await w.custody(), 0);
  assert.equal((await w.engine.projects.get(w.admin, project.id)).status, 'PENDING_FUNDING');
  assert.deepEqual((await w.pending(project.id)).map((e) => e.type), ['FUNDING_AMOUNT_MISMATCH']);
  await assertReconciled(w);
});

test('without a payout integration, a payout is a manual bank transfer: an instruction, then a confirmation by a different person', async () => {
  const w = await makeWorld({ payoutProviderId: 'vietqr' });
  const { project, five } = await w.briefExample();
  await w.readyToPay(five);
  const out = await w.release(project.id, 1);
  assert.deepEqual(out.results.map((r) => r.status), Array(5).fill('MANUAL_REQUIRED'), 'nothing is "paid" because an instruction was created');
  const payouts = (await w.payoutsOf(project.id)).filter((p) => p.round === 1);
  assert.ok(payouts.every((p) => p.manualInstruction?.kind === 'MANUAL_BANK_TRANSFER' && p.manualInstruction.accountLast4));
  assert.ok(payouts.every((p) => !JSON.stringify(p).includes('0123400001')), 'the full account number is not stored on the payout');
  assert.equal(await w.workerOwed(project.id), 5_000_000, 'the workers are still owed until the bank shows the transfer');
  assert.equal(await w.custody(), 5_750_000);

  const [first, second, third] = payouts;
  const shown = await w.engine.payouts.revealDestination(w.fin1, { payoutId: first.id });
  assert.equal(shown.amount, 200_000);
  assert.match(shown.accountNumber, /^01234\d{5}$/);
  await rejectsWith(w.engine.payouts.revealDestination(w.employer, { payoutId: first.id }), ERR.FORBIDDEN);
  const audit = await w.read(async (tx) => tx.list('audit_logs', (a) => a.action === 'payout.destination_revealed'));
  assert.equal(audit.length, 1, 'looking at a bank account number is itself recorded');

  await rejectsWith(w.engine.payouts.confirmManual(w.fin1, { payoutId: first.id, bankReference: 'FT26061100001' }), ERR.SAME_ACTOR);
  await rejectsWith(w.engine.payouts.confirmManual(w.fin2, { payoutId: first.id, bankReference: 'x' }), ERR.INVALID_INPUT);
  await w.engine.payouts.confirmManual(w.fin2, { payoutId: first.id, bankReference: 'FT26061100001' });
  await rejectsWith(w.engine.payouts.confirmManual(w.fin2, { payoutId: second.id, bankReference: 'FT26061100001' }), ERR.UNIQUE_VIOLATION);   // a statement line pays one payout
  await w.engine.payouts.confirmManual(w.fin2, { payoutId: second.id, bankReference: 'FT26061100002' });
  await w.engine.payouts.confirmManual(w.fin2, { payoutId: third.id, outcome: 'FAILED', reason: 'The bank returned the transfer' });
  const states = (await w.payoutsOf(project.id)).filter((p) => p.round === 1).map((p) => p.status);
  assert.deepEqual(states, ['PAID', 'PAID', 'FAILED', 'PROCESSING', 'PROCESSING']);
  assert.equal(await w.workerOwed(project.id), 5_000_000 - 400_000, 'only confirmed transfers reduce what is owed');
  await rejectsWith(w.engine.payouts.confirmManual(w.fin2, { payoutId: first.id, bankReference: 'FT26061100009' }), ERR.INVALID_TRANSITION);
  await assertReconciled(w);
});

test('a manual refund works the same way: started by one administrator, confirmed from the statement by another', async () => {
  const w = await makeWorld();
  const project = await w.draft();
  await w.fund(project.id, { providerId: 'vietqr', transfer: false }).then(async (sub) => {
    const asked = await w.engine.funding.proposeManual(w.fin1, { paymentId: sub.payment.id, bankReference: 'FT26061000125', receivedAmount: 5_750_000 });
    await w.engine.approvals.decide(w.fin2, { approvalId: asked.approvalId, decision: 'APPROVE' });
  });
  await w.engine.cancellation.cancel(w.employer, { projectId: project.id, reason: 'We found another supplier' });
  const [refund] = await w.engine.refunds.list(w.admin, { projectId: project.id });
  const started = await w.engine.refunds.execute(w.fin1, { refundId: refund.id });
  await w.engine.approvals.decide(w.fin2, { approvalId: started.approvalId, decision: 'APPROVE' });
  const waiting = (await w.engine.refunds.list(w.admin, { projectId: project.id }))[0];
  assert.equal(waiting.status, 'REFUND_PENDING', 'an instruction is not a refund');
  assert.equal(await w.refundOwed(project.id), 5_750_000);
  await rejectsWith(w.engine.refunds.confirmManual(w.fin1, { refundId: refund.id, bankReference: 'FT26061200001' }), ERR.SAME_ACTOR);
  await w.engine.refunds.confirmManual(w.admin, { refundId: refund.id, bankReference: 'FT26061200001' });
  assert.equal((await w.engine.refunds.list(w.admin, { projectId: project.id }))[0].status, 'REFUNDED');
  assert.equal(await w.custody(), 0);
  await assertReconciled(w);
});

test('webhooks are rate limited per provider, and the limit is reported, not silently dropped', async () => {
  const w = await makeWorld({ rateLimit: { webhook: { max: 3, windowMs: 60_000 }, default: { max: 100, windowMs: 60_000 } } });
  const hook = w.provider.sim.transferReceived({ reference: 'VWUNKNOWN', amount: 1000 });
  for (let i = 0; i < 3; i += 1) await w.engine.receiveWebhook({ providerId: 'simulated', ...hook });
  await rejectsWith(w.engine.receiveWebhook({ providerId: 'simulated', ...hook }), ERR.RATE_LIMITED);
  assert.equal(await w.read(async (tx) => tx.count('webhook_events')), 1, 'the repeats were recognised as the same event, not stored again');
});
