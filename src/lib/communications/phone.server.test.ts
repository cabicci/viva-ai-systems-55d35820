// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { accountDeletionTestDb } from "../__tests__/fixtures/account-deletion-db";
import { describe, expect, it, vi } from "vitest";
import { beginAccountPhone, confirmAccountPhone, loadAccountPhone } from "./phone.server";
const env = {
  TWILIO_API_KEY: "SYNTHETIC_CONNECTION",
  LOVABLE_API_KEY: "SYNTHETIC_GATEWAY",
  TWILIO_VERIFY_SERVICE_SID: `VA${"b".repeat(32)}`,
};
const phone = "+201012345678",
  sid = `VE${"c".repeat(32)}`,
  id = randomUUID(),
  lease = randomUUID();
const receipt = {
  sid,
  service_sid: env.TWILIO_VERIFY_SERVICE_SID,
  to: phone,
  status: "pending",
  valid: false,
};
const challenge = { challengeId: id, expiresAt: "2026-10-08T12:10:00Z" };
const bound = { phone, serviceSid: env.TWILIO_VERIFY_SERVICE_SID, verificationSid: sid, lease };
describe("account-bound Verify orchestration", () => {
  it("loads only the current actor's status", async () => {
    const db = vi
      .fn()
      .mockResolvedValue({ enabled: false, channels: ["sms"], phone: null, verifiedAt: null });
    expect((await loadAccountPhone(db)).ok).toBe(true);
    expect(db).toHaveBeenCalledWith("status");
  });
  it("never calls Twilio if ownership/quota reservation fails", async () => {
    const db = vi.fn().mockRejectedValue(new Error("PHONE_DISABLED")),
      fetcher = vi.fn();
    expect(
      await beginAccountPhone({ phone, channel: "sms", locale: "en" }, db, env, fetcher),
    ).toEqual({
      ok: false,
      error: "disabled",
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["whatsapp", "sms"] as const)(
    "reserves before %s send and attaches the exact SID afterwards",
    async (channel) => {
      const events: string[] = [];
      const db = vi.fn(async (action: string) => {
        events.push(action);
        return action === "reserve" ? challenge : {};
      });
      const fetcher = vi.fn(async () => {
        events.push("provider");
        return new Response(JSON.stringify(receipt));
      });
      expect(
        await beginAccountPhone({ phone, channel, locale: "ar-EG" }, db, env, fetcher),
      ).toEqual({
        ok: true,
        value: challenge,
      });
      expect(events).toEqual(["reserve", "provider", "sent"]);
      expect(db).toHaveBeenCalledWith("reserve", {
        phone,
        country: "EG",
        serviceSid: env.TWILIO_VERIFY_SERVICE_SID,
        channel,
      });
      expect(
        (fetcher.mock.calls[0] as unknown as [string, RequestInit])[1].body?.toString(),
      ).toContain(`Channel=${channel}`);
      expect(db).toHaveBeenLastCalledWith("sent", { challengeId: id, verificationSid: sid });
    },
  );
  it("does not call the provider for a disabled channel", async () => {
    const db = vi.fn().mockRejectedValue(new Error("PHONE_CHANNEL_UNAVAILABLE"));
    const fetcher = vi.fn();
    expect(
      (await beginAccountPhone({ phone, locale: "en", channel: "whatsapp" }, db, env, fetcher)).ok,
    ).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("never retries a timeout, preserves uncertain reservation and redacts provider data", async () => {
    const db = vi.fn().mockResolvedValueOnce(challenge).mockResolvedValue({});
    const fetcher = vi.fn().mockRejectedValue(new Error(`${phone} secret`));
    expect(
      await beginAccountPhone({ phone, channel: "sms", locale: "en" }, db, env, fetcher),
    ).toEqual({
      ok: false,
      error: "unavailable",
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(db).toHaveBeenLastCalledWith("uncertain", { challengeId: id });
  });
  it("rejects a browser-supplied actor, receipt or phone at check boundary", async () => {
    const db = vi.fn(),
      fetcher = vi.fn();
    for (const extra of [
      { actor: randomUUID() },
      { phone },
      { approved: true },
      { verificationSid: sid },
    ])
      expect(
        (await confirmAccountPhone({ challengeId: id, code: "123456", ...extra }, db, env, fetcher))
          .ok,
      ).toBe(false);
    expect(db).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
    expect(
      (
        await beginAccountPhone(
          { phone, channel: "sms", locale: "en", actor: randomUUID() },
          db,
          env,
          fetcher,
        )
      ).ok,
    ).toBe(false);
  });
  it("commits provider-approved ownership with the database check lease, without storing the OTP", async () => {
    const db = vi.fn().mockResolvedValueOnce(bound).mockResolvedValueOnce({ verified: true });
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ...receipt, status: "approved", valid: true })),
      );
    expect(
      await confirmAccountPhone({ challengeId: id, code: "123456" }, db, env, fetcher),
    ).toEqual({ ok: true, value: { verified: true } });
    expect(db).toHaveBeenLastCalledWith("checked", { challengeId: id, lease, approved: true });
    expect(JSON.stringify(db.mock.calls)).not.toContain("123456");
  });
  it.each([
    { to: "+201112345678" },
    { sid: `VE${"d".repeat(32)}` },
    { service_sid: `VA${"d".repeat(32)}` },
  ])("does not approve a mismatched provider receipt %j", async (extra) => {
    const db = vi.fn().mockResolvedValueOnce(bound).mockResolvedValue({});
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ...receipt, status: "approved", valid: true, ...extra })),
      );
    expect(
      (await confirmAccountPhone({ challengeId: id, code: "123456" }, db, env, fetcher)).ok,
    ).toBe(false);
    expect(db).toHaveBeenLastCalledWith("check_failed", { challengeId: id, lease });
    expect(db.mock.calls.some((x) => x[0] === "checked")).toBe(false);
  });
  it("fails closed on a changed service and never calls the provider", async () => {
    const db = vi
      .fn()
      .mockResolvedValueOnce({ ...bound, serviceSid: `VA${"d".repeat(32)}` })
      .mockResolvedValue({});
    const fetcher = vi.fn();
    expect(
      await confirmAccountPhone({ challengeId: id, code: "123456" }, db, env, fetcher),
    ).toEqual({ ok: false, error: "challenge" });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("does not claim success if the provider approves but deletion/ownership commit fails", async () => {
    const db = vi
      .fn()
      .mockResolvedValueOnce(bound)
      .mockRejectedValueOnce(new Error("PHONE_ACCOUNT_UNAVAILABLE"))
      .mockResolvedValue({});
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ...receipt, status: "approved", valid: true })),
      );
    expect(
      await confirmAccountPhone({ challengeId: id, code: "123456" }, db, env, fetcher),
    ).toEqual({ ok: false, error: "unavailable" });
  });
});

