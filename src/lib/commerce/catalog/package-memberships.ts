import { z } from "zod";
import { getLineCopy } from "@/lib/learning-lines";
import type { SupportedLocale } from "@/lib/locale/types";
import { isFamilyPackage, packageDraft, packageText } from "./package-editor";
import { packageTiming } from "./package-calendar";
import type { PublishedOffers } from "./package-display";

const id = z.string().uuid();
const count = z.number().int().nonnegative().safe();
const time = z
  .string()
  .transform((s) => new Date(s))
  .pipe(z.date());
const token = z.string().regex(/^[a-f0-9]{64}$/);
const money = z.enum(["USD", "EGP"]);
export const membershipBalance = z
  .object({
    limit: count,
    used: count,
    reserved: count,
    remaining: count,
    status: z.enum(["paused", "active", "queued"]),
  })
  .strict()
  .refine((x) => x.remaining === Math.max(0, x.limit - x.used - x.reserved));
const period = z.object({
  source_line: id,
  recipient_id: id,
  selected_term: z.null(),
  existing_agreement: z.boolean(),
  package_id: id,
  revision: count,
  scope_key: z.string(),
  cycle: count,
  starts_at: time.nullable(),
  ends_at: time.nullable(),
  as_of: time,
  after_credit: z.boolean(),
  free_delay: z.boolean(),
  paused: z.boolean(),
  permanent: z.boolean(),
  questions: count,
});
const member = z.object({
  ref: token,
  buyer: id,
  source: id,
  beneficiaryId: id,
  packageId: id,
  revision: count,
  term: z.enum(["month", "year", "permanent"]),
  currency: money,
  document: packageDraft,
  path: z.string().nullable(),
  asOf: time,
  activated: z.boolean(),
  dates: z.array(period),
  balance: membershipBalance.nullable(),
  children: z
    .array(z.object({ name: z.string().min(1), balance: membershipBalance.nullable() }))
    .max(3)
    .optional(),
  renewal: z
    .object({
      source_line: id,
      state: z.string(),
      offer: z.object({ amountMinor: count, currency: money, dueAt: z.string() }).nullable(),
    })
    .nullable(),
  stop: token.nullable(),
  accept: token.nullable(),
});
export const membershipCommand = z
  .object({
    ref: token,
    actionKey: token,
    decision: z.enum(["stop", "accept"]),
    requestId: id,
  })
  .strict();
export type MembershipCommand = z.infer<typeof membershipCommand>;

// This is a private projection. The student's command never carries a price,
// a child identifier, a line UUID, a database version or a raw renewal offer.
function present(
  row: z.infer<typeof member>,
  locale: SupportedLocale,
  courses: PublishedOffers["courses"],
) {
  const draft = row.document;
  const name = packageText(draft, locale)?.name ?? draft.name;
  const title = { ref: row.ref, name, path: row.path, term: row.term };
  if (!row.activated) return { ...title, active: false as const };
  const timing = packageTiming(
    row,
    draft,
    row.dates,
    { estimate: false, line: row.source, renewal: row.renewal },
    row.currency,
  );
  const lines = getLineCopy(locale);
  const components = [
    ...draft.lines.map((k) => lines[k]),
    ...draft.courses.map((key) => courses[key]?.[locale]?.trim() || null),
  ];
  const offer = row.renewal?.offer;
  const amount = offer?.amountMinor;
  const due = offer ? Date.parse(offer.dueAt) : NaN;
  const accept =
    row.accept &&
    offer &&
    amount !== undefined &&
    offer.currency === row.currency &&
    due > row.asOf.getTime()
      ? { key: row.accept, currency: row.currency, amountMinor: amount, due }
      : null;
  return {
    ...title,
    active: true as const,
    timing,
    components,
    balance: isFamilyPackage(draft) ? null : row.balance,
    ...(isFamilyPackage(draft) ? { children: row.children ?? [] } : {}),
    videos: draft.rights.videos,
    reviews: draft.rights.reviews,
    stop: row.stop,
    accept,
  };
}
export type Membership = ReturnType<typeof present>;
const previousApproval = z.object({
  ref: token,
  stop: token,
  approvedAt: time.transform((d) => d.getTime()),
});
export type PreviousApproval = z.infer<typeof previousApproval>;
export type MembershipSnapshot = {
  previous?: PreviousApproval[];
  actorUserId: string;
  serverTime: string;
  groups: { name: string; items: Membership[] }[];
};
type Household = readonly { recipient: string; name: string; rows: readonly unknown[] }[];
export function membershipSnapshot(
  actorUserId: string,
  serverTime: string,
  household: Household,
  locale: SupportedLocale,
  courses: PublishedOffers["courses"],
  includeUnactivated = false,
  previous: unknown[] = [],
): MembershipSnapshot {
  const seen = new Set<string>();
  const at = Date.parse(serverTime);
  if (!id.safeParse(actorUserId).success || !Number.isFinite(at))
    throw new Error("ACCOUNT_CHANGED");
  const groups = household
    .map(({ recipient, name, rows }) => {
      const items = rows.flatMap((raw) => {
        const row = member.parse(raw);
        if (
          row.buyer !== actorUserId ||
          row.beneficiaryId !== recipient ||
          seen.has(row.ref) ||
          row.asOf.getTime() !== at ||
          row.dates.some((d) => d.as_of.getTime() !== at)
        )
          throw new Error("ACCOUNT_CHANGED");
        seen.add(row.ref);
        // A price confirmation alone cannot distinguish an open order from an
        // abandoned one. Only the isolated exercise opts into this neutral state.
        if (!row.activated && !includeUnactivated) return [];
        return [present(row, locale, courses)];
      });
      return { name, items };
    })
    .filter((group) => group.items.length > 0);
  return {
    actorUserId,
    serverTime,
    groups,
    previous: previous.map((item) => previousApproval.parse(item)),
  };
}
