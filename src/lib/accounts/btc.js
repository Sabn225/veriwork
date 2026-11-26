// Checks a Bitcoin main-net address including its checksum, so that a mistyped address is refused before it is ever saved.
// A payment to a wrong address cannot be reversed. Accepts legacy (1…), script (3…), SegWit (bc1q…) and Taproot (bc1p…).
import { sha256 } from '../finance/sha256.js';

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const BECH = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

function base58Check(address) {
  let value = 0n;
  for (const char of address) {
    const digit = B58.indexOf(char);
    if (digit < 0) return false;
    value = value * 58n + BigInt(digit);
  }
  const bytes = [];
  while (value > 0n) { bytes.unshift(Number(value & 255n)); value >>= 8n; }
  for (const char of address) { if (char !== '1') break; bytes.unshift(0); }
  if (bytes.length !== 25 || (bytes[0] !== 0x00 && bytes[0] !== 0x05)) return false;
  const check = sha256(sha256(Uint8Array.from(bytes.slice(0, 21))));
  return bytes.slice(21).every((b, i) => b === check[i]);
}

function polymod(values) {
  const G = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ v;
    for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) chk ^= G[i];
  }
  return chk >>> 0;
}

// BIP-173 (witness version 0) and BIP-350 (version 1 and later)
function segwit(address) {
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) return false;
  const text = address.toLowerCase();
  if (!text.startsWith('bc1') || text.length < 14 || text.length > 74) return false;
  const data = [...text.slice(3)].map((c) => BECH.indexOf(c));
  if (data.some((d) => d < 0)) return false;
  const prefix = [3, 3, 0, 2, 3];                       // "bc" expanded
  const version = data[0];
  if (version > 16) return false;
  if (polymod([...prefix, ...data]) !== (version === 0 ? 1 : 0x2bc830a3)) return false;
  let acc = 0; let bits = 0; const program = [];
  for (const d of data.slice(1, -6)) {
    acc = ((acc << 5) | d) & 0xfff; bits += 5;
    if (bits >= 8) { bits -= 8; program.push((acc >> bits) & 255); }
  }
  if (bits >= 5 || ((acc << (8 - bits)) & 255)) return false;
  if (program.length < 2 || program.length > 40) return false;
  return version !== 0 || program.length === 20 || program.length === 32;
}

export function isBitcoinAddress(address) {
  const text = String(address || '').trim();
  if (/^bc1/i.test(text)) return segwit(text);
  return /^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(text) && base58Check(text);
}
