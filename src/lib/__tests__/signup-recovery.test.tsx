import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";

const state = vi.hoisted(() => ({
  signup: vi.fn(),
  navigate: vi.fn(),
  search: {} as Record<string, string>,
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => ({
    options,
    useSearch: () => state.search,
  }),
  useNavigate: () => state.navigate,
  Link: ({
    children,
    to,
    search,
  }: {
    children: ReactNode;
    to: string;
    search?: Record<string, string>;
  }) => <a href={search ? `${to}?${new URLSearchParams(search)}` : to}>{children}</a>,
}));
vi.mock("@/components/auth/AuthShell", () => ({
  AuthShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/lib/locale/use-ui-strings", () => ({ useUiString: () => (key: string) => key }));
vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: state.search.locale }),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signUp: state.signup } } }));
vi.mock("@/lib/registration-analytics", () => ({ rememberPendingRegistration: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
import { Route } from "@/routes/signup";
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  state.search = { locale: "ar-EG", returnTo: "/my-learning" };
});

function fill() {
  const Page = Route.options.component!;
  render(<Page />);
  fireEvent.change(screen.getByLabelText("auth.field.fullName"), {
    target: { value: "Test Learner" },
  });
  fireEvent.change(screen.getByLabelText("auth.field.email"), {
    target: { value: "learner@example.test" },
  });
  fireEvent.change(screen.getByLabelText("auth.field.password"), {
    target: { value: "Example-Only1!" },
  });
  return screen.getByRole("button", { name: "auth.signup.submit" }).closest("form")!;
}
it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"])(
  "updates the five requirements while typing in %s before submitting",
  (locale) => {
    state.search.locale = locale;
    const Page = Route.options.component!;
    render(<Page />);
    const input = screen.getByLabelText("auth.field.password");
    const rules = document.getElementById(input.getAttribute("aria-describedby")!)!;
    expect(input).toHaveAttribute("minlength", "8");
    expect(rules).toBeVisible();
    expect(rules.querySelectorAll("li")).toHaveLength(5);
    expect(rules).toHaveTextContent(locale === "en" ? "At least 8" : "٨");
    const change = (value: string) => {
      fireEvent.change(input, { target: { value } });
      return Array.from(rules.querySelectorAll("li"), (item) =>
        item.textContent?.includes(locale === "en" ? "Met" : "متحقق") ? "1" : "0",
      ).join("");
    };
    expect(change("")).toBe("00000");
    expect(change("Abc1!xy")).toBe("01111");
    expect(change("Abc1!xyz")).toBe("11111");
    expect(change("abc1!xyz")).toBe("10111");
    expect(change("ABC1!XYZ")).toBe("11011");
    expect(change("Abcd!xyz")).toBe("11101");
    expect(change("Abc1 xyz")).toBe("11110");
    expect(change("Abc1!x🙂")).toBe("01111");
    expect(change("")).toBe("00000");
    expect(state.signup).not.toHaveBeenCalled();
  },
);

