// Time and identifiers are injected so that tests and the demo can control them.
// Production uses systemClock() and randomIds(); tests use fixedClock() and sequentialIds().

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;

export const systemClock = () => ({ now: () => Date.now() });

// A clock you can move forward: tests ("the review deadline passes") and the demo's time-travel buttons.
export function fixedClock(startIso = '2026-01-05T09:00:00.000Z') {
  let t = Date.parse(startIso);
  return {
    now: () => t,
    set: (iso) => { t = Date.parse(iso); },
    advance: (ms) => { t += ms; return t; },
    advanceDays: (days) => { t += days * DAY_MS; return t; },
  };
}

export const iso = (ms) => new Date(ms).toISOString();
export const addDays = (ms, days) => ms + days * DAY_MS;
// "2026-03" for a timestamp, in UTC so that a month's reports do not move with the viewer's time zone.
export const monthKey = (ms) => new Date(ms).toISOString().slice(0, 7);
