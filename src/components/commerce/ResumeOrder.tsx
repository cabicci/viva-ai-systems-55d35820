import { useState } from "react";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";
import {
  OrderResponse,
  toOrderResponse,
  type OrderReply,
  type OrderResponseAction,
} from "./OrderResponse";

/** One order of one family or account. Anything about another pair is left out. */
export type OrderScope = {
  orderReference: string;
  /** Changes with the family or the account. */
  context: string;
};

/** Everything here is the server's word, read again by the parent after a return or a reload. */
export type ResumeOrderState = OrderScope & {
  /** The parent's newest request about this order: 1, 2, 3… */
  requestNumber: number;
  replies: readonly (OrderReply & OrderScope)[];
  /** Every payment attempt on record, from before the first press on. */
  attempts: readonly (OrderScope & {
    /** The id of the permit it was started with. */
    permitId: string;
    /** True only when the server is certain that it failed and that no money is on its way. */
    failed: boolean;
  })[];
  /** Allows one attempt. After a failure it takes a new one, with a new id. */
  permit?: OrderScope & { id: string };
  /**
   * The server's own finding that too little time is left to pay this order by card. Paying by
   * card is then not offered again for it, whatever permit comes. Nothing is worked out from the
   * clock here; the parent keeps passing it for as long as the server says so.
   */
  cardWindowShort?: OrderScope & {
    /** Until when the order itself is kept, as a ready text. */
    paymentUntilText: string;
    /** The permit of the press that the server refused for this reason, before any attempt. */
    refusedPermitId?: string;
  };
};

/** The order a step is about; `permitId` comes with "pay" only. */
export type ResumeOrderTarget = OrderScope & { permitId?: string };

const copy: Record<
  SupportedLocale,
  { short: string; keptUntil: string; kept: string; notCharged: string }
> = {
  "ar-EG": {
    short: "الوقت المتبقي مش كفاية للدفع بالكارت.",
    keptUntil: "طلبك محفوظ لحد",
    kept: "طلبك محفوظ لحد موعده.",
    notCharged: "ضغطة الدفع دي ما اتخصمش بسببها أي مبلغ.",
  },
  "ar-MSA": {
    short: "الوقت المتبقي لا يكفي للدفع بالبطاقة.",
    keptUntil: "طلبك محفوظ حتى",
    kept: "طلبك محفوظ حتى موعده.",
    notCharged: "لم يُخصم أي مبلغ بسبب محاولة الدفع هذه.",
  },
  "ar-Gulf": {
    short: "الوقت الباقي ما يكفي للدفع بالبطاقة.",
    keptUntil: "طلبك محفوظ لين",
    kept: "طلبك محفوظ لين موعده.",
    notCharged: "ما انخصم أي مبلغ بسبب محاولة الدفع هذي.",
  },
  en: {
    short: "The time left is not enough to pay by card.",
    keptUntil: "Your order is kept until",
    kept: "Your order is kept until its deadline.",
    notCharged: "No amount was taken because of this payment attempt.",
  },
};

/**
 * Presentation only: picks an order up where the server says it is. Paying is offered only with a
 * permit that was never used and while no earlier attempt is in doubt; a new request number, a
 * closed window or an ended deadline changes nothing about that. It keeps nothing after a reload,
 * so the parent records an attempt before it opens the payment. When the server finds the time
 * too short for a card, paying is not offered for this order at all; an attempt in doubt, an
 * activation and every final reply still come first.
 */
