import { describe, expect, it, vi } from "vitest";
import { handleContactMailReceipt } from "../../../supabase/functions/contact-mail-webhook/handler";
const keyBytes = new Uint8Array(32).fill(7);
const secret = `whsec_${btoa(String.fromCharCode(...keyBytes))}`;
async function signedRequest(
  type = "email.delivered",
  recipients = ["adult@example.test"],
  exactBytes?: number,
) {
  const timestamp = Math.floor(Date.now() / 1000).toString(),
    id = "msg_contact_1";
  let body = JSON.stringify({
    type,
    created_at: new Date().toISOString(),
    note: "رسالة",
    data: { email_id: "provider-id", to: recipients },
  });
  if (exactBytes) body += " ".repeat(exactBytes - new TextEncoder().encode(body).length);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`)),
  );
  return new Request("https://example.test", {
    method: "POST",
    headers: {
      "svix-id": id,
      "svix-timestamp": timestamp,
      "svix-signature": `v1,${btoa(String.fromCharCode(...signature))}`,
    },
    body,
  });
}
describe("signed contact delivery receipts", () => {
  it("rejects invalid signatures before any DB access", async () => {
    const db = vi.fn();
    expect(
      (
        await handleContactMailReceipt(
          new Request("https://example.test", { method: "POST", body: "{}" }),
          secret,
          db,
        )
      ).status,
    ).toBe(401);
    expect(db).not.toHaveBeenCalled();
  });
  it("records only verified provider identity and recipient", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "recorded", error: null });
    expect(
      (
        await handleContactMailReceipt(await signedRequest(), secret, () => ({
          rpc,
        }))
      ).status,
    ).toBe(204);
    expect(rpc).toHaveBeenCalledWith(
      "record_contact_mail_receipt",
      expect.objectContaining({
        p_event: "msg_contact_1",
        p_email_id: "provider-id",
        p_recipient: "adult@example.test",
        p_type: "email.delivered",
      }),
    );
  });
  it("retries a receipt that arrived before send completion is persisted", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "pending", error: null });
    expect(
      (
        await handleContactMailReceipt(await signedRequest(), secret, () => ({
          rpc,
        }))
      ).status,
    ).toBe(503);
  });
  it("acknowledges unrelated messages without recording a contact delivery", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "ignored", error: null });
    expect(
      (
        await handleContactMailReceipt(await signedRequest(), secret, () => ({
          rpc,
        }))
      ).status,
    ).toBe(204);
    const db = vi.fn();
    expect(
      (await handleContactMailReceipt(await signedRequest("email.sent"), secret, db)).status,
    ).toBe(204);
    expect(db).not.toHaveBeenCalled();
  });
  it("rejects missing configuration, wrong methods and DB failures", async () => {
    expect(
      (await handleContactMailReceipt(new Request("https://example.test"), secret, vi.fn())).status,
    ).toBe(405);
    expect((await handleContactMailReceipt(await signedRequest(), undefined, vi.fn())).status).toBe(
      503,
    );
    expect(
      (
        await handleContactMailReceipt(await signedRequest(), secret, () => ({
          rpc: vi.fn().mockResolvedValue({ error: "denied", data: null }),
        }))
      ).status,
    ).toBe(503);
  });
});

describe("contact receipt byte budget", () => {
  it("accepts a correctly signed body of exactly 100,000 bytes", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: "recorded", error: null });
    const req = await signedRequest(undefined, undefined, 100_000);
    const raw = new Uint8Array(await req.arrayBuffer());
    const mid = raw.indexOf(0xd8) + 1;
    expect(mid).toBeGreaterThan(0);
    const parts = [raw.slice(0, mid), raw.slice(mid)];
    Object.defineProperty(req, "body", {
      value: new ReadableStream({
        start(controller) {
          for (const part of parts) controller.enqueue(part);
          controller.close();
        },
      }),
    });
    expect((await handleContactMailReceipt(req, secret, () => ({ rpc }))).status).toBe(204);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it.each([null, "80000", "100001"])("stops at the byte limit (declared %s)", async (declared) => {
    const db = vi.fn();
    const read = vi
      .fn()
      .mockResolvedValueOnce({ done: false, value: new Uint8Array(99_999) })
      .mockResolvedValueOnce({ done: false, value: new TextEncoder().encode("م") })
      .mockRejectedValue(new Error("unexpected extra read"));
    const cancel = vi.fn().mockResolvedValue(undefined);
    const req = new Request("https://example.test", { method: "POST" });
    if (declared) req.headers.set("content-length", declared);
    Object.defineProperty(req, "body", {
      value: { getReader: () => ({ read, cancel, releaseLock: vi.fn() }) },
    });
    expect((await handleContactMailReceipt(req, secret, db)).status).toBe(413);
    expect(read).toHaveBeenCalledTimes(declared === "100001" ? 0 : 2);
    expect(cancel).toHaveBeenCalledTimes(declared === "100001" ? 0 : 1);
    expect(db).not.toHaveBeenCalled();
  });
});
