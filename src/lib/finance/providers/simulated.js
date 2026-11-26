// A SIMULATED payment provider and bank, for the demo and the tests.
//
// It behaves like a provider that confirms payments by signed webhook and pays out by API, but nothing here is connected to a real bank:
// no money exists, and the interface labels everything it shows as a simulation. It implements the same contract as a real adapter, including
// the failure modes that matter (a lost response after the provider acted, a rejected payout, a duplicate webhook, a late payment).
import { ERR } from '../constants.js';
import { fail } from '../errors.js';
import { assertProviderContract, SIGNATURE_HEADER, parseEventBody, signWebhookBody, verifyWebhookSignature } from './contract.js';
import { encodeVietQR } from '../vietqrPayload.js';

export function createSimulatedProvider({ id = 'simulated', clock, ids, webhookSecret = 'simulated-webhook-secret-not-for-production', feeSchedule = { fixed: 0, bps: 0 }, bank = { bin: '970436', accountNumber: '0000000000', accountName: 'WELLCHANCE SIMULATION' } }) {
  const payments = new Map();        // providerRef -> { reference, amount, currency, status, bankReference, paidAt }
  const byReference = new Map();
  const payouts = new Map();         // idempotencyKey -> { providerRef, amount, status, bankReference, reason }
  const refunds = new Map();
  const behaviour = { payoutMode: 'AUTO', failNextPayouts: 0, failReason: 'SIMULATED_BANK_REJECTION', loseResponseOnce: false };
  let seq = 0;
  const nextRef = (p) => { seq += 1; return `${p}-${String(seq).padStart(6, '0')}`; };
  const nowSeconds = () => Math.floor(clock.now() / 1000);
  const sign = (event) => { const rawBody = JSON.stringify(event); return { headers: { [SIGNATURE_HEADER]: signWebhookBody(webhookSecret, rawBody, nowSeconds()) }, rawBody }; };
  const eventId = () => ids.next('evt');

  const provider = {
    id, name: 'Simulated provider (no real money)', mode: 'SIMULATED',
    capabilities: { feeSchedule, automaticConfirmation: true, automaticPayout: true, refunds: true, webhooks: true },

    async createPaymentIntent({ paymentId, reference, amount, currency, expiresAt, idempotencyKey }) {
      const existing = [...payments.entries()].find(([, p]) => p.idempotencyKey === idempotencyKey);
      if (existing) return { providerRef: existing[0], status: 'PENDING', instructions: existing[1].instructions, expiresAt };
      const providerRef = nextRef('sim-pay');
      const qr = await provider.generateVietQR({ amount, reference });
      const instructions = { method: 'SIMULATED_TRANSFER', simulated: true, bankBin: bank.bin, accountNumber: bank.accountNumber, accountName: bank.accountName, amount, currency, content: reference, qrPayload: qr.payload,
        note: 'SIMULATION: no real transfer is needed. Use the simulation controls to confirm this payment.' };
      payments.set(providerRef, { paymentId, reference, amount, currency, status: 'PENDING', idempotencyKey, instructions, bankReference: null, paidAt: null });
      byReference.set(reference, providerRef);
      return { providerRef, status: 'PENDING', instructions, expiresAt };
    },

    async generateVietQR({ amount, reference }) {
      return { payload: encodeVietQR({ bin: bank.bin, accountNumber: bank.accountNumber, amount, content: reference }), bankBin: bank.bin, accountNumber: bank.accountNumber, accountName: bank.accountName, content: reference, amount };
    },

    async verifyPayment({ providerRef, reference }) {
      const p = payments.get(providerRef || byReference.get(reference));
      if (!p) return { status: 'NOT_FOUND' };
      return { status: p.status, amount: p.amount, currency: p.currency, fee: p.fee || 0, bankReference: p.bankReference, paidAt: p.paidAt };
    },

    async receiveWebhook({ headers, rawBody }) {
      verifyWebhookSignature({ secret: webhookSecret, headers, rawBody, nowMs: clock.now() });
      return parseEventBody(rawBody);
    },

    async reconcileTransaction(args) { return provider.getTransactionStatus(args); },

    async initiateRefund({ refundId, amount, idempotencyKey }) {
      if (refunds.has(idempotencyKey)) return refunds.get(idempotencyKey);
      const out = { status: 'REFUNDED', providerRef: nextRef('sim-ref'), bankReference: `SIMBANK-R-${refundId}`, amount };
      refunds.set(idempotencyKey, out);
      return out;
    },

    async initiatePayout({ amount, destination, idempotencyKey }) {
      if (payouts.has(idempotencyKey)) return payouts.get(idempotencyKey);                       // idempotent: the same attempt never pays twice
      if (!destination?.accountNumber) fail(ERR.NO_DESTINATION, 'The provider needs a payout destination', {});
      let out;
      if (behaviour.failNextPayouts > 0) {
        behaviour.failNextPayouts -= 1;
        out = { status: 'FAILED', providerRef: nextRef('sim-pyo'), reason: behaviour.failReason, amount };
      } else if (behaviour.payoutMode === 'MANUAL') {
        out = { status: 'MANUAL_REQUIRED', providerRef: nextRef('sim-pyo'), amount, instruction: { toBank: destination.bankCode, toAccountLast4: destination.last4, amount } };
      } else if (behaviour.payoutMode === 'PROCESSING') {
        out = { status: 'PROCESSING', providerRef: nextRef('sim-pyo'), amount };
      } else {
        out = { status: 'PAID', providerRef: nextRef('sim-pyo'), bankReference: `SIMBANK-P-${seq}`, amount };
      }
      payouts.set(idempotencyKey, out);
      if (behaviour.loseResponseOnce) {
        behaviour.loseResponseOnce = false;
        // the provider DID act, but the caller never learns it: the engine must hold this for reconciliation, not retry
        throw new Error('SIMULATED: connection reset after the provider accepted the payout');
      }
      return out;
    },

    async verifyPayout(args) { return provider.getTransactionStatus({ ...args, kind: 'PAYOUT' }); },

    async getTransactionStatus({ providerRef, idempotencyKey, kind }) {
      if (kind === 'PAYOUT' || kind === 'REFUND') {
        const store = kind === 'PAYOUT' ? payouts : refunds;
        const found = idempotencyKey ? store.get(idempotencyKey) : [...store.values()].find((p) => p.providerRef === providerRef);
        if (!found) return { status: 'NOT_FOUND' };
        return { status: found.status === 'REFUNDED' ? 'PAID' : found.status, bankReference: found.bankReference || null, reason: found.reason || null, amount: found.amount };
      }
      return provider.verifyPayment({ providerRef });
    },

    // ----- simulation controls (the demo screens and the tests use these; a real adapter has nothing like them) -----
    sim: {
      behaviour,
      setPayoutMode: (mode) => { behaviour.payoutMode = mode; },
      failNextPayouts: (n = 1, reason = 'SIMULATED_BANK_REJECTION') => { behaviour.failNextPayouts = n; behaviour.failReason = reason; },
      loseNextPayoutResponse: () => { behaviour.loseResponseOnce = true; },
      referenceOf: (providerRef) => payments.get(providerRef)?.reference,
      // The payer's bank moves money: returns the signed notification the provider would POST to our webhook.
      transferReceived({ reference, amount, fee = 0, bankReference = null }) {
        const providerRef = byReference.get(reference);
        const p = providerRef ? payments.get(providerRef) : null;
        if (p && p.status === 'PENDING' && amount === p.amount) Object.assign(p, { status: 'PAID', fee, bankReference: bankReference || `SIMBANK-IN-${p.reference}`, paidAt: new Date(clock.now()).toISOString() });
        return sign({ eventId: eventId(), type: 'PAYMENT_CONFIRMED', providerRef, reference, amount, currency: p?.currency || 'VND', fee, bankReference: bankReference || `SIMBANK-IN-${reference}`, occurredAt: new Date(clock.now()).toISOString() });
      },
      paymentFailed: ({ reference }) => sign({ eventId: eventId(), type: 'PAYMENT_FAILED', providerRef: byReference.get(reference), reference, reason: 'SIMULATED_FAILURE' }),
      payoutNotification({ idempotencyKey, status = 'PAID', bankReference = null, fee = 0, reason = null }) {
        const found = payouts.get(idempotencyKey);
        if (found && status === 'PAID') Object.assign(found, { status: 'PAID', bankReference: bankReference || `SIMBANK-P-${found.providerRef}` });
        if (found && status === 'FAILED') Object.assign(found, { status: 'FAILED', reason: reason || 'SIMULATED' });
        return sign({ eventId: eventId(), type: status === 'PAID' ? 'PAYOUT_PAID' : 'PAYOUT_FAILED', providerRef: found?.providerRef, idempotencyKey, amount: found?.amount, fee, bankReference: bankReference || found?.bankReference || null, reason });
      },
      resign: (event) => sign(event),
      unsigned: (event) => ({ headers: {}, rawBody: JSON.stringify(event) }),
    },
  };
  return assertProviderContract(provider);
}
