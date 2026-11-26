// Double-entry, append-only, hash-chained journal.
//
// Every movement of money is ONE entry whose debits equal its credits. Entries are never edited or deleted: a mistake is corrected by a new entry.
// Each entry carries the SHA-256 of the previous one, so changing history anywhere breaks the chain and verifyChain() reports it.
//
// What keeps the different kinds of money apart:
//   • asset:custody                     money held FOR projects (workers' pools, refundable amounts, fees not yet earned)
//   • asset:operating:*                 the company's own money, earmarked into the four budgets (+ a tax set-aside)
//   • liability:*                       what is owed: to workers, to employers (refunds), to the tax authority, to the payment provider
//   • revenue:* / expense:*             the company's income statement
// POSTING_RULES says which accounts each kind of entry may touch. A founder payment cannot debit a project pool, and a
// payout cannot come out of a reserve, because no rule allows it.
import { ERR, SIDE } from './constants.js';
import { fail } from './errors.js';
import { isMoney } from './money.js';
import { hashRecord } from './sha256.js';
import { without } from './util.js';

export const NORMAL_SIDE = Object.freeze({ asset: SIDE.DEBIT, expense: SIDE.DEBIT, liability: SIDE.CREDIT, revenue: SIDE.CREDIT });
export const accountClass = (account) => account.split(':')[0];

const EARMARKS = ['asset:operating:operations', 'asset:operating:founder', 'asset:operating:growth', 'asset:operating:compliance', 'asset:operating:tax'];

export const POSTING_RULES = Object.freeze({
  FUNDING_CONFIRMED: { debit: ['asset:custody'], credit: ['liability:talent_pool:*', 'liability:unearned_fee:*', 'liability:tax_payable', 'revenue:processing_recovery'] },
  PROVIDER_FEE_RECORDED: { debit: ['expense:processing_fees'], credit: ['liability:provider_fees_payable'] },
  FEE_EARNED: { debit: ['liability:unearned_fee:*'], credit: ['revenue:platform_fee'] },
  FEE_SWEEP: { debit: ['asset:operating:unallocated'], credit: ['asset:custody'] },
  PROVIDER_FEE_SETTLED: { debit: ['liability:provider_fees_payable'], credit: ['asset:operating:unallocated'] },
  REVENUE_ALLOCATED: { debit: EARMARKS, credit: ['asset:operating:unallocated'] },
  PAYOUT_APPROVED: { debit: ['liability:talent_pool:*'], credit: ['liability:worker_payable:*'] },
  PAYOUT_PAID: { debit: ['liability:worker_payable:*'], credit: ['asset:custody'] },
  REFUND_APPROVED: { debit: ['liability:talent_pool:*', 'liability:unearned_fee:*', 'liability:tax_payable', 'revenue:platform_fee'], credit: ['liability:refund_payable:*'] },
  REFUND_PAID: { debit: ['liability:refund_payable:*'], credit: ['asset:custody'] },
  DISPUTE_HOLD: { debit: ['liability:talent_pool:*', 'liability:worker_payable:*'], credit: ['liability:dispute_hold:*'] },
  DISPUTE_RELEASE: { debit: ['liability:dispute_hold:*'], credit: ['liability:talent_pool:*', 'liability:worker_payable:*', 'liability:refund_payable:*'] },
  FOUNDER_PAYMENT: { debit: ['expense:founder_compensation'], credit: ['asset:operating:founder'] },
  EXPENSE_BOOKED: {
    debit: ['expense:operations', 'expense:growth', 'expense:compliance', 'expense:income_tax'],
    credit: ['asset:operating:operations', 'asset:operating:growth', 'asset:operating:compliance', 'asset:operating:tax'],
  },
  // Moving earmarked company cash between budgets. The founder budget can only grow through the allocation policy, never by transfer.
  RESERVE_TRANSFER: {
    debit: ['asset:operating:unallocated', 'asset:operating:operations', 'asset:operating:growth', 'asset:operating:compliance', 'asset:operating:tax'],
    credit: ['asset:operating:unallocated', ...EARMARKS],
  },
  TAX_REMITTED: { debit: ['liability:tax_payable'], credit: ['asset:custody'] },
});

const matches = (account, pattern) => (pattern.endsWith(':*') ? account.startsWith(pattern.slice(0, -1)) : account === pattern);
const allowed = (account, patterns) => patterns.some((p) => matches(account, p));

