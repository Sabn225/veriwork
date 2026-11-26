import test from 'node:test';
import assert from 'node:assert/strict';
import { createInMemoryStore } from '../store.js';
import { createLedger } from '../ledger.js';
import { createAudit } from '../audit.js';
import { fixedClock } from '../clock.js';
import { sequentialIds } from '../ids.js';
import { ACCT, pool, workerPayable, unearnedFee } from '../constants.js';
import { FinanceError } from '../errors.js';

const world = () => {
  const store = createInMemoryStore();
  const clock = fixedClock();
  const ids = sequentialIds();
  return { store, clock, ids, ledger: createLedger({ clock, ids }), audit: createAudit({ clock, ids }) };
};
const D = (account, amount) => ({ account, side: 'DEBIT', amount });
const C = (account, amount) => ({ account, side: 'CREDIT', amount });
const fund = (ledger, tx, amount = 1000, key = null) => ledger.post(tx, {
  kind: 'FUNDING_CONFIRMED', idempotencyKey: key, refs: { projectId: 'p1' },
  lines: [D(ACCT.CUSTODY, amount), C(pool('p1', 1), amount - 300), C(unearnedFee('p1'), 300)],
});
const rejects = (promise, code) => assert.rejects(promise, (e) => e instanceof FinanceError && e.code === code, `expected ${code}`);

test('ledger: a balanced entry updates balances; debits must equal credits', async () => {
  const { store, ledger } = world();
  await store.tx(async (tx) => {
    fund(ledger, tx);
    assert.equal(ledger.balance(tx, ACCT.CUSTODY), 1000);
    assert.equal(ledger.balance(tx, pool('p1', 1)), 700);
    assert.equal(ledger.balance(tx, unearnedFee('p1')), 300);
  });
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'FUNDING_CONFIRMED', lines: [D(ACCT.CUSTODY, 100), C(pool('p1', 1), 90)] })), 'UNBALANCED_ENTRY');
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'FUNDING_CONFIRMED', lines: [D(ACCT.CUSTODY, 0), C(pool('p1', 1), 0)] })), 'INVALID_AMOUNT');
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'FUNDING_CONFIRMED', lines: [D(ACCT.CUSTODY, 1.5), C(pool('p1', 1), 1.5)] })), 'INVALID_AMOUNT');
});

test('ledger: posting rules keep founder money, worker money and revenue apart', async () => {
  const { store, ledger } = world();
  await store.tx(async (tx) => { fund(ledger, tx); });
  // a founder payment may not be paid out of a project pool or from custody
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'FOUNDER_PAYMENT', lines: [D(ACCT.EXP_FOUNDER, 100), C(pool('p1', 1), 100)] })), 'POSTING_NOT_ALLOWED');
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'FOUNDER_PAYMENT', lines: [D(ACCT.EXP_FOUNDER, 100), C(ACCT.CUSTODY, 100)] })), 'POSTING_NOT_ALLOWED');
  // revenue allocation may only draw on the company's own unallocated cash, never on custody or a pool
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'REVENUE_ALLOCATED', lines: [D(ACCT.OP_FOUNDER, 100), C(ACCT.CUSTODY, 100)] })), 'POSTING_NOT_ALLOWED');
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'REVENUE_ALLOCATED', lines: [D(ACCT.OP_FOUNDER, 100), C(pool('p1', 1), 100)] })), 'POSTING_NOT_ALLOWED');
  // the founder budget cannot be topped up by a reserve transfer
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'RESERVE_TRANSFER', lines: [D(ACCT.OP_FOUNDER, 10), C(ACCT.OP_UNALLOCATED, 10)] })), 'POSTING_NOT_ALLOWED');
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'NOT_A_KIND', lines: [] })), 'POSTING_NOT_ALLOWED');
});

test('ledger: no account can go negative (a pool cannot pay out more than it holds)', async () => {
  const { store, ledger } = world();
  await store.tx(async (tx) => { fund(ledger, tx); });
  await rejects(store.tx(async (tx) => ledger.post(tx, {
    kind: 'PAYOUT_APPROVED', lines: [D(pool('p1', 1), 701), C(workerPayable('p1'), 701)],
  })), 'NEGATIVE_BALANCE');
  await store.tx(async (tx) => ledger.post(tx, { kind: 'PAYOUT_APPROVED', lines: [D(pool('p1', 1), 700), C(workerPayable('p1'), 700)] }));
  await rejects(store.tx(async (tx) => ledger.post(tx, { kind: 'PAYOUT_APPROVED', lines: [D(pool('p1', 1), 1), C(workerPayable('p1'), 1)] })), 'NEGATIVE_BALANCE');
});

test('ledger: an idempotency key makes a repeated posting a no-op', async () => {
  const { store, ledger } = world();
  await store.tx(async (tx) => {
    const a = fund(ledger, tx, 1000, 'fund:1');
    const b = fund(ledger, tx, 1000, 'fund:1');
    assert.equal(a.replayed, false);
    assert.equal(b.replayed, true);
    assert.equal(a.entry.id, b.entry.id);
    assert.equal(ledger.balance(tx, ACCT.CUSTODY), 1000);
  });
});

