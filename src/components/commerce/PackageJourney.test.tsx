// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { useState } from "react";
import { cleanup, render, fireEvent, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { getUiString } from "@/lib/locale/ui-strings";
import { PackagePicker } from "./PackagePicker";
import { PackageMemberships } from "./PackageMemberships";
import { quotationsForSession } from "@/lib/commerce/catalog/package-quotation.server";
import {
  setupChild,
  allowAssistant,
  questionFixture,
} from "@/lib/commerce/catalog/package-family.fixture";
import { membershipsForSession } from "@/lib/commerce/catalog/package-memberships.server";
import { accountView } from "@/lib/commerce/catalog/package-account";
import {
  isolatedMemberships,
  sessionView,
} from "@/lib/commerce/catalog/package-memberships.fixture";
import { cardList, cardPreview, cardReceipt } from "@/lib/commerce/catalog/package-discounts";
import { cardInstallation } from "@/lib/commerce/catalog/package-cards.fixture";
import { getLineCopy } from "@/lib/learning-lines";
import { PACKAGE_EDITOR_ENABLED } from "@/lib/commerce/admin-navigation";
import { openDatabase } from "@/lib/commerce/connected-month-database";
import {
  editCommand,
  editorStorageCommand,
  editHistory,
  type PackageRevision,
} from "@/lib/commerce/catalog/package-editor";
import { utcToCairoInput } from "@/lib/commerce/free-access";
import { PackageWorkspace } from "./AdminPackages";

vi.mock("@/lib/commerce/catalog/package-editor.functions", () => ({
  packageEditorCommand: () => {
    throw new Error("Unexpected hosted request");
  },
}));
vi.mock("@/lib/commerce/free-access.functions", () => ({
  freeAccessCommand: () => {
    throw new Error("Unexpected hosted request");
  },
}));
vi.mock("@/lib/locale/locale-context", () => ({ useLocale: () => ({ locale: "en" }) }));
vi.mock("@tanstack/react-start", () => ({
  useServerFn: () => {
    throw new Error("Unexpected hosted request");
  },
}));

type DB = Awaited<ReturnType<typeof openDatabase>>;
const user = randomUUID(),
  admin = randomUUID(),
  other = randomUUID();
const plans = [
  { area: "academic", course: "AC-FUTURE", title: "Study together", amount: 75 },
  { area: "kids", course: "K-ONE", title: "Young learners", amount: 45 },
] as const;
async function scheduleEditions(db: DB) {
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal2',true)",
    [admin],
  );
  await db.exec("SET LOCAL ROLE authenticated");
  const call = async (input: unknown) => {
    const cmd = editorStorageCommand(editCommand.parse(input));
    return (
      await db.query<{ value: unknown }>(
        "SELECT public.package_editor_command($1::jsonb) AS value",
        [JSON.stringify(cmd)],
      )
    ).rows[0].value;
  };
  const read = async () => editHistory.parse(await call({ action: "list" }));
  function Workspace({ initial }: { initial: PackageRevision[] }) {
    const [rows, setRows] = useState(initial);
    const reload = async () => {
      setRows(await read());
    };
    return (
      <PackageWorkspace
        locale="en"
        targets={[]}
        rows={rows}
        reload={reload}
        submit={async (cmd) => {
          await call(cmd);
          await reload();
        }}
      />
    );
  }

  const mount = async () => render(<Workspace initial={await read()} />);
  for (const p of plans) {
    const ui = await mount();
    const change = (s: string, value: string) =>
      fireEvent.change(ui.getByLabelText(s), { target: { value } });
    fireEvent.click(ui.getByText("New package"));
    change("Package name", p.title);
    change("Description", "Video lessons and questions");
    for (const lang of ["مصري", "فصحى", "خليجي"]) {
      change("Name · " + lang, p.area === "kids" ? "تعليم الأطفال" : "الدراسة");
      change("Description · " + lang, "فيديو وأسئلة");
    }
    fireEvent.click(ui.getByLabelText(getLineCopy("en")[p.area]));
    change("Monthly · EGP", String(p.amount));
    expect(ui.queryByLabelText("Videos")).toBeNull();
    expect(ui.queryByLabelText("Task reviews")).toBeNull();
    change("Questions per month", "20");
    fireEvent.click(ui.getByText("Save draft"));
    await ui.findByText("Saved in the private workspace.", {}, { timeout: 5000 });
    cleanup();
  }
  // Run against the real clock. The admin editor accepts whole Cairo minutes.
  const start = Math.ceil((Date.now() + 20000) / 60000) * 60000;
  for (const p of plans) {
    const ui = await mount();
    const article = ui.getByRole("heading", { name: p.title }).closest("article")!;
    fireEvent.click(within(article).getByRole("button", { name: "Review draft" }));
    fireEvent.change(ui.getByLabelText("Start time in Cairo"), {
      target: { value: utcToCairoInput(new Date(start).toISOString()) },
    });
    fireEvent.click(ui.getByRole("button", { name: "Schedule this version" }));
    await ui.findByText("Saved in the private workspace.", {}, { timeout: 5000 });
    cleanup();
  }
  const scheduled = (await read()).filter((r) => r.action === "schedule");
  expect(scheduled).toHaveLength(2);
  for (const row of scheduled) {
    expect(row.revision).toBe(2);
    expect(Date.parse(row.effectiveAt!)).toBe(start);
  }
  await db.exec("RESET ROLE");
  await db.query(
    "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.aal','aal1',true)",
    [user],
  );
  return { scheduled, start };
}

