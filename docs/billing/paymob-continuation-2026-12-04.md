# Paymob continuation — 2026-12-04

## Result: additional isolated preparation; not a completed integration

No public Paymob checkout, runtime route, production schema, provider configuration,
payment method setting, access/entitlement, contact field or secret was changed.
No publication, deployment, GitHub merge/protection change, provider payment call,
charge, refund, settlement, invitation or production database write occurred.

This continues commit `98b3c85c669dafe26276e8051e93e3aee99a016c`; it does not duplicate
that protocol implementation. It adds a durable **offline Test ledger candidate**,
not canonical reservation creation or fulfillment. Existing Stripe/manual payment
and access authorities remain unchanged. Paid evidence in the candidate explicitly
returns `fulfilled: false` and cannot confer access or credits.

## Verified facts and limits

- Owner-verified Test EGP online VPC integrations: **2766053**, **2765991**.
  The test-only adapter now requires one of these explicit configured IDs, not an
  invented integration or a Live ID. Neither is selected for customers or altered.
- Owner-verified merchant: **495245**. It is not assumed to be the signed callback
  `owner` identity; that separate identity is still unverified.
- Owner-reported notice: account verified; Paymob will contact the owner to finalize
  the contract. **Live acquiring/settlement readiness is not established** by this
  notice or by the existence of public/secret/HMAC keys.
- Live IDs 4564356 / 2783594 / SUBSCRIPTION 4866444 remain excluded from Test QA;
  recurring/subscription products, Fawry, Paymob wallets, saved cards and capture/
  refund/void management remain unsupported, not inferred from dashboard entries.
- Official Intention and HMAC documents were fetched again successfully (HTTP 200)
  from the URLs in the original report. No authenticated Paymob endpoint was called.

## New implementation, offline only

1. `scripts/paymob/test-ledger-candidate.sql` is an uninstalled SQL candidate, **not
   a migration** and not registered in the Drizzle journal. Tests execute the exact
   source in disposable PGlite with pre-existing commercial-policy SQL. The candidate
   has no reserve/create-order API: tests seed synthetic immutable reservations.
2. Durable creation stage (`new → creating → bound/ambiguous`) plus body fingerprint
   and immutable beneficiary/amount/currency/integration/merchant/owner/reference.
   A new adapter instance cannot make a second intention after an uncertain attempt.
   Reconciliation may bind verified IDs to an ambiguous claim; it cannot reset it.
3. Service-only ledger command uses the existing commerce user lock before its row
   lock. Anonymous/authenticated roles have no table write or function execution
   privileges. The candidate does not add ordinary-user policies or an admin client.
4. Raw HMAC authentication precedes any store lookup/provider inquiry. The configured
   Test integration and separately configured owner are checked, then immutable
   reservation identity and authenticated merchant/payment readback are compared.
5. Durable normalized evidence fingerprints, replay conflicts and globally unique
   provider order/intention/transaction binding. No raw callback, card fragment,
   billing data, client secret, checkout URL or HMAC credential enters these tables.
6. Paid evidence resists late failure; refunded/voided evidence holds only its own
   order; held/canceled evidence cannot be restored by an ordinary later success.
   Conflicting successes hold rather than grant again. **No entitlement, wallet,
   subscription or coupon consumption write is implemented here.**
7. Eleven tests exercise the actual saved generated preview-auth storage module:
   SSR, first-party fallback, throwing storage getter/read, read-only quota probe,
   blocked third-party storage, broker set/remove, logout tombstone, silent fallback/
   retry, trusted outgoing origins and forged incoming replies. Generated code stays
   byte-for-byte unchanged.

## Actual verification

Final run (11:43:37 UTC, 102.38 seconds):

```text
bunx vitest run src/lib/billing/paymob \
  src/lib/__tests__/preview-auth-storage-regression.test.ts \
  src/lib/__tests__/locale-localization-contract-validators.test.ts \
  src/lib/billing/__tests__/stripe-commercial-purchases.test.ts \
  src/components/commerce/commerce-ui.test.tsx \
  src/components/commerce/PaymentMethods.inventory.test.tsx \
  src/lib/commerce/stripe-selection.test.ts \
  src/lib/commerce/commerce-db.integration.test.ts \
  src/lib/commerce/cross-rail-coupons.integration.test.ts \
  src/lib/billing/__tests__/commercial-policy-db.test.ts \
  --maxWorkers=1 --hookTimeout=30000

Test Files  12 passed (12)
Tests       375 passed | 5 skipped (380)
```

Breakdown: 138 Paymob checks (83 protocol, 25 provider-adapter, 30 candidate-ledger),
11 preview-storage checks, 4 locale-contract checks, 91 existing checkout/UI
regressions and 131 existing database regressions. The five pre-existing skips
require native multi-session disposable PostgreSQL fixtures: commerce concurrency,
email claim/verification races and cross-rail coupon capacity/key races. They are
**not passes**. Paymob candidate claims/replay tests use a single PGlite connection;
no native multi-session Paymob lock race is claimed.

All Paymob HTTP responses, tokens, billing inputs and callback signatures are
synthetic/mocked. SQL executes in disposable databases, not production. Existing
Stripe negative-case diagnostic messages are expected fail-closed test output.

Earlier failures are retained here rather than hidden:
- First candidate run: 7 failures. Expected negative SQL assertions aborted their
  surrounding fixture transaction; the fixture now uses savepoints and resets its
  service flag. One fixture assertion expected the wrong existing error spelling.
  These were test-fixture corrections, not changes to existing payment behavior.
