import { createHmac, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as resend from "../../../supabase/functions/_shared/resend";
import * as webhookHandler from "../../../supabase/functions/kids-retention-webhook/handler";
import {
  authorizedRetentionJob,
  retentionNotice,
  runKidsRetention,
} from "../../../supabase/functions/kids-retention-job/handler";
import {
  readWebhookBody,
  recordRetentionEvent,
} from "../../../supabase/functions/kids-retention-webhook/handler";

const claim = {
  notice_id: "notice-1",
  claim_token: "lease-1",
  recipient_email: "parent@example.test",
  expiry: "2026-01-01T00:00:00Z",
  first_attempt_at: "2026-04-01T00:00:00Z",
};
function dbMock() {
  return {
    rpc: vi.fn(async (name: string) => ({
      data:
        name === "kids_claim_retention_notices"
          ? [claim]
          : name === "kids_retention_deletion_candidates"
            ? []
            : true,
      error: null,
    })),
  };
}
describe("Kids retention worker", () => {
  it("blocks a permanent provider rejection instead of repeatedly sending it", async () => {
    const db = dbMock();
    await runKidsRetention(db, vi.fn().mockResolvedValue({ ok: false, retryable: false }));
    expect(db.rpc).toHaveBeenCalledWith("kids_block_retention_notice", {
      p_notice: "notice-1",
      p_claim: "lease-1",
    });
  });
  it("bounds raw webhook bytes before signature verification", async () => {
    expect(
      await readWebhookBody(
        new Request("https://example.test", { method: "POST", body: "a".repeat(65537) }),
      ),
    ).toBeNull();
    expect(
      await readWebhookBody(
        new Request("https://example.test", { method: "POST", body: '{"test":true}' }),
      ),
    ).toBe('{"test":true}');
  });
  it("records provider acceptance without manufacturing a delivery receipt", async () => {
    const db = dbMock(),
      send = vi.fn().mockResolvedValue({ ok: true, emailId: "provider-1" });
    expect(await runKidsRetention(db, send)).toEqual({
      submitted: 1,
      deferred: 0,
      deletedProfiles: 0,
    });
    expect(send.mock.calls[0][0]).toMatchObject({
      to: claim.recipient_email,
      idempotencyKey: "kids-retention/notice-1",
    });
    expect(db.rpc).toHaveBeenCalledWith("kids_record_retention_submission", {
      p_notice: "notice-1",
      p_claim: "lease-1",
      p_email_id: "provider-1",
    });
    expect(db.rpc.mock.calls.some(([name]) => name === "kids_record_retention_delivery")).toBe(
      false,
    );
  });
  it("keeps the identical payload on retry and defers unknown outcomes", async () => {
    const send = vi.fn().mockResolvedValue({ ok: false });
    const a = await runKidsRetention(dbMock(), send);
    await runKidsRetention(dbMock(), send);
    expect(a.deferred).toBe(1);
    expect(send.mock.calls[0][0]).toEqual(send.mock.calls[1][0]);
  });
  it("contains no child fields or promotional message in the template", () => {
    const message = retentionNotice(claim.expiry, Date.parse(claim.first_attempt_at));
    expect(message.text).toContain("2026-04-15");
    expect(message.text).toContain("14 full days");
    expect(message.text).not.toContain("Explorer");
  });
  it("binds a validated single-recipient event and ignores unrelated event types", async () => {
    const db = dbMock();
    const event = {
      eventId: "event-1",
      emailId: "provider-1",
      type: "email.delivered",
      occurredAt: "2026-04-01T00:00:00Z",
      recipients: [claim.recipient_email],
    };
    expect(await recordRetentionEvent(db, event)).toBe(true);
    expect(db.rpc).toHaveBeenCalledWith(
      "kids_record_retention_delivery",
      expect.objectContaining({ p_event_id: "event-1", p_recipient: claim.recipient_email }),
    );
    db.rpc.mockClear();
    expect(
      await recordRetentionEvent(db, {
        ...event,
        recipients: [claim.recipient_email, "other@example.test"],
      }),
    ).toBe(false);
    expect(await recordRetentionEvent(db, { ...event, type: "email.opened" })).toBe(true);
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("does not call deletion after a database claim error", async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: null, error: { code: "503" } }) };
    const send = vi.fn();
    await expect(runKidsRetention(db, send)).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
  it("requires a dedicated high-entropy job credential", async () => {
    const secret = "a".repeat(40);
    expect(await authorizedRetentionJob(new Request("https://example.test"), secret)).toBe(false);
    expect(
      await authorizedRetentionJob(
        new Request("https://example.test", { headers: { authorization: "Bearer " + secret } }),
        secret,
      ),
    ).toBe(true);
    expect(
      await authorizedRetentionJob(
        new Request("https://example.test", { headers: { authorization: "Bearer " + secret } }),
        "short",
      ),
    ).toBe(false);
  });
});

describe("signed delivery notice through the Kids retention entrypoint", () => {
  // Execute the actual authored entrypoint. Only the npm/Deno host bindings are
  // replaced; the switch, body limit, signature check and recording are real.
  const entrypoint = ts.transpileModule(
    readFileSync("supabase/functions/kids-retention-webhook/index.ts", "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const key = randomBytes(32);
  const serviceKey = randomBytes(32).toString("hex");
  const sentAt = Math.floor(Date.now() / 1000);
  const occurredAt = new Date(sentAt * 1000).toISOString();
  const environment: Record<string, string> = {
    KIDS_RETENTION_WEBHOOK_ENABLED: "true",
    RESEND_WEBHOOK_SECRET: `whsec_${key.toString("base64")}`,
    SUPABASE_URL: "https://database.example.test",
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  };
  const notice = {
    type: "email.delivered",
    created_at: occurredAt,
    data: { email_id: "provider-1", to: [claim.recipient_email] },
  };
  const unexpected: string[] = [];
  const rpc = vi.fn(async (_name: string, _args?: Record<string, unknown>) => ({
    data: true,
    error: null,
  }));
  const createClient = vi.fn((_url: string, _key: string, _options?: unknown) => ({ rpc }));
  const network = vi.fn(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    unexpected.push(url);
    throw new Error("Unexpected network request: " + url);
  });
  let endpoint: (request: Request) => Promise<Response>;

  /** Signs `signedBody` by the published Svix scheme, then delivers `body`. */
  const deliver = (signedBody: string, body = signedBody) => {
    const id = "msg_synthetic_1";
    const signature = createHmac("sha256", key)
      .update(`${id}.${sentAt}.${signedBody}`)
      .digest("base64");
    return endpoint(
      new Request("https://functions.example.test/kids-retention-webhook", {
        method: "POST",
        headers: {
          "svix-id": id,
          "svix-timestamp": String(sentAt),
          "svix-signature": `v1,${signature}`,
        },
        body,
      }),
    );
  };

  beforeEach(() => {
    unexpected.length = 0;
    rpc.mockClear();
    createClient.mockClear();
    network.mockClear();
    vi.stubGlobal("fetch", network);
    new Function("require", "Deno", "exports", entrypoint)(
      (name: string) => {
        if (name === "npm:@supabase/supabase-js@2.105.4") return { createClient };
        if (name === "../_shared/resend.ts") return resend;
        if (name === "./handler.ts") return webhookHandler;
        unexpected.push(name);
        throw new Error("Unexpected entrypoint import: " + name);
      },
      {
        env: { get: (name: string) => environment[name] },
        serve: (handler: typeof endpoint) => {
          endpoint = handler;
        },
      },
      {},
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    // Counted separately: the entrypoint catches a thrown error and answers 503.
    expect(unexpected).toEqual([]);
    expect(network).not.toHaveBeenCalled();
  });

  it("records one delivery for a correctly signed notice", async () => {
    const response = await deliver(JSON.stringify(notice));
    expect(response.status).toBe(204);
    expect(createClient).toHaveBeenCalledExactlyOnceWith(
      environment.SUPABASE_URL,
      serviceKey,
      expect.anything(),
    );
    expect(rpc).toHaveBeenCalledExactlyOnceWith("kids_record_retention_delivery", {
      p_event_id: "msg_synthetic_1",
      p_email_id: "provider-1",
      p_recipient: claim.recipient_email,
      p_kind: "email.delivered",
      p_occurred_at: occurredAt,
    });
  });

  it("rejects a body changed after signing, with the same key and time, before any database access", async () => {
    const changed = { ...notice, data: { ...notice.data, email_id: "provider-2" } };
    const response = await deliver(JSON.stringify(notice), JSON.stringify(changed));
    expect(response.status).toBe(401);
    expect(createClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });
});
