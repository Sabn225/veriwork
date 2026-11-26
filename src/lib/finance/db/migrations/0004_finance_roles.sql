-- =====================================================================================================================================
-- 0004  Wellchance finance engine: least-privilege database roles  (OPTIONAL)
--
-- Apply this when the finance tables live in a database that other things also connect to, or when you want the database itself to enforce who
-- can do what. The roles are NOLOGIN group roles: grant membership to the real login roles, e.g.
--     grant finance_app      to veriwork_service;
--     grant finance_readonly to auditor_jane;
--
--   finance_app       what the application's database user needs: read everything, insert everywhere, update only the tables that have
--                     fields that may change. It cannot delete or truncate anything, cannot write the ledger's running balances or the
--                     chain heads (the ledger triggers do that), and cannot edit reference data.
--   finance_readonly  auditors and reporting: the reconciliation views and the tables that hold no bank details. It cannot see the
--                     destinations table (encrypted account numbers); finance.v_payout_destinations shows the masked columns instead.
--
-- It does not create login roles, set passwords or touch pg_hba.conf: that is your hosting provider's / DBA's job.
-- The roles that run migrations (the table owner) are unaffected, and a database superuser can still bypass all of this: see 0002.
-- =====================================================================================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'finance_app') then create role finance_app nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'finance_readonly') then create role finance_readonly nologin; end if;
end $$;

grant usage on schema finance to finance_app, finance_readonly;

-- start from nothing
revoke all on all tables in schema finance from finance_app, finance_readonly;
-- (Functions keep PostgreSQL's default: EXECUTE for everyone. That is deliberate. The helper functions are pure calculations that the views and
--  the guard triggers call with the caller's own rights, so a role that cannot execute them could not even read a view. The trigger functions
--  cannot be called directly at all, and the three that write the running balances and the chain heads are SECURITY DEFINER: see 0002.)

-- the application: read and insert everywhere ...
grant select, insert on all tables in schema finance to finance_app;
-- ... but never the ledger's own bookkeeping, which only the (security definer) ledger triggers may write, and never the fixed reference data
revoke insert on finance.ledger_balances, finance.chain_heads, finance.posting_rules, finance.valid_transitions, finance.initial_states, finance.schema_migrations from finance_app;
-- ... and update only the tables whose rows may change (each is further limited to its allowed fields by the triggers in 0002)
grant update on
  finance.projects, finance.snapshots, finance.rounds, finance.participants, finance.submissions, finance.allocations, finance.payouts,
  finance.payments, finance.provider_txns, finance.webhook_events, finance.refunds, finance.disputes, finance.approvals, finance.destinations,
  finance.records, finance.exceptions, finance.fraud_flags, finance.notifications, finance.counters
to finance_app;
-- (no delete, no truncate, no references, no trigger on anything)

-- auditors and reporting
grant select on all tables in schema finance to finance_readonly;
revoke select on finance.destinations from finance_readonly;
grant select on finance.v_payout_destinations to finance_readonly;

-- Sequences: none are used (the engine numbers the ledger and the audit trail itself), so there is nothing to grant.
-- A later migration that adds a table must add its own grants here or in a new numbered file: new tables start with no privileges for these roles.
