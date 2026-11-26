// The SQL migrations repeat some rules of the JavaScript engine (posting rules, state machines, which fields may change, unique keys).
// This test needs no database: it reads the .sql files and fails when the two sides drift apart. The behaviour itself is exercised
// against a real PostgreSQL engine by db/validate/validate.mjs and suite.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { POSTING_RULES } from '../ledger.js';
import { PROJECT_TRANSITIONS, ROUND_TRANSITIONS, PAYMENT_TRANSITIONS, PAYOUT_TRANSITIONS, REFUND_TRANSITIONS } from '../stateMachine.js';
import { SCHEMA } from '../store.js';
import {
  PROJECT_STATUS, ROUND_STATUS, PAYMENT_STATUS, PARTICIPANT_STATUS, SUBMISSION_STATUS, DISPUTE_STATUS, APPROVAL_STATUS, RECORD_STATUS, DESTINATION_STATUS,
} from '../constants.js';
import { listMigrations } from '../db/migrate.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'db', 'migrations');
const raw = (name, sub = '') => readFileSync(path.join(DIR, sub, name), 'utf8');
const FILES = readdirSync(DIR).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
const downName = (f) => f.replace(/\.sql$/, '.down.sql');

// Removes -- comments (but not a "--" inside a string literal).
function stripComments(sql) {
  let out = '';
  let inString = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (inString) {
      out += ch;
      if (ch === "'") { if (sql[i + 1] === "'") { out += "'"; i += 1; } else inString = false; }
    } else if (ch === "'") { inString = true; out += ch; }
    else if (ch === '-' && sql[i + 1] === '-') { while (i < sql.length && sql[i] !== '\n') i += 1; out += '\n'; }
    else out += ch;
  }
  return out;
}
const withoutStrings = (sql) => sql.replace(/'(?:[^']|'')*'/g, "''");
const code = Object.fromEntries(FILES.map((f) => [f.slice(0, 4), stripComments(raw(f))]));

