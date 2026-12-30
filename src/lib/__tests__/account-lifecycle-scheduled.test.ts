// @vitest-environment node
import { readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as mailHandlers from "../../../supabase/functions/account-welcome-job/handler";
import * as streams from "../../../supabase/functions/account-welcome-job/streams";
import * as enabled from "../../../supabase/functions/_shared/contact-mail-enabled";
import * as immediate from "../../../supabase/functions/_shared/immediate-mail-request";
import * as contact from "../../../supabase/functions/_shared/contact-automation-worker";
import * as contactAdministration from "../../../supabase/functions/_shared/contact-automation-admin-worker";
import * as commerce from "../../../supabase/functions/_shared/commerce-payment-mail-worker";
import * as academic from "../../../supabase/functions/_shared/academic-mail-worker";
import * as technical from "../../../supabase/functions/_shared/technical-mail-worker";
import * as emailAccess from "../../../supabase/functions/_shared/email-access-mail-worker";
const send = vi.fn();

const compiled = ts.transpileModule(
  readFileSync("supabase/functions/account-welcome-job/index.ts", "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText;
const secret = "existing-scheduler-test-only-token";
let endpoint: (request: Request) => Promise<Response>;
let environment: Record<string, string>;
const rpc = vi.fn();
const getUser = vi.fn();
const createClient = vi.fn(() => ({ rpc, auth: { getUser } }));
const readEnv = vi.fn((name: string) => environment[name]);
function expectNoErasure() {
  expect(rpc.mock.calls.some(([name]) => String(name).startsWith("lc09_"))).toBe(false);
  for (const flag of [
    "ACCOUNT_DELETION_ENABLED",
    "ACCOUNT_FINANCIAL_PURGE_ENABLED",
    "STRIPE_SECRET_KEY",
  ]) {
    expect(readEnv).not.toHaveBeenCalledWith(flag);
  }
}
const call = (authorization = `Bearer ${secret}`, body?: string, adminAuthorization?: string) =>
  endpoint(
    new Request("https://isolated.test/account-welcome-job", {
      method: "POST",
      headers: {
        Authorization: authorization,
        ...(adminAuthorization ? { "X-Contact-Admin-Authorization": adminAuthorization } : {}),
      },
      body,
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: [], error: null });
  send.mockResolvedValue({ ok: true, emailId: "synthetic-provider-id" });
  environment = {
    ACCOUNT_WELCOME_JOB_SECRET: secret,
    SUPABASE_URL: "https://isolated.test",
    SUPABASE_SERVICE_ROLE_KEY: "synthetic-existing-service-key",
    STRIPE_SECRET_KEY: "sk_test_synthetic_only",
    ACCOUNT_DELETION_ENABLED: "true",
    ACCOUNT_FINANCIAL_PURGE_ENABLED: "true",
  };
  new Function("require", "Deno", "exports", compiled)(
    (name: string) => {
      if (name.startsWith("npm:")) return { createClient };
      if (name.endsWith("/handler.ts")) return mailHandlers;
      if (name.endsWith("/streams.ts")) return streams;
      if (name.endsWith("/contact-mail-enabled.ts")) return enabled;
      if (name.endsWith("/immediate-mail-request.ts")) return immediate;
      if (name.endsWith("/contact-automation-worker.ts")) return contact;
      if (name.endsWith("/contact-automation-admin-worker.ts")) return contactAdministration;
      if (name.endsWith("/commerce-payment-mail-worker.ts")) return commerce;
      if (name.endsWith("/technical-mail-worker.ts")) return technical;
      if (name.endsWith("/academic-mail-worker.ts")) return academic;
      if (name.endsWith("/email-access-mail-worker.ts")) return emailAccess;
      if (name.endsWith("/resend.ts")) return { sendTransactionalEmail: send };
      if (name.includes("account-lifecycle")) throw new Error("Unexpected lifecycle dependency");
      return {};
    },
    {
      env: { get: readEnv },
      serve: (fn: typeof endpoint) => {
        endpoint = fn;
      },
    },
    {},
  );
});

describe("packaged lifecycle dependency boundary", () => {
  it("keeps every relative shared dependency inside the platform-packaged shared directory", () => {
    const shared = resolve("supabase/functions/_shared") + sep;
    const seen = new Set<string>();
    const inspect = (file: string) => {
      expect(file.startsWith(shared), "Edge packaging excludes sibling function directories").toBe(
        true,
      );
      if (seen.has(file)) return;
      seen.add(file);
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
        const specifier = statement.moduleSpecifier;
        if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith("."))
          continue;
        inspect(resolve(dirname(file), specifier.text));
      }
    };
    inspect(resolve("supabase/functions/_shared/account-lifecycle-live-worker.ts"));
    inspect(resolve("supabase/functions/_shared/account-welcome-worker.ts"));
    inspect(resolve("supabase/functions/_shared/immediate-mail-request.ts"));
    inspect(resolve("supabase/functions/_shared/contact-automation-worker.ts"));
    inspect(resolve("supabase/functions/_shared/contact-automation-admin-worker.ts"));
    inspect(resolve("supabase/functions/_shared/commerce-payment-mail-worker.ts"));
    inspect(resolve("supabase/functions/_shared/technical-mail-worker.ts"));
    inspect(resolve("supabase/functions/_shared/email-access-mail-worker.ts"));
  });
});

