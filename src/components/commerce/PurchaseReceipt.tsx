import { useId } from "react";
import { BrandMark } from "@/components/brand/BrandMark";
import { LineLogo } from "@/components/site/LearningLines";
import type { LearningLine } from "@/lib/learning-lines";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

/** What the screen is about now. A receipt for anything else is never shown. */
export type PurchaseReceiptScope = {
  orderReference: string;
  /** Changes with the family or the account. */
  context: string;
  /** The parent's newest request about this order: 1, 2, 3… */
  requestNumber: number;
};

/**
 * The server's final word, with every text ready to read in the language on screen. There is no
 * place here for how it was paid, and none should be added.
 */
export type PurchaseReceiptData = PurchaseReceiptScope & {
  /** True only once the server has settled the order for good. */
  confirmed: boolean;
  /** Only "paid" is money that was received. */
  kind: "paid" | "exempt" | "invitation";
  /** Short, and safe to read out to support: letters, digits and dashes. */
  publicReference: string;
  totalText: string;
  dateText: string;
  items: readonly {
    /** Stable id, never shown; names may repeat. */
    id: string;
    name: string;
    beneficiaryName?: string;
    /**
     * What was paid for this item after its discounts, ready to show; never read or added up.
     * Shown only on a paid receipt of several items in which every item has one.
     */
    netPaidText?: string;
    line?: LearningLine;
  }[];
};

/** The server's final word about the order itself, for when there is more to say than a receipt. */
export type PurchaseReceiptOutcome = PurchaseReceiptScope & {
  /** True only once what was ordered is open for the learner. */
  activated: boolean;
  /** True once the receipt is known to be out of reach, never while it is on its way. */
  receiptUnavailable?: boolean;
  /** Money from another attempt at this same order is still being looked at. */
  otherAmountInReview?: boolean;
};

const copy: Record<
  SupportedLocale,
  {
    title: Record<PurchaseReceiptData["kind"], string>;
    note: Record<PurchaseReceiptData["kind"], string>;
    total: Record<PurchaseReceiptData["kind"], string>;
    date: string;
    reference: string;
    items: string;
    beneficiary: string;
    netPaid: string;
    unavailable: { title: string; body: string };
    otherAmount: { title: string; body: string };
  }
