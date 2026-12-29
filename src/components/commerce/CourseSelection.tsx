import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

export type CourseSelectionTrack = {
  id: string;
  name: string;
  courses: readonly { id: string; name: string }[];
};
export type CourseSelectionBeneficiary = {
  /** A neutral reference for this screen only; never an account number, and never shown. */
  id: string;
  name: string;
  /** The server's word on what this beneficiary may choose; nothing else is offered to them. */
  eligibleItemIds: readonly string[];
};
/** One curriculum for one beneficiary. The pair is the identity; names never are. */
export type CourseChoice = { itemId: string; beneficiaryId: string };
export type CourseSelectionValue = {
  choices: readonly CourseChoice[];
  /** The typed draft of "my own path" per beneficiary id. */
  pathNames?: Readonly<Record<string, string>>;
};
export type CourseSelectionReview = {
  choices: CourseChoice[];
  /** One entry per beneficiary with two curricula or more; `name` is left out when blank. */
  paths: Array<{ beneficiaryId: string; name?: string }>;
};

/** Only `ok: false` is a plain failure that frees the button; no reply or an unclear one is not. */
export type CourseSelectionReviewResult = { ok: boolean };

export const PATH_NAME_MAX_LENGTH = 40;

const copy: Record<
  SupportedLocale,
  {
    title: string;
    note: string;
    chosen: string;
    none: string;
    pathLabel: string;
    pathHint: string;
    defaultName: string;
    review: string;
    needOne: string;
    shown: string;
    unavailable: string;
    noneOffered: string;
    pending: string;
    failed: string;
    unclear: string;
  }
