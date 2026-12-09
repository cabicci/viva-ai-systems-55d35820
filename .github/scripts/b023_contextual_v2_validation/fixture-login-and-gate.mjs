// DRAFT. Creates and removes one fresh disposable LOCAL auth user; never edits product code.
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  candidate,
  localBuildEnvironment,
  localOrigin,
  requireValue,
  sha256File,
} from "./local-guards.mjs";

const GATE_SHA =
  process.env.B023_GATE_SHA256 ||
  "adc7d2add0d0951a7349300144ce2b4aa7b4ef9a5c3c6c7e1b5cc474932a8c49";
const EXPECTED_CASES = Number(process.env.B023_EXPECTED_GATE_CASES || "16");
const GATE_RECEIPT_NAME = process.env.B023_GATE_RECEIPT_NAME || "browser-network-gate.json";
if (!/^[a-f0-9]{64}$/.test(GATE_SHA)) throw new Error("Gate SHA-256 must be exact lowercase hex");
if (!Number.isInteger(EXPECTED_CASES) || EXPECTED_CASES < 1)
  throw new Error("Expected gate case count must be a positive integer");
if (!/^[a-z0-9][a-z0-9.-]*\.json$/.test(GATE_RECEIPT_NAME))
  throw new Error("Gate receipt name is invalid");
const { repo, head } = candidate();
const localSupabase = localBuildEnvironment();
const base = localOrigin(requireValue("B023_BASE_URL"), "B023_BASE_URL");
if (base === localSupabase) throw new Error("Preview and Supabase must be separate origins");
const serviceKey = requireValue("B023_LOCAL_SERVICE_ROLE_KEY");
const gatePath = resolve(requireValue("B023_FROZEN_GATE_PATH"));
if (sha256File(gatePath) !== GATE_SHA) throw new Error("Frozen browser gate digest mismatch");
const buildReceipt = JSON.parse(readFileSync(requireValue("B023_BUILD_GRAPH_RECEIPT"), "utf8"));
if (
  buildReceipt.result !== "PASS" ||
  buildReceipt.head !== head ||
  buildReceipt.localSupabaseOrigin !== localSupabase
) {
  throw new Error("Successful matching local build/module-graph receipt required");
}
const manifest = join(
  repo,
  "src/lib/lesson-visuals/contextual-v2/runtime/contextualV2BrowserManifest.json",
);
if (sha256File(manifest) !== buildReceipt.browserManifestSha256)
  throw new Error("Built manifest identity changed");
const out = resolve(requireValue("B023_BROWSER_RECEIPTS_DIR"));
const rel = relative(repo, out);
if (!(rel === ".." || rel.startsWith("../") || rel.startsWith("..\\") || isAbsolute(rel))) {
  throw new Error("Receipts and credentials must be outside the checkout");
}
mkdirSync(dirname(out), { recursive: true });
mkdirSync(out); // Exclusive fresh directory: never overwrite an earlier fixture or session.
const statePath = join(out, "local-auth-storage.json");
const playback = gatePath === join(repo, ".github/scripts/b024_video_playback_validation/video-playback-gate.mjs");
const fixtureId = `${playback ? "b024-local-learner" : "b023-local-admin"}-${randomUUID()}`;
let learnerSeeded = false;
const email = `${fixtureId}@example.test`;
const password = `${randomBytes(30).toString("base64url")}aA9!`;
const requireRepo = createRequire(join(repo, "package.json"));
const { chromium } = requireRepo("playwright");
let userId;
let browser;
let gateResult;
let failure;
let cleanupError;
let journeyPage;
const journeyResponses = [];
const loginResponses = [];
const blocked = new Set();
const redact = (value) =>
  typeof value === "string"
    ? value.split(serviceKey).join("[REDACTED]").split(password).join("[REDACTED]")
    : value;

