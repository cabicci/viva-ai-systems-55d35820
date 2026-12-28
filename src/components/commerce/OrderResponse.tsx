import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

export type OrderResponseStatus =
  | "accepted"
  | "active"
  | "pending"
  | "busy"
  | "unavailable"
  | "expired"
  | "review"
  /** Nothing on record to wait for: no payment and no promise of a review, only a way to ask. */
  | "contact"
  /** The offer has moved on; the parent opens a review of the latest one. */
  | "stale";

/** The next step the learner asks for; the parent carries it out. */
export type OrderResponseAction = "pay" | "learn" | "check" | "choose" | "contact" | "refresh";

const actionOf: Record<OrderResponseStatus, OrderResponseAction> = {
  accepted: "pay",
  active: "learn",
  pending: "check",
  busy: "check",
  review: "check",
  unavailable: "choose",
  expired: "choose",
  contact: "contact",
  stale: "refresh",
};

/** The order on screen, as the parent knows it. */
export type OrderAttempt = {
  orderReference: string;
  /** The parent numbers its requests about this order 1, 2, 3…; this is the newest one. */
  requestNumber: number;
  /** The payment step was opened for this order, whatever became of it. */
  paymentStarted: boolean;
};

/** What came back from one request, with the order and the request it answers. */
export type OrderReply = {
  orderReference: string;
  requestNumber: number;
  /** The server's word, as it came. Left out when the connection broke or timed out. */
  outcome?: string;
  /** For "review" only: the server holds a record of it. */
  reviewRecorded?: boolean;
  /** The server is certain that this is the end and that no payment is still under way. */
  settled?: boolean;
};

function statusOf(reply: OrderReply, paymentStarted: boolean): OrderResponseStatus {
  const { outcome } = reply;
  // Money may be on its way: an ended deadline or a changed offer says nothing about that, and
  // paying again is never offered.
  if (
    paymentStarted &&
    outcome !== "active" &&
    (reply.settled !== true || outcome === "accepted")
  ) {
    return "pending";
  }
  switch (outcome) {
    case "active":
    case "accepted":
    case "busy":
    case "unavailable":
    case "expired":
    case "stale":
      return outcome;
    case "invalid":
      return "unavailable";
    case "review":
      return reply.reviewRecorded === true ? "review" : "contact";
    default:
      return "pending";
  }
}

/**
 * Turns the server's replies into the `response` of OrderResponse. It works out no amount and no
 * right: "active" is a word on the screen, and opening a lesson stays the server's decision. The
 * result is the same however often or in whatever order the replies are listed.
 */
// eslint-disable-next-line react-refresh/only-export-components -- kept beside what it feeds
export function toOrderResponse(
  { orderReference, requestNumber, paymentStarted }: OrderAttempt,
  replies: readonly OrderReply[],
): { orderReference: string; status: OrderResponseStatus } | undefined {
  // Without another order, a damaged number, or a request that this order never made.
  const own = replies.filter(
    (r) =>
      r.orderReference === orderReference &&
      Number.isSafeInteger(r.requestNumber) &&
      r.requestNumber > 0 &&
      r.requestNumber <= requestNumber,
  );
  // What one request brought back. Two different replies to it settle nothing.
  const answerTo = (number: number): OrderResponseStatus | undefined => {
    const statuses = new Set(
      own.filter((r) => r.requestNumber === number).map((r) => statusOf(r, paymentStarted)),
    );
    const [status] = statuses;
    return statuses.size > 1 ? "pending" : status;
  };

  // Once a request has clearly said active, a later one never leads back to paying.
  if (own.some((r) => answerTo(r.requestNumber) === "active")) {
    return { orderReference, status: "active" };
  }
  const current = answerTo(requestNumber);
  if (current) return { orderReference, status: current };
  // The newest request is still out: an older reply may be out of date and offers no step.
  return own.length > 0 || paymentStarted ? { orderReference, status: "pending" } : undefined;
}

const copy: Record<
  SupportedLocale,
  {
    status: Record<OrderResponseStatus, { title: string; body: string }>;
    action: Record<OrderResponseAction, string>;
    working: string;
    payOpened: string;
    failed: string;
  }
