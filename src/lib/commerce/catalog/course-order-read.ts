/**
 * Orders the parent page's reads of a course order and of the list of earlier orders. Plain
 * TypeScript: no React, network, storage, pricing or payment, and it keeps no order data. The
 * page asks it for a ticket before each read and hands the ticket back with the server's answer;
 * it gets the answer stamped for the screen, or `null` when that answer may not be shown.
 */

/** Whose page this is: the session, and the family or account inside it. */
export type CourseOrderScope = { sessionKey: string; context: string };

/** Fits `CourseOrderView`'s `result`; `State` is what `ResumeOrder` shows. */
export type CourseOrderReadResult<State> = CourseOrderScope & { readNumber: number } & (
    | { kind: "order"; orderReference: string; offerReference?: string; state: State }
    | { kind: "none"; offerReference: string }
  );

/** Fits `OpenCourseOrders`' `read`; `Orders` is its list of entries. */
export type CourseOrderListRead<Orders> = CourseOrderScope & { readNumber: number } & (
    | { kind: "orders"; orders: Orders }
    | { kind: "failed" }
  );

/** What the server said about one order read. A lost connection is `failed`, never `none`. */
export type CourseOrderAnswer<State> =
  | { kind: "order"; orderReference: string; offerReference?: string; state: State }
  /** `isFinal` only when the server itself is certain that this offer recorded nothing. */
  | { kind: "none"; offerReference: string; isFinal: boolean }
  | { kind: "failed" };

/** What the server said about one read of the list. */
export type CourseOrderListAnswer<Orders> = { kind: "orders"; orders: Orders } | { kind: "failed" };

/** Given back by a `begin…` call; hand it to the matching `end…` or `accept…` call unchanged. */
export type CourseOrderTicket = {
  readonly kind: "confirm" | "order" | "list";
  /** The read number the screen has to be given for this read. */
  readonly readNumber: number;
};

/** The numbers and the scope to give the two screens now. */
export type CourseOrderReadView = CourseOrderScope & {
  /** `readNumber` of `CourseOrderView`. */
  orderReadNumber: number;
  /** `readNumber` of `OpenCourseOrders`. */
  listReadNumber: number;
  /** What an order read would be about now, if anything. */
  target: { offerReference: string } | { orderReference: string } | null;
};

