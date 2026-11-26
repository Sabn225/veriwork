#!/usr/bin/env node
// Checks the SQL migrations against a real PostgreSQL engine, using what the finance engine actually does.
//
//   npm i -D @electric-sql/pglite          (PostgreSQL compiled to WebAssembly: no server, no network)
//   node src/lib/finance/db/validate/validate.mjs
//
// 1. applies every migration to an empty database;
// 2. runs a scenario that touches every collection (see scenario.js) on an engine whose store records each committed write;
// 3. replays those writes, transaction by transaction and in order, into PostgreSQL. Every table constraint, state machine, ledger rule and
//    guard trigger must accept what the engine really wrote;
// 4. compares the database with the engine's own state, row by row (including the running balances the ledger trigger keeps);
// 5. compares SQL reconciliation views (0003) with the engine's own reconciliation;
// 6. tries to cheat (edit the ledger, pay twice, approve your own request, move unearned funds into revenue ...) and checks that PostgreSQL
//    refuses each attempt with the intended error code.
//
// It validates the SCHEMA and RULES. It does not validate a production Postgres server, a network, or an application database adapter
// (none exists in this repository yet).
import { createRecordingStore } from './recordingStore.js';
import { buildKitchenSink } from './scenario.js';
import { applyMigrations, listMigrations, revertMigration } from '../migrate.js';
import { SCHEMA } from '../../store.js';
import { tamperTests } from './tamper.js';
import { compareState, replayLog } from './replay.js';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch {
  console.error('PGlite is not installed. Run:  npm i -D @electric-sql/pglite');
  process.exit(2);
}

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `\n      ${detail}`}`); };

const db = new PGlite();
const version = (await db.query('select version() v')).rows[0].v;
console.log(`Engine: ${version}\n`);

// 1. migrations ---------------------------------------------------------------------------------------------------------------------
const applied = await applyMigrations(db);
check(`applied ${applied.length} migrations (${applied.join(', ')})`, applied.length === listMigrations().length);
const again = await applyMigrations(db);
check('re-running the migrations changes nothing (checksums match)', again.length === 0);

// 2 + 3. scenario, then replay ---------------------------------------------------------------------------------------------------------
const store = createRecordingStore();
const { w } = await buildKitchenSink({ store });
const writes = store.log.reduce((n, t) => n + t.writes.length, 0);
console.log(`\nScenario: ${store.log.length} engine transactions, ${writes} writes\n`);

const log = store.log;
const replay = await replayLog(db, log);
check(`replayed all ${replay.writes} engine writes in order`, replay.ok, replay.failure || '');

// 4. state comparison -----------------------------------------------------------------------------------------------------------------
if (replay.ok) {
  const bad = await compareState(db, store);
  check(`every table equals the engine's state, row by row, and the chain heads match (${Object.keys(SCHEMA).length} collections)`, bad.length === 0, bad.slice(0, 5).join('\n      '));

// 5. reconciliation views ---------------------------------------------------------------------------------------------------------------
  try {
    const inv = (await db.query('select name, ok, detail from finance.v_invariants')).rows;
    const failed = inv.filter((r) => !r.ok);
    check(`SQL invariants hold (${inv.length} checks: ${inv.map((r) => r.name).join(', ')})`, failed.length === 0, failed.map((f) => `${f.name} ${JSON.stringify(f.detail)}`).join('\n      '));
    const engine = await w.engine.analytics.checkInvariants(w.auditor);
    check('the engine\'s own reconciliation agrees (checkInvariants)', engine.ok, JSON.stringify(engine.failed).slice(0, 300));
    const cust = (await db.query('select custody::int custody, accounted_for::int accounted_for from finance.v_custody_position')).rows[0];
    const eng = (await w.engine.analytics.operations(w.auditor)).custody;
    check('SQL custody position equals the engine\'s (custody and everything owed out of it)', cust.custody === eng.custody && cust.accounted_for === eng.accountedFor, `${JSON.stringify(cust)} vs ${eng.custody}/${eng.accountedFor}`);
    const cash = (await db.query('select total::int total from finance.v_company_cash')).rows[0];
    const engCash = (await w.engine.analytics.operations(w.auditor)).cash;
    check('SQL company cash (operating earmarks only) equals the engine\'s', cash.total === engCash.total, `${cash.total} vs ${engCash.total}`);
  } catch (e) {
    check('reconciliation views', false, e.message);
  }
}

