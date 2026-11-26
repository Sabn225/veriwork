// Attempts to cheat, and what PostgreSQL must say to each. Every test runs inside a transaction that the driver rolls back afterwards, on
// top of the data the engine's scenario produced. `expect` is the SQLSTATE the database must raise (null = a control that must succeed);
// `match` must appear in the error's message or constraint name, so a test cannot "pass" for a different reason than the one it names.
//   VW001 ledger rule   VW002 immutable   VW003 no deletes   VW004 balances only via ledger   VW005 state machine   VW006 business rule
const rows = async (db, sql, params = []) => (await db.query(sql, params)).rows;
const one = async (db, sql, params = []) => (await rows(db, sql, params))[0];
const ins = (db, table, data) => db.query(`insert into finance.${table} (id, data) values ($1, $2::jsonb)`, [data.id, JSON.stringify(data)]);
const merge = (db, table, id, patch) => db.query(`update finance.${table} set data = data || $2::jsonb where id = $1`, [id, JSON.stringify(patch)]);
const AT = '2026-03-04T00:00:00.000Z';
const HASH = 'a'.repeat(64);

// the next ledger entry the chain will accept (SQL checks numbering and links; the engine recomputes the SHA-256)
async function ledgerEntry(db, { kind, lines, seqAdd = 1, prevHash = null, idempotencyKey = null, projectId = 'prj_000001' }) {
  const h = await one(db, "select seq::int seq, hash from finance.chain_heads where name = 'ledger'");
  return { id: `led_t${h.seq + seqAdd}`, seq: h.seq + seqAdd, kind, currency: 'VND', lines, refs: { projectId }, memo: 'test', createdAt: AT, actorId: 'tester', prevHash: prevHash || h.hash, idempotencyKey, hash: HASH };
}
const D = (account, amount) => ({ account, side: 'DEBIT', amount });
const C = (account, amount) => ({ account, side: 'CREDIT', amount });

async function tempProject(db, { budget = 1_000_000, roundBps = [2000, 2000, 6000], mutate = (s) => s, id = 'prj_t1' } = {}) {
  await ins(db, 'projects', { id, status: 'DRAFT', employerId: 'emp_t', currency: 'VND', talentBudget: budget, title: 'temp' });
  const fee = Math.floor((budget * 1500 + 5000) / 10000);
  const p1 = Math.floor((budget * roundBps[0]) / 10000);
  const p2 = Math.floor((budget * roundBps[1]) / 10000);
  const snap = mutate({
    id: 'snp_t1', projectId: id, status: 'QUOTED', currency: 'VND', talentBudget: budget, feeRateBps: 1500, platformFeeAmount: fee, minimumFeeApplied: false,
    taxBps: 0, taxAmount: 0, processingFee: 0, employerTotalPayable: budget + fee, pools: [p1, p2, budget - p1 - p2], roundBps, maxParticipants: 5, maxFinalists: 2,
    maxWinners: 1, minValidSubmissions: 1, feeRule: { id: 'fee_x', version: 1, kind: 'DEFAULT', rateBps: 1500, minFee: 0 },
    policyVersions: { fee: 1, payout: 1, settings: 1 }, terms: {}, providerId: 'simulated', createdAt: AT, fundedAt: null, voidedAt: null,
  });
  await ins(db, 'snapshots', snap);
  return { projectId: id, snapshotId: snap.id, snap };
}

async function newDestination(db, { workerId, status = 'VERIFIED', eligibleAt = '2026-03-01T00:00:00.000Z', id = 'dst_t1' }) {
  await ins(db, 'destinations', {
    id, workerId, legalName: 'T', bankCode: 'VCB', accountName: 'T', last4: '9999', ciphertext: 'v1.abcdefgh.ijklmnop', fingerprint: 'b'.repeat(64),
    status: 'UNVERIFIED', active: false, createdAt: AT, eligibleAt, verifiedAt: null, verifiedBy: null, nameMatches: true, supersededAt: null,
  });
  if (status === 'VERIFIED') await merge(db, 'destinations', id, { status: 'VERIFIED', verifiedAt: AT, verifiedBy: 'fin_t' });
  return id;
}