async function localAdminRequest(path, method, payload) {
  const url = new URL(path, localSupabase);
  if (url.origin !== localSupabase) throw new Error("Admin request left local origin");
  const response = await fetch(url, {
    method,
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  if (!response.ok)
    throw new Error(
      `Local fixture operation ${method} ${url.pathname} failed (HTTP ${response.status})`,
    );
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function grantLocalFixtureAccess() {
  if (
    process.env.PGHOST !== "127.0.0.1" ||
    process.env.PGPORT !== "54322" ||
    process.env.PGUSER !== "postgres" ||
    process.env.PGDATABASE !== "postgres"
  ) {
    throw new Error("Exact disposable local PostgreSQL connection required");
  }
  if (playback) {
    // A learner reaches My journey through ordinary login. An administrator
    // must now complete MFA and is routed to the administration dashboard.
    execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-qAt", "-c", `
      BEGIN;
      GRANT SELECT ON public.user_roles TO authenticated;
      UPDATE billing.commerce_control SET access_enabled=true WHERE singleton;
      WITH g AS (INSERT INTO billing.commerce_grants(user_id,package,reason,request_key)
        SELECT '${userId}',p,'Disposable playback fixture','playback-'||gen_random_uuid()
        FROM unnest(ARRAY['pro_plus','technical']) p RETURNING id,user_id,package)
      INSERT INTO billing.commerce_entitlements(user_id,package,grant_id,starts_at,ends_at)
        SELECT user_id,package,id,now()-interval '1 hour',now()+interval '1 day' FROM g;
      COMMIT;`], { encoding: "utf8", env: process.env });
    learnerSeeded = true;
    return;
  }
  const result = execFileSync(
    "psql",
    [
      "-v",
      "ON_ERROR_STOP=1",
      "-qAt",
      "-c",
      `INSERT INTO public.user_roles (user_id, role) VALUES ('${userId}'::uuid, 'admin') RETURNING user_id::text || E'\\t' || role::text;`,
    ],
    { encoding: "utf8", env: process.env },
  ).trim();
  if (result !== `${userId}\tadmin`) throw new Error("Local admin grant readback mismatch");
}

function runFrozenGate(env) {
  return new Promise((resolveGate, reject) => {
    const child = spawn(process.execPath, [gatePath], {
      cwd: repo,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 180_000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (stdout.length > 8_000_000) child.kill();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(deadline);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(deadline);
      // Gate output contains only test diagnostics; additionally redact temporary credentials.
      const safeError = redact(stderr);
      writeFileSync(join(out, "gate.stderr.log"), safeError);
      if (timedOut) return reject(new Error("Frozen browser gate exceeded 180 seconds"));
      if (code !== 0)
        return reject(
          new Error(
            `Frozen browser gate failed (exit ${code}); inspect local sanitized diagnostics`,
          ),
        );
      try {
        const result = JSON.parse(stdout);
        if (
          result.result !== "PASS" ||
          result.candidateGitHead !== head ||
          result.totals?.cases !== EXPECTED_CASES ||
          result.gateScriptSha256 !== GATE_SHA ||
          ("browserManifestSha256" in result &&
            result.browserManifestSha256 !== buildReceipt.browserManifestSha256)
        ) {
          throw new Error("Frozen gate receipt identity/count mismatch");
        }
        writeFileSync(join(out, GATE_RECEIPT_NAME), `${JSON.stringify(result, null, 2)}\n`);
        resolveGate(result);
      } catch (error) {
        reject(error);
      }
    });
  });
}

try {
  const created = await localAdminRequest("/auth/v1/admin/users", "POST", {
    email,
    password,
    email_confirm: true,
    user_metadata: { b023_disposable_fixture: fixtureId },
  });
  userId = created?.id ?? created?.user?.id;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId || "")) {
    throw new Error("Local Auth did not return a fixture user UUID");
  }
  grantLocalFixtureAccess();
  // Match the enabled Technical release in this disposable database only.
  execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-qAt", "-c",
    "UPDATE public.technical_release_control SET enabled=true WHERE singleton;"],
    { encoding: "utf8", env: process.env });
  // Fresh CLI databases lack these historical Data API grants. Match the
  // production grants verified read-only on 2026-10-07, never disable RLS.
  execFileSync("psql", ["-v", "ON_ERROR_STOP=1", "-qAt", "-c",
    "GRANT SELECT,INSERT,UPDATE ON public.lesson_progress,public.user_active_device TO authenticated; GRANT SELECT ON public.user_mission_state,public.build_logs TO authenticated;"],
    { encoding: "utf8", env: process.env });
  const options = { headless: true };
  if (process.env.B023_CHROME_EXECUTABLE)
    options.executablePath = process.env.B023_CHROME_EXECUTABLE;
  else options.channel = process.env.B023_BROWSER_CHANNEL || "chrome";
  browser = await chromium.launch(options);
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (["http:", "https:"].includes(url.protocol) && ![base, localSupabase].includes(url.origin)) {
      blocked.add(url.origin);
      await route.abort("blockedbyclient");
    } else await route.continue();
  });
  const page = await context.newPage();
  journeyPage = page;
  page.on("response", async (response) => {
    const url = new URL(response.url());
    if (url.origin === localSupabase &&
      (url.pathname === "/auth/v1/token" || url.pathname === "/rest/v1/rpc/has_role")) {
      // Status and endpoint only: never persist credentials, response bodies or query strings.
      loginResponses.push({ path: url.pathname, status: response.status() });
    }
    if (url.origin === localSupabase && url.pathname.startsWith("/rest/v1/")) {
      const item = { path: url.pathname, status: response.status() };
      journeyResponses.push(item);
      if (response.status() >= 400) {
        const body = await response.json().catch(() => ({}));
        item.code = body.code;
        item.message = redact(body.message);
      }
    }
  });
  page.setDefaultTimeout(25_000);
  await page.goto(`${base}/login?locale=en`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  // Login inputs exist in SSR HTML before their React handlers are attached.
  // This banner is rendered only after AnalyticsConsentGate's mount effect,
  // so its appearance proves hydration before filling controlled auth fields.
  await page.getByRole("button", { name: "Decline", exact: true }).waitFor({ state: "visible" });
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  const [tokenResponse, adminResponse] = await Promise.all([
    page.waitForResponse((response) => {
      const url = new URL(response.url());
      return (
        url.origin === localSupabase &&
        url.pathname === "/auth/v1/token" &&
        url.searchParams.get("grant_type") === "password"
      );
    }),
    playback ? null : page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.origin === localSupabase && url.pathname === "/rest/v1/rpc/has_role";
    }),
    page.locator('form button[type="submit"]').click(),
  ]);
  if (!tokenResponse.ok() || (await tokenResponse.json()).user?.id !== userId)
    throw new Error("Normal UI login did not authenticate the exact local fixture");
  if (playback) {
    const session = await tokenResponse.json();
    const rpc = async (name, data) => {
      const response = await fetch(new URL("/rest/v1/rpc/" + name, localSupabase), {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
        headers: { apikey: requireValue("SUPABASE_PUBLISHABLE_KEY"),
          Authorization: "Bearer " + session.access_token, "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (!response.ok) throw new Error("Local learner authority check failed: " + name);
      return response.json();
    };
    if ((await rpc("has_role", { _user_id: userId, _role: "admin" })) !== false ||
        (await rpc("get_my_billing_access_tier", {})) !== "pro_plus")
      throw new Error("Expected a non-admin learner with Pro Plus access");
  } else if (!adminResponse.ok() || (await adminResponse.json()) !== true)
    throw new Error("Real browser has_role did not confirm local admin authority");
  await page.waitForURL((url) => url.origin === base && url.pathname === "/my-learning");
  await page.getByRole("heading", { name: "My Masaarat journey", exact: true }).waitFor({ state: "visible" });
  // Capture only the disposable synthetic account. Keep the frozen media gate unchanged.
  await page.getByRole("button", { name: "Decline", exact: true }).click();
  for (const locale of ["en", "ar-EG"]) {
    if (locale !== "en") await page.goto(`${base}/my-learning?locale=${locale}`, { waitUntil: "domcontentloaded" });
    for (const path of ["ai:ai", "technical:furniture"])
      await page.locator(`[data-journey-path="${path}"]`).waitFor({ state: "visible", timeout: 45_000 });
    for (const [name, width, height] of [["desktop", 1365, 900], ["mobile", 390, 844]]) {
      await page.setViewportSize({ width, height });
      if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1))
        throw new Error(`My journey overflows the ${locale} ${name} viewport`);
      await page.screenshot({ path: join(out, `journey-${locale}-${name}.png`), fullPage: true });
    }
  }
  // The lesson hard-navigation verifies the mirrored JWT cookie on the server.
  // A has_role response can arrive before AuthProvider finishes writing it;
  // capture state only once the normal login has established both stores.
  await page.waitForFunction(() =>
    document.cookie.split("; ").some((part) => part.startsWith("masaarat_access_token=")),
  );
  // Capture only state produced by normal UI login; never inject a token or edit storage.
  await context.storageState({ path: statePath });
  await browser.close();
  browser = undefined;
  candidate();
  const childEnv = {
    ...process.env,
    B023_AUTH_STORAGE_STATE: statePath,
    B023_DISPOSABLE_FIXTURE_ID: fixtureId,
  };
  delete childEnv.B023_LOCAL_SERVICE_ROLE_KEY;
  gateResult = await runFrozenGate(childEnv);
} catch (error) {
  failure = error;
  if (journeyPage && !journeyPage.isClosed()) {
    await journeyPage.screenshot({ path: join(out, "journey-failure.png"), fullPage: true }).catch(() => {});
    writeFileSync(join(out, "journey-runtime.json"), JSON.stringify({
      head, responses: journeyResponses,
      mainText: redact(await journeyPage.locator("main").innerText().catch(() => "unavailable")),
    }, null, 2));
  }
} finally {
  if (browser) await browser.close().catch(() => {});
  if (userId) {
    try {
      await localAdminRequest(`/auth/v1/admin/users/${userId}`, "DELETE");
      if (learnerSeeded)
        execFileSync("psql", ["-X", "-v", "ON_ERROR_STOP=1", "-qAt", "-c",
          `DELETE FROM billing.commerce_grants WHERE user_id='${userId}';`],
          { encoding: "utf8", env: process.env });
    } catch (error) {
      cleanupError = error;
    }
  }
  rmSync(statePath, { force: true });
}
const receipt = {
  result: !failure && !cleanupError ? "PASS" : "FAIL",
  head,
  localSupabaseOrigin: localSupabase,
  baseOrigin: base,
  fixtureId,
  authMethod: "normal login form → password token endpoint → stored has_role → My journey",
  authority: playback ? "Verified non-admin learner with disposable Pro Plus and technical grants" :
    "public.user_roles(role=admin) via exact disposable local PostgreSQL fixture insert",
  fixtureDeleted: Boolean(userId) && !cleanupError,
  credentialFileRemoved: true,
  blockedExternalOrigins: [...blocked].sort(),
  loginResponses,
  cases: gateResult?.totals?.cases ?? 0,
  error: redact(failure?.message),
  cleanupError: redact(cleanupError?.message),
};
writeFileSync(join(out, "fixture-and-gate-receipt.json"), `${JSON.stringify(receipt, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
if (failure || cleanupError) process.exitCode = 1;
