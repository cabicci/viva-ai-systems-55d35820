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
skipped (12 files)**. TypeScript and focused ESLint passed. The final production
rebuild passed after the last presentation edits.
The built Worker was exercised locally: availability returned JSON `false`,
the three POST-only routes rejected GET with JSON 405, and the return page returned
HTML 200. No remote database or provider credential was supplied to this smoke test.

Production database was inspected read-only: its existing constraints match the
migration prerequisites; `paymob_command` is absent and the manual Paymob method
is disabled. The new migration has not been applied and the website has not been
published as part of this work.

With the owner's explicit approval, the eight existing Live/Test credentials
were transferred directly from the Paymob dashboard to this project's Secrets.
No keys were regenerated, no credentials were written to Git, and no checkout
flags were enabled. Authenticated Live inquiry returned HTTP 201 for authentication
and HTTP 200 for historic transaction 180260431: integration 4564356, merchant
495245, owner 814821, success true, currency EGP. The server configuration stores
these verified Live IDs with `PAYMOB_MODE=live` and `PAYMOB_LIVE_ENABLED=false`.
A real Test Intention was created once: HTTP 201, integration 2766053, EGP 75,
provider order 670059009, local QA order 44984e56-5388-4989-be58-c758c4417272.
The supplied creation/response validation code accepted the Test mode, exact
amount/reference/integration and returned a transient checkout URL. The secure
QA runner retained only IDs and a request fingerprint, not credentials or payer
details. Full checkout/callback verification is NOT yet complete. Do not report end-to-end success from
mock tests, historic payment success, a successful build or key existence.

Before release: derive and verify
the owner binding, verify actual Test transport/callbacks, re-run focused checks,
finish reviewed merge/native Drizzle migration while disabled, verify readiness,
then ask the owner before publication. Never bypass GitHub protection, create
another project/database, regenerate account keys, or modify existing rails.

Lovable's pre-existing message queue remains paused with two older messages.
Only the new read-only credential/account verification request was started using
its individual Send now action. Do not resume stale queued implementation.

CI found an unsupported `redirect: "error"` option in the new Paymob database
transport. It now uses `manual` and rejects non-OK responses, preserving the
no-follow boundary. The regression verifies a 307 is rejected after one request;
the Paymob and Worker compatibility checks pass (168 tests, six files).

## Actual provider checkout outcome

All four GitHub checks passed on 5539b9c7b2e4ddc896e6f1523e1fa97c22ac3517:
verify, validate, commerce and disposable-deletion. The return route is classified
as utility/non-sitemap and covered by the existing /payments robots exclusion.

The first Test Intention's transient URL was discarded without payment. A second
Test order 670061394 could not reach payment in the isolated browser. A third
Test order 670064453 loaded normally in the owner's in-app browser, proving that
the earlier browser error was environment-specific. Submitting Paymob's official
Mastercard Test instrument produced transaction 588092919 with the hosted result
`Payment declined / Invalid credentials.` No real card or real funds were used.

Authenticated inquiry of this new Test transaction timed out, ultimately with
HTTP 504. Its detailed backend error code and signed notification were therefore
not independently obtained; the decline above is observed hosted-checkout evidence.
Do not infer successful settlement or HMAC verification from it.

Both Test integrations 2766053 and 2765991 were confirmed in the merchant dashboard
as VPC, online, EGP, created 15 September 2022. Read-only provider metadata reported
is_live=false and deprecated=false; no explicit enabled flag was present.
A single separate Test Intention attempt on alternative 2765991 returned HTTP404:
`Integration ID/Name does not exist in our system`. No provider order ID was
returned. Local QA claim d42dff69-8c7f-43c6-acd2-c382f264ac06 is retained as ambiguous
by the deliberately conservative generic transport; it must not be retried blindly.

Provider-side Test configuration now needs clarification. No production migration,
merge, checkout activation, global callback change or publication was performed.
PR420 remains draft until successful Test checkout and signed/readback evidence.
The two pre-existing Lovable queued requests remain paused; no new request is running.
