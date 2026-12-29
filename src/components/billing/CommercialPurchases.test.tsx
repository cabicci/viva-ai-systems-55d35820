import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommercialPurchases } from "./CommercialPurchases";

const mock = vi.hoisted(() => ({
  locale: "en",
  user: { id: "test-parent" } as { id: string } | null,
  options: vi.fn(),
  catalogue: vi.fn(),
  checkout: vi.fn(),
  command: vi.fn(),
}));
vi.mock("@/lib/commerce/purchase-policy", () => ({ PAID_PURCHASES_PAUSED: false }));
vi.mock("@/lib/course-system/intake/client", () => ({ curriculumCatalogue: mock.catalogue }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: mock.user, loading: false }) }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: mock.locale }) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/commerce/commerce.functions", () => ({
  commerceCommand: mock.command,
  uploadCommerceReceipt: vi.fn(),
  readCommerceReceipt: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));
vi.mock("@/lib/billing/checkout-client", () => ({
  BillingUnavailableError: class extends Error {
    constructor(public code: string) {
      super(code);
    }
  },
  loadCommercialPurchaseOptions: mock.options,
  resolveCheckoutUrl: mock.checkout,
}));

beforeEach(() => {
  mock.locale = "en";
  mock.catalogue.mockReset().mockResolvedValue([]);
  mock.user = { id: "test-parent" };
  mock.options.mockReset().mockResolvedValue({
    curricula: [
      { area: "ai", course: "ai-complete", title: "Complete AI curriculum" },
      { area: "academic", course: "AC-BUS", title: "Business curriculum" },
      { area: "kids", course: "KIDS-ONE", title: "Kids curriculum" },
      { area: "technical", course: "furniture", title: "Technical — furniture" },
    ],
    children: [
      { id: "owned-child-one", name: "First child" },
      { id: "owned-child-two", name: "Second child" },
    ],
  });
  mock.checkout.mockReset().mockRejectedValue(new Error("uncertain response"));
  mock.command
    .mockReset()
    .mockImplementation(async ({ data }: { data: { action: string } }) =>
      data.action === "methods"
        ? []
        : { original_minor: 5000, final_minor: 4000, currency: "EGP", live_stripe_available: true },
    );
});
afterEach(cleanup);
function setup(area: "ai" | "kids" | "technical" = "ai") {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <CommercialPurchases area={area} />
    </QueryClientProvider>,
  );
}
async function openPurchase(index: number) {
  fireEvent.click(screen.getAllByRole("button", { name: "Continue to payment" })[index]);
  return within(await screen.findByRole("dialog"));
}

function closePurchase() {
  fireEvent.click(screen.getByRole("button", { name: "Back to packages" }));
}