- First parallel existing-regression run: 221 passed, 1 failed, 5 skipped. The first
  commercial-policy setup hook exceeded its existing ten-second timeout. The final
  serial run with a 30-second hook budget passed all 19 tests in that file, without
  modifying its source or relaxing assertions.

Automatic preview build log reported `build OK` after the source edits. The platform
prohibits manually running this project's builds/typechecks; no standalone
typecheck was run and no independent typecheck result is claimed. The owner's
GitHub `verify` check remains a required PR/merge gate, not bypassed here.

## Saved work and Git ownership

All seven commits after the owner-supplied main `da93d00af20977809535a34b46ec9a5fc88da955`
remain ancestors of this work, with their files preserved:

```text
d7fbb158  generated previewAuthStorage safe-localStorage guard/types
30b1f6d3  Lovable dependency 2.28.0/lock update
e34b3e70  contact phone
b1cdf867  registered address
39a60036  grouped company details
8f1f526d  commercial registration number
965a8d6a  tax number
98b3c85c  first isolated Paymob preparation
```

`git diff 965a8d6a -- src/routes/contact.tsx src/locales
src/integrations/supabase/previewAuthStorage.ts src/integrations/supabase/types.ts
package.json bun.lock` returned no changes. No force-push, branch switch, merge,
repository protection change or direct GitHub API write was performed.

The local checkout branch is `main`. The owner's verified saved GitHub branch is
`lovable-sync-1796377741` (7 ahead/0 behind at 965a8d6a when inspected by the owner).
Local tracking refs are not trusted proof of current remote sync: this environment
does not expose Lovable's Git sync status, and the eventual saved remote branch of
the new commit is **not verified here**. The owner retains PR/review/merge control.

## Secure setup, without chat values

Names-only inspection still lists 45 existing secrets and **zero Paymob secrets**;
the available connection is Twilio, not Paymob. No secret value was retrieved.
The available secret tool stores already-known values but does not offer the
third-party secure-entry form, so use **Project Settings → Secrets** for:

- `PAYMOB_TEST_SECRET_KEY` — Test Intention authorization key.
- `PAYMOB_TEST_PUBLIC_KEY` — Test Unified Checkout public key, server-configured.
- `PAYMOB_TEST_HMAC_SECRET` — processed transaction callback authentication.
- `PAYMOB_TEST_API_KEY` — Test transaction-inquiry token authentication credential.

Non-secret server configuration also required before a reviewed restricted QA run:
`PAYMOB_TEST_INTEGRATION_ID=2766053` or `2765991`, plus separately verified
`PAYMOB_TEST_OWNER_ID`. Do not infer owner from merchant 495245. The adapter binds
merchant 495245 explicitly. `PAYMOB_TEST_QA_ENABLED` defaults off: **leave it unset**
until the complete isolated QA runtime/store is reviewed. Secrets alone cannot
enable public checkout. No Test credential or setting was installed in this turn.

Separate future Live names remain proposed, not implemented:
`PAYMOB_LIVE_SECRET_KEY`, `PAYMOB_LIVE_PUBLIC_KEY`, `PAYMOB_LIVE_HMAC_SECRET`,
`PAYMOB_LIVE_API_KEY`. Do not replace any existing Stripe secret/configuration.

Proposed per-intention callbacks remain **unimplemented, unregistered, unpublished**:
- `https://masaarat.ai/api/public/paymob/notification`
- `https://masaarat.ai/payments/paymob-return`

Do not change the default/shared `post_pay` callbacks on existing Paymob
integrations, including integrations used by unrelated sites.

## Still incomplete — not merely blocked by secrets

- Authenticated canonical catalog/eligibility reservation creation for packages,
  single curricula, topups and supported Kids/child/family purchases.
- Participation in the **existing** shared coupon capacity, attempt-key, identity
  and discount locks; no separate Paymob coupon counter or client quote is allowed.
- Atomic source-owned grants/credits and access reads, hold guards, lifecycle and
  financial retention. The offline evidence ledger intentionally does none of this.
- Default-off authenticated checkout/status, callback handlers, localized return
  page and exact hosted dispatch. Four-locale preparation exists but is not wired.
- A separately reviewed native project migration rollout, inspecting pending
  journal entries first. Do not apply this candidate manually, edit old migrations
  or submit duplicate DDL. No migration was created/submitted in this turn.
- Secure Test credentials/owner ID, legitimate isolated hosted Test checkout,
  real HMAC callback/readback, timestamp/response semantics and multi-session races.
  Current official examples contain naive timestamps; the verifier still fails
  closed rather than guessing their timezone.

All requested purchase types remain **unsupported on Paymob** until those items
are implemented and verified. Existing supported payment rails remain available
according to their unchanged settings. No full end-to-end payment success or
launch readiness is claimed. No production roadmap entry was written because the
owner forbids production database writes; local roadmap entries retain the gaps.

## Files changed in this continuation

- `AGENTS.md`
- `roadmap.md`
- `docs/billing/paymob-review-2026-12-04.md`
- `docs/billing/paymob-continuation-2026-12-04.md`
- `scripts/paymob/test-ledger-candidate.sql`
- `src/lib/billing/paymob/protocol.ts`
- `src/lib/billing/paymob/test-provider.server.ts`
- `src/lib/billing/paymob/test-provider.test.ts`
- `src/lib/billing/paymob/candidate-ledger.server.ts`
- `src/lib/billing/paymob/candidate-ledger.test.ts`
- `src/lib/__tests__/preview-auth-storage-regression.test.ts`