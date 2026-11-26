// Test world: a complete engine on an in-memory store with a controllable clock, deterministic ids, the SIMULATED provider and real
// encryption and signing keys, plus helpers that walk a project through its life. Not a test file itself.
import assert from 'node:assert/strict';
import { createFinanceEngine } from '../engine/index.js';
import { REQUIRED_CONFIRMATIONS } from '../engine/funding.js';
import { createInMemoryStore } from '../store.js';
import { DAY_MS, HOUR_MS, fixedClock } from '../clock.js';
import { sequentialIds } from '../ids.js';
import { createProviderRegistry } from '../providers/index.js';
import { createSimulatedProvider } from '../providers/simulated.js';
import { createVietQrProvider } from '../providers/vietqr.js';
import { createDataCrypto, createSigner, generateDataKey, generateSigningKey } from '../crypto.js';
import { createRateLimiter } from '../rateLimit.js';
import { sha256Hex } from '../sha256.js';
import { ACCT, ROLES, pool, refundPayable, unearnedFee, workerPayable } from '../constants.js';
import { FinanceError } from '../errors.js';

export const confirmations = Object.freeze(Object.fromEntries(REQUIRED_CONFIRMATIONS.map((k) => [k, true])));
// Every financial test ends here: the ledger chain, the audit chain, custody vs. what is owed, conservation of the budget and the fee,
// and "no earned amount can disappear" must all still hold.
export async function assertReconciled(w, label = '') {
  const inv = await w.engine.analytics.checkInvariants(w.auditor);
  assert.equal(inv.ok, true, `${label} reconciliation failed: ${JSON.stringify(inv.failed)}`);
  return inv;
}
export const rejectsWith = async (promise, code) => {
  try { await promise; } catch (e) {
    if (e instanceof FinanceError && e.code === code) return e;
    throw new Error(`expected ${code} but got ${e?.code || e?.message || e}`);
  }
  throw new Error(`expected ${code} but nothing was thrown`);
};

const NAMES = ['Tran Van An', 'Le Thi Binh', 'Pham Quoc Cuong', 'Vo Thi Dung', 'Hoang Van Em', 'Dang Thi Phuong', 'Bui Van Giang'];

