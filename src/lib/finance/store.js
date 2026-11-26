// The persistence boundary of the finance engine.
//
// Everything the engine knows lives in named collections behind this interface, and every command runs inside ONE transaction:
//   • transactions are serialised (one at a time), so two administrators acting at once can never interleave half-finished steps;
//   • a transaction that throws is rolled back completely, so a failed step never leaves a half-booked payment behind;
//   • unique constraints (webhook event ids, idempotency keys, one payout per allocation attempt) are enforced by the store;
//   • records are frozen once stored, and each collection lists which fields may ever change (an approved payout amount may not).
//
// createInMemoryStore() is a complete implementation used by the tests and the simulated demo. A database-backed store implements
// the same interface (BEGIN/COMMIT, SELECT … FOR UPDATE, UNIQUE indexes, the triggers in db/migrations): see CHANGES-PAYOUT.md.
import { ERR } from './constants.js';
import { fail } from './errors.js';
import { canonicalJson } from './sha256.js';

const key = (...parts) => parts.join(':');

// mutable: null = any field may change; [] = the record can never change after insert; ['a','b'] = only those fields may change.
// unique: constraint name -> function returning the key (or null when the constraint does not apply to that record).
export const SCHEMA = Object.freeze({
  projects: { mutable: null },
  snapshots: { mutable: ['status', 'fundedAt', 'voidedAt'] },
  rounds: { mutable: null },
  participants: { mutable: null, unique: { project_worker: (r) => key(r.projectId, r.workerId) } },
  submissions: { mutable: ['status', 'supersededBy', 'evaluatedAt', 'revisionDueAt'], unique: { participant_round_version: (r) => key(r.participantId, r.round, r.version) } },
  evaluations: { mutable: [] },
  allocations: { mutable: ['status', 'payoutId'], unique: { participant_round_kind: (r) => key(r.participantId, r.round, r.kind) } },
  payouts: {
    mutable: ['status', 'providerId', 'providerRef', 'failureReason', 'failedAt', 'paidAt', 'processingAt', 'bankReference', 'needsReconciliation', 'releasedBy', 'note', 'manualInstruction', 'destinationId'],
    unique: { allocation_attempt: (r) => key(r.allocationId, r.attempt), idempotency: (r) => r.idempotencyKey || null },
  },
  fee_policies: { mutable: [], unique: { version: (r) => String(r.version) } },
  payout_policies: { mutable: [], unique: { version: (r) => String(r.version) } },
  allocation_policies: { mutable: [], unique: { version: (r) => String(r.version) } },
  settings: { mutable: [], unique: { version: (r) => String(r.version) } },
  revenue_ledger: { mutable: [] },
  revenue_allocations: { mutable: [], unique: { project_sweep: (r) => key(r.projectId, r.sweepId) } },
  founder_ledger: { mutable: [], unique: { seq: (r) => String(r.seq) } },
  payments: { mutable: null, unique: { provider_ref: (r) => (r.providerRef ? key(r.providerId, r.providerRef) : null), reference: (r) => r.reference || null } },
  provider_txns: { mutable: ['status', 'fee', 'confirmedAt', 'reconciledAt', 'bankReference', 'rawStatus'], unique: { provider_ref: (r) => (r.providerRef ? key(r.providerId, r.kind, r.providerRef) : null) } },
  webhook_events: { mutable: ['status', 'result', 'processedAt', 'attempts', 'error'], unique: { event: (r) => key(r.providerId, r.eventId) } },
  refunds: { mutable: ['status', 'providerRef', 'bankReference', 'failureReason', 'executedBy', 'paidAt', 'needsReconciliation'], unique: { idempotency: (r) => r.idempotencyKey || null } },
  disputes: { mutable: null },
  audit_logs: { mutable: [], unique: { seq: (r) => String(r.seq) } },
  ledger_entries: { mutable: [], unique: { seq: (r) => String(r.seq), idempotency: (r) => r.idempotencyKey || null } },
  ledger_balances: { mutable: null },
  approvals: { mutable: ['status', 'decidedBy', 'decidedAt', 'decisionReason', 'result'] },
  destinations: { mutable: null },
  records: { mutable: ['status', 'signature', 'signedAt', 'keyId', 'revokedAt', 'revokedReason', 'revokedBy'], unique: { verification: (r) => r.verificationId } },
  licenses: { mutable: [] },
  violations: { mutable: [] },
  exceptions: { mutable: ['status', 'resolvedAt', 'resolution', 'resolvedBy'] },
  fraud_flags: { mutable: ['status', 'reviewedBy', 'reviewedAt'] },
  notifications: { mutable: null },
  idempotency: { mutable: [] },
  counters: { mutable: null },
});

const deepFreeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.values(o).forEach(deepFreeze);
  }
  return o;
};
const clone = (o) => structuredClone(o);

