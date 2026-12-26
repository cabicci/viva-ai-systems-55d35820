import { createHmac, randomBytes } from "node:crypto";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@react-email/render";
import { RecoveryEmail } from "../email-templates/recovery";
import { recoveryCopy } from "../email-templates/recovery-copy";
import { resolveSignupProfile } from "../email-templates/signup-profile";
import { Route } from "../../routes/lovable/email/auth/webhook";

// Only the route wrapper and the profile database are replaced. The installed
// @lovable.dev packages verify, dispatch and send exactly as they do on the site.
const database = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@tanstack/react-router", () => ({ createFileRoute: () => (config: unknown) => config }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: database.rpc },
}));

const resetUrl = "https://auth.example.test/verify?token=safe&type=recovery";

describe("password recovery email", () => {
  it.each([
    ["ar-EG", "أهلًا", "اختار كلمة مرور جديدة", "ar", "rtl"],
    ["ar-MSA", "مرحبًا", "اختر كلمة مرور جديدة", "ar", "rtl"],
    ["ar-Gulf", "حيّاك الله", "اختر كلمة مرور جديدة", "ar", "rtl"],
    ["en", "Hello", "Choose a new password", "en", "ltr"],
  ] as const)(
    "renders the server profile in %s with its direction and reset link",
    async (locale, greeting, preview, lang, dir) => {
      const profile = await resolveSignupProfile(
        "sara@example.test",
        async (email) => {
          expect(email).toBe("sara@example.test");
          return [{ full_name: "Sara", preferred_locale: locale }];
        },
      );
      const html = await render(
        React.createElement(RecoveryEmail, {
          ...profile,
          confirmationUrl: resetUrl,
        }),
      );
      const doc = new DOMParser().parseFromString(html, "text/html");
      expect(
        Array.from(doc.querySelectorAll("p")).map((text) => text.textContent),
      ).toContain(`${greeting} Sara`);
      expect(doc.body.getAttribute("dir")).toBe(dir);
      doc.querySelectorAll("h1,p").forEach((text) => {
        expect((text as HTMLElement).style.direction).toBe(dir);
        expect((text as HTMLElement).style.textAlign).toBe(
          dir === "rtl" ? "right" : "left",
        );
      });
      expect(html).toContain(preview);
      expect(html).toContain(`lang="${lang}"`);
      expect(html).toContain(`dir="${dir}"`);
      expect(html).toContain(resetUrl.replaceAll("&", "&amp;"));
      expect(recoveryCopy(locale)?.subject).toBe(
        locale === "en"
          ? "Reset your password | Masaarat"
          : "إعادة تعيين كلمة المرور | مسارات",
      );
    },
  );

  it("keeps a bilingual recovery message and original link when profile lookup fails", async () => {
    const profile = await resolveSignupProfile(
      "sara@example.test",
      async () => {
        throw new Error("profile unavailable");
      },
    );
    expect(profile).toEqual({ name: null, locale: null });
    expect(recoveryCopy(profile.locale)).toBeNull();
    const html = await render(
      React.createElement(RecoveryEmail, {
        ...profile,
        confirmationUrl: resetUrl,
      }),
    );
    expect(html).toContain("Reset your password");
    expect(html).toContain("إعادة تعيين كلمة المرور");
    expect(html).toContain(resetUrl.replaceAll("&", "&amp;"));
    expect(html).not.toContain("Sara");
  });

  it("escapes the recipient name without modifying the recovery destination", async () => {
    const html = await render(
      React.createElement(RecoveryEmail, {
        name: "<script>alert(1)</script>",
        locale: "en",
        confirmationUrl: resetUrl,
      }),
    );
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain(resetUrl.replaceAll("&", "&amp;"));
  });
});

describe("signed recovery notice through the Auth email entrypoint", () => {
  const sendUrl = "https://send.example.test/email";
  const apiKey = randomBytes(32).toString("hex");
  const sentAt = Math.floor(Date.now() / 1000);
  const notice = {
    version: "1",
    type: "auth",
    run_id: "run-synthetic-1",
    data: { action_type: "recovery", email: "sara@example.test", url: resetUrl },
  };
  const unexpected: string[] = [];
  const send = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== sendUrl) {
      unexpected.push(url);
      throw new Error("Unexpected network request: " + url);
    }
    return new Response(JSON.stringify({ success: true }), { status: 200 });
  });

  /** Signs `signedBody` in the documented "timestamp.body" form, then delivers `body`. */
  const deliver = (signedBody: string, body = signedBody, timestamp = String(sentAt)) => {
    const digest = createHmac("sha256", apiKey).update(`${timestamp}.${signedBody}`).digest("hex");
    const { POST } = (
      Route as unknown as {
        server: { handlers: { POST: (context: { request: Request }) => Promise<Response> } };
      }
    ).server.handlers;
    return POST({
      request: new Request("https://site.example.test/lovable/email/auth/webhook", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-lovable-timestamp": timestamp,
          "x-lovable-signature": `sha256=${digest}`,
        },
        body,
      }),
    });
  };

  beforeEach(() => {
    unexpected.length = 0;
    send.mockClear();
    database.rpc.mockReset();
    database.rpc.mockResolvedValue({
      data: [{ full_name: "Sara", preferred_locale: "en" }],
      error: null,
    });
    vi.stubEnv("LOVABLE_API_KEY", apiKey);
    vi.stubEnv("LOVABLE_SEND_URL", sendUrl);
    vi.stubGlobal("fetch", send);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    // Counted separately: the SDK catches a thrown send error and answers 500.
    expect(unexpected).toEqual([]);
  });

  it("sends one recovery email for a correctly signed notice", async () => {
    const response = await deliver(JSON.stringify(notice));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, sent: true });
    expect(database.rpc).toHaveBeenCalledExactlyOnceWith("auth_signup_email_profile", {
      p_email: "sara@example.test",
    });
    expect(send).toHaveBeenCalledTimes(1);
    const init = send.mock.calls[0][1];
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(notice.run_id);
    const mail = JSON.parse(String(init?.body));
    expect(mail).toMatchObject({
      run_id: notice.run_id,
      to: "sara@example.test",
      label: "recovery",
      subject: "Reset your password | Masaarat",
    });
    expect(mail.html).toContain(resetUrl.replaceAll("&", "&amp;"));
  });

  it("rejects a body changed after signing, with the same key and time, before any effect", async () => {
    const changed = { ...notice, data: { ...notice.data, email: "other@example.test" } };
    const response = await deliver(JSON.stringify(notice), JSON.stringify(changed));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Invalid webhook signature" });
    expect(database.rpc).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("rejects a correctly signed notice older than five minutes before any effect", async () => {
    const body = JSON.stringify(notice);
    const response = await deliver(body, body, String(sentAt - 301));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Webhook timestamp outside tolerance window" });
    expect(database.rpc).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
});
