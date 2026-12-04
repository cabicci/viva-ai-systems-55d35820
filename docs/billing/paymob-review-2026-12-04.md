# Paymob Egypt review — 2026-12-04

Historical preparation report. The subsequent owner-verified Test integration/merchant facts, offline ledger candidate and latest regression results are recorded in [the continuation report](./paymob-continuation-2026-12-04.md). The earlier missing-integration statement below describes the first preparation only; it is superseded, not an ongoing blocker. Paymob remains unconnected and unavailable.

## Status: incomplete preparation, not a checkout rollout

Paymob is still unavailable to customers. This change adds an isolated protocol
module, a **test-only, unconnected server adapter**, prepared four-locale copy and
tests. It does **not** deliver complete Paymob checkout or transactional access
fulfillment. Nothing was published, deployed, activated or configured in Paymob.

No real provider requests, charges, refunds, settlements, invitations, production
writes or secret-value reads were performed. The original Stripe/manual methods,
their settings, prices, entitlements and contact details were not modified.

## Authoritative findings

- Current local `PaymentMethods.tsx` retains its disabled Paymob option.
- `contracts.ts` allows manual InstaPay/wallet/bank orders, not Paymob.
- `payment-methods.ts` independently enforces those configured manual methods.
- `PAYMOB_EG_CAPABILITIES` remains entirely false; preparation does not enable it.
- Existing commerce foundation explicitly excludes Stripe/Paymob from manual orders.
- Read-only installed-function inspection confirmed `bind_commercial_purchase_session`
  accepts Stripe `cs_`/`cus_`/`price_`/`prod_` identifiers, and
  `fulfill_commercial_purchase` requires Stripe `evt_`/`pi_` evidence. These are not
  safe generic Paymob fulfillment functions and were not bypassed or rewritten.
- Installed `commerce_quote` references shared manual orders and Live Stripe offer
  reservations. A new independent Paymob coupon counter would be incorrect.
- No Paymob-named function appeared in the inspected public/billing function inventory.
- A combined read of operational settings was denied at the service-only
  `get_stripe_live_enabled` function. **Current production enablement/settings were
  not verified**, and no substitute state was inferred from secret names.
- No trusted build receipt was retrieved for the published website; this report
  does not assert that its deployed revision equals the local checkout.
- Existing Drizzle files and earlier native postcondition pattern were inspected.
  No migration was submitted: the native tool applies pending production changes,
  rather than providing an isolated no-apply migration draft. No migration file,
  journal, receipt or generated database type was changed.

## Implemented, offline only

- Egypt Intention API request construction uses one canonical minor amount, EGP,
  one online integration, one item and a parameter-bound order reference.
- Payer name/email/phone are required; no fake billing address is inserted.
- Intention responses must match order reference, amount, currency, online
  integration and Test/Live identity before identifiers can be bound.
- Per-intention notification/redirection URLs are used, not shared integration edits.
- Exact documented 20-field POST HMAC concatenation and SHA-512 verification.
  Missing booleans are rejected, not silently converted to false.
- Invalid HMAC or mismatched signed payment evidence prevents transaction inquiry.
- Unsigned callback `extras`, user details, merchant and environment fields never
  determine the beneficiary/environment. The binding plus authenticated provider
  readback must match amount, currency, order, integration, owner, merchant and reference.
- Card-token callbacks, wallets, auth/capture/parent transactions and subscription
  operations fail closed. No Fawry/wallet capability was invented.
- Owner-reported Live IDs **4564356**, **2783594**, **4866444** cannot be used for Test
  preparation; **4866444** is rejected for standard one-time preparation in either mode.
  None is activated, selected in public UI or altered in Paymob.
- Test adapter defaults off, rejects Live credentials/selections, uses documented
  Token authorization for intentions and token authentication for transaction inquiry.