export function createInMemoryStore() {
  const colls = new Map();      // name -> Map(id -> frozen record)
  const uniques = new Map();    // "coll.constraint" -> Map(key -> id)
  const listeners = new Set();
  let revision = 0;
  let queue = Promise.resolve();

  const collection = (name) => {
    if (!SCHEMA[name]) fail(ERR.INVALID_INPUT, `Unknown collection "${name}"`, { name });
    let m = colls.get(name);
    if (!m) { m = new Map(); colls.set(name, m); }
    return m;
  };
  const uniqueMap = (name, constraint) => {
    const k = `${name}.${constraint}`;
    let m = uniques.get(k);
    if (!m) { m = new Map(); uniques.set(k, m); }
    return m;
  };
  const keysOf = (name, rec) => Object.entries(SCHEMA[name].unique || {}).map(([c, fn]) => [c, fn(rec)]).filter(([, v]) => v !== null && v !== undefined);

  function makeTx(undo, readOnly) {
    const writable = () => { if (readOnly) fail(ERR.FORBIDDEN, 'This is a read-only transaction', {}); };
    const tx = {
      get: (name, id) => collection(name).get(id),
      require(name, id) {
        const rec = collection(name).get(id);
        if (!rec) fail(ERR.NOT_FOUND, `${name} ${id} not found`, { collection: name, id });
        return rec;
      },
      list: (name, predicate) => {
        const all = [...collection(name).values()];
        return predicate ? all.filter(predicate) : all;
      },
      find: (name, predicate) => [...collection(name).values()].find(predicate),
      count: (name, predicate) => (predicate ? [...collection(name).values()].filter(predicate).length : collection(name).size),
      byUnique(name, constraint, k) {
        const id = uniqueMap(name, constraint).get(k);
        return id === undefined ? undefined : collection(name).get(id);
      },
      insert(name, rec) {
        writable();
        const m = collection(name);
        if (rec.id === undefined || rec.id === null) fail(ERR.INVALID_INPUT, `${name} record needs an id`, {});
        if (m.has(rec.id)) fail(ERR.UNIQUE_VIOLATION, `${name}.id already exists`, { collection: name, constraint: 'id', key: rec.id });
        // `rev` is the store's own change counter (optimistic concurrency). It must never share a name with a domain field:
        // policies and submissions carry their own `version`.
        const stored = deepFreeze({ ...clone(rec), rev: 1 });
        const keys = keysOf(name, stored);
        for (const [c, v] of keys) {
          if (uniqueMap(name, c).has(v)) fail(ERR.UNIQUE_VIOLATION, `${name} already has ${c} = ${v}`, { collection: name, constraint: c, key: v });
        }
        m.set(stored.id, stored);
        keys.forEach(([c, v]) => uniqueMap(name, c).set(v, stored.id));
        undo.push(() => { m.delete(stored.id); keys.forEach(([c, v]) => uniqueMap(name, c).delete(v)); });
        return stored;
      },
      // patch: an object to merge, or a function (prev) => next. expectVersion: optimistic concurrency check against the record's `rev`.
      update(name, id, patch, opts = {}) {
        writable();
        const m = collection(name);
        const prev = m.get(id);
        if (!prev) fail(ERR.NOT_FOUND, `${name} ${id} not found`, { collection: name, id });
        if (opts.expectVersion !== undefined && prev.rev !== opts.expectVersion) {
          fail(ERR.VERSION_CONFLICT, `${name} ${id} was changed by someone else`, { collection: name, id, expected: opts.expectVersion, actual: prev.rev });
        }
        const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch };
        if (next.id !== prev.id) fail(ERR.IMMUTABLE, 'A record id cannot change', { collection: name, id });
        const mutable = SCHEMA[name].mutable;
        if (mutable !== null) {
          const fields = new Set([...Object.keys(prev), ...Object.keys(next)]);
          for (const f of fields) {
            if (f === 'rev' || f === 'updatedAt' || mutable.includes(f)) continue;
            if (canonicalJson(prev[f] ?? null) !== canonicalJson(next[f] ?? null)) {
              fail(ERR.IMMUTABLE, `${name}.${f} cannot be changed once stored`, { collection: name, id, field: f });
            }
          }
        }
        const stored = deepFreeze({ ...clone(next), rev: prev.rev + 1 });
        const oldKeys = keysOf(name, prev);
        const newKeys = keysOf(name, stored);
        for (const [c, v] of newKeys) {
          const owner = uniqueMap(name, c).get(v);
          if (owner !== undefined && owner !== id) fail(ERR.UNIQUE_VIOLATION, `${name} already has ${c} = ${v}`, { collection: name, constraint: c, key: v });
        }
        oldKeys.forEach(([c, v]) => uniqueMap(name, c).delete(v));
        newKeys.forEach(([c, v]) => uniqueMap(name, c).set(v, id));
        m.set(id, stored);
        undo.push(() => {
          newKeys.forEach(([c, v]) => uniqueMap(name, c).delete(v));
          oldKeys.forEach(([c, v]) => uniqueMap(name, c).set(v, id));
          m.set(id, prev);
        });
        return stored;
      },
      // Monotonic counter (ledger and audit sequence numbers).
      nextSeq(name) {
        const cur = collection('counters').get(`seq:${name}`);
        if (!cur) { tx.insert('counters', { id: `seq:${name}`, value: 1 }); return 1; }
        tx.update('counters', cur.id, { value: cur.value + 1 });
        return cur.value + 1;
      },
    };
    return tx;
  }

  function run(fn, readOnly) {
    const exec = async () => {
      const undo = [];
      const tx = makeTx(undo, readOnly);
      try {
        const result = await fn(tx);
        if (undo.length) {
          revision += 1;
          listeners.forEach((l) => { try { l(); } catch { /* a faulty listener must not undo a committed transaction */ } });
        }
        return result;
      } catch (e) {
        for (let i = undo.length - 1; i >= 0; i -= 1) undo[i]();
        throw e;
      }
    };
    const p = queue.then(exec, exec);
    queue = p.then(() => undefined, () => undefined);
    return p;
  }

  return {
    kind: 'memory',
    tx: (fn) => run(fn, false),
    read: (fn) => run(fn, true),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    getRevision: () => revision,
    // TESTS ONLY: overwrites a stored record with no rule checks, to simulate someone editing the database behind the engine's back
    // (the integrity checks must then notice). Never called by the engine or the UI.
    __tamper(name, id, patch) {
      const m = collection(name);
      const prev = m.get(id);
      if (!prev) fail(ERR.NOT_FOUND, `${name} ${id} not found`, {});
      m.set(id, deepFreeze({ ...clone(prev), ...clone(patch) }));
    },
  };
}
