import { useId } from "react";
import { BrandMark } from "@/components/brand/BrandMark";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

/** Names one reading. Both are compared only, never shown. */
export type ReconciliationScope = {
  /** Changes with the administrator or with what is being looked at. */
  reference: string;
  /** Changes with every new reading. */
  cycle: string;
};

export type ReconciliationContext = ReconciliationScope & {
  /** True only once the server has confirmed that an administrator is looking. */
  administrator: boolean;
};

/** Counts only: there is no place here for an amount, a person or an order. */
export type ReconciliationReading = ReconciliationScope &
  (
    | {
        status: "read";
        /** "some" when payments are waiting but it is not known how many. */
        unmatched: number | "some";
      }
    | { status: "failed" }
  );

const copy: Record<
  SupportedLocale,
  {
    title: string;
    problem: string;
    waiting: string;
    count: string;
    unknownCount: string;
    unknownTitle: string;
    failed: string;
    missing: string;
    notZero: string;
  }
> = {
  "ar-EG": {
    title: "فيه دفعات مش مطابقة",
    problem: "فيه دفعات لسه مش متطابقة مع الطلبات.",
    waiting: "مستنية مراجعة المسؤول ومطابقة كل دفعة بطلبها.",
    count: "عدد الدفعات",
    unknownCount: "مش معروف دلوقتي",
    unknownTitle: "حالة مطابقة الدفعات مش معروفة",
    failed: "ماقدرناش نقرا حالة الدفعات.",
    missing: "لسه مفيش قراءة مؤكدة.",
    notZero: "ده مش معناه إن كل الدفعات مطابقة.",
  },
  "ar-MSA": {
    title: "توجد دفعات غير مطابقة",
    problem: "توجد دفعات لم تُطابَق مع الطلبات بعد.",
    waiting: "تنتظر مراجعة المسؤول ومطابقة كل دفعة بطلبها.",
    count: "عدد الدفعات",
    unknownCount: "غير معروف حاليًا",
    unknownTitle: "حالة مطابقة الدفعات غير معروفة",
    failed: "تعذرت قراءة حالة الدفعات.",
    missing: "لا توجد قراءة مؤكدة بعد.",
    notZero: "لا يعني ذلك أن كل الدفعات مطابقة.",
  },
  "ar-Gulf": {
    title: "فيه دفعات غير مطابقة",
    problem: "فيه دفعات للحين ما تطابقت مع الطلبات.",
    waiting: "تنتظر مراجعة المسؤول ومطابقة كل دفعة بطلبها.",
    count: "عدد الدفعات",
    unknownCount: "غير معروف الحين",
    unknownTitle: "حالة مطابقة الدفعات غير معروفة",
    failed: "ما قدرنا نقرأ حالة الدفعات.",
    missing: "للحين ما فيه قراءة مؤكدة.",
    notZero: "هذا ما يعني إن كل الدفعات مطابقة.",
  },
  en: {
    title: "Some payments are not matched",
    problem: "There are payments that are not matched to orders yet.",
    waiting: "They wait for an administrator to review them and match each one to its order.",
    count: "Number of payments",
    unknownCount: "Not known right now",
    unknownTitle: "Payment matching status is not known",
    failed: "The payment status could not be read.",
    missing: "There is no confirmed reading yet.",
    notZero: "This does not mean that every payment is matched.",
  },
};

const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;

/**
 * Presentation only, for administrators: says that payments are waiting to be matched. Only a
 * trusted zero from the current reading means that there is nothing to say. A reading that failed,
 * is missing, damaged or belongs elsewhere is said to be unknown, and nothing of it is shown.
 * Outside a confirmed administrator context it shows nothing at all.
 */
export function ReconciliationNotice({
  context,
  reading,
}: {
  context?: ReconciliationContext;
  /** Leave out while waiting. */
  reading?: ReconciliationReading;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  if (context?.administrator !== true || !context.reference || !context.cycle) return null;

  const own =
    reading?.reference === context.reference && reading.cycle === context.cycle
      ? reading
      : undefined;
  const unmatched = own?.status === "read" ? own.unmatched : undefined;
  const known = unmatched === "some" || isCount(unmatched);

  return (
    // Always there for an administrator, so that a late answer is read out.
    <div role="status">
      {unmatched !== 0 && (
        <section
          aria-labelledby={id}
          className="space-y-2 break-words rounded-xl border bg-muted/30 p-4 text-start text-sm"
        >
          <BrandMark className="h-9" alt="" />
          <h2 id={id} className="text-base font-bold">
            {known ? text.title : text.unknownTitle}
          </h2>
          {known ? (
            <>
              <p>{text.problem}</p>
              <p>{text.waiting}</p>
              <p>
                {text.count}:{" "}
                <bdi className="font-bold">
                  {unmatched === "some" ? text.unknownCount : unmatched}
                </bdi>
              </p>
            </>
          ) : (
            <p>
              {own?.status === "failed" ? text.failed : text.missing} {text.notZero}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
