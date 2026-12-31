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
      prices: [{ market: "EG", term: "month", currency: "EGP", amountMinor: 9000 }],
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
    const order = await transfer("instapay");
    if (typeof order !== "string") throw new Error("Missing package order");
    expect(await command("order", { id: order })).toMatchObject({
      package: "catalogue",
      method: "instapay",
      final_minor: 9000,
      review_status: "awaiting_receipt",
    });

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
