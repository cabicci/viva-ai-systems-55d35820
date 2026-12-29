import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

/** The server's own limit: UTF-16 units of the trimmed name. */
export const PATH_NAME_MAX_LENGTH = 48;

/** What the server answers to a save; only a full, matching answer counts as saved. */
export type ActivatedCoursePathSaved =
  | {
      ok: true;
      reference: string;
      contextKey: string;
      beneficiaryReference: string;
      revision: number;
      savedName: string | null;
    }
  | { ok: false };

export type ActivatedCoursePathData = {
  /** A neutral, temporary reference of the path; never shown. */
  reference: string;
  /** The session context and the beneficiary this path was read for. */
  contextKey: string;
  beneficiaryReference: string;
  /** The server's word that the path is activated; anything else is not shown at all. */
  status: "active";
  /** The server's word that the current viewer may see it. */
  canView: boolean;
  /** The name the server holds; left out when none is saved. */
  savedName?: string;
  /** The name's version on the server: a whole number from 0, which means never named. */
  revision: number;
  /** Only `true` offers renaming. */
  canRename?: boolean;
  /** At least two different curricula, each with a neutral, temporary reference. */
  courses: readonly { reference: string; name: string }[];
};

const copy: Record<
  SupportedLocale,
  {
    defaultName: string;
    courses: string;
    open: string;
    rename: string;
    nameLabel: string;
    hint: string;
    save: string;
    cancel: string;
    saving: string;
    saved: string;
    unconfirmed: string;
    invalid: string;
    reset: string;
  }
