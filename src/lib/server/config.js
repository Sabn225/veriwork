// Server settings, read from the environment each time. Server only: never import this from a component.
//
// The account service fails closed. In production it stays "not connected" until you have made two decisions on purpose:
//   AUTH_ENCRYPTION_KEY   32 random bytes, base64url. Protects ID numbers, bank details and uploaded documents. Lose it and they are lost.
//                         node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
//   AUTH_STORE=file       accept the built-in file store: ONE server with a persistent disk. It does not work on serverless hosting
//                         (Vercel, Netlify) or with several instances; write a database store with the same functions (store.js).
// In development neither is needed: a key is created once in the data folder.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ApiError } from './errors.js';

export const isProduction = () => process.env.NODE_ENV === 'production';
export const dataDir = () => path.resolve(/* turbopackIgnore: true */ process.env.AUTH_DATA_DIR || '.data');

export function encryptionKey() {
  const given = process.env.AUTH_ENCRYPTION_KEY;
  if (given) {
    const key = Buffer.from(given, 'base64url');
    if (key.length !== 32) throw new ApiError('NOT_CONNECTED', 503, 'AUTH_ENCRYPTION_KEY must be 32 bytes in base64url');
    return key;
  }
  if (isProduction()) throw new ApiError('NOT_CONNECTED', 503, 'AUTH_ENCRYPTION_KEY is not set');
  const dir = dataDir();
  const file = path.join(dir, 'dev-secret.key');
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { writeFileSync(file, randomBytes(32).toString('base64url'), { mode: 0o600, flag: 'wx' }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  return Buffer.from(readFileSync(file, 'utf8').trim(), 'base64url');
}

export function assertConnected() {
  if (isProduction() && process.env.AUTH_STORE !== 'file') throw new ApiError('NOT_CONNECTED', 503, 'AUTH_STORE is not set');
  encryptionKey();
}

// 'console' prints verification codes and reset links in the server terminal. That is for development: in production it
// has to be chosen explicitly, and real users need a real email service (mailer.js).
export const mailerMode = () => process.env.AUTH_MAILER || (isProduction() ? 'none' : 'console');
export const btcEnabled = () => process.env.PAYOUT_BTC_ENABLED === 'true';
export const appOrigin = () => (process.env.APP_ORIGIN || '').replace(/\/$/, '');
