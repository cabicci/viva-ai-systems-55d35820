import { intakeLoginUrl, resolveReturningChild, resolveReturningStep } from "@/lib/course-system/intake/return-context";
import { StationGame } from "@/components/course-intake/StationGame";
import { LibraryDesk } from "@/components/course-intake/LibraryDesk";
import { MeetingAudio, MinutesExport, readMinutes, storeMinutes } from "@/components/course-intake/MeetingMinutes";
import { BookRankingLab, rememberBookProject } from "@/components/course-intake/BookRankingLab";
import { ScheduleLab } from "@/components/course-intake/ScheduleLab";
import { MuseumTour } from "@/components/course-intake/MuseumTour";
import { WeatherDesk } from "@/components/course-intake/WeatherDesk";
import { StageTranslationLab } from "@/components/course-intake/StageTranslationLab";
import { RiddleLab } from "@/components/course-intake/RiddleLab";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  CourseContents,
  CourseIntroduction,
  courseSummary,
  LessonHero,
  AdjacentSteps,
  SECONDARY_CLASS,
} from "@/components/course-intake/CoursePresentation";
import { getPathStoryCopy } from "@/lib/path-story";
import { Navbar } from "@/components/site/Navbar";
import { Footer } from "@/components/site/Footer";
import { scopedSearch } from "@/lib/course-system/intake/navigation";
import { getLineCopy, LINE_PRICING, LINE_ROUTES } from "@/lib/learning-lines";
import { useState, useRef, useEffect, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { useAuth } from "@/lib/auth-context";
import { useAdminRole } from "@/lib/use-admin-role";
import {
  useActivityDraft,
  type ActivityValues,
} from "@/lib/course-system/intake/use-activity-draft";
import { useLocale } from "@/lib/locale/locale-context";
import { COURSE_AREAS } from "@/lib/course-system/contract";
import { curriculumCourseSummary, curriculumCommand } from "@/lib/course-system/intake/client";
import { useLessonVisit } from "@/lib/course-system/intake/use-lesson-visit";
import { askCurriculumAssistant, curriculumAsset } from "@/lib/course-system/intake/functions";
import { PictureColourLab } from "@/components/course-intake/PictureColourLab";
import { LessonLoadNotice } from "@/components/course-intake/LessonLoadNotice";
import { ShelfClassifierLab } from "@/components/course-intake/ShelfClassifierLab";
import { PictureGalleryLab } from "@/components/course-intake/PictureGalleryLab";
import { AudioStoryWorkspace } from "@/components/course-intake/AudioStoryWorkspace";
import { LanternMarketTable } from "@/components/course-intake/LanternMarketTable";
import { TripTransfer } from "@/components/course-intake/TripTransfer";
import { PaperFitLab } from "@/components/course-intake/PaperFitLab";
import { VerificationLab } from "@/components/course-intake/VerificationLab";
import { TripPlannerLab } from "@/components/course-intake/TripPlannerLab";
import { ArchiveWorkspace } from "@/components/course-intake/ArchiveWorkspace";
import { intakeCopy } from "@/lib/course-system/intake/copy";
import { useKidsParentStateSource } from "@/lib/kids/parent-state";
import {
  CurriculumContent,
  type LessonContent,
} from "@/components/course-intake/CurriculumContent";
import { CurriculumLayout } from "@/components/site/CurriculumLayout";
import { LearningLessonNotes } from "@/components/journey/LearningLessonNotes";
import { LearningReadingPosition } from "@/components/journey/LearningReadingPosition";
import { AssistantConversationPanel } from "@/components/assistant/AssistantConversationPanel";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { MessageCircle } from "lucide-react";
import { getUiString } from "@/lib/locale/ui-strings";
import { Button } from "@/components/ui/button";
import { Activity, type Delivery } from "@/components/course-intake/CurriculumActivity";
import { curriculumPlaybackLesson } from "@/lib/course-playback";
import { getAcademicCopy } from "@/lib/academic-education/copy";
import { CoursePasswordGate } from "@/components/course-intake/CoursePasswordGate";
import type { IntakeSection } from "@/lib/course-system/intake/package";

export const Route = createFileRoute("/courses/$area/$courseId")({
  params: {
    parse: (p) => ({
      area: z.enum(COURSE_AREAS).parse(p.area),
      courseId: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,79}$/)
        .parse(p.courseId),
    }),
  },
  validateSearch: z.object({
    locale: z.enum(["ar-EG", "ar-MSA", "ar-Gulf", "en"]).optional(),
    lesson: z.string().max(80).optional(),
    view: z.enum(["contents"]).optional(),
    profileId: z.string().uuid().optional(),
  }),
  head: () => ({
    meta: [{ title: "Masaarat — Learning" }, { name: "robots", content: "noindex,nofollow" }],
  }),
  component: NewCurriculumPage,
});
function NewCurriculumPage() {
  const { area } = Route.useParams();
  return area === "kids" ? <KidsCurriculumPage /> : <CurriculumPage />;
}

