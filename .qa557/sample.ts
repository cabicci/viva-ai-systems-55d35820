// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { openDatabase } from "@/lib/commerce/connected-month-database";
import { packagePrice, packageDraft } from "@/lib/commerce/catalog/package-editor";
import { quotationsForSession } from "@/lib/commerce/catalog/package-quotation.server";
import { membershipsForSession } from "@/lib/commerce/catalog/package-memberships.server";
import { isolatedMemberships } from "@/lib/commerce/catalog/package-memberships.fixture";
import { setupChild } from "@/lib/commerce/catalog/package-family.fixture";
import { SUPPORTED_LOCALES } from "@/lib/locale/types";
it("prepares synthetic views in a disposable database only", async () => {
  const user = randomUUID(),
    admin = randomUUID();
  const db = await openDatabase(user, admin, randomUUID());
  try {
    for (const n of [
      "editor",
      "selection",
      "pricing",
      "balances",
      "renewals",
      "access",
      "questions",
      "memberships",
    ]) {
      await db.exec(readFileSync("drizzle/proposed/package_" + n + ".sql", "utf8"));
    }
    const child = await setupChild(db, user);
    await db.exec(`INSERT INTO curriculum_private.courses(area,id,active_version) VALUES
 ('academic','AC-FUTURE',repeat('a',64)),('technical','TECH-NEW',repeat('b',64));
 INSERT INTO curriculum_private.versions SELECT area,id,active_version FROM curriculum_private.courses WHERE id IN ('AC-FUTURE','TECH-NEW');`);
    const a = "curriculum:academic:AC-FUTURE",
      b = "curriculum:technical:TECH-NEW";
    const offers = [
      ["AI foundations", "أساسيات الذكاء الاصطناعي", ["ai"], []],
      ["Technical training", "التدريب التقني", ["technical"], []],
      ["Academic learning", "التعليم الأكاديمي", ["academic"], []],
      ["Young learners", "تعليم الأطفال", ["kids"], []],
      ["AI and technical training", "الذكاء الاصطناعي والتدريب التقني", ["ai", "technical"], []],
      ["Smart assistant", "المساعد الذكي", [], []],
      ["Data analysis", "تحليل البيانات", [], [a]],
      ["Website design", "تصميم المواقع", [], [b]],
    ] as const;
    const ids = offers.map((_, i) => "99999999-9999-4999-8999-00000000000" + i);
    const rows = [];
    for (const [i, [name, arabic, lines, courses]] of offers.entries()) {
      const currency = "EGP";
      const assistant = !courses.length && !lines.length;
      const prices = courses.length
        ? [packagePrice(currency, "permanent", "250")]
        : [packagePrice(currency, "month", assistant ? "60" : "150")];
      if (lines.length) prices.push(packagePrice(currency, "year", "1500"));
      const copy = {
        name: arabic,
        description: assistant
          ? "أسئلة إضافية للمساعد كل شهر."
          : courses.length
            ? "منهج واحد متاح لك باستمرار."
            : "شرح بالفيديو وتطبيقات مع المساعد الذكي.",
      };
      const draft = packageDraft.parse({
        name,
        description: assistant
          ? "Additional questions every month."
          : courses.length
            ? "Keep access to this course."
            : "Video lessons and practical exercises with the assistant.",
        sourceLocale: "en",
        translations: { "ar-EG": copy, "ar-MSA": copy, "ar-Gulf": copy },
        lines,
        courses,
        prices,
        rights: {
          videos: !assistant,
          reviews: !assistant,
          monthlyQuestions: courses.length ? 0 : 20,
        },
      });
      rows.push({ packageId: ids[i], draft, action: "save", revision: 1, effectiveAt: null });
      await db.query(
        `INSERT INTO billing.package_editor_events(package_id,revision,action,document,effective_at,author_id,request_id)
 VALUES($1,1,'save',$2::jsonb,NULL,$3,gen_random_uuid()),($1,2,'schedule',$2::jsonb,now()-interval '1 day',$3,gen_random_uuid())`,
        [ids[i], JSON.stringify(draft), admin],
      );
    }
    const q = quotationsForSession(db, { buyer: user, market: "EG", recipients: [user, child] });
    const names = (ar: string, en: string) => ({ "ar-EG": ar, "ar-MSA": ar, "ar-Gulf": ar, en });
    const source = await q.catalogue({
      [a]: names("تحليل البيانات", "Data analysis"),
      [b]: names("تصميم المواقع", "Website design"),
    });
    expect(source.rows).toHaveLength(8);
    const views = [];
    for (const picks of [[0], [6], [6, 7]]) {
      const choices = picks.map((i) => ({
        packageId: ids[i],
        beneficiaryId: user,
        term: i < 6 ? "month" : "permanent",
        revision: 2,
      }));
      const { view, confirm } = await q.review(choices);
      if (!view.ok || !confirm) throw Error("review");
      views.push({ choices, view });
      if (picks[0] === 0) {
        const saved = await confirm();
        await db.query(
          "INSERT INTO billing.package_activations(selection_id,source_line,evidence_id) SELECT selection_id,source_line,gen_random_uuid() FROM billing.package_chosen_terms WHERE selection_id=$1",
          [saved.selectionId],
        );
      }
    }
    const members = membershipsForSession(
      isolatedMemberships(db),
      user,
      [{ id: user, name: "Student" }],
      source.courses,
    );
    const plan = (await members.read("en")).groups[0].items[0];
    if (!plan.active || !plan.accept) throw Error("approval");
    await members.change({
      ref: plan.ref,
      actionKey: plan.accept.key,
      decision: "accept",
      requestId: randomUUID(),
    });
    const snapshots = {};
    for (const l of SUPPORTED_LOCALES) {
      const snap = await members.read(l);
      snap.groups[0].name = l === "en" ? "Myself" : "أنا";
      snapshots[l] = snap;
    }
    writeFileSync(
      ".qa557/data.json",
      JSON.stringify({ user, child, rows, views, source, snapshots }),
      { flag: "wx", mode: 0o600 },
    );
  } finally {
    try {
      await db.exec("ROLLBACK");
    } finally {
      await db.close();
    }
  }
}, 90000);
