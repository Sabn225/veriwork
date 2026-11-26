-- Drops every finance table. THIS DESTROYS FINANCIAL RECORDS. It refuses to run if the ledger or the audit trail holds a single entry:
-- financial history is retired by a documented, approved procedure (backup, export, legal retention), never by a script.
--     set finance.allow_down = 'yes';
do $$
begin
  if current_setting('finance.allow_down', true) is distinct from 'yes' then
    raise exception 'Refusing to run a down migration. Set finance.allow_down = ''yes'' in this session if you really mean it, and take a backup first.';
  end if;
  if exists (select 1 from finance.ledger_entries) or exists (select 1 from finance.audit_logs) then
    raise exception 'Refusing to drop the finance schema: the ledger or the audit trail is not empty. Financial history is never dropped by a script.';
  end if;
end $$;

drop schema finance cascade;
