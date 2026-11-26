// The set of payment providers this deployment can use.
//
//   simulated   an in-memory pretend bank for the demo and the tests: no money, no bank. Never enabled by default in production.
//   vietqr      a bank-transfer instruction with manual settlement (needs the company's bank details)
//   <yours>     a real payment or payout provider: write one adapter that satisfies providers/contract.js and add it here
import { assertProviderContract } from './contract.js';
import { createSimulatedProvider } from './simulated.js';
import { createVietQrProvider } from './vietqr.js';

export function createProviderRegistry(providers = []) {
  const map = new Map();
  for (const p of providers) {
    assertProviderContract(p);
    if (map.has(p.id)) throw new Error(`Duplicate payment provider id "${p.id}"`);
    map.set(p.id, p);
  }
  const describe = (p) => ({
    id: p.id, name: p.name, mode: p.mode, configured: p.configured !== false,
    automaticConfirmation: Boolean(p.capabilities.automaticConfirmation), automaticPayout: Boolean(p.capabilities.automaticPayout), feeSchedule: p.capabilities.feeSchedule,
  });
  return {
    get: (id) => map.get(id) || null,
    has: (id) => map.has(id),
    ids: () => [...map.keys()],
    list: () => [...map.values()].map(describe),
  };
}

// Reads the configuration documented in .env.example. Nothing here is a default credential.
export function providersFromEnv(env, { clock, ids }) {
  const list = [];
  const production = env.NODE_ENV === 'production';
  const simulate = env.FINANCE_PROVIDER_MODE ? env.FINANCE_PROVIDER_MODE === 'simulation' : !production;
  if (simulate) list.push(createSimulatedProvider({ clock, ids, webhookSecret: env.FINANCE_WEBHOOK_SECRET_SIMULATED || undefined }));
  list.push(createVietQrProvider({
    clock,
    bank: { bin: env.FINANCE_VIETQR_BANK_BIN, accountNumber: env.FINANCE_VIETQR_ACCOUNT_NUMBER, accountName: env.FINANCE_VIETQR_ACCOUNT_NAME },
    webhookSecret: env.FINANCE_WEBHOOK_SECRET_VIETQR || null,
  }));
  return { registry: createProviderRegistry(list), simulationEnabled: simulate };
}

export { createSimulatedProvider, createVietQrProvider };
