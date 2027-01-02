import { recordConnection } from "./connection-audit.server";
import { RenewableGrants, renewableClient } from "./renewal.server";
import { z } from "zod";
import {
  McpFailure,
  scopes,
  type Config,
  type Store,
  type NativeIdentity,
  type Grant,
  type Principal,
  type JsonObject,
} from "./contracts";
import { hash, randomToken, encrypt, decrypt } from "./crypto.server";

// A coarse, self-reported description for the consent screen only.
// Never persist the raw header or use these hints to authorize a request.
export function pairingDevice(header: string | null) {
  const ua = header?.slice(0, 512) ?? "";
  const system = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Windows NT/.test(ua)
        ? "Windows"
        : /Macintosh/.test(ua)
          ? "macOS"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  const kind = /iPad|Tablet/.test(ua)
    ? "tablet"
    : /Mobile|iPhone|iPod/.test(ua)
      ? "phone"
      : system === "Android" || !system
        ? null
        : "computer";
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? "Edge"
    : /Firefox\/|FxiOS\//.test(ua)
      ? "Firefox"
      : /OPR\//.test(ua)
        ? "Opera"
        : /SamsungBrowser\//.test(ua)
          ? "Samsung Internet"
          : /Chrome\/|CriOS\//.test(ua)
            ? "Chrome"
            : /Version\/.+Safari\//.test(ua)
              ? "Safari"
              : null;
  return { kind, system, browser } as const;
}

const authorization = z
  .object({
    response_type: z.literal("code"),
    client_id: z.string().min(1).max(200),
    redirect_uri: z.string().url(),
    resource: z.string().url(),
    code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    code_challenge_method: z.literal("S256"),
    state: z.string().min(16).max(1024),
    scope: z.string().max(1000),
  })
  .strict();
const grantSchema = z.object({
  userId: z.string().uuid(),
  clientId: z.string(),
  resource: z.string(),
  scopes: z.array(z.enum(scopes)),
  encryptedSession: z.string(),
  expires: z.number(),
});

export class Authorization {
  constructor(
    readonly config: Config,
    readonly store: Store,
    readonly verifyNative: (token: string) => Promise<NativeIdentity>,
    readonly now = () => Date.now(),
    readonly renewal?: RenewableGrants,
  ) {}

  metadata() {
    return {
      issuer: this.config.origin,
      authorization_endpoint: `${this.config.origin}/api/mcp/oauth/authorize`,
      token_endpoint: `${this.config.origin}/api/mcp/oauth/token`,
      revocation_endpoint: `${this.config.origin}/api/mcp/oauth/revoke`,
      response_types_supported: ["code"],
      grant_types_supported: this.renewal
        ? ["authorization_code", "refresh_token"]
        : ["authorization_code"],
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      scopes_supported: scopes,
    };
  }
  protectedMetadata() {
    return {
      resource: this.config.resource,
      authorization_servers: [this.config.origin],
      scopes_supported: scopes,
      bearer_methods_supported: ["header"],
    };
  }

  async begin(params: unknown): Promise<string> {
    const data = authorization.parse(params);
    const client = Object.hasOwn(this.config.clients, data.client_id)
      ? this.config.clients[data.client_id]
      : null;
    if (!client?.redirectUris.includes(data.redirect_uri) || data.resource !== this.config.resource)
      throw new McpFailure("invalid_request");
    const selected = [...new Set(data.scope.split(" ").filter(Boolean))];
    if (!selected.length || selected.some((s) => !scopes.includes(s as (typeof scopes)[number])))
      throw new McpFailure("invalid_scope");
    const token = randomToken();
    await this.store.create(
      "request",
      await hash(token),
      null,
      { ...data, scopes: selected },
      this.now() + 300_000,
    );
    const mobile = this.supportsMobile(data) ? "&pair=qr" : "";
    return `${this.config.origin}/mcp/connect?request=${token}${mobile}`;
  }

  private supportsMobile(request: JsonObject) {
    const uri = new URL(String(request.redirect_uri));
    return (
      request.client_id === renewableClient &&
      uri.protocol === "http:" &&
      ["127.0.0.1", "[::1]", "localhost"].includes(uri.hostname)
    );
  }

  // The OAuth redirect is anonymous. Only a verified desktop session may
  // claim the request. The unique key makes simultaneous claims single-owner.
  async ownedRequest(
    raw: string,
    identity: NativeIdentity,
    claim = false,
    userAgent: string | null = null,
  ): Promise<JsonObject> {
    if (!identity.admin) throw new McpFailure("MCP_ADMIN_MFA_REQUIRED", 403);
    const request = await this.request(raw);
    const key = "owner:" + (await hash(raw));
    let binding = await this.store.read("request", key);
    if (!binding && claim) {
      const device = pairingDevice(userAgent);
      try {
        await this.store.create(
          "request",
          key,
          identity.userId,
          { device },
          Date.parse(String(request.expiresAt)),
        );
        return { ...request, device };
      } catch (error) {
        binding = await this.store.read("request", key);
        if (!binding) throw error;
      }
    }
    if (!binding || binding.consumed || binding.owner !== identity.userId)
      throw new McpFailure("MCP_ACCOUNT_MISMATCH", 403);
    // A phone or a second tab must see the first verified browser, not its own.
    return { ...request, device: binding.payload.device ?? null };
  }

