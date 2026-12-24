import type { ComponentType, ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  authReturnNavigation,
  parseRecoveryIntentSearch,
  recoveryRedirectUrl,
} from "@/lib/auth-return";

const state = vi.hoisted(() => ({
  pages: {} as Record<string, ComponentType>,
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  reset: vi.fn(),
  update: vi.fn(),
  login: vi.fn(),
  getSession: vi.fn(),
  onAuth: vi.fn(),
  stop: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  createFileRoute: (path: string) => (options: { component: ComponentType }) => {
    state.pages[path] = options.component;
    return { ...options, useSearch: () => state.search };
  },
  useNavigate: () => state.navigate,
  Link: ({
    to,
    search,
    children,
    ...props
  }: {
    to: string;
    search?: Record<string, unknown>;
    children: ReactNode;
  }) => {
    const query = new URLSearchParams(
      Object.entries(search ?? {}).filter(([, v]) => typeof v === "string") as [string, string][],
    );
    return (
      <a href={to + "?" + query.toString()} {...props}>
        {children}
      </a>
    );
  },
}));
vi.mock("@/components/auth/AuthShell", () => ({
  AuthShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock("@/lib/locale/use-ui-strings", () => ({ useUiString: () => (key: string) => key }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: "en", dir: "ltr" }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      resetPasswordForEmail: state.reset,
      updateUser: state.update,
      signInWithPassword: state.login,
      getSession: state.getSession,
      onAuthStateChange: state.onAuth,
    },
  },
}));
import "@/routes/login";
import "@/routes/forgot-password";
import "@/routes/reset-password";
const lesson = "/learn/builder/builder-m1-l1-what-is-llm";
beforeEach(() => {
  vi.clearAllMocks();
  state.search = {
    locale: "en",
    returnTo: lesson,
    email: "private@example.test",
    order: "private-order",
  };
  state.reset.mockResolvedValue({ error: null });
  state.update.mockResolvedValue({ error: null });
  state.getSession.mockResolvedValue({ data: { session: { access_token: "synthetic" } } });
  state.onAuth.mockReturnValue({ data: { subscription: { unsubscribe: state.stop } } });
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});
function page(path: string) {
  const Page = state.pages[path];
  return render(<Page />);
}
it.each(["en", "ar-EG", "ar-MSA", "ar-Gulf"])(
  "carries validated %s and the exact lesson through recovery",
  (locale) => {
    const url = new URL(recoveryRedirectUrl("https://masaarat.ai", { ...state.search, locale }));
    expect(url.pathname).toBe("/reset-password");
    expect(Object.fromEntries(url.searchParams)).toEqual({ locale, returnTo: lesson });
    expect(authReturnNavigation({ ...state.search, locale })).toEqual({
      to: "/learn/$pathId/$lessonId",
      params: { pathId: "builder", lessonId: "builder-m1-l1-what-is-llm" },
      search: { locale },
      replace: true,
    });
  },
);
it.each([
  "https://evil.test",
  "//evil.test",
  "/admin",
  "/learn/builder/%2e%2e",
  lesson + "?next=evil",
  "/build-logs/extra",
])("rejects untrusted recovery destination %s", (returnTo) => {
  expect(
    parseRecoveryIntentSearch({ returnTo, locale: "invalid", email: "private@example.test" }),
  ).toEqual({ locale: undefined, returnTo: undefined, intent: undefined });
  const nav = authReturnNavigation({ returnTo, locale: "en" });
  expect(nav.to).toBe("/dashboard");
  expect(new URL(recoveryRedirectUrl("https://masaarat.ai", { returnTo })).search).toBe("");
});
it("login recovery links retain safe context without copying the invitation email", () => {
  page("/login");
  const link = screen.getByRole("link", { name: "auth.link.forgotPassword" });
  const url = new URL(link.getAttribute("href")!, "https://masaarat.ai");
  expect(Object.fromEntries(url.searchParams)).toEqual({ locale: "en", returnTo: lesson });
  expect(state.reset).not.toHaveBeenCalled();
});
it("only the explicit recovery submission calls the mocked email API and retains context on the login link", async () => {
  page("/forgot-password");
  expect(state.reset).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("auth.field.email"), {
    target: { value: "synthetic@example.test" },
  });
  fireEvent.submit(screen.getByRole("button", { name: "auth.forgot.submit" }).closest("form")!);
  await waitFor(() => expect(state.reset).toHaveBeenCalledTimes(1));
  expect(state.reset).toHaveBeenCalledWith("synthetic@example.test", {
    redirectTo: recoveryRedirectUrl(window.location.origin, state.search),
  });
  const url = new URL(
    screen.getByRole("link", { name: "auth.link.backToLogin" }).getAttribute("href")!,
    window.location.origin,
  );
  expect(Object.fromEntries(url.searchParams)).toEqual({ locale: "en", returnTo: lesson });
});
it("returns to the shared validated lesson only after a successful mocked password update", async () => {
  const { container } = page("/reset-password");
  await screen.findByRole("button", { name: "auth.reset.submit" });
  expect(state.update).not.toHaveBeenCalled();
  const fields = container.querySelectorAll('input[type="password"]');
  for (const field of fields) fireEvent.change(field, { target: { value: "synthetic-only" } });
  fireEvent.submit(screen.getByRole("button", { name: "auth.reset.submit" }).closest("form")!);
  await waitFor(() =>
    expect(state.navigate).toHaveBeenCalledWith(authReturnNavigation(state.search)),
  );
  expect(state.update).toHaveBeenCalledTimes(1);
});
it("does not navigate when the mocked password update fails", async () => {
  state.update.mockResolvedValue({ error: { message: "Synthetic failure" } });
  const { container } = page("/reset-password");
  await screen.findByRole("button", { name: "auth.reset.submit" });
  for (const field of container.querySelectorAll('input[type="password"]'))
    fireEvent.change(field, { target: { value: "synthetic-only" } });
  fireEvent.submit(screen.getByRole("button", { name: "auth.reset.submit" }).closest("form")!);
  await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
  expect(state.navigate).not.toHaveBeenCalled();
});

