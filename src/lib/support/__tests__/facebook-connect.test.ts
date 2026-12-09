import { describe, it, expect, vi } from "vitest";
import {
  startFacebook,
  facebookReturn,
  cookieName,
  callback,
  selectedPage,
  verifyPage,
  eligiblePage,
} from "../facebook-connect.server";
import { FACEBOOK_PAGE_ID as id, META_APP_ID as app } from "../config";
const secret = "test-only-key",
  owner = "admin";
function login() {
  const { cookie, url } = startFacebook(owner, "en", secret);
  const state = new URL(url).searchParams.get("state");
  const request = (params: string) =>
    new Request(callback + "?" + params, { headers: { cookie: cookieName + "=" + cookie } });
  return { request, state, url, cookie };
}
const json = (d: unknown) => new Response(JSON.stringify(d));
describe("Facebook admin authorization", () => {
  it("uses a fixed callback and unpredictable state", () => {
    const flow = login();
    expect(flow.state).not.toBe(login().state);
    expect(new URL(flow.url).searchParams.get("redirect_uri")).toBe(callback);
    expect(flow.url).not.toContain(secret);
  });
  it("rejects forgery, cancellation, a missing grant and an unexpected origin without exposing the code", async () => {
    const { request, state } = login();
    const send = vi.fn();
    expect((await facebookReturn(request("state=abc&code=private"), secret, send)).status).toBe(
      400,
    );
    expect(
      (await facebookReturn(request("state=" + state + "&error=denied"), secret, send)).headers.get(
        "location",
      ),
    ).toContain("cancelled");
    expect((await facebookReturn(new Request("https://evil.example/"), secret, send)).status).toBe(
      400,
    );
    expect(send).not.toHaveBeenCalled();
  });
  it("does not expose tokens or unrelated assets and binds selection to its initiating admin", async () => {
    const { request, state } = login();
    const send = vi
      .fn()
      .mockResolvedValueOnce(json({ access_token: "private-token" }))
      .mockResolvedValueOnce(
        json({
          data: [
            { id: "99", name: "Other" },
            { id, name: "Masaarat", access_token: "private-token" },
          ],
        }),
      );
    const response = await facebookReturn(
      request("state=" + state + "&code=secret-code"),
      secret,
      send,
    );
    expect(send.mock.calls[0][1].redirect).toBe("manual");
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toMatch(/#facebook-choose$/);
    expect(new URL(send.mock.calls[1][0]).pathname).toMatch(/me\/accounts$/);
    const cookie = response.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).not.toContain("private-token");
    const value = cookie.split(";")[0].split("=")[1];
    expect(selectedPage(value, owner, secret)).toEqual({ id, name: "Masaarat" });
    expect(selectedPage(value, "different", secret)).toBeUndefined();
    expect(selectedPage(value + "x", owner, secret)).toBeUndefined();
    vi.useFakeTimers();
    try {
      vi.advanceTimersByTime(301000);
      expect(selectedPage(value, owner, secret)).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
  it("uses cursors only and cannot select other brands", async () => {
    const get = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        data: {
          data: [{ id: "99", name: "Other" }],
          paging: { next: "https://evil.example", cursors: { after: "next" } },
        },
      })
      .mockResolvedValueOnce({ ok: true, data: { data: [] } });
    expect(await eligiblePage(get)).toBeUndefined();
    expect(get.mock.calls[1][0]).toBe("me/accounts");
  });
  it("requires matching Page, app and all three subscriptions", async () => {
    const fetcher = (fields: string[], application = app) =>
      vi
        .fn()
        .mockResolvedValueOnce(json({ id }))
        .mockResolvedValueOnce(json({ data: [{ id: application, subscribed_fields: fields }] }));
    const fields = ["messages", "message_echoes", "feed"];
    expect(await verifyPage(id, "test", secret, fetcher(fields))).toBe(true);
    expect(await verifyPage(id, "test", secret, fetcher(["feed"]))).toBe(false);
    expect(await verifyPage(id, "test", secret, fetcher(fields, "invalid"))).toBe(false);
    expect(await verifyPage("other", "test", secret, fetcher(fields))).toBe(false);
  });
});