  async startPairing(raw: string, identity: NativeIdentity, userAgent: string | null = null) {
    const request = await this.ownedRequest(raw, identity, true, userAgent);
    if (!this.supportsMobile(request)) throw new McpFailure("invalid_request");
    const digits = crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000;
    const match = String(digits).padStart(8, "0");
    // The phone gets a sealed ticket. The matching number stays off the QR.
    const ticket = await encrypt(raw, this.config.encryptionKey, "mcp-mobile-v1:" + match);
    return {
      clientName: request.clientName,
      url: this.config.origin + "/mcp/connect?mobile=" + ticket,
      match,
      expiresAt: request.expiresAt,
    };
  }

  async openPairing(ticket: string, match: string | null) {
    if (!/^[0-9]{8}$/.test(match ?? "") || !/^[\w-]{16}\.[\w-]{79}$/.test(ticket))
      throw new McpFailure("MCP_PAIR_MISMATCH", 400);
    try {
      return await decrypt(ticket, this.config.encryptionKey, "mcp-mobile-v1:" + match);
    } catch {
      throw new McpFailure("MCP_PAIR_MISMATCH", 400);
    }
  }

  async pollPairing(raw: string, identity: NativeIdentity) {
    if (!identity.admin) throw new McpFailure("MCP_ADMIN_MFA_REQUIRED", 403);
    // The same short-lived code row is the delivery receipt and the single-use
    // PKCE exchange. Polling never consumes it, so a lost response is retryable.
    const code = await hash("mcp-mobile-code-v1:" + raw);
    const entry = await this.store.read("code", await hash(code));
    if (entry && !entry.consumed && typeof entry.payload.mobileState === "string") {
      if (entry.owner !== identity.userId) throw new McpFailure("MCP_ACCOUNT_MISMATCH", 403);
      const redirect = new URL(String(entry.payload.redirectUri));
      redirect.searchParams.set("state", entry.payload.mobileState);
      if (entry.payload.denied) redirect.searchParams.set("error", "access_denied");
      else redirect.searchParams.set("code", code);
      return { redirect: redirect.href };
    }
    const pending = await this.ownedRequest(raw, identity);
    if (entry?.consumed || !this.supportsMobile(pending))
      throw new McpFailure("MCP_AUTHORIZATION_UNAVAILABLE", 410);
    return { pending: true };
  }

  async request(raw: string): Promise<JsonObject> {
    const entry = await this.store.read("request", await hash(raw));
    if (!entry || entry.consumed) throw new McpFailure("MCP_AUTHORIZATION_UNAVAILABLE", 410);
    return {
      ...entry.payload,
      expiresAt: entry.expiresAt,
      clientName: this.config.clients[String(entry.payload.client_id)]?.name,
    };
  }

  async approve(
    raw: string,
    identity: NativeIdentity,
    allowed: boolean,
    dedicatedRefresh?: string,
    mobile = false,
  ): Promise<string> {
    const request = await this.ownedRequest(raw, identity);
    if (mobile && !this.supportsMobile(request)) throw new McpFailure("invalid_request");
    const selected = z.array(z.enum(scopes)).parse(request.scopes);
    const expires = Math.min(identity.expires * 1000, this.now() + 3_600_000);
    if (allowed && expires < this.now() + 60_000) throw new McpFailure("MCP_SIGN_IN_AGAIN", 401);
    let session = identity;
    let refresh: string | undefined;
    if (dedicatedRefresh) {
      if (!allowed || request.client_id !== renewableClient || !this.renewal)
        throw new McpFailure("invalid_request");
      const verified = await this.renewal.verifyDedicated(dedicatedRefresh, identity);
      session = verified.native;
      refresh = verified.refresh;
      if (!session.admin) throw new McpFailure("MCP_ADMIN_MFA_REQUIRED", 403);
    }
    // Take once only after validation. Never place a session token in a URL/client response.
    if (!(await this.store.consume("request", await hash(raw), null)))
      throw new McpFailure("MCP_AUTHORIZATION_UNAVAILABLE", 410);
    const redirect = new URL(String(request.redirect_uri));
    redirect.searchParams.set("state", String(request.state));
    const code = mobile ? await hash("mcp-mobile-code-v1:" + raw) : randomToken();
    const codeHash = await hash(code);
    if (!allowed) {
      if (mobile)
        await this.store.create(
          "code",
          codeHash,
          identity.userId,
          {
            denied: true,
            mobileState: request.state,
            redirectUri: request.redirect_uri,
          },
          this.now() + 60_000,
        );
      redirect.searchParams.set("error", "access_denied");
      return redirect.href;
    }
    await this.store.create(
      "code",
      codeHash,
      identity.userId,
      {
        userId: identity.userId,
        clientId: request.client_id,
        resource: this.config.resource,
        scopes: selected,
        redirectUri: request.redirect_uri,
        ...(mobile ? { mobileState: request.state } : {}),
        challenge: request.code_challenge,
        encryptedSession: await encrypt(session.token, this.config.encryptionKey, codeHash),
        ...(refresh
          ? {
              renewable: await encrypt(
                refresh,
                this.config.encryptionKey,
                "code-refresh:" + codeHash,
              ),
            }
          : {}),
        expires,
      },
      this.now() + 60_000,
    );
    redirect.searchParams.set("code", code);
    return redirect.href;
  }

