import { TechnicalDiagram } from "../technical-education/TechnicalDiagram";
import type { TechnicalDiagramKind } from "@/lib/technical-education/types";

import { useAuth } from "@/lib/auth-context";
import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileCheck2, Ruler, BookOpen, PlayCircle, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { SupportedLocale } from "@/lib/locale/types";
import type { PilotCopy } from "../../../scripts/technical-education/source/furniture-pilot/content";
import {
  technicalCommand,
  technicalQuizCommand,
  reconcileTechnicalQuiz,
  displayedQuizRevision,
  technicalDownload,
  useTechnicalProgress,
  type QuizResult,
} from "@/lib/technical-education/client";
import { splitTechnicalText } from "@/lib/furniture-pilot/technical-text";

import { getTechnicalCopy } from "@/lib/technical-education/copy";
import {
  SAMPLE,
  calculateCabinet,
  checkAssignment,
  type CabinetInput,
  type QuizAnswer,
} from "@/lib/furniture-pilot/model";

const ASSET_ROOT = "/technical-assets/furniture-pilot";
const technicalText = (value: string) =>
  splitTechnicalText(value).map((part, index) =>
    part.ltr ? (
      <bdi dir="ltr" key={index}>
        {part.text}
      </bdi>
    ) : (
      part.text
    ),
  );
type SectionId =
  | "reading"
  | "drawings"
  | "video"
  | "calculator"
  | "quiz"
  | "assignment"
  | "downloads"
  | "assistant";
const sections: SectionId[] = [
  "reading",
  "drawings",
  "video",
  "calculator",
  "quiz",
  "assignment",
  "downloads",
  "assistant",
];

