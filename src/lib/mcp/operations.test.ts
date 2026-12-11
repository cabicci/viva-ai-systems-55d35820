// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { Operations, type Operation } from "./operations.server";
import { MemoryStore } from "./test-store";
import { hash } from "./crypto.server";
import type { Principal } from "./contracts";
const p: Principal = {
  userId: "u1",
  sessionId: "s1",
  token: "secret",
  expires: Date.now() / 1000 + 600,
  admin: true,
  grantId: "g1",
  clientId: "c1",
  scopes: ["admin:write"],
};
function setup() {
  const store = new MemoryStore(),
    run = vi.fn(async () => ({ ok: true })),
    operation: Operation = {
      id: "COM-CONFIRM",
      title: "Confirm received funds",
      description: "Requires bank evidence",
      scope: "admin:write",
      write: true,
      input: z.object({ amount: z.number().positive(), reference: z.string().min(3) }).strict(),
      run,
    };
  return { store, run, engine: new Operations([operation], store, "https://masaarat.ai") };
}
describe("MCP writes", () => {
  it("does not execute until explicit browser approval, and uses one atomic attempt", async () => {
    const f = setup(),
      input = { amount: 500, reference: "bank-ref" },
      prepared = await f.engine.call("COM-CONFIRM", input, p);
    const approval = String(prepared.approvalId);
    expect(f.run).not.toHaveBeenCalled();
    await expect(f.engine.call("COM-CONFIRM", input, p, approval)).rejects.toThrow(
      "MCP_APPROVAL_REQUIRED",
    );
    await f.store.approve(await hash(approval), p.userId);
    const results = await Promise.allSettled([
      f.engine.call("COM-CONFIRM", input, p, approval),
      f.engine.call("COM-CONFIRM", input, p, approval),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(f.run).toHaveBeenCalledTimes(1);
  });
  it("binds approval to actor, connection, operation and exact arguments", async () => {
    const f = setup(),
      input = { amount: 500, reference: "bank-ref" },
      prepared = await f.engine.call("COM-CONFIRM", input, p),
      a = String(prepared.approvalId);
    await f.store.approve(await hash(a), p.userId);
    for (const [args, actor] of [
      [{ ...input, amount: 600 }, p],
      [input, { ...p, userId: "u2" }],
      [input, { ...p, grantId: "g2" }],
    ] as const)
      await expect(f.engine.call("COM-CONFIRM", args, actor, a)).rejects.toThrow(
        "MCP_APPROVAL_REQUIRED",
      );
    expect(f.run).not.toHaveBeenCalled();
  });
  it("denies missing scope and revoked administration before preparing or executing", async () => {
    const f = setup();
    await expect(
      f.engine.call(
        "COM-CONFIRM",
        { amount: 500, reference: "ref" },
        { ...p, scopes: ["admin:read"] },
      ),
    ).rejects.toThrow("insufficient_scope");
    await expect(
      f.engine.call("COM-CONFIRM", { amount: 500, reference: "ref" }, { ...p, admin: false }),
    ).rejects.toThrow("MCP_ADMIN_MFA_REQUIRED");
    expect(f.store.entries.size).toBe(0);
  });
  it("never retries an ambiguous payment and does not log secrets or raw arguments in audit", async () => {
    const f = setup(),
      input = { amount: 500, reference: "private bank ref" },
      prepared = await f.engine.call("COM-CONFIRM", input, p),
      a = String(prepared.approvalId);
    await f.store.approve(await hash(a), p.userId);
    f.run.mockRejectedValueOnce(new Error("provider private-token"));
    await expect(f.engine.call("COM-CONFIRM", input, p, a)).rejects.toThrow(
      "MCP_RESULT_UNKNOWN_CHECK_NATIVE_RECORD",
    );
    await expect(f.engine.call("COM-CONFIRM", input, p, a)).rejects.toThrow(
      "MCP_ALREADY_ATTEMPTED",
    );
    expect(f.run).toHaveBeenCalledTimes(1);
    const audit = JSON.stringify([...f.store.entries].filter(([k]) => k.startsWith("audit:")));
    expect(audit).not.toContain("private");
    expect(audit).not.toContain("secret");
  });
});
