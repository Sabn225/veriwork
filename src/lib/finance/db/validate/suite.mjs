#!/usr/bin/env node
// The deep check: replays EVERY world that the engine's own test suite builds (funding, refunds, cancellation cases A-G, disputes, deemed
// acceptance, replacement, provider fees, failed payouts ...) into PostgreSQL, and compares each with the engine's final state.
//
//   npm i -D @electric-sql/pglite
//   node src/lib/finance/db/validate/suite.mjs
//
// It imports the test files, so the tests run too (their results print as usual).
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRecordingStore } from './recordingStore.js';
import { compareState, replayLog } from './replay.js';
import { applyMigrations } from '../migrate.js';

let PGlite;
try { ({ PGlite } = await import('@electric-sql/pglite')); } catch {
  console.error('PGlite is not installed. Run:  npm i -D @electric-sql/pglite');
  process.exit(2);
}

const stores = [];
globalThis.__financeNewStore = () => {
  const s = createRecordingStore();
  s.origin = (new Error().stack || '').split('\n').map((l) => l.trim()).find((l) => /\.test\.js/.test(l)) || '';
  stores.push(s);
  return s;
};

const testsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests');
for (const f of readdirSync(testsDir).filter((x) => x.endsWith('.test.js')).sort()) await import(pathToFileURL(path.join(testsDir, f)).href);

let started = false;
process.on('beforeExit', async () => {
  if (started) return;
  started = true;
  const db = new PGlite();
  const worlds = stores.filter((s) => s.log.length > 0);
  let writes = 0; let compared = 0; let skipped = 0;
  const problems = [];
  for (const [i, s] of worlds.entries()) {
    await db.exec('drop schema if exists finance cascade');
    await applyMigrations(db);
    const r = await replayLog(db, s.log);
    writes += r.writes;
    const label = `world ${i + 1}/${worlds.length} (${s.log.length} transactions${s.origin ? `, ${s.origin.replace(/^at /, '')}` : ''})`;
    if (!r.ok) { problems.push(`${label}: ${r.failure}`); continue; }
    if (s.tampered) { skipped += 1; continue; }
    const bad = await compareState(db, s);
    compared += 1;
    if (bad.length) problems.push(`${label}: ${bad.slice(0, 3).join('; ')}`);
    const inv = (await db.query('select name, detail from finance.v_invariants where not ok')).rows;
    if (inv.length) problems.push(`${label}: SQL invariants failed: ${inv.map((x) => x.name).join(', ')}`);
  }
  console.log(`\n== PostgreSQL replay of the test suite ==\n${worlds.length} worlds, ${writes} writes replayed in order; ${compared} compared row-by-row with the engine (${skipped} skipped because the test edits records behind the engine's back)`);
  if (problems.length) { console.log(`${problems.length} PROBLEM(S):`); problems.forEach((p) => console.log(`  - ${p}`)); process.exitCode = 1; } else console.log('all accepted by the database');
  process.exit(process.exitCode || 0);
});
