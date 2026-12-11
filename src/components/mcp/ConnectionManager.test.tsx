import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ConnectionManager } from "./ConnectionManager";

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "owner", email: "fixture@example.invalid" },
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
    expiresAt: "2026-12-12",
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
  expect(within(codex).getByText("اتصال متجدد حتى الإلغاء")).toBeVisible();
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