test('ledger: a failing transaction rolls back every posting made inside it', async () => {
  const { store, ledger } = world();
  await rejects(store.tx(async (tx) => {
    fund(ledger, tx);
    throw new FinanceError('BOOM', 'step 2 failed');
  }), 'BOOM');
  await store.read(async (tx) => {
    assert.equal(ledger.balance(tx, ACCT.CUSTODY), 0);
    assert.equal(tx.count('ledger_entries'), 0);
    assert.equal(ledger.verify(tx).ok, true);
  });
});

test('ledger: the hash chain detects edited history', async () => {
  const { store, ledger } = world();
  await store.tx(async (tx) => { fund(ledger, tx, 1000); fund(ledger, tx, 2000); fund(ledger, tx, 3000); });
  await store.read(async (tx) => { assert.deepEqual(ledger.verify(tx), { ok: true, entries: 3, problems: [], head: tx.get('counters', 'ledger_head').hash }); });
  const first = (await store.read(async (tx) => tx.list('ledger_entries')))[0];
  store.__tamper('ledger_entries', first.id, { memo: 'edited later' });
  const report = await store.read(async (tx) => ledger.verify(tx));
  assert.equal(report.ok, false);
  assert.ok(report.problems.some((p) => p.type === 'HASH_MISMATCH' && p.seq === 1));
});

test('ledger: a changed balance cache is caught by recomputing from the lines', async () => {
  const { store, ledger } = world();
  await store.tx(async (tx) => { fund(ledger, tx); });
  store.__tamper('ledger_balances', ACCT.CUSTODY, { debit: 999_999 });
  const report = await store.read(async (tx) => ledger.verify(tx));
  assert.ok(report.problems.some((p) => p.type === 'BALANCE_MISMATCH' && p.account === ACCT.CUSTODY));
});

test('store: immutable fields, unique constraints, optimistic locking and serialised transactions', async () => {
  const { store } = world();
  await store.tx(async (tx) => {
    tx.insert('payouts', { id: 'po1', allocationId: 'al1', attempt: 1, amount: 100, status: 'PAYOUT_PENDING', idempotencyKey: 'k1' });
  });
  // the amount of an approved payout cannot change
  await rejects(store.tx(async (tx) => tx.update('payouts', 'po1', { amount: 999 })), 'IMMUTABLE');
  // its status can
  await store.tx(async (tx) => tx.update('payouts', 'po1', { status: 'PROCESSING' }));
  // the same allocation attempt, or the same idempotency key, cannot be inserted twice
  await rejects(store.tx(async (tx) => tx.insert('payouts', { id: 'po2', allocationId: 'al1', attempt: 1, amount: 100, status: 'PAYOUT_PENDING', idempotencyKey: 'k2' })), 'UNIQUE_VIOLATION');
  await rejects(store.tx(async (tx) => tx.insert('payouts', { id: 'po3', allocationId: 'al2', attempt: 1, amount: 100, status: 'PAYOUT_PENDING', idempotencyKey: 'k1' })), 'UNIQUE_VIOLATION');
  // optimistic locking
  const v = await store.read(async (tx) => tx.get('payouts', 'po1').rev);
  await rejects(store.tx(async (tx) => tx.update('payouts', 'po1', { status: 'PAID' }, { expectVersion: v - 1 })), 'VERSION_CONFLICT');
  // evaluations are append-only
  await store.tx(async (tx) => tx.insert('evaluations', { id: 'ev1', ok: true }));
  await rejects(store.tx(async (tx) => tx.update('evaluations', 'ev1', { ok: false })), 'IMMUTABLE');

  // two transactions started at the same moment run one after the other
  const order = [];
  const slow = store.tx(async (tx) => { order.push('a:start'); await new Promise((r) => setTimeout(r, 20)); tx.insert('notifications', { id: 'n1' }); order.push('a:end'); });
  const fast = store.tx(async (tx) => { order.push('b:start'); tx.insert('notifications', { id: 'n2' }); order.push('b:end'); });
  await Promise.all([slow, fast]);
  assert.deepEqual(order, ['a:start', 'a:end', 'b:start', 'b:end']);
});

test('audit: entries chain together and tampering is detected', async () => {
  const { store, audit } = world();
  await store.tx(async (tx) => {
    audit.log(tx, { actor: { id: 'u1', role: 'admin' }, action: 'policy.publish', entity: 'fee_policy', entityId: 'f1', after: { rateBps: 1500 } });
    audit.log(tx, { actor: { id: 'u2', role: 'finance_admin' }, action: 'refund.decide', entity: 'refund', entityId: 'r1', reason: 'duplicate payment' });
  });
  assert.equal((await store.read(async (tx) => audit.verify(tx))).ok, true);
  const rows = await store.read(async (tx) => tx.list('audit_logs'));
  store.__tamper('audit_logs', rows[0].id, { actorId: 'someone-else' });
  const bad = await store.read(async (tx) => audit.verify(tx));
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'LEDGER_TAMPERED');
});
