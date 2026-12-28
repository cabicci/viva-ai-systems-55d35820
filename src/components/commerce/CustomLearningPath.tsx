import { useId } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLocale } from "@/lib/locale/locale-context";
import type { SupportedLocale } from "@/lib/locale/types";

export type LearningPathCourse = {
  id: string;
  name: string;
  /** Name of the path the course belongs to; courses are grouped by it. */
  path: string;
  /** Ready to show; never read, compared or added up here. */
  priceText: string;
  status: "free" | "owned" | "available";
};

const copy: Record<
  SupportedLocale,
  {
    title: string;
    free: string;
    owned: string;
    none: string;
    single: string;
    group: string;
    defaultName: string;
    nameLabel: string;
  }
> = {
  "ar-EG": {
    title: "اختار مناهجك",
    free: "مجاني",
    owned: "عندك بالفعل",
    none: "لسه ما اخترتش أي منهج.",
    single: "شراء منفرد: منهج واحد.",
    group: "مسار مستقل. عدد المناهج: {count}.",
    defaultName: "مساري الخاص",
    nameLabel: "اسم مسارك",
  },
  "ar-MSA": {
    title: "اختر مناهجك",
    free: "مجاني",
    owned: "لديك بالفعل",
    none: "لم تختر أي منهج بعد.",
    single: "شراء منفرد: منهج واحد.",
    group: "مسار مستقل. عدد المناهج: {count}.",
    defaultName: "مساري الخاص",
    nameLabel: "اسم مسارك",
  },
  "ar-Gulf": {
    title: "اختر مناهجك",
    free: "مجاني",
    owned: "عندك من قبل",
    none: "للحين ما اخترت أي منهج.",
    single: "شراء منفرد: منهج واحد.",
    group: "مسار مستقل. عدد المناهج: {count}.",
    defaultName: "مساري الخاص",
    nameLabel: "اسم مسارك",
  },
  en: {
    title: "Choose your courses",
    free: "Free",
    owned: "Already yours",
    none: "You have not chosen a course yet.",
    single: "Single purchase: one course.",
    group: "Your own path. Number of courses: {count}.",
    defaultName: "My own path",
    nameLabel: "Name your path",
  },
};

/**
 * Presentation only, controlled by the parent. It reports the chosen ids and the typed name;
 * prices, discounts, rights and the summary texts all come ready from the server.
 */
export function CustomLearningPath({
  courses,
  selectedIds,
  pathName,
  summary,
  onSelectedIdsChange,
  onPathNameChange,
}: {
  courses: readonly LearningPathCourse[];
  selectedIds: readonly string[];
  /** The learner's draft. The parent keeps it while the field is hidden; blank means the default. */
  pathName: string;
  /** Lines for the current selection; leave empty while they are being fetched again. */
  summary: readonly string[];
  onSelectedIdsChange: (ids: string[]) => void;
  onPathNameChange: (name: string) => void;
}) {
  const { locale } = useLocale();
  const text = copy[locale];
  const id = useId();

  const chosen = new Set(selectedIds);
  // Free and owned courses never reach the purchase, even if the parent still lists them.
  const selected = courses.filter((c) => c.status === "available" && chosen.has(c.id));
  const paths = [...new Set(courses.map((c) => c.path))];
  const isGroup = selected.length > 1;

  const toggle = (courseId: string, checked: boolean) => {
    const ids = selected.map((c) => c.id).filter((other) => other !== courseId);
    onSelectedIdsChange(checked ? [...ids, courseId] : ids);
  };

  return (
    <section aria-labelledby={`${id}-title`} className="space-y-4 text-start">
      <h2 id={`${id}-title`} className="text-lg font-bold">
        {text.title}
      </h2>
      {paths.map((path) => (
        <fieldset key={path} className="min-w-0 space-y-2">
          <legend className="mb-2 max-w-full break-words text-sm font-semibold">
            <bdi>{path}</bdi>
          </legend>
          {courses
            .filter((c) => c.path === path)
            .map((c) =>
              c.status === "available" ? (
                <label
                  key={c.id}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border bg-muted/30 p-3 text-sm has-checked:border-primary has-checked:bg-primary/10"
                >
                  <input
                    type="checkbox"
                    className="size-5 shrink-0 accent-primary"
                    checked={chosen.has(c.id)}
                    onChange={(e) => toggle(c.id, e.target.checked)}
                  />
                  <span className="min-w-0 flex-1 break-words font-medium">
                    <bdi>{c.name}</bdi>
                  </span>{" "}
                  <span className="max-w-[45%] break-words text-muted-foreground">
                    <bdi>{c.priceText}</bdi>
                  </span>
                </label>
              ) : (
                <p
                  key={c.id}
                  className="flex min-h-11 items-center gap-3 rounded-xl border border-dashed p-3 text-sm text-muted-foreground"
                >
                  <span className="min-w-0 flex-1 break-words">
                    <bdi>{c.name}</bdi>
                  </span>{" "}
                  <span className="max-w-[45%] break-words">{text[c.status]}</span>
                </p>
              ),
            )}
        </fieldset>
      ))}

      <div className="space-y-3 rounded-xl border bg-muted/30 p-3 text-sm">
        {/* The typed name stays outside the live text, so typing is not read out letter by letter. */}
        <p role="status">
          {selected.length === 0
            ? text.none
            : isGroup
              ? text.group.replace("{count}", String(selected.length))
              : text.single}
        </p>
        {isGroup && (
          <div className="space-y-2">
            <Label htmlFor={`${id}-name`}>{text.nameLabel}</Label>
            <Input
              id={`${id}-name`}
              dir="auto"
              autoComplete="off"
              maxLength={48}
              className="h-11"
              placeholder={text.defaultName}
              value={pathName}
              onChange={(e) => onPathNameChange(e.target.value)}
            />
          </div>
        )}
        {selected.length > 0 && (
          <div>
            {isGroup && (
              <h3 className="break-words font-bold">
                <bdi>{pathName.trim() || text.defaultName}</bdi>
              </h3>
            )}
            <ul className="list-disc ps-5">
              {selected.map((c) => (
                <li key={c.id} className="break-words">
                  <bdi>{c.name}</bdi>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div role="status" className="space-y-1 break-words">
          {selected.length > 0 && summary.map((line, i) => <p key={i}>{line}</p>)}
        </div>
      </div>
    </section>
  );
}