> = {
  "ar-EG": {
    title: { paid: "إيصال الشراء", exempt: "تأكيد الإعفاء", invitation: "تأكيد الدعوة" },
    note: {
      paid: "الدفع اتأكد.",
      exempt: "الطلب ده معفي، وما اتدفعش فيه فلوس.",
      invitation: "الطلب ده بدعوة، وما اتدفعش فيه فلوس.",
    },
    total: { paid: "إجمالي المدفوع", exempt: "الإجمالي", invitation: "الإجمالي" },
    date: "التاريخ والوقت",
    reference: "مرجع الطلب",
    items: "اختياراتك",
    beneficiary: "لمين",
    netPaid: "المدفوع",
    unavailable: { title: "طلبك اتفعّل", body: "التفعيل تم، بس الإيصال مش متاح دلوقتي." },
    otherAmount: {
      title: "فيه مبلغ تاني تحت المراجعة",
      body: "المبلغ ده من محاولة تانية ومسجّل عندنا. طلبك الحالي مؤكد ومش محتاج أي دفع جديد.",
    },
  },
  "ar-MSA": {
    title: { paid: "إيصال الشراء", exempt: "تأكيد الإعفاء", invitation: "تأكيد الدعوة" },
    note: {
      paid: "تم تأكيد الدفع.",
      exempt: "هذا الطلب معفى، ولم يُدفع فيه أي مبلغ.",
      invitation: "هذا الطلب بدعوة، ولم يُدفع فيه أي مبلغ.",
    },
    total: { paid: "إجمالي المدفوع", exempt: "الإجمالي", invitation: "الإجمالي" },
    date: "التاريخ والوقت",
    reference: "مرجع الطلب",
    items: "اختياراتك",
    beneficiary: "المستفيد",
    netPaid: "المبلغ المدفوع",
    unavailable: { title: "تم تفعيل طلبك", body: "تم التفعيل، لكن الإيصال غير متاح حاليًا." },
    otherAmount: {
      title: "يوجد مبلغ آخر قيد المراجعة",
      body: "هذا المبلغ من محاولة أخرى ومسجَّل لدينا. طلبك الحالي مؤكد ولا يحتاج إلى أي دفع جديد.",
    },
  },
  "ar-Gulf": {
    title: { paid: "إيصال الشراء", exempt: "تأكيد الإعفاء", invitation: "تأكيد الدعوة" },
    note: {
      paid: "تأكد الدفع.",
      exempt: "هذا الطلب معفى، وما اندفع فيه أي مبلغ.",
      invitation: "هذا الطلب بدعوة، وما اندفع فيه أي مبلغ.",
    },
    total: { paid: "إجمالي المدفوع", exempt: "الإجمالي", invitation: "الإجمالي" },
    date: "التاريخ والوقت",
    reference: "مرجع الطلب",
    items: "اختياراتك",
    beneficiary: "لمين",
    netPaid: "المدفوع",
    unavailable: { title: "تم تفعيل طلبك", body: "التفعيل تم، لكن الإيصال مو متاح الحين." },
    otherAmount: {
      title: "فيه مبلغ ثاني تحت المراجعة",
      body: "هذا المبلغ من محاولة ثانية ومسجّل عندنا. طلبك الحالي مؤكد وما يحتاج أي دفع جديد.",
    },
  },
  en: {
    title: {
      paid: "Purchase receipt",
      exempt: "Exemption confirmation",
      invitation: "Invitation confirmation",
    },
    note: {
      paid: "Your payment is confirmed.",
      exempt: "This order is exempt. No money was paid for it.",
      invitation: "This order came with an invitation. No money was paid for it.",
    },
    total: { paid: "Total paid", exempt: "Total", invitation: "Total" },
    date: "Date and time",
    reference: "Order reference",
    items: "Your choices",
    beneficiary: "For",
    netPaid: "Paid",
    unavailable: {
      title: "Your order is active",
      body: "It is activated, but the receipt is not available right now.",
    },
    otherAmount: {
      title: "Another amount is under review",
      body: "This amount is from another attempt and is on our records. Your current order is confirmed and needs no new payment.",
    },
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

/** Too short for an internal id, and too few digits for a card or a phone number. */
const isPublicReference = (value: unknown) =>
  isText(value) && /^[A-Za-z0-9-]{1,24}$/.test(value) && value.replace(/\D/g, "").length <= 10;

const isCurrent = (given: PurchaseReceiptScope, current: PurchaseReceiptScope) =>
  isText(current.orderReference) &&
  isText(current.context) &&
  given.orderReference === current.orderReference &&
  given.context === current.context &&
  given.requestNumber === current.requestNumber;

const isComplete = (receipt: PurchaseReceiptData) =>
  Object.hasOwn(copy.en.title, receipt.kind) &&
  isPublicReference(receipt.publicReference) &&
  isText(receipt.totalText) &&
  isText(receipt.dateText) &&
  Array.isArray(receipt.items) &&
  receipt.items.length > 0 &&
  receipt.items.every((item) => isText(item.id) && isText(item.name)) &&
  new Set(receipt.items.map((item) => item.id)).size === receipt.items.length;

/** A short message in the look of the receipt. */
function Message({ title, body, logo }: { title: string; body: string; logo?: boolean }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="space-y-2 break-words rounded-xl border bg-muted/30 p-4 text-start text-sm"
    >
      {logo && <BrandMark className="h-9" alt="" />}
      <h2 id={id} className="text-base font-bold">
        {title}
      </h2>
      <p>{body}</p>
    </section>
  );
}

/**
 * Presentation only: a short receipt for an order the server has settled. Anything unfinished,
 * incomplete or about another order, family or request shows nothing at all, never a part of it.
 * Only a matching `outcome` that asks for it can put a message in place of a missing receipt, or a
 * notice about another amount beside what is shown.
 */
export function PurchaseReceipt({
  current,
  receipt,
  outcome,
}: {
  current: PurchaseReceiptScope;
  /** Leave out while waiting. */
  receipt?: PurchaseReceiptData;
  outcome?: PurchaseReceiptOutcome;
}) {
  const { locale } = useLocale();
  const text = copy[locale];

  const settled =
    outcome && isCurrent(outcome, current) && outcome.activated === true ? outcome : undefined;
  // A receipt that belongs elsewhere or is not final yet puts the outcome in doubt.
  const inDoubt = receipt && (!isCurrent(receipt, current) || receipt.confirmed !== true);
  const card =
    receipt && !inDoubt && isComplete(receipt) ? (
      <ReceiptCard receipt={receipt} />
    ) : settled?.receiptUnavailable === true && !inDoubt ? (
      <Message {...text.unavailable} logo />
    ) : null;
  if (!card || settled?.otherAmountInReview !== true) return card;

  return (
    <div className="space-y-3">
      {card}
      <Message {...text.otherAmount} />
    </div>
  );
}

function ReceiptCard({ receipt }: { receipt: PurchaseReceiptData }) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const { kind } = receipt;
  // All or none: a breakdown with a gap would not account for the total.
  const breakdown =
    kind === "paid" &&
    receipt.items.length > 1 &&
    receipt.items.every((item) => isText(item.netPaidText));
  return (
    <section
      aria-labelledby={`${id}-title`}
      className="space-y-3 break-words rounded-xl border bg-muted/30 p-4 text-start text-sm"
    >
      <BrandMark className="h-9" alt="" />
      <div className="space-y-1">
        <h2 id={`${id}-title`} className="text-base font-bold">
          {text.title[kind]}
        </h2>
        <p className="text-muted-foreground">{text.note[kind]}</p>
      </div>
      <h3 id={`${id}-items`} className="font-bold">
        {text.items}
      </h3>
      <ul aria-labelledby={`${id}-items`} className="space-y-2">
        {receipt.items.map((item) => (
          <li key={item.id} className="space-y-1 rounded-md border bg-background p-3">
            {item.line && (
              <span aria-hidden="true" className="block w-24">
                <LineLogo line={item.line} />
              </span>
            )}
            <p className="font-medium">
              <bdi>{item.name}</bdi>
            </p>
            {isText(item.beneficiaryName) && (
              <p className="text-muted-foreground">
                {text.beneficiary}: <bdi>{item.beneficiaryName}</bdi>
              </p>
            )}
            {breakdown && (
              <p>
                {text.netPaid}: <bdi>{item.netPaidText}</bdi>
              </p>
            )}
          </li>
        ))}
      </ul>
      <dl className="space-y-2">
        {[
          { label: text.date, value: receipt.dateText },
          { label: text.reference, value: receipt.publicReference },
          { label: text.total[kind], value: receipt.totalText, strong: true },
        ].map(({ label, value, strong }) => (
          <div
            key={label}
            className={`flex flex-wrap justify-between gap-x-4 gap-y-1 ${strong ? "border-t pt-2 text-base font-bold" : ""}`}
          >
            <dt>{label}</dt>
            <dd className="min-w-0">
              <bdi>{value}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