> = {
  "ar-EG": {
    status: {
      accepted: { title: "طلبك اتقبل", body: "مستنيين إتمام الدفع عشان الطلب يتفعّل." },
      active: { title: "تم التفعيل", body: "تقدر تكمّل التعلّم." },
      pending: {
        title: "بنتحقق من طلبك",
        body: "لسه مفيش نتيجة مؤكدة. مش محتاج تبعت الطلب تاني.",
      },
      busy: { title: "مش هينفع نكمّل الطلب دلوقتي", body: "شوف حالة الطلب بعد شوية." },
      unavailable: { title: "الاختيار ده مش متاح", body: "ارجع واختار من المتاح." },
      expired: { title: "الطلب ده انتهت صلاحيته", body: "ارجع لاختياراتك عشان تبدأ طلب جديد." },
      review: { title: "طلبك تحت المراجعة", body: "مش محتاج تبعت الطلب تاني." },
      contact: {
        title: "مش قادرين نأكد حالة الطلب ده من هنا",
        body: "تواصل معانا قبل ما تبعت طلب جديد.",
      },
      stale: { title: "العرض ده ما بقاش حديث", body: "راجع العرض الحديث قبل ما تكمّل." },
    },
    action: {
      pay: "كمّل الدفع",
      learn: "كمّل التعلّم",
      check: "شوف حالة الطلب",
      choose: "ارجع لاختياراتك",
      contact: "تواصل معانا",
      refresh: "راجع العرض الحديث",
    },
    working: "لحظة واحدة.",
    payOpened: "خطوة الدفع اتفتحت. مش محتاج تفتحها تاني.",
    failed: "الخطوة دي ما تمتش. تقدر تجرّب تاني.",
  },
  "ar-MSA": {
    status: {
      accepted: { title: "قُبل طلبك", body: "ننتظر إتمام الدفع حتى يُفعَّل الطلب." },
      active: { title: "تم التفعيل", body: "يمكنك متابعة التعلّم." },
      pending: {
        title: "نتحقق من طلبك",
        body: "لا توجد نتيجة مؤكدة بعد. لا حاجة إلى إرسال الطلب مرة أخرى.",
      },
      busy: { title: "لا يمكن إكمال الطلب الآن", body: "اطّلع على حالة الطلب بعد قليل." },
      unavailable: { title: "هذا الاختيار غير متاح", body: "عُد واختر من المتاح." },
      expired: { title: "انتهت صلاحية هذا الطلب", body: "عُد إلى اختياراتك لتبدأ طلبًا جديدًا." },
      review: { title: "طلبك قيد المراجعة", body: "لا حاجة إلى إرسال الطلب مرة أخرى." },
      contact: {
        title: "لا يمكننا تأكيد حالة هذا الطلب من هنا",
        body: "تواصل معنا قبل إرسال طلب جديد.",
      },
      stale: { title: "لم يعد هذا العرض حديثًا", body: "راجع العرض الحديث قبل المتابعة." },
    },
    action: {
      pay: "إتمام الدفع",
      learn: "متابعة التعلّم",
      check: "عرض حالة الطلب",
      choose: "العودة إلى اختياراتك",
      contact: "تواصل معنا",
      refresh: "مراجعة العرض الحديث",
    },
    working: "لحظة واحدة.",
    payOpened: "فُتحت خطوة الدفع. لا حاجة إلى فتحها مرة أخرى.",
    failed: "لم تتم هذه الخطوة. يمكنك المحاولة مرة أخرى.",
  },
  "ar-Gulf": {
    status: {
      accepted: { title: "طلبك انقبل", body: "ننتظر إتمام الدفع عشان يتفعّل الطلب." },
      active: { title: "تم التفعيل", body: "تقدر تكمّل التعلّم." },
      pending: {
        title: "نتحقق من طلبك",
        body: "للحين ما فيه نتيجة مؤكدة. ما يحتاج ترسل الطلب مرة ثانية.",
      },
      busy: { title: "ما نقدر نكمّل الطلب الحين", body: "شوف حالة الطلب بعد شوي." },
      unavailable: { title: "هالاختيار مو متاح", body: "ارجع واختر من المتاح." },
      expired: { title: "هالطلب انتهت صلاحيته", body: "ارجع لاختياراتك عشان تبدأ طلب جديد." },
      review: { title: "طلبك تحت المراجعة", body: "ما يحتاج ترسل الطلب مرة ثانية." },
      contact: {
        title: "ما نقدر نأكد حالة هالطلب من هنا",
        body: "تواصل معنا قبل ما ترسل طلب جديد.",
      },
      stale: { title: "هالعرض ما عاد حديث", body: "راجع العرض الحديث قبل ما تكمّل." },
    },
    action: {
      pay: "كمّل الدفع",
      learn: "كمّل التعلّم",
      check: "شوف حالة الطلب",
      choose: "ارجع لاختياراتك",
      contact: "تواصل معنا",
      refresh: "راجع العرض الحديث",
    },
    working: "لحظة وحدة.",
    payOpened: "خطوة الدفع انفتحت. ما يحتاج تفتحها مرة ثانية.",
    failed: "هالخطوة ما تمت. تقدر تجرّب مرة ثانية.",
  },
  en: {
    status: {
      accepted: {
        title: "Your order was accepted",
        body: "It is waiting for the payment to be completed before it is activated.",
      },
      active: { title: "Activated", body: "You can continue learning." },
      pending: {
        title: "We are checking your order",
        body: "There is no confirmed result yet. There is no need to send the order again.",
      },
      busy: {
        title: "This order cannot be completed right now",
        body: "Check the order status a little later.",
      },
      unavailable: {
        title: "This choice is not available",
        body: "Go back and choose from what is available.",
      },
      expired: {
        title: "This order has expired",
        body: "Go back to your choices to start a new order.",
      },
      review: {
        title: "Your order is under review",
        body: "There is no need to send the order again.",
      },
      contact: {
        title: "We cannot confirm the status of this order here",
        body: "Contact us before you send a new order.",
      },
      stale: {
        title: "This offer is no longer up to date",
        body: "Review the latest offer before you go on.",
      },
    },
    action: {
      pay: "Complete the payment",
      learn: "Continue learning",
      check: "Check the order status",
      choose: "Back to your choices",
      contact: "Contact us",
      refresh: "Review the latest offer",
    },
    working: "One moment.",
    payOpened: "The payment step is open. There is no need to open it again.",
    failed: "That step did not go through. You can try again.",
  },
};

