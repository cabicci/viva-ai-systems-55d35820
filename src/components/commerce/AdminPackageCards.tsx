import { useState, useRef } from "react";
import { getUiString } from "@/lib/locale/ui-strings";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Panel } from "./AdminShared";
import type { SupportedLocale } from "@/lib/locale/types";
import { cairoInputToUtc } from "@/lib/commerce/free-access";
import { PAID_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import type { PackageRevision } from "@/lib/commerce/catalog/package-editor";
import { packageCardCommand } from "@/lib/commerce/catalog/package-editor.functions";
import {
  issueOptions,
  cardList,
  cardReceipt,
  discountAction,
  type DiscountAction,
  type CardRow,
} from "@/lib/commerce/catalog/package-discounts";

type Props = { actorId: string; locale: SupportedLocale; rows: PackageRevision[] };
type Mutation = Exclude<DiscountAction, { action: "list" }>;
const defaultPercent = PAID_PURCHASES_PAUSED ? "100" : "";
const input = "min-h-11 w-full min-w-0 rounded-md border bg-background px-3";
export function AdminPackageCards(props: Props) {
  const send = useServerFn(packageCardCommand);
  return <DiscountPanel {...props} execute={(data) => send({ data })} />;
}
export function DiscountPanel({
  actorId,
  locale,
  rows,
  execute,
}: Props & { execute: (data: DiscountAction) => Promise<unknown> }) {
  const en = locale === "en";
  const options = issueOptions(rows, Date.now());
  const query = useQuery({
    queryKey: ["private-package-discounts", actorId],
    retry: false,
    gcTime: 0,
    queryFn: async () => cardList.parse(await execute({ action: "list" })),
  });
  const [target, setTarget] = useState("");
  const [enteredPercent, setPercent] = useState<string>(defaultPercent);
  const percent = PAID_PURCHASES_PAUSED ? "100" : enteredPercent;
  const [quantity, setQuantity] = useState("1");
  const [end, setEnd] = useState("");
  const [pending, setPending] = useState<{ data: Mutation; label: string }>();
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const optionKey = (o: (typeof options)[number]) =>
    [o.packageId, o.revision, o.price.market, o.price.term].join("/");
  const selected = options.find((o) => optionKey(o) === target);
  const term = (t: CardRow["term"]) =>
    ({
      month: en ? "Monthly" : "شهري",
      year: en ? "Yearly" : "سنوي",
      permanent: en ? "Permanent" : "دائم",
    })[t];
  const fmt = (o: (typeof options)[number]) =>
    [
      o.name,
      term(o.price.term),
      new Intl.NumberFormat(en ? "en" : "ar-EG", {
        style: "currency",
        currency: o.price.currency,
      }).format(o.price.amountMinor / 100),
    ].join(" · ");
  function review() {
    setMessage("");
    try {
      const endsAt = cairoInputToUtc(end);
      if (
        !selected ||
        Date.parse(endsAt) <= Date.now() ||
        !/^\d+(?:\.\d{1,2})?$/.test(percent) ||
        !/^\d+$/.test(quantity)
      )
        throw new Error("invalid");
      const data = discountAction.parse({
        action: "issue",
        packageId: selected.packageId,
        revision: selected.revision,
        requestId: crypto.randomUUID(),
        market: selected.price.market,
        term: selected.price.term,
        bps: Math.round(Number(percent) * 100),
        maxUses: Number(quantity),
        endsAt,
      });
      if (data.action !== "issue") return;
      setPending({
        data,
        label:
          fmt(selected) +
          " · " +
          percent +
          "% · " +
          (en ? "Uses: " : "عدد الاستخدامات ") +
          quantity +
          " · " +
          end.replace("T", " ") +
          (en ? " Cairo" : " بتوقيت القاهرة"),
      });
    } catch {
      setMessage(
        en
          ? "Check the plan, percentage, use limit and future expiry."
          : "راجع الباقة ونسبة الخصم وعدد الاستخدامات واختار موعد انتهاء في المستقبل.",
      );
    }
  }
  async function save() {
    if (!pending || lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const receipt = cardReceipt.parse(await execute(pending.data));
      const result = await query.refetch({ throwOnError: true });
      if (!result.data?.some((x) => x.id === receipt.id && x.revision >= receipt.revision))
        throw new Error("missing");
      setMessage(
        pending.data.action === "issue"
          ? en
            ? "Card issued."
            : "البطاقة اتعملت."
          : en
            ? "Card stopped."
            : "البطاقة اتوقفت.",
      );
      setPending(undefined);
      setFailed(false);
      setTarget("");
      setPercent(defaultPercent);
      setEnd("");
      setQuantity("1");
    } catch {
      setFailed(true);
      setMessage(
        en ? "Check the list or retry the same request." : "راجع القائمة أو أعد نفس الطلب.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setMessage(en ? "Copied." : "تم النسخ.");
    } catch {
      setMessage(en ? "Select the code and copy it." : "حدّد الرمز وانسخه.");
    }
  }
  return (
    <Panel title={en ? "Discount cards" : "بطاقات الخصم"}>
      {query.isLoading && <p role="status">{en ? "Loading…" : "جاري التحميل…"}</p>}
      {query.isError && (
        <div role="alert">
          {en ? "Could not load cards." : "تعذّر عرض البطاقات."}{" "}
          <Button variant="outline" onClick={() => void query.refetch()}>
            {en ? "Reload" : "تحديث"}
          </Button>
        </div>
      )}
      {query.isSuccess && !pending && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            review();
          }}
        >
          <label className="grid gap-1">
            {en ? "Published plan" : "الباقة المنشورة"}
            <select
              className={input}
              value={selected ? target : ""}
              onChange={(e) => setTarget(e.target.value)}
              required
            >
              <option value="">{en ? "Select plan and term" : "اختار الباقة والمدة"}</option>
              {options.map((o) => (
                <option key={optionKey(o)} value={optionKey(o)}>
                  {fmt(o)}
                </option>
              ))}
            </select>
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1">
              {en ? "Discount (%)" : "نسبة الخصم ٪"}
              <input
                className={input}
                type="number"
                min="0.01"
                max="100"
                step="0.01"
                value={percent}
                readOnly={PAID_PURCHASES_PAUSED}
                required
                onChange={(e) => setPercent(e.target.value)}
              />
            </label>
            <label className="grid gap-1">
              {en ? "Use limit" : "عدد الاستخدامات"}
              <input
                className={input}
                type="number"
                min="1"
                step="1"
                value={quantity}
                required
                onChange={(e) => setQuantity(e.target.value)}
              />
            </label>
            <p className="text-sm text-muted-foreground">
              {getUiString(locale, "plans.catalogue.cardLimitInfo")}
            </p>
            <label className="grid gap-1">
              {en ? "Expires (Cairo)" : "تنتهي بتوقيت القاهرة"}
              <input
                className={input}
                type="datetime-local"
                value={end}
                required
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
          </div>
          <p className="text-sm text-muted-foreground">
            {en
              ? "The discount applies to the first term only. A full discount needs no payment."
              : "الخصم لأول مدة بس. لو الخصم ١٠٠٪، الطالب مش هيدفع حاجة."}
          </p>
          <Button type="submit" disabled={!options.length}>
            {en ? "Review card" : "مراجعة البطاقة"}
          </Button>
        </form>
      )}
      {pending && (
        <div className="space-y-3 rounded-xl border p-3">
          <p className="break-words">{pending.label}</p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void save()}>
              {failed
                ? en
                  ? "Retry this request"
                  : "إعادة نفس الطلب"
                : pending.data.action === "issue"
                  ? en
                    ? "Issue card"
                    : "إصدار البطاقة"
                  : en
                    ? "Confirm stop"
                    : "تأكيد الإيقاف"}
            </Button>
            <Button
              disabled={busy || failed}
              variant="outline"
              onClick={() => {
                setPending(undefined);
                setFailed(false);
                setMessage("");
              }}
            >
              {en ? "Back" : "رجوع"}
            </Button>
          </div>
        </div>
      )}
      <p role="status" aria-live="polite">
        {message}
      </p>
      <ul className="grid gap-3">
        {query.data?.map((row) => {
          const active =
            row.enabled && !row.editionChanged && !row.expired && row.used < row.maxUses;
          const state = row.editionChanged
            ? en
              ? "Plan changed. Issue a new card."
              : "الباقة اتغيّرت. طلّع بطاقة جديدة."
            : !row.enabled
              ? en
                ? "Stopped"
                : "متوقفة"
              : row.expired
                ? en
                  ? "Expired"
                  : "منتهية"
                : row.used >= row.maxUses
                  ? en
                    ? "Used up"
                    : "مستنفدة"
                  : en
                    ? "Active"
                    : "سارية";
          return (
            <li key={row.id} className="space-y-2 rounded-xl border p-3">
              <p>
                {row.name} · {term(row.term)} · {row.market === "EG" ? "EGP" : "USD"} ·{" "}
                {row.bps / 100}% · {state}
              </p>
              <p>
                {en ? "Uses" : "الاستخدامات"}{" "}
                <bdi>
                  {row.used}/{row.maxUses}
                </bdi>{" "}
                · {en ? "Expires" : "الانتهاء"}{" "}
                {new Date(row.endsAt).toLocaleString(en ? "en" : "ar-EG", {
                  timeZone: "Africa/Cairo",
                })}{" "}
                {en ? "Cairo" : "بتوقيت القاهرة"}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="select-all break-all" dir="ltr">
                  {row.code}
                </code>
                {active && (
                  <>
                    <Button variant="outline" onClick={() => void copy(row.code)}>
                      {en ? "Copy" : "نسخ"}
                    </Button>
                    <Button
                      variant="outline"
                      disabled={!!pending}
                      onClick={() => {
                        setMessage("");
                        setPending({
                          data: {
                            action: "stop",
                            id: row.id,
                            revision: row.revision,
                            requestId: crypto.randomUUID(),
                          },
                          label:
                            row.name +
                            " · " +
                            row.code +
                            (en
                              ? " · Stop future use? Existing access stays active."
                              : " · نوقف الاستخدام الجديد؟ اللي فعّل الباقة هيفضل محتفظ بيها."),
                        });
                      }}
                    >
                      {en ? "Stop" : "إيقاف"}
                    </Button>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
