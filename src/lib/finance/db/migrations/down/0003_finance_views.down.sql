-- Drops the reporting views. Nothing is lost: they hold no data. Refuses unless the session says it means it:
--     set finance.allow_down = 'yes';
do $$
begin
  if current_setting('finance.allow_down', true) is distinct from 'yes' then
    raise exception 'Refusing to run a down migration. Set finance.allow_down = ''yes'' in this session if you really mean it, and take a backup first.';
  end if;
end $$;

drop view if exists finance.v_payout_destinations;
drop view if exists finance.v_invariants;
drop view if exists finance.v_needs_attention;
drop view if exists finance.v_founder_by_month;
drop view if exists finance.v_founder_reserve;
drop view if exists finance.v_revenue_events_by_month;
drop view if exists finance.v_revenue_by_month;
drop view if exists finance.v_worker_obligations;
drop view if exists finance.v_project_money;
drop view if exists finance.v_company_cash;
drop view if exists finance.v_custody_position;
drop view if exists finance.v_chain_problems;
drop view if exists finance.v_balance_mismatch;
drop view if exists finance.v_trial_balance;
drop view if exists finance.v_account_balances;
delete from finance.schema_migrations where version = '0003';
