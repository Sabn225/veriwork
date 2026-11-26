-- =====================================================================================================================================
-- 0002  Wellchance finance engine: rules that protect history and money
--
-- Everything here is enforced by the DATABASE, whatever the application (or a person with a SQL console) tries to do:
--
--   - rows that must never change (the ledger, the audit trail, evaluations, policies, revenue records, licences) cannot be updated;
--   - nothing is ever deleted or truncated;
--   - rows that may change can only change the fields on their list (the same lists as store.js SCHEMA, sometimes stricter);
--   - a status moves only along the edges of its state machine, and a row is born in its first state (a payout is never created "PAID");
--   - the ledger: every entry balances, every line is allowed by the posting rules, entries are numbered without gaps and chained by hash,
--     and running balances are kept by the database itself and can never go below zero for cash or liabilities;
--   - the audit trail is numbered without gaps and chained by hash;
--   - money-specific rules: a funded project's money terms are frozen, a payout pays exactly its allocation to the worker's own verified
--     destination, allocations never exceed a round pool, a revenue allocation matches the ledger, a founder payment is backed by an
--     approved ledger entry, and the person who asks for an approval is never the person who grants it.
--
-- Custom SQLSTATE codes (the application maps them to its own error codes):
--   VW001 ledger rule        VW002 field or row is immutable      VW003 deletion is not allowed
--   VW004 write only through the ledger trigger                  VW005 state transition not allowed
--   VW006 business rule (conservation, maker-checker, ownership ...)
--
-- WHAT THIS CANNOT DO: a database superuser can disable triggers (ALTER TABLE ... DISABLE TRIGGER, session_replication_role = replica).
-- Keep superuser access out of the application and the team, turn on database audit logging, and run finance.v_invariants (0003) and
-- the engine's own reconciliation regularly: the hash chains make an edit that bypasses these triggers detectable, not impossible.
-- The SHA-256 of each ledger/audit entry is recomputed by the engine (verify), not by SQL; SQL checks numbering and chain links.
--
-- Privileges: the three functions that write the chain heads and the running balances (tg_ledger_*, tg_audit_*) are SECURITY DEFINER, so the
-- application role needs no write access to finance.chain_heads or finance.ledger_balances at all (see 0004).
--
-- Concurrency: the application must run each engine command in ONE transaction and take the same advisory lock first, e.g.
--   select pg_advisory_xact_lock(hashtextextended('veriwork.finance', 0));
-- exactly as the in-memory store runs commands one at a time. The chain heads below are then never contended.
-- =====================================================================================================================================

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Reference data the triggers read
-- ---------------------------------------------------------------------------------------------------------------------------------
create table finance.chain_heads (
  name text primary key check (name in ('ledger', 'audit')),
  seq  bigint not null default 0 check (seq >= 0),
  hash text not null default repeat('0', 64) check (hash ~ '^[0-9a-f]{64}$')
);
insert into finance.chain_heads (name) values ('ledger'), ('audit');

-- Which accounts each kind of ledger entry may touch (mirror of POSTING_RULES in ledger.js; the test suite fails if they drift apart).
-- is_prefix: the rule covers every account that starts with `account` (one account per project, e.g. liability:talent_pool:<project>:<round>).
create table finance.posting_rules (
  kind      text not null,
  side      text not null check (side in ('DEBIT', 'CREDIT')),
  account   text not null,
  is_prefix boolean not null,
  primary key (kind, side, account)
);
insert into finance.posting_rules (kind, side, account, is_prefix) values
  ('FUNDING_CONFIRMED', 'DEBIT', 'asset:custody', false),
  ('FUNDING_CONFIRMED', 'CREDIT', 'liability:talent_pool:', true),
  ('FUNDING_CONFIRMED', 'CREDIT', 'liability:unearned_fee:', true),
  ('FUNDING_CONFIRMED', 'CREDIT', 'liability:tax_payable', false),
  ('FUNDING_CONFIRMED', 'CREDIT', 'revenue:processing_recovery', false),
  ('PROVIDER_FEE_RECORDED', 'DEBIT', 'expense:processing_fees', false),
  ('PROVIDER_FEE_RECORDED', 'CREDIT', 'liability:provider_fees_payable', false),
  ('FEE_EARNED', 'DEBIT', 'liability:unearned_fee:', true),
  ('FEE_EARNED', 'CREDIT', 'revenue:platform_fee', false),
  ('FEE_SWEEP', 'DEBIT', 'asset:operating:unallocated', false),
  ('FEE_SWEEP', 'CREDIT', 'asset:custody', false),
  ('PROVIDER_FEE_SETTLED', 'DEBIT', 'liability:provider_fees_payable', false),
  ('PROVIDER_FEE_SETTLED', 'CREDIT', 'asset:operating:unallocated', false),
  ('REVENUE_ALLOCATED', 'DEBIT', 'asset:operating:operations', false),
  ('REVENUE_ALLOCATED', 'DEBIT', 'asset:operating:founder', false),
  ('REVENUE_ALLOCATED', 'DEBIT', 'asset:operating:growth', false),
  ('REVENUE_ALLOCATED', 'DEBIT', 'asset:operating:compliance', false),
  ('REVENUE_ALLOCATED', 'DEBIT', 'asset:operating:tax', false),
  ('REVENUE_ALLOCATED', 'CREDIT', 'asset:operating:unallocated', false),
  ('PAYOUT_APPROVED', 'DEBIT', 'liability:talent_pool:', true),
  ('PAYOUT_APPROVED', 'CREDIT', 'liability:worker_payable:', true),
  ('PAYOUT_PAID', 'DEBIT', 'liability:worker_payable:', true),
  ('PAYOUT_PAID', 'CREDIT', 'asset:custody', false),
  ('REFUND_APPROVED', 'DEBIT', 'liability:talent_pool:', true),
  ('REFUND_APPROVED', 'DEBIT', 'liability:unearned_fee:', true),
  ('REFUND_APPROVED', 'DEBIT', 'liability:tax_payable', false),
  ('REFUND_APPROVED', 'DEBIT', 'revenue:platform_fee', false),
  ('REFUND_APPROVED', 'CREDIT', 'liability:refund_payable:', true),
  ('REFUND_PAID', 'DEBIT', 'liability:refund_payable:', true),
  ('REFUND_PAID', 'CREDIT', 'asset:custody', false),
  ('DISPUTE_HOLD', 'DEBIT', 'liability:talent_pool:', true),
  ('DISPUTE_HOLD', 'DEBIT', 'liability:worker_payable:', true),
  ('DISPUTE_HOLD', 'CREDIT', 'liability:dispute_hold:', true),
  ('DISPUTE_RELEASE', 'DEBIT', 'liability:dispute_hold:', true),
  ('DISPUTE_RELEASE', 'CREDIT', 'liability:talent_pool:', true),
  ('DISPUTE_RELEASE', 'CREDIT', 'liability:worker_payable:', true),
  ('DISPUTE_RELEASE', 'CREDIT', 'liability:refund_payable:', true),
  ('FOUNDER_PAYMENT', 'DEBIT', 'expense:founder_compensation', false),
  ('FOUNDER_PAYMENT', 'CREDIT', 'asset:operating:founder', false),
  ('EXPENSE_BOOKED', 'DEBIT', 'expense:operations', false),
  ('EXPENSE_BOOKED', 'DEBIT', 'expense:growth', false),
  ('EXPENSE_BOOKED', 'DEBIT', 'expense:compliance', false),
  ('EXPENSE_BOOKED', 'DEBIT', 'expense:income_tax', false),
  ('EXPENSE_BOOKED', 'CREDIT', 'asset:operating:operations', false),
  ('EXPENSE_BOOKED', 'CREDIT', 'asset:operating:growth', false),
  ('EXPENSE_BOOKED', 'CREDIT', 'asset:operating:compliance', false),
  ('EXPENSE_BOOKED', 'CREDIT', 'asset:operating:tax', false),
  ('RESERVE_TRANSFER', 'DEBIT', 'asset:operating:unallocated', false),
  ('RESERVE_TRANSFER', 'DEBIT', 'asset:operating:operations', false),
  ('RESERVE_TRANSFER', 'DEBIT', 'asset:operating:growth', false),
  ('RESERVE_TRANSFER', 'DEBIT', 'asset:operating:compliance', false),
  ('RESERVE_TRANSFER', 'DEBIT', 'asset:operating:tax', false),
  ('RESERVE_TRANSFER', 'CREDIT', 'asset:operating:unallocated', false),
  ('RESERVE_TRANSFER', 'CREDIT', 'asset:operating:operations', false),
  ('RESERVE_TRANSFER', 'CREDIT', 'asset:operating:founder', false),
  ('RESERVE_TRANSFER', 'CREDIT', 'asset:operating:growth', false),
  ('RESERVE_TRANSFER', 'CREDIT', 'asset:operating:compliance', false),
  ('RESERVE_TRANSFER', 'CREDIT', 'asset:operating:tax', false),
  ('TAX_REMITTED', 'DEBIT', 'liability:tax_payable', false),
  ('TAX_REMITTED', 'CREDIT', 'asset:custody', false);

