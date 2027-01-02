import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { CustomerLookup } from "./CustomerLookup";

const find = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/admin-account-summary.functions", () => ({ findCustomer: find }));
afterEach(() => {
  cleanup();
  find.mockReset();
});
const email = "member@example.test";
const card = {
  email,
  status: "registered",
  packagesLimited: false,
  sources: [
    {
      kind: "discount_card",
      status: "scheduled",
      product: "Basics",
      targets: ["ai"],
      startsAt: "2027-02-10T00:00:00Z",
      endsAt: "2027-03-10T00:00:00Z",
      permanent: false,
      child: false,
    },
    {
      kind: "lifetime",
      status: "active",
      product: "lifetime_course",
      targets: ["academic:writing"],
      permanent: true,
      child: true,
    },
    {
      kind: "free_window",
      status: "active",
      product: "free_access",
      targets: ["platform"],
      endsAt: "2027-02-10T00:00:00Z",
      permanent: false,
      child: false,
    },
  ],
};
it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const)(
  "identifies limited visibility without denying existing rights (%s)",
  async (locale) => {
    find.mockResolvedValueOnce({ ...card, status: "blocked", packagesLimited: true, sources: [] });
    render(
      <LocaleProvider initialLocale={locale}>
        <CustomerLookup admin="admin" />
      </LocaleProvider>,
    );
    submit();
    expect(
      await screen.findByText(/package details are unavailable|بعض بيانات الباقات/),
    ).toBeVisible();
    expect(screen.queryByText(/No access records|لا توجد حقوق/)).toBeNull();
  },
);
function submit() {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: email } });
  fireEvent.click(screen.getByRole("button"));
}
it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const)(
  "labels the account's independent sources (%s)",
  async (locale) => {
    const en = locale === "en";
    find.mockResolvedValueOnce(card);
    render(
      <LocaleProvider initialLocale={locale}>
        <CustomerLookup admin="admin" />
      </LocaleProvider>,
    );
    expect(find).not.toHaveBeenCalled();
    submit();
    expect(await screen.findByText(email)).toBeVisible();
    expect(find).toHaveBeenCalledWith({ data: { email, expectedAdmin: "admin" } });
    expect(screen.getByText(en ? "Free period" : "فترة مجانية")).toBeVisible();
    expect(screen.getByText(en ? "Full discount card" : "بطاقة خصم ١٠٠٪")).toBeVisible();
    expect(screen.getByText(en ? "Scheduled" : "قادم")).toBeVisible();
    expect(screen.getByText(en ? "Permanent" : "دائم")).toBeVisible();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "another@example.test" } });
    expect(screen.queryByText(email)).toBeNull();
  },
);
it("separates errors, unknown addresses, and accounts without sources", async () => {
  find
    .mockRejectedValueOnce(Error("offline"))
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ ...card, sources: [] });
  render(
    <LocaleProvider initialLocale="en">
      <CustomerLookup admin="admin" />
    </LocaleProvider>,
  );
  submit();
  expect(await screen.findByRole("alert")).toHaveTextContent("unavailable");
  submit();
  expect(await screen.findByText("No account with this email.")).toBeVisible();
  submit();
  expect(await screen.findByText("No access records for this account.")).toBeVisible();
});
it("discards a lookup if the operator edits the address during loading", async () => {
  let deliver!: (value: unknown) => void;
  find
    .mockReturnValueOnce(
      new Promise((resolve) => {
        deliver = resolve;
      }),
    )
    .mockResolvedValueOnce(null);
  render(
    <LocaleProvider initialLocale="en">
      <CustomerLookup admin="admin" />
    </LocaleProvider>,
  );
  submit();
  fireEvent.change(screen.getByRole("textbox"), { target: { value: "other@example.test" } });
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText("No account with this email.");
  deliver(card);
  await Promise.resolve();
  expect(screen.queryByText(email)).toBeNull();
});
