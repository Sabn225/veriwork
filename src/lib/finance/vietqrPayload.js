// The payload of a VietQR (NAPAS 247 / EMVCo merchant-presented) bank-transfer code, and the CRC that closes it.
//
// What this is: a payment INSTRUCTION. When a customer scans the code their banking app pre-fills the beneficiary, the amount and the
// transfer content. Scanning or even completing the transfer tells Wellchance nothing by itself — the money is only counted after the bank or
// a verified provider confirms it (see providers/ and engine/webhooks.js). It is also not an escrow arrangement.
//
// Layout used (EMVCo tags as documented for VietQR):
//   00 payload format "01"      01 initiation "11" static / "12" dynamic (amount fixed)
//   38 beneficiary: 00 "A000000727" (NAPAS) · 01 { 00 bank BIN · 01 account number } · 02 service "QRIBFTTA" (to account)
//   53 currency "704" (VND)     54 amount      58 country "VN"      62 { 08 transfer content }      63 CRC-16/CCITT-FALSE
//
// Before using this in production, scan a generated code with the receiving bank's own app and with the NAPAS/VietQR test tool:
// banks differ slightly in what they accept (content length, characters).
import { ERR } from './constants.js';
import { fail } from './errors.js';
import { utf8 } from './sha256.js';

export const VIETQR_GUID = 'A000000727';
export const MAX_CONTENT_LENGTH = 25;

// CRC-16/CCITT-FALSE: polynomial 0x1021, initial value 0xFFFF, no reflection, no final xor. "123456789" -> "29B1".
export function crc16ccitt(text) {
  let crc = 0xFFFF;
  for (const byte of utf8(text)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i += 1) crc = (crc & 0x8000) ? (((crc << 1) ^ 0x1021) & 0xFFFF) : ((crc << 1) & 0xFFFF);
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function tlv(tag, value) {
  const v = String(value);
  if (v.length > 99) fail(ERR.INVALID_INPUT, `QR field ${tag} is too long`, { tag });
  return `${tag}${String(v.length).padStart(2, '0')}${v}`;
}

// Banks reject accents and most symbols in the transfer content, and cap its length. Keeps letters, digits and single spaces.
export function sanitizeTransferContent(text, max = MAX_CONTENT_LENGTH) {
  return String(text ?? '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

export function encodeVietQR({ bin, accountNumber, amount = null, content = '', toCard = false }) {
  if (!/^\d{6}$/.test(String(bin))) fail(ERR.INVALID_INPUT, 'The bank BIN must be 6 digits', { field: 'bin' });
  if (!/^\d{1,19}$/.test(String(accountNumber))) fail(ERR.INVALID_INPUT, 'The account number must be 1 to 19 digits', { field: 'accountNumber' });
  if (amount !== null && amount !== undefined && (!Number.isSafeInteger(amount) || amount <= 0 || String(amount).length > 13)) {
    fail(ERR.INVALID_AMOUNT, 'The amount must be a positive whole number of VND', { field: 'amount' });
  }
  const hasAmount = amount !== null && amount !== undefined;
  const note = sanitizeTransferContent(content);
  const beneficiary = tlv('00', VIETQR_GUID) + tlv('01', tlv('00', bin) + tlv('01', accountNumber)) + tlv('02', toCard ? 'QRIBFTTC' : 'QRIBFTTA');
  const body = tlv('00', '01') + tlv('01', hasAmount ? '12' : '11') + tlv('38', beneficiary) + tlv('53', '704')
    + (hasAmount ? tlv('54', String(amount)) : '') + tlv('58', 'VN') + (note ? tlv('62', tlv('08', note)) : '') + '6304';
  return body + crc16ccitt(body);
}

export function parseTlv(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const tag = text.slice(i, i + 2);
    const len = Number(text.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(tag) || !Number.isInteger(len) || i + 4 + len > text.length) fail(ERR.INVALID_INPUT, 'The QR payload is malformed', { at: i });
    out.push({ tag, value: text.slice(i + 4, i + 4 + len) });
    i += 4 + len;
  }
  return out;
}

// Reads a payload back. `crcValid` is false when any character was altered.
export function inspectVietQR(payload) {
  const text = String(payload || '');
  const crcValid = text.length > 8 && text.slice(-8, -4) === '6304' && crc16ccitt(text.slice(0, -4)) === text.slice(-4);
  const top = Object.fromEntries(parseTlv(text).map((f) => [f.tag, f.value]));
  const owner = top['38'] ? Object.fromEntries(parseTlv(top['38']).map((f) => [f.tag, f.value])) : {};
  const member = owner['01'] ? Object.fromEntries(parseTlv(owner['01']).map((f) => [f.tag, f.value])) : {};
  const extra = top['62'] ? Object.fromEntries(parseTlv(top['62']).map((f) => [f.tag, f.value])) : {};
  return {
    crcValid, dynamic: top['01'] === '12', guid: owner['00'] || null, bin: member['00'] || null, accountNumber: member['01'] || null,
    service: owner['02'] || null, currency: top['53'] || null, amount: top['54'] ? Number(top['54']) : null, country: top['58'] || null, content: extra['08'] || '',
  };
}