-- Allowed status changes (mirror of the state machines in stateMachine.js, plus the machines of the records that have one).
create table finance.valid_transitions (
  machine     text not null,
  from_status text not null,
  to_status   text not null,
  primary key (machine, from_status, to_status)
);
insert into finance.valid_transitions (machine, from_status, to_status) values
  ('project', 'DRAFT', 'PENDING_FUNDING'),
  ('project', 'DRAFT', 'CANCELLED'),
  ('project', 'PENDING_FUNDING', 'FUNDED'),
  ('project', 'PENDING_FUNDING', 'DRAFT'),
  ('project', 'PENDING_FUNDING', 'CANCELLED'),
  ('project', 'FUNDED', 'OPEN'),
  ('project', 'FUNDED', 'CANCELLED'),
  ('project', 'OPEN', 'IN_PROGRESS'),
  ('project', 'OPEN', 'CANCELLED'),
  ('project', 'IN_PROGRESS', 'ROUND_1_REVIEW'),
  ('project', 'IN_PROGRESS', 'ROUND_2_REVIEW'),
  ('project', 'IN_PROGRESS', 'UNDER_DISPUTE'),
  ('project', 'IN_PROGRESS', 'CANCELLED'),
  ('project', 'ROUND_1_REVIEW', 'IN_PROGRESS'),
  ('project', 'ROUND_1_REVIEW', 'UNDER_DISPUTE'),
  ('project', 'ROUND_1_REVIEW', 'CANCELLED'),
  ('project', 'ROUND_2_REVIEW', 'FINAL_DELIVERY'),
  ('project', 'ROUND_2_REVIEW', 'UNDER_DISPUTE'),
  ('project', 'ROUND_2_REVIEW', 'CANCELLED'),
  ('project', 'FINAL_DELIVERY', 'COMPLETED'),
  ('project', 'FINAL_DELIVERY', 'UNDER_DISPUTE'),
  ('project', 'FINAL_DELIVERY', 'CANCELLED'),
  ('project', 'UNDER_DISPUTE', 'IN_PROGRESS'),
  ('project', 'UNDER_DISPUTE', 'ROUND_1_REVIEW'),
  ('project', 'UNDER_DISPUTE', 'ROUND_2_REVIEW'),
  ('project', 'UNDER_DISPUTE', 'FINAL_DELIVERY'),
  ('project', 'UNDER_DISPUTE', 'COMPLETED'),
  ('project', 'UNDER_DISPUTE', 'CANCELLED'),
  ('round', 'NOT_STARTED', 'OPEN'),
  ('round', 'NOT_STARTED', 'CANCELLED'),
  ('round', 'OPEN', 'SUBMISSION_CLOSED'),
  ('round', 'OPEN', 'DISPUTED'),
  ('round', 'OPEN', 'CANCELLED'),
  ('round', 'SUBMISSION_CLOSED', 'UNDER_REVIEW'),
  ('round', 'SUBMISSION_CLOSED', 'OPEN'),
  ('round', 'SUBMISSION_CLOSED', 'DISPUTED'),
  ('round', 'SUBMISSION_CLOSED', 'CANCELLED'),
  ('round', 'UNDER_REVIEW', 'APPROVED'),
  ('round', 'UNDER_REVIEW', 'OPEN'),
  ('round', 'UNDER_REVIEW', 'DISPUTED'),
  ('round', 'UNDER_REVIEW', 'CANCELLED'),
  ('round', 'APPROVED', 'PAYOUT_PENDING'),
  ('round', 'APPROVED', 'DISPUTED'),
  ('round', 'APPROVED', 'CANCELLED'),
  ('round', 'PAYOUT_PENDING', 'PAYOUT_PROCESSING'),
  ('round', 'PAYOUT_PENDING', 'PAID'),
  ('round', 'PAYOUT_PENDING', 'DISPUTED'),
  ('round', 'PAYOUT_PENDING', 'CANCELLED'),
  ('round', 'PAYOUT_PROCESSING', 'PAID'),
  ('round', 'PAYOUT_PROCESSING', 'PAYOUT_PENDING'),
  ('round', 'PAYOUT_PROCESSING', 'DISPUTED'),
  ('round', 'DISPUTED', 'OPEN'),
  ('round', 'DISPUTED', 'UNDER_REVIEW'),
  ('round', 'DISPUTED', 'APPROVED'),
  ('round', 'DISPUTED', 'PAYOUT_PENDING'),
  ('round', 'DISPUTED', 'CANCELLED'),
  ('payment', 'CREATED', 'PENDING'),
  ('payment', 'CREATED', 'FAILED'),
  ('payment', 'PENDING', 'CONFIRMED'),
  ('payment', 'PENDING', 'FAILED'),
  ('payment', 'CONFIRMED', 'ALLOCATED'),
  ('payment', 'ALLOCATED', 'REFUND_PENDING'),
  ('payment', 'ALLOCATED', 'DISPUTED'),
  ('payment', 'REFUND_PENDING', 'REFUNDED'),
  ('payment', 'REFUND_PENDING', 'ALLOCATED'),
  ('payment', 'DISPUTED', 'ALLOCATED'),
  ('payment', 'DISPUTED', 'REFUND_PENDING'),
  ('payout', 'PAYOUT_PENDING', 'PROCESSING'),
  ('payout', 'PAYOUT_PENDING', 'FAILED'),
  ('payout', 'PAYOUT_PENDING', 'DISPUTED'),
  ('payout', 'PROCESSING', 'PAID'),
  ('payout', 'PROCESSING', 'FAILED'),
  ('payout', 'DISPUTED', 'PAYOUT_PENDING'),
  ('payout', 'DISPUTED', 'FAILED'),
  ('refund', 'REFUND_PENDING', 'REFUNDED'),
  ('refund', 'REFUND_PENDING', 'FAILED'),
  ('refund', 'REFUND_PENDING', 'DISPUTED'),
  ('refund', 'FAILED', 'REFUND_PENDING'),
  ('refund', 'DISPUTED', 'REFUND_PENDING'),
  ('refund', 'DISPUTED', 'FAILED'),
  ('snapshot',    'QUOTED',            'FUNDED'),
  ('snapshot',    'QUOTED',            'VOID'),
  ('snapshot',    'FUNDED',            'VOID'),
  ('approval',    'PENDING',           'APPROVED'),
  ('approval',    'PENDING',           'REJECTED'),
  ('approval',    'PENDING',           'EXPIRED'),
  ('dispute',     'OPEN',              'RESOLVED'),
  ('record',      'PENDING_SIGNATURE', 'ISSUED'),
  ('record',      'PENDING_SIGNATURE', 'REVOKED'),
  ('record',      'ISSUED',            'REVOKED'),
  ('destination', 'UNVERIFIED',        'VERIFIED'),
  ('destination', 'UNVERIFIED',        'REJECTED'),
  ('allocation',  'ALLOCATED',         'PAID'),
  ('exception',   'OPEN',              'RESOLVED'),
  ('fraud_flag',  'OPEN',              'CLEARED');

