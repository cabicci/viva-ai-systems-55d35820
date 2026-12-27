import { describe, expect, it, vi } from "vitest";
import { emailAccessInput, emailAccessCopy, emailAccessCommandInput } from "./email-access";
import { runAccessNoticeMailJob } from "../../../supabase/functions/_shared/access-notice-mail-worker";
import { runEmailAccessMailJob } from "../../../supabase/functions/_shared/email-access-mail-worker";
import { emailAccessInvitationContent, accessNoticeContent } from "../../../supabase/functions/_shared/masaarat-mail";
import { isImmediateMailTarget } from "../../../supabase/functions/_shared/immediate-mail-request";
const id = "00000000-0000-4000-8000-000000000001";
describe("email access contracts and isolated invitation delivery", () => {
  it("encodes the stored recipient into the signup link without treating it as authority", () => {
    const content = emailAccessInvitationContent({
      locale: "ar-Gulf",
      scope_mode: "all_published",
      catalogues: [],
      duration_days: 30,
      recipient_email: "Invited+one@example.test",
    });
    const doc = new DOMParser().parseFromString(content.html, "text/html");
    const links = [...doc.querySelectorAll("a")].map((link) => new URL(link.href));
    const signup = links.find((link) => link.pathname === "/signup")!;
    expect(signup.searchParams.get("email")).toBe("Invited+one@example.test");
    expect(signup.searchParams.get("locale")).toBe("ar-Gulf");
    expect(signup.searchParams.get("returnTo")).toBe("/account");
    expect([...signup.searchParams.keys()]).toEqual(["locale", "returnTo", "email"]);
    expect(content.html).not.toContain("https://masaarat.ai/login");
  });
  it("validates scopes, permanent access, duration and rejects user/role injection", () => {
    const data = {
      email: "future@example.test",
      scope_mode: "all_published",
      catalogues: [],
      duration_days: null,
      invitation: false,
      locale: "en",
      key: id,
    };
    expect(emailAccessInput.parse({ action: "create", data }).data).toEqual(data);
    for (const change of [
      { user_id: id },
      { role: "admin" },
      { duration_days: 0 },
      { scope_mode: "selected" },
      { catalogues: ["kids"] },
    ])
      expect(() =>
        emailAccessInput.parse({ action: "create", data: { ...data, ...change } }),
      ).toThrow();
    expect(isImmediateMailTarget({ stream: "email_access", id })).toBe(true);
    expect(
      isImmediateMailTarget({ stream: "email_access", id, email: "attacker@example.test" }),
    ).toBe(false);
  });
  it("requires exactly one whole curriculum for single invitations and rejects a client quota", () => {
    const data = {
      email: "learner@example.test",
      grant_kind: "single_curriculum",
      scope_mode: "selected",
      catalogues: ["ai:pro_plus"],
      duration_days: 30,
      invitation: true,
      locale: "en",
      key: id,
    };
    for (const selected of ["ai:pro_plus", "kids", "technical:furniture", "academic:AC-BUS"]) {
      expect(
        emailAccessInput.parse({ action: "create", data: { ...data, catalogues: [selected] } })
          .data,
      ).toMatchObject({ grant_kind: "single_curriculum", catalogues: [selected] });
    }
    for (const change of [
      { catalogues: [] },
      { catalogues: ["ai:pro"] },
      { catalogues: ["ai:pro_plus", "kids"] },
      { scope_mode: "all_published", catalogues: [] },
      { monthly_questions: 999 },
      { child_id: id },
      { grant_kind: "unlimited" },
    ]) {
      expect(() =>
        emailAccessInput.parse({ action: "create", data: { ...data, ...change } }),
      ).toThrow();
    }
  });
  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"])(
    "states monthly invitation access and acceptance accurately in %s",
    (locale) => {
      const single = emailAccessInvitationContent({
        locale,
        scope_mode: "selected",
        catalogues: ["ai:pro_plus"],
        duration_days: 30,
        grant_kind: "single_curriculum",
      });
      const comprehensive = emailAccessInvitationContent({
        locale,
        scope_mode: "all_published",
        catalogues: [],
        duration_days: null,
        grant_kind: "comprehensive",
      });
      expect(single.text).toContain(locale === "en" ? "100 questions each month" : "١٠٠ سؤال");
      expect(comprehensive.text).toContain(
        locale === "en" ? "300 questions each month" : "٣٠٠ سؤال",
      );
      expect(single.text).toContain(
        locale === "en"
          ? "No paid subscription is required"
          : locale === "ar-EG"
            ? "مش محتاج اشتراك مدفوع"
            : locale === "ar-Gulf"
              ? "ما تحتاج اشتراك مدفوع"
              : "لا يلزم اشتراك مدفوع",
      );
      expect(single.text).toContain(locale === "en" ? "from acceptance" : "من قبول الدعوة");
      expect(single.text).not.toContain("Pro Plus");
      expect(single.text).not.toContain("automatically");
      expect(single.text).not.toMatch(/Kids|\bchild(?:ren)?\b|الأطفال|طفل|ولي الأمر/i);
      expect(comprehensive.text).toContain(locale === "en" ? "guardian consent" : "ولي الأمر");
    },
  );
  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"])(
    "provides invitation and admin copy for %s, with no claim token/payment/coupon",
    (locale) => {
      expect(emailAccessCopy(locale).pending_registration).toBeTruthy();
      const content = emailAccessInvitationContent({
        locale,
        scope_mode: "all_published",
        catalogues: [],
        duration_days: 30,
      });
      expect(content.html).toContain(`https://masaarat.ai/signup?locale=${locale}`);
      expect(content.html).toContain(locale === "en" ? 'dir="ltr"' : 'dir="rtl"');
      expect(content.html).toContain(locale === "en" ? "Kids" : "الأطفال");
      const permanent = emailAccessInvitationContent({
        locale,
        scope_mode: "selected",
        catalogues: ["<script>"],
        duration_days: null,
      });
      expect(permanent.html).not.toContain("<script>");
      expect(permanent.html).not.toContain("&lt;script&gt;");
      expect(permanent.html).not.toContain("Kids");
    },
  );
  it("targets only a stored opt-in invitation and persists delivery outcome with stable provider key", async () => {
    const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
      error: null,
      data:
        args.p_action === "claim"
          ? [
              {
                id,
                claim_token: id,
                recipient: "synthetic@example.test",
                payload: {
                  locale: "en",
                  scope_mode: "all_published",
                  catalogues: [],
                  duration_days: 30,
                },
              },
            ]
          : true,
    }));
    const send = vi.fn(async (_message: unknown) => ({
      ok: true as const,
      emailId: "fake-provider-id",
    }));
    expect(await runEmailAccessMailJob({ rpc }, send, id)).toEqual({ accepted: 1, deferred: 0 });
    expect(rpc.mock.calls[0]).toEqual(["email_access_mail", { p_action: "claim", p_data: { id } }]);
    expect(send.mock.calls[0]).toHaveLength(1);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "synthetic@example.test",
        idempotencyKey: "email-access/" + id,
      }),
    );
    expect(send.mock.calls[0][0]).toEqual(
      expect.objectContaining({
        text: expect.stringContaining("email=synthetic%40example.test"),
      }),
    );
    expect(rpc).toHaveBeenLastCalledWith(
      "email_access_mail",
      expect.objectContaining({
        p_action: "result",
        p_data: expect.objectContaining({ provider_id: "fake-provider-id" }),
      }),
    );
  });
  it("never sends mismatched or revoked grants; retains unknown provider outcome for bounded retry", async () => {
    const stored = {
      id,
      claim_token: id,
      recipient: "synthetic@example.test",
      payload: { locale: "en", scope_mode: "selected", catalogues: ["kids"], duration_days: null },
    };
    const send = vi.fn(async () => {
      throw Error("uncertain");
    });
    const mismatch = {
      rpc: vi.fn(async () => ({ error: null, data: [{ ...stored, id: "different" }] })),
    };
    await expect(runEmailAccessMailJob(mismatch, send, id)).rejects.toThrow("target_mismatch");
    expect(send).not.toHaveBeenCalled();
    const rpc = vi.fn(async (_: string, args: Record<string, unknown>) => ({
      error: null,
      data: args.p_action === "claim" ? [stored] : args.p_action !== "authorize_attempt",
    }));
    expect(await runEmailAccessMailJob({ rpc }, send, id)).toEqual({ accepted: 0, deferred: 1 });
    expect(send).not.toHaveBeenCalled();
    rpc.mockImplementation(async (_: string, args: Record<string, unknown>) => ({
      error: null,
      data: args.p_action === "claim" ? [stored] : true,
    }));
    expect(await runEmailAccessMailJob({ rpc }, send, id)).toEqual({ accepted: 0, deferred: 1 });
    expect(rpc).toHaveBeenLastCalledWith(
      "email_access_mail",
      expect.objectContaining({
        p_action: "result",
        p_data: expect.objectContaining({ provider_id: null, retryable: true }),
      }),
    );
  });
});