it.each([
  { edited: "confirmation", index: 1, final: "synthetic-only" },
  { edited: "new password", index: 0, final: "different-only" },
])("keeps a mismatch inline until the $edited is corrected, then updates once", async (row) => {
  const { container } = page("/reset-password");
  const send = await screen.findByRole("button", { name: "auth.reset.submit" });
  const form = send.closest("form")!;
  const fields = container.querySelectorAll<HTMLInputElement>('input[type="password"]');
  const read = () => Array.from(fields, (field) => [field.type, field.value]);
  expect(fields).toHaveLength(2);
  for (const field of fields) expect(field.getAttribute("autocomplete")).toBe("new-password");

  fireEvent.change(fields[0], { target: { value: "synthetic-only" } });
  fireEvent.change(fields[1], { target: { value: "different-only" } });
  fireEvent.click(screen.getByRole("button", { name: "Show new password" }));
  expect(read().map(([type]) => type)).toEqual(["text", "password"]);
  fireEvent.click(screen.getByRole("button", { name: "Show password confirmation" }));
  expect(read().map(([type]) => type)).toEqual(["text", "text"]);

  fireEvent.submit(form);
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toBe("auth.reset.toast.passwordMismatch");
  expect(fields[1].getAttribute("aria-describedby")).toBe(alert.id);
  expect(fields[1].getAttribute("aria-invalid")).toBe("true");
  expect(read()).toEqual([
    ["password", "synthetic-only"],
    ["password", "different-only"],
  ]);
  expect(state.update).not.toHaveBeenCalled();

  // Revealing the text is not a correction.
  fireEvent.click(screen.getByRole("button", { name: "Show password confirmation" }));
  expect(fields[1].type).toBe("text");
  expect(screen.getAllByRole("alert")).toHaveLength(1);
  expect(state.update).not.toHaveBeenCalled();

  fireEvent.change(fields[row.index], { target: { value: row.final } });
  expect(screen.queryByRole("alert")).toBeNull();
  expect(fields[1].hasAttribute("aria-invalid")).toBe(false);
  expect(fields[1].hasAttribute("aria-describedby")).toBe(false);

  fireEvent.submit(form);
  await waitFor(() => expect(state.update).toHaveBeenCalledTimes(1));
  expect(state.update.mock.calls[0][0]).toEqual({ password: row.final });
  expect(read()).toEqual([
    ["password", row.final],
    ["password", row.final],
  ]);
  expect(screen.queryByRole("alert")).toBeNull();
});

const expired =
  "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
const none = async () => ({ data: { session: null } });
const signedIn = async () => ({ data: { session: { access_token: "synthetic" } } });
const emit = (event: string) => act(() => state.onAuth.mock.calls[0][0](event));

it.each([
  { name: "no session", hash: "", session: none },
  { name: "a rejected session check", hash: "", session: () => Promise.reject(new Error("x")) },
  { name: "an expired link", hash: expired, session: none },
  { name: "an expired link while signed in", hash: expired, session: signedIn },
  { name: "a truncated link while signed in", hash: "#access_token=part", session: signedIn },
  { name: "a link missing its first token", hash: "#refresh_token=part", session: signedIn },
  { name: "a link with no token left", hash: "#type=recovery", session: signedIn },
])("ends the wait and offers a new link after $name", async ({ hash, session }) => {
  window.history.replaceState(null, "", "/reset-password" + hash);
  state.getSession.mockImplementation(session);
  page("/reset-password");
  expect((await screen.findByRole("alert")).textContent).toBe("auth.reset.linkFailed");
  expect(screen.queryByText("auth.reset.verifyLink")).toBeNull();
  expect(screen.queryByRole("button", { name: "auth.reset.submit" })).toBeNull();
  const link = screen.getByRole("link", { name: "auth.reset.requestNewLink" });
  const url = new URL(link.getAttribute("href")!, window.location.origin);
  expect(url.pathname).toBe("/forgot-password");
  expect(Object.fromEntries(url.searchParams)).toEqual({ locale: "en", returnTo: lesson });
  expect(state.reset).not.toHaveBeenCalled();
  expect(state.update).not.toHaveBeenCalled();
});

it("keeps waiting while the check is pending, then accepts a late recovery event", async () => {
  let finish!: (value: unknown) => void;
  state.getSession.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  page("/reset-password");
  expect(screen.getByText("auth.reset.verifyLink")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
  await act(async () => finish({ data: { session: null } }));
  expect(screen.getByRole("alert")).toBeTruthy();
  emit("PASSWORD_RECOVERY");
  expect(screen.getByRole("button", { name: "auth.reset.submit" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("does not let a refocused signed-in tab revive an expired link", async () => {
  window.history.replaceState(null, "", "/reset-password" + expired);
  state.getSession.mockImplementation(signedIn);
  page("/reset-password");
  await screen.findByRole("alert");
  emit("SIGNED_IN");
  expect(screen.queryByRole("button", { name: "auth.reset.submit" })).toBeNull();
});

it("keeps the form when the session check fails after a recovery event", async () => {
  let fail!: (reason: Error) => void;
  state.getSession.mockReturnValue(new Promise((_, reject) => (fail = reject)));
  page("/reset-password");
  emit("PASSWORD_RECOVERY");
  await act(async () => fail(new Error("x")));
  expect(screen.getByRole("button", { name: "auth.reset.submit" })).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});
