// @vitest-environment node
import "@/lib/commerce/connected-month-dom";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { useState } from "react";
import { cleanup, render, fireEvent, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LOCALE_META, SUPPORTED_LOCALES } from "@/lib/locale/types";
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

it("lets an admin prepare packages without enabling purchases in all locales", async () => {
  expect(PACKAGE_EDITOR_ENABLED).toBe(true);
  for (const locale of SUPPORTED_LOCALES) {
    const en = locale === "en";
    try {
      const submit = vi.fn().mockResolvedValue(undefined);
      const ui = render(
        <PackageWorkspace
          rows={[]}
          targets={[]}
          locale={locale}
          reload={vi.fn()}
          submit={submit}
        />,
      );
      expect(
        ui.getByText(
          en
            ? /Only admins can see drafts.*prices may appear on the pricing page.*does not open sales or change existing subscriptions/
            : /المسودة للإدارة بس.*أسعارها ممكن تظهر في صفحة الأسعار.*ما بتفتحش البيع ولا بتغيّر الاشتراكات الحالية/,
        ),
      ).toBeTruthy();
      expect(
        ui.getByText(
          en
            ? /replaced or stopped.*discount cards.*pending quotes/
            : /تتبدّل أو تتوقف.*بطاقات الخصم.*عروض أسعارها/,
        ),
      ).toBeTruthy();
      fireEvent.click(ui.getByText(en ? "New package" : "باقة جديدة"));
      expect(ui.queryByLabelText(en ? "Task reviews" : "مراجعة المهام")).toBeNull();
      for (const label of en ? ["Package name", "Description"] : ["اسم الباقة", "وصف الباقة"]) {
        expect(ui.getByLabelText(label).dir).toBe(en ? "ltr" : "rtl");
      }
      fireEvent.change(ui.getByLabelText(en ? "Package name" : "اسم الباقة"), {
        target: { value: "Essentials" },
      });
      fireEvent.change(ui.getByLabelText(en ? "Description" : "وصف الباقة"), {
        target: { value: "Study at your own pace" },
      });
      fireEvent.click(ui.getByLabelText(getLineCopy(locale).technical));
      fireEvent.change(ui.getByLabelText(en ? "Monthly · EGP" : "شهري · EGP"), {
        target: { value: "245.50" },
      });
      fireEvent.click(ui.getByText(en ? "Save draft" : "حفظ المسودة"));
      expect((await ui.findByRole("status")).textContent).toBe(
        en ? "Draft saved." : "المسودة اتحفظت.",
      );
      expect(submit).toHaveBeenCalledTimes(1);
      expect(submit.mock.calls[0][0]).toMatchObject({
        action: "save",
        expected: 0,
        draft: {
          name: "Essentials",
          lines: ["technical"],
          prices: [{ amountMinor: 24550, market: "EG", term: "month" }],
        },
      });
    } finally {
      cleanup();
    }
  }
}, 20000);
it("saves, reopens, schedules, revises and stops in a disposable database through the admin form", async () => {
  const admin = randomUUID();
  const db = await openDatabase(randomUUID(), admin, randomUUID());
  try {
    await db.exec(readFileSync("drizzle/proposed/package_editor.sql", "utf8"));
    await db.exec(`INSERT INTO curriculum_private.courses(area,id,active_version,titles)
 VALUES ('academic','AC-FUTURE',repeat('a',64),'{"en":"Trial curriculum"}');
 INSERT INTO curriculum_private.versions(area,course,version) VALUES ('academic','AC-FUTURE',repeat('a',64));`);
    await db.query(
      "SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claim.aal','aal2',true)",
      [admin],
    );
    await db.exec("SET LOCAL ROLE authenticated");
    const courseId = "curriculum:academic:AC-FUTURE";
    const targets = (
      await db.query<{
        value: { id: string; published: boolean; title: string; titles?: Record<string, string> };
      }>(
        "SELECT t AS value FROM jsonb_array_elements(public.free_access_window_command('list','{}'::jsonb)->'targets') t WHERE t->>'id'=$1",
        [courseId],
      )
    ).rows.map((r) => r.value);
    expect(targets).toEqual([expect.objectContaining({ id: courseId, published: true })]);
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
          targets={targets}
          rows={rows}
          reload={reload}
          submit={async (cmd) => {
            await call(cmd);
            await reload();
          }}
        />
      );
    }
    let ui = render(<Workspace initial={await read()} />);
    const tap = (s: string) => fireEvent.click(ui.getByRole("button", { name: s }));
    const change = (s: string, value: string) =>
      fireEvent.change(ui.getByLabelText(s), { target: { value } });
    const saved = () => ui.findByRole("status", {}, { timeout: 4000 });
    const time = (days: number) =>
      utcToCairoInput(new Date(Date.now() + days * 86400000).toISOString());
    tap("New package");
    change("Package name", "AI basics");
    change("Description", "Includes video and exercises");
    fireEvent.click(ui.getByLabelText("Artificial intelligence"));
    change("Monthly · EGP", "75");
    change("Annual · EGP", "600");
    expect(ui.queryByLabelText("Videos")).toBeNull();
    change("Questions per month", "25");
    tap("Save draft");
    await saved();
    cleanup();
    ui = render(<Workspace initial={await read()} />);
    expect(ui.queryByRole("button", { name: "Review draft" })).toBeNull();
    expect(ui.getByText(/Complete these languages/)).toBeTruthy();
    tap("Edit a copy");
    for (const lang of ["مصري", "فصحى", "خليجي"]) {
      change("Name · " + lang, "أساسيات الذكاء");
      change("Description · " + lang, "فيديو وتطبيق");
    }
    tap("Save draft");
    await saved();
    cleanup();
    ui = render(<Workspace initial={await read()} />);
    tap("Review draft");
    change("Start time in Cairo", time(1));
    tap("Schedule this version");
    expect((await saved()).textContent).toBe("Version scheduled.");
    tap("Edit a copy");
    expect((ui.getByLabelText("Annual · EGP") as HTMLInputElement).value).toBe("600.00");
    change("Package name", "Version two");
    tap("Save draft");
    await saved();
    expect(ui.getByText("Version two")).toBeTruthy();
    tap("Schedule stop");
    expect(within(ui.container).getByText("AI basics")).toBeTruthy();
    change("Stop time in Cairo", time(2));
    tap("Confirm scheduled stop");
    expect((await saved()).textContent).toBe("Stop scheduled.");
    const rows = await read();
    expect(rows.map((r) => r.action)).toEqual(["stop", "save", "schedule"]);
    expect(rows[1].draft.name).toBe("Version two");
    expect(rows[2].draft.rights).toEqual({ monthlyQuestions: 25 });
    expect(await call({ action: "list" })).toContainEqual(
      expect.objectContaining({
        draft: expect.objectContaining({
          rights: { videos: true, reviews: true, monthlyQuestions: 25 },
        }),
      }),
    );
    expect(ui.queryByText("Task reviews")).toBeNull();
    expect(rows[2].draft.translations?.["ar-EG"]?.name).toBe("أساسيات الذكاء");
    expect(rows[1].draft.translations).toEqual(rows[2].draft.translations);
    tap("Cancel pending stop");
    tap("Keep schedule");
    expect((await read())[0].revision).toBe(5);
    tap("Cancel pending stop");
    tap("Confirm cancellation");
    expect((await saved()).textContent).toBe("Schedule cancelled.");
    expect((await read()).map((r) => r.revision)).toEqual([6, 4, 3]);
    tap("Cancel pending start");
    tap("Confirm cancellation");
    expect((await saved()).textContent).toBe("Schedule cancelled.");
    expect((await read()).map((r) => r.revision)).toEqual([7, 4]);
    tap("Review draft");
    expect(ui.getByText("Version two")).toBeTruthy();
    tap("Cancel");
    tap("New package");
    change("Package name", "Single course");
    change("Description", "Keep this course");
    const target = targets[0];
    fireEvent.click(ui.getByLabelText(target.titles?.en ?? target.title ?? target.id));
    change("Permanent · USD", "29.50");
    tap("Save draft");
    await saved();
    const course = (await read()).find((r) => r.draft.name === "Single course");
    expect(course?.draft).toMatchObject({
      lines: [],
      courses: [courseId],
      prices: [{ term: "permanent", currency: "USD", market: "INTL", amountMinor: 2950 }],
      rights: { monthlyQuestions: 0 },
    });
    expect(course?.action).toBe("save");
    tap("New package");
    change("Package name", "More questions");
    change("Description", "Additional questions");
    change("Monthly · EGP", "50");
    change("Questions per month", "10");
    tap("Save draft");
    await saved();
    const extra = (await read()).find((row) => row.draft.name === "More questions");
    expect(extra?.draft).toMatchObject({
      lines: [],
      courses: [],
      rights: { monthlyQuestions: 10 },
    });
  } finally {
    cleanup();
    try {
      await db.exec("ROLLBACK");
    } finally {
      await db.close();
    }
  }
}, 90000);

