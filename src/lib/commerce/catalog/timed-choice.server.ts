/**
 * Matches what a buyer says they chose against what the server's own session allows right now.
 *
 * The choice comes from the browser and is not trusted: it only points at rows of `allowed`, and
 * nothing of it reaches the result. The result names the server's own references, in the buyer's
 * order, for the pricing service to take from there. No amount, no right and nothing saved here.
 */

export type TimedPeriod = "month" | "year";

/** One thing this session may order now, as the server listed it. */
export type TimedAllowed =
  | {
      view: "tracks";
      period: TimedPeriod;
      id: string;
      /** Left out only on the buyer's own row. */
      beneficiaryId?: string;
      itemRef: string;
      learnerRef: string;
    }
  | { view: "assistant"; optionId: string; walletId: string; itemRef: string; learnerRef: string };

/** The shape a sound choice has; whatever arrives is checked against it, never assumed. */
export type TimedChoice =
  | {
      view: "tracks";
      period: TimedPeriod;
      tracks: readonly { id: string; beneficiaryId?: string }[];
    }
  | { view: "assistant"; optionId: string; walletId: string };

export type TimedChoiceItem = { itemId: string; beneficiaryId: string };

type Fields = Record<string, unknown>;

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isPeriod = (value: unknown): value is TimedPeriod => value === "month" || value === "year";

/** A plain object's own fields, or null when it is anything else or carries a field not named. */
function fieldsOf(value: unknown, names: readonly string[]): Fields | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return null;
  const fields: Fields = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string" || !names.includes(key)) return null;
    fields[key] = (value as Fields)[key];
  }
  return fields;
}

/** Absent means the buyer's own row; a present one must be a real text. */
function beneficiaryOf(fields: Fields): string | null | undefined {
  if (!("beneficiaryId" in fields) || fields.beneficiaryId === undefined) return null;
  return isText(fields.beneficiaryId) ? fields.beneficiaryId : undefined;
}

type Row = { key: string; item: TimedChoiceItem };

/** Every allowed row with the key a choice must hit, or null when the list itself is unsound. */
function rowsOf(allowed: unknown): Row[] | null {
  if (!Array.isArray(allowed)) return null;
  const rows: Row[] = [];
  for (const entry of allowed as unknown[]) {
    const row = fieldsOf(entry, [
      "view",
      "period",
      "id",
      "beneficiaryId",
      "optionId",
      "walletId",
      "itemRef",
      "learnerRef",
    ]);
    if (!row || !isText(row.itemRef) || !isText(row.learnerRef)) return null;
    let key: string;
    if (row.view === "tracks") {
      const beneficiaryId = beneficiaryOf(row);
      if (!isPeriod(row.period) || !isText(row.id) || beneficiaryId === undefined) return null;
      if ("optionId" in row || "walletId" in row) return null;
      key = JSON.stringify(["tracks", row.period, row.id, beneficiaryId]);
    } else if (row.view === "assistant") {
      if (!isText(row.optionId) || !isText(row.walletId)) return null;
      if ("period" in row || "id" in row || "beneficiaryId" in row) return null;
      key = JSON.stringify(["assistant", row.optionId, row.walletId]);
    } else {
      return null;
    }
    rows.push({ key, item: { itemId: row.itemRef, beneficiaryId: row.learnerRef } });
  }
  return rows;
}

/** The keys the choice points at, in its own order, or null when it is not a sound choice. */
function keysOf(choice: unknown): string[] | null {
  const view = fieldsOf(choice, ["view", "period", "tracks", "optionId", "walletId"]);
  if (!view) return null;
  if (view.view === "assistant") {
    if ("period" in view || "tracks" in view) return null;
    if (!isText(view.optionId) || !isText(view.walletId)) return null;
    return [JSON.stringify(["assistant", view.optionId, view.walletId])];
  }
  // Courses have their own path; anything else is unknown.
  if (view.view !== "tracks" || "optionId" in view || "walletId" in view) return null;
  if (!isPeriod(view.period) || !Array.isArray(view.tracks) || view.tracks.length === 0) {
    return null;
  }
  const keys: string[] = [];
  for (const entry of view.tracks as unknown[]) {
    const track = fieldsOf(entry, ["id", "beneficiaryId"]);
    if (!track || !isText(track.id)) return null;
    const beneficiaryId = beneficiaryOf(track);
    if (beneficiaryId === undefined) return null;
    keys.push(JSON.stringify(["tracks", view.period, track.id, beneficiaryId]));
  }
  return keys;
}

/**
 * The server's references for a choice, in the choice's order, or null.
 *
 * Null unless every entry hits exactly one allowed row, no entry is repeated, and no two entries
 * end at the same item for the same learner, whatever names they were chosen by.
 */
export function resolveTimedChoice(allowed: unknown, choice: unknown): TimedChoiceItem[] | null {
  try {
    const rows = rowsOf(allowed);
    const keys = keysOf(choice);
    if (!rows || !keys || keys.length > rows.length) return null;
    const seen = new Set<string>();
    const items: TimedChoiceItem[] = [];
    for (const key of keys) {
      const hits = rows.filter((row) => row.key === key);
      if (hits.length !== 1) return null;
      const { item } = hits[0];
      const pair = JSON.stringify([item.itemId, item.beneficiaryId]);
      if (seen.has(pair)) return null;
      seen.add(pair);
      items.push({ itemId: item.itemId, beneficiaryId: item.beneficiaryId });
    }
    return items;
  } catch {
    // A value that throws when read is not a choice.
    return null;
  }
}