// The text between the parentheses that follow `create table finance.<name>`, quote- and parenthesis-aware.
function tableBodies(sql) {
  const out = new Map();
  const re = /create table (?:if not exists )?finance\.(\w+)\s*\(/g;
  let m;
  while ((m = re.exec(sql))) {
    let depth = 1;
    let inString = false;
    let i = re.lastIndex;
    for (; i < sql.length && depth > 0; i += 1) {
      const ch = sql[i];
      if (inString) { if (ch === "'") inString = false; } else if (ch === "'") inString = true; else if (ch === '(') depth += 1; else if (ch === ')') depth -= 1;
    }
    out.set(m[1], sql.slice(re.lastIndex, i - 1));
  }
  return out;
}

function seed(sql, table) {
  const m = new RegExp(`insert into finance\\.${table}\\s*\\(([^)]*)\\)\\s*values([\\s\\S]*?);`, 'i').exec(sql);
  assert.ok(m, `0002 has no seed rows for ${table}`);
  return [...m[2].matchAll(/\(([^()]*)\)/g)].map((r) => r[1].split(',').map((v) => v.trim().replace(/^'(.*)'$/s, '$1')));
}

const sorted = (xs) => [...xs].sort();
const diff = (a, b) => ({ onlyInSql: sorted([...a].filter((x) => !b.has(x))), onlyInJs: sorted([...b].filter((x) => !a.has(x))) });
const sameSet = (sqlSet, jsSet, what) => {
  const d = diff(sqlSet, jsSet);
  assert.deepEqual(d, { onlyInSql: [], onlyInJs: [] }, `${what} differ between SQL and JavaScript`);
};

// ---------- the files themselves ----------------------------------------------------------------------------------------------------

test('migrations are numbered 0001.. without gaps and every one has a guarded down script', () => {
  assert.deepEqual(FILES.map((f) => f.slice(0, 4)), FILES.map((_, i) => String(i + 1).padStart(4, '0')));
  const found = listMigrations();
  assert.equal(found.length, FILES.length);
  found.forEach((m) => assert.match(m.checksum, /^[0-9a-f]{64}$/));
  for (const f of FILES) {
    const down = raw(downName(f), 'down');
    assert.match(down, /finance\.allow_down/, `${downName(f)} must refuse to run unless the session confirms`);
  }
  const extra = readdirSync(path.join(DIR, 'down')).filter((f) => !FILES.map(downName).includes(f));
  assert.deepEqual(extra, [], 'a down script with no migration');
  assert.match(raw(downName(FILES[0]), 'down'), /ledger_entries[\s\S]*audit_logs[\s\S]*Refusing to drop/, '0001 down must refuse while the ledger or audit trail has entries');
});

test('no migration drops history: no DROP TABLE, DELETE FROM or DROP SCHEMA in any up script', () => {
  for (const [v, sql] of Object.entries(code)) {
    assert.doesNotMatch(withoutStrings(sql), /\b(drop\s+table|drop\s+schema|delete\s+from)\b/i, `0${v} would destroy rows or tables`);
  }
});

test('money is integer: no float, numeric, decimal or money type anywhere, and every amount column is bigint', () => {
  for (const [v, sql] of Object.entries(code)) {
    assert.doesNotMatch(withoutStrings(sql), /\b(float4|float8|float|double\s+precision|real|numeric|decimal|money)\b/i, `${v} uses a non-integer number type`);
  }
  const looksLikeMoney = /(amount|fee|budget|total|pool|payable|balance|debit|credit|share|price|cost|payout|refund|net|distributable|reserve|target|accrued|paid|remaining|tax)/;
  const notMoney = /(bps|version|_id$|_at$|^id$|status|kind|type|reference|ref$|currency|policy|reason|note)/;
  const keywords = new Set(['constraint', 'primary', 'foreign', 'unique', 'check']);
  let money = 0;
  for (const [table, body] of tableBodies(code['0001'])) {
    for (const m of body.matchAll(/^\s{2}(\w+)\s+(\w+)/gm)) {
      const [, name, type] = m;
      if (keywords.has(name) || !looksLikeMoney.test(name) || notMoney.test(name)) continue;
      money += 1;
      assert.equal(type, 'bigint', `${table}.${name} is ${type}, money must be bigint`);
    }
  }
  assert.ok(money >= 30, `expected to inspect many amount columns, found ${money}`);
});

// ---------- the tables ------------------------------------------------------------------------------------------------------------

test('there is one table for every engine collection, and nothing else but the known helper tables', () => {
  const created = new Set([...tableBodies(code['0001']).keys()]);
  const helpers = new Set(['schema_migrations']);
  sameSet(new Set([...created].filter((t) => !helpers.has(t))), new Set(Object.keys(SCHEMA)), 'the tables in 0001 and the collections of store.js');
  const second = new Set([...tableBodies(code['0002']).keys()]);
  assert.deepEqual(sorted(second), ['chain_heads', 'initial_states', 'posting_rules', 'valid_transitions']);
});

test('every table keeps the raw record AND a store revision (the running balances are the one typed table, written only by the ledger trigger)', () => {
  for (const name of Object.keys(SCHEMA)) {
    const body = tableBodies(code['0001']).get(name);
    assert.match(body, /\bid\s+text primary key/, `${name} needs a text primary key`);
    assert.match(body, /\brev\s+integer not null default 1/, `${name} needs the store revision`);
    if (name === 'ledger_balances') {
      assert.match(body, /\bdebit\s+bigint\s+not null/);
      assert.match(body, /\bcredit\s+bigint\s+not null/);
      assert.match(body, /ledger_balances_overdraft_chk/, 'cash and liabilities must never run below zero');
    } else {
      assert.match(body, /\bdata\s+jsonb not null/, `${name} needs the raw record`);
      // idempotency keys and counters are plain key/value rows: nothing to type
      if (!['idempotency', 'counters'].includes(name)) assert.match(body, /generated always as/, `${name} needs typed columns generated from the record, so they cannot drift from it`);
    }
  }
});

// ---------- ledger posting rules ------------------------------------------------------------------------------------------------

test('posting rules in 0002 are exactly POSTING_RULES in ledger.js', () => {
  const sql = new Set(seed(code['0002'], 'posting_rules').map(([kind, side, account, prefix]) => `${kind}|${side}|${account}|${prefix}`));
  const js = new Set(Object.entries(POSTING_RULES).flatMap(([kind, rule]) => [['DEBIT', rule.debit], ['CREDIT', rule.credit]]
    .flatMap(([side, accounts]) => accounts.map((a) => (a.endsWith(':*') ? `${kind}|${side}|${a.slice(0, -1)}|true` : `${kind}|${side}|${a}|false`)))));
  assert.ok(js.size > 40);
  sameSet(sql, js, 'posting rules');
});

// ---------- state machines ------------------------------------------------------------------------------------------------------------

const JS_MACHINES = { project: PROJECT_TRANSITIONS, round: ROUND_TRANSITIONS, payment: PAYMENT_TRANSITIONS, payout: PAYOUT_TRANSITIONS, refund: REFUND_TRANSITIONS };
const MACHINE_TABLE = {
  project: 'projects', round: 'rounds', payment: 'payments', payout: 'payouts', refund: 'refunds', snapshot: 'snapshots', approval: 'approvals',
  dispute: 'disputes', record: 'records', destination: 'destinations', allocation: 'allocations', exception: 'exceptions', fraud_flag: 'fraud_flags',
};

// Statuses a table accepts although no transition leads to them (the engine can write them directly, or they are reserved).
// - payments: the product brief lists PAYOUT_PENDING, PROCESSING and PAID next to the payment statuses; in the engine they belong to the payout
//   machine, so a funding payment never reaches them. The constants keep the brief's names.
// - allocations: SUPERSEDED. The engine's queries already ignore such allocations, but no command creates one today.
const SPARE_STATUSES = { allocation: ['SUPERSEDED'], payment: ['PAYOUT_PENDING', 'PROCESSING', 'PAID'] };

function statusLists() {
  const out = new Map();
  for (const [table, body] of tableBodies(code['0001'])) {
    const m = /constraint\s+\w+_status_chk\s+check\s*\(\s*status in \(([^)]*)\)\s*\)/i.exec(body);
    if (m) out.set(table, new Set(m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, ''))));
  }
  return out;
}

