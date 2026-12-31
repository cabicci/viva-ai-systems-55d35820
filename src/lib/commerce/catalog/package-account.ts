import { z } from "zod";
import { getLineCopy } from "@/lib/learning-lines";
import type { SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { accountTiming } from "./package-calendar";
import { membershipBalance, type MembershipSnapshot } from "./package-memberships";

// Release the account panel and its server read together, after the database check.
export const PACKAGE_ACCOUNT_ENABLED = false;

const text = z.string().trim().min(1);
const instant = z
  .string()
  .transform((value) => new Date(value))
  .pipe(z.date());
const count = z.number().int().nonnegative().safe();
const currency = z.enum(["EGP", "USD"]);
const translations = z
  .object({
    "ar-EG": text.optional(),
    "ar-MSA": text.optional(),
    "ar-Gulf": text.optional(),
    en: text.optional(),
  })
  .strict();
const component = z
  .object({
    line: z.enum(["academic", "technical", "kids", "ai"]).nullable(),
    title: text.nullable(),
    titles: translations,
  })
  .strict();
const date = z
  .object({
    component: count.nullable(),
    cycle: count,
    starts_at: instant.nullable(),
    ends_at: instant.nullable(),
    after_credit: z.boolean(),
    free_delay: z.boolean(),
    paused: z.boolean(),
    permanent: z.boolean(),
    questions: count,
  })
  .strict();
const renewal = z
  .object({
    state: z.enum(["confirmed", "needsConsent", "stopped", "covered", "ended", "separateDates"]),
    offer: z.object({ dueAt: text, amountMinor: count, currency }).strict().nullable(),
  })
  .strict();
const card = z
  .object({
    ref: z.string().regex(/^[a-f0-9]{64}$/),
    term: z.enum(["month", "year", "permanent"]),
    currency,
    name: text,
    names: translations,
    path: text.nullable(),
    components: z.array(component),
    videos: z.boolean(),
    reviews: z.boolean(),
    monthlyQuestions: count,
    balance: membershipBalance.nullable(),
    children: z
      .array(z.object({ name: text, balance: membershipBalance.nullable() }).strict())
      .max(3)
      .nullable(),
    dates: z.array(date).nonempty(),
    renewal: renewal.nullable(),
  })
  .strict();
const account = z
  .object({
    at: instant,
    groups: z.array(z.object({ name: text.nullable(), items: z.array(card).nonempty() }).strict()),
  })
  .strict();

// The session supplies the actor. The database has already removed internal
// identifiers, unpublished terms and action keys before returning these rows.
export function accountView(
  raw: unknown,
  actorUserId: string,
  locale: SupportedLocale,
): MembershipSnapshot {
  const result = account.safeParse(raw);
  if (!result.success || !z.string().uuid().safeParse(actorUserId).success)
    throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
  const { at, groups } = result.data;
  const labels = getLineCopy(locale);
  const seen = new Set<string>();
  return {
    actorUserId,
    serverTime: at.toISOString(),
    groups: groups.map((group) => ({
      name: group.name ?? getUiString(locale, "plans.catalogue.self"),
      items: group.items.map((item) => {
        const family = item.components.length === 1 && item.components[0].line === "kids";
        if (
          seen.has(item.ref) ||
          family !== (item.children !== null) ||
          (family && (group.name !== null || item.balance !== null))
        )
          throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
        seen.add(item.ref);
        return {
          ref: item.ref,
          name: item.names[locale] ?? item.name,
          term: item.term,
          path: item.path,
          active: true as const,
          components: item.components.map((c) =>
            c.line ? labels[c.line] : (c.titles[locale] ?? c.title),
          ),
          timing: accountTiming(
            item.term,
            item.currency,
            item.components.length,
            item.monthlyQuestions,
            at,
            item.dates,
            item.renewal,
          ),
          videos: item.videos,
          reviews: item.reviews,
          balance: item.balance,
          ...(item.children ? { children: item.children } : {}),
          accept: null,
          stop: null,
        };
      }),
    })),
  };
}
