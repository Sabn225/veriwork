// Replays what an engine did (a recordingStore log) into PostgreSQL, one engine transaction per SQL transaction, and compares the result.
import { SCHEMA } from '../../store.js';
import { canonicalJson } from '../../sha256.js';

const split = (record) => { const { rev, ...data } = record; return { data, rev }; };
const TABLE = /^[a-z_]+$/;

// ledger_balances is maintained by the ledger trigger and is never written by the application, so it is skipped here and compared after.
export async function replayLog(db, log) {
  let writes = 0;
  for (const t of log) {
    await db.exec('begin');
    try {
      for (const x of t.writes) {
        if (x.name === 'ledger_balances') continue;
        if (!TABLE.test(x.name) || !SCHEMA[x.name]) throw new Error(`unknown collection ${x.name}`);
        const { data, rev } = split(x.record);
        if (x.op === 'insert') {
          await db.query(`insert into finance.${x.name} (id, data) values ($1, $2::jsonb)`, [x.id, JSON.stringify(data)]);
        } else {
          const r = await db.query(`update finance.${x.name} set data = $2::jsonb where id = $1 and rev = $3`, [x.id, JSON.stringify(data), rev - 1]);
          if (r.affectedRows !== 1) throw Object.assign(new Error(`${x.name} ${x.id}: expected revision ${rev - 1}, no row was updated`), { code: 'REV' });
        }
        writes += 1;
      }
      await db.exec('commit');
    } catch (e) {
      await db.exec('rollback');
      return { ok: false, writes, failure: `engine transaction #${t.n}: ${e.message}${e.code ? ` [${e.code}]` : ''}` };
    }
  }
  return { ok: true, writes, failure: null };
}

// Row-by-row comparison of every table with the engine's own state. Returns a list of differences (empty = identical).
export async function compareState(db, store) {
  const bad = [];
  await store.read(async (tx) => {
    for (const name of Object.keys(SCHEMA)) {
      const mem = tx.list(name);
      if (name === 'ledger_balances') {
        const rows = (await db.query('select id, debit::text d, credit::text c from finance.ledger_balances')).rows;
        const byId = new Map(rows.map((r) => [r.id, r]));
        if (rows.length !== mem.length) bad.push(`ledger_balances: ${rows.length} rows in SQL, ${mem.length} in the engine`);
        for (const m of mem) { const r = byId.get(m.id); if (!r || Number(r.d) !== m.debit || Number(r.c) !== m.credit) bad.push(`ledger_balances ${m.id} differs`); }
        continue;
      }
      const rows = (await db.query(`select id, data, rev from finance.${name}`)).rows;
      const byId = new Map(rows.map((r) => [r.id, r]));
      if (rows.length !== mem.length) bad.push(`${name}: ${rows.length} rows in SQL, ${mem.length} in the engine`);
      for (const m of mem) {
        const r = byId.get(m.id);
        const { data, rev } = split(m);
        if (!r) { bad.push(`${name} ${m.id} missing in SQL`); continue; }
        if (canonicalJson(JSON.parse(JSON.stringify(data))) !== canonicalJson(r.data)) bad.push(`${name} ${m.id}: data differs`);
        if (r.rev !== rev) bad.push(`${name} ${m.id}: revision ${r.rev} in SQL, ${rev} in the engine`);
      }
    }
  });
  const heads = (await db.query('select name, seq::int seq, hash from finance.chain_heads')).rows;
  const led = await store.read(async (tx) => tx.get('counters', 'ledger_head'));
  const aud = await store.read(async (tx) => tx.get('counters', 'audit_head'));
  const h = (n) => heads.find((x) => x.name === n);
  if ((led && (h('ledger').hash !== led.hash || h('ledger').seq !== led.seq)) || (!led && h('ledger').seq !== 0)) bad.push('the ledger chain head differs');
  if ((aud && (h('audit').hash !== aud.hash || h('audit').seq !== aud.seq)) || (!aud && h('audit').seq !== 0)) bad.push('the audit chain head differs');
  return bad;
}
