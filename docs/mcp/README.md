# Masaarat owner MCP — review branch

This implements the owner's authorized platform connection, separately from the student learning assistant. The canonical repository and database remain authoritative. No separate platform, content copy, replacement billing engine or student impersonation is introduced.

Branch: `feat/masaarat-mcp-20261210`. Base: `89a02320507761d7f74b69071b9ed0552520da2b`.

For the current compatibility review, canonical main at `11d2df37fa7ef3a5d8043e72f242701004b5d0b8` was incorporated **into this review branch only**. Main now owns migrations through 0096. The unshipped MCP migration is **0097**, with unchanged SQL, and its snapshot follows main's 0096. Canonical journal entries 0–96 and all existing migration files remain intact. No MCP work was merged into main.

**Review only: not merged, not published, no hosted migrations or settings applied.** The endpoint defaults to disabled. Enabling it is a separate release decision after review.

## Coverage

The revised owner-oriented inventory retains all 270 original capability IDs. `source-inventory.json` records the source entries; `capabilities.md` lists the explicit bindings. The mapping generator uses an allowlist and verifies named native exports. New exports do not automatically become MCP tools.

Source: the owner's revised `تقرير اختيار وظائف MCP - Masaarat.md`, SHA-256 `2659b6c0c398b28fc85777590b198d4c2a0c0c50e9ef9cc473651905eeaaef1c` (rechecked against the shared file). Its inventory reviewed main `a1b788bb9d81297d809943444248a0e2cc5ea335`; implementation uses the newer integration base above.

| Mode | Count | Actual behavior |
|---|---:|---|
| Existing native server functions | 124 | Original validators, authentication middleware and handlers |
| Existing user-scoped database commands | 29 | Original RPC authorization and ownership checks |
| Custom composition of existing operations | 20 | Explicit, bounded owner reads or delegation to native business operations |
| Existing edge functions | 7 | Original user identity, content access, quotas and grading |
| Browser steps | 48 | Return the existing website destination and `performed:false`; no claim that the action ran |
| Internal/provider primitives | 42 | Documented but not callable: service jobs, provider callbacks and low-level database operations |

There are **180 direct operations**, **48 browser helpers**, and the capability discovery tool. This is not 270 unrestricted executable endpoints. Identity verification, consent, payment-provider interfaces, protected playback and browser-local data retain their native flows. Internal events cannot be fabricated through a tool. The learner/family tools act only within the authenticated account's native rights, not as a different student simply because the account is an administrator.

## Connection and permissions

- Streamable HTTP endpoint: `https://masaarat.ai/api/mcp` after an approved release.
- OAuth protected resource metadata: `/.well-known/oauth-protected-resource/api/mcp`.
- Authorization server metadata: `/.well-known/oauth-authorization-server`.
- Human connection/approval/revocation page: `/mcp/connect` (private, excluded from SEO).
- Preregistered clients with exact redirect URI allowlists; authorization code + S256 PKCE and resource binding. No dynamic registration, implicit flow, password collection or native JWT returned to the MCP client.
- Scopes: `platform:read`, `learning:read/write`, `family:read/write`, `commerce:read/write`, `admin:read/write`. Write scopes do not silently confer read scopes. Grant both if needed.
- Native identity, active Auth session, account lifecycle and current administrative role are rechecked. Administration requires the existing administrator role **and verified MFA**. Grant expiry is at most one hour and never later than the original native session token. There is no refresh-token grant: reconnect when expired.
- Each mutation or model/quota-consuming action first returns a five-minute, account/connection/operation/argument-bound approval URL. The owner reviews it on Masaarat. The client repeats the exact request with `approvalId`; an atomic consume allows one attempt. A changed request needs a new approval.
- Audit records hold operation, client, digest, state and receipt, not raw arguments, native tokens or provider responses. Request input exists privately only for short-lived approval. Binary review content is summarized, with a fingerprint binding the exact original request.
- A transport failure after a write is **unknown**, not a safe retry. Inspect the native record/provider evidence; never infer payment receipt or create a second transaction from a timeout.

## Reuse and boundaries

`native-transport.server.ts` uses the installed TanStack serializer with an isolated serializer-only context and a fixed function manifest ID. It dispatches in process into the regular server entry. The real native request context runs all original middleware and validation. No HTTP self-fetch, arbitrary route, arbitrary RPC, global header mutation, direct `__executeServer` shortcut or service-role replacement is exposed.

The small schema exports in existing function modules expose their existing input definitions; their business handlers are unchanged. Shared commerce, offers, access, RAG and lesson schemas are reused. Per-tool fixed action and verified account fields cannot be overridden by the client. The ordinary billing exact-path handlers remain authoritative.

