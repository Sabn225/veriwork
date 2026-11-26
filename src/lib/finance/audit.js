// Financial audit trail: append-only and hash-chained like the ledger. Every command that changes money, policy or a decision writes
// one entry inside the same transaction as the change itself, so there is never a change without a record or a record without a change.
// Entries hold masked identifiers only: never a full bank account number, a secret or a signature key.
import { ERR } from './constants.js';
import { hashRecord } from './sha256.js';
import { without } from './util.js';

const ZERO = '0'.repeat(64);

export function createAudit({ clock, ids }) {
  function log(tx, { actor, action, entity, entityId, before = null, after = null, reason = null, meta = null }) {
    const head = tx.get('counters', 'audit_head') || { id: 'audit_head', hash: ZERO };
    const seq = tx.nextSeq('audit');
    const body = {
      id: ids.next('aud'), seq, at: new Date(clock.now()).toISOString(),
      actorId: actor?.id || 'system', actorRole: actor?.role || 'system',
      action, entity, entityId, before, after, reason, meta, prevHash: head.hash,
    };
    const row = tx.insert('audit_logs', { ...body, hash: hashRecord(body) });
    if (tx.get('counters', 'audit_head')) tx.update('counters', 'audit_head', { hash: row.hash, seq });
    else tx.insert('counters', { id: 'audit_head', hash: row.hash, seq });
    return row;
  }

  function verify(tx) {
    const rows = tx.list('audit_logs').sort((a, b) => a.seq - b.seq);
    const problems = [];
    let prev = ZERO;
    rows.forEach((r, i) => {
      if (r.seq !== i + 1) problems.push({ type: 'SEQUENCE_GAP', seq: r.seq, expected: i + 1 });
      if (r.prevHash !== prev) problems.push({ type: 'CHAIN_BROKEN', seq: r.seq });
      if (hashRecord(without(r, 'hash', 'rev')) !== r.hash) problems.push({ type: 'HASH_MISMATCH', seq: r.seq });
      prev = r.hash;
    });
    return { ok: problems.length === 0, entries: rows.length, problems, head: prev, code: problems.length ? ERR.LEDGER_TAMPERED : null };
  }

  return { log, verify };
}
