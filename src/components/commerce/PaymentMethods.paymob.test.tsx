import React from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { PaymentMethods } from "./PaymentMethods";
import { paymobCopy } from "@/lib/billing/paymob/copy";
import { commerceCopy } from "@/lib/commerce/copy";
import type { SupportedLocale } from "@/lib/locale/types";
const live = vi.hoisted(() => ({
  locale: "en" as SupportedLocale,
  command: vi.fn(),
  stripe: vi.fn(),
  paymob: vi.fn(),
  available: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: React.PropsWithChildren) => <a>{children}</a>,
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: live.locale }) }));
vi.mock("@/lib/commerce/commerce.functions", () => ({ commerceCommand: live.command }));
vi.mock("@/lib/billing/paymob/client", () => ({
  paymobAvailable: live.available,
  startPaymobCheckout: live.paymob,
}));
vi.mock("./ReceiptUpload", () => ({ ReceiptUpload: () => null }));
const page = (market: "EG" | "INTL" = "EG") => (
  <PaymentMethods packageKey="pro" interval="month" market={market} stripe={live.stripe}>
    Continue
  </PaymentMethods>
);
beforeEach(() => {
  live.locale = "en";
  live.available.mockReset().mockResolvedValue(true);
  live.stripe.mockReset();
  live.paymob.mockReset().mockRejectedValue(new Error("PAYMOB_REVIEW_REQUIRED"));
  live.command.mockReset().mockImplementation(async ({ data }) =>
    data.action === "methods"
      ? [
          {
            code: "instapay",
            enabled: true,
            currencies: ["EGP"],
            destination: "fixture",
            instructions: "fixture",
          },
        ]
      : { original_minor: 16900, final_minor: 16900, currency: "EGP" },
  );
});
afterEach(cleanup);
describe("Paymob alongside existing payment choices", () => {
  it("does not enable Paymob when unavailable, and leaves Stripe usable", async () => {
    live.available.mockResolvedValue(false);
    render(page());
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(screen.queryByRole("option", { name: paymobCopy("en").method })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(live.stripe).toHaveBeenCalledTimes(1));
    expect(live.paymob).not.toHaveBeenCalled();
  });
  it("does not offer EGP Paymob for the international market", async () => {
    render(page("INTL"));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
    expect(live.available).not.toHaveBeenCalled();
    expect(screen.queryByRole("option", { name: paymobCopy("en").method })).toBeNull();
  });
  it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"] as const)(
    "keeps a failed attempt key, requires billing details, and never falls back to another rail in %s",
    async (locale) => {
      live.locale = locale;
      render(page());
      const pm = paymobCopy(locale);
      const w = commerceCopy(locale);
      await screen.findByRole("option", { name: pm.method });
      fireEvent.change(screen.getByRole("combobox"), { target: { value: "paymob" } });
      fireEvent.click(screen.getByRole("button", { name: w.quote }));
      await screen.findByText(new RegExp(w.original));
      expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
      for (const [label, value] of [
        [pm.firstName, "Fixture"],
        [pm.lastName, "Customer"],
        [pm.phone, "+201000000000"],
      ]) {
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
      }
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      await screen.findByText(pm.review);
      expect(live.paymob).toHaveBeenCalledTimes(1);
      expect(live.paymob.mock.calls[0][0].selection).not.toHaveProperty("amountMinor");
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
      await waitFor(() => expect(live.paymob).toHaveBeenCalledTimes(2));
      expect(live.paymob.mock.calls[0][0].selection.key).toBe(
        live.paymob.mock.calls[1][0].selection.key,
      );
      expect(live.stripe).not.toHaveBeenCalled();
      expect(live.command.mock.calls.some(([arg]) => arg.data.action === "create_order")).toBe(
        false,
      );
    },
  );
});
