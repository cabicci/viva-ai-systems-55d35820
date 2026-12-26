// @vitest-environment node
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

it.each(["account-deletion-job", "account-welcome-job"])(
  "%s ships all relative dependencies in its own folder or _shared",
  (name) => {
    const own = resolve("supabase/functions", name) + sep;
    const shared = resolve("supabase/functions/_shared") + sep;
    const seen = new Set<string>();
    const inspect = (file: string) => {
      expect(
        file.startsWith(own) || file.startsWith(shared),
        `Deployment omits sibling function dependency: ${file}`,
      ).toBe(true);
      if (seen.has(file)) return;
      seen.add(file);
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
        const specifier = statement.moduleSpecifier;
        if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith("."))
          continue;
        inspect(resolve(dirname(file), specifier.text));
      }
    };
    inspect(resolve(own, "index.ts"));
  },
);

it.each(["technical", "kids"])("%s uses the shared live checkout coordinator", (scope) => {
  expect(existsSync(resolve("supabase/functions", scope + "-stripe-checkout"))).toBe(false);
  const live = readFileSync(resolve("src/lib/billing/live/stripe-live.ts"), "utf8");
  const coordinator = readFileSync(
    resolve("src/lib/billing/live/scoped-checkout-intent.ts"),
    "utf8",
  );
  expect(live).toContain("get_" + scope + "_stripe_checkout_context");
  expect(live).toContain("await createScopedCheckout(");
  expect(coordinator).toContain(
    'from "../../../../supabase/functions/_shared/stripe-checkout-intent"',
  );
  expect(coordinator).toContain("await coordinateCheckout<ScopedIntent>(");
});
