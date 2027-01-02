import { useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { findCustomer, type AccountSummary } from "@/lib/admin-account-summary.functions";

type Source = AccountSummary["sources"][number];
const kinds: Record<Source["kind"], [string, string]> = {
  package: ["باقة", "Package"],
  discount_card: ["بطاقة خصم ١٠٠٪", "Full discount card"],
  core_subscription: ["اشتراك الذكاء الاصطناعي", "AI subscription"],
  academic_subscription: ["اشتراك أكاديمي", "Academic subscription"],
  technical_subscription: ["اشتراك فني", "Technical subscription"],
  kids_subscription: ["اشتراك أطفال", "Kids subscription"],
  family_grant: ["منحة عائلية", "Family grant"],
  manual_subscription: ["اشتراك بتحويل", "Manual subscription"],
  complimentary: ["منحة", "Grant"],
  invitation: ["دعوة بالبريد", "Email invitation"],
  lifetime: ["شراء دائم", "Permanent purchase"],
  topup: ["رصيد أسئلة", "Question credit"],
  temporary_grant: ["منحة مؤقتة", "Temporary grant"],
  free_window: ["فترة مجانية", "Free period"],
};
const labels: Record<AccountSummary["status"] | Source["status"], [string, string]> = {
  blocked: ["محظور", "Blocked"],
  registered: ["مسجّل", "Registered"],
  unconfirmed: ["البريد غير مؤكد", "Email not confirmed"],
  scheduled: ["قادم", "Scheduled"],
  pending: ["بانتظار التأكيد", "Pending"],
  active: ["ساري", "Active"],
  inactive: ["غير ساري", "Inactive"],
  ended: ["انتهى", "Ended"],
  revoked: ["ملغى", "Revoked"],
  held: ["معلّق", "On hold"],
  paused: ["متوقف مؤقتًا", "Paused"],
};
const scope: Record<string, [string, string]> = {
  platform: ["المنصة كلها", "Whole platform"],
  ai: ["الذكاء الاصطناعي", "AI"],
  kids: ["الأطفال", "Kids"],
  academic: ["الأكاديمي", "Academic"],
  technical: ["الفني", "Technical"],
  "questions:assistant": ["أسئلة المساعد الذكي", "AI assistant questions"],
  all_published: ["كل المناهج المنشورة", "All published courses"],
};

function AccountResult({ card, en }: { card: AccountSummary; en: boolean }) {
  const lang = en ? 1 : 0;
  const fmt = new Intl.DateTimeFormat(en ? "en-GB" : "ar-EG", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Africa/Cairo",
  });
  const date = (value: string) => <time dateTime={value}>{fmt.format(new Date(value))}</time>;
  return (
    <article className="space-y-3 rounded-xl border bg-muted/30 p-4 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap justify-between gap-2 font-medium">
        <bdi>{card.email}</bdi>
        <span>{labels[card.status][lang]}</span>
      </div>
      {card.packagesLimited && (
        <p>
          {en
            ? "Some package details are unavailable due to the account or beneficiary status."
            : "بعض بيانات الباقات غير متاحة بسبب حالة الحساب أو المستفيد."}
        </p>
      )}
      {!card.packagesLimited && card.sources.length === 0 && (
        <p>
          {en ? "No access records for this account." : "لا توجد حقوق وصول مسجّلة لهذا الحساب."}
        </p>
      )}
      {card.sources.length > 0 && (
        <>
          <p className="text-xs text-muted-foreground">
            {en ? "Access records · Cairo time" : "حقوق الوصول بتوقيت القاهرة"}
          </p>
          <ul className="max-h-96 divide-y overflow-y-auto">
            {card.sources.map((source, i) => {
              const targets = source.targets.map((t) =>
                Object.hasOwn(scope, t) ? scope[t][lang] : t,
              );
              const name =
                source.kind === "package" || source.kind === "discount_card" ? source.product : "";
              return (
                <li key={i} className="space-y-1 py-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <strong>
                      {kinds[source.kind][lang]}
                      {source.child && (en ? " · Child" : " · لطفل")}
                    </strong>
                    <span>{labels[source.status][lang]}</span>
                  </div>
                  <p>
                    <bdi>{[name, ...targets].filter(Boolean).join(" · ")}</bdi>
                  </p>
                  <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                    {source.startsAt && (
                      <span>
                        {en ? "From" : "من"} {date(source.startsAt)}
                      </span>
                    )}
                    {source.permanent ? (
                      <span>{en ? "Permanent" : "دائم"}</span>
                    ) : (
                      source.endsAt && (
                        <span>
                          {en ? "Until" : "حتى"} {date(source.endsAt)}
                        </span>
                      )
                    )}
                  </p>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </article>
  );
}

export function CustomerLookup({ admin }: { admin: string }) {
  const en = useLocale().locale === "en";
  const search = useServerFn(findCustomer);
  const [email, setEmail] = useState("");
  const [result, setResult] = useState<AccountSummary | "pending" | "missing" | "error" | null>(
    null,
  );
  const generation = useRef(0);
  async function lookup() {
    const turn = ++generation.current;
    setResult("pending");
    try {
      const account = await search({ data: { email: email.trim(), expectedAdmin: admin } });
      if (turn === generation.current) setResult(account ?? "missing");
    } catch {
      if (turn === generation.current) setResult("error");
    }
  }
  return (
    <section className="mb-4 space-y-3 border-b pb-5" dir={en ? "ltr" : "rtl"}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void lookup();
        }}
        className="flex flex-wrap items-end gap-2"
      >
        <label className="min-w-0 flex-1 basis-60 text-sm font-medium">
          {en ? "Find an account by full email" : "ابحث عن حساب بالبريد الإلكتروني الكامل"}
          <input
            type="email"
            required
            autoComplete="off"
            dir="ltr"
            maxLength={320}
            value={email}
            onChange={(event) => {
              generation.current++;
              setEmail(event.target.value);
              setResult(null);
            }}
            placeholder="name@example.com"
            className="mt-2 min-h-11 w-full min-w-0 rounded-lg border bg-background px-3"
          />
        </label>
        <Button type="submit" className="min-h-11" disabled={!email.trim() || result === "pending"}>
          {en ? "Search" : "بحث"}
        </Button>
      </form>
      <div aria-live="polite">
        {result === "pending" && <p>{en ? "Searching…" : "جارٍ البحث…"}</p>}
        {result === "missing" && (
          <p>{en ? "No account with this email." : "لا يوجد حساب بهذا البريد."}</p>
        )}
        {result === "error" && (
          <p role="alert">
            {en
              ? "Account details unavailable. Try again."
              : "تعذّر تحميل بيانات الحساب. حاول مرة أخرى."}
          </p>
        )}
        {result && typeof result === "object" && <AccountResult card={result} en={en} />}
      </div>
    </section>
  );
}
