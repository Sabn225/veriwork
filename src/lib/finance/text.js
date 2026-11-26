// Text typed by people is cleaned once, at the door, before any command sees it.
//
//   - control characters (everything below U+0020 except tab and line feed, DEL and the C1 range), the byte-order mark, the zero-width
//     space and the bidirectional override/embedding/isolate characters are removed. They have no place in a project title or a bank
//     reference, and the last group is how a "Trojan Source" style trick makes text read differently from what it really is;
//   - every kind of line ending becomes a single line feed;
//   - text is stored in Unicode NFC, so a Vietnamese name typed with combining marks equals the same name typed precomposed.
//
// Trimming and length limits stay with the command that knows the field (a title, a note, a reason). Object keys named like the
// prototype are dropped, and a request that is absurdly large or deeply nested is refused before anything reads it.
//
// This file is ASCII on purpose: the characters it removes are written as escapes, never typed, so they cannot hide in the source.
import { ERR } from './constants.js';
import { fail } from './errors.js';

const UNWANTED = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/g;
const LINE_BREAKS = /\r\n?|\u2028|\u2029/g;

export const MAX_INPUT_CHARS = 400_000;
export const MAX_INPUT_DEPTH = 12;

export function cleanText(value) {
  if (typeof value !== 'string') return value;
  return value.replace(LINE_BREAKS, '\n').replace(UNWANTED, '').normalize('NFC');
}

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// Returns a cleaned copy of a request body. Plain objects, arrays and strings are rebuilt; numbers, booleans and null pass through.
export function cleanInput(input) {
  let chars = 0;
  const walk = (v, depth) => {
    if (depth > MAX_INPUT_DEPTH) fail(ERR.INVALID_INPUT, 'The request is nested too deeply', {});
    if (typeof v === 'string') {
      chars += v.length;
      if (chars > MAX_INPUT_CHARS) fail(ERR.INVALID_INPUT, 'The request is too large', { limit: MAX_INPUT_CHARS });
      return cleanText(v);
    }
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (v && typeof v === 'object') {
      const proto = Object.getPrototypeOf(v);
      if (proto !== Object.prototype && proto !== null) return v;      // not request JSON (a Date, say): leave it alone
      const out = {};
      for (const [k, x] of Object.entries(v)) {
        if (FORBIDDEN_KEYS.has(k)) continue;
        out[cleanText(k)] = walk(x, depth + 1);
      }
      return out;
    }
    return v;
  };
  return walk(input, 0);
}
