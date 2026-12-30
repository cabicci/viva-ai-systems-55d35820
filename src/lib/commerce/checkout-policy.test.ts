import { randomUUID } from "node:crypto";
import { stripeSelection } from "./stripe-selection";
import { quoteRequest, orderRequest, paymentRoute } from "./checkout-order";
import { describe, expect, it, vi } from "vitest";
import { checkoutPolicy } from "./checkout-policy";
import { checkoutMethods, transferCodes } from "./payment-catalog";
import { packageSchema, parseCommand, type PaymentMethod } from "./contracts";
import { paymentOptions } from "./payment-methods";

const flags = vi.hoisted(() => ({ PAID_PURCHASES_PAUSED: true, PRO_MONTH_INSTAPAY_OPEN: false }));
vi.mock("./purchase-policy", () => flags);
const transfer: PaymentMethod = {
  code: "bank",
  enabled: true,
  currencies: ["EGP", "USD"],
  destination: "Fixture",
  instructions: "Fixture",
};
describe("shared payment availability", () => {
  it("keeps the release restriction separate from the list of plans", () => {
    for (const plan of packageSchema.options)
      for (const period of ["month", "year"] as const)
        for (const market of ["EG", "INTL"] as const) {
          const policy = () => checkoutPolicy(true, plan, market, period);
          flags.PAID_PURCHASES_PAUSED = true;
          flags.PRO_MONTH_INSTAPAY_OPEN = false;
          expect(policy().methods).toEqual([]);
          flags.PRO_MONTH_INSTAPAY_OPEN = true;
          expect(policy().methods).toEqual(
            plan === "pro" && market === "EG" && period === "month" ? ["instapay"] : [],
          );
          expect(checkoutPolicy(false, plan, market, period).methods).toEqual([]);
          flags.PAID_PURCHASES_PAUSED = false;
          expect(policy().methods).toEqual(checkoutMethods);
        }
  });
  it("requires transfer instructions and the right currency, and never allows Paymob", () => {
    const methods = [...transferCodes, "paymob"].map((code) => ({ ...transfer, code }));
    const eg = paymentOptions(methods, "EGP", checkoutMethods);
    for (const code of transferCodes) expect(eg.available(code)).toBe(true);
    expect(eg.available("paymob")).toBe(false);
    const usd = paymentOptions(methods, "USD", checkoutMethods);
    expect(usd.available("instapay")).toBe(false);
    expect(usd.available("wallet")).toBe(false);
    expect(usd.available("bank")).toBe(true);
    for (const bad of [
      { enabled: false },
      { instructions: " " },
      { destination: "" },
      { currencies: ["USD"] },
    ]) {
      expect(
        paymentOptions([{ ...transfer, ...bad }], "EGP", checkoutMethods).available("bank"),
      ).toBe(false);
    }
    expect(paymentOptions(methods, "EGP", ["instapay"]).available("stripe")).toBe(false);
  });
});

const key = randomUUID();
it("uses the same selected term and assistant for pricing, transfer and card", () => {
  for (const assistant of [false, true]) {
    const selected = {
      packageKey: "academic",
      market: "EG",
      interval: "month",
      academicAssistant: assistant,
      renewal: false,
    } as const;
    const request = quoteRequest(selected, "SAVE");
    const expected = {
      package: "academic",
      market: "EG",
      billing_interval: "month",
      renewal: false,
      code: "SAVE",
      ...(assistant ? { academicAssistant: true } : {}),
    };
    expect(request).toEqual({ action: "quote", data: expected });
    expect(stripeSelection("academic", "EG", "month", "ar-EG", assistant)).toEqual({
      product: "academic",
      marketCode: "EG",
      billingInterval: "month",
      academicAssistant: assistant,
      locale: "ar-EG",
    });
    for (const method of transferCodes) {
      const order = orderRequest(request, method, key);
      expect(order).toEqual({ action: "create_order", data: { ...expected, method, key } });
      expect(parseCommand(order).data).toEqual(order.data);
    }
  }
});
it("never sends a course, child or wallet through the subscription shape", () => {
  const item = {
    kind: "lifetime_course",
    wallet_scope: "family",
    course: "course-1",
    area: "kids",
    child_id: key,
  } as const;
  const q = quoteRequest({ oneTime: item }, "");
  const o = orderRequest(q, "bank", key);
  expect(o).toEqual({
    action: "create_one_time_order",
    data: { ...item, code: "", method: "bank", key },
  });
  expect(parseCommand(o).data).toEqual(o.data);
  expect(() => orderRequest(q, "admin", key)).toThrow();
});
it("requires a verified discount to grant, and a current quote for a transfer", () => {
  const base = {
    decision: "unquoted",
    oneTime: false,
    method: "bank",
    available: true,
    hasCode: false,
    cardOffer: false,
    limited: false,
  } as const;
  expect(paymentRoute(base).kind).toBe("blocked");
  expect(paymentRoute({ ...base, decision: "collect" })).toEqual({ kind: "order", method: "bank" });
  expect(paymentRoute({ ...base, decision: "collect", method: "paymob" }).kind).toBe("blocked");
  expect(paymentRoute({ ...base, decision: "activate", available: false, hasCode: true })).toEqual({
    kind: "order",
    method: "admin",
  });
  expect(paymentRoute({ ...base, decision: "invalid", hasCode: true }).kind).toBe("blocked");
  expect(paymentRoute({ ...base, decision: "collect", method: "stripe", hasCode: true }).kind).toBe(
    "blocked",
  );
  expect(
    paymentRoute({ ...base, decision: "collect", method: "stripe", hasCode: true, cardOffer: true })
      .kind,
  ).toBe("card_offer");
});

it("uses explicit card settings while retaining the legacy server check with no row", () => {
  const stripe = { ...transfer, code: "stripe", destination: "", instructions: "" };
  expect(paymentOptions([stripe], "EGP", checkoutMethods).available("stripe")).toBe(true);
  expect(paymentOptions([], "EGP", checkoutMethods).available("stripe")).toBe(true);
  expect(
    paymentOptions([{ ...stripe, enabled: false }], "EGP", checkoutMethods).available("stripe"),
  ).toBe(false);
  expect(
    paymentOptions([{ ...stripe, currencies: ["EGP"] }], "USD", checkoutMethods).available(
      "stripe",
    ),
  ).toBe(true);
});
