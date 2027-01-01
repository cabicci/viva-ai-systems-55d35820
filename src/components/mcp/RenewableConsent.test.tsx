import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MobilePairing } from "./DevicePairing";
import { ConnectionManager } from "./ConnectionManager";

vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: "ar-EG" }) }));
vi.mock("@/components/mcp/ConnectionGuide", () => ({ ConnectionGuide: () => null }));

const fixture = vi.hoisted(() => ({
  generation: 1,
  continuity: 1,
  owner: "owner",
  login: vi.fn(),
  verify: vi.fn(),
}));
vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: fixture.owner, email: "example@example.invalid" },
    authContinuity: { continuity: fixture.continuity },
    authGeneration: fixture.generation,
    isAuthGenerationCurrent: (n: number) => n === fixture.generation,
  }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: fixture.owner }, access_token: "browser-fixture" } },
      }),
    },
  },
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword: fixture.login,
      mfa: {
        listFactors: async () => ({ data: { totp: [{ id: "factor" }] } }),
        challengeAndVerify: fixture.verify,
      },
    },
  }),
}));

const view = {
  kind: "authorization",
  clientName: "Codex",
  renewable: true,
  scopes: ["admin:write"],
};
const form = () => <ConnectionManager administration params={{ request: "request-id" }} />;
const password = "كلمة مرور حساب مسارات",
  code = "رمز تطبيق المصادقة";
async function submit(label: string, value: string) {
  const input = await screen.findByLabelText(label);
  fireEvent.change(input, { target: { value } });
  await act(async () => {
    fireEvent.submit(input.closest("form")!);
  });
}
function setup() {
  fixture.login.mockResolvedValue({
    data: { user: { id: fixture.owner }, session: { refresh_token: "before-mfa" } },
  });
  const post = vi.fn();
  const fetch = vi.fn(async (_url: string, init: RequestInit) =>
    init.method === "GET" ? Response.json(view) : post(),
  );
  vi.stubGlobal("fetch", fetch);
  return { post, fetch, page: render(form()) };
}
afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", window.location.pathname);
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  fixture.generation = fixture.continuity = 1;
  fixture.owner = "owner";
});

it("preserves the active factor across a same-account focus sign-in and uses the current generation", async () => {
  const { post, fetch, page } = setup();
  await submit(password, "fixture");
  expect(await screen.findByLabelText(code)).toBeVisible();
  fixture.generation++;
  fireEvent.focus(window);
  page.rerender(form());
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText(code)).toBeVisible();
  fixture.verify.mockResolvedValue({ data: { refresh_token: "verified-fixture" } });
  post.mockResolvedValue(Response.json({ redirect: "#codex-callback" }));
  await submit(code, "000001");
  await waitFor(() => expect(window.location.hash).toBe("#codex-callback"));
  expect(fixture.login).toHaveBeenCalledTimes(1);
  expect(post).toHaveBeenCalledTimes(1);
});
it("allows another code after a rejected code, and retries a temporary consent failure after verified MFA", async () => {
  const { post } = setup();
  fixture.verify
    .mockResolvedValueOnce({ error: { code: "mfa_verification_failed" } })
    .mockResolvedValue({ data: { refresh_token: "verified-fixture" } });
  post
    .mockResolvedValueOnce(Response.json({ error: "MCP_AUTH_UNAVAILABLE" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ redirect: "#codex-callback" }));
  await submit(password, "fixture");
  await submit(code, "000001");
  expect(await screen.findByText(/الرمز غير مقبول/)).toBeVisible();
  expect(post).not.toHaveBeenCalled();
  await submit(code, "000002");
  expect(await screen.findByText(/خدمة التحقق غير متاحة مؤقتًا/)).toBeVisible();
  expect(screen.queryByLabelText(password)).toBeNull();
  expect(screen.queryByLabelText(code)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "إعادة محاولة الربط" }));
  await waitFor(() => expect(window.location.hash).toBe("#codex-callback"));
  expect(fixture.login).toHaveBeenCalledTimes(1);
  expect(fixture.verify).toHaveBeenCalledTimes(2);
});
it("retires an unfinished challenge when the signed-in account changes", async () => {
  const { page, post } = setup();
  await submit(password, "fixture");
  expect(await screen.findByLabelText(code)).toBeVisible();
  fixture.owner = "another";
  fixture.generation++;
  fixture.continuity++;
  page.rerender(form());
  expect(await screen.findByLabelText(password)).toBeVisible();
  expect(screen.queryByLabelText(code)).toBeNull();
  expect(post).not.toHaveBeenCalled();
});
it("shows an expired authorization after MFA without prompting for credentials again", async () => {
  const { post } = setup();
  fixture.verify.mockResolvedValue({ data: { refresh_token: "verified-fixture" } });
  post.mockResolvedValue(
    Response.json({ error: "MCP_AUTHORIZATION_UNAVAILABLE" }, { status: 410 }),
  );
  await submit(password, "fixture");
  await submit(code, "000003");
  expect(await screen.findByText(/انتهت صلاحية طلب الربط/)).toBeVisible();
  expect(screen.queryByLabelText(password)).toBeNull();
  expect(screen.queryByRole("button", { name: "إعادة محاولة الربط" })).toBeNull();
});