describe("target-only immediate worker entrypoint", () => {
  const id = "b08ff00f-e77a-4489-925f-8336d814a750";
  const request = (stream: string) => JSON.stringify({ immediate: { stream, id } });
  beforeEach(() => {
    environment.ACCOUNT_WELCOME_ENABLED = "true";
    environment.SUBSCRIPTION_MAIL_ENABLED = "true";
    environment.CONTACT_MAIL_DIRECT_ENABLED = "true";
    environment.RESEND_API_KEY = "synthetic-existing-mail-key";
    environment.RESEND_FROM_EMAIL = "notifications@mail.masaarat.ai";
  });
  it.each([["welcome", "claim_account_welcome_email", "p_user"]])(
    "claims only the requested %s and never unrelated mail or deletion",
    async (stream, name, key) => {
      const response = await call(undefined, request(stream));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ [stream]: { accepted: 0, deferred: 0 } });
      expect(rpc).toHaveBeenCalledExactlyOnceWith(name, { [key]: id });
      expectNoErasure();
      expect(send).not.toHaveBeenCalled();
    },
  );
  it.each([
    ["commerce", "order_id"],
    ["commerce_receipt", "receipt_id"],
  ])(
    "claims only the requested %s without running deletion or unrelated mail",
    async (stream, key) => {
      const response = await call(undefined, request(stream));
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ [stream]: { accepted: 0, deferred: 0 } });
      expect(rpc).toHaveBeenCalledExactlyOnceWith("commerce_payment_mail", {
        p_action: "claim",
        p_data: { [key]: id },
      });
      expectNoErasure();
      expect(send).not.toHaveBeenCalled();
      rpc.mockClear();
      environment.SUBSCRIPTION_MAIL_ENABLED = "false";
      expect(await (await call(undefined, request(stream))).json()).toEqual({ enabled: false });
      expect(rpc).not.toHaveBeenCalled();
    },
  );
  it("sends frozen contact content through the same Edge transport and records its lease", async () => {
    rpc.mockImplementation(async (name) => ({
      error: null,
      data:
        name === "claim_contact_automation"
          ? [
              {
                id,
                claim_token: "lease",
                recipient: "visitor@example.test",
                sender: "info@mail.masaarat.ai",
                subject: "Frozen",
                text_body: "Saved text",
                html_body: "Saved html",
              },
            ]
          : name === "prepare_contact_automation"
            ? { scheduled: 0, awaiting_owner: 0 }
            : true,
    }));
    expect(await (await call(undefined, request("contact"))).json()).toMatchObject({
      contact: { accepted: 1, deferred: 0 },
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ from: "info@mail.masaarat.ai", enabled: true }),
      expect.objectContaining({ subject: "Frozen", idempotencyKey: `contact-ack-v1/${id}` }),
    );
    expect(rpc).toHaveBeenNthCalledWith(2, "claim_contact_automation", { p_owner: null, p_id: id });
    expect(rpc).toHaveBeenNthCalledWith(3, "begin_contact_mail_send", {
      p_id: id,
      p_claim: "lease",
      p_owner: null,
    });
    expect(rpc).toHaveBeenNthCalledWith(4, "complete_contact_acknowledgement", {
      p_id: id,
      p_claim: "lease",
      p_email_id: "synthetic-provider-id",
      p_block: false,
    });
    expectNoErasure();
  });
  it("requires the forwarded admin identity and runs no delivery for administration", async () => {
    const actor = "12345678-1234-4234-8234-123456789012";
    const body = JSON.stringify({
      contactAdministration: { actor, action: "status", id: null, reference: null },
    });
    expect((await call(undefined, body)).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();

    getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
    rpc.mockResolvedValue({ data: { ownerConfigured: false }, error: null });
    const response = await call(undefined, body, "Bearer test-administrator");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ contactAdministration: { ownerConfigured: false } });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("admin_contact_automation_command", {
      p_actor: actor,
      p_action: "status",
      p_id: null,
      p_owner: null,
      p_reference: null,
    });
    expect(send).not.toHaveBeenCalled();
    expectNoErasure();
  });
  it("claims only the requested email grant invitation through existing scheduler authorization", async () => {
    const response = await call(undefined, request("email_access"));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ email_access: { accepted: 0, deferred: 0 } });
    expect(rpc).toHaveBeenCalledExactlyOnceWith("email_access_mail", {
      p_action: "claim",
      p_data: { id },
    });
    expectNoErasure();
    expect(send).not.toHaveBeenCalled();
    rpc.mockClear();
    environment.SUBSCRIPTION_MAIL_ENABLED = "false";
    expect(await (await call(undefined, request("email_access"))).json()).toEqual({
      enabled: false,
    });
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each([
    request("lifecycle"),
    request("subscription"),
    '{"immediate":{}}',
    '{"immediate":null}',
    '{"immediate":{"stream":"welcome","id":"not-a-uuid"}}',
    '{"immediate":{},"padding":"' + "x".repeat(4096) + '"}',
    "invalid-json",
  ])("rejects malformed scope before any database access", async (body) => {
    expect((await call(undefined, body)).status).toBe(400);
    expect(createClient).not.toHaveBeenCalled();
    expectNoErasure();
  });
  it("rejects browser credentials before parsing an immediate request", async () => {
    expect((await call("Bearer browser-jwt", "invalid-json")).status).toBe(401);
    expect(createClient).not.toHaveBeenCalled();
  });
  it("does not substitute lifecycle or other mail when the requested stream is disabled", async () => {
    environment.ACCOUNT_WELCOME_ENABLED = "false";
    expect(await (await call(undefined, request("welcome"))).json()).toEqual({ enabled: false });
    expect(rpc).not.toHaveBeenCalled();
    expectNoErasure();
  });
  it("preserves legacy cron JSON as a batch request", async () => {
    expect((await call(undefined, JSON.stringify({ source: "cron" }))).status).toBe(200);
    expectNoErasure();
    expect(rpc.mock.calls.map((c) => c[0])).toContain("claim_account_welcome_emails_v2");
    expect(rpc).toHaveBeenCalledWith("technical_mail_command", {
      p_action: "claim",
      p_data: {},
    });
  });
});

