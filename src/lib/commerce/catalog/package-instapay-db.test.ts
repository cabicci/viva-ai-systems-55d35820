// @vitest-environment node
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { openMonth } from "../connected-month-fixture";
import type { Order } from "../contracts";

const sql = (name: string) =>
  readFileSync("drizzle/" + name + ".sql", "utf8").replace(/\r\n/g, "\n");

it("allows only catalogue InstaPay starts while preserving retries, waivers and settlement after closing", async () => {
  const lab = await openMonth(false);
  const { db, user, admin, other, command } = lab;
  try {
    for (const migration of [
      "0101_package_editor",
      "0102_package_account",
      "0103_package_public_prices",
      "0104_package_commerce",
      "0105_package_account_manage",
    ]) {
      await db.exec(sql("migrations/" + migration));
    }
    const install = sql("proposed/package_instapay");
    const rollback = sql("proposed/package_instapay.rollback");
    const definitions = async () =>
      (
        await db.query(`SELECT oid,proowner,proacl::text,pg_get_functiondef(oid) AS body
          FROM pg_proc WHERE oid IN (
            'billing.commerce_previous_simple_command(text,jsonb)'::regprocedure,
            'billing.commercial_manual_quote(uuid,jsonb)'::regprocedure,
            'billing.package_accepts_method(billing.commerce_methods,text)'::regprocedure
          ) ORDER BY oid`)
      ).rows;
    const before = await definitions();
    expect(before).toHaveLength(3);

    // Give each retired route a real prior order. Only its exact retry may succeed.
    const plan = { package: "pro", market: "EG", billing_interval: "month" };
    const topup = { kind: "question_topup", wallet_scope: "account" };
    const legacy = { ...plan, method: "instapay", key: randomUUID() };
    const once = { ...topup, method: "instapay", key: randomUUID() };
    const existing = await command<Order>("create_order", legacy);
    const existingOnce = await command<Order>("create_one_time_order", once);
    await db.query(install);

    // Exercise the real RPC privileges. Failed calls must roll back their own work.
    const call = async (role: "service_role" | "authenticated", text: string, args: unknown[]) => {
      await db.exec("SAVEPOINT instapay_rpc");
      try {
        await lab.actor(user, role === "service_role");
        await db.exec("SET LOCAL ROLE " + role);
        const { rows } = await db.query<{ value: unknown }>(text, args);
        await db.exec("RESET ROLE; RELEASE SAVEPOINT instapay_rpc");
        return rows[0].value;
      } catch (error) {
        await db.exec("ROLLBACK TO SAVEPOINT instapay_rpc; RELEASE SAVEPOINT instapay_rpc");
        throw error;
      }
    };
    const denyRollback = async (reason: string) => {
      await db.exec("SAVEPOINT unsafe_revert");
      await expect(db.query(rollback)).rejects.toThrow(reason);
      await db.exec("ROLLBACK TO SAVEPOINT unsafe_revert; RELEASE SAVEPOINT unsafe_revert");
    };
    const methods = (region: string) =>
      call(
        "service_role",
        "SELECT public.package_quote_snapshot($1,$2,'[]',NULL)->'methods' AS value",
        [user, region],
      );
    expect(await methods("EG")).toEqual([]);
    // Only in this disposable fixture, make even competing methods fully configured.
    await db.exec(`UPDATE billing.commerce_methods
        SET enabled=true,destination='Test only',instructions='Test only',currencies=ARRAY['EGP','USD']
        WHERE code IN ('bank','wallet','instapay','stripe');
        UPDATE billing.package_order_control SET enabled=true WHERE singleton`);
    await denyRollback("PACKAGE_CLOSE_SALES_FIRST");
    expect(await methods("EG")).toEqual(["instapay"]);
    expect(await methods("INTL")).toEqual([]);
    await lab.actor(user);
    await expect(command("quote", plan)).rejects.toThrow("LEGACY_SALES_PAUSED");
    await expect(command("one_time_quote", topup)).rejects.toThrow("LEGACY_SALES_PAUSED");
    for (const method of ["instapay", "bank", "wallet"]) {
      await expect(command("create_order", { ...plan, method, key: randomUUID() })).rejects.toThrow(
        "LEGACY_SALES_PAUSED",
      );
      await expect(
        command("create_one_time_order", { ...topup, method, key: randomUUID() }),
      ).rejects.toThrow("LEGACY_SALES_PAUSED");
    }
    expect(await command("create_order", legacy)).toMatchObject({ id: existing.id });
    expect(await command("create_one_time_order", once)).toMatchObject({ id: existingOnce.id });
    await expect(command("create_order", { ...legacy, method: "bank" })).rejects.toThrow(
      "COMMERCE_RETRY_CONFLICT",
    );

    await lab.actor(admin);
    const code = "FREEONLY";
    await command("create_offer", {
      code,
      campaign: "Synthetic waiver",
      package: "pro",
      kind: "complimentary",
      value_minor: 0,
      currency: "EGP",
      duration_days: 1,
      eligibility: "all",
      renewals: false,
      valid_from: new Date(Date.now() - 86400000).toISOString(),
      valid_until: new Date(Date.now() + 86400000).toISOString(),
      max_redemptions: 1,
      per_email_limit: 1,
      enabled: true,
    });
    await lab.actor(other);
    expect(await command("quote", { ...plan, code })).toMatchObject({ final_minor: 0 });
    expect(
      await command("create_order", { ...plan, code, method: "admin", key: randomUUID() }),
    ).toMatchObject({ review_status: "confirmed", final_minor: 0 });

    // Same scheduled edition and price evidence as the native package-order trial.
    const packageId = randomUUID();
    const draft = JSON.stringify({
      name: "Test plan",
      description: "Synthetic purchase",
      lines: ["technical"],
      courses: [],
      rights: { videos: true, reviews: false, monthlyQuestions: 0 },
      prices: [
        { market: "EG", term: "month", currency: "EGP", amountMinor: 9000 },
        { market: "INTL", term: "month", currency: "USD", amountMinor: 1700 },
      ],
    });
    await db.query(
      `INSERT INTO billing.package_editor_events
          (package_id,revision,action,document,effective_at,author_id,request_id) VALUES
          ($1,1,'save',$2::jsonb,NULL,$3,gen_random_uuid()),
          ($1,2,'schedule',$2::jsonb,now()-interval '2 days',$3,gen_random_uuid())`,
      [packageId, draft, admin],
    );
    const terms = JSON.stringify([
      {
        packageId,
        revision: 2,
        term: "month",
        beneficiaryId: user,
        original: 9000,
        bundle: null,
        bundleOff: 0,
        coupon: null,
        couponOff: 0,
        final: 9000,
        renewal: 9000,
        afterCoupon: 9000,
      },
    ]);
    const save = (id: string) =>
      call("service_role", "SELECT public.package_quote_save($1,'EG',$2,$3::jsonb,9000) AS value", [
        user,
        id,
        terms,
      ]);
    const quote = randomUUID(),
      key = randomUUID(),
      pending = randomUUID();
    const transfer = (method: string) =>
      call("authenticated", "SELECT public.package_transfer_order($1,$2,$3) AS value", [
        quote,
        method,
        key,
      ]);
    expect(await save(quote)).toMatchObject({ quoteId: quote });
    expect(await save(pending)).toMatchObject({ quoteId: pending });
    for (const method of ["wallet", "bank", "paymob"]) {
      await expect(transfer(method)).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
    }
    await expect(
      call("authenticated", "SELECT public.package_stripe_order($1,$2) AS value", [quote, key]),
    ).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
    expect((await db.query("SELECT id FROM billing.package_selections")).rows).toEqual([]);
    const revisions = sql("proposed/package_receipt_review");
    const undoRevisions = sql("proposed/package_receipt_review.rollback");
    // Round-trip before any package order exists. Existing transfers and the
    // previous InstaPay install must keep their original command definitions.
    const installed = await definitions();
    await db.query(revisions);
    await db.query(undoRevisions);
    expect(await definitions()).toEqual(installed);
    const order = await transfer("instapay");
    if (typeof order !== "string") throw new Error("Missing package order");
    expect(await command("order", { id: order })).toMatchObject({
      package: "catalogue",
      method: "instapay",
      final_minor: 9000,
      review_status: "awaiting_receipt",
    });

    // The extension upgrades only method eligibility, without touching an open order.
    await db.exec("SAVEPOINT transfer_extension");
    await db.query(revisions);
    const enableConfigured = sql("proposed/package_transfers");
    const restrictAgain = sql("proposed/package_transfers.rollback");
    await db.exec("SAVEPOINT existing_methods");
    await expect(db.query(enableConfigured)).rejects.toThrow("PACKAGE_PAUSE_SECONDARY_TRANSFERS");
    await db.exec("ROLLBACK TO SAVEPOINT existing_methods; RELEASE SAVEPOINT existing_methods");
    await db.exec(
      "UPDATE billing.commerce_methods SET enabled=false WHERE code IN ('bank','wallet')",
    );
    const restricted = await definitions();
    await db.query(enableConfigured);
    expect(await methods("EG")).toEqual(["instapay"]);
    expect(await methods("INTL")).toEqual([]);
    expect(await transfer("instapay")).toBe(order);
    for (const rail of ["bank", "wallet"]) {
      await db.exec("SAVEPOINT transfer_case");
      const id = randomUUID();
      const submit = () =>
        call("authenticated", "SELECT public.package_transfer_order($1,$2,$3) AS value", [
          pending,
          rail,
          id,
        ]);
      await expect(submit()).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
      await db.query(
        "UPDATE billing.commerce_methods SET enabled=true,destination=' ' WHERE code=$1",
        [rail],
      );
      expect(await methods("EG")).toEqual(["instapay"]);
      await expect(submit()).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
      await db.query(
        "UPDATE billing.commerce_methods SET destination='Fixture',instructions=' ' WHERE code=$1",
        [rail],
      );
      await expect(submit()).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
      await db.query("UPDATE billing.commerce_methods SET instructions='Fixture' WHERE code=$1", [
        rail,
      ]);
      expect(await methods("EG")).toEqual(["instapay", rail].sort());
      expect(await methods("INTL")).toEqual([]);
      await expect(
        call("authenticated", "SELECT public.package_stripe_order($1,$2) AS value", [pending, id]),
      ).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
      await expect(
        command("create_order", { ...plan, method: rail, key: randomUUID() }),
      ).rejects.toThrow("LEGACY_SALES_PAUSED");
      const created = await submit();
      expect(await command("order", { id: created })).toMatchObject({
        package: "catalogue",
        method: rail,
        final_minor: 9000,
        review_status: "awaiting_receipt",
        instructions_snapshot: { destination: "Fixture" },
      });
      await db.query("UPDATE billing.commerce_methods SET enabled=false WHERE code=$1", [rail]);
      expect(await submit()).toBe(created);
      await db.query(restrictAgain);
      expect(await definitions()).toEqual(restricted);
      expect(
        await call(
          "authenticated",
          "SELECT public.package_transfer_order($1,$2,$3,NULL) AS value",
          [pending, rail, id],
        ),
      ).toBe(created);
      expect(await transfer("instapay")).toBe(order);
      await db.exec("ROLLBACK TO SAVEPOINT transfer_case; RELEASE SAVEPOINT transfer_case");
    }
    // The future card cutover is separate from 0109. Exercise it only in this transaction.
    const cards = sql("proposed/package_cards_ready");
    const transfersOnly = sql("proposed/package_cards_ready.rollback");
    const transferDefinitions = await definitions();
    const cardRequest = randomUUID();
    const card = () =>
      call("authenticated", "SELECT public.package_stripe_order($1,$2) AS value", [
        pending,
        cardRequest,
      ]);
    await expect(card()).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
    await db.exec("SAVEPOINT not_ready");
    await db.exec("UPDATE billing.commerce_methods SET enabled=false WHERE code='stripe'");
    await expect(db.query(cards)).rejects.toThrow("PACKAGE_CARD_GATE_CHANNEL");
    await db.exec("ROLLBACK TO SAVEPOINT not_ready; RELEASE SAVEPOINT not_ready");
    await db.query(cards);
    expect(await methods("EG")).toEqual(["instapay", "stripe"]);
    expect(await methods("INTL")).toEqual(["stripe"]);
    await db.exec("UPDATE billing.commerce_methods SET enabled=false WHERE code='stripe'");
    expect(await methods("EG")).toEqual(["instapay"]);
    await expect(card()).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
    await db.exec(
      "UPDATE billing.commerce_methods SET enabled=true,currencies=ARRAY['USD'] WHERE code='stripe'",
    );
    expect(await methods("EG")).toEqual(["instapay"]);
    expect(await methods("INTL")).toEqual(["stripe"]);
    await expect(card()).rejects.toThrow("COMMERCE_METHOD_UNAVAILABLE");
    await db.exec(
      "UPDATE billing.commerce_methods SET currencies=ARRAY['EGP','USD'] WHERE code='stripe'",
    );
    await db.exec("SAVEPOINT international_card");
    const international = randomUUID();
    const foreignTerms = [
      { ...JSON.parse(terms)[0], original: 1700, final: 1700, renewal: 1700, afterCoupon: 1700 },
    ];
    await call(
      "service_role",
      "SELECT public.package_quote_save($1,'INTL',$2,$3::jsonb,1700) AS value",
      [user, international, JSON.stringify(foreignTerms)],
    );
    expect(
      await call("authenticated", "SELECT public.package_stripe_order($1,$2) AS value", [
        international,
        randomUUID(),
      ]),
    ).toMatchObject({ currency: "USD", amount: 1700, session: null });
    await db.exec("ROLLBACK TO SAVEPOINT international_card; RELEASE SAVEPOINT international_card");
    const opened = await card();
    expect(opened).toMatchObject({ currency: "EGP", amount: 9000, session: null });
    expect(await card()).toEqual(opened);
    await db.query(transfersOnly);
    expect(await definitions()).toEqual(transferDefinitions);
    expect(await methods("EG")).toEqual(["instapay"]);
    expect(await methods("INTL")).toEqual([]);
    const history = await call(
      "authenticated",
      "SELECT public.package_stripe_order($1,$2,NULL) AS value",
      [pending, cardRequest],
    );
    expect(history).toEqual({ order: (opened as { order: string }).order });
    expect(await transfer("instapay")).toBe(order);
    await db.exec("ROLLBACK TO SAVEPOINT transfer_extension; RELEASE SAVEPOINT transfer_extension");

    await db.exec("UPDATE billing.package_order_control SET enabled=false WHERE singleton");
    await denyRollback("PACKAGE_CLOSE_TRANSFERS_FIRST");
    await expect(save(randomUUID())).rejects.toThrow("PACKAGE_SALES_PAUSED");
    await expect(
      call("authenticated", "SELECT public.package_transfer_order($1,'instapay',$2) AS value", [
        pending,
        randomUUID(),
      ]),
    ).rejects.toThrow("PACKAGE_SALES_PAUSED");
    expect(await transfer("instapay")).toBe(order);
    expect(
      await call(
        "authenticated",
        "SELECT public.package_transfer_order($1,'instapay',$2,NULL) AS value",
        [quote, key],
      ),
    ).toBe(order);

    // Receipt metadata only, no storage upload. A verified settlement can still activate once.
    const receipt = randomUUID();
    expect(await lab.receipt("authorize", { order_id: order })).toMatchObject({ id: order });
    expect(
      await lab.receipt("attach", {
        id: receipt,
        order_id: order,
        storage_path: order + "/" + receipt,
        digest: createHash("sha256").update(receipt).digest("hex"),
        mime: "image/png",
        size_bytes: 1024,
      }),
    ).toMatchObject({ id: receipt });
    expect((await db.query("SELECT source_line FROM billing.package_activations")).rows).toEqual(
      [],
    );
    await lab.actor(admin);
    const funds = {
      key: randomUUID(),
      transaction_reference: randomUUID(),
      method: "instapay",
      currency: "EGP",
      amount_minor: 9000,
      received_at: new Date().toISOString(),
      funds_verified: true,
      allocations: [{ order_id: order, amount_minor: 9000 }],
    };
    // Model an upgrade with a pending transfer. Rewind only this isolated
    // subcase so the original settlement and rollback checks still run.
    await db.exec("SAVEPOINT review_upgrade");
    await db.query(revisions);
    await db.exec("SAVEPOINT refuse_drop");
    await expect(db.query(undoRevisions)).rejects.toThrow("PACKAGE_REVIEW_ORDERS_EXIST");
    await db.exec("ROLLBACK TO SAVEPOINT refuse_drop; RELEASE SAVEPOINT refuse_drop");
    const currentVersion = async () => {
      const result = await command<Order>("order", { id: order });
      expect(result.review_version).toBeTypeOf("number");
      return result.review_version!;
    };
    expect(await currentVersion()).toBe(0);
    const review = { id: order, status: "rejected", reason: "Synthetic review" };
    await expect(command("review", review)).rejects.toThrow("PACKAGE_REVIEW_CHANGED");
    await lab.actor(user);
    const replacement = randomUUID();
    await lab.receipt("attach", {
      id: replacement,
      order_id: order,
      storage_path: order + "/" + replacement,
      digest: createHash("sha256").update(replacement).digest("hex"),
      mime: "image/png",
      size_bytes: 1024,
    });
    expect(await currentVersion()).toBe(1);
    await expect(command("cancel_order", { id: order, review_version: 0 })).rejects.toThrow(
      "PACKAGE_REVIEW_CHANGED",
    );
    await lab.receipt("discard", { id: replacement, order_id: order });
    expect(await currentVersion()).toBe(2);
    await lab.actor(admin);
    const allocations = (amount_minor: number, review_version: number) => [
      { order_id: order, amount_minor, review_version },
    ];
    await expect(command("review", { ...review, review_version: 1 })).rejects.toThrow(
      "PACKAGE_REVIEW_CHANGED",
    );
    await expect(command("confirm", funds)).rejects.toThrow("PACKAGE_REVIEW_CHANGED");
    const partial = { ...funds, allocations: allocations(4000, 2) };
    const part = await command<{ id: string }>("confirm", partial);
    expect(await currentVersion()).toBe(3);
    await expect(command("review", { ...review, review_version: 3 })).rejects.toThrow(
      "PACKAGE_REVIEW_HAS_FUNDS",
    );
    await expect(command("cancel_order", { id: order, review_version: 3 })).rejects.toThrow(
      "COMMERCE_CANCEL_PAID_ORDER",
    );
    expect((await db.query("SELECT selection_id FROM billing.package_activations")).rows).toEqual(
      [],
    );
    expect(
      await command("confirm", { ...partial, allocations: allocations(4000, 3) }),
    ).toMatchObject({ id: part.id });
    await expect(
      command("confirm", { ...partial, allocations: allocations(4001, 3) }),
    ).rejects.toThrow("COMMERCE_RETRY_CONFLICT");
    const rest = { key: randomUUID(), payment_id: part.id, allocations: allocations(2500, 2) };
    await expect(command("allocate", rest)).rejects.toThrow("PACKAGE_REVIEW_CHANGED");
    await command("allocate", { ...rest, allocations: allocations(2500, 3) });
    expect(await currentVersion()).toBe(4);
    expect(await command("allocate", { ...rest, allocations: allocations(2500, 4) })).toMatchObject(
      { ok: true },
    );
    await expect(
      command("allocate", { ...rest, allocations: allocations(2499, 4) }),
    ).rejects.toThrow("COMMERCE_RETRY_CONFLICT");
    // Replaying the first 25 must not consume the last 25. A fresh
    // acknowledged allocation of the same sum must complete the order.
    expect(
      (
        await db.query(
          "SELECT amount_minor::int AS amount FROM billing.commerce_allocations WHERE order_id=$1",
          [order],
        )
      ).rows,
    ).toEqual([{ amount: 6500 }]);
    expect((await db.query("SELECT selection_id FROM billing.package_activations")).rows).toEqual(
      [],
    );
    expect(
      await command("allocate", { ...rest, key: randomUUID(), allocations: allocations(2500, 4) }),
    ).toMatchObject({ ok: true });
    expect(await currentVersion()).toBe(5);
    expect((await db.query("SELECT selection_id FROM billing.package_activations")).rows).toEqual([
      { selection_id: quote },
    ]);
    expect(
      (
        await db.query(
          "SELECT amount_minor::int AS amount FROM billing.commerce_allocations WHERE order_id=$1",
          [order],
        )
      ).rows,
    ).toEqual([{ amount: 9000 }]);
    await db.exec("ROLLBACK TO SAVEPOINT review_upgrade; RELEASE SAVEPOINT review_upgrade");
    const payment = await command<{ id: string }>("confirm", funds);
    expect(await command("confirm", funds)).toMatchObject({ id: payment.id });
    expect((await db.query("SELECT selection_id FROM billing.package_activations")).rows).toEqual([
      { selection_id: quote },
    ]);

    await db.exec(
      "UPDATE billing.commerce_methods SET enabled=false WHERE code IN ('instapay','bank','wallet')",
    );
    await db.query(rollback);
    expect(await definitions()).toEqual(before);
    expect((await db.query("SELECT selection_id FROM billing.package_activations")).rows).toEqual([
      { selection_id: quote },
    ]);
  } finally {
    await lab.close();
  }
}, 90000);
