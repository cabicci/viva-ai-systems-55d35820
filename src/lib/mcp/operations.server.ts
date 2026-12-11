import { z } from "zod";
import { McpFailure, type Scope, type Principal, type Store, type JsonObject } from "./contracts";
import { canonical, hash, randomToken } from "./crypto.server";

export type Operation = {
  id: string;
  title: string;
  description: string;
  scope: Scope;
  write: boolean;
  input: z.ZodType;
  run: (input: JsonObject, principal: Principal) => Promise<unknown>;
};
export function authorizeOperation(operation: Operation, principal: Principal) {
  if (!principal.scopes.includes(operation.scope)) throw new McpFailure("insufficient_scope", 403);
  if (operation.scope.startsWith("admin:") && !principal.admin)
    throw new McpFailure("MCP_ADMIN_MFA_REQUIRED", 403);
}

export class Operations {
  constructor(
    readonly operations: Operation[],
    readonly store: Store,
    readonly origin: string,
    readonly now = () => Date.now(),
  ) {
    if (new Set(operations.map((x) => x.id)).size !== operations.length)
      throw new Error("Duplicate MCP operation");
  }
  async call(id: string, raw: unknown, principal: Principal, approval?: string) {
    const op = this.operations.find((x) => x.id === id);
    if (!op) throw new McpFailure("MCP_UNKNOWN_OPERATION", 404);
    authorizeOperation(op, principal);
    const input = op.input.parse(raw) as JsonObject;
    const digest = await hash(
      canonical({ id, input, grant: principal.grantId, user: principal.userId }),
    );
    if (op.write) {
      if (!approval) {
        const key = randomToken();
        await this.store.create(
          "approval",
          await hash(key),
          principal.userId,
          {
            operation: id,
            title: op.title,
            input,
            digest,
            grant: principal.grantId,
            approved: false,
          },
          Math.min(this.now() + 300_000, principal.expires * 1000),
        );
        return {
          status: "confirmation_required",
          operation: id,
          approvalId: key,
          url: `${this.origin}/mcp/connect?approval=${key}`,
          expiresIn: 300,
        };
      }
      const key = await hash(
        z
          .string()
          .regex(/^[A-Za-z0-9_-]{43}$/)
          .parse(approval),
      );
      const row = await this.store.read("approval", key);
      if (
        !row ||
        row.owner !== principal.userId ||
        row.payload.digest !== digest ||
        row.payload.grant !== principal.grantId ||
        row.payload.approved !== true
      )
        throw new McpFailure("MCP_APPROVAL_REQUIRED", 403);
      if (row.consumed || !(await this.store.consume("approval", key, principal.userId)))
        throw new McpFailure("MCP_ALREADY_ATTEMPTED", 409);
    }
    const receipt = randomToken(),
      auditKey = await hash(receipt);
    // Persist attempt evidence before execution; if storage fails no native work begins.
    await this.store.create(
      "audit",
      auditKey,
      principal.userId,
      { operation: id, client: principal.clientId, digest, write: op.write, state: "started" },
      this.now() + 30 * 86400_000,
    );
    try {
      const value = await op.run(input, principal);
      await this.store.create(
        "audit",
        await hash(`${receipt}:result`),
        principal.userId,
        { operation: id, receipt, state: "returned" },
        this.now() + 30 * 86400_000,
      );
      return { status: "returned", receipt, value: value ?? null };
    } catch {
      // Do not log private data, credentials, provider responses or retry a write.
      await this.store
        .create(
          "audit",
          await hash(`${receipt}:failed`),
          principal.userId,
          { operation: id, receipt, state: "failed_or_unknown" },
          this.now() + 30 * 86400_000,
        )
        .catch(() => {});
      throw new McpFailure(
        op.write ? "MCP_RESULT_UNKNOWN_CHECK_NATIVE_RECORD" : "MCP_NATIVE_UNAVAILABLE",
        409,
      );
    }
  }
}