it("preserves all five phone checks for the challenge owner across accounts", async () => {
  const db = await accountDeletionTestDb(true);
  try {
    for (const file of [
      "0048_account_phone_verification.sql",
      "0049_phone_administration.sql",
      "0050_contact_automation.sql",
      "0051_communications_drain_gate.sql",
    ]) {
      await db.exec(readFileSync(`drizzle/migrations/${file}`, "utf8"));
    }
    await db.exec("SELECT set_config('request.jwt.claim.role','service_role',false)");
    const owner = randomUUID();
    const other = randomUUID();
    await db.query(
      `INSERT INTO auth.users(id,email,email_confirmed_at)
       VALUES ($1,'owner@example.test',now()),($2,'other@example.test',now())`,
      [owner, other],
    );
    await db.query(
      `UPDATE communications_private.phone_control
       SET enabled=true,test_users=ARRAY[$1::uuid,$2::uuid]`,
      [owner, other],
    );

    const boundTo =
      (actor: string) =>
      async <T = unknown>(action: string, data: object = {}): Promise<T> => {
        await db.exec("SET ROLE service_role");
        try {
          const result = await db.query<{ value: T }>(
            "SELECT public.account_phone_command($1,$2,$3::jsonb) AS value",
            [actor, action, JSON.stringify(data)],
          );
          return result.rows[0].value;
        } finally {
          await db.exec("RESET ROLE");
        }
      };

    for (const actor of [owner, other]) {
      expect(await boundTo(actor)("status")).toMatchObject({ enabled: true });
    }
    const command = boundTo(owner);
    const { challengeId } = await command<{ challengeId: string }>("reserve", {
      phone,
      country: "EG",
      serviceSid: env.TWILIO_VERIFY_SERVICE_SID,
      channel: "sms",
    });
    await command("sent", { challengeId, verificationSid: sid });

    const transport = vi.fn(async () => new Response(JSON.stringify(receipt)));
    const confirm = (actor: string) =>
      confirmAccountPhone({ challengeId, code: "000000" }, boundTo(actor), env, transport);
    const inspect = async (checks: number) => {
      const result = await db.query(
        `SELECT actor,checks,state FROM communications_private.phone_challenges
         WHERE id=$1`,
        [challengeId],
      );
      expect(result.rows).toEqual([
        { actor: owner, checks, state: checks === 5 ? "exhausted" : "pending" },
      ]);
      expect((await db.query("SELECT 1 FROM communications_private.verified_phones")).rows).toEqual(
        [],
      );
      expect(transport).toHaveBeenCalledTimes(checks);
    };

    await inspect(0);
    for (let i = 0; i < 5; i++) {
      expect(await confirm(other)).toEqual({ ok: false, error: "challenge" });
      await inspect(0);
    }
    for (let i = 1; i <= 5; i++) {
      expect(await confirm(owner)).toEqual({ ok: true, value: { verified: false } });
      await inspect(i);
    }
    expect(await confirm(owner)).toEqual({ ok: false, error: "challenge" });
    await inspect(5);
  } finally {
    await db.close();
  }
}, 30000);
