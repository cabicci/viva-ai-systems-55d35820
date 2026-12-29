import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth-context";
import { useLocale } from "@/lib/locale/locale-context";
import { commercialCopy } from "@/lib/billing/commercial-copy";
import { PAID_PURCHASES_PAUSED } from "@/lib/commerce/purchase-policy";
import { packageBenefits } from "@/lib/billing/package-benefits";
import { PaymentMethods } from "@/components/commerce/PaymentMethods";
import { uncertainCardCopy, useCardOutcome } from "@/lib/commerce/card-outcome";
import { cardFailureSource, type CheckoutFailure } from "@/lib/commerce/payment-methods";
import { curriculumCatalogue } from "@/lib/course-system/intake/client";
import { isManagementCourse } from "@/lib/seo/management-program";
import { getLineCopy } from "@/lib/learning-lines";
import {
  loadCommercialPurchaseOptions,
  resolveCheckoutUrl,
  type LiveCheckoutRequest,
} from "@/lib/billing/checkout-client";

type Area = "ai" | "academic" | "technical" | "kids";
type PurchaseKind = "curriculum_lifetime" | "question_topup";

/** Selection is only an intent. The server verifies publication, ownership and price. */
export function CommercialPurchases({ area }: { area: Area }) {
  const { user, loading } = useAuth();
  const { locale } = useLocale();
  const w = commercialCopy(locale);
  const benefits = packageBenefits(locale);
  const [selectedArea, setSelectedArea] = useState<Area>(area);
  const [course, setCourse] = useState("");
  const [childId, setChildId] = useState("");
  const [busy, setBusy] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [failed, setFailed] = useState<{
    kind: PurchaseKind;
    source: CheckoutFailure["source"];
  } | null>(null);
  const lifetimeCard = useCardOutcome(
    JSON.stringify([
      "curriculum_lifetime",
      selectedArea,
      course,
      selectedArea === "kids" ? childId : null,
    ]),
  );
  const topupCard = useCardOutcome(
    JSON.stringify(["question_topup", area === "kids" ? "family" : "account"]),
  );
  function leaveCard(kind: PurchaseKind) {
    setFailed((current) => (current?.kind === kind && current.source === "card" ? null : current));
  }
  function startAction(kind: PurchaseKind) {
    setFailed((current) => (current?.kind === kind ? null : current));
  }
  const pending = useRef<{ signature: string; id: string; offerKey: string } | null>(null);
  const running = useRef(false);
  const options = useQuery({
    queryKey: ["commercial-purchase-options", user?.id, locale],
    enabled: !!user && !loading,
    queryFn: () => loadCommercialPurchaseOptions(locale),
  });
  const available = options.data?.curricula.filter((item) => item.area === selectedArea) ?? [];
  const localizedListings = useQuery({
    queryKey: ["added-curricula", selectedArea, locale],
    enabled:
      (selectedArea === "academic" &&
        available.some((item) => isManagementCourse({ area: "academic", id: item.course }))) ||
      (selectedArea === "technical" && available.some((item) => item.course !== "furniture")),
    queryFn: () => curriculumCatalogue(selectedArea, locale),
    staleTime: 30000,
    throwOnError: false,
  });
  const titles = new Map(
    localizedListings.data
      ?.filter((item) => item.area === "technical" || isManagementCourse(item))
      .map((item) => [item.id, item.title]),
  );
  const waitingForTechnicalTitles =
    selectedArea === "technical" && locale !== "ar-EG" && localizedListings.isLoading;
  const readyOptions = waitingForTechnicalTitles
    ? available.filter((item) => item.course === "furniture")
    : available;
  const curricula = readyOptions.map((item) => {
    // Intake purchase options supply an Egyptian title until the localized catalogue arrives.
    const fallback =
      item.area === "technical" && item.course !== "furniture" && locale !== "ar-EG"
        ? item.course
        : item.title;
    return { ...item, title: titles.get(item.course) ?? fallback };
  });
  const selected = curricula.find((item) => item.course === course);
  const children = options.data?.children ?? [];
  const child = children.find((item) => item.id === childId);

  async function checkout(kind: PurchaseKind, offer?: { code: string; phone?: string }) {
    if (
      running.current ||
      !user ||
      (kind === "curriculum_lifetime" && (!selected || (selectedArea === "kids" && !child)))
    )
      return;
    const code = kind === "question_topup" ? (offer?.code.trim().toUpperCase() ?? "") : "";
    const normalizedPhone = offer?.phone;
    const selection =
      kind === "curriculum_lifetime"
        ? {
            product: kind,
            area: selectedArea,
            course: selected!.course,
            ...(selectedArea === "kids" ? { childId: child!.id } : {}),
          }
        : {
            product: kind,
            walletScope: area === "kids" ? ("family" as const) : ("account" as const),
          };
    const signature = JSON.stringify({ user: user.id, selection, code, phone: normalizedPhone });
    if (pending.current?.signature !== signature) {
      pending.current = { signature, id: crypto.randomUUID(), offerKey: crypto.randomUUID() };
    }
    const request: LiveCheckoutRequest = {
      ...selection,
      requestId: pending.current.id,
      marketCode: "EG",
      locale,
      ...(code
        ? {
            offer: {
              code,
              key: pending.current.offerKey,
              ...(normalizedPhone ? { phone: normalizedPhone } : {}),
            },
          }
        : {}),
    };
    const card = kind === "curriculum_lifetime" ? lifetimeCard : topupCard;
    // A curriculum is one right. Each question top-up is an independent order.
    const attempt = card.begin(kind === "question_topup" ? request.requestId : undefined);
    running.current = true;
    setBusy(true);
    setFailed(null);
    try {
      // One-time products never fall back to a subscription or another payment rail.
      const url = await resolveCheckoutUrl(request, undefined, attempt.check);
      attempt.open(url);
    } catch (error) {
      if (!attempt.fail(error)) setFailed({ kind, source: cardFailureSource(error) });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const input = "mt-2 min-h-11 w-full rounded border bg-background px-3";
  return (
    <section id="question-topup" className="space-y-5 scroll-mt-28" aria-label={w.lifetime}>
      <div className="grid gap-5 md:grid-cols-2">
        <article className="space-y-4 rounded-2xl border bg-card p-6">
          <h2 className="text-xl font-bold">{w.lifetime}</h2>
          <p className="text-2xl font-black">{w.lifetimePrice}</p>
          <ul className="list-disc space-y-2 ps-5 text-sm leading-relaxed text-muted-foreground">
            {benefits.lifetime.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {!PAID_PURCHASES_PAUSED && <li>{benefits.extraQuestionsOffer}</li>}
            {selectedArea === "kids" && <li>{w.childDetail}</li>}
          </ul>
          {user && (
            <>
              <label className="block">
                {locale === "en" ? "Learning path" : "المسار"}
                <select
                  className={input}
                  value={selectedArea}
                  disabled={busy || manualBusy}
                  onChange={(e) => {
                    setFailed(null);
                    setSelectedArea(e.target.value as Area);
                    setCourse("");
                    setChildId("");
                  }}
                >
                  <option value="ai">
                    {locale === "en" ? "Artificial intelligence" : "الذكاء الاصطناعي"}
                  </option>
                  <option value="academic">{locale === "en" ? "Academic" : "الأكاديمي"}</option>
                  <option value="technical">{locale === "en" ? "Technical" : "التقني"}</option>
                  <option value="kids">{locale === "en" ? "Kids" : "كيدز"}</option>
                </select>
              </label>
              <label className="block">
                {w.curriculum}
                <select
                  className={input}
                  value={course}
                  disabled={busy || manualBusy || options.isPending || !!options.error}
                  onChange={(e) => {
                    setCourse(e.target.value);
                    setFailed(null);
                  }}
                >
                  <option value="">—</option>
                  {curricula.map((item) => (
                    <option key={item.course} value={item.course}>
                      {item.area === "technical" && item.course === "furniture"
                        ? getLineCopy(locale).furniture
                        : item.title}
                    </option>
                  ))}
                </select>
              </label>
              {selectedArea === "kids" && (
                <label className="block">
                  {w.child}
                  <select
                    className={input}
                    value={childId}
                    disabled={busy || manualBusy || options.isPending || !!options.error}
                    onChange={(e) => {
                      setChildId(e.target.value);
                      setFailed(null);
                    }}
                  >
                    <option value="">—</option>
                    {children.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {options.isSuccess && !available.length && <p role="status">{w.empty}</p>}
              {options.isSuccess && selectedArea === "kids" && !children.length && (
                <p role="status">{w.childEmpty}</p>
              )}
              <PaymentMethods
                market="EG"
                oneTime={{
                  kind: "lifetime_course",
                  area: selectedArea,
                  course,
                  ...(selectedArea === "kids" && child ? { child_id: child.id } : {}),
                  wallet_scope: selectedArea === "kids" ? "family" : "account",
                }}
                disabled={busy || !selected || (selectedArea === "kids" && !child)}
                cardOutcome={lifetimeCard}
                onLeaveCard={() => leaveCard("curriculum_lifetime")}
                onActionStart={() => startAction("curriculum_lifetime")}
                checkout={{
                  title: w.lifetime,
                  error:
                    failed?.kind === "curriculum_lifetime" && lifetimeCard.showsFailure
                      ? uncertainCardCopy(locale).failed
                      : undefined,
                  summary: (
                    <div className="space-y-1">
                      <p>{w.lifetimePrice}</p>
                      <p>
                        {selectedArea === "technical" && course === "furniture"
                          ? getLineCopy(locale).furniture
                          : selected?.title}
                      </p>
                      {selectedArea === "kids" && child && (
                        <p>
                          {w.child}: {child.name}
                        </p>
                      )}
                    </div>
                  ),
                }}
                stripe={() => checkout("curriculum_lifetime")}
                onBusyChange={setManualBusy}
              >
                {w.buy}
              </PaymentMethods>
            </>
          )}
        </article>
        <article className="space-y-4 rounded-2xl border bg-card p-6">
          <h2 className="text-xl font-bold">{w.topup}</h2>
          <p className="text-2xl font-black">{w.topupPrice}</p>
          <ul className="list-disc space-y-2 ps-5 text-sm leading-relaxed text-muted-foreground">
            {benefits.topup.map((line) => (
              <li key={line}>{line}</li>
            ))}
            {area === "kids" && <li>{w.familyTopup}</li>}
          </ul>
          {user && (
            <PaymentMethods
              market="EG"
              oneTime={{
                kind: "question_topup",
                wallet_scope: area === "kids" ? "family" : "account",
              }}
              disabled={
                busy ||
                (area === "kids" && (options.isPending || !!options.error || !children.length))
              }
              cardOutcome={topupCard}
              onLeaveCard={() => leaveCard("question_topup")}
              onActionStart={() => startAction("question_topup")}
              checkout={{
                title: w.topup,
                error:
                  failed?.kind === "question_topup" && topupCard.showsFailure
                    ? uncertainCardCopy(locale).failed
                    : undefined,
                summary: (
                  <div className="space-y-1">
                    <p>{w.topupPrice}</p>
                    <p>
                      {w.scope}: {area === "kids" ? w.familyAccount : w.account}
                    </p>
                  </div>
                ),
              }}
              stripe={(offer) => checkout("question_topup", offer)}
            >
              {w.buy}
            </PaymentMethods>
          )}
        </article>
      </div>
      {!user && (
        <Button asChild disabled={loading}>
          <a href={`/login?locale=${locale}`}>{w.signIn}</a>
        </Button>
      )}
      {options.error && (
        <p role="alert" className="text-destructive">
          {w.unavailable}
        </p>
      )}
    </section>
  );
}
