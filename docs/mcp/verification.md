# MCP branch verification — 10–11 December 2026

## F-drive isolated acceptance update

The same checkout was moved to `F:\Masaarat\Worktrees\masaarat-mcp-20261210` and attached to the coordination chat. No second platform project was created. Main at `d2ac7ce37` was integrated **into the review branch only**. Its 89 existing migration SQL files and journal entries 0–88 were checked unchanged. The MCP SQL is byte-equivalent after newline normalization to the former 0085 file and is now numbered **0089**, with the proper snapshot parent. A subsequent observed main commit `81800a9a5` changes private workbook download behavior; it is outside this tested base. Reconcile current main before an authorized integration, rather than claiming a moving main is already tested.

- **115 passed in 15 files**: the original focused regression command now also includes `isolated-http.test.ts` (15 new acceptance scenarios; main adds one other case). Counts overlap earlier runs.
- The new acceptance uses an actual loopback HTTP listener, the official MCP client, the production MCP handler, the real MCP SQL store and the real student-note SQL. Native identities/session inputs and surrounding learning dependencies are synthetic fixtures. This does **not** verify hosted Supabase sign-in/MFA or provider credentials.
- All **228 operations** appear with full scopes; all nine scope-specific listings are checked. Every exposed operation rejects a missing scope and invalid input, and admin operations reject a non-admin principal. All **48 browser helpers** execute and explicitly report `performed:false`. The 42 internal primitives remain excluded from callable tools.
- An actual note is saved through the normal SQL command after owner approval; before approval the note stays unchanged. Wrong owner, changed input, concurrent reuse and cancellation are rejected. A second account cannot read the note. The PostgreSQL image is written to F and reloaded in a new database instance; both the note and connection persist. Revocation and native session expiry block subsequent calls. The existing furniture calculator executes as well.
- No unexpected outbound `fetch` was attempted. The fixture rejects non-local requests and only bridges the fixed local learning RPC to SQL. HTTP listeners stop after the tests. It does not launch an internet/mobile endpoint.
- Frozen dependency installation, TypeScript, focused ESLint and production build passed on F. ESLint initially reported CRLF formatting in the renamed-migration test; formatting was corrected and lint passed. Build warnings remain as described below.
- Direct filesystem-backed PostgreSQL initialization failed on this exFAT drive. The portable test instead runs PostgreSQL in memory, saves its real data image under `.unified-test-cache/mcp-acceptance`, and tests reopening that image. It does not use a hosted database or change the drive format.

Repeat using `scripts/mcp/test-isolated.ps1`. Logs in this checkout: `mcp-isolated-http.log`, `mcp-f-drive-regression.log`, `mcp-f-drive-build.log`, `mcp-f-drive-tsc.log`, `mcp-f-drive-lint.log`. This remains representative business-operation acceptance plus complete scope/input coverage, **not 180 successful end-to-end business operations**. Payment, mail, AI-provider, full native app dispatch and real account sign-in acceptance remain unperformed. No main merge, publication, hosted migration, production setting or data change occurred.

## Earlier evidence (historical migration number 0085)

Initial review base: `89a02320507761d7f74b69071b9ed0552520da2b`. Reused prerequisite commits: `6565e73d`, `5187b0c0`. During handoff, main advanced to `3fd37774785001688e1817e6ddcd45fe6161bbd3` with the identical 0083/0084 SQL and snapshots. That change was incorporated into this review branch; its journal conflict was resolved by proving entries 0–84 identical and retaining entry 85 exactly once. The executable application and tested migration contents did not change. No MCP change went into main. This report describes local branch evidence, not a live deployment.

