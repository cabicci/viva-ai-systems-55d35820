import { z } from "zod";
import type { CalendarRow } from "./package-calendar";
import type { PublishedOffers } from "./package-display";
import { packagePolicy, requestedDiscount, type PackagePolicy } from "./package-rates";
import { packageReview } from "./package-review";
import {
  packageChoices,
  selectPackages,
  confirmedTerms,
  packageCatalogue,
} from "./package-selection";

// Server only. Bind these values from the authorized session on a private
// connection. No client-provided buyer, roster, market, price or clock.
type Session = {
  buyer: string;
  recipients: readonly string[];
  market: PublishedOffers["market"];
};
type Connection = {
  query<T>(sql: string, params: unknown[]): Promise<{ rows: T[] }>;
};

export function quotationsForSession(db: Connection, session: Session) {
  const { buyer, market } = session;
  const allowed = [...new Set(session.recipients)];
  async function snapshot(input: unknown[], code: string | null) {
    const {
      rows: [data],
    } = await db.query<{
      catalog: unknown;
      pricing: { nowMs: number; policy: PackagePolicy };
    }>(
      `SELECT billing.package_catalog($3) AS catalog,
 billing.package_pricing_context($1,$2::uuid[],$3,$4::jsonb,$5) AS pricing`,
      [buyer, allowed, market, JSON.stringify(input), code],
    );
    if (!Number.isSafeInteger(data.pricing.nowMs)) throw new Error("INVALID_CATALOG");
    return {
      catalog: packageCatalogue.parse(data.catalog),
      policy: packagePolicy.parse(data.pricing.policy),
      nowMs: data.pricing.nowMs,
    };
  }
  async function calculate(input: unknown, discount?: unknown) {
    const choices = packageChoices.parse(input);
    const deal = requestedDiscount.optional().parse(discount);
    const { catalog, policy, nowMs } = await snapshot(choices, deal?.code ?? null);
    const result = selectPackages(
      catalog,
      choices,
      {
        person: buyer,
        authorizedBeneficiaries: allowed,
        market,
        currency: market === "EG" ? "EGP" : "USD",
        nowMs,
      },
      policy,
      deal,
    );
    if (!result.ok) return { view: packageReview(result), allocation: null };
    const dates: CalendarRow[] = [];
    for (const group of result.groups) {
      for (const { choice } of group.selections) {
        const rows = await db.query<CalendarRow>(
          "SELECT * FROM billing.package_dates($1,$2,$3,$4::jsonb)",
          [buyer, choice.beneficiaryId, market, JSON.stringify(choice)],
        );
        dates.push(...rows.rows);
      }
    }

    return { view: packageReview(result, dates), allocation: confirmedTerms(result) };
  }
  return {
    async catalogue(courses: PublishedOffers["courses"]): Promise<PublishedOffers> {
      const { catalog, policy, nowMs } = await snapshot([], null);
      return { rows: catalog, market, nowMs, windows: policy.windows, courses };
    },
    async review(input: unknown, discount?: unknown) {
      const { view } = await calculate(input, discount);
      return { view };
    },
    // This is the final, freshly computed offer the buyer must see before confirming.
    async prepare(input: unknown, discount?: unknown) {
      const { view, allocation } = await calculate(input, discount);
      if (!view.ok || !allocation) return { view, quoteId: null };
      const quoteId = crypto.randomUUID();
      await db.query(
        "INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor) VALUES ($1,$2,$3,$4::jsonb,$5)",
        [quoteId, buyer, market, JSON.stringify(allocation), view.totalMinor],
      );
      return { view, quoteId };
    },
    async confirm(input: unknown) {
      const id = z.string().uuid().safeParse(input);
      if (!id.success) {
        throw new Error("QUOTE_UNAVAILABLE");
      }
      const {
        rows: [row],
      } = await db.query<{ total: string }>(
        "SELECT billing.confirm_package_checkout($1,$2,$3,$4::uuid[])::text AS total",
        [id.data, buyer, market, allowed],
      );
      return { selectionId: id.data.toLowerCase(), totalMinor: Number(row.total) };
    },
  };
}