-- The one status a row may be created with.
create table finance.initial_states (
  machine text primary key,
  status  text not null
);
insert into finance.initial_states (machine, status) values
  ('project', 'DRAFT'), ('round', 'NOT_STARTED'), ('payment', 'CREATED'), ('payout', 'PAYOUT_PENDING'), ('refund', 'REFUND_PENDING'),
  ('snapshot', 'QUOTED'), ('approval', 'PENDING'), ('dispute', 'OPEN'), ('record', 'PENDING_SIGNATURE'), ('destination', 'UNVERIFIED'),
  ('allocation', 'ALLOCATED'), ('exception', 'OPEN'), ('fraud_flag', 'OPEN');

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Generic guards
-- ---------------------------------------------------------------------------------------------------------------------------------
create function finance.tg_deny_delete() returns trigger language plpgsql as $$
begin
  raise exception 'finance.% rows are never deleted (%): correct a mistake with a new row', tg_table_name, coalesce(to_jsonb(old) ->> 'id', 'reference data') using errcode = 'VW003';
end $$;

create function finance.tg_deny_truncate() returns trigger language plpgsql as $$
begin
  raise exception 'finance.% cannot be truncated', tg_table_name using errcode = 'VW003';
end $$;

create function finance.tg_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'finance.% rows cannot be changed once written (%): write a new row instead', tg_table_name, old.id using errcode = 'VW002';
end $$;

