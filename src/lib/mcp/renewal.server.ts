import { recordConnection } from "./connection-audit.server";
import { z } from "zod";
import {
  McpFailure,
  scopes,
  type Config,
  type NativeIdentity,
  type JsonObject,
  type Store,
} from "./contracts";
import { encrypt, decrypt, randomToken } from "./crypto.server";

export const renewableClient = "masaarat-codex";
type Identity = (access: string) => Promise<NativeIdentity>;
export type RenewSession = (refresh: string) => Promise<{ access: string; refresh: string }>;
export type GrantChange = (
  action: "open" | "reserve" | "publish" | "release" | "reject" | "close",
  id: string,
  owner: string,
  generation: number,
  payload: JsonObject,
) => Promise<boolean>;
const grant = z.object({
  clientId: z.string(),
  resource: z.string(),
  scopes: z.array(z.enum(scopes)),
  sessionId: z.string(),
  generation: z.number().int(),
  secret: z.string(),
});
const ticket = z.object({
  id: z.string().length(43),
  generation: z.number().int().nonnegative(),
  expires: z.number(),
});
const invalid = () => new McpFailure("invalid_grant");
export const refreshRequest = z
  .object({
    grant_type: z.literal("refresh_token"),
    client_id: z.string(),
    refresh_token: z.string().max(2048),
    resource: z.string().optional(),
    scope: z.string().optional(),
  })
  .strict();

export class RenewableGrants {
  constructor(
    readonly config: Config,
    readonly store: Store,
    readonly verify: Identity,
    readonly renew: RenewSession,
    readonly change: GrantChange,
    readonly now = () => Date.now(),
  ) {}

  // Browser consent and the isolated provider session must belong to the same person.
  async verifyDedicated(refresh: string, browser: NativeIdentity) {
    const tokens = await this.renew(refresh);
    const native = await this.verify(tokens.access);
    if (native.userId !== browser.userId || native.sessionId === browser.sessionId) throw invalid();
    return { native, refresh: tokens.refresh };
  }

  private async seal(id: string, access: string, refresh: string) {
    return encrypt(JSON.stringify({ access, refresh }), this.config.encryptionKey, `session:${id}`);
  }

  private async issue(id: string, generation: number, native: NativeIdentity, selected: string[]) {
    const expires = Math.min(native.expires * 1000, this.now() + 3600000);
    const data = { id, generation, expires };
    const encode = async (type: string) =>
      type + "." + (await encrypt(JSON.stringify(data), this.config.encryptionKey, type));
    return {
      access_token: await encode("mca"),
      refresh_token: await encode("mcr"),
      token_type: "Bearer",
      expires_in: Math.max(0, Math.floor((expires - this.now()) / 1000)),
      scope: selected.join(" "),
    };
  }

  private async decode(token: string, type: "mca" | "mcr") {
    if (!token.startsWith(type + ".") || token.length > 2048) throw invalid();
    try {
      return ticket.parse(
        JSON.parse(await decrypt(token.slice(4), this.config.encryptionKey, type)),
      );
    } catch {
      throw invalid();
    }
  }

  async open(
    clientId: string,
    selected: (typeof scopes)[number][],
    native: NativeIdentity,
    refresh: string,
  ) {
    if (
      clientId !== renewableClient ||
      !Object.hasOwn(this.config.clients, clientId) ||
      !native.admin
    )
      throw invalid();
    const id = randomToken();
    const payload = {
      clientId,
      scopes: selected,
      resource: this.config.resource,
      sessionId: native.sessionId,
      secret: await this.seal(id, native.token, refresh),
      generation: 0,
    };
    if (!(await this.change("open", id, native.userId, 0, payload))) throw invalid();
    const issued = await this.issue(id, 0, native, selected);
    await recordConnection(
      this.store,
      id,
      native.userId,
      payload,
      { event: "connection.linked", via: "authorization" },
      this.now(),
    );
    return issued;
  }

  private async load(id: string) {
    const row = await this.store.read("grant", id);
    if (!row || row.consumed || !row.owner) throw invalid();
    const g = grant.parse(row.payload);
    if (g.resource !== this.config.resource || !Object.hasOwn(this.config.clients, g.clientId))
      throw invalid();
    return { ...g, owner: row.owner };
  }

  private async secrets(id: string, ciphertext: string) {
    return z
      .object({ access: z.string(), refresh: z.string() })
      .parse(JSON.parse(await decrypt(ciphertext, this.config.encryptionKey, `session:${id}`)));
  }

  async rotate(input: unknown) {
    const args = refreshRequest.parse(input);
    const { id, generation } = await this.decode(args.refresh_token, "mcr");
    const g = await this.load(id);
    if (
      args.client_id !== g.clientId ||
      (args.resource !== undefined && args.resource !== g.resource)
    )
      throw invalid();
    if (args.scope !== undefined) {
      const requested = [...new Set(args.scope.split(" ").filter(Boolean))].sort();
      if (requested.join(" ") !== [...g.scopes].sort().join(" "))
        throw new McpFailure("invalid_scope");
    }
    // A used, authentic refresh ticket invalidates its own family inside the database lock.
    const lease = randomToken();
    if (!(await this.change("reserve", id, g.owner, generation, { lease }))) {
      await this.load(id); // Revoked or replayed token families fail closed.
      throw new McpFailure("temporarily_unavailable", 503);
    }
    try {
      const old = await this.secrets(id, g.secret);
      const next = await this.renew(old.refresh);
      const native = await this.verify(next.access);
      if (native.userId !== g.owner || native.sessionId !== g.sessionId || !native.admin)
        throw invalid();
      const secret = await this.seal(id, next.access, next.refresh);
      if (!(await this.change("publish", id, g.owner, generation, { secret, lease })))
        throw invalid();
      return await this.issue(id, generation + 1, native, g.scopes);
    } catch (error) {
      const permanent = error instanceof McpFailure && error.status < 500;
      await this.change(permanent ? "reject" : "release", id, g.owner, generation, { lease });
      if (!permanent) throw new McpFailure("temporarily_unavailable", 503);
      throw error;
    }
  }

  async authenticate(token: string) {
    try {
      const { id, generation, expires } = await this.decode(token, "mca");
      if (expires <= this.now()) throw invalid();
      const g = await this.load(id);
      if (generation !== g.generation) throw invalid();
      const { access } = await this.secrets(id, g.secret);
      const native = await this.verify(access);
      if (!native.admin || native.userId !== g.owner || native.sessionId !== g.sessionId)
        throw invalid();
      return { ...native, grantId: id, clientId: g.clientId, scopes: g.scopes };
    } catch (error) {
      if (error instanceof McpFailure && error.status === 503) throw error;
      throw new McpFailure("invalid_token", 401);
    }
  }

  async revokeToken(token: string, client: string) {
    let id: string;
    try {
      ({ id } = await this.decode(token, token.startsWith("mcr.") ? "mcr" : "mca"));
    } catch {
      return;
    }
    const row = await this.store.read("grant", id);
    if (row?.owner && row.payload.clientId === client) {
      const closed = await this.change("close", id, row.owner, 0, {});
      if (closed && !row.consumed)
        await recordConnection(
          this.store,
          id,
          row.owner,
          row.payload,
          { event: "connection.revoked", via: "client" },
          this.now(),
        );
    }
  }
}
