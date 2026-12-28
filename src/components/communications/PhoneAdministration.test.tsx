import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ load: vi.fn(), save: vi.fn(), users: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user: { id: "admin" } }) }));
vi.mock("@/lib/admin.functions", () => ({ listUsers: mocks.users }));
vi.mock("@/lib/communications/phone-admin.functions", () => ({
  getPhoneAdministration: mocks.load,
  configurePhoneAdministration: mocks.save,
}));
import { PhoneAdministration } from "./PhoneAdministration";
import type { SupportedLocale } from "@/lib/locale/types";
const settings = {
  revision: 3,
  enabled: false,
  channels: ["sms"],
  dailyCap: 20,
  testUsers: [],
  sentToday: 2,
  verifiedAccounts: 1,
  recent: [],
};
const renderControls = (locale: SupportedLocale = "en") =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
        })
      }
    >
      <PhoneAdministration locale={locale} />
    </QueryClientProvider>,
  );
beforeEach(() => {
  vi.clearAllMocks();
  mocks.load.mockResolvedValue(settings);
  mocks.users.mockResolvedValue({ users: [], hasMore: false });
  mocks.save.mockResolvedValue(settings);
});
afterEach(cleanup);
describe("phone administration controls", () => {
  it("loads actual usage and saves once with the loaded revision", async () => {
    renderControls();
    const cap = await screen.findByLabelText("Daily limit across all accounts");
    fireEvent.change(cap, { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce());
    expect(mocks.save).toHaveBeenCalledWith({
      data: { revision: 3, enabled: false, channels: ["sms"], testUsers: [], dailyCap: 30 },
    });
  });
  it("shows an error instead of inventing zero usage", async () => {
    mocks.load.mockRejectedValue(new Error("unavailable"));
    renderControls();
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
    expect(screen.queryByText(/Today's sends/)).not.toBeInTheDocument();
  });
  it("keeps selected values and reports conflicts", async () => {
    mocks.save.mockRejectedValue(new Error("PHONE_CONTROL_CONFLICT"));
    renderControls();
    const cap = await screen.findByLabelText("Daily limit across all accounts");
    fireEvent.change(cap, { target: { value: "30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/changed in another session/)).toBeVisible();
    expect(cap).toHaveValue(30);
    expect(mocks.save).toHaveBeenCalledOnce();
  });
  it("disables invalid caps and displays only the last four phone digits", async () => {
    mocks.load.mockResolvedValue({
      ...settings,
      recent: [
        {
          id: "attempt",
          createdAt: "2026-11-08T20:00:00Z",
          channel: "sms",
          phoneTail: "5678",
          state: "pending",
        },
      ],
    });
    renderControls();
    const cap = await screen.findByLabelText("Daily limit across all accounts");
    fireEvent.change(cap, { target: { value: "101" } });
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    expect(screen.getByText("••••5678")).toBeVisible();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});

describe("phone dates in the four interface locales", () => {
  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as SupportedLocale[])(
    "renders the actual timestamp without treating %s as an Intl locale",
    async (locale) => {
      mocks.load.mockResolvedValue({
        ...settings,
        recent: [
          {
            id: "attempt",
            createdAt: "2026-11-08T20:00:00Z",
            channel: "sms",
            phoneTail: "5678",
            state: "pending",
          },
        ],
      });
      const { container } = renderControls(locale);
      await screen.findByText("••••5678");
      expect(container.querySelector("time")).toHaveAttribute("datetime", "2026-11-08T20:00:00Z");
      expect(container.querySelector("time")?.textContent).not.toBe("");
    },
  );
});

describe("a manual refresh after a save", () => {
  const texts = {
    en: {
      saved: "Settings saved.",
      conflict: "Settings changed in another session. Refresh and review before saving.",
      failed: "Save failed. Your choices remain available to review and retry.",
      error: "Phone settings could not be loaded.",
      refresh: "Refresh",
      save: "Save settings",
      cap: "Daily limit across all accounts",
    },
    ar: {
      saved: "تم حفظ الإعدادات.",
      conflict: "تغيرت الإعدادات من جلسة أخرى. حدّث الصفحة وراجعها قبل الحفظ.",
      failed: "تعذر الحفظ. احتفظنا باختياراتك للمراجعة وإعادة المحاولة.",
      error: "تعذر تحميل إعدادات الهاتف.",
      refresh: "تحديث",
      save: "حفظ الإعدادات",
      cap: "الحد اليومي لجميع الحسابات",
    },
  };
  const saved = { ...settings, revision: 4 };
  const later = () => {
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  };
  const open = async (locale: SupportedLocale = "en") => {
    const text = texts[locale === "en" ? "en" : "ar"];
    renderControls(locale);
    const cap = () => screen.getByLabelText<HTMLInputElement>(text.cap);
    const button = (name: string) => screen.getByRole("button", { name });
    await screen.findByLabelText(text.cap);
    return {
      text,
      cap,
      save: () => button(text.save),
      refresh: () => button(text.refresh),
      /** What Enter does in a field; a browser also skips it while the button is disabled. */
      submit: () => fireEvent.submit(cap().form!),
    };
  };

  it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as SupportedLocale[])(
    "takes the earlier success away before the read, and does not bring it back, in %s",
    async (locale) => {
      mocks.save.mockResolvedValue(saved);
      const { text, save, refresh } = await open(locale);
      fireEvent.click(save());
      expect(await screen.findByText(text.saved)).toBeVisible();
      const read = later();
      mocks.load.mockReturnValue(read.promise);
      fireEvent.click(refresh());
      expect(screen.queryByText(text.saved)).not.toBeInTheDocument();
      read.reject(new Error("unavailable"));
      expect(await screen.findByRole("alert")).toHaveTextContent(text.error);
      expect(screen.queryByText(text.saved)).not.toBeInTheDocument();
    },
  );

  it("does not leave the success beside a newer version from another session", async () => {
    mocks.save.mockResolvedValue(saved);
    const { text, cap, save, refresh } = await open();
    fireEvent.click(save());
    await screen.findByText(text.saved);
    mocks.load.mockResolvedValue({ ...settings, revision: 5, dailyCap: 7 });
    fireEvent.click(refresh());
    await waitFor(() => expect(cap()).toHaveValue(7));
    expect(screen.queryByText(text.saved)).not.toBeInTheDocument();
    fireEvent.click(save());
    expect(await screen.findByText(text.saved)).toBeVisible();
    expect(mocks.save).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ revision: 5, dailyCap: 7 }),
    });
  });

  it("keeps a conflict warning, whatever the read brings", async () => {
    mocks.save.mockRejectedValue(new Error("PHONE_CONTROL_CONFLICT"));
    const { text, cap, save, refresh } = await open();
    fireEvent.click(save());
    expect(await screen.findByText(text.conflict)).toBeVisible();
    mocks.load.mockResolvedValue({ ...settings, revision: 5, dailyCap: 7 });
    fireEvent.click(refresh());
    expect(screen.getByText(text.conflict)).toBeVisible();
    await waitFor(() => expect(cap()).toHaveValue(7));
    expect(screen.getByText(text.conflict)).toBeVisible();
    await waitFor(() => expect(refresh()).toBeEnabled());
    mocks.load.mockRejectedValue(new Error("unavailable"));
    fireEvent.click(refresh());
    expect(await screen.findByRole("alert")).toHaveTextContent(text.error);
    expect(screen.getByText(text.conflict)).toBeVisible();
  });

  it("keeps the warning about a failed save beside the choices it speaks of", async () => {
    mocks.save.mockRejectedValue(new Error("unavailable"));
    const { text, cap, save, refresh } = await open();
    fireEvent.change(cap(), { target: { value: "30" } });
    fireEvent.click(save());
    expect(await screen.findByText(text.failed)).toBeVisible();
    mocks.load.mockResolvedValue({ ...settings, sentToday: 3 });
    fireEvent.click(refresh());
    expect(screen.getByText(text.failed)).toBeVisible();
    await waitFor(() => expect(screen.getByText(/Today's sends/)).toHaveTextContent("3 / 20"));
    expect(screen.getByText(text.failed)).toBeVisible();
    expect(cap()).toHaveValue(30);
  });

  it("starts no save during the read, and keeps the choices of the same version", async () => {
    const { cap, save, refresh, submit } = await open();
    fireEvent.change(cap(), { target: { value: "30" } });
    fireEvent.click(screen.getByLabelText("WhatsApp"));
    const read = later();
    mocks.load.mockReturnValue(read.promise);
    fireEvent.click(refresh());
    // Before the screen has caught up with the read, and after.
    submit();
    await waitFor(() => expect(save()).toBeDisabled());
    submit();
    fireEvent.click(save());
    expect(mocks.save).not.toHaveBeenCalled();
    expect(cap()).toBeEnabled();
    expect(cap()).toHaveValue(30);

    read.resolve({ ...settings, sentToday: 3 });
    await waitFor(() => expect(save()).toBeEnabled());
    expect(screen.getByText(/Today's sends/)).toHaveTextContent("3 / 20");
    expect(cap()).toHaveValue(30);
    expect(screen.getByLabelText("WhatsApp")).toBeChecked();

    const answer = later();
    mocks.save.mockReturnValue(answer.promise);
    submit();
    submit();
    fireEvent.click(save());
    expect(mocks.save).toHaveBeenCalledExactlyOnceWith({
      data: {
        revision: 3,
        enabled: false,
        channels: ["sms", "whatsapp"],
        testUsers: [],
        dailyCap: 30,
      },
    });
    answer.resolve(saved);
    expect(await screen.findByText("Settings saved.")).toBeVisible();
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  describe("while the connection is away", () => {
    // Only the query library's own idea of the connection changes here.
    afterEach(() => onlineManager.setOnline(true));

    it("starts no save until the held read ends, and keeps the choices", async () => {
      const { cap, save, refresh, submit } = await open();
      fireEvent.change(cap(), { target: { value: "30" } });
      fireEvent.click(screen.getByLabelText("WhatsApp"));
      const reads = mocks.load.mock.calls.length;
      onlineManager.setOnline(false);
      fireEvent.click(refresh());
      // Before the screen has caught up with the held read, and after.
      submit();
      await waitFor(() => expect(save()).toBeDisabled());
      submit();
      fireEvent.click(save());
      expect(mocks.save).not.toHaveBeenCalled();
      expect(mocks.load).toHaveBeenCalledTimes(reads);
      expect(cap()).toBeEnabled();
      expect(cap()).toHaveValue(30);

      const read = later();
      mocks.load.mockReturnValue(read.promise);
      onlineManager.setOnline(true);
      await waitFor(() => expect(mocks.load).toHaveBeenCalledTimes(reads + 1));
      submit();
      expect(save()).toBeDisabled();
      read.resolve({ ...settings, sentToday: 3 });
      await waitFor(() => expect(save()).toBeEnabled());
      expect(screen.getByText(/Today's sends/)).toHaveTextContent("3 / 20");
      expect(cap()).toHaveValue(30);
      expect(screen.getByLabelText("WhatsApp")).toBeChecked();
      expect(mocks.save).not.toHaveBeenCalled();

      mocks.save.mockResolvedValue(saved);
      submit();
      expect(await screen.findByText("Settings saved.")).toBeVisible();
      expect(mocks.save).toHaveBeenCalledExactlyOnceWith({
        data: expect.objectContaining({
          revision: 3,
          channels: ["sms", "whatsapp"],
          dailyCap: 30,
        }),
      });
    });

    it.each([
      ["PHONE_CONTROL_CONFLICT", "conflict"],
      ["unavailable", "failed"],
    ] as const)(
      "keeps the warning after %s while the read is held and after it",
      async (error, name) => {
        mocks.save.mockRejectedValue(new Error(error));
        const { text, save, refresh } = await open();
        fireEvent.click(save());
        expect(await screen.findByText(text[name])).toBeVisible();
        onlineManager.setOnline(false);
        fireEvent.click(refresh());
        await waitFor(() => expect(save()).toBeDisabled());
        expect(screen.getByText(text[name])).toBeVisible();
        onlineManager.setOnline(true);
        await waitFor(() => expect(save()).toBeEnabled());
        expect(screen.getByText(text[name])).toBeVisible();
        expect(mocks.save).toHaveBeenCalledOnce();
      },
    );

    const waiting = {
      en: "The refresh is waiting for the connection. Saving is unavailable until it finishes.",
      ar: "التحديث بانتظار عودة الاتصال، والحفظ غير متاح حتى يكتمل.",
    };

    it.each(["ar-EG", "ar-MSA", "ar-Gulf", "en"] as SupportedLocale[])(
      "explains the wait once, inside the form, until the read resumes, in %s",
      async (locale) => {
        const note = waiting[locale === "en" ? "en" : "ar"];
        mocks.save.mockResolvedValue(saved);
        const { text, cap, save, refresh } = await open(locale);
        fireEvent.click(save());
        await screen.findByText(text.saved);
        expect(screen.queryByText(note)).not.toBeInTheDocument();
        fireEvent.change(cap(), { target: { value: "30" } });
        onlineManager.setOnline(false);
        fireEvent.click(refresh());
        const shown = await screen.findByText(note);
        const region = shown.closest('[role="status"]')!;
        expect(region).toHaveTextContent(new RegExp(`^${note}$`));
        expect(cap().form).toContainElement(shown);
        expect(screen.queryByText(text.saved)).not.toBeInTheDocument();
        // Asking again while still away changes nothing.
        fireEvent.click(refresh());
        await waitFor(() => expect(save()).toBeDisabled());
        expect(screen.getAllByText(note)).toHaveLength(1);

        const read = later();
        mocks.load.mockReturnValue(read.promise);
        onlineManager.setOnline(true);
        await waitFor(() => expect(screen.queryByText(note)).not.toBeInTheDocument());
        // Gone as soon as the read goes on, though it has not ended.
        expect(save()).toBeDisabled();
        expect(region).toBeInTheDocument();
        read.resolve(saved);
        await waitFor(() => expect(save()).toBeEnabled());
        expect(screen.queryByText(note)).not.toBeInTheDocument();
        expect(screen.queryByText(text.saved)).not.toBeInTheDocument();
        expect(cap()).toHaveValue(30);
      },
    );

    it.each([
      ["PHONE_CONTROL_CONFLICT", "conflict"],
      ["unavailable", "failed"],
    ] as const)("keeps the explanation apart from the warning after %s", async (error, name) => {
      mocks.save.mockRejectedValue(new Error(error));
      const { text, save, refresh } = await open();
      fireEvent.click(save());
      const warning = await screen.findByText(text[name]);
      onlineManager.setOnline(false);
      fireEvent.click(refresh());
      const shown = await screen.findByText(waiting.en);
      expect(screen.getAllByText(text[name])).toEqual([warning]);
      expect(warning).toHaveTextContent(new RegExp(`^${text[name]}$`));
      expect(shown.closest('[role="status"]')).not.toBe(warning.closest('[role="status"]'));
      mocks.load.mockRejectedValue(new Error("unavailable"));
      onlineManager.setOnline(true);
      expect(await screen.findByRole("alert")).toHaveTextContent(text.error);
      expect(screen.queryByText(waiting.en)).not.toBeInTheDocument();
      expect(screen.getByText(text[name])).toBeVisible();
    });

    it("does not show the explanation during an ordinary read", async () => {
      const { save, refresh } = await open();
      const read = later();
      mocks.load.mockReturnValue(read.promise);
      fireEvent.click(refresh());
      await waitFor(() => expect(save()).toBeDisabled());
      expect(screen.queryByText(waiting.en)).not.toBeInTheDocument();
      read.resolve(settings);
      await waitFor(() => expect(save()).toBeEnabled());
    });
  });
});