- Intention creation requires an injected durable-store claim. There is no production
  implementation of that store. Uncertain provider or bind results become ambiguous,
  never an automatic second creation. No undocumented Paymob idempotency header is assumed.
- Transient checkout credentials are not included in stored identifier projections.
  No credentials or provider bodies are logged; no provider redirect is followed.
- Pure transition policy preserves paid state against late failures, prevents duplicate
  grant decisions, holds conflicting successful payments and never releases a hold
  on ordinary success. **This is policy testing, not atomic database fulfillment.**
- English and all three Arabic locale copy paths are prepared but are not displayed
  by any customer-facing Paymob flow.

## Official sources consulted

All were fetched from the current official developer site on 2026-12-04:

- https://developers.paymob.com/paymob-docs/integration-paths/apis
- https://developers.paymob.com/paymob-docs/developers/intention-apis/create-intention
  (page dated October 15, 2026)
- https://developers.paymob.com/paymob-docs/developers/checkout-experiences/unified-checkout-redirection
- https://developers.paymob.com/paymob-docs/developers/webhook-callbacks-and-hmac/transaction-callbacks
- https://developers.paymob.com/paymob-docs/developers/webhook-callbacks-and-hmac/hmac/hmac-transaction-callback
- https://developers.paymob.com/paymob-docs/developers/authentication-request-generate-auth-token-1
- https://developers.paymob.com/paymob-docs/developers/transaction-inquiry-apis/transaction-inquiry/by-transaction-id

Verified endpoints: `POST https://accept.paymob.com/v1/intention/`,
`POST https://accept.paymob.com/api/auth/tokens`,
`GET https://accept.paymob.com/api/acceptance/transactions/{id}` and
`https://eg.checkout.paymob.com/?publicKey=…&clientSecret=…`.

Documentation contains both naive and timezone-qualified transaction timestamps.
The verifier rejects naive timestamps rather than guessing Egypt/UTC. Real Test
payloads must resolve this before hosted checkout can be considered supported.

## Secure setup: do not send values in chat

Secret-name inspection returned 45 existing names and **no Paymob names**. The
available connection inventory contained Twilio only, not a Paymob connection.
Dashboard existence of Live keys does not make them available to this project.

For a future authorized, restricted Test run, enter these in **Project Settings →
Secrets**, using Paymob **Test** credentials from the owner's Paymob dashboard:

- `PAYMOB_TEST_SECRET_KEY` — Intention authorization.
- `PAYMOB_TEST_PUBLIC_KEY` — hosted checkout public key (kept server-configured here).
- `PAYMOB_TEST_HMAC_SECRET` — processed callback authentication.
- `PAYMOB_TEST_API_KEY` — authentication-token creation for transaction inquiry;
  this is an additional credential, not a substitute for the Intention secret key.

Also needed: `PAYMOB_TEST_INTEGRATION_ID`, a verified Test EGP online-card integration
ID. The synthetic `900001` in tests is **not** a real integration and must not be
configured. Verified merchant/owner identities will be required by the immutable
binding; none was invented. `PAYMOB_TEST_QA_ENABLED` defaults off. **Leave it unset
until a restricted QA runtime and isolated store have been reviewed.** Adding
secrets alone does not connect or expose this adapter.

Later Live implementation will need separate `PAYMOB_LIVE_SECRET_KEY`,
`PAYMOB_LIVE_PUBLIC_KEY`, `PAYMOB_LIVE_HMAC_SECRET`, `PAYMOB_LIVE_API_KEY` and a reviewed
Live integration mapping. They are proposed names, not implemented Live support.
Do not activate a Live flag, change existing Stripe secrets or edit shared Paymob
callbacks during this preparation.

### Proposed callbacks — NOT deployed or registered

- Notification: `https://masaarat.ai/api/public/paymob/notification`
- Customer return: `https://masaarat.ai/payments/paymob-return`