it("blocks an incomplete password before calling signup", () => {
  const form = fill();
  fireEvent.change(screen.getByLabelText("auth.field.password"), {
    target: { value: "MissingDigits!" },
  });
  fireEvent.submit(form);
  expect(state.signup).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith("auth.error.weak");
});
describe("mobile signup recovery and continuation", () => {
  it("does not assume a country from the language and omits a cleared suggestion", async () => {
    state.signup.mockResolvedValueOnce({ data: { user: null, session: null }, error: null });
    const form = fill();
    const select = screen.getByRole("combobox", { name: "auth.signup.country" });
    expect(select).not.toBeRequired();
    expect(select).toHaveValue("");
    fireEvent.change(select, { target: { value: "EG" } });
    fireEvent.change(select, { target: { value: "" } });
    fireEvent.submit(form);
    await screen.findByRole("status");
    expect(state.signup.mock.calls[0][0].options.data).not.toHaveProperty("signup_country");
  });

  it("passes the selected country only in signup metadata and keeps the invitation return", async () => {
    const returnTo = "/invitations/11111111-1111-4111-8111-111111111111";
    state.search = { locale: "en", returnTo };
    state.signup.mockResolvedValueOnce({ data: { user: null, session: null }, error: null });
    const form = fill();
    const select = screen.getByRole("combobox", { name: "auth.signup.country" });
    expect(screen.getByText("Egypt")).toHaveAttribute("value", "EG");
    fireEvent.change(select, { target: { value: "EG" } });
    fireEvent.submit(form);
    await screen.findByRole("status");
    const { options } = state.signup.mock.calls[0][0];
    expect(options.data).toEqual({
      full_name: "Test Learner",
      preferred_locale: "en",
      signup_country: "EG",
    });
    expect(options.emailRedirectTo).not.toContain("signup_country");
    for (const link of screen.getAllByRole("link", { name: "auth.link.login" })) {
      expect(Object.fromEntries(new URL((link as HTMLAnchorElement).href).searchParams)).toEqual({
        locale: "en",
        returnTo,
      });
    }
  });

  it("recovers after a rejected network request and permits a successful retry", async () => {
    state.signup
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ data: { user: null, session: null }, error: null });
    const form = fill();
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent("auth.signup.error.connection");
    expect(screen.getByRole("button", { name: "auth.signup.submit" })).toBeEnabled();
    fireEvent.submit(form);
    expect(await screen.findByRole("status")).toHaveTextContent("auth.signup.toast.success");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("auth.signup.error.connection");
    expect(state.signup).toHaveBeenCalledTimes(2);
    expect(state.navigate).not.toHaveBeenCalled();
  });
  it("prevents duplicate submissions while a request is in flight", async () => {
    let resolve!: (value: unknown) => void;
    state.signup.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const form = fill();
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(state.signup).toHaveBeenCalledTimes(1);
    resolve({ data: { user: null, session: null }, error: null });
    await screen.findByRole("status");
  });
  it.each([
    [{}, "auth.signup.error.failed"],
    [{ code: "unknown" }, "auth.signup.error.failed"],
    [{ code: "weak_password" }, "auth.error.weak"],
    [{ name: "AuthRetryableFetchError", status: 0 }, "auth.signup.error.connection"],
    [{ status: 429 }, "auth.error.rateLimit"],
    [{ code: "over_email_send_rate_limit" }, "auth.error.rateLimit"],
  ] as [Record<string, unknown>, string][])(
    "keeps signup usable on %j and shows only %s",
    async (detail, key) => {
      const error = { message: "Rate limit", ...detail };
      state.signup.mockResolvedValueOnce({ data: null, error });
      fireEvent.submit(fill());
      expect(await screen.findByRole("alert")).toHaveTextContent(key);
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith(key);
      expect(document.body).not.toHaveTextContent(error.message);
      expect(screen.getByRole("button", { name: "auth.signup.submit" })).toBeEnabled();
      expect(screen.getByLabelText("auth.field.email")).toHaveValue("learner@example.test");
      expect(state.signup).toHaveBeenCalledTimes(1);
      expect(state.navigate).not.toHaveBeenCalled();
      expect(toast.success).not.toHaveBeenCalled();
    },
  );

  it.each(["new", "no identities", "user_already_exists", "email_exists"])(
    "shows the same neutral confirmation for %s",
    async (kind) => {
      const user = { id: "synthetic", identities: kind === "new" ? [{}] : [] };
      const error = kind.endsWith("_exists") ? { code: kind, message: "private diagnostic" } : null;
      state.signup.mockResolvedValueOnce({ data: error ? null : { user, session: null }, error });
      fireEvent.submit(fill());
      expect(await screen.findByRole("status")).toHaveTextContent("auth.signup.toast.success");
      expect(document.body).not.toHaveTextContent("private diagnostic");
      // Both the confirmation action and the existing footer point to sign-in.
      const links = screen.getAllByRole("link", { name: "auth.link.login" });
      expect(links).toHaveLength(2);
      for (const link of links) {
        expect(link).toHaveAttribute("href", "/login?locale=ar-EG&returnTo=%2Fmy-learning");
      }
      expect(screen.queryByRole("alert")).toBeNull();
      expect(toast.success).not.toHaveBeenCalled();
      expect(toast.error).not.toHaveBeenCalled();
      expect(state.navigate).not.toHaveBeenCalled();
    },
  );
  it.each<Record<string, string>>([
    { locale: "ar-EG", intent: "kids" },
    { locale: "en", returnTo: "/invitations/11111111-1111-4111-8111-111111111111" },
    { locale: "ar-MSA", intakeArea: "ai", intakeCourse: "intro", intakeView: "contents" },
    { locale: "ar-Gulf", intakeArea: "ai", intakeCourse: "intro", intakeLesson: "step-2" },
  ])("keeps the validated destination without the email in $locale", (destination) => {
    state.search = { ...destination, email: "invited+one@example.test" };
    fill();
    const link = screen.getByRole("link", { name: "auth.link.login" });
    const url = new URL((link as HTMLAnchorElement).href);
    expect(url.pathname).toBe("/login");
    expect(Object.fromEntries(url.searchParams)).toEqual(destination);
    expect(url.hash).toBe("");
    expect(state.signup).not.toHaveBeenCalled();
  });

  it.each([null, "existing-browser"])(
    "prepares a shared device for the signup and confirmation tabs (previous id: %s)",
    async (previous) => {
      const key = "lovable.device_id";
      localStorage.removeItem(key);
      if (previous) localStorage.setItem(key, previous);
      try {
        const returnTo = "/learn/intro/intro-m1-l2-first-prompt";
        state.search = { locale: "ar-EG", returnTo };
        state.signup.mockResolvedValueOnce({
          data: { user: { id: "synthetic" }, session: null },
          error: null,
        });
        fireEvent.submit(fill());
        await screen.findByRole("status");
        expect(state.signup.mock.calls[0][0].options.emailRedirectTo).toBe(
          window.location.origin + returnTo + "?locale=ar-EG",
        );
        const prepared = localStorage.getItem(key);
        expect(prepared).toBeTruthy();
        if (previous) expect(prepared).toBe(previous);
      } finally {
        localStorage.removeItem(key);
      }
    },
  );

  it("still shows the confirmation when device storage is blocked", async () => {
    const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("Storage blocked", "SecurityError");
    });
    try {
      state.signup.mockResolvedValueOnce({ data: { user: null, session: null }, error: null });
      fireEvent.submit(fill());
      expect(await screen.findByRole("status")).toHaveTextContent("auth.signup.toast.success");
      expect(read).toHaveBeenCalledWith("lovable.device_id");
    } finally {
      read.mockRestore();
    }
  });

  it("continues an immediately authenticated signup through the validated return", async () => {
    state.signup.mockResolvedValueOnce({
      data: { user: { id: "synthetic" }, session: { user: { id: "synthetic" } } },
      error: null,
    });
    fireEvent.submit(fill());
    await waitFor(() =>
      expect(state.navigate).toHaveBeenCalledWith(
        expect.objectContaining({ to: "/my-learning", replace: true }),
      ),
    );
  });
});