describe("manual campaign time in the packaged cron batch", () => {
  it.each(["legacy", "zero failures", "partial", "database error", "disabled"] as const)(
    "reports only the public award result and continues mail delivery (%s)",
    async (mode) => {
      environment.CAMPAIGN_MANUAL_TIME_ENABLED = mode === "disabled" ? "false" : "true";
      environment.ACCOUNT_WELCOME_ENABLED = "true";
      environment.SUBSCRIPTION_MAIL_ENABLED = "true";
      environment.RESEND_API_KEY = "synthetic-existing-mail-key";
      environment.RESEND_FROM_EMAIL = "notifications@mail.masaarat.ai";
      const award = "award_campaign_manual_time";
      const detail = "synthetic-private-diagnostic";
      rpc.mockImplementation(async (name) => {
        if (name !== award) return { data: [], error: null };
        if (mode === "legacy") return { data: { awarded: 3 }, error: null };
        return {
          data: { awarded: 3, failed: mode === "partial" ? 1 : 0, detail },
          error: mode === "database error" ? { message: detail } : null,
        };
      });

      const response = await call(undefined, JSON.stringify({ source: "cron" }));
      const body = await response.json();
      const failed = mode === "partial" || mode === "database error";
      expect(response.status).toBe(failed ? 503 : 200);
      expect(rpc.mock.calls.filter(([name]) => name === award)).toEqual(
        mode === "disabled" ? [] : [[award]],
      );
      if (mode === "disabled") expect(body.campaign_manual_time).toBeNull();
      else if (failed) expect(body.campaign_manual_time).toEqual({ error: "mail_stream_failed" });
      else expect(body.campaign_manual_time).toEqual({ awarded: 3 });
      expect(JSON.stringify(body)).not.toContain(detail);
      expect(body).toMatchObject({
        welcome: { accepted: 0, deferred: 0 },
        subscription: { accepted: 0, deferred: 0 },
      });
      expect(rpc.mock.calls.map(([name]) => name)).toContain("claim_account_welcome_emails_v2");
      expect(rpc).toHaveBeenCalledWith("technical_mail_command", {
        p_action: "claim",
        p_data: {},
      });
      expect(send).not.toHaveBeenCalled();
      expectNoErasure();
    },
  );
});

