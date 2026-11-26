-- =====================================================================================================================================
-- 0003  Wellchance finance engine: read-only reconciliation and reporting views
--
-- These answer, from the database alone, the questions an auditor or the founder dashboard asks:
--   where is the money (custody vs. the company's own cash), what does each project still hold, what is owed to workers, what revenue was
--   earned and how it was split, what the founder compensation reserve holds, and what needs a person's attention.
--
-- Nothing here writes. The same figures are computed by the engine (engine/analytics.js); finance.v_invariants must agree with the engine's
-- reconciliation, and db/validate checks that it does.
--
-- Two rules the views make visible:
--   - client money is never company cash: finance.v_company_cash counts ONLY the company's own operating accounts, never asset:custody;
--   - nothing unpaid or merely authorised is revenue: revenue exists only after the fee is earned (round 1 started), and is moved out of
--     custody only by a sweep.
-- =====================================================================================================================================

create view finance.v_account_balances as
select b.id as account, b.account_class, b.debit, b.credit,
       case when b.account_class in ('asset', 'expense') then b.debit - b.credit else b.credit - b.debit end as balance
from finance.ledger_balances b;

create view finance.v_trial_balance as
select count(*)::int as accounts,
       coalesce(sum(debit), 0)::bigint as total_debit,
       coalesce(sum(credit), 0)::bigint as total_credit,
       coalesce(sum(debit), 0) = coalesce(sum(credit), 0) as balanced
from finance.ledger_balances;

-- Running balances recomputed from the journal lines. Any row here means the stored balance disagrees with the entries.
create view finance.v_balance_mismatch as
with lines as (
  select l.account,
         coalesce(sum(l.amount) filter (where l.side = 'DEBIT'), 0)::bigint as debit,
         coalesce(sum(l.amount) filter (where l.side = 'CREDIT'), 0)::bigint as credit
  from finance.ledger_entries e
  cross join lateral jsonb_to_recordset(e.data -> 'lines') as l(account text, side text, amount bigint)
  group by l.account
)
select coalesce(l.account, b.id) as account, coalesce(l.debit, 0) as lines_debit, coalesce(b.debit, 0) as stored_debit,
       coalesce(l.credit, 0) as lines_credit, coalesce(b.credit, 0) as stored_credit
from lines l
full join finance.ledger_balances b on b.id = l.account
where coalesce(l.debit, 0) <> coalesce(b.debit, 0) or coalesce(l.credit, 0) <> coalesce(b.credit, 0);

-- Numbering gaps and broken hash links in the ledger and in the audit trail. (The SHA-256 of each entry is recomputed by the engine.)
create view finance.v_chain_problems as
select 'ledger'::text as chain, t.seq, 'SEQUENCE_GAP'::text as problem
  from (select seq, row_number() over (order by seq) as rn from finance.ledger_entries) t where t.seq <> t.rn
union all
select 'ledger', t.seq, 'CHAIN_BROKEN'
  from (select seq, prev_hash, lag(hash, 1, repeat('0', 64)) over (order by seq) as expected from finance.ledger_entries) t where t.prev_hash <> t.expected
union all
select 'audit', t.seq, 'SEQUENCE_GAP'
  from (select seq, row_number() over (order by seq) as rn from finance.audit_logs) t where t.seq <> t.rn
union all
select 'audit', t.seq, 'CHAIN_BROKEN'
  from (select seq, prev_hash, lag(hash, 1, repeat('0', 64)) over (order by seq) as expected from finance.audit_logs) t where t.prev_hash <> t.expected
union all
select 'ledger', h.seq, 'HEAD_MISMATCH'
  from finance.chain_heads h
  cross join (select coalesce(max(seq), 0) as seq, coalesce((array_agg(hash order by seq desc))[1], repeat('0', 64)) as hash from finance.ledger_entries) t
  where h.name = 'ledger' and (h.seq <> t.seq or h.hash <> t.hash)
union all
select 'audit', h.seq, 'HEAD_MISMATCH'
  from finance.chain_heads h
  cross join (select coalesce(max(seq), 0) as seq, coalesce((array_agg(hash order by seq desc))[1], repeat('0', 64)) as hash from finance.audit_logs) t
  where h.name = 'audit' and (h.seq <> t.seq or h.hash <> t.hash);

-- Money held in custody (client money) against everything that is owed out of it. They must be equal: custody holds nothing else.
create view finance.v_custody_position as
with bal as (select account, balance from finance.v_account_balances),
swept as (
  select coalesce(sum(l.amount), 0)::bigint as amount
  from finance.ledger_entries e
  cross join lateral jsonb_to_recordset(e.data -> 'lines') as l(account text, side text, amount bigint)
  where e.kind = 'FEE_SWEEP' and l.account = 'asset:custody' and l.side = 'CREDIT'
),
parts as (
  select
    coalesce(sum(balance) filter (where account = 'asset:custody'), 0)::bigint                                           as custody,
    coalesce(sum(balance) filter (where starts_with(account, 'liability:talent_pool:')), 0)::bigint                      as worker_pools,
    coalesce(sum(balance) filter (where starts_with(account, 'liability:worker_payable:')), 0)::bigint                   as worker_payable,
    coalesce(sum(balance) filter (where starts_with(account, 'liability:unearned_fee:')), 0)::bigint                     as unearned_fees,
    coalesce(sum(balance) filter (where starts_with(account, 'liability:refund_payable:')), 0)::bigint                   as refunds_payable,
    coalesce(sum(balance) filter (where starts_with(account, 'liability:dispute_hold:')), 0)::bigint                     as dispute_hold,
    coalesce(sum(balance) filter (where account = 'liability:tax_payable'), 0)::bigint                                   as tax_payable,
    coalesce(sum(balance) filter (where account in ('revenue:platform_fee', 'revenue:processing_recovery')), 0)::bigint  as revenue_booked
  from bal
)
select p.custody, p.worker_pools, p.worker_payable, p.unearned_fees, p.refunds_payable, p.dispute_hold, p.tax_payable,
       (p.revenue_booked - s.amount)::bigint as earned_revenue_not_yet_moved,
       (p.worker_pools + p.worker_payable + p.unearned_fees + p.refunds_payable + p.dispute_hold + p.tax_payable + p.revenue_booked - s.amount)::bigint as accounted_for,
       p.custody = p.worker_pools + p.worker_payable + p.unearned_fees + p.refunds_payable + p.dispute_hold + p.tax_payable + p.revenue_booked - s.amount as covered
from parts p cross join swept s;

-- The company's OWN cash: the operating accounts only. Client money in custody is never part of this.
create view finance.v_company_cash as
select
  coalesce(sum(balance) filter (where account = 'asset:operating:operations'), 0)::bigint as operations,
  coalesce(sum(balance) filter (where account = 'asset:operating:founder'), 0)::bigint    as founder,
  coalesce(sum(balance) filter (where account = 'asset:operating:growth'), 0)::bigint     as growth,
  coalesce(sum(balance) filter (where account = 'asset:operating:compliance'), 0)::bigint as compliance,
  coalesce(sum(balance) filter (where account = 'asset:operating:tax'), 0)::bigint        as tax,
  coalesce(sum(balance) filter (where account = 'asset:operating:unallocated'), 0)::bigint as unallocated,
  coalesce(sum(balance) filter (where starts_with(account, 'asset:operating:')), 0)::bigint as total
from finance.v_account_balances;

-- One row per funded project: what it holds, what was earned, paid and refunded, and whether the budget and the fee are fully accounted for.
create view finance.v_project_money as
with acct as (
  select split_part(account, ':', 2) as kind, split_part(account, ':', 3) as project_id, balance
  from finance.v_account_balances
  where account_class = 'liability' and split_part(account, ':', 3) <> ''
),
held as (
  select project_id,
         coalesce(sum(balance) filter (where kind = 'talent_pool'), 0)::bigint     as pools_held,
         coalesce(sum(balance) filter (where kind = 'worker_payable'), 0)::bigint  as worker_payable,
         coalesce(sum(balance) filter (where kind = 'unearned_fee'), 0)::bigint    as unearned_fee,
         coalesce(sum(balance) filter (where kind = 'refund_payable'), 0)::bigint  as refund_payable,
         coalesce(sum(balance) filter (where kind = 'dispute_hold'), 0)::bigint    as dispute_hold
  from acct group by project_id
),
alloc as (select project_id, sum(amount)::bigint as allocated from finance.allocations group by project_id),
paid as (select project_id, sum(amount)::bigint as paid_to_workers from finance.payouts where status = 'PAID' group by project_id),
refunded as (
  select project_id,
         sum(finance.sum_ints(data -> 'components' -> 'pools'))::bigint as pools_refunded,
         sum(coalesce((data -> 'components' ->> 'fee')::bigint, 0))::bigint as fee_refunded
  from finance.refunds group by project_id
)
select p.id as project_id, p.status, p.employer_id, s.currency, s.talent_budget, s.platform_fee_amount, s.employer_total_payable,
       coalesce(h.pools_held, 0) as pools_held, coalesce(h.worker_payable, 0) as worker_payable, coalesce(h.unearned_fee, 0) as unearned_fee,
       coalesce(h.refund_payable, 0) as refund_payable, coalesce(h.dispute_hold, 0) as dispute_hold,
       coalesce(a.allocated, 0) as allocated, coalesce(pd.paid_to_workers, 0) as paid_to_workers,
       coalesce(r.pools_refunded, 0) as pools_refunded, coalesce(r.fee_refunded, 0) as fee_refunded_unearned,
       rev.fee_earned, rev.fee_reversed, rev.recovery as processing_recovery, rev.provider_fees,
       s.talent_budget = coalesce(h.pools_held, 0) + coalesce(h.dispute_hold, 0) + coalesce(a.allocated, 0) + coalesce(r.pools_refunded, 0) as budget_conserved,
       s.platform_fee_amount = coalesce(h.unearned_fee, 0) + rev.fee_earned + coalesce(r.fee_refunded, 0) as fee_conserved
from finance.projects p
join finance.snapshots s on s.id = p.snapshot_id and p.funded_at is not null
left join held h on h.project_id = p.id
left join alloc a on a.project_id = p.id
left join paid pd on pd.project_id = p.id
left join refunded r on r.project_id = p.id
cross join lateral finance.project_revenue(p.id) rev;

-- What each worker has earned, been paid and is still owed. Earned amounts never disappear: owed stays until a payout is PAID.
create view finance.v_worker_obligations as
select a.worker_id,
       coalesce(sum(a.amount), 0)::bigint as earned,
       coalesce(sum(a.amount) filter (where a.status = 'PAID'), 0)::bigint as paid,
       coalesce(sum(a.amount) filter (where a.status <> 'PAID'), 0)::bigint as owed,
       count(*) filter (where a.status <> 'PAID')::int as open_allocations
from finance.allocations a
group by a.worker_id;

-- Revenue as allocated (after a project is settled), by month. "month" is when the allocation was made.
create view finance.v_revenue_by_month as
select month,
       count(*)::int as allocations,
       sum(gross)::bigint as gross, sum(provider_fees)::bigint as provider_fees, sum(net)::bigint as net,
       sum(tax_set_aside)::bigint as tax_set_aside, sum(distributable)::bigint as distributable,
       sum(share_operations)::bigint as operations, sum(share_founder)::bigint as founder,
       sum(share_growth)::bigint as growth, sum(share_compliance)::bigint as compliance
from finance.revenue_allocations
group by month;

-- Revenue as it is earned (fee earned at the start of round 1, processing recovery at funding, fee reversals), by month.
create view finance.v_revenue_events_by_month as
select substr(data ->> 'at', 1, 7) as month, type, count(*)::int as events, sum(amount)::bigint as amount
from finance.revenue_ledger
group by 1, 2;

-- The founder compensation reserve: accrued from allocations, paid by approved entries, what remains, and whether it reconciles to the ledger.
create view finance.v_founder_reserve as
with f as (
  select coalesce(sum(amount) filter (where type = 'ACCRUAL'), 0)::bigint as accrued,
         coalesce(sum(amount) filter (where type = 'PAYMENT'), 0)::bigint as paid
  from finance.founder_ledger
),
moved as (
  select coalesce(sum(l.amount), 0)::bigint as amount
  from finance.ledger_entries e
  cross join lateral jsonb_to_recordset(e.data -> 'lines') as l(account text, side text, amount bigint)
  where e.kind = 'RESERVE_TRANSFER' and l.account = 'asset:operating:founder' and l.side = 'CREDIT'
),
bal as (select coalesce(sum(balance), 0)::bigint as b from finance.v_account_balances where account = 'asset:operating:founder')
select f.accrued, f.paid, moved.amount as moved_out, bal.b as remaining, bal.b = f.accrued - f.paid - moved.amount as reconciles
from f cross join moved cross join bal;

create view finance.v_founder_by_month as
select month,
       coalesce(sum(amount) filter (where type = 'ACCRUAL'), 0)::bigint as accrued,
       coalesce(sum(amount) filter (where type = 'PAYMENT'), 0)::bigint as paid
from finance.founder_ledger
group by month;

-- Everything that is waiting for a person.
create view finance.v_needs_attention as
select 'EXCEPTION'::text as kind, id, project_id, type as detail, data ->> 'at' as since
  from finance.exceptions where status = 'OPEN'
union all
select 'PAYOUT_NEEDS_RECONCILIATION', id, project_id, status, data ->> 'processingAt'
  from finance.payouts where needs_reconciliation
union all
select 'REFUND_NEEDS_RECONCILIATION', id, project_id, status, data ->> 'createdAt'
  from finance.refunds where needs_reconciliation
union all
select 'PAYOUT_FAILED', p.id, p.project_id, coalesce(p.data ->> 'failureReason', 'FAILED'), p.data ->> 'failedAt'
  from finance.payouts p
  where p.status = 'FAILED' and not exists (select 1 from finance.payouts q where q.allocation_id = p.allocation_id and q.status <> 'FAILED')
union all
select 'WEBHOOK_NOT_PROCESSED', id, null, status, data ->> 'receivedAt'
  from finance.webhook_events where status in ('FAILED', 'EXCEPTION')
union all
select 'FRAUD_FLAG_OPEN', id, project_id, severity || ' ' || type, data ->> 'at'
  from finance.fraud_flags where status = 'OPEN'
union all
select 'APPROVAL_PENDING', id, null, kind, data ->> 'createdAt'
  from finance.approvals where status = 'PENDING'
union all
select 'DISPUTE_OPEN', id, project_id, type, data ->> 'createdAt'
  from finance.disputes where status = 'OPEN';

-- Every check below must be true after every operation. Mirrors the engine's reconciliation (engine/analytics.js checkInvariants), except the
-- hash and signature recomputation, which only the engine can do.
create view finance.v_invariants as
select 'LEDGER_BALANCED'::text as name, tb.balanced as ok,
       jsonb_build_object('debit', tb.total_debit, 'credit', tb.total_credit) as detail
  from finance.v_trial_balance tb
union all
select 'BALANCES_MATCH_JOURNAL_LINES', not exists (select 1 from finance.v_balance_mismatch),
       coalesce((select jsonb_agg(m.account) from (select account from finance.v_balance_mismatch limit 5) m), '[]'::jsonb)
union all
select 'CHAINS_INTACT', not exists (select 1 from finance.v_chain_problems),
       coalesce((select jsonb_agg(jsonb_build_object('chain', c.chain, 'seq', c.seq, 'problem', c.problem)) from (select * from finance.v_chain_problems limit 5) c), '[]'::jsonb)
union all
select 'CUSTODY_EQUALS_WHAT_IS_OWED', cp.covered, jsonb_build_object('custody', cp.custody, 'accountedFor', cp.accounted_for)
  from finance.v_custody_position cp
union all
select 'TALENT_BUDGET_CONSERVED', coalesce(bool_and(budget_conserved), true),
       coalesce(jsonb_agg(project_id) filter (where not budget_conserved), '[]'::jsonb)
  from finance.v_project_money
union all
select 'FEE_CONSERVED', coalesce(bool_and(fee_conserved), true),
       coalesce(jsonb_agg(project_id) filter (where not fee_conserved), '[]'::jsonb)
  from finance.v_project_money
union all
select 'ROUND_ALLOCATION_WITHIN_POOL', coalesce(bool_and(x.ok), true), coalesce(jsonb_agg(x.id) filter (where not x.ok), '[]'::jsonb)
  from (
    select r.id, coalesce(a.total, 0) <= r.pool_amount and (coalesce(a.n, 0) = 0 or a.total = r.pool_amount) as ok
    from finance.rounds r
    left join (select project_id, round, sum(amount) as total, count(*) as n from finance.allocations where kind = 'ROUND_PAYOUT' group by project_id, round) a
      on a.project_id = r.project_id and a.round = r.round
  ) x
union all
select 'PAID_PAYOUT_MATCHES_ALLOCATION', coalesce(bool_and(a.amount = p.amount and a.status = 'PAID'), true),
       coalesce(jsonb_agg(p.id) filter (where not (a.amount = p.amount and a.status = 'PAID')), '[]'::jsonb)
  from finance.payouts p join finance.allocations a on a.id = p.allocation_id
  where p.status = 'PAID'
union all
select 'EVERY_ALLOCATION_HAS_A_PAYOUT_TRAIL', count(*) = 0, coalesce(jsonb_agg(a.id), '[]'::jsonb)
  from finance.allocations a
  where a.status <> 'SUPERSEDED' and not exists (select 1 from finance.payouts p where p.allocation_id = a.id)
union all
select 'WORKER_PAYABLE_EQUALS_UNPAID_ALLOCATIONS', owed.total = cp.worker_payable,
       jsonb_build_object('stillOwed', owed.total, 'payable', cp.worker_payable)
  from finance.v_custody_position cp
  cross join (select coalesce(sum(amount) filter (where status <> 'PAID'), 0)::bigint as total from finance.allocations where status <> 'SUPERSEDED') owed
union all
select 'REVENUE_SPLIT_EXACT', coalesce(bool_and(share_operations + share_founder + share_growth + share_compliance + tax_set_aside = net), true),
       coalesce(jsonb_agg(id) filter (where share_operations + share_founder + share_growth + share_compliance + tax_set_aside <> net), '[]'::jsonb)
  from finance.revenue_allocations
union all
select 'FOUNDER_RESERVE_RECONCILES', fr.reconciles,
       jsonb_build_object('accrued', fr.accrued, 'paid', fr.paid, 'movedOut', fr.moved_out, 'balance', fr.remaining)
  from finance.v_founder_reserve fr;

-- Where each worker's payouts go, WITHOUT the encrypted account number: bank, holder name, last four digits and verification state only.
-- Reports and auditors read this view; the destinations table itself (which holds the ciphertext) is for the payout service only.
create view finance.v_payout_destinations as
select d.id, d.worker_id, d.data ->> 'bankCode' as bank_code, d.data ->> 'accountName' as account_name, d.last4, d.status, d.active,
       d.eligible_at, d.data ->> 'verifiedAt' as verified_at, d.data ->> 'verifiedBy' as verified_by, (d.data ->> 'nameMatches')::boolean as name_matches
from finance.destinations d;
