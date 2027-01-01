// @vitest-environment node
import { it, expect, vi } from "vitest";
import { emptyPolicy } from "./package-rates";
import { packagePrice } from "./package-editor";
import { offersForAccount } from "./package-offers.server";
import { buyerCountry } from "./package-market.server";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc } }));
vi.mock("../purchase-policy", () => ({ PACKAGE_PURCHASES_PAUSED: false }));

it.each([
  { country: "EG", region: "EG", currency: "EGP", amount: 29900 },
  { country: "SA", region: "INTL", currency: "USD", amount: 1700 },
] as const)(
  "keeps the buyer's confirmed country for picker, review and saved quote in $region",
  async ({ country, region, currency, amount }) => {
    const buyer = crypto.randomUUID(),
      plan = crypto.randomUUID();
    let saved: string | null = null;
    const now = "2027-01-01T00:00:00Z";
    const methods = ["bank", "instapay", "wallet", "stripe"];
    const draft = {
      name: "Pricing fixture",
      description: "Synthetic monthly access",
      lines: ["ai"],
      courses: [],
      rights: { monthlyQuestions: 0 },
      prices: [packagePrice("EGP", "month", "299"), packagePrice("USD", "month", "17")],
    };
    rpc.mockReset().mockImplementation(async (name: string, params: Record<string, unknown>) => {
      expect(params.principal).toBe(buyer);
      if (name === "package_buyer_country") {
        if (params.selected_country !== null) saved ??= String(params.selected_country);
        return { data: saved, error: null };
      }
      expect(params.region_code).toBe(region);
      switch (name) {
        case "package_quote_snapshot":
          return {
            data: {
              catalog: [{ packageId: plan, revision: 1, draft }],
              recipients: [buyer],
              children: [],
              courses: {},
              methods,
              pricing: { nowMs: Date.parse(now), policy: emptyPolicy },
            },
            error: null,
          };
        case "package_quote_dates":
          return {
            data: [
              {
                source_line: null,
                recipient_id: buyer,
                selected_term: "month",
                existing_agreement: false,
                package_id: plan,
                revision: 1,
                scope_key: "ai",
                cycle: 1,
                starts_at: now,
                ends_at: "2027-02-01T00:00:00Z",
                as_of: now,
                after_credit: false,
                free_delay: false,
                paused: false,
                permanent: false,
                questions: 0,
              },
            ],
            error: null,
          };
        case "package_quote_save":
          expect(params.amount).toBe(amount);
          return {
            data: { quoteId: params.quote_id, expiresAtMs: Date.parse(now) + 900000 },
            error: null,
          };
        default:
          throw new Error("unexpected command");
      }
    });
    expect(await offersForAccount(buyer, buyer)).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(await buyerCountry(buyer, buyer, country)).toBe(country);
    const read = async () => {
      const account = await offersForAccount(buyer, buyer);
      if (!account) throw new Error("missing confirmed country");
      expect(account.buyerCountry).toBe(country);
      return account;
    };
    const choices = [{ packageId: plan, revision: 1, beneficiaryId: buyer, term: "month" }];
    const picker = await (await read()).picker();
    expect(picker.source.market).toBe(region);
    expect(picker.methods).toEqual(region === "EG" ? ["bank", "instapay", "wallet"] : []);
    const ready = vi.fn(async () => true);
    const available = await (await read()).picker(ready);
    expect(available.methods).toEqual([...picker.methods, "stripe"]);
    expect(ready).toHaveBeenCalledTimes(1);
    const offline = await (
      await read()
    ).picker(async () => {
      throw new Error("unavailable");
    });
    expect(offline.methods).toEqual(picker.methods);
    methods.pop();
    expect((await (await read()).picker(ready)).methods).toEqual(picker.methods);
    expect(ready).toHaveBeenCalledTimes(1);
    const reviewed = await (await read()).reviewForPicker(choices);
    expect(reviewed).toMatchObject({ ok: true, currency, totalMinor: amount });
    const prepared = await (await read()).prepare(choices);
    expect(prepared.view).toEqual(reviewed);
    expect(prepared.quoteId).toBeTruthy();
    expect(rpc.mock.calls.filter(([name]) => name === "package_quote_save")).toHaveLength(1);
  },
);
