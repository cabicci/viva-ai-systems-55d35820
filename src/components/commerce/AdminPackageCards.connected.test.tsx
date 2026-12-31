// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { openDatabase } from "@/lib/commerce/connected-month-database";
import { cleanup, render, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { AdminPackageCards } from "./AdminPackageCards";
import { packagePrice, type PackageRevision } from "@/lib/commerce/catalog/package-editor";
import { quotationsForSession } from "@/lib/commerce/catalog/package-quotation.server";
import { utcToCairoInput } from "@/lib/commerce/free-access";

const f = vi.hoisted(() => ({ rpc: vi.fn(), auth: vi.fn() }));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: f.auth }));
vi.mock("@/lib/commerce/catalog/package-discounts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/commerce/catalog/package-discounts")>()),
  PACKAGE_CARDS_ENABLED: true,
}));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: (fn: unknown) => fn,
  createServerFn: () => ({
    middleware: (mw: unknown[]) => ({
      inputValidator: (parse: (x: unknown) => unknown) => ({
        handler:
          (handle: (input: unknown) => unknown) =>
          ({ data }: { data: unknown }) => {
            expect(mw).toEqual([f.auth]);
            return handle({ data: parse(data), context: { supabase: { rpc: f.rpc } } });
          },
      }),
    }),
  }),
}));
it("issues a real isolated card from the admin form, retries a lost response, confirms it as the buyer and stops new use", async () => {
  const client = new QueryClient();
  const user = randomUUID(),
    admin = randomUUID(),
    packageId = randomUUID();
  const db = await openDatabase(user, admin, randomUUID());
  try {
    for (const layer of [
      "editor",
      "selection",
      "pricing",
      "balances",
      "renewals",
      "access",
      "questions",
      "memberships",
      "account",
      "checkout",
      "discounts",
    ]) {
      await db.exec(readFileSync("drizzle/proposed/package_" + layer + ".sql", "utf8"));
    }
    const active: PackageRevision = {
      packageId,
      revision: 2,
      action: "schedule",
      effectiveAt: new Date(Date.now() - 3600000).toISOString(),
      draft: {
        name: "Family of ideas",
        description: "Training",
        lines: ["ai"],
        courses: [],
        prices: [packagePrice("EGP", "month", "200")],
        rights: { videos: true, reviews: false, monthlyQuestions: 20 },
      },
    };
    for (const i of [1, 2]) {
      await db.query(
        "INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id) VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)",
        [
          packageId,
          i,
          i === 1 ? "save" : "schedule",
          JSON.stringify(active.draft),
          i === 1 ? null : active.effectiveAt,
          admin,
          randomUUID(),
        ],
      );
    }
    const requests: string[] = [];
    f.rpc.mockImplementation(
      async (name: string, { cmd }: { cmd: { action: string; requestId: string } }) => {
        expect(name).toBe("package_discount_command");
        await db.query(
          "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal2',true)",
          [admin],
        );
        const { rows } = await db.query<{ v: unknown }>(
          "SELECT public.package_discount_command($1::jsonb) AS v",
          [JSON.stringify(cmd)],
        );
        if (cmd.action === "issue") {
          requests.push(cmd.requestId);
          if (requests.length === 1) throw new Error("simulated lost receipt");
        }
        return { data: rows[0].v, error: null };
      },
    );
    const page = render(
      <QueryClientProvider client={client}>
        <AdminPackageCards rows={[active]} actorId={admin} locale="en" />
      </QueryClientProvider>,
    );
    const pick = await page.findByRole("combobox", {}, { timeout: 5000 });
    const change = (field: HTMLElement, value: string) =>
      fireEvent.change(field, { target: { value } });
    change(pick, packageId + "/2/EG/month");
    const pct = page.getByLabelText("Discount (%)") as HTMLInputElement;
    expect(pct.value).toBe("100");
    expect(pct.readOnly).toBe(true);
    expect((page.getByLabelText("Use limit") as HTMLInputElement).value).toBe("1");
    change(page.getByLabelText("Use limit"), "2");
    change(
      page.getByLabelText("Expires (Cairo)"),
      utcToCairoInput(new Date(Date.now() + 86400000).toISOString()),
    );
    const click = async (name: string) =>
      fireEvent.click(await page.findByRole("button", { name }, { timeout: 5000 }));
    await click("Review card");
    expect(requests).toHaveLength(0);
    await click("Issue card");
    await page.findByRole("button", { name: "Retry this request" }, { timeout: 5000 });
    expect((page.getByRole("button", { name: "Back" }) as HTMLButtonElement).disabled).toBe(true);
    await click("Retry this request");
    await page.findByText("Card issued.", {}, { timeout: 5000 });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toBe(requests[0]);
    const code = page.getByText(/^[A-F0-9]{32}$/).textContent!;
    const session = quotationsForSession(db, { buyer: user, recipients: [user], market: "EG" });
    const choices = [{ packageId, revision: 2, term: "month", beneficiaryId: user }];
    const offer = { code, group: "track/month/EG/" };
    const result = await session.prepare(choices, offer);
    if (!result.quoteId || !result.view.ok) throw new Error("No offer");
    expect(result.view.totalMinor).toBe(0);
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
      [user],
    );
    const confirm = async () =>
      (await db.query("SELECT public.package_discount_confirm($1) AS id", [result.quoteId])).rows;
    expect(await confirm()).toEqual([{ id: result.quoteId }]);
    expect(await confirm()).toEqual([{ id: result.quoteId }]);
    await click("Stop");
    await click("Confirm stop");
    await page.findByText("Card stopped.", {}, { timeout: 5000 });
    expect(page.getByText("1/2")).toBeTruthy();
    expect((await session.review(choices, offer)).view.ok).toBe(false);
    expect((await db.query("SELECT * FROM billing.package_activations")).rows).toHaveLength(1);
  } finally {
    cleanup();
    client.clear();
    try {
      await db.exec("ROLLBACK");
    } finally {
      await db.close();
    }
  }
}, 90000);
