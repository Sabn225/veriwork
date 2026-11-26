// Helpers shared by the engine modules. Every function that needs the store, clock or ledger takes `ctx`.
import { ERR, ROLES } from '../constants.js';
import { fail } from '../errors.js';
import { assertTransition } from '../stateMachine.js';
import { latestEffective } from '../policy.js';

export const SYSTEM = Object.freeze({ id: 'system', role: 'system' });
export const plusDays = (ctx, days) => new Date(ctx.clock.now() + days * 86_400_000).toISOString();
export const nowMs = (ctx) => ctx.clock.now();
export const nowIso = (ctx) => new Date(ctx.clock.now()).toISOString();

export const record = (ctx, tx, actor, action, entity, entityId, details = {}) => ctx.audit.log(tx, { actor, action, entity, entityId, ...details });

export const getProject = (tx, id) => tx.require('projects', id);
export const findRound = (tx, projectId, n) => tx.find('rounds', (r) => r.projectId === projectId && r.round === n);
export function getRound(tx, projectId, n) {
  const r = findRound(tx, projectId, n);
  if (!r) fail(ERR.NOT_FOUND, `Round ${n} of ${projectId} not found`, { projectId, round: n });
  return r;
}
export const listRounds = (tx, projectId) => tx.list('rounds', (r) => r.projectId === projectId).sort((a, b) => a.round - b.round);
export const listParticipants = (tx, projectId) => tx.list('participants', (p) => p.projectId === projectId);

export function requireOwner(actor, project) {
  if (project.employerId !== actor.id) fail(ERR.FORBIDDEN, 'Only the employer who owns this project can do that', { projectId: project.id });
}

export const isEvaluator = (actor, project) => (
  project.employerId === actor.id || (actor.role === ROLES.EVALUATOR && (project.evaluatorIds || []).includes(actor.id))
);

// Applies a state-machine transition and writes the new status (plus any extra fields) in one update.
export function transition(ctx, tx, machine, collection, rec, to, patch = {}) {
  assertTransition(machine, rec.status, to, { id: rec.id });
  return tx.update(collection, rec.id, { ...patch, status: to, updatedAt: nowIso(ctx) });
}

// ---------- versioned policies in effect at a moment ----------
export function policiesAt(tx, atMs) {
  return {
    feeRules: tx.list('fee_policies'),
    payout: latestEffective(tx.list('payout_policies'), atMs),
    allocation: latestEffective(tx.list('allocation_policies'), atMs),
    settings: latestEffective(tx.list('settings'), atMs),
  };
}

export function requireProvider(ctx, id) {
  const p = ctx.providers?.get(id);
  if (!p) fail(ERR.NOT_CONFIGURED, `Payment provider "${id}" is not configured`, { providerId: id });
  return p;
}

// One in-app notification per (key): reminders are idempotent, so running the deadline job twice sends nothing twice.
export function notify(ctx, tx, { key, userId, kind, projectId = null, data = {} }) {
  if (tx.get('notifications', key)) return null;
  return tx.insert('notifications', { id: key, userId, kind, projectId, data, at: nowIso(ctx), read: false });
}

// Runs `fn` once per idempotency key; a repeated call returns the stored result with `replayed: true`.
export async function once(ctx, tx, key, fn) {
  if (!key) return fn();
  const seen = tx.get('idempotency', key);
  if (seen) return { ...seen.result, replayed: true };
  const result = await fn();
  tx.insert('idempotency', { id: key, result: JSON.parse(JSON.stringify(result ?? {})), at: nowIso(ctx) });
  return result;
}

export const D = (account, amount) => ({ account, side: 'DEBIT', amount });
export const C = (account, amount) => ({ account, side: 'CREDIT', amount });
// Keeps only lines with a positive amount (a zero-value pool or tax must not become a ledger line).
export const positive = (lines) => lines.filter((l) => l.amount > 0);
