// One error type for every business-rule failure, so callers (and the UI) can react to `code` instead of parsing messages.
export class FinanceError extends Error {
  constructor(code, message, details) {
    super(message || code);
    this.name = 'FinanceError';
    this.code = code;
    this.details = details;
  }
}

export function fail(code, message, details) {
  throw new FinanceError(code, message, details);
}

// invariant(cond, 'CODE', 'what went wrong', { …context })  — throws when `cond` is falsy.
export function invariant(cond, code, message, details) {
  if (!cond) throw new FinanceError(code, message, details);
}

export const isFinanceError = (e, code) => e instanceof FinanceError && (code ? e.code === code : true);
