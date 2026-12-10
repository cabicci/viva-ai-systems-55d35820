import { z } from "zod";

export const scopes = [
  "platform:read",
  "learning:read",
  "learning:write",
  "family:read",
  "family:write",
  "commerce:read",
  "commerce:write",
  "admin:read",
  "admin:write",
] as const;
export type Scope = (typeof scopes)[number];
export type JsonObject = Record<string, unknown>;
export type NativeIdentity = {
  userId: string;
  sessionId: string;
  expires: number;
  admin: boolean;
  token: string;
};
export type Grant = {
  userId: string;
  clientId: string;
  resource: string;
  scopes: Scope[];
  encryptedSession: string;
  expires: number;
};
export type Principal = NativeIdentity & { grantId: string; clientId: string; scopes: Scope[] };
export type Entry = {
  owner: string | null;
  payload: JsonObject;
  expiresAt: string;
  consumed: boolean;
};
export interface Store {
  create(
    namespace: string,
    key: string,
    owner: string | null,
    payload: JsonObject,
    expires: number,
  ): Promise<void>;
  read(namespace: string, key: string): Promise<Entry | null>;
  consume(namespace: string, key: string, owner: string | null): Promise<JsonObject | null>;
  approve(key: string, owner: string): Promise<boolean>;
  revoke(namespace: string, key: string, owner: string): Promise<boolean>;
  grants(owner: string): Promise<unknown>;
  rate(key: string, owner: string | null): Promise<boolean>;
}
export type Config = {
  origin: string;
  resource: string;
  encryptionKey: string;
  clients: Record<string, { name: string; redirectUris: string[] }>;
};
export class McpFailure extends Error {
  constructor(
    public code: string,
    public status = 400,
  ) {
    super(code);
  }
}
export const jsonInput = z.record(z.string(), z.json());
export const emptyInput = z.object({}).strict();
export const locale = z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]);
export const area = z.enum(["ai", "academic", "technical", "kids"]);
export const id = z.string().min(1).max(200);

export function readConfig(env: Record<string, string | undefined>): Config | null {
  if (env.MCP_ENABLED !== "true") return null;
  const origin = z.string().url().parse(env.MCP_ORIGIN);
  const url = new URL(origin);
  if (url.origin !== origin || url.protocol !== "https:" || url.username || url.password)
    throw new McpFailure("MCP_CONFIGURATION", 503);
  const clients = z
    .record(
      z.string().min(1).max(200),
      z
        .object({
          name: z.string().min(1).max(120),
          redirectUris: z.array(z.string().url()).min(1).max(10),
        })
        .strict(),
    )
    .parse(JSON.parse(env.MCP_CLIENTS_JSON ?? "{}"));
  if (!Object.keys(clients).length) throw new McpFailure("MCP_CONFIGURATION", 503);
  for (const client of Object.values(clients))
    for (const uri of client.redirectUris) {
      const u = new URL(uri);
      if (
        u.hash ||
        u.username ||
        u.password ||
        !(
          u.protocol === "https:" ||
          (u.protocol === "http:" && ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname))
        )
      )
        throw new McpFailure("MCP_CONFIGURATION", 503);
    }
  const encryptionKey = z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .parse(env.MCP_SESSION_KEY);
  return { origin, resource: `${origin}/api/mcp`, clients, encryptionKey };
}
