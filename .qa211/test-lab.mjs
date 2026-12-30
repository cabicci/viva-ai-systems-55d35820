// Node only. All three runs restore independent copies of the same blank seed.
import { createLab } from "./lab.mjs";
import { session } from "./session.mjs";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const plan = { package: "pro", market: "EG", billing_interval: "month", code: "", renewal: false };

export async function testLab(restore) {
  let passed = 0;
  function check(condition, name) {
    if (!condition) throw Error("MONTH_" + name);
    passed++;
  }
  async function denied(fn, expected = "MONTH_TRIAL_UNAVAILABLE") {
    try {
      await fn();
    } catch (error) {
      check(String(error?.message).includes(expected), "UNEXPECTED_REFUSAL");
      return;
    }
    throw Error("MONTH_ACTION_ACCEPTED");
  }

  async function sample(free, visit) {
    const { db, people } = await restore();
    try {
      const lab = await createLab(db, people, free);
      const { rows: [r] } = await db.query(`SELECT
        NOT EXISTS(SELECT FROM billing.commerce_orders) AND
        NOT EXISTS(SELECT FROM billing.commerce_receipts) AND
        NOT EXISTS(SELECT FROM billing.commerce_payments) AND
        NOT EXISTS(SELECT FROM billing.commerce_entitlements) AS empty`);
      check(r.empty, "FRESH_SEED");
      const initial = await lab.state();
      check(!initial.orderId && !initial.pending && !initial.paid && !initial.paidSource &&
        initial.allowed === free && initial.free === free, "BEFORE");
      await visit(lab, db, people);
      await session(db, people).neutral();
      passed++;
    } finally {
      await db.close();
    }
  }

  async function month(lab, db, people, free = false) {
    const quote = await lab.command("quote", plan);
    check(quote.final_minor > 0 && quote.currency === "EGP", "PRICE");
    const data = { ...plan, method: "instapay", key: crypto.randomUUID() };
    const order = await lab.command("create_order", data);
    check(order.user_id === people.user && order.final_minor === quote.final_minor &&
      order.review_status === "awaiting_receipt", "ORDER");
    await denied(() => lab.confirm());
    const receipt = await lab.upload(order.id, png);
    const pending = await lab.state();
    check(pending.orderId === order.id && pending.pending && !pending.paid && !pending.paidSource &&
      pending.allowed === free && !pending.start && !pending.end, "RECEIPT_ONLY");
    await lab.confirm();
    const state = await lab.state();
    check(state.paid && !state.pending && !state.expired && state.allowed &&
      state.free === free && state.paidSource === !free, "ACCESS");
    const { rows: [dates] } = await db.query(`SELECT e.starts_at::text AS first_start,
        e.ends_at::text AS first_end, e.ends_at=e.starts_at+interval '1 month' AS full_month,
        e.starts_at=coalesce(w.ends_at,o.confirmed_at) AS aligned,
        o.created_at<o.confirmed_at AND o.confirmed_at<o.expires_at AS timely,
        w.ends_at-w.starts_at=interval '3 days' AND now()<w.ends_at AS gift,
        e.starts_at AS actual_start,e.ends_at AS actual_end
      FROM billing.commerce_entitlements e JOIN billing.commerce_orders o ON o.id=e.order_id
      LEFT JOIN billing.free_access_windows w ON w.enabled AND 'platform'=ANY(w.targets)
      WHERE e.order_id=$1 AND e.user_id=$2 AND e.revoked_at IS NULL`, [order.id, people.user]);
    check(dates?.full_month && dates.aligned && dates.timely &&
      dates.actual_start.toISOString() === state.start && dates.actual_end.toISOString() === state.end,
      "EXACT_TERM");
    check(free ? dates.gift && state.freeEnd === state.start : state.freeEnd === null, "WINDOW");
    return { order, receipt, data, state, dates };
  }

  await sample(false, async (lab, db, people) => {
    const methods = await lab.command("methods");
    check(methods.length === 1 && methods[0].code === "instapay" && methods[0].enabled, "METHOD");
    for (const change of [{ package: "kids" }, { billing_interval: "year" }, { market: "INTL" },
      { code: "OTHER" }, { renewal: true }, { amount_minor: 1 }]) {
      await denied(() => lab.command("quote", { ...plan, ...change }));
    }
    await denied(() => lab.command("confirm"));
    await denied(() => lab.command("my_mail_preferences", { marketing_opt_out: true }));
    await denied(() => lab.command("create_order", { ...plan, method: "bank", key: crypto.randomUUID() }));
    const { order, receipt, data, dates } = await month(lab, db, people);
    const repeat = await lab.command("create_order", data);
    check(repeat.id === order.id && repeat.reference === order.reference, "REPLAY_ORDER");
    await denied(() => lab.command("create_order", { ...data, key: crypto.randomUUID() }));
    await lab.confirm();
    const listed = await lab.command("my_list");
    check(listed.orders.length === 1 && listed.entitlements.length === 1 &&
      listed.entitlements[0].order_id === order.id, "ONE_GRANT");
    const saved = await lab.command("order", { id: order.id });
    check(saved.review_status === "confirmed" && saved.receipts.length === 1 &&
      saved.receipts[0].id === receipt.id, "ONE_RECEIPT");
    const file = await lab.read(receipt.id);
    check(file.mime === "image/png" && file.base64 === png, "RECEIPT_BYTES");
    const { rows: [stored] } = await db.query(`SELECT digest=encode(sha256(decode($2,'base64')),'hex')
        AND size_bytes=octet_length(decode($2,'base64')) AND order_id=$3 AND user_id=$4 AS matches
      FROM billing.commerce_receipts WHERE id=$1`, [receipt.id, png, order.id, people.user]);
    check(stored.matches, "RECEIPT_DIGEST");
    const { rows: [proof] } = await db.query(`SELECT count(*)=1 AND
        bool_and(p.amount_minor=o.final_minor AND a.amount_minor=o.final_minor
          AND p.currency=o.currency AND p.user_id=o.user_id) AS matched,
        (SELECT count(*)=1 FROM billing.commerce_payments) AS single_payment
      FROM billing.commerce_allocations a JOIN billing.commerce_payments p ON p.id=a.payment_id
      JOIN billing.commerce_orders o ON o.id=a.order_id WHERE o.id=$1`, [order.id]);
    check(proof.matched && proof.single_payment, "ONE_PAYMENT");

    const other = session(db, { ...people, user: people.other });
    const hidden = await other.command("user", "my_list");
    check(!hidden.orders.length && !hidden.entitlements.length, "OTHER_LIST");
    await denied(() => other.command("user", "order", { id: order.id }), "COMMERCE_ORDER_FORBIDDEN");
    await denied(() => other.run("user", "service_role", conn => conn.query(
      "SELECT public.commerce_receipt($1,'read',jsonb_build_object('id',$2::text))",
      [people.other, receipt.id])), "COMMERCE_RECEIPT_FORBIDDEN");
    const access = await other.lessonAccess();
    check(access.decision.allowed === false && !access.sources.some(k => k.startsWith("commerce:")),
      "OTHER_ACCESS");

    await lab.advance();
    const after = await lab.state();
    check(after.paid && after.expired && !after.allowed && !after.paidSource, "EXPIRED");
    const { rows: [shift] } = await db.query(`SELECT ends_at<=now() AND
      ends_at-starts_at=$2::timestamptz-$3::timestamptz AS intact
      FROM billing.commerce_entitlements WHERE order_id=$1`, [order.id, dates.first_end, dates.first_start]);
    check(shift.intact, "DURATION");
    await denied(() => lab.advance());
  });

  // A second genuine monthly order belongs to this check only, never to the page.
  await sample(false, async (lab, db, people) => {
    const { dates, order } = await month(lab, db, people);
    const ctx = session(db, people);
    const next = await ctx.command("user", "create_order", {
      ...plan, renewal: true, key: crypto.randomUUID(), method: "instapay",
    });
    check(next.id !== order.id && next.user_id === people.user && next.final_minor > 0, "RENEWAL");
    await ctx.command("admin", "confirm", {
      key: crypto.randomUUID(), method: next.method, amount_minor: next.final_minor, currency: next.currency,
      received_at: new Date().toISOString(), transaction_reference: crypto.randomUUID(), funds_verified: true,
      allocations: [{ order_id: next.id, amount_minor: next.final_minor }],
    });
    await denied(() => lab.advance());
    const { rows } = await db.query(`SELECT a.starts_at=$3::timestamptz AND a.ends_at=$4::timestamptz AS intact,
        b.starts_at=a.ends_at AND b.ends_at=b.starts_at+interval '1 month' AS contiguous
      FROM billing.commerce_entitlements a JOIN billing.commerce_entitlements b
        ON a.user_id=b.user_id AND a.package=b.package
      WHERE a.order_id=$1 AND b.order_id=$2 AND a.revoked_at IS NULL AND b.revoked_at IS NULL`,
      [order.id, next.id, dates.first_start, dates.first_end]);
    check(rows.length === 1 && rows[0].intact && rows[0].contiguous, "BOTH_MONTHS");
  });

  await sample(true, async (lab, db, people) => {
    const { state } = await month(lab, db, people, true);
    await denied(() => lab.advance());
    const unchanged = await lab.state();
    check(unchanged.start === state.start && unchanged.end === state.end && unchanged.free &&
      !unchanged.paidSource, "DEFERRED");
  });
  return passed;
}
