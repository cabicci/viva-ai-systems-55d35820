import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { useLocale } from "@/lib/locale/locale-context";
import {
  useActivityDraft,
  type ActivityValues,
} from "@/lib/course-system/intake/use-activity-draft";
import { curriculumCommand } from "@/lib/course-system/intake/client";
import { intakeCopy } from "@/lib/course-system/intake/copy";
import { getAcademicCopy } from "@/lib/academic-education/copy";
import type { COURSE_AREAS } from "@/lib/course-system/contract";
import type { IntakeSection } from "@/lib/course-system/intake/package";
import type { LessonContent } from "./CurriculumContent";
import { ActivityForm, type RenderFields } from "./CurriculumFields";
import { DrawingAttachment } from "./DrawingAttachment";
import { Button } from "@/components/ui/button";

type ActivityResult = {
  state: string;
  passed?: boolean;
  score?: number;
  total?: number;
};

export type Delivery = {
  attempts?: {
    id: string;
    section: string;
    version: string;
    draft: ActivityValues;
    revision: number;
  }[];
  reviewOnly?: boolean;
  version: string;
  recordId: string | null;
  lesson: LessonContent;
  progress: { lesson: string; required: number; completed: number; done: boolean }[];
  events: { section: string; completed: boolean; result?: ActivityResult | null }[];
};

/** Learner controls for one section. Server-authoritative attempts: an untimed
 * activity's attempt is created inside the submit handler, never on view. */