export function ResumeOrder({
  state,
  onAction,
}: {
  /** Leave out until the server has confirmed it. */
  state?: ResumeOrderState;
  /** Carries the step out and settles when that is done. Nothing is opened without it. */
  onAction: (action: OrderResponseAction, target: ResumeOrderTarget) => Promise<void>;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  // Payments asked for on this screen, for the time until the server has them on record.
  const [asked, setAsked] = useState<
    readonly { order: string; permitId: string; opening: boolean }[]
  >([]);

  const { orderReference = "", context = "", requestNumber = 0 } = state ?? {};
  const order = JSON.stringify([context, orderReference]);
  const known = orderReference !== "" && context !== "";
  const isOwn = (scope: OrderScope) =>
    known && scope.orderReference === orderReference && scope.context === context;

  const replies = state?.replies.filter(isOwn) ?? [];
  const attempts = state?.attempts.filter(isOwn) ?? [];
  const permitId = state?.permit && isOwn(state.permit) ? state.permit.id : "";

  // Time only runs out, so a finding seen for this order holds on this screen even if a later
  // state leaves it out. After a reload the parent has to pass it again.
  const given =
    state?.cardWindowShort && isOwn(state.cardWindowShort) ? state.cardWindowShort : undefined;
  const [seenShort, setSeenShort] = useState<{
    order: string;
    short: NonNullable<ResumeOrderState["cardWindowShort"]>;
  }>();
  if (given && (seenShort?.order !== order || seenShort.short !== given)) {
    setSeenShort({ order, short: given });
  }
  const short = given ?? (seenShort?.order === order ? seenShort.short : undefined);
  // The one press the server refused outright for the short time. An attempt on record is never
  // set aside by it.
  const refusedPermitId =
    typeof short?.refusedPermitId === "string" && short.refusedPermitId !== ""
      ? short.refusedPermitId
      : undefined;
  const isRefused = (id: string) =>
    id === refusedPermitId && !attempts.some((a) => a.permitId === id);

  const isOpen = (id: string) => {
    const records = attempts.filter((a) => a.permitId === id);
    return records.length === 0 || records.some((a) => a.failed !== true);
  };
  const inDoubt =
    attempts.some((a) => isOpen(a.permitId)) ||
    asked.some(
      (a) =>
        a.order === order &&
        isOpen(a.permitId) &&
        !isRefused(a.permitId) &&
        // While it opens, OrderResponse holds its own button and says so.
        !(a.opening && a.permitId === permitId),
    );
  const unusedPermit = permitId !== "" && !attempts.some((a) => a.permitId === permitId);

  const read = (paymentStarted: boolean) =>
    toOrderResponse({ orderReference, requestNumber, paymentStarted }, replies);
  // While in doubt this never offers paying; without doubt it still takes an unused permit.
  const plain = read(inDoubt);
  // Only where paying would be the next step: with a permit, a new one, or none at all.
  const isCardBlocked = short !== undefined && plain?.status === "accepted";
  const response = isCardBlocked
    ? undefined
    : plain?.status === "accepted" && !unusedPermit
      ? read(true)
      : plain;
  const until = typeof short?.paymentUntilText === "string" ? short.paymentUntilText.trim() : "";
  const hasRefusedPress = asked.some((a) => a.order === order && isRefused(a.permitId));

  const act = async (action: OrderResponseAction) => {
    const target = { orderReference, context };
    if (action !== "pay") return onAction(action, target);
    setAsked((old) => [...old, { order, permitId, opening: true }]);
    try {
      await onAction(action, { ...target, permitId });
    } catch {
      // Only the server's record can tell that it failed, so this permit stays used.
    } finally {
      setAsked((old) =>
        old.map((a) =>
          a.order === order && a.permitId === permitId ? { ...a, opening: false } : a,
        ),
      );
    }
  };

  // The permit is part of the name, so OrderResponse locks each attempt apart from the next while
  // its live text and the keyboard focus stay where they are.
  const shownReference = JSON.stringify([context, orderReference, permitId]);
  return (
    <>
      <OrderResponse
        orderReference={shownReference}
        response={response && { ...response, orderReference: shownReference }}
        onAction={act}
      />
      {isCardBlocked && (
        // No step and no other way to pay is promised here: the order is kept, and that is all.
        <div
          role="alert"
          dir={LOCALE_META[locale].dir}
          className="space-y-1 break-words rounded-xl border bg-muted/30 p-4 text-start text-sm"
        >
          <p className="text-base font-bold">{text.short}</p>
          <p>
            {until === "" ? (
              text.kept
            ) : (
              <>
                {text.keptUntil} <bdi>{until}</bdi>
              </>
            )}
          </p>
          {hasRefusedPress && <p className="text-muted-foreground">{text.notCharged}</p>}
        </div>
      )}
    </>
  );
}
