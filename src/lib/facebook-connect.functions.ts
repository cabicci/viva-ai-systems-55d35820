import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdminRole } from "./admin-role.server";
import { z } from "zod";

export const facebookConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) =>
    z
      .discriminatedUnion("action", [
        z.object({ action: z.literal("start"), lang: z.enum(["en", "ar-EG"]) }),
        z.object({ action: z.literal("list") }),
        z.object({ action: z.literal("confirm"), id: z.string().regex(/^\d{1,22}$/) }),
      ])
      .parse(value),
  )
  .handler(async ({ context, data }) => {
    await assertAdminRole(context);
    const { getCookie, setCookie, getRequest, setResponseHeader } =
      await import("@tanstack/react-start/server");
    const { startFacebook, cookieName, cookieOptions, selectedPage, verifyPage } =
      await import("./support/facebook-connect.server");
    setResponseHeader("Cache-Control", "private, no-store");
    const secret = process.env.META_APP_SECRET;
    const token = process.env.META_PAGE_ACCESS_TOKEN;
    if (!secret || !token || getRequest().headers.get("origin") !== "https://masaarat.ai")
      return { status: "unavailable" as const };
    if (data.action === "start") {
      const result = startFacebook(context.userId, data.lang, secret);
      setCookie(cookieName, result.cookie, cookieOptions);
      return { status: "redirect" as const, url: result.url };
    }
    const page = selectedPage(getCookie(cookieName), context.userId, secret);
    if (!page) return { status: "expired" as const };
    if (data.action === "list") return { status: "choose" as const, page };
    if (page.id !== data.id || !(await verifyPage(data.id, token, secret)))
      return { status: "unverified" as const };
    setCookie(cookieName, "", { ...cookieOptions, maxAge: 0 });
    return { status: "connected" as const, page };
  });
