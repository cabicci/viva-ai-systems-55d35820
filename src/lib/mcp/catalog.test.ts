// @vitest-environment node
import { describe, it, expect } from "vitest";
import { z } from "zod";
import {
  capabilityCatalog,
  buildOperations,
  nativeInput,
  rpcInput,
  schemaFor,
} from "./adapters.server";
import source from "../../../docs/mcp/source-inventory.json";
import type { Principal } from "./contracts";
const p: Principal = {
  userId: "00000000-0000-4000-8000-000000000001",
  sessionId: "session",
  token: "private",
  admin: true,
  expires: Date.now() / 1000 + 600,
  grantId: "grant",
  clientId: "codex",
  scopes: ["admin:read"],
};
describe("MCP complete inventory and native boundaries", () => {
  it("classifies every original capability with no silent fallbacks or duplicate ids", () => {
    expect(capabilityCatalog).toHaveLength(270);
    expect(new Set(capabilityCatalog.map((x) => x.id)).size).toBe(270);
    expect(capabilityCatalog.map((x) => x.id).sort()).toEqual(source.map((x) => x.id).sort());
    const descriptions = new Map(source.map(({ id, behavior }) => [id, behavior]));
    for (const row of capabilityCatalog) expect(row.description).toBe(descriptions.get(row.id));
    expect(capabilityCatalog.some((x) => x.type === "pending")).toBe(false);
    const ops = buildOperations("https://masaarat.ai", async () => {
      throw new Error("Network not allowed");
    });
    for (const op of ops) expect(() => z.toJSONSchema(op.input, { io: "input" })).not.toThrow();
  });
  it("does not expose a provider webhook, service primitive, SQL executor or arbitrary route", () => {
    const ops = buildOperations("https://masaarat.ai", async () => new Response());
    expect(ops.some((o) => o.id.startsWith("OPS-") || o.id.startsWith("DB-"))).toBe(false);
    expect(
      capabilityCatalog
        .filter((x) => x.type === "native" || x.type === "rpc")
        .every((x) => !!x.target),
    ).toBe(true);
  });
  it("fences shared read endpoints against hidden mutations", () => {
    for (const key of ["COM-MY-MAIL-PREFERENCES-GET", "EXT-NOTICE-PREF-GET"]) {
      const b = capabilityCatalog.find((x) => x.id === key)!;
      expect(() => schemaFor(b).parse({ marketing_opt_out: true, opted_in: true })).toThrow();
    }
    const b = capabilityCatalog.find((x) => x.id === "ADM-CUR-LIST")!;
    expect(() => schemaFor(b).parse({ action: "approve" })).toThrow();
    expect(() => nativeInput(b, { action: "approve" }, p)).toThrow("MCP_FIXED_OPERATION");
  });
  it("never records a visit or enrollment merely to read a lesson or records", () => {
    for (const key of ["LRN-CONTENTS", "LRN-RECORDS"]) {
      const b = capabilityCatalog.find((x) => x.id === key)!;
      expect((rpcInput(b, {}, p).p_data as Record<string, unknown>).readOnly).toBe(true);
    }
  });
  it("binds native ownership and technical quiz revision to the verified actor", () => {
    const b = capabilityCatalog.find((x) => x.id === "PAY-INV-ACCEPT")!;
    expect(nativeInput(b, { invitationId: crypto.randomUUID() }, p)).toHaveProperty(
      "expectedAccountId",
      p.userId,
    );
    expect(() => nativeInput(b, { expectedAccountId: "other" }, p)).toThrow("MCP_ACCOUNT_CHANGED");
    const quiz = capabilityCatalog.find((x) => x.id === "TECH-QUIZ")!;
    const data = rpcInput(
      quiz,
      {
        lesson: "L1",
        locale: "en",
        data: { answer: 0 },
        requestId: crypto.randomUUID(),
        expectedRevision: 7,
      },
      p,
    ).p_data as Record<string, unknown>;
    expect(data._technicalCommand).toMatchObject({ actorId: p.userId, expectedRevision: 7 });
    expect(() =>
      rpcInput(quiz, { data: { _technicalCommand: { actorId: "other" } } }, p),
    ).toThrow();
  });
  it("marks model use, grading, imports and financial commands as writes requiring confirmation", () => {
    for (const key of [
      "AI-NATIVE",
      "AI-KIDS",
      "LRN-REPORT-MAKE",
      "LRN-MISSION-GRADE",
      "COM-CONFIRM",
      "COM-REFUND",
      "ADM-CUR-APPROVE",
      "ADM-VALIDATERAGIMPORTSTAGING",
    ])
      expect(capabilityCatalog.find((x) => x.id === key)?.write, key).toBe(true);
  });
});