test('the status CHECK lists equal the status constants of the engine', () => {
  const lists = statusLists();
  const pairs = {
    projects: PROJECT_STATUS, rounds: ROUND_STATUS, payments: PAYMENT_STATUS, participants: PARTICIPANT_STATUS, submissions: SUBMISSION_STATUS,
    disputes: DISPUTE_STATUS, approvals: APPROVAL_STATUS, records: RECORD_STATUS, destinations: DESTINATION_STATUS,
    payouts: Object.fromEntries(Object.keys(PAYOUT_TRANSITIONS).map((k) => [k, k])), refunds: Object.fromEntries(Object.keys(REFUND_TRANSITIONS).map((k) => [k, k])),
  };
  for (const [table, constants] of Object.entries(pairs)) {
    assert.ok(lists.has(table), `${table} has no status CHECK`);
    sameSet(lists.get(table), new Set(Object.values(constants)), `${table} statuses`);
  }
});

test('valid_transitions in 0002 are exactly the five JavaScript state machines', () => {
  const rows = seed(code['0002'], 'valid_transitions');
  for (const [machine, edges] of Object.entries(JS_MACHINES)) {
    const sql = new Set(rows.filter(([m]) => m === machine).map(([, from, to]) => `${from}>${to}`));
    const js = new Set(Object.entries(edges).flatMap(([from, tos]) => tos.map((to) => `${from}>${to}`)));
    assert.ok(js.size > 3);
    sameSet(sql, js, `${machine} transitions`);
  }
});