export function Activity({
  section,
  delivery,
  scope,
  renderTools,
  renderSubmitted,
  onSubmitted,
  retryValues,
}: {
  renderSubmitted?: () => React.ReactNode;
  retryValues?: () => ActivityValues | undefined;
  onSubmitted?: (values: ActivityValues) => void;
  renderTools?: (values: ActivityValues, renderFields: RenderFields) => React.ReactNode;
  section: IntakeSection;
  delivery: Delivery;
  scope: {
    area: (typeof COURSE_AREAS)[number];
    course: string;
    lesson: string;
    profileId?: string;
  };
}) {
  const auth = useAuth();
  const { locale } = useLocale();
  const c = intakeCopy(locale);
  const client = useQueryClient();
  const resumed = delivery.attempts?.find((x) => x.section === section.id);
  const [attempt, setAttempt] = useState<string | null>(resumed?.id ?? null);
  const [created, setCreated] = useState<{ draft: ActivityValues; revision: number } | null>(null);
  const closedAttempts = useRef(new Set<string>());
  const delivered = useRef(delivery);
  useEffect(() => {
    if (!attempt && resumed?.id && !closedAttempts.current.has(resumed.id)) setAttempt(resumed.id);
    if (
      delivered.current !== delivery &&
      attempt &&
      !delivery.attempts?.some((x) => x.id === attempt)
    ) {
      closedAttempts.current.add(attempt);
      setAttempt(null);
    }
    delivered.current = delivery;
  }, [delivery, attempt, resumed?.id]);
  const [lastReply, setLastReply] = useState<{
    result: ActivityResult;
    recordId: Delivery["recordId"];
    eventCount: number;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(false);
  const running = useRef(false);
  const requests = useRef<Partial<Record<string, { data: object; requestId: string }>>>({});
  const owner = useRef(true);
  useEffect(() => {
    owner.current = true;
    return () => {
      owner.current = false;
    };
  }, []);
  const generation = auth.authGeneration;
  const seed = created && (!resumed || created.revision > resumed.revision) ? created : resumed;
  const storageKey = `curriculum-draft:v1:${JSON.stringify([auth.user?.id, scope.profileId ?? null, scope.area, scope.course, scope.lesson, locale, delivery.version, section.id])}`;
  const practiceDraft = !!auth.user && section.durationMinutes === undefined &&
    (section.kind === "practice" || section.kind === "mission");
  const [retrying, setRetrying] = useState(false);
  const draft = useActivityDraft({
    storageKey,
    preAttemptKey: practiceDraft ? storageKey : undefined,
    attemptId: attempt,
    initial: seed?.draft ?? {},
    revision: seed?.revision ?? 0,
    current: () => owner.current && auth.isAuthGenerationCurrent(generation),
    save: (data) =>
      curriculumCommand("save_draft", {
        ...scope,
        locale,
        version: delivery.version,
        section: section.id,
        attemptId: attempt,
        ...data,
      }),
  });
  const submission = draft.values;
  const setSubmission = draft.setValues;
  const interactive = ["questions", "exam", "mission", "practice"].includes(section.kind);
  // Lesson delivery returns this record's events oldest first.
  const sectionEvents = delivery.events.filter((event) => event.section === section.id);
  const completed = sectionEvents.some((event) => event.completed);
  const result =
    lastReply &&
    lastReply.recordId === delivery.recordId &&
    lastReply.eventCount === sectionEvents.length
      ? lastReply.result
      : sectionEvents.at(-1)?.result;
  // Inputs are editable before an attempt exists. Untimed activities create their
  // attempt only inside the submit handler (start → submit), never on view.
  const timed = section.durationMinutes !== undefined;
  const restore = useRef<ActivityValues | null>(null);
  useEffect(() => {
    // Runs after the draft hook re-seeds for a new attempt: keep the learner's input
    // and mark it dirty so it syncs to the new attempt's cloud draft.
    if (attempt && restore.current) {
      const values = restore.current;
      restore.current = null;
      setSubmission(values);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setter identity changes each render; only a new attempt matters.
  }, [attempt]);
  type Reply = ActivityResult & {
    attemptId?: string;
    draft?: ActivityValues;
    revision?: number;
  };
  async function send(action: "start" | "submit" | "complete", params: object) {
    const known = requests.current[action];
    if (!known || JSON.stringify(known.data) !== JSON.stringify(params))
      requests.current[action] = { data: params, requestId: crypto.randomUUID() };
    const r = await curriculumCommand<Reply>(action, {
      ...params,
      requestId: requests.current[action]!.requestId,
    });
    delete requests.current[action];
    return r;
  }
  async function perform(action: "start" | "submit" | "complete") {
    if (running.current || uploading) return;
    const generation = auth.authGeneration;
    const valid = () => owner.current && auth.isAuthGenerationCurrent(generation);
    running.current = true;
    setBusy(true);
    setError(false);
    const base = { ...scope, locale, version: delivery.version, section: section.id };
    const values = submission;
    try {
      let id = attempt;
      if (action === "submit" && !id) {
        const started = await send("start", base);
        if (!valid()) return;
        if (!started.attemptId) throw new Error("CURRICULUM_ATTEMPT_MISSING");
        id = started.attemptId;
        restore.current = values;
        setCreated({ draft: started.draft ?? {}, revision: started.revision ?? 0 });
        setAttempt(id);
      }
      const r = await send(
        action,
        action === "submit" ? { ...base, attemptId: id, submission: values } : base,
      );
      if (!valid()) return;
      if (action === "start" && r.attemptId) {
        setCreated({ draft: r.draft ?? {}, revision: r.revision ?? 0 });
        setAttempt(r.attemptId);
      }
      setLastReply({ result: r, recordId: delivery.recordId, eventCount: sectionEvents.length });
      if (action === "submit" && r.state === "awaiting_review") onSubmitted?.(values);
      if (action !== "start") {
        restore.current = null;
        if (id) closedAttempts.current.add(id);
        draft.clear();
        setCreated(null);
        setRetrying(false);
        setAttempt(null);
      }
      await client.invalidateQueries({ queryKey: ["curriculum-lesson"] });
      await client.invalidateQueries({ queryKey: ["learning-records"] });
    } catch {
      if (valid()) setError(true);
    } finally {
      running.current = false;
      if (valid()) setBusy(false);
    }
  }
  const a = getAcademicCopy(locale);
  const actionLabel = !interactive
    ? completed
      ? `✓ ${c.saved}`
      : section.kind === "explanation"
        ? a.markRead
        : c.complete
    : timed && !attempt
      ? c.start
      : section.kind === "questions" || section.kind === "exam"
        ? a.submit
        : a.save;
  const locked = busy || (timed && !attempt);
  // Optional reading/media sections carry no completion control (as in AC-BUS);
  // required ones keep their explicit completion so progress stays reachable.
  if (!interactive && !section.required) return null;
  if (practiceDraft && !attempt && result?.state === "awaiting_review" &&
      !retrying && !Object.keys(submission).length) {
    return (
      <div className="space-y-3">
        <p role="status">{locale === "en" ? "Your answer was received." : "وصلت إجابتك."} {c.pending}</p>
        {renderSubmitted?.()}
        <Button variant="outline" onClick={() => {
          const previous = retryValues?.();
          if (previous) setSubmission(previous);
          setRetrying(true);
        }}>
          {locale === "en" ? "Start another attempt" : "ابدأ محاولة جديدة"}
        </Button>
      </div>
    );
  }
  const renderFields: RenderFields = (beforeField) =>
    interactive && (
      <ActivityForm
        beforeField={beforeField}
        replaceField={(id) =>
          scope.area === "ai" &&
          scope.course === "animation-film" &&
          scope.lesson === "l01" &&
          section.id === "make" &&
          id === "work-1" &&
          auth.user ? (
            <DrawingAttachment
              key={auth.user.id}
              account={auth.user.id}
              value={String(submission[id] ?? "")}
              english={locale === "en"}
              disabled={locked}
              busy={uploading}
              onBusy={setUploading}
              onAttach={(reference) => {
                if (owner.current && auth.isAuthGenerationCurrent(generation))
                  setSubmission((prev) => ({ ...prev, [id]: reference }));
              }}
            />
          ) : null
        }
        section={section}
        values={submission}
        disabled={locked}
        locale={locale}
        onChange={(id, value) => setSubmission((prev) => ({ ...prev, [id]: value }))}
      />
    );
  return (
    <div className="space-y-4">
      {renderTools?.(submission, renderFields) ?? renderFields()}
      {attempt && (
        <div role="status" className="text-sm text-muted-foreground">
          {draft.state === "saved"
            ? c.draftSaved
            : draft.state === "saving" || draft.state === "dirty"
              ? c.draftSaving
              : draft.state === "conflict"
                ? c.draftConflict
                : c.draftUnconfirmed}
          {draft.state === "conflict" && (
            <div className="flex gap-3">
              <Button variant="outline" onClick={draft.useCloud}>
                {c.useCloud}
              </Button>
              <Button variant="outline" onClick={draft.saveMine}>
                {c.saveMine}
              </Button>
            </div>
          )}
          {draft.state === "unconfirmed" && (
            <Button variant="outline" onClick={() => void draft.retry()}>
              {c.retry}
            </Button>
          )}
        </div>
      )}
      <Button
        disabled={busy || uploading || draft.state === "conflict"}
        onClick={() => perform(!interactive ? "complete" : timed && !attempt ? "start" : "submit")}
      >
        {actionLabel}
      </Button>
      {result?.state === "awaiting_review" && <p role="status">{c.pending}</p>}
      {!attempt &&
        result?.state === "graded" &&
        result.score !== undefined &&
        result.total !== undefined && (
          <p role="status">
            {c.result}: {result.score} / {result.total}
          </p>
        )}
      {completed && interactive && <p role="status">✓ {c.saved}</p>}
      {error && <p role="alert">{c.error}</p>}
    </div>
  );
}
