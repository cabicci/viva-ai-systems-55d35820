import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { ConnectionManager } from "./ConnectionManager";

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "owner", email: "fixture@example.invalid", phone: "+12025550123" },
    authGeneration: 1,
    authContinuity: { continuity: 1 },
    isAuthGenerationCurrent: () => true,
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: "owner" }, access_token: "fixture" } },
      }),
    },
  },
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("shows the owner's scopes and revokes only the chosen connection", async () => {
  const first = {
    id: "a".repeat(43),
    client: "masaarat-codex",
    expiresAt: "infinity",
    scopes: ["admin:write"],
  };
  const second = {
    id: "b".repeat(43),
    client: "second",
    expiresAt: "2032-01-15T10:30:00Z",
    scopes: ["platform:read"],
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ kind: "connections", grants: [first, second] }))
    .mockResolvedValueOnce(Response.json({ revoked: true }))
    .mockResolvedValueOnce(Response.json({ kind: "connections", grants: [second] }));
  vi.stubGlobal("fetch", fetch);
  render(<ConnectionManager administration />);
  const codex = (await screen.findByText("Codex")).closest("article")!;
  expect(within(codex).getByText("إجراءات الإدارة")).toBeVisible();
  expect(within(codex).getByText(/اتصال متجدد.*جلسة الربط وصلاحية الإدارة/)).toBeVisible();
  const temporary = screen.getByText("second").closest("article")!;
  const expiry = within(temporary).getByText(/١٥ يناير ٢٠٣٢.*١٢:٣٠/);
  expect(expiry).toHaveAttribute("datetime", second.expiresAt);
  expect(temporary).toHaveTextContent("بتوقيت القاهرة");
  expect(codex.querySelector("time")).toBeNull();
  fireEvent.click(within(codex).getByRole("button", { name: "إلغاء الاتصال" }));
  await waitFor(() => expect(screen.queryByText("Codex")).toBeNull());
  expect(screen.getByText("second")).toBeVisible();
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(Array(3).fill("/api/mcp/consent"));
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
    kind: "revoke",
    approve: false,
    id: first.id,
  });
});

it.each([
  ["ar-EG", "متوقف — محتاج إعادة ربط"],
  ["ar-MSA", "متوقف — يلزم إعادة الربط"],
  ["ar-Gulf", "متوقف — يحتاج إعادة ربط"],
  ["en", "Disconnected — reconnect required"],
] as const)(
  "replaces the lifetime of a stopped connection and keeps its cancel button (%s)",
  async (locale, label) => {
    const stopped = {
      id: "a".repeat(43),
      client: "masaarat-codex",
      expiresAt: "infinity",
      scopes: [],
      status: "reconnect",
    };
    const pending = {
      ...stopped,
      id: "b".repeat(43),
      client: "second",
      status: "unknown",
      expiresAt: "2032-01-15T10:30:00Z",
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ kind: "connections", grants: [stopped, pending] }))
      .mockResolvedValueOnce(Response.json({ revoked: true }))
      .mockResolvedValueOnce(Response.json({ kind: "connections", grants: [pending] }));
    vi.stubGlobal("fetch", fetch);
    render(
      <LocaleProvider initialLocale={locale}>
        <ConnectionManager administration />
      </LocaleProvider>,
    );
    const card = (await screen.findByText(label)).closest("article")!;
    expect(card).not.toHaveTextContent("اتصال متجدد");
    expect(
      screen.getByText(
        locale === "en" ? "Could not verify connection status" : "تعذّر التحقق من حالة الاتصال",
      ),
    ).toBeVisible();
    expect(document.querySelector("time")).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "إلغاء الاتصال" }));
    await waitFor(() => expect(screen.queryByText(label)).toBeNull());
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      kind: "revoke",
      id: stopped.id,
      approve: false,
    });
    expect(screen.getByText("second")).toBeVisible();
  },
);

const platformLabel =
  "قراءة معلومات المنصة العامة، ومعرّف حسابك، ورقم هاتفك الموثّق ووقت توثيقه إن وُجدا، وحالة طلب تواصل عند تقديم إثباته";

function showConsent(
  scopes: string[],
  renewable: boolean,
  device?: object,
  locale: "en" | "ar-EG" = "ar-EG",
) {
  const fetch = vi.fn().mockResolvedValueOnce(
    Response.json({
      kind: "authorization",
      clientName: "Codex",
      resource: "https://example.invalid",
      scopes,
      device,
      renewable,
    }),
  );
  vi.stubGlobal("fetch", fetch);
  render(
    <LocaleProvider initialLocale={locale}>
      <ConnectionManager administration params={{ request: "r".repeat(43) }} />
    </LocaleProvider>,
  );
  return fetch;
}

it.each([false, true])(
  "explains platform access before consent without showing the phone (renewable=%s)",
  async (renewable) => {
    const fetch = showConsent(["platform:read"], renewable);
    const label = await screen.findByText(platformLabel);
    expect(label).toBeVisible();
    expect(label.tagName).toBe("LI");
    const name = renewable ? "السماح بالاتصال المتجدد" : "السماح بالاتصال";
    const button = screen.getByRole("button", { name });
    expect(button).toBeVisible();
    expect(label.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.body).not.toHaveTextContent("+12025550123");
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].method).toBe("GET");
  },
);