> = {
  "ar-EG": {
    defaultName: "مساري الخاص",
    courses: "مناهج المسار",
    open: "افتح",
    rename: "غيّر الاسم",
    nameLabel: "اسم المسار",
    hint: "الاسم للتمييز بس، ومش بيغيّر أي حاجة في المناهج المتاحة ليك.",
    save: "احفظ الاسم",
    cancel: "إلغاء",
    saving: "بنحفظ الاسم.",
    saved: "الاسم اتحفظ.",
    unconfirmed: "مش متأكدين إن الاسم اتحفظ. حدّث الصفحة عشان تتأكد من الاسم.",
    invalid: "صحّح الاسم: لحد ٤٨ حرف، ومن غير رموز تحكّم مخفية.",
    reset: "لو حفظته فاضي، الاسم هيرجع «مساري الخاص».",
  },
  "ar-MSA": {
    defaultName: "مساري الخاص",
    courses: "مناهج المسار",
    open: "افتح",
    rename: "غيّر الاسم",
    nameLabel: "اسم المسار",
    hint: "الاسم للتمييز فقط، ولا يغيّر شيئًا في المناهج المتاحة لك.",
    save: "احفظ الاسم",
    cancel: "إلغاء",
    saving: "جارٍ حفظ الاسم.",
    saved: "تم حفظ الاسم.",
    unconfirmed: "لم نتأكد من حفظ الاسم. حدّث الصفحة للتأكد من الاسم.",
    invalid: "صحّح الاسم: ٤٨ حرفًا على الأكثر، ودون رموز تحكّم مخفية.",
    reset: "إن حفظته فارغًا، يعود الاسم إلى «مساري الخاص».",
  },
  "ar-Gulf": {
    defaultName: "مساري الخاص",
    courses: "مناهج المسار",
    open: "افتح",
    rename: "غيّر الاسم",
    nameLabel: "اسم المسار",
    hint: "الاسم للتمييز بس، وما يغيّر شي في المناهج المتاحة لك.",
    save: "احفظ الاسم",
    cancel: "إلغاء",
    saving: "نحفظ الاسم.",
    saved: "الاسم انحفظ.",
    unconfirmed: "مو متأكدين إن الاسم انحفظ. حدّث الصفحة عشان تتأكد من الاسم.",
    invalid: "صحّح الاسم: لين ٤٨ حرف، وبدون رموز تحكّم مخفية.",
    reset: "لو حفظته فاضي، الاسم يرجع «مساري الخاص».",
  },
  en: {
    defaultName: "My own path",
    courses: "Curricula in this path",
    open: "Open",
    rename: "Rename",
    nameLabel: "Path name",
    hint: "The name is only a label and changes nothing in the curricula open to you.",
    save: "Save the name",
    cancel: "Cancel",
    saving: "Saving the name.",
    saved: "The name was saved.",
    unconfirmed:
      "We could not confirm that the name was saved. Refresh the page to check the name.",
    invalid: "Fix the name: up to 48 characters, with no hidden control characters.",
    reset: "If you save it empty, the name goes back to “My own path”.",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

const FORBIDDEN = /\p{Cc}|\p{Bidi_Control}/u;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
/** The server's rule for a trimmed name: within the limit, no control or direction marks. */
const isSoundName = (name: string) =>
  name.length <= PATH_NAME_MAX_LENGTH && !FORBIDDEN.test(name) && !LONE_SURROGATE.test(name);

/**
 * The path as it may be shown, or nothing. Every condition has to hold at once: activated, open
 * to this viewer, read for the context and beneficiary on screen now, and made of two different
 * curricula or more. A path with a gap is not shown in part.
 */
function readPath(path: unknown, contextKey: unknown, beneficiaryReference: unknown) {
  if (!isText(contextKey) || !isText(beneficiaryReference)) return null;
  if (typeof path !== "object" || path === null) return null;
  const data = path as Partial<ActivatedCoursePathData>;
  if (data.status !== "active" || data.canView !== true || !isText(data.reference)) return null;
  if (data.contextKey !== contextKey || data.beneficiaryReference !== beneficiaryReference) {
    return null;
  }
  const { revision } = data;
  if (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0) return null;
  if (!Array.isArray(data.courses) || data.courses.length < 2) return null;
  const courses: { reference: string; name: string }[] = [];
  for (const course of data.courses as unknown[]) {
    if (typeof course !== "object" || course === null) return null;
    const { reference, name } = course as { reference?: unknown; name?: unknown };
    if (!isText(reference) || !isText(name)) return null;
    courses.push({ reference, name: name.trim() });
  }
  if (new Set(courses.map((course) => course.reference)).size !== courses.length) return null;
  return {
    reference: data.reference,
    // A stored name that breaks the rule is not shown in part; the default stands in for it.
    savedName:
      isText(data.savedName) && isSoundName(data.savedName.trim())
        ? data.savedName.trim()
        : undefined,
    revision,
    canRename: data.canRename === true,
    courses,
  };
}

type Editing = { draft: string; state: "typing" | "saving" | "unconfirmed" };

/**
 * Presentation only, after activation: one beneficiary's own path in the account, with a way into
 * each curriculum and, where allowed, a new name. It reads nothing itself, stores nothing and
 * takes no payment; the name is a label and gives or takes no right.
 */
export function ActivatedCoursePath({
  contextKey,
  beneficiaryReference,
  path,
  onOpenCourse,
  onSaveName,
  unreadable,
}: {
  /** The session context and beneficiary on screen now; a path read for another is not shown. */
  contextKey: string;
  beneficiaryReference: string;
  path: ActivatedCoursePathData | null | undefined;
  /** Gets the curriculum's temporary reference and nothing else. */
  onOpenCourse: (courseReference: string) => void;
  /**
   * Asked once per press with the path's reference, the version the name was read at, and the
   * trimmed name, or null to go back to the default. It is a save only when the answer is for
   * this very path, context and beneficiary, at the next version, with the name that was asked;
   * anything else, a rejection included, is not known to have failed either: the learner is asked
   * to refresh the page and check the name.
   */
  onSaveName: (
    pathReference: string,
    expectedRevision: number,
    name: string | null,
  ) => Promise<ActivatedCoursePathSaved>;
  /**
   * Optional: shown in place of a path that cannot be shown, whatever the reason. The path is
   * judged here alone; the caller says only what stands in for it. Left out, nothing is shown.
   */
  unreadable?: ReactNode;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const shown = readPath(path, contextKey, beneficiaryReference);

  const [editing, setEditing] = useState<Editing | null>(null);
  // A name saved here, with its version, until the parent hands over that version or a later one.
  const [justSaved, setJustSaved] = useState<{ revision: number; name: string | null } | null>(
    null,
  );
  const [note, setNote] = useState<"saved" | null>(null);

  // Whose path this is, whether it may be seen and renamed, and the version of its name. A change
  // of who or of the permission starts clean. So does a version or name from the server that is
  // not the one saved here: no draft, no message and no answer of an earlier turn.
  const identity = shown
    ? JSON.stringify([contextKey, beneficiaryReference, shown.reference, shown.canRename])
    : "";
  const [turn, setTurn] = useState({
    identity,
    revision: shown?.revision,
    savedName: shown?.savedName,
    epoch: 0,
  });
  if (turn.identity !== identity) {
    setTurn({
      identity,
      revision: shown?.revision,
      savedName: shown?.savedName,
      epoch: turn.epoch + 1,
    });
    setEditing(null);
    setJustSaved(null);
    setNote(null);
  } else if (shown && (turn.revision !== shown.revision || turn.savedName !== shown.savedName)) {
    const data = { revision: shown.revision, savedName: shown.savedName };
    if (justSaved && shown.revision < justSaved.revision) {
      // The parent is still behind what was saved here.
      setTurn({ ...turn, ...data });
    } else if (
      justSaved &&
      shown.revision === justSaved.revision &&
      (shown.savedName ?? null) === justSaved.name
    ) {
      // The parent caught up with the very save made here.
      setTurn({ ...turn, ...data });
      setJustSaved(null);
    } else {
      setTurn({ ...turn, ...data, epoch: turn.epoch + 1 });
      setEditing(null);
      setJustSaved(null);
      setNote(null);
    }
  }
  const epoch = useRef(turn.epoch);
  const busy = useRef(false);
  // In the layout phase, so an answer that lands right after the new screen is committed already
  // finds the new turn and is dropped.
  useLayoutEffect(() => {
    if (epoch.current !== turn.epoch) busy.current = false;
    epoch.current = turn.epoch;
  }, [turn.epoch]);

  const field = useRef<HTMLInputElement>(null);
  const renameButton = useRef<HTMLButtonElement>(null);
  const isEditing = editing !== null;
  const wasEditing = useRef(false);
  useEffect(() => {
    if (isEditing && !wasEditing.current) field.current?.focus();
    if (!isEditing && wasEditing.current) renameButton.current?.focus();
    wasEditing.current = isEditing;
  }, [isEditing]);

  if (!shown) return unreadable ?? null;

  // The newest name known, and the version to save against.
  const local = justSaved && justSaved.revision > shown.revision ? justSaved : null;
  const current = local ? local.name : (shown.savedName ?? null);
  const revision = local ? local.revision : shown.revision;
  const name = current ?? text.defaultName;
  const draftName = editing?.draft.trim() ?? "";
  const invalid = !isSoundName(draftName);
  const canSave = editing !== null && editing.state !== "saving" && !invalid;

  const save = async () => {
    if (!editing || !canSave || busy.current) return;
    // Empty asks for the default name back.
    const wanted = draftName === "" ? null : draftName;
    if (wanted === current) {
      setEditing(null);
      return;
    }
    busy.current = true;
    const asked = epoch.current;
    setNote(null);
    setEditing({ draft: editing.draft, state: "saving" });
    let saved: { revision: number; name: string | null } | null = null;
    try {
      const answer = await onSaveName(shown.reference, revision, wanted);
      if (
        answer?.ok === true &&
        answer.reference === shown.reference &&
        answer.contextKey === contextKey &&
        answer.beneficiaryReference === beneficiaryReference &&
        answer.revision === revision + 1 &&
        answer.savedName === wanted
      ) {
        saved = { revision: answer.revision, name: wanted };
      }
    } catch {
      saved = null;
    }
    // Another path, permission or version is on screen now, or none: the answer belongs to
    // nothing shown.
    if (epoch.current !== asked) return;
    busy.current = false;
    if (saved) {
      setJustSaved(saved);
      setEditing(null);
      setNote("saved");
    } else {
      setEditing((now) => (now ? { draft: now.draft, state: "unconfirmed" } : now));
    }
  };

  return (
    <section
      dir={LOCALE_META[locale].dir}
      aria-labelledby={`${id}-title`}
      className="min-w-0 space-y-3 rounded-xl border p-3 text-start text-sm [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={`${id}-title`} className="min-w-0 flex-1 text-lg font-bold">
          <bdi>{name}</bdi>
        </h2>
        {shown.canRename && !isEditing && (
          <Button
            ref={renameButton}
            type="button"
            variant="outline"
            className="h-auto min-h-11 whitespace-normal"
            onClick={() => {
              setNote(null);
              setEditing({ draft: current ?? "", state: "typing" });
            }}
          >
            {text.rename}
          </Button>
        )}
      </div>

      {shown.canRename && editing && (
        <form
          noValidate
          className="space-y-2 rounded-xl border bg-muted/30 p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Label htmlFor={`${id}-name`}>{text.nameLabel}</Label>
          <Input
            ref={field}
            id={`${id}-name`}
            dir="auto"
            autoComplete="off"
            className="h-11"
            maxLength={PATH_NAME_MAX_LENGTH}
            placeholder={text.defaultName}
            aria-describedby={`${id}-hint`}
            aria-invalid={invalid}
            readOnly={editing.state === "saving"}
            value={editing.draft}
            onChange={(e) => setEditing({ draft: e.target.value, state: "typing" })}
          />
          <p id={`${id}-hint`} className="text-muted-foreground">
            {text.hint}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              className="h-auto min-h-11 flex-1 whitespace-normal aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
              aria-disabled={!canSave}
            >
              {text.save}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-auto min-h-11 flex-1 whitespace-normal"
              disabled={editing.state === "saving"}
              onClick={() => setEditing(null)}
            >
              {text.cancel}
            </Button>
          </div>
        </form>
      )}
      <p id={`${id}-state`} role="status" className="text-muted-foreground">
        {editing?.state === "saving"
          ? text.saving
          : editing?.state === "unconfirmed"
            ? text.unconfirmed
            : editing && invalid
              ? text.invalid
              : editing && draftName === "" && current !== null
                ? text.reset
                : note === "saved"
                  ? text.saved
                  : ""}
      </p>

      <p id={`${id}-courses`} className="font-semibold">
        {text.courses}
      </p>
      <ul aria-labelledby={`${id}-courses`} className="space-y-2">
        {shown.courses.map((course, index) => (
          <li
            key={course.reference}
            className="flex flex-wrap items-center gap-2 rounded-xl border bg-muted/30 p-3"
          >
            <span id={`${id}-c${index}`} className="min-w-0 flex-1 font-medium">
              <bdi>{course.name}</bdi>
            </span>
            <Button
              id={`${id}-o${index}`}
              type="button"
              className="h-auto min-h-11 whitespace-normal"
              aria-labelledby={`${id}-o${index} ${id}-c${index}`}
              onClick={() => onOpenCourse(course.reference)}
            >
              {text.open}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
