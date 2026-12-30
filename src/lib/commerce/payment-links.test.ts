// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { redirect, isRedirect } from "@tanstack/react-router";
import { guardPaymentLink, parsePaymentLoginSearch, parsePaymentSearch } from "./payment-links";
const order = "00000000-0000-4000-8000-000000000009";
describe("private payment deep links", () => {
  it.each(["customer", "admin"] as const)(
    "returns a signed-out %s to the same order after login",
    async (paymentView) => {
      const guard = vi.fn().mockRejectedValue(redirect({ to: "/login" }));
      try {
        await guardPaymentLink(guard, order, paymentView);
        throw new Error("expected redirect");
      } catch (error) {
        expect(isRedirect(error)).toBe(true);
        if (!isRedirect(error)) throw error;
        expect(error.options).toMatchObject({ to: "/login", search: { order, paymentView } });
        expect(
          parsePaymentLoginSearch(error.options.search as unknown as Record<string, unknown>),
        ).toEqual({
          order,
          paymentView,
        });
      }
    },
  );
  it.each(["customer", "admin"] as const)(
    "preserves supported language and only the intended %s order on login",
    async (view) => {
      for (const locale of ["en", "ar-MSA", "ar-Gulf", "ar-EG"]) {
        for (const id of [undefined, order]) {
          const search = parsePaymentSearch({ order: id, locale, returnTo: "//other.example" });
          const guard = vi.fn().mockRejectedValue(redirect({ to: "/login" }));
          const expected = id ? { locale, order: id, paymentView: view } : { locale };
          try {
            await guardPaymentLink(guard, search.order, view, search.locale);
            throw new Error("expected redirect");
          } catch (error) {
            if (!isRedirect(error)) throw error;
            expect(error.options.to).toBe("/login");
            expect(error.options.search).toEqual(expected);
            expect(parsePaymentSearch(expected)).toEqual({ locale, order: id });
          }
        }
      }
    },
  );
  it("rejects invalid languages and leaves the default login and MFA redirects alone", async () => {
    expect(parsePaymentSearch({ locale: "//other.example", order })).toEqual({ order });
    for (const locale of ["//other.example", undefined]) {
      const login = redirect({ to: "/login" });
      await expect(
        guardPaymentLink(vi.fn().mockRejectedValue(login), undefined, "admin", locale),
      ).rejects.toMatchObject({ options: { to: "/login", search: {}, replace: true } });
    }
    const mfa = redirect({ to: "/account" });
    await expect(
      guardPaymentLink(vi.fn().mockRejectedValue(mfa), order, "admin", "en"),
    ).rejects.toBe(mfa);
  });
  it.each([
    ["fr-XX", "not-a-uuid", {}],
    ["en", "not-a-uuid", { locale: "en" }],
    ["fr-XX", order, { order, paymentView: "customer" }],
  ] as const)(
    "filters the original query %s / %s even if the router merges it back",
    async (locale, id, expected) => {
      const guard = vi.fn().mockRejectedValue(redirect({ to: "/login" }));
      try {
        await guardPaymentLink(guard, id, "customer", locale);
        throw new Error("expected redirect");
      } catch (error) {
        if (!isRedirect(error)) throw error;
        expect(error.options.search).toEqual(expected);
      }
    },
  );
  it("preserves authorization failures and non-admin redirects", async () => {
    const denied = redirect({ to: "/dashboard" });
    await expect(
      guardPaymentLink(
        async () => {
          throw denied;
        },
        order,
        "admin",
      ),
    ).rejects.toBe(denied);
    const failure = new Error("denied");
    await expect(
      guardPaymentLink(
        async () => {
          throw failure;
        },
        order,
        "customer",
      ),
    ).rejects.toBe(failure);
    const allow = vi.fn().mockResolvedValue(undefined);
    await guardPaymentLink(allow, order, "admin");
    expect(allow).toHaveBeenCalledOnce();
  });
  it.each([
    "https://evil.example",
    "//evil.example",
    "../admin",
    "javascript:alert(1)",
    "not-a-uuid",
  ])("rejects arbitrary return destinations: %s", (invalid) => {
    expect(parsePaymentSearch({ order: invalid }).order).toBeUndefined();
    expect(parsePaymentLoginSearch({ order, paymentView: invalid })).toEqual({});
    expect(parsePaymentLoginSearch({ order: invalid, paymentView: "admin" })).toEqual({});
  });
});
