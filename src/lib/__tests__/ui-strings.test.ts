import { afterEach, describe, it, expect, vi } from "vitest";
import { getUiString } from "@/lib/locale/ui-strings";
import enUi from "@/locales/en/ui.json";

describe("getUiString", () => {
  it("returns ar-EG production shell labels", () => {
    expect(getUiString("ar-EG", "sidebar.dashboard")).toBe("رحلتي");
    expect(getUiString("ar-EG", "nav.signup")).toBe("ابدأ مجاناً");
  });

  it("returns locale-specific strings when present", () => {
    expect(getUiString("en", "sidebar.dashboard")).toBe("My journey");
    expect(getUiString("ar-MSA", "common.notFound")).toBe("الصفحة غير موجودة");
  });

  it("returns the journey label in Gulf Arabic and English", () => {
    expect(getUiString("ar-Gulf", "sidebar.dashboard")).toBe("رحلتي");
    expect(getUiString("en", "sidebar.dashboard")).toBe("My journey");
  });

  it("returns the key when missing from all bundles", () => {
    expect(getUiString("en", "missing.key" as "nav.brand")).toBe("missing.key");
  });
});

describe("getUiString with an isolated English bundle", () => {
  afterEach(() => {
    vi.doUnmock("@/locales/en/ui.json");
    vi.resetModules();
  });

  async function load(bundle: Record<string, string>) {
    vi.resetModules();
    vi.doMock("@/locales/en/ui.json", () => ({ default: bundle }));
    return (await import("@/lib/locale/ui-strings")).getUiString;
  }

  it("prefers an available English translation", async () => {
    const get = await load({ ...enUi });
    expect(get("en", "nav.login")).toBe("Log in");
  });

  it("uses Egyptian Arabic when the English translation is missing", async () => {
    const bundle: Record<string, string> = { ...enUi };
    delete bundle["nav.login"];
    const get = await load(bundle);
    expect(get("en", "nav.login")).toBe("دخول");
  });

  it("uses Egyptian Arabic when the English translation is empty", async () => {
    const get = await load({ ...enUi, "nav.login": "" });
    expect(get("en", "nav.login")).toBe("دخول");
  });
});
