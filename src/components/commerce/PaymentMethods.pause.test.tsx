import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { commerceCopy, formatAmount } from "@/lib/commerce/copy";
import { offerCopy } from "@/lib/commerce/offer-copy";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import { PaymentMethods } from "./PaymentMethods";
import { purchasePauseCopy } from "./purchase-pause-copy";

const state = vi.hoisted(() => ({
  firstRelease: false,
  locale: "en" as SupportedLocale,
  command: vi.fn(),
  stripe: vi.fn(),
  checkout: vi.fn(),
}));

vi.mock("@/lib/commerce/purchase-policy", () => ({
  PAID_PURCHASES_PAUSED: true,
  get PRO_MONTH_INSTAPAY_OPEN() {
    return state.firstRelease;
  },
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: state.locale }) }));
vi.mock("@/lib/commerce/commerce.functions", () => ({ commerceCommand: state.command }));
vi.mock("./ReceiptUpload", () => ({ ReceiptUpload: () => null }));
vi.mock("@/lib/billing/checkout-client", () => ({
  resolveCheckoutUrl: state.checkout,
  billingUnavailableMessage: () => "No checkout",
}));

const paid = {
  original_minor: 10000,
  final_minor: 9000,
  currency: "EGP",
  offer_kind: "percent",
  live_stripe_available: true,
};
const complimentary = {
  ...paid,
  final_minor: 0,
  offer_kind: "complimentary",
  live_stripe_available: false,
  phone_required: true,
};

