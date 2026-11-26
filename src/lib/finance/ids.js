import { randomCode } from './sha256.js';

// Identifiers are injected, like the clock:
//   next(prefix)    internal record ids              prj_000001  /  prj_K7Q2M9XW4RZB
//   reference()     bank-transfer memo of a payment  WCTEST0001   /  WCK7Q2M9XW
//   verification()  public credential identifier     WC-0000-0001 /  WC-K7Q2-M9XW-4RZB   (non-guessable in production: 60 bits)

// sequentialIds(): deterministic, for tests and reproducible demo scenarios.
export function sequentialIds() {
  const counters = new Map();
  const bump = (name) => {
    const n = (counters.get(name) || 0) + 1;
    counters.set(name, n);
    return n;
  };
  return {
    next: (prefix) => `${prefix}_${String(bump(prefix)).padStart(6, '0')}`,
    reference: () => `WCTEST${String(bump('reference')).padStart(4, '0')}`,
    verification: () => `WC-0000-${String(bump('verification')).padStart(4, '0')}`,
  };
}

// randomIds(): used when the engine runs for real.
export function randomIds() {
  return {
    next: (prefix) => `${prefix}_${randomCode(12)}`,
    reference: () => `WC${randomCode(8)}`,
    verification: () => { const c = randomCode(12); return `WC-${c.slice(0, 4)}-${c.slice(4, 8)}-${c.slice(8)}`; },
  };
}