type FurnitureProps = { locale: SupportedLocale; copy: PilotCopy; video: string; files: { kind: string; path: string }[] };
const furnitureLanes = new Map<string, Promise<void>>();
function orderedFurnitureWrite(key:string,work:()=>Promise<void>) {
  const result=(furnitureLanes.get(key)??Promise.resolve()).then(work);
  const tail=result.then(()=>{},()=>{});furnitureLanes.set(key,tail);
  void tail.then(()=>{if(furnitureLanes.get(key)===tail) furnitureLanes.delete(key);});return result;
}
export function FurniturePilotLesson(props:FurnitureProps) {
  const auth=useAuth();
  return <ScopedFurniturePilotLesson key={JSON.stringify([auth.user?.id,auth.authGeneration.value,props.locale,props.copy])} {...props}
    actor={auth.user?.id??""} actorCurrent={()=>!!auth.user&&auth.isAuthGenerationCurrent(auth.authGeneration)}/>;
}
function ScopedFurniturePilotLesson({locale,copy,video,files,actor,actorCurrent}:FurnitureProps&{actor:string;actorCurrent:()=>boolean}) {
  const mounted=useRef(false);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
  const current=()=>mounted.current&&actorCurrent();
  const lane=JSON.stringify([actor,"M04-L02"]);
  const operation=useRef(false),quizRevision=useRef(0),taskRevision=useRef(0),resetNeeded=useRef(false);
  const bunnyEmbed = video;
  const journeyCopy = getTechnicalCopy(locale);
  const { progress, confirmed, update: save } = useTechnicalProgress();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [quizResult, setQuizResult] = useState<QuizResult | null>(null);
  const [practicePassed, setPracticePassed] = useState(false);
  const stored = progress["M04-L02"];
  const serverRevision=displayedQuizRevision(stored,confirmed);
  const c = copy.labels;
  const [tab, setTab] = useState<SectionId>("reading");
  const [dimensions, setDimensions] = useState<Record<keyof CabinetInput, string>>({
    width: "600",
    height: "600",
    depth: "300",
    thickness: "18",
    backThickness: "6",
  });
  const [answers, setAnswers] = useState<QuizAnswer>({});
  const [quizSubmitted, setQuizSubmitted] = useState(false);
  const [task, setTask] = useState({ innerWidth: "", bodyDepth: "", opening: "" });
  const [taskSubmitted, setTaskSubmitted] = useState(false);
  const [faq, setFaq] = useState<number | null>(null);
  const geometry = useMemo(() => {
    const numeric = Object.fromEntries(
      Object.entries(dimensions).map(([key, value]) => [key, Number(value)]),
    ) as CabinetInput;
    try {
      return calculateCabinet(numeric);
    } catch {
      return null;
    }
  }, [dimensions]);
  const quiz = {
    answered: !!quizResult,
    correct: quizResult?.score ?? 0,
    total: copy.quiz.length,
    passed: quizResult?.passed ?? false,
  };
  const taskResults = checkAssignment(task);
  const taskPassed = taskSubmitted && practicePassed;
  const quizPassed = quizSubmitted && quiz.passed;
  const effectiveQuizPassed = quizPassed || (quizRevision.current === 0 && stored?.quizPassed === true);
  const effectivePracticePassed = taskPassed || (taskRevision.current === 0 && stored?.practiceReviewed === true);
  const allQuizAnswered = copy.quiz.every((question) => {
    const answer = answers[question.id];
    return Number.isInteger(answer) && answer >= 0 && answer < question.options.length;
  });
  const completed =
    Number(stored?.read === true) + Number(effectiveQuizPassed) + Number(effectivePracticePassed);
  const refresh = async () => { if(current()) await save({id:"M04-L02",locale,action:"refresh"}); };
  const resetQuiz = async (revision:number,observed:number|null) => {
    await technicalQuizCommand(actor,"M04-L02",locale,"reset_quiz",{},observed,current);
    if(current()&&quizRevision.current===revision) resetNeeded.current=false;
  };
  const update = (_id:string,patch:{read?:boolean;quizPassed?:boolean;practiceReviewed?:boolean}) => {
    if(!current()) return;
    const action=patch.read?"read":patch.practiceReviewed===false?"reset_practice":"reset_quiz";
    const revision=quizRevision.current,observed=serverRevision;
    void orderedFurnitureWrite(lane,async()=>{
      if(!current())return;
      if(action==="reset_quiz") await resetQuiz(revision,observed);
      else { const result=await technicalCommand<{allowed:boolean}>(action,"M04-L02",locale);if(!result.allowed)throw Error("Access required"); }
      await refresh();
    }).catch(()=>{if(current())setError(true);});
  };
  const submitQuiz = async () => {
    if(!current()||operation.current||!allQuizAnswered)return;
    operation.current=true;setBusy(true);setError(false);
    const observed=serverRevision;
    const revision=quizRevision.current,snapshot={...answers};
    try {
      await orderedFurnitureWrite(lane,async()=>{
        if(!current()||revision!==quizRevision.current)return;
        if(resetNeeded.current)await resetQuiz(revision,observed);
        if(!current()||revision!==quizRevision.current)return;
        const result=await technicalQuizCommand<QuizResult>(actor,"M04-L02",locale,"quiz",{answers:snapshot},observed,()=>current()&&revision===quizRevision.current);
        if(!current()||revision!==quizRevision.current)return;
        setQuizResult(result);setQuizSubmitted(true);await refresh();
      });
    }catch{if(current()&&revision===quizRevision.current)setError(true);}
    finally{operation.current=false;if(current())setBusy(false);}
  };
  const recoverQuiz = async () => {
    if(!current()||operation.current)return;
    operation.current=true;setBusy(true);
    try{await orderedFurnitureWrite(lane,async()=>{if(!current())return;await reconcileTechnicalQuiz(actor,"M04-L02",current);await refresh();if(current())setError(false);});}
    catch{if(current())setError(true);}finally{operation.current=false;if(current())setBusy(false);}
  };
  const submitPractice = async () => {
    if(!current()||operation.current)return;
    operation.current=true;setBusy(true);setError(false);
    const revision=taskRevision.current,values={...task};
    try{await orderedFurnitureWrite(lane,async()=>{
      if(!current()||revision!==taskRevision.current)return;
      const result=await technicalCommand<{allowed:boolean;passed:boolean}>("practice","M04-L02",locale,{values});
      if(!result.allowed)throw Error("Access required");
      if(!current())return;
      if(revision===taskRevision.current){setPracticePassed(result.passed);setTaskSubmitted(true);}
      await refresh();
    });}catch{if(current())setError(true);}finally{operation.current=false;if(current())setBusy(false);}
  };
  const [taskEdited, setTaskEdited] = useState(false);
  useEffect(() => {
    const draft = stored?.drafts?.[locale];
    if (draft && !Array.isArray(draft) && !taskEdited)
      setTask({
        innerWidth: draft.innerWidth ?? "",
        bodyDepth: draft.bodyDepth ?? "",
        opening: draft.opening ?? "",
      });
  }, [stored, locale, taskEdited]);
  const download = (kind: string, name: string) => {
    const file = files.find((f) => f.kind === kind);
    if (file) void technicalDownload(file.path, name, current).catch(() => { if(current()) setError(true); });
  };
  const panelClass = "rounded-3xl border border-border bg-card p-5 md:p-8";
  const inputClass =
    "mt-2 min-h-11 w-full rounded-xl border border-border bg-background px-3 py-2 text-start focus-visible:outline-2 focus-visible:outline-primary";

  return (
    <main
      id="main-content"
      dir={locale === "en" ? "ltr" : "rtl"}
      className="mx-auto w-full max-w-7xl space-y-6 px-4 py-8 md:py-12"
    >
      {error && (
        <p role="alert">
          {locale === "en" ? "Could not save. Try again." : "تعذر الحفظ. حاول مجددًا."}
          <button type="button" disabled={busy} onClick={() => void recoverQuiz()}>{journeyCopy.retry}</button>
        </p>
      )}
      <a
        className="inline-flex font-bold text-primary"
        href={`/technical/curriculum?locale=${locale}`}
      >
        {journeyCopy.back}
      </a>
      <header className={`${panelClass} bg-gradient-to-br from-accent/30 via-card to-secondary/30`}>
        <span className="inline-flex rounded-full border border-primary/30 bg-card px-3 py-1 text-xs font-bold text-primary">
          {copy.draft}
        </span>
        <p className="mt-5 text-sm font-bold text-primary">{copy.eyebrow}</p>
        <h1 className="mt-3 max-w-4xl text-3xl leading-snug font-black md:text-5xl">
          {copy.title}
        </h1>
        <p className="mt-4 max-w-3xl text-base leading-8 text-muted-foreground">{copy.intro}</p>
        <p className="mt-4 max-w-3xl rounded-2xl bg-card/80 p-4 text-sm leading-7">{copy.scope}</p>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="space-y-4 lg:sticky lg:top-20">
          <nav aria-label={copy.eyebrow} className={`${panelClass} !p-3`}>
            <div className="grid grid-cols-2 gap-1 lg:grid-cols-1">
              {sections.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={tab === id}
                  aria-controls="pilot-section"
                  onClick={() => setTab(id)}
                  className={`min-h-11 rounded-xl px-4 py-3 text-start text-sm font-bold transition ${tab === id ? "bg-primary text-primary-foreground" : "hover:bg-muted"}`}
                >
                  {c[id]}
                </button>
              ))}
            </div>
          </nav>
          <div className={`${panelClass} !p-5`}>
            <h2 className="text-sm font-bold">{c.progress}</h2>
            <Progress
              value={Math.round((completed / 3) * 100)}
              aria-valuenow={Math.round((completed / 3) * 100)}
              aria-valuetext={`${completed}/3`}
              className="mt-3"
              aria-label={c.progress}
            />
            <ul className="mt-4 space-y-2 text-sm">
              <li>
                {stored?.read ? "✓" : "○"} {c.reading}
              </li>
              <li>
                {effectiveQuizPassed ? "✓" : "○"} {c.quiz}
              </li>
              <li>
                {effectivePracticePassed ? "✓" : "○"} {c.assignment}
              </li>
            </ul>
            <p className="mt-4 text-xs leading-6 text-muted-foreground">{c.progressNote}</p>
          </div>
        </aside>

        <section
          id="pilot-section"
          className={`${panelClass} min-w-0`}
          aria-labelledby="pilot-section-title"
        >
          <h2 id="pilot-section-title" className="mb-6 flex items-center gap-3 text-2xl font-black">
            {tab === "video" ? (
              <PlayCircle className="h-6 w-6 shrink-0 text-primary" />
            ) : tab === "assistant" ? (
              <MessageCircle className="h-6 w-6 shrink-0 text-primary" />
            ) : tab === "drawings" || tab === "calculator" ? (
              <Ruler className="h-6 w-6 shrink-0 text-primary" />
            ) : tab === "downloads" ? (
              <Download className="h-6 w-6 shrink-0 text-primary" />
            ) : tab === "assignment" || tab === "quiz" ? (
              <FileCheck2 className="h-6 w-6 shrink-0 text-primary" />
            ) : (
              <BookOpen className="h-6 w-6 shrink-0 text-primary" />
            )}
            {c[tab]}
          </h2>

          {tab === "reading" && (
            <div className="space-y-8">
              <section className="rounded-2xl bg-accent/20 p-5">
                <h3 className="font-bold">{copy.goalsTitle}</h3>
                <ul className="mt-3 list-disc space-y-2 ps-5 leading-7">
                  {copy.goals.map((goal) => (
                    <li key={goal}>{goal}</li>
                  ))}
                </ul>
                <p className="mt-4 text-sm leading-7">{copy.prerequisites}</p>
              </section>
              {copy.sections.map((section, index) => (
                <article
                  id={`pilot-${section.id}`}
                  key={section.id}
                  className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_230px]"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-primary">
                      {String(index + 1).padStart(2, "0")}
                    </p>
                    <h3 className="mt-2 text-xl font-bold">{section.title}</h3>
                    <p className="mt-3 leading-8">{technicalText(section.body)}</p>
                    <p
                      className="mt-3 rounded-xl bg-muted p-4 text-sm leading-7"
                      dir={section.note.includes(" = ") ? "ltr" : undefined}
                    >
                      {section.note}
                    </p>
                  </div>
                  <figure className="overflow-hidden rounded-2xl border border-border bg-white">
                    <a
                      href={`${ASSET_ROOT}/${locale}/${"cabinet-" + section.id}.svg`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`${c.zoom}: ${section.title}`}
                    >
                      <TechnicalDiagram
                        kind={`cabinet-${section.id}` as TechnicalDiagramKind}
                        locale={locale}
                        title={section.title}
                      />
                    </a>
                    <figcaption className="border-t border-border bg-card px-3 py-2 text-center text-xs font-semibold text-primary">
                      {c.zoom}
                    </figcaption>
                  </figure>
                </article>
              ))}
              <Button
                onClick={() => {
                  update("M04-L02", { read: true });
                }}
              >
                {stored?.read ? c.readDone : c.markRead}
              </Button>
            </div>
          )}

          {tab === "drawings" && (
            <div className="space-y-6">
              {(["front", "side", "exploded"] as const).map((id) => (
                <figure key={id} className="overflow-hidden rounded-2xl border border-border">
                  <a
                    href={`${ASSET_ROOT}/${locale}/${id}.svg`}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`${c.zoom}: ${c[id]}`}
                  >
                    <img
                      src={`${ASSET_ROOT}/${locale}/${id}.svg`}
                      alt={c[id]}
                      className="w-full bg-white"
                    />
                  </a>
                  <figcaption className="flex flex-wrap items-center justify-between gap-3 border-t p-4 text-sm">
                    <span>{c[id]}</span>
                    <a
                      className="font-bold text-primary underline"
                      href={`${ASSET_ROOT}/${locale}/${id}.svg`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {c.zoom}
                    </a>
                  </figcaption>
                </figure>
              ))}
              <p className="text-sm leading-7">{copy.scope}</p>
            </div>
          )}

          {tab === "video" && (
            <div className="space-y-5">
              {bunnyEmbed && (
                <div className="relative aspect-video overflow-hidden rounded-2xl bg-black">
                  <iframe
                    src={bunnyEmbed}
                    title={c.video}
                    loading="lazy"
                    allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture"
                    allowFullScreen
                    className="h-full w-full"
                  />
                </div>
              )}
              <div className="rounded-2xl border border-primary/20 bg-accent/20 p-6">
                <h3 className="text-xl font-bold">{bunnyEmbed ? c.videoReady : c.videoPending}</h3>
                <p className="mt-3 leading-8">{c.videoNote}</p>
              </div>
              <ol className="list-decimal space-y-4 ps-6">
                {copy.sections.map((section) => (
                  <li key={section.id}>
                    <strong>{section.title}</strong>
                    <p className="mt-2 text-sm leading-7 text-muted-foreground">
                      {technicalText(section.body)}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {tab === "calculator" && (
            <div className="space-y-6">
              <p className="text-sm leading-7">{copy.sections[0].note}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                {(Object.keys(SAMPLE) as (keyof CabinetInput)[]).map((key) => (
                  <label key={key} className="text-sm font-bold">
                    {c[key]} ({c.mm})
                    <input
                      className={inputClass}
                      aria-label={`${c[key]} (${c.mm})`}
                      type="number"
                      min="0.01"
                      max="100000"
                      step="any"
                      inputMode="decimal"
                      value={dimensions[key]}
                      onChange={(event) =>
                        setDimensions((previous) => ({ ...previous, [key]: event.target.value }))
                      }
                    />
                  </label>
                ))}
              </div>
              <Button
                variant="outline"
                onClick={() =>
                  setDimensions({
                    width: "600",
                    height: "600",
                    depth: "300",
                    thickness: "18",
                    backThickness: "6",
                  })
                }
              >
                {c.reset}
              </Button>
              {!geometry ? (
                <p role="alert" className="rounded-xl bg-destructive/10 p-4 text-sm">
                  {c.invalid}
                </p>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {(["innerWidth", "bodyDepth", "clearOpeningHeight"] as const).map(
                      (key, index) => (
                        <div key={key} className="rounded-xl bg-muted p-4">
                          <p className="text-xs">{[c.innerWidth, c.bodyDepth, c.opening][index]}</p>
                          <p className="mt-2 text-xl font-bold" dir="ltr">
                            {Number(geometry[key].toFixed(2))} mm
                          </p>
                        </div>
                      ),
                    )}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[540px] text-start text-sm">
                      <caption className="mb-3 text-start font-bold">
                        {copy.sections[4].title}
                      </caption>
                      <thead>
                        <tr>
                          {[c.part, c.ids, c.quantity, c.length, c.panelWidth, c.panelThickness].map(
                            (label) => (
                              <th key={label} className="border-b p-3 text-start">
                                {label}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {geometry.panels.map((panel) => (
                          <tr key={panel.key}>
                            <th className="border-b p-3 text-start font-normal">{c[panel.key]}</th>
                            <td className="border-b p-3" dir="ltr">
                              {panel.ids.join(" / ")}
                            </td>
                            {[panel.quantity, panel.length, panel.width, panel.thickness].map(
                              (value, index) => (
                                <td key={index} className="border-b p-3" dir="ltr">
                                  {Number(value.toFixed(2))}
                                </td>
                              ),
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="text-sm leading-7 text-muted-foreground">{copy.sections[4].note}</p>
                </>
              )}
            </div>
          )}

          {tab === "quiz" && (
            <form
              className="space-y-7"
              onSubmit={(event) => {
                event.preventDefault();
                void submitQuiz();
              }}
            >
              {copy.quiz.map((question, index) => (
                <fieldset key={question.id} className="rounded-2xl border border-border p-5">
                  <legend className="px-2 font-bold">
                    {index + 1}. {question.question}
                  </legend>
                  <div className="space-y-2">
                    {question.options.map((option, optionIndex) => (
                      <label
                        key={optionIndex}
                        className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl bg-muted/50 px-4 py-3"
                      >
                        <input
                          type="radio"
                          disabled={busy}
                          name={question.id}
                          value={optionIndex}
                          checked={answers[question.id] === optionIndex}
                          onChange={() => {
                            if(!current())return;
                            quizRevision.current++;resetNeeded.current=true;
                            setError(false);
                            setAnswers((previous) => ({ ...previous, [question.id]: optionIndex }));
                            setQuizSubmitted(false);
                            setQuizResult(null);
                            update("M04-L02", { quizPassed: false });
                          }}
                        />
                        <span>{technicalText(option)}</span>
                      </label>
                    ))}
                  </div>
                  {quizSubmitted && quiz.answered && (
                    <p className="mt-4 text-sm leading-7">
                      {quizResult?.feedback.find((f) => f.id === question.id)?.explanation}
                    </p>
                  )}
                </fieldset>
              ))}
              {!allQuizAnswered && <p id="pilot-quiz-completion">{c.quizMissing}</p>}
              <Button
                type="submit"
                disabled={busy || !allQuizAnswered}
                aria-describedby={!allQuizAnswered ? "pilot-quiz-completion" : undefined}
              >
                {c.check}
              </Button>
              {quizSubmitted && (
                <p role="status" className="rounded-xl bg-accent/20 p-4">
                  {!quiz.answered
                    ? c.quizMissing
                    : quiz.passed
                      ? c.quizPassed
                      : `${quiz.correct}/${quiz.total} — ${c.quizReview}`}
                </p>
              )}
            </form>
          )}

          {tab === "assignment" && (
            <form
              className="space-y-6"
              onSubmit={(event) => {
                event.preventDefault();
                void submitPractice();
              }}
            >
              <p className="rounded-2xl bg-accent/20 p-5 leading-8">{c.worksheet}</p>
              <div className="grid gap-4 sm:grid-cols-3">
                {(["innerWidth", "bodyDepth", "opening"] as const).map((key) => (
                  <label key={key} className="text-sm font-bold">
                    {c[key]} ({c.mm})
                    <input
                      className={inputClass}
                      aria-label={`${c[key]} (${c.mm})`}
                      type="number"
                      step="any"
                      inputMode="decimal"
                      value={task[key]}
                      disabled={busy}
                      onChange={(event) => {
                        if(!current())return;
                        taskRevision.current++;
                        setError(false);
                        setTask((previous) => ({ ...previous, [key]: event.target.value }));
                        setTaskSubmitted(false);
                        setTaskEdited(true);
                        update("M04-L02", { practiceReviewed: false });
                      }}
                    />
                    {taskSubmitted && (
                      <span className="mt-2 block text-sm">
                        {taskResults.find((result) => result.id === key)?.correct
                          ? `✓ ${c.correct}`
                          : c.revise}
                      </span>
                    )}
                  </label>
                ))}
              </div>
              <Button type="submit" disabled={busy}>
                {c.check}
              </Button>
              {taskPassed && (
                <p role="status" className="rounded-xl bg-accent/20 p-4">
                  {c.practicalDone}
                </p>
              )}
              <p className="text-sm leading-7">{c.assignmentNote}</p>
              <p className="rounded-xl bg-muted p-5 text-sm leading-7">{c.rubric}</p>
              <h3 className="text-lg font-bold">{c.cost}</h3>
              <p className="text-sm leading-7">{c.costNote}</p>
              <a
                download={copy.downloadNames.workbook}
                href="#"
                onClick={(event) => {
                  event.preventDefault();
                  download("workbook", copy.downloadNames.workbook);
                }}
                className="inline-flex min-h-11 items-center gap-2 font-bold text-primary underline"
              >
                <Download className="h-4 w-4" />
                {c.downloadPack}
              </a>
            </form>
          )}

          {tab === "downloads" && (
            <div className="space-y-4">
              {[
                {
                  label: c.downloadPack,
                  file: `${locale}/workbook.pdf`,
                  name: copy.downloadNames.workbook,
                },
                {
                  label: c.downloadParts,
                  file: `${locale}/cut-list.pdf`,
                  name: copy.downloadNames.cutList,
                },
                {
                  label: c.downloadDrawing,
                  file: `${locale}/drawings.pdf`,
                  name: copy.downloadNames.drawings,
                },
              ].map((file) => (
                <a
                  key={file.file}
                  download={file.name}
                  href="#"
                  onClick={(event) => {
                    event.preventDefault();
                    download(file.file.split("/").at(-1)!.replace(".pdf", ""), file.name);
                  }}
                  className="flex min-h-16 items-center gap-3 rounded-xl border border-border p-4 font-bold hover:bg-muted"
                >
                  <Download className="h-5 w-5 shrink-0 text-primary" />
                  {file.label}
                </a>
              ))}
              <p className="text-sm leading-7">{copy.scope}</p>
            </div>
          )}

          {tab === "assistant" && (
            <div className="space-y-5">
              <p className="rounded-xl bg-muted p-4 text-sm leading-7">{c.guideNote}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                {copy.faq.map((item, index) => (
                  <button
                    type="button"
                    key={item.source}
                    onClick={() => setFaq(index)}
                    className="min-h-14 rounded-xl border border-border p-4 text-start text-sm font-bold hover:bg-accent/20"
                  >
                    {item.question}
                  </button>
                ))}
              </div>
              {faq !== null && (
                <div
                  role="status"
                  className="rounded-2xl border border-primary/20 bg-accent/20 p-5"
                >
                  <p className="leading-8">{copy.faq[faq].answer}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setTab("reading");
                    }}
                    className="mt-3 min-h-11 font-bold text-primary underline"
                  >
                    {copy.sections.find((section) => section.id === copy.faq[faq].source)?.title}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