it("shows the requesting browser and only requested purposes before consent", async () => {
  const fetch = showConsent(
    ["admin:read"],
    false,
    { kind: "computer", system: "Windows", browser: "Edge" },
    "en",
  );
  const description = await screen.findByText("Computer · Windows · Edge");
  const purpose = screen.getByText("View administration data and platform reports");
  const button = screen.getByRole("button", { name: "السماح بالاتصال" });
  for (const part of [description, purpose]) {
    expect(part).toBeVisible();
    expect(part.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(screen.queryByText(/Request changes/)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("omits the platform explanation when only learning access is requested", async () => {
  const fetch = showConsent(["learning:read"], false);
  expect(await screen.findByText("قراءة تعلّمي")).toBeVisible();
  expect(screen.getByText("جهاز غير معروف")).toBeVisible();
  expect(screen.queryByText(platformLabel)).toBeNull();
  expect(document.body).not.toHaveTextContent("+12025550123");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].method).toBe("GET");
});

it("explains platform access on an existing connection without showing the phone", async () => {
  const grant = {
    id: "c".repeat(43),
    client: "masaarat-codex",
    expiresAt: "infinity",
    scopes: ["platform:read"],
  };
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ kind: "connections", grants: [grant] }));
  vi.stubGlobal("fetch", fetch);
  render(<ConnectionManager administration />);
  const article = await screen.findByRole("article");
  expect(within(article).getByText(platformLabel)).toBeVisible();
  expect(document.body).not.toHaveTextContent("+12025550123");
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1].method).toBe("GET");
});

it.each(["ar-EG", "ar-Gulf", "ar-MSA", "en"] as const)(
  "reviews a lesson upload without sending it (%s)",
  async (locale) => {
    const name = "مقدمة-" + "a".repeat(110) + ".pdf";
    const fetch = vi.fn().mockResolvedValueOnce(
      Response.json({
        kind: "operation",
        operation: "ADM-CUR-UPLOAD",
        title: "رفع أصل خاص للمنهج",
        input: {
          course: "c-123",
          lesson: "l-5",
          fileName: name,
          mime: "application/pdf",
          base64: { encoding: "base64", estimatedBytes: 512 },
        },
        expiresAt: "2030-01-10T10:05:00Z",
        fingerprint: "review-digest",
      }),
    );
    vi.stubGlobal("fetch", fetch);
    render(
      <LocaleProvider initialLocale={locale}>
        <ConnectionManager administration params={{ approval: "file-review" }} />
      </LocaleProvider>,
    );
    const en = locale === "en";
    expect(await screen.findByText(name)).toBeVisible();
    expect(screen.getByText(en ? /not be overwritten/ : /لن يحلّ محل ملف/)).toBeVisible();
    expect(screen.getByText(en ? "Course ID" : "معرّف المنهج")).toBeVisible();
    expect(screen.getByText("l-5")).toBeVisible();
    expect(screen.getByText("application/pdf")).toBeVisible();
    expect(screen.getByText(en ? "512 bytes" : "٥١٢ بايت")).toBeVisible();
    expect(screen.getByText("review-digest")).toBeVisible();
    expect(document.querySelector("time")).toHaveAttribute("datetime", "2030-01-10T10:05:00Z");
    expect(document.querySelector("pre")).not.toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][1].method).toBe("GET");
  },
);

it.each([true, false])(
  "shows the receipt order and submits only the original decision (%s)",
  async (approve) => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          kind: "operation",
          operation: "PAY-RECEIPT-UP",
          title: "إرفاق إيصال دفع يدوي",
          input: {
            orderId: "order-77",
            mime: "image/png",
            base64: { encoding: "base64", estimatedBytes: 22 },
          },
        }),
      )
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal("fetch", fetch);
    render(
      <LocaleProvider initialLocale="ar-EG">
        <ConnectionManager administration params={{ approval: "receipt-review" }} />
      </LocaleProvider>,
    );
    expect(await screen.findByText(/قد يُرسل إشعار.*لا يؤكد استلام المبلغ/)).toBeVisible();
    expect(screen.getByText("رقم الطلب")).toBeVisible();
    expect(screen.getByText("order-77")).toBeVisible();
    expect(screen.queryByText("اسم الملف")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: approve ? "أوافق على هذه العملية" : "رفض" }),
    );
    await screen.findByText(/تم حفظ اختيارك/);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({
      kind: "operation",
      id: "receipt-review",
      approve,
    });
  },
);

it("explains a non-file change and distinguishes fixed values from the submitted ones", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValueOnce(
      Response.json({
        kind: "operation",
        operation: "COM-MANAGE-ACCESS-EXTEND",
        title: "تمديد صلاحية حق قائم",
        description: "معرف الحق والمدة والسبب ← تحديث تاريخ انتهاء الوصول.",
        fixed: { operation: "extend" },
        input: { reason: "طلب المستفيد" },
      }),
    ),
  );
  render(
    <LocaleProvider initialLocale="ar-EG">
      <ConnectionManager administration params={{ approval: "access-review" }} />
    </LocaleProvider>,
  );
  expect(await screen.findByText("تحديث تاريخ انتهاء الوصول.")).toBeVisible();
  expect(screen.getByText("قيم محددة لهذه العملية")).toBeVisible();
  expect(screen.getByText("extend")).toBeVisible();
  expect(screen.getByText("طلب المستفيد")).toBeVisible();
});