> = {
  "ar-EG": {
    title: "اختار المناهج",
    note: "دي مراجعة لاختيارك بس. مفيش حاجة بتتفعّل من هنا.",
    chosen: "اللي اخترته",
    none: "لسه ما اخترتش أي منهج.",
    pathLabel: "اسم المسار (اختياري)",
    pathHint: "الاسم للتمييز بس، ومش بيغيّر أي حاجة في الطلب.",
    defaultName: "مساري الخاص",
    review: "راجع الطلب",
    needOne: "اختار منهج واحد على الأقل علشان تراجع الطلب.",
    shown: "الاختيار ده اتبعت للمراجعة. غيّره لو عايز تراجع من جديد.",
    unavailable: "مش قادرين نعرض الاختيارات دلوقتي.",
    noneOffered: "مفيش مناهج متاحة للاختيار هنا دلوقتي.",
    pending: "بنبعت اختيارك للمراجعة.",
    failed: "المراجعة ما تمّتش. اختيارك زي ما هو، وتقدر تطلبها تاني.",
    unclear: "ما وصلناش رد واضح على المراجعة. غيّر الاختيار لو عايز تطلبها من جديد.",
  },
  "ar-MSA": {
    title: "اختر المناهج",
    note: "هذه مراجعة لاختيارك فقط. لا يُفعَّل شيء من هنا.",
    chosen: "ما اخترته",
    none: "لم تختر أي منهج بعد.",
    pathLabel: "اسم المسار (اختياري)",
    pathHint: "الاسم للتمييز فقط، ولا يغيّر شيئًا في الطلب.",
    defaultName: "مساري الخاص",
    review: "راجع الطلب",
    needOne: "اختر منهجًا واحدًا على الأقل لتراجع الطلب.",
    shown: "أُرسل هذا الاختيار للمراجعة. غيّره إن أردت المراجعة من جديد.",
    unavailable: "تعذّر عرض الاختيارات الآن.",
    noneOffered: "لا توجد مناهج متاحة للاختيار هنا الآن.",
    pending: "نرسل اختيارك للمراجعة.",
    failed: "لم تتم المراجعة. اختيارك كما هو، ويمكنك طلبها مرة أخرى.",
    unclear: "لم يصلنا رد واضح على المراجعة. غيّر الاختيار إن أردت طلبها من جديد.",
  },
  "ar-Gulf": {
    title: "اختر المناهج",
    note: "هذي مراجعة لاختيارك بس. ما يتفعّل شي من هنا.",
    chosen: "اللي اخترته",
    none: "للحين ما اخترت أي منهج.",
    pathLabel: "اسم المسار (اختياري)",
    pathHint: "الاسم للتمييز بس، وما يغيّر شي في الطلب.",
    defaultName: "مساري الخاص",
    review: "راجع الطلب",
    needOne: "اختر منهج واحد على الأقل عشان تراجع الطلب.",
    shown: "هالاختيار انرسل للمراجعة. غيّره إذا تبي تراجع من جديد.",
    unavailable: "ما نقدر نعرض الاختيارات الحين.",
    noneOffered: "ما فيه مناهج متاحة للاختيار هنا الحين.",
    pending: "نرسل اختيارك للمراجعة.",
    failed: "المراجعة ما تمّت. اختيارك مثل ما هو، وتقدر تطلبها مرة ثانية.",
    unclear: "ما وصلنا رد واضح على المراجعة. غيّر الاختيار إذا تبي تطلبها من جديد.",
  },
  en: {
    title: "Choose curricula",
    note: "This only reviews your choice. Nothing is activated from here.",
    chosen: "Your choice",
    none: "You have not chosen a curriculum yet.",
    pathLabel: "Path name (optional)",
    pathHint: "The name is only a label and changes nothing in the order.",
    defaultName: "My own path",
    review: "Review the order",
    needOne: "Choose at least one curriculum to review the order.",
    shown: "This choice was sent for review. Change it to review again.",
    unavailable: "The choices cannot be shown right now.",
    noneOffered: "No curricula can be chosen here right now.",
    pending: "Sending your choice for review.",
    failed: "The review did not go through. Your choice is unchanged and you can ask again.",
    unclear: "No clear answer came back for the review. Change the choice to ask again.",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isNamed = (value: unknown): value is { id: string; name: string } =>
  typeof value === "object" &&
  value !== null &&
  isText((value as { id?: unknown }).id) &&
  isText((value as { name?: unknown }).name);
const isBeneficiary = (value: unknown): value is CourseSelectionBeneficiary =>
  isNamed(value) &&
  Array.isArray((value as { eligibleItemIds?: unknown }).eligibleItemIds) &&
  (value as CourseSelectionBeneficiary).eligibleItemIds.every(isText);
const isUnique = (ids: string[]) => new Set(ids).size === ids.length;
const pairKey = (beneficiaryId: string, itemId: string) => JSON.stringify([beneficiaryId, itemId]);
/** Who a reference stands for and what they may choose; a change in either makes them new. */
const basisOf = (b: CourseSelectionBeneficiary) => JSON.stringify([b.name, b.eligibleItemIds]);

type Course = { id: string; name: string };
type Row = {
  beneficiary: CourseSelectionBeneficiary;
  /** Only the tracks with something this beneficiary may choose. */
  offer: Array<{ id: string; name: string; courses: Course[] }>;
  /** In the parent's track order, whatever order the choices arrived in. */
  items: Course[];
  draft: string;
};

function readLists(tracks: unknown, beneficiaries: unknown) {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;
  if (!Array.isArray(beneficiaries) || beneficiaries.length === 0) return null;
  if (!beneficiaries.every(isBeneficiary) || !isUnique(beneficiaries.map((b) => b.id))) return null;
  const sound = tracks.every(
    (track) =>
      isNamed(track) &&
      Array.isArray((track as { courses?: unknown }).courses) &&
      (track as CourseSelectionTrack).courses.length > 0 &&
      (track as CourseSelectionTrack).courses.every(isNamed),
  );
  if (!sound) return null;
  const list = tracks as CourseSelectionTrack[];
  if (!isUnique(list.map((t) => t.id))) return null;
  if (!isUnique(list.flatMap((track) => track.courses.map((c) => c.id)))) return null;
  return { tracks: list, family: beneficiaries as CourseSelectionBeneficiary[] };
}

/**
 * Reads the parent's lists and the current value into one row per beneficiary. Lists with a gap
 * give nothing at all. A choice that does not fit the lists (a child who left the family, a
 * curriculum not offered or not allowed to them, a repeated pair) is dropped without a trace, and
 * so is everything held for a reference in `renewed`.
 */
function readRows(
  tracks: unknown,
  beneficiaries: unknown,
  value: unknown,
  renewed: ReadonlySet<string>,
): Row[] | null {
  const lists = readLists(tracks, beneficiaries);
  if (!lists) return null;
  if (typeof value !== "object" || value === null) return null;
  const { choices, pathNames } = value as { choices?: unknown; pathNames?: unknown };
  if (!Array.isArray(choices)) return null;
  const chosen = new Set(
    choices
      .filter((c) => typeof c === "object" && c !== null)
      .filter((c) => isText(c.beneficiaryId) && isText(c.itemId))
      .map((c) => pairKey(c.beneficiaryId, c.itemId)),
  );
  const drafts: Record<string, unknown> =
    typeof pathNames === "object" && pathNames !== null ? (pathNames as never) : {};

  return lists.family.map((beneficiary) => {
    const allowed = new Set(beneficiary.eligibleItemIds);
    const offer = lists.tracks
      .map((track) => ({
        id: track.id,
        name: track.name,
        courses: track.courses.filter((course) => allowed.has(course.id)),
      }))
      .filter((track) => track.courses.length > 0);
    const fresh = renewed.has(beneficiary.id);
    const draft = !fresh && Object.hasOwn(drafts, beneficiary.id) ? drafts[beneficiary.id] : "";
    return {
      beneficiary,
      offer,
      items: fresh
        ? []
        : offer
            .flatMap((track) => track.courses)
            .filter((course) => chosen.has(pairKey(beneficiary.id, course.id))),
      draft: typeof draft === "string" ? draft.slice(0, PATH_NAME_MAX_LENGTH) : "",
    };
  });
}

/** The value as it stands now: only what is shown, and a name only where a path exists. */
function toValue(rows: Row[]): CourseSelectionValue {
  const pathNames: Record<string, string> = {};
  for (const row of rows) {
    if (row.items.length > 1 && row.draft !== "") pathNames[row.beneficiary.id] = row.draft;
  }
  return {
    choices: rows.flatMap((row) =>
      row.items.map((item) => ({ itemId: item.id, beneficiaryId: row.beneficiary.id })),
    ),
    pathNames,
  };
}

function toReview(rows: Row[]): CourseSelectionReview {
  return {
    choices: toValue(rows).choices.map((choice) => ({ ...choice })),
    paths: rows
      .filter((row) => row.items.length > 1)
      .map((row) => {
        const name = row.draft.trim();
        return name === ""
          ? { beneficiaryId: row.beneficiary.id }
          : { beneficiaryId: row.beneficiary.id, name };
      }),
  };
}

type Basis = { key: string; byId: Record<string, string>; renewed: string[] };
type Attempt = { n: number; signature: string; status: "pending" | "sent" | "failed" | "unclear" };

/**
 * Presentation only, controlled by the parent: pick one curriculum or more per beneficiary across
 * the tracks, name a beneficiary's own path, and ask to review the order. It knows no prices,
 * discounts or rights, calls nothing itself, and offers no way to pay.
 */
export function CourseSelection({
  tracks,
  beneficiaries,
  value,
  onChange,
  onReview,
}: {
  /** The whole offer by name; each beneficiary sees only their `eligibleItemIds` of it. */
  tracks: readonly CourseSelectionTrack[];
  beneficiaries: readonly CourseSelectionBeneficiary[];
  value: CourseSelectionValue;
  /** Also called once, unasked, when a changed family or eligibility leaves old data behind. */
  onChange: (value: CourseSelectionValue) => void;
  /**
   * One request at a time per selection. `{ ok: true }` settles it; `{ ok: false }` lets the
   * learner ask again, by hand; anything else leaves it closed until the selection changes.
   */
  onReview: (review: CourseSelectionReview) => Promise<CourseSelectionReviewResult>;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const latest = useRef(0);
  const cleaned = useRef<Basis | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);

  // A reference whose name or eligibility changed, or that came (back) into the family, stands
  // for someone new: what the value still holds under it is neither shown nor sent, even when
  // the same ids return, until the parent has taken the cleaned value.
  const lists = readLists(tracks, beneficiaries);
  const family = lists?.family ?? [];
  const byId = Object.fromEntries(family.map((b) => [b.id, basisOf(b)]));
  const basisKey = JSON.stringify(byId);
  const [basis, setBasis] = useState<Basis>({ key: basisKey, byId, renewed: [] });
  const held = (ref: string) =>
    Array.isArray(value?.choices) &&
    (value.choices.some((c) => c?.beneficiaryId === ref) ||
      (typeof value.pathNames === "object" &&
        value.pathNames !== null &&
        Object.hasOwn(value.pathNames, ref)));
  let current = basis;
  if (basis.key !== basisKey) {
    const changed = Object.keys(byId).filter((ref) => basis.byId[ref] !== byId[ref]);
    current = { key: basisKey, byId, renewed: [...new Set([...basis.renewed, ...changed])] };
    setBasis(current);
  } else if (basis.renewed.length > 0 && !basis.renewed.some(held)) {
    current = { ...basis, renewed: [] };
    setBasis(current);
  }
  // Any change of the lists outdates an answer still on its way, even if they change back.
  const listsKey = JSON.stringify([basisKey, lists?.tracks ?? null]);
  useEffect(() => {
    latest.current += 1;
  }, [listsKey]);
  const renewed = new Set(current.renewed.filter((ref) => Object.hasOwn(byId, ref)));

  const rows = readRows(tracks, beneficiaries, value, renewed);
  const stale = rows !== null && current.renewed.some(held);
  useEffect(() => {
    if (!stale || !rows || cleaned.current === current) return;
    cleaned.current = current;
    latest.current += 1;
    onChange(toValue(rows));
  });

  if (!rows) {
    return (
      <p dir={LOCALE_META[locale].dir} role="status" className="text-start text-sm">
        {text.unavailable}
      </p>
    );
  }

  const review = toReview(rows);
  // The lists are part of it: a changed family or offer asks for a new look even at equal ids.
  const signature = JSON.stringify([review, basisKey, rows.map((row) => row.offer)]);
  const isEmpty = review.choices.length === 0;
  const status = attempt?.signature === signature ? attempt.status : null;
  const isClosed = status === "pending" || status === "sent" || status === "unclear";

  const change = (beneficiaryId: string, edit: (row: Row) => Row) => {
    latest.current += 1;
    onChange(toValue(rows.map((row) => (row.beneficiary.id === beneficiaryId ? edit(row) : row))));
  };
  const toggle = (beneficiaryId: string, course: Course, on: boolean) =>
    change(beneficiaryId, (row) => {
      const items = row.items.filter((item) => item.id !== course.id);
      return { ...row, items: on ? [...items, course] : items };
    });
  const ask = () => {
    if (isEmpty || isClosed) return;
    const n = (latest.current += 1);
    setAttempt({ n, signature, status: "pending" });
    // An answer counts only while nothing has been chosen, typed, cleaned or asked since.
    const settle = (next: Attempt["status"]) => {
      if (latest.current === n) setAttempt({ n, signature, status: next });
      else setAttempt((now) => (now?.n === n ? null : now));
    };
    let reply: unknown;
    try {
      reply = onReview(review);
    } catch {
      settle("unclear");
      return;
    }
    Promise.resolve(reply).then(
      (result) => {
        const ok = (result as { ok?: unknown } | null | undefined)?.ok;
        settle(ok === true ? "sent" : ok === false ? "failed" : "unclear");
      },
      () => settle("unclear"),
    );
  };

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-4 text-start text-sm [overflow-wrap:anywhere]"
    >
      <h2 id={`${id}-title`} className="text-lg font-bold">
        {text.title}
      </h2>
      <p className="text-muted-foreground">{text.note}</p>

      {rows.map((row, index) => {
        const key = `${id}-b${index}`;
        const picked = new Set(row.items.map((item) => item.id));
        return (
          <fieldset key={row.beneficiary.id} className="min-w-0 space-y-3 rounded-xl border p-3">
            <legend className="max-w-full px-1 text-base font-bold">
              <bdi>{row.beneficiary.name.trim()}</bdi>
            </legend>
            {row.offer.length === 0 && <p className="text-muted-foreground">{text.noneOffered}</p>}
            {row.offer.map((track, trackIndex) => (
              <div
                key={track.id}
                role="group"
                aria-labelledby={`${key}-t${trackIndex}`}
                className="space-y-2"
              >
                <p id={`${key}-t${trackIndex}`} className="font-semibold">
                  <bdi>{track.name.trim()}</bdi>
                </p>
                {track.courses.map((course) => (
                  <label
                    key={course.id}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border bg-muted/30 p-3 has-checked:border-primary has-checked:bg-primary/10"
                  >
                    <input
                      type="checkbox"
                      className="size-5 shrink-0 accent-primary"
                      checked={picked.has(course.id)}
                      onChange={(e) => toggle(row.beneficiary.id, course, e.target.checked)}
                    />
                    <span className="min-w-0 flex-1 font-medium">
                      <bdi>{course.name.trim()}</bdi>
                    </span>
                  </label>
                ))}
              </div>
            ))}

            {row.offer.length > 0 && (
              <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
                {row.items.length === 0 ? (
                  <p className="text-muted-foreground">{text.none}</p>
                ) : (
                  <>
                    <p id={`${key}-chosen`} className="font-semibold">
                      {text.chosen}
                    </p>
                    <ul aria-labelledby={`${key}-chosen`} className="list-disc ps-5">
                      {row.items.map((course) => (
                        <li key={course.id}>
                          <bdi>{course.name.trim()}</bdi>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {row.items.length > 1 && (
                  <div className="space-y-2">
                    <Label htmlFor={`${key}-name`}>{text.pathLabel}</Label>
                    <Input
                      id={`${key}-name`}
                      dir="auto"
                      autoComplete="off"
                      className="h-11"
                      maxLength={PATH_NAME_MAX_LENGTH}
                      placeholder={text.defaultName}
                      aria-describedby={`${key}-hint`}
                      value={row.draft}
                      onChange={(e) =>
                        change(row.beneficiary.id, (now) => ({
                          ...now,
                          draft: e.target.value.slice(0, PATH_NAME_MAX_LENGTH),
                        }))
                      }
                    />
                    <p id={`${key}-hint`} className="text-muted-foreground">
                      {text.pathHint}
                    </p>
                  </div>
                )}
              </div>
            )}
          </fieldset>
        );
      })}

      <div className="space-y-2">
        <Button
          type="button"
          className="h-auto min-h-11 w-full whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={isEmpty || isClosed}
          aria-describedby={`${id}-state`}
          onClick={ask}
        >
          {text.review}
        </Button>
        <p id={`${id}-state`} role="status" className="text-muted-foreground">
          {isEmpty
            ? text.needOne
            : status === "pending"
              ? text.pending
              : status === "sent"
                ? text.shown
                : status === "failed"
                  ? text.failed
                  : status === "unclear"
                    ? text.unclear
                    : ""}
        </p>
      </div>
    </section>
  );
}