export function createLedger({ clock, ids }) {
  const balanceRow = (tx, account) => tx.get('ledger_balances', account) || { id: account, debit: 0, credit: 0 };

  // Balance on the account's normal side (what a person reading the books expects to see).
  function balance(tx, account) {
    const row = balanceRow(tx, account);
    return NORMAL_SIDE[accountClass(account)] === SIDE.DEBIT ? row.debit - row.credit : row.credit - row.debit;
  }

  function post(tx, { kind, lines, refs = {}, memo = '', actorId = 'system', idempotencyKey = null, currency = 'VND' }) {
    const rule = POSTING_RULES[kind];
    if (!rule) fail(ERR.POSTING_NOT_ALLOWED, `Unknown ledger entry type ${kind}`, { kind });
    if (idempotencyKey) {
      const existing = tx.byUnique('ledger_entries', 'idempotency', idempotencyKey);
      if (existing) return { entry: existing, replayed: true };
    }
    if (!Array.isArray(lines) || lines.length < 2) fail(ERR.UNBALANCED_ENTRY, 'An entry needs at least two lines', { kind });
    let debit = 0;
    let credit = 0;
    for (const l of lines) {
      if (!isMoney(l.amount) || l.amount <= 0) fail(ERR.INVALID_AMOUNT, 'Every ledger line needs a positive whole amount', { kind, line: l });
      if (l.side !== SIDE.DEBIT && l.side !== SIDE.CREDIT) fail(ERR.INVALID_INPUT, 'A line is a DEBIT or a CREDIT', { kind, line: l });
      const patterns = l.side === SIDE.DEBIT ? rule.debit : rule.credit;
      if (!allowed(l.account, patterns)) fail(ERR.POSTING_NOT_ALLOWED, `${kind} may not ${l.side === SIDE.DEBIT ? 'debit' : 'credit'} ${l.account}`, { kind, account: l.account, side: l.side });
      if (l.side === SIDE.DEBIT) debit += l.amount; else credit += l.amount;
    }
    if (debit !== credit) fail(ERR.UNBALANCED_ENTRY, `Debits (${debit}) must equal credits (${credit})`, { kind, debit, credit });

    // Apply to balances and refuse anything that would drive an account below zero.
    const touched = new Map();
    for (const l of lines) {
      const row = touched.get(l.account) || { ...balanceRow(tx, l.account) };
      if (l.side === SIDE.DEBIT) row.debit += l.amount; else row.credit += l.amount;
      touched.set(l.account, row);
    }
    for (const [account, row] of touched) {
      const cls = accountClass(account);
      if (cls !== 'asset' && cls !== 'liability') continue;
      const normal = NORMAL_SIDE[cls] === SIDE.DEBIT ? row.debit - row.credit : row.credit - row.debit;
      if (normal < 0) fail(ERR.NEGATIVE_BALANCE, `${account} cannot go below zero`, { account, wouldBe: normal, kind });
    }

    const head = tx.get('counters', 'ledger_head') || { id: 'ledger_head', hash: '0'.repeat(64) };
    const seq = tx.nextSeq('ledger');
    const body = {
      id: ids.next('led'), seq, kind, currency, lines: lines.map((l) => ({ account: l.account, side: l.side, amount: l.amount })),
      refs, memo, createdAt: new Date(clock.now()).toISOString(), actorId, prevHash: head.hash,
    };
    const entry = tx.insert('ledger_entries', { ...body, idempotencyKey, hash: hashRecord(body) });
    for (const [account, row] of touched) {
      if (tx.get('ledger_balances', account)) tx.update('ledger_balances', account, { debit: row.debit, credit: row.credit });
      else tx.insert('ledger_balances', { id: account, debit: row.debit, credit: row.credit });
    }
    if (tx.get('counters', 'ledger_head')) tx.update('counters', 'ledger_head', { hash: entry.hash, seq });
    else tx.insert('counters', { id: 'ledger_head', hash: entry.hash, seq });
    return { entry, replayed: false };
  }

  // Re-reads the whole journal: recomputes every hash, checks the chain links, and recomputes every balance from the lines.
  function verify(tx) {
    const entries = tx.list('ledger_entries').sort((a, b) => a.seq - b.seq);
    const problems = [];
    let prev = '0'.repeat(64);
    const recomputed = new Map();
    entries.forEach((e, i) => {
      if (e.seq !== i + 1) problems.push({ type: 'SEQUENCE_GAP', seq: e.seq, expected: i + 1 });
      if (e.prevHash !== prev) problems.push({ type: 'CHAIN_BROKEN', seq: e.seq });
      if (hashRecord(without(e, 'hash', 'idempotencyKey', 'rev')) !== e.hash) problems.push({ type: 'HASH_MISMATCH', seq: e.seq });
      prev = e.hash;
      let d = 0; let c = 0;
      for (const l of e.lines) {
        const row = recomputed.get(l.account) || { debit: 0, credit: 0 };
        if (l.side === SIDE.DEBIT) { row.debit += l.amount; d += l.amount; } else { row.credit += l.amount; c += l.amount; }
        recomputed.set(l.account, row);
      }
      if (d !== c) problems.push({ type: 'UNBALANCED', seq: e.seq });
    });
    for (const [account, row] of recomputed) {
      const cached = balanceRow(tx, account);
      if (cached.debit !== row.debit || cached.credit !== row.credit) problems.push({ type: 'BALANCE_MISMATCH', account });
    }
    return { ok: problems.length === 0, entries: entries.length, problems, head: prev };
  }

  const entries = (tx, predicate) => tx.list('ledger_entries', predicate).sort((a, b) => a.seq - b.seq);

  // Sum of one account's lines on one side for entries matching `predicate` (analytics and invariant checks).
  function sumLines(tx, { account, side, predicate = () => true }) {
    let total = 0;
    for (const e of tx.list('ledger_entries')) {
      if (!predicate(e)) continue;
      for (const l of e.lines) if (l.side === side && (typeof account === 'function' ? account(l.account) : l.account === account)) total += l.amount;
    }
    return total;
  }

  return { balance, post, verify, entries, sumLines };
}
