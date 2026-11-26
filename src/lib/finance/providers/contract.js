// What every payment provider adapter must offer. The finance engine only ever talks to this interface, so a real provider is added by
// writing ONE adapter that maps its API onto these methods; nothing else in Wellchance changes.
//
//   createPaymentIntent    ask for payment instructions for an exact amount and reference
//   generateVietQR         the QR payload for a bank transfer (a payment INSTRUCTION, not a guarantee that money arrived)
//   verifyPayment          ask the provider whether a payment was really received (the engine never trusts the browser for this)
//   receiveWebhook         authenticate a provider notification and turn it into a normalised event
//   reconcileTransaction   the provider's own record of a transaction, for reconciliation against ours
//   initiateRefund         send money back to the payer
//   initiatePayout         pay a worker's verified destination
//   verifyPayout          ask whether a payout was completed
//   getTransactionStatus   status of any transaction by provider reference or idempotency key
//
// A normalised webhook event:
//   { eventId, type, providerRef, reference, amount, currency, fee, bankReference, reason, idempotencyKey, occurredAt }
//   type is PAYMENT_CONFIRMED | PAYMENT_FAILED | PAYOUT_PAID | PAYOUT_FAILED | REFUND_PAID | REFUND_FAILED
//
// Adapters must be idempotent per `idempotencyKey` (a repeated call never moves money twice) and must report an uncertain outcome by throwing,
// never by guessing: the engine then holds the item for reconciliation instead of retrying blindly.
import { ERR } from '../constants.js';
import { fail } from '../errors.js';
import { constantTimeEqual, hmacSha256Hex } from '../sha256.js';

export const PROVIDER_METHODS = Object.freeze([
  'createPaymentIntent', 'generateVietQR', 'verifyPayment', 'receiveWebhook', 'reconcileTransaction', 'initiateRefund', 'initiatePayout', 'verifyPayout', 'getTransactionStatus',
]);

export function assertProviderContract(provider) {
  const missing = PROVIDER_METHODS.filter((m) => typeof provider?.[m] !== 'function');
  if (!provider?.id || missing.length || !provider.capabilities?.feeSchedule) {
    throw new Error(`Payment provider "${provider?.id}" does not implement the contract: ${missing.join(', ') || 'id/capabilities'}`);
  }
  return provider;
}

export const SIGNATURE_HEADER = 'x-veriwork-signature';
const TOLERANCE_SECONDS = 300;

// "t=<unix seconds>,v1=<hex hmac-sha256 of `${t}.${rawBody}`>". The timestamp makes a captured request useless a few minutes later.
export function signWebhookBody(secret, rawBody, atSeconds) {
  return `t=${atSeconds},v1=${hmacSha256Hex(secret, `${atSeconds}.${rawBody}`)}`;
}

export function verifyWebhookSignature({ secret, headers = {}, rawBody, nowMs }) {
  if (!secret || String(secret).length < 16) fail(ERR.WEBHOOK_NOT_CONFIGURED, 'The webhook secret is not configured: every notification is refused', {});
  // HTTP header names are case-insensitive; frameworks normalise them, but this function should not depend on that.
  const key = Object.keys(headers || {}).find((k) => k.toLowerCase() === SIGNATURE_HEADER);
  const header = key ? headers[key] : '';
  const parts = Object.fromEntries(String(header).split(',').map((p) => p.trim().split('=')).filter((p) => p.length === 2));
  const t = Number(parts.t);
  if (!Number.isInteger(t) || !parts.v1) fail(ERR.SIGNATURE_INVALID, 'The notification has no valid signature', {});
  if (Math.abs(Math.floor(nowMs / 1000) - t) > TOLERANCE_SECONDS) fail(ERR.SIGNATURE_INVALID, 'The notification is too old or from the future', {});
  const expected = hmacSha256Hex(secret, `${t}.${rawBody}`);
  if (!constantTimeEqual(expected, parts.v1)) fail(ERR.SIGNATURE_INVALID, 'The notification signature does not match', {});
  return true;
}

export function parseEventBody(rawBody) {
  let body;
  try { body = JSON.parse(rawBody); } catch { fail(ERR.INVALID_INPUT, 'The notification is not valid JSON', {}); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(ERR.INVALID_INPUT, 'The notification is empty', {});
  // Without a stable id an event cannot be de-duplicated, and a repeated notification could be booked twice.
  if (typeof body.eventId !== 'string' || !body.eventId.trim() || body.eventId.length > 200) fail(ERR.INVALID_INPUT, 'The notification has no event id', { field: 'eventId' });
  if (typeof body.type !== 'string' || !body.type.trim()) fail(ERR.INVALID_INPUT, 'The notification has no type', { field: 'type' });
  const num = (v) => (v === undefined || v === null ? undefined : v);
  if (num(body.amount) !== undefined && !Number.isSafeInteger(body.amount)) fail(ERR.INVALID_AMOUNT, 'The notification amount must be a whole number', {});
  return body;
}
