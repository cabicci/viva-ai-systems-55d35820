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
  type PackageChoice,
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

type Snapshot = {
  catalog: unknown;
  pricing: { nowMs: number; policy: PackagePolicy };
  recipients: readonly string[];
};
export type QuoteStore = {
  snapshot(input: PackageChoice[], code: string | null): Promise<Snapshot>;
  dates(choices: PackageChoice[]): Promise<CalendarRow[]>;
  save(id: string, terms: ReturnType<typeof confirmedTerms>, total: number): Promise<number>;
};

// Both the private SQL connection and the server's restricted RPCs use the
// same calculation. Neither path accepts prices or policy from the browser.
export function packageQuotations(
  { buyer, market }: Pick<Session, "buyer" | "market">,
  store: QuoteStore,
) {
  async function snapshot(input: PackageChoice[], code: string | null) {
    const data = await store.snapshot(input, code);
    if (!Number.isSafeInteger(data.pricing.nowMs)) throw new Error("INVALID_CATALOG");
    return {
      catalog: packageCatalogue.parse(data.catalog),
      policy: packagePolicy.parse(data.pricing.policy),
      nowMs: data.pricing.nowMs,
      allowed: [...data.recipients],
    };
  }
  async function calculate(input: unknown, discount?: unknown) {
    const choices = packageChoices.parse(input);
    const deal = requestedDiscount.optional().parse(discount);
    const { catalog, policy, nowMs, allowed } = await snapshot(choices, deal?.code ?? null);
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
    const choicesToPrice = result.groups.flatMap((g) => g.selections.map((s) => s.choice));
    const dates = await store.dates(choicesToPrice);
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
      if (!view.ok || !allocation) return { view, quoteId: null, expiresAtMs: null };
      const quoteId = crypto.randomUUID();
      const expiresAtMs = await store.save(quoteId, allocation, view.totalMinor);
      return { view, quoteId, expiresAtMs };
    },
  };
}

export function quotationsForSession(db: Connection, session: Session) {
  const { buyer, market } = session;
  const allowed = [...new Set(session.recipients)];
  const service = packageQuotations(session, {
    async snapshot(input, code) {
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
      return { ...data, recipients: allowed };
    },
    async dates(choices) {
      const { rows } = await db.query<CalendarRow>(
        "SELECT d.* FROM jsonb_array_elements($3::jsonb) c CROSS JOIN LATERAL billing.package_dates($1,(c->>'beneficiaryId')::uuid,$2,c) d",
        [buyer, market, JSON.stringify(choices)],
      );
      return rows;
    },
    async save(quoteId, allocation, total) {
      const {
        rows: [row],
      } = await db.query<{ expires_at: Date }>(
        "INSERT INTO billing.package_quotes(id,buyer,region,allocation,shown_minor) VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING expires_at",
        [quoteId, buyer, market, JSON.stringify(allocation), total],
      );
      return row.expires_at.getTime();
    },
  });
  // Only the isolated SQL harness can exercise the separate waiver confirmation.
  return {
    ...service,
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
