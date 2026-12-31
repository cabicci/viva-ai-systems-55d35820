import { AdminPackageCards } from "./AdminPackageCards";
import { PACKAGE_CARDS_ENABLED } from "@/lib/commerce/catalog/package-discounts";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useLocale } from "@/lib/locale/locale-context";
import { COURSE_AREAS } from "@/lib/course-system/contract";
import { getLineCopy } from "@/lib/learning-lines";
import { LOCALE_META, SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale/types";
import {
  cairoInputToUtc,
  utcToCairoInput,
  type FreeAccessTarget,
  type FreeAccessAdminData,
} from "@/lib/commerce/free-access";
import { freeAccessCommand } from "@/lib/commerce/free-access.functions";
import { packageEditorCommand } from "@/lib/commerce/catalog/package-editor.functions";
import {
  canSchedule,
  packageAudience,
  missingPackageText,
  packageText,
  editHistory,
  packageDraft,
  packagePrice,
  type PackageRevision,
  type PackageDraft,
  type PackagePrice,
  type EditCommand,
} from "@/lib/commerce/catalog/package-editor";
import { Button } from "@/components/ui/button";
import { Panel, Field, Check } from "./AdminShared";

type EditorProps = {
  locale: SupportedLocale;
  rows: PackageRevision[];
  targets: FreeAccessTarget[];
  submit: (input: Exclude<EditCommand, { action: "list" }>) => Promise<void>;
  reload: () => Promise<void>;
};
export function AdminPackages({ actorId }: { actorId: string }) {
  const { locale } = useLocale();
  const command = useServerFn(packageEditorCommand);
  const readTargets = useServerFn(freeAccessCommand);
  const data = useQuery({
    queryKey: ["private-package-drafts", actorId],
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const [rows, access] = await Promise.all([
        command({ data: { action: "list" } }),
        readTargets({ data: { action: "list", data: {} } }),
      ]);
      return {
        rows: editHistory.parse(rows),
        targets: (access as unknown as FreeAccessAdminData).targets,
      };
    },
  });
  const en = locale === "en";
  if (data.error)
    return (
      <div role="alert">
        {en ? "Unable to load packages." : "مش قادرين نحمّل الباقات دلوقتي."}
        <Button variant="outline" onClick={() => void data.refetch()}>
          {en ? "Retry" : "إعادة المحاولة"}
        </Button>
      </div>
    );
  if (!data.data) return <p role="status">{en ? "Loading packages…" : "بنحمّل الباقات…"}</p>;
  const reload = async () => {
    await data.refetch({ throwOnError: true });
  };
  return (
    <>
      {PACKAGE_CARDS_ENABLED && (
        <AdminPackageCards key={actorId} actorId={actorId} locale={locale} rows={data.data.rows} />
      )}
      <PackageWorkspace
        locale={locale}
        {...data.data}
        reload={reload}
        submit={async (input) => {
          await command({ data: input });
          await reload();
        }}
      />
    </>
  );
}
const empty: PackageDraft = {
  name: "",
  description: "",
  lines: [],
  courses: [],
  prices: [],
  rights: { videos: false, reviews: false, monthlyQuestions: 0 },
};
const terms = ["month", "year", "permanent"] as const;
const currencies = ["EGP", "USD"] as const;
function toggle<T>(items: T[], item: T, checked: boolean) {
  return checked ? [...items, item] : items.filter((x) => x !== item);
}
function formatPrice(p: PackagePrice, locale: SupportedLocale) {
  return new Intl.NumberFormat(locale === "en" ? "en" : "ar-EG", {
    style: "currency",
    currency: p.currency,
  }).format(p.amountMinor / 100);
}
export function PackageWorkspace({ locale, rows, targets, submit, reload }: EditorProps) {
  const en = locale === "en";
  const lines = getLineCopy(locale);
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);
  const period = {
    month: en ? "Monthly" : "شهري",
    year: en ? "Annual" : "سنوي",
    permanent: en ? "Permanent" : "ملكية دائمة",
  };
  const available = targets.filter(
    (t) => t.published && /^(curriculum:)?(ai|kids|technical|academic):/.test(t.id),
  );
  const [draft, setDraft] = useState(empty);
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [quota, setQuota] = useState("0");
  const [editor, setEditor] = useState<{ id: string; expected: number } | null>(null);
  const [decision, setDecision] = useState<{
    target: PackageRevision;
    action: "schedule" | "stop" | "cancel";
    expected: number;
  } | null>(null);
  const [when, setWhen] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [stale, setStale] = useState(false);
  const running = useRef(false);
  const pending = useRef<{ payload: string; requestId: string } | null>(null);
  const ids = Array.from(new Set(rows.map((r) => r.packageId)));
  const title = (id: string) => {
    const t = targets.find((x) => x.id === id);
    return t?.titles?.[locale] ?? t?.title ?? id;
  };
  function reset() {
    setError("");
    setNotice("");
    setEditor(null);
    setDecision(null);
    setWhen("");
    setStale(false);
    pending.current = null;
  }
  function edit(d: PackageDraft, id: string, expected: number) {
    reset();
    setEditor({ id, expected });
    setDraft(expected === 0 ? { ...d, sourceLocale: locale } : d);
    setQuota(String(d.rights.monthlyQuestions));
    setPrices(
      Object.fromEntries(
        d.prices.map((p) => [p.currency + p.term, (p.amountMinor / 100).toFixed(2)]),
      ),
    );
  }
  function key(data: unknown) {
    const payload = JSON.stringify(data);
    if (pending.current?.payload !== payload)
      pending.current = { payload, requestId: crypto.randomUUID() };
    return pending.current.requestId;
  }
  async function send() {
    if (running.current || stale) return;
    setError("");
    setNotice("");
    running.current = true;
    setBusy(true);
    let valid = false;
    try {
      let cmd: Exclude<EditCommand, { action: "list" }>;
      if (editor) {
        if (!/^[0-9]+$/.test(quota)) throw new Error("quota");
        const amounts: PackagePrice[] = [];
        for (const c of currencies)
          for (const t of terms) {
            const v = prices[c + t]?.trim();
            if (v) amounts.push(packagePrice(c, t, v));
          }
        const data = {
          action: "save" as const,
          packageId: editor.id,
          expected: editor.expected,
          draft: packageDraft.parse({
            ...draft,
            prices: amounts,
            rights: { ...draft.rights, monthlyQuestions: Number(quota) },
          }),
        };
        cmd = { ...data, requestId: key(data) };
      } else if (decision?.action === "cancel") {
        const data = {
          action: "cancel" as const,
          packageId: decision.target.packageId,
          expected: decision.expected,
          targetRevision: decision.target.revision,
        };
        cmd = { ...data, requestId: key(data) };
      } else if (decision) {
        const effectiveAt = cairoInputToUtc(when);
        if (Date.parse(effectiveAt) <= Date.now()) throw new Error("time");
        const data = {
          action: decision.action,
          packageId: decision.target.packageId,
          expected: decision.expected,
          effectiveAt,
        };
        cmd = { ...data, requestId: key(data) };
      } else return;
      valid = true;
      await submit(cmd);
      reset();
      setNotice(en ? "Saved in the private workspace." : "اتحفظت في مساحة التحضير بس.");
    } catch (err) {
      const conflict = err instanceof Error && err.message.includes("STALE_PACKAGE");
      setStale(conflict);
      setError(
        conflict
          ? en
            ? "A newer edit exists. Reload before editing."
            : "في نسخة أحدث. حمّلها قبل التعديل."
          : valid
            ? en
              ? "Could not confirm the change. Reload before trying again."
              : "ما قدرناش نتأكد من الحفظ. راجع آخر نسخة قبل ما تحاول تاني."
            : editor
              ? en
                ? "Check the package details, amounts and quota."
                : "راجع بيانات الباقة والأسعار والحصة. اكتب عدد الأسئلة من غير كسور."
              : en
                ? "Choose a valid future time in Cairo."
                : "اختار ميعاد صحيح في المستقبل بتوقيت القاهرة.",
      );
    } finally {
      running.current = false;
      setBusy(false);
    }
  }
  const source = draft.sourceLocale ? LOCALE_META[draft.sourceLocale] : undefined;
  function summary(d: PackageDraft) {
    const translated = packageText(d, locale);
    const displayed = translated ?? d;
    const language = translated
      ? LOCALE_META[locale]
      : d.sourceLocale
        ? LOCALE_META[d.sourceLocale]
        : undefined;
    const components = [...d.lines.map((l) => lines[l]), ...d.courses.map(title)];
    return (
      <div className="grid gap-2 break-words text-sm">
        <h3 className="font-semibold" dir={language?.dir ?? "auto"} lang={language?.lang}>
          {displayed.name}
        </h3>
        <p dir={language?.dir ?? "auto"} lang={language?.lang}>
          {displayed.description}
        </p>
        {d.sourceLocale && (
          <details>
            <summary className="cursor-pointer">{en ? "Other languages" : "باقي اللغات"}</summary>
            {SUPPORTED_LOCALES.filter((lang) => lang !== locale).map((lang) => {
              const pair = packageText(d, lang);
              return (
                <section
                  key={lang}
                  dir={LOCALE_META[lang].dir}
                  lang={LOCALE_META[lang].lang}
                  className="my-2 border-s-2 ps-3"
                >
                  <strong>{LOCALE_META[lang].displayName}</strong>
                  {pair ? (
                    <>
                      <p>{pair.name}</p>
                      <p>{pair.description}</p>
                    </>
                  ) : (
                    <p>{en ? "Incomplete" : "غير مكتملة"}</p>
                  )}
                </section>
              );
            })}
          </details>
        )}
        {components.length > 0 && <p>{components.join(en ? ", " : "، ")}</p>}
        <ul className="flex flex-wrap gap-3">
          {d.prices.map((p) => (
            <li className="rounded-lg border p-2" key={p.currency + p.term}>
              {period[p.term]} · <bdi>{formatPrice(p, locale)}</bdi>
            </li>
          ))}
        </ul>
        <p>
          {[
            d.rights.videos && (en ? "Videos" : "الفيديوهات"),
            d.rights.reviews && (en ? "Task reviews" : "مراجعة المهام"),
            (en ? "Monthly questions" : "الأسئلة الشهرية") + " " + d.rights.monthlyQuestions,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
    );
  }
  const next = (
    action: "schedule" | "stop" | "cancel",
    target: PackageRevision,
    expected: number,
  ) => {
    reset();
    setDecision({ action, target, expected });
  };
  return (
    <Panel title={en ? "Package workspace" : "إدارة الباقات"}>
      <p className="rounded-lg bg-muted p-3 text-sm">
        {en
          ? "Prepare packages here. Saving or scheduling a version does not change student access or prices."
          : "هنا بتحضّر الباقات. الحفظ والجدولة مش بيغيّروا أسعار الطلاب أو اشتراكاتهم."}
      </p>
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {error && (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() =>
            void reload()
              .then(reset)
              .catch(() => setError(en ? "Reload failed." : "تعذّر التحديث."))
          }
        >
          {en ? "Reload saved version" : "تحميل النسخة المحفوظة"}
        </Button>
      )}
      {!editor && !decision && (
        <>
          <Button onClick={() => edit(empty, crypto.randomUUID(), 0)}>
            {en ? "New package" : "باقة جديدة"}
          </Button>
          {ids.map((id) => {
            const group = rows
              .filter((r) => r.packageId === id)
              .sort((a, b) => b.revision - a.revision);
            const saved = group.find((r) => r.action === "save");
            const current = group.find(
              (r) => r.action !== "save" && r.effectiveAt && Date.parse(r.effectiveAt) <= clock,
            );
            const future = group
              .filter(
                (r) => r.action !== "save" && r.effectiveAt && Date.parse(r.effectiveAt) > clock,
              )
              .reverse();
            const recent = group.find((r) => r.action === "schedule" || r.action === "stop");
            const head = group[0];
            return (
              <article className="space-y-3 rounded-xl border p-4" key={id}>
                {current && (
                  <section>
                    <strong>
                      {current.action === "stop"
                        ? en
                          ? "Stopped in preparation"
                          : "متوقفة في التحضير"
                        : en
                          ? "Current prepared version"
                          : "النسخة الحالية في التحضير"}
                    </strong>
                    {summary(current.draft)}
                  </section>
                )}
                {future.map((r) => (
                  <section key={r.revision}>
                    <strong>
                      {r.action === "stop"
                        ? en
                          ? "Stop scheduled"
                          : "إيقاف مجدول"
                        : en
                          ? "Scheduled in preparation"
                          : "مجدولة في التحضير"}{" "}
                      ·{" "}
                      <bdi>
                        {new Intl.DateTimeFormat(en ? "en" : "ar-EG", {
                          timeZone: "Africa/Cairo",
                          dateStyle: "medium",
                          timeStyle: "short",
                        }).format(new Date(r.effectiveAt!))}
                      </bdi>{" "}
                      ({en ? "Cairo" : "القاهرة"})
                    </strong>
                    {summary(r.draft)}
                  </section>
                ))}
                {saved &&
                  (!recent ||
                    saved.revision > recent.revision ||
                    (recent.action === "stop" && saved.revision === recent.revision - 1)) && (
                    <section>
                      <strong>{en ? "Draft" : "مسودة"}</strong>
                      {summary(saved.draft)}
                      {packageAudience(saved.draft) === "mixed" && (
                        <p className="mt-2 text-sm font-medium">
                          {en
                            ? "Create separate plans for children and adults before scheduling."
                            : "قبل تحديد موعد السريان، افصل محتوى الأطفال عن محتوى الكبار في باقتين."}
                        </p>
                      )}
                    </section>
                  )}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    onClick={() => edit((saved ?? head).draft, id, head.revision)}
                  >
                    {en ? "Edit a copy" : "تعديل نسخة"}
                  </Button>
                  {saved &&
                    (!recent || saved.revision > recent.revision) &&
                    canSchedule(saved.draft) &&
                    missingPackageText(saved.draft).length > 0 && (
                      <p className="text-sm">
                        {en
                          ? "Complete these languages before scheduling"
                          : "كمّل اللغات دي قبل تحديد موعد السريان"}
                        {" · "}
                        {missingPackageText(saved.draft)
                          .map((l) => LOCALE_META[l].displayName)
                          .join(en ? ", " : "، ")}
                      </p>
                    )}
                  {saved &&
                    (!recent || saved.revision > recent.revision) &&
                    canSchedule(saved.draft) &&
                    missingPackageText(saved.draft).length === 0 && (
                      <Button onClick={() => next("schedule", saved, head.revision)}>
                        {en ? "Review draft" : "مراجعة المسودة"}
                      </Button>
                    )}
                  {recent?.effectiveAt && Date.parse(recent.effectiveAt) > clock && (
                    <Button variant="outline" onClick={() => next("cancel", recent, head.revision)}>
                      {recent.action === "stop"
                        ? en
                          ? "Cancel pending stop"
                          : "إلغاء موعد الإيقاف"
                        : en
                          ? "Cancel pending start"
                          : "إلغاء موعد السريان"}
                    </Button>
                  )}
                  {recent?.action === "schedule" && (
                    <Button variant="outline" onClick={() => next("stop", recent, head.revision)}>
                      {en ? "Schedule stop" : "جدولة الإيقاف"}
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </>
      )}
      {(editor || decision) && (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <fieldset className="min-w-0 space-y-4" disabled={busy || stale}>
            {editor && (
              <>
                <Field
                  required
                  label={en ? "Package name" : "اسم الباقة"}
                  dir={source?.dir ?? "auto"}
                  lang={source?.lang}
                  value={draft.name}
                  onChange={(name) => setDraft({ ...draft, name })}
                />
                <label className="grid gap-1 text-sm">
                  {en ? "Description" : "وصف الباقة"}
                  <textarea
                    className="min-h-24 rounded-md border bg-background p-3"
                    maxLength={800}
                    required
                    dir={source?.dir ?? "auto"}
                    lang={source?.lang}
                    value={draft.description}
                    onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                  />
                </label>
                {draft.sourceLocale ? (
                  <p className="text-sm">
                    {en ? "Original text" : "لغة النص الأصلي"} ·{" "}
                    {LOCALE_META[draft.sourceLocale].displayName}
                  </p>
                ) : (
                  <label className="grid gap-1">
                    {en ? "Choose the original language" : "حدد لغة النص الأصلي"}
                    <select
                      className="min-h-11 rounded-md border bg-background px-3"
                      value=""
                      onChange={(e) => {
                        const choice = SUPPORTED_LOCALES.find((l) => l === e.target.value);
                        if (choice) setDraft({ ...draft, sourceLocale: choice });
                      }}
                    >
                      <option value="">{en ? "Select language" : "اختار اللغة"}</option>
                      {SUPPORTED_LOCALES.map((l) => (
                        <option key={l} value={l}>
                          {LOCALE_META[l].displayName}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {draft.sourceLocale && (
                  <div className="grid gap-3">
                    <p className="text-muted-foreground text-sm">
                      {en
                        ? "Save a draft now. Complete all four languages before scheduling."
                        : "تقدر تحفظ المسودة دلوقتي وتكمّل اللغات الأربع قبل تحديد موعد السريان."}
                    </p>
                    {SUPPORTED_LOCALES.filter((l) => l !== draft.sourceLocale).map((l) => {
                      const copy = draft.translations?.[l] ?? { name: "", description: "" };
                      const updateText = (patch: Partial<typeof copy>) =>
                        setDraft({
                          ...draft,
                          translations: { ...draft.translations, [l]: { ...copy, ...patch } },
                        });
                      return (
                        <fieldset key={l} className="grid gap-2 rounded-xl border p-3">
                          <legend className="px-1">{LOCALE_META[l].displayName}</legend>
                          <label className="grid gap-1 text-sm">
                            {(en ? "Name" : "الاسم") + " · " + LOCALE_META[l].displayName}
                            <input
                              className="min-h-11 rounded-md border bg-background px-3"
                              maxLength={100}
                              dir={LOCALE_META[l].dir}
                              value={copy.name}
                              onChange={(e) => updateText({ name: e.target.value })}
                            />
                          </label>
                          <label className="grid gap-1 text-sm">
                            {(en ? "Description" : "الوصف") + " · " + LOCALE_META[l].displayName}
                            <textarea
                              className="min-h-20 rounded-md border bg-background p-3"
                              maxLength={800}
                              dir={LOCALE_META[l].dir}
                              value={copy.description}
                              onChange={(e) => updateText({ description: e.target.value })}
                            />
                          </label>
                        </fieldset>
                      );
                    })}
                  </div>
                )}
                <fieldset>
                  <legend className="font-semibold">{en ? "Learning tracks" : "المسارات"}</legend>
                  <div className="grid gap-1 sm:grid-cols-2">
                    {COURSE_AREAS.map((l) => (
                      <Check
                        key={l}
                        label={lines[l]}
                        checked={draft.lines.includes(l)}
                        onChange={(checked) =>
                          setDraft({ ...draft, lines: toggle(draft.lines, l, checked) })
                        }
                      />
                    ))}
                  </div>
                </fieldset>
                {available.length > 0 && (
                  <fieldset>
                    <legend className="font-semibold">
                      {en ? "Individual courses" : "مناهج منفردة"}
                    </legend>
                    <div className="grid gap-1 sm:grid-cols-2">
                      {available.map((t) => (
                        <Check
                          key={t.id}
                          label={title(t.id)}
                          checked={draft.courses.includes(t.id)}
                          onChange={(checked) =>
                            setDraft({ ...draft, courses: toggle(draft.courses, t.id, checked) })
                          }
                        />
                      ))}
                    </div>
                  </fieldset>
                )}
                <fieldset className="space-y-2">
                  <legend className="font-semibold">
                    {en ? "Prices by term" : "الأسعار حسب المدة"}
                  </legend>
                  <p className="text-sm text-muted-foreground">
                    {en
                      ? "Leave unavailable terms blank. Enter the full annual price. Permanent ownership is for standalone courses only."
                      : "سيب المدة غير المتاحة فاضية. اكتب سعر السنة كامل. الملكية الدائمة للمناهج المنفردة بس."}
                  </p>
                  {currencies.map((c) => (
                    <div className="grid gap-3 sm:grid-cols-3" key={c}>
                      {terms.map((t) => (
                        <Field
                          key={t}
                          label={period[t] + " · " + c}
                          value={prices[c + t] ?? ""}
                          onChange={(v) => setPrices({ ...prices, [c + t]: v })}
                        />
                      ))}
                    </div>
                  ))}
                </fieldset>
                <fieldset>
                  <legend className="font-semibold">{en ? "Access" : "الصلاحيات"}</legend>
                  <Check
                    label={en ? "Videos" : "الفيديوهات"}
                    checked={draft.rights.videos}
                    onChange={(videos) =>
                      setDraft({ ...draft, rights: { ...draft.rights, videos } })
                    }
                  />
                  <Check
                    label={en ? "Task reviews" : "مراجعة المهام"}
                    checked={draft.rights.reviews}
                    onChange={(reviews) =>
                      setDraft({ ...draft, rights: { ...draft.rights, reviews } })
                    }
                  />
                  <Field
                    label={en ? "Questions per month" : "عدد أسئلة المساعد في الشهر"}
                    type="number"
                    required
                    step="1"
                    value={quota}
                    onChange={setQuota}
                  />
                </fieldset>
              </>
            )}
            {decision && (
              <>
                <strong>
                  {decision.action === "cancel"
                    ? decision.target.action === "stop"
                      ? en
                        ? "Cancel the scheduled stop?"
                        : "تلغي موعد الإيقاف؟"
                      : en
                        ? "Cancel the scheduled start?"
                        : "تلغي موعد السريان؟"
                    : decision.action === "stop"
                      ? en
                        ? "Review stop"
                        : "مراجعة الإيقاف"
                      : en
                        ? "Review package"
                        : "مراجعة الباقة"}
                </strong>
                {summary(decision.target.draft)}
                {decision.action === "cancel" ? (
                  <p>
                    {en ? "Scheduled time in Cairo" : "الموعد بتوقيت القاهرة"} ·{" "}
                    <bdi>{utcToCairoInput(decision.target.effectiveAt!).replace("T", " ")}</bdi>
                  </p>
                ) : (
                  <Field
                    label={
                      decision.action === "stop"
                        ? en
                          ? "Stop time in Cairo"
                          : "ميعاد الإيقاف بتوقيت القاهرة"
                        : en
                          ? "Start time in Cairo"
                          : "ميعاد السريان بتوقيت القاهرة"
                    }
                    type="datetime-local"
                    required
                    value={when}
                    onChange={setWhen}
                  />
                )}
              </>
            )}
            <Button type="submit">
              {busy
                ? en
                  ? "Saving…"
                  : "بنحفظ…"
                : editor
                  ? en
                    ? "Save draft"
                    : "حفظ المسودة"
                  : decision?.action === "cancel"
                    ? en
                      ? "Confirm cancellation"
                      : "تأكيد إلغاء الموعد"
                    : decision?.action === "stop"
                      ? en
                        ? "Confirm scheduled stop"
                        : "تأكيد موعد الإيقاف"
                      : en
                        ? "Schedule this version"
                        : "تأكيد جدولة النسخة"}
            </Button>
          </fieldset>
          <Button disabled={busy} variant="outline" type="button" onClick={reset}>
            {decision?.action === "cancel"
              ? en
                ? "Keep schedule"
                : "سيب الموعد زي ما هو"
              : en
                ? "Cancel"
                : "إلغاء"}
          </Button>
        </form>
      )}
    </Panel>
  );
}
