import { Buffer } from "node:buffer";
import { afterEach, describe, it, expect, vi } from "vitest";
import { getUiString } from "@/lib/locale/ui-strings";
import arEGUi from "@/locales/ar-EG/ui.json";
import arMSAUi from "@/locales/ar-MSA/ui.json";
import arGulfUi from "@/locales/ar-Gulf/ui.json";
import enUi from "@/locales/en/ui.json";
import { renderUiCatalogs } from "../../../scripts/vite-ui-catalogs";

describe("client UI catalog build", () => {
  async function importCatalogs(source: string) {
    const url = "data:text/javascript;base64," + Buffer.from(source).toString("base64");
    return import(/* @vite-ignore */ url);
  }

  it("exports the original keys and values, including empty strings, for every locale", async () => {
    const originals = { "ar-EG": arEGUi, "ar-MSA": arMSAUi, "ar-Gulf": arGulfUi, en: enUi };
    const packed = await importCatalogs(renderUiCatalogs((locale) => originals[locale]));
    for (const [name, original] of Object.entries({ arEGUi, arMSAUi, arGulfUi, enUi })) {
      expect(packed[name]).toStrictEqual(original);
    }
  });

  it("matches reordered translations by key and emits them in Egyptian catalog order", async () => {
    const source = renderUiCatalogs((locale) =>
      locale === "en" ? { second: "B", first: "A" } : { first: "أ", second: "ب" },
    );
    const packed = await importCatalogs(source);
    expect(Object.entries(packed.enUi)).toEqual([
      ["first", "A"],
      ["second", "B"],
    ]);
  });

  it("rejects missing keys, substituted keys or non-string values before emitting a module", () => {
    const valid = { first: "", second: " " };
    for (const invalid of [{ first: "" }, { first: "", other: " " }, { ...valid, first: 0 }]) {
      expect(() => renderUiCatalogs((locale) => (locale === "en" ? invalid : valid))).toThrow();
    }
  });
});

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

  it("keeps the strict lesson lookup independent of the shell fallback", async () => {
    const get = await load({ "nav.login": "", "nav.signup": "  " });
    const { getStrictVisualUiString } = await import("@/lib/locale-lessons/strict-visual-ui");
    expect(get("en", "nav.login")).toBe("دخول");
    expect(getStrictVisualUiString("en", "nav.login")).toBeUndefined();
    expect(getStrictVisualUiString("en", "nav.signup")).toBeUndefined();
    expect(getStrictVisualUiString("en", "sidebar.dashboard")).toBeUndefined();
  });
});