The existing read/completion work was reused and is now present in main. See [its original release review](../reviews/learner-read-completion-20261210.md). New MCP lesson and record reads explicitly request `readOnly:true`; recording visits is a separate approved operation. Native completion uses the guarded path. Current main's migration 0092 **enforces** the native completion trigger, and 0094 records verified learning days. These rules and the current learner activity/quiz grants are preserved; the older disabled-trigger rollout notes are historical, not current release instructions.

The MCP store is a separate private schema in the **same database**, with service-only narrow store/session-check functions. Native operations continue to use the user's original server-held session. The encrypted session is AES-GCM bound to its individual grant/code; keys stay in deployment secrets. Revocation and one-time approval are durable across workers. Records reference `auth.users` with deletion cascade. Idle cleanup uses the service-only prune function, plus bounded cleanup on requests.

## Local verification

Use the frozen Bun lockfile. Tests use in-memory fixtures, isolated PostgreSQL/PGlite, the official MCP client, native serializer and local mock transports. They do not call a hosted provider or spend model/payment credit.

```text
bun install --frozen-lockfile
bun run test:run -- src/lib/mcp --maxWorkers=1
bun x tsc --noEmit
bun run build
```

To repeat the actual local HTTP/SQL acceptance and the MCP regression suite on Windows:

```powershell
./scripts/mcp/test-isolated.ps1
```

The existing review checkout is now `F:\Masaarat\Worktrees\masaarat-mcp-20261210`; it was moved from C, not cloned into another project. Tests listen only on loopback while running and stop afterwards. The isolated acceptance test uses the production MCP handler and official client over actual HTTP, synthetic native identities/session fixtures, and the real MCP-store and student-note SQL. It blocks non-fixture fetch requests. PostgreSQL runs in memory and saves/reloads its data image beneath `.unified-test-cache/mcp-acceptance` on the same drive, which supports exFAT without mounting a database filesystem there. This is a repeatable automated acceptance environment, not an internet/mobile endpoint or a hosted preview deployment. No real credentials are required.

Additional regression coverage includes the reused completion/learning SQL, intake database and public-support content boundary. Read [verification.md](verification.md) for observed results and limits; a local build is not a hosted authentication/payment acceptance test.

## Release checklist — not executed

1. Review the branch against current protected `main`, including the reused prerequisite commits. Merge only with the owner's authorization. Do not publish from a competing Lovable project.
2. Inspect the hosted migration ledger and native function definitions first. Apply only missing, matching forward migrations under separate release approval. Never replay already installed work. Migration **0097_masaarat_mcp_authorization.sql** adds only the private MCP store and narrow service-only helpers. Preserve main's enforced native completion and access rules. Recheck for newly occupied migration numbers before integration.
3. Provision a fresh 32-byte encryption secret as 64 lowercase hex characters in `MCP_SESSION_KEY`. Set `MCP_ORIGIN=https://masaarat.ai`. Configure `MCP_CLIENTS_JSON` with the **actual client ID and callback URI requested by the chosen MCP client**. Example structure below is illustrative, not an account setup. Keep `MCP_ENABLED` unset/false until checks pass. Reuse existing server Supabase credentials; never put them in client configuration or browser bundles.
4. Schedule service-only `mcp_prune_expired()` through the existing operational scheduler and check retention. Confirm anonymous/authenticated roles cannot read the private schema or invoke store helpers. Verify account/session revocation and deletion.
5. Confirm main/Lovable commit equality, actual build/sync warnings and the distinction between preview and live before recommending publication. A hosted MCP URL must match its configured resource origin; localhost/preview tests must not change production configuration.
6. After explicit publication approval, connect the owner's real client through normal login/MFA. Check one harmless read, scoped tool listing, a deliberately denied operation, approval cancellation, connection revocation and session expiry. Any real write/financial/provider test needs a separately authorized exact operation. No real funds, model call, mail or indexing work was performed for this branch.
7. Enable only after those release checks. Rollback is `MCP_ENABLED=false` and revocation of connections; retain additive schema and native student records. Rotating the encryption key invalidates outstanding encrypted grants; require reconnection. Do not restore an old database or platform snapshot.

Example secret configuration shape (replace with verified values; do not use literal placeholders):

```json
{"owner-client-id":{"name":"Owner's assistant","redirectUris":["http://127.0.0.1:1455/callback"]}}
```

## Protocol references

Implementation uses the current installed MCP SDK v2 (`@modelcontextprotocol/server` and test client `2.5.0`) and protocol 2026-07-28, with SDK legacy negotiation support. References reviewed during implementation: [MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization), [transports](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports), [web-standard server handler](https://ts.sdk.modelcontextprotocol.io/v2/serving/web-standard), [server tools](https://ts.sdk.modelcontextprotocol.io/v2/server/tools), and [Supabase token security](https://supabase.com/docs/guides/auth/oauth-server/token-security).
