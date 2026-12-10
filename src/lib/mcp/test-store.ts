import type { Entry, JsonObject, Store } from "./contracts";
/** Test fixture only. Production always uses atomic PostgreSQL operations. */
export class MemoryStore implements Store {
  entries = new Map<string, Entry>();
  constructor(readonly now = () => Date.now()) {}
  async create(n: string, k: string, owner: string | null, payload: JsonObject, expires: number) {
    if (this.entries.has(`${n}:${k}`)) throw new Error("duplicate");
    this.entries.set(`${n}:${k}`, {
      owner,
      payload: structuredClone(payload),
      expiresAt: new Date(expires).toISOString(),
      consumed: false,
    });
  }
  async read(n: string, k: string) {
    const v = this.entries.get(`${n}:${k}`);
    return v && Date.parse(v.expiresAt) > this.now() ? structuredClone(v) : null;
  }
  async consume(n: string, k: string, owner: string | null) {
    const v = this.entries.get(`${n}:${k}`);
    if (!v || v.owner !== owner || v.consumed || Date.parse(v.expiresAt) <= this.now()) return null;
    v.consumed = true;
    return structuredClone(v.payload);
  }
  async approve(k: string, owner: string) {
    const v = this.entries.get(`approval:${k}`);
    if (!v || v.owner !== owner || v.consumed || Date.parse(v.expiresAt) <= this.now())
      return false;
    v.payload.approved = true;
    return true;
  }
  async revoke(n: string, k: string, owner: string) {
    const v = this.entries.get(`${n}:${k}`);
    if (!v || v.owner !== owner) return false;
    v.consumed = true;
    return true;
  }
  async grants(owner: string) {
    return [...this.entries.entries()]
      .filter(
        ([k, v]) =>
          k.startsWith("grant:") &&
          v.owner === owner &&
          !v.consumed &&
          Date.parse(v.expiresAt) > this.now(),
      )
      .map(([k, v]) => ({
        id: k.slice(6),
        client: v.payload.clientId,
        scopes: v.payload.scopes,
        expiresAt: v.expiresAt,
      }));
  }
  async rate() {
    return true;
  }
}
