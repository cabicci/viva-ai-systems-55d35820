import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupportedLocale } from "@/lib/locale/types";
const mocks = vi.hoisted(() => ({
  locale: "en" as SupportedLocale,
  actor: "test-actor",
  load: vi.fn(),
  send: vi.fn(),
  check: vi.fn(),
}));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: mocks.actor } }) }));
vi.mock("@/lib/locale/locale-context", () => ({
  useLocale: () => ({ locale: mocks.locale, dir: mocks.locale === "en" ? "ltr" : "rtl" }),
}));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/communications/phone.functions", () => ({
  getAccountPhone: mocks.load,
  sendAccountPhoneCode: mocks.send,
  verifyAccountPhoneCode: mocks.check,
}));
import { phoneVerificationCopy } from "@/lib/communications/phone-copy";
import { PhoneVerification } from "./PhoneVerification";
const makeClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
const renderPhone = (client = makeClient(), standalone = false) =>
  render(
    <QueryClientProvider client={client}>
      <PhoneVerification standalone={standalone} />
    </QueryClientProvider>,
  );
beforeEach(() => {
  vi.clearAllMocks();
  mocks.locale = "en";
  mocks.actor = "test-actor";
  mocks.load.mockResolvedValue({
    ok: true,
    value: { enabled: true, channels: ["whatsapp", "sms"], phone: null, verifiedAt: null },
  });
});
afterEach(cleanup);
describe("account phone verification UI", () => {
  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as SupportedLocale[])(
    "shows a disabled localized service without send controls in %s",
    async (locale) => {
      mocks.locale = locale;
      mocks.load.mockResolvedValue({
        ok: true,
        value: { enabled: false, channels: ["sms"], phone: null, verifiedAt: null },
      });
      const { container } = renderPhone();
      await screen.findByText(
        locale === "en"
          ? "Phone verification is currently unavailable."
          : locale === "ar-Gulf"
            ? "تأكيد الجوال غير متاح حاليًا."
            : "تأكيد الهاتف غير متاح حاليًا.",
      );
      expect(container.querySelector("section")).toHaveAttribute(
        "dir",
        locale === "en" ? "ltr" : "rtl",
      );
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
      expect(mocks.send).not.toHaveBeenCalled();
    },
  );
  it("sends once, does not treat send acceptance or a wrong code as ownership, then reloads committed verification", async () => {
    const id = "00000000-0000-4000-8000-000000000001";
    mocks.send.mockResolvedValue({
      ok: true,
      value: { challengeId: id, expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    mocks.check
      .mockResolvedValueOnce({ ok: true, value: { verified: false } })
      .mockResolvedValueOnce({ ok: true, value: { verified: true } });
    renderPhone();
    await screen.findByLabelText("Phone number with country code");
    fireEvent.change(screen.getByLabelText("Phone number with country code"), {
      target: { value: "+201012345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    await screen.findByLabelText("Verification code — 6 digits");
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith({
      data: { phone: "+201012345678", locale: "en", channel: "whatsapp" },
    });
    expect(screen.queryByText(/Number verified/)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Verification code — 6 digits"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify number" }));
    await screen.findByText("Incorrect code. Check it and try again.");
    expect(screen.getByLabelText("Verification code — 6 digits")).toHaveValue("");
    mocks.load.mockResolvedValue({
      ok: true,
      value: {
        enabled: true,
        channels: ["whatsapp", "sms"],
        phone: "+201012345678",
        verifiedAt: new Date().toISOString(),
      },
    });
    fireEvent.change(screen.getByLabelText("Verification code — 6 digits"), {
      target: { value: "654321" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Verify number" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Number verified"));
    expect(mocks.check).toHaveBeenLastCalledWith({ data: { challengeId: id, code: "654321" } });
  });
  it("reports uncertain send without automatic retry", async () => {
    mocks.send.mockResolvedValue({ ok: false, error: "unavailable" });
    renderPhone();
    await screen.findByLabelText("Phone number with country code");
    fireEvent.change(screen.getByLabelText("Phone number with country code"), {
      target: { value: "+201012345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    await screen.findByRole("alert");
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.check).not.toHaveBeenCalled();
  });
  it("allows SMS as an explicit alternative and locks channel choice during an attempt", async () => {
    mocks.send.mockResolvedValue({
      ok: true,
      value: { challengeId: "test", expiresAt: new Date(Date.now() + 600000).toISOString() },
    });
    renderPhone();
    expect(await screen.findByRole("radio", { name: "WhatsApp" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "SMS — text message" }));
    fireEvent.change(screen.getByLabelText("Phone number with country code"), {
      target: { value: "+201012345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    await screen.findByLabelText("Verification code — 6 digits");
    expect(mocks.send).toHaveBeenCalledWith({
      data: { phone: "+201012345678", locale: "en", channel: "sms" },
    });
    expect(screen.getByRole("radio", { name: "WhatsApp" })).toBeDisabled();
    expect(screen.getByRole("radio", { name: "SMS — text message" })).toBeDisabled();
  });
  it("allows resetting an expired attempt without automatically sending another message", async () => {
    mocks.send.mockResolvedValue({
      ok: true,
      value: { challengeId: "expired", expiresAt: "2000-01-01T00:00:00Z" },
    });
    renderPhone();
    await screen.findByLabelText("Phone number with country code");
    fireEvent.change(screen.getByLabelText("Phone number with country code"), {
      target: { value: "+201012345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send verification code" }));
    await screen.findByText(
      "This attempt has expired or been exhausted. Request a new code after the waiting period.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: "Send verification code" })).toBeInTheDocument();
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });
});

const locales = ["ar-EG", "ar-MSA", "ar-Gulf", "en"] as const;
function pendingRead() {
  let resolve!: (value: unknown) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<unknown>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function snapshot(phone: string | null) {
  return {
    ok: true,
    value: {
      enabled: true,
      channels: ["whatsapp", "sms"],
      phone,
      verifiedAt: phone ? "2026-01-01T00:00:00Z" : null,
    },
  };
}
async function enterAttempt(locale: SupportedLocale) {
  const t = phoneVerificationCopy(locale);
  mocks.send.mockResolvedValue({
    ok: true,
    value: { challengeId: "fixture", expiresAt: new Date(Date.now() + 600000).toISOString() },
  });
  fireEvent.change(await screen.findByLabelText(t.phone), { target: { value: "+201000000002" } });
  fireEvent.click(screen.getByRole("button", { name: t.send }));
  return screen.findByLabelText(t.code);
}
describe("status recovery without another phone message", () => {
  it.each(locales)("directs an unconfirmed account to email in %s", async (locale) => {
    mocks.locale = locale;
    const t = phoneVerificationCopy(locale);
    mocks.load.mockResolvedValueOnce({ ok: false, error: "email" });
    renderPhone();
    expect(await screen.findByRole("alert")).toHaveTextContent(t.email);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(locales)("hides stale data and retries only the read in %s", async (locale) => {
    mocks.locale = locale;
    const t = phoneVerificationCopy(locale);
    const previous = "+201000000001",
      next = "+201000000002";
    const first = pendingRead(),
      second = pendingRead();
    mocks.load
      .mockResolvedValueOnce(snapshot(previous))
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    mocks.check.mockResolvedValueOnce({ ok: true, value: { verified: true } });
    renderPhone(undefined, true);
    expect(await screen.findByText(previous)).toBeVisible();
    const input = await enterAttempt(locale);
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: t.confirm }));
    await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(t.wait)).toBeVisible();
    expect(screen.queryByText(previous)).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    if (locale === "ar-MSA" || locale === "ar-Gulf")
      first.resolve({ ok: false, error: "unavailable" });
    else first.reject(new Error("private-source"));
    expect(await screen.findByRole("alert")).toHaveTextContent(t.confirmedRefresh);
    expect(screen.queryByText(/private-source/)).not.toBeInTheDocument();
    expect(screen.queryByText(previous)).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    const retry = screen.getByRole("button", { name: t.retry });
    fireEvent.click(retry);
    fireEvent.click(retry);
    await waitFor(() => expect(screen.getByRole("button", { name: t.retry })).toBeDisabled());
    expect(mocks.load).toHaveBeenCalledTimes(3);
    second.resolve(snapshot(next));
    expect(await screen.findByText(next)).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(previous)).not.toBeInTheDocument();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.check).toHaveBeenCalledTimes(1);
    expect(mocks.load).toHaveBeenCalledTimes(3);
  });
  it("keeps a pending code across an unsuccessful background read", async () => {
    const client = makeClient(),
      t = phoneVerificationCopy("en");
    renderPhone(client);
    const input = await enterAttempt("en");
    fireEvent.change(input, { target: { value: "123" } });
    mocks.load.mockRejectedValueOnce(new Error("private-source"));
    await act(async () => {
      await client.refetchQueries({ queryKey: ["account-phone", "test-actor"] });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(t.loadFailed);
    expect(screen.queryByLabelText(t.code)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t.retry }));
    expect(await screen.findByLabelText(t.code)).toHaveValue("123");
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.check).not.toHaveBeenCalled();
  });
  it("recovers from the initial read without claiming success or sending", async () => {
    const t = phoneVerificationCopy("en");
    mocks.load.mockRejectedValueOnce(new Error("private-source"));
    renderPhone();
    expect(await screen.findByRole("alert")).toHaveTextContent(t.loadFailed);
    expect(screen.queryByText(/private-source/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: t.retry }));
    expect(await screen.findByLabelText(t.phone)).toBeVisible();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it.each(locales)("keeps verification and email guidance together in %s", async (locale) => {
    mocks.locale = locale;
    const t = phoneVerificationCopy(locale);
    mocks.load
      .mockResolvedValueOnce(snapshot("+201000000001"))
      .mockResolvedValueOnce({ ok: false, error: "email" });
    mocks.check.mockResolvedValueOnce({ ok: true, value: { verified: true } });
    renderPhone();
    const input = await enterAttempt(locale);
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: t.confirm }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t.confirmedEmail);
    expect(screen.queryByText("+201000000001")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.check).toHaveBeenCalledTimes(1);
  });

  it("keeps code input mounted and focused during an ordinary background read", async () => {
    const client = makeClient();
    const t = phoneVerificationCopy("en");
    renderPhone(client);
    const input = await enterAttempt("en");
    await waitFor(() => expect(input.closest("section")).toHaveAttribute("aria-busy", "false"));
    input.focus();
    fireEvent.change(input, { target: { value: "12" } });
    const pending = pendingRead();
    mocks.load.mockReturnValueOnce(pending.promise);
    const request = client.refetchQueries({ queryKey: ["account-phone", "test-actor"] });
    await waitFor(() => expect(input.closest("section")).toHaveAttribute("aria-busy", "true"));
    expect(screen.getByLabelText(t.code)).toBe(input);
    expect(input).toHaveFocus();
    await act(async () => {
      pending.resolve(snapshot(null));
      await request;
    });
    expect(screen.getByLabelText(t.code)).toBe(input);
    expect(input).toHaveValue("12");
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.check).not.toHaveBeenCalled();
  });

  it("clears the confirmation notice after a successful background read", async () => {
    const client = makeClient();
    const t = phoneVerificationCopy("en");
    mocks.load.mockResolvedValueOnce(snapshot(null)).mockRejectedValueOnce(new Error("offline"));
    mocks.check.mockResolvedValueOnce({ ok: true, value: { verified: true } });
    renderPhone(client);
    const input = await enterAttempt("en");
    fireEvent.change(input, { target: { value: "123456" } });
    fireEvent.click(screen.getByRole("button", { name: t.confirm }));
    expect(await screen.findByRole("alert")).toHaveTextContent(t.confirmedRefresh);
    mocks.load.mockResolvedValueOnce(snapshot("+201000000002"));
    await act(async () => {
      await client.refetchQueries({ queryKey: ["account-phone", "test-actor"] });
    });
    expect(await screen.findByText("+201000000002")).toBeVisible();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.check).toHaveBeenCalledTimes(1);
  });

  it("does not carry a pending challenge to another account", async () => {
    const client = makeClient(),
      t = phoneVerificationCopy("en");
    const page = () => (
      <QueryClientProvider client={client}>
        <PhoneVerification key={mocks.actor} />
      </QueryClientProvider>
    );
    const view = render(page());
    await enterAttempt("en");
    mocks.actor = "second-actor";
    view.rerender(page());
    expect(await screen.findByLabelText(t.phone)).toHaveValue("");
    expect(screen.queryByLabelText(t.code)).not.toBeInTheDocument();
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });
});