it("requires account binding for reissue and keeps the shared schema unchanged", () => {
  const input = { action: "reissue", data: { id }, expectedAccountId: id };
  expect(emailAccessCommandInput.parse(input)).toEqual(input);
  expect(emailAccessInput.safeParse(input).success).toBe(false);
  expect(emailAccessCommandInput.safeParse({ ...input, expectedAccountId: undefined }).success).toBe(false);
  for (const extra of [{ duration_days: 100 }, { email: "other@example.invalid" }, { key: id }]) {
    expect(emailAccessCommandInput.safeParse({ ...input, data: { id, ...extra } }).success).toBe(false);
  }
});

it("passes the same deadline through both workers without sending real mail", async () => {
  const payload = {
    kind: "grant",
    locale: "en",
    scope_mode: "all_published",
    catalogues: [],
    catalogue_keys: [],
    duration_days: 14,
    ends_at: null,
    active: false,
    acceptance_required: true,
    accept_before: "2026-01-04T22:30:05Z",
  };
  const row = { id, claim_token: id, lease: id, recipient: "reader@example.invalid", locale: "en", payload };
  const rpc = vi.fn(async (_name: string, input: Record<string, unknown>) => ({
    error: null,
    data: input.p_action === "claim" ? [row] : true,
  }));
  const send = vi.fn(async (_message: { text: string; html?: string }) => ({
    ok: true as const, emailId: "fixture",
  }));
  await runEmailAccessMailJob({ rpc }, send, id);
  await runAccessNoticeMailJob({ rpc }, send);
  expect(send).toHaveBeenCalledTimes(2);
  for (const [message] of send.mock.calls) {
    expect(message.text).toMatch(/Accept before.*5 January 2026.*00:30:05.*Cairo time/);
    expect(message.text).not.toContain("You have been granted access");
    expect(message.html).toContain("14 days");
  }
});

