// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { technicalImportMode } from "../../../scripts/technical-education/import-mode";

describe("technical education import boundary", () => {
  it("keeps preparation available in CI without reading any settings", () => {
    const env = new Proxy(
      {},
      {
        get() {
          throw new Error("unexpected environment read");
        },
      },
    );
    expect(technicalImportMode(["--prepare"], env)).toBe("prepare");
    expect(
      technicalImportMode(["--prepare"], { CI: "true", GITHUB_ACTIONS: "true", VITEST: "true" }),
    ).toBe("prepare");
  });

  it.each(
    [
      [],
      ["--aply"],
      ["--apply=true"],
      ["--APPLY"],
      ["--apply "],
      ["--prepare", "--apply"],
      ["--apply", "--prepare"],
      ["--prepare", "--extra"],
      ["--apply", "--extra"],
      ["--prepare", "--prepare"],
      ["--apply", "--apply"],
      ["--prepare=true"],
    ].map((args) => ({ args })),
  )("rejects malformed invocation %#", ({ args }) => {
    expect(() => technicalImportMode(args, {})).toThrow(
      "Technical import mode is invalid or unavailable",
    );
  });

  it.each([
    { CI: "true" },
    { CI: "false" },
    { CI: "" },
    { GITHUB_ACTIONS: "true" },
    { GITHUB_ACTIONS: "false" },
    { VITEST: "true" },
    { VITEST: "false" },
    { JEST_WORKER_ID: "0" },
    { NODE_TEST_CONTEXT: "child-v8" },
    { NODE_ENV: "test" },
    { BUN_ENV: "test" },
  ])("blocks administrative selection by test runners and CI %#", (env) => {
    expect(() => technicalImportMode(["--apply"], env)).toThrow();
  });

  it("classifies the explicit administrative option without invoking the importer", () => {
    expect(technicalImportMode(["--apply"], {})).toBe("apply");
  });

  it("keeps the single mode decision ahead of input reads and the client inside apply", () => {
    const source = readFileSync("scripts/technical-education/import.ts", "utf8");
    const ordered = [
      "if ((import.meta as ImportMeta & { main?: boolean }).main) {",
      "technicalImportMode(process.argv.slice(2), process.env)",
      "await import(",
      "readFileSync(",
      'if (mode === "prepare") {',
      "writeFileSync(",
      'else if (mode === "apply") {',
      'import("@supabase/supabase-js")',
      "process.env.SUPABASE_URL",
      "createClient(",
    ].map((part) => source.indexOf(part));
    expect(ordered[0]).toBeGreaterThan(0);
    for (let i = 1; i < ordered.length; i++) expect(ordered[i]).toBeGreaterThan(ordered[i - 1]);
    expect(source.match(/process\.argv/g)).toHaveLength(1);
    expect(source).not.toContain('from "@supabase/supabase-js"');
  });
});
