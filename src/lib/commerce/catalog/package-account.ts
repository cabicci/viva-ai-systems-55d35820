import { z } from "zod";
import { getLineCopy } from "@/lib/learning-lines";
import type { SupportedLocale } from "@/lib/locale/types";
import { getUiString } from "@/lib/locale/ui-strings";
import { accountTiming } from "./package-calendar";
import {
  membershipBalance,
  membershipCommand,
  previousApproval,
  type MembershipSnapshot,
} from "./package-memberships";

// Release the account panel and its server read together, after the database check.
export const PACKAGE_ACCOUNT_ENABLED = true;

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
    state: z.enum([
      "confirmed",
      "needsConsent",
      "stopped",
      "covered",
      "ended",
      "separateDates",
      "disputed",
    ]),
    offer: z.object({ dueAt: text, amountMinor: count, currency }).strict().nullable(),
  })
  .strict();
const token = z.string().regex(/^[a-f0-9]{64}$/);
const title = z
  .string()
  .trim()
  .refine((value) => Array.from(value).length <= 48 && !/\p{Cc}/u.test(value));
export const accountCommand = z.union([
  membershipCommand,
  z
    .object({
      decision: z.literal("rename"),
      ref: token,
      title,
      expectedPath: title.nullable(),
    })
    .strict(),
]);
export type AccountCommand = z.infer<typeof accountCommand>;

export function accountRequest(input: AccountCommand) {
  const { decision, ...fields } = accountCommand.parse(input);
  return { ...fields, action: decision };
}

const card = z
  .object({
    ref: token,
    term: z.enum(["month", "year", "permanent"]),
    currency,
    name: text,
    names: translations,
    path: z
      .string()
      .trim()
      .transform((value) => value || null)
      .nullable(),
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

const controls = z
  .object({
    ref: token,
    rename: z.boolean(),
    accept: token.nullable(),
    stop: token.nullable(),
  })
  .strict();
const managed = z
  .object({
    account: z.unknown(),
    actions: z.array(controls),
    previous: z.array(previousApproval.strict()),
  })
  .strict();

// The grant-free account projection stays separate from action keys. The new
// command returns both in one snapshot so the displayed offer matches its key.
export function managedAccountView(raw: unknown, actorUserId: string, locale: SupportedLocale) {
  const parsed = managed.safeParse(raw);
  if (!parsed.success) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
  const { account: rows, actions, previous } = parsed.data;
  const keys = new Map(actions.map((entry) => [entry.ref, entry]));
  if (keys.size !== actions.length) throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
  const result = accountView(rows, actorUserId, locale, keys);
  const visible = new Set(result.groups.flatMap((g) => g.items.map((item) => item.ref)));
  if (keys.size || previous.some(({ ref }) => visible.has(ref)))
    throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
  return { ...result, previous };
}

export function accountView(
  raw: unknown,
  actorUserId: string,
  locale: SupportedLocale,
  keys?: Map<string, z.infer<typeof controls>>,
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
        const action = keys?.get(item.ref);
        keys?.delete(item.ref);
        const offer = item.renewal?.offer;
        const due = offer ? Date.parse(offer.dueAt) : NaN;
        if (
          (action?.rename && item.term !== "permanent") ||
          (item.term === "permanent" && (action?.stop || action?.accept))
        )
          throw new Error("SUBSCRIPTIONS_UNAVAILABLE");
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
          balance: item.balance,
          ...(item.children ? { children: item.children } : {}),
          ...(action?.rename ? { rename: true } : {}),
          accept:
            action?.accept &&
            offer &&
            offer.currency === item.currency &&
            offer.amountMinor > 0 &&
            due > at.getTime() &&
            (item.renewal?.state === "stopped" || item.renewal?.state === "needsConsent")
              ? {
                  key: action.accept,
                  due,
                  currency: offer.currency,
                  amountMinor: offer.amountMinor,
                }
              : null,
          stop: action?.stop ?? null,
        };
      }),
    })),
  };
}