-- BEFORE UPDATE. Arguments: the top-level fields that may change, or '*' for any. Always bumps rev. Mirrors the store's mutable lists.
-- (A field that is absent and a field that is JSON null count as the same, exactly as in the engine's store.)
create function finance.tg_guard() returns trigger language plpgsql as $$
declare
  changed text;
begin
  if new.id is distinct from old.id then
    raise exception 'finance.%: the id % can never change', tg_table_name, old.id using errcode = 'VW002';
  end if;
  if tg_argv[0] is distinct from '*' then
    select string_agg(d.k, ', ' order by d.k) into changed
    from (
      select coalesce(a.key, b.key) as k
      from jsonb_each(old.data) a
      full join jsonb_each(new.data) b on a.key = b.key
      where nullif(a.value, 'null'::jsonb) is distinct from nullif(b.value, 'null'::jsonb)
    ) d
    where d.k <> 'updatedAt' and d.k <> all (tg_argv);
    if changed is not null then
      raise exception 'finance.% %: % cannot be changed once stored', tg_table_name, old.id, changed using errcode = 'VW002';
    end if;
  end if;
  new.rev := old.rev + 1;
  return new;
end $$;

-- BEFORE UPDATE. Arguments: fields that can never change.
create function finance.tg_frozen() returns trigger language plpgsql as $$
declare
  k text;
begin
  foreach k in array tg_argv loop
    if nullif(old.data -> k, 'null'::jsonb) is distinct from nullif(new.data -> k, 'null'::jsonb) then
      raise exception 'finance.% %: % can never change', tg_table_name, old.id, k using errcode = 'VW002';
    end if;
  end loop;
  return new;
end $$;

-- BEFORE UPDATE. Argument: the machine name. A status moves only along an allowed edge.
create function finance.tg_transition() returns trigger language plpgsql as $$
declare
  from_s text := old.data ->> 'status';
  to_s   text := new.data ->> 'status';
begin
  if from_s is distinct from to_s and not exists (
    select 1 from finance.valid_transitions t where t.machine = tg_argv[0] and t.from_status = from_s and t.to_status = to_s
  ) then
    raise exception '% % cannot go from % to %', tg_argv[0], old.id, from_s, to_s using errcode = 'VW005';
  end if;
  return new;
end $$;

-- BEFORE INSERT. Argument: the machine name. A row is born in the first state of its machine.
create function finance.tg_initial_state() returns trigger language plpgsql as $$
begin
  if not exists (select 1 from finance.initial_states s where s.machine = tg_argv[0] and s.status = new.data ->> 'status') then
    raise exception '% % cannot be created as %', tg_argv[0], new.id, new.data ->> 'status' using errcode = 'VW005';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- The ledger
-- ---------------------------------------------------------------------------------------------------------------------------------
create function finance.tg_ledger_before_insert() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_kind  text := new.data ->> 'kind';
  line    jsonb;
  debits  bigint := 0;
  credits bigint := 0;
  amt     bigint;
  head    finance.chain_heads;
begin
  if not exists (select 1 from finance.posting_rules r where r.kind = v_kind) then
    raise exception 'unknown ledger entry type %', v_kind using errcode = 'VW001';
  end if;
  if jsonb_array_length(new.data -> 'lines') < 2 then
    raise exception 'ledger entry % needs at least two lines', new.id using errcode = 'VW001';
  end if;
  for line in select value from jsonb_array_elements(new.data -> 'lines') loop
    if jsonb_typeof(line -> 'amount') is distinct from 'number' or (line ->> 'amount') !~ '^[1-9][0-9]{0,12}$' or (line ->> 'amount')::bigint > 1000000000000 then
      raise exception 'ledger entry %: every line needs a positive whole amount (got %)', new.id, line ->> 'amount' using errcode = 'VW001';
    end if;
    amt := (line ->> 'amount')::bigint;
    if (line ->> 'side') is distinct from 'DEBIT' and (line ->> 'side') is distinct from 'CREDIT' then
      raise exception 'ledger entry %: a line is a DEBIT or a CREDIT', new.id using errcode = 'VW001';
    end if;
    if not exists (
      select 1 from finance.posting_rules r
      where r.kind = v_kind and r.side = line ->> 'side'
        and ((not r.is_prefix and r.account = line ->> 'account') or (r.is_prefix and starts_with(line ->> 'account', r.account)))
    ) then
      raise exception '% may not % %', v_kind, lower(line ->> 'side') || ' on', line ->> 'account' using errcode = 'VW001';
    end if;
    if line ->> 'side' = 'DEBIT' then debits := debits + amt; else credits := credits + amt; end if;
  end loop;
  if debits <> credits then
    raise exception 'ledger entry %: debits (%) must equal credits (%)', new.id, debits, credits using errcode = 'VW001';
  end if;

  select * into head from finance.chain_heads where name = 'ledger' for update;
  if (new.data ->> 'seq')::bigint is distinct from head.seq + 1 then
    raise exception 'ledger entry %: the sequence must continue at % (got %)', new.id, head.seq + 1, new.data ->> 'seq' using errcode = 'VW001';
  end if;
  if (new.data ->> 'prevHash') is distinct from head.hash then
    raise exception 'ledger entry %: prevHash does not match the previous entry (the chain would break)', new.id using errcode = 'VW001';
  end if;
  update finance.chain_heads set seq = head.seq + 1, hash = new.data ->> 'hash' where name = 'ledger';
  return new;
end $$;

-- Keeps the running balances in step with the lines of every entry (grouped by account, so a debit and a credit on the same account in
-- one entry are netted before the below-zero check, exactly as the engine does). UPDATE first, INSERT only for a new account: an
-- INSERT ... ON CONFLICT would check its proposed row (a lone debit on a liability) before it noticed the conflict.
create function finance.tg_ledger_after_insert() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  r record;
begin
  for r in
    select l.account,
           coalesce(sum(l.amount) filter (where l.side = 'DEBIT'), 0)::bigint as d,
           coalesce(sum(l.amount) filter (where l.side = 'CREDIT'), 0)::bigint as c
    from jsonb_to_recordset(new.data -> 'lines') as l(account text, side text, amount bigint)
    group by l.account
    order by l.account
  loop
    update finance.ledger_balances set debit = debit + r.d, credit = credit + r.c, rev = rev + 1 where id = r.account;
    if not found then
      insert into finance.ledger_balances (id, debit, credit) values (r.account, r.d, r.c);
    end if;
  end loop;
  return null;
end $$;

-- Nobody writes the balances directly: only the ledger trigger above (which runs one trigger level deeper) may.
create function finance.tg_balances_guard() returns trigger language plpgsql as $$
begin
  if pg_trigger_depth() < 2 then
    raise exception 'finance.ledger_balances is maintained by the ledger: post a ledger entry instead' using errcode = 'VW004';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- The audit trail
-- ---------------------------------------------------------------------------------------------------------------------------------
create function finance.tg_audit_before_insert() returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
  head finance.chain_heads;
begin
  select * into head from finance.chain_heads where name = 'audit' for update;
  if (new.data ->> 'seq')::bigint is distinct from head.seq + 1 then
    raise exception 'audit entry %: the sequence must continue at % (got %)', new.id, head.seq + 1, new.data ->> 'seq' using errcode = 'VW001';
  end if;
  if (new.data ->> 'prevHash') is distinct from head.hash then
    raise exception 'audit entry %: prevHash does not match the previous entry (the chain would break)', new.id using errcode = 'VW001';
  end if;
  update finance.chain_heads set seq = head.seq + 1, hash = new.data ->> 'hash' where name = 'audit';
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Money rules, one trigger per table
-- ---------------------------------------------------------------------------------------------------------------------------------

-- A snapshot repeats the payout policy it was quoted under; it may not break that policy, and it must quote the project's own budget.
create function finance.tg_snapshot_before_insert() returns trigger language plpgsql as $$
declare
  pol finance.payout_policies;
  proj finance.projects;
begin
  select * into proj from finance.projects where id = new.data ->> 'projectId';
  if not found then raise exception 'snapshot %: project % does not exist', new.id, new.data ->> 'projectId' using errcode = 'VW006'; end if;
  if (new.data ->> 'talentBudget')::bigint <> proj.talent_budget or new.data ->> 'currency' <> proj.currency then
    raise exception 'snapshot %: it must quote the project''s own budget and currency', new.id using errcode = 'VW006';
  end if;
  select * into pol from finance.payout_policies where version = (new.data -> 'policyVersions' ->> 'payout')::integer;
  if not found then raise exception 'snapshot %: payout policy version % does not exist', new.id, new.data -> 'policyVersions' ->> 'payout' using errcode = 'VW006'; end if;
  if (new.data -> 'roundBps' ->> 0)::integer < pol.min_round_bps or (new.data -> 'roundBps' ->> 1)::integer < pol.min_round_bps
     or (new.data -> 'roundBps' ->> 2)::integer < pol.min_round3_bps then
    raise exception 'snapshot %: the round percentages are below the minimums of payout policy v%', new.id, pol.version using errcode = 'VW006';
  end if;
  if (new.data ->> 'maxParticipants')::integer > pol.max_participants or (new.data ->> 'maxFinalists')::integer > pol.max_finalists then
    raise exception 'snapshot %: participant limits exceed payout policy v%', new.id, pol.version using errcode = 'VW006';
  end if;
  return new;
end $$;

-- Once a project is funded its money terms are locked; becoming funded needs the booked funding entry, a funded snapshot and a confirmed payment.
create function finance.tg_project_before_update() returns trigger language plpgsql as $$
declare
  k text;
begin
  if old.data ->> 'fundedAt' is not null then
    foreach k in array array['talentBudget', 'currency', 'employerId', 'snapshotId', 'paymentId', 'fundedAt', 'payoutConfig'] loop
      if nullif(old.data -> k, 'null'::jsonb) is distinct from nullif(new.data -> k, 'null'::jsonb) then
        raise exception 'project %: % is locked because the project is funded', old.id, k using errcode = 'VW002';
      end if;
    end loop;
  elsif new.data ->> 'fundedAt' is not null then
    if not exists (select 1 from finance.ledger_entries e where e.project_id = old.id and e.kind = 'FUNDING_CONFIRMED') then
      raise exception 'project %: it cannot be funded before the funding is booked in the ledger', old.id using errcode = 'VW006';
    end if;
    if not exists (select 1 from finance.snapshots s where s.id = new.data ->> 'snapshotId' and s.project_id = old.id and s.status = 'FUNDED') then
      raise exception 'project %: it cannot be funded without a funded snapshot', old.id using errcode = 'VW006';
    end if;
    if not exists (select 1 from finance.payments p where p.id = new.data ->> 'paymentId' and p.project_id = old.id and p.confirmed_amount = p.amount) then
      raise exception 'project %: it cannot be funded without a confirmed payment of the full amount', old.id using errcode = 'VW006';
    end if;
  end if;
  return new;
end $$;

-- A round exists only for a funded project and carries exactly the pool the snapshot fixed.
create function finance.tg_round_before_insert() returns trigger language plpgsql as $$
declare
  snap finance.snapshots;
  n integer := (new.data ->> 'round')::integer;
  want_pool bigint;
  want_bps integer;
begin
  select s.* into snap from finance.snapshots s join finance.projects p on p.snapshot_id = s.id where p.id = new.data ->> 'projectId';
  if not found or snap.status <> 'FUNDED' then
    raise exception 'round %: rounds exist only for a funded project', new.id using errcode = 'VW006';
  end if;
  want_pool := case n when 1 then snap.pool_1 when 2 then snap.pool_2 else snap.pool_3 end;
  want_bps  := case n when 1 then snap.round_bps_1 when 2 then snap.round_bps_2 else snap.round_bps_3 end;
  if (new.data ->> 'poolAmount')::bigint <> want_pool or (new.data ->> 'bps')::integer <> want_bps then
    raise exception 'round %: pool and percentage must equal the funded snapshot', new.id using errcode = 'VW006';
  end if;
  return new;
end $$;

-- A funding payment is for exactly the quoted total, in the quoted currency, from the project's own employer.
create function finance.tg_payment_before_insert() returns trigger language plpgsql as $$
declare
  snap finance.snapshots;
  proj finance.projects;
begin
  select * into snap from finance.snapshots where id = new.data ->> 'snapshotId';
  select * into proj from finance.projects where id = new.data ->> 'projectId';
  if snap.id is null or proj.id is null or snap.project_id <> proj.id then
    raise exception 'payment %: it must belong to a snapshot of its project', new.id using errcode = 'VW006';
  end if;
  if (new.data ->> 'amount')::bigint <> snap.employer_total_payable or new.data ->> 'currency' <> snap.currency then
    raise exception 'payment %: the amount must equal the quoted total of % %', new.id, snap.employer_total_payable, snap.currency using errcode = 'VW006';
  end if;
  if new.data ->> 'employerId' <> proj.employer_id then
    raise exception 'payment %: it must be made by the project''s employer', new.id using errcode = 'VW006';
  end if;
  return new;
end $$;

-- Once a payment is confirmed, what was confirmed can never be rewritten.
create function finance.tg_payment_before_update() returns trigger language plpgsql as $$
declare
  k text;
begin
  foreach k in array array['confirmedAmount', 'confirmedAt', 'bankReference'] loop
    if old.data ->> k is not null and old.data -> k is distinct from new.data -> k then
      raise exception 'payment %: % was confirmed and can never change', old.id, k using errcode = 'VW002';
    end if;
  end loop;
  return new;
end $$;

-- An allocation is money a worker earned: only in a funded project, for that project's own participant, and never beyond the round pool.
create function finance.tg_allocation_before_insert() returns trigger language plpgsql as $$
declare
  proj finance.projects;
  rnd  finance.rounds;
  part finance.participants;
  used bigint;
begin
  select * into proj from finance.projects where id = new.data ->> 'projectId';
  if not found or proj.funded_at is null then
    raise exception 'allocation %: nothing can be earned before the project is funded', new.id using errcode = 'VW006';
  end if;
  select * into rnd from finance.rounds where project_id = proj.id and round = (new.data ->> 'round')::integer;
  select * into part from finance.participants where id = new.data ->> 'participantId';
  if rnd.id is null or part.id is null or part.project_id <> proj.id or part.worker_id <> new.data ->> 'workerId' then
    raise exception 'allocation %: the participant, worker and round must belong to the project', new.id using errcode = 'VW006';
  end if;
  select coalesce(sum(a.amount), 0) into used from finance.allocations a where a.project_id = proj.id and a.round = rnd.round and a.status <> 'SUPERSEDED';
  if used + (new.data ->> 'amount')::bigint > rnd.pool_amount then
    raise exception 'allocation %: round % pool of % cannot be exceeded (already allocated %, new %)', new.id, rnd.round, rnd.pool_amount, used, new.data ->> 'amount' using errcode = 'VW006';
  end if;
  return new;
end $$;

-- A payout pays exactly its allocation, and money moves (PROCESSING, PAID) only to the worker's own VERIFIED destination after its cooling period.
create function finance.tg_payout_before_write() returns trigger language plpgsql as $$
declare
  al  finance.allocations;
  dst finance.destinations;
  st  text := new.data ->> 'status';
begin
  if tg_op = 'INSERT' then
    select * into al from finance.allocations where id = new.data ->> 'allocationId';
    if not found or al.amount <> (new.data ->> 'amount')::bigint or al.currency <> new.data ->> 'currency' or al.worker_id <> new.data ->> 'workerId'
       or al.project_id <> new.data ->> 'projectId' or al.round <> (new.data ->> 'round')::integer then
      raise exception 'payout %: it must pay exactly its allocation to the worker who earned it', new.id using errcode = 'VW006';
    end if;
  end if;
  if st in ('PROCESSING', 'PAID') then
    select * into dst from finance.destinations where id = new.data ->> 'destinationId';
    if not found or dst.worker_id <> new.data ->> 'workerId' or dst.status <> 'VERIFIED' then
      raise exception 'payout %: money goes only to the worker''s own verified payout destination', new.id using errcode = 'VW006';
    end if;
    if finance.iso_ts(new.data ->> 'processingAt') is null or dst.eligible_at > finance.iso_ts(new.data ->> 'processingAt') then
      raise exception 'payout %: the payout destination is still in its cooling period', new.id using errcode = 'VW006';
    end if;
  end if;
  return new;
end $$;

-- A refund repays at most what the employer paid.
create function finance.tg_refund_before_insert() returns trigger language plpgsql as $$
declare
  pay finance.payments;
  already bigint;
begin
  select * into pay from finance.payments where id = new.data ->> 'paymentId';
  if not found or pay.project_id <> new.data ->> 'projectId' or pay.confirmed_amount is null then
    raise exception 'refund %: there is nothing confirmed to refund', new.id using errcode = 'VW006';
  end if;
  select coalesce(sum(r.amount), 0) into already from finance.refunds r where r.payment_id = pay.id;
  if already + (new.data ->> 'amount')::bigint > pay.confirmed_amount then
    raise exception 'refund %: refunds would exceed what was paid (% + % > %)', new.id, already, new.data ->> 'amount', pay.confirmed_amount using errcode = 'VW006';
  end if;
  return new;
end $$;

-- A dispute's evidence and messages only ever grow, and a resolved dispute is closed.
create function finance.tg_dispute_before_update() returns trigger language plpgsql as $$
declare
  k text;
begin
  if old.data ->> 'status' = 'RESOLVED' then
    raise exception 'dispute %: it is resolved and closed', old.id using errcode = 'VW002';
  end if;
  foreach k in array array['evidence', 'messages'] loop
    if coalesce(jsonb_array_length(new.data -> k), 0) < coalesce(jsonb_array_length(old.data -> k), 0)
       or exists (
         select 1 from jsonb_array_elements(old.data -> k) with ordinality o(v, i)
         where new.data -> k -> (o.i::integer - 1) is distinct from o.v) then
      raise exception 'dispute %: % can only be added to, never changed or removed', old.id, k using errcode = 'VW002';
    end if;
  end loop;
  return new;
end $$;

-- A signed record keeps its signature, and a revoked one is closed.
create function finance.tg_record_before_update() returns trigger language plpgsql as $$
begin
  if old.data ->> 'status' = 'REVOKED' then
    raise exception 'record %: it was revoked and is closed', old.id using errcode = 'VW002';
  end if;
  if old.data ->> 'signature' is not null and old.data ->> 'signature' is distinct from new.data ->> 'signature' then
    raise exception 'record %: its signature can never change', old.id using errcode = 'VW002';
  end if;
  return new;
end $$;

-- A licence follows a PAID final delivery (or an explicit, evidenced agreement, which the engine approves with two people).
create function finance.tg_license_before_insert() returns trigger language plpgsql as $$
begin
  if new.data ->> 'basis' = 'FINAL_DELIVERY_PAID' and not exists (
    select 1 from finance.allocations a join finance.payouts p on p.allocation_id = a.id
    where a.id = new.data ->> 'allocationId' and a.round = 3 and a.submission_id = new.data ->> 'submissionId' and p.status = 'PAID'
  ) then
    raise exception 'licence %: usage rights are granted only after the final payout is PAID', new.id using errcode = 'VW006';
  end if;
  return new;
end $$;

-- What revenue a project really earned, read from the ledger (the same figures the engine computes before it allocates).
create function finance.project_revenue(pid text)
returns table (fee_earned bigint, fee_reversed bigint, recovery bigint, provider_fees bigint)
language sql stable as $$
  select
    coalesce(sum(l.amount) filter (where e.kind = 'FEE_EARNED' and l.account = 'revenue:platform_fee' and l.side = 'CREDIT'), 0)::bigint,
    coalesce(sum(l.amount) filter (where e.kind = 'REFUND_APPROVED' and l.account = 'revenue:platform_fee' and l.side = 'DEBIT'), 0)::bigint,
    coalesce(sum(l.amount) filter (where e.kind = 'FUNDING_CONFIRMED' and l.account = 'revenue:processing_recovery' and l.side = 'CREDIT'), 0)::bigint,
    coalesce(sum(l.amount) filter (where e.kind = 'PROVIDER_FEE_RECORDED' and l.account = 'expense:processing_fees' and l.side = 'DEBIT'), 0)::bigint
  from finance.ledger_entries e
  cross join lateral jsonb_to_recordset(e.data -> 'lines') as l(account text, side text, amount bigint)
  where e.project_id = pid
$$;

-- Revenue is allocated only for a finished project, only what the ledger says was earned, and only by the policy it names.
create function finance.tg_revenue_allocation_before_insert() returns trigger language plpgsql as $$
declare
  proj finance.projects;
  rev  record;
  pol  finance.allocation_policies;
begin
  select * into proj from finance.projects where id = new.data ->> 'projectId';
  if not found or proj.status not in ('COMPLETED', 'CANCELLED') then
    raise exception 'revenue allocation %: revenue is allocated only when the project is finished', new.id using errcode = 'VW006';
  end if;
  if exists (select 1 from finance.disputes d where d.project_id = proj.id and d.status = 'OPEN') then
    raise exception 'revenue allocation %: the project has an open dispute', new.id using errcode = 'VW006';
  end if;
  select * into rev from finance.project_revenue(proj.id);
  if (new.data ->> 'gross')::bigint <> rev.fee_earned - rev.fee_reversed + rev.recovery or (new.data ->> 'providerFees')::bigint <> rev.provider_fees then
    raise exception 'revenue allocation %: gross % / provider fees % do not match the ledger (% / %)', new.id, new.data ->> 'gross', new.data ->> 'providerFees',
      rev.fee_earned - rev.fee_reversed + rev.recovery, rev.provider_fees using errcode = 'VW006';
  end if;
  select * into pol from finance.allocation_policies where version = (new.data ->> 'policyVersion')::integer;
  if not found or (new.data -> 'bps' ->> 'operations')::integer <> pol.bps_operations or (new.data -> 'bps' ->> 'founder')::integer <> pol.bps_founder
     or (new.data -> 'bps' ->> 'growth')::integer <> pol.bps_growth or (new.data -> 'bps' ->> 'compliance')::integer <> pol.bps_compliance then
    raise exception 'revenue allocation %: the percentages are not those of allocation policy v%', new.id, new.data ->> 'policyVersion' using errcode = 'VW006';
  end if;
  return new;
end $$;

-- The founder reserve moves only two ways: an accrual from an allocation (exactly the founder share), or a payment backed by an approved
-- FOUNDER_PAYMENT ledger entry (which the posting rules allow only out of the founder budget, never out of project money).
create function finance.tg_founder_before_insert() returns trigger language plpgsql as $$
declare
  amt bigint := (new.data ->> 'amount')::bigint;
begin
  if new.data ->> 'type' = 'ACCRUAL' then
    if not exists (select 1 from finance.revenue_allocations a where a.id = new.data ->> 'allocationId' and a.share_founder = amt) then
      raise exception 'founder ledger %: an accrual must equal the founder share of its allocation', new.id using errcode = 'VW006';
    end if;
  elsif not exists (
    select 1 from finance.ledger_entries e
    where e.id = new.data ->> 'ledgerEntryId' and e.kind = 'FOUNDER_PAYMENT'
      and exists (select 1 from jsonb_to_recordset(e.data -> 'lines') as l(account text, side text, amount bigint)
                  where l.account = 'expense:founder_compensation' and l.side = 'DEBIT' and l.amount = amt)
      and exists (select 1 from jsonb_to_recordset(e.data -> 'lines') as l(account text, side text, amount bigint)
                  where l.account = 'asset:operating:founder' and l.side = 'CREDIT' and l.amount = amt)
  ) then
    raise exception 'founder ledger %: a payment must be backed by a founder-budget ledger entry of the same amount', new.id using errcode = 'VW006';
  end if;
  return new;
end $$;

create unique index founder_ledger_one_accrual_per_allocation on finance.founder_ledger (allocation_id) where type = 'ACCRUAL';
create unique index founder_ledger_one_payment_per_entry on finance.founder_ledger (ledger_entry_id) where type = 'PAYMENT';

-- ---------------------------------------------------------------------------------------------------------------------------------
-- Attach the guards. The list mirrors store.js SCHEMA: 'immutable' = [], a list of fields = those only, '*' = any field.
-- ---------------------------------------------------------------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('projects',             '*'),
      ('snapshots',            'status,fundedAt,voidedAt'),
      ('rounds',               '*'),
      ('participants',         '*'),
      ('submissions',          'status,supersededBy,evaluatedAt,revisionDueAt'),
      ('evaluations',          ''),
      ('allocations',          'status,payoutId'),
      ('payouts',              'status,providerId,providerRef,failureReason,failedAt,paidAt,processingAt,bankReference,needsReconciliation,releasedBy,note,manualInstruction,destinationId'),
      ('fee_policies',         ''),
      ('payout_policies',      ''),
      ('allocation_policies',  ''),
      ('settings',             ''),
      ('revenue_ledger',       ''),
      ('revenue_allocations',  ''),
      ('founder_ledger',       ''),
      ('payments',             '*'),
      ('provider_txns',        'status,fee,confirmedAt,reconciledAt,bankReference,rawStatus'),
      ('webhook_events',       'status,result,processedAt,attempts,error'),
      ('refunds',              'status,providerRef,bankReference,failureReason,executedBy,paidAt,needsReconciliation'),
      ('disputes',             '*'),
      ('audit_logs',           ''),
      ('ledger_entries',       ''),
      ('approvals',            'status,decidedBy,decidedAt,decisionReason,result'),
      ('destinations',         'status,active,verifiedAt,verifiedBy,supersededAt'),
      ('records',              'status,signature,signedAt,keyId,revokedAt,revokedReason,revokedBy'),
      ('licenses',             ''),
      ('violations',           ''),
      ('exceptions',           'status,resolvedAt,resolution,resolvedBy'),
      ('fraud_flags',          'status,reviewedBy,reviewedAt'),
      ('notifications',        '*'),
      ('idempotency',          ''),
      ('counters',             '*')
    ) as v(tbl, fields)
  loop
    execute format('create trigger a_no_delete before delete on finance.%I for each row execute function finance.tg_deny_delete()', t.tbl);
    execute format('create trigger a_no_truncate before truncate on finance.%I for each statement execute function finance.tg_deny_truncate()', t.tbl);
    if t.fields = '' then
      execute format('create trigger a_immutable before update on finance.%I for each row execute function finance.tg_immutable()', t.tbl);
    elsif t.fields = '*' then
      execute format('create trigger a_guard before update on finance.%I for each row execute function finance.tg_guard(%L)', t.tbl, '*');
    else
      execute format('create trigger a_guard before update on finance.%I for each row execute function finance.tg_guard(%s)', t.tbl,
                     (select string_agg(quote_literal(f), ', ') from unnest(string_to_array(t.fields, ',')) f));
    end if;
  end loop;
