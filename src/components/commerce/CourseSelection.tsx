import { useId, useRef, useState } from "react";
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
export type CourseSelectionBeneficiary = { id: string; name: string };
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
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";
const isNamed = (value: unknown): value is { id: string; name: string } =>
  typeof value === "object" &&
  value !== null &&
  isText((value as { id?: unknown }).id) &&
  isText((value as { name?: unknown }).name);
const isUnique = (ids: string[]) => new Set(ids).size === ids.length;
const pairKey = (beneficiaryId: string, itemId: string) => JSON.stringify([beneficiaryId, itemId]);

type Row = {
  beneficiary: CourseSelectionBeneficiary;
  /** In the parent's track order, whatever order the choices arrived in. */
  items: Array<{ id: string; name: string }>;
  draft: string;
};

/**
 * Reads the parent's lists and the current value into one row per beneficiary. Lists with a gap
 * give nothing at all; a choice that no longer fits the lists (a child who left the family, a
 * curriculum no longer offered, a repeated pair) is dropped without a trace.
 */
function readRows(tracks: unknown, beneficiaries: unknown, value: unknown): Row[] | null {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;
  if (!Array.isArray(beneficiaries) || beneficiaries.length === 0) return null;
  if (!beneficiaries.every(isNamed) || !isUnique(beneficiaries.map((b) => b.id))) return null;
  const sound = tracks.every(
    (track) =>
      isNamed(track) &&
      Array.isArray((track as { courses?: unknown }).courses) &&
      (track as CourseSelectionTrack).courses.length > 0 &&
      (track as CourseSelectionTrack).courses.every(isNamed),
  );
  if (!sound) return null;
  const list = tracks as CourseSelectionTrack[];
  const courses = list.flatMap((track) => track.courses);
  if (!isUnique(list.map((t) => t.id)) || !isUnique(courses.map((c) => c.id))) return null;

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

  return (beneficiaries as CourseSelectionBeneficiary[]).map((beneficiary) => {
    const draft = Object.hasOwn(drafts, beneficiary.id) ? drafts[beneficiary.id] : "";
    return {
      beneficiary,
      items: courses.filter((course) => chosen.has(pairKey(beneficiary.id, course.id))),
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

/**
 * Presentation only, controlled by the parent: pick one curriculum or more per beneficiary across
 * the tracks, name a beneficiary's own path, and ask to review the order. It knows no prices,
 * discounts or rights, calls nothing, and offers no way to pay.
 */
export function CourseSelection({
  tracks,
  beneficiaries,
  value,
  onChange,
  onReview,
}: {
  /** Only what the parent allows to be chosen, by name. */
  tracks: readonly CourseSelectionTrack[];
  beneficiaries: readonly CourseSelectionBeneficiary[];
  value: CourseSelectionValue;
  onChange: (value: CourseSelectionValue) => void;
  /** Called once per selection; the same selection is never sent twice from one mount. */
  onReview: (review: CourseSelectionReview) => void;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const sent = useRef<string | null>(null);
  const [shownFor, setShownFor] = useState<string | null>(null);

  const rows = readRows(tracks, beneficiaries, value);
  if (!rows) {
    return (
      <p dir={LOCALE_META[locale].dir} role="status" className="text-start text-sm">
        {text.unavailable}
      </p>
    );
  }

  const review = toReview(rows);
  // The lists are part of it: a changed family or offer asks for a new look even at equal ids.
  const signature = JSON.stringify([
    review,
    rows.map((row) => [row.beneficiary.id, row.beneficiary.name]),
    tracks.map((track) => [track.id, track.name, track.courses.map((c) => [c.id, c.name])]),
  ]);
  const isEmpty = review.choices.length === 0;
  const wasShown = shownFor === signature;

  const change = (beneficiaryId: string, edit: (row: Row) => Row) =>
    onChange(toValue(rows.map((row) => (row.beneficiary.id === beneficiaryId ? edit(row) : row))));
  const toggle = (beneficiaryId: string, course: { id: string; name: string }, on: boolean) =>
    change(beneficiaryId, (row) => {
      const items = row.items.filter((item) => item.id !== course.id);
      return { ...row, items: on ? [...items, course] : items };
    });
  const ask = () => {
    if (isEmpty || sent.current === signature) return;
    sent.current = signature;
    setShownFor(signature);
    onReview(review);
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
            {tracks.map((track, trackIndex) => (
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

            <div className="space-y-2 rounded-xl border bg-muted/30 p-3">
              {row.items.length === 0 ? (
                <p className="text-muted-foreground">{text.none}</p>
              ) : (
                <>
                  <p id={`${key}-chosen`} className="font-semibold">
                    {text.chosen}
                  </p>
                  <ul aria-labelledby={`${key}-chosen`} className="list-disc ps-5">
                    {tracks
                      .flatMap((track) => track.courses)
                      .filter((course) => picked.has(course.id))
                      .map((course) => (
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
                      change(row.beneficiary.id, (current) => ({
                        ...current,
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
          </fieldset>
        );
      })}

      <div className="space-y-2">
        <Button
          type="button"
          className="h-auto min-h-11 w-full whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
          aria-disabled={isEmpty || wasShown}
          aria-describedby={`${id}-state`}
          onClick={ask}
        >
          {text.review}
        </Button>
        <p id={`${id}-state`} role="status" className="text-muted-foreground">
          {isEmpty ? text.needOne : wasShown ? text.shown : ""}
        </p>
      </div>
    </section>
  );
}
