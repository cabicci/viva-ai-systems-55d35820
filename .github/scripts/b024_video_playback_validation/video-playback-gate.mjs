#!/usr/bin/env node

import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { observeLocalEnforcement } from "./browser-csp.mjs";

import { testLibrary as LIBRARY_ID, testVideo as GUID, lessonId as LESSON_ID, canonicalVideo } from "./test-library.mjs";
const LOCALE = "ar-EG";

function fail(message, details) {
  const suffix = details === undefined ? "" : `\n${JSON.stringify(details, null, 2)}`;
  throw new Error(`${message}${suffix}`);
}

function localOrigin(name, fallback) {
  const value = process.env[name] || fallback;
  const url = new URL(value);
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(url.hostname)) {
    fail(`${name} must use a loopback origin`, { origin: url.origin });
  }
  return url.origin;
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function isBunnyHost(hostname) {
  return (
    hostname === "iframe.mediadelivery.net" ||
    hostname.endsWith(".mediadelivery.net") ||
    hostname.endsWith(".b-cdn.net") ||
    hostname.endsWith(".bunnycdn.com")
  );
}

const repo = resolve(process.env.B023_REPO_ROOT || process.cwd());
const expectedHead = (process.env.B023_EXPECTED_GIT_HEAD || "").trim();
const baseOrigin = localOrigin("B023_BASE_URL", "http://127.0.0.1:4173");
const supabaseOrigin = localOrigin("B023_LOCAL_SUPABASE_ORIGIN", "http://127.0.0.1:54321");
const statePath = resolve(process.env.B023_AUTH_STORAGE_STATE || "");
const fixtureId = (process.env.B023_DISPOSABLE_FIXTURE_ID || "").trim();
if (!/^[a-f0-9]{40}$/i.test(expectedHead)) fail("Exact candidate SHA is required");
if (!statePath || !existsSync(statePath)) fail("Normal-login storage state is required");
if (!fixtureId || /[\r\n]/.test(fixtureId)) fail("Disposable fixture identity is required");
const actualHead = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], {
  encoding: "utf8",
}).trim();
if (actualHead !== expectedHead) fail("Candidate HEAD changed", { actualHead, expectedHead });

const registry = readFileSync(join(repo, "src/lib/bunny-videos.ts"), "utf8");
const expectedEntry = `"${LESSON_ID}": "${canonicalVideo}"`;
if (
  (registry.match(new RegExp(expectedEntry.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || [])
    .length !== 1
) {
  fail("Exact canonical Bunny mapping must occur once");
}

const requireFromRepo = createRequire(join(repo, "package.json"));
const { chromium } = requireFromRepo("playwright");
const gateScriptSha256 = sha256(fileURLToPath(import.meta.url));
const allowedExternalOrigins = new Set();
const blockedExternalOrigins = new Set();
const mediaResponses = [];
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  ignoreDefaultArgs: ["--mute-audio"],
  args: ["--autoplay-policy=no-user-gesture-required"],
});