// 6. attempts to cheat ----------------------------------------------------------------------------------------------------------------
if (replay.ok) {
  console.log('');
  for (const t of tamperTests) {
    let outcome = 'no error';
    let code = null;
    let where = '';
    await db.exec('begin');
    try {
      await t.run(db);
    } catch (e) { code = e.code || null; outcome = e.message; where = `${e.constraint || ''} ${e.message}`; }
    await db.exec('rollback');
    const ok = t.expect === null ? code === null : code === t.expect && (!t.match || where.includes(t.match));
    check(`${t.name}${t.expect ? ` -> refused (${t.expect})` : ' -> allowed (control)'}`, ok, ok ? '' : `expected ${t.expect}${t.match ? ` ~ "${t.match}"` : ''}, got ${code || 'success'}: ${outcome}`);
  }
}

// 7. least-privilege roles (0004) -------------------------------------------------------------------------------------------------------
if (replay.ok) {
  console.log('\nRoles (0004)');
  const rolesDb = new PGlite();
  await applyMigrations(rolesDb);
  const code = async (d, sql) => { try { await d.query(sql); return null; } catch (e) { return e.code || e.message; } };

  await rolesDb.exec('set role finance_app');
  const asApp = await replayLog(rolesDb, log);
  check(`the whole scenario (${asApp.writes} writes) runs under the application role finance_app and is accepted`, asApp.ok, asApp.failure || '');
  if (asApp.ok) {
    const bad = await compareState(rolesDb, store);
    check('...and the result is identical to the engine\'s state (balances and chain heads were written by the definer triggers, not by the role)', bad.length === 0, bad.slice(0, 3).join('\n      '));
  }
  const appAttempts = [
    ['delete a ledger entry', 'delete from finance.ledger_entries'],
    ['delete an audit entry', 'delete from finance.audit_logs'],
    ['truncate the ledger', 'truncate finance.ledger_entries'],
    ['edit a ledger entry', 'update finance.ledger_entries set rev = rev'],
    ['edit an audit entry', 'update finance.audit_logs set rev = rev'],
    ['edit a revenue allocation', 'update finance.revenue_allocations set rev = rev'],
    ['edit a founder ledger line', 'update finance.founder_ledger set rev = rev'],
    ['write a running balance', "insert into finance.ledger_balances (id, debit, credit) values ('X', 1, 0)"],
    ['edit a running balance', 'update finance.ledger_balances set debit = 0'],
    ['rewind a chain head', "update finance.chain_heads set hash = 'x'"],
    ['change a posting rule', 'delete from finance.posting_rules'],
    ['change a state machine', 'delete from finance.valid_transitions'],
    ['delete a project', 'delete from finance.projects'],
    ['delete a payout destination', 'delete from finance.destinations'],
    ['record a migration', "insert into finance.schema_migrations (version, name, checksum) values ('9999', 'x', 'x')"],
  ];
  for (const [what, sql] of appAttempts) {
    const c = await code(rolesDb, sql);
    check(`finance_app cannot ${what} -> refused (42501)`, c === '42501', `got ${c || 'success'}`);
  }
  check('finance_app can still do its job: read payout destinations and touch a mutable table', (await code(rolesDb, 'select count(*) from finance.destinations')) === null && (await code(rolesDb, 'update finance.notifications set rev = rev where false')) === null);

  await rolesDb.exec('reset role');
  await rolesDb.exec('set role finance_readonly');
  const roAttempts = [
    ['read the ledger', 'select count(*) from finance.ledger_entries', null],
    ['read the audit trail', 'select count(*) from finance.audit_logs', null],
    ['read the reconciliation views', 'select count(*) from finance.v_invariants', null],
    ['read masked payout destinations', 'select count(*) from finance.v_payout_destinations', null],
    ['read the destinations table (encrypted account numbers)', 'select count(*) from finance.destinations', '42501'],
    ['insert anything', "insert into finance.counters (id, data) values ('Z', '{\"id\":\"Z\"}')", '42501'],
    ['update anything', 'update finance.projects set rev = rev', '42501'],
    ['delete anything', 'delete from finance.projects', '42501'],
  ];
  for (const [what, sql, want] of roAttempts) {
    const c = await code(rolesDb, sql);
    check(`finance_readonly ${want ? `cannot ${what} -> refused (${want})` : `can ${what}`}`, c === want, `got ${c || 'success'}`);
  }
  const inv = (await rolesDb.query('select name, ok from finance.v_invariants')).rows;
  check('finance_readonly sees every SQL invariant holding', inv.length > 0 && inv.every((r) => r.ok === true), inv.filter((r) => !r.ok).map((r) => r.name).join(', '));
  const cols = (await rolesDb.query("select column_name from information_schema.columns where table_schema = 'finance' and table_name = 'v_payout_destinations'")).rows.map((r) => r.column_name);
  check('the masked destinations view carries no ciphertext or full account number column', !cols.some((c) => /cipher|account_number|iban/.test(c)), cols.join(', '));
  await rolesDb.exec('reset role');
  await rolesDb.close();
}

