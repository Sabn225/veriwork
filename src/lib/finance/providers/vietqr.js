// VietQR bank transfer with MANUAL settlement.
//
// What this adapter does: gives the employer an exact bank-transfer instruction (bank, account, amount, transfer content) and a scannable VietQR code.
// What it does NOT do:
//   - confirm that money arrived. A QR code is an instruction, and a banking app showing "success" is not proof for Wellchance. A payment is only
//     counted after (a) a finance admin records the bank-statement reference and a SECOND admin approves it, or (b) an authenticated notification
//     from a bank-notification service reaches the webhook (needs FINANCE_WEBHOOK_SECRET_<PROVIDER> and a service-specific mapping, see CHANGES-PAYOUT.md).
//   - pay workers or refund employers automatically. Those are returned as MANUAL_REQUIRED: a finance admin makes the transfer in the bank,
//     and a different admin confirms it from the statement.
//   - make the arrangement an escrow. Whether and how funds can be held for another party is a licensing and banking question for the
//     company's lawyers and its bank; this adapter holds nothing.
import { ERR } from '../constants.js';
import { fail } from '../errors.js';
import { encodeVietQR } from '../vietqrPayload.js';
import { assertProviderContract, parseEventBody, verifyWebhookSignature } from './contract.js';

export function createVietQrProvider({ id = 'vietqr', clock, bank = null, webhookSecret = null, feeSchedule = { fixed: 0, bps: 0 } }) {
  const configured = Boolean(bank?.bin && bank?.accountNumber && bank?.accountName);
  const requireBank = () => {
    if (!configured) fail(ERR.NOT_CONFIGURED, 'VietQR is not configured: set FINANCE_VIETQR_BANK_BIN, FINANCE_VIETQR_ACCOUNT_NUMBER and FINANCE_VIETQR_ACCOUNT_NAME', {});
  };
  const unverified = { status: 'UNVERIFIED', note: 'A VietQR transfer is not confirmed by Wellchance until the bank statement or a verified provider notification shows it.' };

  const provider = {
    id, name: 'VietQR bank transfer (manual settlement)', mode: 'MANUAL', configured,
    capabilities: { feeSchedule, automaticConfirmation: Boolean(webhookSecret), automaticPayout: false, refunds: false, webhooks: Boolean(webhookSecret) },

    async createPaymentIntent({ reference, amount, currency, expiresAt }) {
      requireBank();
      if (currency !== 'VND') fail(ERR.CURRENCY_MISMATCH, 'VietQR supports VND only', { currency });
      const qr = await provider.generateVietQR({ amount, reference });
      return {
        providerRef: `vietqr:${reference}`, status: 'PENDING', expiresAt,
        instructions: {
          method: 'VIETQR_BANK_TRANSFER', simulated: false, bankBin: bank.bin, accountNumber: bank.accountNumber, accountName: bank.accountName,
          amount, currency, content: reference, qrPayload: qr.payload,
          confirmation: webhookSecret ? 'PROVIDER_NOTIFICATION' : 'MANUAL_BANK_STATEMENT',
          note: 'Transfer exactly this amount with exactly this transfer content. The payment is counted only after it is confirmed against the bank statement.',
        },
      };
    },

    async generateVietQR({ amount, reference }) {
      requireBank();
      return { payload: encodeVietQR({ bin: bank.bin, accountNumber: bank.accountNumber, amount, content: reference }), bankBin: bank.bin, accountNumber: bank.accountNumber, accountName: bank.accountName, content: reference, amount };
    },

    async verifyPayment() { return unverified; },

    async receiveWebhook({ headers, rawBody }) {
      verifyWebhookSignature({ secret: webhookSecret, headers, rawBody, nowMs: clock.now() });   // fails closed when no secret is configured
      return parseEventBody(rawBody);
    },

    async reconcileTransaction() { return unverified; },
    async getTransactionStatus({ kind }) { return kind === 'PAYOUT' || kind === 'REFUND' ? { status: 'MANUAL_REQUIRED' } : unverified; },
    async verifyPayout() { return { status: 'MANUAL_REQUIRED' }; },

    async initiateRefund({ refundId, amount, currency, reference }) {
      return { status: 'MANUAL_REQUIRED', providerRef: `manual-refund:${refundId}`, instruction: { kind: 'MANUAL_BANK_TRANSFER', direction: 'REFUND_TO_EMPLOYER', amount, currency, content: reference } };
    },

    async initiatePayout({ payoutId, amount, currency, reference, destination }) {
      if (!destination?.accountNumber) fail(ERR.NO_DESTINATION, 'The worker has no verified payout destination', {});
      // Only the last digits are stored with the instruction; the full number is shown to the finance admin through an audited reveal.
      return {
        status: 'MANUAL_REQUIRED', providerRef: `manual-payout:${payoutId}`,
        instruction: { kind: 'MANUAL_BANK_TRANSFER', direction: 'PAYOUT_TO_WORKER', amount, currency, bankCode: destination.bankCode, accountName: destination.accountName, accountLast4: destination.last4, content: reference },
      };
    },
  };
  return assertProviderContract(provider);
}
