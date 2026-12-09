import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  FACEBOOK_PAGE_ID as PAGE,
  META_APP_ID as APP,
  GRAPH_BASE,
  OFFICIAL_ORIGIN,
} from "./config";
import { graphGet, type GraphGet } from "./reconcile.server";

export const callback = OFFICIAL_ORIGIN + "/api/meta/connect/callback";
export const cookieName = "__Host-masaarat-facebook";
export const cookieOptions = {
  secure: true,
  httpOnly: true,
  sameSite: "lax",
  path: "/",
  maxAge: 600,
} as const;
const scopes = [
  "pages_show_list",
  "pages_messaging",
  "pages_manage_metadata",
  "pages_read_engagement",
];
type Proof = {
  owner: string;
  expiry: number;
  nonce: string;
  lang: "ar-EG" | "en";
  page?: { id: string; name: string };
};
function mac(value: string, secret: string) {
  return createHmac("sha256", secret)
    .update("masaarat:fb-connect:v1:" + value)
    .digest();
}
function seal(p: Proof, secret: string) {
  const data = Buffer.from(JSON.stringify(p)).toString("base64url");
  return data + "." + mac(data, secret).toString("base64url");
}
export function unseal(raw: string | undefined, secret: string) {
  if (!secret || !raw || raw.length > 3500) return;
  try {
    const [data, tag, ...rest] = raw.split(".");
    if (rest.length || !tag || !timingSafeEqual(mac(data, secret), Buffer.from(tag, "base64url")))
      return;
    const proof = JSON.parse(Buffer.from(data, "base64url").toString()) as Proof;
    if (proof.expiry > Date.now()) return proof;
  } catch {
    return;
  }
}
export function startFacebook(user: string, lang: Proof["lang"], secret: string) {
  if (!secret) throw new Error("Configuration unavailable");
  const nonce = randomBytes(32).toString("hex");
  const url = new URL("https://www.facebook.com/v25.0/dialog/oauth");
  url.search = new URLSearchParams({
    client_id: APP,
    redirect_uri: callback,
    response_type: "code",
    scope: scopes.join(","),
    state: nonce,
    auth_type: "rerequest",
  }).toString();
  return {
    url: url.href,
    cookie: seal(
      { owner: mac(user, secret).toString("hex"), expiry: Date.now() + 600000, nonce, lang },
      secret,
    ),
  };
}
export async function eligiblePage(get: GraphGet) {
  let after = "";
  for (let i = 0; i < 5; i++) {
    const result = await get("me/accounts", {
      fields: "id,name",
      limit: "100",
      ...(after ? { after } : {}),
    });
    if (!result.ok || !Array.isArray(result.data.data)) throw new Error("Page list unavailable");
    const page = result.data.data.find(
      (p) => p?.id === PAGE && typeof p.name === "string" && p.name.trim(),
    );
    if (page) return { id: PAGE, name: String(page.name).slice(0, 120) };
    const paging = result.data.paging as
      | { next?: string; cursors?: { after?: string } }
      | undefined;
    if (!paging?.next || !paging.cursors?.after) break;
    after = paging.cursors.after;
  }
}
function reader(token: string, secret: string, send: typeof fetch) {
  return graphGet(token, createHmac("sha256", secret).update(token).digest("hex"), send);
}
export async function facebookReturn(
  request: Request,
  secret = process.env.META_APP_SECRET || "",
  send: typeof fetch = fetch,
) {
  const url = new URL(request.url);
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
  });
  if (request.method !== "GET" || url.origin + url.pathname !== callback)
    return new Response(null, { status: 400, headers });
  const raw = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((s) => s.startsWith(cookieName + "="))
    ?.slice(cookieName.length + 1);
  const p = unseal(raw, secret);
  if (!p || p.page || !p.nonce || url.searchParams.get("state") !== p.nonce)
    return new Response("Invalid or expired Facebook connection. Return to the admin dashboard.", {
      status: 400,
      headers,
    });
  function finish(status: string, value = "") {
    headers.set("Location", OFFICIAL_ORIGIN + "/admin/?locale=" + p!.lang + "#facebook-" + status);
    headers.set(
      "Set-Cookie",
      cookieName +
        "=" +
        value +
        "; Path=/; Max-Age=" +
        (value ? 300 : 0) +
        "; HttpOnly; Secure; SameSite=Lax",
    );
    return new Response(null, { status: 303, headers });
  }
  const code = url.searchParams.get("code");
  if (!code || code.length > 3000 || url.searchParams.has("error")) return finish("cancelled");
  try {
    const response = await send(GRAPH_BASE + "/oauth/access_token", {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        client_id: APP,
        client_secret: secret,
        redirect_uri: callback,
        code,
      }),
    });
    if (!response.ok) return finish("error");
    const { access_token: token } = (await response.json()) as { access_token?: string };
    if (typeof token !== "string" || !token) return finish("error");
    const get = reader(token, secret, send);
    let page = await eligiblePage(get);
    if (!page) {
      // A public Page name alone proves nothing. Require a Page credential
      // derived from THIS login and check its identity before offering selection.
      const result = await get(PAGE, { fields: "id,name,access_token" });
      if (!result.ok) return finish("missing");
      const { id, name, access_token: pageToken } = result.data;
      if (
        id !== PAGE ||
        typeof name !== "string" ||
        !name.trim() ||
        typeof pageToken !== "string" ||
        !pageToken.trim() ||
        pageToken === token
      )
        return finish("missing");
      const identity = await reader(pageToken, secret, send)("me", { fields: "id" });
      if (!identity.ok || identity.data.id !== PAGE) return finish("missing");
      page = { id: PAGE, name: name.slice(0, 120) };
    }
    if (!page) return finish("missing");
    // Only the eligible Page and a short-lived signed selection reach the browser.
    return finish("choose", seal({ ...p, nonce: "", page, expiry: Date.now() + 300000 }, secret));
  } catch {
    return finish("error");
  }
}
export function selectedPage(raw: string | undefined, user: string, secret: string) {
  const p = unseal(raw, secret);
  if (p && p.owner === mac(user, secret).toString("hex") && p.page?.id === PAGE) return p.page;
}
export async function verifyPage(
  pageId: string,
  token: string,
  secret: string,
  send: typeof fetch = fetch,
) {
  if (pageId !== PAGE || !token || !secret) return false;
  const get = reader(token, secret, send);
  const identity = await get("me", { fields: "id" });
  if (!identity.ok || identity.data.id !== PAGE) return false;
  const subs = await get(PAGE + "/subscribed_apps", { fields: "id,subscribed_fields" });
  return (
    subs.ok &&
    Array.isArray(subs.data.data) &&
    subs.data.data.some(
      (row) =>
        row?.id === APP &&
        Array.isArray(row.subscribed_fields) &&
        ["messages", "message_echoes", "feed"].every((f) => row.subscribed_fields.includes(f)),
    )
  );
}