describe("mail and account deletion are independently authorized", () => {
  it.each([
    ["true", "true"],
    ["true", "false"],
    ["false", "true"],
  ])(
    "never runs deletion or finance through the mail scheduler (%s, %s)",
    async (deletion, financial) => {
      environment.ACCOUNT_DELETION_ENABLED = deletion;
      environment.ACCOUNT_FINANCIAL_PURGE_ENABLED = financial;
      environment.STRIPE_BILLING_MODE = "live";
      environment.STRIPE_LIVE_SECRET_KEY = "sk_live_synthetic_only";
      expect(await (await call()).json()).toEqual({ enabled: false });
      expect(createClient).not.toHaveBeenCalled();
      expectNoErasure();
    },
  );
  it("rejects browser JWTs and missing credentials before any database access", async () => {
    expect((await call("Bearer browser-jwt")).status).toBe(401);
    delete environment.ACCOUNT_WELCOME_JOB_SECRET;
    expect((await call()).status).toBe(401);
    expect(createClient).not.toHaveBeenCalled();
    expectNoErasure();
  });
  it("does not turn a mail configuration failure into an erasure attempt", async () => {
    environment.ACCOUNT_WELCOME_ENABLED = "true";
    const response = await call();
    expect(response.status).toBe(503);
    const result = await response.json();
    expect(result).toMatchObject({ welcome: { error: "mail_stream_failed" } });
    expect(result).not.toHaveProperty("lifecycle");
    expectNoErasure();
  });
  it.each([undefined, "sk_test_synthetic_only", "sk_live_synthetic_only"])(
    "does not require legacy Stripe credentials to send mail: %s",
    async (stripeKey) => {
      if (stripeKey) environment.STRIPE_SECRET_KEY = stripeKey;
      else delete environment.STRIPE_SECRET_KEY;
      environment.ACCOUNT_WELCOME_ENABLED = "true";
      environment.RESEND_API_KEY = "synthetic-existing-mail-key";
      environment.RESEND_FROM_EMAIL = "hello@example.test";
      const response = await call();
      expect(response.status).toBe(200);
      const result = await response.json();
      expect(result).toMatchObject({ welcome: { accepted: 0, deferred: 0 } });
      expect(result).not.toHaveProperty("lifecycle");
      expectNoErasure();
    },
  );
});