it("keeps an active challenge if the focus revalidation temporarily fails", async () => {
  const { fetch, page } = setup();
  await submit(password, "fixture");
  fetch.mockRejectedValueOnce(new TypeError("offline"));
  fixture.generation++;
  page.rerender(form());
  expect(await screen.findByText(/تأكد من الشبكة/)).toBeVisible();
  expect(screen.getByLabelText(code)).toBeVisible();
  expect(fixture.login).toHaveBeenCalledTimes(1);
});

it("explains required dashboard verification before collecting a dedicated password", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json({ ...view, needsAdminVerification: true })),
  );
  render(form());
  expect(await screen.findByRole("link", { name: "لوحة الإدارة" })).toHaveAttribute(
    "href",
    "/admin",
  );
  expect(screen.queryByLabelText(password)).toBeNull();
  expect(fixture.login).not.toHaveBeenCalled();
});

it("collects the desktop match on the phone and completes renewable consent without a loopback navigation", async () => {
  const ticket = "sealed-phone-ticket";
  const fetch = vi.fn(async (_url: string, init: RequestInit) =>
    Response.json(init.method === "GET" ? view : { mobileComplete: true }),
  );
  vi.stubGlobal("fetch", fetch);
  fixture.login.mockResolvedValue({
    data: { user: { id: fixture.owner }, session: { refresh_token: "phone-initial" } },
  });
  fixture.verify.mockResolvedValue({ data: { refresh_token: "phone-verified" } });
  const page = render(<MobilePairing ticket={ticket} />);
  expect(fetch).not.toHaveBeenCalled();
  await submit("رقم المطابقة الظاهر على الكمبيوتر", "٠١٢٣٤٥٦٧");
  await submit(password, "fixture");
  await submit(code, "000001");
  expect(await screen.findByText(/تم إرسال اختيارك إلى الكمبيوتر/)).toBeVisible();
  expect(fetch.mock.calls[0][0]).toBe("/api/mcp/consent?mobile=" + ticket);
  const post = fetch.mock.calls.find(([, init]) => init.method === "POST")![1];
  expect(post.headers).toMatchObject({ "X-Mcp-Match": "01234567" });
  expect(JSON.parse(String(post.body))).toMatchObject({
    kind: "authorization",
    id: ticket,
    dedicatedRefresh: "phone-verified",
  });
  fixture.generation++;
  page.rerender(<MobilePairing ticket={ticket} />);
  expect(screen.getByText(/تم إرسال اختيارك إلى الكمبيوتر/)).toBeVisible();
  expect(window.location.hash).toBe("");
});
