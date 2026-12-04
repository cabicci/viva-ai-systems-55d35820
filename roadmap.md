# Roadmap

- [ ] Complete full default-off Paymob canonical schema, fulfillment, server routes and UI; test concrete native SQL and reconcile documented naive timestamps through authenticated inquiry. Native rollout uses the project's tool, not an invented approval gate; no publication or real payments.
- [ ] Diagnose PR416 dual-role Kids revalidation extra calls without weakening the assertion; narrowly fix CI build heap settings. Preserve owner-controlled PR/merge and existing payment/lifecycle behavior.
- [x] Continue isolated Paymob preparation using verified Test EGP integrations 2766053/2765991 and merchant 495245; add uninstalled durable Test-ledger candidate, HMAC/readback recording and 11 preview-storage regressions. Final focused run: 375 passed, 5 existing concurrency skips. All seven saved commits preserved; no publication, GitHub merge, activation or production writes. Evidence: docs/billing/paymob-continuation-2026-12-04.md.
- [x] Prepare unconnected Paymob Egypt protocol/Test adapter and four-locale copy; 101 mocked Paymob tests and existing payment regressions pass; findings in docs/billing/paymob-review-2026-12-04.md. No activation, production writes or publication.
- [ ] Complete canonical Paymob reservations, shared discounts, durable event store, atomic source-owned fulfillment and localized checkout/return handlers; native schema application requires separate production-write approval. This preparation is not a complete integration.
- [ ] Verify legitimate isolated Paymob Test checkout/callbacks; Test integration/merchant are owner-verified, but secure Test credentials, a separately verified transaction owner ID and reviewed complete isolated runtime/store are still needed. No real payment is claimed.

- [x] Clarify secure credit/debit card payment in four locales with official Stripe marks across public selections/reviews; 81 focused tests and 32 signed-in desktop/mobile pricing checks passed with manual attribution preserved; no publication or billing changes.

- [x] Apply shared paid coupon customer counts, confirmed-Live eligibility and cross-rail attempt guard; native installed-SQL journeys and concurrent bank/InstaPay vs Live cap/key races pass; evidence in docs/billing/shared-coupon-rail-verification.md. Live remains off.

- [x] Audit manual-transfer and Stripe journeys separately; repair lossy offer-page Stripe selection, verify shared capacity and preserve source attribution/access; publish evidence matrix in docs/billing/payment-rail-verification.md, no activation.
- [ ] Complete hosted real-payment validation per rail and cross-rail concurrency before launch; blocked by owner-controlled transactions, unpublished latest source and bank configuration if bank is required.

- [x] Install guarded Live coded-offer mapping/reservation source, strict invoice proof and neutral public billing copy; actual inventory has zero offers. No publication or activation.
- [x] Operational Live coded offers: authorized immutable admin mapping workflow, explicit once/forever review, Session discount proof and idempotent terminal reservation reconciliation implemented; no customer code or Stripe object created.
- [x] Audit existing Test/manual/admin access: one current admin-referenced Kids grant preserved despite refunded Test history; no current paid Stripe periods; non-destructive transition documented, environment-aware portal lookup preserves Test lock.
- [ ] When a paid code is configured: owner provisions its pre-created Live Coupon/Promotion Code and verifies restricted-key expansion/rounding, signed discounted invoice and hosted concurrency; no code currently exists and none will be invented.

- [x] Audit 28 unique Live mappings with zero amount mismatches, including Kids family prices; adapt signed risk events to permitted payment graph reads; price and Invoice Payment GETs returned 200; public billing Test wording removed in source. Catalogue activation and full Stripe catalogue readback remain separate; absent hypothetical offers are not blockers.

- [x] Verify owner scope correction: direct counts zero for commerce_offers, coupon_definitions and admin_access_coupons; repository audit found no usable static coded offers or prohibited Disputes/Radar reads; focused tests 129 passed, 1 schema-access skip. Future codes are not current launch blockers.

- [x] Complete method-aware hosted dispatch for all four billing routes; published mode 200 Test JSON, Live GET 405 JSON, unsigned checkout/portal POST 403 (trusted-origin/no bearer 401), unsigned webhook POST 400; both domains verified through canonical redirect, no payments.

- [x] Restore published billing mode exact-path Worker dispatch; verified checkout/portal 200 Test JSON and invalid intent 400 on the primary domain and the Lovable domain via its existing 302 canonical redirect; published Pro button selects Test with payment request blocked before reaching the server.

- [x] Add modest four-locale Stripe trust text beside package purchase controls without altering billing behavior; verify existing button/billing tests and automatic build.

- [x] Audit Live fulfillment and add isolated, signature-verified async/risk handlers and focused tests.
- [x] Apply and validate persistent Live risk holds through Lovable migrations, including atomic revocation, direct-write guards, duplicate/collision checks and concurrent renewal ordering.

- [x] Stripe Live phase 1: environment column + DB kill switch (OFF) + guard triggers
- [x] Shared server module for Test/Live separation + separate Live webhook route (Live OFF)
- [x] Tests for separation and mixing rejection
- [x] Live checkout/portal/refund source paths per product with gated hosted dispatch; latest changes remain unpublished.
- [x] Register 28 Live price mappings including Kids family and Academic assistant variants; actual catalogue activation is separate.
- [ ] Register Live webhook URL in Stripe + publish (blocked: owner approval)
- [x] Lock the pesticides academic curriculum behind a per-account password (secret PESTICIDES_COURSE_PASSWORD).