export type CourseOrderReads = {
  view(): CourseOrderReadView;
  /**
   * Another session or family. Every ticket handed out before stops counting, both read numbers
   * go up, and nothing is aimed at any more. The same scope again changes nothing.
   */
  setScope(scope: CourseOrderScope): CourseOrderReadView;
  /**
   * At the press of "confirm", before waiting for the answer: pins the offer and raises the
   * order read number, so every order read still out is too old. `null` for an unusable reference.
   */
  beginConfirm(offerReference: string): CourseOrderTicket | null;
  /**
   * When that confirmation call has ended, whatever it said. Only an order read begun after this
   * can say that nothing was recorded. `false` when the ticket is not the pinned confirmation.
   */
  endConfirm(ticket: CourseOrderTicket): boolean;
  /**
   * The learner's own choice in the list of earlier orders. Pins that order, raises the order
   * read number, and lets go of a pinned offer. `false` for an unusable reference.
   */
  selectOrder(orderReference: string): boolean;
  /** Back from an order to the list: nothing is aimed at, and both read numbers go up. */
  leaveOrder(): CourseOrderReadView;
  /**
   * Before reading the pinned offer's or the chosen order's state; raises the order read number.
   * `null` when nothing is pinned or chosen: no order is read on the page's own initiative.
   */
  beginOrderRead(): CourseOrderTicket | null;
  /** The answer as `CourseOrderView` may get it, or `null` when it may not reach the screen. */
  acceptOrderRead<State>(
    ticket: CourseOrderTicket,
    answer: CourseOrderAnswer<State>,
  ): CourseOrderReadResult<State> | null;
  /** Before reading the list of earlier orders; raises the list read number. */
  beginListRead(): CourseOrderTicket;
  /** The answer as `OpenCourseOrders` may get it, or `null` when the read is too old. */
  acceptListRead<Orders>(
    ticket: CourseOrderTicket,
    answer: CourseOrderListAnswer<Orders>,
  ): CourseOrderListRead<Orders> | null;
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

type Target =
  | { by: "offer"; offerReference: string; pin: number; hasEnded: boolean }
  | { by: "order"; orderReference: string; pin: number };
type Issued = {
  kind: CourseOrderTicket["kind"];
  epoch: number;
  readNumber: number;
  pin: number;
  /** For an order read: whether the pinned confirmation had ended when the read began. */
  isAfterConfirm: boolean;
};

export function createCourseOrderReads(initial: CourseOrderScope): CourseOrderReads {
  let scope: CourseOrderScope = { sessionKey: initial.sessionKey, context: initial.context };
  // Both only ever grow, across every change of scope, so a number is never met twice.
  let orderReadNumber = 0;
  let listReadNumber = 0;
  let epoch = 0;
  let pins = 0;
  let target: Target | null = null;
  // Tickets are known by identity, so a copied or made-up one opens nothing.
  const issued = new WeakMap<CourseOrderTicket, Issued>();

  const issue = (kind: Issued["kind"], readNumber: number, isAfterConfirm = false) => {
    const ticket: CourseOrderTicket = Object.freeze({ kind, readNumber });
    issued.set(ticket, { kind, epoch, readNumber, pin: target?.pin ?? 0, isAfterConfirm });
    return ticket;
  };
  const view = (): CourseOrderReadView => ({
    ...scope,
    orderReadNumber,
    listReadNumber,
    target:
      target === null
        ? null
        : target.by === "offer"
          ? { offerReference: target.offerReference }
          : { orderReference: target.orderReference },
  });
  /** The record of a ticket of this kind that is still the newest of its scope and target. */
  const current = (ticket: CourseOrderTicket, kind: Issued["kind"]) => {
    const record = issued.get(ticket);
    if (!record || record.kind !== kind || record.epoch !== epoch) return null;
    if (!isText(scope.sessionKey) || !isText(scope.context)) return null;
    return record;
  };

  return {
    view,
    setScope(next) {
      if (next.sessionKey === scope.sessionKey && next.context === scope.context) return view();
      scope = { sessionKey: next.sessionKey, context: next.context };
      epoch += 1;
      orderReadNumber += 1;
      listReadNumber += 1;
      target = null;
      return view();
    },
    beginConfirm(offerReference) {
      if (!isText(offerReference)) return null;
      target = { by: "offer", offerReference, pin: (pins += 1), hasEnded: false };
      orderReadNumber += 1;
      return issue("confirm", orderReadNumber);
    },
    endConfirm(ticket) {
      const record = current(ticket, "confirm");
      if (!record || target?.by !== "offer" || target.pin !== record.pin) return false;
      target.hasEnded = true;
      return true;
    },
    selectOrder(orderReference) {
      if (!isText(orderReference)) return false;
      target = { by: "order", orderReference, pin: (pins += 1) };
      orderReadNumber += 1;
      return true;
    },
    leaveOrder() {
      target = null;
      orderReadNumber += 1;
      listReadNumber += 1;
      return view();
    },
    beginOrderRead() {
      if (target === null) return null;
      orderReadNumber += 1;
      return issue("order", orderReadNumber, target.by === "offer" && target.hasEnded);
    },
    acceptOrderRead(ticket, answer) {
      const record = current(ticket, "order");
      // Only the newest read counts, and only while what it was begun for is still pinned.
      if (!record || record.readNumber !== orderReadNumber) return null;
      if (target === null || target.pin !== record.pin) return null;
      const stamp = { ...scope, readNumber: record.readNumber };
      if (answer?.kind === "order") {
        if (!isText(answer.orderReference)) return null;
        if (target.by === "offer" && answer.offerReference !== target.offerReference) return null;
        if (target.by === "order" && answer.orderReference !== target.orderReference) return null;
        // From here on the order itself is followed; the pin stays, so this ticket's read still
        // stands and any later read is about this order only.
        target = { by: "order", orderReference: answer.orderReference, pin: target.pin };
        return {
          ...stamp,
          kind: "order",
          orderReference: answer.orderReference,
          ...(isText(answer.offerReference) ? { offerReference: answer.offerReference } : {}),
          state: answer.state,
        };
      }
      if (answer?.kind === "none") {
        // Only the server's final word, about the pinned offer, from a read that began after
        // the confirmation call itself had ended.
        if (target.by !== "offer" || answer.isFinal !== true) return null;
        if (answer.offerReference !== target.offerReference || !record.isAfterConfirm) return null;
        target = null;
        return { ...stamp, kind: "none", offerReference: answer.offerReference };
      }
      return null;
    },
    beginListRead() {
      listReadNumber += 1;
      return issue("list", listReadNumber);
    },
    acceptListRead(ticket, answer) {
      const record = current(ticket, "list");
      if (!record || record.readNumber !== listReadNumber) return null;
      const stamp = { ...scope, readNumber: record.readNumber };
      return answer?.kind === "orders"
        ? { ...stamp, kind: "orders", orders: answer.orders }
        : { ...stamp, kind: "failed" };
    },
  };
}