function KidsCurriculumPage() {
  const parent = useKidsParentStateSource();
  return <CurriculumPage parent={parent} />;
}

function CurriculumPage({
  parent = { profiles: [] },
}: {
  parent?: Pick<ReturnType<typeof useKidsParentStateSource>, "profiles">;
}) {
  const { area, courseId } = Route.useParams();
  const search = Route.useSearch();
  const auth = useAuth();
  const { isAdmin } = useAdminRole(auth.user?.id ?? null);
  const { locale, dir } = useLocale();
  const c = intakeCopy(locale);
  const chosen = search.lesson ?? "";
  const mode = search.lesson ? "lesson" : search.view === "contents" ? "contents" : "intro";
  const story = getPathStoryCopy(locale);
  const [sectionId, setSectionId] = useState("");
  const navigate = Route.useNavigate();
  const child = search.profileId ?? "";
  const setChild = (id: string) =>
    void navigate({ search: (prev) => ({ ...prev, profileId: id || undefined }), replace: true });
  const catalogue = useQuery({
    queryKey: ["course-summary", area, locale, courseId],
    queryFn: () => curriculumCourseSummary(area, locale, courseId),
  });
  const course = catalogue.data;
  const step = resolveReturningStep(course?.stations.flatMap((s) => s.steps) ?? [], chosen);
  const profileId =
    area === "kids" &&
    isAdmin &&
    auth.user &&
    (child === auth.user.id || (!child && parent.profiles.length === 0))
      ? auth.user.id
      : area === "kids"
        ? resolveReturningChild(parent.profiles, child)
        : undefined;
  const keep = scopedSearch(locale, profileId);
  const scope = {
    area,
    course: courseId,
    lesson: step?.id ?? "",
    ...(profileId ? { profileId } : {}),
  };
  const key = JSON.stringify([
    auth.user?.id,
    auth.authGeneration.value,
    area,
    courseId,
    scope.lesson,
    locale,
    profileId,
  ]);
  const delivery = useQuery({
    queryKey: ["curriculum-lesson", key, mode],
    enabled:
      mode === "lesson" &&
      !!auth.user &&
      !auth.loading &&
      !!step &&
      (area !== "kids" || !!profileId),
    queryFn: () => curriculumCommand<Delivery>("lesson", { ...scope, locale }),
    retry: false,
    refetchOnMount: "always",
    refetchInterval: 30000,
    staleTime: 0,
  });
  // Cached delivery must not reveal protected content before this entry checks access.
  const visible =
    auth.user && !auth.loading && step && (area !== "kids" || profileId) && delivery.isSuccess && delivery.isFetchedAfterMount
      ? delivery.data
      : undefined;
  const sectionKey = auth.user && visible
    ? JSON.stringify(["curriculum-section", auth.user.id, profileId, area, courseId, scope.lesson, locale, visible.version])
    : null;
  useEffect(() => {
    try {
      setSectionId(sectionKey ? sessionStorage.getItem(sectionKey) ?? "" : "");
    } catch { setSectionId(""); }
  }, [sectionKey]);
  function selectSection(id: string) {
    setSectionId(id);
    try {
      if (sectionKey) sessionStorage.setItem(sectionKey, id);
    } catch { /* Navigation still works when browser storage is unavailable. */ }
  }
  const steps = course?.stations.flatMap((s) => s.steps) ?? [];
  const at = steps.findIndex((s) => s.id === step?.id);
  const stepLink = (id: string) => scopedSearch(locale, profileId, { lesson: id });
  if (mode !== "lesson")
    return (
      <CurriculumLayout
        line={area}
        title={
          course
            ? mode === "contents"
              ? story.contents
              : `${story.path} ${course.title}`
            : undefined
        }
        subtitle={
          course
            ? mode === "contents"
              ? course.title
              : courseSummary(course.id, locale)
            : c.stations
        }
      >
        {catalogue.isPending && <p role="status">{c.loading}</p>}
        {catalogue.isError && (
          <div role="alert">
            <p>{c.error}</p>
            <button className="mt-3 underline" onClick={() => void catalogue.refetch()}>
              {story.retry}
            </button>
          </div>
        )}
        {!course && catalogue.isSuccess && <p>{c.courseUnavailable}</p>}
        {course && (
          <CoursePasswordGate area={area} courseId={courseId} locale={locale} view={search.view}>
            {mode === "intro" && (
              <CourseIntroduction
                courseId={course.id}
                stations={course.stations}
                locale={locale}
                back={
                  <a
                    href={`${LINE_ROUTES[area]}?locale=${locale}`}
                    className="font-bold text-primary"
                  >
                    {story.back}
                  </a>
                }
                secondary={
                  <a href={`${LINE_PRICING[area]}?locale=${locale}`} className={SECONDARY_CLASS}>
                    {locale === "en" ? "Plans" : "الباقات"}
                  </a>
                }
                toContents={(_, className, children) => (
                  <Link
                    to="/courses/$area/$courseId"
                    params={{ area, courseId }}
                    search={scopedSearch(locale, profileId, { view: "contents" })}
                    className={className}
                  >
                    {children}
                  </Link>
                )}
              />
            )}
            {mode === "contents" && (
              <CourseContents
                stations={course.stations}
                locale={locale}
                back={
                  <Link
                    to="/courses/$area/$courseId"
                    params={{ area, courseId }}
                    search={keep}
                    className="font-bold text-primary"
                  >
                    {story.backPath}
                  </Link>
                }
                openStep={(id, className, children) => (
                  <Link
                    to="/courses/$area/$courseId"
                    params={{ area, courseId }}
                    search={stepLink(id!)}
                    className={className}
                  >
                    {children}
                  </Link>
                )}
              />
            )}
          </CoursePasswordGate>
        )}
      </CurriculumLayout>
    );
  const current = visible?.progress.find((p) => p.lesson === step?.id);
  return (
    <div className="flex min-h-dvh flex-col overflow-x-clip" dir={dir}>
      <Navbar variant="account" />
      <main id="main-content" className="mx-auto w-full min-w-0 max-w-7xl flex-1 px-4 py-8">
        {catalogue.isPending && <p>{c.loading}</p>}
        {catalogue.isError && <p role="alert">{c.error}</p>}
        {visible && !visible.reviewOnly && visible.recordId && step && (
          <div className="mb-4">
            <LearningReadingPosition
              scope={scope}
              admitted={{ recordId: visible.recordId, contentVersion: visible.version, locale }}
              onContentChanged={() => {
                void delivery.refetch();
              }}
            />
          </div>
        )}
        <Link
          to="/courses/$area/$courseId"
          params={{ area, courseId }}
          search={scopedSearch(locale, profileId, { view: "contents" })}
          className="font-bold text-primary"
        >
          {c.backToContents}
        </Link>
        <CoursePasswordGate area={area} courseId={courseId} locale={locale} lesson={chosen}>
          {area === "kids" && (
            <label className="mt-4 flex flex-wrap items-center gap-3">
              {c.child}
              <select
                className="min-h-11 rounded-xl border bg-card px-3"
                value={profileId ?? ""}
                onChange={(e) => setChild(e.target.value)}
              >
                <option value="" disabled>{c.child}</option>
                {isAdmin && auth.user && <option value={auth.user.id}>{c.adminReview}</option>}
                {parent.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.display_name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {step && !visible && (
            <LessonHero eyebrow={getLineCopy(locale)[area]} title={step.title} />
          )}
          {course && !step && <p role="status">{c.courseUnavailable}</p>}
          {course && step && !auth.loading && !auth.user && (
            <a className="mt-4 inline-block underline" href={intakeLoginUrl(area, courseId, locale, step.id)}>
              {locale === "en" ? "Sign in" : "تسجيل الدخول"}
            </a>
          )}
          {course && step && !visible && (area !== "kids" || !auth.user || profileId) && (
            <LessonLoadNotice
              locale={locale}
              loading={auth.loading || delivery.isFetching}
              error={auth.user ? delivery.error : null}
              retry={() => void delivery.refetch()}
              plansUrl={`${area === "kids" ? LINE_PRICING.kids : "/pricing"}?locale=${locale}`}
            />
          )}
          {!course && catalogue.isSuccess && <p>{c.courseUnavailable}</p>}
          {visible && step && (
            <LearnerStep
              visitKey={key}
              key={`${key}:${visible.version}`}
              delivery={visible}
              scope={scope}
              sectionId={sectionId}
              selectSection={selectSection}
              progress={current}
              courseTitle={getLineCopy(locale)[area]}
            />
          )}
          {course && step && (
            <AdjacentSteps
              locale={locale}
              previous={at > 0 ? steps[at - 1] : undefined}
              next={at >= 0 && at < steps.length - 1 ? steps[at + 1] : undefined}
              render={(id, className, children) => (
                <Link
                  to="/courses/$area/$courseId"
                  params={{ area, courseId }}
                  search={stepLink(id)}
                  className={className}
                >
                  {children}
                </Link>
              )}
            />
          )}
        </CoursePasswordGate>
      </main>
      <Footer />
    </div>
  );
}
function LearnerStep({
  visitKey,
  delivery,
  scope,
  sectionId,
  selectSection,
  progress,
  courseTitle,
}: {
  visitKey: string;
  courseTitle?: string;
  progress?: { required: number; completed: number };
  delivery: Delivery;
  scope: {
    area: (typeof COURSE_AREAS)[number];
    course: string;
    lesson: string;
    profileId?: string;
  };
  sectionId: string;
  selectSection(id: string): void;
}) {
  const { locale } = useLocale();
  const c = intakeCopy(locale);
  const auth = useAuth();
  useLessonVisit(visitKey, delivery, { ...scope, locale });
  const ask = useServerFn(askCurriculumAssistant);
  const assetLink = useServerFn(curriculumAsset);
  const resolveAsset = useCallback(
    async (asset: string) => {
      if (!auth.user) throw new Error("CURRICULUM_ACCOUNT_REQUIRED");
      const generation = auth.authGeneration;
      const result = await assetLink({
        data: {
          ...scope,
          locale,
          asset,
          version: delivery.version,
          expectedAccountId: auth.user.id,
        },
      });
      if (!auth.isAuthGenerationCurrent(generation)) throw new Error("CURRICULUM_ACCOUNT_CHANGED");
      return result.url;
    },
    [assetLink, auth, scope, locale, delivery.version],
  );
  const archiveScope = [
    auth.user?.id,
    scope.profileId,
    scope.area,
    scope.course,
    delivery.version,
    locale,
  ].join(":");
  const isMinutes = !!auth.user && !!scope.profileId && scope.area === "kids" && scope.course === "KAI-11";
  const isMinutesProject = isMinutes && scope.lesson === "KAI-11-L04";
  const isBookProject = !!auth.user && !!scope.profileId && scope.area === "kids" && scope.course === "KAI-10" && scope.lesson === "KAI-10-L04";
  const renderMuseum = (values: Record<string, string | number>, savedOnly = false) => (
    <MuseumTour key={archiveScope} scope={archiveScope} values={values} savedOnly={savedOnly} locale={locale}
      cards={delivery.lesson.sections.filter(section => ["card-key", "card-bell"].includes(section.id))}
      notice={delivery.lesson.sections.find(section => section.id === "intro")?.paragraphs[0] ?? ""} />
  );
  const assistantScope = {
    admitted: true as const,
    area: scope.area,
    cardId: scope.course,
    stepId: scope.lesson,
    locale,
    ...(scope.profileId ? { profileId: scope.profileId } : {}),
  };
  return (
    <div className="space-y-8">
      <LessonHero eyebrow={courseTitle} title={delivery.lesson.title} />
      <Dialog>
        <DialogTrigger asChild>
          <Button
            variant="outline"
            className="min-h-11 gap-2 rounded-full"
            aria-label={getUiString(locale, "learn.assistant.fabAria")}
          >
            <MessageCircle aria-hidden="true" className="size-4" />
            {getUiString(locale, "learn.assistant.fab")}
          </Button>
        </DialogTrigger>
        <DialogContent
          dir={locale === "en" ? "ltr" : "rtl"}
          closeLabel={getUiString(locale, "dashboard.hint.close")}
          aria-describedby={undefined}
          className="max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto"
        >
          <DialogTitle>{getUiString(locale, "sidebar.assistant")}</DialogTitle>
          <AssistantConversationPanel
            accountId={auth.user?.id}
            scope={assistantScope}
            compact
            ask={async ({ query, requestId, history }) => {
              if (!auth.user?.id) return { status: 401 };
              const result = await ask({
                data: {
                  ...scope,
                  locale,
                  query,
                  requestId,
                  history,
                  expectedAccountId: auth.user.id,
                },
              });
              return result;
            }}
          />
        </DialogContent>
      </Dialog>
      {auth.user && !delivery.reviewOnly && scope.area === "ai" && scope.course === "tabletop-game" && (
        <LanternMarketTable key={archiveScope + ":" + scope.lesson} locale={locale} />
      )}
      <CurriculumContent
        lesson={curriculumPlaybackLesson(delivery.lesson, scope, locale, delivery.version)}
        activity={(s, active) =>
          delivery.reviewOnly ? null : (
            <>
              {scope.course === "audio-stories" && s.id === "audio-workspace" && auth.user && (
                <AudioStoryWorkspace
                  key={archiveScope + ":" + scope.lesson}
                  scope={archiveScope}
                  lesson={scope.lesson}
                  locale={locale}
                  resolveAsset={resolveAsset}
                />
              )}
              {s.id === "archive-workspace" && auth.user && (
                <ArchiveWorkspace
                  key={archiveScope + ":" + scope.lesson}
                  scope={archiveScope}
                  lesson={delivery.lesson}
                  locale={locale}
                  resolveAsset={resolveAsset}
                />
              )}
              {s.id === "verification-lab" && scope.area === "ai" && scope.course === "media-verification" && auth.user && (
                <VerificationLab key={archiveScope + ":" + scope.lesson + ":" + locale} locale={locale}
                  example={["l01","l09"].includes(scope.lesson) ? "photo" : ["l11","l12"].includes(scope.lesson) ? "paper" : "film"} />
              )}
              {s.id === "paper-fit" && scope.area === "ai" && scope.course === "physical-prototype" && auth.user && (
                <PaperFitLab key={archiveScope + ":" + scope.lesson} scope={archiveScope} locale={locale} />
              )}
              {s.id === "trip-lab" && scope.area === "ai" && scope.course === "trip-planning" && auth.user && (
                <TripPlannerLab key={archiveScope + ":" + scope.lesson} locale={locale} />
              )}
              {s.id === "trip-transfer" && scope.area === "ai" && scope.course === "trip-planning" && scope.lesson === "l30" && auth.user && (
                <TripTransfer key={archiveScope} locale={locale} storageKey={archiveScope + ":transfer"} />
              )}
              {active && auth.user && scope.profileId && scope.area === "kids" && scope.course === "KAI-09" && s.id === "library-desk" && (
                <LibraryDesk key={archiveScope} scope={archiveScope} locale={locale} />
              )}
              {active && auth.user && scope.profileId && scope.area === "kids" && scope.course === "KAI-07" && s.id === "schedule-lab" && (
                <ScheduleLab key={archiveScope + ":" + scope.lesson} scope={archiveScope + ":" + scope.lesson} locale={locale}
                  initial={delivery.lesson.sections.find(section => section.id === "fixture-table")?.paragraphs ?? []}
                  drafts={delivery.lesson.sections.filter(section => ["gemini-first", "gemini-follow", "editor-check"].includes(section.id))} />
              )}
              {active && scope.area === "kids" && scope.course === "KAI-06" && s.id === "stage-lab" && auth.user && scope.profileId && (
                <StageTranslationLab key={archiveScope} scope={archiveScope} locale={locale}
                  source={delivery.lesson.sections.find(section => section.id === "egyptian-source")?.paragraphs ?? []}
                  drafts={["draft-close", "draft-stage"].map(id => delivery.lesson.sections.find(section => section.id === id)?.paragraphs ?? [])} />
              )}
              {active && scope.area === "kids" && scope.course === "KAI-04" && s.id === "riddle-lab" && auth.user && (
                <RiddleLab key={archiveScope} scope={archiveScope} locale={locale}
                  board={delivery.lesson.sections.find(section => section.id === "badge-board")?.paragraphs ?? []}
                  drafts={delivery.lesson.sections.filter(section => ["draft-all", "draft-colour"].includes(section.id)).map(section => section.paragraphs)} />
              )}
              {scope.area === "kids" && scope.course === "KAI-03" && s.id === "shelf-lab" && auth.user && (
                <ShelfClassifierLab key={archiveScope} scope={archiveScope} locale={locale} />
              )}
              {active && auth.user && scope.area === "kids" && scope.course === "KAI-05" && scope.lesson === "KAI-05-L02" && s.id === "bulletin-desk" && (
                <WeatherDesk key={archiveScope + ":" + locale} scope={archiveScope} locale={locale}
                  review={delivery.lesson.sections.find(section => section.id === "editor-check")}
                  examples={delivery.lesson.sections.filter(section => ["gemini-base", "gemini-edit"].includes(section.id)).map(section => section.paragraphs)} />
              )}
              {active && isMinutes && s.kind === "practice" && <MeetingAudio key={archiveScope + scope.lesson} locale={locale}
                times={delivery.lesson.sections.find(row => row.id === "meeting-clock")?.paragraphs ?? []} resolve={resolveAsset} />}
              {active && auth.user && scope.profileId && scope.area === "kids" && scope.course === "KAI-12" && s.id === "station-game" && (
                <StationGame key={archiveScope} scope={archiveScope} locale={locale} />
              )}
              <Activity key={s.id} section={s} delivery={delivery} scope={scope}
                retryValues={active && isMinutesProject && s.id === "minutes-project" ? () => readMinutes(archiveScope) : undefined}
                onSubmitted={active && isMinutesProject && s.id === "minutes-project" ? values => storeMinutes(archiveScope, values) : active && isBookProject && s.id === "book-project" ? values => rememberBookProject(archiveScope, values) : undefined}
                renderSubmitted={active && isMinutesProject && s.id === "minutes-project" ? () => <MinutesExport scope={archiveScope} locale={locale} section={s} /> : active && isBookProject && s.id === "book-project" ? () => <BookRankingLab key={archiveScope} scope={archiveScope} locale={locale} /> : active && auth.user && scope.profileId && scope.area === "kids" && scope.course === "KAI-08" && s.id === "museum-tour" ? () => renderMuseum({}, true) : undefined}
                renderTools={active && isMinutesProject && s.id === "minutes-project" ? (values, renderFields) => <>{renderFields()}<MinutesExport scope={archiveScope} locale={locale} section={s} values={values} /></> : active && isBookProject && s.id === "book-project" ? (values, renderFields) => renderFields(id => id === "reason" ? <BookRankingLab key={archiveScope} scope={archiveScope} values={values} locale={locale} /> : null) : active && auth.user && scope.profileId && scope.area === "kids" && scope.course === "KAI-08" && s.id === "museum-tour" ?
                  (values, renderFields) => <>{renderFields()}{renderMuseum(values)}</> :
                  scope.area === "kids" && scope.course === "KAI-02" && s.id === "evidence" ? (values, renderFields) => {
                  if (scope.lesson === "KAI-02-L02") return <>{renderFields()}<PictureColourLab key={archiveScope} locale={locale} resolveAsset={resolveAsset} /></>;
                  if (scope.lesson === "KAI-02-L04" || scope.lesson === "KAI-02-L05") return <PictureGalleryLab key={archiveScope+scope.lesson} active={active} renderFields={renderFields} lesson={delivery.lesson} locale={locale} values={values} resolveAsset={resolveAsset} />;
                  return null;
                } : undefined} />
            </>
          )
        }
        resolveAsset={resolveAsset}
        selected={sectionId}
        onSelect={selectSection}
        progressValue={
          progress && progress.required > 0
            ? Math.min(100, Math.max(0, (progress.completed / progress.required) * 100))
            : undefined
        }
        progressLabel={
          progress && progress.required > 0
            ? `${c.sectionsDone}: ${progress.completed} / ${progress.required}`
            : undefined
        }
        locale={locale}
      />
      {!delivery.reviewOnly && <LearningLessonNotes scope={scope} />}

      <a href={`/my-learning?locale=${locale}`} className="text-primary underline">
        {c.record}
      </a>
    </div>
  );
}

