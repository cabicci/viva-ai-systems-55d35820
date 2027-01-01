import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LocaleProvider } from "@/lib/locale/locale-context";
import { SUPPORTED_LOCALES } from "@/lib/locale/types";
import { ConnectionGuide, MCP_CONNECTION_URL } from "./ConnectionGuide";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MCP connection guide", () => {
  it.each(SUPPORTED_LOCALES)("renders %s without fetching account data", (locale) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(
      <LocaleProvider initialLocale={locale}>
        <ConnectionGuide />
      </LocaleProvider>,
    );
    const guide = screen.getByRole("region");
    expect(guide).toHaveAttribute("dir", locale === "en" ? "ltr" : "rtl");
    expect(screen.getByText(MCP_CONNECTION_URL)).toBeVisible();
    expect(guide.textContent).toContain("OAuth Redirect URI");
    expect(guide.textContent).toContain("YOUR_CLIENT_ID");
    expect(guide.textContent).toContain(
      locale === "en" ? "two-step verification" : "التحقق بخطوتين",
    );
    expect(guide.textContent).toContain(locale === "en" ? "same admin account" : "حساب الإدارة");
    expect(guide.textContent).toContain("QR");
    expect(guide.textContent).toContain(
      locale === "en" ? "linked session and admin privileges" : "جلسة الربط وصلاحية الإدارة",
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it("copies only the public endpoint, not the browser's consent URL", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    render(
      <LocaleProvider initialLocale="en">
        <ConnectionGuide />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy URL" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("URL copied"));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(MCP_CONNECTION_URL);
  });

  it("keeps the endpoint selectable when clipboard access fails", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
    });
    render(
      <LocaleProvider initialLocale="en">
        <ConnectionGuide />
      </LocaleProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy URL" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("copy the URL manually"),
    );
    expect(screen.getByText(MCP_CONNECTION_URL)).toBeVisible();
  });
});