  async exchange(input: unknown) {
    if (
      typeof input === "object" &&
      input &&
      "grant_type" in input &&
      input.grant_type === "refresh_token"
    ) {
      if (!this.renewal) throw new McpFailure("unsupported_grant_type");
      return this.renewal.rotate(input);
    }
    const data = z
      .object({
        grant_type: z.literal("authorization_code"),
        code: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
        client_id: z.string(),
        redirect_uri: z.string(),
        resource: z.string(),
        code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
      })
      .strict()
      .parse(input);
    const codeHash = await hash(data.code);
    const entry = await this.store.read("code", codeHash);
    if (
      !entry ||
      entry.consumed ||
      entry.payload.denied === true ||
      entry.payload.clientId !== data.client_id ||
      entry.payload.redirectUri !== data.redirect_uri ||
      entry.payload.resource !== data.resource ||
      data.resource !== this.config.resource ||
      entry.payload.challenge !== (await hash(data.code_verifier))
    )
      throw new McpFailure("invalid_grant");
    const taken = await this.store.consume("code", codeHash, entry.owner);
    if (!taken) throw new McpFailure("invalid_grant");
    const session = await decrypt(
      String(taken.encryptedSession),
      this.config.encryptionKey,
      codeHash,
    );
    const identity = await this.verifyNative(session);
    if (!identity.admin || identity.userId !== taken.userId || identity.userId !== entry.owner)
      throw new McpFailure("invalid_grant");
    if (typeof taken.renewable === "string") {
      if (!this.renewal) throw new McpFailure("invalid_grant");
      return this.renewal.open(
        data.client_id,
        z.array(z.enum(scopes)).parse(taken.scopes),
        identity,
        await decrypt(taken.renewable, this.config.encryptionKey, "code-refresh:" + codeHash),
      );
    }
    const token = randomToken(),
      key = await hash(token);
    const grant: Grant = {
      ...grantSchema.parse(taken),
      encryptedSession: await encrypt(session, this.config.encryptionKey, key),
    };
    await this.store.create("grant", key, identity.userId, grant, grant.expires);
    await recordConnection(
      this.store,
      key,
      identity.userId,
      grant,
      { event: "connection.linked", via: "authorization" },
      this.now(),
    );
    return {
      access_token: token,
      token_type: "Bearer",
      expires_in: Math.max(0, Math.floor((grant.expires - this.now()) / 1000)),
      scope: grant.scopes.join(" "),
    };
  }

  async authenticate(request: Request): Promise<Principal> {
    const header = request.headers.get("authorization") ?? "";
    if (this.renewal && header.startsWith("Bearer mca."))
      return this.renewal.authenticate(header.slice(7));
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "");
    if (!match) throw new McpFailure("invalid_token", 401);
    const grantId = await hash(match[1]),
      entry = await this.store.read("grant", grantId);
    if (!entry || entry.consumed) throw new McpFailure("invalid_token", 401);
    const g = grantSchema.parse(entry.payload);
    if (
      g.resource !== this.config.resource ||
      g.expires <= this.now() ||
      !Object.hasOwn(this.config.clients, g.clientId)
    )
      throw new McpFailure("invalid_token", 401);
    let native: NativeIdentity;
    try {
      native = await this.verifyNative(
        await decrypt(g.encryptedSession, this.config.encryptionKey, grantId),
      );
    } catch (error) {
      if (error instanceof McpFailure && error.status === 503) throw error;
      throw new McpFailure("invalid_token", 401);
    }
    if (!native.admin || native.userId !== g.userId || native.userId !== entry.owner)
      throw new McpFailure("invalid_token", 401);
    return { ...native, grantId, clientId: g.clientId, scopes: g.scopes };
  }
}