/**
 * Presentation only: shows the server's answer to a confirmed order and one next step. An answer
 * about any order but the current one is not shown.
 */
export function OrderResponse({
  orderReference,
  response,
  onAction,
}: {
  /** The order on screen now. */
  orderReference: string;
  /** The answer, with the order it belongs to; leave out while there is none. */
  response?: { orderReference: string; status: OrderResponseStatus };
  /**
   * Settles when the step is done. "pay" is asked for once per order: reject it only when it is
   * certain that no payment was started; if that is unknown, resolve and move to "pending".
   */
  onAction: (action: OrderResponseAction, orderReference: string) => Promise<void>;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const status = response?.orderReference === orderReference ? response.status : undefined;
  const action = status && actionOf[status];
  const step = JSON.stringify([orderReference, action]);

  // Steps under way, and payments already opened. The ref stops the second click of a double
  // click, for which state is too late.
  const taken = useRef(new Set<string>());
  const [working, setWorking] = useState<readonly string[]>([]);
  const [payOpened, setPayOpened] = useState<readonly string[]>([]);
  const [failed, setFailed] = useState<string>();
  const isWorking = working.includes(step);
  const isPayOpened = payOpened.includes(step);

  const act = async () => {
    if (!action || taken.current.has(step)) return;
    taken.current.add(step);
    setWorking((old) => [...old, step]);
    setFailed(undefined);
    try {
      await onAction(action, orderReference);
      if (action === "pay") setPayOpened((old) => [...old, step]);
      else taken.current.delete(step);
    } catch {
      taken.current.delete(step);
      setFailed(step);
    } finally {
      setWorking((old) => old.filter((other) => other !== step));
    }
  };

  return (
    <div
      className={
        status && "space-y-3 break-words rounded-xl border bg-muted/30 p-4 text-start text-sm"
      }
    >
      {/* Stays mounted while empty, so an answer that comes later is announced. */}
      <div role="status" className="space-y-1">
        {status && (
          <>
            <p className="text-base font-bold">{text.status[status].title}</p>
            <p>{isPayOpened ? text.payOpened : text.status[status].body}</p>
            {isWorking && <p className="text-muted-foreground">{text.working}</p>}
          </>
        )}
      </div>
      {status && failed === step && (
        <p role="alert" className="border-s-4 border-destructive ps-2 font-medium">
          {text.failed}
        </p>
      )}
      {action && (
        // Not `disabled`: that would drop the keyboard focus.
        <Button
          type="button"
          variant={action === "pay" || action === "learn" ? "default" : "outline"}
          aria-disabled={isWorking || isPayOpened}
          className={`h-11 w-full whitespace-normal font-bold aria-disabled:cursor-not-allowed aria-disabled:border aria-disabled:border-dashed aria-disabled:border-muted-foreground aria-disabled:bg-muted aria-disabled:font-medium aria-disabled:text-muted-foreground aria-disabled:shadow-none ${
            action === "pay" || action === "learn" ? "bg-foreground text-background" : ""
          }`}
          // The answer to one press may already have changed this button into another step, so a
          // second click of a double click and a key held down never count as a new press.
          onClick={(event) => {
            if (event.detail <= 1) void act();
          }}
          onKeyDown={(event) => {
            if (event.repeat && event.key === "Enter") event.preventDefault();
          }}
        >
          {text.action[action]}
        </Button>
      )}
    </div>
  );
}