try {
  const context = await browser.newContext({
    storageState: statePath,
    serviceWorkers: "block",
  });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (
      !["http:", "https:"].includes(url.protocol) ||
      [baseOrigin, supabaseOrigin].includes(url.origin)
    ) {
      return route.continue();
    }
    if (isBunnyHost(url.hostname)) {
      allowedExternalOrigins.add(url.origin);
      return route.continue();
    }
    blockedExternalOrigins.add(url.origin);
    return route.abort("blockedbyclient");
  });
  context.on("response", (response) => {
    const url = new URL(response.url());
    if (!isBunnyHost(url.hostname)) return;
    const contentType = response.headers()["content-type"] || "";
    const resourceType = response.request().resourceType();
    if (resourceType === "media" || /video|mpegurl|mp2t|octet-stream/i.test(contentType)) {
      mediaResponses.push({
        origin: url.origin,
        status: response.status(),
        contentType,
        resourceType,
      });
    }
  });

  const verifyCsp = await observeLocalEnforcement(context, baseOrigin);
  const page = await context.newPage();
  page.setDefaultTimeout(35_000);
  const login = await context.request.get("http://127.0.0.1:4174/login?locale=en");
  const checkMonitoring = (response) => {
    const headers = response.headers();
    if (!response.ok() || !headers["content-security-policy-report-only"]?.includes("report-uri /api/csp-report") ||
        headers["content-security-policy"] !== "frame-ancestors 'self'") fail("Expected frame protection with separate monitoring");
  };
  checkMonitoring(login);
  if (login.headers()["permissions-policy"] !== "camera=(), microphone=(), geolocation=()") {
    fail("Login document did not deny the three device permissions");
  }
  const loginNonce = login.headers()["content-security-policy-report-only"].match(/'nonce-([A-Za-z0-9+/]{24})'/)?.[1];
  const scripts = [...(await login.text()).matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs, body]) => body.trim() && !/type="application\/(?:ld\+)?json"/i.test(attrs));
  if (!loginNonce || !scripts.length || scripts.some(([, attrs]) => !attrs.includes('nonce="' + loginNonce + '"')))
    fail("Inline scripts must match the raw report-only document nonce");
  const routePath = `/learn/intro/${LESSON_ID}?locale=${LOCALE}`;
  const navigation = await page.goto(`${baseOrigin}${routePath}`, {
    waitUntil: "domcontentloaded",
    timeout: 45_000,
  });
  if (!navigation?.ok())
    fail("Authenticated lesson navigation failed", { status: navigation?.status() });
  if (!navigation.headers()["content-security-policy"]) fail("Missing isolated browser enforcement");

  const permissions = await page.evaluate(() =>
    Object.fromEntries(["camera", "microphone", "geolocation"].map(name =>
      [name, document.featurePolicy.allowsFeature(name)])),
  );
  if (Object.values(permissions).some(Boolean)) fail("A device permission is still allowed", permissions);

  const iframe = page.locator('iframe[src^="/api/course-playback?"]');
  await iframe.waitFor({ state: "visible" });
  if ((await iframe.count()) !== 1) fail("Expected one authenticated lesson video iframe");
  const src = new URL(await iframe.getAttribute("src"), baseOrigin);
  if (src.origin !== baseOrigin || src.searchParams.get("area") !== "ai" ||
      src.searchParams.get("lesson") !== LESSON_ID || src.searchParams.get("locale") !== LOCALE) {
    fail("Lesson selected an unexpected playback request");
  }
  await iframe.scrollIntoViewIfNeeded();
  const expectedEmbed = `https://iframe.mediadelivery.net/embed/${LIBRARY_ID}/${GUID}`;
  let frame;
  const frameDeadline = Date.now() + 45_000;
  while (!frame && Date.now() < frameDeadline) {
    frame = page.frames().find((candidate) => candidate.url().startsWith(expectedEmbed));
    if (!frame) await page.waitForTimeout(250);
  }
  if (!frame) fail("Bunny player frame did not attach");
  const destination = new URL(frame.url());
  if (destination.origin + destination.pathname !== expectedEmbed ||
      !destination.searchParams.get("token") ||
      !(Number(destination.searchParams.get("expires")) > Date.now() / 1000)) {
    fail("Expected a current signed embed for the isolated library");
  }
  const video = frame.locator("video").first();
  await video.waitFor({ state: "attached", timeout: 45_000 });
  const before = await video.evaluate((element) => ({
    currentTime: element.currentTime,
    duration: element.duration,
    readyState: element.readyState,
    error: element.error ? { code: element.error.code, message: element.error.message } : null,
  }));
  if (before.error) fail("Video element reported an error before playback", before.error);
  await iframe.hover();
  const playButton = frame.getByRole("button", { name: /^play\b/i }).filter({ visible: true }).first();
  try {
    await playButton.click({ timeout: 30_000 });
    await frame.waitForFunction(
      (start) => {
        const element = document.querySelector("video");
        return Boolean(element && !element.error && !element.paused && element.readyState >= 3 &&
          Number.isFinite(element.duration) && element.duration > 0 &&
          element.currentTime - start >= 1);
      },
      before.currentTime,
      { timeout: 45_000 },
    );
  } catch {
    const state = await video.evaluate((v) => ({
      ready: v.readyState, network: v.networkState, error: v.error?.code, time: v.currentTime,
      paused: v.paused, mediaAssigned: Boolean(v.currentSrc), nativeControls: v.controls,
      controls: [...document.querySelectorAll("button,[role=button],media-play-button")].slice(0,12)
        .map(e => [e.localName, (e.getAttribute("aria-label") || "").replace(/[^a-z -]/gi, "").slice(0,32)]),
    }));
    fail("The isolated player did not advance", { state, blockedOrigins: [...blockedExternalOrigins], mediaResponses });
  }
  const after = await video.evaluate((element) => ({
    currentTime: element.currentTime,
    duration: element.duration,
    readyState: element.readyState,
    paused: element.paused,
    error: element.error ? { code: element.error.code, message: element.error.message } : null,
  }));
  const progressedSeconds = after.currentTime - before.currentTime;
  if (after.error || after.readyState < 3 || after.paused || progressedSeconds < 0.75) {
    fail("Video did not prove playable progress", { before, after, progressedSeconds });
  }
  if (!mediaResponses.some((item) => item.status >= 200 && item.status < 400)) {
    fail("No successful Bunny media response was observed", { mediaResponses });
  }

  // Verify the player controls and actual output on the disposable virtual speaker.
  await video.hover({ force: true });
  if (await video.evaluate(v => v.muted)) {
    await frame.getByRole("button", { name: /unmute/i }).filter({ visible: true }).first().click();
  }
  await video.hover({ force: true });
  const fullscreenButton = frame.getByRole("button", { name: /full[ -]?screen/i }).filter({ visible: true }).first();
  await fullscreenButton.click();
  await frame.waitForFunction(() => Boolean(document.fullscreenElement));
  await page.waitForFunction(() => document.fullscreenElement?.tagName === "IFRAME");
  if (!await video.evaluate(v => !v.muted && v.volume > 0 && !v.paused)) fail("Player is not playing with sound enabled");
  const output = spawnSync("timeout", ["8s", "parec", "--device=masaarat_b024.monitor", "--raw",
    "--format=s16le", "--channels=1", "--rate=16000"], { timeout: 12_000, maxBuffer: 1024 * 1024 });
  if (output.error || output.status !== 124) fail("Could not sample the virtual speaker output");
  let peak = 0;
  for (let offset = 0; offset + 1 < output.stdout.length; offset += 2) {
    peak = Math.max(peak, Math.abs(output.stdout.readInt16LE(offset)));
  }
  if (peak < 32) {
    fail("No audible playback from the Bunny player", { peak });
  }
  await video.hover({ force: true });
  await fullscreenButton.click();
  await page.waitForFunction(() => !document.fullscreenElement);

  // Use the same normal learner session against the disposable database.
  const quiz = await page.goto(`${baseOrigin}/learn/intro/intro-m1-l1-what-is-ai?locale=en`);
  if (!quiz?.headers()["content-security-policy"]) fail("Missing quiz browser enforcement");
  await page.getByRole("button", { name: "I've thought — show options" }).click();
  await page.getByRole("button", { name: "Open ChatGPT or Gemini and ask it something simple from your day." }).click();
  await page.getByText("Your answer is saved in your record.", { exact: true }).waitFor();
  verifyCsp(new URL(routePath, baseOrigin).pathname);
  verifyCsp("/learn/intro/intro-m1-l1-what-is-ai");
  const receipt = {
    contentSecurityPolicy: "report-only",
    isolatedBrowserEnforcement: true,
    inlineAndEvalViolations: 0,
    quizAnswerSaved: true,
    permissions,
    audioOutputPeak: peak,
    fullscreenEnteredAndExited: true,
    gate: "B024_AUTHENTICATED_VIDEO_PLAYBACK",
    result: "PASS",
    candidateGitHead: actualHead,
    gateScriptSha256,
    browserVersion: browser.version(),
    lessonId: LESSON_ID,
    locale: LOCALE,
    bunnyLibraryId: LIBRARY_ID,
    bunnyGuid: GUID,
    routePath,
    embedOrigin: destination.origin,
    before,
    after,
    progressedSeconds,
    interaction: "player button",
    mediaResponses,
    allowedExternalOrigins: [...allowedExternalOrigins].sort(),
    blockedExternalOrigins: [...blockedExternalOrigins].sort(),
    disposableFixtureId: fixtureId,
    totals: { cases: 1 },
  };
  process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
} finally {
  await browser.close();
}
