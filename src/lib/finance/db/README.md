# Wellchance finance database (PostgreSQL)

The SQL in `migrations/` is the durable form of the finance engine in `src/lib/finance/`. It does two jobs:

1. **It stores every record the engine keeps** (33 collections: projects, fee snapshots, rounds, participants, payments, payouts, refunds, disputes, ledger, audit trail, founder reserve, records ...).
2. **It enforces the rules that protect money and history inside the database**, so they hold even if the application has a bug, or someone opens a SQL console.

> **Read this first.** This is a validated schema, not a running database. **No application code in this repository connects to PostgreSQL yet.** The demo and the tests run on the engine's in-memory store. To go live you still need a PostgreSQL store adapter (see "What the application must do"), a managed PostgreSQL server, backups, and the payment-provider credentials listed in `.env.example`. Nothing here moves real money.

## What was validated, and what was not

| | |
|---|---|
| **Validated** | All four migrations apply, re-apply idempotently (checksums), roll back with the down scripts, and apply again. |
| | A kitchen-sink scenario of **129 engine transactions / 1,022 writes** (945 table writes) replayed into PostgreSQL in order: every constraint, state machine and guard trigger accepted what the engine really wrote, and **every table equals the engine's own state row by row**, including the running balances and both chain heads. |
| | **All 86 worlds built by the 118 engine tests** (26,783 writes) replayed into PostgreSQL in order and accepted; 77 of them compared row by row (the other 9 are tests that edit records behind the engine's back to prove the engine notices, so they are not comparable). |
| | **67 attempts to cheat refused with the intended error code** (edit or delete the ledger, pay twice, pay the wrong person, move unearned money into revenue, approve your own request, rewrite a funded project's terms ...), plus 5 look-alike controls that must be allowed. |
| | The same scenario also runs **under the least-privilege role `finance_app`**; that role is refused delete, truncate, ledger edits, running-balance writes and chain-head writes (`42501`). The read-only role cannot read encrypted account numbers. |
| | SQL reconciliation views agree with the engine's own `checkInvariants`, custody position and company-cash figures. |
| **Not validated** | **A production PostgreSQL server.** Everything above ran on **PGlite 0.6.0** (PostgreSQL compiled to WebAssembly, which reports itself as "PostgreSQL 19.0"). Run `validate.mjs` against your own server version before you rely on it. |
| | **Concurrency under load.** The design relies on one advisory lock per command (below); it was exercised only single-session. |
| | **A database adapter for the engine.** None exists. The replay harness writes the same rows an adapter would, but it is test code. |
| | **Backups, replication, disaster recovery, retention and erasure procedures.** |
| | **SHA-256 recomputation inside SQL.** SQL checks numbering, chain links and balance; the engine's `verify` recomputes the hashes. |

### What the database cannot do

* A **superuser can disable triggers** (`ALTER TABLE ... DISABLE TRIGGER`, `session_replication_role = replica`). Keep superuser access away from the application and the team, turn on database audit logging, and run `finance.v_invariants` and the engine's reconciliation on a schedule. The hash chains make an edit that bypasses the triggers **detectable**, not impossible.
* User ids are **opaque text**. There is no `users` table here: identity and sign-in belong to your auth system.
* A row in `destinations` holds **application-encrypted** account details (AES-256-GCM, see `crypto.js`), and the database never sees the key. If the key is lost, the account numbers are lost.
* Legal retention and **erasure requests** (personal-data law) are not solved by this schema. Ledger and audit rows are append-only by design, and destination rows are retired, not deleted. A reviewed procedure (for example destroying the encryption key for a person's ciphertext while the ledger keeps only masked references) needs legal advice before launch.

## Files

| File | What it does |
|---|---|
| `migrations/0001_finance_schema.sql` | Schema `finance`: one table per collection. Each row keeps the engine's record as `data jsonb` plus a revision `rev`; typed columns are **generated from `data`**, so they cannot drift from it. CHECK constraints: integer money only (`bigint`), snapshot arithmetic (`total = budget + fee + tax + processing`, pools add up to the budget, rounds sum to 10,000 bps, structure 5/2/1), no collected payment without a confirmed amount, one live payout attempt per allocation, one active destination per worker, maker-checker, revenue split. |
| `migrations/0002_finance_integrity.sql` | Triggers and reference data. Immutable tables, no delete/truncate anywhere, per-table field whitelists, state machines, birth states, double-entry ledger rules, hash-chain numbering, gap-free audit trail, money rules (frozen funded terms, payout equals allocation, verified owner destination, revenue allocation matches the ledger, founder payment backed by an approved entry). |
| `migrations/0003_finance_views.sql` | Reconciliation and reporting views (`v_invariants`, `v_custody_position`, `v_company_cash`, `v_project_money`, `v_worker_obligations`, `v_revenue_by_month`, `v_founder_reserve`, `v_needs_attention`, masked `v_payout_destinations` ...). |
| `migrations/0004_finance_roles.sql` | Optional. NOLOGIN roles `finance_app` and `finance_readonly` with least privilege. |
| `migrations/down/*.down.sql` | Guarded rollbacks. They refuse unless the session says `set finance.allow_down = 'yes'`, and `0001` refuses whenever the ledger or audit trail has an entry. For undoing a deployment that never went live; financial history is not retired by a script. |
| `migrate.js` | `applyMigrations(client)` (each file in one transaction, checksum recorded, an edited applied file is refused) and `revertMigration(client, '0004', { confirm: true })`. Works with node-postgres or PGlite. |
| `validate/validate.mjs` | The 118-check validation described above (about 10 seconds). |
| `validate/suite.mjs` | Runs every engine test and replays each world into PostgreSQL (about 90 seconds). |
| `../tests/migrations.test.js` | **No database needed.** Fails when the SQL and the JavaScript disagree about posting rules, state machines, mutable fields, unique keys, status lists, grants, down scripts, or when a money column is not `bigint`. It runs with the normal test suite. |

## Running the checks

```bash
npm i -D @electric-sql/pglite                                   # PostgreSQL in WebAssembly, no server needed
node src/lib/finance/db/validate/validate.mjs                    # applies, replays, compares, tries to cheat, roles, down scripts
node src/lib/finance/db/validate/suite.mjs                       # replays the whole engine test suite
node --test src/lib/finance/tests/migrations.test.js             # SQL vs JavaScript drift (no dependency)
```

Applying to a real server with psql (each file is one transaction):

```bash
for f in src/lib/finance/db/migrations/000[1-4]_*.sql; do psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f "$f" || break; done
```

Run the migrations as a dedicated **owner** role, not as a superuser. Three trigger functions are `SECURITY DEFINER` (they write the running balances and the chain heads), and they carry only the power of whoever owns them. Then:

```sql
grant finance_app      to veriwork_service;   -- the application's login
grant finance_readonly to auditor_jane;       -- people who audit
```

## What the application must do (the contract for a PostgreSQL store adapter)

1. **One engine command = one SQL transaction**, started with `select pg_advisory_xact_lock(hashtextextended('veriwork.finance', 0));`. This serialises commands exactly as the in-memory store does, so the chain heads are never contended. Do not run commands in parallel without it.
2. **Insert rows as `(id, data)`** and let the database fill `rev` and the generated columns. Update with `update finance.<t> set data = $2 where id = $1 and rev = $3` and treat zero rows as a version conflict (`rev` is bumped by the trigger).
3. **Never write `finance.ledger_balances` or `finance.chain_heads`.** The ledger and audit triggers maintain them, and the role does not have the privilege.
4. `SELECT ... FOR UPDATE` works only on tables where the role holds UPDATE, which are the mutable tables. The immutable ones (ledger, audit, policies, revenue records) need no row locks.
5. Map the custom error codes to engine errors:

| SQLSTATE | Meaning |
|---|---|
| `VW001` | ledger rule (unbalanced entry, account not allowed for that kind, overdraft, gap in numbering, broken chain) |
| `VW002` | field or row is immutable |
| `VW003` | deletion or truncation is not allowed |
| `VW004` | running balances are written by the ledger trigger only |
| `VW005` | status transition (or birth state) not allowed |
| `VW006` | business rule (conservation of money, maker-checker, ownership, frozen funded terms) |

   Also expect the ordinary `23xxx` constraint errors, and `42501` when a role lacks a privilege.
6. Keep the **engine's own checks on**: it computes the SHA-256 chains, verifies provider signatures and decides business meaning. The database is the last line of defence, not the only one.

## Roles (`0004`)

| Role | May | May not |
|---|---|---|
| `finance_app` | read everything, insert into every engine table, update only the tables whose rows can change | delete, truncate, update the ledger/audit/policies/revenue records, write running balances or chain heads, edit reference data or migration records |
| `finance_readonly` | read every table and view except `destinations` | write anything; read encrypted account numbers (it gets `v_payout_destinations`: bank, holder, last four digits, state) |

Both roles are `NOLOGIN` group roles with no password. Creating login roles, networking and `pg_hba.conf` are your hosting provider's job. New tables added by later migrations start with **no** privileges for these roles; add grants in a new numbered migration.
