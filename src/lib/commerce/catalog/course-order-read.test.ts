import { describe, expect, it } from "vitest";
import { createCourseOrderReads, type CourseOrderAnswer } from "./course-order-read";

// Invented references; the state is whatever the screen shows and is passed through untouched.
const scope = { sessionKey: "session-a", context: "family-a" };
const state = { marker: "state" };
const orderOf = (orderReference = "order-a", offerReference?: string) =>
  ({ kind: "order", orderReference, offerReference, state }) as CourseOrderAnswer<typeof state>;
const noneOf = (offerReference = "offer-a", isFinal = true) =>
  ({ kind: "none", offerReference, isFinal }) as CourseOrderAnswer<typeof state>;

describe("course order reads", () => {
  describe("confirming an offer", () => {
    it("pins the offer and a higher read number at the press, before the answer", () => {
      const reads = createCourseOrderReads(scope);
      const before = reads.view().orderReadNumber;
      const confirm = reads.beginConfirm("offer-a")!;
      expect(reads.view()).toEqual({
        ...scope,
        orderReadNumber: before + 1,
        listReadNumber: 0,
        target: { offerReference: "offer-a" },
      });
      expect(confirm.readNumber).toBe(before + 1);
      expect(reads.beginConfirm(" ")).toBeNull();
    });

    it("gives the order of the pinned offer to the screen, stamped for it", () => {
      const reads = createCourseOrderReads(scope);
      const confirm = reads.beginConfirm("offer-a")!;
      reads.endConfirm(confirm);
      const read = reads.beginOrderRead()!;
      expect(read.readNumber).toBe(reads.view().orderReadNumber);
      expect(reads.acceptOrderRead(read, orderOf("order-a", "offer-a"))).toEqual({
        ...scope,
        readNumber: read.readNumber,
        kind: "order",
        orderReference: "order-a",
        offerReference: "offer-a",
        state,
      });
      // From now on that order is followed.
      expect(reads.view().target).toEqual({ orderReference: "order-a" });
    });

    it("takes the order of the pinned offer even from a read begun before the call ended", () => {
      const reads = createCourseOrderReads(scope);
      const confirm = reads.beginConfirm("offer-a")!;
      const early = reads.beginOrderRead()!;
      reads.endConfirm(confirm);
      expect(reads.acceptOrderRead(early, orderOf("order-a", "offer-a"))?.kind).toBe("order");
    });

    it.each([
      ["another offer", orderOf("order-a", "offer-b")],
      ["no offer", orderOf("order-a")],
      ["no order reference", orderOf(" ", "offer-a")],
      ["a lost connection", { kind: "failed" } as const],
      ["nothing", undefined as never],
    ])("blocks an answer about %s while the offer is pinned", (_, answer) => {
      const reads = createCourseOrderReads(scope);
      reads.endConfirm(reads.beginConfirm("offer-a")!);
      const read = reads.beginOrderRead()!;
      expect(reads.acceptOrderRead(read, answer)).toBeNull();
      expect(reads.view().target).toEqual({ offerReference: "offer-a" });
    });

    it("takes 'none' only from a read begun after the confirmation call itself ended", () => {
      const reads = createCourseOrderReads(scope);
      const confirm = reads.beginConfirm("offer-a")!;
      const early = reads.beginOrderRead()!;
      // The early read answers after the call ended: it may have missed the record.
      reads.endConfirm(confirm);
      expect(reads.acceptOrderRead(early, noneOf())).toBeNull();
      expect(reads.view().target).toEqual({ offerReference: "offer-a" });

      const late = reads.beginOrderRead()!;
      expect(reads.acceptOrderRead(late, noneOf())).toEqual({
        ...scope,
        readNumber: late.readNumber,
        kind: "none",
        offerReference: "offer-a",
      });
      expect(reads.view().target).toBeNull();
    });

    it.each([
      ["is not final", noneOf("offer-a", false)],
      ["is about another offer", noneOf("offer-b")],
      ["carries no finality", { kind: "none", offerReference: "offer-a" } as never],
    ])("blocks a 'none' that %s", (_, answer) => {
      const reads = createCourseOrderReads(scope);
      reads.endConfirm(reads.beginConfirm("offer-a")!);
      expect(reads.acceptOrderRead(reads.beginOrderRead()!, answer)).toBeNull();
      expect(reads.view().target).toEqual({ offerReference: "offer-a" });
    });

    it("does not let the end of an older confirmation open 'none' for a newer one", () => {
      const reads = createCourseOrderReads(scope);
      const first = reads.beginConfirm("offer-a")!;
      const second = reads.beginConfirm("offer-b")!;
      expect(reads.endConfirm(first)).toBe(false);
      expect(reads.acceptOrderRead(reads.beginOrderRead()!, noneOf("offer-b"))).toBeNull();
      expect(reads.endConfirm(second)).toBe(true);
      expect(reads.acceptOrderRead(reads.beginOrderRead()!, noneOf("offer-b"))?.kind).toBe("none");
    });

    it("blocks a read begun for the offer before, once another offer is being confirmed", () => {
      const reads = createCourseOrderReads(scope);
      reads.endConfirm(reads.beginConfirm("offer-a")!);
      const forFirst = reads.beginOrderRead()!;
      reads.beginConfirm("offer-b");
      expect(reads.acceptOrderRead(forFirst, orderOf("order-a", "offer-a"))).toBeNull();
      expect(reads.acceptOrderRead(forFirst, orderOf("order-b", "offer-b"))).toBeNull();
    });

    it("keeps to the order once it is known: another order of the same family is blocked", () => {
      const reads = createCourseOrderReads(scope);
      reads.endConfirm(reads.beginConfirm("offer-a")!);
      reads.acceptOrderRead(reads.beginOrderRead()!, orderOf("order-a", "offer-a"));
      const next = reads.beginOrderRead()!;
      expect(reads.acceptOrderRead(next, orderOf("order-b", "offer-a"))).toBeNull();
      expect(reads.acceptOrderRead(next, noneOf())).toBeNull();
      expect(reads.acceptOrderRead(next, orderOf("order-a"))?.readNumber).toBe(next.readNumber);
    });
  });

  describe("answers out of order", () => {
    it("blocks the older read at once when a newer one begins, whichever answers first", () => {
      const reads = createCourseOrderReads(scope);
      reads.selectOrder("order-a");
      const older = reads.beginOrderRead()!;
      const newer = reads.beginOrderRead()!;
      expect(newer.readNumber).toBeGreaterThan(older.readNumber);
      // The older one answers first: too old already.
      expect(reads.acceptOrderRead(older, orderOf())).toBeNull();
      expect(reads.acceptOrderRead(newer, orderOf())?.readNumber).toBe(newer.readNumber);
      // And when it answers last.
      expect(reads.acceptOrderRead(older, orderOf())).toBeNull();
    });

    it("does the same for the list", () => {
      const reads = createCourseOrderReads(scope);
      const older = reads.beginListRead();
      const newer = reads.beginListRead();
      expect(reads.acceptListRead(older, { kind: "orders", orders: ["old"] })).toBeNull();
      expect(reads.acceptListRead(newer, { kind: "orders", orders: ["new"] })).toEqual({
        ...scope,
        readNumber: newer.readNumber,
        kind: "orders",
        orders: ["new"],
      });
      expect(reads.acceptListRead(older, { kind: "orders", orders: ["old"] })).toBeNull();
    });

    it("blocks a press of 'confirm' from making an order read still out usable", () => {
      const reads = createCourseOrderReads(scope);
      reads.selectOrder("order-a");
      const out = reads.beginOrderRead()!;
      reads.beginConfirm("offer-a");
      expect(reads.acceptOrderRead(out, orderOf("order-a", "offer-a"))).toBeNull();
    });

    it("opens nothing for a copied, made-up or wrong kind of ticket", () => {
      const reads = createCourseOrderReads(scope);
      reads.selectOrder("order-a");
      const read = reads.beginOrderRead()!;
      const list = reads.beginListRead();
      expect(reads.acceptOrderRead({ ...read }, orderOf())).toBeNull();
      expect(reads.acceptOrderRead(list, orderOf())).toBeNull();
      expect(reads.acceptListRead(read, { kind: "orders", orders: [] })).toBeNull();
      expect(reads.endConfirm(read)).toBe(false);
      const other = createCourseOrderReads(scope);
      other.selectOrder("order-a");
      expect(reads.acceptOrderRead(other.beginOrderRead()!, orderOf())).toBeNull();
    });
  });

  describe("another session or family", () => {
    it.each([
      ["session", { sessionKey: "session-b", context: "family-a" }],
      ["family", { sessionKey: "session-a", context: "family-b" }],
    ])("blocks every read begun before the %s changed, even after it comes back", (_, other) => {
      const reads = createCourseOrderReads(scope);
      const confirm = reads.beginConfirm("offer-a")!;
      reads.endConfirm(confirm);
      const order = reads.beginOrderRead()!;
      const list = reads.beginListRead();
      const before = reads.view();

      const away = reads.setScope(other);
      expect(away.target).toBeNull();
      expect(away.orderReadNumber).toBeGreaterThan(before.orderReadNumber);
      expect(away.listReadNumber).toBeGreaterThan(before.listReadNumber);
      expect(reads.acceptOrderRead(order, orderOf("order-a", "offer-a"))).toBeNull();
      expect(reads.acceptListRead(list, { kind: "orders", orders: [] })).toBeNull();

      const back = reads.setScope(scope);
      expect(back.orderReadNumber).toBeGreaterThan(away.orderReadNumber);
      expect(reads.acceptOrderRead(order, orderOf("order-a", "offer-a"))).toBeNull();
      expect(reads.acceptOrderRead(order, noneOf())).toBeNull();
      expect(reads.acceptListRead(list, { kind: "orders", orders: [] })).toBeNull();
      expect(reads.endConfirm(confirm)).toBe(false);
      // Nothing is read for an offer or an order of before the change.
      expect(reads.beginOrderRead()).toBeNull();
    });

    it("stamps a read with the scope it was begun and accepted in", () => {
      const reads = createCourseOrderReads(scope);
      reads.setScope({ sessionKey: "session-b", context: "family-b" });
      const list = reads.beginListRead();
      expect(reads.acceptListRead(list, { kind: "failed" })).toEqual({
        sessionKey: "session-b",
        context: "family-b",
        readNumber: list.readNumber,
        kind: "failed",
      });
    });

    it("changes nothing when the same scope is set again", () => {
      const reads = createCourseOrderReads(scope);
      reads.selectOrder("order-a");
      const read = reads.beginOrderRead()!;
      const before = reads.view();
      expect(reads.setScope({ ...scope })).toEqual(before);
      expect(reads.acceptOrderRead(read, orderOf())?.kind).toBe("order");
    });

    it("gives nothing to the screen for a scope without a session or a family", () => {
      const reads = createCourseOrderReads({ sessionKey: " ", context: "family-a" });
      reads.selectOrder("order-a");
      expect(reads.acceptOrderRead(reads.beginOrderRead()!, orderOf())).toBeNull();
      expect(
        reads.acceptListRead(reads.beginListRead(), { kind: "orders", orders: [] }),
      ).toBeNull();
    });
  });

  describe("from the list of earlier orders", () => {
    it("reads no order until the learner chooses one, and then only that one", () => {
      const reads = createCourseOrderReads(scope);
      const list = reads.beginListRead();
      reads.acceptListRead(list, { kind: "orders", orders: ["first", "second"] });
      // A list, however short, starts nothing by itself.
      expect(reads.view().target).toBeNull();
      expect(reads.beginOrderRead()).toBeNull();
      expect(reads.selectOrder("")).toBe(false);
      expect(reads.beginOrderRead()).toBeNull();

      expect(reads.selectOrder("order-b")).toBe(true);
      const read = reads.beginOrderRead()!;
      expect(reads.acceptOrderRead(read, orderOf("order-a"))).toBeNull();
      expect(reads.acceptOrderRead(read, noneOf())).toBeNull();
      expect(reads.acceptOrderRead(read, orderOf("order-b"))).toMatchObject({
        kind: "order",
        orderReference: "order-b",
        readNumber: read.readNumber,
      });
    });

    it("blocks the read of the order chosen before, once another is chosen", () => {
      const reads = createCourseOrderReads(scope);
      reads.selectOrder("order-a");
      const forFirst = reads.beginOrderRead()!;
      reads.selectOrder("order-b");
      expect(reads.acceptOrderRead(forFirst, orderOf("order-a"))).toBeNull();
      expect(reads.acceptOrderRead(forFirst, orderOf("order-b"))).toBeNull();
    });

    it("counts the list and the order apart, and raises both on the way back to the list", () => {
      const reads = createCourseOrderReads(scope);
      const list = reads.beginListRead();
      reads.selectOrder("order-a");
      const order = reads.beginOrderRead()!;
      // Reading the order leaves the list's number alone: the list on screen stays as it is.
      expect(reads.view().listReadNumber).toBe(list.readNumber);
      expect(reads.acceptListRead(list, { kind: "orders", orders: [] })?.kind).toBe("orders");

      const back = reads.leaveOrder();
      expect(back.target).toBeNull();
      expect(back.listReadNumber).toBeGreaterThan(list.readNumber);
      expect(back.orderReadNumber).toBeGreaterThan(order.readNumber);
      expect(reads.acceptOrderRead(order, orderOf())).toBeNull();
      expect(reads.acceptListRead(list, { kind: "orders", orders: [] })).toBeNull();
    });

    it("tells a failed list read from an empty list", () => {
      const reads = createCourseOrderReads(scope);
      expect(reads.acceptListRead(reads.beginListRead(), { kind: "failed" })?.kind).toBe("failed");
      expect(reads.acceptListRead(reads.beginListRead(), undefined as never)?.kind).toBe("failed");
      expect(reads.acceptListRead(reads.beginListRead(), { kind: "orders", orders: [] })).toEqual({
        ...scope,
        readNumber: 3,
        kind: "orders",
        orders: [],
      });
    });
  });
});