test('the other machines in 0002 only use statuses their table allows, start in their initial state and can reach all of their states', () => {
  const rows = seed(code['0002'], 'valid_transitions');
  const initial = new Map(seed(code['0002'], 'initial_states').map(([m, s]) => [m, s]));
  const lists = statusLists();
  assert.deepEqual(sorted(initial.keys()), sorted(Object.keys(MACHINE_TABLE)), 'initial_states must cover every machine');
  for (const [machine, table] of Object.entries(MACHINE_TABLE)) {
    const allowed = lists.get(table) || (() => {
      // allocations / exceptions / fraud flags: the CHECK is declared in the table body, with the same shape
      const m = new RegExp(`${table}_status_chk\\s+check\\s*\\(status in \\(([^)]*)\\)`, 'i').exec(code['0001']);
      return new Set(m[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')));
    })();
    const edges = rows.filter(([m]) => m === machine);
    assert.ok(edges.length > 0, `${machine} has no transitions`);
    assert.ok(allowed.has(initial.get(machine)), `${machine}: initial state ${initial.get(machine)} is not an allowed status`);
    const used = new Set(edges.flatMap(([, f, t]) => [f, t]));
    used.forEach((s) => assert.ok(allowed.has(s), `${machine}: ${s} is not allowed by the ${table} CHECK`));
    // the CHECK may not allow a status that no transition can ever reach, except those listed here on purpose
    const spare = [...allowed].filter((s) => !used.has(s));
    assert.deepEqual(spare, SPARE_STATUSES[machine] || [], `${machine}: statuses allowed by ${table} but not part of the state machine`);
    const reach = new Set([initial.get(machine)]);
    for (let changed = true; changed;) {
      changed = false;
      for (const [, f, t] of edges) if (reach.has(f) && !reach.has(t)) { reach.add(t); changed = true; }
    }
    sameSet(reach, used, `${machine}: states reachable from ${initial.get(machine)} and states mentioned`);
  }
  // for the five machines of stateMachine.js the first status listed is the one a row is born in
  for (const [machine, edges] of Object.entries(JS_MACHINES)) assert.equal(initial.get(machine), Object.keys(edges)[0], `${machine} initial state`);
});

// ---------- what may change ---------------------------------------------------------------------------------------------------------------

test('the guard triggers allow exactly the fields store.js allows to change (SQL may only be stricter, and only where listed)', () => {
  const block = /select \* from \(values([\s\S]*?)\) as v\(tbl, fields\)/.exec(code['0002']);
  assert.ok(block, 'guard list not found in 0002');
  const sql = new Map([...block[1].matchAll(/\('(\w+)',\s*'([^']*)'\)/g)].map((m) => [m[1], m[2]]));
  sameSet(new Set(sql.keys()), new Set(Object.keys(SCHEMA).filter((n) => n !== 'ledger_balances')), 'tables with a guard');
  const stricter = [];
  for (const [name, def] of Object.entries(SCHEMA)) {
    if (name === 'ledger_balances') continue;
    const fields = sql.get(name);
    if (def.mutable === null) { if (fields !== '*') stricter.push(name); }
    else if (def.mutable.length === 0) assert.equal(fields, '', `${name} is immutable in store.js`);
    else assert.deepEqual(sorted(fields.split(',')), sorted(def.mutable), `${name} mutable fields`);
  }
  assert.deepEqual(stricter, ['destinations'], 'the only table where SQL is deliberately stricter than the store');
});

// ---------- unique keys ---------------------------------------------------------------------------------------------------------------

const UNIQUE_COLUMNS = {
  'participants.project_worker': ['project_id', 'worker_id'],
  'submissions.participant_round_version': ['participant_id', 'round', 'version'],
  'allocations.participant_round_kind': ['participant_id', 'round', 'kind'],
  'payouts.allocation_attempt': ['allocation_id', 'attempt'],
  'payouts.idempotency': ['idempotency_key'],
  'fee_policies.version': ['version'],
  'payout_policies.version': ['version'],
  'allocation_policies.version': ['version'],
  'settings.version': ['version'],
  'revenue_allocations.project_sweep': ['project_id', 'sweep_id'],
  'founder_ledger.seq': ['seq'],
  'payments.provider_ref': ['provider_id', 'provider_ref'],
  'payments.reference': ['reference'],
  'provider_txns.provider_ref': ['provider_id', 'kind', 'provider_ref'],
  'webhook_events.event': ['provider_id', 'event_id'],
  'refunds.idempotency': ['idempotency_key'],
  'audit_logs.seq': ['seq'],
  'ledger_entries.seq': ['seq'],
  'ledger_entries.idempotency': ['idempotency_key'],
  'records.verification': ['verification_id'],
};

test('every unique key of store.js is a UNIQUE constraint or unique index in 0001', () => {
  const fromStore = Object.entries(SCHEMA).flatMap(([name, def]) => Object.keys(def.unique || {}).map((c) => `${name}.${c}`));
  sameSet(new Set(Object.keys(UNIQUE_COLUMNS)), new Set(fromStore), 'unique keys listed in this test and in store.js');
  const decl = new Map();
  const add = (table, cols) => decl.set(table, [...(decl.get(table) || []), cols.split(',').map((c) => c.trim())]);
  for (const [table, body] of tableBodies(code['0001'])) for (const m of body.matchAll(/unique\s*\(([^)]*)\)/gi)) add(table, m[1]);
  for (const m of code['0001'].matchAll(/create unique index \w+\s+on finance\.(\w+)\s*\(([^)]*)\)/gi)) add(m[1], m[2]);
  for (const [key, cols] of Object.entries(UNIQUE_COLUMNS)) {
    const [table] = key.split('.');
    assert.ok((decl.get(table) || []).some((d) => d.join(',') === cols.join(',')), `${key}: no unique constraint on ${table}(${cols.join(', ')})`);
  }
});

// ---------- privileges ---------------------------------------------------------------------------------------------------------------

test('0004 grants UPDATE exactly on the collections that may change, and never on the ledger bookkeeping or reference data', () => {
  const sql = code['0004'];
  const granted = /grant update on([\s\S]*?)to finance_app;/.exec(sql)[1].split(',').map((s) => s.trim().replace(/^finance\./, '')).filter(Boolean);
  const mayChange = Object.entries(SCHEMA).filter(([n, d]) => n !== 'ledger_balances' && !(Array.isArray(d.mutable) && d.mutable.length === 0)).map(([n]) => n);
  assert.deepEqual(sorted(granted), sorted(mayChange), 'UPDATE grants');
  const withheld = /revoke insert on([\s\S]*?)from finance_app;/.exec(sql)[1].split(',').map((s) => s.trim().replace(/^finance\./, '')).filter(Boolean);
  const notEngine = [...tableBodies(code['0001']).keys(), ...tableBodies(code['0002']).keys()].filter((t) => !(t in SCHEMA) || t === 'ledger_balances');
  assert.deepEqual(sorted(withheld), sorted(notEngine), 'tables the application role may not insert into');
  assert.match(sql, /revoke select on finance\.destinations from finance_readonly/, 'auditors must not read encrypted account numbers');
  assert.match(sql, /create role finance_app nologin/);
  assert.doesNotMatch(sql, /\b(superuser|createrole|createdb|bypassrls|login\s+password|password\s+')/i, 'the roles must not carry powers or credentials');
  assert.doesNotMatch(sql, /grant\s+(delete|truncate|all)\b/i, 'no delete, truncate or blanket grant');
});

test('the three functions that write chain heads and running balances are SECURITY DEFINER with a fixed search_path', () => {
  for (const fn of ['tg_ledger_before_insert', 'tg_ledger_after_insert', 'tg_audit_before_insert']) {
    const m = new RegExp(`create function finance\\.${fn}\\(\\)[^$]*?security definer set search_path = pg_catalog, pg_temp`, 'i').exec(code['0002']);
    assert.ok(m, `${fn} must be SECURITY DEFINER with a fixed search_path`);
  }
});

// ---------- down scripts ---------------------------------------------------------------------------------------------------------------

test('each down script removes everything its migration created', () => {
  const down = Object.fromEntries(FILES.map((f) => [f.slice(0, 4), stripComments(raw(downName(f), 'down'))]));
  for (const m of code['0002'].matchAll(/create function finance\.(\w+)\(/g)) assert.match(down['0002'], new RegExp(`drop function if exists finance\\.${m[1]}\\(`), `down/0002 must drop function ${m[1]}`);
  for (const t of tableBodies(code['0002']).keys()) assert.match(down['0002'], new RegExp(`drop table if exists finance\\.${t};`), `down/0002 must drop table ${t}`);
  for (const m of code['0002'].matchAll(/create unique index (\w+)/g)) assert.match(down['0002'], new RegExp(`drop index if exists finance\\.${m[1]};`), `down/0002 must drop index ${m[1]}`);
  assert.match(down['0002'], /pg_trigger[\s\S]*drop trigger/, 'down/0002 must drop the triggers');
  for (const m of code['0003'].matchAll(/create view finance\.(\w+)/g)) assert.match(down['0003'], new RegExp(`drop view if exists finance\\.${m[1]};`), `down/0003 must drop view ${m[1]}`);
  for (const role of ['finance_app', 'finance_readonly']) assert.match(down['0004'], new RegExp(`drop role if exists ${role};`), `down/0004 must drop ${role}`);
  for (const [v, sql] of Object.entries(down)) if (v !== '0001') assert.match(sql, new RegExp(`schema_migrations where version = '${v}'`), `down/${v} must unrecord itself`);
  assert.match(down['0001'], /drop schema finance cascade/);
});
