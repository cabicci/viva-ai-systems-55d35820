# Paymob integration — pre-publication work

Target: `masaarat.ai`, repository `cabicci/viva-ai-systems-55d35820`, Lovable project
`658adce0-747d-4c8e-90e3-d22225070b94`. Base main: `3c07d8ce7491dd35b3148f9be6db1ac9bfac0acb`.

## Implemented

- Reused the saved Paymob protocol, signature, readback and Test adapter work.
- Added a Live transport and authenticated checkout/status handlers, an independent
  signed notification handler, and exact Worker dispatch matching file routes.
- Migration `0080_paymob_verified_checkout` adds a service-only command and reuses
  the existing orders, prices, coupon reservations, provider references, entitlement
  periods, top-up ledger, mail queue and retention ownership. No Stripe identifiers
  are fabricated. Only verified provider evidence can confirm a Paymob order.
- Supports existing EGP subscriptions, a selected lifetime curriculum and account
  or family question top-ups. Subscription payments are one-time payments with no
  automatic renewal. Other Paymob products/payment methods are not enabled.
- A creation attempt is durably claimed once. Ambiguous attempts are retained for
  review; neither the server nor the UI switches to a different payment provider.
  Callback settlement checks exact account/order/integration/amount/currency,
  verifies HMAC and authenticated transaction inquiry, and grants atomically once.
  Duplicate successful transactions, late successful payments and refunded/voided
  evidence hold only their own Paymob access. A hold does not assert a money refund.
- Existing Stripe, InstaPay, wallet and bank handlers/configuration are unchanged.
  Paymob availability is queried independently, so failure cannot disable them.
- Checkout details, result page and order history use the existing four locales.
  Provider return query parameters never activate access. No raw card, callback,
  client-secret, billing-contact or credential data is stored in the Paymob ledger.

## Activation boundary

The new database flag `commerce_control.paymob_live_enabled` defaults to false.
Checkout additionally requires `PAYMOB_MODE=live`, `PAYMOB_LIVE_ENABLED=true`, valid
configuration and the published `masaarat.ai`/`www.masaarat.ai` origin. Callback
processing is independent of the new-checkout flag. The existing disabled manual
`commerce_methods.paymob` row remains disabled and is not used to activate this rail.

Configuration is server-only, never `VITE_*`:

- `PAYMOB_LIVE_API_KEY`, `PAYMOB_LIVE_PUBLIC_KEY`, `PAYMOB_LIVE_SECRET_KEY`,
  `PAYMOB_LIVE_HMAC_SECRET`, `PAYMOB_LIVE_INTEGRATION_ID`, `PAYMOB_LIVE_OWNER_ID`.
- Equivalent `PAYMOB_TEST_*` names for isolated provider Test verification.
  `PAYMOB_TEST_QA_ENABLED` does not enable a public checkout route or production
  entitlement writes; `paymob_command` rejects Test reservations/evidence.
- Merchant ID: 495245. Candidate Live online integration: 4564356; alternative
  verified historic online integration: 2783594. Test online IDs: 2766053/2765991.
  Do not substitute the merchant ID for the signed transaction owner ID.
- `bun scripts/paymob/verify-live-account.ts` reads an existing historic payment
  through the account API and outputs only verified identifiers. It creates no
  charge and never prints API credentials or payer data.

Per-intention callbacks are `/api/public/paymob/notification` and
`/payments/paymob-return`. No global Paymob callback setting needs changing.

## Verification and outstanding work

Local automated checks cover provider HMAC/readback, matching configuration,
locked canonical pricing, coupon competition with manual payments, ownership,
one-time claims, duplicate/out-of-order/late events, top-ups, lifetime access,
SQL ACLs, four-locale checkout behavior and existing rail regressions.

Focused test run: **359 passed, one existing optional native-concurrency test
skipped (12 files)**. TypeScript and focused ESLint passed. The production build
passed; the final rebuild is checked separately after the last presentation edits.
The built Worker was exercised locally: availability returned JSON `false`,
the three POST-only routes rejected GET with JSON 405, and the return page returned
HTML 200. No remote database or provider credential was supplied to this smoke test.

Production database was inspected read-only: its existing constraints match the
migration prerequisites; `paymob_command` is absent and the manual Paymob method
is disabled. The new migration has not been applied and the website has not been
published as part of this work.

The account dashboard has existing keys, but the project's Secrets page contains
no Paymob keys. A real provider Test checkout/callback and Live authenticated
account verification are NOT yet complete. Do not report end-to-end success from
mock tests, historic payment success, a successful build or key existence.

Before release: complete authorized secure credential transfer, derive and verify
the owner binding, verify actual Test transport/callbacks, re-run focused checks,
finish reviewed merge/native Drizzle migration while disabled, verify readiness,
then ask the owner before publication. Never bypass GitHub protection, create
another project/database, regenerate account keys, or modify existing rails.

Lovable's pre-existing message queue is paused with two older messages. The secure
setup request made during this work was removed from that queue without running
it; the older queue was left paused. Do not resume stale queued implementation.
