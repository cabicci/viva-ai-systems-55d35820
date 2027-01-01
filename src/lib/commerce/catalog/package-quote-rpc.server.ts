import { z } from "zod";
import { packageQuotations } from "./package-quotation.server";
import { coverageTargets, packageCatalogue } from "./package-selection";
import { currentCoverage, packagePolicy } from "./package-rates";
import { isTransfer, transferCodes } from "../payment-catalog";
import { PACKAGE_PURCHASES_PAUSED } from "../purchase-policy";
import type { DisplayMarket } from "./package-display";

const snapshot = z.object({
  catalog: z.unknown(),
  pricing: z.object({ nowMs: z.number().int().safe(), policy: packagePolicy }),
  recipients: z.array(z.string().uuid()),
});
const pickerData = snapshot.extend({
  catalog: packageCatalogue,
  methods: z.array(z.enum(["stripe", ...transferCodes])),
  children: z.array(
    z.object({
      id: z.string().uuid(),
      name: z.string().trim().min(1),
      assistantAllowed: z.boolean().optional(),
    }),
  ),
  courses: z.record(
    z.string(),
    z.object({
      "ar-EG": z.string().min(1),
      "ar-MSA": z.string().min(1),
      "ar-Gulf": z.string().min(1),
      en: z.string().min(1),
    }),
  ),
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
  class RecipientChanged extends Error {}
  const quotes = packageQuotations(
    { buyer, market },
    {
      async snapshot(choices, code) {
        const { data, error } = await rpc("package_quote_snapshot", {
          ...identity,
          choices,
          entered_code: code,
        });
        if (
          error &&
          typeof error === "object" &&
          "message" in error &&
          error.message === "INVALID_BENEFICIARY"
        )
          throw new RecipientChanged("PACKAGE_QUOTE_UNAVAILABLE");
        if (error) throw unavailable();
        const parsed = snapshot.safeParse(data);
        if (!parsed.success || !parsed.data.recipients.includes(buyer)) throw unavailable();
        return parsed.data;
      },
      async dates(choices) {
        const { data, error } = await rpc("package_quote_dates", { ...identity, choices });
        if (
          error &&
          typeof error === "object" &&
          "message" in error &&
          error.message === "INVALID_BENEFICIARY"
        )
          throw new RecipientChanged("PACKAGE_QUOTE_UNAVAILABLE");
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
        if (PACKAGE_PURCHASES_PAUSED) throw new Error("PACKAGE_SALES_PAUSED");
        if (amount <= 0) throw unavailable();
        const { data, error } = await rpc("package_quote_save", {
          ...identity,
          quote_id: id,
          terms,
          amount,
        });
        const saved = z
          .object({ quoteId: z.literal(id), expiresAtMs: z.number().int().safe().positive() })
          .strict()
          .safeParse(data);
        if (error || !saved.success) throw unavailable();
        return saved.data.expiresAtMs;
      },
    },
  );
  return {
    ...quotes,
    async reviewForPicker(input: unknown, discount?: unknown) {
      try {
        return (await quotes.review(input, discount)).view;
      } catch (error) {
        if (error instanceof RecipientChanged)
          return { ok: false as const, reason: "invalid_beneficiary" as const };
        throw error;
      }
    },
    async picker(cardAvailable?: () => Promise<boolean>) {
      const { data, error } = await rpc("package_quote_snapshot", {
        ...identity,
        choices: [],
        entered_code: null,
      });
      const parsed = pickerData.safeParse(data);
      if (error || !parsed.success) throw unavailable();
      const {
        catalog: rows,
        children,
        recipients: allowed,
        courses,
        pricing: { policy, nowMs },
      } = parsed.data;
      const recipients = [{ id: buyer, name: "" }, ...children];
      if (
        allowed.length !== recipients.length ||
        new Set(recipients.map((p) => p.id)).size !== recipients.length ||
        recipients.some((p) => !allowed.includes(p.id))
      )
        throw unavailable();
      const targets = [...new Set(rows.flatMap((r) => coverageTargets(r.draft)))];
      const coverage = currentCoverage(policy.windows, targets, nowMs);
      const windows = coverage.map((c) => ({
        targets: [c.target],
        startsAtMs: nowMs,
        endsAtMs: c.throughMs,
      }));
      const labels = Object.fromEntries(
        Object.entries(courses).filter(([key]) => targets.includes(key)),
      );
      // Only a change token crosses the boundary for ownership. Do not invalidate on every clock tick.
      const signature = JSON.stringify([
        market,
        rows,
        recipients,
        labels,
        coverage,
        policy.owned,
        policy.familyActive,
      ]);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(signature));
      // A transfer-only market must not depend on Stripe availability.
      const cardReady =
        !PACKAGE_PURCHASES_PAUSED &&
        parsed.data.methods.includes("stripe") &&
        (await cardAvailable?.().catch(() => false));
      const methods = PACKAGE_PURCHASES_PAUSED
        ? []
        : parsed.data.methods.filter((method) =>
            isTransfer(method) ? market === "EG" : method === "stripe" && cardReady,
          );
      return {
        principal: buyer,
        recipients,
        methods,
        source: { rows, market, nowMs, windows, courses: labels },
        snapshot: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(
          "",
        ),
      };
    },
  };
}
