import { Buffer } from "node:buffer";
import { describe, expect, it } from "vitest";
import { requirePublicBackend, publicBuildSettings } from "../../scripts/vite-public-backend";

const url = "http://127.0.0.1:54321";
const key = "sb_publishable_lab_fixture_no_backend";
const pair = { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key };
const server = { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key };
const other = { VITE_SUPABASE_URL: "https://sandbox.invalid", VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_other" };
const legacy = (role: string) => "mock." + Buffer.from(JSON.stringify({ role })).toString("base64url") + ".test";

describe("public build settings", () => {
  it.each([{}, server, { CI: "true" }, { NODE_ENV: "production" }, { NODE_ENV: "development" }])(
    "rejects missing browser settings without using server credentials %#",
    (env) => {
      expect(() => requirePublicBackend(env)).toThrow(/together/);
      expect(() => publicBuildSettings("test", env, { ...env, ...server }, () => server)).toThrow(/together/);
    },
  );

  it.each([
    { VITE_SUPABASE_URL: url },
    { VITE_SUPABASE_PUBLISHABLE_KEY: key },
    { ...pair, VITE_SUPABASE_URL: " " },
    { ...pair, VITE_SUPABASE_PUBLISHABLE_KEY: "" },
  ])("never completes an incomplete pair from another source %#", (partial) => {
    expect(() => publicBuildSettings("dev", partial, other)).toThrow(/together/);
    expect(() => publicBuildSettings("dev", {}, partial, () => partial)).toThrow(/together/);
  });

  it("accepts either complete source without mixing them", () => {
    expect(publicBuildSettings("test", pair, pair, () => other)).toMatchObject({ url, key });
    expect(requirePublicBackend(pair)).toEqual({ url, key });
    expect(requirePublicBackend(other)).toEqual({ url: other.VITE_SUPABASE_URL, key: other.VITE_SUPABASE_PUBLISHABLE_KEY });
  });

  it.each(["http://localhost:54321", "http://[::1]:54321"])("supports local builds on %s", (origin) => {
    expect(requirePublicBackend({ ...pair, VITE_SUPABASE_URL: origin + "/" })).toEqual({ url: origin, key });
  });

  it("normalizes an HTTPS origin and retains signing when opt-out is requested", () => {
    const remote = { ...other, VITE_SUPABASE_URL: other.VITE_SUPABASE_URL + "/" };
    expect(publicBuildSettings("test", remote, { ...remote, VITE_SIGNED_COURSE_PLAYBACK: "false" }))
      .toMatchObject({ url: other.VITE_SUPABASE_URL, key: other.VITE_SUPABASE_PUBLISHABLE_KEY, signedPlayback: true });
  });

  it.each(["1", "TRUE", "false"])("requires exact local opt-in, not %s", (value) => {
    expect(publicBuildSettings("test", pair, { ...pair, VITE_SIGNED_COURSE_PLAYBACK: value }).signedPlayback)
      .toBe(false);
  });

  it("rejects references before substituting public values", () => {
    const variable = "${SERVER_FIXTURE}";
    expect(() => publicBuildSettings("test", {}, pair, () => ({ ...pair, VITE_SUPABASE_URL: variable })))
      .toThrow(/^Invalid VITE_SUPABASE_URL\.$/);
    expect(() => publicBuildSettings("test", {}, pair, () => ({ ...pair, VITE_SUPABASE_PUBLISHABLE_KEY: variable })))
      .toThrow(/^Expected a public Supabase key\.$/);
  });

  it("accepts the local disposable anon format", () => {
    const anon = legacy("anon");
    expect(requirePublicBackend({ ...pair, VITE_SUPABASE_PUBLISHABLE_KEY: anon })).toEqual({ url, key: anon });
  });

  it.each(["http://remote.invalid", "https://x:y@site.invalid", "https://site.invalid/path", "https://site.invalid?x", "https://site.invalid#t", key])(
    "rejects invalid origins without echoing them %#",
    (bad) => expect(() => requirePublicBackend({ ...pair, VITE_SUPABASE_URL: bad })).toThrow(/^Invalid VITE_SUPABASE_URL\.$|^Expected an HTTPS Supabase origin or a local HTTP origin\.$/),
  );

  it.each(["sb_secret_fixture", legacy("service_role"), "bad.not-json.test", url])("rejects non-public formats %#", (bad) => {
    expect(() => requirePublicBackend({ ...pair, VITE_SUPABASE_PUBLISHABLE_KEY: bad })).toThrow(/^Expected a public Supabase key\.$/);
  });
});

describe("settings across builds", () => {
  it("does not keep the previous mode's backend or signed-playback opt-in", () => {
    const inherited: Record<string, string> = {};
    const first = { ...pair, VITE_SIGNED_COURSE_PLAYBACK: "true", SERVER_FIXTURE: "ok" };
    const result = publicBuildSettings("one", inherited, first, () => first);
    expect(result.signedPlayback).toBe(true);
    Object.assign(inherited, result.server);
    expect(inherited).toEqual({ SERVER_FIXTURE: "ok" });
    expect(() => publicBuildSettings("two", inherited, inherited, () => ({}))).toThrow(/together/);
    const next = publicBuildSettings("two", inherited, pair, () => pair);
    expect(next.signedPlayback).toBe(false);
    expect(publicBuildSettings("three", inherited, other, () => other).signedPlayback).toBe(true);
  });

  it.each([".env", ".env.local", ".env.test", ".env.test.local"])("reads a complete pair from %s", (file) => {
    const read = (name: string) => name === file ? pair : {};
    expect(publicBuildSettings("test", {}, pair, read)).toMatchObject({ url, key });
  });

  it("rejects a split pair even after Vite has merged files", () => {
    const read = (name: string) => name === ".env.test.local" ? { VITE_SUPABASE_URL: url } : pair;
    expect(() => publicBuildSettings("test", {}, pair, read)).toThrow(/together/);
  });

  it("rejects a rewritten pair", () => {
    expect(() => publicBuildSettings("test", {}, other, () => pair)).toThrow(/Ambiguous/);
  });

  it("keeps signing enabled when normalization alone reveals a loopback", () => {
    const spaced = { ...pair, VITE_SUPABASE_URL: " " + url + "/ " };
    expect(publicBuildSettings("test", spaced, spaced)).toMatchObject({ url, key, signedPlayback: true });
  });
});

describe("public build fallback", () => {
  const empty = () => ({});
  it.each(["production", "development"])("uses a complete pair only when absent in %s", (mode) => {
    const settings = publicBuildSettings(mode, {}, {}, empty, other);
    expect(settings).toEqual({ url: other.VITE_SUPABASE_URL, key: other.VITE_SUPABASE_PUBLISHABLE_KEY,
      signedPlayback: true, server: {} });
    expect(publicBuildSettings(mode, pair, pair, empty, other).url).toBe(url);
    expect(publicBuildSettings(mode, {}, pair, () => pair, other).key).toBe(key);
    expect(() => publicBuildSettings(mode, {}, {}, empty)).toThrow(/Both absent/);
  });

  it.each([
    [{ VITE_SUPABASE_URL: url }, "Missing VITE_SUPABASE_PUBLISHABLE_KEY"],
    [{ VITE_SUPABASE_PUBLISHABLE_KEY: key }, "Missing VITE_SUPABASE_URL"],
    [{ ...pair, VITE_SUPABASE_URL: " " }, "Empty VITE_SUPABASE_URL"],
    [{ ...pair, VITE_SUPABASE_PUBLISHABLE_KEY: "" }, "Empty VITE_SUPABASE_PUBLISHABLE_KEY"],
  ] as const)("rejects partial settings %#", (partial, reason) => {
    expect(() => publicBuildSettings("production", partial, pair, () => pair, other)).toThrow(reason);
    expect(() => publicBuildSettings("development", {}, pair, () => partial, other)).toThrow(reason);
  });

  it("rejects a conflicting server, a mixed source, and implicit fallback in tests and GitHub", () => {
    expect(() => publicBuildSettings("production", server, {}, empty, other)).toThrow(/Server origin/);
    expect(() => publicBuildSettings("development", {}, server, empty, other)).toThrow(/Server origin/);
    expect(() => publicBuildSettings("production", {}, pair, empty, other)).toThrow(/Both absent/);
    expect(() => publicBuildSettings("test", {}, {}, empty, other)).toThrow(/Both absent/);
    expect(() => publicBuildSettings("production", { GITHUB_ACTIONS: "true" }, {}, empty, other)).toThrow(/Both absent/);
    expect(() => publicBuildSettings("production", {}, {}, empty, { ...other, VITE_SUPABASE_PUBLISHABLE_KEY: "invalid" }))
      .toThrow(/public Supabase key/);
  });
});