const pendingPayout = (db) => one(db, "select id, worker_id, allocation_id from finance.payouts where status = 'PAYOUT_PENDING' order by id limit 1");

export const tamperTests = [
  // ---- the ledger ------------------------------------------------------------------------------------------------------------------
  { name: 'control: a balanced ledger entry that the posting rules allow is accepted', expect: null,
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'EXPENSE_BOOKED', lines: [D('expense:operations', 1000), C('asset:operating:operations', 1000)] })); } },
  { name: 'ledger entry whose debits and credits differ', expect: 'VW001', match: 'must equal credits',
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'EXPENSE_BOOKED', lines: [D('expense:operations', 1000), C('asset:operating:operations', 900)] })); } },
  { name: 'ledger entry with a fractional amount (money is whole minor units)', expect: 'VW001', match: 'positive whole amount',
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'EXPENSE_BOOKED', lines: [D('expense:operations', 1000.5), C('asset:operating:operations', 1000.5)] })); } },
  { name: 'founder payment drawn from a project pool instead of the founder budget', expect: 'VW001', match: 'may not',
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'FOUNDER_PAYMENT', lines: [D('expense:founder_compensation', 1000), C('liability:talent_pool:prj_000004:3', 1000)] })); } },
  { name: 'moving a worker pool (unearned project money) into platform revenue', expect: 'VW001', match: 'may not',
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'FEE_EARNED', lines: [D('liability:talent_pool:prj_000004:3', 1000), C('revenue:platform_fee', 1000)] })); } },
  { name: 'ledger entry of a kind that does not exist', expect: 'VW001', match: 'unknown ledger entry type',
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'FREE_MONEY', lines: [D('asset:custody', 1000), C('revenue:platform_fee', 1000)] })); } },
  { name: 'ledger entry that breaks the hash chain (wrong previous hash)', expect: 'VW001', match: 'chain would break',
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'EXPENSE_BOOKED', prevHash: 'c'.repeat(64), lines: [D('expense:operations', 1000), C('asset:operating:operations', 1000)] })); } },
  { name: 'ledger entry that skips a sequence number', expect: 'VW001', match: 'sequence must continue',
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'EXPENSE_BOOKED', seqAdd: 2, lines: [D('expense:operations', 1000), C('asset:operating:operations', 1000)] })); } },
  { name: 'paying a worker more than is held (the account would go below zero)', expect: '23514', match: 'ledger_balances_overdraft_chk',
    run: async (db) => { await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'PAYOUT_PAID', lines: [D('liability:worker_payable:prj_000004', 999_999_999), C('asset:custody', 999_999_999)] })); } },
  { name: 'the same ledger idempotency key twice (a replayed payment)', expect: '23505', match: 'ledger_entries_idempotency',
    run: async (db) => {
      const e = await one(db, "select data->>'idempotencyKey' k from finance.ledger_entries where data->>'idempotencyKey' is not null limit 1");
      await ins(db, 'ledger_entries', await ledgerEntry(db, { kind: 'EXPENSE_BOOKED', idempotencyKey: e.k, lines: [D('expense:operations', 1000), C('asset:operating:operations', 1000)] }));
    } },
  { name: 'editing a ledger entry', expect: 'VW002', match: 'cannot be changed',
    run: async (db) => { await db.query("update finance.ledger_entries set data = jsonb_set(data, '{memo}', '\"edited\"') where seq = 1"); } },
  { name: 'deleting a ledger entry', expect: 'VW003', match: 'never deleted',
    run: async (db) => { await db.query('delete from finance.ledger_entries where seq = 1'); } },
  { name: 'truncating the audit trail', expect: 'VW003', match: 'truncated',
    run: async (db) => { await db.query('truncate finance.audit_logs'); } },
  { name: 'editing an audit entry', expect: 'VW002', match: 'cannot be changed',
    run: async (db) => { await db.query("update finance.audit_logs set data = jsonb_set(data, '{actorId}', '\"someone_else\"') where seq = 1"); } },
  { name: 'writing a running balance directly', expect: 'VW004', match: 'maintained by the ledger',
    run: async (db) => { await db.query("update finance.ledger_balances set credit = credit + 1000000 where id = 'liability:talent_pool:prj_000001:3'"); } },
  { name: 'inventing a balance row', expect: 'VW004', match: 'maintained by the ledger',
    run: async (db) => { await db.query("insert into finance.ledger_balances (id, debit, credit) values ('asset:custody:hidden', 1, 0)"); } },

  // ---- history that must not change --------------------------------------------------------------------------------------------------
  { name: 'changing the amount a worker earned (allocation)', expect: 'VW002', match: 'amount',
    run: async (db) => { await db.query("update finance.allocations set data = jsonb_set(data, '{amount}', '1') where id = (select id from finance.allocations limit 1)"); } },
  { name: 'changing the amount of a payout', expect: 'VW002', match: 'amount',
    run: async (db) => { await db.query("update finance.payouts set data = jsonb_set(data, '{amount}', '1') where id = (select id from finance.payouts limit 1)"); } },
  { name: 'rewriting a published fee policy', expect: 'VW002', match: 'cannot be changed',
    run: async (db) => { await db.query("update finance.fee_policies set data = jsonb_set(data, '{rateBps}', '0') where version = 1"); } },
  { name: 'rewriting an evaluation', expect: 'VW002', match: 'cannot be changed',
    run: async (db) => { await db.query("update finance.evaluations set data = jsonb_set(data, '{result}', '\"INVALID\"') where id = (select id from finance.evaluations limit 1)"); } },
  { name: 'rewriting a revenue allocation', expect: 'VW002', match: 'cannot be changed',
    run: async (db) => { await db.query("update finance.revenue_allocations set data = jsonb_set(data, '{gross}', '1') where id = (select id from finance.revenue_allocations limit 1)"); } },
  { name: 'deleting a payout', expect: 'VW003', match: 'never deleted',
    run: async (db) => { await db.query('delete from finance.payouts'); } },
  { name: 'raising a funded project\'s worker budget', expect: 'VW002', match: 'locked',
    run: async (db) => { await db.query("update finance.projects set data = jsonb_set(data, '{talentBudget}', '9000000') where id = 'prj_000001'"); } },
  { name: 'rewriting the fee charged on a funded project', expect: 'VW002', match: 'platformFeeAmount',
    run: async (db) => { await db.query("update finance.snapshots set data = jsonb_set(data, '{platformFeeAmount}', '1') where project_id = 'prj_000001' and status = 'FUNDED'"); } },
  { name: 'changing the amount of a payment', expect: 'VW002', match: 'amount',
    run: async (db) => { await db.query("update finance.payments set data = jsonb_set(data, '{amount}', '1') where id = (select id from finance.payments limit 1)"); } },
  { name: 'rewriting what a payment confirmed', expect: 'VW002', match: 'confirmedAmount',
    run: async (db) => { await db.query("update finance.payments set data = jsonb_set(data, '{confirmedAmount}', '1') where data->>'confirmedAmount' is not null and id = (select id from finance.payments where data->>'confirmedAmount' is not null limit 1)"); } },
  { name: 'removing evidence from a dispute', expect: 'VW002', match: 'closed',
    run: async (db) => { await db.query("update finance.disputes set data = jsonb_set(data, '{evidence}', '[]') where id = (select id from finance.disputes limit 1)"); } },
  { name: 'changing the signature of an issued record', expect: 'VW002', match: 'signature',
    run: async (db) => { await db.query("update finance.records set data = jsonb_set(data, '{signature}', '\"forged\"') where id = (select id from finance.records where status = 'ISSUED' limit 1)"); } },
  { name: 'editing a revoked record', expect: 'VW002', match: 'revoked',
    run: async (db) => {
      const r = await one(db, "select id from finance.records where status = 'ISSUED' limit 1");
      await merge(db, 'records', r.id, { status: 'REVOKED', revokedAt: AT, revokedReason: 'Issued by mistake', revokedBy: 'adm_t' });
      await merge(db, 'records', r.id, { revokedReason: 'Changed my mind' });
    } },
  { name: 'editing the posting rules', expect: 'VW002', match: 'reference data',
    run: async (db) => { await db.query("update finance.posting_rules set account = 'liability:talent_pool:' where kind = 'FEE_EARNED'"); } },
  { name: 'removing an edge from a state machine', expect: 'VW003', match: 'never deleted',
    run: async (db) => { await db.query("delete from finance.valid_transitions where machine = 'payout' and from_status = 'PROCESSING'"); } },

  // ---- state machines ----------------------------------------------------------------------------------------------------------------
  { name: 'a paid payout cannot go back to pending', expect: 'VW005', match: 'cannot go from PAID',
    run: async (db) => { await db.query("update finance.payouts set data = jsonb_set(data, '{status}', '\"PAYOUT_PENDING\"') where status = 'PAID' and id = (select id from finance.payouts where status = 'PAID' limit 1)"); } },
  { name: 'a payout cannot be created already PAID', expect: 'VW005', match: 'cannot be created as PAID',
    run: async (db) => {
      const p = await one(db, 'select data from finance.payouts limit 1');
      await ins(db, 'payouts', { ...p.data, id: 'pyo_t1', attempt: 9, idempotencyKey: 'payout:t:9', status: 'PAID' });
    } },
  { name: 'a draft project cannot jump to COMPLETED', expect: 'VW005', match: 'cannot go from DRAFT to COMPLETED',
    run: async (db) => { await tempProject(db); await merge(db, 'projects', 'prj_t1', { status: 'COMPLETED' }); } },
  { name: 'a project cannot become FUNDED before the funding is booked', expect: 'VW006', match: 'before the funding is booked',
    run: async (db) => {
      const { projectId, snapshotId } = await tempProject(db);
      await merge(db, 'projects', projectId, { status: 'PENDING_FUNDING', snapshotId });
      await merge(db, 'projects', projectId, { status: 'FUNDED', fundedAt: AT });
    } },

  // ---- quotes and funding ------------------------------------------------------------------------------------------------------------
  { name: 'control: a correct quote (budget + 15% fee, pools 20/20/60) is accepted', expect: null, run: async (db) => { await tempProject(db); } },
  { name: 'a quote whose total is not budget + fee + tax + processing', expect: '23514', match: 'snapshots_total_chk',
    run: async (db) => { await tempProject(db, { mutate: (s) => ({ ...s, employerTotalPayable: s.employerTotalPayable + 1 }) }); } },
  { name: 'a quote that takes the fee out of the worker budget (pools do not add up to the budget)', expect: '23514', match: 'snapshots_pools_chk',
    run: async (db) => { await tempProject(db, { mutate: (s) => ({ ...s, pools: [s.pools[0], s.pools[1], s.pools[2] - s.platformFeeAmount] }) }); } },
  { name: 'a quote with a fee that is not 15% of the budget', expect: '23514', match: 'snapshots_fee_chk',
    run: async (db) => { await tempProject(db, { mutate: (s) => ({ ...s, platformFeeAmount: s.platformFeeAmount + 1, employerTotalPayable: s.employerTotalPayable + 1 }) }); } },
  { name: 'a quote whose round percentages do not add up to 100%', expect: '23514', match: 'snapshots_rounds_chk',
    run: async (db) => { await tempProject(db, { mutate: (s) => ({ ...s, roundBps: [2000, 2000, 5000] }) }); } },
  { name: 'a quote that gives round 3 less than the policy minimum (30%)', expect: 'VW006', match: 'below the minimums',
    run: async (db) => { await tempProject(db, { roundBps: [4000, 4000, 2000] }); } },
  { name: 'a quote for more than 5 participants', expect: 'VW006', match: 'participant limits exceed',
    run: async (db) => { await tempProject(db, { mutate: (s) => ({ ...s, maxParticipants: 6 }) }); } },
  { name: 'a payment that is not the quoted total', expect: 'VW006', match: 'must equal the quoted total',
    run: async (db) => {
      const { projectId, snapshotId, snap } = await tempProject(db);
      await ins(db, 'payments', { id: 'pay_t1', projectId, snapshotId, employerId: 'emp_t', amount: snap.employerTotalPayable - 1, currency: 'VND', status: 'CREATED', providerId: 'simulated', providerRef: 'x1', reference: 'VWT1', createdAt: AT });
    } },
  { name: 'a payment counted as collected without a confirmed amount', expect: '23514', match: 'payments_collected_chk',
    run: async (db) => {
      const { projectId, snapshotId, snap } = await tempProject(db);
      await ins(db, 'payments', { id: 'pay_t1', projectId, snapshotId, employerId: 'emp_t', amount: snap.employerTotalPayable, currency: 'VND', status: 'CREATED', providerId: 'simulated', providerRef: 'x1', reference: 'VWT1', createdAt: AT });
      await merge(db, 'payments', 'pay_t1', { status: 'PENDING' });
      await merge(db, 'payments', 'pay_t1', { status: 'CONFIRMED' });
    } },

  // ---- earning and paying ------------------------------------------------------------------------------------------------------------
  { name: 'an allocation that would exceed the round pool', expect: 'VW006', match: 'cannot be exceeded',
    run: async (db) => {
      const a = await one(db, "select data from finance.allocations where round = 1 and project_id = 'prj_000001' limit 1");
      await ins(db, 'allocations', { ...a.data, id: 'alc_t1', kind: 'EXTRA', amount: 1, status: 'ALLOCATED', payoutId: null });
    } },
  { name: 'an allocation in a project that was never funded', expect: 'VW006', match: 'before the project is funded',
    run: async (db) => {
      const { projectId } = await tempProject(db);
      const a = await one(db, 'select data from finance.allocations limit 1');
      await ins(db, 'allocations', { ...a.data, id: 'alc_t1', projectId, status: 'ALLOCATED', payoutId: null });
    } },
  { name: 'a payout that does not equal its allocation', expect: 'VW006', match: 'exactly its allocation',
    run: async (db) => {
      const p = await one(db, 'select data from finance.payouts limit 1');
      await ins(db, 'payouts', { ...p.data, id: 'pyo_t1', attempt: 9, idempotencyKey: 'payout:t:9', status: 'PAYOUT_PENDING', amount: p.data.amount + 1, paidAt: null, destinationId: null });
    } },
  { name: 'paying the same allocation twice (a second live attempt)', expect: '23505', match: 'payouts_one_live_attempt',
    run: async (db) => {
      const p = await one(db, "select data from finance.payouts where status = 'PAID' limit 1");
      await ins(db, 'payouts', { ...p.data, id: 'pyo_t1', attempt: 9, idempotencyKey: 'payout:t:9', status: 'PAYOUT_PENDING', paidAt: null, destinationId: null, processingAt: null });
    } },
  { name: 'control: a payout to the worker\'s own verified destination after cooling is accepted', expect: null,
    run: async (db) => {
      const p = await pendingPayout(db);
      const d = await newDestination(db, { workerId: p.worker_id });
      await merge(db, 'payouts', p.id, { status: 'PROCESSING', processingAt: AT, destinationId: d, releasedBy: 'fin_t', providerId: 'simulated' });
    } },
  { name: 'a payout sent to someone else\'s bank account', expect: 'VW006', match: 'verified payout destination',
    run: async (db) => {
      const p = await pendingPayout(db);
      const d = await newDestination(db, { workerId: 'wrk_somebody_else' });
      await merge(db, 'payouts', p.id, { status: 'PROCESSING', processingAt: AT, destinationId: d, releasedBy: 'fin_t', providerId: 'simulated' });
    } },
  { name: 'a payout sent to an account nobody verified', expect: 'VW006', match: 'verified payout destination',
    run: async (db) => {
      const p = await pendingPayout(db);
      const d = await newDestination(db, { workerId: p.worker_id, status: 'UNVERIFIED' });
      await merge(db, 'payouts', p.id, { status: 'PROCESSING', processingAt: AT, destinationId: d, releasedBy: 'fin_t', providerId: 'simulated' });
    } },
  { name: 'a payout released while the new account is still in its cooling period', expect: 'VW006', match: 'cooling period',
    run: async (db) => {
      const p = await pendingPayout(db);
      const d = await newDestination(db, { workerId: p.worker_id, eligibleAt: '2026-03-05T00:00:00.000Z' });
      await merge(db, 'payouts', p.id, { status: 'PROCESSING', processingAt: AT, destinationId: d, releasedBy: 'fin_t', providerId: 'simulated' });
    } },
  { name: 'a bank account stored as a plain number instead of ciphertext', expect: '23514', match: 'destinations_cipher_chk',
    run: async (db) => {
      await ins(db, 'destinations', { id: 'dst_t1', workerId: 'wrk_t', legalName: 'T', bankCode: 'VCB', accountName: 'T', last4: '0001', ciphertext: '099900000001', fingerprint: 'b'.repeat(64), status: 'UNVERIFIED', active: false, createdAt: AT, eligibleAt: AT });
    } },
  { name: 'two live payout destinations for one worker', expect: '23505', match: 'destinations_one_active_per_worker',
    run: async (db) => {
      const d = await one(db, 'select data from finance.destinations where active limit 1');
      await ins(db, 'destinations', { ...d.data, id: 'dst_t2', status: 'UNVERIFIED', verifiedAt: null, verifiedBy: null });
    } },
  { name: 'a refund larger than what the employer paid', expect: 'VW006', match: 'exceed what was paid',
    run: async (db) => {
      const p = await one(db, 'select id, project_id from finance.payments where confirmed_amount is not null limit 1');
      await ins(db, 'refunds', { id: 'rfd_t1', projectId: p.project_id, paymentId: p.id, employerId: 'emp_1', kind: 'PARTIAL', amount: 99_999_999, components: { pools: [99_999_999, 0, 0], fee: 0, tax: 0 }, status: 'REFUND_PENDING', idempotencyKey: 'refund:t1', createdAt: AT });
    } },

  // ---- revenue and the founder ------------------------------------------------------------------------------------------------------------
  { name: 'a revenue allocation whose gross does not match what the ledger earned', expect: 'VW006', match: 'do not match the ledger',
    run: async (db) => {
      await ins(db, 'revenue_allocations', { id: 'ral_t1', projectId: 'prj_000001', sweepId: 'sweep-9', currency: 'VND', gross: 1000, providerFees: 0, net: 1000, taxSetAside: 0, distributable: 1000, shares: { operations: 350, founder: 300, growth: 200, compliance: 150 }, shortfall: 0, policyVersion: 1, bps: { operations: 3500, founder: 3000, growth: 2000, compliance: 1500 }, month: '2026-03', at: AT });
    } },
  { name: 'a revenue allocation for a project that is not finished', expect: 'VW006', match: 'only when the project is finished',
    run: async (db) => {
      const p = await one(db, "select id from finance.projects where status not in ('COMPLETED','CANCELLED') limit 1");
      await ins(db, 'revenue_allocations', { id: 'ral_t1', projectId: p.id, sweepId: 'sweep-9', currency: 'VND', gross: 1000, providerFees: 0, net: 1000, taxSetAside: 0, distributable: 1000, shares: { operations: 350, founder: 300, growth: 200, compliance: 150 }, shortfall: 0, policyVersion: 1, bps: { operations: 3500, founder: 3000, growth: 2000, compliance: 1500 }, month: '2026-03', at: AT });
    } },
  { name: 'a revenue split that leaves one unit unaccounted for (750,000 split 262,500 / 225,000 / 150,000 / 112,499)', expect: '23514', match: 'revenue_allocations_split_chk',
    run: async (db) => {
      await ins(db, 'revenue_allocations', { id: 'ral_t1', projectId: 'prj_000001', sweepId: 'sweep-9', currency: 'VND', gross: 750000, providerFees: 0, net: 750000, taxSetAside: 0, distributable: 750000, shares: { operations: 262500, founder: 225000, growth: 150000, compliance: 112499 }, shortfall: 0, policyVersion: 1, bps: { operations: 3500, founder: 3000, growth: 2000, compliance: 1500 }, month: '2026-03', at: AT });
    } },
  { name: 'control: the brief\'s 750,000 fee split 262,500 / 225,000 / 150,000 / 112,500 is accepted as a second allocation row', expect: null,
    run: async (db) => {
      await ins(db, 'revenue_allocations', { id: 'ral_t1', projectId: 'prj_000001', sweepId: 'sweep-9', currency: 'VND', gross: 750000, providerFees: 0, net: 750000, taxSetAside: 0, distributable: 750000, shares: { operations: 262500, founder: 225000, growth: 150000, compliance: 112500 }, shortfall: 0, policyVersion: 1, bps: { operations: 3500, founder: 3000, growth: 2000, compliance: 1500 }, month: '2026-03', at: AT });
    } },
  { name: 'a founder payment with no ledger entry behind it', expect: 'VW006', match: 'backed by a founder-budget ledger entry',
    run: async (db) => {
      const e = await one(db, "select id from finance.ledger_entries where kind = 'FEE_SWEEP' limit 1");
      await ins(db, 'founder_ledger', { id: 'fnd_t1', seq: 99, type: 'PAYMENT', amount: 1000, month: '2026-03', ledgerEntryId: e.id, at: AT, proposedBy: 'fdr_1', approvedBy: 'fin_1' });
    } },
  { name: 'a founder who approves their own payment', expect: '23514', match: 'founder_ledger_shape_chk',
    run: async (db) => {
      const e = await one(db, "select id from finance.ledger_entries where kind = 'FOUNDER_PAYMENT' limit 1");
      await ins(db, 'founder_ledger', { id: 'fnd_t1', seq: 99, type: 'PAYMENT', amount: 100000, month: '2026-03', ledgerEntryId: e.id, at: AT, proposedBy: 'fdr_1', approvedBy: 'fdr_1' });
    } },
  { name: 'a founder accrual that is not the founder share of its allocation', expect: 'VW006', match: 'founder share',
    run: async (db) => {
      const a = await one(db, 'select id from finance.revenue_allocations limit 1');
      await ins(db, 'founder_ledger', { id: 'fnd_t1', seq: 99, type: 'ACCRUAL', amount: 1, month: '2026-03', allocationId: a.id, at: AT });
    } },

  // ---- two people ---------------------------------------------------------------------------------------------------------------------
  { name: 'control: a different person approves in time', expect: null,
    run: async (db) => {
      await ins(db, 'approvals', { id: 'apr_t1', kind: 'FOUNDER_PAYMENT', payload: {}, summary: 't', amount: 1000, makerId: 'fdr_1', makerRole: 'founder', status: 'PENDING', createdAt: AT, expiresAt: '2026-03-11T00:00:00.000Z', decidedBy: null, decidedAt: null, decisionReason: null, result: null });
      await merge(db, 'approvals', 'apr_t1', { status: 'APPROVED', decidedBy: 'fin_1', decidedAt: '2026-03-05T00:00:00.000Z', decisionReason: 'ok' });
    } },
  { name: 'approving your own request (maker = checker)', expect: '23514', match: 'approvals_maker_checker_chk',
    run: async (db) => {
      await ins(db, 'approvals', { id: 'apr_t1', kind: 'FOUNDER_PAYMENT', payload: {}, summary: 't', amount: 1000, makerId: 'fdr_1', makerRole: 'founder', status: 'PENDING', createdAt: AT, expiresAt: '2026-03-11T00:00:00.000Z', decidedBy: null, decidedAt: null, decisionReason: null, result: null });
      await merge(db, 'approvals', 'apr_t1', { status: 'APPROVED', decidedBy: 'fdr_1', decidedAt: '2026-03-05T00:00:00.000Z' });
    } },
  { name: 'approving a request after it expired', expect: '23514', match: 'approvals_ttl_chk',
    run: async (db) => {
      await ins(db, 'approvals', { id: 'apr_t1', kind: 'FOUNDER_PAYMENT', payload: {}, summary: 't', amount: 1000, makerId: 'fdr_1', makerRole: 'founder', status: 'PENDING', createdAt: AT, expiresAt: '2026-03-11T00:00:00.000Z', decidedBy: null, decidedAt: null, decisionReason: null, result: null });
      await merge(db, 'approvals', 'apr_t1', { status: 'APPROVED', decidedBy: 'fin_1', decidedAt: '2026-03-12T00:00:00.000Z' });
    } },
  { name: 'refusing a request without saying why', expect: '23514', match: 'approvals_reason_chk',
    run: async (db) => {
      await ins(db, 'approvals', { id: 'apr_t1', kind: 'FOUNDER_PAYMENT', payload: {}, summary: 't', amount: 1000, makerId: 'fdr_1', makerRole: 'founder', status: 'PENDING', createdAt: AT, expiresAt: '2026-03-11T00:00:00.000Z', decidedBy: null, decidedAt: null, decisionReason: null, result: null });
      await merge(db, 'approvals', 'apr_t1', { status: 'REJECTED', decidedBy: 'fin_1', decidedAt: '2026-03-05T00:00:00.000Z', decisionReason: 'no' });
    } },
  { name: 'deleting an approval', expect: 'VW003', match: 'never deleted',
    run: async (db) => { await db.query('delete from finance.approvals'); } },

  // ---- rights, webhooks, shape --------------------------------------------------------------------------------------------------------
  { name: 'granting usage rights before the final payout is PAID', expect: 'VW006', match: 'only after the final payout is PAID',
    run: async (db) => {
      const a = await one(db, "select a.id, a.submission_id, a.project_id, a.worker_id from finance.allocations a where a.round = 1 limit 1");
      await ins(db, 'licenses', { id: 'lic_t1', projectId: a.project_id, submissionId: a.submission_id, workerId: a.worker_id, employerId: 'emp_1', model: 'ASSIGNMENT', basis: 'FINAL_DELIVERY_PAID', allocationId: a.id, grantedAt: AT, evidenceRef: null });
    } },
  { name: 'the same webhook event received twice', expect: '23505', match: 'webhook_events_unique',
    run: async (db) => {
      const e = await one(db, 'select data from finance.webhook_events limit 1');
      await ins(db, 'webhook_events', { ...e.data, id: 'whe_t1' });
    } },
  { name: 'money written as a decimal (100.5)', expect: '22P02', match: 'invalid input syntax',
    run: async (db) => {
      const a = await one(db, 'select data from finance.allocations limit 1');
      await ins(db, 'allocations', { ...a.data, id: 'alc_t1', amount: 100.5, status: 'ALLOCATED', payoutId: null });
    } },
  { name: 'a record with no amount', expect: '23502', match: 'null value',
    run: async (db) => {
      const a = await one(db, 'select data from finance.allocations limit 1');
      const rest = { ...a.data };
      delete rest.amount;
      await ins(db, 'allocations', { ...rest, id: 'alc_t1', status: 'ALLOCATED', payoutId: null });
    } },
  { name: 'a record whose id differs from its row', expect: '23514', match: 'notifications_data_chk',
    run: async (db) => { await db.query('insert into finance.notifications (id, data) values ($1, $2::jsonb)', ['ntf_t1', JSON.stringify({ id: 'ntf_other', userId: 'wrk_1', kind: 'x', at: AT, read: false })]); } },
];
