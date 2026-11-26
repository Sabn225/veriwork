// A store that behaves exactly like the in-memory store and also records every committed write, in order, grouped by transaction.
// db/validate replays that recording against a real PostgreSQL engine, so the SQL rules are checked against what the engine really
// does (including the order of its writes), not against hand-made rows. Not used by the application.
import { createInMemoryStore } from '../../store.js';

export function createRecordingStore() {
  const base = createInMemoryStore();
  const log = [];          // [{ n, writes: [{ op: 'insert' | 'update', name, id, record }] }]

  const wrap = (tx, writes) => {
    const w = {
      ...tx,
      insert(name, rec) {
        const stored = tx.insert(name, rec);
        writes.push({ op: 'insert', name, id: stored.id, record: stored });
        return stored;
      },
      update(name, id, patch, opts) {
        const stored = tx.update(name, id, patch, opts);
        writes.push({ op: 'update', name, id, record: stored });
        return stored;
      },
      // The store's own nextSeq writes through its private tx; re-implemented here so counter writes are recorded too.
      nextSeq(name) {
        const cur = tx.get('counters', `seq:${name}`);
        if (!cur) { w.insert('counters', { id: `seq:${name}`, value: 1 }); return 1; }
        w.update('counters', cur.id, { value: cur.value + 1 });
        return cur.value + 1;
      },
    };
    return w;
  };

  let tampered = false;
  return {
    ...base,
    log,
    // tests that edit stored records behind the engine's back (to prove the integrity checks notice) are marked, so they are not compared
    get tampered() { return tampered; },
    __tamper: (...args) => { tampered = true; return base.__tamper(...args); },
    tx: async (fn) => {
      let writes = [];
      const out = await base.tx(async (tx) => {
        writes = [];
        return fn(wrap(tx, writes));
      });
      if (writes.length) log.push({ n: log.length + 1, writes });
      return out;
    },
  };
}
