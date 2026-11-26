// The browser demo of the finance engine. It is the REAL engine (the same code the tests run and a server would run) on an in-memory store,
// with a SIMULATED payment provider and keys generated in this browser tab. Consequences, which every screen says out loud:
//   - no money exists and no bank is contacted; the "bank" is a simulation you can steer (confirm a transfer, fail a payout, move the clock)
//   - everything lives in this tab's memory: a reload starts again from the seed
//   - credentials are signed with a throw-away key made in this tab, so they verify here and nowhere else
import { createFinanceEngine } from '../engine/index.js';
import { createInMemoryStore } from '../store.js';
import { DAY_MS } from '../clock.js';
import { randomIds } from '../ids.js';
import { createProviderRegistry } from '../providers/index.js';
import { createSimulatedProvider } from '../providers/simulated.js';
import { createVietQrProvider } from '../providers/vietqr.js';
import { createDataCrypto, createSigner, generateDataKey, generateSigningKey } from '../crypto.js';
import { createRateLimiter } from '../rateLimit.js';
import { ROLES } from '../constants.js';

// A clock the demo can move. While the seed runs it jumps from day to day; afterwards it runs at real speed from where the seed left it.
export function createDemoClock(startMs) {
  let base = startMs;
  let anchor = null;
  return {
    now: () => (anchor === null ? base : base + (Date.now() - anchor)),
    advance(ms) { base += ms; return base; },
    advanceDays(days) { base += days * DAY_MS; return base; },
    // move the clock forward to a moment (never backwards: time only goes one way, in the demo too)
    forwardTo(ms) { if (ms > this.now()) { base += ms - this.now(); } },
    goLive() { anchor = Date.now(); },
  };
}

// The people of the demo. Real identities come from the sign-in system; here they are fixed so the screens are reproducible.
export const DEMO_PEOPLE = Object.freeze({
  employer: { id: 'emp_demo', role: ROLES.EMPLOYER, name: 'Tran Minh Quan' },
  employer2: { id: 'emp_2', role: ROLES.EMPLOYER, name: 'Pham Thu Huong' },       // another company: owns the background projects the first employer does not see
  worker: { id: 'wrk_demo', role: ROLES.WORKER, name: 'Nguyen Van A', level: 'beginner' },
  workers: [
    { id: 'wrk_demo', role: ROLES.WORKER, name: 'Nguyen Van A', level: 'beginner' },
    { id: 'wrk_2', role: ROLES.WORKER, name: 'Le Thi Binh', level: 'beginner' },
    { id: 'wrk_3', role: ROLES.WORKER, name: 'Pham Quoc Cuong', level: 'beginner' },
    { id: 'wrk_4', role: ROLES.WORKER, name: 'Vo Thi Dung', level: 'beginner' },
    { id: 'wrk_5', role: ROLES.WORKER, name: 'Hoang Van Em', level: 'beginner' },
    { id: 'wrk_6', role: ROLES.WORKER, name: 'Dang Thi Phuong', level: 'beginner' },
    { id: 'wrk_7', role: ROLES.WORKER, name: 'Bui Van Giang', level: 'beginner' },
  ],
  fin1: { id: 'fin_1', role: ROLES.FINANCE_ADMIN, name: 'Finance admin A' },
  fin2: { id: 'fin_2', role: ROLES.FINANCE_ADMIN, name: 'Finance admin B' },
  admin: { id: 'adm_1', role: ROLES.ADMIN, name: 'Administrator' },
  founder: { id: 'fdr_1', role: ROLES.FOUNDER, name: 'Founder' },
  auditor: { id: 'aud_1', role: ROLES.AUDITOR, name: 'Auditor' },
});

// What the role switcher offers. `key` is stable (stored by the screens); `label` is a dictionary key.
export const DEMO_ROLES = Object.freeze([
  { key: 'employer', actor: 'employer', label: 'fin.role.employer' },
  { key: 'worker', actor: 'worker', label: 'fin.role.worker' },
  { key: 'fin1', actor: 'fin1', label: 'fin.role.fin1' },
  { key: 'fin2', actor: 'fin2', label: 'fin.role.fin2' },
  { key: 'admin', actor: 'admin', label: 'fin.role.admin' },
  { key: 'founder', actor: 'founder', label: 'fin.role.founder' },
  { key: 'auditor', actor: 'auditor', label: 'fin.role.auditor' },
]);

// Who is who, for screens that show a name next to an id. A real deployment asks its user service; the engine itself stores only opaque ids.
export function buildDirectory(people = DEMO_PEOPLE) {
  const out = {};
  const add = (p) => { out[p.id] = { id: p.id, name: p.name, role: p.role }; };
  Object.values(people).forEach((p) => (Array.isArray(p) ? p.forEach(add) : add(p)));
  return Object.freeze(out);
}

// The demo "bank account" the simulated payment instructions point to. It is not a real account: the all-zero number cannot exist.
const DEMO_BANK = Object.freeze({ bin: '970436', accountNumber: '0000000000', accountName: 'WELLCHANCE DEMO - NOT A REAL ACCOUNT' });

export async function createDemoRuntime({ startMs = Date.now() - 75 * DAY_MS } = {}) {
  const clock = createDemoClock(startMs);
  const ids = randomIds();
  const store = createInMemoryStore();
  const simulated = createSimulatedProvider({ clock, ids, bank: DEMO_BANK });
  const vietqr = createVietQrProvider({ clock, bank: DEMO_BANK, webhookSecret: null });
  const providers = createProviderRegistry([simulated, vietqr]);
  const crypto = createDataCrypto({ key: generateDataKey() });
  const signer = createSigner({ active: await generateSigningKey('vw-demo-key') });
  const limiter = createRateLimiter({ clock });
  const engine = createFinanceEngine({ store, clock, ids, providers, crypto, signer, limiter, config: { payoutProviderId: 'simulated' } });
  await engine.seed();
  return {
    engine, store, clock, ids, providers, limiter, sim: simulated.sim, people: DEMO_PEOPLE, directory: buildDirectory(DEMO_PEOPLE), bank: DEMO_BANK,
    startedAt: clock.now(), seed: null,
  };
}

export const actorFor = (rt, roleKey) => {
  const role = DEMO_ROLES.find((r) => r.key === roleKey) || DEMO_ROLES[0];
  return rt.people[role.actor];
};

// ---- steering the simulated world (screens call these; a real deployment has nothing like them) ----------------------------------------

// The payer's bank moves the money: the simulated provider sends the signed notification a real provider would, and the engine verifies it.
export async function simulateTransferReceived(rt, { reference, amount, fee = 0 }) {
  const hook = rt.sim.transferReceived({ reference, amount, fee });
  return rt.engine.receiveWebhook({ providerId: 'simulated', ...hook });
}

// How the simulated bank answers the next payouts.
export function setPayoutBehaviour(rt, mode) {
  rt.sim.setPayoutMode(mode === 'FAIL_NEXT' ? 'AUTO' : mode);
  if (mode === 'FAIL_NEXT') rt.sim.failNextPayouts(1);
}

export async function advanceDays(rt, days) {
  rt.clock.advanceDays(days);
  rt.limiter?.reset();
  return rt.engine.runScheduled();
}
