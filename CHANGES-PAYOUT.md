# Progressive payout and platform revenue: demo build

This adds the payout method from your brief to the existing site as a **working demo**. The money engine is real code with real rules and tests, but it runs in the open browser tab with a **simulated** payment provider. No bank, no escrow and no payout service is connected, and no credential of any kind is included. Nothing here can move real money.

## Status, plainly

| Part | State |
|---|---|
| Money engine, `src/lib/finance/engine` and friends | Written and tested earlier: **167 of 167 engine tests passed** in the last full run. Integer money only (no floating point), double-entry ledger, hash-chained audit trail, state machines, maker-checker. Not re-run after the last screens were added. |
| Employer wizard and project control room | Written. `/employer` and `/employer/new` were opened in a real browser and rendered; the project room was written afterwards and **was not run**. |
| Worker earnings, admin financial control, founder dashboard | Written **after the last build and test run. They have not been built, run or opened in a browser.** Expect small fixes on first run (`npm run build`, then `npm run lint`). |
| Translations | English and Vietnamese, **1,647 keys each, 0 missing** (checked by a script that compares every key used in code). Layout in Vietnamese was not looked at on the newest screens. |
| Payment provider | **Simulated** (a pretend bank you steer from the demo bar) plus a **VietQR instruction** provider (manual settlement). VietQR only tells an employer where to transfer; it holds nothing and is not an escrow. |
| Database | Four PostgreSQL migrations (`src/lib/finance/db/`) were validated on PGlite (PostgreSQL in WebAssembly) earlier, **not on a production server**. The app does not use them: **no database adapter exists**, and the demo's state resets when you reload the page. |
| Sign-in | Not connected. The "who am I" role is the demo bar's switch (employer, worker, two finance admins, admin, founder, auditor). The engine checks every action against that role, but in production the role must come from a verified session. |
| Not built | A PostgreSQL store adapter, an HTTP webhook route, a public certificate-verification page, real provider adapters, a legal or tax review. |

## What the demo shows (the 5,000,000 VND example)

- Employer budget for talent 5,000,000; platform fee 15% **on top** = 750,000; employer pays 5,750,000 (tax and processing charges, if the rules in force add any, are shown as separate lines).
- Pools 20% / 20% / 60% = 1,000,000 / 1,000,000 / 3,000,000. With 5 valid in Round 1, 2 finalists and 1 winner: winner 3,700,000, finalist 700,000, each other participant 200,000. Total paid 5,000,000, nothing lost to rounding.
- The 750,000 fee, once earned, splits 35 / 30 / 20 / 15 = 262,500 / 225,000 / 150,000 / 112,500 (operations / founder reserve / growth / compliance).
- You can see the example computed live in **Finance control, Rules in force**; it is recomputed with the rules in force and marks each line "Same" or "Differs" against your brief.

Where to look: `/employer` and `/employer/new` (wizard), `/employer/projects/<id>` (control room), `/earnings` and `/earnings/projects/<id>` (worker), `/admin/finance` (finance staff), `/founder` (founder). The demo bar at the top switches role and moves the demo clock.

## Rules the code enforces

- The fee is charged to the employer on top of the talent budget and is frozen in a snapshot when the project is funded. Workers are never charged to apply or to be paid.
- A fee is held for the employer until Round 1 starts; only then is it revenue. Money for projects (talent pools, tax, refunds, disputes) is shown as **held**, never as company cash. An unconfirmed payment is never counted as collected.
- Round 1 and Round 2 pools are shared equally among valid submissions; Round 3 is released only after the final delivery is accepted (or a dispute is resolved). Being named the winner pays nothing by itself.
- Cancellation, refunds, disputes and failed deliveries follow fixed cases; refunds and payouts that fail are retried or flagged, never dropped.
- Every sensitive action (approving a funding match, a payout, a refund, a dispute, an expense, a founder payment) needs a **second, different** reviewer. The founder reserve is a budget inside company cash: a payment request can never exceed it and can never touch money held for employers or workers.
- History is append-only. A corrected payment is a new entry, not an edit.
- The Digital Experience Card says what was completed (Round 1, 2 or the full project) and is signed with a **demo key** in the demo; a card for Round 1 never reads as a full-project completion.

## What is simulated, what waits for credentials

| Item | In this demo | To go live |
|---|---|---|
| Employer payment | Simulated bank: a button confirms the transfer. QR points at a fake account (BIN 970436, number 0000000000) | A real provider adapter (`providers/contract.js`) or the VietQR manual flow with your own account, plus a lawyer's view on holding other people's money |
| Worker payout and employer refund | Simulated transfer you can steer to succeed or fail | A payout provider adapter, or the manual bank-transfer flow with a second admin confirming from the statement |
| Webhooks | The engine can verify a signed event (`engine.receiveWebhook`); there is **no HTTP route** | Add a route that passes the raw body and headers, with `FINANCE_WEBHOOK_SECRET_<PROVIDER>` set |
| Bank details | Encrypted with a throwaway key made in the tab | `FINANCE_DATA_KEY` from a secret manager |
| Card signatures | Throwaway demo key | `FINANCE_SIGNING_KEY`, key ring kept for old cards |
| Persistence | In memory, resets on reload | A store adapter over the four migrations |
| Identity and roles | Demo role switch | Server-side sessions; delete the demo bar |

## Configuration

See `.env.example`. Only `providersFromEnv()` reads variables (`FINANCE_PROVIDER_MODE`, `FINANCE_VIETQR_BANK_BIN`, `FINANCE_VIETQR_ACCOUNT_NUMBER`, `FINANCE_VIETQR_ACCOUNT_NAME`, `FINANCE_WEBHOOK_SECRET_VIETQR`, `FINANCE_WEBHOOK_SECRET_SIMULATED`), and nothing in the Next.js app calls it yet. `FINANCE_DATA_KEY` and `FINANCE_SIGNING_KEY` are handed to the engine by whatever server code you write.

## Database migrations

`0001_finance_schema.sql` (tables and money checks), `0002_finance_integrity.sql` (append-only ledger, state machines, hash chains), `0003_finance_views.sql` (reconciliation views), `0004_finance_roles.sql` (optional least-privilege roles). Read `src/lib/finance/db/README.md` first; its test counts describe an earlier run.

## Before real money (short checklist)

1. Get legal and banking advice. Calling something "escrow", or using VietQR, does not make an arrangement compliant.
2. Pick a provider, write its adapter, and test against its sandbox.
3. Add real sign-in; derive the actor from the session; remove the demo bar and set `FINANCE_PROVIDER_MODE` so the simulated provider is off.
4. Write the PostgreSQL store adapter, apply the migrations to your server, set up backups, key custody and monitoring (`finance.v_invariants` on a schedule).
5. Add the webhook route and the public verification page.
6. Run `npm run build`, `npm run lint` and `node --test src/lib/finance/tests/*.test.js`, then click through every role once. This was not done for the worker, admin and founder screens.

## Files

- Engine: `src/lib/finance/` (engine, providers, ledger, quote, crypto, db, demo runtime, tests).
- Screens: `src/components/finance/` (`employer/`, `worker/`, `admin/`, `founder/`, shared `Money`, `StatusPill`, `QrCode`, hooks, demo bar) and the routes under `src/app/(app)/(money)/`.
- Copy: `src/lib/dictionary.finance*.js`, merged in `src/lib/dictionary.js`.
- Touched existing files: `components/app/navConfig.js` (a Money group), `lib/siteConfig.js` (bare routes), `lib/dictionary.js`.