end $$;

-- ledger_balances is not a record of the engine: it is the ledger's running total, written by the ledger trigger only.
create trigger a_no_delete   before delete   on finance.ledger_balances for each row       execute function finance.tg_deny_delete();
create trigger a_no_truncate before truncate on finance.ledger_balances for each statement execute function finance.tg_deny_truncate();
create trigger a_only_ledger before insert or update on finance.ledger_balances for each row execute function finance.tg_balances_guard();

-- Fields that can never change even though the engine's store would allow it.
create trigger b_frozen before update on finance.rounds       for each row execute function finance.tg_frozen('projectId', 'round', 'poolAmount', 'bps');
create trigger b_frozen before update on finance.participants for each row execute function finance.tg_frozen('projectId', 'workerId');
create trigger b_frozen before update on finance.payments     for each row execute function finance.tg_frozen('projectId', 'snapshotId', 'employerId', 'amount', 'currency', 'reference');
create trigger b_frozen before update on finance.disputes     for each row execute function finance.tg_frozen('projectId', 'round', 'roundId', 'type', 'openedBy', 'createdAt', 'reason', 'submissionVersions', 'parties');

-- Born in the first state; later moves only along the machine.
create trigger b_initial before insert on finance.projects     for each row execute function finance.tg_initial_state('project');
create trigger b_initial before insert on finance.rounds       for each row execute function finance.tg_initial_state('round');
create trigger b_initial before insert on finance.payments     for each row execute function finance.tg_initial_state('payment');
create trigger b_initial before insert on finance.payouts      for each row execute function finance.tg_initial_state('payout');
create trigger b_initial before insert on finance.refunds      for each row execute function finance.tg_initial_state('refund');
create trigger b_initial before insert on finance.snapshots    for each row execute function finance.tg_initial_state('snapshot');
create trigger b_initial before insert on finance.approvals    for each row execute function finance.tg_initial_state('approval');
create trigger b_initial before insert on finance.disputes     for each row execute function finance.tg_initial_state('dispute');
create trigger b_initial before insert on finance.records      for each row execute function finance.tg_initial_state('record');
create trigger b_initial before insert on finance.destinations for each row execute function finance.tg_initial_state('destination');
create trigger b_initial before insert on finance.allocations  for each row execute function finance.tg_initial_state('allocation');
create trigger b_initial before insert on finance.exceptions   for each row execute function finance.tg_initial_state('exception');
create trigger b_initial before insert on finance.fraud_flags  for each row execute function finance.tg_initial_state('fraud_flag');