// Check the card path against the same edition just saved and scheduled in the editor.
// The regular paid quote below must still start with no access and no consumed offer.
async function checkIssuedEdition(db: DB, edition: PackageRevision) {
  await db.exec("SAVEPOINT issued_edition");
  try {
    await db.exec(readFileSync("drizzle/proposed/package_checkout.rollback.sql", "utf8"));
    await db.query(
      readFileSync("drizzle/migrations/0103_package_public_prices.sql", "utf8").replace(
        /\r\n/g,
        "\n",
      ),
    );
    await db.query(cardInstallation());
    await db.exec(readFileSync("drizzle/proposed/package_curriculum.sql", "utf8"));
    const published = await db.query<{ items: unknown[] }>(
      "SELECT public.package_public_prices() AS items",
    );
    expect(published.rows[0].items).toContainEqual(
      expect.objectContaining({ name: edition.draft.name }),
    );
    const reader = async (actor: string) =>
      (
        await db.query<{ ok: boolean }>(
          "SELECT curriculum_private.access($1,'academic','AC-FUTURE','first','en',NULL) AS ok",
          [actor],
        )
      ).rows[0].ok;
    expect(await reader(user)).toBe(false);
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.aal','aal2',true)",
      [admin],
    );
    await db.exec("SET LOCAL ROLE authenticated");
    const command = async (payload: unknown) =>
      (
        await db.query<{ v: unknown }>("SELECT public.package_discount_command($1::jsonb) AS v", [
          JSON.stringify(payload),
        ])
      ).rows[0].v;
    const receipt = cardReceipt.parse(
      await command({
        action: "issue",
        requestId: randomUUID(),
        packageId: edition.packageId,
        revision: edition.revision,
        bps: 10000,
        market: "EG",
        term: "month",
        maxUses: 1,
        endsAt: new Date(Date.now() + 86400000).toISOString(),
      }),
    );
    const card = cardList
      .parse(await command({ action: "list" }))
      .find((x) => x.id === receipt.id)!;
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.aal','aal1',true)",
      [user],
    );
    const result = cardPreview.parse(
      (
        await db.query<{ v: unknown }>("SELECT public.package_discount_prepare($1,NULL) AS v", [
          card.code,
        ])
      ).rows[0].v,
    );
    if (result.kind !== "preview") throw new Error("Missing scheduled edition");
    expect(result).toMatchObject({
      name: edition.draft.name,
      beneficiaryId: user,
      originalMinor: 7500,
      discountMinor: 7500,
      totalMinor: 0,
    });
    await db.query("SELECT public.package_discount_confirm($1)", [result.quoteId]);
    await db.exec("RESET ROLE");
    const payload = await sessionView(db, user);
    const ui = render(
      <PackageMemberships
        accountId={user}
        read={async (locale) => accountView(payload, user, locale)}
        embedded={{ empty: null }}
      />,
    );
    const membership = within(await ui.findByRole("article", { name: edition.draft.name }));
    expect(membership.getByText("20 / 20")).toBeTruthy();
    expect(ui.getAllByRole("article")).toHaveLength(1);
    expect(ui.container.textContent).not.toContain(card.code);
    expect(ui.queryByText("Task reviews")).toBeNull();
    ui.unmount();
    expect(await reader(user)).toBe(true);
    expect(await reader(other)).toBe(false);
    for (const locale of ["ar-EG", "ar-MSA", "ar-Gulf"] as const) {
      expect(accountView(payload, user, locale).groups[0].items[0].name).toBe("الدراسة");
    }
  } finally {
    await db.exec("ROLLBACK TO SAVEPOINT issued_edition; RELEASE SAVEPOINT issued_edition");
  }
}

