-- Removes the privileges granted by 0004 and the two roles. Refuses unless the session says it means it:
--     set finance.allow_down = 'yes';
do $$
begin
  if current_setting('finance.allow_down', true) is distinct from 'yes' then
    raise exception 'Refusing to run a down migration. Set finance.allow_down = ''yes'' in this session if you really mean it, and take a backup first.';
  end if;
end $$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'finance_app') then
    revoke all on all tables in schema finance from finance_app;
    revoke usage on schema finance from finance_app;
  end if;
  if exists (select 1 from pg_roles where rolname = 'finance_readonly') then
    revoke all on all tables in schema finance from finance_readonly;
    revoke usage on schema finance from finance_readonly;
  end if;
end $$;
drop role if exists finance_app;
drop role if exists finance_readonly;
delete from finance.schema_migrations where version = '0004';
