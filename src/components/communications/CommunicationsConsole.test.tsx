import type { ComponentType, ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommunicationsConsole } from "./CommunicationsConsole";
import type { CommunicationsReadiness } from "@/lib/communications/contracts";
import type { SupportedLocale } from "@/lib/locale/types";

const mocks = vi.hoisted(() => ({ page: null as ComponentType | null, load: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: ComponentType }) => {
    mocks.page = options.component;
    return options;
  },
  Link: () => null,
}));
vi.mock("@/lib/admin-route-guard", () => ({ requireAdminBeforeLoad: vi.fn() }));
vi.mock("@/lib/auth-route-guard", () => ({
  AuthSessionGate: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: "admin" } }) }));
vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: "en", dir: "ltr" }),
}));
vi.mock("@/lib/communications/communications.functions", () => ({
  getCommunicationsReadiness: mocks.load,
}));

vi.mock("./PhoneAdministration", () => ({
  PhoneAdministration: () => <div data-testid="phone-controls" />,
}));
vi.mock("./ContactAutomationAdministration", () => ({
  ContactAutomationAdministration: () => <div data-testid="contact-controls" />,
}));
afterEach(cleanup);
describe("communications console", () => {
  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as SupportedLocale[])(
    "connects the controls and explains optional verification in %s",
    (locale) => {
      const en = locale === "en";
      const refresh = vi.fn();
      const { container } = render(
        <CommunicationsConsole
          locale={locale}
          loading={false}
          error={false}
          refresh={refresh}
          readiness={{
            credentialsConfigured: true,
            verifyConfigured: true,
            verifyReachable: null,
            messagingConfigured: false,
            whatsappSenderConfigured: false,
            activationAvailable: false,
          }}
        />,
      );
      expect(container.querySelector("main")).toHaveAttribute("dir", en ? "ltr" : "rtl");
      expect(screen.getByTestId("phone-controls")).toBeInTheDocument();
      expect(screen.getByTestId("contact-controls")).toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveTextContent(
        en ? "requires a separate sending test" : "بتجربة إرسال منفصلة",
      );
      expect(
        screen.getByText(en ? /optional for registration and sign-in/ : /اختياري للتسجيل والدخول/),
      ).toBeVisible();
      fireEvent.click(
        screen.getByRole("button", { name: en ? "Check configuration" : "تحقق من الإعداد" }),
      );
      expect(refresh).toHaveBeenCalledOnce();
    },
  );
  it("shows a read failure separately from missing configuration", () => {
    render(<CommunicationsConsole locale="en" loading={false} error refresh={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("could not be checked");
    expect(screen.queryByText("Verify configuration is incomplete.")).not.toBeInTheDocument();
  });
});

describe("provider connection result", () => {
  it("distinguishes configured credentials from a failed connection", () => {
    render(
      <CommunicationsConsole
        locale="en"
        loading={false}
        error={false}
        refresh={() => {}}
        readiness={{
          credentialsConfigured: true,
          verifyConfigured: true,
          verifyReachable: false,
          messagingConfigured: false,
          whatsappSenderConfigured: false,
          activationAvailable: false,
        }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("could not be reached or rejected");
    expect(screen.queryByText(/responded to the connection check/)).not.toBeInTheDocument();
  });
});

describe("a failed check after an earlier result", () => {
  const earlier = (change: Partial<CommunicationsReadiness> = {}): CommunicationsReadiness => ({
    credentialsConfigured: true,
    verifyConfigured: true,
    verifyReachable: true,
    messagingConfigured: false,
    whatsappSenderConfigured: false,
    activationAvailable: false,
    ...change,
  });
  const failure = {
    en: "Configuration could not be checked. Try again later.",
    ar: "تعذر التحقق من الإعداد. حاول لاحقًا.",
  };

  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as SupportedLocale[])(
    "shows only the failure in %s, whatever the earlier result was",
    (locale) => {
      const refresh = vi.fn();
      const view = (error: boolean, readiness: CommunicationsReadiness) => (
        <CommunicationsConsole
          locale={locale}
          loading={false}
          error={error}
          refresh={refresh}
          readiness={readiness}
        />
      );
      const { rerender } = render(view(false, earlier()));
      for (const readiness of [
        earlier(),
        earlier({ verifyReachable: false }),
        earlier({ verifyReachable: null }),
        earlier({ verifyConfigured: false, verifyReachable: false }),
      ]) {
        rerender(view(true, readiness));
        expect(screen.getByRole("alert")).toHaveTextContent(
          locale === "en" ? failure.en : failure.ar,
        );
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
        expect(screen.getByTestId("phone-controls")).toBeInTheDocument();
        expect(screen.getByTestId("contact-controls")).toBeInTheDocument();
      }
      fireEvent.click(screen.getByRole("button"));
      expect(refresh).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["responding", true, /Verify responded to the connection check/],
    ["not responding", false, /could not be reached or rejected/],
  ])(
    "follows the real page from a %s service to a failure and back",
    async (_, reachable, text) => {
      await import("@/routes/admin.communications");
      mocks.load.mockReset().mockResolvedValue(earlier({ verifyReachable: reachable }));
      const Page = mocks.page!;
      const client = new QueryClient();
      render(
        <QueryClientProvider client={client}>
          <Page />
        </QueryClientProvider>,
      );
      expect(await screen.findByText(text)).toBeVisible();
      expect(screen.queryByText(failure.en)).not.toBeInTheDocument();
      const check = screen.getByRole("button", { name: "Check configuration" });

      mocks.load.mockRejectedValue(new Error("unavailable"));
      fireEvent.click(check);
      expect(await screen.findByText(failure.en)).toBeVisible();
      // The earlier result is still kept behind the page; it is only not shown.
      expect(client.getQueryData(["communications-readiness", "admin"])).toBeDefined();
      expect(screen.queryByText(text)).not.toBeInTheDocument();
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();

      mocks.load.mockResolvedValue(earlier({ verifyReachable: reachable }));
      await waitFor(() => expect(check).toBeEnabled());
      fireEvent.click(check);
      expect(await screen.findByText(text)).toBeVisible();
      expect(screen.queryByText(failure.en)).not.toBeInTheDocument();
      expect(mocks.load).toHaveBeenCalledTimes(3);
      client.clear();
    },
  );
});