// 8. down scripts -----------------------------------------------------------------------------------------------------------------------
if (replay.ok) {
  console.log('\nDown scripts');
  const msg = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };

  const used = new PGlite();
  await applyMigrations(used);
  const usedReplay = await replayLog(used, log);
  check('(set-up) a database that holds the scenario\'s ledger and audit trail', usedReplay.ok, usedReplay.failure || '');

  const noConfirm = await msg(() => revertMigration(used, '0004'));
  check('a down script refuses to run without explicit confirmation', !!noConfirm && /Refusing to run a down migration/.test(noConfirm), noConfirm || 'it ran');
  check('...and nothing changed', (await used.query("select count(*)::int n from finance.schema_migrations where version = '0004'")).rows[0].n === 1);

  await revertMigration(used, '0004', { confirm: true });
  check('down 0004 removes both roles and records it', (await used.query("select count(*)::int n from pg_roles where rolname like 'finance\\_%'")).rows[0].n === 0 && (await used.query("select count(*)::int n from finance.schema_migrations where version = '0004'")).rows[0].n === 0);
  await revertMigration(used, '0003', { confirm: true });
  check('down 0003 drops every reporting view', (await used.query("select count(*)::int n from information_schema.views where table_schema = 'finance'")).rows[0].n === 0);
  await revertMigration(used, '0002', { confirm: true });
  const left = (await used.query(`select (select count(*)::int from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'finance' and not t.tgisinternal) triggers,
                                         (select string_agg(p.proname, ',' order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'finance') functions,
                                         (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'finance' and c.relname in ('chain_heads', 'posting_rules', 'valid_transitions', 'initial_states')) reference_tables`)).rows[0];
  check('down 0002 leaves no trigger, no function except the two from 0001, and no reference table', left.triggers === 0 && left.functions === 'iso_ts,sum_ints' && left.reference_tables === 0, JSON.stringify(left));
  const refuse = await msg(() => revertMigration(used, '0001', { confirm: true }));
  check('down 0001 refuses to drop a schema whose ledger holds entries, even when confirmed', !!refuse && /not empty/.test(refuse), refuse || 'it ran');
  check('...and the financial records are all still there', (await used.query('select count(*)::int n from finance.ledger_entries')).rows[0].n > 0);
  await used.close();

  const empty = new PGlite();
  await applyMigrations(empty);
  for (const v of ['0004', '0003', '0002', '0001']) await revertMigration(empty, v, { confirm: true });
  check('on an empty database all four down scripts run, newest first, and the schema is gone', (await empty.query("select count(*)::int n from pg_namespace where nspname = 'finance'")).rows[0].n === 0);
  const again2 = await applyMigrations(empty);
  check(`...and the migrations apply again from scratch (${again2.length})`, again2.length === listMigrations().length);
  await empty.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed${failed.length ? `, ${failed.length} FAILED` : ''}`);
process.exit(failed.length ? 1 : 0);
