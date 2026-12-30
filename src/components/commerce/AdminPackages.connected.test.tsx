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

it("opens an empty package workspace via the authenticated list command without saving", async () => {
  const client = new QueryClient();
  const admin = randomUUID();
  const db = await openDatabase(randomUUID(), admin, randomUUID());
  try {
    const migration = readFileSync("drizzle/migrations/0101_package_editor.sql", "utf8");
    const proposed = readFileSync("drizzle/proposed/package_editor.sql", "utf8");
    expect(migration.trim()).toBe(proposed.split("-- END PACKAGE ADMINISTRATION")[0].trim());
    await db.exec(migration);
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal2',true)",
      [admin],
    );
    await db.exec("SET LOCAL ROLE authenticated");
    f.rpc.mockImplementationOnce(async (name: string, { cmd }: { cmd: unknown }) => {
      expect(name).toBe("package_editor_command");
      const result = await db.query<{ data: unknown }>(
        "SELECT public.package_editor_command($1::jsonb) AS data",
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
    expect(f.rpc).toHaveBeenCalledTimes(1);
    expect(f.rpc).toHaveBeenCalledWith("package_editor_command", { cmd: { action: "list" } });
    expect(f.targets).toHaveBeenCalledTimes(1);
    expect(f.targets).toHaveBeenCalledWith({ data: { action: "list", data: {} } });
    view.unmount();
    await db.exec("RESET ROLE");
    const count = await db.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM billing.package_editor_events",
    );
    expect(count.rows[0].n).toBe(0);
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