These paths currently have **no new handlers**. Do not register/use them yet.
The eventual return page must show only the authenticated user's stored order
state; query parameters, even successful-looking ones, must never fulfill access.

## Actual test evidence

All transport/store credentials were synthetic, and all Paymob HTTP calls were
mocked. There were **zero actual Paymob requests**.

```text
bunx vitest run src/lib/billing/paymob/protocol.test.ts \
  src/lib/billing/paymob/test-provider.test.ts --maxWorkers=2
Test Files  2 passed (2)
Tests       101 passed (101)
```

Existing checkout regression run:

```text
src/lib/billing/paymob/protocol.test.ts                       83 passed
src/lib/billing/__tests__/stripe-commercial-purchases.test.ts 21 passed
src/components/commerce/commerce-ui.test.tsx                  41 passed
src/components/commerce/PaymentMethods.inventory.test.tsx      9 passed
src/lib/commerce/stripe-selection.test.ts                     20 passed
Test Files  5 passed (5)
Tests       174 passed (174)
```

Existing SQL replay run, using disposable databases, not production:

```text
bunx vitest run src/lib/commerce/commerce-db.integration.test.ts \
  src/lib/commerce/cross-rail-coupons.integration.test.ts \
  src/lib/billing/__tests__/commercial-policy-db.test.ts --maxWorkers=2
Test Files  3 passed (3)
Tests       131 passed | 5 skipped (136)
```

The existing SQL tests exercise existing manual/Stripe purchases, ownership,
discounts, replay, access and wallet isolation. They do **not** exercise a Paymob
database adapter. The five pre-existing skips are not counted as passes.
They require native disposable PostgreSQL connections that were not configured:
two commerce concurrency cases, two email-verification/claim races, and one
cross-rail two-session capacity/key race. No production database was used to
replace those missing fixtures.

Final rerun after formatting:

```text
bunx vitest run src/lib/billing/paymob/protocol.test.ts \
  src/lib/billing/paymob/test-provider.test.ts \
  src/lib/__tests__/locale-localization-contract-validators.test.ts --maxWorkers=2
Test Files  3 passed (3)
Tests       105 passed (105)
```

This comprises 101 Paymob offline tests and four existing locale-contract tests.
The latest automatic project build reported `build OK` at 11:33:48 UTC. No manual
build or typecheck was run; the project harness supplies those checks. There was
no browser/payment end-to-end run and no Paymob fixture-SQL fulfillment run.

## Remaining implementation and verification gaps

1. Authenticated canonical Paymob reservation/order preparation, eligibility,
   phone rules, discounts and shared cross-rail capacity/attempt-key locks.
2. Service-only durable intention/event store, transaction uniqueness, source-owned
   entitlement writes and account-deletion/financial-retention handling.
3. Exact replay/collision handling and concurrent callback/grant races in installed
   candidate SQL, not merely pure policy or a mocked store.
4. Real notification handler, authenticated readback/status handler and localized
   return/checkout UI, with default-off review gates and hosted dispatch verification.
5. Native migration creation/application under separate approval, without resubmitting
   pending DDL or editing the journal manually.
6. Secure Test credentials/verified Test integration and owner/merchant IDs.
7. Legitimate isolated Paymob Test intention, hosted card checkout and verified
   callback; timestamps, response field semantics, late/duplicate callbacks and
   merchant identity require real Test evidence. No successful end-to-end payment
   or Paymob database fulfillment is claimed.
8. Packages (fixed term, no assumed automatic renewal), single-curriculum purchases,
   question topups, and supported Kids/child/family selections remain **unsupported
   on Paymob** until items 1–7 are implemented and verified. Their existing rails
   are untouched. Recurring subscription management, refunds/void/capture operations,
   saved-card payments, Fawry and Paymob wallets are outside this implementation.

No production `roadmap_items` write or `roadmap:log` was performed because this
request forbids database writes. Local `roadmap.md` explicitly retains the open
work instead of claiming completion.