describe("one-time commercial purchases", () => {
  it("shows the active localized title for a purchasable technical curriculum", async () => {
    mock.options.mockResolvedValue({
      curricula: [{ area: "technical", course: "TE-ELEC", title: "كهرباء المباني" }],
      children: [],
    });
    mock.catalogue.mockResolvedValue([
      { area: "technical", id: "TE-ELEC", title: "Building Electrical Systems" },
      { area: "technical", id: "TE-EXTRA", title: "Unavailable course" },
    ]);
    setup("technical");
    await screen.findByRole("option", { name: "Building Electrical Systems" });
    expect(mock.catalogue).toHaveBeenCalledWith("technical", "en");
    expect(screen.queryByRole("option", { name: "Unavailable course" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Choose one curriculum"), {
      target: { value: "TE-ELEC" },
    });
    expect((await openPurchase(0)).getByText("Building Electrical Systems")).toBeInTheDocument();
  });

  it("first offers a technical curriculum with its translated title when the catalogue is slow", async () => {
    mock.options.mockResolvedValue({
      curricula: [{ area: "technical", course: "TE-ELEC", title: "كهرباء المباني" }],
      children: [],
    });
    let finish!: () => void;
    mock.catalogue.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve([{ area: "technical", id: "TE-ELEC", title: "Building Electrical Systems" }]);
        }),
    );
    setup("technical");
    await waitFor(() => expect(mock.catalogue).toHaveBeenCalledWith("technical", "en"));
    expect(screen.queryByRole("option", { name: "TE-ELEC" })).toBeNull();
    finish();
    await screen.findByRole("option", { name: "Building Electrical Systems" });
  });

  it("keeps technical purchases identifiable in English when translated titles are unavailable", async () => {
    mock.options.mockResolvedValue({
      curricula: [{ area: "technical", course: "TE-ELEC", title: "كهرباء المباني" }],
      children: [],
    });
    mock.catalogue.mockRejectedValue(new Error("catalogue unavailable"));
    setup("technical");
    await screen.findByRole("option", { name: "TE-ELEC" });
    expect(screen.queryByRole("option", { name: "كهرباء المباني" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Choose one curriculum"), {
      target: { value: "TE-ELEC" },
    });
    expect((await openPurchase(0)).getByText("TE-ELEC")).toBeInTheDocument();
  });

  it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"])(
    "labels furniture for customers in %s",
    async (locale) => {
      mock.locale = locale;
      setup();
      fireEvent.change(screen.getByLabelText(locale === "en" ? "Learning path" : "المسار"), {
        target: { value: "technical" },
      });
      await screen.findByRole("option", {
        name: locale === "en" ? "Carpentry and furniture making" : "النجارة وصناعة الأثاث",
      });
      expect(screen.queryByRole("option", { name: "Technical — furniture" })).toBeNull();
    },
  );
  it("uses the published management title in the list and summary while retaining the purchase id", async () => {
    mock.options.mockResolvedValue({
      curricula: [{ area: "academic", course: "AC-MGT-DEC", title: "وراء الأرقام" }],
      children: [],
    });
    mock.catalogue.mockResolvedValue([
      { area: "academic", id: "AC-MGT-DEC", title: "Behind the Numbers" },
      { area: "academic", id: "AC-MGT-OTHER", title: "Not offered" },
    ]);
    setup();
    fireEvent.change(screen.getByLabelText("Learning path"), { target: { value: "academic" } });
    const option = await screen.findByRole("option", { name: "Behind the Numbers" });
    expect(option).toHaveValue("AC-MGT-DEC");
    expect(mock.catalogue).toHaveBeenCalledWith("academic", "en");
    expect(screen.queryByRole("option", { name: "Not offered" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Choose one curriculum"), {
      target: { value: "AC-MGT-DEC" },
    });
    const dialog = await openPurchase(0);
    expect(dialog.getByText("Behind the Numbers")).toBeInTheDocument();
  });

  it("binds lifetime purchase to the chosen curriculum and preserves the retry identity", async () => {
    setup();
    await screen.findByRole("option", { name: "Complete AI curriculum" });
    expect(screen.getByText("Buy extra questions at any time.")).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Continue to payment" })[0]).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Choose one curriculum"), {
      target: { value: "ai-complete" },
    });
    const lifetime = await openPurchase(0);
    fireEvent.click(lifetime.getByRole("button", { name: "Continue to payment" }));
    await lifetime.findByRole("alert");
    const first = mock.checkout.mock.calls[0][0];
    expect(first).toMatchObject({
      product: "curriculum_lifetime",
      area: "ai",
      course: "ai-complete",
      marketCode: "EG",
    });
    expect(first).not.toHaveProperty("childId");
    fireEvent.click(lifetime.getByRole("button", { name: "Continue to payment" }));
    await waitFor(() => expect(mock.checkout).toHaveBeenCalledTimes(2));
    expect(mock.checkout.mock.calls[1][0].requestId).toBe(first.requestId);
    await lifetime.findByRole("alert");
    closePurchase();
    fireEvent.change(screen.getByLabelText("Learning path"), { target: { value: "academic" } });
    expect(screen.getByLabelText("Choose one curriculum")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Choose one curriculum"), {
      target: { value: "AC-BUS" },
    });
    const next = await openPurchase(0);
    fireEvent.click(next.getByRole("button", { name: "Continue to payment" }));
    await waitFor(() => expect(mock.checkout).toHaveBeenCalledTimes(3));
    expect(mock.checkout.mock.calls[2][0]).toMatchObject({ area: "academic", course: "AC-BUS" });
    expect(mock.checkout.mock.calls[2][0].requestId).not.toBe(first.requestId);
  });

  it("requires one owned child for Kids and sends family top-ups independently of the curriculum", async () => {
    setup("kids");
    await screen.findByRole("option", { name: "Kids curriculum" });
    fireEvent.change(screen.getByLabelText("Choose one curriculum"), {
      target: { value: "KIDS-ONE" },
    });
    expect(screen.getAllByRole("button", { name: "Continue to payment" })[0]).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Choose one child"), {
      target: { value: "owned-child-two" },
    });
    const lifetime = await openPurchase(0);
    fireEvent.click(lifetime.getByRole("button", { name: "Continue to payment" }));
    await lifetime.findByRole("alert");
    expect(mock.checkout.mock.calls[0][0]).toMatchObject({
      product: "curriculum_lifetime",
      area: "kids",
      course: "KIDS-ONE",
      childId: "owned-child-two",
    });
    closePurchase();
    const topup = await openPurchase(1);
    fireEvent.click(topup.getByRole("button", { name: "Continue to payment" }));
    await waitFor(() => expect(mock.checkout).toHaveBeenCalledTimes(2));
    expect(mock.checkout.mock.calls[1][0]).toMatchObject({
      product: "question_topup",
      walletScope: "family",
    });
    expect(mock.checkout.mock.calls[1][0]).not.toHaveProperty("course");
    expect(mock.checkout.mock.calls[1][0]).not.toHaveProperty("childId");
  });

  it("allows account top-up without a current curriculum selection and binds an explicit coupon", async () => {
    setup();
    const topup = await openPurchase(1);
    fireEvent.change(topup.getByLabelText("Offer code (optional)"), {
      target: { value: " extra100 " },
    });
    expect(topup.getByRole("button", { name: "Continue to payment" })).toBeDisabled();
    fireEvent.click(topup.getByRole("button", { name: "Review price" }));
    await waitFor(() =>
      expect(topup.getByRole("button", { name: "Continue to payment" })).toBeEnabled(),
    );
    fireEvent.click(topup.getByRole("button", { name: "Continue to payment" }));
    await topup.findByRole("alert");
    expect(mock.checkout.mock.calls[0][0]).toMatchObject({
      product: "question_topup",
      walletScope: "account",
      offer: { code: "EXTRA100" },
    });
    closePurchase();
    await screen.findByRole("option", { name: "Complete AI curriculum" });
    fireEvent.change(screen.getByLabelText("Choose one curriculum"), {
      target: { value: "ai-complete" },
    });
    const lifetime = await openPurchase(0);
    fireEvent.click(lifetime.getByRole("button", { name: "Continue to payment" }));
    await waitFor(() => expect(mock.checkout).toHaveBeenCalledTimes(2));
    expect(mock.checkout.mock.calls[1][0].product).toBe("curriculum_lifetime");
    expect(mock.checkout.mock.calls[1][0]).not.toHaveProperty("offer");
  });

  it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"])(
    "explains the one-month allowance and permanent purchased credit in %s without loading private options when signed out",
    (locale) => {
      mock.user = null;
      mock.locale = locale;
      setup();
      expect(
        screen
          .getByText(
            locale === "en"
              ? /first month only/
              : locale === "ar-EG"
                ? /لأول شهر بس/
                : /للشهر الأول فقط/,
          )
          .closest("li"),
      ).not.toBeNull();
      expect(
        screen
          .getByText(
            locale === "en"
              ? /never expire/
              : locale === "ar-EG"
                ? /مش بتنتهي/
                : locale === "ar-Gulf"
                  ? /وما تنتهي/
                  : /لا تنتهي صلاحيتها/,
          )
          .closest("li"),
      ).not.toBeNull();
      expect(mock.options).not.toHaveBeenCalled();
      expect(screen.getByRole("link")).toHaveAttribute("href", `/login?locale=${locale}`);
    },
  );
});
