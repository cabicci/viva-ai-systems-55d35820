// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { adminCommerceView } from "../admin-views.functions";
import {
  commerceCommand,
  dispatchCommerceInvitations,
  previewCommerceInvitation,
} from "../commerce.functions";
import type { AdminData } from "../contracts";

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware() {
      return this;
    },
    inputValidator: validator,
    validator,
  }),
}));
function validator(parse: (input: unknown) => unknown) {
  return {
    handler:
      (fn: (args: unknown) => unknown) =>
      ({ data, context }: Args) =>
        fn({ data: parse(data), context }),
  };
}

const account = "00000000-0000-4000-8000-000000000001";
const group = "00000000-0000-4000-8000-000000000002";
const rows = {
  orders: [
    {
      id: "o",
      reference: "ORDER-1",
      recipient_email: "private@example.test",
      user_id: "private-user",
      package: "catalogue",
      review_status: "approved",
      final_minor: 29900,
      currency: "EGP",
      expires_at: "2026-12-01",
      receipts: [{ path: "private-photo" }],
    },
  ],
  payments: [
    {
      id: "p",
      transaction_reference: "PAY-1",
      user_id: "private-user",
      amount_minor: 29900,
      currency: "EGP",
    },
  ],
  entitlements: [
    {
      id: "e",
      user_id: "private-user",
      package: "a",
      starts_at: "2026-10-01",
      ends_at: "2026-11-01",
    },
  ],
  grants: [{ id: "g", user_id: "private-user", package: "b" }],
  allocations: [{ order_id: "o", payment_id: "p", amount_minor: 29900 }],
  refunds: [{ id: "r", order_id: "o", payment_id: "p", amount_minor: 400 }],
  invitations: [
    { id: "i", group_id: group, email: "private@example.test", delivery: "private-mail" },
  ],
  groups: [{ id: group }],
  offers: [{ id: "f", code: "private-code" }],
  methods: [{ id: "m" }],
  audit: [
    {
      id: "a",
      actor: "private-actor",
      action: "approved",
      target_id: "private-target",
      created_at: "2026-10-03",
      details: { note: "private-log" },
    },
  ],
};
function session(aal: string | null = "aal2", role = true, error: unknown = null) {
  const rpc = vi.fn(async (name: string) =>
    name === "has_role" ? { data: role, error } : { data: rows, error: null },
  );
  const invoke = vi.fn(async () => ({
    data: { accepted: 0, pending: 0, claimed: 0 },
    error: null,
  }));
  return { userId: account, claims: { aal }, supabase: { rpc, functions: { invoke } } };
}
type Args = { data: unknown; context: ReturnType<typeof session> };
const get = adminCommerceView as unknown as (args: Args) => Promise<AdminData | string>;
const command = commerceCommand as unknown as (args: Args) => Promise<unknown>;
const preview = previewCommerceInvitation as unknown as (args: Args) => Promise<unknown>;
const dispatch = dispatchCommerceInvitations as unknown as (args: Args) => Promise<unknown>;
const data = { view: "export", expectedAccountId: account };

describe("verified commerce administration", () => {
  it("requires the current account, two-step verification and a positive role result before reading records", async () => {
    const changed = session();
    await expect(
      get({ data: { ...data, expectedAccountId: group }, context: changed }),
    ).rejects.toThrow("ACCOUNT_CHANGED");
    expect(changed.supabase.rpc).not.toHaveBeenCalled();
    for (const context of [
      session(null),
      session("aal1"),
      session("aal2", false),
      session("aal2", true, new Error("offline")),
    ]) {
      await expect(get({ data, context })).rejects.toThrow();
      await expect(
        command({ data: { action: "admin_list", data: {} }, context }),
      ).rejects.toThrow();
      await expect(preview({ data: { id: group }, context })).rejects.toThrow();
      await expect(dispatch({ data: { groupId: group }, context })).rejects.toThrow();
      expect(context.supabase.rpc.mock.calls.every(([name]) => name === "has_role")).toBe(true);
      expect(context.supabase.functions.invoke).not.toHaveBeenCalled();
    }
  });
  it("exports commercial data without personal identifiers, codes, receipt images or raw audit details", async () => {
    const context = session();
    const csv = (await get({ data, context })) as string;
    expect(context.supabase.rpc.mock.calls).toEqual([
      ["has_role", { _user_id: account, _role: "admin" }],
      ["commerce_command", { p_action: "admin_list", p_data: {} }],
    ]);
    expect(csv).not.toMatch(/private|email|user|details|actor|target/);
    const lines = csv.split("\r\n");
    expect(lines).toHaveLength(10);
    for (const line of lines) expect(line.split(",")).toHaveLength(11);
    expect(lines[1]).toContain('"catalogue","approved","29900","EGP"');
    expect(lines[1]).toContain('"2026-12-01","ORDER-1"');
    expect(lines[2]).toContain('"PAY-1"');
    expect(lines[3]).toContain('"allocated","29900","EGP","p"');
    expect(lines[4]).toContain('"recorded","400","EGP","p"');
    expect(lines[5]).toContain('"0"');
    expect(lines[6]).toContain('"2026-10-01","2026-11-01"');
  });
  it.each([
    ["payments", ["orders", "payments", "entitlements", "grants", "allocations", "refunds"]],
    ["offers", ["offers"]],
    ["groups", ["groups", "invitations"]],
    ["settings", ["methods"]],
    ["audit", ["audit"]],
  ] as const)("limits %s to its own data", async (view, keys) => {
    const result = (await get({ data: { ...data, view }, context: session() })) as AdminData;
    expect(Object.keys(result).sort()).toEqual(Object.keys(rows).sort());
    expect(
      Object.entries(result)
        .filter(([, list]) => list.length)
        .map(([key]) => key)
        .sort(),
    ).toEqual([...keys].sort());
    if (view === "audit") expect(result.audit?.[0].details).toBeNull();
  });
  it("passes only the group to the manual dispatch endpoint after verification", async () => {
    const context = session();
    await dispatch({ data: { groupId: group }, context });
    expect(context.supabase.rpc.mock.calls).toEqual([
      ["has_role", { _user_id: account, _role: "admin" }],
    ]);
    expect(context.supabase.functions.invoke.mock.calls).toEqual([
      ["commerce-invitations", { body: { group_id: group } }],
    ]);
  });
});
