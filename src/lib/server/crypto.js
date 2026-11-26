// Password hashing (scrypt), field and file encryption (AES-256-GCM) and random tokens. Node's own crypto, no dependencies.
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { encryptionKey } from './config.js';

const derive = promisify(scrypt);
const COST = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password.normalize('NFKC'), salt, 64, COST);
  return `scrypt$${COST.N}$${COST.r}$${COST.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

export async function verifyPassword(password, stored) {
  const [kind, N, r, p, salt, key] = String(stored).split('$');
  if (kind !== 'scrypt') return false;
  const expected = Buffer.from(key, 'base64url');
  const actual = await derive(String(password).normalize('NFKC'), Buffer.from(salt, 'base64url'), expected.length, { N: Number(N), r: Number(r), p: Number(p), maxmem: COST.maxmem });
  return timingSafeEqual(actual, expected);
}

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const randomCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');
// Only hashes of session tokens, codes and reset tokens are stored: reading the database does not let anyone sign in.
export const digest = (value) => createHash('sha256').update(String(value)).digest('base64url');

// `context` is bound to the ciphertext, so a sealed value copied onto another account or field does not open.
export function seal(buffer, context) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(buffer), cipher.final()]);
  return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]);
}

export function open(sealed, context) {
  if (sealed[0] !== 1) throw new Error('unknown encryption version');
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), sealed.subarray(1, 13));
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(sealed.subarray(13, 29));
  return Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]);
}

export const sealJson = (value, context) => seal(Buffer.from(JSON.stringify(value)), context).toString('base64');
export const openJson = (text, context) => JSON.parse(open(Buffer.from(text, 'base64'), context).toString('utf8'));
