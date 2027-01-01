import { expect, it, vi } from "vitest";
import { runAccessNoticeMailJob } from "../../../supabase/functions/_shared/access-notice-mail-worker";

it.each(
  ["ar-EG", "ar-Gulf", "ar-MSA", "en"].flatMap((locale) =>
    ["campaign_extended", "campaign_end"].map((kind) => ({ locale, kind })),
  ),
)(
  "announces only the updated free deadline in Cairo time for $locale ($kind)",
  async ({ locale, kind }) => {
    const payload = {
      kind,
      title: "مسارات مجانًا لمدة ١٤ يوم",
      starts_at: "2026-11-11T11:26:00Z",
      ends_at: "2027-02-10T11:26:00Z",
      catalogues: ["Entire platform"],
      questions: 100,
      marketing: true,
    };
    const row = {
      id: "extension",
      lease: "attempt",
      recipient: "qa@example.test",
      locale,
      payload,
    };
    const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) => ({
      error: null,
      data: args.p_action === "claim" ? [row] : true,
    }));
    const send = vi.fn().mockResolvedValue({ ok: true, emailId: "fixture" });
    expect(await runAccessNoticeMailJob({ rpc }, send)).toEqual({ accepted: 1, deferred: 0 });
    expect(send).toHaveBeenCalledTimes(1);
    const message = send.mock.calls[0][0];
    expect(message.idempotencyKey).toBe("access-notice/extension");
    if (kind === "campaign_extended") {
      expect(message.subject).toContain(locale === "en" ? "extended" : "مدّدنا");
    } else {
      expect(message.text).toContain("Entire platform");
      expect(message.text).toContain(locale === "en" ? "progress" : "محفوظ");
    }
    const when = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : "ar-EG", {
      dateStyle: "long",
      timeStyle: "short",
      timeZone: "Africa/Cairo",
    }).format(new Date(payload.ends_at));
    for (const field of [message.text, message.html]) {
      expect(field).toContain(when);
      expect(field).not.toContain(payload.title);
      expect(field).not.toMatch(/100 extra|100 سؤال|١٠٠ سؤال|November|نوفمبر/);
    }
  },
);
