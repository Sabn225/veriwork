// Encryption of bank details and digital signatures of credentials, on the platform WebCrypto API
// (Node 20+, every modern browser). No secret is ever read from source code: keys are passed in from the environment.
//
//   data protection   AES-256-GCM with a random 96-bit nonce per value; the token carries a version prefix so the key can be rotated
//   fingerprints      HMAC-SHA-256 of "bank:account" under a key derived from the data key: lets the platform notice the SAME account
//                     behind two workers without storing or comparing plain account numbers
//   signatures        ECDSA P-256 / SHA-256 over the credential's content hash (IEEE P1363 r||s, base64url); a key ring verifies old keys after rotation
import { ERR } from './constants.js';
import { fail } from './errors.js';
import { base64urlDecode, base64urlEncode, hmacSha256Hex, utf8 } from './sha256.js';
import { without } from './util.js';

const webcrypto = () => {
  const c = globalThis.crypto;
  if (!c?.subtle) fail(ERR.NOT_CONFIGURED, 'WebCrypto is not available in this runtime', {});
  return c;
};
const asBuffer = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

function decodeKey(keyText) {
  const raw = String(keyText || '').trim();
  if (!raw) fail(ERR.NOT_CONFIGURED, 'FINANCE_DATA_KEY is not set', {});
  let bytes;
  try { bytes = base64urlDecode(raw.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')); } catch { bytes = null; }
  if (!bytes || bytes.length !== 32) fail(ERR.NOT_CONFIGURED, 'FINANCE_DATA_KEY must be 32 random bytes encoded in base64', {});
  return bytes;
}

// Generates a key for FINANCE_DATA_KEY (used by the setup instructions and the tests).
export function generateDataKey() {
  const bytes = new Uint8Array(32);
  webcrypto().getRandomValues(bytes);
  return base64urlEncode(bytes);
}

export function createDataCrypto({ key }) {
  const keyBytes = decodeKey(key);
  let cryptoKey = null;
  const getKey = async () => {
    if (!cryptoKey) cryptoKey = await webcrypto().subtle.importKey('raw', asBuffer(keyBytes), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    return cryptoKey;
  };
  return {
    async encrypt(plain, aad = '') {
      const iv = new Uint8Array(12);
      webcrypto().getRandomValues(iv);
      const ct = new Uint8Array(await webcrypto().subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(aad) }, await getKey(), utf8(String(plain))));
      return `v1.${base64urlEncode(iv)}.${base64urlEncode(ct)}`;
    },
    async decrypt(token, aad = '') {
      const [v, iv, ct] = String(token || '').split('.');
      if (v !== 'v1' || !iv || !ct) fail(ERR.INVALID_INPUT, 'This value was not encrypted by this system', {});
      try {
        const plain = await webcrypto().subtle.decrypt({ name: 'AES-GCM', iv: base64urlDecode(iv), additionalData: utf8(aad) }, await getKey(), base64urlDecode(ct));
        return new TextDecoder().decode(plain);
      } catch {
        return fail(ERR.INVALID_INPUT, 'The encrypted value could not be opened (wrong key or altered data)', {});
      }
    },
    fingerprint: (text) => hmacSha256Hex(keyBytes, `fingerprint:${text}`),
  };
}

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };

export async function generateSigningKey(keyId = 'vw-sign-1') {
  const pair = await webcrypto().subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  const [privateJwk, publicJwk] = await Promise.all([webcrypto().subtle.exportKey('jwk', pair.privateKey), webcrypto().subtle.exportKey('jwk', pair.publicKey)]);
  return { keyId, privateJwk, publicJwk };
}

// publicKeys: { [keyId]: publicJwk } — the key ring used to VERIFY (it keeps retired keys so old credentials stay verifiable).
// active:     { keyId, privateJwk } — the key used to SIGN new credentials; leave it out on a verify-only deployment.
export function createSigner({ active = null, publicKeys = {} }) {
  const ring = { ...publicKeys };
  if (active && !ring[active.keyId]) {
    ring[active.keyId] = without(active.privateJwk, 'd', 'key_ops', 'ext');
  }
  let privateKey = null;
  const imported = new Map();
  const publicKey = async (kid) => {
    if (!ring[kid]) return null;
    if (!imported.has(kid)) imported.set(kid, await webcrypto().subtle.importKey('jwk', ring[kid], ECDSA, false, ['verify']));
    return imported.get(kid);
  };
  return {
    keyId: active?.keyId || null,
    canSign: Boolean(active),
    publicKeys: () => ({ ...ring }),
    async sign(contentHash) {
      if (!active) fail(ERR.NOT_CONFIGURED, 'FINANCE_SIGNING_KEY is not configured: credentials cannot be signed', {});
      if (!privateKey) privateKey = await webcrypto().subtle.importKey('jwk', active.privateJwk, ECDSA, false, ['sign']);
      return base64urlEncode(new Uint8Array(await webcrypto().subtle.sign(SIGN, privateKey, utf8(contentHash))));
    },
    async verify(contentHash, signature, kid) {
      try {
        const key = await publicKey(kid);
        if (!key) return false;
        return await webcrypto().subtle.verify(SIGN, key, base64urlDecode(signature), utf8(contentHash));
      } catch {
        return false;
      }
    },
  };
}