export async function makeWorld({ providerFee = { fixed: 0, bps: 0 }, rateLimit = false, withSigner = true, startIso = '2026-03-02T09:00:00.000Z', allowSimulated = true, payoutProviderId = 'simulated', store: givenStore = null } = {}) {
  const clock = fixedClock(startIso);
  const ids = sequentialIds();
  const store = givenStore || (globalThis.__financeNewStore ? globalThis.__financeNewStore() : createInMemoryStore());     // db/validate records writes through this hook
  const provider = createSimulatedProvider({ clock, ids, feeSchedule: providerFee });
  const vietqr = createVietQrProvider({ clock, bank: { bin: '970436', accountNumber: '0011004123456', accountName: 'CONG TY WELLCHANCE' }, webhookSecret: null });
  const providers = createProviderRegistry(allowSimulated ? [provider, vietqr] : [vietqr]);
  const crypto = createDataCrypto({ key: generateDataKey() });
  const signer = withSigner ? createSigner({ active: await generateSigningKey('vw-test-1') }) : null;
  // Rate limiting is off in most tests (they make many calls on purpose); `rateLimit: true` turns on the real limiter, on the world's own clock.
  const limiter = rateLimit ? createRateLimiter({ clock, rules: rateLimit === true ? undefined : rateLimit }) : null;
  const engine = createFinanceEngine({ store, clock, ids, providers, crypto, signer, limiter, config: { payoutProviderId } });
  await engine.seed();

  const employer = { id: 'emp_1', role: ROLES.EMPLOYER, name: 'Nguyen Thi Employer' };
  const employer2 = { id: 'emp_2', role: ROLES.EMPLOYER, name: 'Other Employer' };
  const workers = NAMES.map((name, i) => ({ id: `wrk_${i + 1}`, role: ROLES.WORKER, name, level: 'beginner' }));
  const fin1 = { id: 'fin_1', role: ROLES.FINANCE_ADMIN, name: 'Finance One' };
  const fin2 = { id: 'fin_2', role: ROLES.FINANCE_ADMIN, name: 'Finance Two' };
  const admin = { id: 'adm_1', role: ROLES.ADMIN, name: 'Admin One' };
  const admin2 = { id: 'adm_2', role: ROLES.ADMIN, name: 'Admin Two' };
  const founder = { id: 'fdr_1', role: ROLES.FOUNDER, name: 'Founder' };
  const auditor = { id: 'aud_1', role: ROLES.AUDITOR, name: 'Auditor' };

  const w = {
    engine, store, clock, ids, provider, providers, crypto, signer, employer, employer2, workers, fin1, fin2, admin, admin2, founder, auditor,
    day: (n = 1) => clock.advanceDays(n),
    hours: (n = 1) => clock.advance(n * HOUR_MS),
    read: (fn) => store.read(fn),
    balance: (account) => store.read(async (tx) => engine.ctx.ledger.balance(tx, account)),
    poolBalance: (projectId, n) => w.balance(pool(projectId, n)),
    workerOwed: (projectId) => w.balance(workerPayable(projectId)),
    unearned: (projectId) => w.balance(unearnedFee(projectId)),
    refundOwed: (projectId) => w.balance(refundPayable(projectId)),
    custody: () => w.balance(ACCT.CUSTODY),

    draftInput(overrides = {}) {
      return {
        title: 'Landing page for a coffee shop', category: 'design', description: 'Design and deliver a landing page for a small coffee shop in Da Nang.',
        skills: ['figma'], difficulty: 'beginner', deliverables: ['Figma file'], timeEstimate: '10 hours', deadlineAt: new Date(clock.now() + 90 * DAY_MS).toISOString(),
        applicationCapacity: 20, eligibility: { requiredLevel: 'beginner' }, talentBudget: 5_000_000, currency: 'VND',
        roundSpecs: [
          { requirements: [{ text: 'A homepage wireframe is delivered' }], deliverables: ['wireframe'] },
          { requirements: [{ text: 'A designed homepage with the brand colours' }], deliverables: ['design'] },
          { requirements: [{ text: 'The final handoff package is complete' }], deliverables: ['package'] },
        ],
        terms: { ip: 'ASSIGNMENT_AFTER_FULL_PAYMENT' },
        ...overrides,
      };
    },
    draft: (overrides = {}, by = employer) => engine.projects.create(by, w.draftInput(overrides)),

    // Employer pays; the provider tells us by signed notification. Returns the confirmed payment and project.
    async fund(projectId, { by = employer, providerId = 'simulated', transfer = true, fee = 0 } = {}) {
      const sub = await engine.funding.submit(by, { projectId, providerId, confirmations });
      if (transfer) {
        const hook = provider.sim.transferReceived({ reference: sub.payment.reference, amount: sub.payment.amount, fee });
        await engine.receiveWebhook({ providerId, ...hook });
      }
      return { ...sub, project: await engine.projects.get(admin, projectId), payment: await engine.funding.getPayment(admin, sub.payment.id) };
    },
    open: (projectId, by = employer) => engine.participation.open(by, { projectId }),
    async applyAndAccept(projectId, list = workers.slice(0, 5)) {
      const out = [];
      for (const worker of list) {
        const p = await engine.participation.apply(worker, { projectId, acceptTerms: true });
        out.push(await engine.participation.accept(employer, { participantId: p.id }));
      }
      return out;
    },
    start: (projectId) => engine.participation.startRound1(employer, { projectId }),

    files: (tag) => [{ name: `${tag}.zip`, size: 2048, content: `work:${tag}` }],
    submit: (worker, projectId, round, tag = `${worker.id}-r${round}`) => engine.rounds.submit(worker, { projectId, round, files: w.files(tag), notes: `Round ${round} delivery` }),
    round: (projectId, n) => store.read(async (tx) => tx.find('rounds', (r) => r.projectId === projectId && r.round === n)),
    allocations: (projectId) => store.read(async (tx) => tx.list('allocations', (a) => a.projectId === projectId).sort((a, b) => a.round - b.round || a.rank - b.rank)),
    payoutsOf: (projectId) => store.read(async (tx) => tx.list('payouts', (p) => p.projectId === projectId).sort((a, b) => a.round - b.round || a.createdAt.localeCompare(b.createdAt))),
    // { wrk_1: { 1: 200000, 2: 500000, 3: 3000000 }, ... } — what each worker has EARNED per round
    async earned(projectId) {
      const out = {};
      for (const a of await w.allocations(projectId)) { out[a.workerId] = out[a.workerId] || {}; out[a.workerId][a.round] = a.amount; }
      return out;
    },
    pending: (projectId) => store.read(async (tx) => tx.list('exceptions', (e) => e.status === 'OPEN' && (!projectId || e.projectId === projectId))),
    participantOf: (projectId, worker) => store.read(async (tx) => tx.find('participants', (p) => p.projectId === projectId && p.workerId === worker.id)),
    submissionOf: (projectId, worker, round) => store.read(async (tx) => tx.list('submissions', (s) => s.projectId === projectId && s.workerId === worker.id && s.round === round && s.status !== 'SUPERSEDED')[0]),
    async evaluate(submissionId, { valid = true, note = 'The required wireframe screens are missing from the delivery', revision = false, by = employer } = {}) {
      const sub = await store.read(async (tx) => tx.require('submissions', submissionId));
      const rnd = await w.round(sub.projectId, sub.round);
      const criteria = rnd.requirements.map((r) => ({ id: r.id, met: valid, note: valid ? '' : note }));
      return engine.rounds.evaluate(by, { submissionId, criteria, requestRevision: revision, summary: valid ? 'Meets the published criteria.' : 'Does not meet the published criteria.' });
    },

    // Payout destinations: set, verify by a finance admin, wait out the cooling period.
    async readyToPay(list) {
      for (const worker of list) {
        const d = await engine.payouts.setDestination(worker, { bankCode: 'VCB', accountNumber: `01234${String(worker.id.slice(-1)).padStart(5, '0')}`, accountName: worker.name });
        await engine.payouts.verifyDestination(fin1, { destinationId: d.id });
      }
      w.hours(25);
    },
    release: (projectId, round, by = fin1) => engine.payouts.release(by, { projectId, round }),
    // Pays every earned amount of a finished project (destinations are set up once per world).
    async payAll(projectId, list = workers.slice(0, 5)) {
      if (!w.destinationsReady) { await w.readyToPay(list); w.destinationsReady = true; }
      const out = [];
      for (const round of [1, 2, 3]) {
        const has = await store.read(async (tx) => tx.count('allocations', (a) => a.projectId === projectId && a.round === round && a.status !== 'PAID'));
        if (has) out.push(await w.release(projectId, round));
      }
      return out;
    },
    sweep: (projectId, by = fin1) => engine.revenue.sweep(by, { projectId }),
  };

  // One round, the way a real one goes: the listed workers submit, the employer closes submissions, then evaluates each one.
  // validOf(worker) decides the verdict; the round is left UNDER_REVIEW with every submission evaluated, ready for finalize().
  w.playRound = async (projectId, round, list, { validOf = () => true } = {}) => {
    const subs = [];
    for (const worker of list) subs.push(await w.submit(worker, projectId, round));
    if (round !== 3) await engine.rounds.close(employer, { projectId, round });      // the final delivery goes to review the moment it arrives
    const evaluations = [];
    for (const [i, worker] of list.entries()) evaluations.push(await w.evaluate(subs[i].id, { valid: validOf(worker) }));
    return { subs, evaluations };
  };

  // The example from the product brief, played to the end: 5,000,000 budget, five participants, two finalists, one winner.
  w.briefExample = async ({ talentBudget = 5_000_000, overrides = {}, fundFee = 0 } = {}) => {
    const project = await w.draft({ talentBudget, ...overrides });
    await w.fund(project.id, { fee: fundFee });
    await w.open(project.id);
    const five = workers.slice(0, 5);
    const parts = await w.applyAndAccept(project.id, five);
    await w.start(project.id);
    const r1 = await w.playRound(project.id, 1, five);
    await engine.rounds.finalize(employer, { projectId: project.id, round: 1, advance: [parts[0].id, parts[1].id] });
    const r2 = await w.playRound(project.id, 2, five.slice(0, 2));
    await engine.rounds.finalize(employer, { projectId: project.id, round: 2, winnerId: parts[0].id });
    const r3 = await w.playRound(project.id, 3, five.slice(0, 1));
    const done = await engine.rounds.finalize(employer, { projectId: project.id, round: 3 });
    return { project, parts, five, r1, r2, r3, done };
  };

  return w;
}

export { sha256Hex };
