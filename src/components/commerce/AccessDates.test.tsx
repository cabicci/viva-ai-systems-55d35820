// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Entitlement } from "@/lib/commerce/contracts";
import { commerceCopy } from "@/lib/commerce/copy";
import { orderAccess } from "@/lib/commerce/order-access";
import { AccessDates } from "./AccessDates";

const order = {
  id: "order",
  user_id: "buyer",
  package: "pro",
  review_status: "confirmed",
} as const;
const access: Entitlement = {
  id: "right",
  order_id: order.id,
  grant_id: null,
  user_id: order.user_id,
  package: order.package,
  starts_at: "2027-01-31T22:15:30.000Z",
  ends_at: "2027-02-28T22:15:30.000Z",
  revoked_at: null,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it.each([
  ["ar-EG", "مدة اشتراكك لسه ما بدأتش.", "بتوقيت القاهرة"],
  ["ar-MSA", "لم تبدأ مدة اشتراكك بعد.", "بتوقيت القاهرة"],
  ["ar-Gulf", "مدة اشتراكك ما بدأت للحين.", "بتوقيت القاهرة"],
  ["en", "Your subscription has not started yet.", "Cairo time"],
] as const)("shows Cairo dates and state in %s", (locale, future, zone) => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse(access.starts_at) - 1);
  const w = commerceCopy(locale);
  const content = (
    <p>
      {w.noAutopay} <a href="/pricing">{w.renew}</a>
    </p>
  );
  const page = render(
    <AccessDates access={access} locale={locale} renewal={{ interval: "month", content }} />,
  );
  expect(page.getByText(future)).toBeVisible();
  expect(page.queryByRole("link")).toBeNull();
  expect(page.queryByText(w.noAutopay)).toBeNull();
  expect(page.container).toHaveTextContent(zone);
  const times = page.container.querySelectorAll("time");
  expect(times).toHaveLength(2);
  for (const [i, iso] of [access.starts_at, access.ends_at].entries()) {
    const date = new Date(iso);
    const options = { timeZone: "Africa/Cairo" };
    expect(times[i].dateTime).toBe(iso);
    const language = locale === "en" ? "en" : "ar-EG";
    expect(times[i].textContent).toContain(date.toLocaleDateString(language, options));
    expect(times[i].textContent).toContain(date.toLocaleTimeString(language, options));
  }
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(page.queryByText(future)).toBeNull();
  expect(page.getByText(commerceCopy(locale).active)).toBeVisible();
  expect(page.getByRole("link", { name: w.renew })).toBeVisible();
  expect(page.getByText(w.noAutopay)).toBeVisible();
  // The 28-day interval crosses the maximum delay of a single browser timer.
  act(() => {
    vi.advanceTimersByTime(Date.parse(access.ends_at) - Date.parse(access.starts_at) - 1);
  });
  expect(page.getByText(commerceCopy(locale).active)).toBeVisible();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(page.getByText(commerceCopy(locale).expired)).toBeVisible();
  expect(page.getByRole("link", { name: w.renew })).toBeVisible();
  expect(page.getByText(w.noAutopay)).toBeVisible();
});

it("waits for the exact end of annual access before showing renewal", () => {
  vi.useFakeTimers();
  const annual = { ...access, ends_at: "2028-01-31T22:15:30.000Z" };
  vi.setSystemTime(Date.parse(annual.ends_at) - 1);
  const w = commerceCopy("en");
  const content = (
    <p>
      {w.noAutopay} <a href="/pricing">{w.renew}</a>
    </p>
  );
  const page = render(
    <AccessDates access={annual} locale="en" renewal={{ interval: "year", content }} />,
  );
  expect(page.getByText(w.active)).toBeVisible();
  expect(page.queryByRole("link")).toBeNull();
  expect(page.queryByText(w.noAutopay)).toBeNull();
  act(() => {
    vi.advanceTimersByTime(1);
  });
  expect(page.getByText(w.expired)).toBeVisible();
  expect(page.getByRole("link", { name: w.renew })).toBeVisible();
  expect(page.getByText(w.noAutopay)).toBeVisible();
});

it("cancels the pending boundary when the receipt closes", () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.setSystemTime(Date.parse(access.starts_at) - 1);
  const page = render(<AccessDates access={access} locale="en" />);
  expect(vi.getTimerCount()).toBe(1);
  page.unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("uses only the buyer's unique entitlement for this confirmed order", () => {
  const other = { ...access, order_id: "elsewhere" };
  expect(orderAccess(order, [other, access], "buyer")).toBe(access);
  expect(orderAccess(order, [other], "buyer")).toBeUndefined();
  expect(orderAccess(order, [access], "another")).toBeUndefined();
  expect(orderAccess(order, [{ ...access, user_id: "another" }], "buyer")).toBeUndefined();
  expect(orderAccess(order, [{ ...access, package: "kids" }], "buyer")).toBeUndefined();
  expect(orderAccess(order, [access, { ...access, id: "second" }], "buyer")).toBeUndefined();
  expect(orderAccess({ ...order, review_status: "pending" }, [access], "buyer")).toBeUndefined();
});

it("requires the same linked grant when there is no direct order id", () => {
  const grant = { ...access, order_id: null, grant_id: "grant" };
  expect(orderAccess(order, [grant], "buyer")).toBeUndefined();
  expect(orderAccess({ ...order, entitlement: grant }, [grant], "buyer")).toBe(grant);
});

it("never labels revoked or invalid dates as active", () => {
  const revoked = { ...access, revoked_at: access.starts_at };
  const page = render(<AccessDates access={revoked} locale="en" />);
  expect(page.getByText(commerceCopy("en").revoked)).toBeVisible();
  expect(page.container.querySelector("time")).toBeNull();
  page.rerender(<AccessDates access={{ ...access, ends_at: "unknown" }} locale="en" />);
  expect(page.container).toBeEmptyDOMElement();
});
