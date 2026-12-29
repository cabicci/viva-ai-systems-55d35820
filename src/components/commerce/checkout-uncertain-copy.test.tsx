import React from "react";
import { render, screen, within, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { StripeCheckoutButtons } from "@/components/billing/StripeCheckoutButtons";
import { CommercialPurchases } from "@/components/billing/CommercialPurchases";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { getKidsCheckoutCopy } from "@/lib/kids/checkout-copy";
import { getUiString } from "@/lib/locale/ui-strings";
import type { SupportedLocale } from "@/lib/locale/types";

// Customer copy, translations and the checkout client are real here. Only the
// account, catalogue, router and network are synthetic.
const live = vi.hoisted(() => ({ locale: "en" as string, command: vi.fn(), transport: vi.fn() }));
vi.mock("@/lib/commerce/purchase-policy", () => ({ PAID_PURCHASES_PAUSED: false }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: React.PropsWithChildren) => <a>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    error: null,
    data:
      queryKey[0] === "commercial-purchase-options"
        ? {
            curricula: [{ area: "technical", course: "furniture", title: "Synthetic curriculum" }],
            children: [],
          }
        : [],
  }),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({ user: { id: "55555555-5555-4555-8555-555555555502" }, loading: false }),
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: live.locale }) }));
vi.mock("@/lib/locale/use-locale-link-search", () => ({
  useLocaleLinkSearch: () => () => ({ locale: live.locale }),
}));
vi.mock("@/lib/commerce/commerce.functions", () => ({
  commerceCommand: live.command,
  uploadCommerceReceipt: vi.fn(),
  readCommerceReceipt: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { access_token: "synthetic-session" } } }),
    },
    functions: {
      invoke: () => {
        throw new Error("Unexpected direct provider call");
      },
    },
  },
}));

// Approved wording, kept literal so that a change to it needs its own review.
const UNCERTAIN: Record<SupportedLocale, string> = {
  "ar-EG": "لسه ما اتأكدناش من نتيجة الدفع. ما تدفعش تاني قبل ما تتأكد من حالة الطلب.",
  "ar-MSA": "لم نتأكد بعد من نتيجة الدفع. لا تدفع مرة أخرى قبل التحقق من حالة الطلب.",
  "ar-Gulf": "للحين ما تأكدنا من نتيجة الدفع. لا تدفع مرة ثانية قبل ما تتأكد من حالة الطلب.",
  en: "We couldn't confirm the payment outcome. Please check your order status before making another payment.",
};
const locales = Object.keys(UNCERTAIN) as SupportedLocale[];
const purchases = ["subscription", "curriculum", "top-up"] as const;
type Purchase = (typeof purchases)[number];

const FAILED: Record<SupportedLocale, string> = {
  "ar-EG": "مقدرناش نكمّل طلب الدفع ده. لو ليك محاولة سابقة، اتأكد من نتيجتها الأول.",
  "ar-MSA": "تعذّر إكمال طلب الدفع هذا. إن كانت لديك محاولة سابقة، فتحقق من نتيجتها أولًا.",
  "ar-Gulf": "ما قدرنا نكمل طلب الدفع هذا. لو عندك محاولة سابقة، تأكد من نتيجتها أول.",
  en: "We couldn't complete this payment request. If you made an earlier attempt, check its result first.",
};
/** Words that deny a charge or invite the customer to pay again. */
const DENIAL_OR_RETRY = /charged|try|again|later|خصم|(^|\s)(حاول|جرّب|جرب)|لاحق|تاني|مرة/i;

function respond(mode: () => Response, checkout: () => Response) {
  live.transport.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (input === "/api/billing/mode?intent=checkout" && !init?.method) return mode();
    if (input === "/api/stripe-live/checkout" && init?.method === "POST") return checkout();
    throw new Error("Unexpected request");
  });
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const liveMode = () => json(200, { mode: "live" });
const offline = (): never => {
  throw new TypeError("Synthetic offline");
};
const checkoutPosts = () =>
  live.transport.mock.calls.filter(([input]) => input === "/api/stripe-live/checkout").length;

async function payByCard(purchase: Purchase, locale: SupportedLocale) {
  live.locale = locale;
  const w = commercialCopy(locale);
  let confirm: string = w.buy;
  if (purchase === "subscription") {
    confirm = getKidsCheckoutCopy(locale).adultOnly;
    render(<StripeCheckoutButtons plan="pro" variant="outline" />);
    fireEvent.click(
      screen.getByRole("button", { name: getUiString(locale, "pricing.cta.payMonthly") }),
    );
  } else {
    render(<CommercialPurchases area="technical" />);
    if (purchase === "curriculum")
      fireEvent.change(screen.getByRole("combobox", { name: w.curriculum }), {
        target: { value: "furniture" },
      });
    const heading = purchase === "curriculum" ? w.lifetime : w.topup;
    const article = screen.getByRole("heading", { name: heading }).closest("article")!;
    fireEvent.click(within(article).getByRole("button", { name: w.buy }));
  }
  const dialog = within(await screen.findByRole("dialog"));
  // The inventory status must be gone, so the only alert left is the card result.
  await waitFor(() => expect(dialog.queryByRole("status")).toBeNull());
  expect(dialog.queryByRole("alert")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: confirm }));
  return (await dialog.findByRole("alert")).textContent;
}

beforeEach(() => {
  live.transport.mockReset();
  live.command.mockReset().mockImplementation(async ({ data }) => {
    if (data.action === "methods") return [];
    throw new Error("Unexpected financial command");
  });
  vi.stubGlobal("fetch", live.transport);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each(locales)("Card result wording in %s", (locale) => {
  describe.each(purchases)("%s", (purchase) => {
    it.each([
      ["the reply is lost after the request was sent", offline],
      [
        "the server cannot tell whether checkout was created",
        () => json(503, { error: "LIVE_CHECKOUT_UNAVAILABLE" }),
      ],
    ])("asks the customer to check the order when %s", async (_name, checkout) => {
      respond(liveMode, checkout);
      const message = await payByCard(purchase, locale);
      expect(checkoutPosts()).toBe(1);
      expect(message).toBe(UNCERTAIN[locale]);
    });

    it("uses the neutral message when the server confirms card checkout is off", async () => {
      respond(liveMode, () => json(503, { error: "STRIPE_LIVE_CHECKOUT_DISABLED" }));
      const message = await payByCard(purchase, locale);
      expect(checkoutPosts()).toBe(1);
      expect(message).toBe(FAILED[locale]);
      expect(message).not.toMatch(DENIAL_OR_RETRY);
    });

    it("uses the neutral message when the connection drops before any request", async () => {
      respond(offline, () => {
        throw new Error("Checkout must not be requested");
      });
      const message = await payByCard(purchase, locale);
      expect(checkoutPosts()).toBe(0);
      expect(message).toBe(FAILED[locale]);
      expect(message).not.toMatch(DENIAL_OR_RETRY);
    });
  });
});