it("carries both scheduled editions through prices, access, independent question credit and renewal without charging", async () => {
  expect(PACKAGE_EDITOR_ENABLED).toBe(true);
  const db = await openDatabase(user, admin, other);
  try {
    for (const step of [
      "editor",
      "selection",
      "pricing",
      "balances",
      "renewals",
      "access",
      "questions",
      "memberships",
      "account",
    ]) {
      await db.exec(readFileSync("drizzle/proposed/package_" + step + ".sql", "utf8"));
    }
    // No function or untrusted role can grant the service by inserting test evidence.
    expect(
      (
        await db.query(
          `SELECT proname FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace,'billing'::regnamespace) AND p.prosrc ~* 'insert[[:space:]]+into[[:space:]]+(billing[.])?package_activations'`,
        )
      ).rows,
    ).toEqual([]);
    expect(
      (
        await db.query(
          `SELECT role_name FROM unnest(ARRAY['anon','authenticated','service_role']) AS r(role_name) WHERE has_table_privilege(role_name,'billing.package_activations','INSERT')`,
        )
      ).rows,
    ).toEqual([]);
    // The new private confirmation runs only after the unchanged baseline check above.
    await db.exec(readFileSync("drizzle/proposed/package_checkout.sql", "utf8"));
    const { scheduled, start } = await scheduleEditions(db);
    const child = await setupChild(db, user);
    await db.exec(`INSERT INTO curriculum_private.courses(area,id,active_version) VALUES ('academic','AC-FUTURE',repeat('a',64)),('technical','TECH-NEW',repeat('b',64));
 INSERT INTO curriculum_private.versions SELECT area,id,active_version FROM curriculum_private.courses WHERE id IN ('AC-FUTURE','TECH-NEW');
 INSERT INTO curriculum_private.lessons VALUES ('academic','AC-FUTURE',repeat('a',64),'first','en'),('technical','TECH-NEW',repeat('b',64),'first','en');`);
    const people = [
      { id: user, name: "Parent" },
      { id: child, name: "Child" },
    ];
    const sessionQuotes = () =>
      quotationsForSession(db, {
        buyer: user,
        recipients: [user, child],
        market: "EG",
      });
    const quotes = sessionQuotes();
    const status = membershipsForSession(isolatedMemberships(db), user, people, {});
    expect((await quotes.catalogue({})).rows).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, start - Date.now()) + 100));
    const source = await quotes.catalogue({});
    expect(source.rows).toHaveLength(2);
    await checkIssuedEdition(db, scheduled.find((row) => row.draft.name === plans[0].title)!);
    const { hold, simulateAnswer, settle, receive, validAnswer } = questionFixture(() => db, user);
    const lesson = async (who: string, area: string, course: string) =>
      (
        await db.query<{ ok: boolean }>(
          "SELECT billing.package_lesson_open($1,$2,$3,$4,'first','en') AS ok",
          [user, who, area, course],
        )
      ).rows[0].ok;
    const units = async () =>
      (
        await db.query<{ source_key: string; used: number }>(
          "SELECT source_key,used FROM billing.assistant_allowance_periods WHERE user_id=$1 AND source_key LIKE 'package:%:questions:%' ORDER BY source_key",
          [user],
        )
      ).rows;
    const readPlans = async () => (await status.read("en")).groups.flatMap((g) => g.items);
    for (const plan of plans) {
      const recipient = plan.area === "kids" ? child : user;
      const edition = scheduled.find((r) => r.draft.name === plan.title)!;
      const question = (id: string) => hold(id, plan.area, plan.course, "first", recipient);
      const open = () => lesson(recipient, plan.area, plan.course);
      const review = vi.fn(quotes.review);
      const prepared = vi.fn(quotes.prepare);
      const confirmed = vi.fn((id: string) => sessionQuotes().confirm(id));
      function Continue({ choices }: { choices: Parameters<typeof quotes.prepare>[0] }) {
        const [offer, setOffer] = useState<Awaited<ReturnType<typeof quotes.prepare>>>();
        if (!offer?.quoteId || !offer.view.ok) {
          return (
            <button
              type="button"
              onClick={async () => {
                expect(choices).toEqual([
                  {
                    beneficiaryId: user,
                    packageId: edition.packageId,
                    revision: edition.revision,
                    term: "month",
                  },
                ]);
                setOffer(await prepared(choices));
              }}
            >
              Review trial price
            </button>
          );
        }
        const { quoteId } = offer;
        return (
          <button type="button" onClick={() => void confirmed(quoteId)}>
            Confirm trial price {offer.view.totalMinor}
          </button>
        );
      }
      const ui = render(
        <PackagePicker
          renderReviewed={({ choices }) => <Continue choices={choices} />}
          source={source}
          principal={user}
          recipients={people}
          snapshot="published"
          onRetry={vi.fn()}
          review={async (c, d) => (await review(c, d)).view}
        />,
      );
      const card = within(ui.getByRole("article", { name: plan.title }));
      fireEvent.click(card.getByRole("button", { name: "Add to my choices · Monthly" }));
      await ui.findByText("Your choices work together.", {}, { timeout: 6000 });
      const cart = within(ui.getByRole("region", { name: "My choices" }));
      expect(cart.getAllByText(new RegExp("EGP\\s*" + plan.amount)).length).toBeGreaterThan(0);
      expect(review).toHaveBeenCalledTimes(1);
      const { view } = (await review.mock.results[0].value) as Awaited<
        ReturnType<typeof quotes.review>
      >;
      if (!view.ok) throw new Error("Missing confirmation");
      expect(view.totalMinor).toBe(plan.amount * 100);
      const estimate = view.groups[0].lines[0].timing!;
      expect(estimate.rights).toHaveLength(2);
      const displayed = Array.from(ui.container.querySelectorAll("time")).map((t) =>
        Date.parse(t.dateTime),
      );
      for (const right of estimate.rights) {
        expect(displayed).toContain(right.starts);
        expect(displayed).toContain(right.ends);
      }
      expect(prepared).not.toHaveBeenCalled();
      fireEvent.click(ui.getByRole("button", { name: "Review trial price" }));
      const confirmButton = await ui.findByRole(
        "button",
        { name: "Confirm trial price " + view.totalMinor },
        { timeout: 6000 },
      );
      // End the preparation transaction in this test's own in-memory database.
      await db.exec("COMMIT; BEGIN");
      // A new request must authenticate the same parent again, with no admin privileges.
      await db.query(
        "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal1',true)",
        [user],
      );
      expect(
        (
          await db.query(
            "SELECT auth.uid() AS buyer, auth.role() AS role, auth.jwt()->>'aal' AS assurance",
          )
        ).rows,
      ).toEqual([{ buyer: user, role: "authenticated", assurance: "aal1" }]);
      fireEvent.click(confirmButton);
      expect(prepared).toHaveBeenCalledTimes(1);
      expect(confirmed).toHaveBeenCalledTimes(1);
      const saved = await confirmed.mock.results[0].value;
      expect(await sessionQuotes().confirm(saved.selectionId)).toEqual(saved);
      expect(saved.totalMinor).toBe(view.totalMinor);
      cleanup();
      const original = await db.query<{
        package_id: string;
        revision: number;
        beneficiary: string;
        minor: string;
        source_line: string;
      }>(
        "SELECT t.package_id,t.revision,t.beneficiary,p.total_minor::text AS minor,t.source_line FROM billing.package_chosen_terms t JOIN billing.package_confirmed_prices p USING(selection_id) WHERE selection_id=$1",
        [saved.selectionId],
      );
      expect(original.rows).toEqual([
        expect.objectContaining({
          package_id: edition.packageId,
          revision: edition.revision,
          beneficiary: user,
          minor: String(view.totalMinor),
        }),
      ]);
      expect(await open()).toBe(false);
      expect((await readPlans()).some((p) => p.name === plan.title)).toBe(false);
      await expect(question(randomUUID())).rejects.toThrow("ASSISTANT_ACCESS_DENIED");
      // Only the test owner of this disposable DB writes synthetic evidence.
      await db.query(
        "INSERT INTO billing.package_activations(selection_id,source_line,evidence_id) VALUES($1,$2,$3)",
        [saved.selectionId, original.rows[0].source_line, randomUUID()],
      );
      expect(await open()).toBe(true);
      expect(await lesson(user, "technical", "TECH-NEW")).toBe(false);
      if (recipient === child) {
        expect(await lesson(user, plan.area, plan.course)).toBe(false);
        await expect(question(randomUUID())).rejects.toThrow("ASSISTANT_AI_CONSENT_REQUIRED");
        await allowAssistant(db, child);
      }
      const active = async () => {
        const item = (await readPlans()).find((p) => p.name === plan.title);
        if (!item?.active) throw new Error("No active membership");
        return item;
      };
      const started = await active();
      const balanceFor = (item: typeof started) =>
        recipient === child ? item.children?.[0]?.balance : item.balance;
      if (recipient === child) {
        expect(started.balance).toBeNull();
        expect(started.children).toHaveLength(1);
      }
      expect(balanceFor(started)?.remaining).toBe(20);
      const times = await db.query<{ starts_at: Date; ends_at: Date }>(
        "SELECT starts_at,ends_at FROM billing.package_dates($1,$2,'EG',NULL) WHERE source_line=$3",
        [user, user, original.rows[0].source_line],
      );
      expect(times.rows).toHaveLength(2);
      for (const row of times.rows)
        expect(started.timing.rights).toContainEqual(
          expect.objectContaining({ starts: row.starts_at.getTime(), ends: row.ends_at.getTime() }),
        );
      const before = await units();
      const id = randomUUID();
      expect(await question(id)).toMatchObject({ allowed: true });
      await simulateAnswer(id);
      expect(await settle(id)).toMatchObject({ charged_units: 1, replay: false });
      expect(await receive(id)).toEqual(validAnswer);
      expect(await settle(id)).toMatchObject({ charged_units: 1, replay: true });
      expect(await question(id)).toMatchObject({ allowed: false, replay: true });
      expect(balanceFor(await active())?.remaining).toBe(19);
      const after = await units();
      expect(after).toHaveLength(recipient === user ? 1 : 2);
      for (const line of before) expect(after).toContainEqual(line);
      expect(after.every((r) => r.used === 1)).toBe(true);

      const label = (key: string) =>
        getUiString("en", ("plans.catalogue." + key) as Parameters<typeof getUiString>[1]);
      const mount = () =>
        render(<PackageMemberships accountId={user} read={status.read} change={status.change} />);
      const screen = mount();
      const inPlan = async () =>
        within(await screen.findByRole("article", { name: plan.title }, { timeout: 5000 }));
      const tap = async (key: string) =>
        fireEvent.click(
          await (await inPlan()).findByRole("button", { name: label(key) }, { timeout: 5000 }),
        );
      if (recipient === child) {
        fireEvent.click((await inPlan()).getByText(label("familyChildren")));
        expect((await inPlan()).getByText("Synthetic")).toBeTruthy();
      }
      expect((await inPlan()).getByText("19 / 20")).toBeTruthy();
      await tap("myReview");
      await tap("myConsent");
      await tap("myStop");
      await tap("myConfirmStop");
      await (await inPlan()).findByText(label("datesStop"), {}, { timeout: 5000 });
      cleanup();
      const again = mount();
      const cardAfter = await again.findByRole("article", { name: plan.title }, { timeout: 5000 });
      expect(within(cardAfter).getByText(label("datesStop"))).toBeTruthy();
      expect(within(cardAfter).getByText("19 / 20")).toBeTruthy();
      expect((await active()).timing.rights).toEqual(started.timing.rights);
      expect(await open()).toBe(true);
      cleanup();
    }
    const payload = await sessionView(db, user);
    for (const language of ["ar-EG", "ar-Gulf", "ar-MSA"] as const) {
      const translated = accountView(payload, user, language);
      expect(translated.groups[0].items.map((i) => i.name).sort()).toEqual(
        ["تعليم الأطفال", "الدراسة"].sort(),
      );
    }
    const readOnly = render(
      <PackageMemberships
        accountId={user}
        read={async (locale) => accountView(payload, user, locale)}
      />,
    );
    const familyCard = within(await readOnly.findByRole("article", { name: "Young learners" }));
    expect(readOnly.getAllByRole("article")).toHaveLength(2);
    fireEvent.click(familyCard.getByText(getUiString("en", "plans.catalogue.familyChildren")));
    expect(familyCard.getByText("Synthetic")).toBeTruthy();
    expect(familyCard.getByText("19 / 20")).toBeTruthy();
    expect(familyCard.getByText(getUiString("en", "plans.catalogue.childHelp"))).toBeTruthy();
    expect(
      readOnly.queryByRole("button", { name: getUiString("en", "plans.catalogue.myReview") }),
    ).toBeNull();
    expect(
      readOnly.queryByRole("button", { name: getUiString("en", "plans.catalogue.myStop") }),
    ).toBeNull();
    cleanup();
    expect(
      (await readPlans()).map(
        (p) => p.active && (p.balance ?? p.children?.[0]?.balance)?.remaining,
      ),
    ).toEqual([19, 19]);
    expect(
      (await db.query("SELECT count(*)::int n FROM billing.package_confirmed_prices")).rows,
    ).toEqual([{ n: 2 }]);
    expect(
      (await db.query("SELECT count(*)::int n FROM billing.package_activations")).rows,
    ).toEqual([{ n: 2 }]);
  } finally {
    cleanup();
    try {
      await db.exec("ROLLBACK");
    } finally {
      await db.close();
    }
  }
}, 180000);
