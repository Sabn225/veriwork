// Money arithmetic. Rules that hold everywhere in the engine:
//   • an amount is an integer number of minor units (VND: 1 unit = 1 dong). No floats, ever.
//   • percentages are integer basis points (15% = 1500). Products are computed with BigInt, so a large amount times a rate cannot lose precision.
//   • rounding is explicit and deterministic: fees and taxes round half up; pools round down and the LAST pool absorbs the remainder;
//     equal shares give the leftover units, one each, to the earliest recipients. A remainder is never dropped and never goes to the platform.
import { BPS, CURRENCIES, MAX_AMOUNT } from './constants.js';
import { fail } from './errors.js';

export const isMoney = (n) => Number.isSafeInteger(n) && n >= 0 && n <= MAX_AMOUNT;

export function assertMoney(n, label = 'amount') {
  if (!isMoney(n)) fail('INVALID_AMOUNT', `${label} must be a whole, non-negative amount within limits`, { label, value: n });
  return n;
}

export function assertPositiveMoney(n, label = 'amount') {
  assertMoney(n, label);
  if (n === 0) fail('INVALID_AMOUNT', `${label} must be greater than zero`, { label, value: n });
  return n;
}

export function assertCurrency(code) {
  if (!CURRENCIES[code]) fail('CURRENCY_MISMATCH', `Unsupported currency ${String(code)}`, { code });
  return code;
}

const toSafe = (big, label) => {
  if (big > BigInt(Number.MAX_SAFE_INTEGER)) fail('INVALID_AMOUNT', `${label} is too large`, {});
  return Number(big);
};

// floor(a * b / d) for non-negative integers.
export function mulDivFloor(a, b, d) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(d) || a < 0 || b < 0 || d <= 0) fail('INVALID_AMOUNT', 'mulDivFloor needs non-negative integers', { a, b, d });
  return toSafe((BigInt(a) * BigInt(b)) / BigInt(d), 'result');
}

// round-half-up(a * b / d) for non-negative integers.
export function mulDivRound(a, b, d) {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || !Number.isSafeInteger(d) || a < 0 || b < 0 || d <= 0) fail('INVALID_AMOUNT', 'mulDivRound needs non-negative integers', { a, b, d });
  const num = BigInt(a) * BigInt(b);
  const den = BigInt(d);
  return toSafe((2n * num + den) / (2n * den), 'result');
}

// amount × rate (basis points), rounded half up — used for fees and taxes.
export const applyBps = (amount, bps) => mulDivRound(amount, bps, BPS);
// amount × rate (basis points), rounded down — used for pools.
export const applyBpsFloor = (amount, bps) => mulDivFloor(amount, bps, BPS);

export const sum = (list) => list.reduce((acc, n) => acc + n, 0);

// Split `total` into `count` shares that differ by at most 1 and add up to `total` exactly.
// The first `total % count` shares carry the extra unit, so callers pass recipients in a deterministic order.
export function splitEqual(total, count) {
  assertMoney(total, 'total');
  if (!Number.isSafeInteger(count) || count < 1) fail('INVALID_INPUT', 'splitEqual needs at least one recipient', { count });
  const base = Math.floor(total / count);
  const remainder = total - base * count;
  return Array.from({ length: count }, (_, i) => base + (i < remainder ? 1 : 0));
}

// Split `total` by basis-point weights that sum to 10,000. Every share is rounded down except the one at `remainderIndex`,
// which receives whatever is left, so the shares always add up to `total`.
export function splitByBps(total, bpsList, remainderIndex = bpsList.length - 1) {
  assertMoney(total, 'total');
  if (sum(bpsList) !== BPS) fail('INVALID_INPUT', 'Weights must add up to 100%', { bpsList });
  const shares = bpsList.map((bps) => applyBpsFloor(total, bps));
  shares[remainderIndex] += total - sum(shares);
  return shares;
}

// ---------- Parsing and formatting (UI input/output; the engine itself only sees integers) ----------

// "5.000.000", "5,000,000", "5 000 000" and "5000000" -> 5000000. Anything else (decimals, letters, negatives) -> null.
export function parseWholeAmount(text) {
  if (typeof text === 'number') return Number.isSafeInteger(text) && text >= 0 ? text : null;
  const s = String(text ?? '').replace(/[\s  _]/g, '');
  if (!s) return null;
  let digits = null;
  if (/^\d+$/.test(s)) digits = s;
  else if (/^\d{1,3}([.,]\d{3})+$/.test(s)) digits = s.replace(/[.,]/g, '');
  if (digits === null || digits.length > 16) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) && n <= MAX_AMOUNT ? n : null;
}

// "12.5" or "12,5" -> 1250 basis points. At most two decimals, 0..100. Anything else -> null.
export function parsePercentToBps(text) {
  const s = String(text ?? '').trim().replace('%', '').replace(',', '.');
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0') || 0);
  return bps <= BPS ? bps : null;
}

// 1250 -> "12.5", 2000 -> "20", 1505 -> "15.05"
export function bpsToPercent(bps) {
  const whole = Math.floor(bps / 100);
  const frac = String(bps % 100).padStart(2, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

// [thousands, decimal] for the site languages that do not write numbers the English way (non-breaking spaces for fr and ru).
const SEPARATORS = {
  vi: ['.', ','], es: ['.', ','], pt: ['.', ','], id: ['.', ','], de: ['.', ','], it: ['.', ','], tr: ['.', ','],
  fr: ['\u202f', ','], ru: ['\u00a0', ','],
};

// 5000000 -> "5,000,000 VND" (English) or "5.000.000 VND" (Vietnamese). Minor units are converted for currencies that have them.
export function formatAmount(amount, currency = 'VND', locale = 'en') {
  const exp = (CURRENCIES[currency] || CURRENCIES.VND).exponent;
  const negative = amount < 0;
  const abs = Math.abs(amount);
  const major = Math.floor(abs / 10 ** exp);
  const minor = abs - major * 10 ** exp;
  const [group, dec] = SEPARATORS[locale] || [',', '.'];
  const body = String(major).replace(/\B(?=(\d{3})+(?!\d))/g, group) + (exp ? dec + String(minor).padStart(exp, '0') : '');
  return `${negative ? '−' : ''}${body} ${currency}`;
}

export const formatPercentBps = (bps) => `${bpsToPercent(bps)}%`;
