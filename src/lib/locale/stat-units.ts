import type { UiStringKey } from "./ui-strings";

type StatUnitForm = "one" | "two" | "few" | "other";

/** Keys and placeholder per unit. "one" keeps today's style: minutes have no One key. */
const STAT_UNIT_KEYS = {
  day: {
    field: "{count}",
    one: "account.stats.daysUnitOne",
    two: "account.stats.daysUnitTwo",
    few: "account.stats.daysUnitFew",
    other: "account.stats.daysUnit",
  },
  minute: {
    field: "{minutes}",
    one: "account.stats.durationMinutes",
    two: "account.stats.durationMinutesTwo",
    few: "account.stats.durationMinutesFew",
    other: "account.stats.durationMinutes",
  },
  event: {
    field: "{count}",
    one: "analytics.eventCountOne",
    two: "analytics.eventCountTwo",
    few: "analytics.eventCountFew",
    other: "analytics.eventCount",
  },
} as const satisfies Record<
  "day" | "minute" | "event",
  { field: string } & Record<StatUnitForm, UiStringKey>
>;

/** One: exactly 1. Two: exactly 2 (not 102). Few: non-negative integers whose remainder by 100 is 3..10. */
function statUnitForm(count: number): StatUnitForm {
  if (count === 1) return "one";
  if (count === 2) return "two";
  if (Number.isInteger(count) && count >= 0) {
    const rest = count % 100;
    if (rest >= 3 && rest <= 10) return "few";
  }
  return "other";
}

/** Text for a counted stat unit. The caller rounds; the count is inserted as String(count), as before. */
export function formatStatUnit(
  unit: "day" | "minute" | "event",
  count: number,
  t: (key: UiStringKey) => string,
): string {
  const keys = STAT_UNIT_KEYS[unit];
  return t(keys[statUnitForm(count)]).replace(keys.field, String(count));
}