| Check | Observed result |
|---|---|
| Focused MCP + native learning/intake/support/SEO regression run | **99 passed across 14 files** |
| Final MCP-specific recheck, including whole-AI course progress | **43 passed across 7 files** (overlaps the combined run; do not add the counts) |
| Actual 0085 SQL in isolated PostgreSQL/PGlite | Private ACLs, one-time ownership/consume, revocation, session/lifecycle checks, rate limits and account-deletion cascade passed |
| Official MCP v2 HTTP client | Negotiation, scoped tool listing, operation call and revoked connection rejection passed |
| Native framework serializer | GET/POST, concurrent account isolation, multipart upload and off-origin rejection passed |
| Production build | Passed, including existing assistant integration and contextual visual asset verification |
| Actual production Worker running **locally** | Disabled MCP endpoint returned 404; native GET decoding returned no identity for anonymous input; native validator and POST authentication denied invalid/anonymous calls |
| TypeScript | `tsc --noEmit` passed |
| Focused ESLint | MCP modules, consent page and local Worker smoke script passed |
| Dependency advisory check | `bun audit`: no vulnerabilities found across 659 packages |
| Inventory | All 270 original IDs classified; 180 direct operations, 48 browser helpers, 42 internal-only entries; no automatic exposure or generic RPC executor |

The focused command was:

```text
bun run test:run -- src/lib/mcp src/lib/learning/native-completion-db.test.ts src/lib/learning/native-completion.server.test.ts src/lib/learning/native-completion.client.test.tsx src/lib/learning/native-completion-content.test.ts src/lib/course-system/intake/database.test.ts src/lib/support/__tests__/support-content-boundary.test.ts src/lib/seo/outline.test.ts --maxWorkers=1 --testTimeout=20000
```

The native Worker check is reproducible with `scripts/mcp/check-local-worker.ts`. It accepts no hosted origin and uses the actual compiled native function IDs and application dispatcher, with local-only placeholder configuration and no user credentials. The local Worker was stopped afterwards.

## Findings resolved during verification

- Native TanStack serialization requires a request-local Start context when initiated outside the router. The adapter now supplies only an isolated serialization context and re-enters the genuine application dispatcher for all business/authentication middleware. The compiled local Worker check verifies that validation/authentication remain active.
- Kids progress uses its actual `recorded_at` column and explicit owned-profile lookup; it does not query a nonexistent parent column on the progress table. AI progress is filtered to the selected canonical path.
- Consent responses are retired if the account generation changes; other accounts cannot inspect or approve a prepared operation, and revoked connections cannot approve it.
- Binary uploads keep exact input binding but show a compact review preview instead of megabytes of base64.
- The first expanded regression run failed the intake fixture's checked SQL anchor because that fixture normalized earlier migrations to LF but read 0082/0083 with Windows CRLF. The fixture now normalizes these consistently; the migration SQL and its authorization logic were not weakened. All 20 intake tests then passed, and the final combined run passed all 99 tests.

## Limits and release implications

- No merge, hosted migration, secret provisioning, deployment, Lovable mutation, payment, model call, email dispatch, index rebuild or production data change occurred.
- The 43 MCP tests exercise the transport, authorization, mapping and representative native contracts; they are **not** 180 authenticated end-to-end executions against production data. The owner's normal login/MFA connection and permitted hosted acceptance checks remain release prerequisites.
- Build warnings remain for the repository's deprecated `inputValidator` usage, test files within route discovery, library directives/annotations, large chunks, an unrecognized bundler `platform` option and Nitro overriding Wrangler's entry. The production build and local Worker smoke succeeded despite these warnings. This is not a claim that the entire existing repository test suite or a remote CI run is green.
- The reused prerequisite branch includes additive student read/completion changes. Its rollout and disabled legacy completion trigger are documented separately; merging this branch is broader than enabling an MCP switch alone. Review those commits along with the MCP commit.
- Normal native billing/access/consent rules remain authoritative. Provider events, bank-receipt confirmation and automatic jobs are not replaced by a generic admin or service-role command. Browser helpers explicitly return `performed:false`.
- Current main was fetched and compared; Lovable synchronization and live publication were deliberately not attempted. Before publication, verify their exact main commit and actual hosted warnings as specified in [README.md](README.md).