beforeEach(() => {
  state.firstRelease = false;
  state.locale = "en";
  state.command.mockReset().mockImplementation(async ({ data }) => {
    if (data.action === "methods") return [];
    if (data.action === "one_time_quote") return paid;
    if (data.action === "quote") {
      switch (data.data.code) {
        case "FREE":
          return complimentary;
        case "INVALID":
          throw new Error("COMMERCE_OFFER_INELIGIBLE");
        case "BAD-ZERO":
          return { ...paid, final_minor: 0 };
        default:
          return data.data.code ? paid : { ...paid, final_minor: paid.original_minor };
      }
    }
    if (data.action === "create_order" && data.data.method === "admin") {
      return {
        id: "synthetic-order",
        reference: "LAB-FREE",
        review_status: "confirmed",
        final_minor: 0,
        currency: "EGP",
      };
    }
    throw new Error("Unexpected order");
  });
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network forbidden")));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function review(code: string) {
  const w = commerceCopy(state.locale);
  fireEvent.change(screen.getByLabelText(offerCopy(state.locale).code), {
    target: { value: code },
  });
  fireEvent.click(screen.getByRole("button", { name: w.quote }));
}

function actions() {
  return state.command.mock.calls.map(([input]) => input.data.action);
}

function noPayment() {
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Pay now" })).toBeNull();
  expect(state.checkout).not.toHaveBeenCalled();
  expect(state.stripe).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
}

it.each(SUPPORTED_LOCALES)(
  "keeps free activation available without InstaPay or any payment inventory in %s",
  async (locale) => {
    state.locale = locale;
    const copy = purchasePauseCopy(locale);
    const w = commerceCopy(locale);
    const phone = offerCopy(locale).phone;
    render(
      <PaymentMethods
        packageKey="academic"
        market="EG"
        interval="month"
        initialMethod="instapay"
        stripe={state.stripe}
        checkout={{ title: "Academic", summary: <p>Plan summary</p> }}
      >
        Pay now
      </PaymentMethods>,
    );
    expect(copy.month).not.toEqual(copy.year);
    fireEvent.click(screen.getByRole("button", { name: copy.review }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveAccessibleName(`${copy.title} — Academic`);
    expect(dialog).toHaveAccessibleDescription(copy.notice);
    expect(screen.getByText(copy.codeHint)).toBeVisible();
    expect(screen.queryByLabelText(w.code)).toBeNull();
    expect(screen.getByLabelText(offerCopy(locale).code)).toBeVisible();
    expect(screen.getByText("Plan summary")).toBeVisible();
    expect(screen.queryByLabelText(phone)).toBeNull();
    expect(actions()).toEqual([]);
    noPayment();

    fireEvent.click(screen.getByRole("button", { name: w.quote }));
    const amount = formatAmount(paid.final_minor, paid.currency, locale).replace(/\s+/g, " ");
    const original = formatAmount(paid.original_minor, paid.currency, locale);
    expect(await screen.findByText(original.replace(/\s+/g, " "))).toBeVisible();
    expect(actions()).toEqual(["quote"]);
    noPayment();

    review("PARTIAL");
    expect(await screen.findByText(amount)).toBeVisible();
    expect(screen.queryByRole("button", { name: copy.activate })).toBeNull();
    expect(actions()).toEqual(["quote", "quote"]);
    noPayment();

    review("FREE");
    expect(await screen.findByRole("button", { name: copy.activate })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(offerCopy(locale).code), { target: { value: "" } });
    expect(screen.queryByRole("button", { name: copy.activate })).toBeNull();
    expect(screen.queryByLabelText(phone)).toBeNull();
    noPayment();

    review("FREE");
    const activate = await screen.findByRole("button", { name: copy.activate });
    fireEvent.change(screen.getByLabelText(phone), { target: { value: "+12025550123" } });
    expect(activate).toBeEnabled();
    fireEvent.click(activate);
    expect(await screen.findByText("LAB-FREE")).toBeVisible();
    expect(dialog).toHaveTextContent(
      locale === "en" ? "Free order confirmed" : "تم تأكيد الطلب مجانًا",
    );
    expect(dialog).not.toHaveTextContent(/Payment confirmed|الدفع مؤكد/);
    expect(w.confirmed).toBe(locale === "en" ? "Payment confirmed" : "الدفع مؤكد");
    expect(actions()).toEqual(["quote", "quote", "quote", "quote", "create_order"]);
    expect(state.command).toHaveBeenLastCalledWith({
      data: {
        action: "create_order",
        data: {
          package: "academic",
          market: "EG",
          billing_interval: "month",
          method: "admin",
          code: "FREE",
          renewal: false,
          phone: "+12025550123",
          key: expect.any(String),
        },
      },
    });
    noPayment();
  },
);

it.each(["INVALID", "BAD-ZERO"])("refuses %s on the inline code form", async (code) => {
  const copy = purchasePauseCopy("en");
  render(
    <PaymentMethods packageKey="kids" market="EG" interval="year" stripe={state.stripe}>
      Pay now
    </PaymentMethods>,
  );
  expect(screen.getByRole("status")).toHaveTextContent(copy.notice);
  review(code);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    code === "INVALID" ? offerCopy("en").invalidOffer : commerceCopy("en").error,
  );
  expect(screen.queryByRole("button", { name: copy.activate })).toBeNull();
  expect(actions()).toEqual(["quote"]);
  noPayment();
});

it.each(["lifetime_course", "question_topup"] as const)(
  "reviews the price of %s without offering a purchase",
  async (kind) => {
    render(
      <PaymentMethods oneTime={{ kind, wallet_scope: "account" }} market="EG" stripe={state.stripe}>
        Pay now
      </PaymentMethods>,
    );
    const w = commerceCopy("en");
    expect(screen.queryByLabelText(w.code)).toBeNull();
    expect(screen.queryByLabelText(offerCopy("en").code)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: w.quote }));
    const price = formatAmount(paid.final_minor, paid.currency, "en").replace(/\s+/g, " ");
    expect(await screen.findByText(`${w.amount}: ${price}`)).toBeVisible();
    expect(actions()).toEqual(["one_time_quote"]);
    expect(screen.getAllByRole("button")).toHaveLength(1);
    noPayment();
  },
);

it("does not ask a fully covered monthly buyer to transfer money", async () => {
  state.firstRelease = true;
  state.locale = "ar-EG";
  const w = commerceCopy(state.locale);
  render(
    <PaymentMethods
      packageKey="pro"
      interval="month"
      market="EG"
      corePricing
      stripe={state.stripe}
      checkout={{ title: "Pro" }}
    >
      Review month
    </PaymentMethods>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Review month" }));
  const start = await screen.findByRole("button", { name: "اعرض بيانات التحويل" });
  expect(start).toBeDisabled();
  review("FREE");
  const activate = await screen.findByRole("button", {
    name: purchasePauseCopy(state.locale).activate,
  });
  expect(screen.queryByText(w.instapay, { exact: false })).toBeNull();
  expect(screen.queryByText(w.receiptNote)).toBeNull();
  fireEvent.change(screen.getByLabelText(offerCopy(state.locale).phone), {
    target: { value: "+12025550123" },
  });
  fireEvent.click(activate);
  expect(await screen.findByText("LAB-FREE")).toBeVisible();
  expect(screen.queryByText(w.instapay, { exact: false })).toBeNull();
  noPayment();
});