describe("invitation and access notice dates", () => {
  for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const) {
    it("distinguishes the Cairo acceptance deadline from study duration in " + locale, () => {
      const grant = {
        kind: "grant" as const,
        locale,
        catalogues: [],
        catalogue_keys: [],
        scope_mode: "all_published" as const,
        duration_days: 14,
        active: false,
        ends_at: null,
        acceptance_required: true,
        accept_before: "2026-01-04T22:30:05.123456+00:00",
      };
      const when = locale === "en"
        ? /5 January 2026.*00:30:05.*Cairo time/
        : /٥ يناير ٢٠٢٦.*٠٠:٣٠:٠٥.*القاهرة/;
      for (const message of [emailAccessInvitationContent(grant), accessNoticeContent(grant, locale)]) {
        expect(message.text).toMatch(when);
        expect(message.html).toMatch(when);
      }
      for (const value of [null, undefined, "invalid", "2026-02-30T20:00:01Z"]) {
        const prior = { ...grant, accept_before: value };
        expect(emailAccessInvitationContent(prior).text).toBe(
          emailAccessInvitationContent({ ...grant, accept_before: undefined }).text,
        );
        expect(accessNoticeContent(prior, locale).text).toBe(
          accessNoticeContent({ ...grant, accept_before: undefined }, locale).text,
        );
      }
      expect(accessNoticeContent({ ...grant, active: true }, locale).text).not.toMatch(when);
    });
  }
});
