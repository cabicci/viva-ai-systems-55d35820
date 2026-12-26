// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as liveWorker from "../../../supabase/functions/_shared/account-lifecycle-live-worker";
import * as stripeEnvironment from "../../../supabase/functions/_shared/stripe-environment";
import * as handlers from "../../../supabase/functions/account-deletion-job/handler";

// Execute the actual authored entrypoint. Only npm/Deno host bindings are
// replaced; auth, body parsing, switches, batch dispatch and handlers are real.
const entrypoint = ts.transpileModule(
  readFileSync("supabase/functions/account-deletion-job/index.ts", "utf8"),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  },
).outputText;
const first = "11111111-1111-4111-8111-111111111111",
  second = "22222222-2222-4222-8222-222222222222";
const secret = "s".repeat(32);
let endpoint: (request: Request) => Promise<Response>;
let environment: Record<string, string>;
const rpc =
  vi.fn<
    (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>
  >();
const createClient = vi.fn(() => ({ rpc }));
const call = (body: unknown) =>
  endpoint(
    new Request("https://isolated.test/account-deletion-job", {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
beforeEach(() => {
  rpc.mockReset();
  createClient.mockClear();
  environment = {
    ACCOUNT_DELETION_JOB_SECRET: secret,
    SUPABASE_URL: "https://isolated.test",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-key",
    STRIPE_BILLING_MODE: "live",
    STRIPE_LIVE_SECRET_KEY: "sk_live_synthetic_only",
    ACCOUNT_DELETION_ENABLED: "false",
    ACCOUNT_FINANCIAL_PURGE_ENABLED: "true",
  };
  new Function("require", "Deno", "exports", entrypoint)(
    (name: string) => {
      if (name.startsWith("npm:")) return { createClient };
      if (name.endsWith("account-lifecycle-live-worker.ts")) return liveWorker;
      if (name.endsWith("stripe-environment.ts")) return stripeEnvironment;
      if (name.endsWith("handler.ts")) return handlers;
      throw new Error("Unexpected entrypoint import: " + name);
    },
    {
      env: { get: (name: string) => environment[name] },
      serve: (fn: typeof endpoint) => {
        endpoint = fn;
      },
    },
    {},
  );
});
it("keeps the Edge entrypoint's local modules within the Lovable function bundle", () => {
  const root = resolve("supabase/functions");
  const remaining = [resolve(root, "account-deletion-job/index.ts")];
  const checked = new Set<string>();
  for (const path of remaining) {
    if (checked.has(path)) continue;
    checked.add(path);
    const imports = ts.preProcessFile(readFileSync(path, "utf8"), true, true).importedFiles;
    for (const { fileName } of imports) {
      if (!fileName.startsWith(".")) continue;
      const target = resolve(dirname(path), fileName);
      const location = relative(root, target);
      expect(
        isAbsolute(location) || location === ".." || location.startsWith(".." + sep),
        fileName,
      ).toBe(false);
      remaining.push(target);
    }
  }
});
describe("protected account lifecycle batch entrypoint", () => {
  it.each([undefined, "", " ", "test", "invalid"])(
    "refuses %s mode even with both credentials",
    async (mode) => {
      environment.STRIPE_SECRET_KEY = "sk_test_synthetic_only";
      if (mode === undefined) delete environment.STRIPE_BILLING_MODE;
      else environment.STRIPE_BILLING_MODE = mode;
      expect((await call({ action: "run_batch" })).status).toBe(503);
      expect(createClient).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, "sk_test_synthetic_only"])(
    "refuses a missing or incorrect Live key",
    async (key) => {
      if (key === undefined) delete environment.STRIPE_LIVE_SECRET_KEY;
      else environment.STRIPE_LIVE_SECRET_KEY = key;
      expect((await call({ action: "purge_financial", user_id: first })).status).toBe(503);
      expect(createClient).not.toHaveBeenCalled();
      expect(rpc).not.toHaveBeenCalled();
    },
  );
  it("runs only deletion candidates when finance is paused", async () => {
    environment.ACCOUNT_DELETION_ENABLED = "true";
    environment.ACCOUNT_FINANCIAL_PURGE_ENABLED = "false";
    rpc.mockResolvedValue({ data: [], error: null });
    expect((await call({ action: "run_batch" })).status).toBe(200);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("lc09_deletion_candidates", { p_limit: 2 });
    expect(createClient).toHaveBeenCalledWith(
      environment.SUPABASE_URL,
      environment.SUPABASE_SERVICE_ROLE_KEY,
      expect.objectContaining({ global: { headers: { "x-masaarat-stripe-environment": "live" } } }),
    );
  });
  it("runs due finance while general account deletion is paused, without fetching deletion candidates", async () => {
    rpc.mockImplementation(async (name) => ({
      data: name === "lc09_financial_purge_candidates" ? [] : null,
      error: null,
    }));
    expect(await (await call({ action: "run_batch" })).json()).toEqual({
      completed: 0,
      deferred: 0,
    });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("lc09_financial_purge_candidates", { p_limit: 2 });
  });
  it("continues another due account after a failed claim and returns only counts", async () => {
    rpc.mockImplementation(async (name, args) => {
      if (name === "lc09_financial_purge_candidates") return { data: [first, second], error: null };
      if (name === "lc09_claim_live_financial_purge" && args?.p_user_id === first)
        return { data: null, error: "synthetic busy" };
      return { data: { stage: "financial_purged" }, error: null };
    });
    const response = await call({ action: "run_batch" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ completed: 1, deferred: 1 });
    expect(rpc).toHaveBeenCalledWith("lc09_claim_live_financial_purge", { p_user_id: second });
  });
  it("rejects unknown actions and unprotected callers without reaching the database", async () => {
    expect((await call({ action: "erase_everything" })).status).toBe(400);
    expect(
      (
        await endpoint(
          new Request("https://isolated.test", {
            method: "POST",
            headers: { Authorization: "Bearer browser-jwt" },
          }),
        )
      ).status,
    ).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("keeps the two switches independent and does no operation when both are disabled", async () => {
    environment.ACCOUNT_FINANCIAL_PURGE_ENABLED = "false";
    expect(await (await call({ action: "run_batch" })).json()).toEqual({ enabled: false });
    environment.ACCOUNT_DELETION_ENABLED = "true";
    expect(await (await call({ action: "purge_financial", user_id: first })).json()).toEqual({
      enabled: false,
    });
    expect(rpc).not.toHaveBeenCalled();
  });
});