it("explains why a mixed draft needs two plans and still allows editing it", () => {
  const rows = editHistory.parse([
    {
      action: "save",
      packageId: randomUUID(),
      revision: 1,
      effectiveAt: null,
      draft: {
        name: "Family",
        description: "Test.",
        sourceLocale: "en",
        translations: { "ar-EG": { name: "الأسرة", description: "للتجربة." } },
        lines: ["kids", "technical"],
        courses: [],
        prices: [{ market: "EG", currency: "EGP", term: "month", amountMinor: 500 }],
        rights: { videos: true, reviews: false, monthlyQuestions: 0 },
      },
    },
  ]);
  for (const locale of SUPPORTED_LOCALES) {
    try {
      const ui = render(
        <PackageWorkspace
          rows={rows}
          targets={[]}
          locale={locale}
          reload={vi.fn()}
          submit={vi.fn()}
        />,
      );
      const en = locale === "en";
      expect(ui.getByText(en ? /Create separate plans/ : /افصل محتوى الأطفال/)).toBeTruthy();
      const translated = locale === "ar-EG";
      const heading = ui.getByRole("heading", { name: translated ? "الأسرة" : "Family" });
      const details = ui.getByText(translated ? "للتجربة." : "Test.", { selector: "p[lang]" });
      for (const element of [heading, details]) {
        expect(element.dir).toBe(translated ? "rtl" : "ltr");
        expect(element.lang).toBe(LOCALE_META[translated ? "ar-EG" : "en"].lang);
      }
      expect(ui.getByText(en ? "Edit a copy" : "تعديل نسخة")).toBeTruthy();
      expect(ui.queryByText(en ? "Review draft" : "مراجعة المسودة")).toBeNull();
      fireEvent.click(ui.getByText(en ? "Edit a copy" : "تعديل نسخة"));
      for (const label of en ? ["Package name", "Description"] : ["اسم الباقة", "وصف الباقة"]) {
        const field = ui.getByLabelText(label);
        expect(field.dir).toBe("ltr");
        expect(field.lang).toBe(LOCALE_META.en.lang);
      }
    } finally {
      cleanup();
    }
  }
});
