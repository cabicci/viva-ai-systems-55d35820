# MCP branch verification — 10–11 December 2026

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