create trigger b_transition before update on finance.projects     for each row execute function finance.tg_transition('project');
create trigger b_transition before update on finance.rounds       for each row execute function finance.tg_transition('round');
create trigger b_transition before update on finance.payments     for each row execute function finance.tg_transition('payment');
create trigger b_transition before update on finance.payouts      for each row execute function finance.tg_transition('payout');
create trigger b_transition before update on finance.refunds      for each row execute function finance.tg_transition('refund');
create trigger b_transition before update on finance.snapshots    for each row execute function finance.tg_transition('snapshot');
create trigger b_transition before update on finance.approvals    for each row execute function finance.tg_transition('approval');
create trigger b_transition before update on finance.disputes     for each row execute function finance.tg_transition('dispute');
create trigger b_transition before update on finance.records      for each row execute function finance.tg_transition('record');
create trigger b_transition before update on finance.destinations for each row execute function finance.tg_transition('destination');
create trigger b_transition before update on finance.allocations  for each row execute function finance.tg_transition('allocation');
create trigger b_transition before update on finance.exceptions   for each row execute function finance.tg_transition('exception');
create trigger b_transition before update on finance.fraud_flags  for each row execute function finance.tg_transition('fraud_flag');

-- Table-specific money rules.
create trigger c_ledger_before   before insert on finance.ledger_entries       for each row execute function finance.tg_ledger_before_insert();
create trigger c_ledger_after    after  insert on finance.ledger_entries       for each row execute function finance.tg_ledger_after_insert();
create trigger c_audit_before    before insert on finance.audit_logs           for each row execute function finance.tg_audit_before_insert();
create trigger c_snapshot        before insert on finance.snapshots            for each row execute function finance.tg_snapshot_before_insert();
create trigger c_project_update  before update on finance.projects             for each row execute function finance.tg_project_before_update();
create trigger c_round           before insert on finance.rounds               for each row execute function finance.tg_round_before_insert();
create trigger c_payment_insert  before insert on finance.payments             for each row execute function finance.tg_payment_before_insert();
create trigger c_payment_update  before update on finance.payments             for each row execute function finance.tg_payment_before_update();
create trigger c_allocation      before insert on finance.allocations          for each row execute function finance.tg_allocation_before_insert();
create trigger c_payout          before insert or update on finance.payouts    for each row execute function finance.tg_payout_before_write();
create trigger c_refund          before insert on finance.refunds              for each row execute function finance.tg_refund_before_insert();
create trigger c_dispute         before update on finance.disputes             for each row execute function finance.tg_dispute_before_update();
create trigger c_record          before update on finance.records              for each row execute function finance.tg_record_before_update();
create trigger c_license         before insert on finance.licenses             for each row execute function finance.tg_license_before_insert();
create trigger c_revenue_alloc   before insert on finance.revenue_allocations  for each row execute function finance.tg_revenue_allocation_before_insert();
create trigger c_founder         before insert on finance.founder_ledger       for each row execute function finance.tg_founder_before_insert();

-- The reference tables themselves are fixed by migrations: nobody edits the posting rules or the state machines at run time.
do $$
declare
  t text;
begin
  foreach t in array array['chain_heads', 'posting_rules', 'valid_transitions', 'initial_states'] loop
    execute format('create trigger a_no_delete before delete on finance.%I for each row execute function finance.tg_deny_delete()', t);
    execute format('create trigger a_no_truncate before truncate on finance.%I for each statement execute function finance.tg_deny_truncate()', t);
  end loop;
end $$;
create function finance.tg_reference_guard() returns trigger language plpgsql as $$
begin
  raise exception 'finance.% is reference data fixed by migrations', tg_table_name using errcode = 'VW002';
end $$;
create trigger a_fixed before update on finance.posting_rules     for each row execute function finance.tg_reference_guard();
create trigger a_fixed before update on finance.valid_transitions for each row execute function finance.tg_reference_guard();
create trigger a_fixed before update on finance.initial_states    for each row execute function finance.tg_reference_guard();
