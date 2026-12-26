import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";

const columns = [
  ["ar-EG", "arEGUi"],
  ["ar-MSA", "arMSAUi"],
  ["ar-Gulf", "arGulfUi"],
  ["en", "enUi"],
] as const;

type Locale = (typeof columns)[number][0];

export function renderUiCatalogs(read: (locale: Locale) => unknown): string {
  const catalogs = columns.map(([locale]) => {
    const catalog = read(locale);
    if (!catalog || typeof catalog !== "object" || Array.isArray(catalog)) {
      throw new Error(`Invalid UI catalog: ${locale}`);
    }
    return catalog as Record<string, unknown>;
  });
  const keys = Object.keys(catalogs[0]);
  for (const [index, catalog] of catalogs.entries()) {
    const ownKeys = Object.keys(catalog);
    if (ownKeys.length !== keys.length || keys.some((key) => !Object.hasOwn(catalog, key))) {
      throw new Error(`UI keys differ: ${columns[index][0]}`);
    }
  }

  const rows = keys.map((key) => [
    key,
    ...catalogs.map((catalog) => {
      const value = catalog[key];
      if (typeof value !== "string") throw new Error(`Invalid UI string: ${key}`);
      return value;
    }),
  ]);
  const exports = columns.map(([, name], i) => `export const ${name} = decode(${i + 1});`);
  return [
    `const rows = ${JSON.stringify(rows)};`,
    "const decode = i => Object.fromEntries(rows.map(row => [row[0], row[i]]));",
    ...exports,
  ].join("\n");
}

export function packedUiCatalogs(root: string): Plugin {
  const absolute = (file: string) => resolve(root, file).replaceAll("\\", "/");
  const facade = absolute("src/lib/locale/ui-catalogs.ts");
  const fileFor = (locale: Locale) => absolute(`src/locales/${locale}/ui.json`);
  const originals = new Set(columns.map(([locale]) => fileFor(locale)));
  return {
    name: "pack-client-ui-catalogs",
    apply: "build",
    enforce: "pre",
    load(id) {
      if (this.environment.config.consumer !== "client" || id.replaceAll("\\", "/") !== facade) {
        return null;
      }
      return renderUiCatalogs((locale) => {
        const file = fileFor(locale);
        this.addWatchFile(file);
        return JSON.parse(readFileSync(file, "utf8"));
      });
    },
    generateBundle(_options, bundle) {
      if (this.environment.config.consumer !== "client") return;
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        for (const id of chunk.moduleIds) {
          if (originals.has(id.replaceAll("\\", "/").split("?")[0])) {
            this.error("A client import bypassed the packed UI catalogs.");
          }
        }
      }
    },
  };
}
