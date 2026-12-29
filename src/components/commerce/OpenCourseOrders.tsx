import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

/** One earlier order, in ready texts from the server. The reference is never shown. */
export type OpenCourseOrder = {
  /** A neutral reference; it only goes back to the parent when this order is opened. */
  reference: string;
  status: "accepted" | "pending";
  acceptedAtText: string;
  /** Shown for an accepted order only. */
  paymentUntilText: string;
  amountText: string;
};
/** Stands for orders whose details may not be shown here; one at most, and last. */
export type OpenCourseOrdersHidden = { status: "pending" };

/** A finished read by the parent, with everything it was read for. */
export type OpenCourseOrdersRead = {
  sessionKey: string;
  context: string;
  /** The number of the parent's read that brought it: 1, 2, 3… */
  readNumber: number;
} & (
  | { kind: "orders"; orders: ReadonlyArray<OpenCourseOrder | OpenCourseOrdersHidden> }
  /** The read ended without an answer that can be used. */
  | { kind: "failed" }
);

type Copy = {
  title: string;
  loading: string;
  failed: string;
  empty: string;
  accepted: string;
  pending: string;
  at: string;
  until: string;
  amount: string;
  /** Tells two orders apart when everything shown about them is the same. */
  order: (position: number) => string;
  open: string;
  opening: string;
  openFailed: string;
  hidden: string;
  help: string;
};
const copy: Record<SupportedLocale, Copy> = {
  "ar-EG": {
    title: "طلباتك السابقة",
    loading: "بنجيب طلباتك، استنى لحظة.",
    failed: "معرفناش نعرض طلباتك دلوقتي. جرّب تاني بعد شوية.",
    empty: "مفيش طلبات مستنية منك حاجة.",
    accepted: "طلب مقبول",
    pending: "طلب بنراجعه",
    at: "وقت الطلب",
    until: "الدفع متاح لحد",
    amount: "المبلغ",
    order: (position) => `الطلب رقم ${position}`,
    open: "افتح الطلب",
    opening: "بنفتح الطلب، استنى لحظة.",
    openFailed: "الطلب ما اتفتحش. تقدر تجرّب تاني.",
    hidden: "عندك طلب بنراجعه ومش هنقدر نعرض تفاصيله هنا.",
    help: "تواصل معانا",
  },
  "ar-MSA": {
    title: "طلباتك السابقة",
    loading: "نجلب طلباتك، يُرجى الانتظار.",
    failed: "تعذّر عرض طلباتك الآن. حاول مرة أخرى بعد قليل.",
    empty: "لا توجد طلبات تنتظر منك شيئًا.",
    accepted: "طلب مقبول",
    pending: "طلب قيد المراجعة",
    at: "وقت الطلب",
    until: "الدفع متاح حتى",
    amount: "المبلغ",
    order: (position) => `الطلب رقم ${position}`,
    open: "افتح الطلب",
    opening: "نفتح الطلب، يُرجى الانتظار.",
    openFailed: "لم يُفتح الطلب. يمكنك المحاولة مرة أخرى.",
    hidden: "لديك طلب قيد المراجعة ولا يمكن عرض تفاصيله هنا.",
    help: "تواصل معنا",
  },
  "ar-Gulf": {
    title: "طلباتك السابقة",
    loading: "نجيب طلباتك، انتظر لحظة.",
    failed: "ما قدرنا نعرض طلباتك الحين. جرّب مرة ثانية بعد شوي.",
    empty: "ما فيه طلبات تنتظر منك شي.",
    accepted: "طلب مقبول",
    pending: "طلب نراجعه",
    at: "وقت الطلب",
    until: "الدفع متاح لين",
    amount: "المبلغ",
    order: (position) => `الطلب رقم ${position}`,
    open: "افتح الطلب",
    opening: "نفتح الطلب، انتظر لحظة.",
    openFailed: "الطلب ما انفتح. تقدر تجرّب مرة ثانية.",
    hidden: "عندك طلب نراجعه وما نقدر نعرض تفاصيله هنا.",
    help: "تواصل معنا",
  },
  en: {
    title: "Your earlier orders",
    loading: "Getting your orders, one moment.",
    failed: "We could not show your orders now. Try again in a little while.",
    empty: "No order is waiting for you.",
    accepted: "Accepted order",
    pending: "Order under review",
    at: "Ordered",
    until: "Payment is open until",
    amount: "Amount",
    order: (position) => `Order ${position}`,
    open: "Open the order",
    opening: "Opening the order, one moment.",
    openFailed: "The order did not open. You can try again.",
    hidden: "You have an order under review, and its details cannot be shown here.",
    help: "Contact us",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

type Line = {
  reference: string;
  status: "accepted" | "pending";
  at: string;
  until?: string;
  amount: string;
  /** Set when another line reads exactly the same. */
  position?: number;
};
type Sound = { kind: "failed" } | { kind: "orders"; lines: Line[]; hasHidden: boolean };

/**
 * The read as it may be shown, or nothing while it is not the answer to the newest read of this
 * session and context. A finished read that is damaged in any part is shown as failed: no order
 * of it can be opened, and it is never taken for an empty list.
 */
function readOrders(
  read: unknown,
  now: { sessionKey: string; context: string; readNumber: number },
  after: number,
): Sound | null {
  if (typeof read !== "object" || read === null) return null;
  const data = read as {
    sessionKey?: unknown;
    context?: unknown;
    readNumber?: unknown;
    kind?: unknown;
    orders?: unknown;
  };
  if (!isText(now.sessionKey) || !isText(now.context)) return null;
  if (data.sessionKey !== now.sessionKey || data.context !== now.context) return null;
  if (!isCount(data.readNumber) || data.readNumber !== now.readNumber) return null;
  if (data.readNumber <= after) return null;
  if (data.kind !== "orders" || !Array.isArray(data.orders)) return { kind: "failed" };

  const lines: Line[] = [];
  const references = new Set<string>();
  let hasHidden = false;
  for (const [index, entry] of data.orders.entries()) {
    if (typeof entry !== "object" || entry === null) return { kind: "failed" };
    const order = entry as Partial<Record<keyof OpenCourseOrder, unknown>>;
    if (order.status === "pending" && Object.keys(order).length === 1) {
      // The general notice: alone of its kind, and after every order.
      if (index !== data.orders.length - 1) return { kind: "failed" };
      hasHidden = true;
      continue;
    }
    if (order.status !== "accepted" && order.status !== "pending") return { kind: "failed" };
    if (!isText(order.reference) || references.has(order.reference)) return { kind: "failed" };
    if (!isText(order.acceptedAtText) || !isText(order.amountText)) return { kind: "failed" };
    if (order.status === "accepted" && !isText(order.paymentUntilText)) return { kind: "failed" };
    references.add(order.reference);
    lines.push({
      reference: order.reference,
      status: order.status,
      at: order.acceptedAtText.trim(),
      amount: order.amountText.trim(),
      // No payment time for an order that is still under review.
      ...(order.status === "accepted" ? { until: (order.paymentUntilText as string).trim() } : {}),
    });
  }
  // Orders that read the same get a plain position, in the server's order.
  const groups = new Map<string, Line[]>();
  for (const line of lines) {
    const face = JSON.stringify([line.status, line.at, line.until ?? null, line.amount]);
    groups.set(face, [...(groups.get(face) ?? []), line]);
  }
  for (const group of groups.values()) {
    if (group.length > 1) group.forEach((line, index) => (line.position = index + 1));
  }
  return { kind: "orders", lines, hasHidden };
}

/**
 * The learner's earlier orders when the page is opened again. Display only: it shows a finished
 * read of the parent for this session, context and newest read number, and hands back the
 * reference of the order the learner chooses. It chooses nothing by itself, starts no payment,
 * and calls, stores and prices nothing.
 */
export function OpenCourseOrders({
  sessionKey,
  context,
  readNumber,
  read,
  onOpen,
  onHelp,
}: {
  /** The outside session; a new value hides what was read before. */
  sessionKey: string;
  /** Changes with the family or the account; a new value hides what was read before. */
  context: string;
  /** The number of the parent's newest read, growing with each one. */
  readNumber: number;
  /** Leave out until that read has ended. */
  read?: OpenCourseOrdersRead;
  /** Gets the chosen order's reference and nothing else; settles when the order is open. */
  onOpen: (reference: string) => Promise<void>;
  /** Shown as the only step beside the general notice. */
  onHelp?: () => void;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();

  // Whose list this is. After a change nothing read before it is used again, even when the same
  // session and context come back: only a read newer than the change counts.
  const identity = JSON.stringify([sessionKey, context]);
  const number = isCount(readNumber) ? readNumber : 0;
  const [turn, setTurn] = useState({ identity, after: 0, top: number });
  if (turn.identity !== identity) {
    setTurn({ identity, after: Math.max(turn.top, number), top: Math.max(turn.top, number) });
  } else if (number > turn.top) {
    setTurn({ ...turn, top: number });
  }
  // A read number that went back is not the newest read.
  const isNewest = turn.identity === identity && number > 0 && number === turn.top;
  const sound = isNewest ? readOrders(read, { sessionKey, context, readNumber }, turn.after) : null;

  // One choice at a time, and only from the list on screen now.
  const shownKey = sound?.kind === "orders" ? JSON.stringify([identity, number]) : null;
  const [choice, setChoice] = useState<{ key: string; state: "opening" | "open" | "failed" }>();
  const current = useRef(shownKey);
  const busy = useRef<string | null>(null);
  useEffect(() => {
    current.current = shownKey;
    if (busy.current !== shownKey) busy.current = null;
  });
  const state = choice && choice.key === shownKey ? choice.state : undefined;
  const isLocked = state === "opening" || state === "open";

  const open = async (reference: string) => {
    const key = current.current;
    // State is too late for the second press of a double press.
    if (key === null || key !== shownKey || busy.current !== null) return;
    busy.current = key;
    setChoice({ key, state: "opening" });
    let hasOpened = true;
    try {
      await onOpen(reference);
    } catch {
      hasOpened = false;
    }
    // Late for the list on screen now: it has its own state.
    if (current.current !== key) return;
    // An opened order stays chosen until the parent moves on or reads again.
    if (!hasOpened) busy.current = null;
    setChoice({ key, state: hasOpened ? "open" : "failed" });
  };

  const dir = LOCALE_META[locale].dir;
  return (
    <section
      dir={dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-base font-bold">
        {text.title}
      </h2>
      {sound === null ? (
        <p role="status" className="rounded-xl border bg-muted/30 p-3">
          {text.loading}
        </p>
      ) : sound.kind === "failed" ? (
        <p role="alert" className="rounded-xl border border-destructive/40 p-3">
          {text.failed}
        </p>
      ) : sound.lines.length === 0 && !sound.hasHidden ? (
        <p role="status" className="rounded-xl border bg-muted/30 p-3">
          {text.empty}
        </p>
      ) : (
        <>
          {sound.lines.length > 0 && (
            <ul aria-labelledby={`${id}-title`} className="space-y-3">
              {sound.lines.map((line, index) => (
                <li key={line.reference} className="space-y-2 rounded-xl border bg-background p-3">
                  <div id={`${id}-order-${index}`} className="space-y-1">
                    <p className="font-semibold">
                      {line.status === "accepted" ? text.accepted : text.pending}
                      {line.position !== undefined && (
                        <span className="font-normal text-muted-foreground">
                          {" · "}
                          {text.order(line.position)}
                        </span>
                      )}
                    </p>
                    <p>
                      {text.at}: <bdi>{line.at}</bdi>
                    </p>
                    {line.until !== undefined && (
                      <p>
                        {text.until}: <bdi>{line.until}</bdi>
                      </p>
                    )}
                    <p>
                      {text.amount}: <bdi className="font-medium">{line.amount}</bdi>
                    </p>
                  </div>
                  {/* Not `disabled`: that would drop the keyboard focus out of the list. */}
                  <Button
                    type="button"
                    variant="outline"
                    aria-disabled={isLocked}
                    aria-describedby={`${id}-order-${index}`}
                    className="h-auto min-h-11 w-full whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:text-muted-foreground"
                    onClick={() => void open(line.reference)}
                  >
                    {text.open}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p role="status" className="empty:hidden">
            {state === "opening" ? text.opening : state === "failed" ? text.openFailed : null}
          </p>
          {sound.hasHidden && (
            <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
              <p>{text.hidden}</p>
              {onHelp && (
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto min-h-11 w-full whitespace-normal"
                  onClick={onHelp}
                >
                  {text.help}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
