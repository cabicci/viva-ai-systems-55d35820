import { useState } from "react";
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
};

/** The order a step is about; `permitId` comes with "pay" only. */
export type ResumeOrderTarget = OrderScope & { permitId?: string };

/**
 * Presentation only: picks an order up where the server says it is. Paying is offered only with a
 * permit that was never used and while no earlier attempt is in doubt; a new request number, a
 * closed window or an ended deadline changes nothing about that. It keeps nothing after a reload,
 * so the parent records an attempt before it opens the payment.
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
        // While it opens, OrderResponse holds its own button and says so.
        !(a.opening && a.permitId === permitId),
    );
  const unusedPermit = permitId !== "" && !attempts.some((a) => a.permitId === permitId);

  const read = (paymentStarted: boolean) =>
    toOrderResponse({ orderReference, requestNumber, paymentStarted }, replies);
  // While in doubt this never offers paying; without doubt it still takes an unused permit.
  const plain = read(inDoubt);
  const response = plain?.status === "accepted" && !unusedPermit ? read(true) : plain;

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
    <OrderResponse
      orderReference={shownReference}
      response={response && { ...response, orderReference: shownReference }}
      onAction={act}
    />
  );
}
