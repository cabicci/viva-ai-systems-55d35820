// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { openDatabase } from "@/lib/commerce/connected-month-database";
import { cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { AdminPackages } from "./AdminPackages";

const f = vi.hoisted(() => ({
  rpc: vi.fn(),
  targets: vi.fn(),
  auth: vi.fn(),
}));

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: f.auth }));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: "en" }) }));
vi.mock("@/lib/commerce/free-access.functions", () => ({ freeAccessCommand: f.targets }));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => ({
    middleware: (middleware: unknown[]) => ({
      inputValidator: (parse: (x: unknown) => unknown) => ({
        handler:
          (handle: (input: unknown) => unknown) =>
          ({ data }: { data: unknown }) => {
            expect(middleware).toEqual([f.auth]);
            return handle({ data: parse(data), context: { supabase: { rpc: f.rpc } } });
          },
      }),
    }),
  }),
}));

afterEach(cleanup);

it("opens empty package and card lists using authenticated commands without saving", async () => {
  const client = new QueryClient();
  const admin = randomUUID();
  const db = await openDatabase(randomUUID(), admin, randomUUID());
  try {
    const migration = readFileSync("drizzle/migrations/0101_package_editor.sql", "utf8");
    const proposed = readFileSync("drizzle/proposed/package_editor.sql", "utf8");
    expect(migration.trim()).toBe(proposed.split("-- END PACKAGE ADMINISTRATION")[0].trim());
    await db.exec(migration);
    for (const file of [
      "0102_package_account",
      "0103_package_public_prices",
      "0104_package_commerce",
    ]) {
      await db.query(readFileSync(`drizzle/migrations/${file}.sql`, "utf8").replace(/\r\n/g, "\n"));
    }
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal2',true)",
      [admin],
    );
    await db.exec("SET LOCAL ROLE authenticated");
    f.rpc.mockImplementation(async (name: string, { cmd }: { cmd: unknown }) => {
      expect(cmd).toEqual({ action: "list" });
      expect(["package_editor_command", "package_discount_command"]).toContain(name);
      const result = await db.query<{ data: unknown }>(
        name === "package_editor_command"
          ? "SELECT public.package_editor_command($1::jsonb) AS data"
          : "SELECT public.package_discount_command($1::jsonb) AS data",
        [JSON.stringify(cmd)],
      );
      return { data: result.rows[0].data, error: null };
    });
    f.targets.mockImplementationOnce(async () => {
      const result = await db.query<{ data: unknown }>(
        "SELECT public.free_access_window_command('list','{}'::jsonb) AS data",
      );
      return result.rows[0].data;
    });
    const view = render(
      <QueryClientProvider client={client}>
        <AdminPackages actorId={admin} />
      </QueryClientProvider>,
    );
    expect(
      await view.findByRole("button", { name: "New package" }, { timeout: 5000 }),
    ).toBeTruthy();
    expect(
      await view.findByRole("combobox", { name: "Published plan" }, { timeout: 5000 }),
    ).toBeTruthy();
    expect(f.rpc).toHaveBeenCalledTimes(2);
    expect(f.rpc).toHaveBeenCalledWith("package_discount_command", { cmd: { action: "list" } });
    expect(f.rpc).toHaveBeenCalledWith("package_editor_command", { cmd: { action: "list" } });
    expect(f.targets).toHaveBeenCalledTimes(1);
    expect(f.targets).toHaveBeenCalledWith({ data: { action: "list", data: {} } });
    view.unmount();
    await db.exec("RESET ROLE");
    const count = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM billing.package_editor_events",
    );
    expect(count.rows[0].n).toBe(0);
    const cards = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM billing.package_discount_events",
    );
    expect(cards.rows[0].n).toBe(0);
  } finally {
    cleanup();
    client.clear();
    try {
      await db.exec("ROLLBACK");
    } finally {
      await db.close();
    }
  }
}, 30000);
