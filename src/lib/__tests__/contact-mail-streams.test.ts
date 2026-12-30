import { describe, expect, it, vi } from "vitest";
import {
  manualTimeResult,
  runMailStreams,
} from "../../../supabase/functions/account-welcome-job/streams";
import { contactMailEnabled } from "../../../supabase/functions/_shared/contact-mail-enabled";

describe("manual campaign time results", () => {
  it("returns a fresh award count for both successful response formats", () => {
    const legacy = { awarded: 0 };
    const result = manualTimeResult(legacy);
    expect(result).not.toBe(legacy);
    expect(result).toStrictEqual({ awarded: 0 });
    const awarded = Number.MAX_SAFE_INTEGER;
    const current = Object.freeze({ awarded, failed: 0, detail: "private" });
    expect(manualTimeResult(current)).toStrictEqual({ awarded });
  });

  it("requires an ordinary object with its own awarded count", () => {
    const invalid: unknown[] = [
      undefined,
      null,
      "1",
      1,
      {},
      Object.create({ awarded: 1 }),
      Object.assign(Object.create(null), { awarded: 1 }),
      Object.assign([], { awarded: 1 }),
      Object.assign(new Date(0), { awarded: 1 }),
    ];
    for (const value of invalid) {
      expect(() => manualTimeResult(value)).toThrow(new Error("campaign_manual_time_failed"));
    }
  });

  it("rejects invalid counts without exposing the result in the error", () => {
    const unsafe = Number.MAX_SAFE_INTEGER + 1;
    const invalid = [undefined, null, false, "0", NaN, Infinity, -1, 0.5, unsafe];
    for (const count of invalid) {
      const error = new Error("campaign_manual_time_failed");
      expect(() => manualTimeResult({ awarded: count, detail: "private" })).toThrow(error);
      expect(() => manualTimeResult({ awarded: 1, failed: count })).toThrow(error);
    }
  });

  it("reports a partial award as 503 while another stream completes", async () => {
    const partial = { awarded: 39, failed: 1, detail: "private" };
    expect(() => manualTimeResult(partial)).toThrow(new Error("campaign_manual_time_failed"));
    const contact = vi.fn().mockResolvedValue({ accepted: 1, deferred: 0 });
    const result = await runMailStreams({
      campaign_manual_time: async () => manualTimeResult(partial),
      contact,
    });
    expect(contact).toHaveBeenCalledTimes(1);
    expect(result).toStrictEqual({
      status: 503,
      body: {
        campaign_manual_time: { error: "mail_stream_failed" },
        contact: { accepted: 1, deferred: 0 },
      },
    });
  });
});

describe("independent welcome, subscription and contact processing", () => {
  it("retries the direct route even while the original switch is disabled", async () => {
    const retry = vi.fn().mockResolvedValue({ accepted: 1, deferred: 0 });
    const result = await runMailStreams({
      welcome: null,
      contact: contactMailEnabled("true") ? retry : null,
    });
    expect(retry).toHaveBeenCalledTimes(1);
    expect(result.body.contact).toEqual({ accepted: 1, deferred: 0 });
  });
  it.each([undefined, "", "false", "TRUE", "1"])(
    "does not activate either runtime for an absent or invalid direct flag: %s",
    (direct) => expect(contactMailEnabled(direct)).toBe(false),
  );
  it("runs contact retries despite another stream failing, and reports partial failure", async () => {
    const contact = vi.fn().mockResolvedValue({ accepted: 1, deferred: 0 });
    expect(
      await runMailStreams({
        welcome: () => {
          throw new Error("private provider detail");
        },
        subscription: async () => ({ accepted: 0, deferred: 0 }),
        contact,
      }),
    ).toEqual({
      status: 503,
      body: {
        welcome: { error: "mail_stream_failed" },
        subscription: { accepted: 0, deferred: 0 },
        contact: { accepted: 1, deferred: 0 },
      },
    });
    expect(contact).toHaveBeenCalledTimes(1);
  });
  it("preserves successful existing streams when contact is disabled", async () => {
    expect(
      await runMailStreams({
        welcome: async () => ({ accepted: 1, deferred: 0 }),
        subscription: null,
        contact: null,
      }),
    ).toEqual({
      status: 200,
      body: { welcome: { accepted: 1, deferred: 0 }, subscription: null, contact: null },
    });
  });
});
