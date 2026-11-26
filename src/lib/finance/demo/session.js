// The one running demo of a browser tab, shared by every money screen. Plain JavaScript on purpose (no React): the screens bind to it with
// useSyncExternalStore (components/finance/FinanceProvider.jsx), and tests can drive it the same way.
//
// Life of the session: idle -> loading (the engine is built and the story is played) -> ready. A reload of the page starts again from the story:
// nothing is saved anywhere, because nothing here is real.
import { actorFor, advanceDays as advanceRuntimeDays, createDemoRuntime, DEMO_ROLES, setPayoutBehaviour as setRuntimePayoutBehaviour, simulateTransferReceived } from './runtime.js';
import { seedDemoWorld } from './scenario.js';

const IDLE = Object.freeze({ status: 'idle', rt: null, error: null, roleKey: 'employer', version: 0, generation: 0 });
let snapshot = IDLE;
let starting = null;
let flush = null;
const listeners = new Set();

const publish = (patch) => {
  snapshot = Object.freeze({ ...snapshot, ...patch });
  listeners.forEach((l) => { try { l(); } catch { /* one faulty subscriber must not stop the others */ } });
};

export const getSnapshot = () => snapshot;
export const getServerSnapshot = () => IDLE;

// Many commits in a row (one command writes several records) make one refresh, not one per commit.
const scheduleRefresh = () => {
  if (flush !== null) return;
  flush = setTimeout(() => { flush = null; publish({ version: snapshot.version + 1 }); }, 0);
};
export const refresh = scheduleRefresh;

export function start() {
  if (starting) return starting;
  const generation = snapshot.generation + 1;
  publish({ status: 'loading', error: null, generation });
  starting = (async () => {
    try {
      const rt = await createDemoRuntime();
      await seedDemoWorld(rt);
      if (generation !== snapshot.generation) return;                     // a reset happened while the story was being played
      rt.store.subscribe(scheduleRefresh);
      publish({ status: 'ready', rt, version: snapshot.version + 1 });
    } catch (error) {
      if (generation === snapshot.generation) publish({ status: 'error', error });
    }
  })();
  return starting;
}

export function subscribe(listener) {
  listeners.add(listener);
  start();                                                                 // the engine is built when the first screen asks for it, never on the server
  return () => { listeners.delete(listener); };
}

// Start the story again from the beginning (a "Reset the demo" button).
export function reset() {
  const keep = snapshot.roleKey;
  starting = null;
  publish({ status: 'idle', rt: null, error: null, version: 0, roleKey: keep });
  return start();
}

export const roleKeys = () => DEMO_ROLES.map((r) => r.key);

export function setRole(roleKey) {
  if (!roleKeys().includes(roleKey) || snapshot.roleKey === roleKey) return;
  publish({ roleKey });
}

export const currentActor = () => (snapshot.rt ? actorFor(snapshot.rt, snapshot.roleKey) : null);
export const actorOf = (roleKey) => (snapshot.rt ? actorFor(snapshot.rt, roleKey) : null);

// ---- steering the simulated world ---------------------------------------------------------------------------------------------------------
export const payoutBehaviour = () => {
  const b = snapshot.rt?.sim?.behaviour;
  if (!b) return 'AUTO';
  return b.failNextPayouts > 0 ? 'FAIL_NEXT' : b.payoutMode;
};

export async function setPayoutBehaviour(mode) {
  if (!snapshot.rt) return;
  setRuntimePayoutBehaviour(snapshot.rt, mode);
  scheduleRefresh();
}

export async function advanceDays(days) {
  if (!snapshot.rt) return null;
  const out = await advanceRuntimeDays(snapshot.rt, days);
  scheduleRefresh();
  return out;
}

export async function simulateTransfer({ reference, amount, fee = 0 }) {
  if (!snapshot.rt) return null;
  const out = await simulateTransferReceived(snapshot.rt, { reference, amount, fee });
  scheduleRefresh();
  return out;
}

export const demoNow = () => (snapshot.rt ? snapshot.rt.clock.now() : Date.now());
