// @vitest-environment node
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { openMonth } from "./connected-month-fixture";
import type { Order } from "./contracts";
import { PAID_PURCHASES_PAUSED, PRO_MONTH_INSTAPAY_OPEN } from "./purchase-policy";

it("ships with both the general sale and the first month closed", () => {
  expect(PAID_PURCHASES_PAUSED).toBe(true);
  expect(PRO_MONTH_INSTAPAY_OPEN).toBe(false);
});

it("restricts new paid transfers without losing an existing order or a free grant", async () => {
  const lab = await openMonth(false);
  try {
    const request = (overrides: Record<string, unknown> = {}) => ({
      package: "pro",
      market: "EG",
      billing_interval: "month",
      renewal: false,
      code: "",
      method: "instapay",
      key: randomUUID(),
      ...overrides,
    });
    const create = (data: Record<string, unknown>) => lab.command<Order>("create_order", data);
    const annual = request({ billing_interval: "year" });
    const previous = await create(annual);
    await lab.db.exec(readFileSync("drizzle/proposed/monthly_instapay_only.sql", "utf8"));
    expect(await create(annual)).toMatchObject({
      id: previous.id,
      final_minor: previous.final_minor,
    });
    for (const other of [
      { billing_interval: "year" },
      { package: "pro_plus" },
      { renewal: true },
    ]) {
      await expect(create(request(other))).rejects.toThrow("COMMERCE_MONTHLY_INSTAPAY_ONLY");
    }
    await lab.actor(lab.admin);
    await lab.command("configure_method", {
      code: "bank",
      enabled: true,
      currencies: ["EGP"],
      destination: "Synthetic bank",
      instructions: "Synthetic transfer only",
    });
    await lab.command("create_offer", {
      code: "MONTHFREE",
      campaign: "Isolated grant",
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
    await lab.actor(lab.user);
    await expect(create(request({ method: "bank" }))).rejects.toThrow(
      "COMMERCE_MONTHLY_INSTAPAY_ONLY",
    );
    expect((await lab.command<{ orders: Order[] }>("my_list")).orders.map((o) => o.id)).toEqual([
      previous.id,
    ]);
    await lab.actor(lab.other);
    expect(
      await create(request({ method: "admin", code: "MONTHFREE", phone: "+201012345678" })),
    ).toMatchObject({ review_status: "confirmed", final_minor: 0 });
    await lab.actor(lab.user);
    await lab.db.exec(readFileSync("drizzle/proposed/monthly_instapay_only.rollback.sql", "utf8"));
    expect(await create(request({ billing_interval: "year" }))).toMatchObject({
      review_status: "awaiting_receipt",
    });
    expect(await create(annual)).toMatchObject({ id: previous.id });
  } finally {
    await lab.close();
  }
}, 60000);
