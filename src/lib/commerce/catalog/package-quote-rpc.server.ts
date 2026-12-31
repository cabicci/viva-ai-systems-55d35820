import { z } from "zod";
import { packageQuotations } from "./package-quotation.server";
import { packagePolicy } from "./package-rates";
import { PAID_PURCHASES_PAUSED } from "../purchase-policy";
import type { DisplayMarket } from "./package-display";

const snapshot = z.object({
  catalog: z.unknown(),
  pricing: z.object({ nowMs: z.number().int().safe(), policy: packagePolicy }),
  recipients: z.array(z.string().uuid()),
});
const date = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .pipe(z.date());
const timeline = z.array(
  z.object({
    source_line: z.null(),
    recipient_id: z.string().uuid(),
    selected_term: z.enum(["month", "year", "permanent"]),
    existing_agreement: z.boolean(),
    package_id: z.string().uuid(),
    revision: z.number().int().positive(),
    scope_key: z.string().min(1),
    cycle: z.number().int().positive(),
    starts_at: date.nullable(),
    ends_at: date.nullable(),
    as_of: date,
    after_credit: z.boolean(),
    free_delay: z.boolean(),
    paused: z.boolean(),
    permanent: z.boolean(),
    questions: z.number().int().nonnegative(),
  }),
);

type QuoteCall = (
  name: "package_quote_snapshot" | "package_quote_dates" | "package_quote_save",
  args: Record<string, unknown>,
) => PromiseLike<{ data: unknown; error: unknown }>;

// Bind the service client and verified account on the server. Neither raw
// snapshot data nor the private discount policy is a browser response.
export function accountQuotations(rpc: QuoteCall, buyer: string, market: DisplayMarket) {
  const identity = { principal: z.string().uuid().parse(buyer), region_code: market };
  const unavailable = () => new Error("PACKAGE_QUOTE_UNAVAILABLE");
  return packageQuotations(
    { buyer, market },
    {
      async snapshot(choices, code) {
        const { data, error } = await rpc("package_quote_snapshot", {
          ...identity,
          choices,
          entered_code: code,
        });
        if (error) throw unavailable();
        const parsed = snapshot.safeParse(data);
        if (!parsed.success || !parsed.data.recipients.includes(buyer)) throw unavailable();
        return parsed.data;
      },
      async dates(choices) {
        const { data, error } = await rpc("package_quote_dates", { ...identity, choices });
        if (error) throw unavailable();
        const parsed = timeline.safeParse(data);
        if (
          !parsed.success ||
          parsed.data.some(
            (row) =>
              !choices.some(
                (c) => c.beneficiaryId === row.recipient_id && c.packageId === row.package_id,
              ),
          )
        )
          throw unavailable();
        return parsed.data;
      },
      async save(id, terms, amount) {
        if (PAID_PURCHASES_PAUSED) throw new Error("PACKAGE_SALES_PAUSED");
        if (amount <= 0) throw unavailable();
        const { data, error } = await rpc("package_quote_save", {
          ...identity,
          quote_id: id,
          terms,
          amount,
        });
        if (error || data !== id) throw unavailable();
      },
    },
  );
}
