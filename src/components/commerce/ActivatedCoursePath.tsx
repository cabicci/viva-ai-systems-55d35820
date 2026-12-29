import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/locale/locale-context";
import { LOCALE_META, type SupportedLocale } from "@/lib/locale/types";

/** The same limit as when the curricula were chosen. */
export const PATH_NAME_MAX_LENGTH = 40;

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
  /** The name the server holds; left out when none was ever saved. */
  savedName?: string;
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
    failed: string;
    needName: string;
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
    failed: "الاسم ما اتحفظش. الاسم الظاهر هو آخر اسم محفوظ، وتقدر تحاول تاني.",
    needName: "اكتب اسم جديد علشان تحفظه.",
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
    failed: "لم يُحفظ الاسم. الاسم الظاهر هو آخر اسم محفوظ، ويمكنك المحاولة مرة أخرى.",
    needName: "اكتب اسمًا جديدًا لتحفظه.",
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
    failed: "الاسم ما انحفظ. الاسم الظاهر هو آخر اسم محفوظ، وتقدر تحاول مرة ثانية.",
    needName: "اكتب اسم جديد عشان تحفظه.",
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
    failed: "The name was not saved. The name shown is the last saved one, and you can try again.",
    needName: "Type a new name to save it.",
  },
};

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.trim() !== "";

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
    savedName: isText(data.savedName)
      ? data.savedName.trim().slice(0, PATH_NAME_MAX_LENGTH)
      : undefined,
    canRename: data.canRename === true,
    courses,
  };
}

type Editing = { draft: string; state: "typing" | "saving" | "failed" };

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
}: {
  /** The session context and beneficiary on screen now; a path read for another is not shown. */
  contextKey: string;
  beneficiaryReference: string;
  path: ActivatedCoursePathData | null | undefined;
  /** Gets the curriculum's temporary reference and nothing else. */
  onOpenCourse: (courseReference: string) => void;
  /**
   * Asked once per press with the path's reference and the trimmed name. Only `{ ok: true }` is a
   * save; anything else, a rejection included, leaves the last saved name in place.
   */
  onSaveName: (pathReference: string, name: string) => Promise<{ ok: boolean }>;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();
  const shown = readPath(path, contextKey, beneficiaryReference);

  const [editing, setEditing] = useState<Editing | null>(null);
  // A name saved here, until the parent hands the path over again with the server's own.
  const [justSaved, setJustSaved] = useState<string | null>(null);
  const [note, setNote] = useState<"saved" | null>(null);

  // Whose path this is and whether it may be seen at all. Any change, or a parent that hands the
  // saved name over anew, starts clean: no draft, no message and no answer of an earlier turn,
  // even when the same beneficiary comes back.
  const identity = shown ? JSON.stringify([contextKey, beneficiaryReference, shown.reference]) : "";
  const [turn, setTurn] = useState({ identity, savedName: shown?.savedName, epoch: 0 });
  if (turn.identity !== identity) {
    setTurn({ identity, savedName: shown?.savedName, epoch: turn.epoch + 1 });
    setEditing(null);
    setJustSaved(null);
    setNote(null);
  } else if (turn.savedName !== shown?.savedName) {
    setTurn({ ...turn, savedName: shown?.savedName });
    setJustSaved(null);
  }
  const epoch = useRef(turn.epoch);
  const busy = useRef(false);
  useEffect(() => {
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

  if (!shown) return null;

  const name = justSaved ?? shown.savedName ?? text.defaultName;
  const draftName = editing?.draft.trim() ?? "";
  const canSave = editing !== null && editing.state !== "saving" && draftName !== "";

  const save = async () => {
    if (!editing || !canSave || busy.current) return;
    if (draftName === (justSaved ?? shown.savedName)) {
      setEditing(null);
      return;
    }
    busy.current = true;
    const asked = epoch.current;
    setNote(null);
    setEditing({ draft: editing.draft, state: "saving" });
    let ok = false;
    try {
      ok = (await onSaveName(shown.reference, draftName))?.ok === true;
    } catch {
      ok = false;
    }
    // Another path is on screen now, or none, or this one after it had gone: the answer belongs
    // to nothing shown.
    if (epoch.current !== asked) return;
    busy.current = false;
    if (ok) {
      setJustSaved(draftName);
      setEditing(null);
      setNote("saved");
    } else {
      setEditing((now) => (now ? { draft: now.draft, state: "failed" } : now));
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
              setEditing({ draft: justSaved ?? shown.savedName ?? "", state: "typing" });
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
            readOnly={editing.state === "saving"}
            value={editing.draft}
            onChange={(e) =>
              setEditing({ draft: e.target.value.slice(0, PATH_NAME_MAX_LENGTH), state: "typing" })
            }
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
          : editing?.state === "failed"
            ? text.failed
            : editing && draftName === ""
              ? text.needName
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
