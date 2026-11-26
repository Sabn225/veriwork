-- Removes the rules that protect history (triggers, reference tables). This LEAVES THE DATA UNPROTECTED: anyone with write access can then
-- edit the ledger. Use it only to roll back a deployment that has not gone live. Refuses unless the session says it means it:
--     set finance.allow_down = 'yes';
do $$
begin
  if current_setting('finance.allow_down', true) is distinct from 'yes' then
    raise exception 'Refusing to run a down migration. Set finance.allow_down = ''yes'' in this session if you really mean it, and take a backup first.';
  end if;
end $$;

do $$
declare
  t record;
begin
  for t in select c.relname, tg.tgname from pg_trigger tg join pg_class c on c.oid = tg.tgrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'finance' and not tg.tgisinternal loop
    execute format('drop trigger if exists %I on finance.%I', t.tgname, t.relname);
  end loop;
end $$;

drop index if exists finance.founder_ledger_one_accrual_per_allocation;
drop index if exists finance.founder_ledger_one_payment_per_entry;
drop function if exists finance.tg_reference_guard();
drop function if exists finance.tg_founder_before_insert();
drop function if exists finance.tg_revenue_allocation_before_insert();
drop function if exists finance.project_revenue(text);
drop function if exists finance.tg_license_before_insert();
drop function if exists finance.tg_record_before_update();
drop function if exists finance.tg_dispute_before_update();
drop function if exists finance.tg_refund_before_insert();
drop function if exists finance.tg_payout_before_write();
drop function if exists finance.tg_allocation_before_insert();
drop function if exists finance.tg_payment_before_update();
drop function if exists finance.tg_payment_before_insert();
drop function if exists finance.tg_round_before_insert();
drop function if exists finance.tg_project_before_update();
drop function if exists finance.tg_snapshot_before_insert();
drop function if exists finance.tg_audit_before_insert();
drop function if exists finance.tg_balances_guard();
drop function if exists finance.tg_ledger_after_insert();
drop function if exists finance.tg_ledger_before_insert();
drop function if exists finance.tg_initial_state();
drop function if exists finance.tg_transition();
drop function if exists finance.tg_frozen();
drop function if exists finance.tg_guard();
drop function if exists finance.tg_immutable();
drop function if exists finance.tg_deny_truncate();
drop function if exists finance.tg_deny_delete();
drop table if exists finance.initial_states;
drop table if exists finance.valid_transitions;
drop table if exists finance.posting_rules;
drop table if exists finance.chain_heads;
delete from finance.schema_migrations where version = '0002';
